/* Lexie Strength – Google Sheet backend.
 * Files in this Apps Script project:  Code.gs (this file) + Engine.gs (copy of js/engine.js).
 * 1. Run setup() once (creates the Log, Circuits, Config and Suggest tabs).
 * 2. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 * 3. Paste the /exec URL into js/config.js (or the app's Settings screen).
 * Optional: Project Settings → Script properties → TOKEN = some-secret (then set the same token in the app).
 */
var LOG_HEADERS = ['rowId', 'timestamp', 'sessionId', 'date', 'athlete', 'phase', 'week', 'day', 'block',
  'exerciseId', 'exercise', 'set', 'weight', 'reps', 'targetReps', 'rating', 'measure', 'cls', 'equip'];
var CIRC_HEADERS = ['rowId', 'timestamp', 'sessionId', 'date', 'athlete', 'phase', 'week', 'day',
  'circuit', 'result', 'details', 'notes'];
var SUGGEST_HEADERS = ['athlete', 'exerciseId', 'exercise', 'last session', 'best clean set (kg)', 'avg rating',
  'next start (kg)', 'rule', 'flag'];
var NUMERIC = { phase: 1, week: 1, day: 1, set: 1, weight: 1, reps: 1, targetReps: 1, rating: 1 };

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function setup() {
  sheet_('Log', LOG_HEADERS);
  sheet_('Circuits', CIRC_HEADERS);
  sheet_('Suggest', SUGGEST_HEADERS);
  var cfg = sheet_('Config', ['key', 'value', 'what it does']);
  if (cfg.getLastRow() < 2) {
    var notes = {
      'increments': 'Smallest weight jump for that equipment (kg)',
      'inSession.up': 'Rated 4 → next set up by this',
      'inSession.down': 'Rated 2 → next set down by this',
      'inSession.perMissedRep': 'Rated 1 → down this much per missed rep',
      'inSession.minDrop': 'Rated 1 → minimum drop',
      'thresholds.high': 'Session average at/above this = "high" band',
      'thresholds.on': 'Session average at/above this = "on target" band',
      'thresholds.hold': 'Session average below this (or any 1) = "low" band',
      'cls': 'Next-session change by band for that lift type (0.025 = +2.5%; any non-zero moves at least one increment)',
      'deloadPct': 'Deload weeks: start weights reduced by this',
      'compIncrements': 'Competition week: increments taken off start weights',
      'flagBelow': 'Flag when two sessions in a row average below this',
      'ratingRIR': 'Reps-in-reserve assumed per rating (used only to estimate a new lift from an old one)'
    };
    var rows = flatten_(Engine.DEFAULTS, '').map(function (kv) {
      var note = notes[kv[0]] || notes[kv[0].split('.')[0]] || '';
      return [kv[0], kv[1], note];
    });
    cfg.getRange(2, 1, rows.length, 3).setValues(rows);
    cfg.autoResizeColumns(1, 3);
  }
  ['Log', 'Circuits'].forEach(function (n) { ss_().getSheetByName(n).getRange('A:D').setNumberFormat('@'); });
}

function sheet_(name, headers) {
  var sh = ss_().getSheetByName(name) || ss_().insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function flatten_(obj, prefix) {
  var out = [];
  Object.keys(obj).forEach(function (k) {
    var key = prefix ? prefix + '.' + k : k, v = obj[k];
    if (v && typeof v === 'object') out = out.concat(flatten_(v, key)); else out.push([key, v]);
  });
  return out;
}

function readConfig_() {
  var sh = ss_().getSheetByName('Config'), obj = {};
  if (!sh || sh.getLastRow() < 2) return {};
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
    if (!r[0] || r[1] === '') return;
    var parts = String(r[0]).split('.'), o = obj;
    for (var i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]]; }
    o[parts[parts.length - 1]] = Number(r[1]);
  });
  return obj;
}

function readRows_(name, headers, athlete) {
  var sh = ss_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var tz = ss_().getSpreadsheetTimeZone();
  return sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).getValues().map(function (r) {
    var o = {};
    headers.forEach(function (h, i) {
      var v = r[i];
      if (v instanceof Date) v = h === 'date' ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v.toISOString();
      if (NUMERIC[h] && v !== '') v = Number(v);
      o[h] = v;
    });
    o.kind = name === 'Log' ? 'set' : 'circuit';
    return o;
  }).filter(function (o) { return o.rowId && (!athlete || o.athlete === athlete); });
}

function authOk_(token) {
  var t = PropertiesService.getScriptProperties().getProperty('TOKEN');
  return !t || t === token;
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (!authOk_(p.token)) return json_({ ok: false, error: 'Bad token' });
  var action = p.action || 'bootstrap';
  if (action === 'bootstrap') {
    return json_({ ok: true, config: readConfig_(),
      history: readRows_('Log', LOG_HEADERS, p.athlete).concat(readRows_('Circuits', CIRC_HEADERS, p.athlete)) });
  }
  if (action === 'suggest') return json_({ ok: true, suggestions: computeSuggestions_(p.athlete) });
  return json_({ ok: false, error: 'Unknown action' });
}

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Bad JSON' }); }
  if (!authOk_(body.token)) return json_({ ok: false, error: 'Bad token' });
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var log = sheet_('Log', LOG_HEADERS), circ = sheet_('Circuits', CIRC_HEADERS), saved = [];
    (body.rows || []).forEach(function (row) {
      if (!row.rowId) return;
      if (row.kind === 'circuit') upsert_(circ, CIRC_HEADERS, row); else upsert_(log, LOG_HEADERS, row);
      saved.push(row.rowId);
    });
    refreshSuggest();
    return json_({ ok: true, saved: saved });
  } finally {
    lock.releaseLock();
  }
}

function upsert_(sh, headers, row) {
  var values = headers.map(function (h) {
    var v = row[h];
    if (v === null || v === undefined) return '';
    return typeof v === 'object' ? JSON.stringify(v) : v;
  });
  var hit = sh.getRange('A:A').createTextFinder(String(row.rowId)).matchEntireCell(true).findNext();
  if (hit) sh.getRange(hit.getRow(), 1, 1, headers.length).setValues([values]);
  else sh.appendRow(values);
}

function computeSuggestions_(athlete) {
  var cfg = Engine.mergeConfig(readConfig_()), rows = readRows_('Log', LOG_HEADERS, athlete), byEx = {}, out = [];
  rows.forEach(function (r) { byEx[r.athlete + '|' + r.exerciseId] = r; });
  Object.keys(byEx).forEach(function (key) {
    var last = byEx[key];
    if (last.weight === '' || last.measure === undefined) return;
    var athleteRows = rows.filter(function (r) { return r.athlete === last.athlete; });
    var ex = { id: last.exerciseId, cls: last.cls || 'acc', equip: last.equip || 'barbell', reps: last.targetReps, loaded: true };
    var s = Engine.nextSessionStart(Engine.groupSessions(athleteRows, ex.id), ex, cfg, {});
    if (!s) return;
    out.push({ athlete: last.athlete, exerciseId: ex.id, exercise: last.exercise, lastDate: s.lastDate, base: s.base,
      avg: Math.round(s.avg * 100) / 100, weight: s.weight, why: s.why, flag: s.flag || '' });
  });
  return out;
}

/* Rebuilds the Suggest tab – runs after every sync, or run it by hand. */
function refreshSuggest() {
  var sh = sheet_('Suggest', SUGGEST_HEADERS), list = computeSuggestions_();
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, SUGGEST_HEADERS.length).clearContent();
  if (!list.length) return;
  list.sort(function (a, b) { return (a.athlete + a.exercise).localeCompare(b.athlete + b.exercise); });
  sh.getRange(2, 1, list.length, SUGGEST_HEADERS.length).setValues(list.map(function (s) {
    return [s.athlete, s.exerciseId, s.exercise, s.lastDate, s.base, s.avg, s.weight, s.why, s.flag];
  }));
}

/* Weight suggestion engine.
 * Shared by the web app AND the Google Apps Script (copy this file into Engine.gs unchanged).
 *
 * Ratings: 1 = didn't complete the set, 2 = completed with shaky form,
 *          3 = completed comfortably (TARGET), 4 = conquered.
 *
 * Rule 1 (next set, DAPRE-style):  4 → +5%   3 → hold   2 → −5%   1 → −3% per missed rep (min −5%)
 *   Two 2s in a row on a main lift → drop 5% and hold there for the rest of the session.
 * Rule 2 (first set next session, APRE-style): start from last session's heaviest set rated 3 or 4,
 *   then adjust by that session's average rating (bands in cfg.thresholds / cfg.cls).
 * Rounding: to the equipment increment; if rounding would cancel the change, move one increment.
 */
var Engine = (function () {
  var DEFAULTS = {
    increments: { barbell: 2.5, trapbar: 2.5, db: 2, kb: 4, cable: 2.5, machine: 5, plate: 2.5, none: 1 },
    inSession: { up: 0.05, down: 0.05, perMissedRep: 0.03, minDrop: 0.05 },
    thresholds: { high: 3.5, on: 3.0, hold: 2.5 },
    cls: {
      main_lower: { high: 0.05, on: 0.025, hold: 0, low: -0.05 },
      main_upper: { high: 0.025, on: 0.01, hold: 0, low: -0.05 },
      acc: { high: 0.01, on: 0.01, hold: 0, low: -0.01 },
      mobility: { high: 0, on: 0, hold: 0, low: 0 }
    },
    deloadPct: 0.10,
    compIncrements: 1,
    flagBelow: 2.5,
    ratingRIR: { 1: 0, 2: 0.5, 3: 2.5, 4: 4 }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function mergeConfig(over) {
    var out = clone(DEFAULTS);
    (function merge(dst, src) {
      if (!src || typeof src !== 'object') return;
      Object.keys(src).forEach(function (k) {
        var v = src[k];
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          if (!dst[k] || typeof dst[k] !== 'object') dst[k] = {};
          merge(dst[k], v);
        } else if (v !== '' && v !== null && v !== undefined && !isNaN(Number(v))) {
          dst[k] = Number(v);
        }
      });
    })(out, over);
    return out;
  }

  function fix(n) { return Math.round(n * 100) / 100; }
  function incFor(cfg, equip) { return (cfg.increments && cfg.increments[equip]) || 2.5; }
  function isMain(cls) { return cls === 'main_lower' || cls === 'main_upper'; }

  /* Round a target load to the increment. dir = +1 / −1 / 0 is the intended direction of change
   * from `base`; if rounding cancels the change we move one full increment that way. */
  function roundLoad(target, base, inc, dir) {
    var r = fix(Math.round(target / inc) * inc);
    if (dir > 0 && r <= base) r = fix(base + inc);
    if (dir < 0 && r >= base) r = fix(base - inc);
    return r < 0 ? 0 : r;
  }

  function pctLabel(p) { return (p > 0 ? '+' : '') + Math.round(p * 1000) / 10 + '%'; }

  /* Rule 1 – weight for the next set.
   * o: { weight, rating, repsDone, targetReps, cls, equip, prevRating, lockAt }  */
  function nextSetWeight(o, cfg) {
    cfg = cfg || DEFAULTS;
    var w = Number(o.weight) || 0, inc = incFor(cfg, o.equip), s = cfg.inSession;
    var pct = 0, reason = '', lock = o.lockAt != null ? o.lockAt : null;
    if (o.cls === 'mobility') return { weight: w, lockAt: lock, reason: 'Mobility – keep it light' };
    if (o.rating === 4) { pct = s.up; reason = 'Conquered'; }
    else if (o.rating === 3) { pct = 0; reason = 'On target – hold'; }
    else if (o.rating === 2) {
      pct = -s.down; reason = 'Shaky form';
      if (isMain(o.cls) && o.prevRating === 2) reason = 'Two shaky sets – drop and hold';
    } else if (o.rating === 1) {
      var missed = Math.max(0, (Number(o.targetReps) || 0) - (Number(o.repsDone) || 0));
      pct = -Math.max(s.minDrop, missed * s.perMissedRep);
      reason = 'Missed ' + missed + ' rep' + (missed === 1 ? '' : 's');
    }
    var next = pct === 0 ? w : roundLoad(w * (1 + pct), w, inc, pct > 0 ? 1 : -1);
    if (o.rating === 2 && isMain(o.cls) && o.prevRating === 2) lock = next;
    if (lock != null && next > lock) { next = lock; reason += ' (held)'; }
    if (pct !== 0) reason += ' ' + pctLabel(pct);
    return { weight: next, lockAt: lock, reason: reason };
  }

  /* Summary of one session's rated sets for one exercise. */
  function summarise(sets) {
    var rated = sets.filter(function (s) { return Number(s.rating) >= 1; });
    if (!rated.length) return null;
    var sum = 0, fail = false, clean = [];
    rated.forEach(function (s) { sum += Number(s.rating); if (Number(s.rating) === 1) fail = true; if (Number(s.rating) >= 3) clean.push(s); });
    var bestSet = clean.length
      ? clean.reduce(function (a, b) { return Number(b.weight) > Number(a.weight) ? b : a; })
      : rated[rated.length - 1];
    return { avg: sum / rated.length, hadFail: fail, base: Number(bestSet.weight) || 0, bestSet: bestSet,
      date: rated[0].date, sessionId: rated[0].sessionId, n: rated.length };
  }

  /* Group logged set rows into sessions (chronological) for one exercise. */
  function groupSessions(rows, exerciseId, excludeSessionId) {
    var map = {}, order = [];
    rows.forEach(function (r) {
      if (r.kind && r.kind !== 'set') return;
      if (r.exerciseId !== exerciseId || !(Number(r.rating) >= 1)) return;
      if (excludeSessionId && r.sessionId === excludeSessionId) return;
      if (!map[r.sessionId]) { map[r.sessionId] = []; order.push(r.sessionId); }
      map[r.sessionId].push(r);
    });
    var sessions = order.map(function (id) {
      return map[id].sort(function (a, b) { return Number(a.set) - Number(b.set); });
    });
    sessions.sort(function (a, b) { return String(a[0].timestamp || a[0].date).localeCompare(String(b[0].timestamp || b[0].date)); });
    return sessions;
  }

  /* Rule 2 – first-set weight for the next session.
   * ctx: { deload: bool, comp: bool } */
  function nextSessionStart(sessions, ex, cfg, ctx) {
    cfg = cfg || DEFAULTS; ctx = ctx || {};
    if (!sessions.length) return null;
    var last = summarise(sessions[sessions.length - 1]);
    if (!last) return null;
    var t = cfg.thresholds, band;
    if (last.hadFail || last.avg < t.hold) band = 'low';
    else if (last.avg >= t.high) band = 'high';
    else if (last.avg >= t.on) band = 'on';
    else band = 'hold';
    var table = cfg.cls[ex.cls] || cfg.cls.acc, pct = table[band] || 0;
    var inc = incFor(cfg, ex.equip), base = last.base;
    var w = pct === 0 ? base : roundLoad(base * (1 + pct), base, inc, pct > 0 ? 1 : -1);
    var why = 'Last session: best clean ' + base + ' kg, avg ' + (Math.round(last.avg * 10) / 10) +
      (pct === 0 ? ' → hold' : ' → ' + pctLabel(pct));
    var flag = null;
    if (sessions.length >= 2) {
      var prev = summarise(sessions[sessions.length - 2]);
      if (prev && prev.avg < cfg.flagBelow && last.avg < cfg.flagBelow) flag = 'Two tough sessions in a row – check fatigue';
    }
    if (ctx.deload) { w = roundLoad(w * (1 - cfg.deloadPct), w, inc, -1); why += ' · deload −' + Math.round(cfg.deloadPct * 100) + '%'; }
    if (ctx.comp) { w = Math.max(0, fix(w - cfg.compIncrements * inc)); why += ' · comp week −' + cfg.compIncrements + ' inc'; }
    return { weight: w, base: base, avg: last.avg, band: band, flag: flag, why: why, lastDate: last.date, source: 'history' };
  }

  function e1rm(w, reps, rating, cfg) {
    var rir = (cfg || DEFAULTS).ratingRIR[rating] || 0;
    return w * (1 + (Number(reps) + rir) / 30);
  }
  function loadFor(e1, reps, rir) { return e1 / (1 + (reps + rir) / 30); }

  /* First time on an exercise: estimate from a related earlier lift via estimated 1RM. */
  function seed(ex, rows, cfg, ctx) {
    cfg = cfg || DEFAULTS; ctx = ctx || {};
    if (!ex.seedFrom) return null;
    for (var i = 0; i < ex.seedFrom.length; i++) {
      var src = ex.seedFrom[i][0], ratio = ex.seedFrom[i][1];
      var ss = groupSessions(rows, src);
      if (!ss.length) continue;
      var sum = summarise(ss[ss.length - 1]);
      if (!sum || !sum.base) continue;
      var b = sum.bestSet;
      var est = e1rm(Number(b.weight), Number(b.reps) || Number(b.targetReps) || 1, Number(b.rating), cfg) * ratio;
      var inc = incFor(cfg, ex.equip);
      var w = roundLoad(loadFor(est, ex.reps, cfg.ratingRIR[3]), 0, inc, 0);
      var why = 'Estimated from ' + (b.exercise || src) + ' (' + b.weight + ' kg × ' + (b.reps || b.targetReps) + ')';
      if (ctx.deload) w = roundLoad(w * (1 - cfg.deloadPct), w, inc, -1);
      if (ctx.comp) w = Math.max(0, fix(w - cfg.compIncrements * inc));
      return { weight: w, why: why + ' – week 1 will calibrate', source: 'seed' };
    }
    return null;
  }

  /* Starting weight for an exercise in a new session. */
  function suggestStart(ex, rows, cfg, ctx, currentSessionId) {
    if (!ex.loaded) return null;
    var ss = groupSessions(rows, ex.id, currentSessionId);
    return nextSessionStart(ss, ex, cfg, ctx) || seed(ex, rows, cfg, ctx);
  }

  return { DEFAULTS: DEFAULTS, mergeConfig: mergeConfig, roundLoad: roundLoad, nextSetWeight: nextSetWeight,
    summarise: summarise, groupSessions: groupSessions, nextSessionStart: nextSessionStart, seed: seed,
    suggestStart: suggestStart, e1rm: e1rm, incFor: incFor };
})();
if (typeof module !== 'undefined') module.exports = Engine;

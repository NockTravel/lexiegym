(function () {
  'use strict';

  /* ---------- storage ---------- */
  var K = { settings: 'lg.settings', log: 'lg.log', queue: 'lg.queue', session: 'lg.session', cfg: 'lg.cfg' };
  function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Storage full – sync and clear old data'); } }

  var settings = Object.assign({}, APP_DEFAULTS, load(K.settings, {}));
  if (!settings.url && APP_DEFAULTS.url) settings.url = APP_DEFAULTS.url;
  var cfg = Engine.mergeConfig(load(K.cfg, null));
  var log = load(K.log, []);
  var queue = load(K.queue, []);
  var session = load(K.session, null);
  var view = 'session';
  var EXS = PROGRAM.allExercises();
  var main = document.getElementById('main');
  var syncState = { busy: false, error: null };

  /* ---------- helpers ---------- */
  function uid() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function phaseOf(id) { return PROGRAM.PHASES.filter(function (p) { return p.id === Number(id); })[0]; }
  function ctxFor(s) { var p = phaseOf(s.phase); return { deload: p.deloadWeeks.indexOf(Number(s.week)) >= 0, comp: !!settings.comp }; }
  function fmtTime(ms) { var t = Math.max(0, Math.round(ms / 1000)); return Math.floor(t / 60) + ':' + pad(t % 60); }
  function rx(ex) {
    var u = ex.measure === 'sec' ? 's' : ex.measure === 'm' ? 'm' : '';
    return ex.sets + '×' + ex.reps + u + (ex.perSide ? '/side' : '');
  }
  function unitLabel(ex) { return ex.measure === 'sec' ? 'sec' : ex.measure === 'm' ? 'm' : 'reps'; }
  function saveSettings() { save(K.settings, settings); }
  function persist() { save(K.session, session); }
  function blockOf(exId) {
    var bs = phaseOf(session.phase).days[session.day];
    for (var i = 0; i < bs.length; i++) if ((bs[i].items || []).some(function (e) { return e.id === exId; })) return bs[i];
    return null;
  }
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function pick(arr, n, r) { var a = arr.slice(), out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(r() * a.length), 1)[0]); return out; }

  var toastTimer;
  function toast(msg) {
    var t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------- sound / wake lock ---------- */
  var actx = null, wakeLock = null;
  function beep(freq, dur) {
    freq = freq || 880; dur = dur || 0.15;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = freq; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.3, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
      o.start(); o.stop(actx.currentTime + dur);
    } catch (e) { /* no audio */ }
    if (navigator.vibrate) navigator.vibrate(Math.round(dur * 1000));
  }
  function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator && !wakeLock) navigator.wakeLock.request('screen').then(function (w) { wakeLock = w; }).catch(function () {});
      if (!on && wakeLock) { wakeLock.release(); wakeLock = null; }
    } catch (e) { /* unsupported */ }
  }

  /* ---------- log + sync ---------- */
  function upsertRow(row) {
    row._v = Date.now();
    var i = log.findIndex(function (r) { return r.rowId === row.rowId; });
    if (i >= 0) log[i] = row; else log.push(row);
    save(K.log, log);
    var q = queue.findIndex(function (r) { return r.rowId === row.rowId; });
    if (q >= 0) queue[q] = row; else queue.push(row);
    save(K.queue, queue);
    flushSoon();
  }
  function baseRow(kind) {
    return { kind: kind, timestamp: new Date().toISOString(), sessionId: session.id, date: session.date,
      athlete: settings.athlete, phase: session.phase, week: session.week, day: session.day };
  }
  function logSet(ex, i) {
    var st = session.sets[ex.id][i], b = blockOf(ex.id);
    var row = baseRow('set');
    row.rowId = st.rowId; row.block = b ? b.label : ''; row.exerciseId = ex.id; row.exercise = ex.name;
    row.set = i + 1; row.weight = ex.loaded ? Number(st.weight) : ''; row.reps = Number(st.reps);
    row.targetReps = ex.reps; row.rating = st.rating; row.measure = ex.measure; row.cls = ex.cls; row.equip = ex.equip;
    if (st.timestamp) row.timestamp = st.timestamp; else st.timestamp = row.timestamp;
    upsertRow(row);
  }

  var flushTimer;
  function flushSoon() { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 800); }
  function flush() {
    updateSync();
    if (!settings.url || syncState.busy || !queue.length || navigator.onLine === false) return;
    syncState.busy = true; updateSync();
    var batch = queue.slice(0, 40).map(function (r) { return Object.assign({}, r); });
    fetch(settings.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: settings.token, rows: batch }) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.ok) throw new Error((res && res.error) || 'Sync failed');
        queue = queue.filter(function (q) { return !batch.some(function (b) { return b.rowId === q.rowId && b._v === q._v; }); });
        save(K.queue, queue); syncState.error = null;
        settings.lastSync = new Date().toISOString(); saveSettings();
        if (queue.length) setTimeout(flush, 200);
      })
      .catch(function (e) { syncState.error = e.message || 'Offline'; })
      .then(function () { syncState.busy = false; updateSync(); });
  }
  function pull(showToast) {
    if (!settings.url) { if (showToast) toast('Add the Apps Script URL in Settings first'); return Promise.resolve(); }
    var u = settings.url + '?action=bootstrap&athlete=' + encodeURIComponent(settings.athlete) + '&token=' + encodeURIComponent(settings.token || '');
    return fetch(u).then(function (r) { return r.json(); }).then(function (res) {
      if (!res.ok) throw new Error(res.error || 'Could not read sheet');
      if (res.config) { save(K.cfg, res.config); cfg = Engine.mergeConfig(res.config); }
      var have = {}, added = 0;
      log.forEach(function (r) { have[r.rowId] = 1; });
      (res.history || []).forEach(function (r) { if (r.rowId && !have[r.rowId]) { log.push(r); added++; } });
      log.sort(function (a, b) { return String(a.timestamp).localeCompare(String(b.timestamp)); });
      save(K.log, log);
      if (showToast) toast('Synced from sheet' + (added ? ' – ' + added + ' new rows' : ''));
      render();
    }).catch(function (e) { syncState.error = e.message; updateSync(); if (showToast) toast('Sheet: ' + e.message); });
  }
  function updateSync() {
    var el = document.getElementById('sync'); if (!el) return;
    var cls = 'ok', txt = 'Synced';
    if (!settings.url) { cls = 'off'; txt = 'Local only'; }
    else if (syncState.busy) { cls = 'busy'; txt = 'Syncing…'; }
    else if (queue.length) { cls = syncState.error ? 'err' : 'busy'; txt = queue.length + ' to sync'; }
    else if (syncState.error) { cls = 'err'; txt = 'Sync error'; }
    el.className = 'sync ' + cls; el.textContent = txt; el.title = syncState.error || '';
  }

  /* ---------- session ---------- */
  function startSession() {
    session = { id: uid(), date: today(), phase: Number(settings.phase), week: Number(settings.week), day: Number(settings.day),
      startedAt: new Date().toISOString(), seed: Math.floor(Math.random() * 1e9), warmDone: {}, sets: {}, starts: {}, circuit: null };
    var ctx = ctxFor(session);
    phaseOf(session.phase).days[session.day].forEach(function (b) {
      (b.items || []).forEach(function (ex) {
        session.starts[ex.id] = Engine.suggestStart(ex, log, cfg, ctx, session.id);
        session.sets[ex.id] = [];
        for (var i = 0; i < ex.sets; i++) session.sets[ex.id].push({ weight: null, reps: ex.reps, rating: null, edited: false, rowId: null, reason: null });
        recalc(ex);
      });
    });
    persist(); window.scrollTo(0, 0); render();
  }

  function recalc(ex) {
    var sets = session.sets[ex.id];
    if (!sets || !ex.loaded) return;
    var lockAt = null;
    for (var i = 0; i < sets.length; i++) {
      var st = sets[i];
      if (i === 0) {
        if (!st.edited) { var s = session.starts[ex.id]; st.weight = s ? s.weight : st.weight; }
        continue;
      }
      var p = sets[i - 1];
      if (p.rating) {
        var r = Engine.nextSetWeight({ weight: p.weight, rating: p.rating, repsDone: p.reps, targetReps: ex.reps,
          cls: ex.cls, equip: ex.equip, prevRating: i > 1 ? sets[i - 2].rating : null, lockAt: lockAt }, cfg);
        lockAt = r.lockAt; p.reason = r.reason;
        if (!st.edited) st.weight = r.weight;
      } else {
        p.reason = null;
        if (!st.edited) st.weight = p.weight;
      }
    }
  }

  function rate(exId, i, n) {
    var ex = EXS[exId], st = session.sets[exId][i];
    if (ex.loaded && (st.weight === null || st.weight === '' || isNaN(st.weight))) { toast('Enter the weight first'); return; }
    if (n === 1 && ex.measure === 'reps') { openRepsPicker(ex, i); return; }
    finishRate(ex, i, n, st.reps);
  }
  function finishRate(ex, i, n, reps) {
    var st = session.sets[ex.id][i];
    st.rating = n; st.reps = Number(reps);
    if (!st.rowId) st.rowId = uid();
    recalc(ex); logSet(ex, i); persist(); render();
    startRest(ex);
  }

  function openRepsPicker(ex, i) {
    var m = document.getElementById('modal');
    var btns = '';
    for (var r = 0; r < ex.reps; r++) btns += '<button data-act="pickreps" data-ex="' + ex.id + '" data-i="' + i + '" data-n="' + r + '">' + r + '</button>';
    m.innerHTML = '<div class="sheet"><h3>How many reps did you get?</h3><p class="muted">' + esc(ex.name) + ' – target ' + ex.reps + (ex.perSide ? '/side' : '') + '</p><div class="repgrid">' + btns + '</div><button class="ghost" data-act="closemodal">Cancel</button></div>';
    m.classList.add('show');
  }
  function closeModal() { var m = document.getElementById('modal'); m.classList.remove('show'); m.innerHTML = ''; }

  function finishSession() {
    var open = 0;
    Object.keys(session.sets).forEach(function (id) { if (EXS[id]) session.sets[id].forEach(function (s) { if (!s.rating) open++; }); });
    if (open && !confirm(open + ' set(s) not rated yet. Finish anyway?')) return;
    stopCircuit();
    session = null; save(K.session, null); flush();
    toast('Session saved'); render(); window.scrollTo(0, 0);
  }
  function discardSession() {
    if (!confirm('Discard this session? Sets already logged stay in the sheet.')) return;
    stopCircuit(); session = null; save(K.session, null); render();
  }

  /* ---------- rest timer ---------- */
  var rest = { end: 0, timer: null };
  function startRest(ex) {
    var b = blockOf(ex.id), secs;
    if (!b) return;
    var last = b.items[b.items.length - 1].id === ex.id;
    if (b.type === 'single') secs = ex.cls === 'main_lower' ? 150 : 120;
    else if (!last) { toast('Now ' + b.items[b.items.indexOf(ex) + 1].name); return; }
    else secs = b.type === 'core' ? 30 : (b.label.indexOf('Main') === 0 ? 120 : 75);
    rest.end = Date.now() + secs * 1000;
    clearInterval(rest.timer); rest.timer = setInterval(tickRest, 250); tickRest();
  }
  function tickRest() {
    var bar = document.getElementById('restbar'), left = rest.end - Date.now();
    if (left <= 0) { clearInterval(rest.timer); bar.classList.remove('show'); if (rest.end) { beep(990, 0.4); rest.end = 0; } return; }
    bar.classList.add('show');
    document.getElementById('rest-t').textContent = fmtTime(left);
  }

  /* ---------- circuits ---------- */
  var ct = null, ctTimer = null;
  function circuitDef() {
    var bs = phaseOf(session.phase).days[session.day];
    for (var i = 0; i < bs.length; i++) if (bs[i].type === 'circuit') return bs[i].circuit;
    return null;
  }
  function startCircuit() {
    var c = circuitDef(); beep(660, 0.05);
    ct = { id: c.id, type: c.type, state: 'running', start: Date.now(), lastSec: -1, rounds: 0, step: 0, splits: [], piece: 0, mode: 'work', pieceStart: Date.now(), times: [] };
    clearInterval(ctTimer); ctTimer = setInterval(tickCircuit, 200);
    keepAwake(true); beep(880, 0.4); render();
  }
  function stopCircuit() { clearInterval(ctTimer); ctTimer = null; keepAwake(false); if (ct && ct.state === 'running') ct = null; }
  function endCircuit() { ct.state = 'done'; ct.endAt = Date.now(); clearInterval(ctTimer); keepAwake(false); beep(520, 0.7); render(); }
  function setText(id, t) { var el = document.getElementById(id); if (el && el.textContent !== t) el.textContent = t; }

  function tickCircuit() {
    if (!ct || ct.state !== 'running') return;
    var c = circuitDef(), now = Date.now(), el = now - ct.start, sec = Math.floor(el / 1000);
    if (c.type === 'emom') {
      var total = c.minutes * 60;
      if (sec >= total) return endCircuit();
      var minute = Math.floor(sec / 60), inMin = 60 - (sec % 60), st = c.stations[minute % c.stations.length];
      if (sec !== ct.lastSec) {
        if (sec % 60 === 0 && sec > 0) beep(880, 0.4); else if (inMin <= 3) beep(660, 0.08);
        ct.lastSec = sec;
      }
      setText('ct-clock', ':' + pad(inMin === 60 ? 0 : inMin));
      setText('ct-main', st.rx + ' ' + st.name);
      setText('ct-sub', 'Minute ' + (minute + 1) + ' of ' + c.minutes + ' · next: ' + c.stations[(minute + 1) % c.stations.length].name);
    } else if (c.type === 'amrap') {
      var left = c.minutes * 60000 - el;
      if (left <= 0) return endCircuit();
      if (sec !== ct.lastSec) { if (left <= 3000) beep(660, 0.08); ct.lastSec = sec; }
      setText('ct-clock', fmtTime(left));
    } else if (c.type === 'fortime') {
      setText('ct-clock', fmtTime(el));
    } else if (c.type === 'intervals') {
      if (ct.mode === 'work') {
        setText('ct-clock', fmtTime(now - ct.pieceStart));
      } else if (ct.mode === 'rest') {
        var r = ct.restEnd - now;
        if (Math.ceil(r / 1000) !== ct.lastSec) { ct.lastSec = Math.ceil(r / 1000); if (ct.lastSec <= 3 && ct.lastSec > 0) beep(660, 0.08); }
        if (r <= 0) { ct.mode = 'work'; ct.pieceStart = now; beep(880, 0.4); render(); return; }
        setText('ct-clock', fmtTime(r));
      }
    }
  }
  function ctAction(a) {
    var c = circuitDef(), now = Date.now();
    if (a === 'round') { ct.rounds++; beep(990, 0.08); render(); }
    if (a === 'next') {
      ct.splits.push(now - ct.start); ct.step++; beep(990, 0.08);
      if (ct.step >= c.steps.length) endCircuit(); else render();
    }
    if (a === 'piece') {
      var t = now - ct.pieceStart; ct.times.push(t); beep(990, 0.1);
      if (ct.times.length >= c.pieces.length) return endCircuit();
      ct.mode = 'rest'; ct.restEnd = now + t; ct.lastSec = -1; render();
    }
    if (a === 'abort') { if (confirm('Stop the circuit timer?')) { stopCircuit(); render(); } }
  }
  function saveCircuit() {
    var c = circuitDef(), get = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    var details = { loads: {} }, result = '';
    (c.loads || []).forEach(function (l, i) { details.loads[l] = get('ct-load-' + i); });
    if (c.type === 'emom') {
      (c.stations || []).forEach(function (s, i) { if (s.load) details.loads[s.load] = get('ct-sload-' + i); });
      details.minutesCompleted = Number(get('ct-done')) || 0;
      result = details.minutesCompleted + '/' + c.minutes + ' minutes completed';
    } else if (c.type === 'amrap') {
      var partial = Number(get('ct-partial')) || 0, tot = 0;
      for (var k = 0; k < ct.rounds; k++) tot += (c.start + c.step * k) * c.movements.length;
      details.rounds = ct.rounds; details.partialReps = partial; details.totalReps = tot + partial;
      details.option = get('ct-option');
      result = ct.rounds + ' rounds + ' + partial + ' reps (' + (tot + partial) + ' total)';
    } else if (c.type === 'fortime') {
      details.splits = ct.splits.map(fmtTime);
      result = fmtTime(ct.endAt - ct.start);
    } else if (c.type === 'intervals') {
      details.pieces = c.pieces; details.times = ct.times.map(fmtTime);
      var work = ct.times.reduce(function (a, b) { return a + b; }, 0);
      result = fmtTime(work) + ' work (' + details.times.join(', ') + ')';
    }
    var row = baseRow('circuit');
    row.rowId = (session.circuit && session.circuit.rowId) || uid();
    row.circuit = c.title; row.result = result; row.details = JSON.stringify(details); row.notes = get('ct-notes');
    upsertRow(row);
    session.circuit = { rowId: row.rowId, result: result }; persist(); ct = null; toast('Circuit saved'); render();
  }

  /* ---------- rendering ---------- */
  function render() {
    document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === view); });
    if (view === 'program') main.innerHTML = renderProgram();
    else if (view === 'settings') main.innerHTML = renderSettings();
    else main.innerHTML = session ? renderSession() : renderPicker();
    updateSync();
    if (ct && ct.state === 'running') tickCircuit();
  }

  function opts(n, sel, label) { var s = ''; for (var i = 1; i <= n; i++) s += '<option value="' + i + '"' + (Number(sel) === i ? ' selected' : '') + '>' + label(i) + '</option>'; return s; }

  function renderPicker() {
    var p = phaseOf(settings.phase);
    if (Number(settings.week) > p.weeks) settings.week = p.weeks;
    var ctx = { deload: p.deloadWeeks.indexOf(Number(settings.week)) >= 0, comp: !!settings.comp };
    var preview = p.days[settings.day].map(function (b) {
      if (b.type === 'circuit') return '<li><b>' + b.label + '</b> ' + esc(b.circuit.title) + '</li>';
      return '<li><b>' + b.label + '</b> ' + b.items.map(function (ex) {
        var s = Engine.suggestStart(ex, log, cfg, ctx);
        return esc(ex.name) + ' <span class="muted">' + rx(ex) + (s ? ' · ' + s.weight + ' kg' : '') + '</span>';
      }).join(' + ') + '</li>';
    }).join('');
    return '<section class="card picker">' +
      '<h2>Start a session</h2>' +
      '<div class="row3">' +
      '<label>Phase<select data-set="phase">' + opts(3, settings.phase, function (i) { return i + ' – ' + phaseOf(i).name; }) + '</select></label>' +
      '<label>Week<select data-set="week">' + opts(p.weeks, settings.week, function (i) { return 'Week ' + i + (p.deloadWeeks.indexOf(i) >= 0 ? ' (deload)' : ''); }) + '</select></label>' +
      '<label>Day<select data-set="day">' + opts(2, settings.day, function (i) { return 'Day ' + i; }) + '</select></label>' +
      '</div>' +
      '<label class="toggle"><input type="checkbox" data-set="comp"' + (settings.comp ? ' checked' : '') + '> Competition week (−1 increment on start weights)</label>' +
      (ctx.deload ? '<p class="badge warn">Deload week – start weights −' + Math.round(cfg.deloadPct * 100) + '%</p>' : '') +
      '<button class="primary big" data-act="start">Start Phase ' + p.id + ' · Week ' + settings.week + ' · Day ' + settings.day + '</button>' +
      '<ul class="preview">' + preview + '</ul></section>';
  }

  function legend() {
    return '<div class="legend"><span class="l1">1 Didn\'t complete</span><span class="l2">2 Shaky form</span><span class="l3">3 Comfortable</span><span class="l4">4 Conquered</span></div>';
  }

  function renderSession() {
    var p = phaseOf(session.phase), ctx = ctxFor(session), blocks = p.days[session.day];
    var h = '<section class="card head"><div><h2>Phase ' + p.id + ' · ' + esc(p.name) + '</h2><p class="muted">Week ' + session.week + ' · Day ' + session.day + ' · ' + session.date + '</p></div>' +
      '<div>' + (ctx.deload ? '<span class="badge warn">Deload</span>' : '') + (ctx.comp ? '<span class="badge">Comp week</span>' : '') + '</div></section>';
    h += legend();
    h += renderWarmup();
    blocks.forEach(function (b) { h += b.type === 'circuit' ? renderCircuit(b) : renderBlock(b); });
    h += '<div class="endbar"><button class="ghost" data-act="discard">Discard</button><button class="primary" data-act="finish">Finish session</button></div>';
    return h;
  }

  function renderWarmup() {
    var pool = PROGRAM.WARMUP_POOLS[session.day], r = rng(session.seed);
    var list = pick(pool.shoulder, pool.pick.shoulder, r).concat(pick(pool.lower, pool.pick.lower, r));
    return '<section class="card"><div class="bh"><h3>Warm-up</h3><button class="ghost sm" data-act="shuffle">Shuffle</button></div>' +
      '<p class="muted">' + pool.pick.shoulder + ' shoulder + ' + pool.pick.lower + ' lower</p>' +
      list.map(function (id) {
        var w = PROGRAM.WARMUPS[id], done = session.warmDone[id];
        return '<label class="wu' + (done ? ' done' : '') + '"><input type="checkbox" data-act="wu" data-id="' + id + '"' + (done ? ' checked' : '') + '><span>' + esc(w.name) + '</span><span class="muted">' + w.rx + '</span></label>';
      }).join('') + '</section>';
  }

  function renderBlock(b) {
    var h = '<section class="card block t-' + b.type + '"><div class="bh"><h3>' + esc(b.label) + '</h3>' + (b.type !== 'single' ? '<span class="tag">' + (b.type === 'core' ? 'Core pair' : 'Superset') + '</span>' : '') + '</div>';
    if (b.station) h += '<p class="station">📍 ' + esc(b.station) + '</p>';
    b.items.forEach(function (ex, idx) { h += renderExercise(ex, b.type === 'single' ? '' : String.fromCharCode(97 + idx)); });
    return h + '</section>';
  }

  function renderExercise(ex, tag) {
    var sets = session.sets[ex.id] || [], s = session.starts[ex.id];
    var h = '<div class="ex"><div class="exh"><div class="exn">' + (tag ? '<span class="lt">' + tag + '</span>' : '') + esc(ex.name) + '</div><div class="rx">' + rx(ex) + '</div></div>';
    if (ex.loaded) {
      h += '<p class="sug">' + (s ? '<b>Start ' + s.weight + ' kg</b> · ' + esc(s.why) : 'No history yet – pick a comfortable weight and the ratings take it from there') +
        ' <span class="muted">(±' + Engine.incFor(cfg, ex.equip) + ' kg steps)</span></p>';
      if (s && s.flag) h += '<p class="flag">⚠ ' + esc(s.flag) + '</p>';
    }
    if (ex.note) h += '<p class="note">' + esc(ex.note) + '</p>';
    h += '<div class="sets">';
    sets.forEach(function (st, i) {
      h += '<div class="set' + (st.rating ? ' done r' + st.rating : '') + '"><span class="sn">' + (i + 1) + '</span>';
      if (ex.loaded) h += '<label class="fld"><input type="number" inputmode="decimal" step="0.25" min="0" data-act="w" data-ex="' + ex.id + '" data-i="' + i + '" value="' + (st.weight == null ? '' : st.weight) + '" placeholder="–"><span>kg</span></label>';
      h += '<label class="fld"><input type="number" inputmode="numeric" min="0" data-act="reps" data-ex="' + ex.id + '" data-i="' + i + '" value="' + esc(st.reps) + '"><span>' + unitLabel(ex) + '</span></label>';
      h += '<div class="rate">';
      for (var n = 1; n <= 4; n++) h += '<button class="rb n' + n + (st.rating === n ? ' on' : '') + '" data-act="rate" data-ex="' + ex.id + '" data-i="' + i + '" data-n="' + n + '">' + n + '</button>';
      h += '</div></div>';
      if (ex.loaded && st.rating && st.reason && i < sets.length - 1) h += '<p class="why">→ ' + sets[i + 1].weight + ' kg · ' + esc(st.reason) + (sets[i + 1].edited ? ' (you changed it)' : '') + '</p>';
    });
    return h + '</div></div>';
  }

  function renderCircuit(b) {
    var c = b.circuit, h = '<section class="card circuit"><div class="bh"><h3>Circuit</h3><span class="tag">' + c.type.toUpperCase() + '</span></div><h4>' + esc(c.title) + '</h4>';
    if (session.circuit && !ct) {
      return h + '<p class="result">✓ ' + esc(session.circuit.result) + '</p><button class="ghost sm" data-act="ct-start">Redo</button></section>';
    }
    if (!ct) {
      h += circuitOverview(c);
      return h + '<button class="primary big" data-act="ct-start">Start ' + (c.type === 'intervals' ? 'piece 1' : 'timer') + '</button></section>';
    }
    if (ct.state === 'running') {
      h += '<div class="clock" id="ct-clock">0:00</div>';
      if (c.type === 'emom') h += '<div class="ctmain" id="ct-main"></div><div class="muted center" id="ct-sub"></div>';
      if (c.type === 'amrap') {
        var reps = c.start + c.step * ct.rounds;
        h += '<div class="ctmain">Round ' + (ct.rounds + 1) + ': ' + reps + ' each</div><div class="muted center">' + c.movements.map(esc).join(' → ') + '</div>' +
          '<button class="primary big" data-act="ct-round">Round done ✓</button><p class="muted center">' + ct.rounds + ' rounds completed</p>';
      }
      if (c.type === 'fortime') {
        h += '<ol class="steps">' + c.steps.map(function (s, i) { return '<li class="' + (i < ct.step ? 'past' : i === ct.step ? 'cur' : '') + '">' + esc(s) + (ct.splits[i] ? ' <span class="muted">' + fmtTime(ct.splits[i]) + '</span>' : '') + '</li>'; }).join('') + '</ol>' +
          '<button class="primary big" data-act="ct-next">Done: ' + esc(c.steps[ct.step]) + ' →</button>';
      }
      if (c.type === 'intervals') {
        var p = c.pieces[ct.times.length];
        h += '<div class="ctmain">' + (ct.mode === 'work' ? 'ROW ' + p + ' ' + c.unit : 'REST – then ' + p + ' ' + c.unit) + '</div>' +
          '<ol class="steps">' + c.pieces.map(function (x, i) { return '<li class="' + (i < ct.times.length ? 'past' : i === ct.times.length ? 'cur' : '') + '">' + x + ' ' + c.unit + (ct.times[i] ? ' <span class="muted">' + fmtTime(ct.times[i]) + '</span>' : '') + '</li>'; }).join('') + '</ol>' +
          (ct.mode === 'work' ? '<button class="primary big" data-act="ct-piece">Finished ' + p + ' ' + c.unit + ' ✓</button>' : '<p class="muted center">Next piece starts automatically</p>');
      }
      return h + '<button class="ghost sm" data-act="ct-abort">Stop timer</button></section>';
    }
    // done – result form
    h += '<p class="result">Time\'s up – log it</p>';
    if (c.type === 'emom') {
      c.stations.forEach(function (s, i) { if (s.load) h += '<label class="line">' + esc(s.load) + ' (kg)<input id="ct-sload-' + i + '" type="number" inputmode="decimal"></label>'; });
      h += '<label class="line">Minutes completed as prescribed<input id="ct-done" type="number" value="' + c.minutes + '"></label>';
    }
    if (c.type === 'amrap') {
      h += '<p><b>' + ct.rounds + ' full rounds</b></p><label class="line">Extra reps in the unfinished round<input id="ct-partial" type="number" inputmode="numeric" value="0"></label>' +
        '<label class="line">Box option<select id="ct-option"><option>Box Jump</option><option>Step-up</option></select></label>';
    }
    if (c.type === 'fortime') h += '<p><b>Total ' + fmtTime(ct.endAt - ct.start) + '</b></p>';
    if (c.type === 'intervals') h += '<p><b>' + ct.times.map(fmtTime).join(' · ') + '</b></p>';
    (c.loads || []).forEach(function (l, i) { h += '<label class="line">' + esc(l) + ' (kg)<input id="ct-load-' + i + '" type="number" inputmode="decimal"></label>'; });
    h += '<label class="line">Notes<input id="ct-notes" type="text" placeholder="optional"></label>';
    return h + '<button class="primary big" data-act="ct-save">Save circuit</button></section>';
  }

  function circuitOverview(c) {
    if (c.type === 'emom') return '<ol class="steps">' + c.stations.map(function (s, i) { return '<li>Min ' + (i + 1) + ': ' + esc(s.rx) + ' ' + esc(s.name) + '</li>'; }).join('') + '</ol><p class="muted">' + c.minutes + ' minutes – ' + c.minutes / c.stations.length + ' rounds.</p>';
    if (c.type === 'amrap') return '<p>' + c.movements.map(esc).join(' · ') + '</p><p class="muted">' + esc(c.note) + '</p>';
    if (c.type === 'fortime') return '<ol class="steps">' + c.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    if (c.type === 'intervals') return '<p>' + c.pieces.join(' · ') + ' ' + c.unit + '</p><p class="muted">Rest after each piece for as long as it took. Timer runs the rests and starts the next piece for you.</p>';
    return '';
  }

  function cell(b) {
    if (!b) return '<td class="muted">—</td>';
    if (b.type === 'circuit') {
      var c = b.circuit, lines = c.type === 'emom' ? c.stations.map(function (s, i) { return 'Min ' + (i + 1) + ': ' + s.rx + ' ' + s.name; })
        : c.type === 'amrap' ? [c.movements.join(', '), '3-6-9-12… reps'] : c.type === 'fortime' ? ['Skips 10→40→10 with 1→4→1 farmers carry laps'] : [c.pieces.join(' / ') + ' ' + c.unit + ', rest = work'];
      return '<td><b>' + esc(c.title) + '</b><br><span class="muted">' + lines.map(esc).join('<br>') + '</span></td>';
    }
    return '<td>' + b.items.map(function (e) { return esc(e.name) + ' <span class="muted">' + rx(e) + '</span>'; }).join('<br>') +
      (b.station ? '<br><span class="station">📍 ' + esc(b.station) + '</span>' : '') + '</td>';
  }

  function renderProgram() {
    var order = ['Main 1', 'Main 2', 'Main 3', 'Main 4', 'Superset A', 'Superset B', 'Core', 'Circuit'];
    var h = '<section class="card"><h2>Program</h2><p class="muted">Rate every set 1–4. Target is <b>3 – completed comfortably</b>. Weights adjust set to set and session to session.</p></section>';
    PROGRAM.PHASES.forEach(function (p) {
      var d1 = p.days[1], d2 = p.days[2];
      function find(days, l) { return days.filter(function (b) { return b.label === l; })[0]; }
      h += '<section class="card"><h3>Phase ' + p.id + ' – ' + esc(p.name) + ' (' + p.weeks + ' weeks' + (p.deloadWeeks.length ? ', week ' + p.deloadWeeks.join(', ') + ' deload' : '') + ')</h3><div class="tw"><table><thead><tr><th></th><th>Day 1</th><th>Day 2</th></tr></thead><tbody>';
      h += '<tr><th>Warm-up</th><td>2 shoulder + 1 lower, 2×10 (random)</td><td>1 shoulder + 2 lower, 2×10 (random)</td></tr>';
      order.forEach(function (l) {
        var a = find(d1, l), b = find(d2, l);
        if (a || b) h += '<tr><th>' + l + '</th>' + cell(a) + cell(b) + '</tr>';
      });
      h += '</tbody></table></div></section>';
    });
    h += '<section class="card"><h3>Warm-up pools</h3>';
    [1, 2].forEach(function (d) {
      var pool = PROGRAM.WARMUP_POOLS[d];
      h += '<p><b>Day ' + d + '</b> – shoulder: ' + pool.shoulder.map(function (id) { return esc(PROGRAM.WARMUPS[id].name); }).join(', ') +
        '<br>lower: ' + pool.lower.map(function (id) { return esc(PROGRAM.WARMUPS[id].name); }).join(', ') + '</p>';
    });
    return h + '</section>';
  }

  function renderSettings() {
    return '<section class="card"><h2>Settings</h2>' +
      '<label class="line">Athlete<input data-set="athlete" value="' + esc(settings.athlete) + '"></label>' +
      '<label class="line">Apps Script web-app URL<input data-set="url" value="' + esc(settings.url) + '" placeholder="https://script.google.com/macros/s/…/exec"></label>' +
      '<label class="line">Token (optional)<input data-set="token" value="' + esc(settings.token) + '"></label>' +
      '<div class="btnrow"><button class="primary" data-act="pull">Pull from sheet</button><button class="ghost" data-act="push">Sync now</button></div>' +
      '<p class="muted">' + log.filter(function (r) { return r.kind !== 'circuit'; }).length + ' sets stored on this device · ' + queue.length + ' waiting to sync' +
      (settings.lastSync ? ' · last sync ' + new Date(settings.lastSync).toLocaleString() : '') + '</p>' +
      (syncState.error ? '<p class="flag">Last error: ' + esc(syncState.error) + '</p>' : '') +
      '</section><section class="card"><h3>Device data</h3><p class="muted">Clearing removes this device\'s copy only. Anything synced stays in the sheet and comes back with "Pull from sheet".</p>' +
      '<button class="ghost danger" data-act="clear">Clear local data</button></section>';
  }

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act],[data-view]'); if (!t) return;
    if (t.dataset.view) { view = t.dataset.view; render(); window.scrollTo(0, 0); return; }
    var a = t.dataset.act, ex = t.dataset.ex, i = Number(t.dataset.i), n = Number(t.dataset.n);
    if (a === 'start') startSession();
    else if (a === 'rate') rate(ex, i, n);
    else if (a === 'pickreps') { closeModal(); finishRate(EXS[ex], i, 1, n); }
    else if (a === 'closemodal') closeModal();
    else if (a === 'shuffle') { session.seed = Math.floor(Math.random() * 1e9); session.warmDone = {}; persist(); render(); }
    else if (a === 'finish') finishSession();
    else if (a === 'discard') discardSession();
    else if (a === 'ct-start') startCircuit();
    else if (a === 'ct-round') ctAction('round');
    else if (a === 'ct-next') ctAction('next');
    else if (a === 'ct-piece') ctAction('piece');
    else if (a === 'ct-abort') ctAction('abort');
    else if (a === 'ct-save') saveCircuit();
    else if (a === 'rest-skip') { rest.end = 0; tickRest(); }
    else if (a === 'rest-add') { rest.end += 15000; tickRest(); }
    else if (a === 'pull') pull(true);
    else if (a === 'push') { flush(); toast(queue.length ? 'Syncing…' : 'Nothing waiting'); }
    else if (a === 'clear') {
      if (queue.length && !confirm(queue.length + ' rows have not synced and will be lost. Clear anyway?')) return;
      if (!confirm('Clear all local data on this device?')) return;
      log = []; queue = []; session = null; save(K.log, log); save(K.queue, queue); save(K.session, null); render();
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset.set) {
      var k = t.dataset.set;
      settings[k] = t.type === 'checkbox' ? t.checked : (k === 'phase' || k === 'week' || k === 'day') ? Number(t.value) : t.value.trim();
      if (k === 'phase') settings.week = 1;
      saveSettings(); if (k === 'url') flush();
      if (view === 'session') render();
      return;
    }
    var a = t.dataset.act; if (!a || !session) return;
    if (a === 'wu') { session.warmDone[t.dataset.id] = t.checked; persist(); t.closest('.wu').classList.toggle('done', t.checked); return; }
    var ex = EXS[t.dataset.ex], i = Number(t.dataset.i), st = session.sets[t.dataset.ex][i];
    if (a === 'w') { st.weight = t.value === '' ? null : Number(t.value); st.edited = t.value !== ''; }
    if (a === 'reps') st.reps = t.value === '' ? ex.reps : Number(t.value);
    recalc(ex);
    if (st.rating) logSet(ex, i);
    persist(); render();
  });

  window.addEventListener('online', flush);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { flush(); if (ct && ct.state === 'running') tickCircuit(); } });

  render();
  if (settings.url) pull(false).then(flush);
})();

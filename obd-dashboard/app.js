/* Dashboard UI: layout, tiles, polling, alerts, logging, trouble codes. */
(function () {
  'use strict';
  const { PIDS, toDisplay, rangeToDisplay, rangeFromDisplay, SerialTransport, BleTransport, DemoTransport, ELM327 } = window.OBD;
  const $ = s => document.querySelector(s);
  const LS_LAYOUT = 'obd.layout.v1', LS_SETTINGS = 'obd.settings.v1';
  const HISTORY_MS = 60000;

  // Thresholds and ranges are stored in metric base units, converted only for display
  const DEFAULT_LAYOUT = [
    { pid: '0C', type: 'gauge', size: 3, min: 0, max: 7000, alertDir: 'above', warn: 6000, crit: 6500 },
    { pid: '0D', type: 'digital', size: 2 },
    { pid: '05', type: 'gauge', size: 1, min: 40, max: 130, alertDir: 'above', warn: 105, crit: 115 },
    { pid: 'RV', type: 'digital', size: 1, alertDir: 'below', warn: 12.2, crit: 11.8 },
    { pid: '11', type: 'bar', size: 1 },
    { pid: '04', type: 'bar', size: 1 },
    { pid: '0D', type: 'graph', size: 2 },
    { pid: '2F', type: 'bar', size: 1, alertDir: 'below', warn: 15, crit: 8 },
    { pid: '0F', type: 'digital', size: 1 },
  ];
  const DEFAULT_SETTINGS = { units: 'metric', baud: 38400, wakeLock: true, sound: false };

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  let layout = load(LS_LAYOUT, null) || clone(DEFAULT_LAYOUT);
  let settings = Object.assign({}, DEFAULT_SETTINGS, load(LS_SETTINGS, {}));
  let uid = 1;
  layout.forEach(t => t.id = uid++);

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function saveLayout() { localStorage.setItem(LS_LAYOUT, JSON.stringify(layout.map(({ id, ...t }) => t))); }
  function saveSettings() { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); }

  // ---------- Live state ----------
  let elm = null, connected = false, editing = false;
  const values = {};       // pid -> { v, t, lo, hi, hist: [{t, v}], misses }
  const unsupported = new Set();
  let recording = null, wakeLock = null;

  function record(pid, v) {
    const now = Date.now();
    const s = values[pid] || (values[pid] = { hist: [], lo: Infinity, hi: -Infinity, misses: 0 });
    s.v = v; s.t = now; s.misses = 0;
    s.lo = Math.min(s.lo, v); s.hi = Math.max(s.hi, v);
    s.hist.push({ t: now, v });
    while (s.hist.length && s.hist[0].t < now - HISTORY_MS) s.hist.shift();
  }

  // ---------- Helpers ----------
  const def = t => PIDS[t.pid];
  const tileMin = t => t.min != null && t.min !== '' ? +t.min : def(t).min;
  const tileMax = t => t.max != null && t.max !== '' ? +t.max : def(t).max;
  const fmt = (pidDef, v) => {
    if (v == null || isNaN(v)) return '—';
    const d = Math.abs(v) >= 1000 ? 0 : pidDef.dec;
    return v.toFixed(d);
  };
  function disp(t, v) { return toDisplay(def(t), v, settings.units); }

  function alertState(t, v) {
    if (v == null) return null;
    const above = (t.alertDir || 'above') === 'above';
    const hit = th => th != null && th !== '' && (above ? v >= +th : v <= +th);
    if (hit(t.crit)) return 'crit';
    if (hit(t.warn)) return 'warn';
    return null;
  }
  function badgeText(t, state) {
    const arrow = (t.alertDir || 'above') === 'above' ? '▲ ' : '▼ ';
    const word = (t.alertDir || 'above') === 'above' ? 'HIGH' : 'LOW';
    return state === 'crit' ? '⛔ ' + arrow + word : '⚠ ' + arrow + word;
  }

  function toast(msg, ms) {
    const el = $('#toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, ms || 3500);
  }
  function setStatus(text, cls) {
    $('#statusText').textContent = text;
    $('#status').className = 'status ' + (cls || '');
  }

  // ---------- SVG gauge ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  const A0 = 150, SWEEP = 240;
  function polar(cx, cy, r, deg) { const a = deg * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function arc(cx, cy, r, d0, d1) {
    if (d1 - d0 < 0.01) d1 = d0 + 0.01;
    const [x0, y0] = polar(cx, cy, r, d0), [x1, y1] = polar(cx, cy, r, d1);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  function gaugeSvg(t) {
    const lo = tileMin(t), hi = tileMax(t);
    const frac = v => Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1)));
    const deg = v => A0 + frac(v) * SWEEP;
    // Zone ticks on the outside ring show where warning / critical begin
    let zones = '';
    const above = (t.alertDir || 'above') === 'above';
    const zone = (th, color) => {
      if (th == null || th === '') return;
      const d = deg(+th);
      zones += `<path d="${above ? arc(100, 100, 92, d, A0 + SWEEP) : arc(100, 100, 92, A0, d)}" stroke="${color}" stroke-width="3" fill="none"/>`;
    };
    zone(t.warn, 'var(--warning)'); zone(t.crit, 'var(--critical)');
    const u = disp(t, 0).unit;
    return `<svg viewBox="0 0 200 175" role="img" aria-label="${labelOf(t)} gauge">
      <path d="${arc(100, 100, 80, A0, A0 + SWEEP)}" stroke="var(--track)" stroke-width="14" fill="none" stroke-linecap="round"/>
      ${zones}
      <path class="g-val" d="" stroke="var(--series-1)" stroke-width="14" fill="none" stroke-linecap="round"/>
      <text class="g-num" x="100" y="102" text-anchor="middle" fill="var(--text-primary)" font-size="38" font-weight="700" style="font-variant-numeric:tabular-nums">—</text>
      <text x="100" y="126" text-anchor="middle" fill="var(--text-secondary)" font-size="14">${u}</text>
      <text x="${polar(100, 100, 80, A0)[0] + 4}" y="172" text-anchor="middle" fill="var(--text-secondary)" font-size="12">${fmt(def(t), rangeToDisplay(def(t), lo, settings.units))}</text>
      <text x="${polar(100, 100, 80, A0 + SWEEP)[0] - 4}" y="172" text-anchor="middle" fill="var(--text-secondary)" font-size="12">${fmt(def(t), rangeToDisplay(def(t), hi, settings.units))}</text>
    </svg>`;
  }
  function labelOf(t) { return t.label || def(t).short; }

  // ---------- Tile rendering ----------
  function buildGrid() {
    const grid = $('#grid');
    grid.innerHTML = '';
    grid.classList.toggle('editing', editing);
    for (const t of layout) {
      const el = document.createElement('section');
      el.className = 'tile s' + (t.size || 1);
      el.dataset.id = t.id;
      el.draggable = editing;
      el.innerHTML = `
        <div class="head"><span class="label">${escapeHtml(labelOf(t))}</span><span class="badge" hidden></span></div>
        <div class="tools">
          <button data-act="left" title="Move earlier" aria-label="Move earlier">◀</button>
          <button data-act="right" title="Move later" aria-label="Move later">▶</button>
          <button data-act="edit" title="Edit tile" aria-label="Edit tile">✎</button>
          <button data-act="del" title="Remove tile" aria-label="Remove tile">✕</button>
        </div>
        <div class="body"></div>`;
      const body = el.querySelector('.body');
      if (t.type === 'gauge') body.innerHTML = gaugeSvg(t);
      else if (t.type === 'digital') body.innerHTML = `<div class="digital"><div class="v">—</div><div class="u">${disp(t, 0).unit}</div></div>`;
      else if (t.type === 'bar') {
        body.innerHTML = `<div class="barw"><div><span class="v">—</span><span class="u">${disp(t, 0).unit}</span></div>
          <div class="bartrack"><div class="barfill" style="width:0%"></div></div>
          <div class="barscale"><span>${fmt(def(t), rangeToDisplay(def(t), tileMin(t), settings.units))}</span><span>${fmt(def(t), rangeToDisplay(def(t), tileMax(t), settings.units))}</span></div></div>`;
      } else if (t.type === 'graph') {
        body.innerHTML = `<svg class="graph"></svg><div class="tip" hidden></div>`;
        attachGraphHover(el, t);
      }
      grid.appendChild(el);
    }
    updateTiles();
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  const lastAlert = {};
  function updateTiles() {
    for (const el of document.querySelectorAll('.tile')) {
      const t = layout.find(x => x.id == el.dataset.id);
      if (!t) continue;
      const s = values[t.pid];
      const v = s ? s.v : null;
      const body = el.querySelector('.body');
      if (unsupported.has(t.pid) && v == null) {
        if (!body.querySelector('.na')) body.innerHTML = '<div class="na">Not reported by this car</div>';
        continue;
      }
      const d = v == null ? { value: null } : disp(t, v);
      const state = alertState(t, v);
      el.classList.toggle('warn', state === 'warn');
      el.classList.toggle('crit', state === 'crit');
      const badge = el.querySelector('.badge');
      badge.hidden = !state;
      if (state) { badge.className = 'badge ' + state; badge.textContent = badgeText(t, state); }
      if (state === 'crit' && settings.sound && connected) beep(t.id);

      const frac = v == null ? 0 : Math.max(0, Math.min(1, (v - tileMin(t)) / (tileMax(t) - tileMin(t) || 1)));
      const color = state === 'crit' ? 'var(--critical)' : state === 'warn' ? 'var(--warning)' : 'var(--series-1)';
      if (t.type === 'gauge') {
        const p = el.querySelector('.g-val');
        p.setAttribute('d', v == null ? '' : arc(100, 100, 80, A0, A0 + frac * SWEEP));
        p.setAttribute('stroke', color);
        el.querySelector('.g-num').textContent = fmt(def(t), d.value);
      } else if (t.type === 'digital') {
        el.querySelector('.v').textContent = fmt(def(t), d.value);
      } else if (t.type === 'bar') {
        el.querySelector('.v').textContent = fmt(def(t), d.value);
        const f = el.querySelector('.barfill');
        f.style.width = (frac * 100).toFixed(1) + '%';
        f.style.background = color;
      } else if (t.type === 'graph') {
        drawGraph(el, t, s);
      }
    }
    if (!$('#tableView').hidden) updateTable();
  }

  // ---------- Graph ----------
  function graphGeom(el) {
    const svg = el.querySelector('svg.graph');
    const w = svg.clientWidth || 300, h = svg.clientHeight || 140;
    return { svg, w, h, padL: 40, padR: 8, padT: 8, padB: 18 };
  }
  function drawGraph(el, t, s) {
    const g = graphGeom(el);
    const lo = tileMin(t), hi = tileMax(t);
    const now = Date.now();
    const x = tm => g.padL + (1 - (now - tm) / HISTORY_MS) * (g.w - g.padL - g.padR);
    const y = v => g.padT + (1 - (v - lo) / (hi - lo || 1)) * (g.h - g.padT - g.padB);
    const dlo = fmt(def(t), rangeToDisplay(def(t), lo, settings.units)), dhi = fmt(def(t), rangeToDisplay(def(t), hi, settings.units));
    let path = '';
    if (s && s.hist.length) {
      path = s.hist.map((p, i) => (i ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + Math.max(g.padT, Math.min(g.h - g.padB, y(p.v))).toFixed(1)).join(' ');
    }
    let th = '';
    for (const [k, c] of [['warn', 'var(--warning)'], ['crit', 'var(--critical)']]) {
      if (t[k] != null && t[k] !== '') { const yy = y(+t[k]); if (yy >= g.padT && yy <= g.h - g.padB) th += `<line x1="${g.padL}" x2="${g.w - g.padR}" y1="${yy}" y2="${yy}" stroke="${c}" stroke-dasharray="4 4" stroke-width="1"/>`; }
    }
    const mid = (g.padT + g.h - g.padB) / 2;
    g.svg.setAttribute('viewBox', `0 0 ${g.w} ${g.h}`);
    g.svg.innerHTML = `
      <line x1="${g.padL}" x2="${g.w - g.padR}" y1="${g.padT}" y2="${g.padT}" stroke="var(--grid)"/>
      <line x1="${g.padL}" x2="${g.w - g.padR}" y1="${mid}" y2="${mid}" stroke="var(--grid)"/>
      <line x1="${g.padL}" x2="${g.w - g.padR}" y1="${g.h - g.padB}" y2="${g.h - g.padB}" stroke="#444"/>
      <text x="${g.padL - 6}" y="${g.padT + 4}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${dhi}</text>
      <text x="${g.padL - 6}" y="${g.h - g.padB + 4}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${dlo}</text>
      <text x="${g.padL}" y="${g.h - 3}" font-size="11" fill="var(--text-secondary)">−60 s</text>
      <text x="${g.w - g.padR}" y="${g.h - 3}" text-anchor="end" font-size="11" fill="var(--text-secondary)">now · ${s && s.v != null ? fmt(def(t), disp(t, s.v).value) + ' ' + disp(t, 0).unit : '—'}</text>
      ${th}
      <path d="${path}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <g class="cross"></g>`;
    if (el._hoverX != null) drawCross(el, t, el._hoverX);
  }
  function drawCross(el, t, px) {
    const s = values[t.pid], g = graphGeom(el), tip = el.querySelector('.tip'), cross = el.querySelector('.cross');
    if (!s || !s.hist.length || !cross) return;
    const now = Date.now();
    const tm = now - (1 - (px - g.padL) / (g.w - g.padL - g.padR)) * HISTORY_MS;
    let best = s.hist[0];
    for (const p of s.hist) if (Math.abs(p.t - tm) < Math.abs(best.t - tm)) best = p;
    const lo = tileMin(t), hi = tileMax(t);
    const x = g.padL + (1 - (now - best.t) / HISTORY_MS) * (g.w - g.padL - g.padR);
    const y = Math.max(g.padT, Math.min(g.h - g.padB, g.padT + (1 - (best.v - lo) / (hi - lo || 1)) * (g.h - g.padT - g.padB)));
    cross.innerHTML = `<line x1="${x}" x2="${x}" y1="${g.padT}" y2="${g.h - g.padB}" stroke="#777" stroke-width="1"/>
      <circle cx="${x}" cy="${y}" r="5" fill="var(--series-1)" stroke="var(--surface-1)" stroke-width="2"/>`;
    tip.hidden = false;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
    tip.textContent = `${fmt(def(t), disp(t, best.v).value)} ${disp(t, 0).unit} · ${((now - best.t) / 1000).toFixed(0)} s ago`;
  }
  function attachGraphHover(el, t) {
    const body = el.querySelector('.body');
    const move = e => {
      const r = body.getBoundingClientRect();
      const cx = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
      el._hoverX = Math.max(40, Math.min(r.width - 8, cx));
      drawCross(el, t, el._hoverX);
    };
    const leave = () => { el._hoverX = null; el.querySelector('.tip').hidden = true; const c = el.querySelector('.cross'); if (c) c.innerHTML = ''; };
    body.addEventListener('pointermove', move);
    body.addEventListener('pointerleave', leave);
  }

  // ---------- Table view ----------
  function updateTable() {
    const pids = [...new Set(Object.keys(values).concat(layout.map(t => t.pid)))];
    $('#tableBody').innerHTML = pids.map(pid => {
      const d = PIDS[pid], s = values[pid];
      const show = v => s && isFinite(v) ? fmt(d, toDisplay(d, v, settings.units).value) : '—';
      const unit = toDisplay(d, 0, settings.units).unit;
      const reading = unsupported.has(pid) && !s ? 'Not reported' : show(s && s.v) + ' ' + unit;
      return `<tr><td>${d.name}</td><td>${reading}</td><td>${show(s && s.lo)}</td><td>${show(s && s.hi)}</td><td>${pid === 'RV' ? 'ATRV' : '01 ' + pid}</td></tr>`;
    }).join('');
  }

  // ---------- Alerts ----------
  let audio;
  function beep(id) {
    const now = Date.now();
    if (lastAlert[id] && now - lastAlert[id] < 5000) return;
    lastAlert[id] = now;
    try {
      audio = audio || new AudioContext();
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.35);
    } catch (e) {}
  }

  // ---------- Connection & polling ----------
  async function connect(kind) {
    const transport = kind === 'ble' ? new BleTransport() : kind === 'serial' ? new SerialTransport(+settings.baud) : new DemoTransport();
    try {
      setStatus('Connecting…', 'busy');
      await transport.connect();
      elm = new ELM327(transport);
      transport.onClose(() => connected && disconnect('Adapter disconnected'));
      await elm.init(msg => setStatus(msg, 'busy'));
      unsupported.clear();
      if (elm.supported.size) for (const pid of Object.keys(PIDS)) if (!PIDS[pid].special && !elm.supported.has(pid)) unsupported.add(pid);
      connected = true;
      setStatus(transport.label + (elm.protocol ? ' · ' + elm.protocol.replace(/^AUTO,\s*/, '') : ''), 'on');
      $('#btnConnect').textContent = 'Disconnect';
      $('#btnConnect').classList.remove('primary');
      if (settings.wakeLock && 'wakeLock' in navigator) { try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } catch (e) {} }
      pollLoop();
    } catch (e) {
      setStatus('Not connected');
      try { await transport.close(); } catch (_) {}
      elm = null;
      if (e && e.name !== 'NotFoundError') toast(e.message || String(e), 6000); // NotFoundError = user closed the picker
    }
  }

  async function disconnect(reason) {
    connected = false;
    const e = elm; elm = null;
    if (e) try { await e.close(); } catch (_) {}
    if (wakeLock) { try { wakeLock.release(); } catch (_) {} wakeLock = null; }
    setStatus(reason || 'Not connected');
    $('#btnConnect').textContent = 'Connect';
    $('#btnConnect').classList.add('primary');
    if (reason) toast(reason);
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function pollLoop() {
    let cycle = 0, errors = 0;
    while (connected && elm) {
      const pids = [...new Set(layout.map(t => t.pid))];
      if (recording) for (const p of recording.pids) if (!pids.includes(p)) pids.push(p);
      for (const pid of pids) {
        if (!connected || !elm) return;
        if (elm.dtcBusy) await elm.dtcBusy;
        const d = PIDS[pid];
        if (unsupported.has(pid)) continue;
        if (!d.fast && cycle % 5 !== 0 && values[pid]) continue; // slow values every 5th cycle
        try {
          const v = await elm.read(pid);
          errors = 0;
          if (v == null) {
            const s = values[pid] || (values[pid] = { hist: [], lo: Infinity, hi: -Infinity, misses: 0 });
            if (++s.misses >= 3 && s.v == null) unsupported.add(pid);
          } else record(pid, v);
        } catch (e) {
          if (++errors > 8) { disconnect('Lost contact with the adapter'); return; }
        }
      }
      if (recording) {
        recording.rows.push([new Date().toISOString()].concat(recording.pids.map(p => {
          const s = values[p];
          return s && s.v != null ? toDisplay(PIDS[p], s.v, settings.units).value.toFixed(PIDS[p].dec) : '';
        })));
        $('#btnRecord').textContent = '■ Stop (' + recording.rows.length + ')';
      }
      cycle++;
      await sleep(10);
    }
  }
  setInterval(updateTiles, 200);

  // ---------- Recording ----------
  function toggleRecord() {
    const btn = $('#btnRecord');
    if (!recording) {
      if (!connected) return toast('Connect first, then record.');
      const pids = [...new Set(layout.map(t => t.pid))];
      recording = { pids, rows: [], start: new Date() };
      btn.classList.add('rec'); btn.textContent = '■ Stop (0)';
      return;
    }
    const r = recording; recording = null;
    btn.classList.remove('rec'); btn.textContent = '● Record';
    if (!r.rows.length) return toast('Nothing recorded.');
    const head = ['time'].concat(r.pids.map(p => `${PIDS[p].name} (${toDisplay(PIDS[p], 0, settings.units).unit})`));
    const csv = [head].concat(r.rows).map(row => row.map(c => /[",]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c).join(',')).join('\n');
    download(`obd-log-${r.start.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`, csv, 'text/csv');
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Trouble codes ----------
  const DTC_INFO = {
    P0100: 'Mass air flow sensor circuit', P0101: 'Mass air flow sensor range / performance', P0113: 'Intake air temp sensor high input',
    P0128: 'Coolant below thermostat regulating temperature', P0130: 'O2 sensor circuit (bank 1 sensor 1)', P0133: 'O2 sensor slow response (bank 1 sensor 1)',
    P0171: 'System too lean (bank 1)', P0172: 'System too rich (bank 1)', P0174: 'System too lean (bank 2)', P0175: 'System too rich (bank 2)',
    P0300: 'Random / multiple cylinder misfire', P0301: 'Cylinder 1 misfire', P0302: 'Cylinder 2 misfire', P0303: 'Cylinder 3 misfire', P0304: 'Cylinder 4 misfire',
    P0325: 'Knock sensor circuit', P0335: 'Crankshaft position sensor circuit', P0340: 'Camshaft position sensor circuit',
    P0401: 'EGR flow insufficient', P0420: 'Catalyst efficiency below threshold (bank 1)', P0430: 'Catalyst efficiency below threshold (bank 2)',
    P0440: 'EVAP system malfunction', P0442: 'EVAP small leak detected', P0455: 'EVAP large leak detected', P0456: 'EVAP very small leak detected',
    P0500: 'Vehicle speed sensor', P0505: 'Idle control system', P0562: 'System voltage low', P0700: 'Transmission control system malfunction',
  };
  const DTC_SYSTEM = { P: 'Powertrain', C: 'Chassis', B: 'Body', U: 'Network' };

  async function readDtc() {
    const body = $('#dtcBody');
    if (!connected) { body.innerHTML = '<p class="muted">Connect to your car first.</p>'; return; }
    body.innerHTML = '<p class="muted">Reading…</p>';
    let done; elm.dtcBusy = new Promise(r => done = r);
    try {
      const codes = await elm.readDTCs();
      body.innerHTML = codes.length
        ? codes.map(c => `<div class="dtc"><b>${c}</b><span>${DTC_INFO[c] || DTC_SYSTEM[c[0]] + (c[1] === '0' ? ' (generic code)' : ' (maker-specific code)')}</span></div>`).join('')
          + '<p class="muted small">Search the code with your car make for details, maker-specific codes mean different things per brand.</p>'
        : '<p>✓ No stored trouble codes.</p>';
    } catch (e) { body.innerHTML = '<p class="muted">Could not read codes: ' + escapeHtml(e.message) + '</p>'; }
    finally { done(); elm && (elm.dtcBusy = null); }
  }
  async function clearDtc() {
    if (!connected) return;
    if (!confirm('Clear all trouble codes?\n\nThis turns off the check engine light and resets the emissions readiness monitors, the fault comes back if it is still there. Best done with the ignition on and the engine off.')) return;
    let done; elm.dtcBusy = new Promise(r => done = r);
    try { const ok = await elm.clearDTCs(); toast(ok ? 'Codes cleared.' : 'The car did not confirm the clear.'); }
    catch (e) { toast('Clear failed: ' + e.message); }
    finally { done(); elm && (elm.dtcBusy = null); }
    readDtc();
  }

  // ---------- Tile editor ----------
  let editingTile = null;
  function openTileEditor(t) {
    editingTile = t;
    const f = $('#tileForm');
    $('#tileTitle').textContent = t ? 'Edit tile' : 'Add tile';
    $('#tilePid').innerHTML = Object.keys(PIDS).map(p =>
      `<option value="${p}">${PIDS[p].name}${unsupported.has(p) ? ' (not reported by this car)' : ''}</option>`).join('');
    const src = t || { pid: '0C', type: 'gauge', size: 1 };
    fillTileForm(f, src);
    f.pid.onchange = () => fillTileForm(f, Object.assign({}, readTileForm(f), { pid: f.pid.value, min: '', max: '', warn: '', crit: '' }));
    $('#dlgTile').showModal();
  }
  function fillTileForm(f, t) {
    const d = PIDS[t.pid], sys = settings.units, conv = v => v == null || v === '' ? '' : +rangeToDisplay(d, +v, sys).toFixed(2);
    f.pid.value = t.pid; f.type.value = t.type; f.label.value = t.label || ''; f.size.value = t.size || 1;
    f.min.value = conv(t.min != null && t.min !== '' ? t.min : d.min);
    f.max.value = conv(t.max != null && t.max !== '' ? t.max : d.max);
    f.alertDir.value = t.alertDir || 'above';
    f.warn.value = conv(t.warn); f.crit.value = conv(t.crit);
    $('#tileUnitsNote').textContent = 'Numbers are in ' + toDisplay(d, 0, sys).unit + '.';
  }
  function readTileForm(f) {
    const d = PIDS[f.pid.value], sys = settings.units;
    const back = v => v === '' ? '' : +rangeFromDisplay(d, +v, sys).toFixed(3);
    return { pid: f.pid.value, type: f.type.value, label: f.label.value.trim(), size: +f.size.value,
      min: back(f.min.value), max: back(f.max.value), alertDir: f.alertDir.value, warn: back(f.warn.value), crit: back(f.crit.value) };
  }
  $('#dlgTile').addEventListener('close', () => {
    if ($('#dlgTile').returnValue !== 'save') return;
    const data = readTileForm($('#tileForm'));
    if (data.min !== '' && data.max !== '' && data.min >= data.max) return toast('Max has to be larger than min.');
    if (editingTile) Object.assign(editingTile, data);
    else layout.push(Object.assign({ id: uid++ }, data));
    saveLayout(); buildGrid();
  });

  // ---------- Edit mode, drag & drop ----------
  function setEditing(on) {
    editing = on;
    $('#editBar').hidden = !on;
    $('#btnEdit').classList.toggle('primary', on);
    buildGrid();
  }
  $('#grid').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const id = +b.closest('.tile').dataset.id, i = layout.findIndex(t => t.id === id);
    const act = b.dataset.act;
    if (act === 'edit') return openTileEditor(layout[i]);
    if (act === 'del') layout.splice(i, 1);
    if (act === 'left' && i > 0) [layout[i - 1], layout[i]] = [layout[i], layout[i - 1]];
    if (act === 'right' && i < layout.length - 1) [layout[i + 1], layout[i]] = [layout[i], layout[i + 1]];
    saveLayout(); buildGrid();
  });
  let dragId = null;
  $('#grid').addEventListener('dragstart', e => { const el = e.target.closest('.tile'); if (!el) return; dragId = +el.dataset.id; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
  $('#grid').addEventListener('dragend', () => document.querySelectorAll('.tile').forEach(t => t.classList.remove('dragging', 'dropbefore')));
  $('#grid').addEventListener('dragover', e => {
    if (dragId == null) return;
    e.preventDefault();
    document.querySelectorAll('.tile').forEach(t => t.classList.remove('dropbefore'));
    const el = e.target.closest('.tile'); if (el && +el.dataset.id !== dragId) el.classList.add('dropbefore');
  });
  $('#grid').addEventListener('drop', e => {
    e.preventDefault();
    const el = e.target.closest('.tile');
    if (dragId == null) return;
    const from = layout.findIndex(t => t.id === dragId);
    const [moved] = layout.splice(from, 1);
    const to = el ? layout.findIndex(t => t.id === +el.dataset.id) : layout.length;
    layout.splice(to < 0 ? layout.length : to, 0, moved);
    dragId = null; saveLayout(); buildGrid();
  });

  // ---------- Settings ----------
  function openSettings() {
    const f = $('#settingsForm');
    f.units.value = settings.units; f.baud.value = String(settings.baud);
    f.wakeLock.checked = settings.wakeLock; f.sound.checked = settings.sound;
    $('#dlgSettings').showModal();
  }
  $('#dlgSettings').addEventListener('close', () => {
    if ($('#dlgSettings').returnValue !== 'save') return;
    const f = $('#settingsForm');
    settings = { units: f.units.value, baud: +f.baud.value, wakeLock: f.wakeLock.checked, sound: f.sound.checked };
    saveSettings(); buildGrid();
  });
  $('#btnExport').onclick = () => download('obd-layout.json', JSON.stringify(layout.map(({ id, ...t }) => t), null, 2), 'application/json');
  $('#btnImport').onclick = () => $('#fileImport').click();
  $('#fileImport').onchange = async e => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(data) || !data.every(t => PIDS[t.pid])) throw new Error('bad file');
      layout = data.map(t => Object.assign({ id: uid++ }, t));
      saveLayout(); buildGrid(); toast('Layout imported.');
    } catch (err) { toast('That file is not a dashboard layout.'); }
    e.target.value = '';
  };

  // ---------- Wiring ----------
  $('#btnConnect').onclick = () => connected ? disconnect() : $('#dlgConnect').showModal();
  $('#dlgConnect').addEventListener('close', () => {
    const v = $('#dlgConnect').returnValue;
    if (['ble', 'serial', 'demo'].includes(v)) connect(v);
  });
  $('#btnEdit').onclick = () => setEditing(!editing);
  $('#btnDone').onclick = () => setEditing(false);
  $('#btnAdd').onclick = () => openTileEditor(null);
  $('#btnReset').onclick = () => { if (confirm('Reset to the default layout?')) { layout = clone(DEFAULT_LAYOUT).map(t => Object.assign({ id: uid++ }, t)); saveLayout(); buildGrid(); } };
  $('#btnRecord').onclick = toggleRecord;
  $('#btnDtc').onclick = () => { $('#dlgDtc').showModal(); readDtc(); };
  $('#btnDtcRead').onclick = readDtc;
  $('#btnDtcClear').onclick = clearDtc;
  $('#btnTable').onclick = () => { const tv = $('#tableView'); tv.hidden = !tv.hidden; $('#btnTable').classList.toggle('primary', !tv.hidden); updateTable(); };
  $('#btnSettings').onclick = openSettings;
  $('#btnFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {});
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && connected && settings.wakeLock && 'wakeLock' in navigator && !wakeLock) {
      try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } catch (e) {}
    }
  });
  window.addEventListener('resize', () => updateTiles());

  buildGrid();
  if (new URLSearchParams(location.search).has('demo')) connect('demo');
})();

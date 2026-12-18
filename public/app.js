/* PlateauBreaker frontend — demo-first, Hevy OAuth when configured. */
(function () {
  'use strict';
  const A = window.PBAnalytics;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  const state = {
    mode: 'demo', // 'demo' | 'live' (which data is on screen)
    connected: false, // Hevy OAuth session exists (even if account has no workouts yet)
    username: null,
    workouts: [],
    histories: new Map(),
    balance: [],
    plan: null,
    selectedExercise: null,
    config: { configured: false },
  };

  function banner(msg, kind) {
    const b = $('banner');
    if (!msg) { b.className = 'banner hidden'; return; }
    b.textContent = msg;
    b.className = 'banner ' + (kind || '');
  }

  /* ---------- SVG charts (no dependencies) ---------- */
  function lineChart(points, opts) {
    const W = 560, H = 230, pad = { l: 46, r: 14, t: 16, b: 30 };
    if (points.length < 2) return '<p class="hint">Not enough sessions yet.</p>';
    const xs = points.map((p) => p.x.getTime());
    const ys = points.map((p) => p.y);
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    let yMin = Math.min(...ys), yMax = Math.max(...ys);
    const yPad = (yMax - yMin) * 0.18 || 5; yMin -= yPad; yMax += yPad;
    const X = (t) => pad.l + ((t - xMin) / Math.max(1, xMax - xMin)) * (W - pad.l - pad.r);
    const Y = (v) => H - pad.b - ((v - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);
    const line = points.map((p, i) => (i ? 'L' : 'M') + X(p.x.getTime()).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join(' ');
    const area = line + ` L${X(xMax).toFixed(1)} ${H - pad.b} L${X(xMin).toFixed(1)} ${H - pad.b} Z`;
    const grid = [0, 0.5, 1].map((f) => {
      const v = yMin + f * (yMax - yMin), y = Y(v);
      return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" stroke="#26334d" stroke-dasharray="3 5"/>
              <text x="${pad.l - 8}" y="${y + 4}" fill="#64748f" font-size="11" text-anchor="end">${Math.round(v)}</text>`;
    }).join('');
    const dots = points.map((p) =>
      `<circle cx="${X(p.x.getTime())}" cy="${Y(p.y)}" r="3.2" fill="${opts.color}" stroke="#0b0f17" stroke-width="1.2"><title>${fmtDate(p.x)} — ${p.label}</title></circle>`).join('');
    // plateau shading: last 4 sessions region
    let shade = '';
    if (opts.shadeFrom) {
      const sx = X(opts.shadeFrom.getTime());
      shade = `<rect x="${sx}" y="${pad.t}" width="${Math.max(0, W - pad.r - sx)}" height="${H - pad.t - pad.b}" fill="rgba(248,113,113,.08)"/>
               <text x="${sx + 6}" y="${pad.t + 14}" fill="#f87171" font-size="11" font-weight="700">plateau zone</text>`;
    }
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.aria || 'chart')}">
      ${grid}${shade}
      <path d="${area}" fill="${opts.color}22"/>
      <path d="${line}" fill="none" stroke="${opts.color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <text x="${pad.l}" y="${H - 8}" fill="#64748f" font-size="11">${fmtDate(points[0].x)}</text>
      <text x="${W - pad.r}" y="${H - 8}" fill="#64748f" font-size="11" text-anchor="end">${fmtDate(points[points.length - 1].x)}</text>
    </svg>`;
  }

  function barChart(buckets) {
    const W = 560, H = 230, pad = { l: 52, r: 10, t: 16, b: 30 };
    const max = Math.max(...buckets.map((b) => b.volume), 1);
    const bw = (W - pad.l - pad.r) / buckets.length;
    const bars = buckets.map((b, i) => {
      const h = (b.volume / max) * (H - pad.t - pad.b);
      const x = pad.l + i * bw + 2, y = H - pad.b - h;
      const recent = i >= buckets.length - 4;
      return `<rect x="${x}" y="${y}" width="${bw - 4}" height="${h}" rx="3"
                fill="${recent ? '#22d3a5' : '#33507f'}"><title>Week of ${fmtDate(b.start)} — ${b.volume.toLocaleString()} kg · ${b.sessions} sessions</title></rect>`;
    }).join('');
    const grid = [0, 0.5, 1].map((f) => {
      const v = max * f, y = H - pad.b - f * (H - pad.t - pad.b);
      return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" stroke="#26334d" stroke-dasharray="3 5"/>
              <text x="${pad.l - 8}" y="${y + 4}" fill="#64748f" font-size="11" text-anchor="end">${Math.round(v / 1000)}t</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly volume chart">${grid}${bars}
      <text x="${pad.l}" y="${H - 8}" fill="#64748f" font-size="11">${fmtDate(buckets[0].start)}</text>
      <text x="${W - pad.r}" y="${H - 8}" fill="#64748f" font-size="11" text-anchor="end">${fmtDate(buckets[buckets.length - 1].start)}</text></svg>`;
  }

  /* ---------- Rendering ---------- */
  function statusPill(status) {
    const labels = { progressing: '▲ Progressing', slowing: '● Slowing', plateau: '■ Plateau', regressing: '▼ Regressing', new: 'New' };
    return `<span class="pill pill-${status}">${labels[status] || status}</span>`;
  }

  function renderAll() {
    const workouts = state.workouts;
    state.histories = A.exerciseHistory(workouts);
    state.balance = A.muscleBalance(workouts, 28);
    const cons = A.consistency(workouts);
    const analyzed = [...state.histories.values()]
      .map((h) => ({ h, p: A.detectPlateau(h.points) }))
      .sort((a, b) => b.h.points.length - a.h.points.length);
    const stalled = analyzed.filter((x) => x.p.status === 'plateau' || x.p.status === 'regressing')
      .sort((a, b) => (b.p.weeksStuck || 0) - (a.p.weeksStuck || 0));
    const progressing = analyzed.filter((x) => x.p.status === 'progressing');

    // hero + stats
    if (stalled.length) {
      $('hero-headline').textContent =
        `${stalled[0].h.name.replace(/\s*\(.*\)/, '')} has stalled for ~${Math.max(1, Math.round(stalled[0].p.weeksStuck))} weeks. Here's the evidence — and the fix.`;
    } else {
      $('hero-headline').textContent = 'No plateaus detected. Keep pushing — here is your next session.';
    }
    $('stat-grid').innerHTML = [
      { num: cons.totalSessions, lbl: 'Sessions analyzed', sub: `over ${cons.spanWeeks} weeks`, cls: 'accent' },
      { num: cons.perWeek + '/wk', lbl: 'Training frequency', sub: `${cons.weekStreak}-week streak`, cls: 'good' },
      { num: stalled.length, lbl: 'Lifts stalled', sub: stalled.map((s) => s.h.name.replace(/\s*\(.*\)/, '')).join(', ') || 'none', cls: stalled.length ? 'bad' : 'good' },
      { num: progressing.length, lbl: 'Lifts progressing', sub: progressing.slice(0, 3).map((s) => s.h.name.replace(/\s*\(.*\)/, '')).join(', ') || '—', cls: 'good' },
    ].map((s) => `<div class="stat"><div class="num ${s.cls}">${esc(s.num)}</div><div class="lbl">${esc(s.lbl)}</div><div class="sub">${esc(s.sub)}</div></div>`).join('');

    // exercise selector (main lifts first)
    const sel = $('exercise-select');
    const names = analyzed.map((x) => x.h.name);
    if (!state.selectedExercise || !names.includes(state.selectedExercise)) {
      state.selectedExercise = (stalled[0] && stalled[0].h.name) || names[0];
    }
    sel.innerHTML = names.map((n) => `<option ${n === state.selectedExercise ? 'selected' : ''}>${esc(n)}</option>`).join('');
    renderExerciseChart();

    // volume
    const buckets = A.weeklyVolume(workouts, 16);
    $('chart-volume').innerHTML = barChart(buckets);
    const recentVol = buckets.slice(-4).reduce((a, b) => a + b.volume, 0) / 4;
    const priorVol = buckets.slice(-8, -4).reduce((a, b) => a + b.volume, 0) / 4;
    const volDelta = priorVol ? Math.round(((recentVol - priorVol) / priorVol) * 100) : 0;
    $('volume-meta').innerHTML =
      `<span>Last 4 weeks avg <b>${Math.round(recentVol).toLocaleString()} kg/wk</b></span>
       <span>vs prior 4 weeks <b>${volDelta >= 0 ? '+' : ''}${volDelta}%</b></span>`;

    // lift table
    $('lift-table').querySelector('tbody').innerHTML = analyzed.map(({ h, p }) => `
      <tr data-exercise="${esc(h.name)}" class="${h.name === state.selectedExercise ? 'selected' : ''}">
        <td><b>${esc(h.name)}</b><br><span class="hint">${esc(h.muscle)}</span></td>
        <td>${statusPill(p.status)}</td>
        <td><b>${p.bestE1rm != null ? p.bestE1rm + ' kg' : '—'}</b></td>
        <td>${p.lastTop ? `${p.lastTop.weightKg} kg × ${p.lastTop.reps}` : '—'}</td>
        <td>${p.gainPct != null ? (p.gainPct >= 0 ? '+' : '') + p.gainPct + '%' : '—'}</td>
        <td>${p.slopePerWeek != null ? (p.slopePerWeek >= 0 ? '+' : '') + p.slopePerWeek + ' kg/wk' : '—'}</td>
        <td>${p.sessions}</td>
      </tr>`).join('');
    document.querySelectorAll('#lift-table tbody tr').forEach((row) => {
      row.addEventListener('click', () => {
        state.selectedExercise = row.dataset.exercise;
        sel.value = state.selectedExercise;
        renderExerciseChart();
        document.querySelectorAll('#lift-table tbody tr').forEach((r) =>
          r.classList.toggle('selected', r.dataset.exercise === state.selectedExercise));
      });
    });

    // recommendations
    const recs = A.coachRecommendations(state.histories);
    $('recs').innerHTML = recs.length ? recs.map((r) => `
      <article class="rec ${r.status}">
        <h4>${esc(r.headline)}</h4>
        <p>${esc(r.detail)}</p>
        <div class="action">🎯 ${esc(r.action)}</div>
        <div class="conf">Confidence: ${esc(r.confidence)} · based on your logged top sets</div>
      </article>`).join('')
      : '<p class="hint">Log a few more sessions and recommendations will appear here.</p>';

    // muscle balance
    const maxSets = Math.max(...state.balance.map((b) => b.setsPerWeek), 1);
    $('muscle-balance').innerHTML = state.balance.map((b) => `
      <div class="muscle-row">
        <span>${esc(b.muscle)}</span>
        <div class="muscle-bar"><div class="muscle-fill ${b.verdict === 'undertrained' ? 'under' : b.verdict === 'very high' ? 'high' : ''}"
          style="width:${Math.round((b.setsPerWeek / maxSets) * 100)}%"></div></div>
        <span class="muscle-verdict">${b.setsPerWeek}/wk · ${esc(b.verdict)}</span>
      </div>`).join('') +
      '<p class="hint" style="margin-top:10px">Sweet spot for growth is roughly 10–20 hard sets per muscle per week.</p>';

    // consistency heatmap (16 weeks × 7 days)
    const daySet = new Set(workouts.map((w) => {
      const d = new Date(w.date); d.setHours(0, 0, 0, 0); return d.getTime();
    }));
    const lastMonday = A.startOfWeek(cons.lastDate || new Date());
    let hm = '';
    for (let w = 15; w >= 0; w--) {
      hm += '<div class="hm-week">';
      for (let d = 0; d < 7; d++) {
        const day = new Date(lastMonday); day.setDate(day.getDate() - w * 7 + d);
        const future = day > new Date();
        hm += `<div class="hm-cell ${daySet.has(day.getTime()) ? 'on' : ''} ${future ? 'future' : ''}" title="${fmtDate(day)}"></div>`;
      }
      hm += '</div>';
    }
    $('heatmap').innerHTML = hm;
    $('consistency-meta').innerHTML =
      `<span><b>${cons.weekStreak}-week</b> streak</span><span><b>${cons.perWeek}</b> sessions/wk (last 4 wks)</span>
       <span>Last session <b>${cons.lastDate ? fmtDate(cons.lastDate) : '—'}</b></span>`;

    generatePlan(false);
  }

  function renderExerciseChart() {
    const h = state.histories.get(state.selectedExercise);
    if (!h) return;
    const p = A.detectPlateau(h.points);
    const points = h.points.map((pt) => ({
      x: pt.date, y: pt.e1rm,
      label: `e1RM ${pt.e1rm} kg (top ${pt.topWeight}×${pt.topReps})`,
    }));
    const shadeFrom = (p.status === 'plateau' || p.status === 'regressing') && h.points.length >= 4
      ? h.points[h.points.length - 4].date : null;
    $('chart-e1rm').innerHTML = lineChart(points, {
      color: p.status === 'progressing' ? '#34d399' : p.status === 'slowing' ? '#fbbf24' : '#f87171',
      shadeFrom, aria: h.name + ' estimated 1RM trend',
    });
    $('exercise-meta').innerHTML =
      `<span>${statusPill(p.status)}</span>
       <span>Best e1RM <b>${p.bestE1rm} kg</b></span>
       <span>Last top set <b>${p.lastTop.weightKg} kg × ${p.lastTop.reps}</b></span>
       <span>Δ last 4 <b>${p.gainPct >= 0 ? '+' : ''}${p.gainPct}%</b></span>`;
  }

  function generatePlan(scroll) {
    state.plan = A.generateNextSession(state.histories, state.balance);
    const plan = state.plan;
    if (!plan) { $('plan').innerHTML = '<p class="hint">Not enough data yet.</p>'; return; }
    $('plan').innerHTML = `
      <p class="plan-title">${esc(plan.title)}</p>
      <p class="plan-rationale">${esc(plan.rationale)}</p>
      ${plan.exercises.map((ex) => `
        <div class="plan-ex">
          <h4>${esc(ex.name)}<span class="muscle">${esc(ex.muscle)}</span></h4>
          ${ex.sets.map((s, i) => `
            <div class="set-row"><span class="n">Set ${i + 1}</span>
              <span class="load">${s.weightKg ? s.weightKg + ' kg' : 'Choose load'} × ${s.reps}</span>
              <span class="note">${esc(s.note || '')}</span></div>`).join('')}
        </div>`).join('')}`;
    if (scroll) $('plan-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- Data loading ---------- */
  // Single source of truth for badge + connect button, driven by
  // state.connected (OAuth session) and state.mode (data on screen).
  function updateConnectionUI() {
    const badge = $('mode-badge');
    const btn = $('btn-connect');
    if (state.connected) {
      const who = state.username ? ' · @' + state.username : '';
      badge.textContent = state.mode === 'live'
        ? 'Connected to Hevy' + who + ' · your data'
        : 'Connected to Hevy' + who + ' · demo preview';
      badge.className = 'badge badge-live';
      btn.textContent = 'Disconnect';
      btn.className = 'btn btn-ghost';
      btn.disabled = false;
    } else {
      badge.textContent = 'Demo data · 16 weeks';
      badge.className = 'badge badge-demo';
      btn.textContent = 'Connect Hevy';
      btn.className = 'btn btn-primary';
      btn.disabled = false;
    }
  }

  function loadDemo() {
    state.mode = 'demo';
    state.workouts = window.PBDemo.buildDemoWorkouts().map(A.normalizeWorkout);
    updateConnectionUI();
    renderAll();
  }

  // Best-effort username for the connected badge. Any failure (missing
  // read-profile scope, network, shape change) degrades silently to null.
  async function fetchUsername() {
    try {
      const res = await fetch('/api/hevy/user/info');
      if (!res.ok) return null;
      const data = await res.json();
      const name = data && (data.username || (data.user && data.user.username) || data.name);
      return typeof name === 'string' && name ? name : null;
    } catch (_) {
      return null;
    }
  }

  // Returns { empty: true } when the account simply has no workouts yet —
  // that is a successful connection, not an error. Throws (with .status)
  // only on a real API/session failure.
  async function loadLive() {
    // Page through workouts via the proxy (10 per page on Hevy API).
    const all = [];
    for (let page = 1; page <= 30; page++) {
      const res = await fetch(`/api/hevy/workouts?page=${page}&pageSize=10`);
      if (!res.ok) {
        const err = new Error('Hevy API returned ' + res.status);
        err.status = res.status;
        throw err;
      }
      const data = await res.json();
      const batch = data.workouts || [];
      all.push(...batch);
      if (batch.length < 10 || (data.page_count && page >= data.page_count)) break;
    }
    const workouts = all.map(A.normalizeWorkout).filter((w) => w.date);
    if (!workouts.length) return { empty: true };
    state.mode = 'live';
    state.workouts = workouts;
    updateConnectionUI();
    renderAll();
    return { empty: false };
  }

  async function fetchConfig() {
    try {
      const res = await fetch('/api/config');
      if (res.ok) state.config = await res.json();
    } catch (_) { /* static hosting / local file — demo only */ }
  }

  function connectHevy() {
    const c = state.config;
    if (!c.configured || !c.clientId) {
      banner('Hevy OAuth is not configured on this deployment yet (HEVY_CLIENT_ID / HEVY_CLIENT_SECRET). ' +
        'You are exploring the full Demo experience — every feature works. See README for the 5-minute OAuth setup.', 'warn');
      return;
    }
    const stateToken = Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem('pb_oauth_state', stateToken);
    const scopes = 'read-workout read-routine modify-routine read-exercise read-body-measurement';
    const url = 'https://hevy.com/oauth/authorize?client_id=' + encodeURIComponent(c.clientId) +
      '&redirect_uri=' + encodeURIComponent(c.redirectUri) +
      '&state=' + encodeURIComponent(stateToken) +
      '&scope=' + encodeURIComponent(scopes);
    window.location.href = url;
  }

  async function disconnectHevy() {
    const btn = $('btn-connect');
    btn.disabled = true; btn.textContent = 'Disconnecting…';
    try {
      await fetch('/api/oauth/disconnect', { method: 'POST' });
    } catch (_) { /* cookies may already be gone; reset UI regardless */ }
    state.connected = false;
    state.username = null;
    loadDemo();
    banner('Disconnected from Hevy. You are back to the demo data — reconnect any time.', 'ok');
  }

  function onConnectButton() {
    if (state.connected) disconnectHevy();
    else connectHevy();
  }

  async function writeToHevy() {
    if (!state.plan) return;
    if (state.mode !== 'live') {
      banner(state.connected
        ? 'You are connected, but this plan is based on demo data, so it is not written to your Hevy account. Log a few sessions in Hevy first — or use “Copy as text”.'
        : 'Demo mode: connect your Hevy account to write this plan as a routine — or use “Copy as text” and paste it anywhere.', 'warn');
      return;
    }
    const payload = A.planToHevyRoutine(state.plan);
    if (!payload.routine.exercises.length) {
      banner('This plan has no exercises with known Hevy template IDs, so it cannot be written automatically. Copy it as text instead.', 'warn');
      return;
    }
    const btn = $('btn-write-hevy');
    btn.disabled = true; btn.textContent = 'Writing…';
    try {
      const res = await fetch('/api/hevy/routines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Hevy API returned ' + res.status);
      banner(`✅ “${state.plan.title}” was created in your Hevy routines. Open the Hevy app and crush it.`, 'ok');
    } catch (e) {
      banner('Could not write the routine (' + e.message + '). Your plan is still here — copy it as text as a fallback.', 'err');
    } finally {
      btn.disabled = false; btn.textContent = 'Write to Hevy as routine';
    }
  }

  /* ---------- Wire up ---------- */
  $('btn-connect').addEventListener('click', onConnectButton);
  $('btn-generate').addEventListener('click', () => generatePlan(true));
  $('btn-how').addEventListener('click', () => {
    $('how-card').classList.toggle('hidden');
    $('how-card').scrollIntoView({ behavior: 'smooth' });
  });
  $('exercise-select').addEventListener('change', (e) => {
    state.selectedExercise = e.target.value;
    renderExerciseChart();
  });
  $('btn-copy-plan').addEventListener('click', async () => {
    if (!state.plan) return;
    try {
      await navigator.clipboard.writeText(A.planToText(state.plan));
      banner('📋 Plan copied to clipboard.', 'ok');
    } catch (_) {
      banner('Clipboard unavailable in this browser — select the plan text manually.', 'warn');
    }
  });
  $('btn-write-hevy').addEventListener('click', writeToHevy);

  // After a successful OAuth round-trip (or a returning visit with a live
  // session cookie): mark connected first, then load data. An account with
  // no workouts yet is a success state with demo preview, never a failure.
  async function enterConnectedState(announce) {
    state.connected = true;
    updateConnectionUI();
    state.username = await fetchUsername();
    updateConnectionUI();
    try {
      const result = await loadLive();
      if (result.empty) {
        updateConnectionUI(); // badge: Connected · demo preview
        if (announce) {
          banner('Connected! No workouts on this Hevy account yet — log a few sessions in Hevy ' +
            'and your analysis will appear here. Meanwhile, explore the demo data below.', 'ok');
        }
      } else if (announce) {
        banner('✅ Connected' + (state.username ? ' as @' + state.username : '') +
          ' — your Hevy history is loaded. This is your real data now.', 'ok');
      }
      return true;
    } catch (e) {
      if (e.status === 401) {
        // No (or expired) session — not actually connected.
        state.connected = false;
        state.username = null;
        updateConnectionUI();
        return false;
      }
      updateConnectionUI(); // still connected; demo data stays on screen
      if (announce) {
        banner('Connected to Hevy, but we could not load your workouts (' + e.message + '). ' +
          'Showing demo data instead — try Disconnect, then Connect again.', 'err');
      }
      return true;
    }
  }

  (async function init() {
    loadDemo(); // instant, complete experience for judges
    await fetchConfig();
    const params = new URLSearchParams(window.location.search);
    if (params.get('connected') === '1') {
      banner('Connected to Hevy — loading your training history…', 'ok');
      await enterConnectedState(true);
      history.replaceState(null, '', window.location.pathname);
    } else if (params.get('error')) {
      banner('Hevy connection did not complete (' + params.get('error') + '). Demo mode is fully available below.', 'warn');
      history.replaceState(null, '', window.location.pathname);
    } else if (state.config.configured) {
      // Returning visitor: silently restore a live session if cookies exist.
      // No session (401) or any hiccup leaves the demo untouched, no banner.
      await enterConnectedState(false);
    }
  })();
})();

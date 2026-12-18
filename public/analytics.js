/* PlateauBreaker analytics engine — pure functions, shared by browser + tests. */
(function (global) {
  'use strict';

  const MUSCLE_MAP = [
    [/bench|chest|fly|pec/i, 'Chest'],
    [/squat|leg press|lunge|hack/i, 'Quads'],
    [/deadlift|romanian|rdl|hip thrust|good morning/i, 'Posterior chain'],
    [/overhead|shoulder press|ohp|military|lateral raise/i, 'Shoulders'],
    [/row|pull.?up|pulldown|lat/i, 'Back'],
    [/curl|bicep/i, 'Biceps'],
    [/tricep|pushdown|skull|dip/i, 'Triceps'],
    [/calf/i, 'Calves'],
    [/leg curl|hamstring/i, 'Hamstrings'],
    [/plank|crunch|ab /i, 'Core'],
  ];

  function muscleFor(name) {
    for (const [re, m] of MUSCLE_MAP) if (re.test(name || '')) return m;
    return 'Other';
  }

  /** Epley estimated 1RM. */
  function epley(weightKg, reps) {
    if (!weightKg || !reps) return 0;
    if (reps === 1) return weightKg;
    return weightKg * (1 + reps / 30);
  }

  function parseDate(w) {
    const raw = w.start_time || w.startTime || w.date || w.created_at;
    const d = new Date(raw);
    return isNaN(d) ? null : d;
  }

  /**
   * Normalize a Hevy workout (or demo workout) into:
   * { id, title, date:Date, exercises:[{name, templateId, muscle, sets:[{weightKg,reps,rpe,type}]}] }
   * Hevy API shape: exercises[].title, sets[].weight_kg / reps / rpe / type.
   */
  function normalizeWorkout(w) {
    const exercises = (w.exercises || []).map((ex) => ({
      name: ex.title || ex.name || 'Exercise',
      templateId: ex.exercise_template_id || ex.templateId || null,
      muscle: ex.muscle || muscleFor(ex.title || ex.name),
      sets: (ex.sets || [])
        .map((s) => ({
          weightKg: Number(s.weight_kg != null ? s.weight_kg : s.weightKg) || 0,
          reps: Number(s.reps) || 0,
          rpe: s.rpe != null ? Number(s.rpe) : null,
          type: s.type || 'normal',
        }))
        .filter((s) => s.reps > 0),
    })).filter((ex) => ex.sets.length);
    return {
      id: w.id || null,
      title: w.title || 'Workout',
      date: parseDate(w),
      exercises,
    };
  }

  function workoutVolume(w) {
    let v = 0;
    for (const ex of w.exercises) for (const s of ex.sets) v += s.weightKg * s.reps;
    return v;
  }

  function bestSet(sets) {
    let best = null;
    for (const s of sets) {
      const e = epley(s.weightKg, s.reps);
      if (!best || e > best.e1rm) best = { ...s, e1rm: e };
    }
    return best;
  }

  /** Per-exercise history: [{date, e1rm, topWeight, topReps, volume, sets}] sorted asc. */
  function exerciseHistory(workouts) {
    const map = new Map();
    const sorted = [...workouts].filter((w) => w.date).sort((a, b) => a.date - b.date);
    for (const w of sorted) {
      for (const ex of w.exercises) {
        const b = bestSet(ex.sets);
        if (!b) continue;
        if (!map.has(ex.name)) map.set(ex.name, { name: ex.name, muscle: ex.muscle, templateId: ex.templateId, points: [] });
        const entry = map.get(ex.name);
        if (ex.templateId && !entry.templateId) entry.templateId = ex.templateId;
        entry.points.push({
          date: w.date,
          e1rm: round1(b.e1rm),
          topWeight: b.weightKg,
          topReps: b.reps,
          rpe: b.rpe,
          volume: Math.round(ex.sets.reduce((a, s) => a + s.weightKg * s.reps, 0)),
          sets: ex.sets.length,
          totalReps: ex.sets.reduce((a, s) => a + s.reps, 0),
        });
      }
    }
    return map;
  }

  function round1(x) { return Math.round(x * 10) / 10; }

  function linearSlope(points) {
    // points: [{x (days), y}] -> slope per week
    const n = points.length;
    if (n < 2) return 0;
    const mx = points.reduce((a, p) => a + p.x, 0) / n;
    const my = points.reduce((a, p) => a + p.y, 0) / n;
    let num = 0, den = 0;
    for (const p of points) { num += (p.x - mx) * (p.y - my); den += (p.x - mx) ** 2; }
    return den === 0 ? 0 : (num / den) * 7;
  }

  /**
   * Plateau detection for one exercise history.
   * Compares best e1RM of the last `window` sessions vs the best before them,
   * plus trend slope. Returns status: progressing | slowing | plateau | regressing | new
   */
  function detectPlateau(points, windowDays = 28) {
    if (points.length < 4) {
      return { status: 'new', sessions: points.length, gainPct: null, slopePerWeek: 0, weeksStuck: 0 };
    }
    // Recent = sessions in the last ~4 weeks (min 3, max 8), so twice-weekly
    // lifts are judged over the same time span as once-weekly lifts.
    const lastDate = points[points.length - 1].date;
    let cut = points.findIndex((pt) => (lastDate - pt.date) / 86400000 <= windowDays);
    if (cut < 0) cut = points.length - 3;
    cut = Math.min(Math.max(cut, points.length - 8), points.length - 3);
    if (cut < 1) cut = 1;
    const recent = points.slice(cut);
    const before = points.slice(0, cut);
    const recentBest = Math.max(...recent.map((p) => p.e1rm));
    const beforeBest = before.length ? Math.max(...before.map((p) => p.e1rm)) : recent[0].e1rm;
    const gainPct = beforeBest ? ((recentBest - beforeBest) / beforeBest) * 100 : 0;

    const t0 = points[0].date.getTime();
    const slope = linearSlope(points.slice(-8).map((p) => ({ x: (p.date.getTime() - t0) / 86400000, y: p.e1rm })));
    const slopePctPerWeek = recentBest ? (slope / recentBest) * 100 : 0;

    // weeks since last PR (session that set the all-time best before the recent window ended)
    let prIdx = 0;
    points.forEach((p, i) => { if (p.e1rm >= points[prIdx].e1rm) prIdx = i; });
    const last = points[points.length - 1];
    const weeksSincePR = Math.max(0, (last.date - points[prIdx].date) / (7 * 86400000));
    // Weeks since first getting within 1% of the all-time best — how long
    // the lifter has effectively been stuck at this level.
    const bestAll = Math.max(...points.map((pt) => pt.e1rm));
    const firstNearBest = points.find((pt) => pt.e1rm >= bestAll * 0.99);
    const weeksStuck = Math.max(0, (last.date - firstNearBest.date) / (7 * 86400000));

    let status;
    if (gainPct >= 1.5 && slopePctPerWeek > 0.15) status = 'progressing';
    else if (gainPct >= 0.5) status = 'slowing';
    else if (gainPct <= -1.5) status = 'regressing';
    else status = 'plateau';

    return {
      status,
      sessions: points.length,
      gainPct: round1(gainPct),
      slopePerWeek: round1(slope),
      slopePctPerWeek: round1(slopePctPerWeek * 10) / 10,
      weeksSincePR: round1(weeksSincePR),
      weeksStuck: round1(weeksStuck),
      currentE1rm: last.e1rm,
      bestE1rm: Math.max(...points.map((p) => p.e1rm)),
      lastTop: { weightKg: last.topWeight, reps: last.topReps, rpe: last.rpe },
    };
  }

  /** Weekly volume series (last `weeks` ISO-ish weeks ending at latest workout). */
  function weeklyVolume(workouts, weeks = 16) {
    const sorted = workouts.filter((w) => w.date).sort((a, b) => a.date - b.date);
    if (!sorted.length) return [];
    const end = startOfWeek(sorted[sorted.length - 1].date);
    const buckets = [];
    for (let i = weeks - 1; i >= 0; i--) {
      const start = new Date(end); start.setDate(start.getDate() - i * 7);
      buckets.push({ start, volume: 0, sessions: 0 });
    }
    for (const w of sorted) {
      const s = startOfWeek(w.date);
      const b = buckets.find((x) => x.start.getTime() === s.getTime());
      if (b) { b.volume += workoutVolume(w); b.sessions += 1; }
    }
    return buckets.map((b) => ({ start: b.start, volume: Math.round(b.volume), sessions: b.sessions }));
  }

  function startOfWeek(d) {
    const x = new Date(d); x.setHours(0, 0, 0, 0);
    const day = (x.getDay() + 6) % 7; // Monday = 0
    x.setDate(x.getDate() - day);
    return x;
  }

  /** Sets per muscle group over the last `days` days, with balance assessment. */
  function muscleBalance(workouts, days = 28) {
    const sorted = workouts.filter((w) => w.date).sort((a, b) => a.date - b.date);
    if (!sorted.length) return [];
    const latest = sorted[sorted.length - 1].date;
    const cutoff = new Date(latest.getTime() - days * 86400000);
    const counts = new Map();
    for (const w of sorted) {
      if (w.date < cutoff) continue;
      for (const ex of w.exercises) {
        counts.set(ex.muscle, (counts.get(ex.muscle) || 0) + ex.sets.length);
      }
    }
    const weeks = days / 7;
    return [...counts.entries()]
      .map(([muscle, sets]) => {
        const perWeek = sets / weeks;
        let verdict = 'optimal';
        if (perWeek < 6) verdict = 'undertrained';
        else if (perWeek < 10) verdict = 'maintenance+';
        else if (perWeek > 22) verdict = 'very high';
        return { muscle, sets, setsPerWeek: round1(perWeek), verdict };
      })
      .sort((a, b) => b.setsPerWeek - a.setsPerWeek);
  }

  /** Consistency: sessions/week, current weekly streak, total sessions, span weeks. */
  function consistency(workouts) {
    const sorted = workouts.filter((w) => w.date).sort((a, b) => a.date - b.date);
    if (!sorted.length) return { totalSessions: 0, perWeek: 0, weekStreak: 0, spanWeeks: 0, lastDate: null };
    const first = sorted[0].date, last = sorted[sorted.length - 1].date;
    const spanWeeks = Math.max(1, (last - first) / (7 * 86400000));
    const weekSet = new Set(sorted.map((w) => startOfWeek(w.date).getTime()));
    let streak = 0;
    let cursor = startOfWeek(last).getTime();
    while (weekSet.has(cursor)) { streak += 1; cursor -= 7 * 86400000; }
    // sessions in last 4 weeks
    const cutoff = last.getTime() - 28 * 86400000;
    const recent = sorted.filter((w) => w.date.getTime() >= cutoff).length;
    return {
      totalSessions: sorted.length,
      perWeek: round1(recent / 4),
      overallPerWeek: round1(sorted.length / spanWeeks),
      weekStreak: streak,
      spanWeeks: Math.round(spanWeeks),
      lastDate: last,
    };
  }

  const VARIATIONS = {
    Chest: ['Paused Bench Press', 'Incline Dumbbell Press', 'Close-Grip Bench Press', 'Spoto Press'],
    Quads: ['Pause Squat', 'Front Squat', 'Tempo Squat (3-1-0)', 'Leg Press'],
    'Posterior chain': ['Deficit Deadlift', 'Romanian Deadlift', 'Block Pull', 'Hip Thrust'],
    Shoulders: ['Seated Dumbbell Press', 'Push Press', 'Z Press', 'Lateral Raise'],
    Back: ['Chest-Supported Row', 'Weighted Pull-Up', 'Lat Pulldown', 'Meadows Row'],
    Biceps: ['Incline Dumbbell Curl', 'Preacher Curl', 'Hammer Curl'],
    Triceps: ['Overhead Cable Extension', 'Close-Grip Bench Press', 'Dips'],
    Hamstrings: ['Romanian Deadlift', 'Seated Leg Curl', 'Nordic Curl (assisted)'],
    Calves: ['Standing Calf Raise', 'Seated Calf Raise'],
    Core: ['Cable Crunch', 'Hanging Leg Raise'],
    Other: ['Tempo variation (3-1-0)', 'Paused variation'],
  };

  function roundToPlate(kg, step = 2.5) { return Math.round(kg / step) * step; }

  /**
   * Coach recommendations from plateau analysis. Each rec:
   * { exercise, muscle, status, headline, detail, action, confidence }
   */
  function coachRecommendations(histories) {
    const recs = [];
    for (const h of histories.values()) {
      const p = detectPlateau(h.points);
      if (p.status === 'new') continue;
      const vars = VARIATIONS[h.muscle] || VARIATIONS.Other;
      const top = p.lastTop;
      if (p.status === 'plateau') {
        const deloadKg = roundToPlate(top.weightKg * 0.9);
        recs.push({
          exercise: h.name, muscle: h.muscle, status: p.status, priority: 3,
          headline: `${h.name} has stalled for ~${Math.max(1, Math.round(p.weeksStuck))} weeks`,
          detail: `Best e1RM ${p.bestE1rm} kg hasn't moved (${p.gainPct >= 0 ? '+' : ''}${p.gainPct}% over the last 4 weeks, trend ${p.slopePerWeek} kg/week). Grinding the same top set rarely breaks a plateau — change the stimulus.`,
          action: `Run a 1-week deload at ${deloadKg} kg × ${top.reps} (RPE ≤6), then swap your second weekly slot to ${vars[0]} for 3 weeks and rebuild with double progression: add reps first, then +2.5 kg when you hit the top of the rep range on all sets.`,
          confidence: 'high',
        });
      } else if (p.status === 'regressing') {
        recs.push({
          exercise: h.name, muscle: h.muscle, status: p.status, priority: 4,
          headline: `${h.name} is trending down (${p.gainPct}%)`,
          detail: `Recent best e1RM is below your earlier best and the trend is ${p.slopePerWeek} kg/week. This usually signals accumulated fatigue, under-fueling, or too much junk volume — not a lack of effort.`,
          action: `Cut ${h.name} volume by ~40% for one week (keep intensity, drop sets), sleep 7.5h+, and retest. If it rebounds, your previous volume was above recoverable — cap weekly ${h.muscle} sets and progress load only.`,
          confidence: 'high',
        });
      } else if (p.status === 'slowing') {
        recs.push({
          exercise: h.name, muscle: h.muscle, status: p.status, priority: 2,
          headline: `${h.name} progress is slowing (+${p.gainPct}%)`,
          detail: `Still moving, but the rate has dropped. Before it fully stalls, add a small lever now while recovery is clearly adequate.`,
          action: `Add one back-off set at ${roundToPlate(top.weightKg * 0.85)} kg × ${top.reps + 2} after your top set, or add ${vars[1] || vars[0]} as an accessory for 3×8–12. Re-check in 3 weeks.`,
          confidence: 'medium',
        });
      } else if (p.status === 'progressing') {
        recs.push({
          exercise: h.name, muscle: h.muscle, status: p.status, priority: 1,
          headline: `${h.name} is progressing well (+${p.gainPct}%)`,
          detail: `e1RM trend +${p.slopePerWeek} kg/week with best ${p.bestE1rm} kg. Don't fix what works — milk this progression.`,
          action: `Keep adding load when your top set RPE ≤8: next target ${roundToPlate(top.weightKg + 2.5)} kg × ${top.reps}. Only change variables when two sessions in a row miss reps.`,
          confidence: 'high',
        });
      }
    }
    return recs.sort((a, b) => b.priority - a.priority);
  }

  /**
   * Generate next-session plan targeting the most-stalled lift + balanced accessories.
   * Returns { title, focus, rationale, exercises:[{name, muscle, templateId, sets:[{weightKg,reps,note}]}] }
   */
  function generateNextSession(histories, balance) {
    const analyzed = [...histories.values()]
      .map((h) => ({ h, p: detectPlateau(h.points) }))
      .filter((x) => x.p.status !== 'new')
      .sort((a, b) => {
        const rank = { regressing: 0, plateau: 1, slowing: 2, progressing: 3 };
        return rank[a.p.status] - rank[b.p.status];
      });
    if (!analyzed.length) return null;
    const focus = analyzed[0];
    const vars = VARIATIONS[focus.h.muscle] || VARIATIONS.Other;
    const top = focus.p.lastTop;
    const isStalled = focus.p.status === 'plateau' || focus.p.status === 'regressing';

    const exercises = [];
    if (isStalled) {
      exercises.push({
        name: focus.h.name, muscle: focus.h.muscle, templateId: focus.h.templateId,
        sets: [
          { weightKg: roundToPlate(top.weightKg * 0.9), reps: top.reps, note: 'Deload top set — RPE ≤6, perfect reps' },
          { weightKg: roundToPlate(top.weightKg * 0.82), reps: top.reps + 2, note: 'Back-off' },
          { weightKg: roundToPlate(top.weightKg * 0.82), reps: top.reps + 2, note: 'Back-off' },
        ],
      });
      exercises.push({
        name: vars[0], muscle: focus.h.muscle, templateId: null,
        sets: [1, 2, 3].map(() => ({ weightKg: roundToPlate(top.weightKg * 0.7), reps: 8, note: 'New stimulus — leave 2 reps in reserve' })),
      });
    } else {
      exercises.push({
        name: focus.h.name, muscle: focus.h.muscle, templateId: focus.h.templateId,
        sets: [
          { weightKg: roundToPlate(top.weightKg + 2.5), reps: top.reps, note: 'Top set — beat last week' },
          { weightKg: roundToPlate(top.weightKg * 0.88), reps: top.reps + 2, note: 'Back-off' },
          { weightKg: roundToPlate(top.weightKg * 0.88), reps: top.reps + 2, note: 'Back-off' },
          { weightKg: roundToPlate(top.weightKg * 0.8), reps: top.reps + 4, note: 'Pump set' },
        ],
      });
      exercises.push({
        name: vars[1] || vars[0], muscle: focus.h.muscle, templateId: null,
        sets: [1, 2, 3].map(() => ({ weightKg: roundToPlate(top.weightKg * 0.6), reps: 10, note: 'Accessory — controlled tempo' })),
      });
    }

    // Add work for the most undertrained muscle group (different from focus).
    const under = (balance || []).find((b) => b.verdict === 'undertrained' && b.muscle !== focus.h.muscle);
    if (under) {
      const uv = (VARIATIONS[under.muscle] || VARIATIONS.Other)[0];
      exercises.push({
        name: uv, muscle: under.muscle, templateId: null,
        sets: [1, 2, 3].map(() => ({ weightKg: 0, reps: 12, note: `${under.muscle} is at ${under.setsPerWeek} sets/week — bringing it up` })),
      });
    }

    return {
      title: `PlateauBreaker — ${focus.h.name} ${isStalled ? 'Reset' : 'Progression'}`,
      focus: focus.h.name,
      status: focus.p.status,
      rationale: isStalled
        ? `${focus.h.name} best e1RM (${focus.p.bestE1rm} kg) hasn't improved in ~${Math.max(1, Math.round(focus.p.weeksStuck))} weeks (${focus.p.gainPct}% last 4 weeks). This session deloads the main lift and introduces ${vars[0]} to change the stimulus.`
        : `${focus.h.name} is still progressing (+${focus.p.gainPct}%). This session adds +2.5 kg to the top set and keeps volume productive.`,
      exercises,
    };
  }

  function planToText(plan) {
    const lines = [plan.title, plan.rationale, ''];
    for (const ex of plan.exercises) {
      lines.push(ex.name);
      ex.sets.forEach((s, i) => {
        lines.push(`  Set ${i + 1}: ${s.weightKg ? s.weightKg + ' kg' : 'bodyweight / choose load'} × ${s.reps}${s.note ? ' — ' + s.note : ''}`);
      });
      lines.push('');
    }
    lines.push('Generated by PlateauBreaker — AI Coach for Hevy');
    return lines.join('\n');
  }

  /** Convert plan to Hevy POST /v1/routines payload (needs templateIds; skips unknown). */
  function planToHevyRoutine(plan) {
    const exercises = plan.exercises
      .filter((ex) => ex.templateId)
      .map((ex) => ({
        exercise_template_id: ex.templateId,
        superset_id: null,
        rest_seconds: 120,
        notes: ex.sets[0] && ex.sets[0].note ? ex.sets[0].note : '',
        sets: ex.sets.map((s) => ({
          type: 'normal',
          weight_kg: s.weightKg || null,
          reps: s.reps,
          distance_meters: null,
          duration_seconds: null,
          custom_metric: null,
        })),
      }));
    return { routine: { title: plan.title, folder_id: null, notes: plan.rationale, exercises } };
  }

  const api = {
    muscleFor, epley, normalizeWorkout, workoutVolume, exerciseHistory,
    detectPlateau, weeklyVolume, muscleBalance, consistency,
    coachRecommendations, generateNextSession, planToText, planToHevyRoutine,
    startOfWeek, roundToPlate, VARIATIONS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PBAnalytics = api;
})(typeof window !== 'undefined' ? window : globalThis);

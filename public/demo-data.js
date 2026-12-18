/* Deterministic, realistic demo training history: 16 weeks, 4 sessions/week.
   Story baked in: Bench + Overhead Press plateaued, Squat progressing,
   Deadlift slowing, arms undertrained — so every coach feature lights up. */
(function (global) {
  'use strict';

  // Small seeded RNG so the demo is identical on every load.
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  const rand = rng(20261218);
  const jitter = (amt) => (rand() * 2 - 1) * amt;
  const plate = (kg) => Math.round(kg / 2.5) * 2.5;

  // top-set weight trajectory per lift across 16 weeks
  function trajectory(start, weeklyGain, plateauFromWeek) {
    return (week) => {
      const effective = plateauFromWeek != null && week > plateauFromWeek
        ? plateauFromWeek + Math.sin(week) * 0.15 // grinding in place
        : week;
      return plate(start + weeklyGain * effective + jitter(1.2));
    };
  }

  const LIFTS = {
    bench:  { name: 'Bench Press (Barbell)',        muscle: 'Chest',           top: trajectory(82.5, 1.6, 8), reps: 5 },
    ohp:    { name: 'Overhead Press (Barbell)',     muscle: 'Shoulders',       top: trajectory(47.5, 0.8, 8),  reps: 6 },
    squat:  { name: 'Squat (Barbell)',              muscle: 'Quads',           top: trajectory(110, 2.2, null), reps: 5 },
    dead:   { name: 'Deadlift (Barbell)',           muscle: 'Posterior chain', top: trajectory(150, 2.6, 13),  reps: 4 },
    row:    { name: 'Bent Over Row (Barbell)',      muscle: 'Back',            top: trajectory(70, 1.1, null), reps: 8 },
    incline:{ name: 'Incline Bench Press (Dumbbell)', muscle: 'Chest',         top: trajectory(27.5, 0.85, null), reps: 10 },
    rdl:    { name: 'Romanian Deadlift (Barbell)',  muscle: 'Hamstrings',      top: trajectory(90, 1.8, null), reps: 8 },
    pulldown:{ name: 'Lat Pulldown (Cable)',        muscle: 'Back',            top: trajectory(62.5, 1.2, null), reps: 10 },
    lateral:{ name: 'Lateral Raise (Dumbbell)',     muscle: 'Shoulders',       top: trajectory(10, 0.22, null), reps: 14 },
    curl:   { name: 'Bicep Curl (Dumbbell)',        muscle: 'Biceps',          top: trajectory(14, 0.18, null), reps: 12 },
    pushdown:{ name: 'Triceps Pushdown (Cable)',    muscle: 'Triceps',         top: trajectory(27.5, 0.5, null), reps: 12 },
    legpress:{ name: 'Leg Press',                   muscle: 'Quads',           top: trajectory(180, 4, null), reps: 10 },
    calf:   { name: 'Standing Calf Raise',          muscle: 'Calves',          top: trajectory(70, 1.5, null), reps: 12 },
  };

  function setsFor(lift, week, main) {
    const topKg = lift.top(week);
    const reps = lift.reps;
    const sets = [{ weight_kg: topKg, reps, rpe: main ? 8.5 : 8, type: 'normal' }];
    const backoff = main ? 3 : 2;
    for (let i = 0; i < backoff; i++) {
      sets.push({
        weight_kg: plate(topKg * (main ? 0.88 : 0.9)),
        reps: reps + (i === backoff - 1 ? 2 : 1),
        rpe: 7.5 + i * 0.5,
        type: 'normal',
      });
    }
    return sets;
  }

  function buildDemoWorkouts() {
    const workouts = [];
    const today = new Date(); today.setHours(18, 30, 0, 0);
    const WEEKS = 16;
    // Upper / Lower / Push / Pull-ish split across Mon, Tue, Thu, Sat
    const schedule = [
      { dayOffset: 0, title: 'Upper A — Bench Focus', lifts: [['bench', 1], ['row', 0], ['ohp', 0], ['pulldown', 0]] },
      { dayOffset: 1, title: 'Lower A — Squat Focus', lifts: [['squat', 1], ['rdl', 0], ['legpress', 0], ['calf', 0]] },
      { dayOffset: 3, title: 'Push — Overhead Focus', lifts: [['ohp', 1], ['incline', 0], ['lateral', 0], ['pushdown', 0]] },
      { dayOffset: 5, title: 'Pull + Deadlift', lifts: [['dead', 1], ['row', 0], ['pulldown', 0], ['curl', 0]] },
    ];
    // Monday of the current week
    const monday = new Date(today);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));

    let id = 1;
    for (let week = 0; week < WEEKS; week++) {
      const weekMonday = new Date(monday);
      weekMonday.setDate(weekMonday.getDate() - (WEEKS - 1 - week) * 7);
      for (const session of schedule) {
        // a couple of realistic missed sessions early on; recent weeks are consistent
        if (week < 12 && rand() < 0.06) continue;
        const date = new Date(weekMonday);
        date.setDate(date.getDate() + session.dayOffset);
        if (date > today) continue;
        workouts.push({
          id: 'demo-' + id++,
          title: session.title,
          start_time: date.toISOString(),
          exercises: session.lifts.map(([key, main]) => ({
            title: LIFTS[key].name,
            muscle: LIFTS[key].muscle,
            exercise_template_id: 'demo-' + key,
            sets: setsFor(LIFTS[key], week, !!main),
          })),
        });
      }
    }
    return workouts.sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
  }

  const api = { buildDemoWorkouts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PBDemo = api;
})(typeof window !== 'undefined' ? window : globalThis);

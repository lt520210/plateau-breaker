/* Run: node --test tests/*.test.js  (or npm test) */
const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/analytics.js');
const { buildDemoWorkouts } = require('../public/demo-data.js');

test('epley e1RM', () => {
  assert.strictEqual(A.epley(100, 1), 100);
  assert.ok(Math.abs(A.epley(100, 5) - 116.67) < 0.01);
  assert.strictEqual(A.epley(0, 5), 0);
});

test('demo data: >=12 weeks, many sessions, multiple lifts', () => {
  const raw = buildDemoWorkouts();
  const workouts = raw.map(A.normalizeWorkout);
  const cons = A.consistency(workouts);
  assert.ok(cons.spanWeeks >= 12, 'spanWeeks=' + cons.spanWeeks);
  assert.ok(cons.totalSessions >= 50, 'sessions=' + cons.totalSessions);
  const histories = A.exerciseHistory(workouts);
  assert.ok(histories.size >= 8, 'lifts=' + histories.size);
});

test('demo story: bench plateaued, squat progressing', () => {
  const workouts = buildDemoWorkouts().map(A.normalizeWorkout);
  const histories = A.exerciseHistory(workouts);
  const bench = A.detectPlateau(histories.get('Bench Press (Barbell)').points);
  const squat = A.detectPlateau(histories.get('Squat (Barbell)').points);
  assert.ok(['plateau', 'slowing', 'regressing'].includes(bench.status), 'bench=' + bench.status);
  assert.strictEqual(squat.status, 'progressing', 'squat=' + squat.status + ' gain=' + squat.gainPct);
});

test('coach recommendations + next session plan', () => {
  const workouts = buildDemoWorkouts().map(A.normalizeWorkout);
  const histories = A.exerciseHistory(workouts);
  const balance = A.muscleBalance(workouts, 28);
  const recs = A.coachRecommendations(histories);
  assert.ok(recs.length >= 3);
  assert.ok(recs.every((r) => r.headline && r.detail && r.action));
  const plan = A.generateNextSession(histories, balance);
  assert.ok(plan && plan.exercises.length >= 2);
  assert.ok(plan.exercises.every((ex) => ex.sets.length >= 3));
  const text = A.planToText(plan);
  assert.ok(text.includes(plan.title));
  const routine = A.planToHevyRoutine(plan);
  assert.ok(routine.routine.title === plan.title);
  assert.ok(routine.routine.exercises.length >= 1);
  assert.ok(routine.routine.exercises[0].sets[0].reps > 0);
});

test('weekly volume + muscle balance shapes', () => {
  const workouts = buildDemoWorkouts().map(A.normalizeWorkout);
  const buckets = A.weeklyVolume(workouts, 16);
  assert.strictEqual(buckets.length, 16);
  assert.ok(buckets.every((b) => b.volume >= 0));
  const balance = A.muscleBalance(workouts, 28);
  assert.ok(balance.length >= 5);
  assert.ok(balance.every((b) => b.setsPerWeek > 0 && b.verdict));
});

test('normalize Hevy API shape', () => {
  const w = A.normalizeWorkout({
    id: 'x', title: 'Push', start_time: '2026-12-01T10:00:00Z',
    exercises: [{ title: 'Bench Press (Barbell)', exercise_template_id: '79D0BB3A',
      sets: [{ weight_kg: 100, reps: 5, rpe: 8, type: 'normal' }] }],
  });
  assert.strictEqual(w.exercises[0].muscle, 'Chest');
  assert.strictEqual(w.exercises[0].templateId, '79D0BB3A');
  assert.strictEqual(A.workoutVolume(w), 500);
});

import assert from "node:assert/strict";
import test from "node:test";
import { brzycki, exerciseSessions, exerciseTree, progressMetrics, progressSeries, repRecords, sessionValue } from
  "../src/features/training/analytics/presentation/exerciseProgress.ts";
import type { SetFact, SetType, SetValues } from "../src/features/training/execution/domain/ExecutionModel.ts";
import type { TrainingHistoryEntry } from "../src/features/training/archive/presentation/trainingHistory.ts";

const BENCH = "sys:repdb:bench";
const SQUAT = "sys:repdb:squat";
let n = 0;

function values(kg: number | null, reps: number | null): SetValues {
  return { reps, loadGrams: kg === null ? null : kg * 1000, durationSec: null, distanceM: null };
}
function fact(exerciseId: string, value: SetValues, options: Partial<Readonly<{ setType: SetType; confirmed: boolean }>> = {}): SetFact {
  n += 1;
  return { id: `f${n}`, plannedSetId: `p${n}`, plannedExerciseId: `pe-${exerciseId}`, exerciseId, position: n,
    setType: options.setType ?? "NORMAL", values: value, drops: [], rpe: null, confirmed: options.confirmed ?? true,
    sides: null, extra: false, origin: "INPUT", revision: 1 };
}
function entry(key: string, date: string | null, programId: string, facts: readonly SetFact[]): TrainingHistoryEntry {
  const groups = new Map<string, SetFact[]>();
  for (const item of facts) groups.set(item.exerciseId, [...(groups.get(item.exerciseId) ?? []), item]);
  return { key, programId, programTitle: programId, programKind: "SIMPLE", archived: false, planDeleted: false, mesocycleId: null, mesocycleIndex: null,
    mesocycleTitle: null, workoutTitle: "Тренировка 1", workoutKey: "w1", plannedWorkoutId: "w1", weekIndex: 1, actualDate: date, status: "COMPLETED", startedAt: null, finishedAt: null, durationSec: null,
    workingSets: facts.length, exercises: [...groups].map(([exerciseId, list]) => ({ exerciseId, facts: list, note: null })) };
}

test("рекорды и история без даты сохраняют факты, график не изобретает точку; равный вес берёт первую известную дату", () => {
  const sessions = exerciseSessions([
    entry("known2", "2026-10-08", "dated", [fact(BENCH, values(100, 5))]),
    entry("known1", "2026-10-01", "dated", [fact(BENCH, values(100, 5))]),
    entry("unknown", null, "undated", [fact(BENCH, values(120, 1)), fact(BENCH, values(100, 5))]),
  ], BENCH);
  assert.equal(sessions.length, 3);
  assert.deepEqual(repRecords(sessions).map((record) => [record.reps, record.loadKg, record.date, record.sessionKey]),
    [[1, 120, null, "unknown"], [5, 100, "2026-10-01", "known1"]]);
  assert.deepEqual(progressSeries(sessions, "maxLoad").map((point) => point.key), ["known1", "known2"]);
  assert.deepEqual(progressSeries(sessions.filter((session) => session.entry.actualDate === null), "maxLoad"), []);
  assert.deepEqual(exerciseTree(sessions).map((program) => [program.programId, program.lastDate, program.sessionCount]),
    [["dated", "2026-10-08", 2], ["undated", null, 1]]);
});

test("e1RM по Бжицки: 1–12 повторений, выше — не считается (§48.86.8)", () => {
  assert.equal(brzycki(100, 1), 100);
  assert.equal(Math.round(brzycki(100, 8)! * 100) / 100, 124.14);
  assert.equal(brzycki(100, 12), 144);
  assert.equal(brzycki(100, 13), null);
  assert.equal(brzycki(100, 0), null);
});

test("история упражнения собирает занятия из всех программ, новые сверху (§37.3, §48.8)", () => {
  const history = [
    entry("e2", "2026-10-10", "B", [fact(BENCH, values(80, 5))]),
    entry("e1", "2026-10-01", "A", [fact(BENCH, values(70, 5)), fact(SQUAT, values(100, 5))]),
    entry("e0", "2026-09-20", "A", [fact(SQUAT, values(90, 5))]),
  ];
  const sessions = exerciseSessions(history, BENCH);
  assert.deepEqual(sessions.map((session) => [session.entry.key, session.facts.length]), [["e2", 1], ["e1", 1]]);
});

test("разминка и незасчитанные подходы не дают рекордов и точек графика (§35.13, §48.86.8 п. 4)", () => {
  const sessions = exerciseSessions([entry("e1", "2026-10-01", "A", [
    fact(BENCH, values(120, 1), { setType: "WARMUP" }),
    fact(BENCH, values(110, 1), { confirmed: false }),
    fact(BENCH, values(100, 1)),
  ])], BENCH);
  assert.equal(sessionValue(sessions[0]!, "maxLoad"), 100);
  assert.deepEqual(repRecords(sessions).map((record) => [record.reps, record.loadKg]), [[1, 100]]);
});

test("таблица рекордов — лучший вес на точное число повторений, с датой первого достижения (§37.7)", () => {
  const sessions = exerciseSessions([
    entry("e3", "2026-10-15", "A", [fact(BENCH, values(100, 5)), fact(BENCH, values(90, 8))]),
    entry("e2", "2026-10-08", "A", [fact(BENCH, values(100, 5))]),
    entry("e1", "2026-10-01", "A", [fact(BENCH, values(95, 5)), fact(BENCH, values(110, 1))]),
  ], BENCH);
  assert.deepEqual(repRecords(sessions).map((record) => [record.reps, record.loadKg, record.date]),
    [[1, 110, "2026-10-01"], [5, 100, "2026-10-08"], [8, 90, "2026-10-15"]]);
});

test("AUDIT-ALL-1: таблица рекордов не склеивает стороны; равный вес сохраняет первую дату каждой стороны", () => {
  const sided = (left: number, right: number): SetFact => ({ ...fact(BENCH, values(null, null)),
    sides: { left: { values: values(left, 5), confirmed: true, rpe: null }, right: { values: values(right, 5), confirmed: true, rpe: null } } });
  const sessions = exerciseSessions([entry("new", "2026-11-10", "A", [sided(20, 17)]), entry("old", "2026-10-10", "A", [sided(20, 15)])], BENCH);
  assert.deepEqual(repRecords(sessions).map((record) => [record.side, record.reps, record.loadKg, record.date]),
    [["L", 5, 20, "2026-10-10"], ["R", 5, 17, "2026-11-10"]]);
});

test("нет веса — нет точки, а не ноль (§48.86.32)", () => {
  const sessions = exerciseSessions([
    entry("e2", "2026-10-08", "A", [fact(BENCH, values(null, 10))]),
    entry("e1", "2026-10-01", "A", [fact(BENCH, values(100, 8))]),
  ], BENCH);
  assert.equal(sessionValue(sessions[0]!, "e1rm"), null);
  assert.deepEqual(progressSeries(sessions, "e1rm").map((point) => point.date), ["2026-10-01"]);
  assert.equal(sessionValue(sessions[0]!, "maxReps"), 10);
});

test("невалидные значения между тренировками пропускаются, сохраняя порядок и настоящий ноль", () => {
  const sessions = exerciseSessions([
    entry("last", "2026-10-28", "A", [fact(BENCH, values(70, 10))]),
    entry("infinite", "2026-10-18", "A", [fact(BENCH, values(Infinity, 10))]),
    entry("nan", "2026-10-08", "A", [fact(BENCH, values(NaN, 10))]),
    entry("first", "2026-10-01", "A", [fact(BENCH, values(0, 10))]),
  ], BENCH);
  assert.deepEqual(progressSeries(sessions, "maxLoad").map(({ key, value }) => [key, value]), [["first", 0], ["last", 70]]);
});

test("графики зависят от профиля учёта (§37.6)", () => {
  assert.deepEqual(progressMetrics(["load", "reps"]), ["e1rm", "maxLoad", "volume", "maxReps"]);
  assert.deepEqual(progressMetrics(["reps"]), ["maxReps", "totalReps"]);
  assert.deepEqual(progressMetrics(["duration"]), ["maxDuration"]);
  assert.deepEqual(progressMetrics(["distance", "duration"]), ["maxDistance", "maxDuration"]);
});

test("дерево истории упражнения: программа → цикл → неделя → занятия", () => {
  const make = (key: string, date: string, programId: string, mesocycleId: string | null, mesocycleIndex: number | null, weekIndex: number) =>
    ({ ...entry(key, date, programId, [fact(BENCH, values(70, 5))]), mesocycleId, mesocycleIndex, mesocycleTitle: mesocycleId, weekIndex });
  const history = [
    make("a1", "2026-09-01", "A", "m1", 0, 1), make("a2", "2026-09-03", "A", "m1", 0, 1), make("a3", "2026-09-10", "A", "m1", 0, 2),
    make("a4", "2026-10-01", "A", "m2", 1, 1), make("s1", "2026-10-05", "S", null, null, 3),
  ];
  const tree = exerciseTree(exerciseSessions(history, BENCH));
  assert.deepEqual(tree.map((program) => program.programId), ["S", "A"]);
  assert.deepEqual(tree[0]!.weeks.map((week) => [week.weekIndex, week.sessions.length]), [[3, 1]]);
  assert.deepEqual(tree[0]!.cycles, []);
  const a = tree[1]!;
  assert.deepEqual(a.cycles.map((cycle) => [cycle.id, cycle.sessionCount]), [["m1", 3], ["m2", 1]]);
  assert.deepEqual(a.cycles[0]!.weeks.map((week) => [week.weekIndex, week.sessions.map((session) => session.entry.key)]),
    [[1, ["a2", "a1"]], [2, ["a3"]]]);
});

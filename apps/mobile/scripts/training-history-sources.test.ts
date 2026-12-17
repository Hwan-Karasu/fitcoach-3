import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { nodeSqlitePort } from "../../../scripts/support/node-sqlite-port.ts";
import { DevClientRepository } from "../src/features/clients/data/DevClientRepository.ts";
import { DevTrainingExecutionRepository } from "../src/features/training/execution/data/DevTrainingExecutionRepository.ts";
import { createWorkoutHistory } from "../src/features/training/execution/domain/WorkoutHistory.ts";
import type { WorkoutSlot } from "../src/features/training/execution/domain/ExecutionModel.ts";
import { DevTrainingPlansRepository } from "../src/features/training/plans/data/DevTrainingPlansRepository.ts";
import type { HistoryWeek } from "../src/features/training/plans/domain/HistoryWeeks.ts";
import type { WeekType } from "../src/features/training/plans/domain/PeriodizedModel.ts";
import type { PlannedExercise, PlannedWorkout } from "../src/features/training/plans/domain/SimplePlanModel.ts";
import { historyContext, type HistorySource } from "../src/shared/training-transfer/TrainingHistory.ts";
import { SharedSqliteDatabase } from "../src/shared/db/SharedSqliteDatabase.ts";

const bench = "sys:synthetic:press";
const pull = "sys:synthetic:pull";
function exercise(id: string, exerciseId = bench, ranges = [[6, 8], [10, 12]]): PlannedExercise {
  return { id, exerciseId, restSec: null, instruction: null, rir: null, sets: ranges.map(([reps, repsMax], index) =>
    ({ id: `${id}-set-${index}`, reps: reps!, repsMax: repsMax!, loadGrams: null, durationSec: null, distanceM: null })) };
}
function day(id: string, exercises: readonly PlannedExercise[]): PlannedWorkout { return { id, title: id, exercises }; }
const LATEST = { mode: "LATEST" } as const;
const TYPE = { mode: "WEEK_TYPE" } as const;
const RANGE = { mode: "REP_RANGE" } as const;

test("history sources use confirmed SQLite facts, preserve ranges and follow the selected scope", async () => {
  const native = new DatabaseSync(":memory:");
  let reads = 0;
  let historyPlan: readonly Record<string, unknown>[] = [];
  const port = nodeSqlitePort(native);
  const shared = new SharedSqliteDatabase(async () => ({ ...port,
    first: (sql, params) => { reads++; return port.first(sql, params); },
    all: (sql, params) => {
      reads++;
      if (sql.includes("origin_json AS originJson") && sql.includes("f.history_context IS NOT NULL")) {
        historyPlan = native.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(params ?? []));
      }
      return port.all(sql, params);
    },
  }));
  const ws = "history-sources";
  const clients = new DevClientRepository(shared, ws, []);
  const plans = new DevTrainingPlansRepository(shared, ws);
  const execution = new DevTrainingExecutionRepository(shared, ws);
  await clients.initialize(); await plans.initialize(); await execution.initialize();
  try {
    const a = (await clients.create({ displayName: "A" })).id;
    const b = (await clients.create({ displayName: "B" })).id;
    const types: WeekType[] = ["light", "medium", "light", "heavy", "base", "light"];
    const program = await plans.createPeriodizedProgram({ title: "History", clientIds: [a, b], mesocycle: {
      title: "C1", startDate: null, cycleType: null, repRange: null, weeks: types.map((type, i) => ({
        type, workouts: [day(`day-${i}`, i === 3 ? [exercise("only-pull", pull)] :
          i === 1 ? [exercise("pull-before", pull), exercise("press-b")] : [exercise(`press-${i}`)])],
      })),
    } }, new Date("2026-09-30T00:00:00Z"));
    const get = async (index: number, clientId = a, cycle = 0) => {
      const plan = (await plans.getPeriodizedPlan(clientId, program.id))!;
      const week = plan.mesocycles[cycle]!.weeks[index - 1]!;
      const workout = week.workouts[0]!;
      const slot = { clientId, programId: program.id, weekIndex: index, plannedWorkoutId: workout.id };
      const found = (await plans.findWorkout(clientId, program.id, workout.id, index))!;
      return { weeks: found.historyWeeks!, week: found.historyWeeks!.find((value) => value.id === week.id)!, workout, slot };
    };
    const record = async (where: Awaited<ReturnType<typeof get>>, dayOfMonth: string, load: number, setIndex: number, context = true) => {
      const press = where.workout.exercises.find((item) => item.exerciseId === bench)!;
      const set = press.sets[setIndex]!;
      return execution.saveSet({ slot: where.slot, plannedExerciseId: press.id, plannedSetId: set.id, exerciseId: bench,
        ...(context ? { historyContext: historyContext(where.week, where.workout, press, set) } : {}),
        position: setIndex, setType: "NORMAL", metrics: ["reps", "load"], values: { reps: 8, loadGrams: load, durationSec: null, distanceM: null },
        expectedRevision: null, drops: [], rpe: null }, new Date(`2026-10-${dayOfMonth}T10:00:00Z`));
    };
    const w1 = await get(1);
    const w2 = await get(2);
    const w3 = await get(3);
    await record(w1, "01", 50_000, 0);
    await record(w2, "02", 60_000, 1);
    await record(await get(2, b), "02", 90_000, 0);
    const read = async (where: Awaited<ReturnType<typeof get>>, source: HistorySource) => {
      const data = await execution.listProgramExecutions(where.slot.clientId, program.id, true);
      return createWorkoutHistory(where.weeks, data, "2026-10-20")(
        where.week.id, where.workout, await execution.getWorkout(where.slot), source);
    };
    const load = (value: ReadonlyMap<string, { values: { loadGrams: number | null } }>) => [...value.values()].map((item) => item.values.loadGrams);
    assert.deepEqual(load(await read(w3, LATEST)), [60_000]);
    assert.deepEqual(load(await read(w3, TYPE)), [50_000]);
    const rangeResult = await read(w3, RANGE);
    assert.deepEqual([...rangeResult.keys()], [w3.workout.exercises[0]!.sets[1]!.id]);
    assert.deepEqual(load(rangeResult), [60_000]);
    assert.deepEqual(load(await read(w3, { mode: "WEEK", weekId: w1.week.id })), [50_000]);
    assert.equal((await read(w3, { mode: "WEEK", weekId: w3.week.id })).size, 0);
    assert.deepEqual(load(await read(await get(5), LATEST)), [60_000]);
    assert.equal((await read(await get(5), { mode: "WEEK", weekId: (await get(4)).week.id })).size, 0);
    assert.equal((await execution.getMaxLoads(a, [bench])).get(bench), 60_000);

    await record(w3, "10", 70_000, 0, false);
    await record(await get(5), "08", 65_000, 0);
    const w6 = await get(6);
    assert.deepEqual(load(await read(w6, LATEST)), [70_000], "actual date wins over plan order");
    assert.deepEqual(load(await read(w6, RANGE)), [65_000], "legacy results with unknown ranges still work in LATEST");
    assert.deepEqual(load(await read(await get(5), LATEST)), [60_000], "viewing a past workout skips late and future results");

    const p = (await plans.getPeriodizedPlan(a, program.id))!;
    await plans.saveWeek(a, program.id, p.program.revision, { mesocycleId: p.mesocycles[0]!.id, weekIndex: 2,
      type: "light", scope: "CURRENT", clientIds: [a], workouts: [{ ...w2.workout,
        exercises: w2.workout.exercises.map((item) => ({ ...item, sets: item.sets.map((set) => ({ ...set, reps: 15, repsMax: 16 })) })) }] });
    const afterEdit = await get(3);
    assert.deepEqual(load(await read(afterEdit, RANGE)), [60_000], "the historical range remains 10–12");
    assert.deepEqual(load(await read(afterEdit, TYPE)), [50_000], "captured medium week stays medium");
    await plans.createMesocycle(a, program.id, (await plans.getProgram(a, program.id))!.revision,
      { title: "C2", weeks: 1, firstWeek: [day("independent", [exercise("independent-bench")])], clientIds: [a] });
    assert.deepEqual(load(await read(await get(1, a, 1), LATEST)), [70_000]);
    await plans.setHistoryMode(a, program.id, "REP_RANGE");
    const reopened = new DevTrainingPlansRepository(shared, ws);
    await reopened.initialize();
    try {
      assert.equal((await reopened.getProgram(a, program.id))?.historyMode, "REP_RANGE");
      assert.equal((await reopened.getProgram(b, program.id))?.historyMode, "REP_RANGE");
    } finally { await reopened.close(); }
    reads = 0;
    const batch = await execution.listProgramExecutions(a, program.id, true);
    assert.equal(reads, 6, "one bounded read per data kind");
    assert.ok(historyPlan.some((item) => String(item.detail).includes("workspace_id=? AND client_id=? AND program_id=?")));
    assert.ok(historyPlan.some((item) => String(item.detail).includes("workspace_id=? AND session_id=?")));
    const resolve = createWorkoutHistory(w6.weeks, batch, "2026-10-20");
    const empty = { session: null, notes: new Map(), facts: new Map() };
    resolve(w6.week.id, w6.workout, empty, LATEST);
    resolve(w6.week.id, w6.workout, empty, RANGE);
    assert.equal(reads, 6, "changing the mode uses the same batch");
  } finally { await execution.close(); await plans.close(); await clients.close(); }
});

test("a workout's lineage isolates two days and the same catalog exercise can appear twice", () => {
  const basic = { type: "base" as const, cycleId: null, cycleTitle: null };
  const left = exercise("strength", bench);
  const right = exercise("volume", bench);
  const noLineage = day("unlinked", [exercise("independent")]);
  const s1 = { ...day("strength-w1", [left, right]), lineageId: "strength-day" };
  const s2 = { ...day("strength-w2", [{ ...right, id: "volume-next", lineageId: right.id },
    { ...left, id: "strength-next", lineageId: left.id }]), lineageId: "strength-day" };
  const other = day("other-day", [exercise("other")]);
  const weeks: HistoryWeek[] = [
    { ...basic, id: "w1", index: 1, workouts: [s1, other] },
    { ...basic, id: "w2", index: 2, workouts: [other, s2, noLineage] },
  ];
  const facts = new Map(s1.exercises.map((item, i) => {
    const set = item.sets[0]!;
    return [set.id, { id: `f-${i}`, plannedSetId: set.id, plannedExerciseId: item.id, exerciseId: bench, position: 0,
      setType: "NORMAL" as const, values: { reps: 8, loadGrams: 70_000 + i * 10_000, durationSec: null, distanceM: null },
      sides: null, drops: [], rpe: null, confirmed: true, extra: false, origin: "INPUT" as const, revision: 1 }] as const;
  }));
  const slot: WorkoutSlot = { clientId: "client", programId: "program", weekIndex: 1, plannedWorkoutId: s1.id };
  const history = createWorkoutHistory(weeks, [{ ...slot, execution: { session: { ...slot, id: "old", outcome: null, actualDate: "2026-10-01",
    startedAt: null, finishedAt: null, revision: 1 }, facts, notes: new Map() } }], "2026-10-20");
  const empty = { session: null, facts: new Map(), notes: new Map() };
  assert.deepEqual([...history("w2", s2, empty, LATEST).values()].map((result) => result.values.loadGrams), [80_000, 70_000]);
  assert.equal(history("w2", noLineage, empty, LATEST).size, 0);
});

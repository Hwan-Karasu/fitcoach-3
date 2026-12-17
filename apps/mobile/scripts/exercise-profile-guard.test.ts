import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { DevExerciseCatalogRepository } from "../src/features/exercises/data/DevExerciseCatalogRepository.ts";
import type { SystemCatalog } from "../src/features/exercises/domain/ExerciseModel.ts";
import { createLocalRepositories } from "../src/app/composition/createLocalRepositories.ts";
import { SharedSqliteDatabase } from "../src/shared/db/SharedSqliteDatabase.ts";
import { nodeSqlitePort } from "../../../scripts/support/node-sqlite-port.ts";
import { factVolume } from "../src/features/training/execution/presentation/programMatrix.ts";

const WS = "synthetic-workspace-a";
const CATALOG: SystemCatalog = { exercises: [], meta: { provider: "REPDB", datasetName: "synthetic", datasetSchemaVersion: 3,
  sourceSha256: "0", importedAt: "2026-11-10", license: "synthetic", attribution: "synthetic", count: 0, missingRuNames: 0 } };
const message = (code: string) => (error: unknown) => error instanceof Error && error.message.includes(code);
async function store() {
  const db = new DatabaseSync(":memory:");
  const repository = new DevExerciseCatalogRepository(new SharedSqliteDatabase(async () => nodeSqlitePort(db)), WS, CATALOG);
  await repository.initialize();
  return { repository };
}

test("AUDIT-ALL-1: профиль свободного упражнения меняется, после фактов и удаления плана — заблокирован; переименование разрешено", async () => {
  const db = new DatabaseSync(":memory:");
  const database = new SharedSqliteDatabase(async () => nodeSqlitePort(db));
  const owners = createLocalRepositories(database, WS, CATALOG);
  await owners.initialize();
  try {
    const client = await owners.clients.create({ displayName: "Synthetic Exercise History" });
    const input = { name: "Synthetic Exercise", bodyPart: "chest" as const, equipment: "barbell", trackingProfile: "REPS" as const };
    const made = await owners.exercises.createCustom(input);
    await owners.exercises.updateCustom(made.id, 1, { ...input, trackingProfile: "LOAD_REPS" });
    const slot = { clientId: client.id, programId: "synthetic-program", plannedWorkoutId: "synthetic-workout", weekIndex: 1 };
    // Оба вызова поставлены в общую очередь до завершения факта: проверка истории должна идти внутри транзакции правки.
    const saving = owners.trainingExecution.saveSet({ slot, plannedExerciseId: "synthetic-pe", exerciseId: made.id,
      plannedSetId: "synthetic-ps", position: 0, metrics: ["load", "reps"],
      values: { reps: 8, loadGrams: 50_000, durationSec: null, distanceM: null }, drops: [], rpe: null,
      setType: "NORMAL", expectedRevision: null });
    const changing = owners.exercises.updateCustom(made.id, 2, { ...input, trackingProfile: "DURATION" });
    await assert.rejects(changing, message("EXERCISE_PROFILE_IN_USE"));
    await saving;
    assert.deepEqual(await owners.exercises.previewSidesConversion(made.id), { sets: 1, dropSets: 0 });
    await owners.exercises.updateCustom(made.id, 2, { ...input, trackingProfile: "LOAD_REPS", unilateral: true });
    await owners.exercises.updateCustom(made.id, 3, { ...input, name: "Synthetic Renamed", trackingProfile: "LOAD_REPS", unilateral: true });
    assert.equal((await owners.exercises.get(made.id))!.definition.name, "Synthetic Renamed");
    const lease = await database.acquire();
    try {
      await lease.writer.write((tx) => owners.trainingExecution.cleanupParticipant.keepAsHistory(tx, client.id, slot.programId,
        () => ({ programTitle: "Synthetic program", programKind: "SIMPLE", mesocycleTitle: null, workoutTitle: "Synthetic workout" }), new Date()));
    } finally { await database.release(); }
    await assert.rejects(owners.exercises.updateCustom(made.id, 4, { ...input, trackingProfile: "DURATION", unilateral: true }), message("EXERCISE_PROFILE_IN_USE"));
    await owners.clients.setArchived(client.id, client.revision, true);
    await assert.rejects(owners.exercises.updateCustom(made.id, 4, { ...input, trackingProfile: "DURATION", unilateral: true }), message("EXERCISE_PROFILE_IN_USE"));
    const converted = (await owners.trainingExecution.getWorkout(slot)).facts.values().next().value!;
    assert.deepEqual([converted.sides?.left.values.loadGrams, converted.sides?.right.values.loadGrams], [50_000, 50_000]);
    assert.deepEqual([converted.sides?.left.confirmed, converted.sides?.right.confirmed], [true, true]);
  } finally { await owners.close(); }
});

test("AUDIT-ALL-1: отсутствие проверки владельца истории не разрешает потенциально разрушительную смену профиля", async () => {
  const { repository } = await store();
  try {
    const input = { name: "Synthetic closed guard", bodyPart: "chest" as const, equipment: null, trackingProfile: "REPS" as const };
    const created = await repository.createCustom(input);
    await assert.rejects(repository.updateCustom(created.id, 1, { ...input, trackingProfile: "DURATION" }), message("EXERCISE_HISTORY_UNAVAILABLE"));
    await assert.rejects(repository.updateCustom(created.id, 1, { ...input, unilateral: true }), message("EXERCISE_HISTORY_UNAVAILABLE"));
    await repository.updateCustom(created.id, 1, { ...input, name: "Synthetic renamed" });
    assert.equal((await repository.get(created.id))!.definition.trackingProfile, "REPS");
  } finally { await repository.close(); }
});

test("WORKOUT-CUSTOM-SIDES: режим меняется до фактов; сохранение Л/П независимо, после фактов смена режима атомарно запрещена", async () => {
  const db = new DatabaseSync(":memory:");
  const owners = createLocalRepositories(new SharedSqliteDatabase(async () => nodeSqlitePort(db)), WS, CATALOG);
  await owners.initialize();
  try {
    const client = await owners.clients.create({ displayName: "Synthetic sides" });
    const input = { name: "Synthetic sided exercise", bodyPart: "chest" as const, equipment: null, trackingProfile: "LOAD_REPS" as const };
    const made = await owners.exercises.createCustom(input);
    assert.equal((await owners.exercises.updateCustom(made.id, 1, { ...input, unilateral: true })).unilateral, true);
    assert.equal((await owners.exercises.updateCustom(made.id, 2, input)).unilateral, false);
    await owners.exercises.updateCustom(made.id, 3, { ...input, unilateral: true });
    const slot = { clientId: client.id, programId: "synthetic-program", plannedWorkoutId: "synthetic-workout", weekIndex: 1 };
    const values = (reps: number | null, loadGrams: number | null) => ({ reps, loadGrams, durationSec: null, distanceM: null });
    // Смена режима поставлена за записью факта: история проверяется внутри общей транзакционной очереди.
    const saving = owners.trainingExecution.saveSet({ slot, plannedExerciseId: "synthetic-pe", exerciseId: made.id,
      plannedSetId: "synthetic-ps", position: 0, metrics: ["load", "reps"], values: values(null, null),
      sides: { left: values(8, 20_000), right: values(10, 17_500) }, sidesRpe: { left: 8, right: 7 }, drops: [], rpe: null,
      setType: "NORMAL", expectedRevision: null });
    await assert.rejects(owners.exercises.updateCustom(made.id, 4, { ...input, name: "Must not persist", unilateral: false }),
      message("EXERCISE_SIDES_IN_USE"));
    const saved = await saving;
    assert.equal((await owners.exercises.get(made.id))!.definition.name, input.name);
    assert.equal(await owners.exercises.revisionOf(made.id), 4);
    const identity = { slot, plannedExerciseId: "synthetic-pe", exerciseId: made.id, plannedSetId: "synthetic-ps", position: 0,
      metrics: ["load", "reps"] as const, expectedRevision: saved.fact.revision };
    await owners.trainingExecution.setSetConfirmation(identity, false, new Date(), "L");
    const fact = (await owners.trainingExecution.getWorkout(slot)).facts.get("synthetic-ps")!;
    assert.deepEqual([fact.sides!.left.values, fact.sides!.right.values], [values(8, 20_000), values(10, 17_500)]);
    assert.deepEqual([fact.sides!.left.rpe, fact.sides!.right.rpe], [8, 7]);
    assert.deepEqual([fact.sides!.left.confirmed, fact.sides!.right.confirmed], [false, true]);
    const renamed = await owners.exercises.updateCustom(made.id, 4, { ...input, name: "Synthetic renamed", unilateral: true });
    assert.equal(renamed.unilateral, true);
    await owners.clients.setArchived(client.id, client.revision, true);
    await assert.rejects(owners.exercises.updateCustom(made.id, 5, input), message("EXERCISE_SIDES_IN_USE"));
  } finally { await owners.close(); }
});

test("WORKOUT-SIDES-HISTORY: история и дроп-сеты копируются в Л/П, затем меняются независимо", async () => {
  const db = new DatabaseSync(":memory:");
  const owners = createLocalRepositories(new SharedSqliteDatabase(async () => nodeSqlitePort(db)), WS, CATALOG);
  await owners.initialize();
  try {
    const client = await owners.clients.create({ displayName: "Synthetic converted sides" });
    const input = { name: "Synthetic converted exercise", bodyPart: "chest" as const, equipment: null,
      trackingProfile: "LOAD_REPS" as const };
    const made = await owners.exercises.createCustom(input);
    const slot = { clientId: client.id, programId: "synthetic-program", plannedWorkoutId: "synthetic-workout", weekIndex: 1 };
    const values = (reps: number, loadGrams: number) => ({ reps, loadGrams, durationSec: null, distanceM: null });
    await owners.trainingExecution.saveSet({ slot, plannedExerciseId: "pe", exerciseId: made.id, plannedSetId: "normal", position: 0,
      metrics: ["load", "reps"], expectedRevision: null, values: values(8, 50_000), drops: [], rpe: 8, setType: "NORMAL" });
    await owners.trainingExecution.saveSet({ slot, plannedExerciseId: "pe", exerciseId: made.id, plannedSetId: "drop", position: 1,
      metrics: ["load", "reps"], expectedRevision: null, values: values(10, 60_000), drops: [values(8, 40_000)], rpe: 7, setType: "DROP" });
    const removed = await owners.trainingExecution.saveSet({ slot, plannedExerciseId: "pe", exerciseId: made.id,
      plannedSetId: "removed", position: 2, metrics: ["load", "reps"], expectedRevision: null,
      values: values(6, 30_000), drops: [], rpe: 6, setType: "NORMAL" });
    db.prepare("UPDATE training_performed_sets SET removed_at = '2026-11-19T12:00:00.000Z' WHERE id = ?").run(removed.fact.id);
    assert.deepEqual(await owners.exercises.previewSidesConversion(made.id), { sets: 3, dropSets: 1 });
    const before = await owners.trainingExecution.getWorkout(slot);
    await owners.exercises.updateCustom(made.id, 1, { ...input, unilateral: true });
    const after = await owners.trainingExecution.getWorkout(slot);
    const normal = after.facts.get("normal")!;
    const drop = after.facts.get("drop")!;
    assert.equal(normal.id, before.facts.get("normal")!.id);
    assert.equal(normal.values.reps, null);
    assert.deepEqual([normal.sides?.left.values, normal.sides?.right.values], [values(8, 50_000), values(8, 50_000)]);
    assert.deepEqual([normal.sides?.left.rpe, normal.sides?.right.rpe], [8, 8]);
    assert.deepEqual([normal.sides?.left.confirmed, normal.sides?.right.confirmed], [true, true]);
    assert.equal(after.facts.has("removed"), false);
    assert.deepEqual(db.prepare("SELECT side, reps, load_grams FROM training_performed_sides WHERE set_id = ? ORDER BY side").all(removed.fact.id).map((row) => ({ ...row })),
      [{ side: "L", reps: 6, load_grams: 30_000 }, { side: "R", reps: 6, load_grams: 30_000 }]);
    assert.deepEqual([drop.sides?.left.drops, drop.sides?.right.drops], [[values(8, 40_000)], [values(8, 40_000)]]);
    assert.equal(factVolume(drop), 2 * (60 * 10 + 40 * 8));
    const saved = await owners.trainingExecution.saveSet({ slot, plannedExerciseId: "pe", exerciseId: made.id, plannedSetId: "drop",
      position: 1, metrics: ["load", "reps"], expectedRevision: drop.revision, values: { reps: null, loadGrams: null, durationSec: null, distanceM: null },
      sides: { left: drop.sides!.left.values, right: drop.sides!.right.values },
      sideDrops: { left: [values(7, 35_000)], right: drop.sides!.right.drops! },
      sidesRpe: { left: 7, right: 7 }, drops: [], rpe: null, setType: "DROP" });
    assert.deepEqual(saved.fact.sides?.left.drops, [values(7, 35_000)]);
    assert.deepEqual(saved.fact.sides?.right.drops, [values(8, 40_000)]);
    const repeated = await owners.trainingExecution.saveSet({ slot, plannedExerciseId: "pe", exerciseId: made.id, plannedSetId: "drop",
      position: 1, metrics: ["load", "reps"], expectedRevision: saved.fact.revision,
      values: { reps: null, loadGrams: null, durationSec: null, distanceM: null },
      sides: { left: saved.fact.sides!.left.values, right: saved.fact.sides!.right.values }, drops: [], rpe: null, setType: "DROP" });
    assert.deepEqual(repeated.fact.sides?.left.drops, [values(7, 35_000)]);
    assert.deepEqual(repeated.fact.sides?.right.drops, [values(8, 40_000)]);
    const exported = await owners.trainingExecution.exportTransfer(nodeSqlitePort(db), client.id, [slot.programId]);
    const exportedDrop = exported[0]!.facts.find((fact) => fact.plannedSetId === "drop")!;
    assert.deepEqual(exportedDrop.sides?.left.drops, [values(7, 35_000)]);
    assert.deepEqual(exportedDrop.sides?.right.drops, [values(8, 40_000)]);
    assert.deepEqual(db.prepare("SELECT side, reps, load_grams FROM training_performed_side_drops ORDER BY side").all().map((row) => ({ ...row })),
      [{ side: "L", reps: 7, load_grams: 35_000 }, { side: "R", reps: 8, load_grams: 40_000 }]);
  } finally { await owners.close(); }
});

test("WORKOUT-SIDES-HISTORY: ошибка на второй стороне откатывает весь перевод истории и настройку упражнения", async () => {
  const db = new DatabaseSync(":memory:");
  const owners = createLocalRepositories(new SharedSqliteDatabase(async () => nodeSqlitePort(db)), WS, CATALOG);
  await owners.initialize();
  try {
    const client = await owners.clients.create({ displayName: "Synthetic rollback" });
    const input = { name: "Synthetic rollback exercise", bodyPart: "chest" as const, equipment: null,
      trackingProfile: "LOAD_REPS" as const };
    const exercise = await owners.exercises.createCustom(input);
    const slot = { clientId: client.id, programId: "synthetic-program", plannedWorkoutId: "synthetic-workout", weekIndex: 1 };
    await owners.trainingExecution.saveSet({ slot, plannedExerciseId: "pe", exerciseId: exercise.id, plannedSetId: "set", position: 0,
      metrics: ["load", "reps"], expectedRevision: null,
      values: { reps: 8, loadGrams: 50_000, durationSec: null, distanceM: null }, drops: [], rpe: 8, setType: "NORMAL" });
    db.exec(`CREATE TRIGGER synthetic_fail_right BEFORE INSERT ON training_performed_sides WHEN NEW.side = 'R'
      BEGIN SELECT RAISE(ABORT, 'SYNTHETIC_RIGHT_FAILURE'); END`);
    await assert.rejects(owners.exercises.updateCustom(exercise.id, 1, { ...input, unilateral: true }), message("SYNTHETIC_RIGHT_FAILURE"));
    assert.equal((await owners.exercises.get(exercise.id))!.definition.unilateral, false);
    assert.equal(await owners.exercises.revisionOf(exercise.id), 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM training_performed_sides").get()!.n, 0);
    assert.equal((await owners.trainingExecution.getWorkout(slot)).facts.get("set")!.values.loadGrams, 50_000);
    db.exec("DROP TRIGGER synthetic_fail_right");
    await owners.exercises.updateCustom(exercise.id, 1, { ...input, unilateral: true });
    assert.equal((await owners.trainingExecution.getWorkout(slot)).facts.get("set")!.sides?.right.values.loadGrams, 50_000);
  } finally { await owners.close(); }
});

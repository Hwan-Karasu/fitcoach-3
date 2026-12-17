import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { parseNutrientX100, formatNutrientX100 } from "../apps/mobile/src/features/nutrition/domain/NutrientPrecision.ts";
import { scaleNutrients } from "../apps/mobile/src/features/nutrition/domain/FoodRules.ts";
import { DevClientRepository } from "../apps/mobile/src/features/clients/data/DevClientRepository.ts";
import { DevFoodCatalogRepository } from "../apps/mobile/src/features/nutrition/data/DevFoodCatalogRepository.ts";
import { DevNutritionDiaryRepository } from "../apps/mobile/src/features/nutrition/data/DevNutritionDiaryRepository.ts";
import { DevNutritionTargetsRepository } from "../apps/mobile/src/features/nutrition/data/DevNutritionTargetsRepository.ts";
import { DEV_NUTRITION_LEDGER, devNutritionCatalog } from "../apps/mobile/src/features/nutrition/data/DevNutritionCatalog.ts";
import { runMigrations } from "../apps/mobile/src/shared/db/MigrationRunner.ts";
import { WriterCoordinator } from "../apps/mobile/src/shared/db/WriterCoordinator.ts";
import { SharedSqliteDatabase } from "../apps/mobile/src/shared/db/SharedSqliteDatabase.ts";
import { nodeSqlitePort } from "./support/node-sqlite-port.ts";
import { nodeSnapshotSql } from "./r06/NodeSnapshotSql.ts";
import { SqliteSnapshotEngine } from "../apps/mobile/src/features/backup/data/SqliteSnapshotEngine.ts";
import { SCHEMA_OWNERS } from "../apps/mobile/src/app/composition/schema.ts";
import { inspectDatabaseIdentity } from "../apps/mobile/src/shared/db/DatabaseIdentity.ts";
import { scanNutritionLabel } from "../apps/mobile/src/features/nutrition/application/ScanNutritionLabel.ts";
import { snapshotOfFood } from "../apps/mobile/src/features/nutrition/domain/FoodSnapshot.ts";
import type { NutritionOcrPort } from "../apps/mobile/src/features/nutrition/domain/NutritionLabel.ts";

test("целые, десятые и сотые представлены точно; количество остаётся в десятых", () => {
  for (const [text, expected] of [["1", 100], ["1,2", 120], ["1.25", 125], ["0,01", 1], ["0", 0]] as const) assert.equal(parseNutrientX100(text), expected);
  for (const text of ["", "-1", "1,255", "1 2", "NaN"]) assert.equal(parseNutrientX100(text), null);
  assert.equal(formatNutrientX100(125), "1,25");
  assert.equal(formatNutrientX100(120), "1,2");
  const food = { unit: "G" as const, amountX10: 1000, kcalX100: null, proteinX100: 1250, fatX100: 0, carbsX100: null };
  assert.equal(scaleNutrients(food, 500).proteinX100, 625);
  assert.equal(scaleNutrients(food, 500, "TENTHS").proteinX100, 630);
});

async function oldStore() {
  const db = new DatabaseSync(":memory:");
  const port = nodeSqlitePort(db);
  const shared = new SharedSqliteDatabase(async () => port);
  const clients = new DevClientRepository(shared, "precision-test", []);
  await clients.initialize();
  const client = await clients.create({ displayName: "Synthetic precision" });
  const writer = new WriterCoordinator(port);
  await runMigrations(writer, devNutritionCatalog.slice(0, 2), DEV_NUTRITION_LEDGER);
  db.prepare(`INSERT INTO food_products (id, workspace_id, name, basis_unit, basis_amount_x10, kcal_x10, protein_x10, fat_x10, carbs_x10, revision, created_at, updated_at, extra_nutrients_json)
    VALUES ('old-food','precision-test','Fixture','G',1000,3600,125,62,600,1,'x','x',?)`).run(JSON.stringify([{ key: "sugar", label: "Sugar", unit: "G", valueX10: 12 }]));
  const nutrients = { kcalX10: 3600, proteinX10: 125, fatX10: 62, carbsX10: 600 };
  const snapshot = { source: { kind: "FOOD", id: "old-food" }, name: "Fixture", brand: null, basis: { unit: "G", amountX10: 1000 },
    perBasis: nutrients, quantityX10: 500, eaten: { kcalX10: 1800, proteinX10: 63, fatX10: 31, carbsX10: 300 }, ingredients: [] };
  db.prepare(`INSERT INTO food_diary_entries (id,workspace_id,client_id,local_date,slot,position,source_kind,source_id,name,basis_unit,basis_amount_x10,
    per_kcal_x10,per_protein_x10,per_fat_x10,per_carbs_x10,quantity_x10,ingredients_json,revision,created_at,updated_at)
    VALUES ('old-entry','precision-test',?,'2026-11-20','BREAKFAST',0,'FOOD','old-food','Fixture','G',1000,3600,125,62,600,500,'[]',1,'x','x')`).run(client.id);
  db.prepare(`INSERT INTO nutrition_saved_meals (id,workspace_id,client_id,name,snapshots_json,revision) VALUES ('saved','precision-test',?,'Saved',?,1)`)
    .run(client.id, JSON.stringify([snapshot]));
  db.prepare(`INSERT INTO nutrition_batch_commands (workspace_id,client_id,command_id,payload_json,result_json) VALUES ('precision-test',?,'old-command',?,?)`)
    .run(client.id, JSON.stringify([{ localDate: "2026-11-20", slot: "BREAKFAST", snapshot }]), JSON.stringify([{ id: "old-entry", snapshot }]));
  db.prepare(`INSERT INTO nutrition_target_versions (id,workspace_id,client_id,effective_from,revision,created_at,updated_at,home_adjustment_json)
    VALUES ('old-target','precision-test',?,'2026-11-01',1,'x','x',?)`).run(client.id,
    JSON.stringify({ mode: "RANGE", manual: { protein: { minX10: 1000, maxX10: 1200 }, fat: null, carbs: null } }));
  db.prepare(`INSERT INTO nutrition_target_days (version_id,weekday,kcal_min_x10,kcal_max_x10) VALUES ('old-target',0,20000,22000)`).run();
  db.prepare(`INSERT INTO nutrition_target_exceptions (workspace_id,client_id,local_date,kcal_min_x10,kcal_max_x10,updated_at)
    VALUES ('precision-test',?,'2026-11-20',18000,18000,'x')`).run(client.id);
  return { db, shared, clients, writer, client };
}

test("v2→v3: каталог, JSON и история переводятся однократно, старое округление сохраняется", async () => {
  const { db, shared, clients, writer, client } = await oldStore();
  const foods = new DevFoodCatalogRepository(shared, "precision-test");
  const diary = new DevNutritionDiaryRepository(shared, "precision-test");
  const targets = new DevNutritionTargetsRepository(shared, "precision-test");
  try {
    await foods.initialize(); await diary.initialize(); await targets.initialize();
    const food = await foods.get("old-food");
    assert.equal(food?.proteinX100, 1250);
    assert.equal(food?.extraNutrients?.[0]?.valueX100, 120);
    assert.equal(food?.kcalMode, "EXPLICIT");
    const [entry] = await diary.listEntries(client.id, "2026-11-20", "2026-11-20");
    assert.equal(entry?.snapshot.rounding, "TENTHS");
    assert.equal(entry?.snapshot.eaten.proteinX100, 630);
    const saved = await diary.listSavedMeals(client.id);
    assert.equal(saved[0]?.snapshots[0]?.eaten.proteinX100, 630);
    const payload = JSON.parse((db.prepare("SELECT payload_json FROM nutrition_batch_commands").get() as { payload_json: string }).payload_json) as { snapshot: { perBasis: { proteinX100: number }; rounding: string } }[];
    assert.equal(payload[0]?.snapshot.perBasis.proteinX100, 1250);
    assert.equal(payload[0]?.snapshot.rounding, "TENTHS");
    const [version] = await targets.listVersions(client.id);
    assert.deepEqual(version?.days[0]?.kcal, { minX100: 200000, maxX100: 220000 });
    assert.deepEqual(version?.homeAdjustment?.manual.protein, { minX100: 10000, maxX100: 12000 });
    assert.deepEqual((await targets.listExceptions(client.id))[0]?.corridors.kcal,
      { minX100: 180000, maxX100: 180000 });
    assert.deepEqual(await runMigrations(writer, devNutritionCatalog, DEV_NUTRITION_LEDGER), []);
    assert.equal((await foods.get("old-food"))?.proteinX100, 1250);
    const edited = await diary.editEntry(client.id, entry!.id, entry!.revision, { quantityX10: 250, slot: "BREAKFAST", override: null });
    assert.equal(edited.snapshot.rounding, "HUNDREDTHS");
    assert.equal(edited.snapshot.eaten.proteinX100, 313);
    const explicit = await foods.create({ name: "Explicit fixture", brand: null, unit: "G", amountX10: 1000, kcalMode: "EXPLICIT", kcalX100: 400,
      proteinX100: 100, fatX100: 0, carbsX100: 0 });
    assert.equal((await foods.get(explicit.id))?.kcalMode, "EXPLICIT", "совпадение с 4/9/4 не стирает режим");
  } finally { await targets.close(); await diary.close(); await foods.close(); await clients.close(); }
});

test("ошибка преобразования откатывает DDL и ledger; рабочая база не остаётся наполовину обновлённой", async () => {
  const { db, clients, writer } = await oldStore();
  try {
    db.prepare("UPDATE food_products SET protein_x10 = 1.5 WHERE id = 'old-food'").run();
    await assert.rejects(runMigrations(writer, devNutritionCatalog, DEV_NUTRITION_LEDGER), /NUTRITION_PRECISION_INVALID/u);
    assert.equal((db.prepare("SELECT max(version) AS v FROM nutrition_schema_migrations").get() as { v: number }).v, 2);
    assert.equal((db.prepare("SELECT protein_x10 AS v FROM food_products").get() as { v: number }).v, 1.5);
  } finally { await clients.close(); }
});

test("повторный scan сохраняет ID, неизвестные калории и метаданные, не переписывает дневник", async () => {
  const { shared, clients, client } = await oldStore();
  const foods = new DevFoodCatalogRepository(shared, "precision-test");
  const diary = new DevNutritionDiaryRepository(shared, "precision-test");
  const engine = (protein: string): NutritionOcrPort => ({ recognize: async () => ({
    width: 1000, height: 1000, engine: "synthetic-integration-fixture",
    tokens: ["на 100 г", `Белки ${protein} г`, "Жиры 0 г", "Углеводы 0 г"].map((text, index) =>
      ({ text, x: 0.1, y: 0.1 + index * 0.1, width: 0.7, height: 0.04, confidence: 0.95 })),
  }) });
  try {
    await foods.initialize(); await diary.initialize();
    const first = (await scanNutritionLabel(engine("2,55"), "fixture", new AbortController().signal)).draft;
    assert.equal((await foods.search()).length, 1, "распознавание ещё ничего не записало");
    const created = await foods.create({ name: "Repeat fixture", brand: "Fixture brand", barcode: "12345678",
      ...first.basis!, ...first.nutrients, kcalMode: "EXPLICIT" });
    await diary.addEntries(client.id, [{ localDate: "2026-11-21", slot: "BREAKFAST", snapshot: snapshotOfFood(created, 500) }]);
    const second = (await scanNutritionLabel(engine("8,25"), "fixture", new AbortController().signal)).draft;
    assert.equal((await foods.get(created.id))?.proteinX100, 255, "новый черновик не заменяет каталог до Save");
    const updated = await foods.update(created.id, created.revision, { ...created, ...second.basis!, ...second.nutrients, kcalMode: "EXPLICIT" });
    assert.equal(updated.id, created.id);
    assert.equal(updated.revision, created.revision + 1);
    assert.equal((await foods.search()).length, 2, "повтор не создаёт дубликат");
    assert.equal(updated.brand, "Fixture brand");
    assert.equal(updated.barcode, "12345678");
    assert.equal((await foods.get(created.id))?.kcalX100, null);
    assert.equal((await foods.get(created.id))?.kcalMode, "EXPLICIT");
    assert.equal(snapshotOfFood(updated, 500).eaten.proteinX100, 413);
    const [history] = await diary.listEntries(client.id, "2026-11-21", "2026-11-21");
    assert.equal(history?.snapshot.eaten.proteinX100, 128);
    await assert.rejects(foods.update(created.id, created.revision, updated), /FOOD_STALE/u);
  } finally { await diary.close(); await foods.close(); await clients.close(); }
});

test("старый backup сначала проверяется без изменения чисел, затем приватная staged-копия обновляется", async () => {
  const { db, clients, writer } = await oldStore();
  try {
    const identity = { applicationId: 0x41544c44, product: "athlete_diary", formatVersion: 1, workspaceId: "precision-test" };
    db.exec(`PRAGMA application_id = ${identity.applicationId}; CREATE TABLE app_database_identity
      (id INTEGER PRIMARY KEY, product TEXT NOT NULL, format_version INTEGER NOT NULL, workspace_id TEXT NOT NULL);
      INSERT INTO app_database_identity VALUES (1,'athlete_diary',1,'precision-test')`);
    const clientOwner = SCHEMA_OWNERS.find((owner) => owner.owner === "clients")!;
    const nutritionOwner = SCHEMA_OWNERS.find((owner) => owner.owner === "nutrition")!;
    const oldOwners = [clientOwner, { ...nutritionOwner, chain: nutritionOwner.chain.slice(0, 2) }];
    const newOwners = [clientOwner, nutritionOwner];
    const sql = nodeSnapshotSql(db);
    const oldEngine = new SqliteSnapshotEngine({ identity, owners: oldOwners });
    const manifest = await oldEngine.sealSnapshot(sql, { backupId: "11111111-1111-4111-8111-111111111111", createdAt: "2026-11-20T12:00:00.000Z" });
    const currentEngine = new SqliteSnapshotEngine({ identity, owners: newOwners });
    assert.equal((await currentEngine.validateSnapshot(sql)).contentSha256, manifest.contentSha256);
    assert.equal((db.prepare("SELECT protein_x10 AS v FROM food_products").get() as { v: number }).v, 125);
    await currentEngine.stageSnapshot(sql);
    await runMigrations(writer, devNutritionCatalog, DEV_NUTRITION_LEDGER);
    assert.equal((db.prepare("SELECT protein_x100 AS v FROM food_products").get() as { v: number }).v, 1250);
    assert.equal(await inspectDatabaseIdentity(nodeSqlitePort(db), identity, newOwners), "OWNED");
    await assert.rejects(inspectDatabaseIdentity(nodeSqlitePort(db), identity, oldOwners), (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "DATABASE_NEWER");
  } finally { await clients.close(); }
});

import { DevClientRepository } from "../apps/mobile/src/features/clients/data/DevClientRepository.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { importHistoricalFixture } from "./support/import-historical-fixture.ts";
import { DevFoodCatalogRepository } from "../apps/mobile/src/features/nutrition/data/DevFoodCatalogRepository.ts";
import { DevRecipeCatalogRepository } from "../apps/mobile/src/features/nutrition/data/DevRecipeCatalogRepository.ts";
import type { FoodInput } from "../apps/mobile/src/features/nutrition/domain/FoodModel.ts";
import { snapshotOfFood, snapshotOfRecipe } from "../apps/mobile/src/features/nutrition/domain/FoodSnapshot.ts";
import { recipeBases, recipeTotals, validateRecipe } from "../apps/mobile/src/features/nutrition/domain/RecipeRules.ts";
import { SharedSqliteDatabase } from "../apps/mobile/src/shared/db/SharedSqliteDatabase.ts";
import { nodeSqlitePort } from "./support/node-sqlite-port.ts";

const WS = "synthetic-workspace-a";
const NOW = new Date("2026-10-20T10:00:00.000Z");

/** На 100 г: ккал 360, Б 12,5, Ж 6,2, У 60. */
const OATS: FoodInput = { name: "Овсянка", brand: null, unit: "G", amountX10: 1000, kcalX100: 36000, proteinX100: 1250, fatX100: 620, carbsX100: 6000 };
/** На 100 мл: ккал 52, Б 3, Ж 2,5, У 4,7. */
const MILK: FoodInput = { name: "Молоко", brand: null, unit: "ML", amountX10: 1000, kcalX100: 5200, proteinX100: 300, fatX100: 250, carbsX100: 470 };

async function stores() {
  const db = new DatabaseSync(":memory:");
  const shared = new SharedSqliteDatabase(async () => nodeSqlitePort(db));
  await new DevClientRepository(shared, WS, []).initialize();
  const foods = new DevFoodCatalogRepository(shared, WS);
  const recipes = new DevRecipeCatalogRepository(shared, WS);
  await foods.initialize();
  await recipes.initialize();
  const oats = await foods.create(OATS, NOW);
  const milk = await foods.create(MILK, NOW);
  const close = async () => { await recipes.close(); await foods.close(); };
  return { db, foods, recipes, oats, milk, close };
}
const code = (name: string) => (error: unknown) => error instanceof Error && error.message === name;

test("рецепт: optional details сохраняются/читаются, не меняют snapshot; omission сохраняет, null очищает", async () => {
  const { recipes, oats, milk, close } = await stores();
  try {
    const input = porridge(oats.id, milk.id);
    const details = { prepMinutes: 0, cookMinutes: 15, categories: ["Завтрак"], steps: ["Смешать", "Сварить"], photoUri: "file:///synthetic/photo.jpg" };
    const created = await recipes.create({ ...input, details }, NOW);
    assert.deepEqual((await recipes.get(created.id))?.details, details);
    assert.equal(created.createdAt, NOW.toISOString());
    const snapshot = snapshotOfRecipe(created, "PORTION", 10);
    const edited = await recipes.update(created.id, 1, { ...input, name: "Другое название" }, NOW);
    assert.deepEqual(edited.details, details);
    const cleared = await recipes.update(created.id, 2, { ...input, details: null }, NOW);
    assert.equal(cleared.details, null);
    assert.deepEqual(snapshotOfRecipe(cleared, "PORTION", 10), snapshot);
    for (const patch of [{ prepMinutes: -1 }, { cookMinutes: 1.5 }, { categories: [""] }, { steps: [""] }, { photoUri: "https://example.org/image.jpg" }]) {
      await assert.rejects(recipes.create({ ...input, details: { ...details, ...patch } }), code("RECIPE_DETAILS_INVALID"));
    }
  } finally { await close(); }
});

/** Каша: овсянка 50 г + молоко 200 мл; 2 порции; готовое блюдо 400 г. */
const porridge = (oatsId: string, milkId: string) => ({ name: "Каша", servingsX10: 20, cookedMassX10: 4000,
  ingredients: [{ foodId: oatsId, quantityX10: 500 }, { foodId: milkId, quantityX10: 2000 }] });

test("N01 §49.4.2: итог рецепта — сумма ингредиентов; порция и 100 г считаются от массы готового блюда", async () => {
  const { recipes, oats, milk, close } = await stores();
  try {
    const recipe = await recipes.create(porridge(oats.id, milk.id), NOW);
    // Овсянка 50 г: 180 ккал, Б 6,3 (6,25 округлено), Ж 3,1, У 30; молоко 200 мл: 104 ккал, Б 6, Ж 5, У 9,4.
    assert.deepEqual(recipeTotals(recipe), { kcalX100: 28400, proteinX100: 1225, fatX100: 810, carbsX100: 3940 });
    const [portion, hundred] = recipeBases(recipe);
    assert.deepEqual(portion, { basis: { unit: "PORTION", amountX10: 10 }, nutrients: { kcalX100: 14200, proteinX100: 613, fatX100: 405, carbsX100: 1970 } });
    assert.deepEqual(hundred, { basis: { unit: "G", amountX10: 1000 }, nutrients: { kcalX100: 7100, proteinX100: 306, fatX100: 203, carbsX100: 985 } });
  } finally { await close(); }
});

test("N01 §49.4.3: без массы готового блюда граммов нет — масса не выдумывается по сырому весу", async () => {
  const { recipes, oats, milk, close } = await stores();
  try {
    const recipe = await recipes.create({ ...porridge(oats.id, milk.id), cookedMassX10: null }, NOW);
    assert.deepEqual(recipeBases(recipe).map((item) => item.basis.unit), ["PORTION"]);
    assert.throws(() => snapshotOfRecipe(recipe, "G", 2000), code("INVALID_PORTION"));
  } finally { await close(); }
});

test("ADR-029: рецепт считается как сумма дня — неизвестное = 0, неизвестно только если неизвестно у всех; калории без числа из известных Б/Ж/У", async () => {
  const { foods, recipes, oats, close } = await stores();
  try {
    const sugar = await foods.create({ name: "Сахар", brand: null, unit: "G", amountX10: 1000, kcalX100: 38700, proteinX100: null, fatX100: null, carbsX100: 9980 }, NOW);
    const recipe = await recipes.create({ name: "Сладкая каша", servingsX10: 10, cookedMassX10: null,
      ingredients: [{ foodId: oats.id, quantityX10: 1000 }, { foodId: sugar.id, quantityX10: 100 }] }, NOW);
    const totals = recipeTotals(recipe);
    assert.equal(totals.proteinX100, 1250, "белок только у овсянки: 12,5 г, сахар не обнуляет итог");
    assert.equal(totals.fatX100, 620, "жир только у овсянки");
    assert.equal(totals.kcalX100, 36000 + 3870, "калории известны у обоих — сумма есть");
    // Продукт без калорий: они досчитываются из известных Б/Ж/У (углеводы 9,98 г → 39,92 ккал).
    const noKcal = await foods.create({ name: "Сироп", brand: null, unit: "G", amountX10: 1000, kcalX100: null, proteinX100: null, fatX100: null, carbsX100: 5000 }, NOW);
    const syrup = await recipes.create({ name: "Сироп отдельно", servingsX10: 10, cookedMassX10: null, ingredients: [{ foodId: noKcal.id, quantityX10: 1000 }] }, NOW);
    assert.deepEqual(recipeTotals(syrup), { kcalX100: 20000, proteinX100: null, fatX100: null, carbsX100: 5000 }, "100 г с 50 г углеводов = 200 ккал; белок и жир неизвестны");
  } finally { await close(); }
});

test("N01 §49.5: снимок порции не меняется от правки продукта и рецепта; сумма дня не удваивает ингредиенты", async () => {
  const { foods, recipes, oats, milk, close } = await stores();
  try {
    const recipe = await recipes.create(porridge(oats.id, milk.id), NOW);
    const snapshot = snapshotOfRecipe(recipe, "PORTION", 15);
    assert.deepEqual(snapshot.eaten, { kcalX100: 21300, proteinX100: 920, fatX100: 608, carbsX100: 2955 }, "1,5 порции: 1420×1,5 ккал и т.д.");
    assert.deepEqual(snapshot.source, { kind: "RECIPE", id: recipe.id });
    assert.deepEqual(snapshot.ingredients.map((item) => item.name), ["Овсянка", "Молоко"], "состав — справка");

    const food = snapshotOfFood(oats, 500);
    assert.deepEqual(food.eaten, { kcalX100: 18000, proteinX100: 625, fatX100: 310, carbsX100: 3000 });
    const before = JSON.stringify([snapshot, food]);

    await foods.update(oats.id, 1, { ...OATS, kcalX100: 1000 }, NOW);
    await recipes.update(recipe.id, 1, { ...porridge(oats.id, milk.id), name: "Каша новая", servingsX10: 10 }, NOW);
    await foods.archive(milk.id, 1, NOW);
    assert.equal(JSON.stringify([snapshot, food]), before, "ранее сохранённый снимок неизменяем");
    const reloaded = await recipes.get(recipe.id);
    assert.notEqual(recipeTotals(reloaded!).kcalX100, 2840, "новое использование считается по новым значениям");
  } finally { await close(); }
});

test("N01 рецепты: проверка ввода, состав без повторов и скрытых новых продуктов, правка по revision, скрытие", async () => {
  const { foods, recipes, oats, milk, close } = await stores();
  try {
    const base = porridge(oats.id, milk.id);
    assert.throws(() => validateRecipe({ ...base, name: " " }), code("RECIPE_NAME_INVALID"));
    assert.throws(() => validateRecipe({ ...base, servingsX10: 0 }), code("RECIPE_SERVINGS_INVALID"));
    assert.throws(() => validateRecipe({ ...base, cookedMassX10: 0 }), code("RECIPE_MASS_INVALID"));
    assert.throws(() => validateRecipe({ ...base, ingredients: [] }), code("RECIPE_INGREDIENT_INVALID"));
    assert.throws(() => validateRecipe({ ...base, ingredients: [base.ingredients[0]!, base.ingredients[0]!] }), code("RECIPE_INGREDIENT_INVALID"));
    assert.throws(() => validateRecipe({ ...base, ingredients: [{ foodId: oats.id, quantityX10: 0 }] }), code("RECIPE_INGREDIENT_INVALID"));
    await assert.rejects(recipes.create({ ...base, ingredients: [{ foodId: "missing", quantityX10: 100 }] }, NOW), code("FOOD_SOURCE_UNAVAILABLE"));

    const recipe = await recipes.create(base, NOW);
    await foods.archive(milk.id, 1, NOW);
    const kept = await recipes.update(recipe.id, 1, { ...base, name: "Каша 2" }, NOW);
    assert.deepEqual([kept.name, kept.revision, kept.ingredients.length], ["Каша 2", 2, 2], "скрытый продукт, уже бывший в рецепте, остаётся");
    await assert.rejects(recipes.create({ ...base, name: "Другая" }, NOW), code("FOOD_SOURCE_UNAVAILABLE"), "новый рецепт со скрытым продуктом нельзя");
    await assert.rejects(recipes.update(recipe.id, 1, base, NOW), code("RECIPE_STALE"));

    assert.deepEqual((await recipes.search("каш")).map((item) => item.id), [recipe.id]);
    const hidden = await recipes.archive(recipe.id, 2, NOW);
    assert.notEqual(hidden.archivedAt, null);
    assert.deepEqual(await recipes.search(), []);
    assert.equal((await recipes.get(recipe.id))?.ingredients.length, 2, "скрытый рецепт читается по id вместе с составом");
    assert.equal((await recipes.archive(recipe.id, 2, NOW)).revision, hidden.revision);
  } finally { await close(); }
});

test("N01 схема: ингредиент нельзя удалить из каталога физически, пока он в рецепте", async () => {
  const { db, recipes, oats, milk, close } = await stores();
  try {
    await recipes.create(porridge(oats.id, milk.id), NOW);
    assert.throws(() => db.prepare("DELETE FROM food_products WHERE id = ?").run(oats.id), /FOREIGN KEY/u);
  } finally { await close(); }
});

test("N01 миграции: рецепты работают на БД, где v1 уже применена без индекса личности продукта", async () => {
  const db = new DatabaseSync(":memory:");
  const { devNutritionCatalog, DEV_NUTRITION_LEDGER } = await import("./d01/history/DevNutritionCatalog.ts");
  const { runMigrations } = await import("../apps/mobile/src/shared/db/MigrationRunner.ts");
  const shared = new SharedSqliteDatabase(async () => nodeSqlitePort(db));
  await new DevClientRepository(shared, WS, []).initialize();
  const { writer } = await shared.acquire();
  await runMigrations(writer, [devNutritionCatalog[0]!], DEV_NUTRITION_LEDGER);
  const imported = await importHistoricalFixture(db, devNutritionCatalog, DEV_NUTRITION_LEDGER);
  const foods = new DevFoodCatalogRepository(imported.shared, WS);
  const recipes = new DevRecipeCatalogRepository(imported.shared, WS);
  await foods.initialize();
  await recipes.initialize();
  try {
    const oats = await foods.create(OATS, NOW);
    const recipe = await recipes.create({ name: "Каша", servingsX10: 10, cookedMassX10: null, ingredients: [{ foodId: oats.id, quantityX10: 500 }] }, NOW);
    assert.equal(recipe.ingredients.length, 1);
  } finally { await recipes.close(); await foods.close(); await shared.release(); }
});

test("P-32/P-30/P-34: описание, избранное и кулинарная книга рецепта; флаги не меняют revision и не трогают снимки", async () => {
  const { recipes, oats, milk, close } = await stores();
  try {
    const created = await recipes.create({ ...porridge(oats.id, milk.id), description: "  Варить 10 минут  " }, NOW);
    assert.equal(created.description, "Варить 10 минут");
    assert.equal(created.favorite, false);
    assert.equal(created.inCookbook, false);
    const snapshotBefore = snapshotOfRecipe(created, "PORTION", 10);

    const inBook = await recipes.setInCookbook(created.id, true, NOW);
    const starred = await recipes.setFavorite(created.id, true, NOW);
    assert.deepEqual([inBook.inCookbook, starred.favorite, starred.revision], [true, true, created.revision]);
    assert.deepEqual((await recipes.search("", "COOKBOOK")).map((recipe) => recipe.id), [created.id]);
    assert.deepEqual((await recipes.search("", "FAVORITES")).map((recipe) => recipe.id), [created.id]);
    assert.deepEqual(snapshotOfRecipe(starred, "PORTION", 10), snapshotBefore, "снимок для дневника не зависит от флагов");

    const edited = await recipes.update(created.id, created.revision, { ...porridge(oats.id, milk.id), description: null }, NOW);
    assert.equal(edited.description, null);
    assert.deepEqual([edited.favorite, edited.inCookbook], [true, true], "правка состава не снимает флаги");
    await recipes.setInCookbook(created.id, false, NOW);
    assert.deepEqual(await recipes.search("", "COOKBOOK"), []);
    assert.throws(() => validateRecipe({ ...porridge(oats.id, milk.id), description: "а".repeat(501) }), code("RECIPE_DESCRIPTION_INVALID"));
    await assert.rejects(recipes.setFavorite("no-such-recipe", true, NOW), code("RECIPE_STALE"));
  } finally { await close(); }
});

test("ревью S1: правка без описания не затирает его; ингредиент несёт массу штуки; повтор флага не публикует событие", async () => {
  const { foods, recipes, oats, milk, close } = await stores();
  try {
    const piece = await foods.create({ ...OATS, name: "Яйцо", barcode: "4600000000012", gramsPerPieceX10: 550 }, NOW);
    const created = await recipes.create({ name: "Омлет", servingsX10: 10, cookedMassX10: null, description: "Со сковородой",
      ingredients: [{ foodId: piece.id, quantityX10: 1100 }] }, NOW);
    assert.equal(created.ingredients[0]?.food.gramsPerPieceX10, 550, "состав рецепта знает массу штуки");
    assert.equal(created.ingredients[0]?.food.barcode, "4600000000012");
    const edited = await recipes.update(created.id, created.revision, { name: "Омлет 2", servingsX10: 20, cookedMassX10: null,
      ingredients: [{ foodId: piece.id, quantityX10: 1100 }] }, NOW);
    assert.equal(edited.description, "Со сковородой", "поле не передано — старое значение сохраняется");
    const cleared = await recipes.update(created.id, edited.revision, { name: "Омлет 2", servingsX10: 20, cookedMassX10: null, description: null,
      ingredients: [{ foodId: piece.id, quantityX10: 1100 }] }, NOW);
    assert.equal(cleared.description, null, "явный null очищает");

    const food = await foods.update(piece.id, piece.revision, { ...OATS, name: "Яйцо С1" }, NOW);
    assert.equal(food.barcode, "4600000000012");
    assert.equal(food.gramsPerPieceX10, 550, "поля не переданы — не затираются");
    const wiped = await foods.update(piece.id, food.revision, { ...OATS, name: "Яйцо С1", barcode: null, gramsPerPieceX10: null }, NOW);
    assert.deepEqual([wiped.barcode, wiped.gramsPerPieceX10], [null, null], "явный null очищает");

    let events = 0;
    const off = recipes.subscribeCommittedChanges(() => { events += 1; });
    await recipes.setFavorite(created.id, true, NOW);
    await recipes.setFavorite(created.id, true, NOW);
    off();
    assert.equal(events, 1, "повтор того же значения — не изменение");
    void oats; void milk;
  } finally { await close(); }
});

test("NUT-002: единицу продукта из рецепта сменить нельзя, значения рецепта не меняются; без рецепта — можно", async () => {
  const { foods, recipes, oats, milk, close } = await stores();
  try {
    const recipe = await recipes.create({ name: "Каша", servingsX10: 10, cookedMassX10: null, ingredients: [{ foodId: oats.id, quantityX10: 500 }] }, NOW);
    const before = recipeBases(recipe)[0]!.nutrients;
    await assert.rejects(foods.update(oats.id, oats.revision, { ...OATS, unit: "PIECE", amountX10: 10 }, NOW), code("FOOD_UNIT_LOCKED"));
    assert.equal((await foods.get(oats.id))?.unit, "G");
    assert.deepEqual(recipeBases((await recipes.get(recipe.id))!)[0]!.nutrients, before);
    // Количество основы и значения менять можно: пропорция сохраняется.
    const renamed = await foods.update(oats.id, oats.revision, { ...OATS, name: "Овсянка 2", amountX10: 2000, kcalX100: 72000 }, NOW);
    assert.equal(renamed.amountX10, 2000);
    // Продукт вне рецептов меняет единицу свободно.
    assert.equal((await foods.update(milk.id, milk.revision, { ...MILK, unit: "G" }, NOW)).unit, "G");
  } finally { await close(); }
});

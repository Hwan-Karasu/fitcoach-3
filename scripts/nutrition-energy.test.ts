import assert from "node:assert/strict";
import test from "node:test";
import { kcalFromMacrosX100, kcalIsDerived, kcalRangeFromMacros } from "../apps/mobile/src/features/nutrition/domain/EnergyRules.ts";

test("калории считаются сами: 1 г белка = 4 ккал, жира = 9 ккал, углеводов = 4 ккал (значения в десятых долях)", () => {
  assert.equal(kcalFromMacrosX100({ proteinX100: 14000, fatX100: 5500, carbsX100: 18000 }), 177500, "4·140 + 9·55 + 4·180 = 1775 ккал");
  assert.equal(kcalFromMacrosX100({ proteinX100: 100, fatX100: 0, carbsX100: 0 }), 400, "1 г белка = 4 ккал");
  assert.equal(kcalFromMacrosX100({ proteinX100: 0, fatX100: 100, carbsX100: 0 }), 900, "1 г жира = 9 ккал");
  assert.equal(kcalFromMacrosX100({ proteinX100: 0, fatX100: 0, carbsX100: 100 }), 400, "1 г углеводов = 4 ккал");
  assert.equal(kcalFromMacrosX100({ proteinX100: 1250, fatX100: 620, carbsX100: 6000 }), 34580, "овсянка на 100 г: 4·12,5 + 9·6,2 + 4·60 = 345,8 ккал");
});

test("неполные данные не дают калорий: нет любого из Б/Ж/У — null, а не сумма «что есть»", () => {
  assert.equal(kcalFromMacrosX100({ proteinX100: 14000, fatX100: null, carbsX100: 18000 }), null);
  assert.equal(kcalFromMacrosX100({ proteinX100: null, fatX100: null, carbsX100: null }), null);
  assert.equal(kcalFromMacrosX100({ proteinX100: 0, fatX100: 0, carbsX100: 0 }), 0, "явные нули — известные нули");
});

test("диапазон калорий из диапазонов Б/Ж/У: нижняя из нижних, верхняя из верхних; целое число ккал", () => {
  const range = kcalRangeFromMacros({ protein: { minX100: 14000, maxX100: 16000 }, fat: { minX100: 5500, maxX100: 7000 }, carbs: { minX100: 18000, maxX100: 22000 } });
  assert.deepEqual(range, { minX100: 177500, maxX100: 215000 }, "1775–2150 ккал");
  assert.deepEqual(kcalRangeFromMacros({ protein: { minX100: 1250, maxX100: 1250 }, fat: { minX100: 620, maxX100: 620 }, carbs: { minX100: 6000, maxX100: 6000 } }), { minX100: 34600, maxX100: 34600 }, "345,8 → 346 ккал целым");
  assert.equal(kcalRangeFromMacros({ protein: { minX100: 14000, maxX100: 16000 }, fat: null, carbs: { minX100: 18000, maxX100: 22000 } }), null);
});

test("NUT-005: калории продукта, совпавшие с 4/9/4 по Б/Ж/У, считаются авто; свои и неполные — нет", () => {
  assert.equal(kcalIsDerived({ kcalX100: 177500, proteinX100: 14000, fatX100: 5500, carbsX100: 18000 }), true, "4·140 + 9·55 + 4·180 = 1775 ккал");
  assert.equal(kcalIsDerived({ kcalX100: 170000, proteinX100: 14000, fatX100: 5500, carbsX100: 18000 }), false, "введены вручную");
  assert.equal(kcalIsDerived({ kcalX100: 36000, proteinX100: 1250, fatX100: null, carbsX100: 6000 }), false, "жир неизвестен — авторасчёта нет");
  assert.equal(kcalIsDerived({ kcalX100: null, proteinX100: 1250, fatX100: 620, carbsX100: 6000 }), false, "калорий нет");
});

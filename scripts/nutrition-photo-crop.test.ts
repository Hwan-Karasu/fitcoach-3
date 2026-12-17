import assert from "node:assert/strict";
import test from "node:test";
import { FULL_NUTRITION_CROP, fitNutritionPhoto, moveNutritionCrop, nutritionPixelCrop, orientedNutritionSize, turnNutritionCrop } from "../apps/mobile/src/features/nutrition/domain/NutritionPhoto.ts";

test("поворот вправо сохраняет выбранный фрагмент и меняет размеры кадра", () => {
  const photo = { width: 800, height: 400 };
  const crop = { left: 0.125, top: 0.25, right: 0.5, bottom: 0.75 };
  const rotated = turnNutritionCrop(crop);
  assert.deepEqual(fitNutritionPhoto(orientedNutritionSize(photo, 90), 400, 400), { x: 100, y: 0, width: 200, height: 400 });
  assert.deepEqual(nutritionPixelCrop(orientedNutritionSize(photo, 90), rotated), { originX: 100, originY: 100, width: 200, height: 300 });
  assert.deepEqual(nutritionPixelCrop(orientedNutritionSize(photo, 180), turnNutritionCrop(rotated)), { originX: 400, originY: 100, width: 300, height: 200 });
  assert.deepEqual(turnNutritionCrop(turnNutritionCrop(turnNutritionCrop(rotated))), crop);
  assert.deepEqual(turnNutritionCrop(FULL_NUTRITION_CROP), FULL_NUTRITION_CROP);
});

test("обрезка горизонтальной этикетки учитывает свободное пространство под фото", () => {
  const photo = { width: 4000, height: 1000 };
  const fit = fitNutritionPhoto(photo, 400, 500);
  assert.deepEqual(fit, { x: 0, y: 200, width: 400, height: 100 });
  const crop = moveNutritionCrop(FULL_NUTRITION_CROP, "start", 40 / fit.width, 10 / fit.height);
  assert.deepEqual(nutritionPixelCrop(photo, crop), { originX: 400, originY: 100, width: 3600, height: 900 });
});

test("углы не пересекаются и не выходят за исходное фото", () => {
  const photo = { width: 4032, height: 3024 };
  const crop = moveNutritionCrop(FULL_NUTRITION_CROP, "end", -9, -9);
  assert.deepEqual(nutritionPixelCrop(photo, crop), { originX: 0, originY: 0, width: 323, height: 242 });
  assert.throws(() => nutritionPixelCrop(photo, { ...crop, left: 0.5 }), /OCR_CROP_INVALID/u);
});

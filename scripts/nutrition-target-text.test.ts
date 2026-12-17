import assert from "node:assert/strict";
import test from "node:test";
import { formatTargetText, parseTargetText } from "../apps/mobile/src/features/nutrition/domain/TargetText.ts";

test("ввод цели одной ячейкой: «22» — точное число, «22-30» — диапазон; значения в сотых долях", () => {
  assert.deepEqual(parseTargetText("22"), { minX100: 2200, maxX100: 2200 }, "точная цель — равные границы (§49.8.1.1)");
  assert.deepEqual(parseTargetText("22-30"), { minX100: 2200, maxX100: 3000 });
  assert.deepEqual(parseTargetText(" 1900 – 2100 "), { minX100: 190000, maxX100: 210000 }, "пробелы и длинное тире");
  assert.deepEqual(parseTargetText("1900—2100"), { minX100: 190000, maxX100: 210000 }, "длинное тире без пробелов");
  assert.deepEqual(parseTargetText("12,5-14.5"), { minX100: 1250, maxX100: 1450 }, "запятая и точка");
  assert.deepEqual(parseTargetText("140-140"), { minX100: 14000, maxX100: 14000 });
});

test("пусто — «цели нет» (null, не 0); порядок границ молча не меняется; мусор — invalid", () => {
  assert.equal(parseTargetText(""), null);
  assert.equal(parseTargetText("   "), null);
  for (const bad of ["30-22", "22-", "-30", "abc", "22-30-40", "1,255", "22 30", "0-0x", "--"]) assert.equal(parseTargetText(bad), "invalid", bad);
  assert.deepEqual(parseTargetText("0"), { minX100: 0, maxX100: 0 }, "явный ноль — допустимая цель, а не «нет цели»");
});

test("обратное форматирование: равные границы — одно число, иначе «мин-макс»", () => {
  assert.equal(formatTargetText({ minX100: 2200, maxX100: 2200 }), "22");
  assert.equal(formatTargetText({ minX100: 2200, maxX100: 3000 }), "22-30");
  assert.equal(formatTargetText({ minX100: 1250, maxX100: 1450 }), "12,5-14,5");
  assert.equal(formatTargetText(null), "");
  assert.deepEqual(parseTargetText(formatTargetText({ minX100: 190000, maxX100: 210000 })), { minX100: 190000, maxX100: 210000 }, "формат читается обратно");
});

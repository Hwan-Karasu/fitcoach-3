import { roundNutrient, type PortionRounding } from "./NutrientPrecision.ts";
import { isLocalDate } from "../../../shared/domain/LocalDate.ts";
import { FOOD_BASIS_UNITS, type Nutrients } from "./FoodModel.ts";
import { entryNutrients, sumNutrients } from "./EnergyRules.ts";
import { scaleNutrients } from "./FoodRules.ts";
import type { FoodSnapshot } from "./FoodSnapshot.ts";
import { MEAL_SLOTS, type DaySummary, type EatenEntry, type MealSlot } from "./DiaryModel.ts";

export type DiaryRuleError =
  | "DIARY_DATE_INVALID"
  | "DIARY_SLOT_INVALID"
  | "DIARY_SNAPSHOT_INVALID"
  | "DIARY_COPY_SAME_TARGET"
  | "DIARY_OVERRIDE_INVALID"
  | "WATER_INVALID"
  | "INVALID_PORTION";

function fail(code: DiaryRuleError): never { throw new Error(code); }

const QUANTITY_MAX_X10 = 10_000_000;
/** Больше 20 л воды за день — опечатка. */
export const WATER_MAX_ML = 20_000;

export { isLocalDate };

export function assertDate(value: string): void {
  if (!isLocalDate(value)) fail("DIARY_DATE_INVALID");
}

export function assertSlot(slot: string): asserts slot is MealSlot {
  if (!(MEAL_SLOTS as readonly string[]).includes(slot)) fail("DIARY_SLOT_INVALID");
}

export function assertQuantity(quantityX10: number): void {
  if (!Number.isInteger(quantityX10) || quantityX10 <= 0 || quantityX10 > QUANTITY_MAX_X10) fail("INVALID_PORTION");
}

export function assertWater(ml: number): void {
  if (!Number.isInteger(ml) || ml <= 0 || ml > WATER_MAX_ML) fail("WATER_INVALID");
}

/**
 * Проверяет снимок перед записью и пересчитывает `eaten` из значений на основу и количества: вызывающему не доверяем итог,
 * так что запись и суммы дня всегда согласованы.
 */
export function normalizeSnapshot(snapshot: FoodSnapshot): FoodSnapshot {
  const name = snapshot.name.trim();
  if (name === "" || (snapshot.source.kind !== "FOOD" && snapshot.source.kind !== "RECIPE") || snapshot.source.id === ""
    || !FOOD_BASIS_UNITS.includes(snapshot.basis.unit)) fail("DIARY_SNAPSHOT_INVALID");
  assertQuantity(snapshot.quantityX10);
  if (snapshot.rounding !== undefined && snapshot.rounding !== "TENTHS" && snapshot.rounding !== "HUNDREDTHS") fail("DIARY_SNAPSHOT_INVALID");
  const eaten = scaleNutrients({ ...snapshot.basis, ...snapshot.perBasis }, snapshot.quantityX10, snapshot.rounding);
  return { ...snapshot, name, eaten };
}

// Суммирование живёт в EnergyRules (общее с рецептами, без цикла импортов); здесь — прежнее место импорта.
export { entryNutrients, sumNutrients };

/** Итоги одного дня по записям этой даты. Без пищевых записей день `NO_FOOD` и без чисел; вода сюда не входит. */
export function summarizeDay(localDate: string, entries: readonly EatenEntry[]): DaySummary {
  const day = entries.filter((entry) => entry.localDate === localDate);
  const bySlot = Object.fromEntries(MEAL_SLOTS.map((slot) => {
    const slotEntries = day.filter((entry) => entry.slot === slot);
    return [slot, slotEntries.length === 0 ? null : sumNutrients(slotEntries.map((entry) => entry.snapshot.eaten))];
  })) as Record<MealSlot, Nutrients | null>;
  return { localDate, state: day.length === 0 ? "NO_FOOD" : "FOOD_RECORDED", foodEntries: day.length,
    totals: sumNutrients(day.map((entry) => entry.snapshot.eaten)), bySlot };
}

/** Число приёмов пищи за день: приёмы, в которых есть записи (а не число записей); кольцо «Приёмы» на «Главной». */
export function mealCount(summary: DaySummary): number {
  return MEAL_SLOTS.filter((slot) => summary.bySlot[slot] !== null).length;
}

/** Даты «с учётом» (П15=B): есть хотя бы одна пищевая запись. По возрастанию. */
export function accountedDates(entries: readonly Pick<EatenEntry, "localDate">[]): readonly string[] {
  return [...new Set(entries.map((entry) => entry.localDate))].sort();
}

const OVERRIDE_MAX_X100 = 100_000_000;

/** Проверка правки: хотя бы один показатель задан, значения — целые сотые ≥ 0 (явный 0 допустим); `null` — не правится. */
export function assertOverride(values: Nutrients): void {
  const parts = [values.kcalX100, values.proteinX100, values.fatX100, values.carbsX100];
  if (parts.every((value) => value === null) || parts.some((value) => value !== null && (!Number.isInteger(value) || value < 0 || value > OVERRIDE_MAX_X100))) fail("DIARY_OVERRIDE_INVALID");
}

/**
 * Действующие значения записи: правленный показатель — значение правки, пропорционально масштабированное к текущему количеству (`правка × количество / база`),
 * остальные — по каталогу. Неизвестный и не правленный показатель остаётся неизвестным (`null`), а не нулём.
 */
export function effectiveNutrients(catalog: Nutrients, override: { readonly baseQuantityX10: number; readonly values: Nutrients } | null, quantityX10: number, rounding: PortionRounding = "HUNDREDTHS"): Nutrients {
  if (override === null) return catalog;
  const scaled = (value: number | null, fallback: number | null) => value === null ? fallback : roundNutrient((value * quantityX10) / override.baseQuantityX10, rounding);
  return { kcalX100: scaled(override.values.kcalX100, catalog.kcalX100), proteinX100: scaled(override.values.proteinX100, catalog.proteinX100),
    fatX100: scaled(override.values.fatX100, catalog.fatX100), carbsX100: scaled(override.values.carbsX100, catalog.carbsX100) };
}

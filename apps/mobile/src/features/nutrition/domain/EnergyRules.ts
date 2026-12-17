import type { Nutrients } from "./FoodModel.ts";
import type { TargetRange } from "./TargetModel.ts";

/** Энергетическая ценность макронутриентов, ккал на грамм (владелец, UX 2.0): белки 4, жиры 9, углеводы 4. */
export const KCAL_PER_G = { protein: 4, fat: 9, carbs: 4 } as const;

/** Калории из Б/Ж/У; значения и результат — сотые доли (г×100 → ккал×100). Неизвестен любой из трёх — `null`: неполная сумма не выдаётся за итог. */
export function kcalFromMacrosX100(macros: Readonly<{ proteinX100: number | null; fatX100: number | null; carbsX100: number | null }>): number | null {
  if (macros.proteinX100 === null || macros.fatX100 === null || macros.carbsX100 === null) return null;
  return KCAL_PER_G.protein * macros.proteinX100 + KCAL_PER_G.fat * macros.fatX100 + KCAL_PER_G.carbs * macros.carbsX100;
}

/** Совпадение с 4/9/4 — только эвристика для старых вызовов без kcalMode; явный режим имеет приоритет. */
export function kcalIsDerived(nutrients: Readonly<{ kcalX100: number | null; proteinX100: number | null; fatX100: number | null; carbsX100: number | null }>): boolean {
  return nutrients.kcalX100 !== null && nutrients.kcalX100 === kcalFromMacrosX100(nutrients);
}

/** Калории по известным Б/Ж/У (4/9/4): неизвестный нутриент не учитывается; не известен ни один — `null`. Сотые доли, как у `kcalFromMacrosX100`. */
export function kcalFromKnownMacrosX100(macros: Readonly<{ proteinX100: number | null; fatX100: number | null; carbsX100: number | null }>): number | null {
  if (macros.proteinX100 === null && macros.fatX100 === null && macros.carbsX100 === null) return null;
  return KCAL_PER_G.protein * (macros.proteinX100 ?? 0) + KCAL_PER_G.fat * (macros.fatX100 ?? 0) + KCAL_PER_G.carbs * (macros.carbsX100 ?? 0);
}

/** Диапазон калорий из диапазонов Б/Ж/У (нижняя из нижних, верхняя из верхних), округлён до целых ккал. Нет цели хотя бы по одному макро — `null`. */
export function kcalRangeFromMacros(ranges: Readonly<{ protein: TargetRange | null; fat: TargetRange | null; carbs: TargetRange | null }>): TargetRange | null {
  if (ranges.protein === null || ranges.fat === null || ranges.carbs === null) return null;
  const whole = (valueX100: number) => Math.round(valueX100 / 100) * 100;
  const min = kcalFromMacrosX100({ proteinX100: ranges.protein.minX100, fatX100: ranges.fat.minX100, carbsX100: ranges.carbs.minX100 }) as number;
  const max = kcalFromMacrosX100({ proteinX100: ranges.protein.maxX100, fatX100: ranges.fat.maxX100, carbsX100: ranges.carbs.maxX100 }) as number;
  return { minX100: whole(min), maxX100: whole(max) };
}

const NONE: Nutrients = { kcalX100: null, proteinX100: null, fatX100: null, carbsX100: null };

/** Значения записи для показа и сумм: калории без числа досчитываются из известных Б/Ж/У (4/9/4); сам снимок не меняется. */
export function entryNutrients(eaten: Nutrients): Nutrients {
  if (eaten.kcalX100 !== null) return eaten;
  return { ...eaten, kcalX100: kcalFromKnownMacrosX100(eaten) };
}

/** Сумма записей (как в 2.0, решение владельца 2026-10-21): неизвестный нутриент считается нулём; итог неизвестен, только если он неизвестен во всех записях. */
export function sumNutrients(parts: readonly Nutrients[]): Nutrients {
  if (parts.length === 0) return NONE;
  const full = parts.map(entryNutrients);
  const total = (key: keyof Nutrients) => full.every((part) => part[key] === null) ? null : full.reduce((sum, part) => sum + (part[key] ?? 0), 0);
  return { kcalX100: total("kcalX100"), proteinX100: total("proteinX100"), fatX100: total("fatX100"), carbsX100: total("carbsX100") };
}

import type { TargetRange } from "./TargetModel.ts";

/** Запас шкалы над верхней границей коридора, чтобы рамка коридора не упиралась в край полосы. */
const RANGE_HEADROOM = 1.15;

/** Геометрия полосы «съедено / цель» в долях ширины 0…1; `band` — рамка коридора (только для диапазона). */
export interface MacroBarGeometry {
  readonly fill: number;
  readonly band: Readonly<{ left: number; width: number }> | null;
}

/**
 * Полоса макронутриента на «Главной» (макет UI-OWN-069): точная цель — шкала до цели; коридор — шкала на 15 % длиннее верхней границы,
 * рамка отмечает коридор. Неизвестное «съедено» или цель без верхней границы дают пустую полосу, а не нулевое значение.
 */
export function macroBarGeometry(eatenX100: number | null, target: TargetRange | null): MacroBarGeometry {
  if (target === null || target.maxX100 <= 0) return { fill: 0, band: null };
  const isRange = target.minX100 !== target.maxX100;
  const scale = isRange ? target.maxX100 * RANGE_HEADROOM : target.maxX100;
  const fill = eatenX100 === null ? 0 : Math.min(1, Math.max(0, eatenX100 / scale));
  return { fill, band: isRange ? { left: target.minX100 / scale, width: (target.maxX100 - target.minX100) / scale } : null };
}

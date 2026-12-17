import { TOUCH_TARGET } from "../../../../shared/ui/theme/style.ts";
import type { SetField } from "../domain/ExecutionRules.ts";

export const SET_TABLE_GAP = 3;
export const SET_BLOCK_INSET = 4;
export const SET_VALUE_FONT_SIZE = 15;

// Ширины учитывают заголовки и Manrope с табличными цифрами. Дистанция и время имеют более длинный формат.
const inputWidths: Readonly<Record<SetField, number>> = { reps: 32, loadGrams: 36, distanceM: 74, durationSec: 76 };
const preferredInputWidths: Readonly<Record<SetField, number>> = { reps: 40, loadGrams: 46, distanceM: 74, durationSec: 76 };

export function setTableLayout(available: number, fields: readonly SetField[], manual: boolean, fontScale: number) {
  const scale = Math.max(1, fontScale);
  const side = Math.ceil(9 * scale) + 2;
  const minimumButton = Math.max(28, Math.ceil(21 * scale));
  const buttonCount = manual ? 2 : 1;
  const minimumPlan = Math.ceil(26 * scale) + side;
  // «12 × 27,5» занимает около 48 dp при стандартном шрифте плюс обводка и отступы.
  const minimumPrevious = Math.ceil(48 * scale) + 5;
  const rpe = Math.max(22, Math.ceil(20 * scale));
  const values = fields.map((field) => Math.ceil(inputWidths[field] * scale));
  const fixed = minimumButton * buttonCount + minimumPlan + minimumPrevious + rpe
    + values.reduce((total, width) => total + width, 0) + SET_BLOCK_INSET * 2;
  const gapCount = fields.length + 3 + Number(manual);
  const gap = available >= fixed + SET_TABLE_GAP * gapCount ? SET_TABLE_GAP : 2;
  const minimum = fixed + gap * gapCount;
  const width = Math.max(Math.floor(available), minimum);
  let spare = width - minimum;
  const planForTwoDigits = Math.min(Math.ceil(6 * scale), spare);
  spare -= planForTwoDigits;

  // Сначала согласованные размеры полей и кнопок, затем запас для длинного плана и «Пред.».
  const inputGrowth = fields.map((field, index) => Math.ceil(preferredInputWidths[field] * scale) - values[index]!);
  const buttonGrowth = Math.max(0, 40 - minimumButton);
  const desired = buttonGrowth * buttonCount + inputGrowth.reduce((total, amount) => total + amount, 0);
  const growth = desired === 0 ? 0 : Math.min(1, spare / desired);
  const addedToButton = Math.floor(buttonGrowth * growth);
  const control = minimumButton + addedToButton;
  spare -= addedToButton * buttonCount;
  const grownValues = values.map((value, index) => {
    const added = Math.floor(inputGrowth[index]! * growth);
    spare -= added;
    return value + added;
  });
  const planExtra = Math.min(Math.ceil(6 * scale), Math.floor(spare / 3));
  return {
    width, gap, side, control, touchHeight: Math.max(TOUCH_TARGET, control),
    marker: control, plan: minimumPlan + planForTwoDigits + planExtra, previous: minimumPrevious + spare - planExtra,
    values: grownValues, rpe, check: manual ? control : 0,
  };
}

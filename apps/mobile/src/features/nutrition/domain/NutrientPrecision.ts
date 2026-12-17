/** Nutrients use integer hundredths. Food quantities deliberately remain in tenths. */
export function parseNutrientX100(text: string): number | null {
  const normalized = text.trim().replace(",", ".");
  if (!/^\d{1,6}(?:\.\d{1,2})?$/u.test(normalized)) return null;
  const [whole = "", fraction = ""] = normalized.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function formatNutrientX100(value: number): string {
  const whole = Math.trunc(value / 100);
  const fraction = String(value % 100).padStart(2, "0").replace(/0+$/u, "");
  return fraction === "" ? String(whole) : `${whole},${fraction}`;
}

export type PrintedScaleRange = readonly [minimum: number, maximum: number];
interface PrintedAmount { readonly value: number; readonly text: string }

/** The displayed precision bounds the ratios that two printed amounts can represent. */
export function intersectPrintedScale([minimum, maximum]: PrintedScaleRange, primary: PrintedAmount, peer: PrintedAmount): PrintedScaleRange {
  const rounding = ({ text }: PrintedAmount) => 50 / 10 ** (/[.,](\d+)/u.exec(text)?.[1]?.length ?? 0);
  const lower = Math.max(0, peer.value - rounding(peer));
  const upper = peer.value + rounding(peer);
  const denominator = primary.value - rounding(primary);
  return [Math.max(minimum, lower / (primary.value + rounding(primary))),
    Math.min(maximum, denominator > 0 ? upper / denominator : Infinity)];
}

export type PortionRounding = "TENTHS" | "HUNDREDTHS";

/** Preserve the original portion rounding of historical diary facts after upgrade. */
export function roundNutrient(valueX100: number, rounding: PortionRounding = "HUNDREDTHS"): number {
  const quantum = rounding === "TENTHS" ? 10 : 1;
  return Math.round(valueX100 / quantum) * quantum;
}

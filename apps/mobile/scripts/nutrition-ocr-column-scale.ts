import { NUTRIENT_KEYS, type NutrientKey } from "../src/features/nutrition/domain/FoodModel.ts";
import { MISSING_NUTRIENT_WARNINGS, type NutritionLabelDraft, type OcrDocument } from "../src/features/nutrition/domain/NutritionLabel.ts";
import { intersectPrintedScale, type PrintedScaleRange } from "../src/features/nutrition/domain/NutrientPrecision.ts";
import { readLabelNumberLocations, type LabelNumberLocation, type LabelReferenceColumns } from "../src/features/nutrition/domain/ParseNutritionLabel.ts";

interface LocatedTable {
  readonly document: OcrDocument;
  readonly draft: NutritionLabelDraft;
  readonly readings: Readonly<Partial<Record<NutrientKey, readonly LabelNumberLocation[]>>>;
  readonly columns?: LabelReferenceColumns;
}

const sameRow = (a: LabelNumberLocation, b: LabelNumberLocation) => Math.abs(a.y - b.y) <= 0.5 * Math.min(a.height, b.height);

function hasKilojouleUnit(number: LabelNumberLocation, document: OcrDocument) {
  if (number.unit !== null) return /^(?:kj|кдж)$/u.test(number.unit);
  return document.tokens.some((token) => token.confidence >= 0.7 && token.x + token.width <= number.x - number.width / 2
    && Math.abs(token.y + token.height / 2 - number.y) <= 0.5 * Math.min(token.height, number.height)
    && /^\s*(?:(?:energy|энергия|энергетическая\s+ценность)\s+)?(?:kj|кдж)\s*:?\s*$/iu.test(token.text));
}

/** Check the printed amounts on a resolved column against the printed amounts in its neighbor. */
export function completeScaledColumns(draft: NutritionLabelDraft, table: LocatedTable): NutritionLabelDraft {
  const { columns, document, readings } = table;
  const basis = draft.basis;
  const reference = table.draft.basis;
  if (!columns || !basis || !reference || basis.unit !== reference.unit || basis.amountX10 !== reference.amountX10
    || basis.amountX10 !== 1000 || draft.nutrients.kcalX100 === null || NUTRIENT_KEYS.every((key) => draft.nutrients[key] !== null)) return draft;

  const kcal = readings.kcalX100?.[0];
  if (readings.kcalX100?.length !== 1 || !kcal || kcal.value !== draft.nutrients.kcalX100 || kcal.value <= 0 || kcal.confidence < 0.7) return draft;
  const margin = Math.abs(columns.primaryCenter - columns.secondaryCenter) * 0.43;
  const raw = readLabelNumberLocations(document).filter(({ confidence }) => confidence >= 0.7);
  const primary = raw.filter(({ x }) => Math.abs(x - columns.primaryCenter) < margin);
  const secondary = raw.filter(({ x }) => Math.abs(x - columns.secondaryCenter) < margin);
  const peerCalories = secondary.filter((number) => number.unit === kcal.unit && sameRow(number, kcal));
  const peerKcal = peerCalories[0];
  if (peerCalories.length !== 1 || !peerKcal || peerKcal.value <= 0) return draft;

  const plausibleKilojoules = (number: LabelNumberLocation, calories: LabelNumberLocation) =>
    Math.abs(number.y - calories.y) <= 3 * calories.height && number.value >= calories.value * 4.05
    && number.value <= calories.value * 4.32 && hasKilojouleUnit(number, document);
  const kilojoules = primary.filter((number) => plausibleKilojoules(number, kcal));
  const kj = kilojoules[0];
  if (kilojoules.length !== 1 || !kj) return draft;
  const peerKilojoules = secondary.filter((number) => sameRow(number, kj) && plausibleKilojoules(number, peerKcal));
  const peerKj = peerKilojoules[0];
  if (peerKilojoules.length !== 1 || !peerKj) return draft;
  const declared: PrintedScaleRange = columns.declaredScale === undefined ? [0, Infinity] : [columns.declaredScale, columns.declaredScale];
  let scale = intersectPrintedScale(intersectPrintedScale(declared, kcal, peerKcal), kj, peerKj);

  const nutrients = { ...draft.nutrients };
  const evidence = { ...draft.evidence };
  let added = false;
  for (const key of NUTRIENT_KEYS) {
    if (key === "kcalX100") continue;
    const cells = readings[key];
    const amount = cells?.[0];
    if (cells?.length !== 1 || !amount || amount.confidence < 0.7 || !/^(?:g|г)$/u.test(amount.unit ?? "")
      || (nutrients[key] !== null && nutrients[key] !== amount.value)) return draft;
    const peers = secondary.filter((number) => number.unit === amount.unit && sameRow(number, amount));
    const peer = peers[0];
    if (peers.length !== 1 || !peer) return draft;
    scale = intersectPrintedScale(scale, amount, peer);
    if (scale[0] > scale[1]) return draft;
    if (nutrients[key] === null) {
      nutrients[key] = amount.value;
      evidence[key] = table.draft.evidence[key];
      added = true;
    }
  }
  if (!added) return draft;
  const warnings = draft.warnings.filter((warning) => warning !== MISSING_NUTRIENT_WARNINGS.all && warning !== MISSING_NUTRIENT_WARNINGS.some);
  return { ...draft, nutrients, evidence, warnings };
}

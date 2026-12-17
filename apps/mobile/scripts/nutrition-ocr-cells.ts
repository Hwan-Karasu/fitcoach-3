import { NUTRIENT_KEYS, type NutrientKey } from "../src/features/nutrition/domain/FoodModel.ts";
import { kcalFromMacrosX100 } from "../src/features/nutrition/domain/EnergyRules.ts";
import { MISSING_NUTRIENT_WARNINGS, type NutritionLabelDraft, type OcrDocument, type OcrToken } from "../src/features/nutrition/domain/NutritionLabel.ts";
import { parseNutrientX100 } from "../src/features/nutrition/domain/NutrientPrecision.ts";
import { parseNutritionLabel, readLabelNumberLocations, type LabelNumberLocation } from "../src/features/nutrition/domain/ParseNutritionLabel.ts";
import { hasVerticalText, quarterTurnText, type QuarterTurn } from "./nutrition-ocr-geometry.ts";

interface Anchor { readonly key: NutrientKey; readonly word: OcrToken }
export interface NumericCell {
  readonly key: NutrientKey;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly headingHasUnit: boolean;
  readonly rotation?: QuarterTurn;
}
export interface CellReading {
  readonly key: NutrientKey;
  readonly unrestricted: string;
  readonly constrained: string;
  readonly confidence: number;
  readonly variant?: "rectangle" | "padded" | "isolated";
}

export interface LocatedNumericCell extends NumericCell { readonly expected: number }

interface PanelReading {
  readonly key: NutrientKey;
  readonly value: number;
  readonly token: OcrToken;
}

const headings: Readonly<Record<string, NutrientKey>> = {
  белки: "proteinX100", белков: "proteinX100", protein: "proteinX100",
  жиры: "fatX100", жиров: "fatX100", fat: "fatX100",
  углеводы: "carbsX100", углеводов: "carbsX100", carbs: "carbsX100", carbohydrate: "carbsX100",
  ккал: "kcalX100", kcal: "kcalX100",
};
const centerX = (word: OcrToken) => word.x + word.width / 2;
const centerY = (word: OcrToken) => word.y + word.height / 2;
const midpoint = (a: OcrToken, b: OcrToken) => (centerX(a) + centerX(b)) / 2;

/** Only a row of actual word boxes with a single adjacent numeric band can supply cells. */
export function planNumericCells(document: OcrDocument, draft: NutritionLabelDraft, includeKnown = false): readonly NumericCell[] {
  if (document.geometry === "LINE" || draft.basis === null || draft.basisCandidates.length !== 1) return [];
  const words = document.tokens;
  const matches = words.flatMap((word): Anchor[] => {
    const key = headings[word.text.toLowerCase().replace(/[:.,]$/u, "")];
    return key !== undefined && word.confidence >= 0.55 ? [{ key, word }] : [];
  });
  const rows = matches.flatMap((anchor) => {
    if (anchor.key === "kcalX100") return [];
    const row = matches.filter(({ word }) => Math.abs(centerY(word) - centerY(anchor.word)) <= Math.max(word.height, anchor.word.height) * 0.8);
    const keys = new Set(row.map(({ key }) => key));
    return row.length >= 3 && keys.size === row.length ? [row] : [];
  });
  const row = rows[0]?.sort((a, b) => a.word.x - b.word.x);
  if (row === undefined || rows.some((item) => item.length !== row.length || item.some((anchor) => !row.includes(anchor)))) return [];
  if (row.some(({ word }, index) => index > 0 && row[index - 1]!.word.x + row[index - 1]!.word.width >= word.x)) return [];
  const first = row[0]!.word;
  const last = row[row.length - 1]!.word;
  const minGap = Math.min(...row.slice(1).map(({ word }, index) => centerX(word) - centerX(row[index]!.word)));
  const maxGap = Math.max(...row.slice(1).map(({ word }, index) => centerX(word) - centerX(row[index]!.word)));
  if (minGap < 0.025 || maxGap > minGap * 2.5) return [];
  const outerLeft = Math.max(0, centerX(first) - (midpoint(first, row[1]!.word) - centerX(first)));
  const outerRight = Math.min(1, centerX(last) + (centerX(last) - midpoint(row[row.length - 2]!.word, last)));
  const headerTop = Math.min(...row.map(({ word }) => word.y));
  const headerBottom = Math.max(...row.map(({ word }) => word.y + word.height));
  const headerHeight = headerBottom - headerTop;
  const numeric = words.filter((word) => /^\s*[<>≤≥~−-]?\s*\d/u.test(word.text)
    && word.x >= outerLeft && word.x + word.width <= outerRight);
  const adjacent = [-1, 1].map((direction) => numeric.filter((word) => direction < 0
    ? word.y + word.height <= headerTop && headerTop - word.y - word.height < 3 * headerHeight
    : word.y >= headerBottom && word.y - headerBottom < 3 * headerHeight));
  const nearest = adjacent.map((words, direction) => {
    const edge = direction === 0 ? headerTop : headerBottom;
    const firstNumber = [...words].sort((a, b) => Math.abs(centerY(a) - edge) - Math.abs(centerY(b) - edge))[0];
    return firstNumber === undefined ? [] : words.filter((word) => Math.abs(centerY(word) - centerY(firstNumber)) <= Math.min(word.height, firstNumber.height) * 0.8);
  });
  if (nearest.filter((band) => band.length > 0).length !== 1) return [];
  const band = nearest.find((items) => items.length >= 2);
  if (band === undefined) return [];
  const padding = Math.max(...band.map(({ height }) => height)) * 0.3;
  const top = Math.max(0, Math.min(...band.map(({ y }) => y)) - padding, band === nearest[1] ? headerBottom : 0);
  const bottom = Math.min(1, Math.max(...band.map(({ y, height }) => y + height)) + padding, band === nearest[0] ? headerTop : 1);
  if (words.some((word) => centerY(word) >= top && centerY(word) <= bottom && centerX(word) >= outerLeft && centerX(word) <= outerRight
    && !band.includes(word) && !/^[\s.,;|<>≤≥~−+()\-/гgккалkcalкджjмmg]+$/iu.test(word.text))) return [];

  return row.flatMap(({ key, word }, index): NumericCell[] => {
    const left = index === 0 ? outerLeft : midpoint(row[index - 1]!.word, word);
    const right = index === row.length - 1 ? outerRight : midpoint(word, row[index + 1]!.word);
    if ((!includeKnown && draft.nutrients[key] !== null) || !band.some((number) => number.x < right && number.x + number.width > left)) return [];
    const headingHasUnit = key === "kcalX100" || words.some((unit) => /^(?:\(?г(?:рамм)?\)?|\(?g\)?)$/iu.test(unit.text)
      && unit.confidence >= 0.6 && unit.x >= left && unit.x + unit.width <= right && unit.y >= headerTop
      && unit.y + unit.height <= top && top - unit.y - unit.height <= 2 * headerHeight);
    return [{ key, left, top, right, bottom, headingHasUnit }];
  });
}

function readCell(text: string, cell: NumericCell): number | null {
  const match = /^\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(ккал|kcal|г|g)?\s*$/iu.exec(text);
  if (match === null) return null;
  const unit = match[2]?.toLowerCase();
  if (unit === undefined ? !cell.headingHasUnit : cell.key === "kcalX100" ? !/ккал|kcal/u.test(unit) : !/^[гg]$/u.test(unit)) return null;
  return parseNutrientX100(match[1]!);
}

function cellTokens(document: OcrDocument, cell: NumericCell) {
  return document.tokens.filter((token) => centerY(token) >= cell.top && centerY(token) <= cell.bottom
    && token.x < cell.right && token.x + token.width > cell.left);
}

function mergeCompletePanel(draft: NutritionLabelDraft, readings: readonly PanelReading[]): NutritionLabelDraft {
  if (draft.basis === null || new Set(readings.map(({ key }) => key)).size !== 4) return draft;
  const nutrients = { ...draft.nutrients };
  const evidence = { ...draft.evidence };
  let added = false;
  for (const { key, value, token } of readings) {
    const saved = draft.nutrients[key];
    if (saved !== null && saved !== value) return draft;
    if (saved === null) {
      nutrients[key] = value;
      evidence[key] = token.text;
      added = true;
    }
  }
  const printed = nutrients.kcalX100;
  const estimated = kcalFromMacrosX100(nutrients);
  const mass = (nutrients.proteinX100 ?? 0) + (nutrients.fatX100 ?? 0) + (nutrients.carbsX100 ?? 0);
  if (!added || printed === null || estimated === null || Math.abs(printed - estimated) > 100
    || (draft.basis.unit === "G" && mass > draft.basis.amountX10 * 10 * 1.02)) return draft;
  const warnings = draft.warnings.filter((warning) => warning !== MISSING_NUTRIENT_WARNINGS.all && warning !== MISSING_NUTRIENT_WARNINGS.some);
  return { ...draft, nutrients, evidence, warnings };
}

/** Cross-check a whole horizontal panel using Fast headings, Paddle cells and the printed energy. */
export function completeHorizontalPanel(draft: NutritionLabelDraft, fast: OcrDocument, paddle: OcrDocument): NutritionLabelDraft {
  if (fast.width !== paddle.width || fast.height !== paddle.height) return draft;
  const cells = planNumericCells(fast, draft, true);
  const energy = cells.find(({ key }) => key === "kcalX100");
  if (cells.length !== 4 || energy === undefined) return draft;
  const readings: PanelReading[] = [];
  for (const cell of cells) {
    const candidates = cellTokens(paddle, cell);
    const token = candidates[0];
    if (candidates.length !== 1 || !token || token.confidence < 0.75 || token.x < cell.left || token.x + token.width > cell.right) return draft;
    const value = readCell(token.text, cell);
    if (value === null) return draft;
    readings.push({ key: cell.key, value, token });
  }
  const observed = cellTokens(fast, energy).filter((token) => token.confidence >= 0.7);
  const printed = readings.find(({ key }) => key === "kcalX100")!.value;
  if (observed.length !== 1 || readCell(observed[0]!.text, energy) !== printed) return draft;
  return mergeCompletePanel(draft, readings);
}

function bareNumber(token: OcrToken) {
  const text = token.text.trim();
  return /^\d{1,4}(?:[.,]\d{1,2})?$/u.test(text) ? parseNutrientX100(text) : null;
}

function hasQualifier(token: OcrToken, tokens: readonly OcrToken[]) {
  return tokens.some((other) => {
    if (Math.abs(centerY(other) - centerY(token)) > token.height * 0.45) return false;
    const before = token.x - other.x - other.width;
    const after = other.x - token.x - token.width;
    return (before >= -token.width * 0.25 && before <= token.width * 0.7
      && /^(?:[<>≤≥~−+-]|менее|более|до|less\s+than|more\s+than)$/iu.test(other.text.trim()))
      || (after >= -token.width * 0.25 && after <= token.width * 0.7 && /^%$/u.test(other.text.trim()));
  });
}

function underColumn(token: OcrToken, heading: OcrToken, maximumGap: number) {
  const gap = centerY(token) - centerY(heading);
  return gap > 0 && gap <= maximumGap * heading.height && Math.abs(centerX(token) - centerX(heading)) <= heading.width * 0.4;
}

/** Reads columns whose units and values are stacked below their headings, using each column's own height. */
export function completeStackedPanel(draft: NutritionLabelDraft, fast: OcrDocument, paddle: OcrDocument, basisY?: number): NutritionLabelDraft {
  if (draft.basis === null || draft.basisCandidates.length !== 1 || fast.width !== paddle.width || fast.height !== paddle.height) return draft;
  const numbers = paddle.tokens.flatMap((token) => {
    const value = bareNumber(token);
    return value === null ? [] : [{ token, value }];
  });
  const grams = paddle.tokens.filter(({ text, confidence }) => confidence >= 0.72 && /^\s*\(?\s*(?:г|грамм(?:а|ов)?|g|grams?)\s*\)?\s*$/iu.test(text));
  const columns = paddle.tokens.flatMap((label) => {
    const key = headings[label.text.trim().toLowerCase()];
    if (!key || key === "kcalX100" || label.confidence < 0.65) return [];
    if (basisY !== undefined && (centerY(label) <= basisY || centerY(label) - basisY > label.height * 3.2)) return [];
    const units = grams.filter((unit) => underColumn(unit, label, 1.65));
    const unit = units[0];
    if (units.length !== 1 || !unit) return [];
    const reading = numbers.filter(({ token }) => underColumn(token, unit, 4.5));
    return reading.length !== 1 || reading[0]!.token.confidence < 0.8 ? [] : [{ key, label, unit, ...reading[0]! }];
  }).sort((a, b) => centerX(a.label) - centerX(b.label));
  if (columns.length !== 3 || new Set(columns.map(({ key }) => key)).size !== 3) return draft;
  if (columns.some(({ label }, index) => index > 0 && columns[index - 1]!.label.x + columns[index - 1]!.label.width > label.x)) return draft;
  const gaps = columns.map(({ unit, token }) => centerY(token) - centerY(unit));
  if (Math.max(...gaps) - Math.min(...gaps) > Math.max(...columns.map(({ unit }) => unit.height)) * 0.6) return draft;

  const scale = Math.max(...columns.map(({ token }) => token.height));
  const centers = columns.map(({ token }) => centerY(token));
  if (Math.max(...centers) - Math.min(...centers) > scale * 0.85) return draft;
  const middle = centers.sort((a, b) => a - b)[1]!;
  const edge = columns.at(-1)!.label;
  const body = numbers.filter(({ token }) => token.x >= edge.x + edge.width && Math.abs(centerY(token) - middle) <= scale * 0.85);
  const energyHeading = paddle.tokens.filter(({ text, confidence, x }) => confidence >= 0.75 && x >= edge.x + edge.width
    && /^\s*\(?\s*(?:калорийность|energy|calorific value)\s*\)?\s*$/iu.test(text));
  if (energyHeading.length !== 1) return draft;
  const heading = energyHeading[0]!;
  const energy = body.filter(({ token }) => centerY(token) > centerY(heading) && centerX(token) >= heading.x && centerX(token) <= heading.x + heading.width);
  if (energy.length !== 2 || energy.some(({ token }) => token.confidence < 0.85)) return draft;
  if ([...columns, ...energy].some(({ token }) => hasQualifier(token, paddle.tokens))) return draft;
  const energyUnits = paddle.tokens.filter(({ text, confidence }) => confidence >= 0.7 && /^\s*\(?\s*(?:[кkκ]дж|kj)\s*\)?\s*$/iu.test(text));
  const atKj = energy.filter(({ token }) => energyUnits.some((unit) => underColumn(token, unit, 4.5)));
  if (atKj.length !== 1) return draft;
  const kj = atKj[0]!;
  const kcal = energy.find((reading) => reading !== kj)!;
  if (Math.abs(kj.value / 4.184 - kcal.value) > 50) return draft;

  const confirmed = ({ token, value }: { token: OcrToken; value: number }) => fast.tokens.some((other) =>
    other.confidence >= 0.65 && bareNumber(other) === value && Math.abs(centerX(other) - centerX(token)) <= token.width * 0.5
    && Math.abs(centerY(other) - centerY(token)) <= token.height * 0.5 && !hasQualifier(other, fast.tokens));
  if (!confirmed(kj) || !columns.some(confirmed)) return draft;
  return mergeCompletePanel(draft, [...columns, { key: "kcalX100", ...kcal }]);
}

export function applyNumericCells(draft: NutritionLabelDraft, cells: readonly NumericCell[], readings: readonly CellReading[]): NutritionLabelDraft {
  if (draft.basis === null || draft.basisCandidates.length !== 1) return draft;
  const nutrients = { ...draft.nutrients };
  const evidence = { ...draft.evidence };
  for (const cell of cells) {
    const matches = readings.filter(({ key }) => key === cell.key);
    const reading = matches[0];
    if (matches.length !== 1 || reading === undefined || reading.confidence < 0.6 || nutrients[cell.key] !== null) continue;
    const value = readCell(reading.constrained, cell);
    if (value === null || readCell(reading.unrestricted, cell) !== value) continue;
    if (cell.key !== "kcalX100" && draft.basis.unit === "G" && value > draft.basis.amountX10 * 10) continue;
    nutrients[cell.key] = value;
    evidence[cell.key] = reading.unrestricted;
  }
  return { ...draft, nutrients, evidence };
}

/** Reread only a cell already assigned to one nutrient in the same reference column. */
export function planLocatedNumericCells(document: OcrDocument, draft: NutritionLabelDraft): readonly LocatedNumericCell[] {
  if (!draft.basis || draft.basisCandidates.length !== 1) return [];
  if (!hasVerticalText(document)) {
    const table = { ...document, geometry: undefined };
    const direct = locatedCellsInTable(table, draft);
    const lookalikes = table.tokens.filter((token) => token.confidence >= 0.65 && /^[oо][gг]$/iu.test(token.text));
    if (lookalikes.length === 0) return direct;
    // Treat a possible zero as a crop proposal. Both rereads must see the digit.
    const tokens = table.tokens.map((token) => lookalikes.includes(token) ? { ...token, text: "0" + token.text[1] } : token);
    const zeros = locatedCellsInTable({ ...table, tokens }, draft, undefined, true).filter((cell) =>
      cell.expected === 0 && !direct.some(({ key }) => key === cell.key)
      && lookalikes.some((token) => centerY(token) >= cell.top && centerY(token) <= cell.bottom
        && token.x + token.width / 4 >= cell.left && token.x + token.width / 4 <= cell.right));
    return [...direct, ...zeros];
  }
  const variants = ([90, 270] as const).map((rotation) => locatedCellsInTable(quarterTurnText(document, rotation), draft, rotation))
    .filter((cells) => cells.length > 0);
  return variants.length === 1 ? variants[0]! : [];
}

function locatedCellsInTable(table: OcrDocument, draft: NutritionLabelDraft, rotation?: QuarterTurn, zeroHypothesis = false): readonly LocatedNumericCell[] {
  const readings = new Map<NutrientKey, LabelNumberLocation[]>();
  const parsed = parseNutritionLabel(table, undefined, (key, reading) => {
    const previous = readings.get(key) ?? [];
    if (!previous.some(({ x, y }) => x === reading.x && y === reading.y)) readings.set(key, [...previous, reading]);
  });
  if (!draft.basis || parsed.basis?.unit !== draft.basis.unit || parsed.basis.amountX10 !== draft.basis.amountX10 || parsed.basisCandidates.length !== 1
    || NUTRIENT_KEYS.some((key) => draft.nutrients[key] !== null && parsed.nutrients[key] !== null
      && parsed.nutrients[key] !== draft.nutrients[key])) return [];
  if (rotation !== undefined || zeroHypothesis) {
    const centers = [...readings].flatMap(([key, items]) => key !== "kcalX100" && items.length === 1
      && /^(?:g|г)$/u.test(items[0]!.unit ?? "") ? [items[0]!.x] : []);
    if (centers.length < 2 || Math.max(...centers) - Math.min(...centers) > 0.08) return [];
  }
  const nearby = readLabelNumberLocations(table);
  return [...readings].flatMap(([key, kept]): LocatedNumericCell[] => {
    const reading = kept[0];
    const unit = key === "kcalX100" ? /^(?:kcal|ккал)$/u : /^(?:g|г)$/u;
    if (kept.length !== 1 || !reading || draft.nutrients[key] !== null || !unit.test(reading.unit ?? "")
      || reading.confidence < (zeroHypothesis ? 0.65 : 0.75) || reading.width <= 0 || reading.height <= 0) return [];
    const { x, y, width, height } = reading;
    const left = Math.max(0, x - 0.8 * width);
    const right = Math.min(1, x + 0.53 * width);
    const top = Math.max(0, y - 0.67 * height);
    const bottom = Math.min(1, y + 0.67 * height);
    if (nearby.some((other) => other.y >= top && other.y <= bottom && other.x >= left && other.x <= right
      && (Math.abs(other.x - x) > width * 0.15 || Math.abs(other.y - y) > height * 0.15))) return [];
    const bounds = rotation === 90 ? { left: top, right: bottom, top: 1 - right, bottom: 1 - left }
      : rotation === 270 ? { left: 1 - bottom, right: 1 - top, top: left, bottom: right } : { left, right, top, bottom };
    return [{ key, ...bounds, rotation, headingHasUnit: true, expected: reading.value }];
  });
}

export function applyLocatedNumericCells(draft: NutritionLabelDraft, cells: readonly LocatedNumericCell[], readings: readonly CellReading[]): NutritionLabelDraft {
  const selected = cells.flatMap((cell) => {
    const variants = readings.filter(({ key, confidence }) => key === cell.key && confidence >= 0.6);
    const qualifier = /[<>≤≥−~%]|^\s*[-+]/u;
    if (variants.some(({ unrestricted, constrained }) => qualifier.test(unrestricted) || qualifier.test(constrained))) return [];
    const consistent = variants.flatMap((reading) => {
      // A rotated, contrasted crop can leave an isolated table rule after the number.
      const unrestricted = cell.rotation && reading.variant === "padded" ? reading.unrestricted.replace(/\s+[|│]\s*$/u, "") : reading.unrestricted;
      const value = readCell(unrestricted, cell);
      return value !== null && readCell(reading.constrained, cell) === value ? [{ reading: { ...reading, unrestricted }, value }] : [];
    });
    const trusted = (["rectangle", "padded", "isolated"] as const).map((variant) => consistent
      .filter(({ reading }) => (reading.variant ?? "rectangle") === variant)).find((group) => group.length > 0);
    return trusted?.length === 1 && trusted[0]!.value === cell.expected ? [{ cell, reading: trusted[0]!.reading }] : [];
  });
  if (selected.length === 0) return draft;
  const result = applyNumericCells(draft, selected.map(({ cell }) => cell), selected.map(({ reading }) => reading));
  if (NUTRIENT_KEYS.every((key) => result.nutrients[key] === draft.nutrients[key])) return draft;
  const warnings = result.warnings.filter((warning) => warning !== MISSING_NUTRIENT_WARNINGS.all && warning !== MISSING_NUTRIENT_WARNINGS.some);
  if (NUTRIENT_KEYS.some((key) => result.nutrients[key] === null)) warnings.push(MISSING_NUTRIENT_WARNINGS.some);
  return { ...result, warnings };
}

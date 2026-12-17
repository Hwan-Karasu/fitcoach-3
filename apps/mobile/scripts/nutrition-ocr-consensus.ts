import { kcalFromMacrosX100 } from "../src/features/nutrition/domain/EnergyRules.ts";
import { NUTRIENT_KEYS, type FoodBasis, type NutrientKey } from "../src/features/nutrition/domain/FoodModel.ts";
import { hasSingleServing, MISSING_NUTRIENT_WARNINGS, type NutritionLabelDraft, type OcrDocument, type OcrToken } from "../src/features/nutrition/domain/NutritionLabel.ts";
import { parseNutritionLabel, readLabelNumberLocations, type LabelNumberLocation, type LabelReferenceColumns } from "../src/features/nutrition/domain/ParseNutritionLabel.ts";
import { completeScaledColumns } from "./nutrition-ocr-column-scale.ts";
import { completeHorizontalPanel, completeStackedPanel } from "./nutrition-ocr-cells.ts";
import { alignPaddleText } from "./nutrition-ocr-geometry.ts";

function matchesBasis(basis: FoodBasis | null, expected: FoodBasis) {
  return basis?.unit === expected.unit && basis.amountX10 === expected.amountX10;
}

const centerY = (token: OcrToken) => token.y + token.height / 2;

function confirmReferenceHeader(first: OcrDocument, second: OcrDocument, draft: NutritionLabelDraft) {
  const { basis, basisCandidates } = draft;
  if (basis?.amountX10 !== 1000 || (basis.unit !== "G" && basis.unit !== "ML") || basisCandidates.length !== 1) return undefined;
  if (first.width !== second.width || first.height !== second.height) return undefined;
  const unit = basis.unit === "G" ? /^(?:г|g)$/iu : /^(?:мл|ml)$/iu;
  const unitPrefix = basis.unit === "G" ? /^(?:г|g)(?:[.,:]|\p{L}){0,2}$/iu : /^(?:мл|ml)(?:[.,:]|\p{L}){0,2}$/iu;
  const amounts = second.tokens.filter((token) => token.text === "100" && token.confidence >= 0.8);
  const supported = amounts.filter((amount) => {
    const row = second.tokens.filter((token) => Math.abs(centerY(token) - centerY(amount)) <= amount.height * 0.68)
      .sort((a, b) => a.x - b.x);
    const index = row.indexOf(amount);
    const preceding = row.slice(0, index).map(({ text }) => text).join(" ");
    if (!/(?:пищев\p{L}*\s+ценность\s+(?:на|в)|nutrition(?:al)?\s+(?:information|values?)\s+per)\s*$/iu.test(preceding)) return false;
    const suffix = row[index + 1];
    if (!suffix || !unit.test(suffix.text) || suffix.confidence < 0.65) return false;
    return first.tokens.some((token) => token.text === "100" && token.confidence >= 0.45
      && Math.abs(token.x - amount.x) <= amount.width * 0.35 && Math.abs(centerY(token) - centerY(amount)) <= amount.height * 0.7)
      && first.tokens.some((token) => unitPrefix.test(token.text) && token.confidence >= 0.45
        && Math.abs(token.x - suffix.x) <= amount.width * 0.35 && Math.abs(centerY(token) - centerY(suffix)) <= amount.height * 0.85);
  });
  return supported.length === 1 ? centerY(supported[0]!) : undefined;
}

export function mergePaddleDraft(
  fast: NutritionLabelDraft | undefined,
  line: NutritionLabelDraft | undefined,
  coordinates: readonly NutritionLabelDraft[],
): NutritionLabelDraft | undefined {
  if (!line?.basis || (fast?.basis && !matchesBasis(fast.basis, line.basis))) return fast;
  const { basis } = line;
  const matching = coordinates.filter((draft) => matchesBasis(draft.basis, basis));
  if (matching.length === 0) return fast;
  const base = fast?.basis ? fast : line;
  const nutrients = { ...base.nutrients };
  const evidence = { ...base.evidence };
  let added = false;
  for (const key of NUTRIENT_KEYS) {
    const value = line.nutrients[key];
    nutrients[key] = fast?.nutrients[key] ?? null;
    if (nutrients[key] !== null || value === null || !matching.some((draft) => draft.nutrients[key] === value)) continue;
    nutrients[key] = value;
    evidence[key] = line.evidence[key];
    added = true;
  }
  return added ? { ...base, nutrients, evidence } : fast;
}

function unanimousValue(readings: readonly NutritionLabelDraft[], key: NutrientKey) {
  const values = new Set(readings.map((draft) => draft.nutrients[key]).filter((value) => value !== null));
  return values.size === 1 ? values.values().next().value : undefined;
}

function confirmedEnergyTable(line: NutritionLabelDraft, table: NutritionLabelDraft, basis: FoodBasis) {
  const printed = table.nutrients.kcalX100;
  const estimated = kcalFromMacrosX100(table.nutrients);
  const energy = line.nutrients.kcalX100;
  if (!matchesBasis(line.basis, basis) || printed === null || estimated === null || energy === null
    || Math.abs(printed - estimated) > 100 || !/\d\s*(?:kcal|ккал)(?!\p{L})/iu.test(table.evidence.kcalX100 ?? "")) return false;
  const mass = (table.nutrients.proteinX100 ?? 0) + (table.nutrients.fatX100 ?? 0) + (table.nutrients.carbsX100 ?? 0);
  if (basis.unit === "G" && mass > basis.amountX10 * 10 * 1.02) return false;
  return energy === printed || (Math.abs(energy - printed) <= 50 && /\d\s*(?:kj|кдж)\s*$/iu.test(line.evidence.kcalX100 ?? ""));
}

const fibreHeading = /^\s*[-–|]*\s*(?:ballaststoffe|fibres?|fibra(?:\s+alimentaria)?)(?!\p{L})/iu;
const gramUnit = /^(?:g|г)$/u;
const printedRounding = ({ text }: LabelNumberLocation) => 50 / 10 ** (/[.,](\d+)/u.exec(text)?.[1]?.length ?? 0);

function confirmedFibreTable(line: NutritionLabelDraft, table: ReturnType<typeof locateReadings>) {
  const { document, draft, readings } = table;
  const kcal = readings.kcalX100?.[0];
  if (table.columns !== undefined || readings.kcalX100?.length !== 1 || kcal === undefined || kcal.confidence < 0.8
    || !/^(?:kcal|ккал)$/u.test(kcal.unit ?? "") || line.nutrients.kcalX100 !== kcal.value) return false;
  const sameRow = (a: LabelNumberLocation, b: LabelNumberLocation) => Math.abs(a.y - b.y) <= 0.55 * Math.min(a.height, b.height);
  const raw = readLabelNumberLocations(document);
  if (hasCompetingCalories(kcal, raw)) return false;
  const kilojoules = raw.filter((reading) => /^(?:kj|кдж)$/u.test(reading.unit ?? "")
    && Math.abs(reading.y - kcal.y) <= 2 * kcal.height && Math.abs(reading.x - kcal.x) <= 0.15);
  const kj = kilojoules[0];
  if (kilojoules.length !== 1 || kj === undefined || kj.confidence < 0.8) return false;

  const headings = document.tokens.filter((token) => fibreHeading.test(token.text) && token.confidence >= 0.8);
  const gramReadings = raw.filter(({ unit, y }) => gramUnit.test(unit ?? "") && y > Math.max(kj.y, kcal.y));
  const fibre = gramReadings.filter((reading) => headings.some((label) => label.x + 0.03 < reading.x
    && Math.abs(label.y + label.height / 2 - reading.y) <= 0.55 * Math.min(label.height, reading.height)));
  if (fibre.length !== 1) return false;

  // EU 1169/2011, Annex XIV. Energy checks the amounts already read from this table.
  const nutrients = ([
    ["proteinX100", 17, 4], ["fatX100", 37, 9], ["carbsX100", 17, 4],
  ] as const).map(([key, kjPerGram, kcalPerGram]) => ({ cells: readings[key] ?? [], kjPerGram, kcalPerGram }));
  const amounts = [...nutrients, { cells: fibre, kjPerGram: 8, kcalPerGram: 2 }];
  const measured = amounts.flatMap(({ cells, ...factors }) => cells.length === 1 && cells[0]!.confidence >= 0.8 && gramUnit.test(cells[0]!.unit ?? "")
    ? [{ cell: cells[0]!, ...factors }] : []);
  if (measured.length !== amounts.length) return false;
  const xs = measured.map(({ cell }) => cell.x);
  if (Math.max(...xs) - Math.min(...xs) > 0.07 || measured.some(({ cell }, index) => Math.abs(cell.x - kj.x) > 0.12
    || gramReadings.filter((reading) => sameRow(reading, cell)).length !== 1
    || measured.slice(index + 1).some((other) => sameRow(other.cell, cell)))) return false;
  if (draft.basis?.unit === "G" && measured.reduce((sum, { cell }) => sum + cell.value, 0) > draft.basis.amountX10 * 10 * 1.02) return false;
  const consistent = (energy: LabelNumberLocation, key: "kjPerGram" | "kcalPerGram") => {
    const total = measured.reduce((sum, reading) => sum + reading.cell.value * reading[key], 0);
    const tolerance = measured.reduce((sum, reading) => sum + printedRounding(reading.cell) * reading[key], printedRounding(energy));
    return Math.abs(total - energy.value) <= tolerance;
  };
  return consistent(kj, "kjPerGram") && consistent(kcal, "kcalPerGram");
}

function supplementTable(draft: NutritionLabelDraft, line: NutritionLabelDraft, coordinates: readonly NutritionLabelDraft[],
  fast: readonly ReturnType<typeof locateReadings>[], locatedTable: ReturnType<typeof locateReadings>) {
  const basis = draft.basis ?? line.basis;
  if (!basis || (line.basis && !matchesBasis(line.basis, basis))) return draft;
  const matching = coordinates.filter((candidate) => matchesBasis(candidate.basis, basis));
  const table = matching[0];
  if (!table || coordinates.some((candidate) => candidate.basis && !matchesBasis(candidate.basis, basis))) return draft;
  const allPaddle = matchesBasis(line.basis, basis) ? [...matching, line] : matching;
  const oneReference = matchesBasis(line.basis, basis)
    && [draft, line, ...coordinates, ...fast.map((item) => item.draft)].every((candidate) => candidate.basisCandidates.every((item) => matchesBasis(item.basis, basis)));
  const fastReading = fast.flatMap(({ document, draft: candidate }) => {
    if (matchesBasis(candidate.basis, basis)) return [candidate];
    return oneReference && candidate.basisCandidates.length === 0 ? [parseNutritionLabel(document, basis)] : [];
  }).filter((candidate) => matchesBasis(candidate.basis, basis));
  const checkedTable = oneReference && matching.find((candidate) => (confirmedEnergyTable(line, candidate, basis)
    || (candidate === locatedTable.draft && confirmedFibreTable(line, locatedTable)))
    && NUTRIENT_KEYS.every((key) => (draft.nutrients[key] === null || draft.nutrients[key] === candidate.nutrients[key])
      && (key === "kcalX100" || line.nutrients[key] === null || line.nutrients[key] === candidate.nutrients[key])
      && matching.every((other) => other.nutrients[key] === null || other.nutrients[key] === candidate.nutrients[key])));
  if ((!draft.basis && !oneReference) || (!checkedTable && fastReading.length === 0)) return draft;
  const base = draft.basis ? draft : table;
  const nutrients = { ...draft.nutrients };
  const evidence = { ...base.evidence };
  let added = false;
  for (const key of NUTRIENT_KEYS) {
    if (nutrients[key] !== null) continue;
    const value = unanimousValue(allPaddle, key);
    const source = checkedTable || (value !== undefined && value === unanimousValue(fastReading, key)
      ? allPaddle.find((candidate) => candidate.nutrients[key] === value) : undefined);
    if (!source || source.nutrients[key] === null) continue;
    nutrients[key] = source.nutrients[key];
    evidence[key] = source.evidence[key];
    added = true;
  }
  if (!added) return draft;
  const warnings = base.warnings.filter((warning) => warning !== MISSING_NUTRIENT_WARNINGS.all && warning !== MISSING_NUTRIENT_WARNINGS.some);
  if (NUTRIENT_KEYS.some((key) => nutrients[key] === null)) warnings.push(MISSING_NUTRIENT_WARNINGS.some);
  return { ...base, nutrients, evidence, warnings };
}

function locateReadings(document: OcrDocument) {
  const readings: Partial<Record<NutrientKey, LabelNumberLocation[]>> = {};
  let columns: LabelReferenceColumns | undefined;
  const draft = parseNutritionLabel(document, undefined, (key, reading, layout) => {
    (readings[key] ??= []).push(reading);
    columns = layout;
  });
  return { document, draft, readings, columns };
}

function samePrintedNumber(first: LabelNumberLocation, second: LabelNumberLocation, key: NutrientKey) {
  const unit = key === "kcalX100" ? /^(?:kcal|ккал|kca)$/u : /^(?:g|г)$/u;
  return first.value === second.value && second.confidence >= 0.6
    && (first.unit === null || unit.test(first.unit)) && (second.unit === null || unit.test(second.unit))
    && Math.abs(first.x - second.x) <= Math.max(0.006, 0.45 * Math.max(first.width, second.width))
    && Math.abs(first.y - second.y) <= Math.max(0.004, 0.45 * Math.min(first.height, second.height));
}

function hasCompetingCalories(reading: LabelNumberLocation, numbers: readonly LabelNumberLocation[]) {
  return numbers.some((other) => other.value !== reading.value && /^(?:kcal|ккал|kca)$/u.test(other.unit ?? "")
    && other.confidence >= 0.6 && Math.abs(other.x - reading.x) >= 0.04
    && Math.abs(other.y - reading.y) <= 0.55 * Math.min(other.height, reading.height));
}

function corroboratesPreparedColumns(table: NutritionLabelDraft, other: NutritionLabelDraft) {
  const chosen = table.basisCandidates.find(({ id }) => id === table.selectedBasisId);
  return chosen?.preparation === "dry" && matchesBasis(other.basis, chosen.basis)
    && table.basisCandidates.length === other.basisCandidates.length
    && table.basisCandidates.every((column) => other.basisCandidates.some((peer) => peer.preparation === column.preparation
      && matchesBasis(peer.basis, column.basis) && Math.abs(peer.x - column.x) <= 0.045));
}

function supplementLocatedValues(draft: NutritionLabelDraft, line: ReturnType<typeof locateReadings>, table: ReturnType<typeof locateReadings>,
  candidates: readonly ReturnType<typeof locateReadings>[]) {
  const paddle = line.document;
  const basis = draft.basis ?? table.draft.basis ?? line.draft.basis;
  if (!basis) return draft;
  const fast = candidates.filter(({ document }) => document.width === paddle.width && document.height === paddle.height);
  if (fast.length === 0) return draft;
  const all = [line, table, ...fast];
  const prepared = matchesBasis(table.draft.basis, basis) && corroboratesPreparedColumns(table.draft, draft)
    && fast.some((source) => corroboratesPreparedColumns(table.draft, source.draft));
  const measuredServing = table.draft.basis;
  const sameServing = draft.basis?.unit === "PORTION" && hasSingleServing(draft) && hasSingleServing(table.draft)
    && (measuredServing?.unit === "G" || measuredServing?.unit === "ML") ? measuredServing : undefined;
  const matchesReference = (other: FoodBasis | null) => matchesBasis(other, basis) || (sameServing !== undefined && matchesBasis(other, sameServing));
  if (!prepared && [draft, ...all.map((item) => item.draft)].some(({ basisCandidates }) => basisCandidates.some((candidate) => !matchesReference(candidate.basis)))) return draft;
  const sources = prepared ? [table] : all.filter((item) => matchesReference(item.draft.basis));
  if (sources.length === 0) return draft;
  const reference = draft.basis ? draft : sources[0]?.draft;
  if (!reference || (!draft.basis && all.filter((item) => item.draft.basisCandidates.some((candidate) => candidate.confidence >= 0.65)).length < 2)) return draft;
  const numericFast = fast.filter((source) => !prepared || corroboratesPreparedColumns(table.draft, source.draft))
    .flatMap(({ document }) => readLabelNumberLocations(document));
  const numericPaddle = readLabelNumberLocations(paddle);
  const nutrients = { ...draft.nutrients };
  const evidence = { ...draft.evidence };
  let added = false;
  for (const key of NUTRIENT_KEYS) {
    if (nutrients[key] !== null) continue;
    const value = unanimousValue(sources.map((item) => item.draft), key);
    if (value === undefined) continue;
    const confirmed = sources.flatMap((source) => (source.readings[key] ?? []).filter((reading) => reading.value === value
      && !(source === line && key === "kcalX100" && hasCompetingCalories(reading, numericPaddle))
      && (source === line || source === table ? numericFast : numericPaddle).some((other) => samePrintedNumber(reading, other, key))));
    if (confirmed.length === 0) continue;
    nutrients[key] = value;
    evidence[key] = confirmed[0]!.text;
    added = true;
  }
  if (!added) return draft;
  const warnings = reference.warnings.filter((warning) => warning !== MISSING_NUTRIENT_WARNINGS.all && warning !== MISSING_NUTRIENT_WARNINGS.some);
  if (NUTRIENT_KEYS.some((key) => nutrients[key] === null)) warnings.push(MISSING_NUTRIENT_WARNINGS.some);
  return { ...reference, nutrients, evidence, warnings };
}

function completeVerifiedMeasuredTable(draft: NutritionLabelDraft, table: ReturnType<typeof locateReadings>, fast: readonly ReturnType<typeof locateReadings>[]) {
  const { basis, nutrients } = table.draft;
  if (table.columns?.verifiedDeclaredScale !== true || basis === null || (draft.basis && !matchesBasis(draft.basis, basis))
    || NUTRIENT_KEYS.some((key) => nutrients[key] === null || (draft.nutrients[key] !== null && nutrients[key] !== draft.nutrients[key]))) return draft;
  const numbers = fast.filter(({ document, draft: candidate }) => document.width === table.document.width
    && document.height === table.document.height && (!candidate.basis || matchesBasis(candidate.basis, basis)))
    .flatMap(({ document }) => readLabelNumberLocations(document));
  const agreed = NUTRIENT_KEYS.filter((key) => (table.readings[key] ?? []).some((reading) => reading.value === nutrients[key]
    && numbers.some((number) => samePrintedNumber(reading, number, key))));
  return agreed.length >= 3 && agreed.includes("kcalX100") ? table.draft : draft;
}

function completeSplitMeasuredTable(draft: NutritionLabelDraft, table: OcrDocument, candidates: readonly ReturnType<typeof locateReadings>[]) {
  const { basis, nutrients } = draft;
  if (basis?.unit !== "G" || basis.amountX10 !== 1000 || nutrients.kcalX100 === null
    || NUTRIENT_KEYS.every((key) => nutrients[key] !== null)) return draft;
  const sameRow = (a: OcrToken, b: OcrToken) => Math.abs(centerY(a) - centerY(b)) <= 0.55 * Math.min(a.height, b.height);
  const damagedHeaders = table.tokens.filter((token) => token.text === "1009");
  if (damagedHeaders.length !== 1) return draft;
  const damaged = damagedHeaders[0]!;
  const merged = table.tokens.filter((token) => /^\d{3,8}$/u.test(token.text) && centerY(token) > centerY(damaged)
    && table.tokens.some((label) => label.x < token.x && sameRow(label, token) && label.confidence >= 0.7
      && /^energy\s*[:(]?\s*kj\b/iu.test(label.text)));
  if (merged.length !== 1) return draft;
  const joined = merged[0]!;
  const proposals = candidates.flatMap(({ document, draft: source }) => {
    if (document.width !== table.width || document.height !== table.height || !matchesBasis(source.basis, basis)) return [];
    const header = document.tokens.filter((token) => /^100\s*g$/iu.test(token.text) && token.confidence >= 0.8
      && sameRow(token, damaged) && Math.abs(token.x - damaged.x) <= damaged.width / 3);
    const parts = document.tokens.filter((token) => /^\d{1,5}$/u.test(token.text) && token.confidence >= 0.8
      && sameRow(token, joined) && token.x >= joined.x - 0.01 && token.x + token.width <= joined.x + joined.width + 0.01)
      .sort((a, b) => a.x - b.x);
    if (header.length !== 1 || parts.length !== 2 || parts.map(({ text }) => text).join("") !== joined.text
      || parts[0]!.x + parts[0]!.width > parts[1]!.x) return [];
    const tokens = table.tokens.flatMap((token) => token === damaged ? header : token === joined ? parts : [token]);
    const repaired = locateReadings({ ...table, tokens });
    if (repaired.columns?.verifiedDeclaredScale !== true || !matchesBasis(repaired.draft.basis, basis)
      || NUTRIENT_KEYS.some((key) => repaired.draft.nutrients[key] === null || (nutrients[key] !== null && repaired.draft.nutrients[key] !== nutrients[key]))) return [];
    const numeric = readLabelNumberLocations(document);
    return repaired.readings.kcalX100?.some((reading) => numeric.some((other) => samePrintedNumber(reading, other, "kcalX100"))) ? [repaired.draft] : [];
  });
  const first = proposals[0];
  return first && proposals.every((other) => NUTRIENT_KEYS.every((key) => other.nutrients[key] === first.nutrients[key])) ? first : draft;
}

export function parsePaddleConsensus(fast: NutritionLabelDraft | undefined, document: OcrDocument, fastDocument?: OcrDocument, alternateFast?: OcrDocument) {
  const lineLocated = locateReadings(document);
  const line = lineLocated.draft;
  const aligned = alignPaddleText(document).document;
  const coordinateLocated = locateReadings({ ...document, geometry: undefined });
  const coordinates = [coordinateLocated.draft];
  if (aligned !== document) coordinates.push(parseNutritionLabel({ ...aligned, geometry: undefined }));
  const draft = mergePaddleDraft(fast, line, coordinates);
  if (!draft || !fastDocument || NUTRIENT_KEYS.every((key) => draft.nutrients[key] !== null)) return draft;
  const readings = (alternateFast && alternateFast !== fastDocument ? [fastDocument, alternateFast] : [fastDocument]).map(locateReadings);
  const supplement = supplementTable(draft, line, coordinates, readings, coordinateLocated);
  const located = NUTRIENT_KEYS.every((key) => supplement.nutrients[key] !== null) ? supplement
    : supplementLocatedValues(supplement, lineLocated, coordinateLocated, readings);
  const measured = completeVerifiedMeasuredTable(located, coordinateLocated, readings);
  const split = completeSplitMeasuredTable(measured, coordinateLocated.document, readings);
  const table = completeScaledColumns(split, coordinateLocated);
  if (NUTRIENT_KEYS.every((key) => table.nutrients[key] !== null)) return table;
  if (fast?.basis && matchesBasis(line.basis, fast.basis)) {
    const horizontal = completeHorizontalPanel(table, fastDocument, document);
    return NUTRIENT_KEYS.some((key) => horizontal.nutrients[key] === null) ? completeStackedPanel(horizontal, fastDocument, document) : horizontal;
  }
  if (!alternateFast || table.basisCandidates.length > 0 || line.basisCandidates.length > 0 || coordinates.some((item) => item.basisCandidates.length > 0)) return table;
  const alternate = parseNutritionLabel(alternateFast);
  if (NUTRIENT_KEYS.some((key) => alternate.nutrients[key] !== null)) return draft;
  const headerY = confirmReferenceHeader(fastDocument, alternateFast, alternate);
  if (headerY === undefined) return draft;
  const restored = completeStackedPanel(alternate, fastDocument, document, headerY);
  return restored === alternate ? draft : restored;
}

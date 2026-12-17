import { FOOD_BASIS_UNITS, type FoodBasis, type NutrientKey, type Nutrients } from "./FoodModel.ts";
import { kcalFromMacrosX100 } from "./EnergyRules.ts";
import { parseDecimalX10 } from "./FoodRules.ts";
import { intersectPrintedScale, parseNutrientX100, type PrintedScaleRange } from "./NutrientPrecision.ts";
import { MISSING_NUTRIENT_WARNINGS, type LabelBasisCandidate, type NutritionLabelDraft, type OcrDocument, type OcrToken } from "./NutritionLabel.ts";

interface Span { readonly token: OcrToken; readonly start: number; readonly end: number }
interface Row { readonly text: string; readonly spans: readonly Span[] }
interface Value { readonly value: number; readonly x: number; readonly confidence: number; readonly unit: string | null; readonly raw: string; readonly row: Row; readonly offset: number }
interface Found { readonly value: number; readonly converted: boolean; readonly reading: Value }
export interface LabelNumberLocation {
  readonly value: number;
  readonly unit: string | null;
  readonly text: string;
  readonly confidence: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface LabelReferenceColumns {
  readonly primaryCenter: number;
  readonly secondaryCenter: number;
  readonly declaredScale?: number;
  readonly verifiedDeclaredScale?: true;
}
interface BasisAnchor { readonly rowIndex: number; readonly candidate: LabelBasisCandidate; readonly heading?: Readonly<{ start: number; end: number }>; readonly measuredServing?: boolean }
interface PreparedReferencePanel { readonly rowIndex: number; readonly anchors: readonly BasisAnchor[]; readonly peers: readonly number[] }
interface MeasuredAmounts { readonly key: NutrientKey; readonly rowIndex: number; readonly primary: Value; readonly peer: Value; readonly source: string }
interface MeasuredReferencePanel {
  readonly primary: BasisAnchor;
  readonly peer: BasisAnchor;
  readonly amounts: readonly MeasuredAmounts[];
  readonly columns: LabelReferenceColumns;
}
const EMPTY: Nutrients = { kcalX100: null, proteinX100: null, fatX100: null, carbsX100: null };
const labels: Readonly<Record<NutrientKey, string>> = { kcalX100: "Калории", proteinX100: "Белки", fatX100: "Жиры", carbsX100: "Углеводы" };
const clean = (text: string) => text.toLocaleLowerCase("ru").replace(/ё/gu, "е");
const macroNames = [
  { key: "proteinX100", standard: /белки|белков|белок|белка|proteins?/u, translated: /eiwei(?:ß|ss)|eiwit(?:ten)?|prot[eé]in[ea]s?|prote[ií]nas?|bia[łl]ko|ақуыздар/u },
  { key: "fatX100", standard: /жиры|жиров|жир|жира|(?:tota[l!|1]\s+)?fat/u, translated: /fett|mati[eè]res?\s+grasses?|lipides?|vet(?:ten)?|grasas?|t[łl]uszcz|майлар/u },
  { key: "carbsX100", standard: /углеводы|углеводов|(?:total\s+)?(?:carbohydrates?|carbs?\.?)/u, translated: /kohlenhydrate|glucides?|hidratos\s+de\s+carbono|koolhydraten|karbohydrater|w[ęe]glowodany|көмірсулар/u },
] as const;
const macroPatterns = macroNames.map(({ key, standard, translated }) => {
  const source = `${standard.source}|${translated.source}`;
  return { key, source, exact: new RegExp(`^(?:${source})$`, "iu") };
});
const translatedMacro = new RegExp(`^(?:${macroNames.map(({ translated }) => translated.source).join("|")})$`, "iu");
const energyNames = /энергетическая\s+ценность|к[аa]лорийность|valeur\s+[ée]nerg[ée]tique|brennwert|valor\s+energ[ée]tico|valore\s+energetico|energ[ií]a|energy|calories(?!\s+from\s+fat)/u;
const nutrientNames = [...macroPatterns.map(({ source }) => source), energyNames.source].join("|");
const labelPattern = () => new RegExp(`(?:(?<![\\p{L}\\p{N}_])|(?<=kcal|ккал))(?:${nutrientNames})(?![\\p{L}_])`, "giu");
const totalFat = /\btota[l!|1]\s+fat\b/iu;
const excluded = /сахар|sugars?|клетчат|fib(?:er|re)|насыщ|saturat|ненасыщ|unsaturat|полиол|polyol|транс|trans|\bsat\.|calories\s+from|(?<!\p{L})(?:zucker|ges[aä]ttigte[nr]?|unges[aä]ttigte[nr]?|fetts[aä]uren|sucres?|acides?\s+gras|az[uú]cares?|saturad[ao]s?|suikers?|verzadigde|m[eæ]ttede|cukry|nasycone|b[łl]onnik|қаныққан|қанықпаған|қанттар)(?!\p{L})/iu;
const subtotal = /(?<!\p{L})(?:of\s+which|dont|davon|waarvan|varav|hvorav|heraf|de\s+l[ao]s\s+cuales|w\s+tym|из\s+(?:них|которых)|в\s+(?:том\s+числе|т\.\s*ч\.))(?!\p{L})/iu;
const referenceIntake = /^\s*[|*]*\s*reference\s*[—–|_]*\s*$|\breference\s+intake\b|\bdaily\s+(?:intake|diet)\b|\bdaily\s+values?\b[^.!?]*(?:tells?|based)\b|\bcalories\s+a\s+day\b|\b(?:average\s+adult|adult(?=\s*\(?\s*\d))\b|суточн\p{L}*\s+(?:норм|потребност|рацион)/iu;
const nutritionHeader = /пищев\p{L}*\s+ценност|энергетическ\p{L}*\s+ценност|содержани[ея]|\bnutrition(?:al)?\b|\bamount\b/iu;

function rowsOf(tokens: readonly OcrToken[]): readonly Row[] {
  const groups: OcrToken[][] = [];
  for (const token of [...tokens].sort((a, b) => a.y + a.height / 2 - b.y - b.height / 2)) {
    const center = token.y + token.height / 2;
    const group = groups.find((items) => {
      const first = items[0]!;
      return Math.abs(center - first.y - first.height / 2) <= Math.max(token.height, first.height) * 0.55;
    });
    if (group === undefined) groups.push([token]); else group.push(token);
  }
  return groups.map((group) => {
    let text = "";
    const spans = group.sort((a, b) => a.x - b.x).map((token) => {
      if (text !== "") text += " ";
      const start = text.length;
      text += token.text;
      return { token, start, end: text.length };
    });
    return { text, spans };
  });
}

function position(row: Row, start: number, length: number): { x: number; confidence: number } {
  const spans = row.spans.filter((span) => span.end > start && span.start < start + length);
  const first = spans[0]; const last = spans[spans.length - 1];
  if (first === undefined || last === undefined) return { x: 0, confidence: 0 };
  const left = first.token.x + first.token.width * Math.max(0, start - first.start) / Math.max(1, first.token.text.length);
  const right = last.token.x + last.token.width * Math.min(last.token.text.length, start + length - last.start) / Math.max(1, last.token.text.length);
  return { x: (left + right) / 2, confidence: Math.min(...spans.map(({ token }) => token.confidence)) };
}

function keyOf(label: RegExpMatchArray): NutrientKey {
  return macroPatterns.find(({ exact }) => exact.test(label[0]))?.key ?? "kcalX100";
}

function wrappedPortion(rows: readonly Row[], index: number, anchors: readonly BasisAnchor[]) {
  const row = rows[index];
  const previous = rows[index - 1];
  if (row === undefined || previous === undefined || !anchors.some(({ rowIndex }) => rowIndex === index - 1)) return;
  const per = [...previous.text.matchAll(/\bper(?=\s*(?:[%|]|$))/giu)]
    .filter((match) => !/%(?:\s*[*†‡])*\s*$/u.test(previous.text.slice(0, match.index)));
  if (per.length !== 1) return;
  const prefix = position(previous, per[0]!.index, per[0]![0].length);
  const upper = previous.spans.find(({ start, end }) => start <= per[0]!.index && end > per[0]!.index)?.token;
  if (upper === undefined) return;
  const headings = [...row.text.matchAll(/\b(?:portion|serving)\b/giu)].flatMap((match) => {
    const span = row.spans.find(({ start, end }) => start <= match.index && end > match.index);
    if (span === undefined) return [];
    const lower = span.token;
    const gap = lower.y + lower.height / 2 - upper.y - upper.height / 2;
    const pos = position(row, match.index, match[0].length);
    return gap > 0 && gap <= 2 * Math.max(upper.height, lower.height) && Math.abs(pos.x - prefix.x) <= 0.08 ? [pos] : [];
  });
  if (headings.length !== 1) return;
  const heading = headings[0]!;
  return { x: (heading.x + prefix.x) / 2, confidence: Math.min(heading.confidence, prefix.confidence) };
}

function bases(rows: readonly Row[], lineOnly: boolean, nutritionFacts: boolean): readonly BasisAnchor[] {
  const result: BasisAnchor[] = [];
  const servingMasses = rows.flatMap((row, rowIndex) => [...row.text.matchAll(/\bserv(?:ing|[.,])\s*size\s*:?[^;]{0,45}?\(\s*(\d+(?:[.,]\d+)?)\s*(g|ml)\s*(?:\)|\/\s*\d+(?:[.,]\d+)?\s*oz\s*\))/giu)]
    .flatMap((match) => {
      const opening = match[0].lastIndexOf("(");
      const measurement = position(row, match.index + opening, match[0].length - opening);
      return measurement.confidence >= 0.6 ? [{ match, rowIndex, measurement }] : [];
    }));
  const massSignatures = new Set(servingMasses.map(({ match }) => `${match[1]}:${clean(match[2]!)}`));
  const servingMass = massSignatures.size === 1 ? servingMasses[0] : undefined;
  rows.forEach((row, index) => {
    if (/^\s*витаминн\p{L}*\s+состав\s*:/iu.test(row.text) || referenceIntake.test(row.text)) return;
    // OCR can join the Russian unit to the following word in a basis heading.
    const pattern = /(?<![\p{L}\p{N}])(?:(на|в|per|in|рег)\s*(\d+(?:[.,]\d+)?|1[0o][0o])|(100))\s*(мл|ml|m[i!]|гр|г|g)(?=$|[\s().,/:;]|(?<=г)(продукта)(?:$|[\s().,/:;]))/giu;
    for (const match of row.text.matchAll(pattern)) {
      const prefix = row.text.slice(0, match.index);
      const connector = clean(match[1] ?? "");
      const unitText = clean(match[4]!);
      if (/масса\s+нетто\s*[:=]?\s*$|net\s+weight\s*[:=]?\s*$/iu.test(prefix)) continue;
      // OCR lookalikes are accepted only in a recognizable basis phrase.
      if (/^m[i!]$/u.test(unitText) && (connector !== "per" || match[2] !== "100")) continue;
      if (connector === "рег" && (match[2] !== "100" || !nutritionHeader.test(prefix))) continue;
      // A nutrient value of 100 g is not a basis header. Explicit "в/на/per" remains valid inline.
      if (match[1] === undefined && labelPattern().test(row.text) && !nutritionHeader.test(prefix)) continue;
      let amountText = match[2] ?? match[3] ?? "";
      if (/o/iu.test(amountText)) {
        const context = rows.slice(Math.max(0, index - 2), index + 1);
        if (connector !== "per" || !/^(?:g|ml)$/u.test(unitText) || !context.some(({ text }) => /\bnutrition(?:al)?\s+information\b|\btypical\s*values\b/iu.test(text))
          || context.some(({ text }) => labelPattern().test(text))) continue;
        amountText = amountText.replace(/o/giu, "0");
      }
      const amountX10 = parseDecimalX10(amountText);
      if (amountX10 === null || amountX10 <= 0) continue;
      // An incidental quantity inside prose, e.g. bacteria "в 1 г продукта", is not a label section.
      if (amountX10 !== 1000 && (connector === "в" || connector === "in") && /\p{L}/u.test(prefix)
        && !nutritionHeader.test(prefix) && !labelPattern().test(prefix)) continue;
      const unit = /^(?:мл|m)/u.test(unitText) ? "ML" : "G";
      const pos = position(row, match.index, match[0].length);
      if (result.some(({ candidate: item }) => item.basis.unit === unit && item.basis.amountX10 === amountX10
        && (Math.abs(item.x - pos.x) < 0.08 || match[1] === undefined || match[5] !== undefined))) continue;
      result.push({ rowIndex: index, heading: { start: match.index, end: match.index + match[0].length }, candidate: { id: `${index}:${match.index}`,
        label: `На ${(amountX10 / 10).toString().replace(".", ",")} ${unit === "G" ? "г" : "мл"}`, basis: { unit, amountX10 }, ...pos } });
    }
    const portion = /(?<![\p{L}\p{N}])(?:(?:в\s+порции|на\s+порцию)(?:\s+[\p{L}-]+){0,4}\s+(?:массой|весом)(?=\s+\d)|на\s+порци[юя]|(?:в\s*)?1\s*порции|per\s+(?:serving|portion))(?!\p{L})/iu.exec(row.text)
      ?? /\bper\s+(?:\d+(?:[.,/]\d+)?\s+)?(?:cup|pot|bar|slice|piece|scoop|bottle)(?=\s*\(\s*\d+(?:[.,]\d+)?\s*(?:g|ml)\s*\))/iu.exec(row.text)
      ?? (result.some(({ rowIndex }) => rowIndex === index)
        ? /(?<!\p{L})(?:serving|portion|porzione|porci[oó]n|porç[aã]o)(?=\s*\(\s*\d+(?:[.,]\d+)?\s*(?:g|ml)\s*\))/iu.exec(row.text) : null);
    if (portion !== null) {
      const localMass = /^\s*[:(]?\s*(\d+(?:[.,]\d+)?)\s*(мл|ml|г|g)(?=$|[\s().,/:;])/iu.exec(row.text.slice(portion.index + portion[0].length));
      const mass = localMass ?? (/per\s+serving/iu.test(portion[0]) ? servingMass?.match : undefined);
      const amountX10 = mass ? parseDecimalX10(mass[1]!) : null;
      const basis: FoodBasis = amountX10 !== null && amountX10 > 0 ? { unit: /мл|ml/iu.test(mass![2]!) ? "ML" : "G", amountX10 } : { unit: "PORTION", amountX10: 10 };
      const end = portion.index + portion[0].length + (localMass?.[0].length ?? 0);
      const geometry = position(row, portion.index, end - portion.index);
      const repeatedServing = nutritionFacts && basis.unit === "PORTION" && /\bamount\s+per\s+serving\b/iu.test(row.text)
        && result.some((anchor) => anchor.measuredServing && anchor.rowIndex === index - 1 && Math.abs(anchor.candidate.x - geometry.x) <= 0.12);
      if (!repeatedServing) {
        result.push({ rowIndex: index, heading: { start: portion.index, end }, measuredServing: basis.unit !== "PORTION",
          candidate: { id: `${index}:portion`, label: mass ? `На порцию ${mass[1]} ${basis.unit === "ML" ? "мл" : "г"}` : "На 1 порцию",
            basis, ...geometry } });
      }
    } else if (!lineOnly) {
      const wrapped = wrappedPortion(rows, index, result);
      if (wrapped !== undefined) result.push({ rowIndex: index, candidate: { id: `${index}:portion`, label: "На 1 порцию",
        basis: { unit: "PORTION", amountX10: 10 }, ...wrapped } });
    }
  });
  // The serving size on a standard Nutrition Facts panel is itself a basis when no basis header survived OCR.
  if (result.length === 0 && nutritionFacts && servingMass !== undefined) {
    const { match, rowIndex, measurement } = servingMass;
    const amountX10 = parseDecimalX10(match[1]!);
    if (amountX10 !== null && amountX10 > 0) {
      const unit = /^ml$/iu.test(match[2]!) ? "ML" : "G";
      result.push({ rowIndex, candidate: { id: `${rowIndex}:serving-size`, basis: { unit, amountX10 },
        label: `На порцию ${match[1]} ${unit === "ML" ? "мл" : "г"}`, ...measurement } });
    }
  }
  return result;
}

/** A nutrient row between headings separates vertical sections. Adjacent headings stay column anchors. */
function basisSections(rows: readonly Row[], anchors: readonly BasisAnchor[]): readonly (readonly BasisAnchor[])[] {
  const sections: BasisAnchor[][] = [];
  for (const anchor of anchors) {
    const section = sections.at(-1);
    const previous = section?.at(-1);
    if (previous === undefined || rows.slice(previous.rowIndex + 1, anchor.rowIndex).some((row) => /\d/u.test(row.text) && labelPattern().test(row.text))) {
      sections.push([anchor]);
    } else section!.push(anchor);
  }
  return sections;
}

function numbers(row: Row, start: number, end: number, readCal = false): readonly Value[] {
  const segment = row.text.slice(start, end);
  const result: Value[] = [];
  for (const match of segment.matchAll(/(?:^|[\s:;|/()<>≤≥−-]|(?<![\p{L}\p{N}_.])\.(?=\d+[.,]\d))(\d+(?:[.,]\d+)?)(?!\d|[.,]\d)/gu)) {
    const offset = match.index + match[0].indexOf(match[1]!);
    const before = segment.slice(0, offset - (match[0].startsWith(".") ? 1 : 0));
    if (/[{}<>≤≥−-]\s*$/u.test(before)) continue;
    // An isolated closing parenthesis can be a damaged leading digit before a decimal value.
    if (/(?:^|[\s:;|/])\)\s*$/u.test(before)) continue;
    if (/(?:менее|более|не\s+больше|не\s+меньше|до|less\s+than|more\s+than|up\s+to)\s*$/iu.test(segment.slice(0, offset))) continue;
    const value = parseNutrientX100(match[1]!);
    if (value === null) continue;
    const suffix = segment.slice(offset + match[1]!.length);
    const unitMatch = /^\s*(ккал|kcal|kca|кал|кдж|kj|мг|mg|г|g|%)(?=$|[\s/;|(),.·•∙])/iu.exec(suffix)
      ?? (readCal ? /^\s*(Cal)(?=$|[\s/;|(),.])/u.exec(suffix) : null);
    const unit = unitMatch?.[1] ?? null;
    const pos = position(row, start + offset, match[1]!.length);
    result.push({ value, row, offset: start + offset, unit: unit === null || unit === "Cal" ? unit : clean(unit), raw: match[1]! + (unit === null ? "" : ` ${unit}`),
      ...pos, confidence: Math.min(pos.confidence, position(row, start + offset, match[1]!.length + (unitMatch?.[0].length ?? 0)).confidence) });
  }
  return result;
}

function numberLocation(value: Value): LabelNumberLocation | undefined {
  const text = value.raw.split(" ", 1)[0]!;
  const span = value.row.spans.find(({ start, end }) => start <= value.offset && end >= value.offset + text.length);
  if (span === undefined) return undefined;
  const { token } = span;
  return { value: value.value, unit: value.unit, text: value.raw, confidence: value.confidence, x: value.x,
    y: token.y + token.height / 2, width: token.width * text.length / token.text.length, height: token.height };
}

export function readLabelNumberLocations(document: OcrDocument): readonly LabelNumberLocation[] {
  return rowsOf(document.tokens).flatMap((row) => numbers(row, 0, row.text.length).flatMap((value) => numberLocation(value) ?? []));
}

/** A numeric row may include energy units, but must not contain prose or another nutrient label. */
function numericRow(row: Row, minX: number): boolean {
  const text = row.spans.filter(({ token }) => token.x + token.width / 2 >= minX).map(({ token }) => token.text).join(" ");
  return text.replace(/\d+(?:[.,]\d+)?/gu, "").replace(/ккал|kcal|кдж|kj|мг|mg|г|g|мл|ml/giu, "").replace(/[\s/;|:(),.%—–_]/gu, "") === "";
}

function captionedGramValue(row: Row, start: number, end: number, readings: readonly Value[]): Value | undefined {
  const amount = readings.at(-1);
  if (readings.length < 2 || !amount || amount.unit !== null || amount.row !== row || amount.confidence < 0.65
    || !/^\s*[.,;·•∙]*\s*$/u.test(row.text.slice(amount.offset + amount.raw.length, end))) return undefined;
  const caption = /\(\s*(g|г)\s*\)/iu.exec(row.text.slice(start, amount.offset));
  // A damaged parenthesized gram label may be read as "(9)" before the value column.
  if (!caption || readings.slice(0, -1).some((item) => item.value !== 900 || item.unit !== null || item.x > amount.x - 0.12
    || !/\(\s*$/u.test(row.text.slice(start, item.offset)) || !/^\s*\)/u.test(row.text.slice(item.offset + 1)))) return undefined;
  return { ...amount, unit: clean(caption[1]!) };
}

function wrappedMacroTotal(row: Row) {
  const qualification = subtotal.exec(row.text);
  if (!qualification || !/^\s*\d+(?:[.,]\d+)?\s*(?:g|г)\s*\(\s*$/iu.test(row.text.slice(0, qualification.index))) return [];
  return numbers(row, 0, qualification.index);
}

function wrappedEnergyPair(row: Row, preceding: readonly Row[]) {
  const caption = /\(\s*(?:ккал|kcal|kkal)\s*\/\s*(?:кдж|kj|kdj|kдж)\s*\)\s*:\s*(?=\d+(?:[.,]\d+)?\s*\/\s*\d)/iu.exec(row.text);
  if (!caption || !preceding.some(({ text }) => [...text.matchAll(labelPattern())].some((label) => keyOf(label) === "kcalX100"))) return [];
  const suffix = caption.index + caption[0].length;
  const readings = numbers(row, suffix, row.text.length);
  const [kcal, kj] = readings;
  if (readings.length !== 2 || !kcal || !kj || kcal.unit !== null || kj.unit !== null || Math.min(kcal.confidence, kj.confidence) < 0.65
    || kcal.value <= 0 || kj.value < 4.05 * kcal.value || kj.value > 4.32 * kcal.value
    || !/^\s*[.;·•∙]*\s*$/u.test(row.text.slice(kj.offset + kj.raw.length))) return [];
  return [{ ...kcal, unit: "kcal" }, { ...kj, unit: "kj" }];
}

function detachedCalories(rows: readonly Row[], rowIndex: number, heading: RegExpMatchArray, afterServing: number) {
  const row = rows[rowIndex]!;
  const label = row.spans.find(({ token, start }) => start === heading.index && /^calories$/iu.test(token.text));
  if (!label || rowIndex <= afterServing || rows.slice(afterServing + 1, rowIndex)
    .some(({ text }) => [...text.matchAll(labelPattern())].some((match) => keyOf(match) !== "kcalX100"))) return [];
  const following = rows.slice(rowIndex + 1, rowIndex + 15).flatMap(({ text }) => [...text.matchAll(labelPattern())].map(keyOf));
  if (new Set(following.filter((key) => key !== "kcalX100")).size < 2) return [];
  const center = label.token.y + label.token.height / 2;
  const adjacent = rows.slice(Math.max(0, rowIndex - 1), rowIndex + 2).filter((other) => other !== row)
    .flatMap((other) => other.spans.flatMap(({ token, start, end }) => {
      if (token.confidence < 0.75 || !/^\d{1,4}$/u.test(token.text) || token.x < label.token.x + label.token.width + 0.02
        || token.height < 0.8 * label.token.height
        || Math.abs(token.y + token.height / 2 - center) > 0.35 * Math.min(token.height, label.token.height)) return [];
      return numbers(other, start, end);
    }));
  return adjacent.length === 1 ? adjacent : [];
}

function repeatedTranslationHeader(rows: readonly Row[], anchors: readonly BasisAnchor[]): BasisAnchor | undefined {
  const first = anchors[0];
  const last = anchors.at(-1);
  if (!first || !last || anchors.length < 2) return undefined;
  const { basis } = first.candidate;
  if (basis.amountX10 !== 1000 || (basis.unit !== "G" && basis.unit !== "ML")
    || anchors.some(({ candidate }) => candidate.basis.unit !== basis.unit || candidate.basis.amountX10 !== basis.amountX10)) return undefined;
  const header = rows.slice(Math.max(0, first.rowIndex - 2), last.rowIndex + 1).map(({ text }) => text).join(" ");
  const englishHeading = /\bnutrition(?:al)?\s+(?:facts|information|values?)\b/iu;
  const translatedHeading = /n[äa]hrwerte|valeurs\s+nutritionnelles|valores\s+nutricionales|пищев\p{L}*\s+ценность/iu;
  // Translated headings can repeat one reference amount above the same amount column.
  if (!englishHeading.test(header) || !translatedHeading.test(header)
    || /\bas\s+sold\b|\bprepared\b|\bdry\b|\bzubereitet\b|в\s+сухом|в\s+готовом/iu.test(header)
    || rows.slice(first.rowIndex, last.rowIndex + 1).some(({ text }) => labelPattern().test(text))) return undefined;
  // Two amounts printed side by side need a translated heading between them.
  if (anchors.some(({ rowIndex, heading }, index) => {
    const previous = anchors[index - 1];
    if (previous?.rowIndex !== rowIndex || previous.heading === undefined || heading === undefined) return false;
    const between = rows[rowIndex]!.text.slice(previous.heading.end, heading.start);
    return !englishHeading.test(between) && !translatedHeading.test(between);
  })) return undefined;

  const macroRows = rows.slice(last.rowIndex + 1).flatMap((row) => {
    if (excluded.test(row.text) || subtotal.test(row.text)) return [];
    const names = new Set([...row.text.matchAll(labelPattern())].map((match) => keyOf(match)));
    if (names.size !== 1 || names.has("kcalX100")) return [];
    const values = numbers(row, 0, row.text.length).filter(({ unit }) => unit !== "%");
    return [{ key: [...names][0]!, values }];
  });
  if (macroRows.some(({ values }) => values.length > 1)) return undefined;
  const observed = macroRows.flatMap(({ key, values }) => values.length === 1 && /^(?:g|г)$/u.test(values[0]!.unit ?? "")
    && values[0]!.confidence >= 0.65 ? [{ key, x: values[0]!.x }] : []);
  if (new Set(observed.map(({ key }) => key)).size < 2) return undefined;
  const xs = observed.map(({ x }) => x);
  if (Math.max(...xs) - Math.min(...xs) > 0.1) return undefined;
  return anchors.reduce((best, anchor) => anchor.candidate.confidence > best.candidate.confidence ? anchor : best);
}

function repeatedLineReference(rows: readonly Row[], anchors: readonly BasisAnchor[], nutritionFacts: boolean): BasisAnchor | undefined {
  if (anchors.length < 2) return undefined;
  const spatial = repeatedTranslationHeader(rows, bases(rows, false, nutritionFacts));
  if (spatial === undefined || anchors.some(({ candidate }) => candidate.basis.unit !== spatial.candidate.basis.unit
    || candidate.basis.amountX10 !== spatial.candidate.basis.amountX10)) return undefined;
  return anchors.reduce((best, anchor) => anchor.candidate.confidence > best.candidate.confidence ? anchor : best);
}

function packageHeader(row: Row, previous: Row | undefined, nutritionFacts: boolean) {
  const text = row.text.replace(/\b[sd]ervings\s+per\s+container\b|\b\d+\s+serving(?:a)?\s+per\s+container\b/giu, "");
  if (/^\s*(?:servingsj?\s*)?[;|]?\s*per\s+package\s*:\s*\d+\s*$/iu.test(text)
    && (/\bservingsj?\b/iu.test(text) || /^\s*servingsj?\s*$/iu.test(previous?.text ?? ""))) return false;
  if (nutritionFacts && /^\s*per\s+container\b/iu.test(text) && /\b[sd]ervings\b/iu.test(previous?.text ?? "")) return false;
  return /\bper\s+(?:container|package|unit)\b/iu.test(text);
}

function preparedReferencePanel(rows: readonly Row[]): PreparedReferencePanel | undefined {
  for (const [rowIndex, row] of rows.entries()) {
    const dry = /\bper\s+100\s*g\s+dry\b/iu.exec(row.text);
    const serving = /\bper\s+serving(?:t)?(?!\p{L})/iu.exec(row.text);
    const ready = /\bper\s+100\s*ml(?:t)?(?![\p{L}\p{N}])/iu.exec(row.text);
    if (!dry || !serving || !ready) continue;
    const headerRows = rows.slice(Math.max(0, rowIndex - 8), rowIndex);
    const title = headerRows.map(({ text }) => text).join(" ");
    if (!/\bnutrition\s*(?:information|declaration)\b/iu.test(title)
      || !/\bavg\s*qty\b|\baverage\s+quantity\b/iu.test(title)) continue;
    const volumes = new Set(headerRows.flatMap((header) => {
      const size = /\bserving\s+(?:s\s+)?size\s*:?\s*((\d+(?:[.,]\d+)?)\s*ml)\s+as\s+prepared(?:t)?\b/iu.exec(header.text);
      return size && position(header, size.index + size[0].indexOf(size[1]!), size[1]!.length).confidence >= 0.65 ? [size[2]!] : [];
    }));
    const portionVolume = volumes.size === 1 ? [...volumes][0] : undefined;
    const amountX10 = portionVolume ? parseDecimalX10(portionVolume) : null;
    const portion: FoodBasis = amountX10 !== null && amountX10 > 0 ? { unit: "ML", amountX10 } : { unit: "PORTION", amountX10: 10 };
    const columns: { match: RegExpExecArray; basis: FoodBasis; label: string; preparation: "dry" | "prepared" }[] = [
      { match: dry, basis: { unit: "G", amountX10: 1000 }, label: "На 100 г сухого продукта", preparation: "dry" },
      { match: serving, basis: portion, label: portion.unit === "ML" ? `На порцию ${portionVolume} мл` : "На 1 порцию готового продукта", preparation: "prepared" },
      { match: ready, basis: { unit: "ML", amountX10: 1000 }, label: "На 100 мл готового продукта", preparation: "prepared" },
    ];
    const anchors: BasisAnchor[] = columns.map(({ match, basis, label, preparation }) => {
      const geometry = position(row, match.index, match[0].length);
      const amount = match === dry ? position(row, dry.index, dry[0].search(/\s+dry$/iu)) : geometry;
      return {
        rowIndex, heading: { start: match.index, end: match.index + match[0].length },
        candidate: { id: `${rowIndex}:${match.index}`, label, basis, preparation, x: geometry.x, confidence: amount.confidence },
      };
    });
    const peers = anchors.map(({ candidate }) => candidate.x);
    // The per-serving caption is also identified by its separation from the other quantities.
    if (anchors.some(({ candidate }, index) => candidate.confidence < (index === 1 ? 0.45 : 0.65))
      || peers.some((x, index) => peers.slice(index + 1).some((other) => Math.abs(x - other) < 0.10))) continue;
    const intakeRow = rows[rowIndex - 1];
    const dailyIntake = intakeRow && /%\s*d[iv]/iu.exec(intakeRow.text);
    if (dailyIntake) peers.push(position(intakeRow, dailyIntake.index, dailyIntake[0].length).x);
    return { rowIndex, anchors, peers };
  }
  return undefined;
}

function inPreparedColumn(prepared: PreparedReferencePanel, center: number, x: number) {
  const gap = Math.min(...prepared.peers.filter((peer) => peer !== center).map((peer) => Math.abs(peer - center)));
  return Math.abs(x - center) < Math.min(0.12, gap / 2);
}

function printedPreparedCalories(row: Row, above: Row, prepared: PreparedReferencePanel, center: number) {
  if (![...above.text.matchAll(labelPattern())].some((label) => keyOf(label) === "kcalX100")) return undefined;
  const energy = numbers(above, 0, above.text.length).filter(({ unit, x }) => /^(?:kj|кдж)$/u.test(unit ?? "") && inPreparedColumn(prepared, center, x));
  const calories = numbers(row, 0, row.text.length, true).filter(({ unit, x }) => unit === "Cal" && inPreparedColumn(prepared, center, x));
  if (energy.length !== 1 || calories.length !== 1 || energy[0]!.confidence < 0.6) return undefined;
  const printed = calories[0]!;
  const precision = 10 ** (2 - (/[.,](\d+)/u.exec(printed.raw)?.[1]?.length ?? 0));
  return Math.abs(energy[0]!.value / 4.184 - printed.value) <= precision / 2 ? { ...printed, unit: "kcal" } : undefined;
}

function servingColumnOnPackagePanel(rows: readonly Row[], packageRows: readonly number[], anchors: readonly BasisAnchor[]) {
  if (packageRows.length !== 1 || anchors.length !== 1) return undefined;
  const rowIndex = packageRows[0]!;
  const row = rows[rowIndex]!;
  const anchor = anchors[0]!;
  const { id } = anchor.candidate;
  if (id !== `${rowIndex}:portion` && !(id.endsWith(":serving-size") && anchor.rowIndex < rowIndex)) return undefined;
  const match = /^\s*\|*\s*((?:per|рег)\s+serving)\s*\|*\s+(per\s+(?:container|package))\s*\|*\s*$/iu.exec(row.text);
  if (match === null) return undefined;
  const start = row.text.indexOf(match[1]!);
  const packageStart = row.text.indexOf(match[2]!, start + match[1]!.length);
  const serving = position(row, start, match[1]!.length);
  const pack = position(row, packageStart, match[2]!.length);
  const gap = pack.x - serving.x;
  if (gap < 0.12 || Math.min(serving.confidence, pack.confidence) < 0.65) return undefined;
  const servingStart = position(row, start, 1).x;
  const packStart = position(row, packageStart, 1).x;
  // The heading can be centered above both the quantity and %DV. Use a clearly separated pair of quantities to locate the actual columns.
  for (const valueRow of rows.slice(rowIndex + 1, rowIndex + 21)) {
    const name = /^\s*(?:calories|total\s+fat|total\s+carb(?:ohydrate)?\.?|protein)\b/iu.exec(valueRow.text);
    if (name === null) continue;
    const measures = numbers(valueRow, name[0].length, valueRow.text.length).filter(({ unit }) =>
      /^\s*calories\b/iu.test(name[0]) ? unit === null || unit === "kcal" : unit === "g");
    const [first, second] = measures;
    if (measures.length !== 2 || !first || !second || first.value > second.value) continue;
    const leaders = measures.map(({ offset }) => valueRow.spans.find(({ start, end }) => start <= offset && end > offset));
    if (!leaders[0] || !leaders[1] || leaders[0] === leaders[1]) continue;
    const left = position(valueRow, first.offset, 1).x;
    const right = position(valueRow, second.offset, 1).x;
    if (right - left < gap * 0.65 || measures.some(({ confidence }) => confidence < 0.65)
      || Math.abs(left - servingStart) >= gap * 0.45 || Math.abs(right - packStart) >= gap * 0.45) continue;
    return { rowIndex, left: left - (right - left) / 2, right: (left + right) / 2 };
  }
  return undefined;
}

/** Find the printed reference column when its neighbor has a partial serving or pack heading. */
function referenceColumnOnMixedPanel(rows: readonly Row[], anchors: readonly BasisAnchor[]) {
  if (anchors.length !== 1) return undefined;
  const { candidate, rowIndex, heading } = anchors[0]!;
  if (candidate.basis.amountX10 !== 1000 || candidate.basis.unit === "PORTION" || candidate.confidence < 0.65 || heading === undefined) return undefined;
  const header = rows.slice(Math.max(0, rowIndex - 2), rowIndex + 2);
  if (!header.some(({ text }) => /\bnutrition(?:al)?\b|\btypical\s*values\b|пищев\p{L}*\s+ценност/iu.test(text))) return undefined;
  const declaration = rows[rowIndex]!.text.slice(heading.start, heading.end);
  const splitReference = rows[rowIndex - 1]?.spans.some(({ token }) => /^per$/iu.test(token.text)
    && token.confidence >= 0.65 && Math.abs(token.x + token.width / 2 - candidate.x) <= 0.05);
  if (!/^(?:per\s*|на\s*|в\s*)100/iu.test(declaration) && !splitReference) return undefined;

  const peers = header.flatMap((row) => [
    ...[...row.text.matchAll(/\bper\s+(?:\d+(?:[.,/]\d+)?\s+)?(?:biscuit|cookie|cake|bar|piece|slice|pack|package|serving|portion)\b/giu)]
      .map((match) => position(row, match.index, match[0].length)),
    ...row.spans.flatMap(({ token }) => /^pack$/iu.test(token.text) ? [{ x: token.x + token.width / 2, confidence: token.confidence }] : []),
  ]).filter(({ x, confidence }) => confidence >= 0.65 && Math.abs(x - candidate.x) >= 0.08);
  if (peers.length === 0) return undefined;

  const pairs = rows.slice(rowIndex + 1, rowIndex + 32).flatMap((row, index) => {
    if (excluded.test(row.text) || subtotal.test(row.text) || referenceIntake.test(row.text)) return [];
    const names = new Set([...row.text.matchAll(labelPattern())].map((match) => keyOf(match)));
    if (names.size !== 1 || names.has("kcalX100")) return [];
    const measures = numbers(row, 0, row.text.length).filter(({ unit }) => unit !== "%");
    if (measures.length !== 2 || measures.some(({ unit, confidence }) => confidence < 0.6 || (unit !== null && unit !== "g" && unit !== "г"))) return [];
    const [a, b] = measures;
    if (!a || !b || ![a, b].some(({ unit }) => unit === "g" || unit === "г")) return [];
    const first = Math.abs(a.x - candidate.x) < Math.abs(b.x - candidate.x) ? a : b;
    const second = first === a ? b : a;
    const gap = Math.abs(second.x - first.x);
    if (gap < 0.08 || Math.abs(first.x - candidate.x) > gap * 0.38
      || !peers.some(({ x }) => Math.abs(second.x - x) <= gap * 0.44)) return [];
    return [{ key: [...names][0]!, rowIndex: rowIndex + 1 + index, first: first.x, second: second.x }];
  });
  if (new Set(pairs.map(({ key }) => key)).size < 2) return undefined;
  const firsts = pairs.map(({ first }) => first);
  const seconds = pairs.map(({ second }) => second);
  const first = firsts.reduce((sum, x) => sum + x, 0) / pairs.length;
  const second = seconds.reduce((sum, x) => sum + x, 0) / pairs.length;
  const gap = Math.abs(second - first);
  if (Math.max(...firsts) - Math.min(...firsts) >= gap * 0.35 || Math.max(...seconds) - Math.min(...seconds) >= gap * 0.35) return undefined;
  return { rowIndex, firstMacroRow: pairs[0]!.rowIndex, left: first - gap / 2, right: first + gap / 2,
    primaryCenter: first, secondaryCenter: second };
}

function measuredReferenceColumns(sections: readonly (readonly BasisAnchor[])[], selected: LabelBasisCandidate | undefined): LabelReferenceColumns | undefined {
  const section = sections[0];
  if (!selected || sections.length !== 1 || section?.length !== 2) return undefined;
  const own = section.find(({ candidate }) => candidate === selected);
  const peer = section.find(({ candidate }) => candidate !== selected);
  if (!own || !peer || Math.abs(own.rowIndex - peer.rowIndex) > 1 || selected.basis.unit === "PORTION"
    || selected.basis.unit !== peer.candidate.basis.unit || selected.basis.amountX10 === peer.candidate.basis.amountX10
    || Math.abs(selected.x - peer.candidate.x) < 0.08 || Math.min(selected.confidence, peer.candidate.confidence) < 0.65) return undefined;
  return { primaryCenter: selected.x, secondaryCenter: peer.candidate.x, declaredScale: peer.candidate.basis.amountX10 / selected.basis.amountX10 };
}

function partialMeasuredPortions(row: Row, rowIndex: number, unit: "G" | "ML"): readonly BasisAnchor[] {
  if (!/%\s*r[i1l]\b/iu.test(row.text)) return [];
  return [...row.text.matchAll(/(?<![\p{L}\p{N}])0?\/\s*((\d+(?:[.,]\d+)?)\s*(g|г|ml|мл))(?![\p{L}\p{N}])/giu)].flatMap((match) => {
    const amountX10 = parseDecimalX10(match[2]!);
    if (amountX10 === null || amountX10 <= 0 || amountX10 >= 1000 || (/^(?:ml|мл)$/iu.test(match[3]!) ? "ML" : "G") !== unit) return [];
    const start = match.index + match[0].indexOf(match[1]!);
    const end = start + match[1]!.length;
    return [{ rowIndex, heading: { start, end }, candidate: { id: `${rowIndex}:${start}:portion`,
      label: `На порцию ${match[2]} ${unit === "G" ? "г" : "мл"}`, basis: { unit, amountX10 }, ...position(row, start, end - start) } }];
  });
}

function splitMeasuredPortions(rows: readonly Row[], primary: BasisAnchor, unit: "G" | "ML"): readonly BasisAnchor[] {
  const { rowIndex, candidate } = primary;
  const row = rows[rowIndex]!;
  const previous = rows[rowIndex - 1];
  if (!previous) return [];
  const prefixes = previous.spans.map(({ token }) => token).filter((token) => /^per$/iu.test(token.text) && token.confidence >= 0.7);
  const amount = row.spans.find(({ start, end }) => start === primary.heading?.start && end === primary.heading.end)?.token;
  const aligned = (prefix: OcrToken, lower: OcrToken) => {
    const gap = lower.y + lower.height / 2 - prefix.y - prefix.height / 2;
    return gap > 0 && gap <= 1.5 * Math.max(lower.height, prefix.height)
      && Math.abs(lower.x + lower.width / 2 - prefix.x - prefix.width / 2) <= Math.min(0.035, prefix.width / 2);
  };
  if (prefixes.length !== 2 || !amount) return [];
  const own = prefixes.find((prefix) => aligned(prefix, amount));
  if (!own) return [];
  const peer = prefixes.find((prefix) => prefix !== own)!;
  return row.spans.flatMap(({ token, start, end }) => {
    const match = /^(\d+(?:[.,]\d+)?)\s*(g|ml)$/iu.exec(token.text);
    if (!match || clean(match[2]!) !== unit.toLowerCase() || !aligned(peer, token)) return [];
    const amountX10 = parseDecimalX10(match[1]!);
    if (amountX10 === null || amountX10 <= 0 || amountX10 >= candidate.basis.amountX10) return [];
    return [{ rowIndex, heading: { start, end }, candidate: { id: `${rowIndex}:${start}:portion`,
      label: `На порцию ${match[1]} ${unit === "G" ? "г" : "мл"}`, basis: { unit, amountX10 },
      x: token.x + token.width / 2, confidence: Math.min(peer.confidence, token.confidence) } }];
  });
}

function verifyMeasuredAmounts(rows: readonly Row[], primary: BasisAnchor, peer: BasisAnchor): MeasuredReferencePanel | undefined {
  const startRow = Math.max(primary.rowIndex, peer.rowIndex) + 1;
  const primaryX = primary.candidate.x;
  const peerX = peer.candidate.x;
  const ordered = (values: readonly Value[]) => [...values].sort((a, b) => (a.x - b.x) * Math.sign(peerX - primaryX));
  const macros: MeasuredAmounts[] = rows.slice(startRow, startRow + 32).flatMap((row, index) => {
    if (excluded.test(row.text) || subtotal.test(row.text) || referenceIntake.test(row.text)) return [];
    const names = [...row.text.matchAll(labelPattern())];
    const label = names[0];
    if (!label || keyOf(label) === "kcalX100" || names.some((match) => keyOf(match) !== keyOf(label))) return [];
    const afterLabel = label.index + label[0].length;
    if (position(row, label.index, label[0].length).confidence < 0.65) return [];
    const measures = numbers(row, afterLabel, row.text.length).filter(({ unit }) => /^(?:g|г)$/u.test(unit ?? ""));
    if (measures.length !== 2 || measures.some(({ confidence }) => confidence < 0.7)) return [];
    const [reference, portion] = ordered(measures);
    if (!reference || !portion || Math.abs(reference.x - primaryX) > 0.075 || Math.abs(portion.x - peerX) > 0.075
      || Math.abs(reference.x - portion.x) < 0.075) return [];
    return [{ key: keyOf(label), rowIndex: startRow + index, primary: reference, peer: portion, source: label[0] }];
  });
  if (macros.length !== 3 || new Set(macros.map(({ key }) => key)).size !== 3) return undefined;
  const primaryCenter = macros.reduce((sum, amount) => sum + amount.primary.x, 0) / macros.length;
  const secondaryCenter = macros.reduce((sum, amount) => sum + amount.peer.x, 0) / macros.length;
  const gap = Math.abs(secondaryCenter - primaryCenter);
  if (macros.some((amount) => Math.abs(amount.primary.x - primaryCenter) > 0.2 * gap || Math.abs(amount.peer.x - secondaryCenter) > 0.2 * gap)) return undefined;
  if (primary.candidate.basis.unit === "G" && macros.reduce((sum, amount) => sum + amount.primary.value, 0) > 10_200) return undefined;

  const energyRows = rows.slice(startRow, macros[0]!.rowIndex);
  if (!energyRows.some(({ text }) => [...text.matchAll(labelPattern())].some((match) => keyOf(match) === "kcalX100"))) return undefined;
  const energy = energyRows.flatMap((row) => {
    const readings = numbers(row, 0, row.text.length);
    const label = [...row.text.matchAll(labelPattern())][0];
    if (!label || keyOf(label) !== "kcalX100" || referenceIntake.test(row.text) || readings.length !== 2
      || readings.some(({ unit }) => unit !== null)) return readings;
    const end = label.index + label[0].length;
    const match = /^\s*[:(]?\s*(kcal|ккал|kj|кдж)(?!\p{L})/iu.exec(row.text.slice(end, readings[0]!.offset));
    if (!match || position(row, label.index, label[0].length + match[0].length).confidence < 0.7) return readings;
    return readings.map((reading) => ({ ...reading, unit: clean(match[1]!) }));
  }).filter((item) => item.confidence >= 0.7);
  const energyPair = (unit: RegExp) => {
    const readings = ordered(energy.filter((reading) => unit.test(reading.unit ?? "")));
    if (readings.length !== 2) return undefined;
    const [own, other] = readings;
    if (!own || !other) return undefined;
    const ownLocation = numberLocation(own);
    const otherLocation = numberLocation(other);
    const margin = Math.min(0.12, 0.8 * gap);
    if (!ownLocation || !otherLocation || Math.abs(own.x - primaryCenter) > margin || Math.abs(other.x - secondaryCenter) > margin
      || Math.abs(ownLocation.y - otherLocation.y) > 0.55 * Math.min(ownLocation.height, otherLocation.height)) return undefined;
    return [own, other] as const;
  };
  const kcal = energyPair(/^(?:kcal|ккал)$/u);
  const kj = energyPair(/^(?:kj|кдж)$/u);
  if (!kcal || !kj || kcal.some((value, index) => value.value <= 0 || kj[index]!.value < value.value * 4.05 || kj[index]!.value > value.value * 4.32)) return undefined;

  const declaredScale = peer.candidate.basis.amountX10 / primary.candidate.basis.amountX10;
  const pairs = [kcal, kj, ...macros.map((amount) => [amount.primary, amount.peer] as const)];
  const range = pairs.reduce<PrintedScaleRange>((bounds, [own, other]) => intersectPrintedScale(bounds, { value: own.value, text: own.raw },
    { value: other.value, text: other.raw }), [declaredScale, declaredScale]);
  if (range[0] > range[1]) return undefined;
  return {
    primary: { ...primary, candidate: { ...primary.candidate, x: primaryCenter } },
    peer: { ...peer, candidate: { ...peer.candidate, x: secondaryCenter } },
    amounts: [{ key: "kcalX100", rowIndex: rows.indexOf(kcal[0].row), primary: kcal[0], peer: kcal[1], source: "Энергия" }, ...macros],
    columns: { primaryCenter, secondaryCenter, declaredScale, verifiedDeclaredScale: true },
  };
}

function verifiedMeasuredReference(rows: readonly Row[], anchors: readonly BasisAnchor[]): MeasuredReferencePanel | undefined {
  const panels = anchors.flatMap((primary) => {
    const { candidate, rowIndex } = primary;
    const { unit, amountX10 } = candidate.basis;
    if ((unit !== "G" && unit !== "ML") || amountX10 !== 1000 || candidate.confidence < 0.65) return [];
    const heading = rows.slice(Math.max(0, rowIndex - 4), rowIndex + 1).map(({ text }) => text).join(" ");
    if (!/nutrition|nutricional|average\s+values|valeurs\s+moyennes|durchschnittswerte|пищев\p{L}*\s+ценност/iu.test(heading)) return [];
    const peers = [...anchors, ...partialMeasuredPortions(rows[rowIndex]!, rowIndex, unit), ...splitMeasuredPortions(rows, primary, unit)]
      .filter(({ candidate: other, rowIndex: otherRow }) =>
      other.basis.unit === unit && other.basis.amountX10 < 1000 && other.confidence >= 0.65
      && Math.abs(rowIndex - otherRow) <= 1 && Math.abs(candidate.x - other.x) >= 0.07);
    return peers.flatMap((peer) => verifyMeasuredAmounts(rows, primary, peer) ?? []);
  });
  const panel = panels[0];
  if (!panel || basisSections(rows, anchors).length !== 1 || panels.some((other) => other.primary.candidate.basis.unit !== panel.primary.candidate.basis.unit
    || other.peer.candidate.basis.amountX10 !== panel.peer.candidate.basis.amountX10
    || other.amounts.some((amount, index) => amount.primary.row !== panel.amounts[index]?.primary.row
      || amount.primary.offset !== panel.amounts[index]?.primary.offset || amount.peer.offset !== panel.amounts[index]?.peer.offset))) return undefined;
  return panel;
}

function croppedCaloriePanel(rows: readonly Row[], rowIndex: number) {
  const nearby = rows.slice(Math.max(0, rowIndex - 14), rowIndex + 15).map(({ text }) => text).join(" ");
  if (!/\b(?:per\s+serving|amount\s*\/\s*serving|serv(?:ing|\.)\s*size)\b/iu.test(nearby)) return false;
  return [/\b(?:total\s+fat|saturated\s+fat)\b/iu, /\btotal\s+carb(?:ohydrates?)?\b/iu, /\bprotein\b/iu]
    .filter((clue) => clue.test(nearby)).length >= 2;
}

/** Geometry selects columns and horizontal cells; a manual basis is an explicit user choice. */
export function parseNutritionLabel(document: OcrDocument, selection?: string | FoodBasis,
  onReading?: (key: NutrientKey, reading: LabelNumberLocation, columns?: LabelReferenceColumns) => void): NutritionLabelDraft {
  const lineOnly = document.geometry === "LINE";
  const spatialRows = rowsOf(document.tokens);
  const rows = lineOnly ? document.tokens.map((token): Row => ({ text: token.text, spans: [{ token, start: 0, end: token.text.length }] }))
    : spatialRows;
  const prepared = preparedReferencePanel(spatialRows);
  const nutritionFacts = /\bnutrition\s+facts\b/iu.test(rows.map((row) => row.text).join(" "));
  const originalAnchors = prepared?.anchors ?? bases(rows, lineOnly, nutritionFacts);
  const measured = !prepared && !lineOnly ? verifiedMeasuredReference(rows, originalAnchors) : undefined;
  const printedAnchors = measured ? [measured.primary, measured.peer].sort((a, b) => a.rowIndex - b.rowIndex) : originalAnchors;
  const translated = prepared || measured ? undefined
    : lineOnly ? repeatedLineReference(spatialRows, printedAnchors, nutritionFacts) : repeatedTranslationHeader(rows, printedAnchors);
  const anchors = translated === undefined ? printedAnchors : [translated];
  const candidates = anchors.map(({ candidate }) => candidate);
  const sections = basisSections(rows, anchors);
  const packageRows = rows.flatMap((row, index) => packageHeader(row, rows[index - 1], nutritionFacts) ? [index] : []);
  const servingColumn = !lineOnly && nutritionFacts ? servingColumnOnPackagePanel(rows, packageRows, anchors) : undefined;
  const referenceColumn = !lineOnly && !servingColumn ? referenceColumnOnMixedPanel(rows, anchors) : undefined;
  const unsupportedColumns = packageRows.length > 0 && servingColumn === undefined;
  const hundreds = candidates.filter((item) => item.basis.amountX10 === 1000 && item.basis.unit !== "PORTION");
  const automatic = prepared?.anchors[0]?.candidate ?? (hundreds.length === 1 ? hundreds[0] : candidates.length === 1 ? candidates[0] : undefined);
  const manual = candidates.length === 0 && typeof selection === "object" && FOOD_BASIS_UNITS.includes(selection.unit)
    && Number.isInteger(selection.amountX10) && selection.amountX10 > 0 && selection.amountX10 <= 1_000_000
    ? { id: "manual", basis: selection, confidence: 1, x: 0 } : undefined;
  const automaticBasis = automatic !== undefined && automatic.confidence >= 0.6 ? automatic : undefined;
  const selected = unsupportedColumns || (lineOnly && candidates.length > 1) ? undefined
    : manual ?? (selection === undefined ? automaticBasis : candidates.find((item) => item.id === selection));
  const selectedAnchor = anchors.find(({ candidate }) => candidate === selected);
  const referenceColumns = onReading && !lineOnly
    ? measured?.columns ?? referenceColumn ?? measuredReferenceColumns(sections, selectedAnchor?.candidate) : undefined;
  const warnings = new Set<string>();
  const found: Partial<Record<NutrientKey, Found[]>> = {};
  const evidence: Partial<Record<NutrientKey, string>> = {};
  if (unsupportedColumns) warnings.add("На этикетке есть данные на упаковку. Обрежьте кадр до одной колонки вместе с её заголовком.");
  else if (selected === undefined) warnings.add(candidates.length > 0 ? "Выберите колонку и основу расчёта." : "Не удалось определить, на какое количество даны значения. Заполните данные вручную или переснимите таблицу вместе с заголовком.");
  const sectionAt = (rowIndex: number) => {
    if (sections.length <= 1) return anchors;
    for (let index = sections.length - 1; index >= 0; index--) {
      const section = sections[index]!;
      if (section[0]!.rowIndex <= rowIndex) return section;
    }
    return undefined;
  };
  const totalFatSections = new Set(rows.flatMap((row, index) => {
    const match = totalFat.exec(row.text);
    return match !== null && position(row, match.index, match[0].length).confidence >= 0.55 ? [sectionAt(index)] : [];
  }));
  const record = (key: NutrientKey, values: readonly Value[], labelConfidence: number, region: string, source: string, rowIndex: number) => {
    values = values.filter((value) => !printedAnchors.some(({ rowIndex: index, heading }) => heading !== undefined
      && value.row === rows[index] && value.offset >= heading.start && value.offset < heading.end));
    if (servingColumn !== undefined) {
      values = rowIndex > servingColumn.rowIndex ? values.filter(({ row, offset }) => {
        const x = position(row, offset, 1).x;
        return x >= servingColumn.left && x < servingColumn.right;
      }) : [];
    }
    if (referenceColumn !== undefined) {
      values = rowIndex > referenceColumn.rowIndex ? values.filter(({ x }) => x >= referenceColumn.left && x < referenceColumn.right) : [];
    }
    if (prepared && selected !== undefined) {
      values = rowIndex > prepared.rowIndex ? values.filter(({ x }) => inPreparedColumn(prepared, selected.x, x)) : [];
    } else if (selected !== undefined && candidates.length > 1 && manual === undefined) {
      const section = sectionAt(rowIndex);
      values = section?.some(({ candidate }) => candidate === selected) ? values.filter((item) => section.every(({ candidate }) => candidate === selected
        || Math.abs(selected.x - item.x) < Math.abs(candidate.x - item.x))) : [];
    }
    if (values.length > 0) evidence[key] = `${source}: ${values.map((item) => item.raw).join(" / ")}`;
    if (selected === undefined) return;
    const energyPair = /(кдж|kj)\s*\/\s*(ккал|kcal)|(ккал|kcal)\s*\/\s*(кдж|kj)/iu.exec(region);
    if (key === "kcalX100" && energyPair !== null && values.length === 2 && values.every((item) => item.unit === null)) {
      const units = energyPair[1] !== undefined ? [energyPair[1], energyPair[2]!] : [energyPair[3]!, energyPair[4]!];
      values = values.map((item, index) => ({ ...item, unit: clean(units[index]!) }));
    }
    // A unit in a column heading can qualify a bare number; units later in prose cannot.
    const header = region.split(/\d/u, 1)[0]!;
    const headerUnits = [...header.matchAll(/ккал|kcal|кдж|kj|(?:^|[\s,(])(?:г|g)(?=$|[\s),])/giu)]
      .map((item) => clean(item[0].trim().replace(/^[,(]/u, "")));
    const calorieLabelHasUnit = /^calories$/iu.test(source) && (nutritionFacts
      || (selected !== manual && values.length === 1 && values[0]?.unit === null && croppedCaloriePanel(rows, rowIndex)));
    const kcalReadings = key === "kcalX100" ? values.filter(({ unit }) => unit === "ккал" || unit === "kcal") : [];
    // In "ккал / 250 кДж" the first unit belongs to a value that OCR missed.
    if (key === "kcalX100" && kcalReadings.length === 0 && /(?:ккал|kcal)\s*\/\s*\d/iu.test(region)) return;
    if (new Set(kcalReadings.map(({ value }) => value)).size > 1) {
      warnings.add("Калории: на одной строке найдены разные значения. Проверьте колонки на этикетке.");
      return;
    }
    const pairedEnergy = key === "kcalX100" && values.length === 2 ? values : [];
    const printedKcal = pairedEnergy.length > 0 ? kcalReadings[0] ?? pairedEnergy.find(({ unit }) => unit === "кал" || unit === "kca") : undefined;
    const kilojoules = pairedEnergy.find(({ unit }) => unit === "кдж" || unit === "kj");
    if (printedKcal?.value === 0 && kilojoules !== undefined && kilojoules.confidence >= 0.6 && kilojoules.value >= 4_184) {
      warnings.add("Калории: ноль ккал противоречит указанным кДж. Сверьте значения на этикетке.");
      return;
    }
    let corroboratedKcal = false;
    if (printedKcal && printedKcal.confidence >= 0.5 && kilojoules && kilojoules.confidence >= 0.6) {
      const decimals = /[.,](\d+)/u.exec(printedKcal.raw)?.[1]?.length ?? 0;
      const step = 10 ** (2 - decimals);
      corroboratedKcal = Math.round(kilojoules.value / (4.184 * step)) * step === printedKcal.value;
      if (printedKcal.unit === "kca" && printedKcal.confidence >= 0.8) {
        corroboratedKcal ||= Math.abs(kilojoules.value / 4.184 - printedKcal.value) <= Math.max(100, printedKcal.value * 0.025);
      }
    }
    for (const value of values) {
      if (printedKcal && value === kilojoules) continue;
      if ((value.confidence < 0.6 && !(value === printedKcal && corroboratedKcal)) || labelConfidence < 0.55) {
        warnings.add(`${labels[key]}: текст распознан неуверенно.`);
        continue;
      }
      let number = value.value;
      let converted = false;
      const unit = value.unit ?? (new Set(headerUnits).size === 1 ? headerUnits[0] : calorieLabelHasUnit ? "kcal" : null);
      if (key === "kcalX100") {
        if (number === 0 && /^0{2,}(?:[.,]0+)?(?:\s|$)/u.test(value.raw)) continue;
        if (unit === "кдж" || unit === "kj") { number = Math.round(number / 4.184); converted = true; }
        else if (unit !== "ккал" && unit !== "kcal" && !(value === printedKcal && corroboratedKcal)) continue;
      } else if (unit === "мг" || unit === "mg") {
        if (number % 1000 !== 0) { warnings.add(`${labels[key]}: требуется больше двух знаков после запятой.`); continue; }
        number /= 1000;
      } else if (unit !== "г" && unit !== "g") continue;
      if (number > 10_000_000 || (key !== "kcalX100" && selected.basis.unit === "G" && number > selected.basis.amountX10 * 10 * 1.02)) {
        warnings.add(`${labels[key]}: значение не соответствует основе; поле оставлено пустым.`);
        continue;
      }
      (found[key] ??= []).push({ value: number, converted, reading: value });
    }
  };
  if (measured && selected) {
    for (const { key, rowIndex, primary, peer, source } of measured.amounts) {
      const reading = selected === measured.primary.candidate ? primary : peer;
      record(key, [reading], reading.confidence, "", source, rowIndex);
    }
  }
  for (const [rowIndex, row] of measured ? [] : rows.entries()) {
    const previousRow = rows[rowIndex - 1];
    if (referenceIntake.test(row.text) || (previousRow !== undefined && referenceIntake.test(previousRow.text)
      && /^\s*[|*]*\s*(?:fat|saturates?|total\s+sugars?|salt)\b/iu.test(row.text))) continue;
    if (prepared && selected && previousRow && rowIndex > prepared.rowIndex + 1) {
      const calories = printedPreparedCalories(row, previousRow, prepared, selected.x);
      if (calories) record("kcalX100", [calories], calories.confidence, "", "Энергия", rowIndex);
    }
    if (!lineOnly && selected && candidates.length === 1) {
      const pair = wrappedEnergyPair(row, rows.slice(Math.max(0, rowIndex - 2), rowIndex));
      if (pair.length > 0) record("kcalX100", pair, 1, "", "Энергия", rowIndex);
    }
    const matches = [...row.text.matchAll(labelPattern())];
    const croppedCalories = nutritionFacts && /^\s*(?:alories|c\s*[aа]\s+ories)(?![\p{L}_])/iu.exec(row.text);
    if (matches.every((match) => keyOf(match) !== "kcalX100") && croppedCalories) {
      const length = croppedCalories[0].length;
      const end = matches[0]?.index ?? row.text.length;
      record("kcalX100", numbers(row, length, end).filter((value) => value.unit !== "%"), position(row, 0, length).confidence,
        croppedCalories[0], "Calories", rowIndex);
    }
    const horizontalHeadings = !lineOnly && candidates.length <= 1 && matches.length >= 2
      && new Set(matches.map(keyOf)).size === matches.length && !/\d/u.test(row.text)
      && !excluded.test(row.text) && previousRow !== undefined && numericRow(previousRow, 0);
    if (horizontalHeadings) {
      const energyHeading = /(?<![\p{L}\p{N}])(?:ккал|kcal)(?![\p{L}])/iu.exec(row.text);
      const cells = energyHeading !== null && !matches.some((match) => keyOf(match) === "kcalX100") ? [...matches, energyHeading] : matches;
      const values = numbers(previousRow, 0, previousRow.text.length).filter((value) => value.unit !== "%");
      for (const heading of cells) {
        const anchor = position(row, heading.index!, heading[0].length);
        const aligned = values.filter((value) => Math.abs(value.x - anchor.x) <= 0.08
          && cells.every((other) => other === heading || Math.abs(value.x - anchor.x) < Math.abs(value.x - position(row, other.index!, other[0].length).x)));
        record(keyOf(heading), aligned, anchor.confidence, heading[0], heading[0], rowIndex);
      }
      continue;
    }
    const proseDash = /^\s+-\s+(?=\d)/u;
    const dashedList = matches.filter((match) => keyOf(match) !== "kcalX100" && proseDash.test(row.text.slice(match.index + match[0].length)))
      .some((match, index) => index > 0 && /[,;]\s*$/u.test(row.text.slice(0, match.index)));
    for (const [index, match] of matches.entries()) {
      const key = keyOf(match);
      // An explicit total labels the whole amount even if the number beside it is unreadable.
      if (key === "fatX100" && /^fat$/iu.test(match[0]) && totalFatSections.has(sectionAt(rowIndex))) continue;
      const previous = row.text.slice(Math.max(0, match.index - 22), match.index);
      const precedingSubtotal = subtotal.exec(previous);
      if (precedingSubtotal !== null && !/[\p{L}\p{N}]/u.test(previous.slice(precedingSubtotal.index + precedingSubtotal[0].length))) continue;
      if (key === "fatX100" && /массовая\s+доля\s*$/iu.test(previous)) continue;
      const afterLabel = match.index + match[0].length;
      const nextLabel = matches[index + 1]?.index ?? row.text.length;
      const qualifier = (key === "fatX100" || key === "carbsX100") ? subtotal.exec(row.text.slice(afterLabel, nextLabel)) : null;
      const end = qualifier === null ? nextLabel : afterLabel + qualifier.index;
      if (excluded.test(previous) || (key !== "kcalX100" && excluded.test(row.text.slice(match.index, end)))) continue;
      const remainder = row.text.slice(afterLabel, end);
      // A spaced hyphen is a separator when the same pattern recurs in a list of nutrients.
      const damagedEnergyPair = key === "kcalX100" && /^\s+-\s+\d+(?:[.,]\d+)?\s*кал\s*\/\s*\d+(?:[.,]\d+)?\s*кдж(?!\p{L})/iu.test(remainder);
      const dash = /^(?:-(?=\d)|[–—]\s*)/u.exec(remainder) ?? (dashedList || damagedEnergyPair ? proseDash.exec(remainder) : null);
      const separator = dash?.[0].length ?? 0;
      if (separator > 0) warnings.add("Тире после названия принято за разделитель. Проверьте числа по этикетке.");
      let values: readonly Value[] = numbers(row, afterLabel + separator, end).filter((item) => item.unit !== "%");
      if (!lineOnly && nutritionFacts && candidates.length === 1 && selectedAnchor && values.length === 0 && /^calories$/iu.test(match[0])) {
        values = detachedCalories(rows, rowIndex, match, selectedAnchor.rowIndex);
      }
      // Common layout: nutrient name on one line, value(s) on the next line.
      if (!lineOnly && values.length === 0 && qualifier === null) {
        const next = rows[rowIndex + 1];
        const minX = matches.length > 1 ? position(row, matches[0]!.index, 1).x - 0.025 : 0;
        if (next !== undefined && sectionAt(rowIndex) === sectionAt(rowIndex + 1) && numericRow(next, minX)) {
          values = numbers(next, 0, next.text.length).filter((item) => item.unit !== "%" && item.x >= minX);
          // Several names on one line and their numbers below: use the nearest name's cell.
          if (matches.length > 1) values = values.filter((value) => {
            const nearest = [...matches].sort((a, b) => Math.abs(position(row, a.index, a[0].length).x - value.x)
              - Math.abs(position(row, b.index, b[0].length).x - value.x))[0];
            return nearest === match;
          });
        }
        if (values.length === 0 && next && sectionAt(rowIndex) === sectionAt(rowIndex + 1) && index === matches.length - 1
          && (key === "fatX100" || key === "carbsX100") && /^\s*:\s*$/u.test(remainder)) values = wrappedMacroTotal(next);
      }
      if (!lineOnly && candidates.length === 1 && key !== "kcalX100") {
        const captioned = captionedGramValue(row, afterLabel, end, values);
        if (captioned) values = [captioned];
      }
      if (!lineOnly && translatedMacro.test(match[0])) {
        const next = rows[rowIndex + 1];
        const label = row.spans.find(({ start, end }) => start <= match.index && end > match.index)?.token;
        // Translations on consecutive lines can straddle a nearby amount from the previous row.
        if (label !== undefined && next !== undefined && [...next.text.matchAll(labelPattern())].some((heading) => keyOf(heading) === key)) {
          values = values.filter((value) => {
            const printed = numberLocation(value);
            return value.row !== row || printed === undefined
              || label.y + label.height / 2 - printed.y <= 0.35 * Math.min(printed.height, label.height);
          });
        }
      }
      record(key, values, position(row, match.index, match[0].length).confidence, row.text.slice(match.index, end), match[0], rowIndex);
    }
    if (!matches.some((match) => keyOf(match) === "kcalX100") && !/calories\s+from\s+fat/iu.test(row.text)
      && !(previousRow !== undefined && referenceIntake.test(previousRow.text))) {
      const standaloneEnergy = matches.length > 0 || numericRow(row, 0) || anchors.some(({ rowIndex: index }) => index === rowIndex);
      const aboveMixedTable = referenceColumn !== undefined && rowIndex > referenceColumn.rowIndex && rowIndex < referenceColumn.firstMacroRow;
      if (!standaloneEnergy && !aboveMixedTable && (lineOnly || (sectionAt(rowIndex)?.length ?? 0) <= 1)) continue;
      // Standalone "40 ккал / 160 кДж": the unit follows the number and is not a label.
      const unitHeader = /^\s*(?:ккал|kcal|кдж|kj)(?=$|[\s:/])/iu.exec(row.text);
      const energy = numbers(row, 0, row.text.length).filter((value) => unitHeader !== null || /^(?:ккал|kcal|кдж|kj)$/iu.test(value.unit ?? ""));
      const inColumn = aboveMixedTable ? energy.filter(({ x }) => x >= referenceColumn.left && x < referenceColumn.right) : [];
      const energyAboveMixedTable = inColumn.length === 2 && energy.length === 4
        && inColumn.some(({ unit }) => unit === "ккал" || unit === "kcal") && inColumn.some(({ unit }) => unit === "кдж" || unit === "kj")
        && energy.filter(({ unit }) => unit === "ккал" || unit === "kcal").length === 2
        && energy.filter(({ unit }) => unit === "кдж" || unit === "kj").length === 2;
      if (!standaloneEnergy && !energyAboveMixedTable) {
        if (lineOnly || (sectionAt(rowIndex)?.length ?? 0) <= 1) continue;
        if (energy.filter(({ unit }) => unit === "ккал" || unit === "kcal").length < 2) continue;
        const precedingHeading = rows.slice(Math.max(0, rowIndex - 2), rowIndex).reverse().find((item) => labelPattern().test(item.text));
        if (precedingHeading === undefined || [...precedingHeading.text.matchAll(labelPattern())].some((match) => keyOf(match) !== "kcalX100")) continue;
      }
      record("kcalX100", energy, unitHeader === null ? 1 : position(row, 0, unitHeader[0].length).confidence, unitHeader === null ? "" : row.text, "Энергия", rowIndex);
    }
  }
  const nutrients = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as NutrientKey[]) {
    const values = found[key] ?? [];
    const direct = values.filter((item) => !item.converted);
    const chosen = direct.length > 0 ? direct : values;
    if (new Set(chosen.map((item) => item.value)).size === 1) {
      nutrients[key] = chosen[0]!.value;
      if (chosen[0]!.converted) warnings.add("Калории переведены из кДж. Проверьте результат.");
      if (onReading !== undefined) {
        for (const item of direct) {
          const location = item.value === item.reading.value ? numberLocation(item.reading) : undefined;
          if (location !== undefined) onReading(key, location, referenceColumns);
        }
      }
    } else if (chosen.length > 0) warnings.add(`${labels[key]}: найдены противоречащие значения; поле оставлено пустым.`);
  }
  if (selected !== undefined && Object.values(nutrients).some((value) => value === null)) warnings.add(
    Object.values(nutrients).every((value) => value === null)
      ? MISSING_NUTRIENT_WARNINGS.all : MISSING_NUTRIENT_WARNINGS.some);
  const calculated = kcalFromMacrosX100(nutrients);
  if (calculated !== null && nutrients.kcalX100 !== null && Math.abs(calculated - nutrients.kcalX100) > Math.max(2000, nutrients.kcalX100 * 0.2)) {
    warnings.add("Калории заметно отличаются от расчёта по БЖУ. Это возможно из-за клетчатки, полиолов и округления; значение этикетки не изменено.");
  }
  return { basis: selected?.basis ?? null, basisCandidates: candidates, selectedBasisId: selected?.id ?? null,
    nutrients, evidence, warnings: [...warnings] };
}

import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { scanNutritionLabel } from "../apps/mobile/src/features/nutrition/application/ScanNutritionLabel.ts";
import { NUTRIENT_KEYS, type FoodBasis } from "../apps/mobile/src/features/nutrition/domain/FoodModel.ts";
import { readOcrDocument, type NutritionLabelDraft, type OcrDocument } from "../apps/mobile/src/features/nutrition/domain/NutritionLabel.ts";
import { parseNutritionLabel } from "../apps/mobile/src/features/nutrition/domain/ParseNutritionLabel.ts";
import { nutritionPixelCrop, orientedNutritionSize, type NutritionCrop, type NutritionPhotoRotation } from "../apps/mobile/src/features/nutrition/domain/NutritionPhoto.ts";
import { applyLocatedNumericCells, applyNumericCells, planLocatedNumericCells, planNumericCells, type CellReading } from "../apps/mobile/scripts/nutrition-ocr-cells.ts";
import { alignPaddleText } from "../apps/mobile/scripts/nutrition-ocr-geometry.ts";
import { mergePaddleDraft, parsePaddleConsensus } from "../apps/mobile/scripts/nutrition-ocr-consensus.ts";

interface Frame { readonly file: string; readonly repeat: number }
interface Run extends Frame { readonly elapsedMs: number; readonly error?: string; readonly draft?: NutritionLabelDraft }
interface TesseractRun extends Run {
  readonly selectedLayout?: string;
  readonly passes: readonly { layout: string; document?: OcrDocument; error?: string }[];
}
interface EditRun extends TesseractRun {
  readonly edit?: { width: number; height: number; rotation: NutritionPhotoRotation; crop: NutritionCrop };
  readonly prepared?: { width: number; height: number; elapsedMs: number };
}
interface CellRun extends Run { readonly readings?: readonly CellReading[] }
interface PaddleRun extends Run { readonly document?: unknown }
type PaddleLayout = "lines" | "coordinates" | "aligned";
interface Basis extends FoodBasis { readonly values: readonly (number | null | "unverified")[] }
interface Label { readonly id: string; readonly partition: "holdout" | "tune"; readonly bases: readonly Basis[] }
interface InventoryLabel {
  readonly id: string;
  readonly photo: string;
  readonly language: string;
  readonly review: "verified" | "source-annotations" | "pending-transcription";
  readonly expectedBases?: readonly Basis[];
}

const labels = JSON.parse(readFileSync(new URL("../docs/research/nutrition-label-benchmark.json", import.meta.url), "utf8")) as readonly Label[];
const frames = labels.flatMap(({ id }) => ["original", "crop"].flatMap((variant) =>
  [0, 1, 2, 3].map((repeat) => ({ file: `${id}-${variant}.jpg`, repeat }))));

function readRuns<T>(path: string): readonly T[] {
  return readFileSync(path, "utf8").trim().split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line) as T);
}

function indexRuns<T extends Frame>(runs: readonly T[], expected: readonly Frame[]) {
  const key = (frame: Frame) => `${frame.file}#${frame.repeat}`;
  const result = new Map(runs.map((run) => [key(run), run]));
  if (runs.length !== expected.length || result.size !== expected.length || expected.some((frame) => !result.has(key(frame)))) {
    throw new Error(`Expected ${expected.length} distinct frames, received ${result.size}`);
  }
  return (frame: Frame) => result.get(key(frame));
}

function cellJob(run: TesseractRun) {
  const draft = run.draft;
  const budgetMs = Math.min(4000, 15000 - run.elapsedMs);
  if (draft === undefined || budgetMs < 500) return undefined;
  const available = run.passes.flatMap(({ document }) => document === undefined ? [] : [document]);
  const selected = run.selectedLayout === undefined
    ? available.find((document) => JSON.stringify(parseNutritionLabel(document)) === JSON.stringify(draft))
    : run.passes.find(({ layout }) => layout === run.selectedLayout)?.document;
  const plan = (document: OcrDocument) => ({ width: document.width, height: document.height, cells: planNumericCells(document, draft) });
  // Older captures lack a selected pass. Accept a reread plan only if the available passes agree.
  const plans = selected === undefined ? available.map(plan) : [plan(selected)];
  const first = plans[0];
  if (first === undefined || (plans.some(({ cells }) => cells.length > 0) && plans.some((item) => JSON.stringify(item) !== JSON.stringify(first)))) {
    throw new Error(`Missing selected raw document for ${run.file}`);
  }
  return first.cells.length === 0 ? undefined : { file: run.file, repeat: run.repeat, budgetMs, ...first };
}

async function replay(run: TesseractRun, withPaddle = false): Promise<Run> {
  const { file, repeat } = run;
  const paddle = withPaddle ? run.passes.find(({ layout }) => layout === "PADDLE")?.document : undefined;
  try {
    const result = await scanNutritionLabel({
      async recognize(_, __, options) {
        const pass = run.passes.find(({ layout }) => layout === (options?.layout ?? "SPARSE"));
        if (pass?.document === undefined) throw new Error(pass?.error ?? "OCR_PASS_UNRECORDED");
        return pass.document;
      },
    }, "replay", new AbortController().signal);
    const alternate = run.passes.find(({ layout, document }) => layout !== "PADDLE" && document && document !== result.document)?.document;
    const draft = paddle === undefined ? result.draft : parsePaddleConsensus(result.draft, paddle, result.document, alternate);
    return { file, repeat, elapsedMs: 0, draft };
  } catch (error) {
    const draft = paddle === undefined ? undefined : parsePaddleConsensus(undefined, paddle);
    return { file, repeat, elapsedMs: 0, draft, error: draft === undefined ? String(error) : undefined };
  }
}

function locatedCellJob(run: EditRun, draft: NutritionLabelDraft | undefined) {
  const budgetMs = Math.min(4000, 15000 - run.elapsedMs);
  const document = run.passes.find(({ layout }) => layout === "PADDLE")?.document;
  if (run.edit || !draft || !document || budgetMs < 500) return undefined;
  const cells = planLocatedNumericCells(document, draft);
  return cells.length === 0 ? undefined : { file: run.file, repeat: run.repeat, width: document.width, height: document.height,
    budgetMs, paddedDigits: true, isolatedDigits: true, cells };
}

function matchesBasis(basis: FoodBasis | null | undefined, expected: FoodBasis) {
  return basis?.unit === expected.unit && basis.amountX10 === expected.amountX10;
}

function classify(bases: readonly Basis[], run: Run) {
  const expected = bases.find((basis) => matchesBasis(run.draft?.basis, basis));
  const basis = expected ? "correct" : run.draft?.basis == null ? "missing" : "wrong";
  const fields = NUTRIENT_KEYS.map((key, index) => {
    const value = run.draft?.nutrients[key] ?? null;
    const target = expected?.values[index];
    if (value === null) return target === null || target === "unverified" ? "blank" : "missing";
    if (target === "unverified") return "unverified";
    return value === target ? "correct" : "wrong";
  });
  return { basis, fields, complete: fields.every((field) => field === "correct"), values: run.draft?.nutrients, selected: run.draft?.basis, error: run.error };
}

function summarize(runs: readonly Run[], baseline?: readonly Run[]) {
  const runAt = indexRuns(runs, frames);
  const baseAt = baseline === undefined ? undefined : indexRuns(baseline, frames);
  const details = labels.flatMap((label) => ["original", "crop"].map((variant) => {
    const slices = [0, 1, 2, 3].map((repeat) => runAt({ file: `${label.id}-${variant}.jpg`, repeat })!);
    const result = slices.map((run) => classify(label.bases, run));
    const regression = slices.flatMap((run, index) => {
      const previous = baseAt?.(run);
      if (previous === undefined) return [];
      const before = classify(label.bases, previous);
      const after = result[index]!;
      const issues = after.fields.flatMap((field, fieldIndex) => {
        const prior = before.fields[fieldIndex];
        const key = NUTRIENT_KEYS[fieldIndex]!;
        if (prior === "correct" && (field !== "correct" || before.values?.[key] !== after.values?.[key]
          || before.selected?.unit !== after.selected?.unit || before.selected?.amountX10 !== after.selected?.amountX10)) return [`lost ${key}`];
        if ((field === "wrong" || field === "unverified") && (prior !== field || before.values?.[key] !== after.values?.[key])) return [`new ${field} ${key}`];
        return [];
      });
      if (after.basis === "wrong" && (before.basis !== "wrong" || before.selected?.unit !== after.selected?.unit
        || before.selected?.amountX10 !== after.selected?.amountX10)) issues.push("wrong basis");
      return issues.map((issue) => `${run.repeat} ${issue}`);
    });
    return { id: label.id, partition: label.partition, variant, timesMs: slices.map((run) => run.elapsedMs), result, regression };
  }));
  const totals = (["tune", "holdout"] as const).flatMap((partition) => ["original", "crop"].map((variant) => {
    const rows = details.filter((row) => row.partition === partition && row.variant === variant);
    // Use one result per image for accuracy, and all four samples for latency and regressions.
    const first = rows.map((row) => row.result[0]!);
    const count = (name: string) => first.flatMap((run) => run.fields).filter((field) => field === name).length;
    return { partition, variant, correct: count("correct"), missing: count("missing"), wrong: count("wrong"),
      unverified: count("unverified"), blank: count("blank"), complete: first.filter((run) => run.complete).length,
      bases: Object.fromEntries(["correct", "missing", "wrong"].map((name) => [name, first.filter((run) => run.basis === name).length])) };
  }));
  const timings = runs.map(({ elapsedMs }) => elapsedMs).sort((a, b) => a - b);
  return { totals, p95Ms: timings[Math.ceil(timings.length * 0.95) - 1]!, maxMs: timings.at(-1)!, coldFirstMs: runs[0]?.elapsedMs,
    errors: runs.filter(({ error }) => error !== undefined).length, details };
}

function auditInventory(inventory: readonly InventoryLabel[], runs: readonly Run[]) {
  const runAt = indexRuns(runs, inventory.map(({ photo }) => ({ file: photo, repeat: 0 })));
  const reports = inventory.map(({ id, photo, language, review, expectedBases }) => {
    if (review === "verified" && !expectedBases?.length) throw new Error(`Missing verified values for ${id}`);
    const run = runAt({ file: photo, repeat: 0 })!;
    const basis = run.draft?.basis ?? null;
    const values = run.draft?.nutrients;
    const assessment = expectedBases === undefined ? undefined : classify(expectedBases, run);
    const expected = expectedBases?.find((item) => matchesBasis(basis, item));
    const verifiedComplete = expected !== undefined && !expected.values.includes("unverified")
      && assessment!.fields.every((field) => field === "correct" || field === "blank");
    return { id, photo, language, review, elapsedMs: run.elapsedMs, error: run.error, basis, values, assessment, verifiedComplete };
  });
  const verified = reports.filter(({ review }) => review === "verified");
  const fields = verified.flatMap(({ assessment }) => assessment!.fields);
  const timings = reports.map(({ elapsedMs }) => elapsedMs).sort((a, b) => a - b);
  return {
    photos: reports.length,
    errors: reports.filter(({ error }) => error !== undefined).length,
    selectedBasis: reports.filter(({ basis }) => basis !== null).length,
    filledFields: reports.flatMap(({ values }) => NUTRIENT_KEYS.filter((key) => values?.[key] != null)).length,
    p95Ms: timings[Math.ceil(timings.length * 0.95) - 1],
    maxMs: timings.at(-1),
    verified: {
      photos: verified.length,
      complete: verified.filter(({ verifiedComplete }) => verifiedComplete).length,
      fields: Object.fromEntries(["correct", "wrong", "missing", "unverified", "blank"].map((status) => [status, fields.filter((field) => field === status).length])),
      wrongBases: verified.filter(({ assessment }) => assessment!.basis === "wrong").length,
    },
    reports,
  };
}

function checkGates(candidate: ReturnType<typeof summarize>, baseline: ReturnType<typeof summarize>) {
  const count = (report: ReturnType<typeof summarize>) => report.totals.find(({ partition, variant }) => partition === "holdout" && variant === "crop")!.correct;
  const additionalCorrect = count(candidate) - count(baseline);
  const regressions = candidate.details.flatMap(({ id, variant, regression }) => regression.map((issue) => `${id}-${variant}: ${issue}`));
  return { additionalCorrect, regressions, p95Ratio: candidate.p95Ms / baseline.p95Ms,
    passesAccuracyAndLatency: additionalCorrect >= 3 && regressions.length === 0 && candidate.p95Ms <= 1.25 * baseline.p95Ms
      && candidate.maxMs <= 15_000 && candidate.errors <= baseline.errors };
}

function auditEdits(inventory: readonly InventoryLabel[], runs: readonly EditRun[]) {
  const selected = inventory.filter(({ photo }) => runs.some(({ file }) => file === photo));
  if (selected.length === 0) throw new Error("No edited photos from the inventory");
  const originals = auditInventory(selected, runs.filter((run) => run.repeat === 0 && run.edit === undefined));
  const edited = runs.filter((run) => run.repeat === 1 && run.edit !== undefined);
  if (runs.length !== originals.photos + edited.length) throw new Error("Expected paired original and edited scans");
  const prepared = auditInventory(selected, edited.map((run) => ({ ...run, repeat: 0 })));
  const dimensionFailures = edited.flatMap(({ file, edit, prepared: actual }) => {
    const expected = nutritionPixelCrop(orientedNutritionSize(edit!, edit!.rotation), edit!.crop);
    return actual?.width === expected.width && actual.height === expected.height ? [] : [{ file, expected, actual }];
  });
  const transitions = originals.reports.flatMap((original, index) => {
    const after = prepared.reports[index]!;
    const beforeFields = original.assessment?.fields ?? [];
    return beforeFields.flatMap((from, field) => {
      const to = after.assessment!.fields[field];
      return from === to ? [] : [{ id: original.id, key: NUTRIENT_KEYS[field], from, to }];
    });
  });
  return { originals, prepared, dimensionFailures, transitions };
}

const [command, baselinePath, secondPath, paddlePath] = process.argv.slice(2);
if (baselinePath === undefined || (command !== "plan" && command !== "report" && command !== "replay" && command !== "audit-inventory" && command !== "audit-edits" && command !== "audit-paddle-inventory"
  && command !== "plan-located" && command !== "audit-located")) {
  throw new Error("Usage: node scripts/nutrition-ocr-benchmark.ts plan BASELINE OUTPUT | report BASELINE [CELLS] [PADDLE] | replay BASELINE | audit-inventory INVENTORY CAPTURE [--replay|--replay-paddle] | audit-edits INVENTORY CAPTURE [--replay|--replay-paddle] | audit-paddle-inventory INVENTORY CAPTURE [FAST_CAPTURE] | plan-located CAPTURE OUTPUT | audit-located INVENTORY CAPTURE CELLS");
}
if (command === "plan-located" || command === "audit-located") {
  if (secondPath === undefined) throw new Error("Missing capture or output path");
  const captured = readRuns<EditRun>(command === "plan-located" ? baselinePath : secondPath);
  const plans = await Promise.all(captured.map(async (run) => {
    const replayed = await replay(run, true);
    return { baseline: { ...replayed, elapsedMs: run.elapsedMs }, job: locatedCellJob(run, replayed.draft) };
  }));
  const jobs = plans.flatMap(({ job }) => job ?? []);
  if (command === "plan-located") writeFileSync(secondPath, JSON.stringify(jobs), "utf8");
  else {
    if (paddlePath === undefined) throw new Error("Missing cell capture path");
    const inventory = JSON.parse(readFileSync(baselinePath, "utf8")) as readonly InventoryLabel[];
    const extra = indexRuns(readRuns<CellRun>(paddlePath), jobs);
    const reread = plans.map(({ baseline, job }) => {
      const run = job ? extra(job) : undefined;
      if (!job || !run || !baseline.draft) return baseline;
      const draft = !run.error && run.elapsedMs <= job.budgetMs ? applyLocatedNumericCells(baseline.draft, job.cells, run.readings ?? []) : baseline.draft;
      return { ...baseline, draft, elapsedMs: baseline.elapsedMs + run.elapsedMs };
    });
    console.log(JSON.stringify(auditInventory(inventory, reread), null, 2));
  }
} else if (command === "audit-paddle-inventory") {
  if (secondPath === undefined) throw new Error("Missing Android capture path");
  const inventory = JSON.parse(readFileSync(baselinePath, "utf8")) as readonly InventoryLabel[];
  const captured = readRuns<PaddleRun>(secondPath);
  const lines = captured.map((run) => parsePaddleRun(run));
  const coordinates = captured.map((run) => parsePaddleRun(run, "coordinates"));
  const aligned = captured.map((run) => parsePaddleRun(run, "aligned"));
  const alignedPhotos = aligned.filter(({ angle }) => angle !== undefined).length;
  const fast = paddlePath === undefined ? undefined : readRuns<TesseractRun>(paddlePath);
  const consensus = fast === undefined ? undefined : await auditPaddleConsensus(inventory, fast, lines, coordinates);
  const alignedConsensus = fast === undefined || alignedPhotos === 0 ? undefined : await auditPaddleConsensus(inventory, fast, lines, coordinates, aligned);
  console.log(JSON.stringify({ lines: auditInventory(inventory, lines), coordinates: auditInventory(inventory, coordinates),
    aligned: alignedPhotos === 0 ? undefined : { ...auditInventory(inventory, aligned), alignedPhotos }, consensus, alignedConsensus }, null, 2));
} else if (command === "audit-inventory" || command === "audit-edits") {
  if (secondPath === undefined) throw new Error("Missing Android capture path");
  const inventory = JSON.parse(readFileSync(baselinePath, "utf8")) as readonly InventoryLabel[];
  const captured = readRuns<EditRun>(secondPath);
  const verified = paddlePath === "--replay" || paddlePath === "--replay-paddle" ? await Promise.all(captured.map(async (run) => ({
    edit: run.edit, prepared: run.prepared, passes: run.passes, ...await replay(run, paddlePath === "--replay-paddle"),
  }))) : captured;
  const report = command === "audit-edits" ? auditEdits(inventory, verified) : auditInventory(inventory, verified);
  console.log(JSON.stringify(report, null, 2));
} else {
  const baseline = readRuns<TesseractRun>(baselinePath);
  indexRuns(baseline, frames);
  if (command === "replay") {
    const runs = await Promise.all(baseline.map((run) => replay(run)));
    const before = summarize(baseline);
    const after = summarize(runs, baseline);
    console.log(JSON.stringify({ before: before.totals, after: after.totals, errors: after.errors,
      details: after.details.map(({ id, variant, result, regression }, index) => ({ id, variant, before: before.details[index]!.result, after: result, regression })) }, null, 2));
  } else {
    reportCandidates(command, baseline, secondPath, paddlePath);
  }
}

async function auditPaddleConsensus(inventory: readonly InventoryLabel[], fast: readonly TesseractRun[], lines: readonly Run[], ...coordinateVariants: (readonly Run[])[]) {
  const expected = inventory.map(({ photo }) => ({ file: photo, repeat: 0 }));
  const fastAt = indexRuns(fast, expected);
  const lineAt = indexRuns(lines, expected);
  const coordinateAt = coordinateVariants.map((variant) => indexRuns(variant, expected));
  const runs = await Promise.all(expected.map(async (frame) => {
    const previous = await replay(fastAt(frame)!);
    const coordinates = coordinateAt.flatMap((runAt) => runAt(frame)?.draft ?? []);
    const draft = mergePaddleDraft(previous.draft, lineAt(frame)?.draft, coordinates);
    return draft === previous.draft ? previous : { ...previous, error: undefined, draft };
  }));
  return { ...auditInventory(inventory, runs), p95Ms: undefined, maxMs: undefined };
}

function parsePaddleRun(run: PaddleRun, layout: PaddleLayout = "lines"): Run & { angle?: number } {
  if (run.document === undefined) return run;
  const started = performance.now();
  const document = readOcrDocument(run.document);
  const prepared = layout === "aligned" ? alignPaddleText(document) : { document };
  const draft = parseNutritionLabel(layout === "lines" ? document : { ...prepared.document, geometry: undefined });
  return { ...run, draft, angle: prepared.angle, elapsedMs: run.elapsedMs + performance.now() - started };
}

function reportCandidates(command: "plan" | "report", baseline: readonly TesseractRun[], secondPath?: string, paddlePath?: string) {
  const jobs = command === "plan" || secondPath !== undefined ? baseline.map(cellJob).filter((job) => job !== undefined) : [];
  if (command === "plan") {
    if (secondPath === undefined) throw new Error("Missing jobs output path");
    writeFileSync(secondPath, JSON.stringify(jobs), "utf8");
    return;
  }
  const cellsAt = secondPath === undefined ? undefined : indexRuns(readRuns<CellRun>(secondPath), jobs);
  const cells = cellsAt === undefined ? undefined : summarize(baseline.map((run) => {
    const extra = cellsAt(run);
    const job = jobs.find(({ file, repeat }) => run.file === file && run.repeat === repeat);
    if (extra === undefined || job === undefined || run.draft === undefined) return run;
    const started = performance.now();
    const draft = applyNumericCells(run.draft, job.cells, extra.elapsedMs <= job.budgetMs ? extra.readings ?? [] : []);
    return { ...run, draft, elapsedMs: run.elapsedMs + extra.elapsedMs + performance.now() - started, error: extra.error ?? run.error };
  }), baseline);
  const paddle = paddlePath === undefined ? undefined : summarize(readRuns<PaddleRun>(paddlePath).map((run) => parsePaddleRun(run)), baseline);
  const baseSummary = summarize(baseline);
  console.log(JSON.stringify({ baseline: baseSummary, cells, paddle, rereadJobs: secondPath === undefined ? undefined : jobs.length, gates: {
    cells: cells === undefined ? undefined : checkGates(cells, baseSummary),
    paddle: paddle === undefined ? undefined : checkGates(paddle, baseSummary),
  } }, null, 2));
}

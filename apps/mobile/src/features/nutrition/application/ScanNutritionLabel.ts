import { hasSingleServing, type NutritionOcrPort, type OcrDocument } from "../domain/NutritionLabel.ts";
import { parseNutritionLabel } from "../domain/ParseNutritionLabel.ts";
import { NUTRIENT_KEYS } from "../domain/FoodModel.ts";

/** Produces a draft only. This use case deliberately has no food/diary write dependency. */
export async function scanNutritionLabel(ocr: NutritionOcrPort, uri: string, signal: AbortSignal) {
  const started = Date.now();
  if (signal.aborted) throw new Error("OCR_CANCELLED");
  const document: OcrDocument = await ocr.recognize(uri, signal);
  if (signal.aborted) throw new Error("OCR_CANCELLED");
  const draft = parseNutritionLabel(document);
  const known = NUTRIENT_KEYS.filter((key) => draft.nutrients[key] !== null);
  const alternateBudget = Math.min(4_000, 15_000 - (Date.now() - started));
  if (known.length === NUTRIENT_KEYS.length || alternateBudget < 500) return { document, draft };

  // Evaluate the same crop as a single block. Prefer a fuller draft only when the passes agree.
  let alternateDocument: OcrDocument;
  try { alternateDocument = await ocr.recognize(uri, signal, { layout: "BLOCK", timeoutMs: alternateBudget }); }
  catch (error) {
    if (signal.aborted) throw new Error("OCR_CANCELLED", { cause: error });
    return { document, draft };
  }
  if (signal.aborted) throw new Error("OCR_CANCELLED");
  const alternate = parseNutritionLabel(alternateDocument);
  const sameServing = (draft.basis?.unit === "PORTION" || alternate.basis?.unit === "PORTION")
    && hasSingleServing(draft) && hasSingleServing(alternate);
  const sameBasis = draft.basis === null || sameServing
    || (draft.basis.unit === alternate.basis?.unit && draft.basis.amountX10 === alternate.basis.amountX10);
  if (alternate.basis !== null && sameBasis && known.every((key) => draft.nutrients[key] === alternate.nutrients[key])
    && NUTRIENT_KEYS.filter((key) => alternate.nutrients[key] !== null).length > known.length) {
    return { document: alternateDocument, draft: alternate };
  }
  return { document, draft };
}

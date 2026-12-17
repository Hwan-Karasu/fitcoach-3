import type { FoodBasis, NutrientKey, Nutrients } from "./FoodModel.ts";

export interface OcrToken {
  readonly text: string;
  /** Coordinates in the oriented, cropped image, normalized to 0..1. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly confidence: number;
}
export interface OcrDocument {
  readonly width: number;
  readonly height: number;
  readonly engine: string;
  /** Without a value the boxes are word-level, as in the original Tesseract adapter. */
  readonly geometry?: "LINE";
  readonly tokens: readonly OcrToken[];
}
export interface NutritionOcrPort {
  recognize(uri: string, signal: AbortSignal, options?: Readonly<{ layout: "BLOCK"; timeoutMs: number }>): Promise<OcrDocument>;
}
export interface LabelBasisCandidate {
  readonly id: string;
  readonly label: string;
  readonly basis: FoodBasis;
  readonly x: number;
  readonly confidence: number;
  readonly preparation?: "dry" | "prepared";
}
export interface NutritionLabelDraft {
  readonly basis: FoodBasis | null;
  readonly basisCandidates: readonly LabelBasisCandidate[];
  readonly selectedBasisId: string | null;
  readonly nutrients: Nutrients;
  readonly evidence: Readonly<Partial<Record<NutrientKey, string>>>;
  readonly warnings: readonly string[];
}

export function hasSingleServing(draft: NutritionLabelDraft) {
  return draft.basisCandidates.length === 1 && /:(?:portion|serving-size)$/u.test(draft.selectedBasisId ?? "");
}

export const MISSING_NUTRIENT_WARNINGS = {
  all: "Не удалось прочитать значения. Попробуйте снять ближе, без бликов, или заполните поля вручную.",
  some: "Не все значения распознаны. Пустые поля можно заполнить вручную в редакторе.",
} as const;

/** Treat native output as untrusted; never log its contents on failure. */
export function readOcrDocument(value: unknown): OcrDocument {
  if (value === null || typeof value !== "object") throw new Error("OCR_RESULT_INVALID");
  const doc = value as Partial<OcrDocument>;
  if (!Number.isInteger(doc.width) || !Number.isInteger(doc.height) || doc.width! <= 0 || doc.height! <= 0
    || typeof doc.engine !== "string" || (doc.geometry !== undefined && doc.geometry !== "LINE")
    || !Array.isArray(doc.tokens) || doc.tokens.length > 4096) throw new Error("OCR_RESULT_INVALID");
  for (const item of doc.tokens as unknown[]) {
    if (item === null || typeof item !== "object") throw new Error("OCR_RESULT_INVALID");
    const token = item as OcrToken;
    if (typeof token.text !== "string" || token.text.length > 4096
      || ![token.x, token.y, token.width, token.height, token.confidence].every(Number.isFinite)
      || token.x < 0 || token.y < 0 || token.width <= 0 || token.height <= 0
      || token.x + token.width > 1.01 || token.y + token.height > 1.01 || token.confidence < 0 || token.confidence > 1) throw new Error("OCR_RESULT_INVALID");
  }
  return doc as OcrDocument;
}

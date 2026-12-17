import type { OcrDocument, OcrToken } from "../src/features/nutrition/domain/NutritionLabel.ts";

type Point = readonly [number, number];
type Quad = readonly [Point, Point, Point, Point];
export type QuarterTurn = 90 | 270;

export function quarterTurnText(document: OcrDocument, rotation: QuarterTurn): OcrDocument {
  return {
    ...document, geometry: undefined, width: document.height, height: document.width,
    tokens: document.tokens.map(({ text, x, y, width, height, confidence }) => ({
      text, confidence, width: height, height: width,
      x: rotation === 90 ? Math.max(0, 1 - y - height) : y,
      y: rotation === 90 ? x : Math.max(0, 1 - x - width),
    })),
  };
}

export function hasVerticalText(document: OcrDocument): boolean {
  const labelled = document.tokens.filter(({ text, confidence }) => confidence >= 0.75 && text.replace(/\P{L}/gu, "").length >= 5);
  const vertical = labelled.filter(({ width, height }) => height * document.height >= 1.7 * width * document.width);
  return vertical.length >= 4 && vertical.length >= 0.65 * labelled.length;
}

function readQuad(token: OcrToken): Quad | undefined {
  const quad = (token as OcrToken & { readonly quad?: unknown }).quad;
  if (!Array.isArray(quad) || quad.length !== 4 || !quad.every((point: unknown) => (
    Array.isArray(point) && point.length === 2 && point.every((value: unknown) => typeof value === "number" && Number.isFinite(value))
  ))) return undefined;
  return quad as unknown as Quad;
}

function tilt(quad: Quad, width: number, height: number): number | undefined {
  const [topLeft, topRight, bottomRight, bottomLeft] = quad;
  const dx = (topRight[0] + bottomRight[0] - topLeft[0] - bottomLeft[0]) * width / 2;
  const dy = (topRight[1] + bottomRight[1] - topLeft[1] - bottomLeft[1]) * height / 2;
  const leftHeight = Math.hypot((topLeft[0] - bottomLeft[0]) * width, (topLeft[1] - bottomLeft[1]) * height);
  if (dx < 40 || dx < 2 * leftHeight) return undefined;
  return Math.atan2(dy, dx) * 180 / Math.PI;
}

function median(values: number[]): number {
  return values.sort((left, right) => left - right)[Math.floor(values.length / 2)]!;
}

export function alignPaddleText(document: OcrDocument): { document: OcrDocument; angle?: number } {
  const boxes = document.tokens.map((token) => ({ token, corners: readQuad(token) }));
  const { width, height } = document;
  const angles = boxes.flatMap(({ token, corners }) => {
    const angle = corners === undefined || token.confidence < 0.65 ? undefined : tilt(corners, width, height);
    return angle === undefined || Math.abs(angle) > 18 ? [] : [angle];
  });
  if (angles.length < 4) return { document };
  const angle = median(angles);
  const deviation = median(angles.map((value) => Math.abs(value - angle)));
  if (Math.abs(angle) < 1 || Math.abs(angle) > 15 || deviation > 3) return { document };

  // Remove the dominant tilt in the same coordinate space as the parser's row grouping.
  const slope = Math.tan(angle * Math.PI / 180) * width / height;
  const origin = Math.min(0, -slope);
  const verticalSpan = 1 + Math.abs(slope);
  const tokens = boxes.map(({ token, corners }) => {
    if (corners === undefined) return token;
    const projected = corners.map(([x, y]) => Math.min(1, Math.max(0, (y - x * slope - origin) / verticalSpan)));
    const top = Math.min(...projected);
    const bottom = Math.max(...projected);
    return bottom > top ? { ...token, y: top, height: bottom - top } : token;
  });
  return { document: { ...document, tokens }, angle };
}

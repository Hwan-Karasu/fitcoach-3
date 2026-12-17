export interface NutritionPhoto { readonly uri: string; readonly width: number; readonly height: number }
export interface NutritionCrop { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export type NutritionPhotoRotation = 0 | 90 | 180 | 270;
export const FULL_NUTRITION_CROP: NutritionCrop = { left: 0, top: 0, right: 1, bottom: 1 };

export function orientedNutritionSize(photo: Pick<NutritionPhoto, "width" | "height">, rotation: NutritionPhotoRotation) {
  const { width, height } = photo;
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

export function turnNutritionCrop(crop: NutritionCrop): NutritionCrop {
  return { left: 1 - crop.bottom, top: crop.left, right: 1 - crop.top, bottom: crop.right };
}

export function fitNutritionPhoto(photo: Pick<NutritionPhoto, "width" | "height">, width: number, height: number) {
  if (width <= 0 || height <= 0 || photo.width <= 0 || photo.height <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const scale = Math.min(width / photo.width, height / photo.height);
  return { x: (width - photo.width * scale) / 2, y: (height - photo.height * scale) / 2, width: photo.width * scale, height: photo.height * scale };
}

export function moveNutritionCrop(crop: NutritionCrop, corner: "start" | "end", dx: number, dy: number): NutritionCrop {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return crop;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  return corner === "start" ? { ...crop, left: clamp(crop.left + dx, 0, crop.right - 0.08), top: clamp(crop.top + dy, 0, crop.bottom - 0.08) }
    : { ...crop, right: clamp(crop.right + dx, crop.left + 0.08, 1), bottom: clamp(crop.bottom + dy, crop.top + 0.08, 1) };
}

export function nutritionPixelCrop(photo: Pick<NutritionPhoto, "width" | "height">, crop: NutritionCrop) {
  const { width, height } = photo;
  if (![width, height].every((value) => Number.isSafeInteger(value) && value > 0) || width * height > 100_000_000
    || !Object.values(crop).every(Number.isFinite) || crop.left < 0 || crop.top < 0 || crop.right > 1 || crop.bottom > 1
    || crop.left >= crop.right || crop.top >= crop.bottom) throw new Error("OCR_CROP_INVALID");
  const originX = Math.min(width - 1, Math.round(width * crop.left));
  const originY = Math.min(height - 1, Math.round(height * crop.top));
  return { originX, originY, width: Math.max(1, Math.round(width * crop.right) - originX), height: Math.max(1, Math.round(height * crop.bottom) - originY) };
}

export interface NutritionPhotoSession {
  /** Only a newly captured camera file may be adopted, never the user's gallery original. */
  adoptCameraPhoto(photo: NutritionPhoto): void;
  crop(photo: NutritionPhoto, crop: NutritionCrop, rotation?: NutritionPhotoRotation): Promise<NutritionPhoto>;
  dispose(): void;
}
export interface NutritionPhotoPort { createSession(): NutritionPhotoSession }

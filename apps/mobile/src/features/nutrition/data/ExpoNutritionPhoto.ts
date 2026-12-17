import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { nutritionPixelCrop, orientedNutritionSize, type NutritionPhoto, type NutritionPhotoPort, type NutritionPhotoSession } from "../domain/NutritionPhoto.ts";

/** Owns captured/cropped cache files for one open scanner; gallery originals are never adopted. */
export const expoNutritionPhoto: NutritionPhotoPort = {
  createSession(): NutritionPhotoSession {
    const owned = new Set<string>();
    let disposed = false;
    let preparing = 0;
    const remove = (uri: string) => { try { const file = new File(uri); if (file.exists) file.delete(); } catch { /* Cache may already be reclaimed. */ } };
    const clean = () => {
      if (!disposed || preparing !== 0) return;
      for (const uri of owned) remove(uri);
      owned.clear();
    };
    const adopt = (photo: NutritionPhoto) => {
      const cache = Paths.cache.uri.endsWith("/") ? Paths.cache.uri : `${Paths.cache.uri}/`;
      if (!photo.uri.startsWith(cache)) return;
      if (disposed) remove(photo.uri); else owned.add(photo.uri);
    };
    return {
      adoptCameraPhoto: adopt,
      async crop(photo, crop, rotation = 0) {
        if (disposed) throw new Error("OCR_CANCELLED");
        const size = orientedNutritionSize(photo, rotation);
        const pixels = nutritionPixelCrop(size, crop);
        const fullFrame = pixels.originX === 0 && pixels.originY === 0 && pixels.width === size.width && pixels.height === size.height;
        if (fullFrame && rotation === 0) return photo;
        const context = ImageManipulator.manipulate(photo.uri);
        preparing++;
        try {
          if (rotation !== 0) context.rotate(rotation);
          if (!fullFrame) context.crop(pixels);
          const image = await context.renderAsync();
          try {
            if (disposed) throw new Error("OCR_CANCELLED");
            const result = await image.saveAsync({ compress: 1, format: SaveFormat.JPEG });
            adopt(result);
            if (disposed) throw new Error("OCR_CANCELLED");
            return result;
          } finally { image.release(); }
        } finally { context.release(); preparing--; clean(); }
      },
      dispose() { disposed = true; clean(); },
    };
  },
};

import { requireOptionalNativeModule, uuid } from "expo-modules-core";
import { Directory, File, Paths } from "expo-file-system";
import { readOcrDocument, type NutritionOcrPort, type OcrDocument } from "../domain/NutritionLabel.ts";

interface NativeOcr {
  recognize(id: string, uri: string, layout: "SPARSE" | "BLOCK"): Promise<unknown>;
  cancel(id: string): void;
}
const activeImages = new Set<string>();

/** Native model initialization is lazy. Only the owned copy is deleted, after the native worker exits. */
export class ExpoNutritionLabelOcr implements NutritionOcrPort {
  async recognize(uri: string, signal: AbortSignal, options?: Readonly<{ layout: "BLOCK"; timeoutMs: number }>): Promise<OcrDocument> {
    if (signal.aborted) throw new Error("OCR_CANCELLED");
    const native = requireOptionalNativeModule<NativeOcr>("NutritionLabelOcr");
    if (native === null) throw new Error("OCR_UNAVAILABLE");
    const folder = new Directory(Paths.cache, "nutrition-label-scan");
    folder.create({ idempotent: true, intermediates: true });
    const id = uuid.v4();
    const extension = /\.(png|jpe?g|webp|heic)$/iu.exec(uri)?.[1] ?? "jpg";
    const image = new File(folder, `${id}.${extension}`);
    // Reclaim only this feature's UUID-named copies, including those left by process death.
    for (const orphan of folder.list()) {
      if (orphan instanceof File && /^[0-9a-f-]{36}\.(?:png|jpe?g|webp|heic)$/iu.test(orphan.name) && !activeImages.has(orphan.uri)) {
        try { orphan.delete(); } catch { /* Retry on the next scan. */ }
      }
    }
    activeImages.add(image.uri);
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => native.cancel(id);
    try {
      await new File(uri).copy(image, { overwrite: false });
      if (signal.aborted) throw new Error("OCR_CANCELLED");
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => { timedOut = true; cancel(); }, options?.timeoutMs ?? 15_000);
      const result = await native.recognize(id, image.uri, options?.layout ?? "SPARSE");
      if (signal.aborted) throw new Error("OCR_CANCELLED");
      if (timedOut) throw new Error("OCR_TIMEOUT");
      return readOcrDocument(result);
    } catch (error) {
      if (signal.aborted) throw new Error("OCR_CANCELLED", { cause: error });
      if (timedOut) throw new Error("OCR_TIMEOUT", { cause: error });
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      try { if (image.exists) image.delete(); } catch { /* Private cache may be reclaimed by the OS. */ }
      activeImages.delete(image.uri);
    }
  }
}

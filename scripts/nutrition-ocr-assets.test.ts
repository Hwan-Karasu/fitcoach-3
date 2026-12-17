import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

test("offline OCR release assets contain both pinned language models and their notices", () => {
  const root = resolve(import.meta.dirname, "../apps/mobile/modules/nutrition-label-ocr");
  const manifest = JSON.parse(readFileSync(resolve(root, "models-manifest.json"), "utf8")) as {
    models: { name: string; sha256: string }[];
  };
  assert.deepEqual(manifest.models.map((model) => model.name).sort(), ["eng.traineddata", "rus.traineddata"]);
  const gradle = readFileSync(resolve(root, "android/build.gradle"), "utf8");
  const native = readFileSync(resolve(root, "android/src/main/java/expo/modules/nutritionocr/NutritionLabelOcrModule.kt"), "utf8");
  for (const model of manifest.models) {
    const bytes = readFileSync(resolve(root, "android/src/main/assets/tessdata", model.name));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), model.sha256);
    const language = model.name.replace(".traineddata", "");
    assert.ok(gradle.includes(`${language}: '${model.sha256}'`), "Gradle pins the bundled Fast model");
    assert.ok(gradle.includes(`'OCR_${language.toUpperCase()}_SHA256', "\\"\${modelHashes.${language}}\\""`));
    assert.ok(native.includes(`"${language}" to BuildConfig.OCR_${language.toUpperCase()}_SHA256`), "native extraction uses the build-time digest");
  }
  for (const name of ["TESSERACT-APACHE-2.0.txt", "TESSDATA-APACHE-2.0.txt", "LEPTONICA.txt", "LIBPNG.txt", "LIBJPEG-README.txt", "NOTICE.txt"]) {
    assert.ok(readFileSync(resolve(root, "android/src/main/assets/ocr-licenses", name)).length > 500);
  }
  assert.match(readFileSync(resolve(root, "android/src/main/assets/ocr-licenses/LIBJPEG-README.txt"), "utf8"), /LEGAL ISSUES/u);
});

import "../src/app/bootstrap/nativeSplash.ts";
import { registerRootComponent } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { NativeModules, View, Text } from "react-native";
import { scanNutritionLabel } from "../src/features/nutrition/application/ScanNutritionLabel.ts";
import { ExpoNutritionLabelOcr } from "../src/features/nutrition/data/ExpoNutritionLabelOcr.ts";
import { expoNutritionPhoto } from "../src/features/nutrition/data/ExpoNutritionPhoto.ts";
import { NUTRIENT_KEYS } from "../src/features/nutrition/domain/FoodModel.ts";
import { readOcrDocument, type OcrDocument, type NutritionOcrPort } from "../src/features/nutrition/domain/NutritionLabel.ts";
import type { NutritionCrop, NutritionPhotoRotation } from "../src/features/nutrition/domain/NutritionPhoto.ts";
import { parsePaddleConsensus } from "./nutrition-ocr-consensus.ts";

interface Job {
  readonly file: string;
  readonly repeat: number;
  readonly paddle?: true;
  readonly edit?: Readonly<{ width: number; height: number; rotation: NutritionPhotoRotation; crop: NutritionCrop }>;
}

interface NativePaddle {
  recognize(uri: string, timeoutMs: number): Promise<string>;
}

async function runBenchmark(status: (message: string) => void) {
  const directory = new Directory(Paths.cache, "nutrition-bench");
  const jobs = JSON.parse(await new File(directory, "jobs.json").text()) as readonly Job[];
  const done = new File(directory, "done");
  if (done.exists) done.delete();
  const output = new File(directory, "results.jsonl");
  output.create({ overwrite: true });
  const writer = output.open();
  const adapter = new ExpoNutritionLabelOcr();
  const encoder = new TextEncoder();
  try {
    for (const [index, job] of jobs.entries()) {
      const uri = new File(directory, job.file).uri;
      const passes: { layout: string; elapsedMs: number; document?: OcrDocument; error?: string }[] = [];
      const ocr: NutritionOcrPort = {
        async recognize(image, signal, options) {
          const started = Date.now();
          const layout = options?.layout ?? "SPARSE";
          try {
            const document = await adapter.recognize(image, signal, options);
            passes.push({ layout, elapsedMs: Date.now() - started, document });
            return document;
          } catch (error) {
            passes.push({ layout, elapsedMs: Date.now() - started, error: String(error) });
            throw error;
          }
        },
      };
      const started = Date.now();
      const controller = new AbortController();
      let result: Awaited<ReturnType<typeof scanNutritionLabel>> | undefined;
      let error: string | undefined;
      const media = job.edit && expoNutritionPhoto.createSession();
      let prepared: { width: number; height: number; elapsedMs: number } | undefined;
      try {
        let input = uri;
        if (media && job.edit) {
          const { width, height, rotation, crop } = job.edit;
          const photo = await media.crop({ uri, width, height }, crop, rotation);
          prepared = { width: photo.width, height: photo.height, elapsedMs: Date.now() - started };
          input = photo.uri;
        }
        try { result = await scanNutritionLabel(ocr, input, controller.signal); }
        catch (failure) { error = String(failure); }
        if (job.paddle && NUTRIENT_KEYS.some((key) => result?.draft.nutrients[key] == null)) {
          const paddleStarted = Date.now();
          const budget = 15_000 - (paddleStarted - started);
          try {
            const paddle = NativeModules.NutritionBenchmarkPaddle as NativePaddle | undefined;
            if (paddle === undefined) throw new Error("PADDLE_UNAVAILABLE");
            if (budget < 500) throw new Error("PADDLE_BUDGET_EXHAUSTED");
            const document = readOcrDocument(JSON.parse(await paddle.recognize(input, budget)));
            if (Date.now() - started >= 15_000) throw new Error("PADDLE_TIMEOUT");
            const alternate = passes.find((pass) => pass.document && pass.document !== result?.document)?.document;
            const draft = parsePaddleConsensus(result?.draft, document, result?.document, alternate);
            passes.push({ layout: "PADDLE", elapsedMs: Date.now() - paddleStarted, document });
            if (draft !== undefined && draft !== result?.draft) {
              result = { document: result?.document ?? document, draft };
              error = undefined;
            }
          } catch (failure) {
            passes.push({ layout: "PADDLE", elapsedMs: Date.now() - paddleStarted, error: String(failure) });
          }
        }
      }
      catch (failure) { error = String(failure); }
      finally { media?.dispose(); }
      const elapsedMs = Date.now() - started;
      const selectedLayout = result && passes.find(({ document }) => document === result.document)?.layout;
      writer.writeBytes(encoder.encode(`${JSON.stringify({ ...job, elapsedMs, prepared, error, draft: result?.draft, selectedLayout, passes })}\n`));
      status(`${index + 1} / ${jobs.length}`);
    }
  } finally { writer.close(); }
  done.create();
}

function Benchmark() {
  const [status, setStatus] = useState("Loading OCR benchmark");
  useEffect(() => { void runBenchmark(setStatus).catch((error: unknown) => { setStatus(String(error)); }); }, []);
  return <View style={{ padding: 48 }}><Text>{status}</Text></View>;
}

registerRootComponent(Benchmark);

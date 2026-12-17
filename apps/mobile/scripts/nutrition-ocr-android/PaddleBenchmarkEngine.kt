package com.fitcoach.v3.ocrbench

import android.content.Context
import com.paddle.ocr.EngineConfig
import com.paddle.ocr.PaddleOCR
import com.paddle.ocr.PaddleOCRConfig
import com.paddle.ocr.util.OpenCVUtils
import expo.modules.nutritionocr.prepareNutritionOcrBitmap
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

internal suspend fun createPaddleBenchmarkEngine(context: Context, detectionSide: Int): PaddleOCR {
  check(OpenCVUtils.init(context)) { "OpenCV failed to initialize" }
  return PaddleOCR.create(context, PaddleOCRConfig(detLimitSideLen = detectionSide, detLimitType = "max"),
    EngineConfig(numThreads = 2), "paddle/det.onnx", "paddle/rec.onnx", "paddle/rec.yml")
}

internal suspend fun recognizePaddle(engine: PaddleOCR, image: File): JSONObject {
  val bitmap = prepareNutritionOcrBitmap(image)
  try {
    val recognized = engine.recognize(bitmap)
    val tokens = JSONArray()
    for (line in recognized.results) {
      val left = line.box.points.minOf { it.x }.toDouble().coerceIn(0.0, bitmap.width.toDouble())
      val right = line.box.points.maxOf { it.x }.toDouble().coerceIn(0.0, bitmap.width.toDouble())
      val top = line.box.points.minOf { it.y }.toDouble().coerceIn(0.0, bitmap.height.toDouble())
      val bottom = line.box.points.maxOf { it.y }.toDouble().coerceIn(0.0, bitmap.height.toDouble())
      if (line.text.isBlank() || right <= left || bottom <= top) continue
      val vertices = JSONArray()
      for (point in line.box.points) {
        vertices.put(JSONArray().put(point.x.toDouble() / bitmap.width).put(point.y.toDouble() / bitmap.height))
      }
      tokens.put(JSONObject().put("text", line.text).put("confidence", line.confidence.toDouble().coerceIn(0.0, 1.0))
        .put("x", left / bitmap.width).put("y", top / bitmap.height)
        .put("width", (right - left) / bitmap.width).put("height", (bottom - top) / bitmap.height)
        .put("quad", vertices))
    }
    return JSONObject().put("width", bitmap.width).put("height", bitmap.height)
      .put("engine", "paddle-pp-ocrv5-mobile-eslav-onnx").put("geometry", "LINE").put("tokens", tokens)
  } finally { bitmap.recycle() }
}

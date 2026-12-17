package com.fitcoach.v3.ocrbench

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.widget.TextView
import com.googlecode.tesseract.android.TessBaseAPI
import com.paddle.ocr.PaddleOCR
import expo.modules.nutritionocr.prepareNutritionOcrBitmap
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject

/** This Activity only exists in the isolated, emulator-only benchmark APK. */
class NativeOcrBenchmarkActivity : Activity() {
  private val thread = Executors.newSingleThreadExecutor()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val status = TextView(this)
    setContentView(status)
    val mode = if (intent.getStringExtra("candidate") == "cells") "cells" else "paddle"
    val detectionSide = intent.getIntExtra("det_limit", 1600)
    val folder = File(cacheDir, "nutrition-bench")
    thread.execute {
      try {
        runBlocking { runCandidate(folder, mode, detectionSide) { message -> runOnUiThread { status.text = message } } }
      } catch (error: Throwable) {
        File(folder, "$mode-error.txt").writeText(error.stackTraceToString())
        runOnUiThread { status.text = error.toString() }
      }
    }
  }

  override fun onDestroy() {
    thread.shutdownNow()
    super.onDestroy()
  }

  private suspend fun runCandidate(folder: File, mode: String, detectionSide: Int, status: (String) -> Unit) {
    require(detectionSide == 1600 || detectionSide == 2304) { "Unsupported detector size for this comparison" }
    for (suffix in listOf("done", "error.txt", "first-error.txt")) File(folder, "$mode-$suffix").delete()
    val jobs = JSONArray(File(folder, if (mode == "paddle") "jobs.json" else "cells-jobs.json").readText())
    val timer = Executors.newSingleThreadScheduledExecutor()
    var paddle: PaddleOCR? = null
    try {
      File(folder, "$mode-results.jsonl").bufferedWriter().use { output ->
        for (index in 0 until jobs.length()) {
          val job = jobs.getJSONObject(index)
          val file = job.getString("file")
          val image = File(folder, file)
          val result = JSONObject().put("file", file).put("repeat", job.getInt("repeat"))
          val started = SystemClock.elapsedRealtime()
          try {
            if (mode == "paddle") {
              val engine = paddle ?: createPaddleBenchmarkEngine(applicationContext, detectionSide).also { paddle = it }
              result.put("detectionSide", detectionSide).put("document", recognizePaddle(engine, image))
            } else {
              result.put("readings", rereadCells(image, job, started, timer))
            }
          } catch (error: Exception) {
            result.put("error", error.toString())
            if (index == 0) File(folder, "$mode-first-error.txt").writeText(error.stackTraceToString())
          }
          result.put("elapsedMs", SystemClock.elapsedRealtime() - started)
          output.appendLine(result.toString())
          output.flush()
          status("$mode ${index + 1} / ${jobs.length()}")
        }
      }
      File(folder, "$mode-done").writeText(jobs.length().toString())
    } finally {
      paddle?.release()
      timer.shutdownNow()
    }
  }

  private fun rereadCells(image: File, job: JSONObject, started: Long, timer: java.util.concurrent.ScheduledExecutorService): JSONArray {
    val deadline = started + job.getLong("budgetMs").coerceIn(0, 4000)
    val model = File(noBackupFilesDir, "nutrition-ocr-fast-4.1.0")
    val modelDirectory = File(model, "tessdata").apply { mkdirs() }
    for (language in listOf("rus", "eng")) {
      val name = "$language.traineddata"
      val target = File(modelDirectory, name)
      if (!target.isFile) assets.open("tessdata/$name").use { source -> target.outputStream().use { source.copyTo(it) } }
    }
    val bitmap = prepareNutritionOcrBitmap(image)
    val api = TessBaseAPI()
    val readings = JSONArray()
    try {
      check(bitmap.width == job.getInt("width") && bitmap.height == job.getInt("height"))
      check(api.init(model.path, "rus+eng", TessBaseAPI.OEM_LSTM_ONLY))
      api.setPageSegMode(TessBaseAPI.PageSegMode.PSM_SINGLE_LINE)
      api.setVariable("user_defined_dpi", "300")
      api.setImage(bitmap)
      val cells = job.getJSONArray("cells")
      for (index in 0 until cells.length()) {
        val cell = cells.getJSONObject(index)
        val left = kotlin.math.ceil(cell.getDouble("left") * bitmap.width).toInt()
        val top = kotlin.math.ceil(cell.getDouble("top") * bitmap.height).toInt()
        val right = kotlin.math.floor(cell.getDouble("right") * bitmap.width).toInt()
        val bottom = kotlin.math.floor(cell.getDouble("bottom") * bitmap.height).toInt()
        if (right <= left || bottom <= top) continue
        fun read(whitelist: String, rectangle: Rect): Pair<String, Double> {
          val remaining = deadline - SystemClock.elapsedRealtime()
          if (remaining <= 0) return "" to 0.0
          api.setVariable("tessedit_char_whitelist", whitelist)
          api.setRectangle(rectangle.left, rectangle.top, rectangle.width(), rectangle.height())
          val latch = Any()
          var finished = false
          val timeout = timer.schedule({ synchronized(latch) { if (!finished) api.stop() } }, remaining, TimeUnit.MILLISECONDS)
          try {
            api.getHOCRText(0)
            if (SystemClock.elapsedRealtime() >= deadline) return "" to 0.0
            val iterator = api.resultIterator ?: return "" to 0.0
            try {
              iterator.begin()
              val level = TessBaseAPI.PageIteratorLevel.RIL_TEXTLINE
              val text = iterator.getUTF8Text(level)?.trim().orEmpty()
              return text to (iterator.confidence(level) / 100.0).coerceIn(0.0, 1.0)
            } finally { iterator.delete() }
          } finally {
            synchronized(latch) { finished = true }
            timeout.cancel(false)
          }
        }
        fun readVariant(rectangle: Rect, variant: String) {
          val unrestricted = read("", rectangle)
          val constrained = read("0123456789.,<>≤≥−-+~/%гgккалkcalкджjмmg", rectangle)
          readings.put(JSONObject().put("key", cell.getString("key")).put("variant", variant).put("unrestricted", unrestricted.first)
            .put("constrained", constrained.first).put("confidence", minOf(unrestricted.second, constrained.second)))
        }
        val rectangle = Rect(left, top, right, bottom)
        val rotation = cell.optInt("rotation", 0)
        check(rotation == 0 || rotation == 90 || rotation == 270)
        val turned = if (rotation == 0) null else Bitmap.createBitmap(bitmap, left, top, rectangle.width(), rectangle.height(),
          Matrix().apply { postRotate(rotation.toFloat()) }, true)
        try {
          val source = turned ?: bitmap
          val sourceRect = if (turned == null) rectangle else Rect(0, 0, source.width, source.height)
          if (turned != null) api.setImage(turned)
          readVariant(sourceRect, "rectangle")
          fun readPrepared(prepared: Bitmap, variant: String) {
            try {
              api.setImage(prepared)
              readVariant(Rect(0, 0, prepared.width, prepared.height), variant)
            } finally {
              try { api.setImage(source) } finally { prepared.recycle() }
            }
          }
          if (job.optBoolean("paddedDigits") && SystemClock.elapsedRealtime() < deadline) {
            readPrepared(padNumericCell(source, sourceRect, turned != null), "padded")
          }
          if (job.optBoolean("isolatedDigits") && SystemClock.elapsedRealtime() < deadline) {
            isolateNumericInk(source, sourceRect)?.let { readPrepared(it, "isolated") }
          }
        } finally {
          try {
            if (turned != null) api.setImage(bitmap)
          } finally {
            turned?.recycle()
          }
        }
      }
      return readings
    } finally {
      api.recycle()
      bitmap.recycle()
    }
  }

  /** Isolate and enlarge small digits without changing the crop used to identify the row. */
  private fun padNumericCell(bitmap: Bitmap, crop: Rect, normalizeContrast: Boolean): Bitmap {
    val zoom = (72.0 / crop.height()).coerceIn(1.0, 3.0)
    val margin = 16
    val width = (crop.width() * zoom).toInt()
    val height = (crop.height() * zoom).toInt()
    val background = listOf(bitmap.getPixel(crop.left, crop.top), bitmap.getPixel(crop.right - 1, crop.top),
      bitmap.getPixel(crop.left, crop.bottom - 1), bitmap.getPixel(crop.right - 1, crop.bottom - 1))
      .sortedBy { (it shr 16 and 255) + (it shr 8 and 255) + (it and 255) }[2]
    return Bitmap.createBitmap(width + margin * 2, height + margin * 2, Bitmap.Config.ARGB_8888).also {
      Canvas(it).apply {
        drawColor(background)
        drawBitmap(bitmap, crop, Rect(margin, margin, margin + width, margin + height), Paint(Paint.FILTER_BITMAP_FLAG))
      }
      if (normalizeContrast) normalizeCellContrast(it, background)
    }
  }

  private fun normalizeCellContrast(bitmap: Bitmap, background: Int) {
    fun luminance(color: Int): Int = ((color shr 16 and 255) * 299 + (color shr 8 and 255) * 587 + (color and 255) * 114) / 1000
    val count = bitmap.width * bitmap.height
    val pixels = IntArray(count)
    bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
    val histogram = IntArray(256)
    for (i in pixels.indices) {
      pixels[i] = luminance(pixels[i])
      histogram[pixels[i]]++
    }
    fun percentile(rank: Int): Int {
      var seen = 0
      for (j in histogram.indices) {
        seen += histogram[j]
        if (seen > rank) return j
      }
      return 255
    }
    val low = percentile(count / 20)
    val high = percentile(count * 19 / 20)
    if (high - low < 20) return
    val invert = luminance(background) <= (low + high) / 2
    for (i in pixels.indices) {
      val stretched = ((pixels[i] - low) * 255 / (high - low)).coerceIn(0, 255)
      val gray = if (invert) 255 - stretched else stretched
      pixels[i] = -0x1000000 or (gray shl 16) or (gray shl 8) or gray
    }
    bitmap.setPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
  }

  /** Isolate digit ink from table rules and fragments at the edges of a known number cell. */
  private fun isolateNumericInk(bitmap: Bitmap, crop: Rect): Bitmap? {
    val width = crop.width()
    val height = crop.height()
    val count = width * height
    if (width < 12 || height < 12 || count > 250_000) return null
    val pixels = IntArray(count)
    bitmap.getPixels(pixels, 0, width, crop.left, crop.top, width, height)
    val histogram = IntArray(256)
    for (i in pixels.indices) {
      val color = pixels[i]
      val luminance = ((color shr 16 and 255) * 299 + (color shr 8 and 255) * 587 + (color and 255) * 114) / 1000
      pixels[i] = luminance
      histogram[luminance]++
    }
    fun percentile(rank: Int): Int {
      var seen = 0
      for (value in histogram.indices) {
        seen += histogram[value]
        if (seen > rank) return value
      }
      return 255
    }
    val low = percentile(count * 15 / 100)
    val high = percentile(count * 95 / 100)
    if (high - low < 20) return null
    val threshold = (low + high) / 2
    val background = listOf(pixels[0], pixels[width - 1], pixels[count - width], pixels[count - 1]).sorted()[2]
    val brightInk = background <= threshold
    val unseen = BooleanArray(count) { (pixels[it] > threshold) == brightInk }
    val component = IntArray(count)
    pixels.fill(-1)
    var hasDigit = false
    var ink = 0
    for (start in unseen.indices) {
      if (!unseen[start]) continue
      unseen[start] = false
      component[0] = start
      var head = 0
      var length = 1
      var left = start % width
      var right = left
      var top = start / width
      var bottom = top
      while (head < length) {
        val index = component[head++]
        val x = index % width
        val y = index / width
        left = minOf(left, x)
        right = maxOf(right, x)
        top = minOf(top, y)
        bottom = maxOf(bottom, y)
        for (dy in maxOf(0, y - 1)..minOf(height - 1, y + 1)) {
          for (dx in maxOf(0, x - 1)..minOf(width - 1, x + 1)) {
            val next = dy * width + dx
            if (!unseen[next]) continue
            unseen[next] = false
            component[length++] = next
          }
        }
      }
      val spanWidth = right - left + 1
      val spanHeight = bottom - top + 1
      val rule = spanWidth >= width * 0.7 && spanHeight <= height * 0.20
      val edge = (bottom <= height * 0.25 || top >= height * 0.80 || left >= width * 0.93) && spanHeight < height * 0.28
      if (rule || edge || length <= 5) continue
      ink += length
      hasDigit = hasDigit || spanHeight >= height * 0.22
      for (i in 0 until length) pixels[component[i]] = -0x1000000
    }
    if (!hasDigit || ink > count * 0.45) return null
    val mask = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
    try {
      val margin = 24
      return Bitmap.createBitmap(width * 2 + 2 * margin, height * 2 + 2 * margin, Bitmap.Config.ARGB_8888).also {
        Canvas(it).apply {
          drawColor(-1)
          drawBitmap(mask, null, Rect(margin, margin, margin + 2 * width, margin + 2 * height), Paint(Paint.FILTER_BITMAP_FLAG))
        }
      }
    } finally {
      mask.recycle()
    }
  }
}

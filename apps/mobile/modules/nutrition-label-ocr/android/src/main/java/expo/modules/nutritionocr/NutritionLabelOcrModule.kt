package expo.modules.nutritionocr

import android.graphics.Bitmap
import android.net.Uri
import com.googlecode.leptonica.android.Pix
import com.googlecode.leptonica.android.ReadFile
import com.googlecode.leptonica.android.Skew
import com.googlecode.tesseract.android.TessBaseAPI
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal class OcrFailure(code: String) : CodedException(code, code, null)

/** Single-image, offline-only OCR. No networking, persistent user media, or raw-text logging. */
class NutritionLabelOcrModule : Module() {
  private val busy = AtomicBoolean(false)
  private val stateLock = Any()
  private val cancelled = ConcurrentHashMap.newKeySet<String>()
  private var activeId: String? = null
  private var activeApi: TessBaseAPI? = null

  override fun definition() = ModuleDefinition {
    Name("NutritionLabelOcr")

    Function("cancel") { id: String ->
      synchronized(stateLock) {
        if (cancelled.size < 64) cancelled.add(id)
        if (activeId == id) activeApi?.stop()
      }
    }

    AsyncFunction("recognize") Coroutine { id: String, uri: String, layout: String? ->
      withContext(Dispatchers.Default) { recognize(id, uri, layout == "BLOCK") }
    }

    OnDestroy {
      synchronized(stateLock) {
        activeId?.let { cancelled.add(it) }
        activeApi?.stop()
      }
    }
  }

  private fun checkCancelled(id: String) {
    if (cancelled.contains(id)) throw OcrFailure("OCR_CANCELLED")
  }

  private fun recognize(id: String, uri: String, blockLayout: Boolean): Map<String, Any> {
    if (!busy.compareAndSet(false, true)) throw OcrFailure("OCR_BUSY")
    var bitmap: Bitmap? = null
    var preparedPix: Pix? = null
    var api: TessBaseAPI? = null
    try {
      synchronized(stateLock) { activeId = id }
      checkCancelled(id)
      val context = appContext.reactContext ?: throw OcrFailure("OCR_UNAVAILABLE")
      val parsed = Uri.parse(uri)
      if (parsed.scheme != "file") throw OcrFailure("OCR_IMAGE_INVALID")
      val image = File(parsed.path ?: throw OcrFailure("OCR_IMAGE_INVALID")).canonicalFile
      val cache = context.cacheDir.canonicalFile.path + File.separator
      if (!image.path.startsWith(cache) || !image.isFile) throw OcrFailure("OCR_IMAGE_INVALID")

      val dataRoot = File(context.noBackupFilesDir, "nutrition-ocr-${BuildConfig.OCR_MODEL}")
      val modelDir = File(dataRoot, "tessdata")
      if (!modelDir.isDirectory && !modelDir.mkdirs()) throw OcrFailure("OCR_MODEL_UNAVAILABLE")
      val hashes = mapOf("rus" to BuildConfig.OCR_RUS_SHA256, "eng" to BuildConfig.OCR_ENG_SHA256)
      for ((language, expected) in hashes) {
        checkCancelled(id)
        val target = File(modelDir, "$language.traineddata")
        if (!target.isFile || sha256(target) != expected) {
          val temporary = File(modelDir, "$language.partial")
          try {
            context.assets.open("tessdata/$language.traineddata").use { source ->
              temporary.outputStream().use { source.copyTo(it) }
            }
            if (sha256(temporary) != expected) throw OcrFailure("OCR_MODEL_UNAVAILABLE")
            if (target.exists() && !target.delete()) throw OcrFailure("OCR_MODEL_UNAVAILABLE")
            if (!temporary.renameTo(target)) throw OcrFailure("OCR_MODEL_UNAVAILABLE")
          } finally { temporary.delete() }
        }
      }

      bitmap = prepareNutritionOcrBitmap(image)
      checkCancelled(id)
      api = TessBaseAPI()
      if (!api.init(dataRoot.path, BuildConfig.OCR_LANGUAGES, TessBaseAPI.OEM_LSTM_ONLY)) throw OcrFailure("OCR_MODEL_UNAVAILABLE")
      synchronized(stateLock) { activeApi = api }
      checkCancelled(id)
      // Labels contain isolated capsules, horizontal cells and prose, rather than a document page.
      val pageMode = if (blockLayout) TessBaseAPI.PageSegMode.PSM_SINGLE_BLOCK else TessBaseAPI.PageSegMode.PSM_SPARSE_TEXT
      api.setPageSegMode(pageMode)
      api.setVariable("user_defined_dpi", "300")
      if (BuildConfig.OCR_BENCH_DESKEW_SAUVOLA) {
        val input = ReadFile.readBitmap(bitmap) ?: throw OcrFailure("OCR_IMAGE_INVALID")
        val rotated = try {
          Skew.deskew(input, 4, 12.0f, 1.0f, 2, 0, FloatArray(2))
        } finally { input.recycle() }
        preparedPix = rotated
        api.setVariable("thresholding_method", "2")
        api.setImage(rotated)
      } else api.setImage(bitmap)
      checkCancelled(id)
      val width = preparedPix?.width ?: bitmap.width
      val height = preparedPix?.height ?: bitmap.height
      // getUTF8Text starts an uninterruptible recognition; hOCR is the interruptible entry point.
      api.getHOCRText(0)
      checkCancelled(id)
      val words = mutableListOf<Map<String, Any>>()
      val iterator = api.resultIterator
      if (iterator != null) {
        try {
          iterator.begin()
          val level = TessBaseAPI.PageIteratorLevel.RIL_WORD
          do {
            checkCancelled(id)
            val text = iterator.getUTF8Text(level)?.trim().orEmpty()
            val box = iterator.getBoundingBox(level)
            if (text.isNotEmpty() && box != null && box.size == 4) {
              if (words.size >= 4096) throw OcrFailure("OCR_IMAGE_TOO_COMPLEX")
              words.add(mapOf(
                "text" to text, "confidence" to iterator.confidence(level).toDouble() / 100.0,
                "x" to box[0].toDouble() / width,
                "y" to box[1].toDouble() / height,
                "width" to (box[2] - box[0]).toDouble() / width,
                "height" to (box[3] - box[1]).toDouble() / height
              ))
            }
          } while (iterator.next(level))
        } finally { iterator.delete() }
      }
      val preparation = if (BuildConfig.OCR_BENCH_DESKEW_SAUVOLA) "-deskew-sauvola" else ""
      return mapOf("width" to width, "height" to height,
        "engine" to "tesseract-${api.version}-${BuildConfig.OCR_MODEL}-${BuildConfig.OCR_LANGUAGES}$preparation", "tokens" to words)
    } catch (error: OutOfMemoryError) {
      throw OcrFailure("OCR_MEMORY_LIMIT")
    } finally {
      synchronized(stateLock) { activeApi = null; activeId = null }
      api?.recycle()
      preparedPix?.recycle()
      bitmap?.recycle()
      cancelled.remove(id)
      busy.set(false)
    }
  }

  private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { stream ->
      val buffer = ByteArray(65536)
      while (true) {
        val size = stream.read(buffer)
        if (size < 0) break
        digest.update(buffer, 0, size)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
  }
}

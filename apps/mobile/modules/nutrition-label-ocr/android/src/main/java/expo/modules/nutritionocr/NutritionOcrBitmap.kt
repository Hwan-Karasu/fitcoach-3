package expo.modules.nutritionocr

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import java.io.File

/** Uses the same prepared pixels and normalized coordinate space for every OCR pass. */
fun prepareNutritionOcrBitmap(image: File): Bitmap {
  var bitmap: Bitmap? = null
  try {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(image.path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || bounds.outWidth.toLong() * bounds.outHeight > 100_000_000L) {
      throw OcrFailure("OCR_IMAGE_INVALID")
    }
    var sample = 1
    // A narrow label can have tiny print despite a large width. Keep its pixels within a bounded area.
    val longestSide = if (maxOf(bounds.outWidth, bounds.outHeight).toDouble() / minOf(bounds.outWidth, bounds.outHeight) >= 3) 4096 else 3072
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > longestSide ||
      (bounds.outWidth.toLong() / sample) * (bounds.outHeight / sample) > 4_000_000L) sample *= 2
    bitmap = BitmapFactory.decodeFile(image.path, BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }) ?: throw OcrFailure("OCR_IMAGE_INVALID")
    val exif = ExifInterface(image.path)
    if (exif.rotationDegrees != 0 || exif.isFlipped) {
      val matrix = Matrix().apply {
        if (exif.isFlipped) postScale(-1f, 1f)
        postRotate(exif.rotationDegrees.toFloat())
      }
      val oriented = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
      if (oriented !== bitmap) bitmap.recycle()
      bitmap = oriented
    }
    if (maxOf(bitmap.width, bitmap.height) < 1600) {
      val scale = minOf(2.0, kotlin.math.sqrt(4_000_000.0 / (bitmap.width.toDouble() * bitmap.height)))
      if (scale > 1) {
        val enlarged = Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt(), (bitmap.height * scale).toInt(), true)
        if (enlarged !== bitmap) bitmap.recycle()
        bitmap = enlarged
      }
    }
    // Give tightly cropped characters a margin; this does not change the label contents.
    val bordered = Bitmap.createBitmap(bitmap.width + 48, bitmap.height + 48, Bitmap.Config.ARGB_8888)
    Canvas(bordered).apply { drawColor(Color.WHITE); drawBitmap(bitmap, 24f, 24f, null) }
    bitmap.recycle()
    bitmap = bordered
    return bitmap
  } catch (error: Throwable) {
    bitmap?.recycle()
    throw error
  }
}

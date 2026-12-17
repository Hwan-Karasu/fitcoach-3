package com.fitcoach.v3.ocrbench

import android.os.SystemClock
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.paddle.ocr.PaddleOCR
import java.io.File
import java.net.URI
import java.util.concurrent.Executors
import kotlinx.coroutines.runBlocking

class PaddleBenchmarkPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(PaddleBenchmarkModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

internal class PaddleBenchmarkModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val application = context.applicationContext
  private val worker = Executors.newSingleThreadExecutor()
  private var engine: PaddleOCR? = null

  override fun getName() = "NutritionBenchmarkPaddle"

  @ReactMethod
  @Synchronized
  fun recognize(uri: String, timeoutMs: Double, promise: Promise) {
    if (worker.isShutdown) {
      promise.reject("PADDLE_UNAVAILABLE", "Benchmark worker is closed")
      return
    }
    val deadline = SystemClock.elapsedRealtime() + timeoutMs.toLong().coerceIn(0, 15_000)
    worker.execute {
      try {
        val image = File(URI(uri)).canonicalFile
        require(image.toPath().startsWith(application.cacheDir.canonicalFile.toPath()) && image.isFile)
        if (SystemClock.elapsedRealtime() >= deadline) {
          promise.reject("PADDLE_TIMEOUT", "Benchmark deadline reached")
          return@execute
        }
        val result = runBlocking {
          val model = engine ?: createPaddleBenchmarkEngine(application, 1600).also { engine = it }
          recognizePaddle(model, image)
        }
        if (SystemClock.elapsedRealtime() >= deadline) promise.reject("PADDLE_TIMEOUT", "Benchmark deadline reached")
        else promise.resolve(result.toString())
      } catch (_: Exception) {
        promise.reject("PADDLE_FAILED", "Benchmark recognition failed")
      } catch (_: LinkageError) {
        promise.reject("PADDLE_UNAVAILABLE", "Benchmark native library failed to load")
      }
    }
  }

  @Synchronized
  override fun invalidate() {
    if (!worker.isShutdown) {
      worker.execute { runBlocking { engine?.release() } }
      worker.shutdown()
    }
    super.invalidate()
  }
}

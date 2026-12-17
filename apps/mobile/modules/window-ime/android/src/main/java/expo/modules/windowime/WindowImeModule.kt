package expo.modules.windowime

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.core.content.pm.PackageInfoCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class WindowImeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WindowIme")
    View(WindowImeView::class) { Events("onImeChange") }
    AsyncFunction("captureLayout") {
      val activity = requireNotNull(appContext.currentActivity)
      val root = activity.window.decorView
      val insets = ViewCompat.getRootWindowInsets(root)
      val ime = WindowInsetsCompat.Type.ime()
      val views = mutableMapOf<String, Map<String, Any>>()
      fun measure(view: View): Map<String, Any> {
        val location = IntArray(2)
        view.getLocationInWindow(location)
        return mapOf("x" to location[0], "y" to location[1], "width" to view.width, "height" to view.height, "shown" to view.isShown)
      }
      fun visit(view: View) {
        val tag = view.tag as? String
        if (tag == "unified-bottom-panel" || tag == "rest-panel-area") views[tag] = measure(view)
        if (view is ViewGroup) for (index in 0 until view.childCount) visit(view.getChildAt(index))
      }
      visit(root)
      @Suppress("DEPRECATION")
      val info = activity.packageManager.getPackageInfo(activity.packageName, 0)
      mapOf("build" to PackageInfoCompat.getLongVersionCode(info), "window" to measure(root), "focused" to root.hasWindowFocus(),
        "navigationHeightPx" to insets?.getInsets(WindowInsetsCompat.Type.navigationBars())?.bottom,
        "imeVisible" to insets?.isVisible(ime), "imeHeightPx" to insets?.getInsets(ime)?.bottom, "views" to views)
    }.runOnQueue(Queues.MAIN)
  }
}

// The marker stays at the bottom of the unpadded container, including when Android
// has already resized the activity. It never installs a listener on the decor view.
class WindowImeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onImeChange by EventDispatcher<Map<String, Any>>()
  private val location = IntArray(2)
  private var lastHeight = -1
  private var lastSpaceBelow = -1
  private var lastVisible = false
  private val globalLayout = ViewTreeObserver.OnGlobalLayoutListener { sample() }

  init {
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      sample()
      insets
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    lastHeight = -1
    viewTreeObserver.addOnGlobalLayoutListener(globalLayout)
    ViewCompat.requestApplyInsets(this)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnGlobalLayoutListener(globalLayout)
    super.onDetachedFromWindow()
  }

  override fun onWindowFocusChanged(focused: Boolean) {
    super.onWindowFocusChanged(focused)
    if (focused) {
      ViewCompat.requestApplyInsets(this)
      post { sample() }
    }
  }

  private fun sample() {
    if (!isAttachedToWindow || height == 0) return
    val insets = ViewCompat.getRootWindowInsets(this) ?: return
    val ime = WindowInsetsCompat.Type.ime()
    val visible = insets.isVisible(ime)
    getLocationInWindow(location)
    val keyboardHeight = insets.getInsets(ime).bottom
    val spaceBelow = rootView.height - location[1] - height
    if (keyboardHeight == lastHeight && spaceBelow == lastSpaceBelow && visible == lastVisible) return
    lastHeight = keyboardHeight
    lastSpaceBelow = spaceBelow
    lastVisible = visible
    val density = resources.displayMetrics.density
    onImeChange(mapOf("visible" to visible, "keyboardHeight" to keyboardHeight / density, "spaceBelow" to spaceBelow / density))
  }
}

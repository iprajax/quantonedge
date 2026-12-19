package com.quantonedge.app.ai

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import com.google.gson.Gson

/**
 * D3.js chart rendered from the app's own assets (assets/viz). Fully offline:
 * network loads are blocked and any non-asset request is refused, so a chart can
 * never fetch or send anything. Transparent so it sits inside native cards.
 */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class VizView(ctx: Context, type: String, data: Any, heightDp: Int) : WebView(ctx) {

    init {
        setBackgroundColor(Color.TRANSPARENT)
        isVerticalScrollBarEnabled = false; isHorizontalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        settings.apply {
            javaScriptEnabled = true
            blockNetworkLoads = true          // no http(s) at all
            blockNetworkImage = true
            allowFileAccess = false           // assets only (file:///android_asset is still allowed)
            allowContentAccess = false
            domStorageEnabled = false
            setGeolocationEnabled(false)
        }
        val spec = GSON.toJson(mapOf("type" to type, "height" to heightDp, "data" to data, "theme" to if (com.quantonedge.app.Pal.isLight) "light" else "dark"))
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? =
                if (req.url.toString().startsWith("file:///android_asset/viz/")) null
                else WebResourceResponse("text/plain", "utf-8", null)          // refuse everything else
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                // every navigation is refused; a tapped stock label in a chart asks for kp://ticker/SYMBOL — open its wheel
                val u = req.url
                if (u.scheme == "kp" && u.host == "ticker") u.lastPathSegment?.uppercase()?.takeIf { Tickers.isKnown(it) }?.let { sym -> view.post { Tickers.onTap?.invoke(sym) } }
                return true
            }
            override fun onPageFinished(view: WebView, url: String) { view.evaluateJavascript("render($spec)", null) }
        }
        loadUrl("file:///android_asset/viz/viz.html")
    }

    companion object {
        private val GSON = Gson()

        /** Releases every chart renderer inside [root] before views are removed or the host screen closes. */
        fun destroyIn(root: View) {
            if (root is VizSlot) { root.release(); return }
            if (root is VizView) {
                runCatching { root.stopLoading(); root.loadUrl("about:blank"); root.removeAllViews(); root.destroy() }
                return
            }
            if (root is ViewGroup) {
                for (i in 0 until root.childCount) destroyIn(root.getChildAt(i))
            }
        }
    }
}

/**
 * A chart's place in a card. The chart itself (a WebView) is created only when its place comes near the screen, and is
 * released again once it is scrolled far away — so a long chat keeps a handful of live charts, not one per answer,
 * and opening a saved chat doesn't start dozens of renderers at once.
 */
@SuppressLint("ViewConstructor")
class VizSlot(ctx: Context, private val type: String, private val data: Any, private val heightDp: Int) : android.widget.FrameLayout(ctx) {
    private var chart: VizView? = null
    private val at = IntArray(2)
    private val onScroll = android.view.ViewTreeObserver.OnScrollChangedListener { check() }
    private val onLayout = android.view.ViewTreeObserver.OnGlobalLayoutListener { check() }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnScrollChangedListener(onScroll); viewTreeObserver.addOnGlobalLayoutListener(onLayout)
        post { check() }
    }

    override fun onDetachedFromWindow() {
        viewTreeObserver.removeOnScrollChangedListener(onScroll); viewTreeObserver.removeOnGlobalLayoutListener(onLayout)
        super.onDetachedFromWindow()
    }

    private fun check() {
        if (!isAttachedToWindow || height == 0) return
        val screen = resources.displayMetrics.heightPixels
        getLocationOnScreen(at)
        val top = at[1]; val bottom = top + height
        if (chart == null) { if (isShown && bottom > -screen / 2 && top < screen + screen / 2) show() }
        else if (bottom < -2 * screen || top > 3 * screen) release()
    }

    private fun show() { chart = VizView(context, type, data, heightDp).also { addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)) } }

    fun release() {
        chart?.let { c -> runCatching { c.stopLoading(); c.loadUrl("about:blank"); removeView(c); c.destroy() } }
        chart = null
    }
}

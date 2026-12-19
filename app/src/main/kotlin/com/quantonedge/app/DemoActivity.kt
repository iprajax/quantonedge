package com.quantonedge.app

import android.app.Activity
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView

/**
 * Try QuantOnEdge without Kite: a fictional portfolio and watchlist.
 * Every name and number here is made up — safe for screenshots and demos.
 */
class DemoActivity : Activity() {

    private lateinit var k: Kit
    private lateinit var prefs: Prefs
    private lateinit var root: FrameLayout
    private var sheet: DreamSheet? = null

    private val portfolio = Stock.Portfolio(invested = 3_00_000.0, current = 3_62_500.0)
    private val holding = Stock.Holding("INFRA", qty = 250.0, avg = 1200.0, invested = 3_00_000.0, ltp = 1450.0)
    private val watch = listOf(
        Stock.Quote("BALLIA PORTS", "NSE", 1893.00) to "+1.25%",
        Stock.Quote("JHUMRI POWER", "NSE", 205.29) to "−0.18%",
        Stock.Quote("CHAI CO", "NSE", 658.20) to "+1.77%",
        Stock.Quote("TELAIYA MOTORS", "BSE", 428.25) to "−1.22%",
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Insets.style(this)
        k = Kit(this)
        prefs = Prefs(this)
        root = FrameLayout(this).apply { setBackgroundColor(Pal.BG) }

        val page = k.column()
        val bar = k.row().apply { setPadding(k.dp(6), k.dp(8), k.dp(12), k.dp(8)) }
        bar.addView(k.iconButton("←", 22f, Pal.TEXT) { finish() }.apply { contentDescription = "Back" })
        val titles = k.column().apply { setPadding(k.dp(6), 0, 0, 0) }
        titles.addView(k.text("What-If Calculator", 18f, Pal.TEXT, 600))
        titles.addView(k.text("Interactive sandbox · sample portfolio", 12f, Pal.MUTED))
        bar.addView(titles, k.lp(0, WRAP_CONTENT, 1f))
        bar.addView(k.tag("SANDBOX", Pal.SAFFRON))
        page.addView(bar, k.lp(MATCH_PARENT))
        page.addView(View(this).apply { setBackgroundColor(Pal.alpha(Pal.LINE, 0.7f)) }, k.lp(MATCH_PARENT, 1))

        val col = k.column().apply { setPadding(k.dp(16), k.dp(16), k.dp(16), k.dp(40)) }
        col.addView(k.text("Tap your portfolio, holding, or any watchlist stock to explore moves, vs FD, goals, and after-tax outcomes.",
            13.5f, Pal.MUTED).apply { setLineSpacing(0f, 1.35f) })
        col.addView(k.space(16))

        // Portfolio summary hero card
        val (vals, pairBox) = k.pair("Invested", "Current")
        vals.first.text = "₹" + Fmt.amount(portfolio.invested)
        vals.second.text = "₹" + Fmt.amount(portfolio.current)
        col.addView(k.column().apply {
            background = k.press(k.gradient(0xFF172234.toInt(), Pal.SURFACE, 18f, Pal.alpha(Pal.BLUE, 0.35f)), 18f)
            setPadding(k.dp(18), k.dp(16), k.dp(18), k.dp(16))
            addView(k.caps("Sample portfolio", Pal.BLUE))
            addView(k.space(12))
            addView(pairBox, k.lp(MATCH_PARENT))
            addView(k.divider(12))
            val r = k.row()
            r.addView(k.label("Total P&L"), k.lp(0, WRAP_CONTENT, 1f))
            r.addView(k.text("${Fmt.signed(portfolio.pnl)}  (${Fmt.pct1(portfolio.pnlPct)})", 16f, Pal.GREEN, 600))
            addView(r, k.lp(MATCH_PARENT))
            setOnClickListener { open(portfolio) }
        }, k.lp(MATCH_PARENT))
        col.addView(k.space(22))

        col.addView(k.caps("Holdings"))
        col.addView(k.space(8))
        col.addView(k.card {
            setPadding(k.dp(12), k.dp(4), k.dp(12), k.dp(4))
            addView(row(holding.name, "Qty. 250  •  Avg. ₹${Fmt.price(holding.avg)}",
                Fmt.signed(holding.pnl), "LTP ₹${Fmt.price(holding.ltp)}", Pal.GREEN, divider = false) { open(holding) })
        }, k.lp(MATCH_PARENT))
        col.addView(k.space(22))

        col.addView(k.caps("Watchlist"))
        col.addView(k.space(8))
        col.addView(k.card {
            setPadding(k.dp(12), k.dp(4), k.dp(12), k.dp(4))
            watch.forEachIndexed { idx, (q, chg) ->
                addView(row(q.name, q.exchange, "₹" + Fmt.price(q.ltp), chg,
                    if (chg.startsWith("+")) Pal.GREEN else Pal.RED, divider = idx < watch.lastIndex) { open(q) })
            }
        }, k.lp(MATCH_PARENT))

        page.addView(ScrollView(this).apply { isVerticalScrollBarEnabled = false; addView(col) }, k.lp(MATCH_PARENT, 0, 1f))
        root.addView(page, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        // Edge-to-edge (targetSdk 35): keep content clear of the status and navigation bars.
        root.setOnApplyWindowInsetsListener { v, insets ->
            com.quantonedge.app.Insets.pad(v, insets)
            insets
        }
        setContentView(root)
    }

    private fun row(title: String, sub: String, right: String, rightSub: String, color: Int, divider: Boolean = true, onTap: () -> Unit): View {
        val r = k.row().apply {
            setPadding(k.dp(4), k.dp(14), k.dp(4), k.dp(14))
            background = k.press(null, 10f)
            setOnClickListener { onTap() }
        }
        val l = k.column()
        l.addView(k.text(title, 15.5f, Pal.TEXT, 600))
        l.addView(k.text(sub, 12f, Pal.MUTED).apply { setPadding(0, k.dp(4), 0, 0) })
        r.addView(l, k.lp(0, WRAP_CONTENT, 1f))
        val rc = k.column().apply { gravity = Gravity.END }
        rc.addView(k.text(right, 15.5f, color, 600).apply { gravity = Gravity.END })
        rc.addView(k.text(rightSub, 12f, Pal.MUTED).apply { gravity = Gravity.END; setPadding(0, k.dp(4), 0, 0) })
        r.addView(rc)
        val wrap = k.column()
        wrap.addView(r, k.lp(MATCH_PARENT))
        if (divider) wrap.addView(View(this).apply { setBackgroundColor(Pal.alpha(Pal.LINE, 0.7f)) }, LinearLayout.LayoutParams(MATCH_PARENT, 1))
        return wrap
    }

    private fun open(s: Stock) {
        sheet?.let { it.setStock(s); return }
        val h = ((root.height - root.paddingTop - root.paddingBottom) * 0.80).toInt()
        val sh = DreamSheet(this, prefs, s, startInSettings = false, onClose = ::close, live = false)
        sheet = sh
        root.addView(sh.view, FrameLayout.LayoutParams(MATCH_PARENT, h, Gravity.BOTTOM))
        setSheetBack(true)
        sh.view.translationY = h.toFloat()
        sh.view.animate().translationY(0f).setDuration(280).setInterpolator(DecelerateInterpolator(2.5f)).start()
        sh.view.requestFocus()
    }

    private fun close() {
        val s = sheet ?: return
        sheet = null
        s.release()
        setSheetBack(false)
        s.view.animate().translationY(s.view.height.toFloat()).setDuration(200).withEndAction { root.removeView(s.view) }.start()
    }

    /** While a sheet is open, Back closes it (predictive-back API on 33+, legacy below). */
    private val sheetBack: Any? =
        if (android.os.Build.VERSION.SDK_INT >= 33) android.window.OnBackInvokedCallback { close() } else null
    private var backRegistered = false

    private fun setSheetBack(enabled: Boolean) {
        if (android.os.Build.VERSION.SDK_INT < 33 || enabled == backRegistered) return
        val cb = sheetBack as android.window.OnBackInvokedCallback
        if (enabled) onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb)
        else onBackInvokedDispatcher.unregisterOnBackInvokedCallback(cb)
        backRegistered = enabled
    }

    override fun onDestroy() {
        sheet?.release(); sheet = null
        setSheetBack(false)
        super.onDestroy()
    }

    // Android 13+ gets Back through the OnBackInvokedCallback registered above; this serves Android 9–12.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Deprecated("Legacy back for Android 12 and below")
    override fun onBackPressed() {
        if (sheet != null) close() else super.onBackPressed()
    }
}

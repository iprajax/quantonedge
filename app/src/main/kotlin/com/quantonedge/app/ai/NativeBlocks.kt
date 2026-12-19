package com.quantonedge.app.ai

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.LinearInterpolator
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import com.google.gson.JsonObject
import com.quantonedge.app.Kit
import com.quantonedge.app.Pal
import java.util.Locale
import kotlin.math.abs

/**
 * Native building blocks for market cards: drawn by the app (crisp at any size, colour-coded),
 * used where a web chart would make small text hard to read — ticker tapes, mover rows with
 * sparklines, sector bars, stat tiles and breadth bars.
 */
object NativeBlocks {
    private fun JsonObject.s(k: String) = get(k)?.takeIf { !it.isJsonNull }?.asString.orEmpty()
    private fun JsonObject.dn(k: String) = get(k)?.takeIf { !it.isJsonNull }?.let { runCatching { it.asDouble }.getOrNull() }
    private fun JsonObject.list(k: String) = getAsJsonArray(k)?.filter { it.isJsonObject }?.map { it.asJsonObject }.orEmpty()

    fun toneColor(v: Double?) = when { v == null -> Pal.MUTED; v > 0.005 -> Pal.GREEN; v < -0.005 -> Pal.RED; else -> Pal.MUTED }
    fun pct(v: Double) = (if (v > 0) "+" else if (v < 0) "−" else "") + String.format(Locale.US, "%.2f", abs(v)) + "%"
    fun price(v: Double) = if (v >= 1000) com.quantonedge.app.Fmt.price(v) else String.format(Locale.US, "%.2f", v)

    /** A refined institutional tonal change pill: "+1.24%" (calm 15% tonal surface + crisp border, never neon). */
    fun pill(k: Kit, change: Double?, size: Float = 12f): TextView {
        val col = toneColor(change)
        val bgAlpha = if (Pal.isLight) 0.12f else 0.16f
        return k.text(change?.let { pct(it) } ?: "—", size, col, 600).apply {
            gravity = Gravity.CENTER
            background = k.rounded(Pal.alpha(col, bgAlpha), 8f, Pal.alpha(col, 0.28f), 1f)
            setPadding(k.dp(8), k.dp(4), k.dp(8), k.dp(4)); minWidth = k.dp(62)
        }
    }

    fun section(k: Kit, title: String, tone: String): View = k.row().apply {
        setPadding(0, k.dp(16), 0, k.dp(6))
        val c = when (tone) { "up" -> Pal.GREEN; "down" -> Pal.RED; "warn" -> Pal.SAFFRON; else -> Pal.BLUE }
        addView(View(context).apply { background = k.rounded(c, 2f) }, k.lp(k.dp(4), k.dp(16)))
        addView(k.text(title.uppercase(), 12f, Pal.TEXT, 700).apply { letterSpacing = 0.06f; setPadding(k.dp(8), 0, 0, 0) })
    }

    /** Sparkline: green/red by direction, soft fill, dashed previous-close line, dot on the last point. */
    class Sparkline(ctx: Context, private val values: List<Double>, private val base: Double?) : View(ctx) {
        private val up = values.isNotEmpty() && values.last() >= (base ?: values.first())
        private val col = if (up) Pal.GREEN else Pal.RED
        private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = resources.displayMetrics.density * 1.6f; color = col; strokeJoin = Paint.Join.ROUND }
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        private val dash = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = resources.displayMetrics.density; color = Pal.alpha(Pal.MUTED, 0.6f); pathEffect = DashPathEffect(floatArrayOf(6f, 6f), 0f) }
        private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = col }
        override fun onDraw(c: Canvas) {
            if (values.size < 2) return
            val pad = resources.displayMetrics.density * 3
            val lo = minOf(values.min(), base ?: values.min()); val hi = maxOf(values.max(), base ?: values.max()); val span = (hi - lo).takeIf { it > 0 } ?: 1.0
            fun x(i: Int) = pad + (width - 2 * pad) * i / (values.size - 1).toFloat()
            fun y(v: Double) = (pad + (height - 2 * pad) * (1 - (v - lo) / span)).toFloat()
            base?.let { c.drawLine(pad, y(it), width - pad, y(it), dash) }
            val p = Path().apply { moveTo(x(0), y(values[0])); for (i in 1 until values.size) lineTo(x(i), y(values[i])) }
            val area = Path(p).apply { lineTo(x(values.size - 1), height.toFloat()); lineTo(x(0), height.toFloat()); close() }
            fill.shader = LinearGradient(0f, 0f, 0f, height.toFloat(), Pal.alpha(col, 0.28f), Pal.alpha(col, 0f), Shader.TileMode.CLAMP)
            c.drawPath(area, fill); c.drawPath(p, line)
            c.drawCircle(x(values.size - 1), y(values.last()), resources.displayMetrics.density * 2.4f, dot)
        }
    }

    /** Ticker tape that scrolls by itself (pauses while touched). */
    fun tape(k: Kit, b: JsonObject): View {
        val items = b.list("items")
        val row = k.row()
        fun chip(i: JsonObject) = k.row().apply {
            setPadding(k.dp(10), k.dp(6), k.dp(10), k.dp(6))
            background = k.rounded(Pal.alpha(Pal.TEXT, 0.05f), 8f)
            addView(k.text(i.s("label"), 12.5f, Pal.TEXT, 700))
            addView(k.text("  " + i.s("value"), 12.5f, Pal.MUTED, 500))
            val ch = i.dn("change")
            addView(k.text("  " + (ch?.let { (if (it >= 0) "▲ " else "▼ ") + pct(it).trimStart('+', '−') } ?: ""), 12.5f, toneColor(ch), 700))
        }
        repeat(2) { items.forEach { row.addView(chip(it), k.lp(WRAP_CONTENT).apply { marginEnd = k.dp(6) }) } }       // twice, so it can loop seamlessly
        val sv = object : HorizontalScrollView(k.ctx) {
            var anim: ValueAnimator? = null
            override fun onAttachedToWindow() {
                super.onAttachedToWindow()
                post {
                    val half = row.width / 2; if (half <= width) return@post
                    anim = ValueAnimator.ofInt(0, half).apply {
                        duration = (half / k.dpf(1) * 28).toLong().coerceAtLeast(6000); repeatCount = ValueAnimator.INFINITE; interpolator = LinearInterpolator()
                        addUpdateListener { scrollTo(it.animatedValue as Int, 0) }; start()
                    }
                }
            }
            override fun onDetachedFromWindow() { anim?.cancel(); super.onDetachedFromWindow() }
            override fun onTouchEvent(ev: MotionEvent): Boolean {
                if (ev.action == MotionEvent.ACTION_DOWN) anim?.pause() else if (ev.action == MotionEvent.ACTION_UP || ev.action == MotionEvent.ACTION_CANCEL) anim?.resume()
                return super.onTouchEvent(ev)
            }
        }
        sv.isHorizontalScrollBarEnabled = false; sv.addView(row)
        return sv.apply { setPadding(0, k.dp(10), 0, k.dp(2)) }
    }

    /** Mover rows: symbol + note, sparkline, price, colour-coded change. */
    fun movers(k: Kit, b: JsonObject): View = k.column().apply {
        if (b.s("title").isNotBlank()) addView(section(k, b.s("title"), b.s("tone")))
        b.list("rows").forEachIndexed { i, r ->
            if (i > 0) addView(View(context).apply { setBackgroundColor(Pal.alpha(Pal.LINE, 0.5f)) }, k.lp(MATCH_PARENT, 1))
            val mine = r.get("mine")?.asBoolean == true
            addView(k.row().apply {
                setPadding(0, k.dp(8), 0, k.dp(8))
                if (Tickers.isSymbol(r.s("symbol"))) { Tickers.attach(this, r.s("symbol")); background = k.press(null, 6f) }
                addView(k.column().apply {
                    // NSE symbols are up to ~12 characters: give them room and shrink long ones rather than cut them
                    val sym = (if (mine) "★ " else "") + r.s("symbol")
                    addView(k.text(sym, if (sym.length > 10) 12f else 13.5f, if (mine) Pal.SAFFRON else Pal.TEXT, 700).apply { maxLines = 1 })
                    if (r.s("sub").isNotBlank()) addView(k.text(r.s("sub"), 10.5f, Pal.MUTED).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
                }, k.lp(0, WRAP_CONTENT, 1.6f))
                val sp = r.getAsJsonArray("spark")?.mapNotNull { e -> runCatching { e.asDouble }.getOrNull() }.orEmpty()
                if (sp.size >= 2) addView(Sparkline(context, sp, r.dn("base")), k.lp(0, k.dp(28), 0.9f).apply { marginStart = k.dp(4); marginEnd = k.dp(6) })
                addView(k.text(r.dn("price")?.let { price(it) } ?: "", 13f, Pal.TEXT, 500).apply { gravity = Gravity.END; maxLines = 1 }, k.lp(k.dp(70)))
                addView(pill(k, r.dn("change"), 12f), k.lp(WRAP_CONTENT).apply { marginStart = k.dp(6) })
            }, k.lp(MATCH_PARENT))
        }
    }

    /** Diverging bars: label left, bar from a centre line, value right — all native text. */
    fun bars(k: Kit, b: JsonObject): View = k.column().apply {
        if (b.s("title").isNotBlank()) addView(section(k, b.s("title"), ""))
        val rows = b.list("rows"); val unit = b.s("unit")
        val max = rows.maxOfOrNull { abs(it.dn("value") ?: 0.0) }?.takeIf { it > 0 } ?: 1.0
        rows.forEach { r ->
            val v = r.dn("value") ?: 0.0
            addView(k.row().apply {
                setPadding(0, k.dp(4), 0, k.dp(4))
                if (!r.s("label").contains(' ') && Tickers.isSymbol(r.s("label"))) { Tickers.attach(this, r.s("label")); background = k.press(null, 6f) }
                addView(k.column().apply {
                    addView(k.text(r.s("label"), 12.5f, Pal.TEXT, 500).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
                    if (r.s("sub").isNotBlank()) addView(k.text(r.s("sub"), 10.5f, Pal.DIM).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
                }, k.lp(0, WRAP_CONTENT, 1.1f))
                addView(object : View(context) {
                    val p = Paint(Paint.ANTI_ALIAS_FLAG); val axis = Paint().apply { color = Pal.LINE; strokeWidth = resources.displayMetrics.density }
                    override fun onDraw(c: Canvas) {
                        val mid = width / 2f; val w = (width / 2f - 2) * (abs(v) / max).toFloat(); val h = height * 0.5f; val top = (height - h) / 2
                        p.color = toneColor(v); val r = resources.displayMetrics.density * 3
                        if (v >= 0) c.drawRoundRect(mid, top, mid + w, top + h, r, r, p) else c.drawRoundRect(mid - w, top, mid, top + h, r, r, p)
                        c.drawLine(mid, 0f, mid, height.toFloat(), axis)
                    }
                }, k.lp(0, k.dp(22), 1.3f))
                addView(k.text(if (unit == "%") pct(v) else com.quantonedge.app.Fmt.amount(v) + (if (unit.isNotBlank()) " $unit" else ""), 12.5f, toneColor(v), 700).apply { gravity = Gravity.END }, k.lp(k.dp(70)))
            }, k.lp(MATCH_PARENT))
        }
    }

    /** Stat tiles with a tinted background by direction. */
    fun kpis(k: Kit, b: JsonObject): View = k.column().apply {
        val items = b.list("items"); val per = if (items.size % 3 == 0 || items.size > 4) 3 else 2
        items.chunked(per).forEach { chunk ->
            addView(k.row(Gravity.TOP).apply {
                setPadding(0, k.dp(4), 0, k.dp(4))
                chunk.forEachIndexed { i, it ->
                    val ch = it.dn("change")
                    addView(k.column().apply {
                        background = k.rounded(Pal.alpha(toneColor(ch), if (ch == null) 0.07f else 0.13f), 10f)
                        setPadding(k.dp(10), k.dp(8), k.dp(8), k.dp(8))
                        addView(k.text(it.s("label"), 10.5f, Pal.MUTED, 600).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END; letterSpacing = 0.03f })
                        addView(k.text(it.s("value"), if (per == 3) 15f else 17f, Pal.TEXT, 700).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
                        if (ch != null) addView(k.text((if (ch >= 0) "▲ " else "▼ ") + pct(ch).trimStart('+', '−'), 12f, toneColor(ch), 700))
                        if (it.s("sub").isNotBlank()) addView(k.text(it.s("sub"), 10.5f, Pal.DIM).apply { maxLines = 2 })
                    }, k.lp(0, WRAP_CONTENT, 1f).apply { if (i > 0) marginStart = k.dp(6) })
                }
                repeat(per - chunk.size) { addView(View(context), k.lp(0, 1, 1f).apply { marginStart = k.dp(6) }) }
            }, k.lp(MATCH_PARENT))
        }
    }

    /** One bar split green / grey / red with counts. */
    /** A half-circle gauge with a red → amber → green arc, a needle, the value and its zone. */
    fun gauge(k: Kit, b: JsonObject): View = k.column().apply {
        val v = (b.dn("value") ?: 50.0).coerceIn(0.0, 100.0)
        if (b.s("title").isNotBlank()) addView(section(k, b.s("title"), if (v >= 50) "up" else "down"))
        val tone = when { v < 25 -> Pal.RED; v < 45 -> 0xFFE8875A.toInt(); v <= 55 -> Pal.SAFFRON; v <= 75 -> 0xFF8BC34A.toInt(); else -> Pal.GREEN }
        addView(object : View(context) {
            val arc = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
            val track = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; color = Pal.alpha(Pal.LINE, 0.8f) }
            val needle = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Pal.TEXT; strokeCap = Paint.Cap.ROUND }
            val txt = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
            val oval = android.graphics.RectF()
            val colors = intArrayOf(Pal.GREEN, Pal.RED, 0xFFE8875A.toInt(), Pal.SAFFRON, 0xFF8BC34A.toInt(), Pal.GREEN)
            val stops = floatArrayOf(0f, 0.5f, 0.62f, 0.75f, 0.88f, 1f)
            var cachedCx = Float.NaN
            var cachedCy = Float.NaN
            var shown = 0f
            override fun onDraw(c: Canvas) {
                // leave room under the arc for the end labels, so they are never cut off
                val w = width.toFloat(); val sw = k.dpf(14); val r = minOf(w / 2f - sw - k.dpf(14), height - sw - k.dpf(26)); val cx = w / 2f; val cy = r + sw
                if (r <= 0f) return
                oval.set(cx - r, cy - r, cx + r, cy + r)
                track.strokeWidth = sw; c.drawArc(oval, 180f, 180f, false, track)
                arc.strokeWidth = sw
                if (cachedCx != cx || cachedCy != cy) {
                    cachedCx = cx; cachedCy = cy
                    arc.shader = android.graphics.SweepGradient(cx, cy, colors, stops)
                }
                c.drawArc(oval, 180f, 180f * shown / 100f, false, arc)
                val a = Math.toRadians(180.0 + 180.0 * shown / 100.0)
                needle.strokeWidth = k.dpf(3)
                // a short pointer by the arc, so it never crosses the figure in the middle
                val cos = kotlin.math.cos(a).toFloat(); val sin = kotlin.math.sin(a).toFloat()
                c.drawLine(cx + r * 0.6f * cos, cy + r * 0.6f * sin, cx + (r - sw * 1.2f) * cos, cy + (r - sw * 1.2f) * sin, needle)
                txt.textSize = k.dpf(30); txt.color = tone; txt.isFakeBoldText = true
                c.drawText("%.0f".format(shown), cx, cy - r * 0.14f, txt)
                txt.textSize = k.dpf(11); txt.color = Pal.MUTED; txt.isFakeBoldText = false
                c.drawText(b.s("left"), cx - r, cy + k.dpf(20), txt); c.drawText(b.s("right"), cx + r, cy + k.dpf(20), txt)
                if (shown < v.toFloat() - 0.2f) { shown += (v.toFloat() - shown) * 0.12f; postInvalidateOnAnimation() } else shown = v.toFloat()
            }
        }, k.lp(MATCH_PARENT, k.dp(150)))
        addView(k.text(b.s("label"), 18f, tone, 700).apply { gravity = Gravity.CENTER }, k.lp(MATCH_PARENT))
        if (b.s("sub").isNotBlank()) addView(k.text(b.s("sub"), 12f, Pal.MUTED).apply { gravity = Gravity.CENTER; setPadding(0, k.dp(2), 0, k.dp(6)) }, k.lp(MATCH_PARENT))
    }

    fun breadth(k: Kit, b: JsonObject): View = k.column().apply {
        val up = b.dn("up")?.toInt() ?: 0; val down = b.dn("down")?.toInt() ?: 0; val flat = b.dn("flat")?.toInt() ?: 0
        val total = (up + down + flat).coerceAtLeast(1)
        addView(section(k, b.s("title"), if (up >= down) "up" else "down"))
        addView(k.row().apply {
            listOf(up to Pal.GREEN, flat to Pal.alpha(Pal.MUTED, 0.6f), down to Pal.RED).filter { it.first > 0 }.forEachIndexed { i, (n, c) ->
                addView(View(context).apply { background = k.rounded(c, 3f) }, k.lp(0, k.dp(12), n.toFloat() / total).apply { if (i > 0) marginStart = k.dp(2) })
            }
        }, k.lp(MATCH_PARENT))
        addView(k.row().apply {
            setPadding(0, k.dp(6), 0, 0)
            addView(k.text("▲ $up advancing", 12.5f, Pal.GREEN, 700), k.lp(0, WRAP_CONTENT, 1f))
            if (flat > 0) addView(k.text("$flat flat", 12f, Pal.MUTED, 500).apply { gravity = Gravity.CENTER }, k.lp(0, WRAP_CONTENT, 0.7f))
            addView(k.text("$down declining ▼", 12.5f, Pal.RED, 700).apply { gravity = Gravity.END }, k.lp(0, WRAP_CONTENT, 1f))
        }, k.lp(MATCH_PARENT))
        val ratio = if (down > 0) up.toDouble() / down else null
        addView(k.text("Advance/decline ratio ${ratio?.let { String.format(Locale.US, "%.2f", it) } ?: "—"} · ${if (up > down) "more stocks rising than falling" else if (down > up) "more stocks falling than rising" else "evenly split"}", 11.5f, Pal.DIM).apply { setPadding(0, k.dp(3), 0, 0) })
    }

    private fun semColor(tone: String, fallback: Int = Pal.TEXT): Int = when (tone.lowercase()) {
        "up", "green", "bull" -> Pal.GREEN
        "down", "red", "bear" -> Pal.RED
        "warn", "saffron", "amber" -> Pal.SAFFRON
        "blue" -> Pal.BLUE
        "violet" -> Pal.VIOLET
        else -> fallback
    }

    /** Crisp institutional multi-column table (Metric | A | B | Edge) with tabular numbers, winner pills & tap actions. */
    fun table(k: Kit, b: JsonObject): View = k.column().apply {
        if (b.s("title").isNotBlank()) addView(section(k, b.s("title"), ""))
        val headers = b.getAsJsonArray("headers")?.map { it.asString }.orEmpty()
        val rows = b.list("rows")
        if (headers.isEmpty() || rows.isEmpty()) return@apply
        val cols = headers.size
        // two columns where the second is a sentence, not a number: give it the room and read it left-to-right
        val prose = cols == 2 && rows.any { (it.getAsJsonArray("cells")?.map { c -> c.asString }?.getOrNull(1)?.length ?: 0) > 30 }
        // three or more columns share the width by what they hold: a column of sentences gets room, a column of badges stays narrow
        val widest = IntArray(cols) { c -> maxOf((headers[c].length * 0.8f).toInt(), rows.take(16).maxOf { it.getAsJsonArray("cells")?.map { x -> x.asString }?.getOrNull(c)?.length ?: 1 }) }
        // …measured in the real font, so a figure like "+181.1%" or a header never breaks while another column sits half empty
        val cellPaint = k.text("", 12.5f, Pal.TEXT, 600).paint
        val headPaint = k.text("", 10f, Pal.MUTED, 700).apply { letterSpacing = 0.05f }.paint
        fun headWord(c: Int) = headers[c].uppercase().split(' ').maxOf { headPaint.measureText(it) } * 1.14f + k.dp(5)   // letter-spacing and the column gap
        val natural = FloatArray(cols) { c ->
            val cell = rows.take(16).maxOf { cellPaint.measureText(it.getAsJsonArray("cells")?.map { x -> x.asString }?.getOrNull(c) ?: "—") }
            // a header may wrap at a space, so it needs only its longest word; the last column's cells may sit in a badge
            val head = headWord(c)
            maxOf(cell + k.dp(if (c == cols - 1) 18 else 4), head).coerceIn(k.dp(36).toFloat(), k.dp(150).toFloat())
        }
        // when the row is too wide for a phone card, the columns that hold words give way together (words can wrap; a figure should not)
        // the row's real width: the screen less the card, box and row padding and the gaps between columns (measured on a phone)
        val room = (context.resources.displayMetrics.widthPixels - k.dp(124) - k.dp(6) * (cols - 1)).toFloat()
        if (cols >= 3) {
            val wordy = (0 until cols).filter { c -> c == 0 || rows.take(16).any { r -> (r.getAsJsonArray("cells")?.map { x -> x.asString }?.getOrNull(c) ?: "").let { it.length > 12 && ' ' in it } } }
            val fixed = (0 until cols).filter { it !in wordy }.sumOf { natural[it].toDouble() }.toFloat()
            val flex = wordy.sumOf { natural[it].toDouble() }.toFloat()
            // …but never narrower than their longest single word: a ticker like BHARTIARTL can't wrap
            fun longestWord(c: Int) = rows.take(16).maxOf { r -> (r.getAsJsonArray("cells")?.map { x -> x.asString }?.getOrNull(c) ?: "").split(' ').maxOf { w -> cellPaint.measureText(w) } } + k.dp(4)
            if (fixed + flex > room && flex > 0f) wordy.forEach { natural[it] = minOf(natural[it], maxOf(k.dp(64).toFloat(), headWord(it), longestWord(it), natural[it] * (room - fixed) / flex)) }
        }
        // a row that still can't fit its words and figures whole is set a little smaller instead of breaking one
        val fit = if (cols >= 3 && !prose) (room / natural.sum()).coerceIn(0.86f, 1f) else 1f
        val weights = FloatArray(cols) { i ->
            when {
                // a name column takes what its longest word-run needs (up to ~40%), the sentence column the rest
                prose -> natural[0].coerceIn(k.dp(84).toFloat(), k.dp(124).toFloat()).let { first -> if (i == 0) first else k.dp(300) - first }
                cols == 2 -> if (i == 0) 1.5f else 1.0f
                else -> natural[i]
            }
        }
        val box = k.column().apply {
            background = k.rounded(Pal.ELEV, 12f, Pal.alpha(Pal.LINE, 0.8f), 1f)
            clipToOutline = true
        }
        // Header strip
        box.addView(k.row(Gravity.CENTER_VERTICAL).apply {
            setBackgroundColor(Pal.alpha(Pal.TEXT, if (Pal.isLight) 0.04f else 0.05f))
            setPadding(k.dp(11), k.dp(8), k.dp(11), k.dp(8))
            headers.forEachIndexed { idx, h ->
                addView(k.text(h.uppercase(), 10f, Pal.MUTED, 700).apply {
                    letterSpacing = 0.05f
                    gravity = if (idx == 0 || prose) Gravity.START else Gravity.END
                    maxLines = 2; ellipsize = TextUtils.TruncateAt.END
                }, k.lp(0, WRAP_CONTENT, weights[idx]).apply { if (idx > 0) marginStart = k.dp(6) })
            }
        }, k.lp(MATCH_PARENT))
        box.addView(View(context).apply { setBackgroundColor(Pal.alpha(Pal.LINE, 0.85f)) }, k.lp(MATCH_PARENT, 1))

        rows.take(16).forEachIndexed { ri, r ->
            if (ri > 0) box.addView(View(context).apply { setBackgroundColor(Pal.alpha(Pal.LINE, 0.45f)) }, k.lp(MATCH_PARENT, 1))
            val cells = r.getAsJsonArray("cells")?.map { it.asString }.orEmpty()
            val tones = r.getAsJsonArray("tones")?.map { it.asString }.orEmpty()
            val action = r.s("action")
            val hi = r.get("highlight")?.takeIf { !it.isJsonNull }?.asBoolean == true
            val rowView = k.row(Gravity.CENTER_VERTICAL).apply {
                setPadding(k.dp(11), k.dp(8), k.dp(11), k.dp(8))
                if (hi) setBackgroundColor(Pal.alpha(Pal.BLUE, if (Pal.isLight) 0.06f else 0.09f))
                else if (ri % 2 == 1) setBackgroundColor(Pal.alpha(Pal.TEXT, if (Pal.isLight) 0.018f else 0.022f))
                if (action.isNotBlank()) { setOnClickListener { Actions.onRun?.invoke(action) } }
                for (ci in 0 until cols) {
                    val txt = cells.getOrElse(ci) { "—" }
                    val tStr = tones.getOrElse(ci) { "" }
                    val isEdgeBadge = ci == cols - 1 && tStr.isNotBlank() && txt.length <= 14 && cols >= 3
                    val col = semColor(tStr, if (ci == 0) Pal.TEXT else Pal.alpha(Pal.TEXT, 0.92f))
                    val tv = k.text(txt, (if (ci == 0) 12.5f else 12f) * fit, col, if (ci == 0 || tStr.isNotBlank() || hi) 600 else 500).apply {
                        gravity = if (ci == 0 || prose) Gravity.START else Gravity.END
                        maxLines = if (prose || widest[ci] > 18) 3 else 2; ellipsize = TextUtils.TruncateAt.END
                        if (isEdgeBadge) {
                            gravity = Gravity.CENTER; maxLines = 1; textSize = 11f * fit
                            background = k.rounded(Pal.alpha(col, if (Pal.isLight) 0.12f else 0.16f), 6f, Pal.alpha(col, 0.28f), 1f)
                            setPadding(k.dp(3), k.dp(2), k.dp(3), k.dp(2))
                        } else if (ci == 0 && !txt.contains(' ') && Tickers.isSymbol(txt)) {
                            Tickers.attach(this, txt)
                        }
                    }
                    addView(tv, k.lp(0, WRAP_CONTENT, weights[ci]).apply { if (ci > 0) marginStart = k.dp(6) })
                }
            }
            box.addView(rowView, k.lp(MATCH_PARENT))
        }
        addView(box, k.lp(MATCH_PARENT).apply { topMargin = k.dp(4) })
    }

    /** High-scannability Decision Verdict banner: title + conviction badge + 1-line thesis + compact 2-col factor chips. */
    fun verdict(k: Kit, b: JsonObject): View {
        val toneStr = b.s("tone").ifBlank { "blue" }
        val accent = semColor(toneStr, Pal.BLUE)
        val badge = b.s("badge")
        val summary = b.s("summary")
        val items = b.list("items")
        return k.column().apply {
            background = k.rounded(Pal.ELEV, 14f, Pal.alpha(accent, if (Pal.isLight) 0.30f else 0.36f), 1f)
            setPadding(k.dp(13), k.dp(11), k.dp(13), k.dp(11))
            addView(k.row(Gravity.CENTER_VERTICAL).apply {
                addView(View(context).apply { background = k.rounded(accent, 99f) }, k.lp(k.dp(3), k.dp(15)).apply { marginEnd = k.dp(8) })
                addView(k.text(b.s("title").ifBlank { "Decision Summary" }, 14.5f, Pal.TEXT, 700).apply { maxLines = 2 }, k.lp(0, WRAP_CONTENT, 1f))
                if (badge.isNotBlank()) {
                    addView(k.text(badge, 11f, accent, 700).apply {
                        background = k.rounded(Pal.alpha(accent, if (Pal.isLight) 0.12f else 0.18f), 8f, Pal.alpha(accent, 0.30f), 1f)
                        setPadding(k.dp(8), k.dp(3), k.dp(8), k.dp(3))
                    }, k.lp(WRAP_CONTENT).apply { marginStart = k.dp(8) })
                }
            }, k.lp(MATCH_PARENT))
            if (summary.isNotBlank()) {
                addView(k.text(summary, 13f, Pal.MUTED, 500).apply {
                    setLineSpacing(0f, 1.32f); setPadding(0, k.dp(6), 0, 0); Tickers.apply(this)
                }, k.lp(MATCH_PARENT))
            }
            if (items.isNotEmpty()) {
                addView(k.space(8))
                items.chunked(2).forEach { pair ->
                    addView(k.row(Gravity.TOP).apply {
                        setPadding(0, k.dp(3), 0, k.dp(3))
                        pair.forEachIndexed { idx, it ->
                            val dotCol = semColor(it.s("tone"), Pal.BLUE)
                            val chip = k.column().apply {
                                background = k.rounded(Pal.SURFACE, 10f, Pal.alpha(Pal.LINE, 0.7f), 1f)
                                setPadding(k.dp(10), k.dp(7), k.dp(10), k.dp(7))
                                addView(k.row(Gravity.CENTER_VERTICAL).apply {
                                    addView(View(context).apply { background = k.rounded(dotCol, 99f) }, k.lp(k.dp(6), k.dp(6)).apply { marginEnd = k.dp(6) })
                                    addView(k.text(it.s("label"), 11f, Pal.MUTED, 600).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
                                })
                                addView(k.text(it.s("detail"), 12.5f, Pal.TEXT, 600).apply {
                                    setPadding(0, k.dp(2), 0, 0); maxLines = 2; ellipsize = TextUtils.TruncateAt.END
                                })
                            }
                            addView(chip, k.lp(0, WRAP_CONTENT, 1f).apply { if (idx > 0) marginStart = k.dp(7) })
                        }
                        if (pair.size == 1) addView(View(context), k.lp(0, 1, 1f).apply { marginStart = k.dp(7) })
                    }, k.lp(MATCH_PARENT))
                }
            }
        }
    }
}

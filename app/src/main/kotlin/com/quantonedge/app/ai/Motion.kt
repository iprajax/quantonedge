package com.quantonedge.app.ai

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.SweepGradient
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import android.widget.TextView
import com.quantonedge.app.Kit
import com.quantonedge.app.Pal
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** The expressive QuantOnEdge accent spectrum: burnished saffron → emerald → peacock teal → warm copper. */
object Gem {
    val VIOLET get() = Pal.VIOLET
    val PINK get() = Pal.SAFFRON
    val COLORS get() = intArrayOf(Pal.BLUE, Pal.VIOLET, Pal.GREEN, Pal.SAFFRON, Pal.BLUE)
}

/**
 * Full-screen OLED black expressive backdrop matching Gemini's Material 3 Expressive surface:
 *  - Zero-state Chat: soft luminous cobalt radial glow rising from the bottom behind the composer.
 *  - Zero-state Task: soft luminous indigo-violet radial glow rising from the bottom.
 *  - Thinking / Generating: lush drifting aurora wave sweeping down from the top (royal sapphire
 *    ↔ emerald-teal ↔ indigo) that fades smoothly back to pure #000000 when the reply lands.
 * Zero GPU cost when idle (animators run only while aurora or mode transitions are active).
 */
class AmbientBackdropView(ctx: Context) : View(ctx) {
    enum class Mode { ZERO_CHAT, ZERO_TASK, THREAD_IDLE, THREAD_LOADING }

    private var mode = Mode.ZERO_CHAT
    private var bottomAlpha = 1f
    private var taskMix = 0f          // 0f = cobalt (Chat), 1f = indigo-violet (Task)
    private var auroraAlpha = 0f
    private var phase = 0f

    private val bottomPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val auroraA = Paint(Paint.ANTI_ALIAS_FLAG)
    private val auroraB = Paint(Paint.ANTI_ALIAS_FLAG)
    private val stops3 = floatArrayOf(0f, 0.52f, 1f)
    private val cBuf = IntArray(3)

    private var modeAnim: ValueAnimator? = null
    private val auroraAnim = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 9600; repeatCount = ValueAnimator.INFINITE; interpolator = LinearInterpolator()
        addUpdateListener { phase = it.animatedValue as Float; invalidate() }
    }

    fun setMode(next: Mode, animate: Boolean = true) {
        if (next == mode && animate) return
        mode = next
        val targetBottom = if (next == Mode.ZERO_CHAT || next == Mode.ZERO_TASK) 1f else 0f
        val targetTask = if (next == Mode.ZERO_TASK) 1f else if (next == Mode.ZERO_CHAT) 0f else taskMix
        val targetAurora = if (next == Mode.THREAD_LOADING) 1f else 0f

        modeAnim?.cancel()
        if (!animate) {
            bottomAlpha = targetBottom; taskMix = targetTask; auroraAlpha = targetAurora
            syncAuroraLoop(); invalidate(); return
        }
        val sb = bottomAlpha; val st = taskMix; val sa = auroraAlpha
        if (targetAurora > 0f && !auroraAnim.isRunning && isAttachedToWindow) auroraAnim.start()
        modeAnim = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = if (targetAurora > 0f) 460L else 620L
            interpolator = DecelerateInterpolator(1.8f)
            addUpdateListener { a ->
                val f = a.animatedValue as Float
                bottomAlpha = sb + (targetBottom - sb) * f
                taskMix = st + (targetTask - st) * f
                auroraAlpha = sa + (targetAurora - sa) * f
                if (f >= 1f) syncAuroraLoop()
                invalidate()
            }
            start()
        }
    }

    private fun syncAuroraLoop() {
        if (auroraAlpha > 0.01f && isAttachedToWindow) {
            if (!auroraAnim.isRunning) auroraAnim.start()
        } else {
            if (auroraAnim.isRunning) auroraAnim.cancel()
        }
    }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); syncAuroraLoop() }
    override fun onDetachedFromWindow() { modeAnim?.cancel(); auroraAnim.cancel(); super.onDetachedFromWindow() }

    private fun blend(a: Int, b: Int, t: Float): Int {
        val f = t.coerceIn(0f, 1f)
        val r = (Color.red(a) + (Color.red(b) - Color.red(a)) * f).toInt()
        val g = (Color.green(a) + (Color.green(b) - Color.green(a)) * f).toInt()
        val bl = (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * f).toInt()
        return Color.rgb(r, g, bl)
    }

    override fun onDraw(c: Canvas) {
        c.drawColor(Pal.BG)
        val w = width.toFloat(); val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        // 1. Bottom ambient mist on zero-state (analogous deep sapphire for Chat, soft indigo for Task — zero muddy browns)
        if (bottomAlpha > 0.01f) {
            val light = Pal.isLight
            val core = if (light) blend(0xFF93B8F8.toInt(), 0xFFA5B4FC.toInt(), taskMix)
                       else blend(0xFF163268.toInt(), 0xFF28266E.toInt(), taskMix)
            val mid = if (light) blend(0xFFDBEAFE.toInt(), 0xFFE0E7FF.toInt(), taskMix)
                      else blend(0xFF0C1B3A.toInt(), 0xFF15163F.toInt(), taskMix)
            val rad = maxOf(w * 0.96f, h * 0.42f)
            val intensity = if (light) 0.36f else 0.78f
            cBuf[0] = Pal.alpha(core, intensity * bottomAlpha)
            cBuf[1] = Pal.alpha(mid, (intensity * 0.48f) * bottomAlpha)
            cBuf[2] = 0x00000000
            bottomPaint.shader = RadialGradient(w * 0.52f, h * 0.99f, rad, cBuf, stops3, Shader.TileMode.CLAMP)
            c.drawRect(0f, h * 0.42f, w, h, bottomPaint)
        }

        // 2. Top-down harmonious cool-analogous aurora while thinking/generating:
        //    Midnight Sapphire → Deep Slate-Teal → Soft Periwinkle-Indigo → Ocean Cobalt (never muddies card readability)
        if (auroraAlpha > 0.01f) {
            val light = Pal.isLight
            val palette = if (light) intArrayOf(
                0xFF93C5FD.toInt(),
                0xFF6EE7B7.toInt(),
                0xFFA5B4FC.toInt(),
                0xFF7DD3FC.toInt(),
            ) else intArrayOf(
                0xFF1B459C.toInt(),
                0xFF0E685D.toInt(),
                0xFF333B9C.toInt(),
                0xFF17558C.toInt(),
            )
            val accent = if (light) intArrayOf(
                0xFFBFDBFE.toInt(),
                0xFFA7F3D0.toInt(),
                0xFFC7D2FE.toInt(),
                0xFFBAE6FD.toInt(),
            ) else intArrayOf(
                0xFF132F6E.toInt(),
                0xFF0B4A4A.toInt(),
                0xFF26266E.toInt(),
                0xFF103A66.toInt(),
            )
            val scaled = phase * palette.size
            val idx0 = scaled.toInt() % palette.size
            val idx1 = (idx0 + 1) % palette.size
            val frac = scaled - scaled.toInt()
            val smooth = frac * frac * (3f - 2f * frac)

            val c1 = blend(palette[idx0], palette[idx1], smooth)
            val c2 = blend(accent[idx0], accent[idx1], smooth)

            val ang = phase * (2.0 * PI)
            val drift1 = (0.5 + 0.5 * sin(ang)).toFloat()
            val drift2 = (0.5 + 0.5 * cos(ang * 0.9)).toFloat()

            val a1 = if (light) 0.28f else 0.52f
            val a2 = if (light) 0.20f else 0.38f
            val cx1 = w * (0.30f + 0.40f * drift1)
            val cy1 = h * (0.02f + 0.05f * drift2)
            val r1 = maxOf(w * 0.98f, h * 0.42f)
            cBuf[0] = Pal.alpha(c1, a1 * auroraAlpha)
            cBuf[1] = Pal.alpha(c1, (a1 * 0.34f) * auroraAlpha)
            cBuf[2] = 0x00000000
            auroraA.shader = RadialGradient(cx1, cy1, r1, cBuf, stops3, Shader.TileMode.CLAMP)
            c.drawRect(0f, 0f, w, h * 0.58f, auroraA)

            val cx2 = w * (0.78f - 0.50f * drift2)
            val cy2 = h * (0.08f + 0.05f * drift1)
            val r2 = maxOf(w * 0.85f, h * 0.36f)
            cBuf[0] = Pal.alpha(c2, a2 * auroraAlpha)
            cBuf[1] = Pal.alpha(c2, (a2 * 0.32f) * auroraAlpha)
            cBuf[2] = 0x00000000
            auroraB.shader = RadialGradient(cx2, cy2, r2, cBuf, stops3, Shader.TileMode.CLAMP)
            c.drawRect(0f, 0f, w, h * 0.54f, auroraB)
        }
    }
}

/** 4-point refined executive sparkle (Steel-Blue → Mint-Teal → Soft Indigo → Champagne). */
class GeminiSparkleView(ctx: Context) : View(ctx) {
    private val path = Path()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val colors = intArrayOf(0xFF5B8DEF.toInt(), 0xFF2DC68D.toInt(), 0xFF7C8CF8.toInt(), 0xFF38BDF8.toInt(), 0xFF5B8DEF.toInt())
    private val stops = floatArrayOf(0f, 0.25f, 0.50f, 0.75f, 1f)
    private val matrix = Matrix()
    private var lastW = 0f

    override fun onDraw(c: Canvas) {
        val w = width.toFloat(); val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        if (w != lastW) {
            lastW = w
            val cx = w / 2f; val cy = h / 2f
            path.reset()
            path.moveTo(cx, 0f)
            path.quadTo(cx, cy, w, cy)
            path.quadTo(cx, cy, cx, h)
            path.quadTo(cx, cy, 0f, cy)
            path.quadTo(cx, cy, cx, 0f)
            path.close()
            val sg = SweepGradient(cx, cy, colors, stops)
            matrix.setRotate(-45f, cx, cy)
            sg.setLocalMatrix(matrix)
            paint.shader = sg
        }
        c.drawPath(path, paint)
    }
}

/** Minimal 3-dot orbiting expressive thinking indicator (exact Gemini reply-loading glyph). */
class ThinkingDotsView(ctx: Context, private val k: Kit) : View(ctx) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Pal.TEXT }
    private var phase = 0f
    private val anim = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 1400; repeatCount = ValueAnimator.INFINITE; interpolator = LinearInterpolator()
        addUpdateListener { phase = it.animatedValue as Float; invalidate() }
    }

    fun start() { if (isAttachedToWindow && !anim.isRunning) anim.start() }
    fun stop() { if (anim.isRunning) anim.cancel() }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); if (visibility == VISIBLE) anim.start() }
    override fun onDetachedFromWindow() { anim.cancel(); super.onDetachedFromWindow() }
    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (visibility == VISIBLE && isAttachedToWindow) start() else stop()
    }

    override fun onDraw(c: Canvas) {
        val cx = width / 2f; val cy = height / 2f
        val orbit = k.dpf(5.5f)
        val baseR = k.dpf(2.1f)
        for (i in 0..2) {
            val a = (phase * 2.0 * PI) + i * (2.0 * PI / 3.0)
            val pulse = (0.72f + 0.28f * sin(a * 1.5)).toFloat()
            val x = cx + orbit * cos(a).toFloat()
            val y = cy + orbit * sin(a).toFloat()
            paint.alpha = (170 + 85 * pulse).toInt().coerceIn(0, 255)
            c.drawCircle(x, y, baseR * pulse, paint)
        }
    }
}

/** Minimalist 2-bar `=` sidebar toggle icon matching Gemini's top-left corner. */
class TwoBarMenuIcon(ctx: Context, private val k: Kit, color: Int = Pal.TEXT) : View(ctx) {
    private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = color; strokeWidth = k.dpf(2f); strokeCap = Paint.Cap.ROUND
    }
    override fun onDraw(c: Canvas) {
        val w = width.toFloat(); val h = height.toFloat()
        val halfW = k.dpf(9.5f); val gap = k.dpf(3.8f)
        val cx = w / 2f; val cy = h / 2f
        c.drawLine(cx - halfW, cy - gap, cx + halfW, cy - gap, p)
        c.drawLine(cx - halfW, cy + gap, cx + halfW, cy + gap, p)
    }
}

/** Text whose gradient slowly slides. */
class FlowingGradientText(ctx: Context) : TextView(ctx) {
    private val m = Matrix()
    private var shift = 0f
    private var shader: LinearGradient? = null
    private var shaderW = 0f
    private val anim = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 4000; repeatCount = ValueAnimator.INFINITE; interpolator = LinearInterpolator()
        addUpdateListener { shift = it.animatedValue as Float; invalidate() }
    }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); anim.start() }
    override fun onDetachedFromWindow() { anim.cancel(); super.onDetachedFromWindow() }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat().coerceAtLeast(1f)
        val g = shader?.takeIf { shaderW == w } ?: LinearGradient(0f, 0f, w * 2, 0f, Gem.COLORS, null, Shader.TileMode.MIRROR).also { shader = it; shaderW = w }
        m.setTranslate(-shift * w * 2, 0f); g.setLocalMatrix(m)
        paint.shader = g
        super.onDraw(canvas)
    }
}

/** Rounded border made of a rotating sweep gradient — glows around the input while the model is working. */
class GlowBorder(private val k: Kit, private val radiusDp: Float) : Drawable() {
    private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = k.dpf(2f) }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Pal.SURFACE }
    private val rect = RectF()
    private val m = Matrix()
    private var sweep: SweepGradient? = null
    private var sweepCx = Float.NaN
    private var sweepCy = Float.NaN
    var angle = 0f; set(v) { field = v; invalidateSelf() }
    var glow = 0f; set(v) { field = v; invalidateSelf() }

    override fun draw(c: Canvas) {
        rect.set(bounds); rect.inset(k.dpf(1f), k.dpf(1f))
        val r = k.dpf(radiusDp)
        c.drawRoundRect(rect, r, r, fill)
        if (glow <= 0f) {
            p.shader = null; p.color = Pal.LINE; p.alpha = 255
        } else {
            val cx = rect.centerX(); val cy = rect.centerY()
            val sg = sweep?.takeIf { sweepCx == cx && sweepCy == cy } ?: SweepGradient(cx, cy, Gem.COLORS, null).also { sweep = it; sweepCx = cx; sweepCy = cy }
            m.setRotate(angle, cx, cy); sg.setLocalMatrix(m)
            p.shader = sg; p.alpha = (255 * glow).toInt()
        }
        c.drawRoundRect(rect, r, r, p)
    }

    override fun setAlpha(alpha: Int) {}
    override fun setColorFilter(cf: ColorFilter?) {}
    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}

/** Three shimmering skeleton lines, shown until the first token arrives. */
class ShimmerLines(ctx: Context, private val k: Kit) : View(ctx) {
    private val p = Paint(Paint.ANTI_ALIAS_FLAG)
    private val m = Matrix()
    private val fracs = floatArrayOf(1f, 0.92f, 0.6f)
    private val colors = intArrayOf(Pal.alpha(Pal.BLUE, 0.18f), Pal.alpha(Gem.PINK, 0.45f), Pal.alpha(Pal.BLUE, 0.18f))
    private var shader: LinearGradient? = null
    private var shaderW = 0f
    private var t = 0f
    private val anim = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 1400; repeatCount = ValueAnimator.INFINITE; interpolator = LinearInterpolator()
        addUpdateListener { t = it.animatedValue as Float; invalidate() }
    }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); anim.start() }
    override fun onDetachedFromWindow() { anim.cancel(); super.onDetachedFromWindow() }
    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), k.dp(58))

    override fun onDraw(c: Canvas) {
        val w = width.toFloat().coerceAtLeast(1f)
        val g = shader?.takeIf { shaderW == w } ?: LinearGradient(0f, 0f, w, 0f, colors, null, Shader.TileMode.CLAMP).also { shader = it; shaderW = w }
        m.setTranslate(-w + t * w * 3, 0f); g.setLocalMatrix(m)
        p.shader = g
        val h = k.dpf(12); val gap = k.dpf(8); val r = h / 2
        for (i in fracs.indices) {
            val top = i * (h + gap)
            c.drawRoundRect(0f, top, w * fracs[i], top + h, r, r, p)
        }
    }
}

/**
 * Renders streamed markdown and fades in each new piece of text (~250 ms),
 * so answers "bloom" word by word instead of popping.
 */
class StreamingText(ctx: Context, private val k: Kit) : TextView(ctx) {
    private var full = ""
    private var revealedAt = LongArray(0)
    private var fader: ValueAnimator? = null

    init { k.style(this, "", 15.5f, Pal.TEXT, 400); setLineSpacing(0f, 1.35f); setTextIsSelectable(false) }

    fun update(text: String) {
        val now = System.currentTimeMillis()
        val old = revealedAt
        val keep = full.commonPrefixWith(text).length.coerceAtMost(old.size)
        revealedAt = LongArray(text.length) { i -> if (i < keep) old[i] else now }
        full = text
        render()
        if (fader?.isRunning != true) fader = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 300; addUpdateListener { render() }; start()
        }
    }

    override fun onDetachedFromWindow() { fader?.cancel(); fader = null; super.onDetachedFromWindow() }

    fun finish() { fader?.cancel(); fader = null; revealedAt = LongArray(full.length); render(); setTextIsSelectable(true) }

    private fun render() {
        val sb = Markdown.render(full, k)
        val now = System.currentTimeMillis()
        // Fade freshly arrived characters (cheap: one span per recent run).
        var i = 0
        while (i < full.length && i < sb.length) {
            val age = now - revealedAt.getOrElse(i) { 0 }
            if (age < 260) {
                var j = i
                while (j < full.length && j < sb.length && (now - revealedAt.getOrElse(j) { 0 }) < 260) j++
                val a = (age / 260f).coerceIn(0.15f, 1f)
                sb.setSpan(ForegroundColorSpan(Pal.alpha(Pal.TEXT, a)), i, j, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                i = j
            } else i++
        }
        text = sb
    }
}

/** Tiny markdown: **bold**, *italic*, `- ` bullets and `#` headings — enough for chat answers. */
object Markdown {
    fun render(src: String, k: Kit): SpannableStringBuilder {
        val out = SpannableStringBuilder()
        src.lines().forEachIndexed { li, raw ->
            if (li > 0) out.append('\n')
            var line = raw
            val heading = line.trimStart().startsWith("#")
            if (heading) line = line.trimStart().trimStart('#').trimStart()
            val bullet = Regex("""^\s*([-*•])\s+""").find(line)
            if (bullet != null) { out.append("  •  "); line = line.substring(bullet.range.last + 1) }
            val lineStart = out.length
            var i = 0
            while (i < line.length) {
                if (line.startsWith("**", i)) {
                    val end = line.indexOf("**", i + 2)
                    if (end > i) {
                        val s = out.length; out.append(line, i + 2, end)
                        out.setSpan(StyleSpan(Typeface.BOLD), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        i = end + 2; continue
                    } else { i += 2; continue }   // unfinished bold while streaming: hide the stars
                }
                if (line[i] == '*' && i + 1 < line.length && line[i + 1] != ' ') {
                    val end = line.indexOf('*', i + 1)
                    if (end > i) {
                        val s = out.length; out.append(line, i + 1, end)
                        out.setSpan(StyleSpan(Typeface.ITALIC), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        i = end + 1; continue
                    }
                }
                out.append(line[i]); i++
            }
            if (heading) out.setSpan(StyleSpan(Typeface.BOLD), lineStart, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        return out
    }
}

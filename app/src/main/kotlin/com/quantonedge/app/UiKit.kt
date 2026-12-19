package com.quantonedge.app

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.min

/**
 * The privacy promise, shown everywhere. Keep in sync with the manifest, PRIVACY.md and
 * OnDeviceOnlyTest: the portfolio never leaves the phone; every use of the internet is optional
 * and switched on by the user.
 */
object Privacy {
    const val BADGE = "🔒 Your portfolio stays on your phone · not advice"
    const val TITLE = "🔒 Your portfolio never leaves your phone"
    val POINTS = listOf(
        "No Accessibility Service, no screen reading, and no floating overlays — installs cleanly on every Android phone.",
        "The internet is used only for optional things you switch on: the one-time AI model download (huggingface.co); Zerodha's official read-only Kite MCP when you tap Connect Kite; and web lookups when you switch Web on.",
        "With Web on, only a company name or your search words go out — to DuckDuckGo for search and Yahoo Finance for prices. Amounts, quantities and identifiers are stripped from every query in code. Your holdings are never sent.",
        "The AI chat runs entirely on your phone (Gemma 4, on-device). Your questions and Kite's numbers are never uploaded to any AI service.",
        "Stored on this phone only: your settings, the hold periods you type in, your chat threads and memory notes. Private files, excluded from cloud backup and phone-to-phone transfer. New chat starts fresh; Memory → Erase clears the notes.",
        "No login, no account, no analytics, no ads, no trackers. Read-only Kite access — never places, modifies, or cancels orders.",
        "Uninstall = everything gone.",
    )
}

/**
 * QuantOnEdge Executive Color System (60–30–10 color harmony):
 *  - Dark ("Executive Slate"): deep cool ink-slate canvas, refined Steel-Blue accent, muted Mint-Emerald & Rose-Coral market semantics.
 *  - Light ("Executive Paper"): gallery porcelain canvas, crisp white cards, Royal Blue accent, Pine-Emerald & Crimson semantics.
 * Switched live via [apply] according to Dark / Light / System setting.
 */
object Pal {
    @JvmStatic var isLight: Boolean = false
        private set

    @JvmStatic var BG: Int = 0xFF090B10.toInt(); private set
    @JvmStatic var SURFACE: Int = 0xFF11151E.toInt(); private set
    @JvmStatic var ELEV: Int = 0xFF181E2B.toInt(); private set
    @JvmStatic var LINE: Int = 0xFF232B3B.toInt(); private set
    @JvmStatic var TEXT: Int = 0xFFF1F5F9.toInt(); private set
    @JvmStatic var MUTED: Int = 0xFF94A3B8.toInt(); private set
    @JvmStatic var DIM: Int = 0xFF64748B.toInt(); private set
    /** Cohesive cool institutional accent (Steel-Blue dark / Royal Blue light) — harmonises cleanly with green & red P&L. */
    @JvmStatic var BLUE: Int = 0xFF5B8DEF.toInt(); private set
    /** Contrasting foreground ink over solid [BLUE] buttons, Send arrow, and Chat FAB. */
    @JvmStatic var ON_ACCENT: Int = 0xFFFFFFFF.toInt(); private set
    @JvmStatic var GREEN: Int = 0xFF2DC68D.toInt(); private set
    @JvmStatic var RED: Int = 0xFFEB6B70.toInt(); private set
    @JvmStatic var SAFFRON: Int = 0xFFD9A043.toInt(); private set
    /** Analogous soft indigo accent for Task mode & secondary analytics. */
    @JvmStatic var VIOLET: Int = 0xFF7C8CF8.toInt(); private set

    // Adaptive surface helpers for composer, bubbles, menus & top chrome
    val COMPOSER_BG get() = if (isLight) 0xF7FFFFFF.toInt() else 0xED131823.toInt()
    val USER_BUBBLE get() = if (isLight) 0xFFE9EEF7.toInt() else 0xC4192030.toInt()
    val CHROME_PILL get() = if (isLight) 0xEEFFFFFF.toInt() else 0xEC090B10.toInt()
    val MENU_BG get() = if (isLight) 0xFFFFFFFF.toInt() else 0xFF141924.toInt()
    val SEND_IDLE_BG get() = if (isLight) 0xFFE2E8F0.toInt() else 0xFF1F2636.toInt()
    val SEND_IDLE_FG get() = if (isLight) 0xFF64748B.toInt() else 0xFF6B778F.toInt()
    val STOP_BG get() = if (isLight) 0xFFEEF1F6.toInt() else 0xFF161C29.toInt()
    val LIVE_CHAT_BG get() = if (isLight) 0xFF2563EB.toInt() else 0xFF2B4C8C.toInt()
    val LIVE_TASK_BG get() = if (isLight) 0xFF4F46E5.toInt() else 0xFF393A85.toInt()
    val dialogTheme get() = if (isLight) android.R.style.Theme_Material_Light_Dialog_Alert else android.R.style.Theme_Material_Dialog_Alert

    fun apply(ctx: Context, modeOverride: String? = null) {
        val mode = modeOverride ?: Prefs(ctx).themeMode
        val light = when (mode.lowercase()) {
            "light" -> true
            "dark" -> false
            else -> (ctx.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) != android.content.res.Configuration.UI_MODE_NIGHT_YES
        }
        setLight(light)
    }

    fun setLight(light: Boolean) {
        isLight = light
        if (light) {
            BG = 0xFFF7F8FA.toInt()
            SURFACE = 0xFFFFFFFF.toInt()
            ELEV = 0xFFEEF1F6.toInt()
            LINE = 0xFFDCE2EC.toInt()
            TEXT = 0xFF0F172A.toInt()
            MUTED = 0xFF475569.toInt()
            DIM = 0xFF64748B.toInt()
            BLUE = 0xFF2563EB.toInt()
            ON_ACCENT = 0xFFFFFFFF.toInt()
            GREEN = 0xFF158057.toInt()
            RED = 0xFFCC3843.toInt()
            SAFFRON = 0xFFB47B1E.toInt()
            VIOLET = 0xFF4F46E5.toInt()
        } else {
            BG = 0xFF090B10.toInt()
            SURFACE = 0xFF11151E.toInt()
            ELEV = 0xFF181E2B.toInt()
            LINE = 0xFF232B3B.toInt()
            TEXT = 0xFFF1F5F9.toInt()
            MUTED = 0xFF94A3B8.toInt()
            DIM = 0xFF64748B.toInt()
            BLUE = 0xFF5B8DEF.toInt()
            ON_ACCENT = 0xFFFFFFFF.toInt()
            GREEN = 0xFF2DC68D.toInt()
            RED = 0xFFEB6B70.toInt()
            SAFFRON = 0xFFD9A043.toInt()
            VIOLET = 0xFF7C8CF8.toInt()
        }
    }

    fun alpha(c: Int, a: Float) = (c and 0x00FFFFFF) or ((a * 255).toInt() shl 24)
    fun signed(v: Double) = if (v >= 0) GREEN else RED
}

/** Shared programmatic design system so every screen has cohesive depth, borders, and typography. */
class Kit(val ctx: Context) {
    private val density = ctx.resources.displayMetrics.density
    fun dp(v: Number): Int = (v.toFloat() * density).toInt()
    fun dpf(v: Number): Float = v.toFloat() * density

    fun face(weight: Int): Typeface = Typeface.create(Typeface.DEFAULT, weight, false)

    fun text(s: CharSequence = "", size: Float = 14f, color: Int = Pal.TEXT, weight: Int = 400) =
        TextView(ctx).apply { style(this, s, size, color, weight) }

    fun style(tv: TextView, s: CharSequence, size: Float, color: Int, weight: Int) = tv.apply {
        text = s; textSize = size; setTextColor(color); typeface = face(weight)
        fontFeatureSettings = "tnum"; includeFontPadding = false
    }

    /** Kite-style muted label ("Invested", "Current"). */
    fun label(s: String, color: Int = Pal.MUTED) = text(s, 13f, color, 400)

    fun caps(s: String, color: Int = Pal.MUTED) = text(s.uppercase(), 11f, color, 500).apply { letterSpacing = 0.08f }

    fun rounded(color: Int, radius: Float = 12f, stroke: Int? = null, strokeDp: Float = 1f) = GradientDrawable().apply {
        setColor(color); cornerRadius = dpf(radius)
        if (stroke != null) setStroke(dp(strokeDp), stroke)
    }

    fun gradient(start: Int, end: Int, radius: Float = 18f, stroke: Int? = null, strokeDp: Float = 1f,
                 orientation: GradientDrawable.Orientation = GradientDrawable.Orientation.TL_BR) =
        GradientDrawable(orientation, intArrayOf(start, end)).apply {
            cornerRadius = dpf(radius)
            if (stroke != null) setStroke(dp(strokeDp), stroke)
        }

    fun press(bg: Drawable?, radius: Float = 12f) =
        RippleDrawable(ColorStateList.valueOf(Pal.alpha(Pal.BLUE, 0.22f)), bg, rounded(0xFFFFFFFF.toInt(), radius))

    fun lp(w: Int, h: Int = WRAP_CONTENT, weight: Float = 0f) = LinearLayout.LayoutParams(w, h, weight)

    fun space(h: Int, w: Int = 1) = View(ctx).apply { layoutParams = LinearLayout.LayoutParams(dp(w), dp(h)) }

    fun divider(vMargin: Int = 12) = View(ctx).apply {
        setBackgroundColor(Pal.LINE)
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, 1).apply { topMargin = dp(vMargin); bottomMargin = dp(vMargin) }
    }

    fun row(gravity: Int = Gravity.CENTER_VERTICAL) = LinearLayout(ctx).apply { this.gravity = gravity }
    fun column() = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }

    // ---- chips & toggles (Kite filter-chip look) ----------------------------

    fun chip(label: String, onClick: () -> Unit) = text(label, 13f, Pal.TEXT, 400).apply {
        gravity = Gravity.CENTER
        setPadding(dp(12), dp(7), dp(12), dp(7))
        setOnClickListener { onClick() }
        styleChip(this, false)
    }

    fun styleChip(tv: TextView, selected: Boolean, color: Int = Pal.BLUE) {
        tv.background = press(
            if (selected) rounded(Pal.alpha(color, 0.16f), 10f, color)
            else rounded(Pal.BG, 10f, Pal.LINE), 10f,
        )
        tv.setTextColor(if (selected) color else Pal.TEXT)
    }

    /** Equal-width choice chips. */
    fun segmented(options: List<String>, selected: Int, onSelect: (Int) -> Unit): LinearLayout {
        val box = row()
        val views = options.map { s -> chip(s) {}.apply { maxLines = 2 } }
        fun paint(sel: Int) = views.forEachIndexed { i, v -> styleChip(v, i == sel) }
        views.forEachIndexed { i, v ->
            v.setOnClickListener { paint(i); onSelect(i) }
            box.addView(v, lp(0, WRAP_CONTENT, 1f).apply { if (i > 0) marginStart = dp(8) })
        }
        paint(selected)
        return box
    }

    /** Kite's top tabs: blue text + underline on the selected one ("Holdings | Positions"). */
    fun tabs(options: List<String>, selected: Int, onSelect: (Int) -> Unit): View {
        val box = row()
        val cols = options.map { s ->
            val t = text(s, 15f, Pal.MUTED, 500).apply { gravity = Gravity.CENTER; setPadding(dp(14), dp(10), dp(14), dp(8)) }
            val bar = View(ctx)
            val c = column().apply {
                gravity = Gravity.CENTER_HORIZONTAL
                addView(t, lp(WRAP_CONTENT))
                addView(bar, lp(dp(28), dp(2)))
                background = press(null, 6f)
            }
            Triple(c, t, bar)
        }
        fun paint(sel: Int) = cols.forEachIndexed { i, (_, t, bar) ->
            t.setTextColor(if (i == sel) Pal.BLUE else Pal.MUTED)
            bar.background = if (i == sel) rounded(Pal.BLUE, 2f) else null
        }
        cols.forEachIndexed { i, (c, _, _) ->
            c.setOnClickListener { paint(i); onSelect(i) }
            box.addView(c, lp(WRAP_CONTENT))
        }
        paint(selected)
        return android.widget.HorizontalScrollView(ctx).apply {
            isHorizontalScrollBarEnabled = false
            addView(box)
            post { cols.getOrNull(selected)?.first?.let { smoothScrollTo((it.left - dp(40)).coerceAtLeast(0), 0) } }
        }
    }

    fun states(on: Int, off: Int) = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(on, off),
    )

    fun switchRow(title: String, sub: String?, checked: Boolean, onChange: (Boolean) -> Unit): LinearLayout {
        val r = row().apply { setPadding(0, dp(8), 0, dp(8)) }
        val texts = column()
        texts.addView(text(title, 15f, Pal.TEXT))
        if (sub != null) texts.addView(text(sub, 12f, Pal.MUTED).apply { setPadding(0, dp(3), 0, 0) })
        r.addView(texts, lp(0, WRAP_CONTENT, 1f))
        val sw = Switch(ctx).apply {
            isChecked = checked
            thumbTintList = states(Pal.BLUE, Pal.MUTED)
            trackTintList = states(Pal.alpha(Pal.BLUE, 0.45f), Pal.LINE)
            setOnCheckedChangeListener { _, c -> onChange(c) }
        }
        r.addView(sw)
        r.setOnClickListener { sw.toggle() }
        return r
    }

    fun input(value: String, hint: String, numeric: Boolean = true, onText: (String) -> Unit): EditText =
        EditText(ctx).apply {
            setText(value); this.hint = hint
            textSize = 15f; setTextColor(Pal.TEXT); setHintTextColor(Pal.DIM)
            fontFeatureSettings = "tnum"
            inputType = if (numeric) InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            background = rounded(Pal.BG, 12f, Pal.LINE)
            setPadding(dp(14), dp(11), dp(14), dp(11))
            isSingleLine = true
            setSelectAllOnFocus(true)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun afterTextChanged(s: Editable?) = onText(s?.toString().orEmpty())
            })
        }

    fun button(label: String, primary: Boolean, onClick: () -> Unit) =
        text(label, 15f, if (primary) Pal.ON_ACCENT else Pal.BLUE, 600).apply {
            gravity = Gravity.CENTER
            setPadding(dp(18), dp(14), dp(18), dp(14))
            background = press(if (primary) rounded(Pal.BLUE, 12f) else rounded(Pal.ELEV, 12f, Pal.LINE), 12f)
            setOnClickListener { onClick() }
        }

    /** Borderless icon button. */
    fun iconButton(label: String, size: Float = 20f, color: Int = Pal.MUTED, onClick: () -> Unit) =
        text(label, size, color, 400).apply {
            gravity = Gravity.CENTER
            background = press(null, 999f)
            layoutParams = lp(dp(40), dp(40))
            setOnClickListener { onClick() }
        }

    /** Small pill tag badge. */
    fun tag(label: String, color: Int = Pal.BLUE) = text(label, 10.5f, color, 600).apply {
        letterSpacing = 0.06f
        background = rounded(Pal.alpha(color, 0.15f), 999f, Pal.alpha(color, 0.3f))
        setPadding(dp(9), dp(4), dp(9), dp(4))
    }

    /** Elevated neutral card with subtle hairline border. */
    fun card(content: LinearLayout.() -> Unit): LinearLayout = column().apply {
        background = rounded(Pal.SURFACE, 20f, Pal.alpha(Pal.LINE, 0.7f))
        setPadding(dp(18), dp(16), dp(18), dp(16))
        content()
    }

    /** Settings section card with a refined uppercase kicker. */
    fun section(title: String, content: LinearLayout.() -> Unit): LinearLayout = card {
        addView(caps(title, Pal.MUTED))
        addView(space(10))
        content()
    }

    /** Two-up "Invested | Current" style figure pair. */
    fun pair(lLabel: String, rLabel: String): Pair<Pair<TextView, TextView>, LinearLayout> {
        val l = column(); val r = column().apply { gravity = Gravity.END }
        val lv = text("", 18f, Pal.TEXT, 400); val rv = text("", 18f, Pal.TEXT, 400).apply { gravity = Gravity.END }
        l.addView(label(lLabel)); l.addView(space(6)); l.addView(lv)
        r.addView(label(rLabel).apply { gravity = Gravity.END }); r.addView(space(6)); r.addView(rv)
        val box = row(Gravity.TOP)
        box.addView(l, lp(0, WRAP_CONTENT, 1f)); box.addView(r, lp(0, WRAP_CONTENT, 1f))
        return (lv to rv) to box
    }
}

/** Text painted with a horizontal gradient. */
class GradientText(ctx: Context) : TextView(ctx) {
    var colors: IntArray? = null
        set(v) { field = v; invalidate() }

    override fun onDraw(canvas: Canvas) {
        val c = colors
        paint.shader = if (c == null) null else {
            val left = totalPaddingLeft.toFloat()
            LinearGradient(left, 0f, left + paint.measureText(text.toString()), 0f, c, null, Shader.TileMode.CLAMP)
        }
        super.onDraw(canvas)
    }
}

/** Diverging bar: green grows right of centre for gains, red grows left for losses. */
class BarView(ctx: Context, private val k: Kit) : View(ctx) {
    var pct = 0.0
    var maxAbs = 20.0
    var picked = false
        set(v) { field = v; invalidate() }
    private val p = Paint(Paint.ANTI_ALIAS_FLAG)

    override fun onDraw(c: Canvas) {
        val h = k.dpf(if (picked) 6 else 4)
        val cy = height / 2f
        val mid = width / 2f
        val r = h / 2
        p.color = Pal.alpha(Pal.LINE, 0.8f)
        c.drawRoundRect(0f, cy - h / 2, width.toFloat(), cy + h / 2, r, r, p)
        p.color = Pal.DIM
        c.drawRect(mid - 1, cy - h, mid + 1, cy + h, p)
        val len = (min(1.0, abs(pct) / maxAbs) * mid).toFloat().coerceAtLeast(r * 2)
        p.color = Pal.signed(pct)
        p.alpha = if (picked) 255 else 190
        if (pct >= 0) c.drawRoundRect(mid, cy - h / 2, mid + len, cy + h / 2, r, r, p)
        else c.drawRoundRect(mid - len, cy - h / 2, mid, cy + h / 2, r, r, p)
    }
}

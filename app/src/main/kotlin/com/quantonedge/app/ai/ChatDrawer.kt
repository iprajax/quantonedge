package com.quantonedge.app.ai

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import com.quantonedge.app.Kit
import com.quantonedge.app.Pal

/**
 * Full-screen OLED black left sidebar matching Gemini's Material 3 Expressive navigation:
 *  - Clean top header ("QuantOnEdge" + inline search toggle + close)
 *  - Monochrome-icon utility rows (Kite, Market pulse, What-If calculator, Models & data, Memory, Commands)
 *  - Pinned & recent chats (long-press to pin, rename or delete)
 *  - Pinned bottom bar: circular #1E1F22 Settings gear button on bottom-left + expressive blue "✎ Chat" pill FAB on bottom-right
 */
@SuppressLint("ViewConstructor")
class ChatDrawer(
    ctx: Context,
    private val k: Kit,
    private val library: ChatLibrary,
    private val currentId: () -> String?,
    private val onNew: () -> Unit,
    private val onOpen: (String) -> Unit,
    private val onDelete: (String) -> Unit,
    private val onSettings: () -> Unit,
    private val placesProvider: () -> List<Place>,
) : FrameLayout(ctx) {

    data class Place(
        val icon: String,
        val label: String,
        val badge: String? = null,
        val badgeColor: Int = Pal.MUTED,
        val onClick: () -> Unit,
    )

    private val panel = FrameLayout(ctx).apply {
        setBackgroundColor(Pal.BG)
        isClickable = true
        isFocusable = true
    }
    private val contentCol = k.column()
    private val titleHeader = k.row(Gravity.CENTER_VERTICAL)
    private val searchHeader = k.row(Gravity.CENTER_VERTICAL).apply { visibility = GONE }
    private val search = EditText(ctx)
    private val navBox = k.column()
    private val chats = k.column()
    private var shown = false
    private var searching = false
    private val filterRun = Runnable { fill() }
    private val panelW get() = resources.displayMetrics.widthPixels

    init {
        visibility = GONE

        // ---- 1. Top Header Bar (matches Gemini: title left, search + close right) ----
        titleHeader.apply {
            setPadding(k.dp(24), k.dp(12), k.dp(12), k.dp(14))
            addView(k.text("QuantOnEdge", 23f, Pal.TEXT, 500), k.lp(0, WRAP_CONTENT, 1f))
            addView(Icons.button(ctx, k, "search", Pal.TEXT, "Search chats", 23, 46) { setSearchMode(true) })
            addView(Icons.button(ctx, k, "close", Pal.TEXT, "Close", 23, 46) { close() }.apply {
                layoutParams = k.lp(k.dp(46), k.dp(46)).apply { marginStart = k.dp(4) }
            })
        }

        // Inline search mode bar
        searchHeader.apply {
            setPadding(k.dp(16), k.dp(10), k.dp(12), k.dp(12))
            val pill = k.row(Gravity.CENTER_VERTICAL).apply {
                background = k.rounded(Pal.ELEV, 999f, Pal.LINE, 1f)
                setPadding(k.dp(14), 0, k.dp(8), 0)
                addView(ImageView(ctx).apply { setImageResource(Icons.res("search")); Icons.tint(this, Pal.MUTED) }, k.lp(k.dp(19), k.dp(19)))
                addView(search.apply {
                    k.style(this, "", 16f, Pal.TEXT, 400)
                    hint = "Search chats"
                    setHintTextColor(Pal.DIM)
                    background = null
                    inputType = InputType.TYPE_CLASS_TEXT
                    maxLines = 1
                    setPadding(k.dp(10), k.dp(10), k.dp(8), k.dp(10))
                    addTextChangedListener(object : android.text.TextWatcher {
                        override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                        override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                        override fun afterTextChanged(e: android.text.Editable?) {
                            removeCallbacks(filterRun)
                            postDelayed(filterRun, if (e.isNullOrBlank()) 0L else 90L)
                        }
                    })
                }, k.lp(0, WRAP_CONTENT, 1f))
            }
            addView(pill, k.lp(0, k.dp(46), 1f))
            addView(Icons.button(ctx, k, "close", Pal.TEXT, "Close search", 22, 46) { setSearchMode(false) }, k.lp(k.dp(46), k.dp(46)).apply { marginStart = k.dp(4) })
        }

        contentCol.addView(titleHeader, k.lp(MATCH_PARENT))
        contentCol.addView(searchHeader, k.lp(MATCH_PARENT))

        // ---- 2. Scrollable Body (utility items + Chats list + quiet footer) ----
        val scrollBody = k.column().apply { setPadding(0, k.dp(4), 0, k.dp(104)) }
        scrollBody.addView(navBox, k.lp(MATCH_PARENT))
        scrollBody.addView(chats, k.lp(MATCH_PARENT))
        scrollBody.addView(k.text("On-device only · chats stay on this phone", 12.5f, Pal.DIM).apply {
            setPadding(k.dp(24), k.dp(22), k.dp(24), k.dp(8))
        }, k.lp(MATCH_PARENT))

        contentCol.addView(ScrollView(ctx).apply {
            isVerticalScrollBarEnabled = false
            clipToPadding = false
            addView(scrollBody)
        }, k.lp(MATCH_PARENT, 0, 1f))

        panel.addView(contentCol, LayoutParams(MATCH_PARENT, MATCH_PARENT))

        // ---- 3. Pinned Bottom Floating Bar (Settings gear circle + Periwinkle-Blue "✎ Chat" pill FAB) ----
        val bottomFade = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(Pal.alpha(Pal.BG, 0f), Pal.alpha(Pal.BG, 0.85f), Pal.BG),
        )
        val bottomBar = k.row(Gravity.CENTER_VERTICAL).apply {
            background = bottomFade
            setPadding(k.dp(20), k.dp(28), k.dp(20), k.dp(18))

            // Circular Settings gear button (bottom-left)
            val settingsBtn = Icons.button(ctx, k, "settings", Pal.TEXT, "Settings", 24, 52) {
                close(); onSettings()
            }.apply {
                background = k.press(k.rounded(Pal.ELEV, 999f, Pal.LINE, 1f), 999f)
            }
            addView(settingsBtn, k.lp(k.dp(52), k.dp(52)))

            addView(View(ctx), k.lp(0, 1, 1f))

            // Brand-accent "✎ Chat" pill FAB (bottom-right)
            val chatFab = k.row(Gravity.CENTER_VERTICAL).apply {
                background = k.press(k.rounded(Pal.BLUE, 999f), 999f)
                elevation = k.dpf(6)
                setPadding(k.dp(20), k.dp(14), k.dp(22), k.dp(14))
                addView(ImageView(ctx).apply {
                    setImageResource(Icons.res("edit"))
                    Icons.tint(this, Pal.ON_ACCENT)
                }, k.lp(k.dp(20), k.dp(20)).apply { marginEnd = k.dp(10) })
                addView(k.text("Chat", 16.5f, Pal.ON_ACCENT, 600))
                contentDescription = "New chat"
                setOnClickListener { close(); onNew() }
            }
            addView(chatFab, k.lp(WRAP_CONTENT, k.dp(52)))
        }
        panel.addView(bottomBar, LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))

        addView(panel, LayoutParams(MATCH_PARENT, MATCH_PARENT))

        // Swipe left to close cleanly
        var x0 = 0f
        var dragging = false
        panel.setOnTouchListener { _, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { x0 = e.rawX; dragging = false }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - x0
                    if (dx < -k.dp(16)) dragging = true
                    if (dragging) panel.translationX = dx.coerceAtMost(0f)
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (dragging) {
                        if (e.rawX - x0 < -k.dp(84)) close()
                        else panel.animate().translationX(0f).setDuration(180).setInterpolator(DecelerateInterpolator(2f)).start()
                    }
                    dragging = false
                }
            }
            false
        }
    }

    val isOpen get() = shown
    /** Called whenever the drawer closes, however it was closed. */
    var onClosed: () -> Unit = {}

    fun open() {
        if (shown) return
        shown = true
        visibility = VISIBLE
        setSearchMode(false, focus = false)
        fillPlaces()
        fill()
        panel.translationX = -panelW.toFloat()
        panel.animate().translationX(0f).setDuration(260).setInterpolator(DecelerateInterpolator(2.2f)).start()
    }

    fun close() {
        if (!shown) return
        if (searching) { setSearchMode(false, focus = false) }
        shown = false
        removeCallbacks(filterRun)
        onClosed()
        hideIme()
        panel.animate().translationX(-panelW.toFloat()).setDuration(210).setInterpolator(DecelerateInterpolator(1.8f))
            .withEndAction { visibility = GONE }.start()
    }

    private fun setSearchMode(on: Boolean, focus: Boolean = true) {
        searching = on
        titleHeader.visibility = if (on) GONE else VISIBLE
        searchHeader.visibility = if (on) VISIBLE else GONE
        if (on) {
            search.setText("")
            if (focus) {
                search.requestFocus()
                post { context.getSystemService(InputMethodManager::class.java)?.showSoftInput(search, InputMethodManager.SHOW_IMPLICIT) }
            }
        } else {
            search.setText("")
            hideIme()
        }
        fill()
    }

    private fun hideIme() {
        context.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(search.windowToken, 0)
    }

    private fun fillPlaces() {
        navBox.removeAllViews()
        val iconColor = Pal.alpha(Pal.TEXT, 0.90f)
        for (p in placesProvider()) {
            navBox.addView(k.row(Gravity.CENTER_VERTICAL).apply {
                background = k.press(null, 16f)
                setPadding(k.dp(24), k.dp(14), k.dp(24), k.dp(14))
                minimumHeight = k.dp(52)
                addView(ImageView(context).apply {
                    setImageResource(Icons.res(p.icon))
                    Icons.tint(this, iconColor)
                }, k.lp(k.dp(22), k.dp(22)).apply { marginEnd = k.dp(20) })
                addView(k.text(p.label, 17f, Pal.TEXT, 400).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END }, k.lp(0, WRAP_CONTENT, 1f))
                if (!p.badge.isNullOrBlank()) {
                    addView(k.text(p.badge, 13f, p.badgeColor, 500).apply { setPadding(k.dp(10), 0, 0, 0) })
                }
                setOnClickListener { close(); p.onClick() }
            }, k.lp(MATCH_PARENT))
        }
    }

    /** Lists the chats (pinned, then recent), filtered by the search words. */
    private fun fill() {
        val q = search.text.toString()
        navBox.visibility = if (searching && q.isNotBlank()) GONE else VISIBLE
        chats.removeAllViews()
        val list = library.search(q)
        if (list.isEmpty()) {
            header("Chats")
            chats.addView(k.text(if (q.isBlank()) "Your chats will show up here." else "No chats match “$q”.", 15f, Pal.DIM).apply {
                setPadding(k.dp(24), k.dp(8), k.dp(24), 0)
            })
            return
        }
        val pinned = list.filter { it.pinned }
        val recent = list.filterNot { it.pinned }
        if (pinned.isNotEmpty()) { header("Pinned"); pinned.forEach(::chat) }
        if (recent.isNotEmpty()) { header("Chats"); recent.forEach(::chat) }
    }

    private fun header(t: String) = chats.addView(k.text(t, 15f, Pal.MUTED, 400).apply {
        setPadding(k.dp(24), k.dp(24), k.dp(24), k.dp(8))
    })

    private fun chat(m: ChatLibrary.Meta) {
        val on = m.id == currentId()
        val r = k.row(Gravity.CENTER_VERTICAL).apply {
            background = k.press(if (on) k.rounded(Pal.ELEV, 999f) else null, 999f)
            setPadding(k.dp(16), k.dp(12), k.dp(16), k.dp(12))
            minimumHeight = k.dp(48)
            if (m.pinned) addView(ImageView(context).apply {
                setImageResource(Icons.res("pin")); Icons.tint(this, Pal.BLUE)
            }, k.lp(k.dp(16), k.dp(16)).apply { marginEnd = k.dp(12) })
            addView(k.text(m.title, 16f, if (on) Pal.TEXT else Pal.alpha(Pal.TEXT, 0.90f), if (on) 600 else 400).apply {
                maxLines = 1; ellipsize = TextUtils.TruncateAt.END
            }, k.lp(0, WRAP_CONTENT, 1f))
            addView(k.text(ago(m.updated), 12f, Pal.DIM).apply { setPadding(k.dp(10), 0, 0, 0) })
            contentDescription = "Open chat: ${m.title}"
            setOnClickListener { close(); onOpen(m.id) }
            setOnLongClickListener { performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS); options(m); true }
        }
        chats.addView(r, k.lp(MATCH_PARENT).apply { marginStart = k.dp(10); marginEnd = k.dp(10) })
    }

    private fun options(m: ChatLibrary.Meta) {
        val items = arrayOf(if (m.pinned) "Unpin" else "Pin", "Rename", "Delete")
        AlertDialog.Builder(context, Pal.dialogTheme).setTitle(m.title).setItems(items) { _, i ->
            when (i) {
                0 -> { library.pin(m.id, !m.pinned); fill() }
                1 -> rename(m)
                2 -> AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert)
                    .setMessage("Delete “${m.title}”? It's removed from this phone and can't be brought back.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Delete") { _, _ -> onDelete(m.id); fill() }.show()
            }
        }.show()
    }

    private fun rename(m: ChatLibrary.Meta) {
        val field = EditText(context).apply { setText(m.title); setSelection(text.length); setTextColor(Pal.TEXT); setPadding(k.dp(20), k.dp(12), k.dp(20), k.dp(12)) }
        AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert).setTitle("Rename chat").setView(field)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ -> library.rename(m.id, field.text.toString()); fill() }.show()
    }

    private fun ago(t: Long): String {
        val m = ((System.currentTimeMillis() - t) / 60_000).coerceAtLeast(0)
        return when {
            m < 1 -> "now"
            m < 60 -> "${m}m"
            m < 60 * 24 -> "${m / 60}h"
            m < 60 * 24 * 7 -> "${m / 1440}d"
            else -> java.time.Instant.ofEpochMilli(t).atZone(java.time.ZoneId.systemDefault()).toLocalDate()
                .let { "${it.dayOfMonth} ${it.month.name.take(3).lowercase().replaceFirstChar { c -> c.uppercase() }}" }
        }
    }
}

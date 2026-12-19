package com.quantonedge.app.ai

import android.app.Dialog
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import com.quantonedge.app.Kit
import com.quantonedge.app.Pal

/**
 * Gemini Material 3 Expressive bottom sheet for the `+` tools drawer and voice picker:
 *  - Optional top row of 3 rounded-square quick-action tiles (#1B1C20, 24dp radius, monochrome icon + label)
 *  - Clean 2-line monochrome vector icon list rows (no emoji clutter)
 */
object Sheet {
    data class Tile(val iconName: String, val label: String, val active: Boolean = false, val go: () -> Unit)
    data class Item(val icon: String, val title: String, val desc: String, val trailing: String? = null, val iconName: String? = null, val go: () -> Unit)

    fun show(ctx: Context, k: Kit, title: String?, items: List<Item>, tiles: List<Tile> = emptyList()) {
        val d = Dialog(ctx)
        val col = k.column().apply {
            background = GradientDrawable().apply {
                setColor(Pal.MENU_BG)
                val r = k.dpf(28f)
                cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
            }
            setPadding(k.dp(16), k.dp(10), k.dp(16), k.dp(24))
        }
        // Drag handle
        col.addView(
            View(ctx).apply { background = k.rounded(Pal.LINE, 999f) },
            k.lp(k.dp(36), k.dp(4)).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = k.dp(16) },
        )

        // Optional top quick-action rounded-square tiles
        if (tiles.isNotEmpty()) {
            val tileRow = k.row(Gravity.CENTER_VERTICAL).apply { setPadding(0, 0, 0, k.dp(14)) }
            tiles.forEachIndexed { idx, tile ->
                val card = FrameLayout(ctx).apply {
                    background = k.press(k.rounded(Pal.ELEV, 24f, if (tile.active) Pal.alpha(Pal.GREEN, 0.45f) else Pal.LINE, 1f), 24f)
                    setOnClickListener { d.dismiss(); tile.go() }
                }
                val inner = k.column().apply {
                    gravity = Gravity.CENTER
                    setPadding(k.dp(10), k.dp(18), k.dp(10), k.dp(16))
                    addView(ImageView(ctx).apply {
                        setImageResource(Icons.res(tile.iconName))
                        Icons.tint(this, if (tile.active) Pal.GREEN else Pal.TEXT)
                    }, k.lp(k.dp(24), k.dp(24)))
                    addView(k.text(tile.label, 14f, Pal.TEXT, 400).apply {
                        gravity = Gravity.CENTER_HORIZONTAL
                        setPadding(0, k.dp(10), 0, 0); maxLines = 1
                    }, k.lp(MATCH_PARENT))
                }
                card.addView(inner, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.CENTER))
                if (tile.active) {
                    card.addView(
                        View(ctx).apply { background = k.rounded(Pal.GREEN, 999f) },
                        FrameLayout.LayoutParams(k.dp(7), k.dp(7), Gravity.TOP or Gravity.END).apply {
                            topMargin = k.dp(12); marginEnd = k.dp(12)
                        },
                    )
                }
                tileRow.addView(card, k.lp(0, WRAP_CONTENT, 1f).apply {
                    if (idx > 0) marginStart = k.dp(10)
                })
            }
            col.addView(tileRow, k.lp(MATCH_PARENT))
        } else {
            title?.let {
                col.addView(k.text(it, 13.5f, Pal.MUTED, 500).apply { setPadding(k.dp(8), 0, k.dp(8), k.dp(10)) })
            }
        }

        // Clean 2-line monochrome icon list rows (matches Gemini's Create images / Videos / Canvas list)
        items.forEach { it ->
            val row = k.row(Gravity.CENTER_VERTICAL).apply {
                background = k.press(null, 18f)
                setPadding(k.dp(8), k.dp(13), k.dp(8), k.dp(13))
                setOnClickListener { _ -> d.dismiss(); it.go() }
            }
            if (it.iconName != null) {
                row.addView(ImageView(ctx).apply {
                    setImageResource(Icons.res(it.iconName))
                    Icons.tint(this, Pal.alpha(Pal.TEXT, 0.88f))
                }, k.lp(k.dp(24), k.dp(24)).apply { marginEnd = k.dp(18) })
            } else {
                row.addView(k.text(it.icon, 18f, Pal.TEXT).apply {
                    gravity = Gravity.CENTER
                    background = k.rounded(Pal.alpha(Pal.TEXT, 0.06f), 999f)
                }, k.lp(k.dp(36), k.dp(36)).apply { marginEnd = k.dp(14) })
            }
            row.addView(k.column().apply {
                addView(k.text(it.title, 16.5f, Pal.TEXT, 400))
                if (it.desc.isNotBlank()) {
                    addView(k.text(it.desc, 13.5f, Pal.MUTED).apply {
                        setPadding(0, k.dp(2), 0, 0); setLineSpacing(0f, 1.25f)
                    })
                }
            }, k.lp(0, WRAP_CONTENT, 1f))
            it.trailing?.let { t ->
                val isPos = t.startsWith("On") || t.startsWith("Connected")
                row.addView(k.text(t, 12.5f, if (isPos) Pal.GREEN else Pal.MUTED, 500).apply {
                    setPadding(k.dp(10), 0, 0, 0)
                })
            }
            col.addView(row, k.lp(MATCH_PARENT))
        }
        // a long list (a chat's pages) scrolls inside the sheet instead of running off the screen
        val bg = col.background; col.background = null
        d.setContentView(object : android.widget.ScrollView(ctx) {
            override fun onMeasure(w: Int, h: Int) = super.onMeasure(w, MeasureSpec.makeMeasureSpec((resources.displayMetrics.heightPixels * 0.72).toInt(), MeasureSpec.AT_MOST))
        }.apply { background = bg; clipToOutline = true; isVerticalScrollBarEnabled = false; overScrollMode = View.OVER_SCROLL_NEVER; addView(col) })
        d.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setLayout(MATCH_PARENT, WRAP_CONTENT); setGravity(Gravity.BOTTOM)
            setWindowAnimations(android.R.style.Animation_InputMethod)
            addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND); setDimAmount(0.54f)
        }
        d.show()
    }
}

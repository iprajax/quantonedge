package com.quantonedge.app.ai

import android.content.Context
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import com.quantonedge.app.Kit
import com.quantonedge.app.Pal

/** Markdown blocks the chat renders natively. Parsing is pure and unit-tested. */
object Md {
    sealed class Block {
        data class Para(val text: String) : Block()
        data class Heading(val text: String, val level: Int) : Block()
        data class Bullets(val items: List<String>, val ordered: Boolean) : Block()
        data class Table(val header: List<String>, val rows: List<List<String>>) : Block()
        data class Code(val text: String) : Block()
        data class Quote(val text: String) : Block()
        object Divider : Block()
    }

    private val HR = Regex("""^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$""")
    private val RULE = Regex("""^\s*([-*_])\s*\1\s*\1[\s\-*_]*$""")
    private fun cells(line: String) = line.trim().trim('|').split('|').map { it.trim() }

    fun parse(src: String): List<Block> {
        val out = mutableListOf<Block>()
        val lines = src.replace("\r", "").lines()
        var i = 0
        val para = StringBuilder()
        fun flush() { if (para.isNotBlank()) out += Block.Para(para.toString().trim()); para.setLength(0) }
        while (i < lines.size) {
            val l = lines[i]
            val t = l.trim()
            when {
                t.isEmpty() -> { flush(); i++ }
                t.startsWith("```") -> {
                    flush(); val code = StringBuilder(); i++
                    while (i < lines.size && !lines[i].trim().startsWith("```")) { code.appendLine(lines[i]); i++ }
                    i++; out += Block.Code(code.toString().trimEnd())
                }
                t.startsWith("#") -> { flush(); val n = t.takeWhile { it == '#' }.length; out += Block.Heading(t.drop(n).trim(), n.coerceIn(1, 3)); i++ }
                RULE.matches(t) -> { flush(); out += Block.Divider; i++ }
                t.startsWith(">") -> { flush(); out += Block.Quote(t.removePrefix(">").trim()); i++ }
                t.startsWith("|") && i + 1 < lines.size && HR.matches(lines[i + 1]) -> {
                    flush(); val header = cells(t); i += 2
                    val rows = mutableListOf<List<String>>()
                    while (i < lines.size && lines[i].trim().startsWith("|")) { rows += cells(lines[i]); i++ }
                    out += Block.Table(header, rows)
                }
                Regex("""^\s*([-*•])\s+""").containsMatchIn(l) || Regex("""^\s*\d+[.)]\s+""").containsMatchIn(l) -> {
                    flush(); val ordered = Regex("""^\s*\d+[.)]\s+""").containsMatchIn(l)
                    val items = mutableListOf<String>()
                    val item = Regex("""^\s*(?:[-*•]|\d+[.)])\s+""")
                    while (i < lines.size) {
                        if (item.containsMatchIn(lines[i])) { items += lines[i].replace(item, ""); i++ }
                        // a blank line between items doesn't end the list ("1. A\n\n2. B" is one list)
                        else if (lines[i].isBlank() && lines.drop(i + 1).firstOrNull { it.isNotBlank() }?.let { item.containsMatchIn(it) } == true) i++
                        else break
                    }
                    out += Block.Bullets(items, ordered)
                }
                else -> { if (para.isNotEmpty()) para.append(' '); para.append(t); i++ }
            }
        }
        flush()
        return out
    }

    /** Plain text with markers removed (same rules as [inline]); pure, for tests and copy. */
    fun plain(src: String): String {
        var t = src.replace(Regex("""\*\*(.+?)\*\*"""), "$1").replace(Regex("""`([^`]+)`"""), "$1")
            .replace(Regex("""(?<![\w*])\*([^*\s][^*]*)\*"""), "$1")
        t = t.replace("**", "")
        return t
    }

    /** Inline: **bold**, *italic*, `code`. Unfinished markers while streaming are hidden, not shown raw. */
    /** [label](cmd:/command) — written by the planner and the model for next steps. */
    val ACTION = Regex("""\[([^\]\n]{1,80})]\(cmd:([^)\n]{1,120})\)""")
    /** [label](entity:TYPE:ID) — explicit typed entity hyperlink (web href concept). */
    val ENTITY_LINK = Regex("""\[([^\]\n]{1,80})]\(entity:([A-Z]+):([^)\n]{1,60})\)""")

    fun inline(src: String, accent: Int = Pal.TEXT): SpannableStringBuilder {
        val out = SpannableStringBuilder(); var i = 0
        while (i < src.length) {
            when {
                src.startsWith("**", i) -> {
                    val end = src.indexOf("**", i + 2)
                    if (end > i) { val s = out.length; out.append(src, i + 2, end)
                        out.setSpan(StyleSpan(Typeface.BOLD), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        out.setSpan(ForegroundColorSpan(accent), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); i = end + 2 } else i += 2
                }
                // action links: [label](cmd:/command) — a next step the user can tap
                src[i] == '[' && ACTION.find(src, i)?.range?.first == i -> {
                    val m = ACTION.find(src, i)!!; val s = out.length
                    out.append("▸ ").append(m.groupValues[1])
                    out.setSpan(Actions.span(m.groupValues[2].trim()), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); i = m.range.last + 1
                }
                // typed entity links: [label](entity:IPO:ATOMBERG) — web-style href for financial entities
                src[i] == '[' && ENTITY_LINK.find(src, i)?.range?.first == i -> {
                    val m = ENTITY_LINK.find(src, i)!!; val s = out.length
                    val label = m.groupValues[1]
                    val type = runCatching { StockOntology.EntityType.valueOf(m.groupValues[2]) }.getOrDefault(StockOntology.EntityType.COMPANY)
                    val id = m.groupValues[3].trim()
                    val entity = StockOntology.resolve(id) ?: StockOntology.Entity(id, type, label, symbol = if (type == StockOntology.EntityType.STOCK) id else null)
                    out.append(label)
                    out.setSpan(Tickers.entitySpan(entity), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); i = m.range.last + 1
                }
                // citation markers like [2] point at the numbered sources card
                src[i] == '[' && Regex("""^\[\d{1,2}]""").containsMatchIn(src.substring(i, minOf(src.length, i + 4))) -> {
                    val end = src.indexOf(']', i); val s = out.length; out.append(src, i, end + 1)
                    out.setSpan(ForegroundColorSpan(Pal.BLUE), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    out.setSpan(StyleSpan(Typeface.BOLD), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    out.setSpan(android.text.style.RelativeSizeSpan(0.85f), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); i = end + 1
                }
                src[i] == '`' -> {
                    val end = src.indexOf('`', i + 1)
                    if (end > i) { val s = out.length; out.append(src, i + 1, end)
                        out.setSpan(TypefaceSpan("monospace"), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        out.setSpan(BackgroundColorSpan(Pal.alpha(Pal.LINE, 0.8f)), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); i = end + 1 } else i++
                }
                src[i] == '*' && i + 1 < src.length && src[i + 1] != ' ' && (i == 0 || !src[i - 1].isLetterOrDigit()) -> {
                    val end = src.indexOf('*', i + 1)
                    if (end > i) { val s = out.length; out.append(src, i + 1, end)
                        out.setSpan(StyleSpan(Typeface.ITALIC), s, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); i = end + 1 } else i++
                }
                else -> { out.append(src[i]); i++ }
            }
        }
        return Tickers.linkify(out) as SpannableStringBuilder
    }
}

/**
 * Native renderer for streamed markdown: paragraphs, headings, lists, real tables (grid with
 * dividers, horizontally scrollable), code and quotes. Re-renders only changed blocks; new
 * blocks fade in.
 */
class MarkdownView(ctx: Context, private val k: Kit) : LinearLayout(ctx) {
    private var blocks: List<Md.Block> = emptyList()
    private var full = ""

    init { orientation = VERTICAL }

    fun update(text: String) {
        if (text == full) return
        full = text
        val next = Md.parse(text)
        var same = 0
        while (same < blocks.size && same < next.size && blocks[same] == next[same]) same++
        // Fast path during token streaming: update the trailing TextView in place when only its text grew.
        if (same == next.size - 1 && blocks.size == next.size && childCount == next.size) {
            val prev = blocks[same]; val cur = next[same]; val child = getChildAt(same) as? TextView
            val nextText = when {
                prev is Md.Block.Para && cur is Md.Block.Para -> cur.text
                prev is Md.Block.Quote && cur is Md.Block.Quote -> cur.text
                prev is Md.Block.Heading && cur is Md.Block.Heading && prev.level == cur.level && cur.level < 3 -> cur.text
                else -> null
            }
            if (child != null && nextText != null) {
                val s = Md.inline(nextText)
                child.text = s
                if (s.getSpans(0, s.length, android.text.style.ClickableSpan::class.java).isNotEmpty()) {
                    if (child.movementMethod !is android.text.method.LinkMovementMethod) {
                        child.setTextIsSelectable(false)
                        child.movementMethod = android.text.method.LinkMovementMethod.getInstance()
                    }
                }
                blocks = next
                return
            }
        }
        val prevSize = blocks.size
        // keep unchanged blocks; rebuild from the first changed one
        while (childCount > same) removeViewAt(childCount - 1)
        for (idx in same until next.size) {
            val b = next[idx]
            val prev = next.getOrNull(idx - 1)
            val v = view(b)
            val topDp = when {
                childCount == 0 -> 0
                b is Md.Block.Heading && b.level == 3 -> 18
                b is Md.Block.Heading -> 16
                prev is Md.Block.Heading && prev.level == 3 -> 6
                prev is Md.Block.Heading -> 8
                else -> 12
            }
            addView(v, LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = k.dp(topDp) })
            if (idx >= prevSize) { v.alpha = 0f; v.animate().alpha(1f).setDuration(220).start() }
        }
        blocks = next
    }

    val plain: String get() = full

    private fun tv(s: CharSequence, size: Float = 16.5f, color: Int = Pal.TEXT, weight: Int = 400) =
        k.text(s, size, color, weight).apply {
            setLineSpacing(0f, 1.48f)
            // tickers are tap targets; text with them uses link handling, the rest stays selectable
            if (s is Spanned && s.getSpans(0, s.length, android.text.style.ClickableSpan::class.java).isNotEmpty()) movementMethod = android.text.method.LinkMovementMethod.getInstance()
            else setTextIsSelectable(true)
        }

    private fun view(b: Md.Block): View = when (b) {
        is Md.Block.Para -> tv(Md.inline(b.text))
        is Md.Block.Heading -> if (b.level == 3) {
            // Readability section header: subtle cobalt accent bar + tracked uppercase section label
            k.row(Gravity.CENTER_VERTICAL).apply {
                addView(View(context).apply { background = k.rounded(Pal.BLUE, 99f) }, k.lp(k.dp(3), k.dp(13)).apply { marginEnd = k.dp(8) })
                addView(k.text(Md.plain(b.text).uppercase(), 11.5f, Pal.BLUE, 700).apply { letterSpacing = 0.07f }, k.lp(0, WRAP_CONTENT, 1f))
            }
        } else {
            tv(Md.inline(b.text), if (b.level == 1) 19.5f else 17.5f, Pal.TEXT, 600)
        }
        is Md.Block.Divider -> View(context).apply {
            setBackgroundColor(Pal.alpha(Pal.LINE, 0.75f))
            layoutParams = LayoutParams(MATCH_PARENT, k.dp(1))
        }
        is Md.Block.Quote -> tv(Md.inline(b.text), 15f, Pal.MUTED).apply {
            background = k.rounded(Pal.SURFACE, 12f, Pal.LINE); setPadding(k.dp(14), k.dp(10), k.dp(14), k.dp(10))
        }
        is Md.Block.Code -> HorizontalScrollView(context).apply {
            background = k.rounded(Pal.SURFACE, 14f, Pal.LINE)
            addView(k.text(b.text, 13.5f, Pal.TEXT).apply { typeface = Typeface.MONOSPACE; setPadding(k.dp(14), k.dp(12), k.dp(14), k.dp(12)) })
        }
        is Md.Block.Bullets -> k.column().apply {
            b.items.forEachIndexed { i, item ->
                val r = k.row(Gravity.TOP).apply { setPadding(0, if (i == 0) 0 else k.dp(12), 0, 0) }
                r.addView(k.text(if (b.ordered) "${i + 1}." else "◦", 16.5f, if (b.ordered) Pal.TEXT else Pal.alpha(Pal.TEXT, 0.82f), if (b.ordered) 500 else 400).apply { setLineSpacing(0f, 1.48f) }, k.lp(k.dp(24)))
                r.addView(tv(Md.inline(item)), k.lp(0, WRAP_CONTENT, 1f))
                addView(r, k.lp(MATCH_PARENT))
            }
        }
        is Md.Block.Table -> table(b)
    }

    private fun table(t: Md.Block.Table): View {
        // Gemini 4 Neon editorial borderless table: pure OLED canvas, bold headers, subtle hairline row dividers
        val cols = maxOf(t.header.size, t.rows.maxOfOrNull { it.size } ?: 0)
        val grid = k.column()
        fun rowView(cells: List<String>, header: Boolean): View {
            val r = k.row(Gravity.TOP)
            for (c in 0 until cols) {
                val txt = cells.getOrElse(c) { "" }
                val numeric = Regex("""^[−\-+]?₹?[\d,]+(\.\d+)?%?$""").matches(txt.replace("*", "").trim())
                val cellText = Md.inline(txt)
                val firstCol = c == 0
                r.addView(k.text(cellText, 15f, Pal.TEXT, if (header || firstCol) 600 else 400).apply {
                    setPadding(if (firstCol) 0 else k.dp(14), k.dp(if (header) 10 else 13), k.dp(12), k.dp(if (header) 10 else 13))
                    setLineSpacing(0f, 1.32f)
                    if (numeric && !header) gravity = Gravity.END
                    if (cellText.getSpans(0, cellText.length, android.text.style.ClickableSpan::class.java).isNotEmpty()) {
                        movementMethod = android.text.method.LinkMovementMethod.getInstance()
                    }
                }, k.lp(k.dp(if (firstCol) 136 else 132)))
            }
            return r
        }
        grid.addView(rowView(t.header, true))
        t.rows.forEach { row ->
            grid.addView(View(context).apply { setBackgroundColor(Pal.LINE) }, k.lp(MATCH_PARENT, 1))
            grid.addView(rowView(row, false))
        }
        return HorizontalScrollView(context).apply { isHorizontalScrollBarEnabled = false; addView(grid) }
    }
}

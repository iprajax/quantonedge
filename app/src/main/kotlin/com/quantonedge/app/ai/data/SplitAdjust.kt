package com.quantonedge.app.ai.data

import com.google.gson.JsonParser
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Corporate actions, from NSE's own records, applied to the price history.
 *
 * NSE's daily file gives a stock's previous close as it traded, not adjusted for an action that goes ex the next
 * morning, so on an ex-date the stored history shows a fall of 50% (1:1 bonus) or 80% (5:1 split) that never happened
 * to anyone's money. This works out each action's ratio from NSE's own figures and, only where that day's move matches
 * it, divides the prices before the ex-date by the ratio — the usual backward adjustment: today's prices stay the real
 * traded closes.
 *  - Split or bonus: the stated ratio.
 *  - Rights issue: previous close ÷ the theoretical ex-rights price, from the stated ratio and issue price (face value + premium).
 *  - Dividend: previous close ÷ (previous close − the dividend); only a large one can move a day enough to be matched.
 *  - Demerger: NSE's previous close ÷ the price its special pre-open session set on the ex-date, both from that day's NSE file.
 */
object SplitAdjust {
    /**
     * [factor] is the fixed share ratio of a split or bonus (1.0 when there is none); [faceValue] prices a rights
     * issue; [dayRatio] is a demerger's previous close ÷ ex-date open from NSE's file for that day (0 once read without a
     * price), filled in once it is read.
     */
    data class Action(val symbol: String, val exDate: LocalDate, val factor: Double, val subject: String,
                      val faceValue: Double = Double.NaN, val dayRatio: Double = Double.NaN) {
        val isDemerger get() = DEMERGER.containsMatchIn(subject)
    }

    private val NSE_DATE = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)
    private val BONUS = Regex("""(?i)\bbonus\s+(\d+)\s*:\s*(\d+)""")
    private val SPLIT = Regex("""(?i)\b(?:split|sub-?division)\b.*?\bfrom\s+(?:rs\.?|re\.?|inr)?\s*([\d.]+)\s*/?-?.*?\bto\s+(?:rs\.?|re\.?|inr)?\s*([\d.]+)""")
    /** Bonus preference shares or debentures don't change the equity share count. */
    private val NOT_EQUITY = Regex("""(?i)\b(?:ncrps|preference|debentures?|ncds?|warrants?)\b""")
    private val RIGHTS = Regex("""(?i)\brights\s+(\d+)\s*:\s*(\d+)\s*@\s*premium\s*(?:rs\.?|re\.?|inr)?\s*([\d.]+)""")
    private val DIVIDEND = Regex("""(?i)dividend\s*-?\s*(?:rs\.?|re\.?|inr)\s*([\d.]+)\s*per\s*share""")
    private val DEMERGER = Regex("""(?i)\bde-?merger\b""")
    /** How far after the ex-date the move can show: a stock that didn't trade on the ex-date moves on its next trading day. */
    private const val SHIFT_DAYS = 7L

    /** Shares held after the action for each share before it (2.0 for a 1:1 bonus or a 2-for-1 split), or null. */
    fun factor(subject: String): Double? {
        if (NOT_EQUITY.containsMatchIn(subject)) return null
        var f = 1.0
        BONUS.find(subject)?.let { m -> val a = m.groupValues[1].toDouble(); val b = m.groupValues[2].toDouble(); if (a > 0 && b > 0) f *= (a + b) / b }
        SPLIT.find(subject)?.let { m -> val from = m.groupValues[1].toDoubleOrNull(); val to = m.groupValues[2].toDoubleOrNull(); if (from != null && to != null && to > 0 && from > to) f *= from / to }
        return f.takeIf { it > 1.0001 && it < 101 }
    }

    /**
     * The ratio for a stock whose previous close was [prev]: the fixed split/bonus ratio times the price-dependent
     * rights, dividend and demerger ratios. 1.0 when nothing applies.
     */
    fun ratio(a: Action, prev: Double): Double {
        if (NOT_EQUITY.containsMatchIn(a.subject) || prev <= 0) return a.factor
        var f = a.factor
        RIGHTS.find(a.subject)?.let { m ->
            val new = m.groupValues[1].toDouble(); val held = m.groupValues[2].toDouble()
            val issue = (a.faceValue.takeIf { !it.isNaN() } ?: return@let) + (m.groupValues[3].toDoubleOrNull() ?: return@let)
            if (new > 0 && held > 0 && issue < prev) f *= prev / ((held * prev + new * issue) / (held + new))
        }
        DIVIDEND.findAll(a.subject).forEach { m -> m.groupValues[1].toDoubleOrNull()?.takeIf { it > 0 && it < prev }?.let { f *= prev / (prev - it) } }
        if (a.isDemerger && a.dayRatio > 1) f *= a.dayRatio
        return f
    }

    /** Whether the record can carry a ratio once prices are known (rights, dividend, demerger) or already does (split, bonus). */
    private fun usable(subject: String) = !NOT_EQUITY.containsMatchIn(subject) &&
        (factor(subject) != null || RIGHTS.containsMatchIn(subject) || DIVIDEND.containsMatchIn(subject) || DEMERGER.containsMatchIn(subject))

    /** The actions in a corporates-corporateActions response that can change the price history. */
    fun parse(json: String): List<Action> = runCatching {
        val root = JsonParser.parseString(json)
        val arr = if (root.isJsonArray) root.asJsonArray else root.asJsonObject.getAsJsonArray("data") ?: return emptyList()
        arr.mapNotNull { e ->
            val o = e.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
            val subject = o.get("subject")?.takeIf { !it.isJsonNull }?.asString?.trim().orEmpty()
            val sym = o.get("symbol")?.takeIf { !it.isJsonNull }?.asString?.trim()?.uppercase().orEmpty()
            val day = runCatching { LocalDate.parse(o.get("exDate").asString.trim(), NSE_DATE) }.getOrNull() ?: return@mapNotNull null
            if (sym.isEmpty() || !usable(subject)) return@mapNotNull null
            val face = o.get("faceVal")?.takeIf { !it.isJsonNull }?.asString?.trim()?.toDoubleOrNull() ?: Double.NaN
            Action(sym, day, factor(subject) ?: 1.0, subject.replace(Regex("""\s+"""), " ").take(120), face)
        }
    }.getOrDefault(emptyList())

    /**
     * Adjusts [p] in place and returns the actions it applied, each with the ratio used. An action applies on the
     * ex-date, or the stock's first trading day after it, only when that day's stored move is the drop the ratio implies
     * (within 25 points either way once adjusted), so a day NSE already adjusted, or a ratio that doesn't match the
     * prices, is left alone. Actions go oldest first, so each one reads the previous close as it traded.
     */
    fun apply(p: Panel, actions: Collection<Action>): List<Action> {
        if (actions.isEmpty() || p.days == 0) return emptyList()
        val applied = ArrayList<Action>()
        for ((key, same) in actions.groupBy { it.symbol to it.exDate }.entries.sortedBy { it.key.second }) {
            val s = p.of(key.first) ?: continue
            var d = java.util.Collections.binarySearch(p.dates, key.second).let { if (it >= 0) it else -it - 1 }
            while (d < p.days && p.ret[s][d].isNaN() && !p.dates[d].isAfter(key.second.plusDays(SHIFT_DAYS))) d++
            if (d <= 0 || d >= p.days || p.dates[d].isAfter(key.second.plusDays(SHIFT_DAYS))) continue
            val r = p.ret[s][d].toDouble()
            if (r.isNaN() || r > -0.15) continue
            val prev = p.adj[s][d] / (1 + r)
            // two records on one day (a bonus with a split) move the price once, by both ratios
            val f = same.distinctBy { it.subject }.fold(1.0) { a, x -> a * ratio(x, prev) }
            if (f < 1.0001) continue
            val fixed = (1 + r) * f - 1
            if (kotlin.math.abs(fixed) > 0.25) continue
            p.ret[s][d] = fixed.toFloat()
            val row = p.adj[s]
            for (i in 0 until d) if (!row[i].isNaN()) row[i] = (row[i] / f).toFloat()
            applied += same.first().copy(factor = f)
        }
        return applied
    }

    /** One line per action, for the phone's small local file. */
    fun encode(list: List<Action>): String = list.joinToString("\n") {
        "${it.symbol}\t${it.exDate}\t${it.factor}\t${it.subject.replace('\t', ' ')}\t${it.faceValue}\t${it.dayRatio}" }
    fun decode(text: String): List<Action> = text.lineSequence().mapNotNull { l ->
        val f = l.split('\t'); if (f.size < 4) return@mapNotNull null
        runCatching { Action(f[0], LocalDate.parse(f[1]), f[2].toDouble(), f[3], f.getOrNull(4)?.toDoubleOrNull() ?: Double.NaN, f.getOrNull(5)?.toDoubleOrNull() ?: Double.NaN) }.getOrNull()
    }.toList()
}

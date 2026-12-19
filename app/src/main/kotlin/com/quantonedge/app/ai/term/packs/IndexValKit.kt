package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.Fetch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.ln
import kotlin.math.sqrt

/** Shared reading of NSE's index history (close, P/E, P/B, yield) for the index valuation commands. */
internal object IndexValKit {
    const val NEED = "Index valuations come from NSE's daily index file kept on your phone. Download the market history (3 years gives full valuation bands)."
    const val SRC = "NSE index file (your copy)"
    const val METHOD = "NSE's own daily index closes, P/E, P/B and dividend yield (nsearchives daily index file), kept on this phone; each index is read over " +
        "its last 3 years (or what is stored). A percentile is the share of those trading days with a lower reading than today's. " +
        "Indices NSE never publishes a P/E for (bond, VIX, leveraged, futures) are left out."
    private val DF = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.US)
    fun d(x: LocalDate): String = x.format(DF)
    fun f1(v: Double) = String.format(Locale.US, "%.1f", v)
    fun f2(v: Double) = String.format(Locale.US, "%.2f", v)
    fun f0(v: Double) = String.format(Locale.US, "%.0f", v)
    fun ord(p: Double): String { if (p < 0.5) return "lowest"; if (p >= 99.5) return "highest"; val n = p.toInt().coerceIn(1, 100); val s = if (n % 100 in 11..13) "th" else when (n % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }; return "$n$s" }

    /** One index over its stored window (≤ 3 years), oldest first. */
    class Ix(val name: String, val days: List<Sectors.IndexDay>) {
        val last get() = days.last()
        val series by lazy { Sectors.Series(days.map { it.date to it.close }) }
        val pes by lazy { days.mapNotNull { it.pe?.takeIf { v -> v > 0 } } }
        val pbs by lazy { days.mapNotNull { it.pb?.takeIf { v -> v > 0 } } }
        val dys by lazy { days.mapNotNull { it.dy?.takeIf { v -> v > 0 } } }
        /** The last day on or before [date]. */
        fun at(date: LocalDate): Sectors.IndexDay? = days.lastOrNull { !it.date.isAfter(date) }
        fun change(p: Sectors.Period, asOf: LocalDate = last.date): Double? = series.change(p, asOf)?.times(100)
        fun change(from: LocalDate, to: LocalDate): Double? = series.change(from, to)?.times(100)
    }

    /** Every equity index with stored history: NSE published a P/E for it at least once. */
    suspend fun load(f: Fetch): Map<String, Ix> = f.indexHistory().mapNotNull { (name, raw) ->
        val days = raw.sortedBy { it.date }
        if (days.isEmpty() || days.none { (it.pe ?: 0.0) > 0 }) return@mapNotNull null
        val from = days.last().date.minusYears(3)
        name to Ix(name, days.filter { !it.date.isBefore(from) })
    }.toMap()

    private fun norm(s: String) = s.lowercase().replace("nifty", "").replace("index", "").replace("&", "and").replace(Regex("[^a-z0-9]"), "")

    /** "it", "Nifty IT", "midcap 150", "next50", "psu bank" → the NSE index name among [names]. */
    fun resolve(arg: String, names: Collection<String>): String? {
        val q = arg.trim(); if (q.isEmpty()) return null
        val n = norm(q).ifEmpty { if (q.lowercase().contains("nifty")) "50" else return null }
        names.firstOrNull { norm(it) == n }?.let { return it }
        Sectors.find(q)?.let { s -> names.firstOrNull { it == s.index }?.let { return it } }
        return names.filter { norm(it).startsWith(n) }.minByOrNull { it.length }
    }

    private val WORDS = listOf("Financial Services" to "Fin Svcs", "Consumer Durables" to "Durables", "Healthcare Index" to "Healthcare", "Private Bank" to "Pvt Bank",
        "Dividend Opportunities" to "Div Opp", "India Consumption" to "Consumption", "Low Volatility" to "LowVol", "Low-Volatility" to "LowVol",
        "Equal Weight" to "EqWt", "Infrastructure" to "Infra", "Total Market" to "Total Mkt", "Momentum" to "Mom", "Quality" to "Qual",
        "Services Sector" to "Services", "Commodities" to "Commod", "India " to "", "Smallcap" to "Small", "Midcap" to "Mid", "Microcap" to "Micro")

    /** A chart label that fits a phone: "Nifty100 Low Volatility 30" → "100 LowVol 30", "Nifty Bank" → "Bank". */
    fun short(name: String): String {
        var s = name.replace(Regex("^(?i)nifty\\s*"), "")
        WORDS.forEach { (a, b) -> s = s.replace(a, b, ignoreCase = true) }
        s = s.replace(Regex("\\s+"), " ").trim()
        if (s.length <= 4 && s.first().isDigit()) s = "Nifty $s"
        return if (s.length > 14) s.take(13).trimEnd() + "…" else s
    }

    private val BROAD = Regex("""(?i)^nifty\s*(50|100|200|500|1000|next 50|next 100|total market|largemidcap 250|midcap (50|100|150|select)|midsmallcap 400|smallcap (50|100|250|500)|microcap 250)$""")
    private val STRATEGY = Regex("""(?i)alpha|momentum|quality|value|low[- ]volatility|equal|dividend|multifactor|beta|growth 50|liquid 15|flexicap""")
    private val SECTORS = Sectors.ALL.map { it.index }.toSet()
    fun group(name: String) = when { BROAD.matches(name) -> "broad"; name in SECTORS -> "sector"; STRATEGY.containsMatchIn(name) -> "strategy"; else -> "thematic" }

    /** "" → broad and sector indices; "broad" / "sector" / "strategy" / "thematic" / "all" → that group. Returns (label, indices). */
    fun universe(all: Map<String, Ix>, arg: String): Pair<String, List<Ix>> {
        val a = arg.trim().lowercase()
        val g = when { a.startsWith("broad") -> "broad"; a.startsWith("sect") -> "sector"; a.startsWith("strat") || a.startsWith("factor") -> "strategy"
            a.startsWith("them") -> "thematic"; a == "all" || a == "every" -> "all"; else -> "" }
        val list = all.values.filter { ix -> when (g) { "all" -> true; "" -> group(ix.name) in setOf("broad", "sector"); else -> group(ix.name) == g } }
        val label = when (g) { "" -> "broad & sector indices"; "all" -> "all NSE equity indices"; "sector" -> "sector indices"; else -> "$g indices" }
        return label to list
    }

    fun isGroupWord(arg: String) = Regex("""(?i)^(broad|sectors?|sectoral|strateg(y|ies)|factors?|thematic|themes?|all|every)$""").matches(arg.trim())

    fun quantile(sorted: List<Double>, q: Double): Double {
        if (sorted.size == 1) return sorted[0]
        val pos = q * (sorted.size - 1); val i = pos.toInt().coerceAtMost(sorted.size - 2)
        return sorted[i] + (sorted[i + 1] - sorted[i]) * (pos - i)
    }

    /** Where [now] sits in [values]: percentiles of the distribution and today's rank (share of days below, ties count half). */
    class Band(values: List<Double>, val now: Double) {
        private val s = values.sorted()
        val n = s.size
        val min = s.first(); val max = s.last()
        val p5 = quantile(s, .05); val p10 = quantile(s, .10); val p25 = quantile(s, .25); val med = quantile(s, .5)
        val p75 = quantile(s, .75); val p90 = quantile(s, .90); val p95 = quantile(s, .95)
        val pct = (s.count { it < now } + s.count { it == now } / 2.0) / n * 100
        fun rank(v: Double) = (s.count { it < v } + s.count { it == v } / 2.0) / n * 100
    }

    fun band(values: List<Double>, now: Double?): Band? = if (values.size >= 20 && now != null && now > 0) Band(values, now) else null

    /** Annualised volatility of daily log returns over the last [n] sessions ending at [end] (inclusive), in %. */
    fun vol(ix: Ix, n: Int = 250, end: Int = ix.days.size - 1): Double? {
        if (end < n) return null
        val r = (end - n + 1..end).map { ln(ix.days[it].close / ix.days[it - 1].close) }
        val m = r.average()
        return sqrt(r.sumOf { (it - m) * (it - m) } / (r.size - 1)) * sqrt(252.0) * 100
    }

    /** Running fall from the peak (%, ≤ 0) for each day. */
    fun drawdown(ix: Ix): List<Double> { var peak = 0.0; return ix.days.map { peak = maxOf(peak, it.close); (it.close / peak - 1) * 100 } }

    /** Index earnings per unit implied by NSE's own numbers: level ÷ P/E. */
    fun eps(d: Sectors.IndexDay): Double? = d.pe?.takeIf { it > 0 }?.let { d.close / it }
}

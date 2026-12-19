package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.sqrt

/** The sector-rotation pack's own maths: weekly closes, the rotation graph, aligned daily returns, member breadth and turnover. */
internal object SectorRotationKit {
    const val BENCH = Sectors.BENCHMARK

    private val SHORT = mapOf(
        "Nifty Private Bank" to "Pvt Bank", "Nifty Financial Services" to "Fin Serv", "Nifty Healthcare Index" to "Health",
        "Nifty Consumer Durables" to "Durables", "Nifty Infrastructure" to "Infra", "Nifty Commodities" to "Commod.",
    )
    /** A label short enough for a chart on a phone: "Fin Serv", "Durables". */
    fun label(s: Sectors.Sector) = SHORT[s.index] ?: s.short

    /** Twelve sectors that are not mostly re-cuts of each other (Private Bank sits inside Bank, Oil & Gas inside Energy…). */
    val DISTINCT = listOf("Nifty Bank", "Nifty PSU Bank", "Nifty IT", "Nifty Auto", "Nifty Pharma", "Nifty FMCG", "Nifty Consumer Durables",
        "Nifty Metal", "Nifty Energy", "Nifty Realty", "Nifty Media", "Nifty Infrastructure")

    private val DF = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.US)
    private val MF = DateTimeFormatter.ofPattern("MMM yyyy", Locale.US)
    fun d(x: LocalDate): String = x.format(DF)
    fun mon(x: LocalDate): String = x.format(MF)
    fun f1(v: Double) = String.format(Locale.US, "%.1f", v)
    fun f2(v: Double) = String.format(Locale.US, "%.2f", v)
    /** 1 → "1st", 22 → "22nd", 13 → "13th". */
    fun ord(n: Int) = "$n" + if (n % 100 in 11..13) "th" else when (n % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
    fun pts(v: Double) = (if (v > 0) "+" else if (v < 0) "−" else "") + f1(kotlin.math.abs(v)) + " pts"

    /** Every sector named in [arg] ("bank it auto", "psu bank, metal"); the longest phrase wins, so "private bank" is not also "bank". */
    fun named(arg: String): List<Sectors.Sector> {
        var rest = " " + arg.lowercase() + " "
        val found = HashSet<Sectors.Sector>()
        Sectors.ALL.flatMap { s -> (s.words + s.short.lowercase() + label(s).lowercase()).map { it to s } }.sortedByDescending { it.first.length }.forEach { (w, s) ->
            val re = Regex("""(?<![a-z&])${Regex.escape(w)}(?![a-z])""")
            if (re.containsMatchIn(rest)) { found += s; rest = re.replace(rest, " ") }
        }
        return Sectors.ALL.filter { it in found }
    }

    /** The last close of each calendar week (Monday to Sunday), oldest first. */
    fun weekly(points: List<Pair<LocalDate, Double>>): List<Pair<LocalDate, Double>> = points.groupBy { it.first.with(DayOfWeek.MONDAY) }.values.map { it.last() }

    private fun ema(xs: List<Double>, n: Int): List<Double> {
        val k = 2.0 / (n + 1); var e = xs.first()
        return xs.map { x -> e += k * (x - e); e }
    }

    data class Rrg(val date: LocalDate, val ratio: Double, val mom: Double, val rs: Double)
    enum class Quad(val label: String, val tone: String, val color: String) {
        LEADING("Leading", "up", "green"), WEAKENING("Weakening", "warn", "saffron"), LAGGING("Lagging", "down", "red"), IMPROVING("Improving", "blue", "blue")
    }
    const val RRG_METHOD = "Relative rotation, this app's own open calculation on weekly closes (each week's last session): RS = sector index ÷ Nifty 50 × 100; " +
        "RS-Ratio = 100 × EMA(RS, 5 weeks) ÷ EMA(RS, 20 weeks) (above 100 = the sector's relative trend is rising); " +
        "RS-Momentum = 100 × RS-Ratio ÷ RS-Ratio four weeks earlier (above 100 = that trend is speeding up). " +
        "Quadrants: Leading (both ≥ 100), Weakening (ratio ≥ 100, momentum < 100), Lagging (both < 100), Improving (ratio < 100, momentum ≥ 100). " +
        "It is not the trademarked JdK RS-Ratio formula, whose exact smoothing is unpublished."

    /** The rotation path of [sector] against [bench], one point a week, from the 25th week of shared history on. */
    fun rrg(sector: Sectors.Series, bench: Sectors.Series): List<Rrg> {
        val rs = weekly(sector.points).mapNotNull { (d, c) -> bench.at(d)?.second?.takeIf { it > 0 && c > 0 }?.let { d to c / it * 100 } }
        if (rs.size < 30) return emptyList()
        val fast = ema(rs.map { it.second }, 5); val slow = ema(rs.map { it.second }, 20)
        val ratio = fast.indices.map { 100 * fast[it] / slow[it] }
        return (24 until rs.size).map { i -> Rrg(rs[i].first, ratio[i], 100 * ratio[i] / ratio[i - 4], rs[i].second) }
    }
    fun quad(r: Rrg) = when { r.ratio >= 100 && r.mom >= 100 -> Quad.LEADING; r.ratio >= 100 -> Quad.WEAKENING; r.mom >= 100 -> Quad.IMPROVING; else -> Quad.LAGGING }
    /** How many weeks in a row the path has been in its current quadrant. */
    fun weeksIn(path: List<Rrg>): Int { val q = quad(path.last()); return path.asReversed().takeWhile { quad(it) == q }.size }

    /** Daily returns of each series over the last [days] sessions that all of them share. */
    fun returns(series: Map<String, Sectors.Series>, days: Int): Map<String, DoubleArray> {
        val maps = series.mapValues { it.value.points.toMap() }
        val dates = series.values.first().points.map { it.first }.filter { d -> maps.values.all { d in it } }.takeLast(days + 1)
        if (dates.size < 3) return emptyMap()
        return maps.mapValues { (_, m) -> DoubleArray(dates.size - 1) { i -> m.getValue(dates[i + 1]) / m.getValue(dates[i]) - 1 } }
    }
    fun corr(a: DoubleArray, b: DoubleArray): Double {
        val ma = a.average(); val mb = b.average(); var sab = 0.0; var saa = 0.0; var sbb = 0.0
        for (i in a.indices) { val x = a[i] - ma; val y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y }
        return if (saa == 0.0 || sbb == 0.0) 0.0 else sab / sqrt(saa * sbb)
    }
    fun beta(a: DoubleArray, m: DoubleArray): Double {
        val ma = a.average(); val mm = m.average(); var c = 0.0; var v = 0.0
        for (i in a.indices) { c += (a[i] - ma) * (m[i] - mm); v += (m[i] - mm) * (m[i] - mm) }
        return if (v == 0.0) 0.0 else c / v
    }
    fun vol(a: DoubleArray): Double { val m = a.average(); return sqrt(a.sumOf { (it - m) * (it - m) } / (a.size - 1)) * sqrt(252.0) }

    /** The last session of each month in [dates] (the latest session counts as its month's end). */
    fun monthEnds(dates: List<LocalDate>): List<LocalDate> = dates.filterIndexed { i, x -> i == dates.size - 1 || dates[i + 1].month != x.month }

    /** Share of a sector's members (found in the panel) that close above their [n]-day average on session [day]: (above, measured). */
    fun above(p: Panel, members: List<Int>, day: Int, n: Int): Pair<Int, Int> {
        var up = 0; var m = 0
        for (s in members) {
            val px = p.adj[s].getOrNull(day)?.takeIf { !it.isNaN() } ?: continue
            val avg = Market.sma(p, s, day, n) ?: continue
            m++; if (px > avg) up++
        }
        return up to m
    }

    /** Traded value (₹) of [stocks] over the [n] sessions ending at [day]. */
    fun turnover(p: Panel, stocks: Collection<Int>, day: Int, n: Int): Double {
        var t = 0.0
        for (s in stocks) for (i in maxOf(0, day - n + 1)..day) { val v = p.value[s][i]; if (!v.isNaN()) t += v }
        return t
    }
}

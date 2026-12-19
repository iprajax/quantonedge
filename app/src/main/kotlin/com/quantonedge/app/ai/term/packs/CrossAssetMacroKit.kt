package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.GlobalKit
import com.quantonedge.app.ai.term.GlobalWorldBank
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Series
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import java.util.TreeMap
import kotlin.math.abs
import kotlin.math.sqrt

/** Shared pieces of the cross-asset pack: quote-feed closes keyed by week or month, rupee conversion, return maths, World Bank peers. */
internal object CrossAssetMacroKit {
    const val SOURCE = GlobalKit.SOURCE
    const val USDINR = "USDINR=X"

    /** [usd]: quoted in US dollars, so converted to rupees with USD/INR of the same week or month. */
    class Asset(val symbol: String, val name: String, val short: String, val color: String, val usd: Boolean = false)

    val NIFTY = Asset("^NSEI", "Nifty 50", "Nifty", "blue")
    val GOLD = Asset("GC=F", "Gold (₹)", "Gold", "saffron", true)
    val SILVER = Asset("SI=F", "Silver (₹)", "Silver", "slate", true)
    val BRENT = Asset("BZ=F", "Brent crude (₹)", "Crude", "amber", true)
    val COPPER = Asset("HG=F", "Copper (₹)", "Copper", "rose", true)
    val DOLLAR = Asset(USDINR, "US dollar", "Dollar", "teal")
    val SPX = Asset("^GSPC", "S&P 500 (₹)", "S&P", "violet", true)
    val BTC = Asset("BTC-USD", "Bitcoin (₹)", "BTC", "pink", true)

    /** A dated run of closes, oldest first. */
    class Line(val asset: Asset, val t: List<LocalDate>, val v: List<Double>) {
        val size get() = v.size
        val last get() = v.last()
        /** Percent change over the last [back] periods (whole line when it is shorter). */
        fun change(back: Int): Double = (last / v[maxOf(0, size - 1 - back)] - 1) * 100
        fun returns(): List<Double> = v.zipWithNext { a, b -> b / a - 1 }
        fun tail(n: Int) = Line(asset, t.takeLast(n), v.takeLast(n))
        /** Annualised volatility in percent from the line's period returns. */
        fun vol(perYear: Int) = Quant.stdev(returns()) * sqrt(perYear.toDouble()) * 100
        /** Deepest fall from a running peak, in percent (≤ 0). */
        fun maxFall(): Double { var peak = v.first(); var worst = 0.0; v.forEach { peak = maxOf(peak, it); worst = minOf(worst, (it / peak - 1) * 100) }; return worst }
        fun offHigh() = (last / v.max() - 1) * 100
    }

    suspend fun charts(f: Fetch, symbols: Collection<String>, range: String, interval: String): Map<String, String> = coroutineScope {
        symbols.distinct().map { s -> async { s to f.chart(s, range, interval) } }.awaitAll().toMap()
    }

    /**
     * Weekly closes keyed by the Monday of their week; a later bar in the same week (the feed's running bar for this week) replaces an earlier one.
     * Asian markets stamp a week's bar late on the Sunday before in Indian time, so dates are moved a day forward before keying.
     */
    fun keyed(json: String): TreeMap<LocalDate, Double>? {
        val s = Series.parse(json) ?: return null
        val out = TreeMap<LocalDate, Double>()
        s.dates.indices.forEach { i -> if (s.close[i] > 0) out[s.dates[i].plusDays(1).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))] = s.close[i] }
        return out.takeIf { it.size >= 2 }
    }

    /** The date of the newest bar in a chart reply. */
    fun asOf(json: String): LocalDate? = Series.parse(json)?.dates?.lastOrNull()

    /** One asset's weekly closes in rupees: dollar-quoted assets are multiplied by USD/INR of the same week; weeks missing either are dropped. */
    fun line(a: Asset, charts: Map<String, String>): Line? {
        val own = keyed(charts[a.symbol].orEmpty()) ?: return null
        val m = if (!a.usd) own else {
            val fx = keyed(charts[USDINR].orEmpty()) ?: return null
            TreeMap(own.filterKeys { it in fx }.mapValues { (k, v) -> v * fx.getValue(k) })
        }
        return if (m.size < 2) null else Line(a, m.keys.toList(), m.values.toList())
    }

    /** Plain (not rupee-converted) line for any feed symbol. */
    fun raw(symbol: String, name: String, charts: Map<String, String>): Line? =
        keyed(charts[symbol].orEmpty())?.let { Line(Asset(symbol, name, name, "blue"), it.keys.toList(), it.values.toList()) }

    /** Pearson correlation of two lines' period returns over the periods both have. */
    fun corr(a: Line, b: Line): Double? {
        val bm = b.t.zip(b.v).toMap()
        val common = a.t.indices.filter { a.t[it] in bm }
        if (common.size < 12) return null
        val x = common.map { a.v[it] }; val y = common.map { bm.getValue(a.t[it]) }
        return Quant.correlation(x.zipWithNext { p, q -> q / p - 1 }, y.zipWithNext { p, q -> q / p - 1 })
    }

    /** Share (0–100) of [values] that are below the last one: where today sits in its own range. */
    fun percentile(values: List<Double>): Double = values.count { it < values.last() } * 100.0 / (values.size - 1).coerceAtLeast(1)

    fun median(values: List<Double>): Double = values.sorted().let { s -> if (s.size % 2 == 1) s[s.size / 2] else (s[s.size / 2 - 1] + s[s.size / 2]) / 2 }

    /** A week key (its Monday) that is the last week of its calendar year. */
    fun yearEnd(weekKey: LocalDate) = weekKey.monthValue == 12 && weekKey.dayOfMonth >= 25
    fun r1(v: Double) = Math.round(v * 10) / 10.0
    fun r2(v: Double) = Math.round(v * 100) / 100.0
    fun pct(v: Double) = N.pct(v)
    fun signed(v: Double, digits: Int = 2) = (if (v > 0) "+" else if (v < 0) "−" else "") + String.format(Locale.US, "%.${digits}f", abs(v))

    // ---- World Bank: one indicator for one country per request (multi-country requests time out) ----
    class Country(val code: String, val name: String, val short: String)
    val INDIA = Country("IN", "India", "India")
    val PEERS = listOf(INDIA, Country("CN", "China", "China"), Country("US", "United States", "US"), Country("JP", "Japan", "Japan"),
        Country("DE", "Germany", "Germany"), Country("GB", "United Kingdom", "UK"), Country("BR", "Brazil", "Brazil"),
        Country("ID", "Indonesia", "Indonesia"), Country("ZA", "South Africa", "S. Africa"))
    const val GROWTH = "NY.GDP.MKTP.KD.ZG"
    const val CPI = "FP.CPI.TOTL.ZG"
    const val CURRENT = "BN.CAB.XOKA.GD.ZS"
    const val TRADE = "NE.RSB.GNFS.ZS"
    const val RESERVES = "FI.RES.TOTL.CD"
    const val COVER = "FI.RES.TOTL.MO"

    fun wbUrl(country: String, indicator: String) = "https://${GlobalWorldBank.HOST}/v2/country/$country/indicator/$indicator?format=json&per_page=25"

    /** Yearly points (oldest first) for each requested (country, indicator); pairs the source did not return are absent. */
    suspend fun worldBank(f: Fetch, pairs: List<Pair<String, String>>): Map<Pair<String, String>, List<Pair<Int, Double>>> = coroutineScope {
        pairs.distinct().map { p -> async { p to GlobalWorldBank.parse(runCatching { f.get(wbUrl(p.first, p.second)) }.getOrDefault(""))?.points } }
            .awaitAll().mapNotNull { (p, pts) -> pts?.takeIf { it.isNotEmpty() }?.let { p to it } }.toMap()
    }

    fun avg(pts: List<Pair<Int, Double>>, years: Int) = pts.takeLast(years).map { it.second }.average()
}

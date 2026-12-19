package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.TechFeed
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

object PricePatternsPack : Pack {
    override val name = "Price patterns & seasonality"
    override val features: List<Feature> = listOf(
        PricePatVolprofile, PricePatHeikin, PricePatCandlestats, PricePatRangeexp, PricePatSwingmap, PricePatTrendage,
        PricePatMonthheat, PricePatYearpath, PricePatDowstats, PricePatStreaks, PricePatTurnofmonth, PricePatExpiryweek, PricePatHolidays,
    )
}

/** Plumbing the price-pattern commands share: loading a settled daily series, cutting it, and wording numbers. */
internal object PricePatKit {
    const val PAST = "Patterns in past prices describe what happened; they often fail to repeat and are not a forecast."
    private val DM = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    private val MY = DateTimeFormatter.ofPattern("MMM ''yy", Locale.ENGLISH)

    class Loaded(val sym: TechFeed.Sym, val bars: TechFeed.Bars) {
        /** Every bar except one from a session still in progress: statistics only count finished sessions. */
        val s: Series = if (bars.live && bars.s.size > 2) cut(bars.s, 0, bars.s.size - 1) else bars.s
    }

    /** The chart for [arg] (blank → [fallback]) as card JSON from [build], or the error card when the symbol is unknown. */
    suspend fun run(arg: String, f: Fetch, usage: String, range: String, interval: String, fallback: String, build: (TechFeed.Sym, String) -> String): String {
        val sym = TechFeed.resolve(arg.ifBlank { fallback }, f) ?: return TechFeed.which(usage)
        return build(sym, TechFeed.chart(f, sym, range, interval))
    }

    fun parse(sym: TechFeed.Sym, json: String): Loaded? = TechFeed.bars(json)?.let { Loaded(sym, it) }

    fun cut(s: Series, from: Int, to: Int = s.size) = Series(s.symbol, s.name, s.dates.subList(from, to), s.open.subList(from, to), s.high.subList(from, to),
        s.low.subList(from, to), s.close.subList(from, to), s.volume.subList(from, to))
    fun tail(s: Series, n: Int) = cut(s, maxOf(0, s.size - n))

    /** Daily change (%) of close i against close i − 1; index 0 has none. */
    fun rets(s: Series): List<Double?> = s.close.indices.map { i -> if (i == 0 || s.close[i - 1] == 0.0) null else (s.close[i] / s.close[i - 1] - 1) * 100 }

    fun pc(v: Double, digits: Int = 2) = N.pct(v, digits)
    fun r(v: Double, digits: Int = 3): Double { val m = Math.pow(10.0, digits.toDouble()); return Math.round(v * m) / m }
    fun dm(d: LocalDate): String = d.format(DM)
    fun my(d: LocalDate): String = d.format(MY)
    fun day(d: LocalDate) = TechFeed.day(d)
    fun share(k: Int, n: Int) = if (n == 0) 0.0 else k * 100.0 / n
    fun median(x: List<Double>): Double { if (x.isEmpty()) return 0.0; val s = x.sorted(); val m = s.size / 2; return if (s.size % 2 == 1) s[m] else (s[m - 1] + s[m]) / 2 }
    fun quantile(x: List<Double>, q: Double): Double { val s = x.sorted(); if (s.isEmpty()) return 0.0; val p = (s.size - 1) * q; val lo = Math.floor(p).toInt(); val hi = Math.ceil(p).toInt(); return s[lo] + (s[hi] - s[lo]) * (p - lo) }
    fun noHistory(sym: TechFeed.Sym, need: String) = Card.error("${sym.label} does not have enough price history on the quote feed for this ($need). Try a longer-listed stock or NIFTY.")
}

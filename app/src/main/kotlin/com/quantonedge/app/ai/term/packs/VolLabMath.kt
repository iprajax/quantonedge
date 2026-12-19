package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.TechFeed
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.sqrt

/** Maths and quote-feed plumbing shared by the volatility lab. Pure. */
internal object VolLab {
    const val RANGE = "5y"
    const val WINDOW = 20
    /** RiskMetrics decay: each day back counts 6% less, so a shock fades over about a month instead of dropping out of a window in one day. */
    const val LAMBDA = 0.94
    /** A change of regime that lasts fewer sessions than this, and has already ended, is folded into the regime before it. */
    const val MIN_STAY = 5
    const val YEAR = 252.0
    /** Indian price bands make a one-day jump this large a corporate action, not a market move. */
    const val JUMP = 0.35

    val REGIMES = listOf("Calm", "Normal", "Stormy")
    val TONES = listOf("blue", "", "warn")
    val LEGEND = listOf(mapOf("label" to "Calm", "color" to "blue"), mapOf("label" to "Normal", "color" to ""), mapOf("label" to "Stormy", "color" to "saffron"))

    private val MONTH = DateTimeFormatter.ofPattern("MMM ''yy", Locale.ENGLISH)
    private val DAY = DateTimeFormatter.ofPattern("d MMM ''yy", Locale.ENGLISH)
    fun month(d: LocalDate): String = d.format(MONTH)
    fun day(d: LocalDate): String = d.format(DAY)

    fun f1(v: Double): String = String.format(Locale.US, "%.1f", v)
    fun f2(v: Double): String = String.format(Locale.US, "%.2f", v)
    fun r1(v: Double) = Math.round(v * 10) / 10.0
    fun ord(n: Int) = "$n" + if (n % 100 in 11..13) "th" else when (n % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
    fun span(from: LocalDate, to: LocalDate): String {
        val y = ChronoUnit.DAYS.between(from, to) / 365.25; val r = Math.round(y)
        return if (abs(y - r) < 0.08 && r >= 1) (if (r == 1L) "1 year" else "$r years") else f1(y) + " years"
    }

    /** Percentile of sorted values by linear interpolation (the spreadsheet PERCENTILE); [p] in 0..1. */
    fun pctl(sorted: List<Double>, p: Double): Double {
        if (sorted.isEmpty()) return 0.0
        val k = (sorted.size - 1) * p; val lo = floor(k).toInt(); val hi = minOf(sorted.size - 1, lo + 1)
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (k - lo)
    }
    fun median(x: List<Double>) = pctl(x.sorted(), 0.5)

    /** Share (0–100) of the other readings in [history] that were below [v]. */
    fun rank(history: List<Double>, v: Double) = if (history.size < 2) 50.0 else history.count { it < v } * 100.0 / (history.size - 1)

    /** Annualised volatility (%) of every run of [w] daily returns, oldest first; the last is the latest reading. */
    fun rolling(ret: List<Double>, w: Int): List<Double> = (w..ret.size).map { Quant.volatility(ret.subList(it - w, it)) }

    /** Exponentially weighted volatility (annualised %) at each close; null until [WINDOW] returns have seeded it. */
    fun ewma(ret: List<Double>): List<Double?> {
        if (ret.size <= WINDOW) return List(ret.size + 1) { null }
        var v = ret.subList(0, WINDOW).sumOf { it * it } / WINDOW
        return List<Double?>(WINDOW + 1) { null } + ret.drop(WINDOW).map { r -> v = LAMBDA * v + (1 - LAMBDA) * r * r; sqrt(v * YEAR) * 100 }
    }

    fun regime(v: Double, lo: Double, hi: Double) = if (v < lo) 0 else if (v > hi) 2 else 1

    class Run(val k: Int, val from: Int, val to: Int) { val days get() = to - from + 1 }

    /** Unbroken runs of one regime; a finished run shorter than [MIN_STAY] joins the run before it. The latest run is kept as it is. */
    fun runs(state: List<Int?>): List<Run> {
        val raw = ArrayList<Run>()
        state.forEachIndexed { i, k ->
            if (k == null) return@forEachIndexed
            val last = raw.lastOrNull()
            if (last != null && last.k == k && last.to == i - 1) raw[raw.size - 1] = Run(k, last.from, i) else raw += Run(k, i, i)
        }
        val out = ArrayList<Run>()
        raw.forEachIndexed { n, r ->
            val prev = out.lastOrNull()
            if (prev != null && (prev.k == r.k || (r.days < MIN_STAY && n < raw.size - 1))) out[out.size - 1] = Run(prev.k, prev.from, r.to) else out += r
        }
        return out
    }

    /** Chance that a bell-curve value lands more than [z] standard deviations above its mean (one side). The erfc fit keeps a relative error below 1.2e-7, so far tails stay meaningful. */
    fun tail(z: Double): Double {
        val x = abs(z) / sqrt(2.0); val t = 1 / (1 + 0.5 * x)
        val e = t * exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))))
        return if (z >= 0) e / 2 else 1 - e / 2
    }

    /** Settled sessions of one symbol, oldest first, with the statistics every card starts from. */
    class Sample(val sym: TechFeed.Sym, val s: Series) {
        val ret: List<Double> = s.returns()
        val asOf: LocalDate get() = s.dates.last()
        val at get() = "at the close of ${TechFeed.day(asOf)}"
        val span get() = span(s.dates.first(), asOf)
        /** The move on session i (i ≥ 1), in percent. */
        fun move(i: Int) = ret[i - 1] * 100
        fun range(i: Int) = (s.high[i] - s.low[i]) / s.close[i - 1] * 100
        fun gap(i: Int) = (s.open[i] / s.close[i - 1] - 1) * 100
    }

    /**
     * Drops what is not a finished session: the bar of a session still in progress, and the zero-range copies of the
     * previous close that the feed inserts on exchange holidays. An opening gap beyond [JUMP] is a corporate action the
     * feed has not adjusted (a demerger, say): the bars before it are rescaled by that gap, as a split adjustment would.
     */
    fun sample(sym: TechFeed.Sym, json: String): Sample? {
        val b = TechFeed.bars(json) ?: return null
        val s = b.s; val n = if (b.live) s.size - 1 else s.size
        val keep = (0 until n).filter { i -> i == 0 || s.high[i] != s.low[i] || s.close[i] != s.close[i - 1] }
        if (keep.size < 2) return null
        val scale = DoubleArray(keep.size) { 1.0 }
        for (k in keep.size - 1 downTo 1) {
            val gap = s.open[keep[k]] / s.close[keep[k - 1]]
            scale[k - 1] = scale[k] * if (abs(gap - 1) > JUMP) gap else 1.0
        }
        fun col(v: List<Double>) = keep.indices.map { v[keep[it]] * scale[it] }
        return Sample(sym, Series(s.symbol, s.name, keep.map { s.dates[it] }, col(s.open), col(s.high), col(s.low), col(s.close), keep.map { s.volume[it] }))
    }

    fun tooShort(x: Sample, need: Int) = Card.error("${x.sym.label} has only ${x.s.size} sessions of history on the quote feed — this view needs at least $need.")

    suspend fun stock(arg: String, f: Fetch, usage: String, need: Int, build: (Sample) -> String): String {
        val sym = TechFeed.resolve(arg, f) ?: return TechFeed.which(usage)
        val x = sample(sym, TechFeed.chart(f, sym, RANGE, "1d")) ?: return TechFeed.noData(sym, usage)
        return if (x.s.size < need) tooShort(x, need) else build(x)
    }
}

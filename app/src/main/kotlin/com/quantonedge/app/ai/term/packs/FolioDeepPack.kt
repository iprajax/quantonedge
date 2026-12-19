package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Folio
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

/**
 * Deep views of the user's own holdings. Everything is worked out on the phone from [Fetch.holdings] and the NSE
 * history stored on it; the two commands that read the exchange ask only for market-wide lists (a date range, never
 * a symbol) and pick the holdings out of them here.
 */
object FolioDeepPack : Pack {
    override val name = "Portfolio deep dive"
    override val features: List<Feature> = listOf(
        FolioDeepContribFeature, FolioDeepVsNiftyFeature, FolioDeepDrawdownFeature, FolioDeepBetaFeature,
        FolioDeepConcFeature, FolioDeepSectorFeature, FolioDeepFactorFeature, FolioDeepAgeFeature,
        FolioDeepActsFeature, FolioDeepDivFeature,
    )
}

/** Shared arithmetic: today's holdings laid over the phone's own price history. */
object FolioDeep {
    const val HOLDINGS = "Your Kite holdings (on this phone)"
    const val PRICES = "NSE daily prices (your copy)"
    const val NIFTY = Sectors.BENCHMARK
    const val CONNECT = "Connect Kite to see this. It is worked out on this phone from your own holdings, and they are never sent anywhere."
    const val NO_HISTORY = "This is worked out from the NSE price history kept on this phone. Type /data 1y to download it."
    const val NO_INDEX = "This compares with the Nifty 50, whose index history is not on this phone yet. Type /data update to fetch it."
    const val METHOD = "Your Kite holdings are matched on the phone with the NSE daily prices stored on it; nothing about them is sent anywhere. " +
        "The basket is today's quantities held through the whole period, which is not your own history: Kite gives no buy dates. " +
        "A holding with no price at the start of the period is left out and named. NSE's daily file is not adjusted for share splits and bonuses, " +
        "so a one-day fall of 30% or more on ordinary turnover (under 4 times the previous session's) is treated as one and that day's move is left out; " +
        "smaller bonus issues cannot be told apart from real falls and stay in."

    /** NSE's file shows a split, bonus or demerger as a plain price drop. A one-day fall this deep on ordinary turnover is one of those, not a crash. */
    private const val STEP_FALL = -0.30
    private const val STEP_TURNOVER = 4.0
    private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    private val DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

    fun day(d: LocalDate): String = d.format(DAY)
    fun date(d: LocalDate): String = d.format(DATE)
    fun pts(v: Double, digits: Int = 2) = (if (v > 0) "+" else if (v < 0) "−" else "") + String.format(Locale.US, "%.${digits}f", abs(v)) + " pts"
    fun names(list: List<String>, max: Int = 6) = list.take(max).joinToString(", ") + if (list.size > max) " and ${list.size - max} more" else ""

    /** One holding and its price by day ([px]: share-count changes taken out, NaN before its first trade); [steps] are the days taken out. */
    class Line(val pos: Folio.Pos, val px: DoubleArray, val steps: List<Int>) { val sym get() = pos.sym }

    /** A stock's price by day with split and bonus drops taken out, carried over days it did not trade. Only ratios of it mean anything. */
    fun prices(p: Panel, s: Int): Pair<DoubleArray, List<Int>> {
        val out = DoubleArray(p.days) { Double.NaN }; val steps = ArrayList<Int>()
        var k = 1.0; var prev = Double.NaN; var prevValue = Double.NaN
        for (t in 0 until p.days) {
            val a = p.adj[s][t].toDouble()
            if (a.isNaN()) { if (!prev.isNaN()) out[t] = prev * k; continue }
            val v = p.value[s][t].toDouble()
            if (prev > 0 && a / prev - 1 <= STEP_FALL && !(v >= STEP_TURNOVER * prevValue)) { k *= prev / a; steps += t }
            out[t] = a * k; prev = a; prevValue = v
        }
        return out to steps
    }

    /** An index's closes laid on the panel's days: the last close on or before each day, NaN before the index history starts. */
    fun align(p: Panel, series: List<Pair<LocalDate, Double>>): DoubleArray? {
        if (series.isEmpty()) return null
        val out = DoubleArray(p.days) { Double.NaN }; var i = -1
        for (t in 0 until p.days) { while (i + 1 < series.size && !series[i + 1].first.isAfter(p.dates[t])) i++; if (i >= 0) out[t] = series[i].second }
        return out
    }

    /** The holdings laid over the price history: [lines] are in it (largest first), [absent] are not. */
    class Book(val p: Panel, val lines: List<Line>, val absent: List<Folio.Pos>, val nifty: DoubleArray?) {
        val to get() = p.days - 1
        val asOf: LocalDate get() = p.dates[to]
        val count get() = lines.size + absent.size
        val total = lines.sumOf { it.pos.h.current } + absent.sumOf { it.h.current }
        fun run(from: Int) = Run(this, from)
    }

    /** Null when the phone has no price history. */
    suspend fun book(f: Fetch, pos: List<Folio.Pos>): Book? {
        val p = f.market(740)?.takeIf { it.days >= 30 } ?: return null
        val lines = ArrayList<Line>(); val absent = ArrayList<Folio.Pos>()
        for (x in pos) {
            val priced = p.of(x.sym)?.let { prices(p, it) }?.takeIf { !it.first[p.days - 1].isNaN() }
            if (priced == null) absent += x else lines += Line(x, priced.first, priced.second)
        }
        return Book(p, lines, absent, align(p, f.indexHistory(listOf(NIFTY))[NIFTY].orEmpty().map { it.date to it.close }))
    }

    fun unpriced(b: Book) = Card.error("None of your ${b.count} holdings (${names(b.absent.map { it.sym })}) is in the price history on this phone. /data 1y refreshes it.", "/data 1y")
    fun tooShort(r: Run, id: String) = Card.error("None of your holdings has a price as far back as ${date(r.p.dates[r.from])}. Try a shorter period.", "/$id 1m", "/$id 3m")

    /** A look-back period: [from] is its first day in the history, [label] says it in words, [key] is how to type it. */
    class Span(val from: Int, val label: String, val key: String)
    private val PERIODS = listOf("1m" to 1L, "3m" to 3L, "6m" to 6L, "1y" to 12L, "2y" to 24L, "3y" to 36L)

    /** "1y", "6 months", "quarter" → that period back from the latest day; [default] when the text names none. A history that is shorter says since when. */
    fun span(b: Book, arg: String, default: String): Span {
        val a = arg.lowercase()
        val key = Regex("""(\d+)\s*(m|y)""").find(a)?.let { it.groupValues[1] + it.groupValues[2] }?.takeIf { k -> PERIODS.any { it.first == k } }
            ?: when { "quarter" in a -> "3m"; "month" in a -> "1m"; "year" in a -> "1y"; else -> default }
        val months = PERIODS.first { it.first == key }.second
        val want = b.asOf.minusMonths(months); val from = Market.dayAt(b.p, want).coerceAtLeast(0)
        val words = if (months % 12 == 0L) "${months / 12} year${if (months > 12) "s" else ""}" else "$months month${if (months > 1) "s" else ""}"
        return Span(from, if (b.p.dates[from].isAfter(want.plusDays(7))) "since ${date(b.p.dates[from])}" else words, key)
    }

    /** Today's quantities held from day [from] to the latest day. [lines] had a price on [from]; [late] did not and are left out. */
    class Run(val book: Book, val from: Int) {
        val p get() = book.p
        val to get() = book.to
        val lines = book.lines.filter { !it.px[from].isNaN() }
        val late = book.lines.filter { it.px[from].isNaN() }
        val dates: List<LocalDate> get() = p.dates.subList(from, to + 1)
        /** What today's quantity of [l] was worth on day [t]. */
        fun value(l: Line, t: Int) = l.pos.h.current * l.px[t] / l.px[to]
        /** The basket's value on each day of the period. */
        val values = DoubleArray(to - from + 1) { i -> lines.sumOf { value(it, from + i) } }
        val start get() = values.first()
        val end get() = values.last()
        val change get() = (end / start - 1) * 100
        val returns: List<Double> by lazy { (1 until values.size).map { values[it] / values[it - 1] - 1 } }
        fun returns(l: Line): List<Double> = (from + 1..to).map { l.px[it] / l.px[it - 1] - 1 }
        /** What [l] added to the basket's return each day: its rupee change over the basket's value the day before. These add up to [returns]. */
        fun adds(l: Line): List<Double> = (from + 1..to).map { (value(l, it) - value(l, it - 1)) / values[it - 1 - from] }
        fun weight(l: Line) = l.pos.h.current / end * 100
        /** Nifty 50 closes on the same days; null when the index history does not reach back to the start. */
        val nifty: DoubleArray? = book.nifty?.takeIf { !it[from].isNaN() }?.copyOfRange(from, to + 1)
        val niftyReturns: List<Double>? by lazy { nifty?.let { n -> (1 until n.size).map { n[it] / n[it - 1] - 1 } } }
        val niftyChange: Double? get() = nifty?.let { (it.last() / it.first() - 1) * 100 }
        val period get() = "${date(p.dates[from])} – ${date(p.dates[to])}"
        fun coverage() = "${lines.size} of ${book.count} holdings" + if (lines.size < book.count && book.total > 0) " (${Folio.p(end / book.total * 100)} of today's value)" else ""

        /** What is left out of this basket, and which share-count changes were taken out of its prices. */
        fun caveats(): String = listOfNotNull(
            late.takeIf { it.isNotEmpty() }?.let { l -> "Left out, no price on ${date(p.dates[from])}: ${names(l.map { it.sym })}." },
            book.absent.takeIf { it.isNotEmpty() }?.let { a -> "Not in the price history on this phone: ${names(a.map { it.sym })}." },
            lines.flatMap { l -> l.steps.filter { it > from }.map { "${l.sym} ${date(p.dates[it])}" } }.takeIf { it.isNotEmpty() }?.let { "Share splits or bonuses taken out of the prices: ${names(it)}." },
        ).joinToString(" ")
    }

    /** One part of a whole for a contribution bridge. */
    class Part(val label: String, val value: Double, val note: String)

    /** Bridge rows, largest first: every part when they fit, else the biggest on both sides with the rest added into one row, so the bars still sum to the total. */
    fun bridge(parts: List<Part>, max: Int = 13): List<Map<String, Any>> {
        fun item(x: Part) = mapOf("label" to x.label, "value" to Folio.r4(x.value), "note" to x.note)
        val s = parts.sortedByDescending { it.value }
        if (s.size <= max) return s.map(::item)
        val head = max / 2; val tail = max - head - 1; val mid = s.subList(head, s.size - tail)
        return s.take(head).map(::item) + item(Part("${mid.size} others", mid.sumOf { it.value }, names(mid.map { it.label }, 4))) + s.takeLast(tail).map(::item)
    }
    /** Chart height for a bridge of [parts] bars and its total row. */
    fun bridgeHeight(parts: Int) = (64 + (minOf(parts, 13) + 1) * (if (parts > 10) 18 else 22)).coerceIn(180, 320)
}

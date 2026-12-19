package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ExchangeFeeds
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.N
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * NSE's daily "full bhavcopy with delivery" (sec_bhavdata_full): one row per security and series with prices, shares and
 * rupees traded, the number of trades and — for series that allow intraday trading — the shares marked for delivery.
 * Pure parsing plus the sums and spreads the microstructure cards share.
 */
internal object DeliveryMicroData {
    /** [turnoverCr] is ₹ crore. [delivQty] and [delivPct] are null where NSE prints "-" (trade-for-trade series settle wholly by delivery). */
    data class Row(
        val symbol: String, val series: String, val prev: Double, val close: Double, val avg: Double,
        val qty: Long, val turnoverCr: Double, val trades: Long, val delivQty: Long?, val delivPct: Double?,
    ) {
        val change get() = if (prev > 0) (close / prev - 1) * 100 else 0.0
        /** Average rupees per trade. */
        val ticket get() = if (trades > 0) turnoverCr * 1e7 / trades else null
        /** ₹ crore taken to delivery: delivered shares at the day's average traded price. */
        val deliveredCr get() = delivQty?.let { it * avg / 1e7 }
    }

    class Day(val date: LocalDate, val rows: List<Row>)

    private val DATE = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)
    private val LABEL = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    fun label(d: LocalDate): String = d.format(LABEL)
    /** "30 Nov → 11 Dec": the sessions a chart's day-of-month labels run over. */
    fun span(days: List<LocalDate>) = "${label(days.first())} → ${label(days.last())}"

    val SME_SERIES = setOf("SM", "ST")
    val T2T_SERIES = setOf("BE", "BZ")
    /** A stock counts as liquid for the day's spread charts when at least this much (₹ crore) traded. */
    const val LIQUID_CR = 10.0

    fun parse(csv: String): Day? {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        if (lines.size < 2) return null
        val head = lines[0].split(',').map { it.trim().uppercase() }
        fun col(name: String) = head.indexOf(name)
        val cSym = col("SYMBOL"); val cSer = col("SERIES"); val cDate = col("DATE1"); val cPrev = col("PREV_CLOSE"); val cClose = col("CLOSE_PRICE")
        val cAvg = col("AVG_PRICE"); val cQty = col("TTL_TRD_QNTY"); val cTurn = col("TURNOVER_LACS"); val cTrades = col("NO_OF_TRADES")
        val cDq = col("DELIV_QTY"); val cDp = col("DELIV_PER")
        if (listOf(cSym, cSer, cDate, cPrev, cClose, cAvg, cQty, cTurn, cTrades, cDq, cDp).any { it < 0 }) return null
        var date: LocalDate? = null
        val rows = lines.drop(1).mapNotNull { line ->
            val p = line.split(',').map { it.trim() }
            if (p.size <= cDp) return@mapNotNull null
            val close = p[cClose].toDoubleOrNull()?.takeIf { it > 0 } ?: return@mapNotNull null
            val turnover = p[cTurn].toDoubleOrNull() ?: return@mapNotNull null
            if (date == null) date = runCatching { LocalDate.parse(p[cDate], DATE) }.getOrNull()
            Row(p[cSym], p[cSer], p[cPrev].toDoubleOrNull() ?: 0.0, close, p[cAvg].toDoubleOrNull() ?: close, p[cQty].toLongOrNull() ?: 0L,
                turnover / 100.0, p[cTrades].toLongOrNull() ?: 0L, p[cDq].toLongOrNull(), p[cDp].toDoubleOrNull())
        }
        return date?.takeIf { rows.size >= 50 }?.let { Day(it, rows) }
    }

    private suspend fun day(f: Fetch, d: LocalDate): Day? = parse(runCatching { f.get(ExchangeFeeds.deliveryUrl(d)) }.getOrDefault(""))

    /** The newest file NSE has published: today's, or the last trading day's (walks back over a weekend or holiday). */
    suspend fun latest(f: Fetch): Day? {
        for (back in 0L..6L) {
            val d = f.today.minusDays(back)
            if (d.dayOfWeek.value <= 5) day(f, d)?.let { return it }
        }
        return null
    }

    /** The files of the last [sessions] weekdays, oldest first, fetched four at a time. Holidays simply have no file. */
    suspend fun recent(f: Fetch, sessions: Int): List<Day> {
        val days = generateSequence(f.today) { it.minusDays(1) }.filter { it.dayOfWeek.value <= 5 }.take(sessions).toList()
        return days.chunked(4).flatMap { part -> coroutineScope { part.map { d -> async { day(f, d) } }.awaitAll() } }.filterNotNull().sortedBy { it.date }
    }

    const val SOURCE = "NSE Archives"
    const val NO_FILE = "NSE's delivery bhavcopy could not be loaded right now. Check the web switch and try again in a minute."

    /** Tells a listed company from an ETF or fund unit: NSE's own list of companies when the phone has it, else the symbol's wording. */
    suspend fun companyTest(f: Fetch): (String) -> Boolean {
        val names = f.names()
        return if (names.isNotEmpty()) { symbol -> symbol in names } else { symbol -> Bhavcopy.isCompany(symbol, "") }
    }

    /** Main-board company shares in the normal (EQ) series, where delivery % is published. */
    fun mainBoard(day: Day, company: (String) -> Boolean) = day.rows.filter { it.series == "EQ" && it.delivPct != null && it.deliveredCr != null && it.turnoverCr > 0 && company(it.symbol) }

    /** Rupees delivered as a share of rupees traded, in %. */
    fun deliveredShare(rows: List<Row>): Double { val t = rows.sumOf { it.turnoverCr }; return if (t > 0) rows.sumOf { it.deliveredCr ?: 0.0 } / t * 100 else 0.0 }

    /** The group a delivery card looks at: a sector index's official members, or the most-traded stocks of the day. */
    class Pick(val title: String, val arg: String, val rows: List<Row>, val error: String? = null)
    suspend fun pick(arg: String, f: Fetch, stocks: List<Row>, top: Int, cmd: String): Pick {
        val q = arg.trim()
        if (stocks.size < 3) return Pick("", "", emptyList(), "NSE's delivery file for this session lists too few main-board stocks to map.")
        if (q.isEmpty()) return Pick("$top most-traded stocks", "", stocks.sortedByDescending { it.turnoverCr }.take(top))
        val sector = Sectors.find(q) ?: return Pick("", "", emptyList(), "No sector index matches “$q”. Try /$cmd bank, /$cmd it, or /$cmd alone for the most-traded stocks.")
        val members = f.sectors()?.members?.get(sector.index).orEmpty().toSet()
        if (members.isEmpty()) return Pick("", "", emptyList(), "The member list of ${sector.index} is not on the phone yet. Type /data update to download it.")
        val rows = stocks.filter { it.symbol in members }.sortedByDescending { it.turnoverCr }
        if (rows.size < 3) return Pick("", "", emptyList(), "Too few ${sector.index} stocks in NSE's delivery file for this session.")
        return Pick(sector.index, sector.short, rows)
    }

    class Five(val lo: Double, val q1: Double, val med: Double, val q3: Double, val hi: Double, val n: Int)
    fun quantile(sorted: List<Double>, q: Double): Double {
        val pos = q * (sorted.size - 1); val i = pos.toInt(); val frac = pos - i
        return if (i + 1 < sorted.size) sorted[i] + (sorted[i + 1] - sorted[i]) * frac else sorted[i]
    }
    /** 5th percentile, lower quartile, median, upper quartile, 95th percentile; null with fewer than five values. */
    fun five(values: List<Double>): Five? {
        val s = values.filter { it.isFinite() }.sorted()
        if (s.size < 5) return null
        return Five(quantile(s, 0.05), quantile(s, 0.25), quantile(s, 0.5), quantile(s, 0.75), quantile(s, 0.95), s.size)
    }
    fun box(label: String, v: Five, mark: Double? = null, digits: Int = 2): Map<String, Any?> = mapOf(
        "label" to label, "lo" to round(v.lo, digits), "q1" to round(v.q1, digits), "med" to round(v.med, digits), "q3" to round(v.q3, digits), "hi" to round(v.hi, digits),
        "n" to v.n, "mark" to mark?.let { round(it, digits) })
    const val WHISKER = "5th–95th percentile"

    fun round(v: Double, digits: Int = 2): Double { val k = Math.pow(10.0, digits.toDouble()); return Math.round(v * k) / k }
    /** A level in percent, without a sign: "39.3%". */
    fun pc(v: Double, digits: Int = 1) = String.format(Locale.US, "%.${digits}f", v) + "%"
    /** ₹ crore: one decimal below ₹100 crore, whole crores above. */
    fun cr(v: Double) = if (v >= 100) N.cr(v) else "₹" + String.format(Locale.US, "%.1f", v) + " Cr"
    /** Rupees in the unit that reads best: "₹52,415", "₹1.81 L", "₹2,124 Cr". */
    fun rupees(v: Double) = when { v >= 1e7 -> cr(v / 1e7); v >= 1e5 -> "₹" + String.format(Locale.US, "%.2f", v / 1e5) + " L"; else -> N.inr(v) }
    fun count(v: Long) = N.num(v.toDouble(), 0)
}

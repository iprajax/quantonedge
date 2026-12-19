package com.quantonedge.app.ai.term.packs

import com.google.gson.JsonObject
import com.quantonedge.app.Fmt
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.term.ExchangeFeeds
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.a
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.J.s
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale

/**
 * NSE's primary-market feeds, parsed: issues that are open or coming (`ipo-current-issue`, `all-upcoming-issues`),
 * every past issue with its final price and listing date (`public-past-issues`), one issue's bid book (`ipo-detail`),
 * a listed share's daily prices from its first day, and the latest close of every NSE share (the full bhavcopy).
 * Pure parsing plus the few fetches the commands share.
 */
internal object PrimaryIssues {
    enum class Stage(val label: String) { UPCOMING("Upcoming"), OPEN("Open for bids"), WAITING("Closed, awaiting listing"), LISTED("Listed") }

    data class Issue(
        val name: String, val symbol: String, val sme: Boolean, val opens: LocalDate?, val closes: LocalDate?, val listed: LocalDate?,
        val low: Double?, val high: Double?, val price: Double?, val shares: Double?, val times: Double?,
    ) {
        val short get() = name.replace(Regex("""\s+(Limited|Ltd\.?)$""", RegexOption.IGNORE_CASE), "")
        val board get() = if (sme) "SME" else "Main board"
        /** Shares on offer in the book at the top of the band, ₹ crore. NSE's share count leaves out the anchor portion. */
        val bookCr get() = if (shares != null && high != null) shares * high / 1e7 else null
        /** NSE re-dates a row when an SME company later moves to the main board; only a listing within 30 days of the close is the IPO's own. */
        val ipoListing get() = listed != null && closes != null && !listed.isBefore(closes) && !listed.isAfter(closes.plusDays(30))
        val band get() = when { low == null || high == null -> "—"; low == high -> "₹" + Fmt.qty(high); else -> "₹" + Fmt.qty(low) + "–" + Fmt.qty(high) }

        fun stage(today: LocalDate) = when {
            listed != null && !listed.isAfter(today) -> Stage.LISTED
            closes != null && closes.isBefore(today) -> Stage.WAITING
            opens != null && !opens.isAfter(today) -> Stage.OPEN
            else -> Stage.UPCOMING
        }
    }

    private val NSE_DAY = DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern("d-MMM-uuuu").toFormatter(Locale.ENGLISH)
    private val DMY = DateTimeFormatter.ofPattern("dd-MM-yyyy")
    private val SHOW = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    private val SHOW_YEAR = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

    fun date(text: String): LocalDate? = runCatching { LocalDate.parse(text.trim().take(11), NSE_DAY) }.getOrNull()
    fun day(d: LocalDate): String = d.format(SHOW)
    fun dayYear(d: LocalDate): String = d.format(SHOW_YEAR)
    private fun numbers(text: String) = Regex("""\d+(?:\.\d+)?""").findAll(text.replace(",", "")).mapNotNull { it.value.toDoubleOrNull() }.toList()

    /** `ipo-current-issue` and `all-upcoming-issues`: equity issues only (series EQ or SME). */
    fun parseLive(json: String): List<Issue> = J.arr(json).mapNotNull { o ->
        val series = o.s("series").uppercase()
        if (series != "EQ" && series != "SME") return@mapNotNull null
        val band = numbers(o.s("issuePrice"))
        Issue(o.s("companyName").ifBlank { return@mapNotNull null }, o.s("symbol"), series == "SME", date(o.s("issueStartDate")), date(o.s("issueEndDate")), null,
            band.minOrNull(), band.maxOrNull(), null, o.d("issueSize"), o.d("noOfTotalMeantcons") ?: o.d("noOfTime"))
    }

    /**
     * `public-past-issues`: the IPOs in it, with their final price and listing date. Left out: bonds, InvITs and REITs, withdrawn issues,
     * follow-on offers (named FPO, or listed before the issue opened), and any symbol NSE shows under more than one issue: a company
     * lists once, so those rows are a later debt or partly-paid instrument filed under the share's name.
     */
    fun parsePast(json: String): List<Issue> = J.arr(json).mapNotNull { o ->
        val type = o.s("securityType")
        if (type != "Equity" && type != "SME") return@mapNotNull null
        val name = o.s("company").ifBlank { o.s("companyName") }
        if (name.isBlank() || o.s("issueType").contains("withdraw", true) || Regex("""(?i)\bFPO\b|withdraw""").containsMatchIn(name)) return@mapNotNull null
        val band = numbers(o.s("priceRange")); val low = band.minOrNull(); val high = band.maxOrNull()
        val opens = date(o.s("ipoStartDate")); val listed = date(o.s("listingDate"))
        if (opens != null && listed != null && listed.isBefore(opens)) return@mapNotNull null
        // two rows in a thousand carry an issue price far outside their own band (a face value, or a later instrument's price): not usable
        val price = numbers(o.s("issuePrice")).firstOrNull()?.takeIf { it > 0 && (low == null || high == null || it in low * 0.9..high * 1.1) }
        Issue(name, o.s("symbol"), type == "SME", opens, date(o.s("ipoEndDate")), listed, low, high, price, null, null)
    }.groupBy { it.symbol }.values.mapNotNull { it.distinctBy { i -> i.opens }.singleOrNull() }

    class Book(val live: List<Issue>, val past: List<Issue>) {
        /** Every issue once, the live feed winning over the past list. */
        val all: List<Issue> by lazy { live + past.filter { p -> live.none { it.symbol == p.symbol } } }
        /** Upcoming, open, and closed in the last three weeks without a listing yet. */
        fun inPlay(today: LocalDate) = all.filter { val st = it.stage(today); st != Stage.LISTED && (st != Stage.WAITING || !it.closes!!.isBefore(today.minusDays(21))) }
    }

    /** IPO listings of the last [days] days, newest first. */
    fun listings(past: List<Issue>, today: LocalDate, days: Long) =
        past.filter { it.ipoListing && !it.listed!!.isAfter(today) && !it.listed.isBefore(today.minusDays(days)) }.sortedByDescending { it.listed }

    suspend fun book(f: Fetch, past: Boolean = true): Book = coroutineScope {
        val cur = async { runCatching { f.nse("ipo-current-issue") }.getOrDefault("") }
        val up = async { runCatching { f.nse("all-upcoming-issues?category=ipo") }.getOrDefault("") }
        val old = async { if (past) runCatching { f.nse("public-past-issues") }.getOrDefault("") else "" }
        Book((parseLive(cur.await()) + parseLive(up.await())).distinctBy { it.symbol }, parsePast(old.await()))
    }

    // ------------------------------------------------------------------ one issue's bids

    data class Cat(val key: String, val name: String, val offered: Double?, val bid: Double, val times: Double?)
    class Detail(val cats: List<Cat>, val offered: Double?, val bid: Double, val asOf: String, val info: Map<String, String>, val atPrice: List<Pair<String, Double>>) {
        val times get() = if (offered != null && offered > 0) bid / offered else null
    }

    fun detailPath(issue: Issue) = "ipo-detail?symbol=" + WebData.encode(issue.symbol) + if (issue.sme) "&series=SME" else ""

    /**
     * Main board: NSE's consolidated (NSE + BSE) table of shares reserved and bid for in each category.
     * SME: NSE publishes bids by category but no reserved quantities, so only the whole issue has a multiple.
     */
    fun parseDetail(json: String, sme: Boolean): Detail? {
        val root = J.obj(json) ?: return null
        val info = root.o("issueInfo")?.a("dataList").orEmpty().filter { it.s("title").isNotBlank() }.associate { it.s("title") to it.s("value").trim('"', ' ', '\t') }
        val graph = root.o("demandGraphALL")
        val atPrice = graph?.a("graphData").orEmpty().mapNotNull { g -> g.d("value")?.let { g.s("type") to it } }
        fun cats(rows: List<JsonObject>, offered: String, bid: String, times: String) = rows.filter { it.s("srNo") != "Sr.No." }.mapNotNull { r ->
            Cat(r.s("srNo"), r.s("category"), r.d(offered)?.takeIf { it > 0 }, r.d(bid) ?: return@mapNotNull null, r.d(times)?.takeIf { it > 0 })
        }
        if (sme) {
            val rows = cats(root.a("bidDetails"), "none", "noOfshareBid", "none")
            val bid = graph?.d("TOTAL_BIDS") ?: rows.firstOrNull { it.name == "Total" }?.bid ?: return null
            return Detail(rows.filter { it.name != "Total" }, graph?.d("totalIssueSize")?.takeIf { it > 0 }, bid, graph?.s("timestamp").orEmpty(), info, atPrice)
        }
        val active = root.o("activeCat") ?: return null
        val rows = cats(active.a("dataList"), "noOfShareOffered", "noOfSharesBid", "noOfTotalMeant")
        val total = rows.firstOrNull { it.name == "Total" } ?: return null
        return Detail(rows.filter { it.name != "Total" }, total.offered, total.bid, active.s("updateTime").removePrefix("Updated as on").trim(), info, atPrice)
    }

    // ------------------------------------------------------------------ prices after listing

    data class Day(val date: LocalDate, val prev: Double, val open: Double, val close: Double, val valueCr: Double, val delivery: Double?)

    private val EQUITY_SERIES = listOf("EQ", "BE", "BZ", "SM", "ST")

    fun historyPath(symbol: String, from: LocalDate, to: LocalDate) =
        "historicalOR/generateSecurityWiseHistoricalData?symbol=${WebData.encode(symbol)}&from=${from.format(DMY)}&to=${to.format(DMY)}&type=priceVolumeDeliverable&series=ALL"

    /** A share's daily rows, oldest first. On its first day NSE's "previous close" is the issue price. */
    fun parseHistory(json: String): List<Day> = J.arr(json, "data").filter { it.s("CH_SERIES") in EQUITY_SERIES }.mapNotNull { o ->
        Day(date(o.s("mTIMESTAMP")) ?: return@mapNotNull null, o.d("CH_PREVIOUS_CLS_PRICE") ?: return@mapNotNull null, o.d("CH_OPENING_PRICE") ?: return@mapNotNull null,
            o.d("CH_CLOSING_PRICE") ?: return@mapNotNull null, (o.d("CH_TOT_TRADED_VAL") ?: 0.0) / 1e7, o.d("COP_DELIV_PERC"))
    }.sortedBy { it.date }.distinctBy { it.date }

    data class Quote(val close: Double, val turnoverLakh: Double, val trades: Int)

    /** symbol → last close, turnover and trades from NSE's full bhavcopy: every equity series, main board and SME. */
    fun parseQuotes(csv: String): Map<String, Quote> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        if (lines.size < 2) return emptyMap()
        val head = lines[0].split(',').map { it.trim().uppercase() }
        val cSym = head.indexOf("SYMBOL"); val cSer = head.indexOf("SERIES"); val cClose = head.indexOf("CLOSE_PRICE"); val cTurn = head.indexOf("TURNOVER_LACS"); val cTrades = head.indexOf("NO_OF_TRADES")
        if (cSym < 0 || cSer < 0 || cClose < 0) return emptyMap()
        val out = HashMap<String, Pair<Int, Quote>>()
        for (line in lines.drop(1)) {
            val p = line.split(',').map { it.trim() }
            val rank = EQUITY_SERIES.indexOf(p.getOrNull(cSer)); if (rank < 0) continue
            val close = p.getOrNull(cClose)?.toDoubleOrNull()?.takeIf { it > 0 } ?: continue
            val sym = p[cSym]
            if ((out[sym]?.first ?: Int.MAX_VALUE) > rank) out[sym] = rank to Quote(close, p.getOrNull(cTurn)?.toDoubleOrNull() ?: 0.0, p.getOrNull(cTrades)?.toIntOrNull() ?: 0)
        }
        return out.mapValues { it.value.second }
    }

    /** The newest full bhavcopy NSE has published, walking back over weekends and holidays. */
    suspend fun quotes(f: Fetch): Pair<LocalDate, Map<String, Quote>>? {
        for (back in 0..6L) {
            val d = f.today.minusDays(back)
            if (d.dayOfWeek.value > 5) continue
            val rows = parseQuotes(runCatching { f.get(ExchangeFeeds.deliveryUrl(d)) }.getOrDefault(""))
            if (rows.size >= 50) return d to rows
        }
        return null
    }

    // ------------------------------------------------------------------ splits and bonuses

    /** symbol → (ex-date, shares one old share became) for every split and bonus since [from]; null when NSE's corporate actions could not be read. */
    suspend fun splits(f: Fetch, from: LocalDate): Map<String, List<Pair<LocalDate, Double>>>? = coroutineScope {
        val feeds = listOf("equities", "sme").map { board ->
            async { runCatching { f.nse("corporates-corporateActions?index=$board&from_date=${from.format(DMY)}&to_date=${f.today.format(DMY)}") }.getOrDefault("") }
        }.map { it.await() }
        if (feeds.any { !it.trimStart().startsWith("[") }) null
        else feeds.flatMap { J.arr(it) }.mapNotNull { o -> Triple(o.s("symbol"), date(o.s("exDate")) ?: return@mapNotNull null, shareRatio(o.s("subject")) ?: return@mapNotNull null) }
            .groupBy({ it.first }, { it.second to it.third })
    }

    /** "Bonus 1:1" → 2, "Face Value Split … From Rs 10/- … To Re 1/-" → 10; dividends and preference-share schemes → null. */
    fun shareRatio(subject: String): Double? {
        Regex("""(?i)^bonus\s+(\d+)\s*:\s*(\d+)""").find(subject.trim())?.let { m ->
            val extra = m.groupValues[1].toDouble(); val held = m.groupValues[2].toDouble()
            return if (held > 0) (extra + held) / held else null
        }
        val m = Regex("""(?i)split.*?from\s+r[se]\.?\s*(\d+(?:\.\d+)?).*?\bto\s+r[se]\.?\s*(\d+(?:\.\d+)?)""").find(subject) ?: return null
        val from = m.groupValues[1].toDouble(); val to = m.groupValues[2].toDouble()
        return if (to > 0 && from > to) from / to else null
    }

    /** How many of today's shares one share bought in the IPO has become by [asOf]. */
    fun multiplied(splits: Map<String, List<Pair<LocalDate, Double>>>, issue: Issue, asOf: LocalDate): Double =
        splits[issue.symbol].orEmpty().filter { it.first.isAfter(issue.listed) && !it.first.isAfter(asOf) }.fold(1.0) { all, s -> all * s.second }

    // ------------------------------------------------------------------ wording

    fun median(xs: List<Double>): Double = xs.sorted().let { if (it.size % 2 == 1) it[it.size / 2] else (it[it.size / 2 - 1] + it[it.size / 2]) / 2 }
    fun round(v: Double, digits: Int = 2): Double = Math.pow(10.0, digits.toDouble()).let { Math.round(v * it) / it }
    fun times(v: Double): String = String.format(Locale.US, if (v >= 100) "%.0f×" else "%.2f×", v)
    fun rupee(v: Double): String = "₹" + if (v >= 1000) Fmt.amount(v) else Fmt.qty(round(v))
    /** A share count the way Indian filings say it: 5.13 Cr, 65.10 L, 9,600. */
    fun count(v: Double): String = Fmt.money(v, true)
}

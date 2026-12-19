package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.Hosts
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.a
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.StockFeeds
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * What the ownership commands read, all from NSE: the shareholding-pattern master (one row per filing, with the link to its
 * XBRL), the pattern XBRL itself (every category of holder, as filed), insider-trading (PIT, Regulation 7) filings and their
 * XBRL, and takeover-code (SAST Regulation 29) disclosures. Pure parsing plus the fetches that feed it.
 */
object OwnershipData {

    // ---------------- shareholding pattern ----------------

    /** One row of the master list: the period it reports, the promoter and public share, and the XBRL with the full pattern. */
    class Filing(val date: LocalDate, val promoter: Double, val public: Double, val xbrl: String)

    /** Master rows, oldest first, one per reporting date (the latest submission for a date wins). */
    fun filings(json: String): List<Filing> = J.arr(json).mapNotNull { o ->
        Filing(StockFeeds.date(o.s("date")) ?: return@mapNotNull null, o.d("pr_and_prgrp") ?: return@mapNotNull null, o.d("public_val") ?: return@mapNotNull null, o.s("xbrl"))
    }.distinctBy { it.date }.sortedBy { it.date }

    /** Filings for a quarter's end (companies also file mid-quarter after buybacks or allotments; those are left out of quarter views). */
    fun quarterly(all: List<Filing>) = all.filter { (it.date.monthValue to it.date.dayOfMonth) in QUARTER_ENDS }
    private val QUARTER_ENDS = setOf(3 to 31, 6 to 30, 9 to 30, 12 to 31)

    /**
     * One filed pattern: every holder category as a percentage of the company (the voting-share percentage the company files) and
     * the number of holders in it. Keys are the XBRL category names, lower-case without "Member" (see [Cat]).
     */
    class Pattern(val date: LocalDate, private val pct: Map<String, Double>, private val count: Map<String, Double>) {
        fun pct(cat: String) = pct[cat] ?: 0.0
        fun holders(cat: String) = count[cat]
        val promoter get() = pct(Cat.PROMOTER)
        val fii get() = pct(Cat.FII)
        val dii get() = pct(Cat.DII)
        val retail get() = pct(Cat.RETAIL)
        val hni get() = pct(Cat.HNI)
        val public get() = pct(Cat.PUBLIC)
        val trusts get() = pct(Cat.TRUSTS)
        /** The pattern in six parts that add up to the whole: promoters, foreign and domestic institutions, retail, HNI, everyone else. */
        fun parts(): List<Pair<String, Double>> = listOf(
            "Promoters" to promoter, "Foreign inst." to fii, "Domestic inst." to dii, "Retail <₹2L" to retail, "HNI >₹2L" to hni,
            "Others" to (100 - promoter - fii - dii - retail - hni).coerceAtLeast(0.0))
    }

    /** XBRL category names (lower-case, without "Member"; NSE's older spellings are folded in by [norm]). */
    object Cat {
        const val PROMOTER = "shareholdingofpromoterandpromotergroup"
        const val FII = "institutionsforeign"
        const val DII = "institutionsdomestic"
        const val MF = "mutualfundsoruti"
        const val INSURANCE = "insurancecompanies"
        const val PF = "providentfundsorpensionfunds"
        const val BANKS = "banks"
        const val AIF = "alternativeinvestmentfunds"
        const val FPI1 = "institutionsforeignportfolioinvestorcategoryone"
        const val FPI2 = "institutionsforeignportfolioinvestorcategorytwo"
        const val RETAIL = "residentindividualshareholdersholdingnominalsharecapitaluptorstwolakh"
        const val HNI = "residentindividualshareholdersholdingnominalsharecapitalinexcessofrstwolakh"
        const val NRI = "nonresidentindians"
        const val CORPORATES = "bodiescorporate"
        const val PUBLIC = "publicshareholding"
        const val TRUSTS = "employeebenefitstrusts"
        const val TOTAL = "shareholdingpattern"
    }

    private fun norm(member: String) = member.lowercase().removeSuffix("member").replace("catergory", "category").replace("goverments", "governments")
    private val CONTEXT = Regex("""<xbrli:context id="([^"]+)">(.*?)</xbrli:context>""", RegexOption.DOT_MATCHES_ALL)
    private val MEMBER = Regex("""explicitMember dimension="[^"]*CategoryOfShareholdersAxis">[^:<]*:([A-Za-z]+)<""")
    private val EXPLICIT = Regex("""<[A-Za-z]+:explicitMember\b""")
    private val FACT = Regex("""<in-bse-shp:(ShareholdingAsAPercentageOfTotalNumberOfShares|NumberOfShareholders)\b[^>]*contextRef="([^"]+)"[^>]*>([^<]*)<""")

    /** Parses a shareholding-pattern XBRL (both NSE's 2022 and 2025 taxonomies). Null when it carries no pattern. */
    fun pattern(date: LocalDate, xml: String): Pattern? {
        val member = HashMap<String, String>()
        for (m in CONTEXT.findAll(xml)) {
            val body = m.groupValues[2]
            if (body.contains("typedMember") || EXPLICIT.findAll(body).count() != 1) continue
            MEMBER.find(body)?.let { member[m.groupValues[1]] = norm(it.groupValues[1]) }
        }
        val pct = HashMap<String, Double>(); val count = HashMap<String, Double>()
        for (m in FACT.findAll(xml)) {
            val cat = member[m.groupValues[2]] ?: continue
            val v = m.groupValues[3].trim().toDoubleOrNull() ?: continue
            (if (m.groupValues[1] == "NumberOfShareholders") count else pct).putIfAbsent(cat, v)
        }
        if (Cat.PUBLIC !in pct && Cat.PROMOTER !in pct) return null
        // the 2025 taxonomy files fractions (0.139), the 2022 one percentages (13.9)
        val whole = pct[Cat.TOTAL] ?: ((pct[Cat.PUBLIC] ?: 0.0) + (pct[Cat.PROMOTER] ?: 0.0))
        val scale = if (whole <= 1.5) 100.0 else 1.0
        return Pattern(date, pct.mapValues { it.value * scale }, count)
    }

    /** Master list + the patterns of the latest [quarters] quarter-end filings, oldest first (a filing that can't be read is skipped). */
    suspend fun patterns(f: Fetch, symbol: String, quarters: Int): Pair<List<Filing>, List<Pattern>> {
        val all = filings(f.nse(StockFeeds.holdingPath(symbol)))
        val want = quarterly(all).filter { Hosts.allowed(it.xbrl) }.takeLast(quarters)
        val read = coroutineScope { want.map { q -> async { runCatching { pattern(q.date, f.get(q.xbrl)) }.getOrNull() } }.awaitAll() }
        return all to read.filterNotNull()
    }

    fun quarter(d: LocalDate) = StockFeeds.monthYear(d)
    fun shortQuarter(d: LocalDate) = Flows.month(d)
    fun pct(v: Double) = String.format(Locale.US, "%.2f%%", v)
    fun pts(v: Double) = StockFeeds.points(v)
    fun round(v: Double, digits: Int = 2) = Flows.round(v, digits)
    /** 2948049 → "29.48 lakh"; 1352 → "1,352". */
    fun people(v: Double) = if (v >= 1e5) String.format(Locale.US, "%.2f lakh", v / 1e5) else com.quantonedge.app.ai.term.N.num(v, 0)

    // ---------------- insider trading (SEBI PIT Regulation 7) ----------------

    /** One insider disclosure line. [side] is "buy" / "sell" as filed; [market] is true only for an open-market purchase or sale. */
    class Trade(val symbol: String, val person: String, val category: String, val mode: String, val side: String,
                val qty: Double, val value: Double, val date: LocalDate) {
        val market get() = mode.equals("Market Purchase", true) || mode.equals("Market Sale", true)
        /** Signed open-market value: bought positive, sold negative; zero for everything that is not a market trade. */
        val net get() = if (!market) 0.0 else if (side == "buy") value else if (side == "sell") -value else 0.0
        val group get() = group(category)
    }

    /** Person categories as filed, folded into six groups people recognise. */
    fun group(category: String): String {
        val c = category.lowercase()
        return when {
            "promoter" in c -> "Promoter group"
            "relative" in c -> "Relatives"
            "director" in c -> "Directors"
            c == "kmp" || "key managerial" in c -> "KMP"
            "designated" in c || "employee" in c -> "Employees"
            else -> "Others"
        }
    }
    val GROUPS = listOf("Promoter group", "Directors", "KMP", "Employees", "Relatives", "Others")

    /** How a disclosure happened, folded: market buy / market sell / ESOP / pledge / gift & transfers / other. */
    fun kind(t: Trade): String = when {
        t.market -> if (t.side == "buy") "Market buy" else "Market sell"
        t.mode.contains("ESOP", true) -> "ESOP"
        t.mode.contains("pledge", true) || t.side.contains("pledge", true) -> "Pledge"
        t.mode.contains("gift", true) || t.mode.contains("inter-se", true) || t.mode.contains("off market", true) -> "Off-market"
        else -> "Other"
    }

    /** A filing in NSE's insider-trading list (since May 2026 the details sit in each filing's XBRL). */
    class PitFiling(val at: String, val xml: String, val id: String, val replaces: String)

    const val PIT_PATH = "corporates-pit-gg?index=equities"
    private val DMY: DateTimeFormatter = DateTimeFormatter.ofPattern("dd-MM-yyyy")
    fun pitRange(from: LocalDate, to: LocalDate) = "$PIT_PATH&from_date=${from.format(DMY)}&to_date=${to.format(DMY)}"

    /** Filings newest first, without the originals a later revision replaced. */
    fun pitFilings(json: String): List<PitFiling> {
        val rows = J.obj(json)?.a("data").orEmpty().mapNotNull { o ->
            PitFiling(o.s("broadcastDateTime"), o.s("xmlFileName").ifBlank { return@mapNotNull null }, o.s("appId"), o.s("prevAppId"))
        }
        val replaced = rows.map { it.replaces }.filter { it.isNotBlank() && it != "null" }.toSet()
        return rows.filter { it.id !in replaced }
    }

    private val PIT_FACT = Regex("""<in-bse-co:([A-Za-z]+)\b[^>]*contextRef="([^"]+)"[^>]*>([^<]*)<""")

    /** Parses one PIT XBRL into its disclosure lines (empty when the file is missing or not a PIT filing). */
    fun trades(xml: String): List<Trade> {
        val by = LinkedHashMap<String, HashMap<String, String>>()
        for (m in PIT_FACT.findAll(xml)) by.getOrPut(m.groupValues[2]) { HashMap() }.putIfAbsent(m.groupValues[1], m.groupValues[3].trim())
        val main = by.values.firstOrNull { "Symbol" in it }.orEmpty()
        return by.values.filter { "NameOfThePerson" in it }.mapNotNull { x ->
            val date = runCatching { LocalDate.parse(x["DateOfAllotmentAdviceOrAcquisitionOfSharesOrSaleOfSharesSpecifyFromDate"]) }.getOrNull() ?: return@mapNotNull null
            val type = x["SecuritiesAcquiredOrDisposedTransactionType"].orEmpty()
            Trade(main["Symbol"].orEmpty(), x["NameOfThePerson"].orEmpty(), x["CategoryOfPerson"].orEmpty(),
                x["ModeOfAcquisitionOrDisposal"].orEmpty(), if (type.equals("Buy", true)) "buy" else if (type.equals("Sell", true)) "sell" else type.lowercase(),
                x["SecuritiesAcquiredOrDisposedNumberOfSecurity"]?.toDoubleOrNull() ?: 0.0, x["SecuritiesAcquiredOrDisposedValueOfSecurity"]?.toDoubleOrNull() ?: 0.0, date)
        }
    }

    /** What [readPit] got: the disclosure lines and how many of the filings asked for could be read. */
    class PitRead(val filings: List<PitFiling>, val trades: List<Trade>, val read: Int)

    /** Reads the XBRL of the newest [limit] filings in [json] (in parallel) and returns their disclosures, duplicates removed. */
    suspend fun readPit(f: Fetch, json: String, limit: Int): PitRead {
        val list = pitFilings(json).filter { Hosts.allowed(it.xml) }.take(limit)
        // ten files at a time, so a phone never opens dozens of connections to the archive at once
        val parsed = list.chunked(10).flatMap { batch -> coroutineScope { batch.map { p -> async { runCatching { trades(f.get(p.xml)) }.getOrDefault(emptyList()) } }.awaitAll() } }
        val trades = parsed.flatten().distinctBy { listOf(it.symbol, it.person.lowercase(), it.date, it.side, it.qty, it.value, it.mode) }
        return PitRead(list, trades, parsed.count { it.isNotEmpty() })
    }

    /** ₹ amounts in the unit that keeps chart labels short: crore when the largest is ≥ ₹1 crore, else lakh. */
    class Money(max: Double) {
        val crore = max >= 1e7
        val unit = if (crore) "₹ Cr" else "₹ L"
        fun of(v: Double) = Flows.round(v / if (crore) 1e7 else 1e5, 2)
    }

    // ---------------- takeover code (SAST Regulation 29) ----------------

    /** One Regulation 29 disclosure: who, bought or sold how much of the company (points), and what they hold after (as filed). */
    class Sast(val symbol: String, val who: String, val promoter: Boolean, val side: String, val mode: String,
               val points: Double, val after: Double, val date: LocalDate)

    /** Acquisitions and sales with their percentages, duplicates (the same disclosure filed twice) removed; newest first. */
    fun sast(json: String): List<Sast> {
        val root = J.parse(json) ?: return emptyList()
        val rows = if (root.isJsonArray) J.arr(json) else J.arr(json, "data")
        return rows.mapNotNull { o ->
            val side = when (o.s("acqSaleType")) { "Acquisition" -> "buy"; "Sale" -> "sell"; else -> return@mapNotNull null }
            val pts = (if (side == "buy") o.d("totAcqShare") else o.d("totSaleShare")) ?: return@mapNotNull null
            val date = Flows.date(o.s("timestamp")) ?: Flows.date(o.s("acquirerDate")) ?: return@mapNotNull null
            Sast(o.s("symbol").ifBlank { return@mapNotNull null }, o.s("acquirerName").replace(Regex("""\s+"""), " ").trim(), o.s("promoterType") == "Y",
                side, o.s("acquisitionMode"), pts, o.d("totAftShare") ?: 0.0, date)
        }.distinctBy { listOf(it.symbol, it.who.lowercase().replace(Regex("""[^a-z]"""), ""), it.side, it.points, it.after) }.sortedByDescending { it.date }
    }
    fun sastPath(from: LocalDate, to: LocalDate) = "corporate-sast-reg29?index=equities&from_date=${from.format(DMY)}&to_date=${to.format(DMY)}"
}

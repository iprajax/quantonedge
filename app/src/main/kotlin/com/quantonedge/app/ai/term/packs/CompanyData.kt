package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.EventActs
import com.quantonedge.app.ai.data.Filings
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.StockFeeds
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.temporal.ChronoUnit
import java.util.Locale

/** What the company commands share: NSE identity parsing, filings sorted into acts, peer groups and price traits from the local panel. Pure. */
object CompanyProfileData {
    const val SOURCE = "NSE"

    /** The fields of NSE's quote that say what a company is, besides the price ([q]). */
    class Identity(
        val q: StockFeeds.Quote, val isin: String, val macro: String, val sector: String, val industry: String, val basic: String,
        val listed: LocalDate?, val faceValue: Double?, val shares: Double?, val ffmc: Double?, val annualVol: Double?, val status: String, val board: String,
    ) {
        val freeFloat: Double? get() = if (ffmc != null && q.marketCap != null && q.marketCap > 0) ffmc / q.marketCap * 100 else null
        fun years(today: LocalDate): Double? = listed?.let { ChronoUnit.DAYS.between(it, today) / 365.25 }
        val levels: List<Pair<String, String>> get() = listOf("Macro" to macro, "Sector" to sector, "Industry" to industry, "Basic industry" to basic).filter { it.second.isNotBlank() }
    }

    fun identity(json: String): Identity? {
        val q = StockFeeds.quote(json) ?: return null
        val r = J.arr(json, "equityResponse").first()
        val sec = r.o("secInfo"); val trade = r.o("tradeInfo")
        fun pos(v: Double?) = v?.takeIf { it > 0 }
        return Identity(q, r.o("metaData")?.s("isinCode").orEmpty(), sec?.s("macro").orEmpty(), sec?.s("sector").orEmpty(), sec?.s("industryInfo").orEmpty(),
            sec?.s("basicIndustry").orEmpty(), sec?.s("listingDate")?.let(StockFeeds::date), pos(trade?.d("faceValue")), pos(trade?.d("issuedSize")),
            pos(trade?.d("ffmc")), pos(r.o("priceInfo")?.d("cmAnnualVolatility")), sec?.s("secStatus").orEmpty(), sec?.s("boardStatus").orEmpty())
    }

    /** Size bucket read off NSE's own index membership: in the Nifty 100 → large, Midcap 150 → mid, Smallcap 250 → small. */
    fun sizeBucket(indices: List<String>): String? {
        val set = indices.map { norm(it) }.toSet()
        return when {
            "nifty 100" in set -> "Large cap · Nifty 100"
            "nifty midcap 150" in set -> "Mid cap · Nifty Midcap 150"
            "nifty smallcap 250" in set -> "Small cap · Nifty Smallcap 250"
            "nifty microcap 250" in set -> "Micro cap · Nifty Microcap 250"
            else -> null
        }
    }

    private val ACRONYMS = setOf("IT", "ESG", "FPI", "PSU", "MNC", "CPSE", "PSE", "FMCG", "IPO", "SME", "EV", "AI", "NBFC", "REITS", "INVITS", "MAATR", "BHARAT")
    /** "NIFTY100 QUALITY 30" → "Nifty100 Quality 30", "NIFTY IT" → "Nifty IT". */
    fun indexName(index: String) = index.trim().split(Regex("""\s+""")).joinToString(" ") { w -> if (w.uppercase() in ACRONYMS) w.uppercase() else w.lowercase().replaceFirstChar { it.uppercase() } }

    private val SHORTER = listOf("Equal Weight" to "EW", "Equal-cap Weighted" to "Equal-cap", "Opportunities" to "Opp", " Sector" to "", "Low-volatility" to "Low Vol",
        "Total Market" to "Total Mkt", "Enhanced " to "", "Largemidcap" to "LargeMid", "Largemidsmall" to "LargeMidSmall", "Dividend" to "Div", "Quality" to "Qual")
    /** A chart label for an index name, at most about 16 characters: "Nifty100 Equal Weight" → "Nifty100 EW". */
    fun indexShort(index: String) = SHORTER.fold(indexName(index)) { t, (a, b) -> if (t.length > 16) t.replace(a, b) else t }.let { if (it.length > 17) it.take(16).trimEnd() + "…" else it }

    fun norm(index: String) = index.trim().lowercase(Locale.US).replace(Regex("""\s+"""), " ")
    fun years(v: Double) = String.format(Locale.US, "%.1f", v)
    fun fix(v: Double, digits: Int = 1) = String.format(Locale.US, "%.${digits}f", v)
    fun r1(v: Double) = Math.round(v * 10) / 10.0
    fun r2(v: Double) = Math.round(v * 100) / 100.0

    // ---------------------------------------------------------------- filings, sorted into what the company did

    fun announcementsPath(symbol: String, from: LocalDate, to: LocalDate) =
        "corporate-announcements?index=equities&from_date=${StockFeeds.dmy(from)}&to_date=${StockFeeds.dmy(to)}&symbol=${StockFeeds.enc(symbol)}"

    /** One filing: when, its own words, and what it says the company did ([act] is null for a takeover-code disclosure). */
    class Act(val at: LocalDateTime, val subject: String, val gist: String, val act: EventActs.Act?, val label: String, val group: EventActs.Group) {
        val date: LocalDate get() = at.toLocalDate()
        val routine get() = group == EventActs.Group.ROUTINE
    }

    private val TAKEOVER = Regex("""(?i)takeover regulations|substantial acquisition of shares""")
    private val AUDIT_REPORT = Regex("""(?i)report of (the )?auditors?|auditors?'? report""")
    private val INVESTOR_MEET = Regex("""(?i)investor conference|investor meet|con\.? ?call""")
    private val INTIMATION = Regex("""(?i)to announce .{0,60}results on|board meeting to be held|intimation of board meeting""")
    /** "disclosure" contains "closure", which the shared rules read as a shutdown. */
    private val DISCLOSURE = Regex("""(?i)disclosures?""")
    private val ESOP = Regex("""(?i)\besop|\besos|\besps""")
    private val LEAD = Regex("""^.{0,90}?\bhas (?:informed|submitted)(?: to)? the Exchange[ ,]*(?:regarding|about|that|a copy of)?\s*""", RegexOption.IGNORE_CASE)

    /**
     * Each filing is classified on its subject plus its own words with [EventActs]. A few NSE spellings are read first because the keyword
     * rules misread them: takeover-code disclosures (holders' declarations, not offers), auditors' reports (part of results), results-date
     * intimations (a board meeting, not results), ESOP allotments (not a preferential issue) and investor conferences.
     */
    fun acts(json: String): List<Act> = Filings.parseNseApi(json).mapNotNull { x ->
        val at = x.at ?: return@mapNotNull null
        val gist = Flows.gist(x.text.replace(LEAD, "")).ifBlank { x.subject }
        val words = (if (x.subject.endsWith("Updates", true)) "" else x.subject + " · ") + gist
        val act: EventActs.Act? = when {
            TAKEOVER.containsMatchIn(x.subject) -> null
            AUDIT_REPORT.containsMatchIn(gist) -> EventActs.Act.RESULTS
            INTIMATION.containsMatchIn(gist) -> EventActs.Act.BOARD_MEETING
            ESOP.containsMatchIn(words) -> EventActs.Act.PREFERENTIAL
            INVESTOR_MEET.containsMatchIn(words) -> EventActs.Act.ANALYST_MEET
            else -> EventActs.classifyAll(words.replace(DISCLOSURE, " ")).let { all -> if (EventActs.Act.RESULTS in all) EventActs.Act.RESULTS else all.first() }
        }
        val label = when { act == null -> "Takeover-code disclosure"; act == EventActs.Act.PREFERENTIAL && ESOP.containsMatchIn(words) -> ESOP_LABEL; else -> act.label }
        Act(at, x.subject, gist, act, label, act?.group ?: EventActs.Group.COMPLIANCE)
    }.sortedBy { it.at }
    const val ESOP_LABEL = "ESOP allotment"

    /** A colour name for each group of acts (no green/red: those mean price direction). */
    fun color(g: EventActs.Group) = when (g) {
        EventActs.Group.NUMBERS -> "blue"; EventActs.Group.DEALS -> "violet"; EventActs.Group.CAPITAL -> "pink"; EventActs.Group.PAYOUT -> "saffron"
        EventActs.Group.PEOPLE -> "text"; EventActs.Group.COMPLIANCE -> "saffron"; EventActs.Group.BUSINESS -> "muted"; EventActs.Group.ROUTINE -> "dim"
    }
    fun shortGroup(g: EventActs.Group) = when (g) {
        EventActs.Group.DEALS -> "Deals"; EventActs.Group.CAPITAL -> "Capital"; EventActs.Group.PAYOUT -> "Payouts"; EventActs.Group.PEOPLE -> "People"
        EventActs.Group.BUSINESS -> "Business"; EventActs.Group.NUMBERS -> "Numbers"; EventActs.Group.COMPLIANCE -> "Legal & rules"; EventActs.Group.ROUTINE -> "Routine"
    }

    /** Ex-dates of corporate actions (dividends, splits, buybacks) from NSE's company snapshot, newest first. */
    fun exDates(corpJson: String): List<Pair<LocalDate, String>> = J.obj(corpJson)?.o("corporate_actions")?.let { o ->
        o.get("data")?.takeIf { it.isJsonArray }?.asJsonArray?.mapNotNull { e -> e.takeIf { it.isJsonObject }?.asJsonObject?.let { a -> Flows.date(a.s("exdate"))?.let { it to a.s("purpose") } } }
    }.orEmpty().sortedByDescending { it.first }

    // ---------------------------------------------------------------- peers and traits from the local panel

    /** The official sector index the stock belongs to with the fewest members (the closest peer group), and those members. */
    suspend fun peerGroup(f: Fetch, symbol: String, panel: Panel): Pair<String, List<String>>? {
        val book = f.sectors() ?: return null
        return book.members.filter { (_, m) -> symbol in m && m.count { panel.of(it) != null } >= 4 }.minByOrNull { it.value.size }?.let { it.key to it.value.filter { s -> panel.of(s) != null } }
    }

    /** Measurable traits of one stock over the year ending on day [d]: percent, ₹ crore, plain numbers. Null where history is short. */
    class Traits(val ret1y: Double?, val ret3m: Double?, val vol: Double?, val maxDd: Double?, val liquidity: Double?, val beta: Double?)

    fun traits(p: Panel, s: Int, d: Int, bench: Map<LocalDate, Double>): Traits {
        val adj = p.adj[s]
        val from = d - 251
        var peak = Double.NaN; var dd = 0.0
        if (from >= 0) for (i in from..d) { val v = adj[i].toDouble(); if (v.isNaN()) continue; if (peak.isNaN() || v > peak) peak = v; dd = minOf(dd, v / peak - 1) }
        val values = (maxOf(0, d - 59)..d).map { p.value[s][it] }.filter { !it.isNaN() }.sorted()
        return Traits(Market.change(p, s, d, 252)?.times(100), Market.change(p, s, d, 63)?.times(100), Market.vol(p, s, d, 252)?.times(100),
            if (from >= 0 && !peak.isNaN()) dd * 100 else null, values.takeIf { it.size >= 20 }?.let { it[it.size / 2] / 1e7 }, beta(p, s, d, bench))
    }

    private fun beta(p: Panel, s: Int, d: Int, bench: Map<LocalDate, Double>): Double? {
        if (d < 252 || bench.isEmpty()) return null
        val xs = ArrayList<Double>(); val ys = ArrayList<Double>()
        for (i in d - 251..d) {
            val r = p.ret[s][i]; val a = bench[p.dates[i - 1]]; val b = bench[p.dates[i]]
            if (r.isNaN() || a == null || b == null || a <= 0) continue
            ys += r.toDouble(); xs += b / a - 1
        }
        if (xs.size < 200) return null
        val mx = xs.average(); val my = ys.average()
        val cov = xs.indices.sumOf { (xs[it] - mx) * (ys[it] - my) }; val v = xs.sumOf { (it - mx) * (it - mx) }
        return if (v > 0) cov / v else null
    }

    /** Index closes by date for one NSE index name, matched without regard to case. */
    fun closes(history: Map<String, List<Sectors.IndexDay>>, name: String): Map<LocalDate, Double> =
        history.entries.firstOrNull { norm(it.key) == norm(name) }?.value?.associate { it.date to it.close }.orEmpty()

    /** Percentile (0..100) of [v] among [all]: the share of the others it is above, ties counted half. */
    fun percentile(v: Double, all: List<Double>): Double {
        if (all.size < 2) return 50.0
        val below = all.count { it < v }; val same = all.count { it == v } - 1
        return (below + same / 2.0) / (all.size - 1) * 100
    }

    fun median(xs: List<Double>): Double? = xs.sorted().let { if (it.isEmpty()) null else if (it.size % 2 == 1) it[it.size / 2] else (it[it.size / 2 - 1] + it[it.size / 2]) / 2 }
}

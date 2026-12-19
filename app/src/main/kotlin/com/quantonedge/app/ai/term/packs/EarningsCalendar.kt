package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.StockFeeds
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.EarningsData.cr
import com.quantonedge.app.ai.term.packs.EarningsData.r1
import com.quantonedge.app.ai.term.packs.EarningsData.share
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime

/** The market-wide side of earnings: board meetings ahead, the results season by day, and the results wire. */
object EarningsBoard {
    /** What a board meets for. A meeting called for several things counts once, under the first that matches, in this order. */
    enum class Kind(val key: String, val label: String, val color: String, val match: Regex?) {
        RESULTS("results", "Results", "blue", Regex("""(?i)financial result|quarterly result|audited""")),
        DIVIDEND("dividend", "Dividend", "green", Regex("""(?i)dividend""")),
        BUYBACK("buyback", "Buyback", "violet", Regex("""(?i)buy-?\s?back""")),
        BONUS("bonus", "Bonus or split", "pink", Regex("""(?i)bonus|split|sub-?division""")),
        FUNDS("funds", "Fund raising", "saffron", Regex("""(?i)fund rais|raising of funds|preferential|rights issue|qualified institution|debentures""")),
        OTHER("other", "Other", "muted", null);

        companion object {
            fun of(text: String) = entries.first { it.match == null || it.match.containsMatchIn(text) }
            /** "results", "dividends", "fund raising", "split" → the kind asked for; null for anything else. */
            fun asked(arg: String): Kind? {
                val a = arg.trim().lowercase()
                return when {
                    a.isEmpty() -> null
                    a.startsWith("result") || a.startsWith("earning") -> RESULTS
                    a.startsWith("div") -> DIVIDEND
                    a.startsWith("buy") -> BUYBACK
                    a.startsWith("bonus") || a.startsWith("split") -> BONUS
                    a.startsWith("fund") || a.startsWith("qip") || a.startsWith("rais") -> FUNDS
                    else -> null
                }
            }
        }
    }

    data class Meeting(val symbol: String, val company: String, val date: LocalDate, val purpose: String, val kind: Kind)

    private val CONSIDER = Regex("""(?i)\bto (?:inter[- ]alia )?consider(?: and approve)?(?: the)?\s+(.+?)\.?\s*$""")
    private const val NOTICE = "Board Meeting Intimation"

    /**
     * NSE's board-meeting list, one meeting per company and date. A meeting usually has two rows: the notice, whose sentence ends
     * "… to consider Dividend.", and a row with the stated purpose. The stated purpose is shown unless it is only "Other business
     * matters"; both are read to decide the kind.
     */
    fun meetings(json: String): List<Meeting> = J.arr(json).mapNotNull { o ->
        val symbol = o.s("bm_symbol").ifBlank { return@mapNotNull null }
        Triple(symbol, StockFeeds.date(o.s("bm_date")) ?: return@mapNotNull null, o)
    }.groupBy { it.first to it.second }.map { (key, rows) ->
        val (notices, others) = rows.map { it.third }.partition { it.s("bm_purpose").startsWith(NOTICE, true) }
        val stated = others.map { it.s("bm_purpose") }.filter { it.isNotBlank() }.distinct()
        val told = notices.mapNotNull { CONSIDER.find(it.s("bm_desc"))?.groupValues?.get(1)?.trim()?.takeIf { t -> t.isNotBlank() } }.distinct()
        val purpose = stated.filterNot { it.startsWith("Other business", true) }.ifEmpty { told }.ifEmpty { stated }.firstOrNull() ?: "Board meeting"
        Meeting(key.first, rows.first().third.s("sm_name"), key.second, purpose.replace("/", ", ").replace(Regex("""\s+"""), " ").replaceFirstChar { it.uppercase() }, Kind.of((stated + told).joinToString(" ")))
    }

    /** NSE's event calendar: the board meetings called to consider financial results, one row per company and date. */
    fun resultDays(json: String): List<Meeting> = J.arr(json).mapNotNull { o ->
        val purpose = o.s("purpose")
        if (!purpose.contains("Financial Results", true)) return@mapNotNull null
        Meeting(o.s("symbol").ifBlank { return@mapNotNull null }, o.s("company"), StockFeeds.date(o.s("date")) ?: return@mapNotNull null, purpose.replace("/", ", "), Kind.RESULTS)
    }.distinctBy { it.symbol to it.date }

    /** symbol → average traded value over the last 20 sessions in the phone's own price history (empty if it isn't downloaded). Used only to put well-known names first. */
    suspend fun liquidity(f: Fetch): Map<String, Double> {
        val p = runCatching { f.market(30) }.getOrNull() ?: return emptyMap()
        val from = maxOf(0, p.days - 20)
        return p.symbols.indices.associate { i ->
            val v = (from until p.days).map { p.value[i][it] }.filter { !it.isNaN() }
            p.symbols[i] to if (v.isEmpty()) 0.0 else v.sum().toDouble() / v.size
        }
    }

    fun mine(f: Fetch) = (f.holdings.map { it.name.uppercase() } + f.watched.map { it.uppercase() }).toSet()
    fun lastQuarterEnd(today: LocalDate): LocalDate {
        val first = today.withDayOfMonth(1).minusMonths(((today.monthValue - 1) % 3).toLong())
        return first.minusDays(1)
    }
    fun two(n: Int) = n.toString().padStart(2, '0')
    fun time(t: java.time.LocalDateTime) = "${StockFeeds.dayShort(t.toLocalDate())}, ${two(t.hour)}:${two(t.minute)}"
    fun plural(n: Int, one: String, many: String = one + "s") = "$n ${if (n == 1) one else many}"
}

private val EARN = Family.EARNINGS
private val CAL = Family.CALENDAR

/** /boardcal [results|dividend|funds|buyback|bonus] — four weeks of board meetings as a calendar, by what each will consider. */
object EarningsBoardCalFeature : Feature {
    override val id = "boardcal"
    override val usage = "/boardcal results"
    override val help = "Board meetings calendar: four weeks of meetings by purpose — results, dividend, fund raising, buyback"
    override val group = Group.MARKET
    override val method = "NSE's board-meeting list for the current week and the three after it, read by this phone. Each meeting is sorted on the phone by its stated purpose into " +
        "results, dividend, buyback, bonus or split, fund raising, or other; a meeting called for several things counts once, under the first of those. " +
        "Companies usually announce a meeting about a week ahead, so later weeks fill in over time. Your holdings and watched stocks are matched on the phone and listed first; they are never sent."
    override val triggers = listOf(Regex("""(?i)\bboard meetings? (calendar|this week|next week|coming up)\b"""))
    override val visuals = listOf(
        Visual("weekstrip", "Board meetings by day, four weeks", CAL, "See which days ahead are crowded with board meetings and what the boards will consider",
            "Which days need watching for announcements", "", listOf("board meeting", "calendar", "upcoming results", "dividend meeting", "fund raising", "week ahead")),
        Visual("donut", "What boards will decide: meetings by purpose", CAL, "Know whether the coming meetings are mostly about results, payouts or raising money",
            "What kind of news to expect next", "", listOf("meeting purpose", "fund raising", "buyback", "bonus", "dividend")),
        Visual("block:table", "Next board meetings with purpose", CAL, "Read who meets when and for what, with your own stocks first", "Which meeting to follow up", ""),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val from = f.today.with(DayOfWeek.MONDAY); val to = from.plusDays(27)
        val raw = runCatching { f.nse("corporate-board-meetings?index=equities&from_date=${StockFeeds.dmy(from)}&to_date=${StockFeeds.dmy(to)}") }.getOrDefault("")
        val all = EarningsBoard.meetings(raw).filter { it.date in from..to }
        if (all.isEmpty()) return Card.error(if (raw.isBlank()) "Couldn't reach NSE's board-meeting list just now." else
            "NSE lists no board meetings between ${StockFeeds.dayShort(from)} and ${StockFeeds.dayShort(to)}.", "/boardcal", "/calendar")
        return card(all, from, to, f.today, EarningsBoard.Kind.asked(arg), EarningsBoard.mine(f), EarningsBoard.liquidity(f))
    }

    fun card(all: List<EarningsBoard.Meeting>, from: LocalDate, to: LocalDate, today: LocalDate, want: EarningsBoard.Kind?, mine: Set<String>, liquid: Map<String, Double>): String {
        val kinds = EarningsBoard.Kind.entries.filter { k -> all.any { it.kind == k } }
        fun known(m: EarningsBoard.Meeting) = -(liquid[m.symbol] ?: 0.0)
        val days = all.groupBy { it.date }.toSortedMap().map { (d, ms) ->
            mapOf("date" to d.toString(), "counts" to kinds.associate { k -> k.key to ms.count { it.kind == k } }.filterValues { it > 0 },
                "names" to ms.sortedWith(compareBy<EarningsBoard.Meeting>({ it.symbol !in mine }, { known(it) })).take(4).joinToString(", ") { it.symbol } + if (ms.size > 4) " +${ms.size - 4}" else "")
        }
        val ahead = all.filter { it.date >= today }
        val focus = (if (want != null) ahead.filter { it.kind == want } else ahead).sortedWith(compareBy<EarningsBoard.Meeting>({ it.symbol !in mine }, { it.date }, { known(it) }))
        val listed = focus.ifEmpty { (if (want != null) all.filter { it.kind == want } else all).sortedWith(compareByDescending<EarningsBoard.Meeting> { it.date }.thenBy { known(it) }) }
        val byKind = kinds.map { k -> k to ahead.count { it.kind == k } }.filter { it.second > 0 }.sortedByDescending { it.second }
        val what = want?.label?.lowercase() ?: "board"
        val c = Card("Board meetings · ${StockFeeds.dayShort(from)} – ${StockFeeds.dayShort(to)}", "violet")
            .headline(if (focus.isEmpty()) "No ${if (want != null) what + " " else ""}meetings announced from today" else "${EarningsBoard.plural(focus.size, "$what meeting")} ahead",
                (if (byKind.isEmpty()) "${all.size} held earlier this week" else byKind.joinToString(" · ") { "${it.second} ${it.first.label.lowercase()}" }) + " · to ${StockFeeds.dayShort(to)}")
            .viz("weekstrip", 248, mapOf("from" to from.toString(), "to" to to.toString(), "today" to today.toString(), "unit" to "meetings", "dimPast" to true,
                "kinds" to kinds.map { mapOf("key" to it.key, "label" to it.label, "color" to it.color) }, "days" to days),
                "Each cell is a day: the number is how many boards meet, the strip under it shows what for. Today is outlined; days already past are faded.")
        if (byKind.isNotEmpty()) c.viz("donut", 190, mapOf("centre" to "${ahead.size}", "centreLabel" to "meetings", "nameLabel" to "Purpose", "valueLabel" to "No.", "unit" to "",
            "items" to byKind.map { mapOf("label" to it.first.label, "value" to it.second, "color" to it.first.color) }),
            "Board meetings from today to ${StockFeeds.dayShort(to)}, by the main thing each will consider.")
        return c.table(if (focus.isEmpty()) "Held this week" else "Coming up" + (want?.let { " · ${it.label.lowercase()}" } ?: ""), listOf("Date", "Company", "To consider"),
            listed.take(12).map { m ->
                Card.TableRow(listOf(StockFeeds.dayShort(m.date), (if (m.symbol in mine) "★ " else "") + m.symbol, m.purpose.take(38)), listOf("", "", if (m.kind == EarningsBoard.Kind.OTHER) "" else "blue"),
                    action = "/events ${m.symbol}", highlight = m.symbol in mine)
            })
            .note("From NSE's board-meeting list. Companies usually give about a week's notice, so the later weeks fill in as meetings are announced.")
            .sources("NSE")
            .pills(*(listOfNotNull(if (want != EarningsBoard.Kind.RESULTS) "/boardcal results" else "/boardcal", "/earnseason", "/resultswire", listed.firstOrNull()?.let { "/events ${it.symbol}" }, "/calendar")).toTypedArray())
            .json("${EarningsBoard.plural(ahead.size, "board meeting")} announced from ${StockFeeds.dayShort(today)} to ${StockFeeds.dayShort(to)}" +
                (if (byKind.isEmpty()) "" else ": " + byKind.joinToString(", ") { "${it.second} ${it.first.label.lowercase()}" }) + ". " +
                (if (listed.isEmpty()) "" else "Next: " + listed.take(4).joinToString("; ") { "${it.symbol} on ${StockFeeds.dayShort(it.date)} (${it.purpose.take(40).lowercase()})" } + ". ") + "Source: NSE.")
    }
}

/** /earnseason — the results season by day: how many companies have held their results board meeting, and what is still to come. */
object EarningsSeasonFeature : Feature {
    override val id = "earnseason"
    override val usage = "/earnseason"
    override val help = "Results season tracker: companies reporting each day, how much of the season is done, what is next"
    override val group = Group.MARKET
    override val method = "NSE's event calendar from the day after the last quarter ended to three weeks ahead, read by this phone. A company counts on the day its board meets to consider " +
        "financial results (once per company, on its first such date); the share done is companies whose meeting date has passed out of all those with a date so far, " +
        "so it can dip when late companies announce. Well-known names are listed first using your downloaded price history; nothing about you is sent."
    override val triggers = listOf(Regex("""(?i)\b(earnings|results|reporting) season\b"""))
    override val visuals = listOf(
        Visual("combo", "Companies reporting each day, and season done", EARN, "See the daily rush of results and how far through the reporting season the market is",
            "Is the season's news flow ahead or mostly over", "", listOf("results season", "earnings season", "reporting calendar", "how many reported", "season progress")),
        Visual("block:table", "Results board meetings: next or latest", EARN, "Read which companies report next, or the latest to have reported once the season ends", "Whose numbers to look at next", ""),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val quarter = EarningsBoard.lastQuarterEnd(f.today)
        val from = quarter.plusDays(1); val to = minOf(f.today.plusDays(21), from.plusDays(99))
        val raw = runCatching { f.nse("event-calendar?index=equities&from_date=${StockFeeds.dmy(from)}&to_date=${StockFeeds.dmy(to)}") }.getOrDefault("")
        val all = EarningsBoard.resultDays(raw).filter { it.date in from..to }
        if (all.isEmpty()) return Card.error(if (raw.isBlank()) "Couldn't reach NSE's event calendar just now." else
            "NSE's calendar shows no results board meetings since ${StockFeeds.dayShort(from)} yet. The season usually starts about two weeks after a quarter ends.", "/earnseason", "/boardcal results")
        return card(all, quarter, f.today, EarningsBoard.mine(f), EarningsBoard.liquidity(f))
    }

    fun card(all: List<EarningsBoard.Meeting>, quarter: LocalDate, today: LocalDate, mine: Set<String>, liquid: Map<String, Double>): String {
        val first = all.groupBy { it.symbol }.map { (_, v) -> v.minBy { it.date } }
        val perDay = first.groupingBy { it.date }.eachCount().toSortedMap()
        val total = first.size; val done = first.count { it.date <= today }
        val peak = perDay.maxBy { it.value }
        val season = EarningsData.label(quarter)
        val start = perDay.firstKey(); val end = perDay.lastKey()
        var running = 0
        val items = generateSequence(start) { it.plusDays(1) }.takeWhile { it <= end }.map { d ->
            val n = perDay[d] ?: 0; running += n
            mapOf("label" to StockFeeds.dayShort(d), "bars" to listOf(n), "lines" to listOf(r1(running * 100.0 / total)), "note" to if (d > today) "scheduled" else null, "muted" to (d > today))
        }.toList()
        fun known(m: EarningsBoard.Meeting) = -(liquid[m.symbol] ?: 0.0)
        val next = first.filter { it.date > today }.sortedWith(compareBy<EarningsBoard.Meeting>({ it.date }, { it.symbol !in mine }, { known(it) }))
        val latest = first.filter { it.date <= today }.sortedWith(compareByDescending<EarningsBoard.Meeting> { it.date }.thenBy { it.symbol !in mine }.thenBy { known(it) })
        val listed = next.ifEmpty { latest }.take(10)
        val pctDone = done * 100.0 / total
        return Card("Results season · $season · ${StockFeeds.dayShort(start)} – ${StockFeeds.dayShort(end)}", "blue")
            .headline("${share(pctDone)} of the $season season is done", "$done of $total companies have held their results board meeting · busiest day ${StockFeeds.dayShort(peak.key)} (${peak.value})")
            .viz("combo", 250, EarningsDesk.combo("", listOf("Companies that day"), "%", listOf("Season done"), items, "yLabel" to "Companies", "lineLabel" to "Done", "lineSigned" to false, "lineMax" to 100, "labels" to "none"),
                "Bars: companies whose board met for results that day" + (if (total > done) " (faded: still to come)" else "") + ". Line: share of the season's companies done by then, %.")
            .kpis(listOf(
                Card.Kpi("Reported", "$done", null, "of $total with a date"),
                Card.Kpi("Still to come", "${total - done}", null, if (total > done) "to ${StockFeeds.dayShort(end)}" else "season over"),
                Card.Kpi("Busiest day", "${peak.value}", null, StockFeeds.dayShort(peak.key)),
            ))
            .table(if (next.isEmpty()) "Latest to report" else "Next to report", listOf("Date", "Company", "Meeting for"), listed.map { m ->
                Card.TableRow(listOf(StockFeeds.dayShort(m.date), (if (m.symbol in mine) "★ " else "") + m.symbol, m.purpose.take(38)), action = if (m.date <= today) "/qoq ${m.symbol}" else "/events ${m.symbol}", highlight = m.symbol in mine)
            })
            .note("Counted from NSE's event calendar: board meetings called to consider financial results since the quarter ended on ${StockFeeds.day(quarter)} (a late filer's meeting for an earlier period counts too). Results normally come out the same day.")
            .sources("NSE")
            .pills(*(listOfNotNull("/resultswire", "/boardcal results", latest.firstOrNull()?.let { "/qoq ${it.symbol}" }, "/filingrush", "/results tomorrow")).toTypedArray())
            .json("$season results season: $done of $total companies (${share(pctDone)}) have held their results board meeting as of ${StockFeeds.dayShort(today)}; ${total - done} more are scheduled. " +
                "Busiest day: ${StockFeeds.dayShort(peak.key)} with ${peak.value} companies. Source: NSE event calendar.")
    }
}

/** /resultswire — who filed results in the last week, with the numbers of the best-known names. */
object EarningsWireFeature : Feature {
    override val id = "resultswire"
    override val usage = "/resultswire"
    override val help = "Results wire: who filed quarterly results in the last 7 days, with revenue, profit and margin"
    override val group = Group.MARKET
    override val method = "NSE's list of results filings for the last seven days, read by this phone (one entry per company: its newest quarter, consolidated when filed). " +
        "For up to six companies — the quarter just ended first, the most traded in your downloaded price history, then first filings and the newest — the filing itself (XBRL) is opened to read revenue and net profit; " +
        "net margin is profit ÷ revenue (total income for banks and lenders). A filing marked revised replaces an earlier one. Nothing about you is sent."
    override val triggers = listOf(Regex("""(?i)\b(results wire|who (has |have )?(reported|declared|filed) (results|earnings|numbers))\b"""))
    override val visuals = listOf(
        Visual("netbars", "Net margin of the latest companies to report", EARN, "See at a glance which of the newest results were profitable and how richly",
            "Which fresh result deserves a closer look", "", listOf("latest results", "who reported", "results today", "net margin", "results wire")),
        Visual("weekstrip", "Results filings by day: new and revised", CAL, "See how many results reached the exchange each day this week, and how many were corrections",
            "Whether the wire is busy or winding down", "", listOf("results filings", "revised results", "filings per day")),
        Visual("block:table", "Latest results with revenue and profit", EARN, "Read the newest results: quarter, revenue, net profit and when they were filed", "Whose numbers to open first", ""),
    )
    private const val READ = 6
    private const val MAX_KB = 300.0

    override suspend fun run(arg: String, f: Fetch): String {
        val from = f.today.minusDays(7)
        val raw = runCatching { f.nse(EarningsData.recentPath(from, f.today, 200)) }.getOrDefault("")
        val all = EarningsData.parseList(raw).filter { it.at != null && it.at.toLocalDate() in from..f.today }
        if (all.isEmpty()) return Card.error(if (raw.isBlank()) "Couldn't reach NSE's results filings just now." else
            "No company filed quarterly results with NSE between ${StockFeeds.dayShort(from)} and ${StockFeeds.dayShort(f.today)}.", "/resultswire", "/earnseason")
        val liquid = EarningsBoard.liquidity(f)
        val current = EarningsBoard.lastQuarterEnd(f.today)
        // one entry per company: its newest quarter, consolidated if it filed one, the latest version of that;
        // the quarter just ended comes before corrections to older ones, then the most traded, then first filings, then the newest
        val heads = all.groupBy { it.symbol }.map { (_, v) -> v.sortedWith(compareByDescending<EarningsData.Filing> { it.end }.thenByDescending { it.consolidated }.thenByDescending { it.at }).first() }
            .sortedWith(compareByDescending<EarningsData.Filing> { it.end >= current }.thenByDescending { liquid[it.symbol] ?: 0.0 }.thenBy { it.revised }.thenByDescending { it.at })
        val picks = heads.filter { (it.kb ?: 0.0) <= MAX_KB && com.quantonedge.app.ai.term.Hosts.allowed(it.url) }.take(READ)
        val read = coroutineScope { picks.map { r -> async { r to EarningsData.parse(runCatching { f.get(r.url) }.getOrDefault(""), r) } }.awaitAll() }
            .mapNotNull { (r, q) -> q?.let { r to it } }
        return card(all, heads, read, from, f.today, EarningsBoard.mine(f))
    }

    fun card(all: List<EarningsData.Filing>, heads: List<EarningsData.Filing>, read: List<Pair<EarningsData.Filing, EarningsData.Quarter>>, from: LocalDate, today: LocalDate, mine: Set<String>): String {
        val fresh = heads.count { !it.revised }; val newest = all.maxBy { it.at!! }
        val days = heads.groupBy { it.at!!.toLocalDate() }.toSortedMap().map { (d, v) ->
            mapOf("date" to d.toString(), "counts" to mapOf("new" to v.count { !it.revised }, "revised" to v.count { it.revised }).filterValues { it > 0 },
                "names" to v.take(4).joinToString(", ") { it.symbol } + if (v.size > 4) " +${v.size - 4}" else "")
        }
        val margins = read.mapNotNull { (r, q) -> q.netMargin?.let { Triple(r, q, it) } }.sortedByDescending { it.third }
        val c = Card("Results wire · ${StockFeeds.dayShort(from)} – ${StockFeeds.dayShort(today)}", "blue")
            .headline("${EarningsBoard.plural(heads.size, "company", "companies")} filed results", "$fresh first filings · ${heads.size - fresh} revised · newest ${newest.symbol} (${EarningsBoard.time(newest.at!!)})")
        if (margins.isNotEmpty()) c.viz("netbars", (margins.size * 26 + 56).coerceIn(150, 280), mapOf("unit" to "%", "horizontal" to true, "signed" to true, "yLabel" to "Company", "xLabel" to "Net profit as % of revenue",
            "items" to margins.map { (r, q, m) -> mapOf("label" to r.symbol, "value" to r1(m), "note" to "${q.label} · revenue ${cr(q.base)} · net profit ${cr(q.profit)}") }),
            "Net profit as a share of revenue in the quarter each company just filed (green = profit, red = loss). Tap a bar for the figures.")
        c.viz("weekstrip", 150, mapOf("from" to from.toString(), "to" to today.toString(), "today" to today.toString(), "unit" to "companies",
            "kinds" to listOf(mapOf("key" to "new", "label" to "First filing", "color" to "blue"), mapOf("key" to "revised", "label" to "Revised", "color" to "saffron")), "days" to days),
            "Companies whose results reached NSE each day, split into first filings and revised ones.")
        if (read.isNotEmpty()) c.table("Latest results (₹ crore)", listOf("Company", "Quarter", "Revenue", "Net profit", "Margin"), read.map { (r, q) ->
            Card.TableRow(listOf((if (r.symbol in mine) "★ " else "") + r.symbol, q.label + if (r.revised) " rev." else "", EarningsDesk.amount(q.base), EarningsDesk.amount(q.profit), share(q.netMargin)),
                listOf("", "", "", EarningsData.tone(q.profit), ""), action = "/profitbridge ${r.symbol}", highlight = r.symbol in mine)
        })
        val rest = heads.filter { h -> read.none { it.first.symbol == h.symbol } }
        return c.rows(if (read.isEmpty()) "Filed in the last 7 days" else "Also filed", rest.take(10).map { r ->
            Card.Row((if (r.symbol in mine) "★ " else "") + r.symbol, listOfNotNull(EarningsData.label(r.end), if (r.consolidated) "consolidated" else "standalone", if (r.audited) "audited" else "unaudited",
                if (r.revised) "revised" + (if (r.remark.isNotBlank()) ": " + r.remark.take(60) else "") else null).joinToString(" · "),
                EarningsBoard.time(r.at!!), action = "/profitbridge ${r.symbol}", pinned = r.symbol in mine)
        })
            .note("From NSE's results-filing list. A revised filing corrects one the company made earlier; figures here are from the newest version.")
            .sources(*listOfNotNull("NSE", if (read.isNotEmpty()) EarningsData.SOURCE else null).toTypedArray())
            .pills(*(read.take(2).map { "/profitbridge ${it.first.symbol}" } + listOf("/earnseason", "/filingrush", "/boardcal results")).toTypedArray())
            .json("${EarningsBoard.plural(heads.size, "company", "companies")} filed quarterly results with NSE from ${StockFeeds.dayShort(from)} to ${StockFeeds.dayShort(today)} ($fresh first filings, ${heads.size - fresh} revised). " +
                (if (read.isEmpty()) "" else "Figures read: " + read.take(5).joinToString("; ") { (r, q) -> "${r.symbol} ${q.label} revenue ${cr(q.base)}, net profit ${cr(q.profit)}" } + ". ") + "Source: NSE filings.")
    }
}

/** /filingrush — when results reach the exchange: by hour of the day and by day, in and out of market hours. */
object EarningsFilingRushFeature : Feature {
    override val id = "filingrush"
    override val usage = "/filingrush"
    override val help = "When results hit the exchange: filings by hour and by day, and how many land outside market hours"
    override val group = Group.MARKET
    override val method = "The newest results filings on NSE's list for the last 30 days (up to 1,000; whole days only), read by this phone and bucketed by the time each reached the exchange (IST). " +
        "Market hours are 09:15 to 15:30 on weekdays; exchange holidays on weekdays are not separated out. Nothing about you is sent."
    override val visuals = listOf(
        Visual("combo", "Results filings by hour of the day", EARN, "See at what time of day companies send their results to the exchange",
            "When to check for fresh results", "", listOf("filing time", "results timing", "after market hours", "hour of day", "when results come")),
        Visual("weekstrip", "Results filings by day and timing", CAL, "See which days carried the most results filings and whether they came during or after trading",
            "Whether results usually move the stock the next morning", "", listOf("filings per day", "after close", "weekend results", "filing rush")),
        Visual("block:verdict", "How many results land outside market hours", EARN, "Get the share of results filed after the close, before the open and on weekends", "Whether to expect the reaction next session", ""),
    )
    private val OPEN = LocalTime.of(9, 15)
    private val CLOSE = LocalTime.of(15, 30)
    private val TIMING = listOf(Triple("after", "After close", "blue"), Triple("market", "Market hours", "green"), Triple("before", "Before open", "violet"), Triple("weekend", "Weekend", "saffron"))

    fun timing(t: java.time.LocalDateTime) = when {
        t.dayOfWeek == DayOfWeek.SATURDAY || t.dayOfWeek == DayOfWeek.SUNDAY -> "weekend"
        t.toLocalTime() < OPEN -> "before"
        t.toLocalTime() < CLOSE -> "market"
        else -> "after"
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val from = f.today.minusDays(30)
        val raw = runCatching { f.nse(EarningsData.recentPath(from, f.today, 1000)) }.getOrDefault("")
        val listed = EarningsData.parseList(raw).filter { it.at != null && it.at.toLocalDate() in from..f.today }
        // NSE returns the newest filings first; when there are more than it sent, the oldest day in the list is cut short, so it is left out.
        val cut = (J.obj(raw)?.d("totalCount") ?: 0.0) > J.arr(raw, "data").size
        val oldest = listed.minOfOrNull { it.at!!.toLocalDate() }
        val all = if (cut) listed.filter { it.at!!.toLocalDate() != oldest } else listed
        if (all.isEmpty()) return Card.error(if (raw.isBlank()) "Couldn't reach NSE's results filings just now." else
            "No results filings on NSE between ${StockFeeds.dayShort(from)} and ${StockFeeds.dayShort(f.today)}.", "/filingrush", "/earnseason")
        return card(all, f.today)
    }

    fun card(all: List<EarningsData.Filing>, today: LocalDate): String {
        val times = all.map { it.at!! }
        val n = times.size
        val byHour = times.groupingBy { it.hour }.eachCount()
        val hours = (byHour.keys.min()..byHour.keys.max()).toList()
        var running = 0
        val items = hours.map { h ->
            val k = byHour[h] ?: 0; running += k
            mapOf("label" to "$h", "bars" to listOf(k), "lines" to listOf(r1(running * 100.0 / n)), "note" to "${EarningsBoard.two(h)}:00–${EarningsBoard.two(h)}:59")
        }
        val byTiming = times.groupingBy(::timing).eachCount()
        val outside = n - (byTiming["market"] ?: 0)
        val busiestHour = byHour.maxBy { it.value }
        val perDay = times.groupBy { it.toLocalDate() }.toSortedMap()
        val busiestDay = perDay.maxBy { it.value.size }
        val first = perDay.firstKey(); val last = perDay.lastKey()
        val days = perDay.map { (d, v) -> mapOf("date" to d.toString(), "counts" to v.groupingBy(::timing).eachCount()) }
        fun part(key: String) = (byTiming[key] ?: 0).let { it to it * 100.0 / n }
        val hourSpan = "${EarningsBoard.two(busiestHour.key)}:00–${EarningsBoard.two(busiestHour.key + 1)}:00"
        return Card("Results filings · ${StockFeeds.dayShort(first)} – ${StockFeeds.dayShort(last)}", "blue")
            .headline("${share(outside * 100.0 / n)} land outside market hours", "$n results filings · busiest hour $hourSpan (${busiestHour.value}) · busiest day ${StockFeeds.dayShort(busiestDay.key)} (${busiestDay.value.size})")
            .viz("combo", 240, EarningsDesk.combo("", listOf("Filings in that hour"), "%", listOf("Filed by then"), items, "yLabel" to "Filings", "lineLabel" to "Filed", "lineSigned" to false, "lineMax" to 100,
                "labels" to "none", "xLabel" to "Hour of the day (IST)", "markers" to listOf(mapOf("at" to 9.25, "label" to "Open"), mapOf("at" to 15.5, "label" to "Close"))),
                "Bars: results filings that reached NSE in each hour of the day. Line: share of all filings in by the end of that hour. Dashed lines mark the market's open and close.")
            .viz("weekstrip", (((java.time.temporal.ChronoUnit.DAYS.between(first.with(DayOfWeek.MONDAY), today) / 7 + 1) * 36).toInt() + 66).coerceIn(150, 330),
                mapOf("from" to first.toString(), "to" to today.toString(), "today" to today.toString(), "unit" to "filings",
                    "kinds" to TIMING.filter { byTiming.containsKey(it.first) }.map { mapOf("key" to it.first, "label" to it.second, "color" to it.third) }, "days" to days),
                "Results filings per day; the strip in each cell splits them by when they arrived: after the close, in market hours, before the open, or on a weekend.")
            .verdict("When results arrive", "${share(part("after").second)} after close", "blue",
                "Of $n results filings, $outside reached the exchange when the market was shut, so the price can only react in the next session.",
                TIMING.filter { byTiming.containsKey(it.first) }.map { Card.VerdictItem(it.second, "${EarningsBoard.plural(part(it.first).first, "filing")} · ${share(part(it.first).second)}") } +
                    Card.VerdictItem("Busiest hour", "$hourSpan · ${EarningsBoard.plural(busiestHour.value, "filing")}") +
                    Card.VerdictItem("Busiest day", "${StockFeeds.dayShort(busiestDay.key)} · ${EarningsBoard.plural(busiestDay.value.size, "filing")}"))
            .note("Covers the newest $n results filings on NSE's list (consolidated and standalone are separate filings; revised ones are included).")
            .sources("NSE")
            .pills("/resultswire", "/earnseason", "/boardcal results", "/radar")
            .json("Of the newest $n results filings on NSE (${StockFeeds.dayShort(first)} to ${StockFeeds.dayShort(last)}), ${share(outside * 100.0 / n)} arrived outside market hours: " +
                TIMING.filter { byTiming.containsKey(it.first) }.joinToString(", ") { "${it.second.lowercase()} ${share(part(it.first).second)}" } +
                ". Busiest hour $hourSpan (${busiestHour.value}); busiest day ${StockFeeds.dayShort(busiestDay.key)} (${busiestDay.value.size}). Source: NSE.")
    }
}

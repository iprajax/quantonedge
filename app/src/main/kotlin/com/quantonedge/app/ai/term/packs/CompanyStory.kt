package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.EventActs
import com.quantonedge.app.ai.term.ArtifactCatalog
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.StockFeeds
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.CompanyProfileData.r2
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime

/** What a company has been doing: /storyline (its price year annotated with its filings) and /companyacts (its acts by group). */
object CompanyProfileStory {
    private val FAMILY = ArtifactCatalog.Family.COMPANY
    private val CLOSE = LocalTime.of(15, 30)
    /** Acts that move a price story; business news and takeover-code declarations are drawn as a rug instead. */
    private val KEY = setOf(EventActs.Group.NUMBERS, EventActs.Group.DEALS, EventActs.Group.CAPITAL, EventActs.Group.PAYOUT, EventActs.Group.PEOPLE, EventActs.Group.COMPLIANCE)
    private val PRIORITY = listOf(EventActs.Group.NUMBERS, EventActs.Group.DEALS, EventActs.Group.CAPITAL, EventActs.Group.PEOPLE, EventActs.Group.COMPLIANCE, EventActs.Group.PAYOUT)
    private const val MAX_MARKS = 12

    private suspend fun symbol(arg: String, f: Fetch) = arg.trim().takeIf { it.isNotEmpty() }?.let { f.resolve(it) }

    // ---------------------------------------------------------------- /storyline

    object Storyline : Feature {
        override val id = "storyline"
        override val usage = "/storyline INFY"
        override val help = "A company's year in price, annotated with its results, deals, people moves and payouts"
        override val group = Group.STOCK
        override val method = "Daily closes for one year come from the quote feed. NSE announcements for the same year are sorted on the phone into what the company did " +
            "(EventActs keyword rules); up to 12 results, deals, capital raising, people, legal and payout filings are numbered on the line (a repeat of the same act " +
            "within three days joins the first), and NSE's ex-dates replace dividend filings. Business news, ESOP allotments and takeover-code disclosures are drawn as a rug of ticks. The 1-day move is the close after the filing against the close before it " +
            "(a filing after 15:30 counts for the next session)."
        override val visuals = listOf(
            Visual("annotline", "Price story with filings", FAMILY, "See a year of price with the company's own filings marked where they happened",
                "Which events lined up with the big moves", "INFY", listOf("storyline", "price story", "events", "annotated")),
            Visual("divbars", "1-day move after each filing", FAMILY, "See how the price moved the session after each key filing",
                "Which kinds of news this stock reacts to", "INFY", listOf("reaction", "event move", "after results", "1 day")),
            Visual("block:table", "Key filings of the year", FAMILY, "Read the numbered filings with their date, act and 1-day move", "Which filing to open and read",
                "INFY", listOf("filings", "events list", "key events")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val sym = symbol(arg, f) ?: return Card.error("Which company? Try $usage.")
            val series = Series.parse(f.chart("$sym.NS", "1y", "1d")) ?: return Card.error("No price history for $sym from the quote feed right now. Try again, or /history $sym.", "/history $sym")
            val acts = CompanyProfileData.acts(f.nse(CompanyProfileData.announcementsPath(sym, f.today.minusDays(366), f.today)))
            return build(sym, series, acts, CompanyProfileData.exDates(f.nse(StockFeeds.corpPath(sym))))
        }

        class Mark(val at: LocalDateTime, val label: String, val text: String, val group: EventActs.Group)

        /** Index of the close before the news and of the close after it, or null when the series does not cover it. */
        private fun around(dates: List<LocalDate>, at: LocalDateTime): Int? {
            val day = at.toLocalDate()
            val b = if (!at.toLocalTime().isBefore(CLOSE)) dates.indexOfLast { !it.isAfter(day) } else dates.indexOfLast { it.isBefore(day) }
            return b.takeIf { it >= 0 && it + 1 < dates.size }
        }

        fun build(sym: String, series: Series, acts: List<CompanyProfileData.Act>, exDates: List<Pair<LocalDate, String>>): String {
            val start = series.dates.first(); val end = series.dates.last()
            val inRange = acts.filter { !it.date.isBefore(start) && !it.date.isAfter(end) }
            val exIn = exDates.filter { !it.first.isBefore(start) && !it.first.isAfter(end) }
            fun minor(a: CompanyProfileData.Act) = a.act == null || a.group == EventActs.Group.BUSINESS || a.label == CompanyProfileData.ESOP_LABEL
            val filed = inRange.filter { !minor(it) && it.group in KEY && it.act != EventActs.Act.ANALYST_MEET && !(exIn.isNotEmpty() && it.act == EventActs.Act.DIVIDEND) }
                .map { Mark(it.at, it.label, it.gist, it.group) } +
                exIn.map { (d, p) -> Mark(d.atTime(9, 15), "Ex-date", p, EventActs.Group.PAYOUT) }
            val byDay = filed.groupBy { it.at.toLocalDate() }.map { (_, xs) ->
                val main = xs.minBy { PRIORITY.indexOf(it.group) }
                Mark(xs.minOf { it.at }, xs.map { it.label }.distinct().joinToString(" + "), xs.joinToString(" | ") { Flows.clip(it.text, 70) }, main.group)
            }
            // a second filing of the same act within three days (an auditors' report the day after results) joins the first
            val merged = byDay.sortedBy { it.at }.fold(listOf<Mark>()) { acc, m ->
                val prev = acc.lastOrNull()
                if (prev != null && prev.label == m.label && !m.at.toLocalDate().isAfter(prev.at.toLocalDate().plusDays(3))) acc else acc + m
            }
            val marks = merged.sortedWith(compareBy<Mark> { PRIORITY.indexOf(it.group) }.thenByDescending { it.at }).take(MAX_MARKS).sortedBy { it.at }
            val rug = inRange.filter { minor(it) }
            val close = series.close; val dates = series.dates
            val moves = marks.map { m -> around(dates, m.at)?.let { b -> (close[b + 1] / close[b] - 1) * 100 } }
            val hi = close.indices.maxBy { close[it] }; val lo = close.indices.minBy { close[it] }
            val change = series.change()
            val big = marks.indices.filter { moves[it] != null }.maxByOrNull { kotlin.math.abs(moves[it]!!) }
            val card = Card("$sym · storyline · ${Flows.show(start)} – ${Flows.show(end)}", if (change >= 0) "green" else "red")
                .headline(N.pct(change) + " over the year", listOfNotNull("${marks.size} key filings marked", if (rug.isNotEmpty()) "${rug.size} minor filings as ticks" else null,
                    big?.let { "biggest 1-day move: #${it + 1} ${marks[it].label} ${N.pct(moves[it]!!)}" }).joinToString(" · "), N.tone(change))
                .viz("annotline", 280, mapOf("t" to dates.map { it.toString() }, "v" to close.map(::r2), "unit" to "₹", "yLabel" to "Close (₹)", "xLabel" to "Date",
                    "events" to marks.mapIndexed { i, m -> mapOf("t" to m.at.toLocalDate().toString(), "n" to i + 1, "label" to m.label, "text" to Flows.clip(m.text, 90),
                        "color" to CompanyProfileData.color(m.group), "move" to moves[i]?.let(::r2)) },
                    "rug" to rug.map { mapOf("t" to it.date.toString(), "label" to Flows.clip(it.label + ": " + it.gist, 60)) },
                    "hi" to mapOf("t" to dates[hi].toString(), "v" to r2(close[hi])), "lo" to mapOf("t" to dates[lo].toString(), "v" to r2(close[lo]))),
                    "Daily close (₹). Numbered flags: key filings on the day they were filed (colour = kind of act). Ticks along the bottom: business news, ESOP allotments and takeover-code disclosures. Tap a flag.")
            val withMove = marks.indices.filter { moves[it] != null }
            if (withMove.isNotEmpty()) card.viz("divbars", 40 + 24 * withMove.size, mapOf("unit" to "%", "digits" to 1, "xLabel" to "1-day move", "yLabel" to "Filing",
                "items" to withMove.map { i -> mapOf("label" to "#${i + 1} " + Flows.clip(marks[i].label, 14), "value" to r2(moves[i]!!), "note" to Flows.show(marks[i].at.toLocalDate()) + " · " + Flows.clip(marks[i].text, 60)) }),
                "Price change (%) from the close before each numbered filing to the close after it.")
            card.table("Key filings", listOf("#", "Date", "What", "1-day"), marks.mapIndexed { i, m ->
                Card.TableRow(listOf("${i + 1}", Flows.show(m.at.toLocalDate()), if (m.text.equals(m.label, true)) m.label else m.label + ": " + Flows.clip(m.text, 48), moves[i]?.let { N.pct(it) } ?: "—"),
                    listOf("", "", "", moves[i]?.let(N::tone).orEmpty())) })
            return card.note("A move after a filing is not proof the filing caused it: the whole market moves too. On an ex-date the price also drops by the payout itself. Check /why $sym for a given day.")
                .sources("Quote feed", CompanyProfileData.SOURCE)
                .pills("/companyacts $sym", "/profile $sym", "/snapshot $sym", "/filings $sym", "/why $sym")
                .put("symbol", sym)
                .json("$sym ${N.pct(change)} from ${Flows.show(start)} to ${Flows.show(end)} (high ${StockFeeds.price(close[hi])} on ${Flows.show(dates[hi])}, low ${StockFeeds.price(close[lo])} on ${Flows.show(dates[lo])}). " +
                    "${marks.size} key filings marked" + (big?.let { "; the biggest 1-day move after one was ${N.pct(moves[it]!!)} after ${marks[it].label} on ${Flows.show(marks[it].at.toLocalDate())}" } ?: "") + ". Source: quote feed, NSE.")
        }
    }

    // ---------------------------------------------------------------- /companyacts

    object Acts : Feature {
        override val id = "companyacts"
        override val usage = "/companyacts INFY"
        override val help = "Everything one company filed in a year, sorted into what it did: deals, results, people, payouts"
        override val group = Group.STOCK
        override val method = "One year of the company's NSE announcements, each sorted on the phone into an act and a group by the shared EventActs keyword rules " +
            "(takeover-code disclosures, auditors' reports and investor conferences are read first by their NSE subject). Routine filings — newspaper copies, " +
            "certificates, meetings — are counted but not drawn."
        override val visuals = listOf(
            Visual("sunburst", "A company's acts by group", FAMILY, "See what a company spent its year filing about, group by group",
                "Which kind of activity dominates this company's news", "INFY", listOf("acts", "what it did", "filings mix", "events")),
            Visual("netbars", "Non-routine filings per month", FAMILY, "See in which months the company was busiest with real news",
                "When the company was most active, and whether it is getting busier", "INFY", listOf("activity", "monthly", "filings count", "busy")),
            Visual("block:table", "Acts by group with latest", FAMILY, "Read each group's count and its latest filing", "Which group's latest filing to read",
                "INFY", listOf("latest", "group", "count")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val sym = symbol(arg, f) ?: return Card.error("Which company? Try $usage.")
            val acts = CompanyProfileData.acts(f.nse(CompanyProfileData.announcementsPath(sym, f.today.minusDays(366), f.today)))
            if (acts.isEmpty()) return Card.error("NSE returned no announcements for $sym in the last year. Check the symbol, or try /filings $sym.", "/filings $sym")
            return build(sym, acts, f.today)
        }

        fun build(sym: String, acts: List<CompanyProfileData.Act>, today: LocalDate): String {
            val real = acts.filter { !it.routine }
            val first = acts.first().date
            val groups = real.groupBy { it.group }.entries.sortedByDescending { it.value.size }
            val card = Card("$sym · company acts · ${Flows.show(first)} – ${Flows.show(today)}", "violet")
                .headline("${acts.size} filings", "${real.size} about what the company did · ${acts.size - real.size} routine" +
                    groups.take(3).joinToString("") { " · ${it.value.size} ${CompanyProfileData.shortGroup(it.key).lowercase()}" })
            if (groups.isNotEmpty()) card.viz("sunburst", 300, mapOf("centre" to "Filings", "unit" to "", "inner" to "group", "outer" to "act", "measure" to "share of non-routine filings",
                "root" to mapOf("name" to sym, "children" to groups.map { (g, xs) -> mapOf("name" to CompanyProfileData.shortGroup(g), "color" to CompanyProfileData.color(g),
                    "children" to xs.groupBy { it.label }.map { (label, ys) -> mapOf("name" to label, "value" to ys.size, "note" to "latest ${Flows.show(ys.last().date)}: ${Flows.clip(ys.last().gist, 50)}") }) })),
                "Inner ring: group of act; outer ring: the act. Size: number of filings. Routine filings are left out. Tap a segment.")
            val months = (11 downTo 0).map { today.withDayOfMonth(1).minusMonths(it.toLong()) }.filter { !it.isBefore(first.withDayOfMonth(1)) }
            val perMonth = months.map { m -> m to real.count { it.date.year == m.year && it.date.monthValue == m.monthValue } }
            if (perMonth.any { it.second > 0 }) card.viz("netbars", 52 + 19 * perMonth.size, mapOf("unit" to "", "color" to "blue", "horizontal" to true, "yLabel" to "Month", "xLabel" to "Filings",
                "items" to perMonth.map { (m, n) -> mapOf("label" to StockFeeds.month(m.monthValue), "value" to n, "note" to StockFeeds.monthYear(m)) }),
                "Non-routine filings per month, ${StockFeeds.monthYear(months.first())} to ${StockFeeds.monthYear(months.last())} (this month so far). Tap a bar.")
            card.table("By group", listOf("Group", "#", "Latest"), groups.map { (g, xs) -> val l = xs.last()
                Card.TableRow(listOf(CompanyProfileData.shortGroup(g), "${xs.size}", "${StockFeeds.dayShort(l.date)} · ${l.label}: ${Flows.clip(l.gist, 40)}")) })
            val top = groups.firstOrNull()
            return card.note("Acts are read from each filing's subject and first line by keyword rules on the phone, so a few may be misfiled. Open the filing before relying on one.")
                .sources(CompanyProfileData.SOURCE)
                .pills("/storyline $sym", "/profile $sym", "/filings $sym", "/insider $sym")
                .put("symbol", sym).put("filings", acts.size)
                .json("$sym filed ${acts.size} NSE announcements from ${Flows.show(first)} to ${Flows.show(today)}: ${real.size} about what it did, ${acts.size - real.size} routine. " +
                    groups.joinToString("; ") { "${CompanyProfileData.shortGroup(it.key)} ${it.value.size}" } +
                    (top?.let { ". Latest ${CompanyProfileData.shortGroup(it.key).lowercase()} filing ${Flows.show(it.value.last().date)}: ${Flows.clip(it.value.last().gist, 60)}" } ?: "") + ". Source: NSE.")
        }
    }
}

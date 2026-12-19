package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.EventActs
import com.quantonedge.app.ai.data.Filings
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Feeds
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Folio
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

// What the exchange says about the holdings. Both commands ask NSE for whole-market lists by date only and pick the
// holdings out on the phone, so no request ever names a stock the user owns.

private val DMY = DateTimeFormatter.ofPattern("dd-MM-yyyy")
private val NSE_DAY = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)
private val MONTH = DateTimeFormatter.ofPattern("MMM yyyy", Locale.ENGLISH)
private fun range(from: LocalDate, to: LocalDate) = "from_date=${from.format(DMY)}&to_date=${to.format(DMY)}"

/** /folioacts — the week's exchange filings from the holdings, by kind and by day. */
object FolioDeepActsFeature : Feature {
    override val id = "folioacts"
    override val usage = "/folioacts"
    override val help = "This week's exchange filings from your holdings by kind, picked on the phone from NSE's full list"
    override val group = Group.PORTFOLIO
    override val method = "Asks NSE for its whole-market corporate-announcements list for the last 7 days; the request carries the two dates and nothing else, never a symbol. " +
        "The rows whose symbol is one of your Kite holdings are picked out on the phone. If that list is unavailable, NSE's live announcements feed is read the same way. " +
        "Each filing is put into one kind by its subject and first lines: deals and stakes, capital raising, payouts, people, business and operations (Ops), " +
        "numbers and outlook, regulation and legal, or routine. Fund NAV notices are dropped."
    override val triggers = listOf(Regex("""(?i)\b(filings?|announcements?|disclosures?) (from|by|of|for) my (holdings?|stocks?|portfolio)\b"""))
    override val visuals = listOf(
        Visual("heatgrid", "This week's filings by holding and kind", Family.PORTFOLIO,
            whenToUse = "Find which of your holdings filed what kind of news with the exchange this week", decision = "Which holding had the news that is not routine",
            keywords = listOf("filings", "announcements", "holdings", "this week", "disclosures")),
        Visual("netbars", "Filings from your holdings by day", Family.PORTFOLIO,
            whenToUse = "See on which days of the week your holdings told the exchange something", decision = "Which day's filings to open and read",
            keywords = listOf("filings", "by day", "holdings", "count")),
        Visual("block:table", "The filings themselves, non-routine first", Family.PORTFOLIO,
            whenToUse = "Read each filing's subject and open the document on the exchange's site", decision = "Which filing is worth reading in full"),
    )
    /** Names short enough for a chart's lane and column labels. */
    private val LANE = mapOf(EventActs.Group.DEALS to "Deals", EventActs.Group.CAPITAL to "Capital", EventActs.Group.PAYOUT to "Payouts", EventActs.Group.PEOPLE to "People",
        EventActs.Group.BUSINESS to "Ops", EventActs.Group.NUMBERS to "Numbers", EventActs.Group.COMPLIANCE to "Legal", EventActs.Group.ROUTINE to "Routine")
    /** "Infosys Limited has informed the Exchange regarding …": the sentence opener NSE puts before what a filing is about. */
    private val OPENER = Regex("""^.{0,80}?\bhas (informed|filed with) (the )?exchange( about| regarding| that)?\s*['‘"]?""", RegexOption.IGNORE_CASE)
    private val WEEKDAY = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)
    /** The shared sorter reads "Disclosure Requirements" as a closure and a "step down subsidiary" as someone stepping down; both are cut before it sees a filing. */
    private val MISREAD = Regex("""(?i)disclosures?|step[- ]?down (?=subsidiar)""")

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val to = f.today; val from = to.minusDays(7)
        var all = Filings.parseNseApi(runCatching { f.nse("corporate-announcements?index=equities&" + range(from, to)) }.getOrDefault(""))
        var src = "NSE corporate announcements"
        if (all.isEmpty()) { all = runCatching { Filings.parseNse(f.get(Feeds.NSE_FILINGS.url)) }.getOrDefault(emptyList()); src = "NSE live announcements feed" }
        val dated = all.filter { it.at != null }
        if (dated.isEmpty()) return Card.error("Couldn't read NSE's announcements list just now. Nothing about your holdings was sent; please try again in a minute.", "/folioacts", "/radar")
        val first = dated.minOf { it.at!! }.toLocalDate(); val last = dated.maxOf { it.at!! }.toLocalDate()
        val period = "${FolioDeep.day(first)} – ${FolioDeep.date(last)}"

        val mine = pos.associateBy { it.sym }
        class Hit(val x: Filings.Filing, val sym: String) {
            val at = x.at!!; val act = EventActs.classify((x.subject + " " + x.text).replace(MISREAD, "")); val lane = LANE.getValue(act.group)
            val about = x.text.replace(OPENER, "").ifBlank { x.subject }.replaceFirstChar { it.uppercase() }
        }
        val hits = dated.mapNotNull { x -> x.symbol?.takeIf { it in mine }?.let { Hit(x, it) } }.sortedByDescending { it.at }
        if (hits.isEmpty()) return Card("Your holdings · exchange filings · $period", "blue")
            .headline("No filings from your ${pos.size} holdings", "${dated.size} filings from the whole market were checked on this phone")
            .note("NSE's list was asked for by date only; none of its rows carries a symbol you hold.")
            .sources(src).pills("/radar", "/foliodiv", "/events")
            .json("None of your ${pos.size} holdings filed anything with NSE between ${FolioDeep.date(first)} and ${FolioDeep.date(last)} (${dated.size} filings market-wide were checked on the phone). Source: $src.")

        val lanes = EventActs.Group.entries.map { LANE.getValue(it) }.filter { l -> hits.any { it.lane == l } }
        val byHolding = hits.groupBy { it.sym }.entries.sortedByDescending { e -> e.value.count { it.act.group != EventActs.Group.ROUTINE } * 100 + e.value.size }
        val key = hits.filter { it.act.group != EventActs.Group.ROUTINE }
        val lead = key.firstOrNull() ?: hits.first()
        val days = generateSequence(hits.last().at.toLocalDate()) { it.plusDays(1) }.takeWhile { !it.isAfter(hits.first().at.toLocalDate()) }.toList()
        val byDay = days.map { d -> d to hits.filter { it.at.toLocalDate() == d } }
        val shown = byHolding.take(12)
        val grid = mapOf("rows" to shown.map { it.key }, "cols" to lanes, "digits" to 0, "min" to 0, "max" to shown.maxOf { e -> lanes.maxOf { l -> e.value.count { it.lane == l } } },
            "cells" to shown.map { e -> lanes.map { l -> e.value.count { it.lane == l }.takeIf { it > 0 } } },
            "unit" to "filings in the week", "xLabel" to "Kind of filing", "yLabel" to "Holding")
        val rows = (key + hits.filter { it.act.group == EventActs.Group.ROUTINE }).take(12).map { h ->
            Card.TableRow(listOf(h.sym, h.act.label, "${h.about.take(56)} · ${FolioDeep.day(h.at.toLocalDate())}"), listOf("", if (h.act.group == EventActs.Group.ROUTINE) "" else "blue", ""), action = h.x.link) }

        return Card("Your holdings · exchange filings · $period", "blue")
            .headline("${hits.size} filing${if (hits.size == 1) "" else "s"} from ${byHolding.size} of your ${pos.size} holdings", "${key.size} not routine · latest: ${lead.sym} — ${lead.act.label} (${FolioDeep.day(lead.at.toLocalDate())})")
            .viz("heatgrid", (104 + shown.size * 18).coerceIn(150, 320), grid,
                "Rows: your holdings that filed; columns: kind of filing; cell: how many in the week (blank = none). Ops = orders, products, capacity; Numbers = results, ratings, analyst meets.")
            .viz("netbars", (56 + byDay.size * 22).coerceIn(150, 260), mapOf("unit" to "", "horizontal" to true, "color" to "blue", "yLabel" to "Day filed", "xLabel" to "Filings from your holdings",
                "items" to byDay.map { (d, list) -> mapOf("label" to d.format(WEEKDAY), "value" to list.size, "note" to list.groupBy { it.sym }.keys.joinToString(", ").ifBlank { "none" }) }),
                "Each bar: how many filings your holdings made with NSE on that day. Tap a bar for the holdings behind it.")
            .table(if (rows.size < hits.size) "${rows.size} of ${hits.size} filings, non-routine first · tap to open" else "The filings · tap a row to open it", listOf("Holding", "Kind", "What it says"), rows)
            .note("NSE's whole-market list (${dated.size} filings) was asked for by date only and matched with your holdings on this phone. Kinds come from the wording of each filing, so read the document before relying on a label.")
            .sources(src).put("asOf", last.toString())
            .pills("/why ${lead.sym}", "/foliodiv", "/radar mine", "/filings ${lead.sym}", "/foliocontrib 1m")
            .json("Between ${FolioDeep.date(first)} and ${FolioDeep.date(last)}, ${byHolding.size} of your ${pos.size} holdings made ${hits.size} filings with NSE, ${key.size} of them not routine. " +
                "By kind: " + lanes.joinToString(", ") { l -> "$l ${hits.count { it.lane == l }}" } + ". Latest non-routine: " +
                key.take(3).joinToString("; ") { "${it.sym} ${it.act.label} on ${FolioDeep.day(it.at.toLocalDate())} (${it.about.take(60)})" }.ifBlank { "none" } +
                ". Picked on the phone from NSE's market-wide list of ${dated.size}. Source: $src.")
    }
}

/** /foliodiv — dividends, bonuses, splits and board meetings for the holdings: the past year and what is coming. */
object FolioDeepDivFeature : Feature {
    override val id = "foliodiv"
    override val usage = "/foliodiv"
    override val help = "Dividends, bonuses, splits and board meetings for your holdings: the past year and what is coming"
    override val group = Group.PORTFOLIO
    override val method = "Asks NSE for its whole-market corporate-actions list (ex-dates from a year back to three months ahead) and its board-meetings list (the next two months). " +
        "Both requests carry dates only, never a symbol; the rows for your Kite holdings are picked out on the phone. A dividend's rupees are its declared amount per share times the shares " +
        "today's quantity stood for on that ex-date: bonus issues and share splits in the same list change the share count, so a dividend paid before one is counted on the smaller count. " +
        "That is what today's holding would have been paid, before tax; it is not what you received, because Kite gives no buy dates. The yield is that total over today's value of the holdings."
    override val triggers = listOf(Regex("""(?i)\b(corporate actions?|ex[- ]dates?|bonus(es)? (and|or) splits?|dividend calendar) (for|of|on|in|from) my (holdings?|stocks?|portfolio)\b"""))
    override val visuals = listOf(
        Visual("timeline", "Corporate actions on your holdings, past and coming", Family.PORTFOLIO,
            whenToUse = "See when your holdings went ex-dividend, split or issued bonus shares, and what is scheduled next", decision = "Which ex-date or board meeting to keep in mind",
            keywords = listOf("dividend", "ex-date", "bonus", "split", "board meeting", "corporate actions")),
        Visual("netbars", "Dividend rupees by month at today's quantity", Family.PORTFOLIO,
            whenToUse = "See in which months your holdings' dividends fall and how large each month is", decision = "Which months bring most of the dividend cash",
            keywords = listOf("dividend income", "monthly", "cash flow", "calendar")),
        Visual("block:table", "Each action with its ex-date and rupees", Family.PORTFOLIO,
            whenToUse = "Read each dividend, bonus, split and meeting with its date and what it means at your quantity", decision = "Which action changes your share count or cash"),
    )
    private val EQUITY = setOf("EQ", "BE", "BZ", "SM", "ST")
    private val AMOUNT = Regex("""(?i)\bR[se]\.?\s*(\d+(?:\.\d+)?)""")
    private val BONUS = Regex("""(?i)\bbonus (\d+):(\d+)""")
    private val SPLIT = Regex("""(?i)from R[se]\.?\s*(\d+(?:\.\d+)?)\D+?to R[se]\.?\s*(\d+(?:\.\d+)?)""")
    private const val DIVIDEND = "Dividend"; private const val SHARES = "Bonus / split"; private const val OTHER = "Other action"; private const val BOARD = "Board meeting"

    /** One row of NSE's corporate-actions list. [perShare]: rupees a share for a dividend. [factor]: what one share becomes in a bonus or split (1 otherwise). */
    class Action(val sym: String, val ex: LocalDate, val subject: String) {
        val perShare: Double? = if (subject.contains("dividend", true)) AMOUNT.findAll(subject).sumOf { it.groupValues[1].toDouble() }.takeIf { it > 0 } else null
        val factor: Double = BONUS.find(subject)?.let { (it.groupValues[1].toDouble() + it.groupValues[2].toDouble()) / it.groupValues[2].toDouble() }
            ?: SPLIT.find(subject)?.let { m -> m.groupValues[2].toDouble().takeIf { it > 0 }?.let { m.groupValues[1].toDouble() / it } } ?: 1.0
        val lane get() = if (perShare != null) DIVIDEND else if (factor != 1.0) SHARES else OTHER
    }

    /** Equity rows of NSE's corporate-actions reply that have an ex-date (bond interest, InvIT and REIT distributions are left out). */
    fun actions(json: String): List<Action> = J.arr(json).mapNotNull { o ->
        if (o.s("series") !in EQUITY) return@mapNotNull null
        val ex = runCatching { LocalDate.parse(o.s("exDate"), NSE_DAY) }.getOrNull() ?: return@mapNotNull null
        Action(o.s("symbol"), ex, o.s("subject").replace(Regex("\\s+"), " "))
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val today = f.today; val from = today.minusYears(1); val ahead = today.plusMonths(3)
        val all = actions(runCatching { f.nse("corporates-corporateActions?index=equities&" + range(from, ahead)) }.getOrDefault(""))
        if (all.isEmpty()) return Card.error("Couldn't read NSE's corporate-actions list just now. Nothing about your holdings was sent; please try again in a minute.", "/foliodiv", "/income")
        val mine = pos.associateBy { it.sym }
        val acts = all.filter { it.sym in mine && !it.ex.isBefore(from) }.sortedBy { it.ex }
        class Meeting(val sym: String, val on: LocalDate, val purpose: String)
        val meetings = J.arr(runCatching { f.nse("corporate-board-meetings?index=equities&" + range(today, today.plusMonths(2))) }.getOrDefault("")).mapNotNull { o ->
            val on = runCatching { LocalDate.parse(o.s("bm_date"), NSE_DAY) }.getOrNull() ?: return@mapNotNull null
            o.s("bm_symbol").takeIf { it in mine && !on.isBefore(today) }?.let { Meeting(it, on, o.s("bm_purpose")) }
        }.groupBy { it.sym to it.on }.map { (_, v) -> v.firstOrNull { !it.purpose.contains("intimation", true) } ?: v.first() }.sortedBy { it.on }
        if (acts.isEmpty() && meetings.isEmpty()) return Card("Your holdings · dividends and corporate actions", "blue")
            .headline("Nothing listed for your ${pos.size} holdings", "${all.size} corporate actions from the whole market were checked on this phone")
            .note("NSE's list covers ex-dates from ${FolioDeep.date(from)} to ${FolioDeep.date(ahead)} and was asked for by date only.")
            .sources("NSE corporate actions").pills("/income", "/folioacts", "/events")
            .json("NSE lists no dividend, bonus, split or board meeting for your ${pos.size} holdings between ${FolioDeep.date(from)} and ${FolioDeep.date(ahead)} (${all.size} actions market-wide were checked on the phone). Source: NSE corporate actions.")

        /** Shares that one of today's shares stood for on [day]: later bonuses and splits divide it, ones still to come multiply it. */
        fun sharesOn(sym: String, day: LocalDate): Double {
            fun upTo(d: LocalDate) = acts.filter { it.sym == sym && !it.ex.isAfter(d) }.fold(1.0) { k, a -> k * a.factor }
            return upTo(day) / upTo(today)
        }
        class Paid(val a: Action) { val per = a.perShare!!; private val shares = sharesOn(a.sym, a.ex); val perToday = per * shares; val cash = mine.getValue(a.sym).h.qty * perToday }
        val dividends = acts.filter { it.perShare != null }.map { Paid(it) }
        val past = dividends.filter { !it.a.ex.isAfter(today) }; val coming = dividends.filter { it.a.ex.isAfter(today) }
        val total = past.sumOf { it.cash }; val value = pos.sumOf { it.h.current }
        val payers = past.map { it.a.sym }.distinct()
        val top = past.groupBy { it.a.sym }.mapValues { e -> e.value.sumOf { it.cash } }.entries.sortedByDescending { it.value }
        fun plain(v: Double) = if (v % 1.0 == 0.0) v.toLong().toString() else Folio.f2(v)
        fun what(a: Action) = when (a.lane) {
            DIVIDEND -> "₹${plain(a.perShare!!)} a share"
            SHARES -> if (BONUS.containsMatchIn(a.subject)) a.subject else "Split: 1 share → ${plain(a.factor)}"
            else -> a.subject
        }
        val next = (acts.filter { it.ex.isAfter(today) }.map { Triple(it.ex, it.sym, what(it)) } + meetings.map { Triple(it.on, it.sym, "board meets: ${it.purpose}") }).sortedBy { it.first }
        val lanes = listOf(DIVIDEND, SHARES, OTHER, BOARD).filter { l -> acts.any { it.lane == l } || (l == BOARD && meetings.isNotEmpty()) }
        val points = acts.map { mapOf("t" to it.ex.toString(), "lane" to it.lane, "label" to "${it.sym} · ${what(it)}") } +
            meetings.map { mapOf("t" to it.on.toString(), "lane" to BOARD, "label" to "${it.sym} · ${it.purpose}") }
        val months = generateSequence(YearMonth.from(from)) { it.plusMonths(1) }.takeWhile { !it.isAfter(YearMonth.from(today)) }.toList()
        val byMonth = months.map { m -> m to past.filter { YearMonth.from(it.a.ex) == m } }

        val card = Card("Your holdings · dividends and corporate actions · ${FolioDeep.date(from)} – ${FolioDeep.date(ahead)}", "saffron")
            .headline(if (past.isEmpty()) "No dividends in 12 months" else "${N.inr(total)} in dividends over 12 months",
                listOfNotNull(if (past.isEmpty()) null else "at today's quantity · ${Folio.p(total / value * 100, 2)} of today's value · ${payers.size} of ${pos.size} holdings paid",
                    next.firstOrNull()?.let { "next: ${it.second} ${it.third.take(34)} on ${FolioDeep.day(it.first)}" }).joinToString(" · "))
            .viz("timeline", (64 + lanes.size * 34).coerceIn(150, 260), mapOf("points" to points, "lanes" to lanes, "yLabel" to "Kind", "xLabel" to "Ex-date or meeting date"),
                "Each dot: an ex-date of one of your holdings (dividend, bonus or split, other action) or a board meeting ahead. Dots after ${FolioDeep.date(today)}, at the right end, are still to come.")
        if (past.isNotEmpty()) card.viz("netbars", (56 + months.size * 19).coerceIn(180, 320), mapOf("unit" to "₹", "horizontal" to true, "color" to "blue", "yLabel" to "Month of the ex-date", "xLabel" to "Dividends at today's quantity (₹)",
            "items" to byMonth.map { (m, list) -> mapOf("label" to m.format(MONTH), "value" to Folio.r2(list.sumOf { it.cash }), "note" to list.joinToString(", ") { "${it.a.sym} ${N.inr(it.cash)}" }.ifBlank { "no ex-dates" }) }),
            "Each bar: the dividends your holdings' ex-dates in that month add up to, at today's quantity and before tax (₹). Tap a bar for the holdings behind it.")
        val listed = (next.map { (d, s, t) -> Card.TableRow(listOf(FolioDeep.day(d) + " ’" + d.year % 100, s, t.take(40), coming.firstOrNull { it.a.sym == s && it.a.ex == d }?.let { N.inr(it.cash) } ?: "—"), listOf("blue", "", "", ""), highlight = true) } +
            acts.filter { !it.ex.isAfter(today) }.sortedByDescending { it.ex }.map { a -> val p = past.firstOrNull { it.a === a }
                Card.TableRow(listOf(FolioDeep.day(a.ex) + " ’" + a.ex.year % 100, a.sym, what(a) + (p?.takeIf { it.perToday != it.per }?.let { " (₹${plain(it.perToday)} on today's shares)" } ?: ""), p?.let { N.inr(it.cash) } ?: "—"),
                    listOf("", "", "", if (p != null) "up" else "")) }).take(14)
        return card.table("Coming first, then the past year", listOf("Date", "Holding", "What", "At your qty"), listed)
            .note("Rupees are today's quantity × the declared dividend, scaled for bonus issues and splits in between, before tax; not what you were paid, since Kite gives no buy dates. " +
                "NSE lists an action once the company has fixed its date, so later ones may be missing. Both lists were asked for by date only and matched on this phone." +
                (pos.map { it.sym }.filter { it !in payers }.takeIf { it.isNotEmpty() && past.isNotEmpty() }?.let { " No dividend ex-date in the past year: ${FolioDeep.names(it)}." } ?: ""))
            .sources("NSE corporate actions", "NSE board meetings", FolioDeep.HOLDINGS).put("asOf", today.toString())
            .pills("/income", "/folioacts", "/events", "/folioage", *listOfNotNull(next.firstOrNull()?.let { "/filings ${it.second}" }).toTypedArray())
            .json((if (past.isEmpty()) "NSE lists no dividend ex-date for your holdings in the past 12 months. " else
                "Over the 12 months to ${FolioDeep.date(today)}, ${past.size} dividends from ${payers.size} of your ${pos.size} holdings add up to ${N.inr(total)} at today's quantity, before tax (${Folio.p(total / value * 100, 2)} of today's value). " +
                    "Largest: ${top.take(3).joinToString(", ") { "${it.key} ${N.inr(it.value)}" }}. ") +
                (acts.filter { it.lane == SHARES && !it.ex.isAfter(today) }.takeIf { it.isNotEmpty() }?.let { s -> "Share-count changes: ${s.joinToString("; ") { "${it.sym} ${what(it)} on ${FolioDeep.date(it.ex)}" }}. " } ?: "") +
                "Coming: " + next.take(4).joinToString("; ") { "${it.second} ${it.third.take(60)} on ${FolioDeep.date(it.first)}" }.ifBlank { "nothing listed yet" } +
                ". Not what you received: Kite gives no buy dates. Source: NSE corporate actions and board meetings, matched on the phone.")
    }
}

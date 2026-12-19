package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.CorpActionsData.Kind
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import com.quantonedge.app.ai.term.packs.CorpActionsData as D

/** Corporate actions: dividends, bonuses, splits, buybacks and rights — the calendar ahead and each company's record. */
object CorpActionsPack : Pack {
    override val name = "Corporate actions"
    override val features: List<Feature> = listOf(
        CorpActionsDivCal, CorpActionsExDates, CorpActionsDivYield, CorpActionsDivHistory, CorpActionsDivGrowth,
        CorpActionsBonuses, CorpActionsSplits, CorpActionsBuybacks, CorpActionsRights, CorpActionsPayouts,
    )
}

private const val UNREADABLE = "Couldn't read NSE's corporate actions just now. Check the connection and try again."
private const val PRICE_NOTE = "the stock's latest average traded price (traded value ÷ shares traded) from the NSE history on this phone"
private val MONTH = DateTimeFormatter.ofPattern("MMM", Locale.ENGLISH)
private val MONTH_YEAR = DateTimeFormatter.ofPattern("MMM ’yy", Locale.ENGLISH)

/** The calendar months that the last twelve months touch (thirteen: the first and the current one are part-months), each with how many of [dates] fall in it. */
private fun byMonth(today: LocalDate, dates: List<LocalDate>): List<Pair<LocalDate, Int>> =
    (12 downTo 0).map { today.withDayOfMonth(1).minusMonths(it.toLong()) }.map { m -> m to dates.count { it.year == m.year && it.month == m.month } }

/** Month bars, oldest on top; the year is printed on the first month and on each January. */
private fun Card.monthBars(months: List<Pair<LocalDate, Int>>, color: String, xLabel: String, caption: String) =
    viz("netbars", 272, mapOf("unit" to "", "horizontal" to true, "color" to color, "yLabel" to "Month", "xLabel" to xLabel,
        "items" to months.mapIndexed { i, (m, n) -> mapOf("label" to m.format(if (i == 0 || m.monthValue == 1) MONTH_YEAR else MONTH), "value" to n) }), caption)

private fun count(n: Int, one: String, many: String = one + "s") = "$n ${if (n == 1) one else many}"
private fun amount(a: D.Action) = if (a.perShare > 0) "₹${D.money(a.perShare)}" else "amount not stated"

/** What the action is, in a few words: "Dividend ₹26", "Bonus 1:1", "Split ₹10 → ₹2", "Rights 1:9 at ₹101", "Buyback". */
private fun what(a: D.Action) = when (a.kind) {
    Kind.DIVIDEND -> if (a.perShare > 0) "Dividend ₹${D.money(a.perShare)}" else "Dividend"
    Kind.TRUST -> if (a.perShare > 0) "Payout ₹${D.money(a.perShare)}" else "Trust payout"
    Kind.BUYBACK -> "Buyback"
    Kind.DEMERGER -> "Demerger"
    Kind.OTHER -> a.subject.take(30)
    else -> "${a.kind.label} ${a.terms}"
}

/** /divcal — dividend ex-dates on a week-by-week calendar, how big each payout is against the price, and boards about to decide. */
object CorpActionsDivCal : Feature {
    override val id = "divcal"
    override val usage = "/divcal"
    override val help = "Dividend calendar: ex-dates week by week, each payout as % of price, boards about to decide"
    override val group = Group.MARKET
    override val method = "Ex-dates are NSE's corporate-actions list from the Monday four weeks back to five weeks ahead: dividends and REIT/InvIT distributions, " +
        "with the per-share amount read from NSE's own purpose line. Boards about to decide are NSE board-meeting notices for the next five weeks whose agenda names a dividend. " +
        "Payout as % of price divides the amount by $PRICE_NOTE; stocks without local history show no percentage. Shares bought on or after the ex-date do not carry the dividend."
    override val visuals = listOf(
        Visual("monthgrid", "Dividend ex-date calendar", Family.CALENDAR, "See which days dividends went ex in the last four weeks and go ex in the next five", "Which ex-dates fall before you plan to buy or sell",
            keywords = listOf("dividend", "calendar", "ex-date", "record date", "upcoming")),
        Visual("netbars", "Dividend size against share price", Family.ACTIONS, "Compare each payout in the calendar window with the stock's latest traded price", "Which payouts are large enough to move the share on its ex-date",
            keywords = listOf("dividend", "payout", "yield", "ex-dividend")),
        Visual("block:table", "Next and latest dividend ex-dates", Family.ACTIONS, "Read the coming ex-dates and board decisions with amounts and dates", "Which company's dividend record to open next"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val near = D.near(f)
        val pays = near.actions?.filter { it.payout } ?: return Card.error(UNREADABLE, "/divcal")
        val boards = near.boards.filter { it.kind == Kind.DIVIDEND }
        if (pays.isEmpty() && boards.isEmpty())
            return Card.error("NSE lists no dividend ex-date or board decision between ${D.day(near.start, today)} and ${D.day(near.end, today)}.", "/payouts", "/exdates")
        val prices = D.Prices(runCatching { f.market() }.getOrNull())
        val mine = D.mine(f)
        fun size(a: D.Action) = prices.last(a.symbol)?.let { p -> a.perShare.takeIf { it > 0 }?.let { it / p * 100 } }
        val order = compareBy<D.Action>({ it.symbol !in mine }, { -(size(it) ?: -1.0) }, { it.symbol })

        val days = (pays.map { it.ex } + boards.map { it.date }).distinct().sorted().map { day ->
            val list = pays.filter { it.ex == day }.sortedWith(order); val deciding = boards.filter { it.date == day }
            val lines = list.take(4).map { a -> "${a.symbol} ${amount(a)}" + (size(a)?.let { " · ${D.pc(it)}" } ?: "") } +
                (if (list.size > 4) listOf("+ ${list.size - 4} more") else emptyList()) + deciding.take(2).map { "${it.symbol}: board to decide" }
            mapOf("d" to day.format(D.ISO), "n" to list.size, "top" to (list.firstOrNull()?.symbol ?: deciding.first().symbol), "mark" to deciding.isNotEmpty(), "lines" to lines)
        }
        val gridEnd = minOf(near.end, maxOf(today.plusDays(13), pays.maxOfOrNull { it.ex } ?: today, boards.maxOfOrNull { it.date } ?: today).with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY)))
        val sized = pays.mapNotNull { a -> size(a)?.let { a to it } }.sortedByDescending { it.second }.take(10)
        val upcoming = pays.filter { !it.ex.isBefore(today) }.sortedWith(compareBy<D.Action> { it.ex }.then(order))
        val recent = pays.filter { it.ex.isBefore(today) }.sortedWith(compareByDescending<D.Action> { it.ex }.then(order))

        fun row(a: D.Action) = Card.TableRow(listOf(D.day(a.ex, today), a.symbol, a.terms, size(a)?.let { D.pc(it) } ?: "—"),
            listOf(if (a.ex.isBefore(today)) "" else "blue", "", "", "blue"), "/divhistory ${a.symbol}", a.symbol in mine)
        val ahead = (upcoming.take(12).map { it.ex to row(it) } + boards.take(6).map {
            it.date to Card.TableRow(listOf(D.day(it.date, today), it.symbol, "Board to decide", "—"), listOf("warn", "", "warn", ""), "/divhistory ${it.symbol}", it.symbol in mine)
        }).sortedBy { it.first }.map { it.second }

        val next = upcoming.firstOrNull(); val latest = recent.firstOrNull()
        val boardsText = if (boards.isEmpty()) "" else "${count(boards.size, "board")} to decide: " + boards.take(3).joinToString(", ") { "${it.symbol} ${D.day(it.date, today)}" }
        val since = "since ${D.day(near.start, today)}"
        val card = Card("Dividend calendar · ${D.day(near.start, today)} – ${D.day(near.end, today)}", "green")
            .headline(
                if (next != null) "${count(upcoming.size, "dividend ex-date")} in the next five weeks" else "No dividend ex-date announced ahead yet",
                listOfNotNull(
                    next?.let { "Next: ${it.symbol} ${amount(it)} on ${D.day(it.ex, today)} (${D.away(it.ex, today)})" },
                    latest?.let { "${recent.size} went ex $since · latest ${it.symbol} ${amount(it)} on ${D.day(it.ex, today)}" },
                    boardsText.takeIf { it.isNotEmpty() },
                ).joinToString(" · "), if (next != null) "blue" else "")
            .viz("monthgrid", 40 + 30 * (ChronoUnit.DAYS.between(near.start, gridEnd) / 7 + 1).toInt(),
                mapOf("from" to near.start.format(D.ISO), "to" to gridEnd.format(D.ISO), "today" to today.format(D.ISO), "unit" to "ex-dates", "markLabel" to "Board to decide", "days" to days),
                "Each cell is a day; darker = more dividend ex-dates, and the name is the largest payout against price (your own stocks first). Dashed = a board meets to decide a dividend. " +
                    (if (gridEnd.isBefore(near.end)) "Nothing is announced after ${D.day(gridEnd, today)} yet. " else "") + "Tap a day.")
        if (sized.isNotEmpty()) card.viz("netbars", (62 + 24 * sized.size).coerceIn(150, 300), mapOf("unit" to "%", "horizontal" to true, "color" to "blue", "yLabel" to "Stock", "xLabel" to "Payout ÷ latest price (%)",
            "items" to sized.map { (a, y) -> mapOf("label" to a.symbol, "value" to D.round(y), "note" to "${a.terms} · ex ${D.day(a.ex, today)} (${D.away(a.ex, today)})") }),
            "The largest payouts in this window as a share of each stock's latest average traded price" + (prices.asOf?.let { " (${D.day(it, today)})" } ?: "") + ". Tap a bar for the amount and its ex-date.")
        if (ahead.isNotEmpty()) card.table("Ahead", listOf("Date", "Stock", "Payout", "% of price"), ahead)
        if (recent.isNotEmpty()) card.table(if (ahead.isEmpty()) "Went ex, latest first" else "Just went ex", listOf("Ex-date", "Stock", "Payout", "% of price"), recent.take(if (ahead.isEmpty()) 10 else 6).map(::row))
        val focus = (next ?: sized.firstOrNull()?.first ?: latest)?.symbol ?: boards.first().symbol
        return card.sources("NSE").pills("/exdates", "/divyield", "/divhistory $focus", "/payouts", "/income")
            .json("Dividend ex-dates on NSE from ${D.day(near.start, today)} to ${D.day(near.end, today)}: ${recent.size} went ex $since and ${upcoming.size} are announced ahead. " +
                listOfNotNull(next?.let { "Next: ${it.symbol} ${amount(it)} on ${D.day(it.ex, today)}." }, latest?.let { "Latest: ${it.symbol} ${amount(it)} on ${D.day(it.ex, today)}." },
                    sized.firstOrNull()?.let { (a, y) -> "Largest against price: ${a.symbol} ${amount(a)}, ${D.pc(y, 2)} of its latest traded price." },
                    boardsText.takeIf { it.isNotEmpty() }?.let { "$it." }).joinToString(" ") + " Source: NSE.")
    }
}

/** /exdates — everything about to go ex (and the board decisions due), as a countdown from today. */
object CorpActionsExDates : Feature {
    override val id = "exdates"
    override val usage = "/exdates"
    override val help = "What goes ex next: dividends, bonuses, splits, buybacks and rights as a countdown, plus boards due"
    override val group = Group.MARKET
    override val method = "Ex-dates and record dates are NSE's corporate-actions list for the past week and the next five weeks (dividends, trust payouts, bonuses, splits, buybacks, rights, demergers); " +
        "terms are read from NSE's purpose line. Board decisions are NSE board-meeting notices for the next five weeks whose agenda names one of those actions — the step before an ex-date exists. " +
        "Since settlement moved to T+1 the ex-date and the record date are usually the same day; where they differ both are drawn. Shares bought on or after the ex-date do not carry the entitlement."
    override val triggers = listOf(Regex("""(?i)^(what|which stocks?) (goes|go|is going|are going) ex( next| this week| next week| soon)?\??$"""))
    override val visuals = listOf(
        Visual("gantt", "Ex-date countdown and board decisions", Family.CALENDAR, "See how many days are left before each action goes ex and which boards decide first", "Which entitlement dates need a decision this week",
            keywords = listOf("ex-date", "record date", "countdown", "board meeting", "upcoming actions")),
        Visual("block:table", "Coming ex-dates and decisions", Family.ACTIONS, "Read every coming ex-date and board decision with its terms and date", "Which action to read up on before it goes ex"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val near = D.near(f)
        val all = near.actions?.filter { it.kind != Kind.OTHER } ?: return Card.error(UNREADABLE, "/exdates")
        val prices = D.Prices(runCatching { f.market() }.getOrNull())
        val mine = D.mine(f)
        val rank = compareBy<D.Action>({ it.symbol !in mine }, { prices.last(it.symbol) == null }, { it.symbol })
        val upcoming = all.filter { !it.ex.isBefore(today) }.sortedWith(compareBy<D.Action> { it.ex }.then(rank))
        val recent = all.filter { it.ex.isBefore(today) && !it.ex.isBefore(today.minusDays(7)) }.sortedWith(compareByDescending<D.Action> { it.ex }.then(rank))
        val boards = near.boards
        if (upcoming.isEmpty() && boards.isEmpty() && recent.isEmpty()) return Card.error("NSE lists no ex-date or board decision around ${D.day(today, today)}.", "/payouts", "/divcal")

        val showUp = upcoming.take(6); val showBoards = boards.take(9 - showUp.size); val showRecent = recent.take((11 - showUp.size - showBoards.size).coerceAtMost(3))
        val rows = (showRecent.map { a -> a.ex to mapOf("label" to a.symbol, "sub" to what(a), "at" to a.ex.format(D.ISO), "color" to "muted",
            "note" to "Went ex ${D.day(a.ex, today)} (${D.away(a.ex, today)})") } +
            showUp.map { a -> a.ex to mapOf("label" to a.symbol, "sub" to what(a), "from" to today.format(D.ISO), "to" to a.ex.format(D.ISO),
                "end" to a.record?.takeIf { it.isAfter(a.ex) }?.format(D.ISO), "color" to "blue",
                "note" to "Ex-date ${D.day(a.ex, today)} (${D.away(a.ex, today)})" + (a.record?.let { " · record date ${D.day(it, today)}" } ?: "")) } +
            showBoards.map { b -> b.date to mapOf("label" to b.symbol, "sub" to "Board: ${b.word}", "from" to today.format(D.ISO), "to" to b.date.format(D.ISO),
                "pending" to true, "color" to "saffron", "note" to "Board meets ${D.day(b.date, today)} (${D.away(b.date, today)}) to decide") })
            .sortedBy { it.first }.map { it.second }
        val legend = listOfNotNull(listOf("Went ex", "muted", false).takeIf { showRecent.isNotEmpty() }, listOf("Ex-date ahead", "blue", false).takeIf { showUp.isNotEmpty() },
            listOf("Board decides", "saffron", true).takeIf { showBoards.isNotEmpty() })

        fun row(a: D.Action) = Card.TableRow(listOf(D.day(a.ex, today), a.symbol, what(a)), listOf(if (a.ex.isBefore(today)) "" else "blue", "", ""), a.kind.command, a.symbol in mine)
        val ahead = (upcoming.take(12).map { it.ex to row(it) } + boards.take(8).map {
            it.date to Card.TableRow(listOf(D.day(it.date, today), it.symbol, "Board to decide: ${it.word}"), listOf("warn", "", "warn"), it.kind.command, it.symbol in mine)
        }).sortedBy { it.first }.map { it.second }

        val next = upcoming.firstOrNull(); val firstBoard = boards.firstOrNull()
        val boardsText = firstBoard?.let { "${count(boards.size, "board decision")} due, first ${it.symbol} (${it.word}) on ${D.day(it.date, today)}" }
        val card = Card("Ex-dates · next five weeks", "blue")
            .headline(next?.let { "Next ex-date: ${it.symbol}, ${D.day(it.ex, today)}" } ?: "No ex-date announced yet",
                listOfNotNull(next?.let { "${what(it)} · ${D.away(it.ex, today)}" + (if (upcoming.size > 1) " · ${upcoming.size} ex-dates ahead" else "") }, boardsText,
                    "${recent.size} went ex in the last week".takeIf { recent.isNotEmpty() }).joinToString(" · "),
                if (next != null) "blue" else "")
            .viz("gantt", 78 + 26 * rows.size, mapOf("today" to today.format(D.ISO), "yLabel" to "Stock", "xLabel" to "Date", "legend" to legend, "rows" to rows),
                "One row per stock on a date axis. Bar: days left until the ex-date (shares held before it carry the entitlement). Diamond: the day a board decides. Grey dot: went ex in the last week. Tap a row.")
        if (ahead.isNotEmpty()) card.table("Ahead", listOf("Date", "Stock", "What"), ahead)
        if (recent.isNotEmpty()) card.table("Went ex in the last 7 days", listOf("Ex-date", "Stock", "What"), recent.take(8).map(::row))
        return card.sources("NSE").pills("/divcal", "/bonuses", "/splits", "/buybacks", "/rightsissues")
            .json("NSE ex-dates around ${D.day(today, today)}: ${upcoming.size} ahead in the next five weeks" + (next?.let { ", next ${it.symbol} (${what(it)}) on ${D.day(it.ex, today)}" } ?: "") +
                "; ${recent.size} went ex in the last 7 days" + (recent.firstOrNull()?.let { ", latest ${it.symbol} (${what(it)}) on ${D.day(it.ex, today)}" } ?: "") + ". " +
                (boardsText?.let { "$it, in the five weeks to ${D.day(near.end, today)}. " } ?: "") + "Source: NSE.")
    }
}

/** % change in the average traded price from the ex-date session to the latest one, on today's share count. Null without local history. */
private fun since(a: D.Action, year: D.Year, today: LocalDate): Double? {
    val asOf = year.prices.asOf ?: return null
    val (on, then) = year.prices.from(a.symbol, a.ex) ?: return null
    if (!on.isBefore(asOf)) return null
    val now = year.prices.last(a.symbol) ?: return null
    return (now * D.factorAfter(year.of(a.symbol), on, today) / then - 1) * 100
}

/** The frame the four single-action cards share: headline, a size chart of their own, the move since each ex-date, the list, and boards about to decide. */
private suspend fun actionCard(
    f: Fetch, kind: Kind, id: String, termsHeader: String, sinceHeader: String, others: List<String>,
    lastColumn: (D.Action, D.Year) -> Double? = { a, y -> since(a, y, f.today) },
    charts: Card.(listed: List<D.Action>, year: D.Year) -> Unit,
): String {
    val today = f.today; val dateWord = if (kind == Kind.BUYBACK) "record date" else "ex-date"
    fun third(a: D.Action) = if (kind == Kind.BUYBACK) a.company.removeSuffix(" Limited").take(26) else a.terms
    fun named(a: D.Action) = if (kind == Kind.BUYBACK) a.symbol else "${a.symbol} ${a.terms}"
    val year = D.year(f) ?: return Card.error(UNREADABLE, "/$id")
    val listed = year.actions.filter { it.kind == kind }.sortedByDescending { it.ex }
    val boards = year.boards.filter { it.kind == kind }
    if (listed.isEmpty() && boards.isEmpty()) return Card.error("NSE lists no ${kind.plural} in the last 12 months or on board agendas.", "/payouts", "/exdates")
    val mine = D.mine(f)
    val ahead = listed.filter { !it.ex.isBefore(today) }.reversed(); val done = listed.filter { it.ex.isBefore(today) }
    val latest = done.firstOrNull(); val next = ahead.firstOrNull()
    val card = Card("${kind.plural.replaceFirstChar { it.uppercase() }} · 12 months to ${D.day(today, today)}", kind.color)
        .headline("${count(done.size, kind.plural.removeSuffix("s"), kind.plural)} in 12 months" + (if (ahead.isNotEmpty()) " · ${ahead.size} ahead" else ""),
            listOfNotNull(next?.let { "Next: ${named(it)} on ${D.day(it.ex, today)} (${D.away(it.ex, today)})" },
                latest?.let { "Latest: ${named(it)} on ${D.day(it.ex, today)}" },
                boards.takeIf { it.isNotEmpty() }?.let { b -> "board to decide: " + b.take(3).joinToString(", ") { "${it.symbol} ${D.day(it.date, today)}" } }).joinToString(" · "),
            if (next != null) "blue" else "")
    card.charts(listed, year)
    val rows = (ahead + done).take(10).map { a ->
        val v = lastColumn(a, year)
        Card.TableRow(listOf(D.day(a.ex, today), a.symbol, third(a), v?.let { N.pct(it) } ?: "—"), listOf(if (a.ex.isBefore(today)) "" else "blue", "", "", v?.let { N.tone(it) } ?: ""), "/exdates".takeIf { !a.ex.isBefore(today) } ?: "/why ${a.symbol}", a.symbol in mine)
    }
    if (rows.isNotEmpty()) card.table(if (ahead.isEmpty()) "Latest first" else "Ahead, then latest", listOf(dateWord.replaceFirstChar { it.uppercase() }, "Stock", termsHeader, sinceHeader), rows)
    if (boards.isNotEmpty()) card.table("Boards meeting to decide", listOf("Meeting", "Stock", "Agenda"),
        boards.take(6).map { Card.TableRow(listOf(D.day(it.date, today), it.symbol, if (it.text.length > 80) it.text.take(79).trimEnd() + "…" else it.text), listOf("warn", "", ""), "/exdates", it.symbol in mine) })
    return card.sources("NSE").pills(*(others + "/exdates").toTypedArray())
        .json("NSE lists ${count(done.size, kind.plural.removeSuffix("s"), kind.plural)} with ${if (kind == Kind.BUYBACK) "a" else "an"} $dateWord in the 12 months to ${D.day(today, today)}" + (if (ahead.isNotEmpty()) " and ${ahead.size} ahead" else "") + ". " +
            listOfNotNull(next?.let { "Next: ${named(it)} on ${D.day(it.ex, today)}." }, latest?.let { "Latest: ${named(it)} on ${D.day(it.ex, today)}." },
                boards.takeIf { it.isNotEmpty() }?.let { b -> "Boards meeting to decide: " + b.take(3).joinToString(", ") { "${it.symbol} on ${D.day(it.date, today)}" } + "." }).joinToString(" ") + " Source: NSE.")
}

/** The move since each action's ex-date for the latest ten with local price history, as diverging bars. */
private fun Card.sinceChart(listed: List<D.Action>, year: D.Year, today: LocalDate, dateWord: String) {
    val moved = listed.filter { it.ex.isBefore(today) }.mapNotNull { a -> since(a, year, today)?.let { a to it } }.take(10)
    if (moved.isEmpty()) return
    viz("divbars", (60 + 24 * moved.size).coerceIn(150, 300), mapOf("unit" to "%", "digits" to 1, "yLabel" to "Stock", "xLabel" to "Change since the $dateWord (%)", "legend" to listOf("Higher since", "Lower since"),
        "items" to moved.map { (a, v) -> mapOf("label" to a.symbol, "value" to D.round(v, 1), "note" to "${a.terms} · ${D.day(a.ex, today)}") }),
        "Change in the average traded price from the $dateWord session to the latest one" + (year.prices.asOf?.let { " (${D.day(it, today)})" } ?: "") + ", on today's share count. Latest action on top.")
}

private const val SINCE_METHOD = "The change since the ex-date compares the stock's average traded price (traded value ÷ shares traded) on the ex-date session with the latest session, from the NSE history on this phone, " +
    "counted on today's shares when a later bonus or split followed. Stocks without local history show no change."

/** /bonuses — bonus issues of the last year and ahead: how many free shares, and how the stock moved after going ex-bonus. */
object CorpActionsBonuses : Feature {
    override val id = "bonuses"
    override val usage = "/bonuses"
    override val help = "Bonus issues in the last 12 months and ahead: free shares per 100 held, and the move since ex-bonus"
    override val group = Group.MARKET
    override val method = "Bonus issues are the rows of NSE's corporate-actions list for the last 12 months and the next 60 days whose purpose is an equity bonus; the ratio is NSE's (1:2 = one free share for every two held). " +
        "Boards about to decide come from NSE board-meeting notices for the next five weeks. $SINCE_METHOD"
    override val triggers = listOf(Regex("""(?i)^(recent |upcoming |latest )?bonus (issues|shares)( this year| list)?\??$"""))
    override val visuals = listOf(
        Visual("netbars", "Free shares per 100 held, by bonus issue", Family.ACTIONS, "Compare how generous the latest and coming bonus issues are", "Which bonus ratios change your share count the most",
            keywords = listOf("bonus", "bonus issue", "bonus shares", "ratio", "free shares")),
        Visual("divbars", "Price change since going ex-bonus", Family.ACTIONS, "See whether stocks rose or fell after their bonus ex-date", "Whether a bonus has been followed by gains or by selling",
            keywords = listOf("bonus", "ex-bonus", "after bonus", "price reaction")),
        Visual("block:table", "Bonus issues with ratios and dates", Family.ACTIONS, "Read the coming and latest bonus issues with ratio and ex-date", "Which bonus issue to look into first"),
    )

    override suspend fun run(arg: String, f: Fetch): String = actionCard(f, Kind.BONUS, id, "Bonus", "Since ex", listOf("/splits", "/buybacks", "/rightsissues", "/payouts")) { listed, year ->
        val sized = listed.filter { it.ratio != null }.take(12)
        if (sized.isNotEmpty()) viz("netbars", (62 + 22 * sized.size).coerceIn(150, 320), mapOf("unit" to "", "horizontal" to true, "color" to Kind.BONUS.color, "yLabel" to "Stock", "xLabel" to "Free shares per 100 held",
            "items" to sized.map { a -> mapOf("label" to a.symbol, "value" to D.round(a.ratio!!.first * 100.0 / a.ratio.second), "note" to "Bonus ${a.terms} · ex ${D.day(a.ex, f.today)}") }),
            "Free shares received for every 100 held (1:1 = 100, 1:2 = 50), latest bonus on top. The price falls in proportion on the ex-date, so the holding's value does not change by itself.")
        sinceChart(listed, year, f.today, "ex-date")
    }
}

/** /splits — face-value splits of the last year and ahead: how many shares one became, and the move since. */
object CorpActionsSplits : Feature {
    override val id = "splits"
    override val usage = "/splits"
    override val help = "Stock splits in the last 12 months and ahead: shares for each one held, and the move since the split"
    override val group = Group.MARKET
    override val method = "Splits are the rows of NSE's corporate-actions list for the last 12 months and the next 60 days whose purpose is a face-value split (sub-division) or consolidation; " +
        "shares for each share held = old face value ÷ new face value, both read from NSE's purpose line. Boards about to decide come from NSE board-meeting notices for the next five weeks. $SINCE_METHOD"
    override val triggers = listOf(Regex("""(?i)^(recent |upcoming |latest )?stock splits( this year| list)?\??$"""))
    override val visuals = listOf(
        Visual("netbars", "Shares for each share held, by split", Family.ACTIONS, "Compare how far the latest and coming splits cut the price per share", "Which splits cut the price of one share the most",
            keywords = listOf("split", "stock split", "face value", "sub-division")),
        Visual("divbars", "Price change since the split", Family.ACTIONS, "See whether stocks rose or fell after their split ex-date", "Whether a split has been followed by gains or by selling",
            keywords = listOf("split", "after split", "ex-split", "price reaction")),
        Visual("block:table", "Splits with face values and dates", Family.ACTIONS, "Read the coming and latest splits with old and new face value", "Which split to look into first"),
    )

    override suspend fun run(arg: String, f: Fetch): String = actionCard(f, Kind.SPLIT, id, "Face value", "Since ex", listOf("/bonuses", "/buybacks", "/rightsissues", "/payouts")) { listed, year ->
        val sized = listed.filter { it.faces != null }.take(12)
        if (sized.isNotEmpty()) viz("netbars", (62 + 22 * sized.size).coerceIn(150, 320), mapOf("unit" to "", "horizontal" to true, "color" to Kind.SPLIT.color, "yLabel" to "Stock", "xLabel" to "Shares for each share held",
            "items" to sized.map { a -> mapOf("label" to a.symbol, "value" to D.round(a.factor), "note" to "Face value ${a.terms} · ex ${D.day(a.ex, f.today)}") }),
            "How many shares one share became (₹10 → ₹2 = 5), latest split on top. The price divides by the same number on the ex-date; below 1 is a consolidation.")
        sinceChart(listed, year, f.today, "ex-date")
    }
}

/** /buybacks — buyback record dates of the last year and ahead, month by month, and the move since each record date. */
object CorpActionsBuybacks : Feature {
    override val id = "buybacks"
    override val usage = "/buybacks"
    override val help = "Share buybacks in the last 12 months and ahead: record dates by month and the move since each one"
    override val group = Group.MARKET
    override val method = "Buybacks are the rows of NSE's corporate-actions list for the last 12 months and the next 60 days whose purpose is a buyback; the date is the record date for the tender offer. " +
        "NSE's list carries no price or size — those are in the company's public announcement. Boards about to decide come from NSE board-meeting notices for the next five weeks. $SINCE_METHOD"
    override val triggers = listOf(Regex("""(?i)^(recent |upcoming |latest |open )?(share )?buy ?backs( this year| list)?\??$"""))
    override val visuals = listOf(
        Visual("netbars", "Buyback record dates per month", Family.ACTIONS, "See how many companies fixed a buyback record date in each month of the last year", "Whether buybacks are picking up or drying up",
            keywords = listOf("buyback", "buy back", "tender offer", "record date")),
        Visual("divbars", "Price change since the buyback record date", Family.ACTIONS, "See how stocks moved once their buyback record date had passed", "Whether shares held up after the buyback entitlement was set",
            keywords = listOf("buyback", "after buyback", "record date", "price reaction")),
        Visual("block:table", "Buybacks with record dates", Family.ACTIONS, "Read the coming and latest buyback record dates company by company", "Which buyback announcement to open for price and size"),
    )

    override suspend fun run(arg: String, f: Fetch): String = actionCard(f, Kind.BUYBACK, id, "Company", "Since", listOf("/bonuses", "/splits", "/rightsissues", "/payouts")) { listed, year ->
        val months = byMonth(f.today, listed.map { it.ex }.filter { !it.isAfter(f.today) })
        if (months.any { it.second > 0 }) monthBars(months, Kind.BUYBACK.color, "Buyback record dates",
            "Companies whose buyback record date fell in each month of the last 12, oldest on top; the first and last are part-months. Holders on the record date may tender shares.")
        sinceChart(listed, year, f.today, "record date")
    }
}

/** /rightsissues — rights issues of the last year and ahead: the dilution, the cash a holder is asked for, and the issue price against today's. */
object CorpActionsRights : Feature {
    override val id = "rightsissues"
    override val usage = "/rightsissues"
    override val help = "Rights issues in the last 12 months and ahead: new shares per 100 held, cash asked, issue price vs now"
    override val group = Group.MARKET
    override val method = "Rights issues are the rows of NSE's corporate-actions list for the last 12 months and the next 60 days whose purpose is a rights issue; the ratio and premium are NSE's " +
        "(2:25 = two new shares offered for every 25 held). Issue price = premium + the face value NSE lists; it is left out when the company split its shares afterwards. " +
        "Cash asked per 100 shares = new shares per 100 held × issue price. Now vs issue price compares $PRICE_NOTE, on today's share count, with the issue price. " +
        "Boards about to decide come from NSE board-meeting notices for the next five weeks."
    override val triggers = listOf(Regex("""(?i)^(recent |upcoming |latest |open )?rights issues( this year| list)?\??$"""))
    override val visuals = listOf(
        Visual("netbars", "New shares offered per 100 held", Family.ACTIONS, "Compare how much each rights issue adds to the share count", "Which rights issues dilute holders who do not take part the most",
            keywords = listOf("rights issue", "rights", "dilution", "entitlement", "ratio")),
        Visual("bars", "Cash asked per 100 shares held", Family.ACTIONS, "See what taking up a rights entitlement in full costs a holder of 100 shares", "Whether you could fund your share of a rights issue",
            keywords = listOf("rights issue", "issue price", "premium", "subscription cost")),
        Visual("block:table", "Rights issues with terms and dates", Family.ACTIONS, "Read the coming and latest rights issues with ratio, price and ex-date", "Which rights offer to read the letter of offer for"),
    )

    /** The issue price NSE's row implies, unless a later split makes the listed face value wrong for it. */
    private fun price(a: D.Action, year: D.Year) = a.issuePrice?.takeIf { year.of(a.symbol).none { s -> s.kind == Kind.SPLIT && s.ex.isAfter(a.ex) } }

    override suspend fun run(arg: String, f: Fetch): String = actionCard(f, Kind.RIGHTS, id, "Terms", "Now vs issue", listOf("/bonuses", "/splits", "/buybacks", "/payouts"),
        lastColumn = { a, year -> price(a, year)?.takeIf { it > 0 }?.let { p -> year.prices.last(a.symbol)?.let { now -> (now * D.factorAfter(year.of(a.symbol), a.ex, f.today) / p - 1) * 100 } } },
    ) { listed, year ->
        val sized = listed.filter { it.ratio != null }.take(12)
        if (sized.isNotEmpty()) viz("netbars", (62 + 22 * sized.size).coerceIn(150, 320), mapOf("unit" to "", "horizontal" to true, "color" to Kind.RIGHTS.color, "yLabel" to "Stock", "xLabel" to "New shares per 100 held",
            "items" to sized.map { a -> mapOf("label" to a.symbol, "value" to D.round(a.ratio!!.first * 100.0 / a.ratio.second), "note" to "Rights ${a.terms} · ex ${D.day(a.ex, f.today)}") }),
            "New shares offered for every 100 held, latest issue on top. A holder who does not subscribe owns a smaller slice afterwards.")
        val cash = sized.mapNotNull { a -> price(a, year)?.takeIf { it > 0 }?.let { a to a.ratio!!.first * 100.0 / a.ratio.second * it } }.take(10)
        if (cash.isNotEmpty()) viz("bars", (30 + 24 * cash.size).coerceIn(150, 300), mapOf("items" to cash.map { (a, v) -> mapOf("label" to a.symbol, "value" to D.round(v)) }),
            "Rupees needed to take up the full entitlement on 100 shares held = new shares per 100 × issue price (premium + face value). Latest issue on top.")
    }
}

/** /payouts — the mix of corporate actions over the last year: how the capital actions split between kinds, and in which months dividends cluster. */
object CorpActionsPayouts : Feature {
    override val id = "payouts"
    override val usage = "/payouts"
    override val help = "Corporate-action mix of the last 12 months: bonus, split, buyback, rights, and the dividend season"
    override val group = Group.MARKET
    override val method = "Every row of NSE's corporate-actions list with an ex-date in the last 12 months, sorted on the phone by its purpose line into dividends (interim, special, other), REIT/InvIT distributions, " +
        "bonuses, splits, buybacks, rights issues and demergers. Government-bond interest rows are left out. Monthly bars count the dividend and trust-payout ex-dates of those 12 months by calendar month."
    override val visuals = listOf(
        Visual("donut", "Capital actions by type, 12 months", Family.ACTIONS, "See how bonuses, splits, buybacks, rights and demergers compare in number", "Which kind of action companies are choosing most",
            keywords = listOf("corporate actions", "mix", "bonus", "split", "buyback", "rights")),
        Visual("netbars", "Dividend ex-dates per month", Family.CALENDAR, "See in which months dividends cluster and where the season stands now", "When to expect the next wave of ex-dates",
            keywords = listOf("dividend season", "monthly", "ex-dates", "seasonality")),
        Visual("block:table", "Action counts with the latest of each", Family.ACTIONS, "Read how many of each action there were and the most recent one", "Which action list to open next"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val year = D.year(f) ?: return Card.error(UNREADABLE, "/payouts")
        val past = year.actions.filter { !it.ex.isAfter(today) && it.kind != Kind.OTHER }
        if (past.isEmpty()) return Card.error("NSE lists no corporate action with an ex-date in the last 12 months.", "/exdates")
        val by = past.groupBy { it.kind }
        fun n(k: Kind) = by[k]?.size ?: 0
        val capital = listOf(Kind.BONUS, Kind.SPLIT, Kind.BUYBACK, Kind.RIGHTS, Kind.DEMERGER).filter { n(it) > 0 }
        val capitalTotal = capital.sumOf { n(it) }
        val payouts = past.filter { it.payout }
        val months = byMonth(today, payouts.map { it.ex })
        val busiest = months.maxByOrNull { it.second }?.takeIf { it.second > 0 }
        val dividends = by[Kind.DIVIDEND].orEmpty()
        fun withPart(type: String) = dividends.count { a -> a.parts.any { it.type == type } }

        fun line(label: String, list: List<D.Action>, command: String) = list.maxByOrNull { it.ex }?.let { last ->
            Card.TableRow(listOf(label, "${list.size}", "${last.symbol} · ${D.day(last.ex, today)}"), listOf("", "blue", ""), command) }
        val table = listOfNotNull(
            line("Dividends", dividends, "/divcal"),
            line("· with an interim", dividends.filter { a -> a.parts.any { it.type == "Interim" } }, "/divcal"),
            line("· with a special", dividends.filter { a -> a.parts.any { it.type == "Special" } }, "/divcal"),
            line("REIT / InvIT payouts", by[Kind.TRUST].orEmpty(), "/divcal"),
        ) + capital.mapNotNull { k -> line(k.plural.replaceFirstChar { it.uppercase() }, by[k].orEmpty(), k.command) }

        val card = Card("Corporate actions · 12 months to ${D.day(today, today)}", "blue")
            .headline("${N.num(dividends.size.toDouble(), 0)} dividends · ${count(capitalTotal, "capital action")}",
                (capital.joinToString(" · ") { "${n(it)} ${if (n(it) == 1) it.plural.removeSuffix("s") else it.plural}" } +
                    (busiest?.let { " · busiest dividend month ${it.first.format(MONTH)} (${it.second})" } ?: "")), "blue")
        if (capital.isNotEmpty()) card.viz("donut", 190, mapOf("centre" to "$capitalTotal", "centreLabel" to "actions", "nameLabel" to "Action", "valueLabel" to "Count", "unit" to "",
            "items" to capital.map { mapOf("label" to it.label, "value" to n(it), "color" to it.color) }),
            "Capital actions with an ex-date in the last 12 months, by type. Dividends are counted separately below.")
        if (busiest != null) card.monthBars(months, Kind.DIVIDEND.color, "Dividend ex-dates",
            "Dividend and trust-payout ex-dates in each month of the last 12, oldest on top; the first and last are part-months.")
        return card.table("By type (tap for the list)", listOf("Action", "12 months", "Latest"), table)
            .sources("NSE").pills("/bonuses", "/splits", "/buybacks", "/rightsissues", "/divcal")
            .json("NSE corporate actions with an ex-date in the 12 months to ${D.day(today, today)}: ${dividends.size} dividends (${withPart("Interim")} with an interim, ${withPart("Special")} with a special), " +
                (if (n(Kind.TRUST) > 0) "${n(Kind.TRUST)} REIT/InvIT payouts, " else "") + capital.joinToString(", ") { "${n(it)} ${it.plural}" } + "." +
                (busiest?.let { " Busiest dividend month: ${it.first.format(MONTH)} ${it.first.year} with ${it.second} ex-dates." } ?: "") + " Source: NSE.")
    }
}

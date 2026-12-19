package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.MarketData
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.TechFeed
import com.quantonedge.app.ai.term.TechFeed.Sym
import com.quantonedge.app.ai.term.TechMath
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.PricePatKit.day
import com.quantonedge.app.ai.term.packs.PricePatKit.median
import com.quantonedge.app.ai.term.packs.PricePatKit.pc
import com.quantonedge.app.ai.term.packs.PricePatKit.r
import com.quantonedge.app.ai.term.packs.PricePatKit.share
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.Month
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import kotlin.math.abs

private fun mon(m: Int, style: TextStyle = TextStyle.SHORT) = Month.of(m).getDisplayName(style, Locale.ENGLISH)
private fun wday(d: DayOfWeek, style: TextStyle = TextStyle.SHORT) = d.getDisplayName(style, Locale.ENGLISH)
private fun grow(rets: List<Double>) = (rets.fold(1.0) { a, v -> a * (1 + v / 100) } - 1) * 100
private fun span(s: com.quantonedge.app.ai.term.Series) = "${day(s.dates.first())} to ${day(s.dates.last())}"

/** /dowstats SYMBOL — average return and hit rate by weekday, and each weekday's yearly total, to see if the pattern holds. */
internal object PricePatDowstats : Feature {
    override val id = "dowstats"
    override val usage = "/dowstats NIFTY"
    override val help = "Weekday effect: average return and hit rate by weekday, and how steady it was year by year"
    override val group = Group.STOCK
    override val method = "Five years of daily closes from the quote feed. Each session's change against the previous close is grouped by weekday; the matrix compounds each weekday's changes within each calendar year."
    override val visuals = listOf(
        Visual("divbars", "Average return by weekday", Family.CALENDAR, "See whether one weekday has tended to be stronger or weaker than the others",
            "Whether a weekday pattern is big enough to matter", "NIFTY", listOf("weekday", "day of week", "monday", "friday")),
        Visual("matrix", "Weekday returns year by year", Family.CALENDAR, "Check whether a weekday pattern showed up every year or came from one year",
            "Whether a weekday effect is steady enough to trust", "NIFTY", listOf("weekday", "by year", "consistency")),
        Visual("block:table", "Weekday statistics", Family.CALENDAR, "Read the average, median and share of up days for each weekday",
            "Which weekday has the steadiest record", "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "5y", "1d", "NIFTY", ::build)

    fun build(sym: Sym, json: String): String {
        val s = PricePatKit.parse(sym, json)?.s ?: return TechFeed.noData(sym, usage)
        val rt = PricePatKit.rets(s)
        val days = s.dates.indices.filter { rt[it] != null && s.dates[it].dayOfWeek.value <= 5 }
        if (days.size < 120) return PricePatKit.noHistory(sym, "120 sessions")
        class Wd(val d: DayOfWeek, val v: List<Double>) { val avg = v.average(); val med = median(v); val up = v.count { it > 0 } }
        val wds = DayOfWeek.entries.take(5).map { d -> Wd(d, days.filter { s.dates[it].dayOfWeek == d }.map { rt[it]!! }) }
        val years = days.groupBy { s.dates[it].year }.filterValues { it.size >= 40 }.keys.sorted()
        fun cell(y: Int, d: DayOfWeek) = days.filter { s.dates[it].year == y && s.dates[it].dayOfWeek == d }.map { rt[it]!! }.takeIf { it.isNotEmpty() }?.let(::grow)
        val grid = years.associateWith { y -> wds.map { cell(y, it.d) } }
        val best = wds.maxByOrNull { it.avg }!!; val worst = wds.minByOrNull { it.avg }!!
        val bestYears = grid.values.count { (it[best.d.value - 1] ?: 0.0) > 0 }
        val from = s.dates[days.first()]; val to = s.dates[days.last()]
        fun full(w: Wd) = wday(w.d, TextStyle.FULL)
        return Card("${sym.label} · weekday effect · ${PricePatKit.my(from)} to ${PricePatKit.my(to)}", "violet")
            .headline("${full(best)}s: ${pc(best.avg, 3)} a session", "Best weekday on average (up ${Math.round(share(best.up, best.v.size))}% of ${best.v.size}) · positive in $bestYears of ${years.size} years · weakest ${full(worst)} ${pc(worst.avg, 3)}", N.tone(best.avg))
            .viz("divbars", 170, mapOf("unit" to "%", "digits" to 3, "yLabel" to "Weekday", "xLabel" to "Average change (%)", "legend" to listOf("Rose", "Fell"),
                "items" to wds.map { w -> mapOf("label" to wday(w.d), "value" to r(w.avg, 3), "note" to "median ${pc(w.med, 2)} · up ${w.up} of ${w.v.size}") }),
                "Average daily change (%) of ${sym.label} on each weekday, ${day(from)} to ${day(to)}. Tap a bar for the median and the up count.")
            .viz("matrix", 70 + 22 * (years.size + 1), mapOf("cols" to wds.map { wday(it.d) }, "unit" to "%", "xLabel" to "Weekday", "yLabel" to "Year",
                "rows" to years.map { y -> mapOf("label" to y.toString(), "values" to grid[y]!!.map { it?.let { v -> r(v, 2) } }) },
                "footer" to mapOf("label" to "Avg", "values" to wds.indices.map { i -> years.mapNotNull { grid[it]!![i] }.takeIf { it.isNotEmpty() }?.average()?.let { r(it, 2) } })),
                "Rows: year. Columns: weekday. Each cell: the compounded change (%) from that weekday's sessions in that year — green added, red took away. Bottom row: average year.")
            .table("By weekday", listOf("Day", "Average", "Median", "Up days", "Sessions"), wds.map { w ->
                Card.TableRow(listOf(wday(w.d), pc(w.avg, 3), pc(w.med, 2), "${Math.round(share(w.up, w.v.size))}%", "${w.v.size}"), listOf("", N.tone(w.avg), N.tone(w.med), "", ""), highlight = w == best) })
            .note("Price changes from close to close; dividends not included. Weekday averages are small next to daily swings, so one large day can tilt them. ${PricePatKit.PAST}")
            .sources(TechFeed.SOURCE).pills("/streaks ${sym.label}", "/turnofmonth ${sym.label}", "/expiryweek ${sym.label}", "/monthheat ${sym.label}", "/seasonality ${sym.label}")
            .put("symbol", sym.label)
            .json("${sym.label} average change by weekday, ${day(from)} to ${day(to)} (${days.size} sessions): " + wds.joinToString(", ") { "${full(it)} ${pc(it.avg, 3)} (up ${Math.round(share(it.up, it.v.size))}%)" } +
                ". Source: ${TechFeed.SOURCE}.")
    }
}

/** /streaks SYMBOL — runs of consecutive up or down closes: how long they get, how often one more day followed, and the current run. */
internal object PricePatStreaks : Feature {
    override val id = "streaks"
    override val usage = "/streaks NIFTY"
    override val help = "Up and down streaks: current run, longest runs, and how often a run of N sessions got one more"
    override val group = Group.STOCK
    override val method = "Five years of daily closes from the quote feed. A run is consecutive closes in the same direction; an unchanged close ends it. Continuation odds count, among runs that reached N sessions, how many reached N + 1."
    override val visuals = listOf(
        Visual("butterfly", "Up and down runs by length", Family.CALENDAR, "See how often runs of 1, 2, 3… sessions happened, up against down",
            "Whether the current run is ordinary or rare", "NIFTY", listOf("streak", "winning streak", "losing streak", "run")),
        Visual("curve", "Chance a streak gets one more day", Family.CALENDAR, "After N up or down sessions in a row, how often did the next one go the same way",
            "Whether long runs tended to extend or snap", "NIFTY", listOf("streak", "continuation", "reversal")),
        Visual("block:table", "Longest up and down runs", Family.CALENDAR, "Read the longest runs with their dates and size", "How extreme the current run is", "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "5y", "1d", "NIFTY", ::build)

    private class Run(val dir: Int, val start: Int, val end: Int, val move: Double) { val len get() = end - start + 1 }

    fun build(sym: Sym, json: String): String {
        val s = PricePatKit.parse(sym, json)?.s ?: return TechFeed.noData(sym, usage)
        if (s.size < 120) return PricePatKit.noHistory(sym, "120 sessions")
        val c = s.close; val runs = mutableListOf<Run>(); var i = 1
        while (i < s.size) {
            val dir = c[i].compareTo(c[i - 1]).coerceIn(-1, 1)
            if (dir == 0) { i++; continue }
            var j = i; while (j + 1 < s.size && c[j + 1].compareTo(c[j]).coerceIn(-1, 1) == dir) j++
            runs += Run(dir, i, j, (c[j] / c[i - 1] - 1) * 100); i = j + 1
        }
        val ups = runs.filter { it.dir > 0 }; val downs = runs.filter { it.dir < 0 }
        val maxLen = runs.maxOf { it.len }; val rowsUpTo = minOf(maxLen, 12)
        fun odds(list: List<Run>) = (1 until maxLen).mapNotNull { k -> val n = list.count { it.len >= k }; if (n < 8) null else listOf(k, r(share(list.count { it.len >= k + 1 }, n), 1)) }
        val now = runs.last().takeIf { it.end == s.size - 1 }
        val longUp = ups.maxWithOrNull(compareBy<Run>({ it.len }, { it.move }))!!; val longDown = downs.maxWithOrNull(compareBy<Run>({ it.len }, { -it.move }))!!
        fun word(d: Int) = if (d > 0) "up" else "down"
        fun sessions(n: Int) = if (n == 1) "1 session" else "$n sessions"
        val nowLine = now?.let { n ->
            val same = if (n.dir > 0) ups else downs; val reached = same.count { it.len >= n.len }; val more = same.count { it.len >= n.len + 1 }
            "past ${word(n.dir)} runs that reached ${n.len}: $more of $reached went on to ${n.len + 1}"
        }
        val head = now?.let { "${it.len} ${word(it.dir)} ${if (it.len == 1) "session" else "sessions in a row"}" } ?: "No run: last close unchanged"
        val rows = (ups.sortedByDescending { it.len * 1000 + abs(it.move) }.take(3) + downs.sortedByDescending { it.len * 1000 + abs(it.move) }.take(3)).map { u ->
            Card.TableRow(listOf(word(u.dir).replaceFirstChar { it.uppercase() }, "${u.len}", pc(u.move, 1), "${PricePatKit.dm(s.dates[u.start])} – ${day(s.dates[u.end])}"),
                listOf(N.tone(u.dir.toDouble()), "", N.tone(u.move), ""), highlight = u === now)
        }
        return Card("${sym.label} · streaks · ${PricePatKit.my(s.dates.first())} to ${PricePatKit.my(s.dates.last())}", if ((now?.dir ?: 0) >= 0) "green" else "red")
            .headline(head, (now?.let { "${pc(it.move, 1)} since ${day(s.dates[it.start - 1])} · " } ?: "") + (nowLine ?: "") +
                " · longest up ${longUp.len}, longest down ${longDown.len}", N.tone((now?.dir ?: 0).toDouble()))
            .viz("butterfly", 70 + 17 * rowsUpTo, mapOf("left" to "Down runs", "right" to "Up runs", "yLabel" to "Run length (sessions)", "xLabel" to "Number of runs",
                "rows" to (1..rowsUpTo).map { k -> mapOf("strike" to k, "left" to downs.count { it.len == k }, "right" to ups.count { it.len == k }) }),
                "How many down runs (left) and up runs (right) of each length (middle, in sessions) ${sym.label} had over ${span(s)}." +
                    (if (maxLen > rowsUpTo) " Runs longer than $rowsUpTo sessions (${runs.count { it.len > rowsUpTo }}) are in the table." else ""))
            .viz("curve", 220, mapOf("xLabel" to "Run length so far (sessions)", "yLabel" to "Got one more (%)", "yFmt" to "pct", "zero" to true,
                "series" to listOf(mapOf("name" to "After up runs", "color" to "green", "points" to odds(ups)), mapOf("name" to "After down runs", "color" to "red", "points" to odds(downs))),
                "markers" to listOfNotNull(now?.let { mapOf("x" to it.len, "label" to "Now", "color" to if (it.dir > 0) "green" else "red") })),
                "Of the runs that reached the length on the x axis, the share (%) that went one session longer. Lengths with fewer than 8 runs are left out.")
            .table("Longest runs", listOf("Run", "Sessions", "Move", "Dates"), rows)
            .note("Close-to-close changes; dividends not included. ${PricePatKit.PAST}")
            .sources(TechFeed.SOURCE).pills("/dowstats ${sym.label}", "/heikin ${sym.label}", "/rsi ${sym.label}", "/candlestats ${sym.label}", "/drawdown ${sym.label}")
            .put("symbol", sym.label).put("current_run", now?.let { it.dir * it.len } ?: 0)
            .json("${sym.label} over ${span(s)}: ${ups.size} up runs and ${downs.size} down runs; longest up run ${longUp.len} sessions (${pc(longUp.move, 1)}, ending ${day(s.dates[longUp.end])}), " +
                "longest down run ${longDown.len} sessions (${pc(longDown.move, 1)}, ending ${day(s.dates[longDown.end])}). " +
                (now?.let { "Now: ${sessions(it.len)} ${word(it.dir)} in a row ($nowLine). " } ?: "") + "Source: ${TechFeed.SOURCE}.")
    }
}

/** /turnofmonth SYMBOL — returns on the last and first sessions of each month against the rest, and the window's record by year. */
internal object PricePatTurnofmonth : Feature {
    override val id = "turnofmonth"
    override val usage = "/turnofmonth NIFTY"
    override val help = "Turn-of-month effect: returns on the last and first sessions of each month against all others"
    override val group = Group.STOCK
    override val method = "Five years of daily closes from the quote feed. Sessions are numbered from each month's end (last, −2, −3) and start (1st, 2nd, 3rd); the first and current months of the data are left out where their position is unknown. The window is the last session plus the first three of the next month."
    override val visuals = listOf(
        Visual("divbars", "Average return by day of the month turn", Family.CALENDAR, "See whether the last and first sessions of a month did better than the rest",
            "Whether the month-turn window stands out", "NIFTY", listOf("turn of month", "month end", "month start", "first day")),
        Visual("yearbars", "Turn-of-month window by year", Family.CALENDAR, "Check whether the month-turn window beat an average four sessions in each year",
            "Whether the effect is steady or came from a few years", "NIFTY", listOf("turn of month", "by year", "consistency")),
        Visual("block:table", "Month-turn session statistics", Family.CALENDAR, "Read the average and share of up days for each session around the month turn",
            "Which session of the month turn has the strongest record", "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "5y", "1d", "NIFTY", ::build)

    private val LABELS = listOf("−3", "−2", "Last", "1st", "2nd", "3rd", "Rest")

    fun build(sym: Sym, json: String): String {
        val s = PricePatKit.parse(sym, json)?.s ?: return TechFeed.noData(sym, usage)
        val rt = PricePatKit.rets(s)
        val byMonth = s.dates.indices.drop(1).groupBy { YearMonth.from(s.dates[it]) }.toSortedMap()
        val months = byMonth.keys.toList()
        if (months.size < 14) return PricePatKit.noHistory(sym, "14 months")
        val bucket = HashMap<Int, Int>()          // session index → LABELS index
        months.forEachIndexed { k, ym ->
            val idx = byMonth[ym]!!; val first = k == 0; val last = k == months.size - 1
            if (!first && !last) idx.forEach { bucket[it] = 6 }
            if (!last) idx.takeLast(3).forEachIndexed { p, i -> bucket[i] = p }
            if (!first) idx.take(3).forEachIndexed { p, i -> bucket[i] = 3 + p }
        }
        val groups = LABELS.indices.map { b -> bucket.filterValues { it == b }.keys.mapNotNull { rt[it] } }
        if (groups.any { it.size < 10 }) return PricePatKit.noHistory(sym, "14 complete months")
        class Turn(val into: YearMonth, val ret: Double)
        val turns = months.zipWithNext().filter { (a, b) -> a.plusMonths(1) == b && byMonth[b]!!.size >= 3 && a != months.first() }
            .map { (a, b) -> Turn(b, grow((listOf(byMonth[a]!!.last()) + byMonth[b]!!.take(3)).map { rt[it]!! })) }
        val any4 = (4 until s.size).map { (s.close[it] / s.close[it - 4] - 1) * 100 }.average()
        val win = turns.map { it.ret }.average(); val upTurns = turns.count { it.ret > 0 }
        val years = turns.groupBy { it.into.year }.filterValues { it.size >= 3 }
        val avgs = groups.map { it.average() }
        return Card("${sym.label} · turn of the month · ${turns.size} month turns", "blue")
            .headline("${pc(win)} in the month-turn window", "Last session + first 3 of the next month, on average · any 4 sessions ${pc(any4)} · window up in $upTurns of ${turns.size} turns", N.tone(win - any4))
            .viz("divbars", 220, mapOf("unit" to "%", "digits" to 3, "yLabel" to "Session", "xLabel" to "Average change (%)", "legend" to listOf("Rose", "Fell"),
                "items" to LABELS.indices.map { b -> mapOf("label" to LABELS[b], "value" to r(avgs[b], 3), "note" to "up ${groups[b].count { it > 0 }} of ${groups[b].size}") }),
                "Average daily change (%) on the last three sessions of a month (−3, −2, Last), the first three of the next (1st–3rd), and every other session (Rest). ${span(s)}.")
            .viz("yearbars", 200, mapOf("unit" to "%", "yLabel" to "Window return (%)", "xLabel" to "Year", "avg" to r(any4, 2), "avgLabel" to "Any 4 sessions",
                "items" to years.map { (y, t) -> mapOf("label" to y.toString(), "value" to r(t.map { it.ret }.average(), 2)) }),
                "Bars: the average month-turn window (last session + first 3) in each year. Dashed line: the average of any 4 sessions in a row over the whole period.")
            .table("Around the month turn", listOf("Session", "Average", "Up days", "Count"), LABELS.indices.map { b ->
                Card.TableRow(listOf(LABELS[b], pc(avgs[b], 3), "${Math.round(share(groups[b].count { it > 0 }, groups[b].size))}%", "${groups[b].size}"), listOf("", N.tone(avgs[b]), "", "")) })
            .note("Close-to-close changes; dividends not included. Month-end flows (salaries, fund inflows, index rebalances) are often given as a reason for this pattern; the data only shows whether it appeared. ${PricePatKit.PAST}")
            .sources(TechFeed.SOURCE).pills("/dowstats ${sym.label}", "/expiryweek ${sym.label}", "/monthheat ${sym.label}", "/yearpath ${sym.label}", "/streaks ${sym.label}")
            .put("symbol", sym.label)
            .json("${sym.label}, ${span(s)}: the month-turn window (last session plus first three) averaged ${pc(win)} over ${turns.size} turns and was up in $upTurns; any four sessions in a row averaged ${pc(any4)}. " +
                "Average change on the last session ${pc(avgs[2], 3)}, first session ${pc(avgs[3], 3)}, other sessions ${pc(avgs[6], 3)}. Source: ${TechFeed.SOURCE}.")
    }
}

/** /expiryweek SYMBOL — the week of the monthly F&O expiry against every other week: return, size of move and range. */
internal object PricePatExpiryweek : Feature {
    override val id = "expiryweek"
    override val usage = "/expiryweek NIFTY"
    override val help = "Monthly F&O expiry weeks against other weeks: average return, size of the move and range"
    override val group = Group.DERIVATIVES
    override val method = "Five years of daily bars from the quote feed, grouped into Monday–Friday weeks. The monthly expiry is NSE's rule: last Thursday of the month until August 2025, last Tuesday from September 2025, moved to the previous trading session when that day is a holiday."
    override val visuals = listOf(
        Visual("netbars", "Recent monthly expiry weeks", Family.CALENDAR, "See how the market moved in each of the last twelve monthly expiry weeks",
            "Whether expiry weeks lately leaned one way", "NIFTY", listOf("expiry week", "monthly expiry", "f&o expiry")),
        Visual("slope", "Expiry weeks against other weeks", Family.CALENDAR, "Compare the average return, move size and range of expiry weeks with other weeks",
            "Whether expiry weeks are rougher than normal weeks", "NIFTY", listOf("expiry", "volatility", "weekly range")),
        Visual("block:table", "Expiry week statistics", Family.CALENDAR, "Read the expiry-week and expiry-day figures next to other weeks and days",
            "How much wider a stop or range to expect around expiry", "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "5y", "1d", "NIFTY", ::build)

    private val TUESDAYS_FROM: YearMonth = YearMonth.of(2025, 9)

    /** Monthly expiry for [ym] within the trading [days] (sorted), or null when that day lies beyond the data. */
    fun expiry(ym: YearMonth, days: List<LocalDate>): LocalDate? {
        val dow = if (ym.isBefore(TUESDAYS_FROM)) DayOfWeek.THURSDAY else DayOfWeek.TUESDAY
        val rule = ym.atEndOfMonth().with(TemporalAdjusters.previousOrSame(dow))
        if (days.isEmpty() || rule.isAfter(days.last())) return null
        return days.lastOrNull { !it.isAfter(rule) && YearMonth.from(it) == ym }
    }

    fun build(sym: Sym, json: String): String {
        val s = PricePatKit.parse(sym, json)?.s ?: return TechFeed.noData(sym, usage)
        val rt = PricePatKit.rets(s)
        val weeks = s.dates.indices.groupBy { s.dates[it].with(DayOfWeek.MONDAY) }.toSortedMap().values.toList()
            .let { w -> if (s.dates[w.last().last()].dayOfWeek != DayOfWeek.FRIDAY) w.dropLast(1) else w }
        val exp = s.dates.map { YearMonth.from(it) }.distinct().mapNotNull { expiry(it, s.dates) }.toSet()
        class Wk(val idx: List<Int>, val prev: Double) {
            val ret = (s.close[idx.last()] / prev - 1) * 100
            val range = (idx.maxOf { s.high[it] } - idx.minOf { s.low[it] }) / prev * 100
            val expiry = idx.map { s.dates[it] }.firstOrNull { it in exp }
        }
        val all = weeks.zipWithNext { a, b -> Wk(b, s.close[a.last()]) }
        val ex = all.filter { it.expiry != null }; val other = all.filter { it.expiry == null }
        if (ex.size < 12 || other.size < 12) return PricePatKit.noHistory(sym, "a year of weekly bars")
        fun avg(w: List<Wk>, f: (Wk) -> Double) = w.map(f).average()
        val exRet = avg(ex) { it.ret }; val otRet = avg(other) { it.ret }
        val exMove = avg(ex) { abs(it.ret) }; val otMove = avg(other) { abs(it.ret) }
        val exRange = avg(ex) { it.range }; val otRange = avg(other) { it.range }
        val expDays = s.dates.indices.filter { s.dates[it] in exp && rt[it] != null }; val otherDays = s.dates.indices.filter { s.dates[it] !in exp && rt[it] != null }
        val dayMove = expDays.map { abs(rt[it]!!) }.average(); val otherDayMove = otherDays.map { abs(rt[it]!!) }.average()
        val recent = ex.takeLast(12)
        fun upShare(w: List<Wk>) = "${Math.round(share(w.count { it.ret > 0 }, w.size))}%"
        val ratio = exMove / otMove
        return Card("${sym.label} · monthly expiry weeks · ${PricePatKit.my(s.dates.first())} to ${PricePatKit.my(s.dates.last())}", "saffron")
            .headline("${pc(exMove, 2).removePrefix("+")} average move in expiry weeks", "Against ${pc(otMove, 2).removePrefix("+")} in other weeks (${String.format(Locale.US, "%.2f", ratio)}×) · high–low range ${pc(exRange, 1).removePrefix("+")} vs ${pc(otRange, 1).removePrefix("+")} · ${ex.size} expiry weeks", if (ratio > 1.1) "warn" else "")
            .viz("netbars", 40 + 22 * recent.size, mapOf("unit" to "%", "signed" to true, "horizontal" to true, "yLabel" to "Expiry month", "xLabel" to "Week's change (%)",
                "items" to recent.map { w -> mapOf("label" to PricePatKit.my(w.expiry!!), "value" to r(w.ret, 2), "note" to "Expiry ${day(w.expiry)} · range ${pc(w.range, 1).removePrefix("+")}") }),
                "Change (%) of ${sym.label} in each of the last ${recent.size} monthly expiry weeks, Monday open to Friday close against the previous Friday. Tap a bar for the expiry date and the week's range.")
            .viz("slope", 190, mapOf("leftLabel" to "Other weeks", "rightLabel" to "Expiry weeks", "unit" to "%",
                "items" to listOf(mapOf("label" to "Return", "a" to r(otRet, 2), "b" to r(exRet, 2)),
                    mapOf("label" to "Move", "a" to r(otMove, 2), "b" to r(exMove, 2), "textA" to pc(otMove).removePrefix("+"), "textB" to pc(exMove).removePrefix("+")),
                    mapOf("label" to "Range", "a" to r(otRange, 2), "b" to r(exRange, 2), "textA" to pc(otRange).removePrefix("+"), "textB" to pc(exRange).removePrefix("+")))),
                "Averages per week (%): return, move (its size either way) and high–low range, for ${other.size} other weeks (left) and ${ex.size} expiry weeks (right).")
            .table("Expiry against the rest", listOf("Measure", "Expiry", "Other"), listOf(
                Card.TableRow(listOf("Average week", pc(exRet), pc(otRet)), listOf("", N.tone(exRet), N.tone(otRet))),
                Card.TableRow(listOf("Move size (either way)", pc(exMove).removePrefix("+"), pc(otMove).removePrefix("+"))),
                Card.TableRow(listOf("High–low range", pc(exRange).removePrefix("+"), pc(otRange).removePrefix("+"))),
                Card.TableRow(listOf("Weeks up", upShare(ex), upShare(other))),
                Card.TableRow(listOf("Expiry day vs other days, move size", pc(dayMove).removePrefix("+"), pc(otherDayMove).removePrefix("+"))),
                Card.TableRow(listOf("Weeks counted", "${ex.size}", "${other.size}"))))
            .note("Expiry dates follow NSE's monthly rule rather than a published list, so a rare one-off date change would be missed. The rule is the Nifty 50's and stock F&O's; other indices have at times used other expiry days. ${PricePatKit.PAST}")
            .sources(TechFeed.SOURCE, "NSE expiry rule").pills("/expiries ${if (sym.index) "NIFTY" else sym.label}", "/maxpain NIFTY", "/turnofmonth ${sym.label}", "/dowstats ${sym.label}", "/rangeexp ${sym.label}")
            .put("symbol", sym.label)
            .json("${sym.label}, ${span(s)}: in ${ex.size} monthly expiry weeks the average move either way was ${pc(exMove).removePrefix("+")} against ${pc(otMove).removePrefix("+")} in ${other.size} other weeks; " +
                "average return ${pc(exRet)} vs ${pc(otRet)}, high–low range ${pc(exRange).removePrefix("+")} vs ${pc(otRange).removePrefix("+")}. Source: ${TechFeed.SOURCE}.")
    }
}

/** /monthheat SYMBOL — every calendar month over the whole history as a polar chart, with each calendar year's return. */
internal object PricePatMonthheat : Feature {
    override val id = "monthheat"
    override val usage = "/monthheat NIFTY"
    override val help = "Each calendar month over the full history on a polar dial, with every year's return"
    override val group = Group.STOCK
    override val method = "All monthly closes the quote feed has (from listing, or 2007 for the Nifty 50). Month return = month-end close against the previous month-end; the month in progress is left out of every average."
    override val visuals = listOf(
        Visual("polarmonth", "Month-of-year dial", Family.CALENDAR, "See at a glance which calendar months have been strong or weak and how often they were up",
            "Which months to look at more closely this year", "NIFTY", listOf("month", "seasonality", "best month", "calendar")),
        Visual("yearbars", "Calendar-year returns", Family.CALENDAR, "See every calendar year's return over the full history next to this year",
            "How this year compares with the record", "NIFTY", listOf("yearly return", "calendar year", "annual")),
        Visual("block:table", "Month statistics", Family.CALENDAR, "Read the average, median, up years and extremes for each month", "Whether a month's average is typical or one outlier", "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        return PricePatKit.run(arg, f, usage, "max", "1mo", "NIFTY") { sym, json -> build(sym, json, today) }
    }

    fun build(sym: Sym, json: String, today: LocalDate): String {
        val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
        val all = TechMath.monthlyReturns(b.s.dates, b.s.close); val current = YearMonth.from(today)
        val done = all.filterKeys { it.isBefore(current) }
        if (done.size < 24) return PricePatKit.noHistory(sym, "24 complete months")
        class Mo(val m: Int, val v: Map<Int, Double>) {
            val avg = v.values.average(); val med = median(v.values.toList()); val up = v.values.count { it > 0 }
            val best = v.maxByOrNull { it.value }!!; val worst = v.minByOrNull { it.value }!!
        }
        val ms = (1..12).mapNotNull { m -> done.filterKeys { it.monthValue == m }.mapKeys { it.key.year }.takeIf { it.isNotEmpty() }?.let { Mo(m, it) } }
        val strong = ms.maxByOrNull { it.avg }!!; val weak = ms.minByOrNull { it.avg }!!
        val now = ms.firstOrNull { it.m == current.monthValue } ?: strong
        val lastClose = sortedMapOf<Int, Double>().apply { b.s.dates.forEachIndexed { i, d -> this[d.year] = b.s.close[i] } }
        val decEnd = b.s.dates.groupBy { it.year }.mapValues { (_, d) -> d.any { it.monthValue == 12 } }
        val yearly = lastClose.keys.filter { y -> lastClose[y - 1] != null && decEnd[y - 1] == true }.map { y -> y to (lastClose[y]!! / lastClose[y - 1]!! - 1) * 100 }
        val first = done.keys.min(); val last = done.keys.max()
        fun yy(y: Int) = "’" + (y % 100).toString().padStart(2, '0')
        fun line(m: Mo) = "${mon(m.m, TextStyle.FULL)} ${pc(m.avg, 1)} (up ${m.up} of ${m.v.size})"
        val ytd = yearly.lastOrNull()?.takeIf { it.first == today.year }
        return Card("${sym.label} · months over ${last.year - first.year + 1} years · ${mon(first.monthValue)} ${first.year} to ${mon(last.monthValue)} ${last.year}", "violet")
            .headline("${mon(now.m, TextStyle.FULL)}: up in ${now.up} of ${now.v.size} years", "Average ${pc(now.avg, 1)}, median ${pc(now.med, 1)} · strongest ${line(strong)} · weakest ${line(weak)}", N.tone(now.avg))
            .viz("polarmonth", 320, mapOf("unit" to "%", "current" to now.m - 1, "from" to first.year, "to" to last.year,
                "months" to ms.map { m -> mapOf("label" to mon(m.m), "avg" to r(m.avg, 2), "median" to r(m.med, 2), "up" to m.up, "n" to m.v.size,
                    "values" to m.v.entries.sortedBy { it.key }.map { (y, v) -> listOf(y, r(v, 2)) }) }),
                "Each spoke is a calendar month. Wedge: the average return (%) — outward and green above the zero ring, inward and red below. White tick: the median. Outer figure: years up out of years counted. Tap a month for its best and worst year.")
            .viz("yearbars", 210, mapOf("unit" to "%", "yLabel" to "Year's change (%)", "xLabel" to "Calendar year", "avg" to r(yearly.filter { it.first != today.year }.map { it.second }.average(), 1),
                "avgLabel" to "Average since ${yearly.first().first}", "items" to yearly.takeLast(12).map { (y, v) -> mapOf("label" to y.toString(), "value" to r(v, 1)) }),
                "Price change (%) in each of the last ${minOf(12, yearly.size)} calendar years, December close to December close" + (if (ytd != null) "; ${today.year} is the year to date" else "") +
                    ". Dashed: the average of all ${yearly.count { it.first != today.year }} complete years since ${yearly.first().first}.")
            .table("Month by month", listOf("Month", "Average", "Median", "Up", "Best / worst"), ms.map { m ->
                Card.TableRow(listOf(mon(m.m), pc(m.avg, 1), pc(m.med, 1), "${m.up}/${m.v.size}", "${pc(m.best.value, 0)} ${yy(m.best.key)} / ${pc(m.worst.value, 0)} ${yy(m.worst.key)}"),
                    listOf("", N.tone(m.avg), N.tone(m.med), "", ""), highlight = m.m == current.monthValue) })
            .note("Each month has only ${ms.minOf { it.v.size }}–${ms.maxOf { it.v.size }} readings; compare the median with the average to spot months carried by one extreme year. Price only, dividends not included. ${PricePatKit.PAST}")
            .sources(TechFeed.SOURCE).pills("/yearpath ${sym.label}", "/seasonality ${sym.label}", "/turnofmonth ${sym.label}", "/dowstats ${sym.label}", "/returns ${sym.label}")
            .put("symbol", sym.label).put("months", done.size)
            .json("${sym.label} monthly price changes, ${mon(first.monthValue)} ${first.year} to ${mon(last.monthValue)} ${last.year} (${done.size} months): ${mon(now.m, TextStyle.FULL)} was up in ${now.up} of ${now.v.size} years (average ${pc(now.avg, 1)}); " +
                "strongest ${line(strong)}, weakest ${line(weak)}." + (ytd?.let { " ${today.year} so far ${pc(it.second, 1)}." } ?: "") + " Source: ${TechFeed.SOURCE}.")
    }
}

/** /yearpath SYMBOL — the average path through the calendar year against this year's, and where every past year stood on this date. */
internal object PricePatYearpath : Feature {
    override val id = "yearpath"
    override val usage = "/yearpath NIFTY"
    override val help = "This year's path against the average year, with every past year's return to the same date"
    override val group = Group.STOCK
    override val method = "Ten years of weekly closes from the quote feed. Each year is measured from the last weekly close of the year before; the average and middle half (25th–75th percentile) are taken across complete years at each week of the year."
    override val visuals = listOf(
        Visual("seasonline", "This year against the average year", Family.CALENDAR, "See whether this year is running ahead of or behind a typical year, week by week",
            "Whether this year is unusual for the date", "NIFTY", listOf("year to date", "seasonal path", "average year", "ytd")),
        Visual("yearbars", "Return to this date, every year", Family.CALENDAR, "Compare this year's change so far with past years at the same point",
            "How this year ranks against past years so far", "NIFTY", listOf("ytd", "year to date", "same date")),
        Visual("block:table", "Rest of the year in the past", Family.CALENDAR, "Read how the rest of the year went in past years from this date", "What range of outcomes past years gave from here", "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        return PricePatKit.run(arg, f, usage, "10y", "1wk", "NIFTY") { sym, json -> build(sym, json, today) }
    }

    fun build(sym: Sym, json: String, today: LocalDate): String {
        val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
        val wk = sortedMapOf<LocalDate, Double>().apply { b.s.dates.forEachIndexed { i, d -> this[d.with(DayOfWeek.MONDAY).plusDays(4)] = b.s.close[i] } }
        val byYear = wk.entries.groupBy { it.key.year }
        fun base(y: Int) = byYear[y - 1]?.last()?.value
        fun path(y: Int): List<Pair<Int, Double>> { val c0 = base(y) ?: return emptyList(); return byYear[y].orEmpty().map { minOf(it.key.dayOfYear, 365) to (it.value / c0 - 1) * 100 } }
        fun at(p: List<Pair<Int, Double>>, d: Int) = p.lastOrNull { it.first <= d }?.second ?: 0.0
        val thisYear = today.year
        val past = byYear.keys.filter { it < thisYear && base(it) != null && byYear[it]!!.size >= 50 }.sorted()
        val nowPath = path(thisYear)
        if (past.size < 3 || nowPath.isEmpty()) return PricePatKit.noHistory(sym, "three complete years of weekly closes and this year's")
        val paths = past.associateWith { path(it) }
        val grid = (1..52).map { it * 7 }
        val avg = grid.map { g -> listOf(g, r(paths.values.map { at(it, g) }.average(), 2)) }
        val band = grid.map { g -> val v = paths.values.map { at(it, g) }; listOf(g, r(PricePatKit.quantile(v, 0.25), 2), r(PricePatKit.quantile(v, 0.75), 2)) }
        val nowDay = nowPath.last().first; val nowV = nowPath.last().second
        val then = past.associateWith { at(paths[it]!!, nowDay) }
        val avgThen = then.values.average()
        val rest = past.associateWith { y -> ((1 + paths[y]!!.last().second / 100) / (1 + then[y]!! / 100) - 1) * 100 }
        val restAvg = rest.values.average(); val restUp = rest.values.count { it > 0 }
        val rank = then.values.count { it > nowV } + 1
        val asOf = LocalDate.ofYearDay(thisYear, nowDay)
        val label = "${past.first()}–${past.last()}"
        return Card("${sym.label} · the year so far against $label", "blue")
            .headline("$thisYear: ${pc(nowV, 1)} so far", "Average past year was ${pc(avgThen, 1)} by ${PricePatKit.dm(asOf)} · ranks $rank of ${past.size + 1} years · rest of year added ${pc(restAvg, 1)} on average, up in $restUp of ${past.size}", N.tone(nowV))
            .viz("seasonline", 260, mapOf("xLabel" to "Month", "yLabel" to "Change since the year began (%)", "year" to thisYear,
                "avgName" to "Average $label", "bandName" to "Middle half of years", "nowName" to thisYear.toString(),
                "avg" to avg, "band" to band, "now" to nowPath.map { listOf(it.first, r(it.second, 2)) }),
                "Change (%) since the last close of the previous year, by week of the year. Line: the average of $label; shaded: where the middle half of those years stood; bold: $thisYear.")
            .viz("yearbars", 200, mapOf("unit" to "%", "yLabel" to "Change to ${PricePatKit.dm(asOf)} (%)", "xLabel" to "Year", "avg" to r(avgThen, 1), "avgLabel" to "Average to date",
                "items" to (past.map { it to then[it]!! } + (thisYear to nowV)).map { (y, v) -> mapOf("label" to y.toString(), "value" to r(v, 1)) }),
                "Change (%) from the start of each year to the same week as now (about ${PricePatKit.dm(asOf)}); $thisYear highlighted.")
            .table("From this date to year end", listOf("Year", "By ${PricePatKit.dm(asOf)}", "Rest of year", "Whole year"), past.reversed().map { y ->
                Card.TableRow(listOf(y.toString(), pc(then[y]!!, 1), pc(rest[y]!!, 1), pc(paths[y]!!.last().second, 1)), listOf("", N.tone(then[y]!!), N.tone(rest[y]!!), N.tone(paths[y]!!.last().second))) })
            .note("Weekly closes, so each point is a Friday (or the week's last session). Price only, dividends not included. ${past.size} past years is a small sample. ${PricePatKit.PAST}")
            .sources(TechFeed.SOURCE).pills("/monthheat ${sym.label}", "/seasonality ${sym.label}", "/returns ${sym.label}", "/drawdown ${sym.label}", "/turnofmonth ${sym.label}")
            .put("symbol", sym.label)
            .json("${sym.label} is ${pc(nowV, 1)} in $thisYear to the week of ${day(asOf)}; across $label the average year stood at ${pc(avgThen, 1)} by then and the rest of the year added ${pc(restAvg, 1)} on average (up in $restUp of ${past.size} years). Source: ${TechFeed.SOURCE}.")
    }
}

/** /holidays — NSE's trading holidays for the year: the next one, long weekends, sessions per month and other segments. */
internal object PricePatHolidays : Feature {
    override val id = "holidays"
    override val usage = "/holidays"
    override val help = "NSE trading holidays: the next closure, long weekends and trading sessions in each month"
    override val group = Group.MARKET
    override val method = "NSE's trading holiday list (equity segment) for the year. Sessions per month = weekdays minus weekday holidays; special sessions such as Muhurat trading are not counted. The commodity column is from the same NSE list."
    override val triggers = listOf(Regex("""(?i)\b(market|nse|stock market|trading) holidays?\b"""))
    override val visuals = listOf(
        Visual("calendar", "Upcoming market holidays", Family.CALENDAR, "See the next NSE trading holidays on a timeline with today marked",
            "When the market is next shut", "", listOf("holiday", "market closed", "long weekend")),
        Visual("netbars", "Trading sessions per month", Family.CALENDAR, "See how many trading sessions each month of the year has after holidays",
            "Which months have fewer sessions for SIPs, expiries or settlements", "", listOf("trading days", "sessions", "holidays")),
        Visual("block:table", "Holiday list with weekdays", Family.CALENDAR, "Read each holiday with its weekday and whether the commodity evening session opens",
            "Which closures make a long weekend", ""),
    )

    private val SHOW = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)
    private val NSE_DAY = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)

    override suspend fun run(arg: String, f: Fetch): String = build(f.nse("holiday-master?type=trading"), f.today)

    fun build(json: String, today: LocalDate): String {
        val list = MarketData.parseHolidays(json).sortedBy { it.date }
        if (list.isEmpty()) return Card.error("Couldn't read NSE's holiday list right now. Try again in a moment, or see the market calendar.", "/calendar")
        val year = list.map { it.date.year }.let { ys -> if (today.year in ys) today.year else ys.groupingBy { it }.eachCount().maxByOrNull { it.value }!!.key }
        val hol = list.filter { it.date.year == year }
        val evening = J.arr(json, "COM").mapNotNull { o -> runCatching { LocalDate.parse(o.s("tradingDate"), NSE_DAY) }.getOrNull()?.let { it to o.s("evening_session") } }.toMap()
        val weekday = hol.filter { it.date.dayOfWeek.value <= 5 }
        val sessions = (1..12).map { m -> val ym = YearMonth.of(year, m)
            (1..ym.lengthOfMonth()).count { ym.atDay(it).dayOfWeek.value <= 5 } - weekday.count { it.date.monthValue == m } }
        val upcoming = hol.filter { !it.date.isBefore(today) }; val next = upcoming.firstOrNull()
        fun closure(d: LocalDate): Pair<LocalDate, LocalDate> {
            var a = d; var z = d
            while (a.minusDays(1).let { p -> p.dayOfWeek.value >= 6 || hol.any { it.date == p } }) a = a.minusDays(1)
            while (z.plusDays(1).let { p -> p.dayOfWeek.value >= 6 || hol.any { it.date == p } }) z = z.plusDays(1)
            return a to z
        }
        val longs = weekday.map { closure(it.date) }.distinct().filter { ChronoUnit.DAYS.between(it.first, it.second) >= 2 }
        fun stretch(c: Pair<LocalDate, LocalDate>) = "${wday(c.first.dayOfWeek)}–${wday(c.second.dayOfWeek)} ${PricePatKit.dm(c.first)}–${PricePatKit.dm(c.second)} (${ChronoUnit.DAYS.between(c.first, c.second) + 1} days)"
        val shown = (hol.filter { it.date.isBefore(today) }.takeLast(maxOf(0, 8 - upcoming.size)) + upcoming).takeLast(8)
        val card = Card("NSE trading holidays · $year", "red")
        if (next != null) {
            val c = closure(next.date); val days = ChronoUnit.DAYS.between(today, next.date)
            card.headline("${next.title} · ${next.date.format(SHOW)}", "Next equity market holiday, ${if (days == 0L) "today" else "in $days days"}" +
                (if (ChronoUnit.DAYS.between(c.first, c.second) >= 2) " · closed ${stretch(c)}" else "") + " · ${sessions.sum()} sessions in $year", "warn")
        } else card.headline("No more NSE holidays in $year", "Last one: ${hol.last().title}, ${hol.last().date.format(SHOW)} · ${sessions.sum()} sessions in $year · NSE publishes next year's list near year end")
        return card
            .viz("calendar", 300, mapOf("today" to today.toString(), "events" to shown.map { h ->
                mapOf("date" to h.date.toString(), "kind" to "Market holiday", "title" to "${h.title} (${wday(h.date.dayOfWeek)})", "upcoming" to !h.date.isBefore(today)) }),
                "NSE equity holidays on a date line; TODAY is marked and upcoming ones are ringed. Below: each holiday with its date.")
            .viz("netbars", 290, mapOf("unit" to "", "color" to "blue", "horizontal" to true, "yLabel" to "Month of $year", "xLabel" to "Trading sessions",
                "items" to sessions.mapIndexed { i, n -> mapOf("label" to mon(i + 1), "value" to n,
                    "note" to (mon(i + 1) + ": " + (weekday.filter { it.date.monthValue == i + 1 }.joinToString(", ") { it.title }.ifEmpty { "no weekday holiday" }))) }),
                "Trading sessions (weekdays less weekday holidays) in each month of $year, January to December. Tap a bar for that month's holidays.")
            .table("$year holidays" + if (upcoming.isNotEmpty()) " · next first" else "", listOf("Date", "Holiday", "Commodity evening"),
                (upcoming + hol.filter { it.date.isBefore(today) }.reversed()).take(12).map { h ->
                    Card.TableRow(listOf(h.date.format(SHOW), h.title, evening[h.date]?.takeIf { it.isNotBlank() && it != "null" } ?: "—"),
                        listOf(if (h.date.dayOfWeek.value >= 6) "" else "warn", "", if (evening[h.date] == "Open") "up" else ""), highlight = h == next) })
            .note("${hol.size} holidays are listed for $year; ${hol.size - weekday.size} fall on a weekend and cost no session. Long weekends: ${longs.size}. Currency and other segments have their own lists.")
            .sources("NSE").pills("/calendar", "/expiries NIFTY", "/turnofmonth NIFTY", "/expiryweek NIFTY", "/dowstats NIFTY")
            .put("year", year)
            .json((next?.let { "The next NSE equity market holiday is ${it.title} on ${it.date.format(SHOW)} ${it.date.year}. " } ?: "No NSE holidays remain in $year. ") +
                "NSE lists ${hol.size} trading holidays in $year (${weekday.size} on weekdays), leaving ${sessions.sum()} weekday sessions; ${longs.size} make long weekends. Source: NSE.")
    }
}

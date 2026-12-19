package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import java.time.DayOfWeek
import java.time.format.DateTimeFormatter
import java.util.Locale

/** One distribution for a ridgeline chart: stocks per band, with everything beyond the axis stacked in the end bands. */
private class BreadthRidge(val label: String, sorted: DoubleArray, lo: Double, step: Double, bands: Int, val note: String) {
    val total = sorted.size
    val median = BreadthMath.quantile(sorted, 0.5)
    val p10 = BreadthMath.quantile(sorted, 0.1)
    val p90 = BreadthMath.quantile(sorted, 0.9)
    val above = sorted.count { it > 0 } * 100.0 / total
    val counts = IntArray(bands).also { c -> for (x in sorted) c[((x - lo) / step).toInt().coerceIn(0, bands - 1)]++ }
    fun row() = mapOf("label" to label, "counts" to counts.toList(), "total" to total, "median" to Math.round(median * 10) / 10.0,
        "p10" to Math.round(p10 * 10) / 10.0, "p90" to Math.round(p90 * 10) / 10.0, "note" to note)
}

/** /dispersion — how widely stock returns are spread, month by month and day by day. */
internal object BreadthDispersion : Feature {
    private val MONTH = DateTimeFormatter.ofPattern("MMM ''yy", Locale.ENGLISH)
    private const val LO = -30.0
    private const val STEP = 2.5
    private const val BANDS = 24

    override val id = "dispersion"
    override val usage = "/dispersion"
    override val help = "How widely stock returns are spread each month: the whole distribution, month by month"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "For each calendar month: the return of every stock that was liquid at the month's start, from that month-end close to the next (the latest month runs to the last session). " +
        "Each ridge shows the share of stocks in 2.5-point return bands; moves beyond ±30% are stacked in the end bands. Spread = 90th minus 10th percentile of those returns. " +
        "Daily dispersion = the standard deviation of one day's returns across stocks, averaged over 21 sessions and compared with its median in your history. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\b(return|cross[- ]sectional|stock) dispersion\b"""))
    override val visuals = listOf(
        Visual("ridgeline", "Monthly return distribution of all stocks", Family.BREADTH,
            whenToUse = "See how the whole market's returns were spread each month, not just the index figure", decision = "Whether the month was one tide for all stocks or a stock-picker's market",
            keywords = listOf("dispersion", "distribution", "returns", "monthly", "spread", "ridgeline")),
        Visual("oscillator", "Daily cross-sectional dispersion", Family.BREADTH,
            whenToUse = "Track how differently stocks are moving from one another day to day", decision = "Whether stock selection matters more or less than usual now",
            keywords = listOf("dispersion", "cross-sectional", "spread", "daily")),
        Visual("block:table", "Month by month: median, tails and share up", Family.BREADTH,
            whenToUse = "Read each month's median stock return with its 10th and 90th percentiles", decision = "Which months were broad gains, broad losses or split"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val u = c.u; val last = c.last
        val spans = Market.monthEnds(p).zipWithNext().takeLast(12)
        if (spans.size < 3 || last < u.first + 60) return BreadthKit.short("Monthly dispersion needs at least three months of history", c)
        val next = generateSequence(c.date.plusDays(1)) { it.plusDays(1) }.first { it.dayOfWeek != DayOfWeek.SATURDAY && it.dayOfWeek != DayOfWeek.SUNDAY }
        val partial = next.month == c.date.month
        val ridges = spans.mapIndexedNotNull { i, (a, b) ->
            val r = BreadthMath.returns(u, a, b); if (r.size < 5) return@mapIndexedNotNull null
            val name = if (i == spans.size - 1 && partial) "${p.dates[a + 1].dayOfMonth}–${BreadthKit.shortDay(p.dates[b])}" else p.dates[b].format(MONTH)
            BreadthRidge(name, r, LO, STEP, BANDS, "")
        }
        if (ridges.size < 3) return BreadthKit.short("Too few liquid stocks with monthly returns", c)
        val now = ridges.last()
        val usual = ridges.dropLast(1).map { it.p90 - it.p10 }.average()
        val day = BreadthMath.daily(u)
        val spread = DoubleArray(p.days) { day.spread[it] * 100 }
        val smooth = BreadthMath.sma(spread, u.first, 21)
        val valid = u.first + 20
        val history = (valid..last).mapNotNull { smooth[it].takeIf { v -> !v.isNaN() } }.toDoubleArray().also { it.sort() }
        val median = BreadthMath.quantile(history, 0.5)
        val w = BreadthKit.window("1y", c, valid)
        val card = Card("Return dispersion · ${BreadthKit.whole(now.total.toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", "violet")
            .headline("Median stock ${N.pct(now.median)} in ${now.label}",
                "Middle 80% between ${N.pct(now.p10)} and ${N.pct(now.p90)} · spread ${BreadthKit.fixed(now.p90 - now.p10)} pts vs ${BreadthKit.fixed(usual)} in the earlier months · ${BreadthKit.share(now.above)} of stocks up", N.tone(now.median))
            .viz("ridgeline", (ridges.size * 20 + 70).coerceIn(200, 320), mapOf("xLabel" to "Return in the month", "unit" to "%", "lo" to LO, "step" to STEP, "edge" to true, "countLabel" to "stocks",
                "zero" to mapOf("value" to 0, "label" to "0%"), "rows" to ridges.map { it.row() }),
                "One ridge per month, oldest on top: how many stocks landed in each return band. The tick is the median stock; a wide, flat ridge is a month when stocks went their own ways. Moves beyond ±30% sit in the end bands.")
            .viz("oscillator", 200, mapOf("t" to BreadthKit.dates(p, w.from, last), "line" to BreadthKit.series(smooth, w.from, last, 2), "name" to "Daily dispersion (21-day)", "color" to "violet", "digits" to 1, "suffix" to "%",
                "yLabel" to "Spread of daily returns", "xLabel" to "Date", "thresholds" to listOf(mapOf("value" to Math.round(median * 100) / 100.0))),
                "Standard deviation of one day's returns across liquid stocks, averaged over 21 sessions; the dashed line is its median in your history (${BreadthKit.fixed(median, 2)}%). Above it, stocks are moving less in step with each other than usual.")
            .table("Month by month", listOf("Month", "Median", "10th pct", "90th pct", "Up"), ridges.takeLast(6).reversed().map {
                Card.TableRow(listOf(it.label, N.pct(it.median), N.pct(it.p10), N.pct(it.p90), BreadthKit.share(it.above)), listOf("", N.tone(it.median), N.tone(it.p10), N.tone(it.p90), N.tone(it.above - 50)), highlight = it === now)
            })
            .note("The index is one number; this is every stock behind it. A wide spread means picking mattered, a narrow one that the tide carried everything. Not a recommendation.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills("/participation", "/breadthmap", "/adline", "/strategies", "/sectorboard 1m")
            .json("Return dispersion to ${BreadthKit.day(c.date)}: in ${now.label} the median of ${now.total} liquid stocks returned ${N.pct(now.median)}, the middle 80% ranged from ${N.pct(now.p10)} to ${N.pct(now.p90)} " +
                "(spread ${BreadthKit.fixed(now.p90 - now.p10)} points vs ${BreadthKit.fixed(usual)} on average in the ${ridges.size - 1} earlier months) and ${BreadthKit.share(now.above)} rose. " +
                "The 21-day daily dispersion is ${BreadthKit.fixed(smooth[last], 2)}% against a median of ${BreadthKit.fixed(median, 2)}%. Source: NSE daily data on this phone.")
    }
}

/** /participation — the share of stocks beating the Nifty 50 over 1 week to 1 year. */
internal object BreadthParticipation : Feature {
    private const val LO = -50.0
    private const val STEP = 5.0
    private const val BANDS = 20

    override val id = "participation"
    override val usage = "/participation"
    override val help = "Share of stocks beating the Nifty 50 over 1 week to 1 year, and how that share has moved"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "For each horizon (5, 21, 63, 126 and 252 sessions): every stock that was liquid at the start of the horizon, its return to the latest close, against the Nifty 50's change over the same sessions (NSE's official closes). " +
        "Beat = a higher return than the index; the tick is the share with any positive return. The line repeats the 3-month calculation for every day. " +
        "Ridges group stocks by return minus the index's, in 5-point bands; gaps beyond ±50 points are stacked in the end bands. Thermometers are green at 60% and above, red at 40% and below. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\b(stocks|share of stocks) (beating|outperforming|ahead of) (the )?(index|nifty)\b"""))
    override val visuals = listOf(
        Visual("thermo", "Share of stocks beating the Nifty 50", Family.BREADTH,
            whenToUse = "See what fraction of stocks did better than the index over 1 week to 1 year", decision = "Whether the index's return was shared widely or earned by a few",
            keywords = listOf("participation", "beating", "outperform", "index", "nifty", "leadership")),
        Visual("oscillator", "Stocks beating the Nifty 50 over 3 months, through time", Family.BREADTH,
            whenToUse = "Track whether leadership has been narrowing or widening over the past year", decision = "Whether the market is getting easier or harder to beat",
            keywords = listOf("participation", "narrowing", "leadership", "rolling")),
        Visual("ridgeline", "Stock returns minus the Nifty 50, by horizon", Family.BREADTH,
            whenToUse = "See how far ahead of or behind the index the typical stock sits at each horizon", decision = "How big the gap is between the index and the average stock",
            keywords = listOf("excess", "return", "index", "distribution", "horizon")),
        Visual("block:table", "Index vs median stock by horizon", Family.BREADTH,
            whenToUse = "Compare the Nifty 50's change with the median stock and the share that beat it", decision = "At which horizon the index and the typical stock part ways"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val u = c.u; val last = c.last
        val nifty = BreadthKit.index(f, p)
        if (nifty[last].isNaN()) return Card.error("This compares stocks with NSE's official Nifty 50 history, which is not on the phone yet. Type /data update to fetch it.", "/data update", "/adline")

        class Horizon(val short: String, val label: String, val index: Double, val returns: DoubleArray) {
            val beat = returns.count { it > index } * 100.0 / returns.size
            val up = returns.count { it > 0 } * 100.0 / returns.size
            val median = BreadthMath.quantile(returns, 0.5)
        }
        val horizons = listOf(Triple(5, "1W", "1 week"), Triple(21, "1M", "1 month"), Triple(63, "3M", "3 months"), Triple(126, "6M", "6 months"), Triple(BreadthMath.YEAR, "1Y", "1 year")).mapNotNull { (n, short, label) ->
            if (last - n < u.first) return@mapNotNull null
            val ix = BreadthKit.change(nifty, last - n, last) ?: return@mapNotNull null
            BreadthMath.returns(u, last - n, last).takeIf { it.size >= 5 }?.let { Horizon(short, label, ix, it) }
        }
        val main = horizons.firstOrNull { it.short == "3M" } ?: horizons.lastOrNull() ?: return BreadthKit.short("Participation needs at least a few weeks of history", c)
        val span = 63
        val from = maxOf(u.first + span, last - BreadthMath.YEAR + 1)
        val rolling = DoubleArray(p.days) { Double.NaN }
        for (d in from..last) {
            val ix = BreadthKit.change(nifty, d - span, d) ?: continue
            val r = BreadthMath.returns(u, d - span, d); if (r.isNotEmpty()) rolling[d] = r.count { it > ix } * 100.0 / r.size
        }
        val ridges = horizons.filter { it.short != "1W" }.map { h ->
            BreadthRidge(h.short, DoubleArray(h.returns.size) { h.returns[it] - h.index }, LO, STEP, BANDS, "Nifty 50 ${N.pct(h.index)} · ${BreadthKit.share(h.beat)} beat it")
        }
        val card = Card("Participation · ${BreadthKit.whole(main.returns.size.toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", if (main.beat >= 50) "green" else "saffron")
            .headline("${BreadthKit.share(main.beat)} of stocks beat the Nifty 50 over ${main.label}",
                "Nifty 50 ${N.pct(main.index)} · median stock ${N.pct(main.median)} · " + horizons.filter { it !== main }.joinToString(" · ") { "${it.short} ${BreadthKit.share(it.beat)}" },
                BreadthKit.level(main.beat).let { if (it == "warn") "" else it })
            .viz("thermo", 190, mapOf("max" to 100, "unit" to "%", "mid" to 50, "valueLabel" to "Beat the Nifty 50", "markLabel" to "Rose at all",
                "items" to horizons.map { mapOf("label" to it.short, "value" to Math.round(it.beat * 10) / 10.0, "mark" to Math.round(it.up * 10) / 10.0, "tone" to BreadthKit.level(it.beat),
                    "note" to "Nifty 50 ${N.pct(it.index)} · median stock ${N.pct(it.median)}") }),
                "Share of stocks with a better return than the Nifty 50 over each horizon; the tick is the share that rose at all. Under half means the index did better than most of its market.")
        if (last - from >= 20) card.viz("oscillator", 200, mapOf("t" to BreadthKit.dates(p, from, last), "line" to BreadthKit.series(rolling, from, last, 1), "name" to "Beat the Nifty 50 over 3 months", "color" to "blue",
            "digits" to 0, "suffix" to "%", "yLabel" to "Share of stocks", "xLabel" to "Date", "thresholds" to listOf(mapOf("value" to 50))),
            "For every day in the past year: the share of stocks that beat the Nifty 50 over the 3 months to that day; the dashed line is half. A falling line is narrowing leadership.")
        if (ridges.isNotEmpty()) card.viz("ridgeline", (ridges.size * 46 + 70).coerceIn(180, 300), mapOf("xLabel" to "Return minus the Nifty 50's", "unit" to " pts", "lo" to LO, "step" to STEP, "edge" to true, "countLabel" to "stocks",
            "zero" to mapOf("value" to 0, "label" to "Nifty 50"), "rows" to ridges.map { it.row() }),
            "Stocks grouped by how far their return is from the index's, one ridge per horizon. Right of the line beat the Nifty 50; the tick is the median stock. Gaps beyond ±50 points sit in the end bands.")
        card.table("Index vs the typical stock", listOf("Horizon", "Nifty 50", "Median stock", "Beat it", "Rose"), horizons.map {
            Card.TableRow(listOf(it.label, N.pct(it.index), N.pct(it.median), BreadthKit.share(it.beat), BreadthKit.share(it.up)),
                listOf("", N.tone(it.index), N.tone(it.median), BreadthKit.level(it.beat), BreadthKit.level(it.up)), highlight = it === main)
        })
            .note("Stocks are those liquid at the start of each horizon, so later winners are not added in hindsight. A reading of the past, not a recommendation.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills("/dispersion", "/adline", "/breadthmap", "/niftyrot", "/screen momentum")
            .json("Participation to ${BreadthKit.day(c.date)}: " + horizons.joinToString("; ") {
                "${it.label}: Nifty 50 ${N.pct(it.index)}, median stock ${N.pct(it.median)}, ${BreadthKit.share(it.beat)} of ${it.returns.size} liquid stocks beat the index and ${BreadthKit.share(it.up)} rose"
            } + ". Source: NSE daily data and official index closes on this phone.")
    }
}

/** /breadthmap — breadth inside each NSE sector index. */
internal object BreadthMap : Feature {
    private const val MIN_MEMBERS = 5
    private val TAG = mapOf("Private Bank" to "Pvt Bk", "PSU Bank" to "PSU Bk", "Financial Services" to "Finance", "Healthcare" to "Health", "Consumer Durables" to "Durable",
        "Infrastructure" to "Infra", "Commodities" to "Cmdty", "Oil & Gas" to "Oil&Gas")

    override val id = "breadthmap"
    override val usage = "/breadthmap"
    override val help = "Breadth by sector: how many members of each NSE sector index are in an uptrend and rose today"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "For each NSE sector index, its official members (NSE Indices' published lists, kept on the phone) that have prices in your history: the share above their own 50-day and 200-day simple averages, " +
        "how many closed up and down on the latest day, and how many closed at a 52-week high or low (closing prices over 252 sessions). Sectors with fewer than 5 members in your history are left out. " +
        "Thermometers are green at 60% and above, red at 40% and below. Prices are chained from NSE's adjusted previous close, so splits and bonuses don't look like moves. Nothing is fetched."
    override val triggers = listOf(Regex("""(?i)\b(sector(al)?|sector[- ]wise) breadth\b|\bbreadth (by|across|of) sectors?\b"""))
    override val visuals = listOf(
        Visual("thermo", "Sector thermometers: members above their 50-day average", Family.BREADTH,
            whenToUse = "Scan every sector for how many of its stocks are in an uptrend, short and long term", decision = "Which sectors are broadly strong and which are broadly weak",
            keywords = listOf("sector", "breadth", "thermometer", "50-day", "200-day", "members")),
        Visual("divbars", "Today's advancers minus decliners by sector", Family.BREADTH,
            whenToUse = "See which sectors rose or fell across most of their members on the latest day", decision = "Where today's move was broad inside a sector and where it was not",
            keywords = listOf("sector", "advancers", "decliners", "today")),
        Visual("block:table", "Broadest and narrowest sectors", Family.BREADTH,
            whenToUse = "Rank sectors by the share of members above their 50- and 200-day averages", decision = "Which sector to open next"),
    )

    private class Row(val sector: Sectors.Sector, val members: Int, val above50: Double, val above200: Double?, val up: Int, val down: Int, val highs: Int, val lows: Int) {
        val net get() = (up - down) * 100.0 / members
        val tag get() = TAG[sector.short] ?: sector.short
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val last = c.last
        val book = f.sectors() ?: return Card.error("Sector breadth uses NSE's official index member lists, which are not on the phone yet. Type /data update to fetch them.", "/data update", "/above200")
        if (last < 60) return BreadthKit.short("Sector breadth needs at least three months of history", c)
        val rows = Sectors.ALL.mapNotNull { sec ->
            val members = book.members[sec.index].orEmpty().mapNotNull { p.of(it) }.distinct().filter { !p.adj[it][last].isNaN() }
            if (members.size < MIN_MEMBERS) return@mapNotNull null
            fun above(n: Int): Double? { val known = members.mapNotNull { s -> Market.sma(p, s, last, n)?.let { p.adj[s][last] > it } }; return if (known.size < MIN_MEMBERS) null else known.count { it } * 100.0 / known.size }
            val ranges = members.mapNotNull { s -> BreadthMath.range52(p, s, last)?.let { p.adj[s][last] to it } }
            Row(sec, members.size, above(50) ?: return@mapNotNull null, above(200), members.count { p.ret[it][last] > 0f }, members.count { p.ret[it][last] < 0f },
                ranges.count { (px, r) -> px >= r.first }, ranges.count { (px, r) -> px <= r.second })
        }.sortedWith(compareByDescending<Row> { it.above50 }.thenByDescending { it.above200 ?: 0.0 })
        if (rows.isEmpty()) return Card.error("None of NSE's sector indices has $MIN_MEMBERS members with prices in your history yet. A fresh download fixes that.", "/data update", "/above200")
        val best = rows.first(); val worst = rows.last()
        val strong = rows.count { it.above50 >= 50 }; val rose = rows.count { it.up > it.down }
        val today = rows.sortedByDescending { it.net }
        fun line(r: Row) = Card.TableRow(listOf(r.sector.short, BreadthKit.share(r.above50), r.above200?.let { BreadthKit.share(it) } ?: "—", "${r.up} / ${r.down}"),
            listOf("", BreadthKit.level(r.above50), r.above200?.let { BreadthKit.level(it) } ?: "", N.tone((r.up - r.down).toDouble())), action = "/sector ${r.sector.short}")
        val listed = if (rows.size <= 10) rows else rows.take(5) + rows.takeLast(5)
        val card = Card("Sector breadth · ${rows.size} NSE sector indices · ${BreadthKit.day(c.date)}", if (strong * 2 >= rows.size) "green" else "saffron")
            .headline(if (rows.size == 1) "${best.sector.short}: ${BreadthKit.share(best.above50)} above their 50-day" else "${best.sector.short} broadest, ${worst.sector.short} narrowest",
                "${BreadthKit.share(best.above50)} vs ${BreadthKit.share(worst.above50)} of members above their 50-day average · $strong of ${rows.size} sectors at half or more · $rose had more risers than fallers today",
                if (strong * 2 >= rows.size) "up" else "down")
            .viz("thermo", (((rows.size + 5) / 6) * 106 + 34).coerceIn(150, 360), mapOf("max" to 100, "unit" to "%", "mid" to 50, "valueLabel" to "Members above 50-day avg", "markLabel" to "Above 200-day",
                "items" to rows.map { r -> mapOf("label" to r.tag, "value" to Math.round(r.above50 * 10) / 10.0, "mark" to r.above200?.let { Math.round(it * 10) / 10.0 }, "tone" to BreadthKit.level(r.above50),
                    "name" to r.sector.short, "note" to "${r.members} members · 52w highs ${r.highs}, lows ${r.lows}") }),
                "One thermometer per NSE sector index, fullest first: the share of its members above their 50-day average. The tick is the share above the 200-day average.")
            .viz("divbars", (today.size * 16 + 58).coerceIn(160, 320), mapOf("unit" to "%", "digits" to 0, "xLabel" to "Risers minus fallers, % of members", "yLabel" to "Sector", "legend" to listOf("More rose", "More fell", "Even"),
                "items" to today.map { r -> mapOf("label" to r.sector.short, "value" to Math.round(r.net), "note" to "${r.up} up, ${r.down} down of ${r.members}") }),
                "Latest session: members that closed up minus members that closed down, as a share of the sector. +100% means every member rose.")
            .table(if (rows.size <= 10) "Sectors by breadth" else "Five broadest and five narrowest", listOf("Sector", "> 50-day", "> 200-day", "Up / down"), listed.map(::line))
            .note("Members are NSE's official index constituents. A sector where most members are above their averages is rising broadly, not on one or two heavyweights. Not a recommendation.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills(*listOf("/sector ${best.sector.short}", "/sector ${worst.sector.short}", "/above200", "/sectorboard 1m", "/participation").distinct().toTypedArray())
            .json("Sector breadth on ${BreadthKit.day(c.date)}: ${best.sector.short} is broadest (${BreadthKit.share(best.above50)} of ${best.members} members above their 50-day average) and ${worst.sector.short} narrowest (${BreadthKit.share(worst.above50)} of ${worst.members}); " +
                "$strong of ${rows.size} sectors have at least half their members above the 50-day average, and $rose had more risers than fallers today. Source: NSE daily data and official index member lists on this phone.")
    }
}

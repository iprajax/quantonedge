package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.Fmt
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor

/** Market breadth, computed fully offline from the phone's own NSE history: the internals that say whether a move is broad or narrow. */
object BreadthPack : Pack {
    override val name = "Market breadth & internals"
    override val features: List<Feature> = listOf(
        BreadthAdLine, BreadthHiLo, BreadthAbove, BreadthThrust, BreadthMcClellan, BreadthUpDownVolume, BreadthDispersion, BreadthParticipation, BreadthMap,
    )
}

/** Wording, windows and number formats shared by the breadth cards. */
internal object BreadthKit {
    const val NIFTY = "Nifty 50"
    const val SOURCE = "NSE (your copy)"
    const val NEED = "This needs your market history on the phone. Type /data to download it (1 year is about 25 MB, from NSE's public archive)."
    const val UNIVERSE = "Universe: liquid NSE stocks — median daily traded value of at least ₹5 crore over 60 sessions, re-checked at each month-end and on the latest day (ETFs and fund units excluded). " +
        "Prices are chained from NSE's adjusted previous close, so splits and bonuses don't look like moves. Computed on the phone from NSE's daily files; nothing is fetched."
    private const val HISTORY = 1300
    private val DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
    private val SHORT_DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)

    fun day(d: LocalDate): String = d.format(DAY)
    fun shortDay(d: LocalDate): String = d.format(SHORT_DAY)
    fun whole(v: Double): String = Fmt.amount(v)
    fun signed(v: Double): String = (if (v > 0) "+" else if (v < 0) "−" else "") + Fmt.amount(abs(v))
    fun fixed(v: Double, digits: Int = 1): String = String.format(Locale.US, "%.${digits}f", v)
    fun share(v: Double, digits: Int = 0): String = fixed(v, digits) + "%"
    /** Green at 60% and above, red at 40% and below — the cut-offs /regime uses for the 200-day share. */
    fun level(v: Double) = if (v >= 60) "up" else if (v <= 40) "down" else "warn"

    class Ctx(val p: Panel) {
        val u = BreadthMath.Universe(p)
        val last = p.days - 1
        val date: LocalDate get() = p.dates[last]
        val stocks get() = u.at(last).size
    }
    suspend fun ctx(f: Fetch): Ctx? = f.market(HISTORY)?.takeIf { it.days >= 30 }?.let { Ctx(it) }
    fun need() = Card.error(NEED, "/data 1y", "/data 3y")
    fun short(what: String, c: Ctx) = Card.error("$what; your phone has ${c.p.days} trading days. A longer download fixes that.", "/data 3y", "/regime")

    /** The stretch of days a chart shows: "/adline 6m" → from the close 126 sessions ago, or everything the indicator has if that is less. */
    class Window(val from: Int, val label: String, val short: String)
    fun window(arg: String, c: Ctx, valid: Int): Window {
        val (n, label, short) = when (arg.trim().lowercase().substringBefore(' ')) {
            "1m" -> Triple(21, "1 month", "1M"); "3m" -> Triple(63, "3 months", "3M"); "6m" -> Triple(126, "6 months", "6M")
            "2y" -> Triple(504, "2 years", "2Y"); "all", "max", "3y" -> Triple(c.p.days, "all history", "all")
            else -> Triple(BreadthMath.YEAR, "1 year", "1Y")
        }
        val from = c.last - n
        return if (from >= valid) Window(from, label, short) else Window(valid, "since ${day(c.p.dates[valid])}", "since ${shortDay(c.p.dates[valid])}")
    }

    fun dates(p: Panel, from: Int, to: Int): List<String> = (from..to).map { p.dates[it].toString() }
    /** A stretch of a daily series for a chart: rounded, with missing days as null. */
    fun series(x: DoubleArray, from: Int, to: Int, digits: Int = 2): List<Double?> {
        val k = Math.pow(10.0, digits.toDouble())
        return (from..to).map { d -> x[d].takeIf { !it.isNaN() }?.let { Math.round(it * k) / k } }
    }

    /** An NSE index's close on each panel day (the last close at or before it); NaN before its history starts. */
    suspend fun index(f: Fetch, p: Panel, name: String = NIFTY): DoubleArray {
        val h = f.indexHistory(listOf(name))[name].orEmpty().sortedBy { it.date }
        val out = DoubleArray(p.days) { Double.NaN }; var i = 0; var cur = Double.NaN
        for (d in 0 until p.days) { while (i < h.size && !h[i].date.isAfter(p.dates[d])) { cur = h[i].close; i++ }; out[d] = cur }
        return out
    }
    fun change(x: DoubleArray, from: Int, to: Int): Double? = if (from < 0 || x[from].isNaN() || x[to].isNaN() || x[from] <= 0) null else (x[to] / x[from] - 1) * 100
    fun pct(v: Double?, digits: Int = 1) = v?.let { N.pct(it, digits) } ?: "—"
}

/** /adline — the cumulative advance-decline line against the Nifty 50 and the average stock. */
internal object BreadthAdLine : Feature {
    override val id = "adline"
    override val usage = "/adline 1y"
    override val help = "Advance-decline line vs the Nifty 50 and the average stock: is the index move broad or narrow"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "Each day: liquid stocks that closed up minus those that closed down. The A-D line is the running total from the start of your history, so its direction and its highs matter, not its level. " +
        "It is shown with its own 50-day average, NSE's official Nifty 50 close, and the average stock (the equal-weight daily return of the same stocks, compounded). " +
        "Reads per period: Nifty 50 up with more advances than declines = broad rise; up with more declines = narrow rise; down with more declines = broad fall; down with more advances = narrow fall. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\b(a[-/ ]?d|cumulative breadth) line\b"""))
    override val visuals = listOf(
        Visual("sparkgrid", "Nifty 50, average stock and A-D line", Family.BREADTH,
            whenToUse = "See whether the index, the average stock and the advance-decline line are moving together", decision = "Whether an index move is broad or carried by a few names",
            keywords = listOf("advance", "decline", "breadth", "divergence", "internals", "narrow")),
        Visual("areaband", "A-D line against its 50-day average", Family.BREADTH,
            whenToUse = "Spot the stretches when market breadth was improving or deteriorating", decision = "Whether breadth is trending up or down right now",
            keywords = listOf("advance", "decline", "line", "breadth", "trend")),
        Visual("block:table", "Index change vs net advances by period", Family.BREADTH,
            whenToUse = "Compare the Nifty 50's change with net advances over 1 month to 1 year", decision = "Which periods were broad and which were narrow"),
    )

    private fun read(index: Double?, net: Double): Pair<String, String> = when {
        index == null -> (if (net >= 0) "More advances" else "More declines") to N.tone(net)
        index >= 0 && net >= 0 -> "Broad rise" to "up"
        index >= 0 -> "Narrow rise" to "warn"
        net < 0 -> "Broad fall" to "down"
        else -> "Narrow fall" to "blue"
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val u = c.u; val last = c.last
        if (last - u.first < 70) return BreadthKit.short("The A-D line and its 50-day average need about four months of history", c)
        val day = BreadthMath.daily(u)
        val line = DoubleArray(p.days) { Double.NaN }; val stock = DoubleArray(p.days) { Double.NaN }
        var total = 0.0; var level = 100.0
        for (d in u.first..last) {
            total += day.adv[d] - day.dec[d]; line[d] = total
            if (!day.mean[d].isNaN()) level *= 1 + day.mean[d]
            stock[d] = level
        }
        val avg = BreadthMath.sma(line, u.first, 50)
        val nifty = BreadthKit.index(f, p)
        val w = BreadthKit.window(arg, c, u.first + 49)

        data class Period(val label: String, val index: Double?, val stock: Double?, val net: Double) { val read = read(index, net) }
        val periods = listOf(21 to "1 month", 63 to "3 months", 126 to "6 months", BreadthMath.YEAR to "1 year").filter { last - it.first >= u.first }.map { (n, label) ->
            Period(label, BreadthKit.change(nifty, last - n, last), BreadthKit.change(stock, last - n, last), line[last] - line[last - n])
        }
        val now = periods.first()
        val t = BreadthKit.dates(p, w.from, last)
        val panels = listOfNotNull(
            BreadthKit.change(nifty, w.from, last)?.let { mapOf("label" to BreadthKit.NIFTY, "t" to t, "v" to BreadthKit.series(nifty, w.from, last), "digits" to 0, "change" to it, "changeLabel" to w.short) },
            BreadthKit.change(stock, w.from, last)?.let { ch ->
                val base = stock[w.from]
                mapOf("label" to "Average stock (start = 100)", "t" to t, "v" to (w.from..last).map { Math.round(stock[it] / base * 1000) / 10.0 }, "digits" to 1, "change" to ch, "changeLabel" to w.short)
            },
            (line[last] - line[w.from]).let { net -> mapOf("label" to "A-D line", "t" to t, "v" to BreadthKit.series(line, w.from, last, 0), "digits" to 0, "change" to net, "changeText" to BreadthKit.signed(net), "changeLabel" to w.short) },
        )
        val card = Card("Advance-decline line · ${BreadthKit.whole(c.stocks.toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", if (now.net >= 0) "green" else "saffron")
            .headline("${now.read.first}: net advances ${BreadthKit.signed(now.net)} in a month",
                (now.index?.let { "Nifty 50 ${N.pct(it)} over the same month · " } ?: "") + "today ${day.adv[last]} up, ${day.dec[last]} down, ${day.flat[last]} unchanged", now.read.second)
            .viz("sparkgrid", 300, mapOf("cols" to 1, "yLabel" to "Level · low and high per panel", "xLabel" to "Date", "items" to panels),
                "Three views of the same ${w.label}: the Nifty 50 (weighted by size), the average liquid stock (equal weight) and the A-D line (running total of advances minus declines). When the index rises and the other two do not, few stocks are doing the lifting.")
            .viz("areaband", 230, mapOf("t" to t, "a" to BreadthKit.series(line, w.from, last, 0), "b" to BreadthKit.series(avg, w.from, last, 0), "aName" to "A-D line", "bName" to "50-day average",
                "digits" to 0, "yLabel" to "Net advances, running total", "xLabel" to "Date"),
                "The A-D line and its own 50-day average. Green where the line is above the average (more stocks joining the rise), red where it is below.")
            .table("Index vs breadth", listOf("Period", "Nifty 50", "Avg stock", "Net adv.", "Read"), periods.map {
                Card.TableRow(listOf(it.label, BreadthKit.pct(it.index), BreadthKit.pct(it.stock), BreadthKit.signed(it.net), it.read.first),
                    listOf("", N.tone(it.index ?: 0.0), N.tone(it.stock ?: 0.0), N.tone(it.net), it.read.second))
            })
            .note("Net advances = stocks that closed up minus stocks that closed down, added up day by day. A reading of the data, not a recommendation.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills("/hilo", "/above200", "/mcclellan", "/participation", "/regime")
            .json("A-D line to ${BreadthKit.day(c.date)} (${c.stocks} liquid stocks): " + periods.joinToString("; ") {
                "${it.label}: " + (it.index?.let { v -> "Nifty 50 ${N.pct(v)}, " } ?: "") + "average stock ${BreadthKit.pct(it.stock)}, net advances ${BreadthKit.signed(it.net)} (${it.read.first.lowercase()})"
            } + ". Today ${day.adv[last]} advanced and ${day.dec[last]} declined. Source: NSE daily data on this phone.")
    }
}

/** /hilo — new 52-week closing highs against new lows, day by day, and who is at the extremes today. */
internal object BreadthHiLo : Feature {
    override val id = "hilo"
    override val usage = "/hilo 1y"
    override val help = "New 52-week highs vs new lows each day, the High-Low Index, and the stocks at the extremes"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "A new high (low) is a liquid stock whose adjusted close is the highest (lowest) of the last 252 sessions and today — closing prices, not intraday, so the counts differ a little from NSE's live list. " +
        "High-Low Index = 10-day average of new highs ÷ (new highs + new lows) × 100: above 70 new highs dominate, below 30 new lows dominate. Stocks that traded on fewer than half of those sessions are left out. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\bhigh[- ]low (index|line)\b|\bnew highs (vs|versus|minus|and) new lows\b"""))
    override val visuals = listOf(
        Visual("areaband", "New 52-week highs vs new lows", Family.BREADTH,
            whenToUse = "See day by day whether more stocks are breaking out to new highs or down to new lows", decision = "Whether leadership is expanding or the damage is spreading",
            keywords = listOf("highs", "lows", "52-week", "breakout", "leadership", "breadth")),
        Visual("oscillator", "High-Low Index (10-day)", Family.BREADTH,
            whenToUse = "Read new highs as a share of all new extremes, smoothed, against the 30 and 70 lines", decision = "Whether new highs or new lows dominate the tape",
            keywords = listOf("high-low", "index", "highs", "lows", "record")),
        Visual("block:table", "Stocks at or nearest their 52-week extremes", Family.BREADTH,
            whenToUse = "Name the stocks at a 52-week closing high or low today, or the closest to one", decision = "Which stock's range to open next"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val last = c.last
        val first = maxOf(BreadthMath.YEAR, c.u.first)
        if (last < first + 20) return BreadthKit.short("New 52-week highs and lows need more than a year of history", c)
        val hl = BreadthMath.hiLo(c.u)
        val highPct = DoubleArray(p.days) { Double.NaN }
        for (d in first..last) { val both = hl.highs[d] + hl.lows[d]; if (both > 0) highPct[d] = hl.highs[d] * 100.0 / both }
        val index = BreadthMath.sma(highPct, first, 10)
        val highs5 = BreadthMath.sma(DoubleArray(p.days) { hl.highs[it].toDouble() }, first, 5)
        val lows5 = BreadthMath.sma(DoubleArray(p.days) { hl.lows[it].toDouble() }, first, 5)
        val w = BreadthKit.window(arg, c, first + 9)
        val h = hl.highs[last]; val l = hl.lows[last]; val t = BreadthKit.dates(p, w.from, last)

        data class Spot(val symbol: String, val fromHigh: Double, val fromLow: Double, val move: Double, val value: Double)
        val spots = c.u.at(last).mapNotNull { s ->
            val px = p.adj[s][last]; val (hi, lo) = BreadthMath.range52(p, s, last) ?: return@mapNotNull null
            if (px.isNaN()) null else Spot(p.symbols[s], (px / hi - 1.0) * 100, (px / lo - 1.0) * 100, p.ret[s][last] * 100.0, p.value[s][last] / 1e7)
        }
        fun row(s: Spot, high: Boolean): Card.TableRow {
            val gap = if (high) s.fromHigh else s.fromLow
            val where = if (gap == 0.0) (if (high) "New high" else "New low") else BreadthKit.fixed(abs(gap)) + (if (high) "% below high" else "% above low")
            return Card.TableRow(listOf(s.symbol, where, N.pct(s.move), "₹${BreadthKit.whole(s.value)} Cr"), listOf("", if (high) "up" else "down", N.tone(s.move), ""), action = "/wk52 ${s.symbol}")
        }
        val top = spots.sortedWith(compareByDescending<Spot> { it.fromHigh }.thenByDescending { it.value }).take(5)
        val bottom = spots.sortedWith(compareBy<Spot> { it.fromLow }.thenByDescending { it.value }).take(5)
        val net = h - l
        val card = Card("52-week highs and lows · ${BreadthKit.whole(hl.total[last].toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", if (net >= 0) "green" else "red")
            .headline("$h new 52-week highs · $l new lows",
                "Net ${BreadthKit.signed(net.toDouble())} on closing prices" + (index[last].takeIf { !it.isNaN() }?.let { " · High-Low Index ${BreadthKit.fixed(it, 0)} (10-day)" } ?: ""), N.tone(net.toDouble()))
            .viz("areaband", 230, mapOf("t" to t, "a" to BreadthKit.series(highs5, w.from, last, 1), "b" to BreadthKit.series(lows5, w.from, last, 1), "aName" to "New highs", "bName" to "New lows",
                "aColor" to "green", "bColor" to "red", "digits" to 1, "min" to 0, "yLabel" to "Stocks a day, 5-day average", "xLabel" to "Date"),
                "Liquid stocks closing at a new 52-week high (green line) or low (red line), averaged over 5 sessions, across ${w.label}. The fill is green when highs outnumber lows and red when lows lead.")
            .viz("oscillator", 210, mapOf("t" to t, "line" to BreadthKit.series(index, w.from, last, 1), "name" to "High-Low Index", "color" to "blue", "min" to 0, "max" to 100, "digits" to 0,
                "yLabel" to "Index (0–100)", "xLabel" to "Date",
                "zones" to listOf(mapOf("from" to 70, "to" to 100, "color" to "green", "label" to "Highs dominate"), mapOf("from" to 0, "to" to 30, "color" to "red", "label" to "Lows dominate")),
                "thresholds" to listOf(mapOf("value" to 50))),
                "10-day average of new highs as a share of new highs plus new lows; the dashed line is 50, an even split. Above 70 the new highs dominate; below 30 the new lows do.")
            .table("At or nearest a 52-week closing extreme", listOf("Stock", "Where", "Day", "Traded"), top.map { row(it, true) } + bottom.map { row(it, false) })
            .note("Closing prices from your NSE history, adjusted for splits and bonuses. A stock at a new high or low is a fact about its past year, not a forecast.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills("/adline", "/above200", "/breadthmap", "/highs", "/screen highs")
            .json("${BreadthKit.day(c.date)}: $h of ${hl.total[last]} liquid stocks closed at a new 52-week high and $l at a new low (net ${BreadthKit.signed(net.toDouble())})" +
                (index[last].takeIf { !it.isNaN() }?.let { "; the 10-day High-Low Index is ${BreadthKit.fixed(it, 0)}" } ?: "") +
                ". Nearest the highs: ${top.take(3).joinToString(", ") { it.symbol }}; nearest the lows: ${bottom.take(3).joinToString(", ") { it.symbol }}. Source: NSE daily data on this phone.")
    }
}

/** /above200 — the share of stocks above their 50- and 200-day averages through time, the ladder of averages, and how stretched stocks are. */
internal object BreadthAbove : Feature {
    override val id = "above200"
    override val usage = "/above200 1y"
    override val help = "Share of stocks above their 50- and 200-day averages through time, and how stretched they are"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "For each day, the percent of liquid stocks whose adjusted close is above their own 20-, 50-, 100- or 200-day simple average (a stock needs prices on at least 80% of those days). " +
        "Labels follow /regime: Broad uptrend (≥60% above the 200-day and ≥55% above the 50-day), Broad downtrend (≤40% and ≤45%), Recovering or Weakening when the 50-day share leads or lags the 200-day share by 10 points. " +
        "The histogram groups today's stocks by how far their close is from their 200-day average, in 5-point steps. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\b(stocks|share|percent(age)?) (of stocks )?above (their |the )?(50|200)[- ]?(day|dma)\b"""))
    override val visuals = listOf(
        Visual("areaband", "Stocks above their 50- and 200-day averages", Family.BREADTH,
            whenToUse = "Track how much of the market is in an uptrend, and whether the short-term share leads or lags", decision = "Whether participation is recovering, weakening or broadly healthy",
            keywords = listOf("200-day", "50-day", "average", "dma", "participation", "trend")),
        Visual("thermo", "Ladder of averages: 20, 50, 100 and 200-day", Family.BREADTH,
            whenToUse = "Compare short- and long-term participation at a glance, with where each stood a month ago", decision = "Whether strength is building from the short end or fading",
            keywords = listOf("ladder", "moving", "average", "participation", "month")),
        Visual("histogram", "How far stocks are from their 200-day average", Family.BREADTH,
            whenToUse = "See whether stocks sit just above their long-term average or far from it", decision = "Whether the market is stretched or barely holding its trend",
            keywords = listOf("distance", "200-day", "stretched", "distribution")),
        Visual("block:table", "Then and now: participation and regime", Family.BREADTH,
            whenToUse = "Compare today's share above the 50- and 200-day averages with a week to a year ago", decision = "Whether the regime has changed and when"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val u = c.u; val last = c.last
        val first = maxOf(u.first, 199)
        if (last < first + 21) return BreadthKit.short("The 200-day share needs about ten months of history", c)
        val a50 = BreadthMath.aboveAvg(u, 50, first); val a200 = BreadthMath.aboveAvg(u, 200, first)
        val w = BreadthKit.window(arg, c, first)
        val t = BreadthKit.dates(p, w.from, last)
        val ago = last - 21
        val ladder = listOf(20, 50, 100, 200).map { n ->
            val x = when (n) { 50 -> a50; 200 -> a200; else -> BreadthMath.aboveAvg(u, n, ago) }
            Triple(n, x[last], x[ago])
        }
        val gaps = u.at(last).mapNotNull { s -> val px = p.adj[s][last]; val m = com.quantonedge.app.ai.data.Market.sma(p, s, last, 200); if (px.isNaN() || m == null || m <= 0) null else (px / m - 1) * 100 }
            .toDoubleArray().also { it.sort() }
        if (gaps.isEmpty()) return BreadthKit.short("No stock has a 200-day average yet", c)
        val median = BreadthMath.quantile(gaps, 0.5)
        val step = 5.0
        val lo = floor(BreadthMath.quantile(gaps, 0.01) / step) * step; val hi = maxOf(lo + step, ceil(BreadthMath.quantile(gaps, 0.99) / step) * step)
        val counts = BreadthMath.bins(gaps, lo, hi, step)
        val beyond = gaps.size - counts.sum()
        val label = BreadthMath.regime(a50[last], a200[last])
        val then = listOf(0 to "Today", 5 to "1 week ago", 21 to "1 month ago", 63 to "3 months ago", 126 to "6 months ago", BreadthMath.YEAR to "1 year ago").filter { last - it.first >= first }
        val card = Card("Stocks above their averages · ${BreadthKit.whole(c.stocks.toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", if (a200[last] >= 50) "green" else "saffron")
            .headline("${BreadthKit.share(a200[last])} above their 200-day average", "${BreadthKit.share(a50[last])} above the 50-day · $label · a month ago ${BreadthKit.share(a200[ago])} and ${BreadthKit.share(a50[ago])}",
                BreadthKit.level(a200[last]).let { if (it == "warn") "" else it })
            .viz("areaband", 230, mapOf("t" to t, "a" to BreadthKit.series(a50, w.from, last, 1), "b" to BreadthKit.series(a200, w.from, last, 1), "aName" to "Above 50-day", "bName" to "Above 200-day",
                "unit" to "%", "digits" to 0, "min" to 0, "max" to 100, "thresholds" to listOf(mapOf("value" to 50)), "yLabel" to "Share of stocks", "xLabel" to "Date"),
                "Percent of liquid stocks above their 50-day (blue) and 200-day (saffron) averages over ${w.label}; the dashed line is half. Green fill: the 50-day share leads, so participation is recovering; red: it lags, so it is weakening.")
            .viz("thermo", 190, mapOf("max" to 100, "unit" to "%", "mid" to 50, "valueLabel" to "Above the average today", "markLabel" to "A month ago",
                "items" to ladder.map { (n, now, before) -> mapOf("label" to "$n-day", "value" to Math.round(now * 10) / 10.0, "mark" to Math.round(before * 10) / 10.0, "tone" to BreadthKit.level(now),
                    "note" to "a month ago ${BreadthKit.share(before)}") }),
                "Share of stocks above each average, shortest to longest. The tick is the reading 21 sessions ago: a column above its tick has gained participation in the month.")
            .viz("histogram", 210, mapOf("xLabel" to "Close vs 200-day average", "yLabel" to "Stocks", "xUnit" to "%",
                "bins" to counts.mapIndexed { i, n -> mapOf("x0" to lo + i * step, "x1" to lo + (i + 1) * step, "count" to n) },
                "markers" to listOf(mapOf("x" to 0, "label" to "Average", "color" to "muted"), mapOf("x" to Math.round(median * 10) / 10.0, "label" to "Median ${N.pct(median)}", "color" to "saffron"))),
                "Stocks grouped by how far today's close is from their 200-day average. Left of the grey line is below the average." + (if (beyond > 0) " $beyond stocks lie beyond the axis." else ""))
            .table("Then and now", listOf("When", "> 50-day", "> 200-day", "Regime"), then.map { (n, name) ->
                val d = last - n; val r = BreadthMath.regime(a50[d], a200[d])
                Card.TableRow(listOf(name, BreadthKit.share(a50[d]), BreadthKit.share(a200[d]), r), listOf("", BreadthKit.level(a50[d]), BreadthKit.level(a200[d]), if (r.endsWith("uptrend") || r == "Recovering") "up" else if (r == "Mixed") "" else "down"), highlight = n == 0)
            })
            .note("A stock above its 200-day average is in a long-term uptrend by the simplest definition; the share of such stocks says how wide the trend is. Not a recommendation.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString()).put("regime", label)
            .pills("/thrust", "/breadthmap", "/hilo", "/regime", "/screen trend")
            .json("${BreadthKit.day(c.date)}: ${BreadthKit.share(a200[last])} of ${c.stocks} liquid stocks are above their 200-day average and ${BreadthKit.share(a50[last])} above their 50-day (${label.lowercase()}); " +
                "a month ago ${BreadthKit.share(a200[ago])} and ${BreadthKit.share(a50[ago])}. The median stock is ${N.pct(median)} from its 200-day average. Source: NSE daily data on this phone.")
    }
}

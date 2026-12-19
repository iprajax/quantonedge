package com.quantonedge.app.ai.term.packs

import com.google.gson.JsonObject
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.a
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Pulse
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.DeliveryMicroData as D
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

/** /delivtrend [SYMBOL] — delivery % session by session, for one stock against the market's spread, or for the market itself. */
object DeliveryMicroTrendFeature : Feature {
    private const val SESSIONS = 10
    override val id = "delivtrend"
    override val usage = "/delivtrend [SYMBOL]"
    override val help = "Delivery % over the last 10 sessions: one stock against the market's spread, or the market itself"
    override val group = Group.STOCK
    override val method = "NSE's full bhavcopy with delivery for each of the last $SESSIONS weekdays (one file per session; a holiday has none, so fewer may show). " +
        "The spread is the delivery % of main-board stocks with at least ₹10 crore traded that day. Without a symbol: rupees delivered ÷ rupees traded across main-board stocks."
    override val triggers = listOf(Regex("""(?i)\bdelivery (trend|history)\b"""))
    override val visuals = listOf(
        Visual("yearbars", "Delivery % session by session", Family.MICRO,
            whenToUse = "See whether a stock's delivery share has been rising or falling over the last two weeks",
            decision = "Whether interest in holding the stock is building", arg = "INFY", keywords = listOf("delivery trend", "delivery history", "sessions", "accumulation")),
        Visual("boxplot", "A stock's delivery % inside the market's spread", Family.MICRO,
            whenToUse = "Judge each session's delivery % against what liquid stocks did that same day",
            decision = "Whether the stock's delivery is unusual or just the market's", arg = "INFY", keywords = listOf("delivery vs market", "spread", "relative delivery")),
        Visual("sparkgrid", "Price, turnover, trades and ticket by session", Family.MICRO,
            whenToUse = "Read the stock's price, traded value, number of trades and average ticket beside its delivery trend",
            decision = "What kind of trading came with the delivery change", arg = "INFY", keywords = listOf("turnover trend", "trades", "ticket trend")),
        Visual("block:table", "Session-by-session delivery record", Family.MICRO,
            whenToUse = "Read each session's close, move, delivery % and rupees delivered for a stock",
            decision = "Which sessions saw the heaviest delivery", arg = "INFY"),
    )

    private fun spreads(days: List<D.Day>, company: (String) -> Boolean) = days.associate { day ->
        day.date to D.five(D.mainBoard(day, company).filter { it.turnoverCr >= D.LIQUID_CR }.mapNotNull { it.delivPct })
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val days = D.recent(f, SESSIONS)
        if (days.size < 3) return Card.error("Fewer than three of NSE's daily delivery files could be loaded. Check the web switch and try again in a minute.")
        val company = D.companyTest(f)
        val q = arg.trim().removePrefix("@")
        return if (q.isEmpty()) market(days, company) else stock(f.resolve(q) ?: q.uppercase(), days, company)
    }

    private fun stock(sym: String, days: List<D.Day>, company: (String) -> Boolean): String {
        val mine = days.mapNotNull { day -> day.rows.firstOrNull { it.symbol == sym && it.series == "EQ" && it.delivPct != null }?.let { day.date to it } }
        if (mine.size < 3) return Card.error("$sym has delivery data for fewer than three of the last ${days.size} sessions in NSE's EQ series. " +
            "Trade-for-trade and SME shares settle wholly by delivery, so NSE prints no delivery % for them.", "/delivtrend")
        val spread = spreads(days, company)
        val pcts = mine.map { it.second.delivPct ?: 0.0 }
        val (lastDay, last) = mine.last()
        val avg = pcts.average(); val move = (mine.fold(1.0) { a, (_, r) -> if (r.prev > 0) a * r.close / r.prev else a } - 1) * 100
        val heaviest = mine.maxByOrNull { it.second.deliveredCr ?: 0.0 }!!
        val iso = mine.map { it.first.toString() }
        val span = D.span(mine.map { it.first })
        val c = Card("$sym · delivery trend · $span")
            .headline("${D.pc(last.delivPct ?: 0.0)} delivered on ${D.label(lastDay)}",
                "${mine.size}-session average ${D.pc(avg)} · range ${D.pc(pcts.min())} to ${D.pc(pcts.max())}" + (spread[lastDay]?.let { " · median liquid stock ${D.pc(it.med)}" } ?: "") + " · price ${N.pct(move)} over the window")
            .viz("yearbars", 200, mapOf("unit" to "%", "yLabel" to "Delivery (% of traded shares)", "xLabel" to "Session · $span", "avg" to D.round(avg), "avgLabel" to "${mine.size}-session average",
                "items" to mine.map { (d, r) -> mapOf("label" to d.dayOfMonth.toString(), "value" to r.delivPct) }),
                "Bars: the share of $sym's traded volume marked for delivery each session, labelled by day of the month. Dashed line: the average of these sessions. Tap a bar.")
        val boxes = mine.mapNotNull { (d, r) -> spread[d]?.let { D.box(d.dayOfMonth.toString(), it, r.delivPct) } }
        if (boxes.isNotEmpty()) c.viz("boxplot", 230, mapOf(
            "yLabel" to "Delivery (% of traded shares)", "xLabel" to "Session · $span", "unit" to "%", "digits" to 1, "box" to "Middle half of liquid stocks", "whisker" to D.WHISKER,
            "markLabel" to sym, "connect" to true, "groups" to boxes,
        ), "Each box is that session's spread of delivery % across stocks with ₹10 Cr+ traded; the dot is $sym. A dot above the box means far more of it was delivered than usual for the market. Tap a session.")
        return c.viz("sparkgrid", 200, mapOf("cols" to 2, "yLabel" to "By session · low and high per panel", "xLabel" to "Session", "items" to listOf(
                mapOf("label" to "Close", "t" to iso, "v" to mine.map { it.second.close }, "prefix" to "₹", "digits" to 2, "change" to D.round(move), "changeLabel" to "window"),
                mapOf("label" to "Traded value (₹ Cr)", "t" to iso, "v" to mine.map { D.round(it.second.turnoverCr) }, "digits" to 0, "color" to "blue"),
                mapOf("label" to "Trades", "t" to iso, "v" to mine.map { it.second.trades }, "digits" to 0, "color" to "violet"),
                mapOf("label" to "Average trade (₹)", "t" to iso, "v" to mine.map { D.round(it.second.ticket ?: 0.0, 0) }, "digits" to 0, "color" to "saffron"),
            )), "Four small trends for the same sessions: closing price, rupees traded, number of trades and average rupees per trade. Tap a panel to read a session.")
            .table("Sessions, newest first", listOf("Session", "Close", "Move", "Deliv %", "Delivered"), mine.reversed().map { (d, r) ->
                Card.TableRow(listOf(D.label(d), "₹" + N.num(r.close), N.pct(r.change, 2), D.pc(r.delivPct ?: 0.0), D.cr(r.deliveredCr ?: 0.0)),
                    listOf("", "", N.tone(r.change), if ((r.delivPct ?: 0.0) >= avg) "blue" else "", ""), highlight = d == heaviest.first)
            })
            .note("Rising delivery % alongside a rising price is often read as accumulation, and alongside a falling price as distribution. The highlighted row had the most rupees delivered.")
            .sources(D.SOURCE).pills("/liquidity $sym", "/delivery $sym", "/tradesize $sym", "/delivscatter", "/why $sym")
            .put("symbol", sym).put("delivery_pct", last.delivPct).put("avg_delivery_pct", D.round(avg))
            .json("$sym delivery over ${mine.size} sessions ($span): ${D.pc(last.delivPct ?: 0.0)} on ${D.label(lastDay)}, average ${D.pc(avg)}, range ${D.pc(pcts.min())} to ${D.pc(pcts.max())}; " +
                "price ${N.pct(move)} over the window. Most rupees delivered on ${D.label(heaviest.first)}: ${D.cr(heaviest.second.deliveredCr ?: 0.0)}. Source: NSE Archives.")
    }

    private fun market(days: List<D.Day>, company: (String) -> Boolean): String {
        class Total(val date: LocalDate, val turnover: Double, val delivered: Double, val share: Double)
        val totals = days.map { day -> D.mainBoard(day, company).let { rows -> Total(day.date, rows.sumOf { it.turnoverCr }, rows.sumOf { it.deliveredCr ?: 0.0 }, D.deliveredShare(rows)) } }.filter { it.turnover > 0 }
        if (totals.size < 3) return Card.error("NSE's delivery files for the last sessions list too few main-board stocks to total.")
        val spread = spreads(days, company)
        val last = totals.last(); val avg = totals.map { it.share }.average()
        val span = D.span(totals.map { it.date })
        val c = Card("NSE stocks · delivery trend · $span")
            .headline("${D.pc(last.share)} of turnover delivered on ${D.label(last.date)}",
                "${totals.size}-session average ${D.pc(avg)} · range ${D.pc(totals.minOf { it.share })} to ${D.pc(totals.maxOf { it.share })} · ${D.cr(last.delivered)} of ${D.cr(last.turnover)} that day")
            .viz("yearbars", 200, mapOf("unit" to "%", "yLabel" to "Rupees delivered ÷ rupees traded (%)", "xLabel" to "Session · $span", "avg" to D.round(avg), "avgLabel" to "${totals.size}-session average",
                "items" to totals.map { mapOf("label" to it.date.dayOfMonth.toString(), "value" to D.round(it.share)) }),
                "Bars: the share of all main-board stock turnover taken to delivery each session, labelled by day of the month. Dashed line: the average of these sessions. Tap a bar.")
        val boxes = totals.mapNotNull { t -> spread[t.date]?.let { D.box(t.date.dayOfMonth.toString(), it) } }
        if (boxes.isNotEmpty()) c.viz("boxplot", 220, mapOf(
            "yLabel" to "Delivery (% of traded shares)", "xLabel" to "Session · $span", "unit" to "%", "digits" to 1, "box" to "Middle half of liquid stocks", "whisker" to D.WHISKER, "groups" to boxes,
        ), "Each box is one session's spread of delivery % across stocks with ₹10 Cr+ traded. Boxes drifting up mean delivery rose broadly, not just in a few heavyweights. Tap a session.")
        return c.table("Sessions, newest first", listOf("Session", "Traded", "Delivered", "Share"), totals.reversed().map {
                Card.TableRow(listOf(D.label(it.date), D.cr(it.turnover), D.cr(it.delivered), D.pc(it.share)), listOf("", "", "", if (it.share >= avg) "blue" else ""))
            })
            .sources(D.SOURCE).pills("/delivmap", "/delivscatter", "/turnovertop", "/breadth", "/fiidii")
            .put("delivery_share_pct", D.round(last.share)).put("avg_delivery_share_pct", D.round(avg))
            .json("NSE main-board stocks, ${totals.size} sessions ($span): ${D.pc(last.share)} of turnover was taken to delivery on ${D.label(last.date)} " +
                "(${D.cr(last.delivered)} of ${D.cr(last.turnover)}); average ${D.pc(avg)}, range ${D.pc(totals.minOf { it.share })} to ${D.pc(totals.maxOf { it.share })}. Source: NSE Archives.")
    }
}

/** /liquidity SYMBOL — a stock's traded value over the last year from the phone's own history, and where the latest session sits in it. */
object DeliveryMicroLiquidityFeature : Feature {
    override val id = "liquidity"
    override val usage = "/liquidity INFY"
    override val help = "A stock's traded value over the last year, where the latest session ranks in it, and its month-by-month spread"
    override val group = Group.STOCK
    override val needsWeb = false
    override val requires = "market"
    override val method = "The NSE history on your phone (daily rupees and shares traded from NSE's bhavcopy), last 250 traded sessions. Percentile = share of those sessions with " +
        "traded value below the latest. Rank = by average traded value over the last 20 sessions among the stocks in that history. No network."
    override val triggers = listOf(Regex("""(?i)\b(traded value|liquidity) (history|percentile|trend|rank)\b"""), Regex("""(?i)\bhow liquid is @?(?<sym>[A-Za-z][A-Za-z0-9&\-]{1,14})\b"""))
    override val visuals = listOf(
        Visual("balance", "Traded value over the last year", Family.MICRO,
            whenToUse = "See whether a stock's daily traded value is building up or drying out, against its one-year median",
            decision = "Whether the stock is liquid enough for your size right now", arg = "INFY", keywords = listOf("liquidity", "traded value", "turnover history", "volume trend")),
        Visual("boxplot", "Daily traded value month by month", Family.MICRO,
            whenToUse = "Compare a typical session's traded value across the last twelve months, ignoring one-day spikes",
            decision = "Whether liquidity has shifted to a new level", arg = "INFY", keywords = listOf("monthly liquidity", "spread", "turnover by month")),
        Visual("block:table", "Average traded value over 5, 20, 60 and 250 sessions", Family.MICRO,
            whenToUse = "Read a stock's average rupees and shares traded over short and long windows",
            decision = "What a normal day's trading in the stock looks like", arg = "INFY"),
    )

    private val MONTH = DateTimeFormatter.ofPattern("MMM", Locale.ENGLISH)
    private class Session(val date: LocalDate, val value: Double, val shares: Double)

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.trim().removePrefix("@")
        if (q.isEmpty()) return Card.error("Which stock? Try /liquidity INFY.", "/liquidity INFY")
        val p = f.market(270) ?: return Card.error("Liquidity history comes from the NSE history on your phone. Type /data 1y to download it.", "/data 1y")
        val sym = q.uppercase().takeIf { p.of(it) != null } ?: f.resolve(q)?.takeIf { p.of(it) != null }
            ?: return Card.error("${q.uppercase()} is not in the NSE history on your phone. Check the symbol, or type /data update to refresh the history.", "/data update")
        val s = p.of(sym)!!
        val all = p.dates.indices.mapNotNull { d -> p.value[s][d].takeIf { !it.isNaN() && it > 0 }?.let { Session(p.dates[d], it.toDouble(), p.volume[s][d].toDouble()) } }
        if (all.size < 60) return Card.error("$sym has fewer than 60 traded sessions in the history on your phone — too few to judge its liquidity.", "/data 1y")
        val window = all.takeLast(250); val last = window.last(); val offset = all.size - window.size
        val sorted = window.map { it.value }.sorted()
        val median = D.quantile(sorted, 0.5)
        val percentile = window.count { it.value < last.value } * 100.0 / window.size
        fun avg(n: Int) = window.takeLast(n).map { it.value }.average()
        fun shares(n: Int) = window.takeLast(n).map { it.shares }.average()
        val year = avg(window.size)
        val smooth = window.indices.mapNotNull { i -> (offset + i).takeIf { it >= 19 }?.let { j -> window[i].date to all.subList(j - 19, j + 1).map { it.value }.average() } }
        // rank by average traded value over the last 20 sessions of the history (a day without a trade counts as zero)
        val from = maxOf(0, p.days - 20)
        fun recent(k: Int) = (from until p.days).sumOf { d -> p.value[k][d].takeIf { !it.isNaN() }?.toDouble() ?: 0.0 }
        val mineRecent = recent(s); val traded = p.symbols.indices.map { recent(it) }.filter { it > 0 }
        val rank = traded.count { it > mineRecent } + 1
        val months = window.groupBy { YearMonth.from(it.date) }.toSortedMap().entries.toList().takeLast(12)
        val boxes = months.mapNotNull { (m, days) -> D.five(days.map { it.value })?.let { D.box(m.atDay(1).format(MONTH), it, last.value.takeIf { m == YearMonth.from(last.date) }, 0) } }
        val stale = last.date != p.dates.last()
        val (scale, unit) = if (median >= 1e7) 1e7 to "₹ Cr" else 1e5 to "₹ lakh"
        val c = Card("$sym · liquidity · ${window.size} sessions to ${D.label(last.date)}")
            .headline("${D.rupees(last.value)} traded on ${D.label(last.date)}",
                "Busier than ${D.pc(percentile, 0)} of its last ${window.size} sessions · 20-session average ${D.rupees(avg(20))} · rank $rank of ${D.count(traded.size.toLong())} stocks on the phone" +
                    if (stale) " · no trade since" else "", "blue")
            .viz("balance", 240, mapOf("x" to "date", "unit" to "num", "yLabel" to "Traded value ($unit a day)", "xLabel" to "Date",
                "series" to listOf(
                    mapOf("name" to "Daily", "color" to "dim", "points" to window.map { listOf(it.date.toString(), D.round(it.value / scale)) }),
                    mapOf("name" to "20-session average", "color" to "blue", "points" to smooth.map { (d, v) -> listOf(d.toString(), D.round(v / scale)) }),
                ),
                "marker" to mapOf("value" to D.round(median / scale))),
                "Grey: $unit of $sym traded each day. Blue: the average of the last 20 sessions. Dashed line: the median day of these ${window.size} sessions, ${D.rupees(median)}. Drag to read a date.")
        if (boxes.isNotEmpty()) c.viz("boxplot", 230, mapOf(
            "yLabel" to "Daily traded value (₹)", "xLabel" to "Month", "unit" to "₹", "box" to "Middle half of sessions", "whisker" to D.WHISKER, "count" to "sessions",
            "markLabel" to "Latest session", "groups" to boxes,
        ), "Each box is a month of daily traded values: the middle half of its sessions, the median as the thick line. Spike days fall outside the whiskers. Tap a month.")
        val windows = listOf("Latest" to 1, "5 sessions" to 5, "20 sessions" to 20, "60 sessions" to 60, "${window.size} sessions" to window.size)
        return c.table("Average per session", listOf("Window", "Traded value", "Shares", "vs year"), windows.map { (label, n) ->
                val v = avg(n); val x = v / year
                Card.TableRow(listOf(label, D.rupees(v), Pulse.qty(shares(n)), String.format(Locale.US, "%.2f×", x)), listOf("", "", "", if (x >= 1) "blue" else "warn"))
            })
            .note("Traded value is how many rupees of the stock change hands in a day — the practical limit on how much can be bought or sold without moving the price.")
            .sources("NSE (your copy)").pills("/delivtrend $sym", "/tradesize $sym", "/quote $sym", "/turnovertop", "/volatility $sym")
            .put("symbol", sym).put("traded_value", Math.round(last.value)).put("percentile", D.round(percentile, 1)).put("rank", rank)
            .json("$sym traded ${D.rupees(last.value)} on ${D.label(last.date)}, more than on ${D.pc(percentile, 0)} of its last ${window.size} sessions; 20-session average ${D.rupees(avg(20))}, " +
                "one-year median ${D.rupees(median)}. By 20-session traded value it ranks $rank of ${D.count(traded.size.toLong())} stocks in the history on this phone. Source: NSE history on this phone.")
    }
}

/** /circuits — upper against lower circuit hitters by band size, where they sit in their 52-week range, and which stayed locked. */
object DeliveryMicroCircuitsFeature : Feature {
    override val id = "circuits"
    override val usage = "/circuits"
    override val help = "Circuit hitters by band size: upper vs lower, how far from the 52-week high, and which closed at the limit"
    override val group = Group.MARKET
    override val method = "NSE's price-band hitters feed for the latest session: stocks that touched their upper band, lower band or both, with band size, last price, day range, " +
        "52-week high and traded value. Closed at the limit = last price equal to the day's high (upper) or low (lower)."
    override val triggers = listOf(Regex("""(?i)\bcircuits? (by|per) (price )?band\b"""), Regex("""(?i)\b(closed|still) (locked )?at (the )?(upper|lower) (circuit|limit)\b"""))
    override val visuals = listOf(
        Visual("butterfly", "Upper vs lower circuit hits by band size", Family.BREADTH,
            whenToUse = "See whether today's circuit hits were mostly upper or lower, and in which band size",
            decision = "Whether the locked stocks lean bullish or bearish", keywords = listOf("upper circuit", "lower circuit", "price band", "circuit hitters", "locked")),
        Visual("strip", "Circuit hitters by distance from 52-week high", Family.MICRO,
            whenToUse = "Tell upper-circuit stocks breaking out near highs from those bouncing deep below them",
            decision = "Which circuit moves are breakouts and which are rebounds", keywords = listOf("52 week high", "breakout", "circuit", "rebound")),
        Visual("block:table", "Most-traded circuit hitters and whether they stayed locked", Family.MICRO,
            whenToUse = "Read the circuit hitters with real turnover, their band, close and whether they ended at the limit",
            decision = "Which locked stock deserves a closer look"),
    )

    private class Hit(val symbol: String, val series: String, val side: String, val ltp: Double, val change: Double, val band: Int, val high: Double, val low: Double, val belowHigh: Double?, val turnover: Double) {
        val locked get() = if (side == "Upper") ltp >= high else side == "Lower" && ltp <= low
    }
    private fun hits(root: JsonObject, key: String, side: String) = root.o(key)?.o("AllSec")?.a("data").orEmpty().mapNotNull { o ->
        Hit(o.s("symbol").ifEmpty { return@mapNotNull null }, o.s("series"), side, o.d("ltp") ?: return@mapNotNull null, o.d("pChange") ?: 0.0,
            o.s("priceBand").toIntOrNull() ?: return@mapNotNull null, o.d("highPrice") ?: 0.0, o.d("lowPrice") ?: 0.0, o.d("nearWKH")?.let { maxOf(0.0, it) }, o.d("turnovercsv") ?: 0.0)
    }.distinctBy { it.symbol }.sortedByDescending { it.turnover }

    override suspend fun run(arg: String, f: Fetch): String = build(f.nse("live-analysis-price-band-hitter"))

    /** Pure: the price-band-hitter feed → card. */
    fun build(json: String): String {
        val root = J.obj(json) ?: return Card.error("NSE's price-band list is unavailable right now. Try again in a minute.", "/bands")
        val upper = hits(root, "upper", "Upper"); val lower = hits(root, "lower", "Lower"); val both = hits(root, "both", "Both")
        if (upper.isEmpty() && lower.isEmpty()) return Card.error("NSE lists no stock at a price band right now. The list fills during the trading session.", "/status", "/pricebands")
        val count = root.o("count")
        val nUp = count?.d("UPPER")?.toInt() ?: upper.size; val nLo = count?.d("LOWER")?.toInt() ?: lower.size; val nBoth = count?.d("BOTH")?.toInt() ?: both.size
        val stamp = root.o("upper")?.o("AllSec")?.s("timestamp").orEmpty().ifEmpty { root.o("lower")?.o("AllSec")?.s("timestamp").orEmpty() }
        val asOf = stamp.substringBefore(' ').replace('-', ' ').ifEmpty { "latest session" }
        val sizes = (upper + lower).map { it.band }.distinct().sorted()
        val busiest = sizes.maxByOrNull { b -> (upper + lower).count { it.band == b } }
        val lockedUp = upper.count { it.locked }; val lockedLo = lower.count { it.locked }
        fun dots(rows: List<Hit>, color: String) = rows.filter { it.belowHigh != null }.take(90).let { shown ->
            val tagged = shown.take(4).map { it.symbol }.toSet()
            shown.map { mapOf("label" to it.symbol, "x" to D.round(it.belowHigh ?: 0.0, 1), "size" to D.round(it.turnover / 1e7), "color" to color,
                "note" to "${it.band}% band · ${D.rupees(it.turnover)} traded · closed ${N.pct(it.change, 2)}" + if (it.locked) " at the limit" else "", "tag" to (it.symbol in tagged)) }
        }
        val top = (upper + lower + both).sortedByDescending { it.turnover }
        return Card("Circuit hitters · NSE · $asOf", if (nUp >= nLo) "green" else "red")
            .headline("$nUp upper · $nLo lower",
                listOfNotNull("$nBoth more touched both".takeIf { nBoth > 0 }, "closed at the limit: $lockedUp of ${upper.size} upper, $lockedLo of ${lower.size} lower", busiest?.let { "most hits in the $it% band" }).joinToString(" · "),
                N.tone((nUp - nLo).toDouble()))
            .viz("butterfly", maxOf(180, 70 + sizes.size * 34), mapOf("left" to "Hit lower band", "right" to "Hit upper band", "unit" to "stocks", "yLabel" to "Band size (% a day)", "xLabel" to "Number of stocks",
                "rows" to sizes.map { b -> mapOf("strike" to b, "left" to lower.count { it.band == b }, "right" to upper.count { it.band == b }) }),
                "For each band size (the most a stock may move in a day): how many stocks touched the lower limit (left) and the upper limit (right). Tap a row.")
            .viz("strip", 250, mapOf("xLabel" to "Below 52-week high (%)", "unit" to "%", "digits" to 1, "sizeLabel" to "Dot size = traded value",
                "rows" to listOf(mapOf("label" to "Hit upper band", "points" to dots(upper, "green")), mapOf("label" to "Hit lower band", "points" to dots(lower, "red")))),
                "Each dot is a circuit hitter, placed by how far its last price is below its 52-week high: left = at or near the high, right = far below. The most-traded are named. Tap a dot.")
            .table("Most-traded circuit hitters", listOf("Stock", "Hit", "Band", "Close", "Traded"), top.take(10).map {
                Card.TableRow(listOf(it.symbol + if (it.series == "EQ" || it.series.isEmpty()) "" else " (${it.series})", it.side + if (it.locked) " · locked" else "", "${it.band}%", N.pct(it.change, 2), D.rupees(it.turnover)),
                    listOf("", if (it.side == "Upper") "up" else if (it.side == "Lower") "down" else "warn", "", N.tone(it.change), ""), action = "/quote ${it.symbol}")
            })
            .note("A circuit is the day's price limit. A stock that closes at it usually had orders left unfilled on one side; many hitters are thinly traded, so check the traded value first.")
            .sources("NSE").pills(*listOfNotNull("/pricebands", "/bands", top.firstOrNull()?.let { "/quote ${it.symbol}" }, "/volume", "/highs").toTypedArray())
            .put("upper", nUp).put("lower", nLo).put("both", nBoth).put("locked_upper", lockedUp).put("locked_lower", lockedLo)
            .json("NSE circuit hitters, $asOf: $nUp stocks touched the upper band, $nLo the lower band and $nBoth both. Of the ${upper.size} upper-band stocks listed, $lockedUp closed at the limit; " +
                "of the ${lower.size} lower-band stocks, $lockedLo did." + (top.firstOrNull()?.let { " Most traded: ${it.symbol} (${it.side.lowercase()}, ${it.band}% band, ${D.rupees(it.turnover)})." } ?: "") + " Source: NSE.")
    }
}

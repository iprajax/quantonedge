package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.DeliveryMicroData as D

/**
 * Market microstructure from NSE's daily bhavcopy with delivery: where delivery went, how concentrated turnover is,
 * how big the average trade is, which stocks sit in which price band and which hit it, and one stock's own
 * delivery and liquidity history.
 */
object DeliveryMicroPack : Pack {
    override val name = "Delivery & microstructure"
    override val features: List<Feature> = listOf(
        DeliveryMicroMapFeature, DeliveryMicroScatterFeature, DeliveryMicroTrendFeature, DeliveryMicroTurnoverTopFeature, DeliveryMicroTradeSizeFeature,
        DeliveryMicroLiquidityFeature, DeliveryMicroCircuitsFeature, DeliveryMicroPriceBandsFeature, DeliveryMicroSeriesMixFeature,
    )
}

private const val DAY_METHOD = "NSE's full bhavcopy with delivery for the latest session (sec_bhavdata_full, published each evening)."

/** /delivmap [sector] — who took the most rupees to delivery, and each stock's delivery % on one axis. */
object DeliveryMicroMapFeature : Feature {
    override val id = "delivmap"
    override val usage = "/delivmap [sector]"
    override val help = "Delivery map: stocks sized by rupees taken to delivery, and each one's delivery % on one axis"
    override val group = Group.MARKET
    override val method = "$DAY_METHOD Main-board companies in the EQ series only. Delivered value = deliverable shares × the day's average traded price. " +
        "Default group: the 40 most-traded stocks; with a sector name, that NSE sector index's official members from the phone."
    override val triggers = listOf(Regex("""(?i)\bdelivery (heat ?map|tree ?map|map)\b"""))
    override val visuals = listOf(
        Visual("treemap", "Delivery map: tiles by delivered value", Family.MICRO,
            whenToUse = "See which stocks had the most money taken to delivery today and whether they rose or fell",
            decision = "Where delivery-backed interest was concentrated", keywords = listOf("delivery", "delivered value", "map", "accumulation", "treemap")),
        Visual("strip", "Delivery % of every stock on one axis", Family.MICRO,
            whenToUse = "Compare how much of each stock's volume was delivered rather than squared off intraday",
            decision = "Which names traded unusually for delivery or for intraday", keywords = listOf("delivery percent", "intraday", "spread", "sector delivery")),
        Visual("block:table", "Largest delivery takers of the day", Family.MICRO,
            whenToUse = "Read the stocks with the most rupees taken to delivery, with delivery % and the day's move",
            decision = "Which stock's delivery trend to open next"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val day = D.latest(f) ?: return Card.error(D.NO_FILE)
        val stocks = D.mainBoard(day, D.companyTest(f))
        val pick = D.pick(arg, f, stocks, 40, id)
        pick.error?.let { return Card.error(it, "/$id", "/sectors") }
        val rows = pick.rows.sortedByDescending { it.deliveredCr }
        val turnover = rows.sumOf { it.turnoverCr }; val delivered = rows.sumOf { it.deliveredCr ?: 0.0 }
        val share = D.deliveredShare(rows); val market = D.deliveredShare(stocks)
        val top = rows.first(); val byPct = rows.sortedByDescending { it.delivPct }
        val tagged = (byPct.take(4) + byPct.takeLast(3)).map { it.symbol }.toSet()
        val mine = f.holdings.map { it.name.uppercase() }.toSet()
        val scope = if (pick.arg.isEmpty()) "" else " ${pick.arg}"
        return Card("${pick.title} · delivery map · ${D.label(day.date)}")
            .headline("${D.cr(delivered)} delivered · ${D.pc(share)} of turnover",
                "Market-wide ${D.pc(market)} · most delivered ${top.symbol} ${D.cr(top.deliveredCr ?: 0.0)} · highest delivery % ${byPct.first().symbol} ${D.pc(byPct.first().delivPct ?: 0.0)}")
            .viz("treemap", 280, mapOf("items" to rows.map {
                mapOf("label" to it.symbol, "value" to D.round(it.deliveredCr ?: 0.0), "change" to D.round(it.change), "price" to it.close, "mine" to (it.symbol in mine))
            }), "Bigger tile = more rupees taken to delivery (delivered shares × average price). Colour: the day's price change. ★ marks your holdings. Tap a tile.")
            .viz("strip", 190, mapOf(
                "xLabel" to "Delivery (% of traded shares)", "unit" to "%", "sizeLabel" to "Dot size = traded value",
                "legend" to listOf(listOf("Price up", "green"), listOf("Price down", "red")),
                "refs" to listOf(mapOf("value" to D.round(market), "label" to "Market ${D.pc(market)}")),
                "rows" to listOf(mapOf("label" to "", "points" to rows.map {
                    mapOf("label" to it.symbol, "x" to it.delivPct, "size" to D.round(it.turnoverCr), "color" to (if (it.change > 0) "green" else if (it.change < 0) "red" else "muted"),
                        "note" to "${D.cr(it.turnoverCr)} traded · ${N.pct(it.change, 2)}", "tag" to (it.symbol in tagged))
                })),
            ), "Each dot is a stock, placed by the share of its traded volume marked for delivery. Right = held, left = squared off intraday. Dashed line: the whole market. Tap a dot.")
            .table("Most rupees taken to delivery", listOf("Stock", "Delivered", "Deliv %", "Move"), rows.take(8).map {
                Card.TableRow(listOf(it.symbol, D.cr(it.deliveredCr ?: 0.0), D.pc(it.delivPct ?: 0.0), N.pct(it.change, 2)),
                    listOf("", "", if ((it.delivPct ?: 0.0) >= market) "blue" else "", N.tone(it.change)), action = "/delivtrend ${it.symbol}")
            })
            .note("Delivery % is the part of the day's volume that changed hands for keeps; the rest was bought and sold within the day. It shows conviction, not direction — every delivered share had a buyer and a seller.")
            .sources(D.SOURCE).pills("/delivscatter$scope", "/delivtrend ${top.symbol}", "/turnovertop", "/heatmap", "/delivery")
            .put("delivered_cr", D.round(delivered)).put("delivery_share_pct", D.round(share))
            .json("${pick.title} on ${D.label(day.date)}: ${D.cr(delivered)} of the ${D.cr(turnover)} traded was taken to delivery (${D.pc(share)}; all main-board stocks ${D.pc(market)}). " +
                "Most delivered: ${top.symbol} ${D.cr(top.deliveredCr ?: 0.0)} at ${D.pc(top.delivPct ?: 0.0)} delivery, price ${N.pct(top.change, 2)}. Source: NSE Archives.")
    }
}

/** /delivscatter [sector] — delivery % against the day's price change, and how each delivery band moved. */
object DeliveryMicroScatterFeature : Feature {
    override val id = "delivscatter"
    override val usage = "/delivscatter [sector]"
    override val help = "Delivery % against the day's price move: who rose or fell on heavy delivery, who on intraday churn"
    override val group = Group.MARKET
    override val method = "$DAY_METHOD Main-board EQ companies. The map plots the 30 most-traded stocks (or a sector index's members); the dividing lines are the market's " +
        "rupee-weighted delivery share and an unchanged price. The band chart and the counts use every stock with at least ₹10 crore traded."
    override val triggers = listOf(Regex("""(?i)\bdelivery (vs|versus|against) (price|move|change)\b"""))
    override val visuals = listOf(
        Visual("quadrant", "Delivery % vs price move map", Family.MICRO,
            whenToUse = "Separate stocks that moved on heavy delivery from those that moved on intraday trading",
            decision = "Which of today's moves had delivery behind them", keywords = listOf("delivery", "price change", "accumulation", "distribution", "scatter")),
        Visual("boxplot", "Price move by delivery band", Family.BREADTH,
            whenToUse = "Check whether high-delivery stocks moved differently from intraday-heavy stocks today",
            decision = "Whether delivery or intraday money drove the session", keywords = listOf("delivery band", "breadth", "spread", "box plot")),
        Visual("block:verdict", "Up or down on above-market delivery", Family.BREADTH,
            whenToUse = "Count liquid stocks that rose or fell with delivery above the market's share",
            decision = "Whether delivery-backed moves leaned up or down today"),
        Visual("block:table", "Biggest delivery behind a rise or a fall", Family.MICRO,
            whenToUse = "Read the stocks with the most delivered value among high-delivery risers and fallers",
            decision = "Which stock's delivery history to check next"),
    )

    /** Delivery % bands: label, from (inclusive), to (exclusive). */
    private val BANDS = listOf(Triple("<30%", 0.0, 30.0), Triple("30–45%", 30.0, 45.0), Triple("45–60%", 45.0, 60.0), Triple("60%+", 60.0, Double.MAX_VALUE))

    override suspend fun run(arg: String, f: Fetch): String {
        val day = D.latest(f) ?: return Card.error(D.NO_FILE)
        val stocks = D.mainBoard(day, D.companyTest(f))
        val pick = D.pick(arg, f, stocks, 30, id)
        pick.error?.let { return Card.error(it, "/$id", "/sectors") }
        val market = D.deliveredShare(stocks)
        val liquid = stocks.filter { it.turnoverCr >= D.LIQUID_CR }
        fun high(r: D.Row) = (r.delivPct ?: 0.0) >= market
        val hiUp = liquid.filter { high(it) && it.change > 0 }; val hiDown = liquid.filter { high(it) && it.change < 0 }
        val loUp = liquid.filter { !high(it) && it.change > 0 }; val loDown = liquid.filter { !high(it) && it.change < 0 }
        fun lead(rows: List<D.Row>) = rows.maxByOrNull { it.deliveredCr ?: 0.0 }?.let { " · most delivered ${it.symbol}" }.orEmpty()
        val boxes = BANDS.mapNotNull { (label, from, to) -> D.five(liquid.filter { (it.delivPct ?: -1.0) >= from && (it.delivPct ?: -1.0) < to }.map { it.change })?.let { label to it } }
        val named = (hiUp.sortedByDescending { it.deliveredCr }.take(4) + hiDown.sortedByDescending { it.deliveredCr }.take(4))
        val scope = if (pick.arg.isEmpty()) "" else " ${pick.arg}"
        val lean = if (hiUp.size > hiDown.size) "up" else if (hiUp.size < hiDown.size) "down" else "blue"
        val c = Card("${pick.title} · delivery vs price · ${D.label(day.date)}")
            .headline("${hiUp.size} rose · ${hiDown.size} fell on above-market delivery",
                "${liquid.size} stocks with ₹10 Cr+ traded · market delivery share ${D.pc(market)} · below it, ${loUp.size} rose and ${loDown.size} fell", if (lean == "blue") "" else lean)
            .viz("quadrant", 290, mapOf(
                "xLabel" to "Delivery (% of traded shares)", "yLabel" to "Day's price change (%)", "xUnit" to "%", "yUnit" to "%", "xMid" to D.round(market), "yMid" to 0,
                "quads" to listOf("UP · INTRADAY", "UP · DELIVERY", "DOWN · INTRADAY", "DOWN · DELIVERY"),
                "points" to pick.rows.map {
                    mapOf("label" to it.symbol, "x" to it.delivPct, "y" to D.round(it.change), "size" to D.round(it.turnoverCr), "color" to (if (it.change >= 0) "green" else "red"),
                        "note" to "${D.cr(it.turnoverCr)} traded · ${D.cr(it.deliveredCr ?: 0.0)} delivered")
                },
            ), "Each bubble is a stock: right = more of its volume delivered, up = price rose. Bubble size: traded value. Vertical line: the market's delivery share (${D.pc(market)}). Tap a bubble.")
        if (boxes.isNotEmpty()) c.viz("boxplot", 230, mapOf(
            "yLabel" to "Day's price change (%)", "xLabel" to "Delivery % · ₹10 Cr+ traded stocks", "unit" to "%", "digits" to 1,
            "box" to "Middle half of stocks", "whisker" to D.WHISKER, "ref" to mapOf("value" to 0, "label" to "Unchanged"),
            "groups" to boxes.map { (label, v) -> D.box(label, v) },
        ), "How stocks in each delivery band moved today: the box holds the middle half, the thick line is the median stock. Tap a box for its numbers.")
        return c.verdict("Moves with above-market delivery", "${hiUp.size} up · ${hiDown.size} down", lean,
                "Of ${liquid.size} liquid stocks, ${hiUp.size + hiDown.size} had delivery above the market's ${D.pc(market)} and moved: ${hiUp.size} rose, ${hiDown.size} fell.", listOf(
                    Card.VerdictItem("Up · high delivery", "${hiUp.size} stocks${lead(hiUp)}", "up"),
                    Card.VerdictItem("Down · high delivery", "${hiDown.size} stocks${lead(hiDown)}", "down"),
                    Card.VerdictItem("Up · mostly intraday", "${loUp.size} stocks${lead(loUp)}"),
                    Card.VerdictItem("Down · mostly intraday", "${loDown.size} stocks${lead(loDown)}"),
                ))
            .table("Most delivered among high-delivery movers", listOf("Stock", "Move", "Deliv %", "Delivered"), named.map {
                Card.TableRow(listOf(it.symbol, N.pct(it.change, 2), D.pc(it.delivPct ?: 0.0), D.cr(it.deliveredCr ?: 0.0)), listOf("", N.tone(it.change), "", ""), action = "/delivtrend ${it.symbol}")
            })
            .note("High delivery with a rise is often read as accumulation and with a fall as distribution, but one session proves neither — check the trend over several sessions.")
            .sources(D.SOURCE).pills(*listOfNotNull("/delivmap$scope", named.firstOrNull()?.let { "/delivtrend ${it.symbol}" }, "/tradesize", "/delivery", "/movers").toTypedArray())
            .put("market_delivery_pct", D.round(market))
            .json("${D.label(day.date)}: of ${liquid.size} NSE stocks with at least ₹10 Cr traded, ${hiUp.size} rose and ${hiDown.size} fell with delivery above the market's ${D.pc(market)}; " +
                "with delivery below it, ${loUp.size} rose and ${loDown.size} fell. Source: NSE Archives.")
    }
}

/** /turnovertop — how few stocks make most of the day's turnover. */
object DeliveryMicroTurnoverTopFeature : Feature {
    override val id = "turnovertop"
    override val usage = "/turnovertop"
    override val help = "Turnover concentration: how few stocks make most of the day's traded value on NSE"
    override val group = Group.MARKET
    override val method = "$DAY_METHOD Company shares only (EQ, BE, BZ and the SME series; ETFs and fund units left out). Stocks are ranked by rupees traded; " +
        "the running share is each rank's cumulative part of all stock turnover that day."
    override val triggers = listOf(Regex("""(?i)\bturnover (concentration|pareto)\b"""), Regex("""(?i)\bhow (concentrated|narrow) (is|was) (the )?(market )?turnover\b"""))
    override val visuals = listOf(
        Visual("pareto", "Most-traded stocks and their running share", Family.MICRO,
            whenToUse = "See which stocks took the biggest slices of the day's turnover and how fast they add up",
            decision = "Whether today's trading crowded into a few names", keywords = listOf("turnover", "pareto", "most traded", "concentration", "traded value")),
        Visual("curve", "Turnover concentration curve", Family.BREADTH,
            whenToUse = "Read how many stocks it takes to reach half or four-fifths of all turnover",
            decision = "How narrow the day's participation was", keywords = listOf("concentration curve", "participation", "breadth", "lorenz")),
        Visual("block:table", "Ten most-traded stocks with share and delivery", Family.MICRO,
            whenToUse = "Read the day's ten biggest stocks by traded value with their share, delivery % and trade size",
            decision = "Which heavily traded stock to look into"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val day = D.latest(f) ?: return Card.error(D.NO_FILE)
        val company = D.companyTest(f)
        val rows = day.rows.filter { it.turnoverCr > 0 && (it.series in D.SME_SERIES || (it.series in Bhavcopy.EQUITY && company(it.symbol))) }.sortedByDescending { it.turnoverCr }
        if (rows.size < 20) return Card.error("Too few stocks in NSE's bhavcopy for this session to rank.")
        val total = rows.sumOf { it.turnoverCr }
        val cum = rows.runningFold(0.0) { a, r -> a + r.turnoverCr }.drop(1).map { it / total * 100 }
        fun reach(pct: Double) = cum.indexOfFirst { it >= pct } + 1
        fun share(n: Int) = cum[minOf(n, rows.size) - 1]
        val half = reach(50.0); val most = reach(80.0); val shown = reach(90.0)
        val steps = ((1..20) + listOf(25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 1000, 1250, 1500, 2000, 2500, 3000) + listOf(half, most, shown))
            .filter { it <= shown }.distinct().sorted()
        val top = rows.first()
        return Card("Turnover concentration · NSE stocks · ${D.label(day.date)}")
            .headline("Top 10 stocks = ${D.pc(share(10))} of turnover",
                "${D.cr(total)} across ${D.count(rows.size.toLong())} stocks · half of it came from $half stocks, 80% from $most · busiest ${top.symbol} ${D.cr(top.turnoverCr)}")
            .viz("pareto", 270, mapOf(
                "unit" to "₹ Cr", "yLabel" to "Traded value (₹ Cr)", "shareLabel" to "Running share of all turnover", "xLabel" to "12 most-traded stocks", "total" to D.round(total),
                "items" to rows.take(12).map { mapOf("label" to it.symbol, "value" to D.round(it.turnoverCr), "note" to listOfNotNull(it.delivPct?.let { p -> "delivery ${D.pc(p)}" }, "price ${N.pct(it.change, 2)}").joinToString(" · ")) },
            ), "Bars: rupees traded in each of the 12 busiest stocks (left axis). Line: their running share of all stock turnover (right axis). Tap a bar.")
            .viz("curve", 220, mapOf(
                "xLabel" to "Stocks, busiest first", "yLabel" to "Share of turnover (%)", "yFmt" to "pct", "zero" to true,
                "series" to listOf(mapOf("name" to "Running share", "color" to "blue", "points" to steps.map { listOf(it, D.round(cum[it - 1])) })),
                "markers" to listOf(mapOf("x" to half, "label" to "Half in", "color" to "saffron"), mapOf("x" to most, "label" to "80% in", "color" to "violet")),
            ), "The steeper the start, the more the day's trading crowded into a few stocks. Dashed lines: the number of stocks that made half and 80% of turnover. Tap to read any rank.")
            .stats("Top 10" to D.pc(share(10)), "Top 50" to D.pc(share(50)), "Top 100" to D.pc(share(100)), "Top 500" to D.pc(share(500)))
            .table("Ten most-traded stocks", listOf("Stock", "Traded", "Share", "Deliv %", "Avg trade"), rows.take(10).map {
                Card.TableRow(listOf(it.symbol, D.cr(it.turnoverCr), D.pc(it.turnoverCr / total * 100, 2), it.delivPct?.let { p -> D.pc(p) } ?: "–", it.ticket?.let { t -> D.rupees(t) } ?: "–"),
                    listOf("", "", "blue", "", ""), action = "/liquidity ${it.symbol}")
            })
            .sources(D.SOURCE).pills("/tradesize", "/delivmap", "/liquidity ${top.symbol}", "/seriesmix", "/active")
            .put("top10_share_pct", D.round(share(10))).put("stocks_for_half", half)
            .json("${D.label(day.date)}: ${D.count(rows.size.toLong())} NSE stocks traded ${D.cr(total)}. The top 10 made ${D.pc(share(10))} of it, the top 50 ${D.pc(share(50))}; " +
                "half of all turnover came from $half stocks and 80% from $most. Busiest: ${top.symbol} ${D.cr(top.turnoverCr)}. Source: NSE Archives.")
    }
}

/** /tradesize [SYMBOL] — the average rupees per trade, by turnover tier and board, and the biggest tickets among the busiest stocks. */
object DeliveryMicroTradeSizeFeature : Feature {
    override val id = "tradesize"
    override val usage = "/tradesize [SYMBOL]"
    override val help = "Average trade size (rupees per trade) by turnover tier and board, and the stocks with the biggest tickets"
    override val group = Group.MARKET
    override val method = "$DAY_METHOD Average trade size = rupees traded ÷ number of trades, per stock. Main-board EQ companies are split by their turnover rank that day " +
        "(top 100, 101–500, the rest); SME (SM, ST) and trade-for-trade (BE, BZ) series are shown apart. Spreads are the 5th to 95th percentile."
    override val triggers = listOf(Regex("""(?i)\b(average|avg) (trade|ticket) size\b"""), Regex("""(?i)\b(big|large|biggest|largest) (tickets|trade sizes?)\b"""))
    override val visuals = listOf(
        Visual("boxplot", "Average trade size by tier and board", Family.MICRO,
            whenToUse = "Compare the typical rupees per trade in large, mid and small turnover stocks, SME and trade-for-trade names",
            decision = "What a normal ticket is where a stock trades", keywords = listOf("trade size", "ticket", "average trade", "sme", "institutional")),
        Visual("strip", "Trade size of the 100 busiest stocks", Family.MICRO,
            whenToUse = "Spot the heavily traded stocks whose trades were unusually large or small today",
            decision = "Where big-ticket (institution-sized) trading showed up", keywords = listOf("big tickets", "block", "large trades", "strip")),
        Visual("block:table", "Biggest average tickets among liquid stocks", Family.MICRO,
            whenToUse = "Read the liquid stocks with the largest rupees per trade, with trades, turnover and delivery %",
            decision = "Which stock's deals or delivery to check next"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val day = D.latest(f) ?: return Card.error(D.NO_FILE)
        val company = D.companyTest(f)
        val board = day.rows.filter { it.series == "EQ" && it.ticket != null && company(it.symbol) }.sortedByDescending { it.turnoverCr }
        val tiers = listOf(
            "Top 100" to board.take(100), "101–500" to board.drop(100).take(400), "501+" to board.drop(500),
            "SME" to day.rows.filter { it.series in D.SME_SERIES && it.ticket != null }, "T2T" to day.rows.filter { it.series in D.T2T_SERIES && it.ticket != null },
        )
        val q = arg.trim().removePrefix("@")
        val sym = if (q.isEmpty()) null else (f.resolve(q) ?: q.uppercase())
        val own = sym?.let { s -> tiers.firstNotNullOfOrNull { (label, rows) -> rows.firstOrNull { it.symbol == s }?.let { label to it } } }
        if (sym != null && own == null) return Card.error("$sym did not trade in the EQ, SME or trade-for-trade series on ${D.label(day.date)}. Try /tradesize for the market view.", "/tradesize")
        val boxes = tiers.mapNotNull { (label, rows) -> D.five(rows.mapNotNull { it.ticket })?.let { Triple(label, it, rows) } }
        val top100 = tiers[0].second
        val liquid = board.filter { it.turnoverCr >= 25 }.sortedByDescending { it.ticket }
        if (boxes.isEmpty() || top100.size < 5 || liquid.isEmpty()) return Card.error("Too few stocks in NSE's bhavcopy for this session to compare trade sizes.")
        val market = D.deliveredShare(D.mainBoard(day, company))
        val median = boxes.first().second.med
        val bySize = top100.sortedByDescending { it.ticket }
        val tagged = (bySize.take(5) + bySize.takeLast(2)).map { it.symbol }.toSet() + setOfNotNull(sym)
        val big = liquid.first()
        fun medianOf(label: String) = boxes.firstOrNull { it.first == label }?.second?.med
        val head = if (own != null) {
            val (tier, row) = own; val peers = tiers.first { it.first == tier }.second.mapNotNull { it.ticket }
            val below = peers.count { it < (row.ticket ?: 0.0) } * 100.0 / peers.size
            Triple("${D.rupees(row.ticket ?: 0.0)} per trade", "$sym · ${D.count(row.trades)} trades made ${D.cr(row.turnoverCr)} · larger than ${D.pc(below, 0)} of the $tier group (median ${D.rupees(medianOf(tier) ?: 0.0)})",
                "$sym averaged ${D.rupees(row.ticket ?: 0.0)} per trade over ${D.count(row.trades)} trades, larger than ${D.pc(below, 0)} of the $tier group, whose median is ${D.rupees(medianOf(tier) ?: 0.0)}.")
        } else Triple("${D.rupees(median)} median trade in the 100 busiest stocks",
            listOfNotNull(medianOf("101–500")?.let { "${D.rupees(it)} in ranks 101–500" }, medianOf("SME")?.let { "${D.rupees(it)} on the SME board" }, "largest liquid ticket ${big.symbol} ${D.rupees(big.ticket ?: 0.0)}").joinToString(" · "),
            "The median stock among the 100 most traded averaged ${D.rupees(median)} per trade; the largest ticket among stocks with ₹25 Cr+ traded was ${big.symbol} at ${D.rupees(big.ticket ?: 0.0)}.")
        return Card("${sym ?: "NSE"} · average trade size · ${D.label(day.date)}")
            .headline(head.first, head.second)
            .viz("boxplot", 250, mapOf(
                "yLabel" to "Average trade size (₹ per trade)", "xLabel" to "Main-board turnover rank · SME · T2T", "unit" to "₹", "log" to true,
                "box" to "Middle half of stocks", "whisker" to D.WHISKER, "markLabel" to sym,
                "groups" to boxes.map { (label, v, _) -> D.box(label, v, own?.takeIf { it.first == label }?.second?.ticket, 0) },
            ), "Each box is a group of stocks: the middle half of their average trade sizes, with the median printed on top. SME shares trade in fixed lots, so their tickets are large. Tap a box.")
            .viz("strip", 190, mapOf(
                "xLabel" to "Average trade size (₹)", "unit" to "₹", "log" to true, "sizeLabel" to "Dot size = traded value",
                "legend" to listOf(listOf("Delivery above market", "blue"), listOf("Below", "saffron")),
                "refs" to listOf(mapOf("value" to D.round(median, 0), "label" to "Median ${D.rupees(median)}")),
                "rows" to listOf(mapOf("label" to "", "points" to top100.map {
                    mapOf("label" to it.symbol, "x" to D.round(it.ticket ?: 0.0, 0), "size" to D.round(it.turnoverCr), "color" to (if ((it.delivPct ?: 0.0) >= market) "blue" else "saffron"),
                        "note" to "${D.count(it.trades)} trades · ${D.cr(it.turnoverCr)}" + (it.delivPct?.let { p -> " · delivery ${D.pc(p)}" } ?: ""), "tag" to (it.symbol in tagged))
                })),
            ), "The 100 most-traded stocks by their average rupees per trade. Far right = unusually large tickets. Blue: delivery above the market's ${D.pc(market)}. Tap a dot.")
            .table("Biggest tickets · stocks with ₹25 Cr+ traded", listOf("Stock", "Avg trade", "Trades", "Traded", "Deliv %"), liquid.take(8).map {
                Card.TableRow(listOf(it.symbol, D.rupees(it.ticket ?: 0.0), D.count(it.trades), D.cr(it.turnoverCr), it.delivPct?.let { p -> D.pc(p) } ?: "–"),
                    listOf("", "blue", "", "", ""), action = "/delivtrend ${it.symbol}", highlight = it.symbol == sym)
            })
            .note("A large average ticket means fewer, bigger trades — the footprint institutions and block-sized orders leave. It says nothing about whether they were buying or selling.")
            .sources(D.SOURCE).pills("/turnovertop", "/delivtrend ${sym ?: big.symbol}", "/liquidity ${sym ?: big.symbol}", "/deals", "/seriesmix")
            .put("median_top100_ticket", D.round(median, 0))
            .json("${D.label(day.date)}: ${head.third} Source: NSE Archives.")
    }
}

/** /seriesmix — the cash market by segment: main-board stocks, ETFs, trade-for-trade, SME, REITs/InvITs, government paper. */
object DeliveryMicroSeriesMixFeature : Feature {
    override val id = "seriesmix"
    override val usage = "/seriesmix"
    override val help = "NSE cash turnover by series: main board, ETFs, trade-for-trade, SME, REITs and InvITs, government paper"
    override val group = Group.MARKET
    override val method = "$DAY_METHOD Every row is grouped by its NSE series code: EQ (split into companies and ETF or fund units using NSE's list of listed companies), " +
        "BE and BZ (trade-for-trade), SM and ST (SME platform), RR and IV (REITs and InvITs), GS and GB (government securities and gold bonds), and the rest."
    override val triggers = listOf(Regex("""(?i)\b(series mix|turnover by series|sme (board )?turnover)\b"""))
    override val visuals = listOf(
        Visual("donut", "Turnover outside main-board stocks", Family.MICRO,
            whenToUse = "See how the rupees traded away from ordinary stocks split between ETFs, SME, trade-for-trade and trusts",
            decision = "How active the SME, ETF and restricted segments were", keywords = listOf("series", "sme", "etf", "trade for trade", "segment")),
        Visual("boxplot", "Trade size by market segment", Family.MICRO,
            whenToUse = "Compare the typical rupees per trade across main board, ETFs, SME and trade-for-trade securities",
            decision = "How differently each segment trades", keywords = listOf("segment", "ticket", "sme lot", "trade size")),
        Visual("block:table", "Cash market segments: series, securities, turnover", Family.MICRO,
            whenToUse = "Read each segment's series codes, number of securities, rupees traded and share of the day",
            decision = "Which segment's activity is worth a closer look"),
    )

    private class Segment(val label: String, val short: String, val codes: String, val color: String, val rows: List<D.Row>) {
        val turnover get() = rows.sumOf { it.turnoverCr }
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val day = D.latest(f) ?: return Card.error(D.NO_FILE)
        val company = D.companyTest(f)
        val eq = day.rows.filter { it.series == "EQ" }
        val known = setOf("EQ", "RR", "IV", "GS", "GB") + D.SME_SERIES + D.T2T_SERIES
        val segments = listOf(
            Segment("Main-board stocks", "Stocks", "EQ", "blue", eq.filter { company(it.symbol) }),
            Segment("ETFs & fund units", "ETFs", "EQ", "violet", eq.filterNot { company(it.symbol) }),
            Segment("Trade-for-trade", "T2T", "BE, BZ", "saffron", day.rows.filter { it.series in D.T2T_SERIES }),
            Segment("SME platform", "SME", "SM, ST", "pink", day.rows.filter { it.series in D.SME_SERIES }),
            Segment("REITs & InvITs", "Trusts", "RR, IV", "blue", day.rows.filter { it.series == "RR" || it.series == "IV" }),
            Segment("G-secs & gold bonds", "Govt", "GS, GB", "muted", day.rows.filter { it.series == "GS" || it.series == "GB" }),
            Segment("Other series", "Other", "rest", "dim", day.rows.filter { it.series !in known }),
        ).filter { it.rows.isNotEmpty() }
        val total = segments.sumOf { it.turnover }
        val main = segments.first(); val rest = segments.drop(1).filter { it.turnover > 0 }
        if (total <= 0 || rest.isEmpty()) return Card.error("NSE's bhavcopy for this session has no turnover outside the main board to split.")
        val outside = rest.sumOf { it.turnover }
        val boxes = segments.mapNotNull { s -> D.five(s.rows.mapNotNull { it.ticket })?.takeIf { it.n >= 10 }?.let { s to it } }
        fun seg(short: String) = segments.firstOrNull { it.short == short }
        val c = Card("Cash market by series · NSE · ${D.label(day.date)}")
            .headline("${D.cr(outside)} traded outside main-board stocks",
                "${D.pc(outside / total * 100)} of ${D.cr(total)} · " + listOfNotNull(seg("ETFs"), seg("SME"), seg("T2T")).joinToString(" · ") { "${it.short} ${D.cr(it.turnover)} in ${D.count(it.rows.size.toLong())}" })
            .viz("donut", 190, mapOf("centre" to N.num(outside, 0), "centreLabel" to "₹ Cr", "nameLabel" to "Segment", "valueLabel" to "₹ Cr", "unit" to "",
                "items" to rest.map { mapOf("label" to it.label, "value" to D.round(it.turnover), "color" to it.color) }),
                "Ring: rupees traded outside ordinary main-board stocks, by segment. Main-board stocks themselves made ${D.pc(main.turnover / total * 100)} of the day and are left out so the rest can be seen. Tap a slice.")
        if (boxes.isNotEmpty()) c.viz("boxplot", 240, mapOf(
            "yLabel" to "Average trade size (₹ per trade)", "xLabel" to "Segment", "unit" to "₹", "log" to true, "box" to "Middle half of securities", "whisker" to D.WHISKER, "count" to "securities",
            "groups" to boxes.map { (s, v) -> D.box(s.short, v, null, 0) },
        ), "Typical rupees per trade in each segment: the box is the middle half of its securities, the median is printed on top. T2T = trade-for-trade, Trusts = REITs and InvITs. Tap a box.")
        return c.table("Segments of the cash market", listOf("Segment", "Series", "Securities", "Traded", "Share"), segments.map {
                Card.TableRow(listOf(it.label, it.codes, D.count(it.rows.size.toLong()), D.cr(it.turnover), D.pc(it.turnover / total * 100, 2)), listOf("", "", "", "", "blue"))
            })
            .note("Trade-for-trade (BE, BZ) shares cannot be bought and sold the same day — every trade settles by delivery. SME (SM, ST) shares trade in fixed lots, which is why their tickets are large.")
            .sources(D.SOURCE).pills("/turnovertop", "/tradesize", "/pricebands", "/etfs", "/circuits")
            .put("outside_main_board_cr", D.round(outside))
            .json("${D.label(day.date)}: NSE's cash market traded ${D.cr(total)}; main-board stocks made ${D.pc(main.turnover / total * 100)} and the other segments ${D.cr(outside)} — " +
                rest.joinToString(", ") { "${it.label} ${D.cr(it.turnover)}" } + ". Source: NSE Archives.")
    }
}

/** /pricebands — how many stocks sit in each daily price band, how much of the turnover they make, and the busiest tight-band names. */
object DeliveryMicroPriceBandsFeature : Feature {
    override val id = "pricebands"
    override val usage = "/pricebands"
    override val help = "Stocks by daily price band (2%, 5%, 10%, 20%, none): how many, their turnover share, busiest tight-band names"
    override val group = Group.MARKET
    override val method = "NSE's security list with price bands (sec_list.csv) joined to the latest full bhavcopy by symbol and series. Company shares only (ETFs and fund units left out). " +
        "A band is the most a price may move from the previous close in one day; stocks with derivatives have no fixed band."
    override val triggers = listOf(Regex("""(?i)\bprice bands? (list|mix|split|distribution|wise)\b"""), Regex("""(?i)\bstocks (by|in each) price band\b"""))
    override val visuals = listOf(
        Visual("donut", "Stocks by daily price band", Family.MICRO,
            whenToUse = "See how many NSE stocks are limited to a 2%, 5%, 10% or 20% move a day and how many have no fixed band",
            decision = "How much of the market trades under tight limits", keywords = listOf("price band", "circuit limit", "5% band", "20% band", "filter")),
        Visual("groupbars", "Share of stocks vs share of turnover by band", Family.MICRO,
            whenToUse = "Compare each band's share of listed stocks with its share of the rupees traded today",
            decision = "Whether tight-band stocks matter for liquidity", keywords = listOf("band turnover", "liquidity", "tight band", "share")),
        Visual("block:table", "Busiest stocks in the 2% and 5% bands", Family.MICRO,
            whenToUse = "Read the most-traded stocks that can move only 2% or 5% a day, with today's move",
            decision = "Which restricted stocks could lock at a limit"),
    )

    private val SEC_LIST_URL = "https://${Bhavcopy.HOST}/content/equities/sec_list.csv"
    private val ORDER = listOf("2", "5", "10", "20", "No Band")
    private val COLOR = mapOf("2" to "pink", "5" to "saffron", "10" to "violet", "20" to "blue", "No Band" to "muted")
    private fun name(band: String) = if (band == "No Band") "No fixed band" else "$band% band"
    private fun short(band: String) = if (band == "No Band") "None" else "$band%"

    /** (symbol, series) → band, from NSE's sec_list.csv: Symbol, Series, Security Name, Band, Remarks. */
    fun parseBands(csv: String): Map<Pair<String, String>, String> = csv.lineSequence().drop(1).mapNotNull { line ->
        val p = line.trimEnd('\r').split(',').map { it.trim() }
        if (p.size < 5) return@mapNotNull null
        // the security name may hold commas, so the band is read from the end: …, Band, "Remarks"
        val band = p[p.size - 2]
        if (band !in ORDER || p[0].isEmpty()) null else (p[0] to p[1]) to band
    }.toMap()

    override suspend fun run(arg: String, f: Fetch): String {
        val bands = parseBands(runCatching { f.get(SEC_LIST_URL) }.getOrDefault(""))
        if (bands.size < 50) return Card.error("NSE's price-band list could not be loaded right now. Check the web switch and try again in a minute.")
        val day = D.latest(f) ?: return Card.error(D.NO_FILE)
        val company = D.companyTest(f)
        fun stock(symbol: String, series: String) = series in D.SME_SERIES || (series in Bhavcopy.EQUITY && company(symbol))
        val listed = bands.filterKeys { (symbol, series) -> stock(symbol, series) }
        val traded = day.rows.mapNotNull { r -> listed[r.symbol to r.series]?.let { r to it } }
        val count = ORDER.associateWith { b -> listed.values.count { it == b } }.filterValues { it > 0 }
        val turnover = ORDER.associateWith { b -> traded.filter { it.second == b }.sumOf { it.first.turnoverCr } }
        val total = turnover.values.sum(); val all = count.values.sum()
        if (all == 0 || total <= 0) return Card.error("NSE's price-band list and bhavcopy did not match for this session. Try again later.")
        val tight = traded.filter { it.second == "2" || it.second == "5" }.sortedByDescending { it.first.turnoverCr }
        val tightCount = (count["2"] ?: 0) + (count["5"] ?: 0); val tightTurn = (turnover["2"] ?: 0.0) + (turnover["5"] ?: 0.0)
        val widest = count.maxByOrNull { it.value }!!
        return Card("Price bands · NSE stocks · ${D.label(day.date)}")
            .headline("${D.count(tightCount.toLong())} stocks in the 2% or 5% band",
                "${D.pc(tightCount * 100.0 / all)} of ${D.count(all.toLong())} stocks but ${D.pc(tightTurn / total * 100)} of turnover · most common: ${name(widest.key)} (${D.count(widest.value.toLong())})", "warn")
            .viz("donut", 190, mapOf("centre" to D.count(all.toLong()), "centreLabel" to "stocks", "nameLabel" to "Band", "valueLabel" to "Stocks",
                "items" to count.map { (b, n) -> mapOf("label" to name(b), "value" to n, "color" to COLOR[b]) }),
                "Ring: NSE stocks by the most their price may move in a day. No fixed band = stocks with derivatives, which trade inside a moving range instead. Tap a slice.")
            .viz("groupbars", 230, mapOf("unit" to "% of the total", "xLabel" to "Daily price band", "series" to listOf("Share of stocks", "Share of turnover"),
                "items" to count.keys.map { b -> mapOf("label" to short(b), "values" to listOf(D.round(count.getValue(b) * 100.0 / all, 1), D.round((turnover[b] ?: 0.0) / total * 100, 1))) }),
                "For each band: its share of listed stocks (blue) against its share of the rupees traded today (green). Tight bands hold many names but little of the trading. Tap a bar.")
            .table("Busiest stocks in the 2% and 5% bands", listOf("Stock", "Band", "Move", "Traded"), tight.take(8).map { (r, b) ->
                Card.TableRow(listOf(r.symbol + if (r.series == "EQ") "" else " (${r.series})", "$b%", N.pct(r.change, 2), D.cr(r.turnoverCr)), listOf("", "warn", N.tone(r.change), ""), action = "/quote ${r.symbol}")
            })
            .note("NSE narrows a stock's band when its price swings or it comes under surveillance, and widens it again later. A stock at its band limit can be hard to buy or sell that day.")
            .sources(D.SOURCE).pills("/circuits", "/bands", "/seriesmix", "/redflags", "/turnovertop")
            .put("tight_band_stocks", tightCount)
            .json("NSE price bands on ${D.label(day.date)}: ${D.count(tightCount.toLong())} of ${D.count(all.toLong())} stocks (${D.pc(tightCount * 100.0 / all)}) sit in the 2% or 5% band and made ${D.pc(tightTurn / total * 100)} of stock turnover; " +
                count.map { (b, n) -> "${name(b)} ${D.count(n.toLong())}" }.joinToString(", ") + ". Source: NSE Archives.")
    }
}

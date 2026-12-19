package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.term.J.a
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.J.s
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/** Shared readers for NSE's market feeds used by the report, pre-open, sector and watch features. Pure. */
object Nse {
    data class Index(val name: String, val group: String, val last: Double, val change: Double, val m1: Double?, val y1: Double?, val up: Int?, val down: Int?, val pe: String)
    data class Move(val symbol: String, val price: Double, val change: Double, val prev: Double?, val note: String = "")

    fun indices(json: String): List<Index> = J.arr(json, "data").mapNotNull { o ->
        Index(o.s("index"), o.s("key"), o.d("last") ?: return@mapNotNull null, o.d("percentChange") ?: return@mapNotNull null, o.d("perChange30d"), o.d("perChange365d"),
            o.s("advances").toIntOrNull(), o.s("declines").toIntOrNull(), o.s("pe"))
    }

    /** live-analysis-variations (gainers / "loosers") → one index's list, e.g. key "NIFTY". */
    fun variations(json: String, key: String = "NIFTY"): List<Move> = J.obj(json)?.o(key)?.a("data").orEmpty().mapNotNull { o ->
        Move(o.s("symbol"), o.d("ltp") ?: return@mapNotNull null, o.d("perChange") ?: o.d("net_price") ?: return@mapNotNull null, o.d("prev_price"), o.s("turnover").takeIf { it.isNotBlank() }?.let { "₹$it traded" }.orEmpty())
    }

    /** An index's constituents with today's move (NextApi heatmap or heatmap-symbols). */
    fun constituents(json: String): List<Move> = (J.arr(json, "data").ifEmpty { J.arr(json) }).mapNotNull { o ->
        val p = o.d("lastPrice") ?: return@mapNotNull null
        val ch = o.d("pchange") ?: o.d("pChange") ?: return@mapNotNull null
        Move(o.s("symbol"), p, ch, if (ch > -100) p / (1 + ch / 100) else null)
    }

    data class Flow(val who: String, val buy: Double, val sell: Double, val net: Double, val date: String)
    fun fiiDii(json: String): List<Flow> = J.arr(json).mapNotNull { o -> Flow(o.s("category"), o.d("buyValue") ?: return@mapNotNull null, o.d("sellValue") ?: return@mapNotNull null, o.d("netValue") ?: return@mapNotNull null, o.s("date")) }

    /** Readable sector names: "NIFTY FINANCIAL SERVICES 25/50" → "Financial Services 25/50". */
    fun short(index: String) = index.removePrefix("NIFTY ").removePrefix("Nifty ").removeSuffix(" INDEX").lowercase().split(' ').joinToString(" ") { w ->
        when (w) { "it", "psu", "fmcg", "ex-bank", "reits", "bank" -> w.uppercase().replace("BANK", "Bank"); else -> w.replaceFirstChar { it.uppercase() } }
    }.replace("IT &", "IT &").replace("Oil & gas", "Oil & Gas")

    /** The headline sectors, in the order people look for them. */
    val SECTORS = listOf("NIFTY BANK", "NIFTY IT", "NIFTY AUTO", "NIFTY PHARMA", "NIFTY FMCG", "NIFTY METAL", "NIFTY REALTY", "NIFTY ENERGY", "NIFTY PSU BANK", "NIFTY PRIVATE BANK",
        "NIFTY FINANCIAL SERVICES", "NIFTY MEDIA", "NIFTY OIL & GAS", "NIFTY HEALTHCARE INDEX", "NIFTY CONSUMER DURABLES", "NIFTY CHEMICALS", "NIFTY CEMENT")

    fun heatmapPath(index: String) = "NextApi/apiClient/indexTrackerApi?functionName=getIndicesHeatMap&&index=" + com.quantonedge.app.ai.WebData.encode(index).replace("+", "%20")

    /** Members that rose, fell and were unchanged today for every index in allIndices, exactly as NSE counts them: name → (up, down, unchanged). */
    internal fun memberCounts(json: String): Map<String, Triple<Int, Int, Int>> = J.arr(json, "data").mapNotNull { o ->
        val up = o.s("advances").toIntOrNull() ?: return@mapNotNull null; val down = o.s("declines").toIntOrNull() ?: return@mapNotNull null
        o.s("index") to Triple(up, down, o.s("unchanged").toIntOrNull() ?: return@mapNotNull null)
    }.toMap()
}

/**
 * /report — the whole market on one card: index tape, key figures, breadth, sectors ranked,
 * Nifty 50 gainers and losers with sparklines, institutional flows, your stocks, and a written
 * read-out where every figure comes from the feeds.
 */
object MarketReportFeature : Feature {
    override val id = "report"
    override val usage = "/report"
    override val help = "Market report: indices, breadth, sectors, top gainers and losers, FII/DII flows, your stocks — one card"
    override val group = Group.MARKET
    override val method = "NSE's live index list (levels, changes, and how many members of each index rose or fell), its Nifty 50 gainers and losers, the previous session's FII/DII " +
        "cash-market figures and its market status; intraday sparklines, Sensex, USD/INR and gold come from the quote feed. India VIX is called low below 13 and high above 20. " +
        "Your stocks are priced from NSE's closing prices saved on this phone (live only when they're already among the day's public movers), so they never go into a request. " +
        "Nothing is estimated: a figure a feed does not send is left out."
    override val visuals = listOf(
        Visual("breadthbar", "Participation from large caps to small caps", ArtifactCatalog.Family.BREADTH,
            whenToUse = "Check whether today's move reached mid and small caps or stayed in the Nifty 50",
            decision = "Whether the day was a broad move or a narrow, index-heavy one",
            keywords = listOf("market report", "breadth", "participation", "midcap", "smallcap", "narrow rally")),
        Visual("block:bars", "Sectors ranked today in the report", ArtifactCatalog.Family.SECTORS, "Scan every headline sector's move today with its 1-month change", "Which sector to look into next"),
        Visual("block:movers", "Nifty 50 top gainers and losers", ArtifactCatalog.Family.SCREENER, "See the day's five biggest Nifty risers and fallers with their intraday path", "Which index stocks drove the day"),
    )
    override val triggers = listOf(Regex("""(?i)^(market (report|summary|today|update|overview)|how(?:'s| is) the market( (doing|today))?\??|what(?:'s| is) happening in the market\??)$"""))

    override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
        val idx = async { f.nse("allIndices") }
        val gain = async { f.nse("live-analysis-variations?index=gainers") }
        val lose = async { f.nse("live-analysis-variations?index=loosers") }
        val flows = async { f.nse("fiidiiTradeReact") }
        val status = async { f.nse("marketStatus") }
        val mine = (f.holdings.map { it.name } + f.watched).map { it.uppercase() }.distinct().take(8)
        val g = Nse.variations(gain.await()); val l = Nse.variations(lose.await())
        // only public symbols go to the quote feed; your stocks are priced from NSE's market history on the phone
        val sparkSyms = listOf("^NSEI", "^NSEBANK", "^BSESN", "USDINR=X", "GC=F") + (g.take(5) + l.take(5)).map { Sparks.feed(it.symbol) }
        val sparks = f.spark(sparkSyms.distinct())
        val panel = if (mine.isEmpty()) null else f.market(40)
        val yours = panel?.let { p -> mine.mapNotNull { sym -> Folio.localSpark(p, sym)?.let { sym to it } }.toMap() }.orEmpty()
        build(idx.await(), g, l, flows.await(), status.await(), sparks, mine, f.holdings.map { it.name.uppercase() }.toSet(), yours, panel?.dates?.lastOrNull())
    }

    private fun spark(sp: Map<String, Spark>, sym: String) = sp[Sparks.feed(sym)]
    private val TIERS = listOf("NIFTY 50" to "Nifty 50", "NIFTY NEXT 50" to "Next 50", "NIFTY MIDCAP 100" to "Midcap 100", "NIFTY SMALLCAP 100" to "Smallcap 100", "NIFTY 500" to "Nifty 500")

    /** Pure: every feed's text (or parsed list) → the report card. */
    fun build(indicesJson: String, gainers: List<Nse.Move>, losers: List<Nse.Move>, flowsJson: String, statusJson: String,
              sp: Map<String, Spark>, mine: List<String>, holdings: Set<String>, local: Map<String, Spark> = emptyMap(), localAsOf: java.time.LocalDate? = null): String {
        val idx = Nse.indices(indicesJson)
        val n50 = idx.firstOrNull { it.name == "NIFTY 50" } ?: return Card.error("Couldn't read NSE's index data right now. Try again in a moment.")
        fun i(n: String) = idx.firstOrNull { it.name == n }
        val bank = i("NIFTY BANK"); val vix = i("INDIA VIX"); val mid = i("NIFTY MIDCAP 100"); val small = i("NIFTY SMALLCAP 100"); val n500 = i("NIFTY 500")
        val sectors = Nse.SECTORS.mapNotNull { n -> i(n) }.sortedByDescending { it.change }
        val state = J.obj(statusJson)?.a("marketState")?.firstOrNull { it.s("market") == "Capital Market" }
        val open = state?.s("marketStatus")?.equals("Open", true) == true
        val asOf = state?.s("tradeDate").orEmpty()
        val flows = Nse.fiiDii(flowsJson)
        val fii = flows.firstOrNull { it.who.startsWith("FII") }; val dii = flows.firstOrNull { it.who.startsWith("DII") }
        val sensex = sp["^BSESN"]; val usd = sp["USDINR=X"]; val gold = sp["GC=F"]

        val card = Card("Market report · ${if (open) "live" else "last close"}${if (asOf.isNotBlank()) " · $asOf" else ""}", if (n50.change >= 0) "green" else "red")
            .headline("Nifty 50 " + N.num(n50.last), "${N.pct(n50.change, 2)} today · Bank Nifty ${bank?.let { N.pct(it.change, 2) } ?: "—"} · VIX ${vix?.let { N.num(it.last) } ?: "—"}", N.tone(n50.change))
            .tape(listOfNotNull(
                Card.Tick("NIFTY", N.num(n50.last), n50.change), bank?.let { Card.Tick("BANKNIFTY", N.num(it.last), it.change) },
                sensex?.last?.let { Card.Tick("SENSEX", N.num(it), sensex.change) }, mid?.let { Card.Tick("MIDCAP 100", N.num(it.last), it.change) },
                small?.let { Card.Tick("SMALLCAP 100", N.num(it.last), it.change) }, vix?.let { Card.Tick("INDIA VIX", N.num(it.last), it.change) },
                usd?.last?.let { Card.Tick("USD/INR", N.num(it), usd.change) }, gold?.last?.let { Card.Tick("GOLD $/oz", N.num(it, 0), gold.change) }) +
                sectors.take(3).map { Card.Tick(Nse.short(it.name).uppercase(), N.num(it.last, 0), it.change) })
            .kpis(listOfNotNull(
                Card.Kpi("NIFTY 50", N.num(n50.last), n50.change, n50.pe.takeIf { it.isNotBlank() }?.let { "P/E $it" }.orEmpty()), bank?.let { Card.Kpi("BANK NIFTY", N.num(it.last), it.change) },
                vix?.let { Card.Kpi("INDIA VIX", N.num(it.last), it.change, "fear gauge") },
                mid?.let { Card.Kpi("MIDCAP 100", N.num(it.last, 0), it.change) }, small?.let { Card.Kpi("SMALLCAP 100", N.num(it.last, 0), it.change) },
                usd?.last?.let { Card.Kpi("USD / INR", N.num(it), usd.change) }))
        val counts = Nse.memberCounts(indicesJson)
        val tiers = TIERS.mapNotNull { (name, short) -> val ix = i(name) ?: return@mapNotNull null; val (u, dn, fl) = counts[name] ?: return@mapNotNull null
            if (u + dn + fl == 0) null else Pulse.breadthRow(short, u, dn, fl, ix.change, "$u of ${u + dn + fl} members rose") }
        if (tiers.size >= 2) card.viz("breadthbar", 60 + tiers.size * 26, Pulse.breadthbar("Index", "Share of members", "Index today", tiers),
            "Each bar: the share of an index's members that rose (green), were unchanged (grey) or fell (red) today, counts at both ends; right: the index's own change. Large caps on top, small caps below. Tap a bar.")
        else counts["NIFTY 500"]?.let { (u, dn, fl) -> if (u + dn + fl > 0) card.breadth("Breadth · Nifty 500", u, dn, fl) }
        if (sectors.isNotEmpty()) card.bars("Sectors today", sectors.map { Card.Bar(Nse.short(it.name), it.change, it.m1?.let { m -> "1 month ${N.pct(m)}" }.orEmpty()) })
        fun movers(list: List<Nse.Move>) = list.take(5).map { m -> val s = spark(sp, m.symbol)
            Card.Mover(m.symbol, m.note, m.price, m.change, s?.closes.orEmpty(), s?.prevClose ?: m.prev, m.symbol.uppercase() in holdings) }
        card.movers("Top gainers · Nifty 50", movers(gainers), "up").movers("Top losers · Nifty 50", movers(losers), "down")
        if (fii != null || dii != null) card.section("Institutional flows · ${fii?.date ?: dii?.date}").kpis(listOfNotNull(
            fii?.let { Card.Kpi("FII / FPI NET", N.cr(it.net), null, "bought ${N.cr(it.buy)} · sold ${N.cr(it.sell)}") },
            dii?.let { Card.Kpi("DII NET", N.cr(it.net), null, "bought ${N.cr(it.buy)} · sold ${N.cr(it.sell)}") }))
        // live when the stock is already in a public list above; otherwise its last NSE close and the month's closes from the phone
        val yours = mine.mapNotNull { sym -> val live = spark(sp, sym); val s = live ?: local[sym] ?: return@mapNotNull null
            val who = if (sym in holdings) "your holding" else "you looked at it"
            Card.Mover(sym, if (live != null || localAsOf == null) who else "$who · close ${Sec.d(localAsOf)}", s.last, s.change, s.closes, if (live != null) s.prevClose else null, sym in holdings) }
        card.movers("Your stocks", yours)

        // The read-out: plain sentences, every figure from the data above.
        val best = sectors.firstOrNull(); val worst = sectors.lastOrNull()
        val read = buildString {
            append("Nifty 50 ${if (open) "is" else "closed"} at ${N.num(n50.last)} (${N.pct(n50.change, 2)})")
            bank?.let { append(", Bank Nifty ${N.pct(it.change, 2)}") }; append(". ")
            if (n500?.up != null && n500.down != null) append("Breadth is ${if (n500.up > n500.down) "positive" else if (n500.down > n500.up) "negative" else "even"}: ${n500.up} of the Nifty 500 up, ${n500.down} down. ")
            if (best != null && worst != null && best != worst) append("${Nse.short(best.name)} leads (${N.pct(best.change, 2)}); ${Nse.short(worst.name)} lags (${N.pct(worst.change, 2)}). ")
            listOfNotNull(gainers.firstOrNull()?.let { "top Nifty gainer ${it.symbol} ${N.pct(it.change, 2)}" }, losers.firstOrNull()?.let { "top loser ${it.symbol} ${N.pct(it.change, 2)}" })
                .takeIf { it.isNotEmpty() }?.let { append(it.joinToString(", ").replaceFirstChar(Char::uppercase) + ". ") }
            if (fii != null && dii != null) append("On ${fii.date}, FIIs were net ${if (fii.net >= 0) "buyers" else "sellers"} of ${N.cr(kotlin.math.abs(fii.net))} and DIIs net ${if (dii.net >= 0) "buyers" else "sellers"} of ${N.cr(kotlin.math.abs(dii.net))}. ")
            vix?.let { append("India VIX is ${N.num(it.last)}") ; append(if (it.last < 13) ", low — the market expects calm" else if (it.last > 20) ", high — the market expects big swings" else ", in its usual range"); append(". ") }
            append("Source: NSE${if (sp.isNotEmpty()) " and Yahoo Finance (prices may be delayed)" else ""}.")
        }
        return card.sources(*listOfNotNull("NSE", if (sp.isNotEmpty()) "Yahoo Finance" else null).toTypedArray()).pills("/sectormovers", "/heatmap", "/preopen", "/watch", "/calendar").put("nifty", n50.last).put("nifty_change", n50.change).json(read)
    }
}

/** /sectormovers — every sector's move, with its top gainers and losers today. */
object SectorMoversFeature : Feature {
    override val id = "sectormovers"
    override val usage = "/sectormovers"
    override val help = "Sector-wise top gainers and losers: each sector's move with its best and worst stocks"
    override val group = Group.MARKET
    override val method = "Each sector's move is its NSE index's change today (from NSE's index list); its members and their moves come from NSE's index heat-map feed, one request per sector. " +
        "The bars count members that rose, fell or were unchanged. If the index list is unavailable, a sector's move is the plain average of its members and is labelled so."
    override val visuals = listOf(
        Visual("breadthbar", "Sector moves and how many members joined", ArtifactCatalog.Family.SECTORS,
            whenToUse = "Rank ten NSE sectors by today's move and see how many of each sector's stocks rose or fell",
            decision = "Which sector moves are broad and which hang on one or two stocks",
            keywords = listOf("sector movers", "sector wise", "participation", "gainers by sector", "breadth")),
        Visual("block:movers", "Leaders and laggards inside each sector", ArtifactCatalog.Family.SECTORS, "Read each sector's two best and two worst stocks today", "Which stocks to open inside a moving sector"),
    )
    override val triggers = listOf(Regex("""(?i)\bsector(?:-| )?wise\b|\b(gainers|losers) (by|in each|per) sector"""))
    private val SECTORS = listOf("NIFTY BANK", "NIFTY IT", "NIFTY AUTO", "NIFTY PHARMA", "NIFTY FMCG", "NIFTY METAL", "NIFTY REALTY", "NIFTY ENERGY", "NIFTY PSU BANK", "NIFTY MEDIA")

    override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
        val idx = async { f.nse("allIndices") }
        // a few at a time: each sector is one page load
        val members = SECTORS.chunked(4).flatMap { batch -> batch.map { s -> async { s to f.nse(Nse.heatmapPath(s)) } }.map { it.await() } }.toMap()
        build(idx.await(), members, f.holdings.map { it.name.uppercase() }.toSet() + f.watched)
    }

    fun build(indicesJson: String, members: Map<String, String>, mine: Set<String> = emptySet()): String {
        val idx = Nse.indices(indicesJson).associateBy { it.name }
        // without the index list a sector's move is the plain average of its members, and every place that prints it says so
        val official = members.keys.any { it in idx }
        val rows = members.mapNotNull { (sector, json) ->
            val m = Nse.constituents(json).sortedByDescending { it.change }
            if (m.isEmpty()) null else Triple(sector, idx[sector]?.change ?: m.map { it.change }.average(), m)
        }.sortedByDescending { it.second }
        if (rows.isEmpty()) return Card.error("Couldn't read sector data from NSE right now. Try again in a moment.")
        val up = rows.count { it.second > 0 }
        fun how(sector: String) = if (sector in idx) "" else " (member average)"
        val card = Card("Sector movers · ${rows.size} sectors", if (up * 2 >= rows.size) "green" else "red")
            .headline("$up of ${rows.size} sectors up", "Best ${Nse.short(rows.first().first)} ${N.pct(rows.first().second, 2)} · worst ${Nse.short(rows.last().first)} ${N.pct(rows.last().second, 2)}" +
                (if (official) "" else " · averages of members, NSE's index list was unavailable"), N.tone(rows.sumOf { it.second }))
            .viz("breadthbar", 60 + rows.size * 24, Pulse.breadthbar("Sector", "Share of members", if (official) "Sector today" else "Member average", rows.map { (sector, ch, m) ->
                Pulse.breadthRow(Nse.short(sector), m.count { it.change > 0 }, m.count { it.change < 0 }, m.count { it.change == 0.0 }, ch,
                    "best ${m.first().symbol} ${N.pct(m.first().change, 2)} · worst ${m.last().symbol} ${N.pct(m.last().change, 2)}") }),
                "Sectors, best to worst today. Each bar: the share of the sector's stocks that rose (green), were unchanged (grey) or fell (red), counts at both ends; right: the " +
                    (if (official) "sector index's change" else "average change of its members") + ". Tap a bar for its best and worst stock.")
        for ((sector, ch, m) in rows) {
            val best = m.take(2); val worst = m.takeLast(2).reversed().filter { it !in best }
            card.movers("${Nse.short(sector)} ${N.pct(ch, 2)}${how(sector)}", (best + worst).map { s -> Card.Mover(s.symbol, if (s in best) "leading" else "lagging", s.price, s.change, emptyList(), null, s.symbol.uppercase() in mine) }, N.tone(ch))
        }
        val read = "${rows.size} sectors: $up up. ${Nse.short(rows.first().first)} leads at ${N.pct(rows.first().second, 2)} (best stock ${rows.first().third.first().symbol} ${N.pct(rows.first().third.first().change, 2)}); " +
            "${Nse.short(rows.last().first)} lags at ${N.pct(rows.last().second, 2)} (weakest ${rows.last().third.last().symbol} ${N.pct(rows.last().third.last().change, 2)}). Source: NSE."
        return card.sources("NSE").pills("/report", "/heatmap NIFTY ${rows.first().first.removePrefix("NIFTY ")}", "/heatmap NIFTY ${rows.last().first.removePrefix("NIFTY ")}", "/preopen").json(read)
    }
}

/** /preopen — the 9:00–9:08 pre-open session for F&O stocks: indicative opening prices, breadth, biggest gaps. */
object PreopenFeature : Feature {
    override val id = "preopen"
    override val usage = "/preopen"
    override val help = "Pre-open session: indicative opening prices, gap-ups and gap-downs in F&O stocks"
    override val group = Group.MARKET
    override val method = "NSE's pre-open call auction for F&O stocks (9:00–9:08 IST): each stock's indicative equilibrium price against its previous close, and the rupee value matched " +
        "at that price. The map shows the $TILES stocks with the most value matched; the bars count stocks in each half-percent band of the indicated move."
    override val visuals = listOf(
        Visual("treemap", "Pre-open map: value matched and the gap", ArtifactCatalog.Family.MICRO,
            whenToUse = "Before 9:15, see where the opening auction's money went and which way those stocks gap",
            decision = "Which gaps have real money behind them at the open",
            keywords = listOf("pre-open", "preopen", "gap up", "gap down", "opening", "auction")),
        Visual("divbars", "How wide the opening gaps are", ArtifactCatalog.Family.BREADTH,
            whenToUse = "Count F&O stocks by the size of their indicated opening move, in half-percent bands",
            decision = "Whether the open is a mild drift or a broad gap in one direction",
            keywords = listOf("gap", "opening move", "distribution", "pre-open breadth")),
        Visual("block:movers", "Biggest gap-ups and gap-downs", ArtifactCatalog.Family.TECHNICAL, "List the F&O stocks indicated to open furthest from their previous close", "Which opening gaps to watch at 9:15"),
    )
    override val triggers = listOf(Regex("""(?i)\bpre[- ]?open(ing)?\b|\bgap (up|down)s?\b"""))

    private const val TILES = 20

    override suspend fun run(arg: String, f: Fetch): String = build(f.nse("market-data-pre-open?key=FO"), f.holdings.map { it.name.uppercase() }.toSet() + f.watched)

    fun build(json: String, mine: Set<String> = emptySet()): String {
        val o = J.obj(json)
        val rows = J.arr(json, "data").mapNotNull { r -> r.o("metadata")?.let { m ->
            Nse.Move(m.s("symbol"), m.d("iep")?.takeIf { it > 0 } ?: m.d("lastPrice") ?: return@mapNotNull null, m.d("pChange") ?: return@mapNotNull null, m.d("previousClose"),
                m.d("finalQuantity")?.let { q -> "${com.quantonedge.app.Fmt.amount(q)} shares matched" }.orEmpty()) } }
        if (o == null || rows.isEmpty()) return Card.error("No pre-open data right now. NSE's pre-open runs 9:00–9:08 IST on trading days; the figures stay up until the next session.")
        val up = o.d("advances")?.toInt() ?: rows.count { it.change > 0 }; val down = o.d("declines")?.toInt() ?: rows.count { it.change < 0 }; val flat = o.d("unchanged")?.toInt() ?: rows.count { it.change == 0.0 }
        val matched = J.arr(json, "data").mapNotNull { r -> r.o("metadata")?.let { m -> m.d("totalTurnover")?.takeIf { it > 0 }?.let { m.s("symbol") to it } } }.toMap()
        val tiles = rows.mapNotNull { r -> matched[r.symbol]?.let { r to it } }.sortedByDescending { it.second }.take(TILES)
        val bands = BANDS.map { b -> Triple(b.label, b.tone, rows.count { b.has(it.change) }) }.dropWhile { it.third == 0 }.dropLastWhile { it.third == 0 }
        val sorted = rows.sortedByDescending { it.change }
        val when_ = o.s("timestamp")
        fun mv(m: Nse.Move) = Card.Mover(m.symbol, m.note, m.price, m.change, emptyList(), m.prev, m.symbol.uppercase() in mine)
        val avg = rows.map { it.change }.average()
        val yours = rows.filter { it.symbol.uppercase() in mine }
        return Card("Pre-open · F&O stocks${if (when_.isNotBlank()) " · $when_" else ""}", if (up >= down) "green" else "red")
            .headline("$up gap up · $down gap down", "Average indicated move ${N.pct(avg, 2)} across ${rows.size} stocks", N.tone(avg))
            .breadth("Pre-open breadth", up, down, flat)
            .also { c -> if (tiles.size >= 4) c.viz("treemap", 260, mapOf("items" to tiles.map { (r, value) -> mapOf("label" to r.symbol, "value" to value, "change" to r.change, "price" to r.price, "mine" to (r.symbol.uppercase() in mine)) }),
                "The ${tiles.size} stocks with the most rupee value matched in the pre-open auction: a bigger tile matched more (sizes are compressed so small names stay readable). " +
                    "Colour: indicated opening move against the previous close (%). ★ marks your stocks. Tap a tile.") }
            .viz("divbars", Pulse.height(bands.size), Pulse.divbars("", "Number of stocks", "Gap", bands.map { (label, tone, n) -> Pulse.bar(label, n.toDouble(), tone) }, listOf("Up", "Down", "Flat"), 0),
                "Bars: how many of the ${rows.size} stocks are indicated to open in each half-percent band, measured from the previous close. Green: gap up; red: gap down; blue: unchanged.")
            .movers("Biggest gap-ups", sorted.filter { it.change > 0 }.take(5).map(::mv), "up").movers("Biggest gap-downs", sorted.filter { it.change < 0 }.takeLast(5).reversed().map(::mv), "down")
            .movers("Your stocks in pre-open", yours.map(::mv))
            .note("Indicative equilibrium prices (IEP) from the call auction; the market opens at 9:15 and prices can move away from these.")
            .sources("NSE").pills("/report", "/sectormovers", "/heatmap")
            .json("Pre-open (F&O stocks): $up indicated up and $down down, average ${N.pct(avg, 2)}. Biggest gap-up ${sorted.first().symbol} ${N.pct(sorted.first().change, 2)}, biggest gap-down ${sorted.last().symbol} ${N.pct(sorted.last().change, 2)}. Source: NSE.")
    }
}

/** One half-percent band of an indicated opening move. */
private class Band(val label: String, val tone: String, val has: (Double) -> Boolean)
/** Every move falls in exactly one band; widest gap up first. */
private val BANDS = listOf(
    Band("above +2%", "up") { it >= 2 }, Band("+1.5% to +2%", "up") { it >= 1.5 && it < 2 }, Band("+1% to +1.5%", "up") { it >= 1 && it < 1.5 },
    Band("+0.5% to +1%", "up") { it >= 0.5 && it < 1 }, Band("0 to +0.5%", "up") { it > 0 && it < 0.5 }, Band("unchanged", "flat") { it == 0.0 },
    Band("−0.5% to 0", "down") { it < 0 && it > -0.5 }, Band("−1% to −0.5%", "down") { it <= -0.5 && it > -1 }, Band("−1.5% to −1%", "down") { it <= -1 && it > -1.5 },
    Band("−2% to −1.5%", "down") { it <= -1.5 && it > -2 }, Band("below −2%", "down") { it <= -2 })

/** /watch [symbols] — the stocks you type (live), or those you've looked at in chat plus your holdings (from NSE closes on the phone, never sent). */
object WatchFeature : Feature {
    override val id = "watch"
    override val usage = "/watch"
    override val help = "Your watch list, or any symbols you type: today's move, the session's path and who is holding gains"
    override val group = Group.PORTFOLIO
    override val method = "Symbols you type: five-minute prices for the current (or last) session and the previous close, from the quote feed, for up to 20 symbols. " +
        "Your remembered list and holdings: the last month of NSE closing prices already saved on this phone — they are never sent anywhere. " +
        "Change is the latest price against the close before it. Place in range is where the latest price sits between the lowest and highest price shown (0% = the low, 100% = the high)."
    override val visuals = listOf(
        Visual("tickerwall", "Watch wall: today's move and path per stock", ArtifactCatalog.Family.COMPARISON,
            whenToUse = "Put several stocks side by side for the session: change, last price and the intraday path",
            decision = "Which of the names you follow needs attention today", arg = EXAMPLE,
            keywords = listOf("watch list", "watchlist", "wall", "today", "intraday", "sparkline")),
        Visual("quadrant", "Up or down today, and is it holding", ArtifactCatalog.Family.COMPARISON,
            whenToUse = "Place each stock by today's change and by where its last price sits in the day's range",
            decision = "Which gainers are fading and which losers are recovering into the close", arg = EXAMPLE,
            keywords = listOf("day range", "fading", "recovering", "closing strong", "intraday")),
    )
    override val triggers = listOf(Regex("""(?i)^(my )?(watch ?list|stocks i (looked at|watch(ed)?))\??$"""))

    private const val EXAMPLE = "RELIANCE HDFCBANK INFY TCS ITC TATASTEEL"
    private val SYMBOL = Regex("""[A-Z][A-Z0-9&\-]{0,14}""")

    override suspend fun run(arg: String, f: Fetch): String {
        val held = f.holdings.map { it.name.uppercase() }
        val typed = arg.uppercase().split(Regex("""[\s,]+""")).map { it.removePrefix("@") }.filter { SYMBOL.matches(it) }.distinct().take(20)
        val syms = typed.ifEmpty { (f.watched + held).map { it.uppercase() }.distinct().take(20) }
        if (syms.isEmpty()) return Card.error("Nothing to watch yet. Look at a stock first — e.g. /price INFY or /chart TCS — and it will appear here, or type the symbols: /watch INFY TCS.", "/watch $EXAMPLE")
        // symbols you type are looked up live; your remembered list and holdings are priced on the phone and never sent
        if (typed.isNotEmpty()) return card(syms, f.spark(syms.map { Sparks.feed(it) }), held.toSet(), typed = true)
        val p = f.market(40) ?: return Card.error("Your watch list is priced from NSE's closing prices saved on this phone, so your stocks never go into a request. " +
            "Download them first with /data update — or type symbols to look up live: /watch INFY TCS.", "/data update", "/watch $EXAMPLE")
        return card(syms, syms.mapNotNull { s -> Folio.localSpark(p, s)?.let { Sparks.feed(s) to it } }.toMap(), held.toSet(), typed = false, asOf = p.dates.lastOrNull())
    }

    /** Pure: the remembered watch list and its quotes → card. */
    fun build(syms: List<String>, sp: Map<String, Spark>, held: Set<String>): String = card(syms, sp, held, typed = false)

    /** [typed]: the symbols came with the command rather than from the remembered list. [asOf]: priced from the phone's NSE closes up to that day (null = live session prices). */
    private fun card(syms: List<String>, sp: Map<String, Spark>, held: Set<String>, typed: Boolean, asOf: java.time.LocalDate? = null): String {
        val rows = syms.mapNotNull { s -> sp[Sparks.feed(s)]?.let { k -> s to k } }
        if (rows.isEmpty()) return Card.error(if (typed) "Couldn't get prices for ${syms.joinToString(", ")} right now. Check the symbols (NSE codes like INFY, HDFCBANK)." else "None of your watch list is in NSE's price history on this phone. Refresh it with /data update.")
        val ch = rows.mapNotNull { it.second.change }
        val up = ch.count { it > 0 }; val down = ch.count { it < 0 }
        val sorted = rows.sortedByDescending { it.second.change ?: -999.0 }
        val what = if (typed) "Watching" else "Watch list"
        val card = Card("$what · ${rows.size} stocks", if (up >= down) "green" else "red")
            .headline("$up up · $down down", "Best ${sorted.first().first} ${sorted.first().second.change?.let { N.pct(it, 2) } ?: "—"} · worst ${sorted.last().first} ${sorted.last().second.change?.let { N.pct(it, 2) } ?: "—"}", N.tone(ch.sum()))
            .tape(rows.map { (s, k) -> Card.Tick(s, k.last?.let { N.num(it) } ?: "—", k.change) })
        val cols = if (sorted.size <= 8) 2 else 3
        val wallRows = (sorted.size + cols - 1) / cols
        card.viz("tickerwall", (wallRows * (if (wallRows > 4) 58 else 72) + 18).coerceIn(120, 440), mapOf("cols" to cols, "legend" to listOf(if (asOf == null) "Price through the session" else "Closes over the last month", "Previous close"), "items" to sorted.map { (s, k) ->
            mapOf("label" to s, "change" to k.change?.let(Pulse::round2), "value" to k.last?.let { "₹" + N.num(it) }, "spark" to k.closes, "base" to k.prevClose, "mine" to (s in held),
                "note" to k.prevClose?.let { "previous close ₹" + N.num(it) }) }),
            (if (asOf == null) "One tile per stock, best to worst: change against the previous close, last price, and the session's five-minute prices with the previous close dashed. "
            else "One tile per stock, best to worst: the change on ${Sec.d(asOf)} against the close before, that close, and the last month's NSE closes with the previous close dashed. ") +
                "A deeper tint is a bigger move; each tile has its own price scale. ★ marks your holdings. Tap a tile.")
        // where the last price sits between the session's lowest and highest five-minute close
        val placed = sorted.mapNotNull { (s, k) -> val c = k.change ?: return@mapNotNull null; val last = k.last ?: return@mapNotNull null
            if (k.closes.size < 6) return@mapNotNull null
            val lo = minOf(k.closes.min(), last); val hi = maxOf(k.closes.max(), last)
            if (hi <= lo) null else mapOf("label" to s, "x" to Pulse.round2(c), "y" to Pulse.round2((last - lo) / (hi - lo) * 100), "note" to "${if (asOf == null) "session" else "month"} ₹${N.num(lo)} – ₹${N.num(hi)} · last ₹${N.num(last)}") }
        if (placed.size >= 3) card.viz("quadrant", 260, mapOf("xLabel" to if (asOf == null) "Change today" else "Change on the day", "yLabel" to if (asOf == null) "Place in day's range" else "Place in month's range", "xUnit" to "%", "yUnit" to "%", "xMid" to 0, "yMid" to 50,
            "quads" to listOf("Down · recovering", "Up · holding", "Down · at lows", "Up · fading"), "points" to placed),
            if (asOf == null) "Each dot is a stock: right = up on the day, higher = last price nearer the session's high (100%) than its low (0%). Tap a dot for the session's range."
            else "Each dot is a stock: right = up on the day, higher = latest close nearer the month's highest close (100%) than its lowest (0%). Tap a dot for the range.")
        return card
            .movers(null, sorted.map { (s, k) -> Card.Mover(s, if (s in held) "your holding" else if (typed) "" else "you looked at it", k.last, k.change, k.closes, k.prevClose, s in held) })
            .note(if (typed) "Prices may be delayed." else "Stocks you've asked about in chat are remembered on this phone (up to ${com.quantonedge.app.ai.WatchStore.MAX}). " +
                "They and your holdings are priced from NSE's closing prices saved here${asOf?.let { " (to ${Sec.d(it)})" }.orEmpty()}, so none of them goes into a request.")
            .sources(if (asOf == null) "Yahoo Finance" else "NSE closing prices (saved on this phone)").pills("/report", "/chart ${sorted.first().first} 1m", "/events ${sorted.first().first}", "/sectormovers")
            .json("${if (typed) "Watching ${rows.size} stocks" else "Your watch list"}: $up of ${rows.size} up ${asOf?.let { "on " + Sec.d(it) } ?: "today"}. Best ${sorted.first().first} ${sorted.first().second.change?.let { N.pct(it, 2) } ?: "—"}, worst ${sorted.last().first} ${sorted.last().second.change?.let { N.pct(it, 2) } ?: "—"}. Source: ${if (asOf == null) "Yahoo Finance (may be delayed)" else "NSE closing prices saved on this phone"}.")
    }
}

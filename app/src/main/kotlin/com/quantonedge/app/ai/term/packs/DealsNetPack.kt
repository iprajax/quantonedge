package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.DealsNet.cr
import com.quantonedge.app.ai.term.packs.DealsNet.plural
import com.quantonedge.app.ai.term.packs.DealsNet.share
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max

/** Bulk and block deals as a network: which clients traded which stocks, how big, and on which side. */
object DealsNetPack : Pack {
    override val name = "Deals network"
    override val features: List<Feature> = listOf(
        DealsNetGraph, DealsNetDealers, DealsNetHeat, DealsNetSize, DealsNetSankey, DealsNetSide, DealsNetRepeat, DealsNetValue,
    )
}

private const val LATEST = "NSE's bulk-deal and block-deal lists for the latest session (the exchange's archive files; its large-deal snapshot when those cannot be read). "
private const val PAST = "With a symbol: NSE's deal history for that stock over the past year, or a shorter look-back when the year holds more rows than NSE's list returns (${DealsNet.CAP}). "
private const val PRICES = "Closing price, previous close and shares traded come from NSE's full bhavcopy for the same day; a stock that opened more than ${DealsNet.BAND}% away from its previous close " +
    "(the widest daily price band: a bonus, split or listing day) has no comparable previous close and is left out of price-change charts. "

private fun sides(bought: Double, sold: Double) = listOfNotNull(
    bought.takeIf { it > 0 }?.let { "bought ${Flows.rupees(it)}" }, sold.takeIf { it > 0 }?.let { "sold ${Flows.rupees(it)}" }).joinToString(" · ")
private fun side(net: Double) = if (net > 0) "Bought" else if (net < 0) "Sold" else "Both ways"
private fun one(v: Double) = Flows.round(v, 1)
private fun pc(v: Double) = String.format(Locale.US, "%.1f%%", v)

/** A caption sentence naming the dealt stocks whose previous close is not comparable ("" when there are none). */
private fun leftOut(symbols: List<String>, stats: Map<String, DealsNet.Day>): String {
    val odd = symbols.filter { sym -> stats[sym]?.let { it.change == null } == true }
    return if (odd.isEmpty()) "" else " ${odd.joinToString(", ")} ${if (odd.size == 1) "is" else "are"} left out: no comparable previous close (opened more than ${DealsNet.BAND}% away from it)."
}

/** /dealnet [symbol] — the latest session's deals as a client ↔ stock network. */
object DealsNetGraph : Feature {
    override val id = "dealnet"
    override val usage = "/dealnet [symbol]"
    override val help = "Bulk and block deals as a network: which clients traded which stocks, and on which side"
    override val group = Group.MARKET
    override val method = LATEST + DealsNet.METHOD + " The network draws the largest client–stock links; with a symbol it keeps that stock's clients and whatever else they dealt in."
    override val triggers = listOf(Regex("""(?i)\bdeals? network\b"""), Regex("""(?i)\bwho traded what\b"""))
    override val visuals = listOf(
        Visual("network", "Client–stock deal network", Family.FLOWS, "See which clients sit behind the day's bulk and block deals and what else each of them traded",
            "Which deals left a one-way position and which are trading churn", keywords = listOf("bulk deal", "block deal", "network", "clients", "who bought", "who sold")),
        Visual("netbars", "Named clients per dealt stock", Family.MICRO, "Check how crowded a stock's deal list was before reading anything into it",
            "Whether a stock's deals are one investor or a trading crowd", keywords = listOf("crowded", "clients", "bulk deal", "how many")),
        Visual("block:table", "Largest positions left by the day's deals", Family.FLOWS, "Read the biggest positions named clients were left with after the session",
            "Which client and stock to look into next"),
    )
    private const val MAX_LINKS = 40

    override suspend fun run(arg: String, f: Fetch): String = DealsNet.session(f) { s ->
        val book = s.book
        val focus = arg.trim().takeIf { it.isNotEmpty() }?.let { f.resolve(it) ?: it.uppercase() }
        val crowd = book.links.filter { it.symbol == focus }.map { it.client }.toSet()
        val pool = if (focus == null) book.links else book.links.filter { it.client in crowd }
        if (pool.isEmpty()) return@session Card.error("NSE lists no bulk or block deal in $focus on ${s.day}. /dealsankey $focus looks back over the past year; /dealnet shows every stock dealt.", "/dealsankey $focus", "/dealnet")
        val shown = pool.sortedByDescending { it.gross }.take(MAX_LINKS)
        val stockSum = book.stocks.toMap(); val clientSum = book.clients.toMap()
        fun size(v: Double) = Flows.round(v / 1e7, 4)
        val nodes = shown.map { it.symbol }.distinct().map { sym -> val t = stockSum.getValue(sym)
            mapOf("id" to "s:$sym", "label" to sym, "kind" to "hub", "value" to size(t.gross), "color" to "blue",
                "note" to "${Flows.rupees(t.gross)} dealt by ${plural(t.links.size, "client")}<br>left one-way: ${sides(t.netBought, t.netSold).ifEmpty { "nothing" }}") } +
            shown.map { it.client }.distinct().map { c -> val t = clientSum.getValue(c)
                mapOf("id" to "c:$c", "label" to c, "short" to DealsNet.label(c, 12), "kind" to "leaf", "value" to size(t.gross), "color" to t.tone, "tag" to (t.tone != "muted"),
                    "note" to "${sides(t.bought, t.sold)}<br>in ${t.links.joinToString(", ") { it.symbol }}") }
        val lines = shown.map { l -> mapOf("a" to "c:${l.client}", "b" to "s:${l.symbol}", "value" to size(l.gross), "color" to l.tone, "note" to sides(l.bought, l.sold)) }
        val busy = book.stocks.filter { (sym, _) -> pool.any { it.symbol == sym } }.sortedByDescending { it.second.links.size }.take(10)
        val left = pool.sortedByDescending { abs(it.net) }.take(6)
        val top = left.first()
        val multi = book.clients.count { (_, t) -> t.links.size > 1 }
        val pooled = DealsNet.Sum(pool)

        val card = Card(listOfNotNull(focus, "Deal network", s.day).joinToString(" · "), "violet")
        if (focus == null) card.headline("${book.clients.size} clients ↔ ${book.stocks.size} stocks",
            "${plural(book.links.size, "client–stock link")} · ${plural(multi, "client")} dealt in more than one stock · ${Flows.rupees(book.all.gross)} disclosed, ${share(book.all.roundTrip, book.all.gross)} of it round trips")
        else card.headline("$focus: ${plural(crowd.size, "client")}",
            "who dealt in ${plural(pool.map { it.symbol }.distinct().size, "stock")} that day · ${Flows.rupees(stockSum.getValue(focus).gross)} of $focus disclosed, ${share(stockSum.getValue(focus).roundTrip, stockSum.getValue(focus).gross)} of it round trips")
        card.viz("network", 340, mapOf("hubLabel" to "stock", "leafLabel" to "client", "sizeLabel" to "size = deal value",
            "legend" to listOf(listOf("bought only", "green"), listOf("sold only", "red"), listOf("both ways", "muted")), "nodes" to nodes, "links" to lines),
            "Squares are stocks, circles are clients; size grows with deal value. A green line means the client only bought that stock, red only sold, grey bought and sold it the same day." +
                (if (shown.size < pool.size) " The ${shown.size} largest of ${pool.size} links are drawn." else "") + " Tap a node or a line.")
        card.viz("netbars", 56 + busy.size * 24, mapOf("unit" to "", "horizontal" to true, "color" to "blue", "yLabel" to "Stock", "xLabel" to "Named clients",
            "items" to busy.map { (sym, t) -> mapOf("label" to sym, "value" to t.links.size, "note" to "${Flows.rupees(t.gross)} dealt") }),
            "How many named clients dealt in each stock on ${s.day}. One or two names is an investor's trade; a dozen is usually a trading crowd. Tap a bar.")
        card.table("Largest positions left after the session", listOf("Client", "Stock", "Side", "Net value"), left.map { l ->
            Card.TableRow(listOf(Flows.clip(l.client, 24), l.symbol, side(l.net), Flows.rupees(abs(l.net))), listOf("", "", N.tone(l.net), N.tone(l.net)), action = "/dealsankey ${l.symbol}") })
        if (focus == null) card.pills("/dealsankey", "/dealrepeat", "/dealers", "/dealvalue", "/deals")
        else card.pills("/dealsankey $focus", "/dealvalue $focus", "/dealheat $focus", "/deals $focus", "/dealnet")
        card.sources(s.source).put("as_on", s.day)
        card.json((if (focus == null) "On ${s.day} NSE's bulk and block deal lists name ${plural(book.clients.size, "client")} in ${plural(book.stocks.size, "stock")} (${plural(book.links.size, "client–stock link")}, ${Flows.rupees(book.all.gross)}); $multi dealt in more than one stock and ${share(book.all.roundTrip, book.all.gross)} of the value was bought and sold back the same day. "
        else "On ${s.day} ${plural(crowd.size, "client")} dealt in $focus; together they dealt ${Flows.rupees(pooled.gross)} across ${plural(pool.map { it.symbol }.distinct().size, "stock")}. ") +
            "Largest position left: ${top.client} ${side(top.net).lowercase()} ${Flows.rupees(abs(top.net))} of ${top.symbol}. Source: NSE.")
    }
}

/** /dealers [name] — the clients behind the latest session's deals, ranked; or one client's deals. */
object DealsNetDealers : Feature {
    override val id = "dealers"
    override val usage = "/dealers [client name]"
    override val help = "Most active clients in bulk and block deals: how much each dealt and what they were left holding"
    override val group = Group.MARKET
    override val method = LATEST + DealsNet.METHOD + " Clients are ranked by the value they dealt; a client's net is what it bought minus what it sold across its stocks. With a name, only clients whose name contains it."
    override val triggers = listOf(Regex("""(?i)\b(most active|top|biggest) deal (clients|buyers|sellers)\b"""))
    override val visuals = listOf(
        Visual("netbars", "Most active deal clients by value", Family.FLOWS, "See who accounted for most of the day's bulk and block deal value",
            "Whose names to recognise before reading the deal list", keywords = listOf("clients", "most active", "bulk deal", "who", "dealers")),
        Visual("divbars", "Clients' net positions from deals", Family.FLOWS, "Separate clients who took a position from those who bought and sold the same shares back",
            "Which clients ended the day net buyers or net sellers", keywords = listOf("net buyer", "net seller", "position", "bulk deal")),
        Visual("block:table", "Deal clients ranked with stocks and net", Family.FLOWS, "Scan the busiest clients with how many stocks they dealt in and their net",
            "Which client's deals to open next"),
    )

    override suspend fun run(arg: String, f: Fetch): String = DealsNet.session(f) { s -> if (arg.isBlank()) board(s) else client(s, arg.trim()) }

    private fun board(s: DealsNet.Session): String {
        val book = s.book; val active = book.clients.take(10)
        val positions = book.clients.filter { cr(it.second.net) != 0.0 }.sortedByDescending { abs(it.second.net) }.take(10).sortedByDescending { it.second.net }
        val (lead, t) = book.clients.first()
        val five = book.clients.take(5).sumOf { it.second.gross }
        return Card("Deal clients · ${s.day}", "violet")
            .headline(Flows.clip(lead, 34), "most active: ${Flows.rupees(t.gross)} in ${plural(t.links.size, "stock")}, net ${DealsNet.signed(t.net)} · top 5 of ${book.clients.size} clients dealt ${share(five, book.all.gross)} of the value")
            .viz("netbars", 56 + active.size * 24, mapOf("unit" to "₹ Cr", "horizontal" to true, "color" to "blue", "yLabel" to "Client", "xLabel" to "Bought + sold (₹ Cr)",
                "items" to active.zip(DealsNet.labels(active.map { it.first }, 18)) { (_, x), name -> mapOf("label" to name, "value" to cr(x.gross), "note" to plural(x.links.size, "stock")) }),
                "Value each client bought plus sold in bulk and block deals on ${s.day}, ₹ crore. One colour on purpose: being active says nothing about direction. Tap a bar.")
            .viz("divbars", 56 + positions.size * 24, mapOf("unit" to "₹ Cr", "digits" to 1, "yLabel" to "Client", "xLabel" to "Bought minus sold (₹ Cr)", "legend" to listOf("Net bought", "Net sold"),
                "items" to positions.zip(DealsNet.labels(positions.map { it.first }, 20)) { (_, x), name -> mapOf("label" to name, "value" to one(x.net / 1e7)) }),
                "What each client was left with: bought minus sold, ₹ crore. Clients who bought and sold the same shares back sit near zero and are not shown.")
            .table("Most active clients (tap for their deals)", listOf("Client", "Stocks", "Dealt", "Net"), book.clients.take(6).map { (c, x) ->
                Card.TableRow(listOf(Flows.clip(c, 24), x.links.size.toString(), Flows.rupees(x.gross), DealsNet.signed(x.net)), listOf("", "", "", N.tone(x.net)), action = "/dealers ${c.split(' ').take(2).joinToString(" ")}") })
            .pills("/dealnet", "/dealrepeat", "/dealsankey", "/dealside", "/deals")
            .sources(s.source).put("as_on", s.day)
            .json("On ${s.day} ${book.clients.size} clients are named in NSE's bulk and block deals. Most active: $lead, ${Flows.rupees(t.gross)} in ${plural(t.links.size, "stock")} (${sides(t.bought, t.sold)}). " +
                "The top 5 dealt ${share(five, book.all.gross)} of the ${Flows.rupees(book.all.gross)} disclosed. Source: NSE.")
    }

    private fun client(s: DealsNet.Session, query: String): String {
        val mine = s.book.links.filter { it.client.contains(query, ignoreCase = true) }.sortedByDescending { it.gross }
        if (mine.isEmpty()) return Card.error("No client matching \"$query\" in NSE's bulk and block deals for ${s.day}. /dealers lists every client named that day.", "/dealers")
        val names = mine.map { it.client }.distinct(); val t = DealsNet.Sum(mine); val single = names.size == 1
        val bars = mine.take(12)
        return Card("Client deals · ${s.day}", "violet")
            .headline(if (single) Flows.clip(names.first(), 34) else "${names.size} clients match \"$query\"", "${Flows.rupees(t.gross)} in ${plural(mine.map { it.symbol }.distinct().size, "stock")} · ${sides(t.bought, t.sold)}", N.tone(cr(t.net)))
            .viz("divbars", 56 + bars.size * 24, mapOf("unit" to "₹ Cr", "digits" to 1, "yLabel" to "Stock", "xLabel" to "Bought minus sold (₹ Cr)", "legend" to listOf("Net bought", "Net sold"),
                "items" to bars.zip(DealsNet.labels(bars.map { it.client }, 12)) { l, name -> mapOf("label" to if (single) l.symbol else "${l.symbol} · $name", "value" to one(l.net / 1e7)) }),
                "Bought minus sold in each stock on ${s.day}, ₹ crore. A bar near zero means the shares were bought and sold back the same day.")
            .table("Their deals", listOf("Stock", "Bought", "Sold", "Net"), mine.take(10).map { l ->
                Card.TableRow(listOf(if (single) l.symbol else "${l.symbol} · ${Flows.clip(l.client, 14)}", Flows.rupees(l.bought), Flows.rupees(l.sold), DealsNet.signed(l.net)), listOf("", "", "", N.tone(l.net)), action = "/dealnet ${l.symbol}") })
            .pills("/dealnet ${mine.first().symbol}", "/dealsankey ${mine.first().symbol}", "/dealers", "/dealrepeat")
            .sources(s.source).put("as_on", s.day)
            .json("On ${s.day} ${if (single) names.first() else "${names.size} clients matching \"$query\""} dealt ${Flows.rupees(t.gross)} in ${mine.map { it.symbol }.distinct().joinToString(", ")}: ${sides(t.bought, t.sold)}, net ${DealsNet.signed(t.net)}. Source: NSE.")
    }
}

/** /dealheat [symbol] — who was in what (latest session), or who traded one stock when (its history). */
object DealsNetHeat : Feature {
    override val id = "dealheat"
    override val usage = "/dealheat [symbol]"
    override val help = "Deal heat grid: which clients were in which stocks, or who traded one stock on which days"
    override val group = Group.MARKET
    override val method = LATEST + PAST + DealsNet.METHOD + " The grid sets the clients most active in the most-dealt stocks against those stocks: each cell is the client's share of that stock's deal value. " +
        "For one stock it sets clients against deal days (months when there are more than seven days): each cell is what the client bought minus what it sold."
    override val triggers = listOf(Regex("""(?i)\bdeals? heat ?(map|grid)\b"""))
    override val visuals = listOf(
        Visual("heatgrid", "Client × stock share of deal value", Family.FLOWS, "See whether the same few clients are behind the deals in the day's most-dealt stocks",
            "Which stock's deals come from one firm and which from a crowd", keywords = listOf("heat", "grid", "bulk deal", "clients", "share")),
        Visual("heatgrid", "One stock: clients × deal days", Family.FLOWS, "Trace who bought or sold a stock in bulk and block deals on each day over the past year",
            "Whether the same names keep buying or selling it", arg = "SHADOWFAX", keywords = listOf("history", "who bought", "who sold", "deal days")),
        Visual("block:table", "Largest client–stock deal links", Family.FLOWS, "Read the biggest client and stock pairs behind the grid with both sides of each",
            "Which pair to open as a flow next"),
    )

    override suspend fun run(arg: String, f: Fetch): String = if (arg.isBlank()) DealsNet.session(f) { latest(it) } else DealsNet.history(f, arg) { past(it) }

    private fun latest(s: DealsNet.Session): String {
        val book = s.book
        val stocks = book.stocks.take(6)
        val inside = stocks.flatMap { it.second.links }
        val clients = inside.groupBy { it.client }.map { it.key to it.value.sumOf { l -> l.gross } }.sortedByDescending { it.second }.take(8).map { it.first }
        val cells = clients.map { c -> stocks.map { (_, t) -> t.links.firstOrNull { it.client == c }?.let { Flows.round(it.gross / t.gross * 100, 0) } } }
        val covered = inside.filter { it.client in clients }.sumOf { it.gross }
        val hot = book.links.sortedByDescending { it.gross }
        val top = hot.first()
        return Card("Deal heat · ${s.day}", "violet")
            .headline("${DealsNet.label(top.client, 20)} × ${top.symbol}", "largest of ${plural(book.links.size, "client–stock link")}: ${sides(top.bought, top.sold)} · the grid holds ${share(covered, book.all.gross)} of the ${Flows.rupees(book.all.gross)} disclosed")
            .viz("heatgrid", 98 + clients.size * 24, mapOf("rows" to clients.map { DealsNet.label(it, 22) }, "cols" to stocks.map { it.first }, "cells" to cells, "min" to 0, "max" to 100, "digits" to 0,
                "unit" to "% of the stock's deal value", "xLabel" to "Stock", "yLabel" to "Client"),
                "Each cell: the share of a stock's disclosed deal value that one client dealt (bought plus sold), %. The ${stocks.size} most-dealt stocks against the ${clients.size} clients most active in them. " +
                    "A row lit across many stocks is one firm trading all of them; one bright cell is a single client behind a stock's whole list. Empty = no deal. Tap a cell.")
            .table("Largest links", listOf("Client", "Stock", "Bought", "Sold"), hot.take(6).map { l ->
                Card.TableRow(listOf(Flows.clip(l.client, 24), l.symbol, Flows.rupees(l.bought), Flows.rupees(l.sold)), listOf("", "", "up", "down"), action = "/dealheat ${l.symbol}") })
            .pills("/dealheat ${top.symbol}", "/dealnet", "/dealrepeat", "/dealers", "/dealside")
            .sources(s.source).put("as_on", s.day)
            .json("On ${s.day} the largest client–stock link in NSE's bulk and block deals was ${top.client} in ${top.symbol} (${sides(top.bought, top.sold)}). " +
                "${plural(clients.size, "client")} account for ${share(covered, DealsNet.Sum(inside).gross)} of deal value in the ${stocks.size} most-dealt stocks. Source: NSE.")
    }

    private fun past(h: DealsNet.History): String {
        val book = h.book
        val byDay = book.days.size <= 7 && book.days.first().year == book.days.last().year
        fun bucket(l: DealsNet.Link) = if (byDay) DealsNet.day(l.date) else Flows.month(l.date)
        val cols = book.links.sortedBy { it.date }.map(::bucket).distinct().takeLast(8)
        // the clients left with the largest positions, in the order they first dealt, so the grid reads as a staircase through time
        val rows = book.links.filter { bucket(it) in cols }.groupBy { it.client }.toList().sortedByDescending { (_, ls) -> abs(ls.sumOf { it.net }) }.take(9)
            .sortedWith(compareBy<Pair<String, List<DealsNet.Link>>> { (_, ls) -> ls.minOf { it.date } }.thenByDescending { (_, ls) -> abs(ls.sumOf { it.net }) })
        val raw = rows.map { (_, ls) -> cols.map { c -> ls.filter { bucket(it) == c }.takeIf { it.isNotEmpty() }?.let { x -> x.sumOf { it.net } / 1e7 } } }
        val sizes = raw.flatten().filterNotNull().map { abs(it) }.sorted()
        // colour is full from the upper quartile of the cells, so that one giant deal does not grey out every other cell
        val peak = sizes.last(); val digits = if (peak < 20) 1 else 0
        val lim = max(1.0, Flows.round(sizes[ceil((sizes.size - 1) * 0.75).toInt()], digits))
        val cells = raw.map { r -> r.map { v -> v?.let { Flows.round(it, digits) } } }
        val big = book.links.sortedByDescending { abs(it.net) }
        val top = big.first()
        return Card("${h.symbol} · who dealt when · ${h.span}", "violet")
            .headline("${plural(book.clients.size, "client")} on ${plural(book.days.size, "deal day")}", "largest position: ${Flows.clip(top.client, 30)} ${side(top.net).lowercase()} ${Flows.rupees(abs(top.net))} on ${Flows.show(top.date)}", N.tone(top.net))
            .viz("heatgrid", 98 + rows.size * 24, mapOf("rows" to rows.map { DealsNet.label(it.first, 22) }, "cols" to cols, "cells" to cells, "min" to -lim, "max" to lim, "digits" to digits,
                "unit" to "bought minus sold, ₹ Cr", "xLabel" to if (byDay) "Deal day" else "Month", "yLabel" to "Client"),
                "Each client's net in ${h.symbol} bulk and block deals ${if (byDay) "on each deal day" else "in each month"}, ₹ crore: saffron = net bought, blue = net sold, grey = bought and sold back. " +
                    "The ${rows.size} largest positions, in the order the clients first dealt." + (if (lim < peak) " Colour is full from ₹${N.num(lim)} Cr." else "") + " Empty = no deal. Tap a cell.")
            .table("Largest positions", listOf("Date", "Client", "Side", "Net value"), big.take(7).map { l ->
                Card.TableRow(listOf(DealsNet.day(l.date), Flows.clip(l.client, 24), side(l.net), Flows.rupees(abs(l.net))), listOf("", "", N.tone(l.net), N.tone(l.net))) })
            .pills("/dealsankey ${h.symbol}", "/dealvalue ${h.symbol}", "/insider ${h.symbol}", "/shareholding ${h.symbol}", "/dealheat")
            .sources("NSE").put("symbol", h.symbol)
            .json("${h.symbol}, ${h.span}: NSE lists bulk and block deals by ${plural(book.clients.size, "client")} on ${plural(book.days.size, "day")}, ${Flows.rupees(book.all.gross)} in all. " +
                "Largest position: ${top.client} ${side(top.net).lowercase()} ${Flows.rupees(abs(top.net))} on ${Flows.show(top.date)}. Source: NSE.")
    }
}

/** /dealsize — how big the latest session's deals were: every deal as a dot, and each stock's deals against its day. */
object DealsNetSize : Feature {
    override val id = "dealsize"
    override val usage = "/dealsize"
    override val help = "How big the day's bulk and block deals were: every deal by value, and against each stock's volume"
    override val group = Group.MARKET
    override val method = LATEST + PRICES + DealsNet.METHOD + " A deal's share of the day's volume is its shares divided by all shares traded in the stock that day; " +
        "for a stock it is the larger of the shares named clients bought and the shares they sold."
    override val triggers = listOf(Regex("""(?i)\bdeal sizes?\b"""))
    override val visuals = listOf(
        Visual("beeswarm", "Every deal by size", Family.MICRO, "See how the day's bulk and block deals spread from small to huge, and where the one-way ones sit",
            "Whether a deal you noticed is ordinary or unusually large", keywords = listOf("deal size", "distribution", "bulk deal", "largest", "median")),
        Visual("scatter", "Deals vs the stock's day", Family.MICRO, "Check how much of a stock's trading the named clients were, and what the price did that day",
            "Which stocks' deals dominated their own trading", keywords = listOf("volume share", "price move", "bulk deal", "liquidity")),
        Visual("block:table", "Largest deals with share of volume", Family.MICRO, "Read the biggest single deals with the client, the side and the share of that day's volume",
            "Which deal was big for its stock, not just big"),
    )

    override suspend fun run(arg: String, f: Fetch): String = DealsNet.session(f) { s ->
        val stats = DealsNet.dayStats(f, s.date)
        val book = s.book; val deals = book.deals.sortedByDescending { it.value }
        val linkOf = book.links.associateBy { it.client to it.symbol }
        fun oneWay(d: DealsNet.Deal) = !linkOf.getValue(d.client to d.symbol).twoWay
        val median = DealsNet.median(deals.map { it.value })
        val tagged = (deals.distinctBy { it.symbol }.take(3) + listOfNotNull(deals.firstOrNull(::oneWay))).toSet()
        val lanes = listOf("One-way", "Both ways")
        val straight = deals.count(::oneWay); val top = deals.first()
        val points = deals.map { d -> mapOf("label" to d.symbol, "value" to Flows.round(d.value, 0), "lane" to lanes[if (oneWay(d)) 0 else 1],
            "color" to if (!oneWay(d)) "muted" else if (d.buy) "green" else "red", "tag" to (d in tagged),
            "note" to "${d.client}<br>${if (d.buy) "bought" else "sold"} ${Flows.count(d.qty)} shares @ ₹${N.num(d.price)}" + (if (d.block) " · block deal" else "")) }
        val dots = book.stocks.mapNotNull { (sym, t) -> stats[sym]?.let { day -> val change = day.change ?: return@mapNotNull null
            mapOf("label" to sym, "x" to Flows.round(change), "y" to Flows.round(max(t.links.sumOf { it.boughtQty }, t.links.sumOf { it.soldQty }) / day.volume * 100), "size" to cr(t.gross),
                "color" to t.tone, "note" to "${Flows.rupees(t.gross)} dealt · ${plural(t.links.size, "client")}") } }

        val card = Card("Deal sizes · ${s.day}", "violet")
            .headline("Median deal ${Flows.rupees(median)}", "${plural(deals.size, "deal")} from ${Flows.rupees(deals.last().value)} to ${Flows.rupees(top.value)} · $straight one-way, ${deals.size - straight} legs of same-day round trips")
            .viz("beeswarm", 280, mapOf("xLabel" to "Deal value", "unit" to "₹", "log" to true, "lanes" to lanes, "points" to points,
                "legend" to listOf(listOf("Bought", "green"), listOf("Sold", "red"), listOf("Bought and sold back", "muted")), "refs" to listOf(mapOf("value" to median, "label" to "Median"))),
                "One dot per disclosed deal, placed by its value (each step on the axis is ten times bigger). Top row: clients who only bought or only sold the stock. Bottom row: legs of same-day round trips. Tap near a dot.")
        if (dots.isNotEmpty()) card.viz("scatter", 300, mapOf("xLabel" to "Day's price change", "yLabel" to "Named clients' share of volume", "xUnit" to "%", "yUnit" to "%", "xShort" to "Price", "yShort" to "Of volume",
            "sizeLabel" to "Size = deal value", "legend" to listOf(listOf("Net bought", "green"), listOf("Net sold", "red"), listOf("Round trips", "muted")), "points" to dots),
            "Each stock with deals on ${s.day}: across, its price change that day; up, the share of all shares traded that named clients bought (or sold, if larger). Grey = mostly bought and sold back." + leftOut(book.stocks.map { it.first }, stats) + " Tap a bubble.")
        card.table("Largest deals", listOf("Stock", "Client", "Deal", "Of day's volume"), deals.take(6).map { d ->
            Card.TableRow(listOf(d.symbol, Flows.clip(d.client, 22), "${if (d.buy) "Bought" else "Sold"} ${Flows.rupees(d.value)}", stats[d.symbol]?.let { pc(d.qty / it.volume * 100) } ?: "–"),
                listOf("", "", if (d.buy) "up" else "down", ""), action = "/dealnet ${d.symbol}") })
        card.pills("/dealvalue", "/dealside", "/dealnet ${top.symbol}", "/delivery ${top.symbol}", "/deals").sources(s.source).put("as_on", s.day)
            .json("On ${s.day} NSE lists ${plural(deals.size, "bulk and block deal")}: median ${Flows.rupees(median)}, largest ${Flows.rupees(top.value)} (${top.client} ${if (top.buy) "bought" else "sold"} ${top.symbol}). " +
                "$straight were one-way; ${deals.size - straight} were legs of round trips bought and sold back the same day. Source: NSE.")
    }
}

/** /dealsankey [symbol] — money from net buyers through the stock to net sellers. */
object DealsNetSankey : Feature {
    override val id = "dealsankey"
    override val usage = "/dealsankey [symbol]"
    override val help = "Deal flow: named net buyers on one side, net sellers on the other, for the day or one stock's year"
    override val group = Group.MARKET
    override val method = LATEST + PAST + DealsNet.METHOD + " The flow keeps only what each client was left with: for the latest session, in the four stocks with the most one-way value; " +
        "for one stock, each client's buying minus selling over the whole look-back. The six largest names a side are drawn, the rest grouped."
    override val triggers = listOf(Regex("""(?i)\bdeals? (sankey|flow chart)\b"""), Regex("""(?i)\bwho (bought|sold) from whom\b"""))
    override val visuals = listOf(
        Visual("sankey", "One-way deal flow: buyers to sellers", Family.FLOWS, "See who ended the session holding more and who holding less in the stocks with real one-way deals",
            "Which stock had a named buyer facing a named seller", keywords = listOf("sankey", "flow", "buyers", "sellers", "bulk deal", "block deal")),
        Visual("sankey", "One stock: a year of net buyers and sellers", Family.FLOWS, "Find which funds and investors have been net buyers or sellers of a stock through bulk and block deals",
            "Who has been exiting the stock and who took the shares", arg = "SHADOWFAX", keywords = listOf("exit", "stake sale", "who bought", "who sold", "history")),
        Visual("block:table", "Net buyers and sellers ranked", Family.FLOWS, "Read the named net buyers and sellers in order of size, with the stock or the deal days",
            "Whose position change is the one that matters"),
    )
    private const val STOCKS = 4
    private const val NAMES = 6

    private class Pos(val client: String, val symbol: String, val net: Double, val where: String)

    override suspend fun run(arg: String, f: Fetch): String = if (arg.isBlank()) DealsNet.session(f) { latest(it) } else DealsNet.history(f, arg) { past(it) }

    private fun flow(pos: List<Pos>): Map<String, Any> {
        val nodes = ArrayList<Map<String, Any>>(); val links = ArrayList<Map<String, Any>>()
        fun column(list: List<Pos>, tag: String, col: Int, color: String) {
            val named = list.take(NAMES); val rest = list.drop(NAMES)
            // the renderer gives the first column 14 characters and the last about 11 on a phone
            named.map { it.client }.distinct().forEach { nodes += mapOf("id" to "$tag:$it", "label" to DealsNet.label(it, if (col == 0) 13 else 11), "col" to col, "color" to color) }
            if (rest.isNotEmpty()) nodes += mapOf("id" to "$tag:+", "label" to plural(rest.map { it.client }.distinct().size, "other"), "col" to col, "color" to color)
            (named.map { "$tag:${it.client}" to it } + rest.map { "$tag:+" to it }).groupBy({ it.first to it.second.symbol }, { abs(it.second.net) }).forEach { (k, v) ->
                val stock = "x:${k.second}"
                links += mapOf("from" to (if (col == 0) k.first else stock), "to" to (if (col == 0) stock else k.first), "value" to cr(v.sum()))
            }
        }
        column(pos.filter { it.net > 0 }.sortedByDescending { it.net }, "b", 0, "green")
        pos.map { it.symbol }.distinct().forEach { nodes += mapOf("id" to "x:$it", "label" to it, "col" to 1, "color" to "blue") }
        column(pos.filter { it.net < 0 }.sortedBy { it.net }, "s", 2, "red")
        return mapOf("unit" to "₹ Cr", "nodes" to nodes, "links" to links)
    }

    private fun rows(pos: List<Pos>, action: (Pos) -> String) = pos.sortedByDescending { abs(it.net) }.take(8).map { p ->
        Card.TableRow(listOf(Flows.clip(p.client, 24), p.where, if (p.net > 0) "Net bought" else "Net sold", Flows.rupees(abs(p.net))), listOf("", "", N.tone(p.net), N.tone(p.net)), action = action(p)) }

    private fun latest(s: DealsNet.Session): String {
        val book = s.book
        val stocks = book.stocks.filter { cr(it.second.oneWay) > 0 }.sortedByDescending { it.second.oneWay }.take(STOCKS)
        val pos = stocks.flatMap { (sym, t) -> t.links.filter { cr(abs(it.net)) > 0 }.map { Pos(it.client, sym, it.net, sym) } }
        if (pos.isEmpty()) return Card.error("Every deal NSE lists for ${s.day} was bought and sold back by the same client, so there is no one-way flow to draw. /dealnet shows who dealt in what.", "/dealnet")
        val top = pos.maxBy { abs(it.net) }
        return Card("One-way deal flow · ${s.day}", "violet")
            .headline("${Flows.rupees(book.all.oneWay)} changed hands one-way", "named clients were left ${Flows.rupees(book.all.netBought)} net bought and ${Flows.rupees(book.all.netSold)} net sold · " +
                "the other ${Flows.rupees(book.all.roundTrip)} was bought and sold back the same day")
            .viz("sankey", 330, flow(pos),
                "Money runs left to right: net buyers (green) pay into the stock (blue), which pays out to net sellers (red), ₹ crore. The ${stocks.size} stocks with the most one-way value on ${s.day}. " +
                    "Counterparties below the disclosure threshold are not named, so the two sides need not match. Tap a band.")
            .table("Largest one-way positions", listOf("Client", "Stock", "Side", "Net value"), rows(pos) { "/dealsankey ${it.symbol}" })
            .pills("/dealsankey ${top.symbol}", "/dealside", "/dealnet ${top.symbol}", "/dealers", "/deals")
            .sources(s.source).put("as_on", s.day)
            .json("On ${s.day} named clients in NSE's bulk and block deals were left ${Flows.rupees(book.all.netBought)} net bought and ${Flows.rupees(book.all.netSold)} net sold; ${Flows.rupees(book.all.roundTrip)} more was bought and sold back the same day. " +
                "Largest one-way position: ${top.client} ${if (top.net > 0) "bought" else "sold"} ${Flows.rupees(abs(top.net))} of ${top.symbol}. Source: NSE.")
    }

    private fun past(h: DealsNet.History): String {
        val book = h.book
        val pos = book.clients.filter { cr(abs(it.second.net)) > 0 }.map { (c, t) ->
            val days = t.links.map { it.date }.distinct()
            Pos(c, h.symbol, t.net, if (days.size == 1) DealsNet.day(days.first()) else "${days.size} days") }
        if (pos.isEmpty()) return Card.error("Every deal NSE lists in ${h.symbol} ${h.span} was bought and sold back by the same client, so there is no net flow to draw. /dealvalue ${h.symbol} shows the deal days.", "/dealvalue ${h.symbol}")
        val bought = pos.sumOf { max(it.net, 0.0) }; val sold = pos.sumOf { max(-it.net, 0.0) }
        val top = pos.maxBy { abs(it.net) }
        return Card("${h.symbol} · deal flow · ${h.span}", "violet")
            .headline("${Flows.rupees(sold)} net sold · ${Flows.rupees(bought)} net bought", "by named clients in ${plural(book.deals.size, "deal")} on ${plural(book.days.size, "day")} · largest: ${Flows.clip(top.client, 30)} ${if (top.net > 0) "bought" else "sold"} ${Flows.rupees(abs(top.net))}",
                if (bought > sold) "up" else if (sold > bought) "down" else "")
            .viz("sankey", 330, flow(pos),
                "Each client's buying minus selling of ${h.symbol} in bulk and block deals ${h.span}, ₹ crore: net buyers (green) on the left, net sellers (red) on the right. " +
                    "Counterparties below the disclosure threshold are not named, so the two sides need not match. Tap a band.")
            .table("Net buyers and sellers", listOf("Client", "When", "Side", "Net value"), rows(pos) { "/dealheat ${h.symbol}" })
            .pills("/dealvalue ${h.symbol}", "/dealheat ${h.symbol}", "/shareholding ${h.symbol}", "/insider ${h.symbol}", "/dealsankey")
            .sources("NSE").put("symbol", h.symbol)
            .json("${h.symbol}, ${h.span}: across ${plural(book.deals.size, "bulk and block deal")} on ${plural(book.days.size, "day")}, named clients net sold ${Flows.rupees(sold)} and net bought ${Flows.rupees(bought)}. " +
                "Largest: ${top.client} ${if (top.net > 0) "bought" else "sold"} ${Flows.rupees(abs(top.net))} (${top.where}). Source: NSE.")
    }
}

/** /dealside — the stocks with real one-way dealing: which side, how the price moved, and what the one-way clients paid against the close. */
object DealsNetSide : Feature {
    override val id = "dealside"
    override val usage = "/dealside"
    override val help = "One-way deals by stock: net named buying or selling against the day's price move and the close"
    override val group = Group.MARKET
    override val method = LATEST + PRICES + DealsNet.METHOD + " A stock's net is one-way buying minus one-way selling by named clients. The price comparison uses only clients who dealt on one side of a stock: " +
        "their average deal price against that day's close."
    override val triggers = listOf(Regex("""(?i)\bone[- ]way deals?\b"""), Regex("""(?i)\bdeals? (buy|sell) side\b"""))
    override val visuals = listOf(
        Visual("quadrant", "Net deal buying vs the day's price move", Family.FLOWS, "Check whether named clients' one-way buying or selling went with or against the price that day",
            "Which one-way deal met a price move that agrees with it", keywords = listOf("one-way", "net buying", "net selling", "price move", "bulk deal")),
        Visual("divbars", "Deal price against the close", Family.MICRO, "See whether one-way buyers and sellers dealt above or below where the stock closed",
            "Which side was paying up or accepting a discount", keywords = listOf("discount", "premium", "deal price", "close", "block deal")),
        Visual("block:table", "One-way deals by stock", Family.FLOWS, "Scan stocks by one-way value with what was net bought, net sold and the day's move",
            "Which stock's deals to open as a flow"),
    )

    override suspend fun run(arg: String, f: Fetch): String = DealsNet.session(f) { s ->
        val stats = DealsNet.dayStats(f, s.date)
        val stocks = s.book.stocks.filter { cr(it.second.oneWay) > 0 }.sortedByDescending { it.second.oneWay }
        if (stocks.isEmpty()) return@session Card.error("Every deal NSE lists for ${s.day} was bought and sold back by the same client, so no stock has a one-way side. /dealnet shows who dealt in what.", "/dealnet")
        val (lead, t) = stocks.maxBy { abs(it.second.net) }
        val bought = stocks.count { cr(it.second.net) > 0 }; val sold = stocks.count { cr(it.second.net) < 0 }
        val moved = stocks.mapNotNull { (sym, x) -> stats[sym]?.change?.let { Triple(sym, x, it) } }.take(10)
        // clients on one side of a stock only, pooled by stock and side: the average price they dealt at against the close
        val paid = s.book.links.filter { !it.twoWay && it.symbol in stats }.groupBy { it.symbol to (it.net > 0) }.map { (k, ls) ->
            val value = ls.sumOf { it.gross }; val qty = ls.sumOf { it.boughtQty + it.soldQty }
            Triple(k, value, (value / qty / stats.getValue(k.first).close - 1) * 100) }.sortedByDescending { it.second }.take(10)
        val leadMove = stats[lead]?.change

        val card = Card("One-way deals · ${s.day}", if (t.net >= 0) "green" else "red")
            .headline("$lead: ${Flows.rupees(abs(t.net))} net ${if (t.net >= 0) "bought" else "sold"}",
                listOfNotNull(leadMove?.let { "price ${N.pct(it)} that day" }, "${plural(bought, "stock")} net bought, $sold net sold by named clients", "${Flows.rupees(s.book.all.oneWay)} one-way in all").joinToString(" · "), N.tone(t.net))
        if (moved.isNotEmpty()) card.viz("quadrant", 300, mapOf("xLabel" to "Net named buying (₹ Cr)", "yLabel" to "Price change (%)", "xUnit" to "", "yUnit" to "%", "xMid" to 0, "yMid" to 0,
            "quads" to listOf("Sold · up", "Bought · up", "Sold · down", "Bought · down"),
            "points" to moved.map { (sym, x, change) -> mapOf("label" to sym, "x" to cr(x.net), "y" to Flows.round(change), "size" to cr(x.oneWay), "note" to "one-way ${Flows.rupees(x.oneWay)}") }),
            "The ${moved.size} stocks with the most one-way dealing on ${s.day}. Across: one-way buying minus one-way selling by named clients, ₹ crore. Up: the stock's price change that day. " +
                "Bubble = one-way value; a bubble on the centre line had named buyers matching named sellers." + leftOut(stocks.map { it.first }, stats) + " Tap a bubble.")
        else card.viz("divbars", 56 + stocks.take(12).size * 24, mapOf("unit" to "₹ Cr", "digits" to 1, "yLabel" to "Stock", "xLabel" to "Net named buying (₹ Cr)", "legend" to listOf("Net bought", "Net sold"),
            "items" to stocks.take(12).sortedByDescending { it.second.net }.map { (sym, x) -> mapOf("label" to sym, "value" to one(x.net / 1e7)) }),
            "One-way buying minus one-way selling by named clients on ${s.day}, ₹ crore. The day's prices could not be read, so the price comparison is left out.")
        if (paid.isNotEmpty()) card.viz("divbars", 56 + paid.size * 24, mapOf("unit" to "%", "digits" to 1, "yLabel" to "Stock", "xLabel" to "Deal price vs close (%)", "legend" to listOf("Bought", "Sold"),
            "items" to paid.map { (k, value, gap) -> mapOf("label" to (if (paid.count { it.first.first == k.first } > 1) "${k.first} ${if (k.second) "buy" else "sell"}" else k.first), "value" to one(gap), "tone" to (if (k.second) "up" else "down"), "note" to "${if (k.second) "bought" else "sold"} ${Flows.rupees(value)}") }),
            "Clients who only bought (green) or only sold (red) a stock: the average price they dealt at against that day's close, largest deals first. Left of zero = dealt below the close. Tap a bar.")
        card.table("One-way deals by stock", listOf("Stock", "Net bought", "Net sold", "Day"), stocks.take(6).map { (sym, x) ->
            val ch = stats[sym]?.change
            Card.TableRow(listOf(sym, Flows.rupees(x.netBought), Flows.rupees(x.netSold), ch?.let { N.pct(it) } ?: "–"), listOf("", "up", "down", ch?.let { N.tone(it) } ?: ""), action = "/dealsankey $sym") })
        card.pills("/dealsankey $lead", "/dealnet $lead", "/dealsize", "/delivery $lead", "/why $lead").sources(s.source).put("as_on", s.day)
            .json("On ${s.day} named clients' one-way dealing was largest in $lead: ${Flows.rupees(abs(t.net))} net ${if (t.net >= 0) "bought" else "sold"}" + (leadMove?.let { ", price ${N.pct(it)} that day" } ?: "") +
                ". $bought stocks were net bought and $sold net sold; ${Flows.rupees(s.book.all.oneWay)} was one-way in all. Source: NSE.")
    }
}

/** /dealrepeat — clients who turn up in several stocks in the same session, and the stocks they have in common. */
object DealsNetRepeat : Feature {
    override val id = "dealrepeat"
    override val usage = "/dealrepeat"
    override val help = "Clients who dealt in several stocks the same day, and which stocks share the same crowd"
    override val group = Group.MARKET
    override val method = LATEST + DealsNet.METHOD + " A repeat client is one named in two or more stocks that day. The chord draws the eight largest and their stocks; the grid counts repeat clients two stocks have in common."
    override val triggers = listOf(Regex("""(?i)\brepeat (deal )?clients\b"""), Regex("""(?i)\bsame clients? in (several|many|multiple) stocks\b"""))
    override val visuals = listOf(
        Visual("chord", "Repeat clients and their stocks", Family.FLOWS, "Spot the clients whose names appear in several stocks' deals on the same day",
            "Whether a stock's deal came from a firm trading everything that moved", keywords = listOf("repeat", "same client", "several stocks", "chord", "bulk deal")),
        Visual("heatgrid", "Stocks sharing the same deal clients", Family.FLOWS, "Find stocks whose deals came from the same set of trading firms",
            "Which stocks' deal lists are one crowd, not separate stories", keywords = listOf("overlap", "shared clients", "crowd", "stocks")),
        Visual("block:verdict", "Repeat clients: traders or investors", Family.FLOWS, "Get a one-line read on whether the day's multi-stock clients took positions or only traded",
            "How much weight to give deals by these names"),
        Visual("block:table", "Repeat clients with their stocks", Family.FLOWS, "Read each multi-stock client with its stocks, value dealt and net",
            "Which name to look up across the deal list"),
    )

    override suspend fun run(arg: String, f: Fetch): String = DealsNet.session(f) { s ->
        val book = s.book
        val repeat = book.clients.filter { (_, t) -> t.links.size > 1 }
        if (repeat.isEmpty()) return@session Card("Repeat clients · ${s.day}", "violet")
            .headline("No client dealt in more than one stock", "${plural(book.clients.size, "client")} named in ${plural(book.stocks.size, "stock")} · each appears once")
            .table("Most active clients", listOf("Client", "Stock", "Dealt"), book.clients.take(8).map { (c, t) -> Card.TableRow(listOf(Flows.clip(c, 26), t.links.first().symbol, Flows.rupees(t.gross)), action = "/dealnet ${t.links.first().symbol}") })
            .pills("/dealnet", "/dealers", "/dealsankey").sources(s.source).put("as_on", s.day)
            .json("On ${s.day} none of the ${book.clients.size} clients named in NSE's bulk and block deals dealt in more than one stock. Source: NSE.")
        val all = DealsNet.Sum(repeat.flatMap { it.second.links })
        val drawn = repeat.take(8)
        val ties = drawn.flatMap { it.second.links }
        val stocks = ties.groupBy { it.symbol }.map { it.key to it.value.sumOf { l -> l.gross } }.sortedByDescending { it.second }.take(10).map { it.first }
        val groups = drawn.map { (c, t) -> mapOf("id" to "c:$c", "label" to DealsNet.label(c, 11), "side" to "a", "note" to "$c<br>${sides(t.bought, t.sold)} in ${plural(t.links.size, "stock")}") } +
            stocks.map { sym -> mapOf("id" to "s:$sym", "label" to sym, "side" to "b", "note" to plural(repeat.count { r -> r.second.links.any { it.symbol == sym } }, "repeat client")) }
        val ribbons = ties.filter { it.symbol in stocks }.map { l -> mapOf("a" to "c:${l.client}", "b" to "s:${l.symbol}", "value" to Flows.round(l.gross / 1e7, 4), "note" to sides(l.bought, l.sold)) }
        // how many repeat clients two stocks have in common (the diagonal: repeat clients in the stock itself)
        val members = repeat.flatMap { it.second.links }.groupBy({ it.symbol }, { it.client }).mapValues { it.value.toSet() }
        fun common(a: String, b: String) = (members.getValue(a) intersect members.getValue(b)).size
        val grid = members.entries.sortedByDescending { it.value.size }.take(7).map { it.key }.let { top -> top.filter { a -> top.any { b -> a != b && common(a, b) > 0 } } }
        val shared = grid.map { a -> grid.map { b -> common(a, b) } }
        val (lead, t) = repeat.maxBy { it.second.links.size }
        val twoWay = repeat.count { (_, x) -> x.links.all { it.twoWay } }

        val card = Card("Repeat clients · ${s.day}", "violet")
            .headline("${repeat.size} of ${book.clients.size} clients dealt in several stocks", "they account for ${share(all.gross, book.all.gross)} of the ${Flows.rupees(book.all.gross)} disclosed · most stocks: ${Flows.clip(lead, 28)} (${t.links.size})")
            .viz("chord", 270, mapOf("unit" to "₹ Cr", "aLabel" to "Repeat clients", "bLabel" to "Stocks", "groups" to groups, "links" to ribbons),
                "Left: the ${drawn.size} largest clients named in more than one stock on ${s.day}. Right: the stocks they dealt in. A band's width is the value bought plus sold, ₹ crore. Tap a name's arc to see only its bands.")
        if (grid.size > 1) card.viz("heatgrid", 98 + grid.size * 28, mapOf("rows" to grid, "cols" to grid, "cells" to shared, "min" to 0, "max" to grid.maxOf { a -> grid.maxOf { b -> if (a == b) 0 else common(a, b) } }, "digits" to 0, "unit" to "repeat clients in both stocks", "xLabel" to "Stock", "yLabel" to "Stock"),
            "How many repeat clients each pair of stocks has in common; the outlined diagonal is the number in the stock itself. A bright block of cells is one trading crowd working several stocks at once. Tap a cell.")
        card
            .verdict("Repeat clients: traders or investors?", "$twoWay of ${repeat.size} only traded both ways", if (all.roundTrip > all.gross / 2) "warn" else "blue",
                "Clients named in several stocks dealt ${Flows.rupees(all.gross)}; ${Flows.rupees(all.roundTrip)} of it (${share(all.roundTrip, all.gross)}) was bought and sold back the same day, and ${Flows.rupees(all.oneWay)} was left as one-way positions.",
                listOf(Card.VerdictItem("Repeat clients", "${repeat.size} of ${book.clients.size}"), Card.VerdictItem("Share of deal value", share(all.gross, book.all.gross)),
                    Card.VerdictItem("Bought and sold back", share(all.roundTrip, all.gross), "warn"), Card.VerdictItem("Left one-way", Flows.rupees(all.oneWay))))
            .table("Repeat clients (tap for their deals)", listOf("Client", "Stocks", "Dealt", "Net"), repeat.take(5).map { (c, x) ->
                Card.TableRow(listOf(Flows.clip(c, 22), Flows.clip(x.links.joinToString(", ") { it.symbol }, 26), Flows.rupees(x.gross), DealsNet.signed(x.net)), listOf("", "", "", N.tone(x.net)), action = "/dealers ${c.split(' ').take(2).joinToString(" ")}") })
            .pills("/dealers", "/dealnet", "/dealheat", "/dealsankey", "/dealside")
            .sources(s.source).put("as_on", s.day)
            .json("On ${s.day} ${repeat.size} of the ${book.clients.size} clients in NSE's bulk and block deals dealt in more than one stock; they account for ${share(all.gross, book.all.gross)} of deal value, " +
                "and ${share(all.roundTrip, all.gross)} of their dealing was bought and sold back the same day. Most stocks: $lead (${t.links.joinToString(", ") { it.symbol }}). Source: NSE.")
    }
}

/** /dealvalue [symbol] — where the day's deal value went and what kind it was; or one stock's deal value day by day. */
object DealsNetValue : Feature {
    override val id = "dealvalue"
    override val usage = "/dealvalue [symbol]"
    override val help = "Deal value: the day's total by stock and by kind, or one stock's bulk and block deals day by day"
    override val group = Group.MARKET
    override val method = LATEST + PAST + PRICES + DealsNet.METHOD + " Market-wide totals are for the latest session only: NSE's history list is capped, so day-by-day value is drawn for one stock at a time."
    override val triggers = listOf(Regex("""(?i)\bdeals? value\b"""))
    override val visuals = listOf(
        Visual("treemap", "Deal value by stock, coloured by price move", Family.FLOWS, "See where the day's bulk and block deal money was and how those stocks' prices moved",
            "Which heavily dealt stocks moved enough to look at", keywords = listOf("deal value", "by stock", "heatmap", "bulk deal", "block deal")),
        Visual("donut", "Deal value by kind: round trip or one-way", Family.FLOWS, "Tell how much of the day's deal value changed who holds shares and how much was traded back",
            "Whether the day's deal total is signal or churn", keywords = listOf("round trip", "one-way", "intraday", "churn", "deal value")),
        Visual("netbars", "One stock: deal value by day", Family.FLOWS, "See on which days a stock had bulk or block deals over the past year and how large each day was",
            "Whether the dealing is recent, repeated or a one-off", arg = "SHADOWFAX", keywords = listOf("history", "deal days", "by day", "one stock")),
        Visual("block:verdict", "The day's dealing: signal or churn", Family.FLOWS, "Get the split of the session's deal value into one-way positions and same-day round trips",
            "How much of the headline deal total to take seriously"),
        Visual("block:table", "One stock's deal days", Family.FLOWS, "Read each deal day for a stock with clients, value bought, value sold and the net",
            "Which day's deals to open by client", arg = "SHADOWFAX"),
    )

    override suspend fun run(arg: String, f: Fetch): String = if (arg.isBlank()) DealsNet.session(f) { latest(it, DealsNet.dayStats(f, it.date)) } else DealsNet.history(f, arg) { past(it) }

    private fun kinds(t: DealsNet.Sum) = mapOf("unit" to "₹ Cr", "nameLabel" to "Kind", "valueLabel" to "Value", "centre" to Flows.rupees(t.gross).removeSuffix(" Cr"), "centreLabel" to (if (t.gross >= 1e7) "Cr dealt" else "dealt"),
        "items" to listOf(mapOf("label" to "Round trips", "value" to cr(t.roundTrip), "color" to "muted"), mapOf("label" to "Net bought", "value" to cr(t.netBought), "color" to "green"),
            mapOf("label" to "Net sold", "value" to cr(t.netSold), "color" to "red")))

    private fun latest(s: DealsNet.Session, stats: Map<String, DealsNet.Day>): String {
        val book = s.book; val all = book.all
        val tiles = book.stocks.mapNotNull { (sym, t) -> stats[sym]?.let { day -> day.change?.let { mapOf("label" to sym, "value" to cr(t.gross), "change" to Flows.round(it), "price" to day.close) } } }
        val blocks = book.deals.count { it.block }
        val (lead, t) = book.stocks.first()
        val card = Card("Deal value · ${s.day}", "violet")
            .headline("${Flows.rupees(all.gross)} in ${plural(book.deals.size, "deal")}", "${plural(book.stocks.size, "stock")} · ${book.deals.size - blocks} bulk, $blocks block · ${share(all.roundTrip, all.gross)} was bought and sold back the same day")
        if (tiles.isNotEmpty()) card.viz("treemap", 260, mapOf("items" to tiles),
            "Every stock with a bulk or block deal on ${s.day}: a bigger tile is more deal value (tiles grow with the square root of value, so small ones stay readable); colour is the stock's price change that day." + leftOut(book.stocks.map { it.first }, stats) + " Tap a tile.")
        card.viz("donut", 170, kinds(all), "The same ${Flows.rupees(all.gross)} by kind, ₹ crore: round trips were bought and sold back by the same client the same day; the rest was left as a one-way position, net bought or net sold.")
            .verdict("The day's dealing: signal or churn?", "${share(all.roundTrip, all.gross)} round trips", if (all.roundTrip > all.gross / 2) "warn" else "blue",
                "Of ${Flows.rupees(all.gross)} disclosed, ${Flows.rupees(all.roundTrip)} was bought and sold back by the same client the same day. ${Flows.rupees(all.oneWay)} was one-way: the part that changed who holds the shares.",
                listOf(Card.VerdictItem("One-way bought", Flows.rupees(all.netBought), "up"), Card.VerdictItem("One-way sold", Flows.rupees(all.netSold), "down"),
                    Card.VerdictItem("Bought and sold back", Flows.rupees(all.roundTrip), "warn"), Card.VerdictItem("Most dealt", "$lead ${Flows.rupees(t.gross)}")))
            .table("Deal value by stock", listOf("Stock", "Dealt", "One-way", "Clients"), book.stocks.take(5).map { (sym, x) ->
                Card.TableRow(listOf(sym, Flows.rupees(x.gross), Flows.rupees(x.oneWay), x.links.size.toString()), action = "/dealvalue $sym") })
            .pills("/dealvalue $lead", "/dealside", "/dealsize", "/dealnet", "/fiidii")
            .sources(s.source).put("as_on", s.day)
        return card.json("On ${s.day} NSE lists ${plural(book.deals.size, "bulk and block deal")} worth ${Flows.rupees(all.gross)} in ${plural(book.stocks.size, "stock")}. ${Flows.rupees(all.roundTrip)} (${share(all.roundTrip, all.gross)}) was bought and sold back the same day; " +
            "one-way, named clients bought ${Flows.rupees(all.netBought)} and sold ${Flows.rupees(all.netSold)}. Most dealt: $lead (${Flows.rupees(t.gross)}). Source: NSE.")
    }

    private fun past(h: DealsNet.History): String {
        val book = h.book; val all = book.all
        val days = book.links.groupBy { it.date }.toSortedMap().map { it.key to DealsNet.Sum(it.value) }
        val recent = days.takeLast(10)
        val (bigDay, big) = days.maxBy { it.second.gross }
        return Card("${h.symbol} · deal value by day · ${h.span}", "violet")
            .headline("${Flows.rupees(all.gross)} on ${plural(days.size, "deal day")}", "biggest: ${Flows.show(bigDay)}, ${Flows.rupees(big.gross)} · one-way ${Flows.rupees(all.netSold)} sold, ${Flows.rupees(all.netBought)} bought · latest deal ${Flows.show(days.last().first)}")
            .viz("netbars", 56 + recent.size * 24, mapOf("unit" to "₹ Cr", "horizontal" to true, "color" to "blue", "yLabel" to "Deal day", "xLabel" to "Bought + sold (₹ Cr)",
                "items" to recent.map { (d, t) -> mapOf("label" to Flows.show(d), "value" to cr(t.gross), "note" to sides(t.bought, t.sold)) }),
                "Bulk and block deals in ${h.symbol} ${h.span}, oldest first: the value named clients bought plus sold on each deal day, ₹ crore." +
                    (if (recent.size < days.size) " The ${recent.size} most recent of ${days.size} deal days." else "") + " Tap a bar for the split.")
            .viz("donut", 170, kinds(all), "All of it by kind, ₹ crore: round trips were bought and sold back by the same client the same day; the rest was left as a one-way position that day.")
            .table("Deal days", listOf("Date", "Clients", "Bought", "Sold", "Net"), days.reversed().take(6).map { (d, t) ->
                Card.TableRow(listOf(Flows.show(d), t.links.size.toString(), Flows.rupees(t.bought), Flows.rupees(t.sold), DealsNet.signed(t.net)), listOf("", "", "up", "down", N.tone(t.net)), action = "/dealheat ${h.symbol}") })
            .pills("/dealsankey ${h.symbol}", "/dealheat ${h.symbol}", "/history ${h.symbol}", "/delivery ${h.symbol}", "/dealvalue")
            .sources("NSE").put("symbol", h.symbol)
            .json("${h.symbol}, ${h.span}: ${plural(book.deals.size, "bulk and block deal")} worth ${Flows.rupees(all.gross)} on ${plural(days.size, "day")}; biggest day ${Flows.show(bigDay)} (${Flows.rupees(big.gross)}). " +
                "One-way, named clients sold ${Flows.rupees(all.netSold)} and bought ${Flows.rupees(all.netBought)}; ${Flows.rupees(all.roundTrip)} was bought and sold back the same day. Source: NSE.")
    }
}

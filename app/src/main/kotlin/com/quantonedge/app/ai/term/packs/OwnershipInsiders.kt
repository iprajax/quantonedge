package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family.OWNERSHIP
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.OwnershipData.Trade
import java.time.LocalDate
import kotlin.math.abs

/** What the insider commands share: reading the market-wide PIT list, money and date wording. */
object OwnershipInsiders {
    /** How many of the newest market-wide filings are read (each is one small XBRL file). */
    const val MARKET_FILINGS = 60
    /** How many of one company's newest filings are read. */
    const val COMPANY_FILINGS = 12
    const val SOURCE = "NSE insider trading (PIT) filings"
    const val NOTE = "Disclosures under SEBI's insider-trading rules (Regulation 7), as filed with NSE in XBRL. Only open-market purchases and sales count as buying or selling here; " +
        "ESOP allotments, gifts, pledges and off-market transfers are shown but not counted. A disclosure records a trade, not the reason for it."

    /** 2026-12-08 → "8 Dec". */
    fun dm(d: LocalDate) = "${d.dayOfMonth} ${d.month.name.take(3).lowercase().replaceFirstChar { it.uppercase() }}"
    fun tone(v: Double) = if (v > 0.004) "up" else if (v < -0.004) "down" else ""
    fun day(d: LocalDate) = Flows.show(d)
    fun rupees(v: Double) = Flows.rupees(v)
    fun signed(v: Double) = (if (v > 0) "+" else "") + Flows.rupees(v)

    /** The market-wide read: newest filings of the last week, or the error card that explains what is missing. */
    suspend fun market(f: Fetch): Pair<OwnershipData.PitRead?, String?> {
        val json = f.nse(OwnershipData.pitRange(f.today.minusDays(7), f.today))
        if (OwnershipData.pitFilings(json).isEmpty()) return null to Card.error("Couldn't read NSE's insider-trading filings for the last week right now. Try again in a minute.", "/insider INFY")
        val r = OwnershipData.readPit(f, json, MARKET_FILINGS)
        if (r.trades.isEmpty()) return null to Card.error("NSE listed ${r.filings.size} insider filings but none of their XBRL files could be read right now. Try again in a minute.", "/insider INFY")
        return r to null
    }

    /** "60 newest filings, 10 Dec → 12 Dec" (and how many could be read, when not all). */
    fun coverage(r: OwnershipData.PitRead): String {
        val at = r.filings.mapNotNull { Flows.date(it.at) }
        return "${r.filings.size} newest filings" + (if (at.isEmpty()) "" else ", ${dm(at.min())} → ${dm(at.max())}") + if (r.read < r.filings.size) " (${r.read} readable)" else ""
    }

    class Company(val symbol: String, val bought: Double, val sold: Double, val trades: List<Trade>) {
        val net get() = bought - sold
        val gross get() = bought + sold
        /** The person group behind most of the traded value. */
        val who get() = trades.groupBy { it.group }.maxByOrNull { (_, l) -> l.sumOf { it.value } }?.key.orEmpty()
    }

    /** Open-market trades with a value, by company. */
    fun companies(trades: List<Trade>): List<Company> = trades.filter { it.market && it.value > 0 }.groupBy { it.symbol }.map { (s, l) ->
        Company(s, l.filter { it.side == "buy" }.sumOf { it.value }, l.filter { it.side == "sell" }.sumOf { it.value }, l)
    }
}

/** /insidermap — market-wide open-market insider trades by company, sized by value and coloured by direction. */
object OwnershipInsiderMap : Feature {
    override val id = "insidermap"
    override val usage = "/insidermap"
    override val help = "Insider buying and selling across the market by company, sized by value (latest NSE filings)"
    override val group = Group.MARKET
    override val method = "NSE's insider-trading (PIT, Regulation 7) list for the last week; the XBRL of the newest 60 filings is read on the phone. " +
        "Only open-market purchases and sales are counted, by company; tile size is the value traded, colour the net direction."
    override val triggers = listOf(Regex("""(?i)\b(market[- ]wide|all|latest) insider (trades|trading|buying|selling)\b"""))
    override val visuals = listOf(
        Visual("treemap", "Insider trades by company, sized by value", OWNERSHIP, "See which companies' insiders traded the most in the market in the latest filings",
            "Which company's insider activity to read first", "", listOf("insider trading", "insider buying", "insider selling", "pit", "map")),
        Visual("block:table", "Companies with the most insider trading", OWNERSHIP, "Read bought, sold and net insider value by company with who traded",
            "Whether the activity is promoter buying or staff selling", ""),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val (r, err) = OwnershipInsiders.market(f)
        if (r == null) return err!!
        val cos = OwnershipInsiders.companies(r.trades).sortedByDescending { it.gross }
        if (cos.isEmpty()) return Card.error("The ${r.filings.size} newest insider filings hold no open-market purchase or sale — only ESOPs, gifts, pledges or transfers. Try /pitmix.", "/pitmix")
        val bought = cos.sumOf { it.bought }; val sold = cos.sumOf { it.sold }; val net = bought - sold
        val shown = cos.take(24)
        return Card("Insider trades · market · ${OwnershipInsiders.coverage(r)}", if (net >= 0) "green" else "red")
            .headline("Net ${if (net >= 0) "bought" else "sold"} ${OwnershipInsiders.rupees(abs(net))}", "${cos.size} companies · bought ${OwnershipInsiders.rupees(bought)} · sold ${OwnershipInsiders.rupees(sold)} · open market only", OwnershipInsiders.tone(net))
            .viz("treemap", 280, mapOf("items" to shown.map { c -> mapOf("label" to c.symbol, "value" to Flows.round(c.gross / 1e5, 2), "change" to Flows.round(c.net / c.gross * 100, 1)) }),
                "Tile size: insider value traded in the market (bought + sold). Colour: net direction — +100% all buying, −100% all selling. Largest ${shown.size} companies.")
            .table("Most traded by insiders", listOf("Company", "Bought", "Sold", "Who"), cos.take(10).map { c ->
                Card.TableRow(listOf(c.symbol, if (c.bought > 0) OwnershipInsiders.rupees(c.bought) else "—", if (c.sold > 0) OwnershipInsiders.rupees(c.sold) else "—", c.who),
                    listOf("", if (c.bought > 0) "up" else "", if (c.sold > 0) "down" else "", ""), action = "/insiderlanes ${c.symbol}") })
            .note(OwnershipInsiders.NOTE)
            .pills("/insidernet", "/pitmix", "/promoterbuys", "/insiderlanes ${cos.first().symbol}")
            .sources(OwnershipInsiders.SOURCE)
            .json("Insider open-market trades in the ${OwnershipInsiders.coverage(r)}: ${cos.size} companies, bought ${OwnershipInsiders.rupees(bought)}, sold ${OwnershipInsiders.rupees(sold)}, " +
                "net ${OwnershipInsiders.signed(net)}. Most traded: " + cos.take(3).joinToString(", ") { "${it.symbol} ${OwnershipInsiders.rupees(it.gross)} (net ${OwnershipInsiders.signed(it.net)})" } + ". Source: NSE.")
    }
}

/** /insidernet — net insider value by company (top buyers and sellers), and the market's net by trade date. */
object OwnershipInsiderNet : Feature {
    override val id = "insidernet"
    override val usage = "/insidernet"
    override val help = "Net insider buying minus selling by company and by trade date, from the latest NSE filings"
    override val group = Group.MARKET
    override val method = "NSE's insider-trading (PIT) list for the last week; the newest 60 filings' XBRL read on the phone. Net = open-market purchases " +
        "minus open-market sales, by company and by the date of the trade."
    override val visuals = listOf(
        Visual("divbars", "Net insider value: top buyers and sellers", OWNERSHIP, "See which companies' insiders were net buyers and which net sellers",
            "Which company's insider buying deserves a closer look", "", listOf("net insider buying", "insider selling", "insider net", "pit")),
        Visual("netbars", "Market-wide insider net by trade date", OWNERSHIP, "See on which days insiders across the market were net buyers or sellers",
            "Whether insider selling is a one-day cluster or steady", "", listOf("insider flow", "daily", "net buying")),
        Visual("block:table", "Biggest net insider buyers and sellers", OWNERSHIP, "Read the largest net insider positions with the person group behind them",
            "Which name to open with /insiderlanes", ""),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val (r, err) = OwnershipInsiders.market(f)
        if (r == null) return err!!
        val cos = OwnershipInsiders.companies(r.trades).filter { abs(it.net) > 0 }
        if (cos.isEmpty()) return Card.error("The ${r.filings.size} newest insider filings hold no open-market purchase or sale. Try /pitmix.", "/pitmix")
        val buyers = cos.filter { it.net > 0 }.sortedByDescending { it.net }.take(6); val sellers = cos.filter { it.net < 0 }.sortedBy { it.net }.take(6)
        val shown = buyers + sellers.reversed()
        val money = OwnershipData.Money(shown.maxOf { abs(it.net) })
        val byDay = r.trades.filter { it.market && it.value > 0 }.groupBy { it.date }.toSortedMap().entries.toList().takeLast(10)
        val dayMoney = OwnershipData.Money(byDay.maxOfOrNull { (_, l) -> abs(l.sumOf { it.net }) } ?: 0.0)
        val net = cos.sumOf { it.net }
        val card = Card("Insider net · market · ${OwnershipInsiders.coverage(r)}", if (net >= 0) "green" else "red")
            .headline("${buyers.size} net buyers · ${cos.count { it.net < 0 }} net sellers", "Market net ${OwnershipInsiders.signed(net)}" +
                (buyers.firstOrNull()?.let { " · top buyer ${it.symbol} ${OwnershipInsiders.signed(it.net)}" } ?: "") + (sellers.firstOrNull()?.let { " · top seller ${it.symbol} ${OwnershipInsiders.signed(it.net)}" } ?: ""), OwnershipInsiders.tone(net))
            .viz("divbars", 50 + shown.size * 20, mapOf("unit" to money.unit, "digits" to 2, "xLabel" to "Net bought (${money.unit})", "yLabel" to "Company", "legend" to listOf("Net bought", "Net sold"),
                "items" to shown.map { c -> mapOf("label" to c.symbol, "value" to money.of(c.net), "note" to "${c.who} · ${c.trades.size} trade${if (c.trades.size == 1) "" else "s"}") }),
                "Open-market purchases minus sales by insiders of each company (${money.unit}); top ${buyers.size} net buyers and ${sellers.size} net sellers.")
        if (byDay.size >= 2) card.viz("netbars", 40 + byDay.size * 22, mapOf("unit" to dayMoney.unit, "signed" to true, "horizontal" to true, "yLabel" to "Trade date", "xLabel" to "Net bought (${dayMoney.unit})",
            "items" to byDay.reversed().map { (d, l) -> mapOf("label" to OwnershipInsiders.dm(d), "value" to dayMoney.of(l.sumOf { it.net }), "note" to "${l.size} trades") }),
            "All insiders in these filings: open-market purchases minus sales on each trade date (${dayMoney.unit}), newest on top.")
        return card.table("Largest net positions", listOf("Company", "Net", "Who"), (buyers.take(4) + sellers.take(4)).map { c ->
                Card.TableRow(listOf(c.symbol, OwnershipInsiders.signed(c.net), c.who), listOf("", OwnershipInsiders.tone(c.net), ""), action = "/insiderlanes ${c.symbol}") })
            .note(OwnershipInsiders.NOTE)
            .pills("/insidermap", "/pitmix", "/promoterbuys", "/insiderlanes ${(buyers.firstOrNull() ?: sellers.first()).symbol}")
            .sources(OwnershipInsiders.SOURCE)
            .json("Insider net open-market value in the ${OwnershipInsiders.coverage(r)}: ${buyers.size} top net buyers (" + buyers.take(3).joinToString(", ") { "${it.symbol} ${OwnershipInsiders.signed(it.net)}" } +
                ") and net sellers (" + sellers.take(3).joinToString(", ") { "${it.symbol} ${OwnershipInsiders.signed(it.net)}" } + "); market net ${OwnershipInsiders.signed(net)}. Source: NSE.")
    }
}

/** /pitmix — who files insider disclosures (promoters, directors, staff…) and how (market, ESOP, pledge, gift). */
object OwnershipPitMix : Feature {
    override val id = "pitmix"
    override val usage = "/pitmix"
    override val help = "Who the insiders in the latest filings are and how they traded: market, ESOP, pledge or gift"
    override val group = Group.MARKET
    override val method = "NSE's insider-trading (PIT) list for the last week; the newest 60 filings' XBRL read on the phone. Person categories as filed, " +
        "folded into six groups; modes folded into market buy, market sell, ESOP, pledge, off-market (gifts, transfers) and other."
    override val visuals = listOf(
        Visual("waffle", "How insiders traded, in 100 squares", OWNERSHIP, "See how much of the latest insider disclosures are market trades versus ESOPs, pledges and gifts",
            "Whether the latest insider flow is real buying or paperwork", "", listOf("insider", "pit", "how insiders trade", "esop", "pledge")),
        Visual("divbars", "Net market buying by insider group", OWNERSHIP, "Compare net open-market buying and selling by promoters, directors, staff and relatives",
            "Which insider group is on the buy side", "", listOf("promoter buying", "director selling", "insider groups")),
        Visual("block:table", "Insider groups: filings, bought, sold", OWNERSHIP, "Read each insider group's number of disclosures and market value bought and sold",
            "Which group's activity to follow up", ""),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val (r, err) = OwnershipInsiders.market(f)
        if (r == null) return err!!
        val t = r.trades
        val groups = OwnershipData.GROUPS.filter { g -> t.any { it.group == g } }
        val kinds = listOf("Market buy", "Market sell", "ESOP", "Pledge", "Off-market", "Other").filter { k -> t.any { OwnershipData.kind(it) == k } }
        val colours = mapOf("Market buy" to "green", "Market sell" to "red", "ESOP" to "blue", "Pledge" to "saffron", "Off-market" to "violet", "Other" to "muted")
        val rows = groups.map { g -> val l = t.filter { it.group == g }; Triple(g, l, l.filter { it.market && it.side == "buy" }.sumOf { it.value } to l.filter { it.market && it.side == "sell" }.sumOf { it.value }) }
        val traded = rows.filter { it.third.first + it.third.second > 0 }
        val marketShare = t.count { it.market } * 100.0 / t.size
        val top = rows.maxByOrNull { it.second.size }!!
        val card = Card("Insider mix · ${OwnershipInsiders.coverage(r)}", "blue")
            .headline("${t.size} disclosures · ${Flows.round(marketShare, 0).toInt()}% market trades", "${top.first} filed most (${top.second.size}) · " +
                kinds.joinToString(" · ") { k -> "${t.count { OwnershipData.kind(it) == k }} ${k.lowercase()}" })
            .viz("waffle", 170, mapOf("unit" to "", "total" to "100 squares = all ${t.size} disclosure lines", "items" to kinds.map { k ->
                mapOf("label" to k, "value" to t.count { OwnershipData.kind(it) == k }, "color" to colours[k]) }),
                "Share of the disclosure lines by how the shares changed hands; the legend gives the number of lines.")
        if (traded.isNotEmpty()) {
            val money = OwnershipData.Money(traded.maxOf { abs(it.third.first - it.third.second) })
            card.viz("divbars", 50 + traded.size * 24, mapOf("unit" to money.unit, "digits" to 2, "xLabel" to "Net bought (${money.unit})", "yLabel" to "Insider group", "legend" to listOf("Net bought", "Net sold"),
                "items" to traded.map { (g, _, bs) -> mapOf("label" to g, "value" to money.of(bs.first - bs.second), "note" to "bought ${OwnershipInsiders.rupees(bs.first)} · sold ${OwnershipInsiders.rupees(bs.second)}") }),
                "Open-market purchases minus sales by each insider group (${money.unit}); ESOPs, gifts and pledges are not counted.")
        }
        return card.table("By insider group", listOf("Group", "Lines", "Bought", "Sold"), rows.map { (g, l, bs) ->
                Card.TableRow(listOf(g, "${l.size}", if (bs.first > 0) OwnershipInsiders.rupees(bs.first) else "—", if (bs.second > 0) OwnershipInsiders.rupees(bs.second) else "—"),
                    listOf("", "", if (bs.first > 0) "up" else "", if (bs.second > 0) "down" else "")) })
            .note(OwnershipInsiders.NOTE)
            .pills("/insidermap", "/insidernet", "/promoterbuys")
            .sources(OwnershipInsiders.SOURCE)
            .json("Insider disclosures in the ${OwnershipInsiders.coverage(r)}: ${t.size} lines; " + rows.joinToString(", ") { (g, l, _) -> "$g ${l.size}" } + ". By mode: " +
                kinds.joinToString(", ") { k -> "$k ${t.count { OwnershipData.kind(it) == k }}" } + ". Source: NSE.")
    }
}

/** /insiderlanes SYMBOL — one company's insider disclosures as lanes by person group, and net market value by person. */
object OwnershipInsiderLanes : Feature {
    override val id = "insiderlanes"
    override val usage = "/insiderlanes INFY"
    override val help = "One company's insider disclosures as lanes by who filed: promoters, directors, staff, relatives"
    override val group = Group.STOCK
    override val method = "NSE's insider-trading (PIT) list for the company; the XBRL of its newest 12 filings is read on the phone. Lanes are person " +
        "categories as filed, folded into six groups; net value counts only open-market purchases and sales."
    override val visuals = listOf(
        Visual("timeline", "Insider disclosures in lanes by who filed", OWNERSHIP, "See when each kind of insider of one company traded and how often",
            "Whether promoters, directors or staff are the ones active", "INFY", listOf("insider trades", "promoter", "director", "esop", "lanes")),
        Visual("divbars", "Net market value by insider", OWNERSHIP, "See which named insiders bought or sold the stock in the market, and how much",
            "Whose trades matter most", "INFY", listOf("insider selling", "insider buying", "who sold", "director selling")),
        Visual("block:table", "Latest insider disclosures", OWNERSHIP, "Read the newest disclosures with person, kind of trade and value",
            "Which filing to open on NSE", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = OwnershipPack.symbolOr(arg, f) ?: return Card.error("Which company? Try /insiderlanes INFY.")
        val json = f.nse(OwnershipData.PIT_PATH + "&symbol=" + Flows.q(sym))
        val list = OwnershipData.pitFilings(json)
        if (list.isEmpty()) return Card.error("NSE lists no insider-trading filings for $sym since May 2026 (the new XBRL format). Check the symbol, or try /insider $sym for older ones.", "/insider $sym")
        val r = OwnershipData.readPit(f, json, OwnershipInsiders.COMPANY_FILINGS)
        val t = r.trades.sortedByDescending { it.date }
        if (t.isEmpty()) return Card.error("NSE lists ${list.size} insider filings for $sym but their XBRL files couldn't be read right now. Try again in a minute.", "/insider $sym")
        val lanes = OwnershipData.GROUPS.filter { g -> t.any { it.group == g } }
        val people = t.filter { it.market && it.value > 0 }.groupBy { it.person }.map { (p, l) -> Triple(p, l.sumOf { it.net }, l) }.sortedByDescending { abs(it.second) }.take(8)
        val net = people.sumOf { it.second }
        val from = t.last().date; val to = t.first().date
        val kinds = t.groupingBy { OwnershipData.kind(it) }.eachCount().entries.sortedByDescending { it.value }
        val card = Card("$sym · insider lanes · ${r.filings.size} filings", if (net >= 0) "green" else "red")
            .headline(if (people.isEmpty()) "${t.size} disclosures, no market trade" else "Insiders net ${if (net >= 0) "bought" else "sold"} ${OwnershipInsiders.rupees(abs(net))}",
                "${OwnershipInsiders.day(from)} → ${OwnershipInsiders.day(to)} · " + kinds.take(3).joinToString(" · ") { "${it.value} ${it.key.lowercase()}" }, OwnershipInsiders.tone(net))
            .viz("timeline", 70 + lanes.size * 34, mapOf("lanes" to lanes, "yLabel" to "Who filed", "xLabel" to "Trade date",
                "points" to t.reversed().map { x -> mapOf("t" to x.date.toString(), "lane" to x.group, "label" to "${Flows.clip(x.person, 22)} · ${OwnershipData.kind(x)} ${OwnershipInsiders.rupees(x.value)}") }),
                "Each dot is one disclosure on its trade date, in the lane of the person's group. Tap a dot for who, what and how much.")
        if (people.isNotEmpty()) {
            val money = OwnershipData.Money(people.maxOf { abs(it.second) })
            card.viz("divbars", 50 + people.size * 22, mapOf("unit" to money.unit, "digits" to 2, "xLabel" to "Net bought in the market (${money.unit})", "yLabel" to "Insider", "legend" to listOf("Bought", "Sold"),
                "items" to people.map { (p, v, l) -> mapOf("label" to Flows.clip(p, 18), "value" to money.of(v), "note" to "${l.first().category} · ${l.size} trade${if (l.size == 1) "" else "s"}") }),
                "Open-market purchases minus sales by each named insider (${money.unit}). ESOPs, gifts and transfers are in the lanes above but not here.")
        }
        return card.table("Latest disclosures", listOf("Date", "Who", "Kind", "Value"), t.take(8).map { x ->
                Card.TableRow(listOf(OwnershipInsiders.dm(x.date), Flows.clip(x.person, 20), OwnershipData.kind(x), OwnershipInsiders.rupees(x.value)),
                    listOf("", "", if (x.market) (if (x.side == "buy") "up" else "down") else "", "")) })
            .note(OwnershipInsiders.NOTE)
            .pills("/insider $sym", "/promotershift $sym", "/holdtrend $sym", "/insidermap")
            .sources(OwnershipInsiders.SOURCE).put("symbol", sym)
            .json("$sym insider disclosures ${OwnershipInsiders.day(from)} to ${OwnershipInsiders.day(to)} (${r.filings.size} newest filings, ${t.size} lines): " +
                lanes.joinToString(", ") { g -> "$g ${t.count { it.group == g }}" } + ". " +
                (if (people.isEmpty()) "No open-market trade." else "Open-market net ${OwnershipInsiders.signed(net)}; largest " + people.first().let { "${it.first} ${OwnershipInsiders.signed(it.second)}" } + ".") + " Source: NSE.")
    }
}

/** /promoterbuys — promoters buying (and selling) their own company's shares in the open market, from takeover-code disclosures. */
object OwnershipPromoterBuys : Feature {
    override val id = "promoterbuys"
    override val usage = "/promoterbuys"
    override val help = "Promoters buying or selling their own company in the open market this month (SAST disclosures)"
    override val group = Group.MARKET
    override val method = "NSE's takeover-code (SAST Regulation 29) disclosures for the last 30 days, promoter filers only, open-market acquisitions and sales. " +
        "Stakes are % of the company as filed by the acquirer (with persons acting in concert where they filed so); repeated identical filings are counted once."
    override val triggers = listOf(Regex("""(?i)\bpromoters? (open[- ]market )?(buys|purchases|creeping acquisitions?)\b"""))
    override val visuals = listOf(
        Visual("dumbbell", "Promoter buys: stake before → after", OWNERSHIP, "See which promoters raised their stake from the open market this month, and by how much",
            "Which promoter purchase is large enough to read", "", listOf("promoter buying", "creeping acquisition", "sast", "stake increase")),
        Visual("divbars", "Net promoter market buying by company", OWNERSHIP, "Compare promoters' open-market buying and selling across companies",
            "Where promoters are adding and where they are exiting", "", listOf("promoter selling", "promoter buying", "net", "stake")),
        Visual("block:table", "Latest promoter open-market disclosures", OWNERSHIP, "Read the newest promoter purchases and sales with stake after",
            "Which disclosure to open on NSE", ""),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val all = OwnershipData.sast(f.nse(OwnershipData.sastPath(f.today.minusDays(30), f.today)))
        if (all.isEmpty()) return Card.error("Couldn't read NSE's takeover-code (SAST) disclosures for the last 30 days right now. Try again in a minute.", "/insidermap")
        val mine = all.filter { it.promoter && it.mode.contains("Open Market", true) }
        val buys = mine.filter { it.side == "buy" }; val sells = mine.filter { it.side == "sell" }
        if (buys.isEmpty() && sells.isEmpty()) return Card.error("No promoter bought or sold in the open market in the ${all.size} SAST disclosures of the last 30 days.", "/insidermap")
        val from = all.minOf { it.date }; val to = all.maxOf { it.date }
        val shown = buys.filter { it.points > 0 && it.after >= it.points }.sortedByDescending { it.points }.distinctBy { it.symbol }.take(10)
        val net = mine.groupBy { it.symbol }.map { (s, l) -> s to l.sumOf { if (it.side == "buy") it.points else -it.points } }.filter { abs(it.second) > 0 }.sortedByDescending { it.second }
        val shownNet = (net.filter { it.second > 0 }.take(7) + net.filter { it.second < 0 }.takeLast(5))
        val buyers = buys.map { it.symbol }.toSet(); val sellers = sells.map { it.symbol }.toSet()
        val card = Card("Promoter open-market deals · ${OwnershipInsiders.day(from)} → ${OwnershipInsiders.day(to)}", "green")
            .headline("${buys.size} promoter buys in ${buyers.size} companies", "${sells.size} sales in ${sellers.size} · largest buy " +
                (shown.firstOrNull()?.let { "${it.symbol} +${OwnershipData.round(it.points)} pts" } ?: "—") + " · SAST Reg 29", if (buys.size >= sells.size) "up" else "down")
        if (shown.isNotEmpty()) card.viz("dumbbell", 60 + shown.size * 24, mapOf("aLabel" to "Before", "bLabel" to "After", "unit" to "%", "mode" to "change", "xLabel" to "Promoter filer's stake (%)",
            "items" to shown.map { s -> mapOf("label" to s.symbol, "a" to OwnershipData.round(s.after - s.points), "b" to OwnershipData.round(s.after), "note" to "${Flows.clip(s.who, 30)} · ${OwnershipInsiders.day(s.date)}") }),
            "Each company's largest promoter open-market purchase: hollow dot = the filer's stake before, filled = after, as % of the company; right column = points bought.")
        if (shownNet.isNotEmpty()) card.viz("divbars", 50 + shownNet.size * 20, mapOf("unit" to "pts", "digits" to 2, "xLabel" to "Net bought (% points of the company)", "yLabel" to "Company",
            "legend" to listOf("Net bought", "Net sold"), "items" to shownNet.map { (s, v) -> mapOf("label" to s, "value" to OwnershipData.round(v), "note" to "${mine.count { it.symbol == s }} disclosures") }),
            "Promoter open-market purchases minus sales over the window, in percentage points of each company's shares.")
        return card.table("Latest promoter disclosures", listOf("Date", "Company", "Change", "Holds"), mine.take(10).map { s ->
                Card.TableRow(listOf(OwnershipInsiders.dm(s.date), s.symbol,
                    (if (s.side == "buy") "+" else "−") + "${OwnershipData.round(s.points)} pts", OwnershipData.pct(s.after)), listOf("", "", if (s.side == "buy") "up" else "down", ""), action = "/promotershift ${s.symbol}") })
            .note("Takeover-code disclosures (SEBI SAST Regulation 29) by promoters, as filed with NSE. Stakes are the filer's own figures; small trades round to 0.00 points. A purchase is a fact on file, not a signal.")
            .pills(*listOfNotNull("/insidermap", "/insidernet", "/pitmix", shown.firstOrNull()?.let { "/promotershift ${it.symbol}" }).toTypedArray())
            .sources("NSE SAST disclosures")
            .json("Promoter open-market SAST disclosures ${OwnershipInsiders.day(from)} to ${OwnershipInsiders.day(to)}: ${buys.size} purchases in ${buyers.size} companies, ${sells.size} sales in ${sellers.size}. " +
                (shown.take(3).joinToString(", ") { "${it.symbol} +${OwnershipData.round(it.points)} pts to ${OwnershipData.pct(it.after)}" }.ifEmpty { "No purchase with a stated size." }) + ". Source: NSE.")
    }
}

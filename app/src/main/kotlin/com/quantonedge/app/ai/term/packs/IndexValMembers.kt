package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.ExchangeFeeds
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.IndexValKit.f0
import com.quantonedge.app.ai.term.packs.IndexValKit.f1

/** An index's official members (NSE Indices list with Industry) joined to the phone's own NSE price history. */
internal object IndexValMembersKit {
    /** NSE index name → the NSE Indices constituent file (ind_<slug>list.csv); every slug checked against niftyindices.com. */
    private val LISTS: Map<String, String> = linkedMapOf(
        "Nifty 50" to "nifty50", "Nifty Next 50" to "niftynext50", "Nifty 100" to "nifty100", "Nifty 200" to "nifty200", "Nifty 500" to "nifty500",
        "Nifty Midcap 50" to "niftymidcap50", "NIFTY Midcap 100" to "niftymidcap100", "Nifty Midcap 150" to "niftymidcap150", "NIFTY LargeMidcap 250" to "niftylargemidcap250",
        "Nifty MidSmallcap 400" to "niftymidsmallcap400", "Nifty Smallcap 50" to "niftysmallcap50", "NIFTY Smallcap 100" to "niftysmallcap100",
        "Nifty Smallcap 250" to "niftysmallcap250", "Nifty Microcap 250" to "niftymicrocap250_",
    ) + Sectors.ALL.associate { it.index to it.file.removePrefix("ind_").removeSuffix("list") }

    const val NEED = "Member moves and trading come from the NSE price history on your phone. Download at least a year of market history."
    const val METHOD = "Members and their industry from NSE Indices' official constituent list (niftyindices.com). Traded value, 1-month and 1-year changes from NSE's " +
        "daily bhavcopy history on this phone (adjusted for splits and bonuses). NSE does not publish index weights in a free daily feed, so tiles are sized by each " +
        "member's average daily traded value over the last 63 sessions — where the trading is, not the index weight."

    val INDUSTRY = mapOf("Financial Services" to "Fin", "Information Technology" to "IT", "Fast Moving Consumer Goods" to "FMCG", "Automobile and Auto Components" to "Auto",
        "Oil Gas & Consumable Fuels" to "Oil", "Metals & Mining" to "Metal", "Healthcare" to "Health", "Consumer Durables" to "Durab", "Consumer Services" to "CnSvc",
        "Construction Materials" to "Cement", "Capital Goods" to "CapGd", "Telecommunication" to "Telco", "Construction" to "Constr", "Chemicals" to "Chem",
        "Media Entertainment & Publication" to "Media", "Diversified" to "Divers", "Forest Materials" to "Forest", "Textiles" to "Textil", "Services" to "Svcs", "Realty" to "Realty", "Power" to "Power")
    fun ind(s: String) = INDUSTRY[s] ?: s.take(6)
    private val MID = mapOf("Financial Services" to "Financials", "Oil Gas & Consumable Fuels" to "Oil & Gas", "Automobile and Auto Components" to "Auto",
        "Information Technology" to "IT", "Fast Moving Consumer Goods" to "FMCG", "Construction Materials" to "Constr. mat.", "Media Entertainment & Publication" to "Media",
        "Consumer Services" to "Cons. services", "Consumer Durables" to "Cons. durables", "Telecommunication" to "Telecom")
    /** A label for a chart with a wide label column. */
    fun mid(s: String) = MID[s] ?: if (s.length <= 15) s else ind(s)

    class M(val symbol: String, val company: String, val industry: String, val valueCr: Double?, val m1: Double?, val y1: Double?)
    class Loaded(val index: String, val members: List<M>, val asOf: java.time.LocalDate) { val priced get() = members.filter { it.valueCr != null } }

    fun names() = LISTS.keys
    fun known() = "Nifty 50, Next 50, 100, 200, 500, Midcap 50/100/150, Smallcap 50/100/250, Microcap 250, LargeMidcap 250, MidSmallcap 400, and the sector indices (Bank, IT, Auto, Pharma…)"

    /** Error card JSON on the left, members on the right. */
    suspend fun load(arg: String, f: Fetch): Pair<String?, Loaded?> {
        val name = if (arg.isBlank()) "Nifty 50" else IndexValKit.resolve(arg, LISTS.keys)
            ?: return Card.error("No official member list for \"$arg\" here. Try: ${known()}.", "/constituents Nifty 50") to null
        val list = ExchangeFeeds.parseIndexConstituents(runCatching { f.get(ExchangeFeeds.niftyIndexUrl(LISTS.getValue(name))) }.getOrDefault(""))
        if (list.isEmpty()) return Card.error("NSE Indices' member list for $name did not load. Check the connection and try again.", "/indexpe $name") to null
        val p: Panel = f.market(300)?.takeIf { it.days > 60 } ?: return Card.error(NEED, "/data 1y") to null
        val d = p.days - 1
        val members = list.map { m ->
            val i = p.of(m.symbol)
            val v = i?.let { s -> (maxOf(0, d - 62)..d).map { p.value[s][it] }.filter { !it.isNaN() }.takeIf { it.size >= 20 }?.average()?.div(1e7) }
            M(m.symbol, m.company, m.industry, v, i?.let { Market.change(p, it, d, 21)?.times(100) }, i?.let { Market.change(p, it, d, 252)?.times(100) })
        }
        if (members.none { it.valueCr != null }) return Card.error("None of $name's members are in your stored price history yet. Update the market history.", "/data 1y") to null
        return null to Loaded(name, members, p.dates[d])
    }
}

/** /constituents INDEX — an index's official members grouped by industry, sized by trading, coloured by the month's move. */
internal object IndexValConstituents : Feature {
    override val id = "constituents"
    override val usage = "/constituents Nifty 50"
    override val help = "An index's official members by industry, sized by trading and coloured by the month's move"
    override val group = Group.MARKET
    override val requires = "market"
    override val method = IndexValMembersKit.METHOD
    override val triggers = listOf(Regex("""(?i)\b(nifty|index) (constituents|members)\b"""))
    override val visuals = listOf(
        Visual("icicle", "Index members by industry and trading", Family.INDICES, "See what an index is made of and where its trading concentrates",
            "Which industries and stocks to look at inside an index", "Nifty 50", listOf("constituents", "index members", "nifty stocks", "industry")),
        Visual("divbars", "Members' 1-month movers", Family.INDICES, "Find the index members that moved most over the last month",
            "Which members drove the index lately", "Nifty 50", listOf("index movers", "best members", "worst members")),
        Visual("block:table", "Most traded members", Family.INDICES, "Read the members with the most trading, their industry and moves", "Which stock to open next", "Nifty 50"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val (err, l) = IndexValMembersKit.load(arg, f); if (l == null) return err!!
        val priced = l.priced.sortedByDescending { it.valueCr }
        val total = priced.sumOf { it.valueCr!! }
        val byInd = priced.groupBy { it.industry }.entries.sortedByDescending { e -> e.value.sumOf { it.valueCr!! } }
        val industries = l.members.map { it.industry }.distinct().size
        val moved = priced.filter { it.m1 != null }.sortedByDescending { it.m1 }
        val movers = if (moved.size > 12) moved.take(6) + moved.takeLast(6) else moved
        val top = priced.first()
        val missing = l.members.size - priced.size
        val root = mapOf("name" to l.index, "children" to byInd.map { (ind, ms) -> mapOf("name" to IndexValMembersKit.ind(ind), "full" to ind,
            "children" to ms.map { m -> mapOf("name" to m.symbol, "value" to m.valueCr, "change" to m.m1, "note" to "${m.company} · ₹${f0(m.valueCr!!)} Cr/day" + (m.y1?.let { " · 1Y ${N.pct(it)}" } ?: "")) }) })
        val c = Card("${l.index} · members · ${IndexValKit.d(l.asOf)}", "blue")
            .headline("${l.members.size} members in $industries industries", "Most traded: ${top.symbol} ₹${f0(top.valueCr!!)} Cr a day (${f0(top.valueCr / total * 100)}% of the index's trading)" +
                (moved.firstOrNull()?.let { " · 1M best ${it.symbol} ${N.pct(it.m1!!)}" } ?: ""), "")
            .viz("icicle", 320, mapOf("unit" to "₹ Cr/day", "sizeLabel" to "Size: avg daily traded value, 3 months", "colorLabel" to "Colour: 1-month change", "root" to root),
                "Left: industries; right: their members. Height = average daily traded value over the last 63 sessions (not index weight); colour = 1-month change." +
                    (if (missing > 0) " $missing member${if (missing > 1) "s" else ""} not in your price history are left out." else ""))
        if (movers.size >= 2) c.viz("divbars", 30 + movers.size * 20, mapOf("unit" to "%", "digits" to 1, "xLabel" to "1-month change (%)", "yLabel" to "Member",
            "items" to movers.map { mapOf("label" to it.symbol, "value" to it.m1, "note" to "${it.company} · ${it.industry}") }),
            "Bars: 1-month price change of the " + (if (movers.size < moved.size) "6 best and 6 worst of ${moved.size} members" else "members") + ", from your NSE price history.")
        return c.table("Most traded members", listOf("Stock", "Industry", "₹Cr/day", "1M", "1Y"), priced.take(16).map { m ->
                Card.TableRow(listOf(m.symbol, IndexValMembersKit.ind(m.industry), f0(m.valueCr!!), m.m1?.let { N.pct(it) } ?: "—", m.y1?.let { N.pct(it) } ?: "—"),
                    listOf("", "", "", N.tone(m.m1 ?: 0.0), N.tone(m.y1 ?: 0.0)), action = "/quote ${m.symbol}") })
            .pills("/indexmix ${l.index}", "/indexpe ${l.index}", "/heatmap ${l.index.uppercase()}", "/indexrisk ${l.index}", "/quote ${top.symbol}")
            .sources("NSE Indices", "NSE (your copy)")
            .json("${l.index} has ${l.members.size} members in $industries industries (NSE Indices list). Most traded over 3 months: ${top.symbol} at ₹${f0(top.valueCr)} Cr a day, " +
                "${byInd.first().key} the most traded industry (${f0(byInd.first().value.sumOf { it.valueCr!! } / total * 100)}% of members' trading)" +
                (moved.firstOrNull()?.let { "; best 1-month member ${it.symbol} ${N.pct(it.m1!!)}, worst ${moved.last().symbol} ${N.pct(moved.last().m1!!)}" } ?: "") + ".")
    }
}

/** /indexmix INDEX — the industry mix of an index: share of members against share of trading, and each industry's equal-weight move. */
internal object IndexValMix : Feature {
    override val id = "indexmix"
    override val usage = "/indexmix Nifty 50"
    override val help = "An index's industry mix: share of members vs share of trading, and each industry's move"
    override val group = Group.MARKET
    override val requires = "market"
    override val method = IndexValMembersKit.METHOD + " Industry moves are the plain average of its members' changes (equal weight), not the index's own weighting."
    override val visuals = listOf(
        Visual("groupbars", "Industry share of members vs trading", Family.INDICES, "See which industries dominate an index by count and by trading",
            "Which industries an index really leans on", "Nifty 50", listOf("industry mix", "sector mix", "index composition")),
        Visual("divbars", "Industry 1-year move inside an index", Family.SECTORS, "Compare how each industry's members moved over a year inside one index",
            "Which industries carried or dragged the index", "Nifty 50", listOf("industry returns", "sector inside index")),
        Visual("block:table", "Industry mix table", Family.INDICES, "Read each industry's member count, trading share and moves", "Which industry to open next", "Nifty 50"),
    )

    private class Ind(val name: String, val members: Int, val priced: Int, val valueCr: Double, val m1: Double?, val y1: Double?)

    override suspend fun run(arg: String, f: Fetch): String {
        val (err, l) = IndexValMembersKit.load(arg, f); if (l == null) return err!!
        val total = l.priced.sumOf { it.valueCr!! }
        val inds = l.members.groupBy { it.industry }.map { (k, ms) -> val pr = ms.filter { it.valueCr != null }
            Ind(k, ms.size, pr.size, pr.sumOf { it.valueCr!! }, pr.mapNotNull { it.m1 }.takeIf { it.isNotEmpty() }?.average(), pr.mapNotNull { it.y1 }.takeIf { it.isNotEmpty() }?.average()) }
            .sortedByDescending { it.valueCr }
        val n = l.members.size.toDouble()
        val top = inds.first()
        val bars = inds.take(5)
        val yr = inds.filter { it.y1 != null }.sortedByDescending { it.y1 }.take(14)
        val c = Card("${l.index} · industry mix · ${IndexValKit.d(l.asOf)}", "blue")
            .headline("${top.name}: ${f0(top.valueCr / total * 100)}% of trading", "${top.members} of ${l.members.size} members (${f0(top.members / n * 100)}%) · ${inds.size} industries", "")
            .viz("groupbars", 220, mapOf("unit" to "", "xLabel" to "Industry", "series" to listOf("% of members", "% of trading"),
                "items" to bars.map { mapOf("label" to IndexValMembersKit.ind(it.name), "values" to listOf(Math.round(it.members / n * 1000) / 10.0, Math.round(it.valueCr / total * 1000) / 10.0)) }),
                "For the ${bars.size} most traded of ${inds.size} industries: share of the index's members (blue) and share of their combined daily traded value over 3 months (green), in %.")
        if (yr.size >= 2) c.viz("divbars", 30 + yr.size * 20, mapOf("unit" to "%", "digits" to 1, "xLabel" to "1-year change, equal weight (%)", "yLabel" to "Industry",
            "items" to yr.map { mapOf("label" to IndexValMembersKit.mid(it.name), "value" to it.y1, "note" to "${it.name} · ${it.priced} members averaged") }),
            "Bars: the plain average 1-year change of each industry's members in ${l.index}, from your NSE price history.")
        return c.table("Industries by share of trading", listOf("Industry", "Members", "Trade %", "1M", "1Y"), inds.take(16).map { i ->
                Card.TableRow(listOf(IndexValMembersKit.ind(i.name), "${i.members}", f1(i.valueCr / total * 100), i.m1?.let { N.pct(it) } ?: "—", i.y1?.let { N.pct(it) } ?: "—"),
                    listOf("", "", "", N.tone(i.m1 ?: 0.0), N.tone(i.y1 ?: 0.0))) })
            .pills("/constituents ${l.index}", "/indexpe ${l.index}", "/indexval sector", "/sectorboard 1y", "/indexrange ${l.index}")
            .sources("NSE Indices", "NSE (your copy)")
            .json("${l.index}: ${inds.size} industries; ${top.name} has ${top.members} of ${l.members.size} members and ${f0(top.valueCr / total * 100)}% of members' daily trading over 3 months" +
                (yr.firstOrNull()?.let { "; best industry over 1 year (equal weight) ${it.name} ${N.pct(it.y1!!)}, worst ${yr.last().name} ${N.pct(yr.last().y1!!)}" } ?: "") + ".")
    }
}

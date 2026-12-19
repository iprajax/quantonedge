package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.term.ArtifactCatalog
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.StockFeeds
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.CompanyProfileData.fix
import com.quantonedge.app.ai.term.packs.CompanyProfileData.norm
import com.quantonedge.app.ai.term.packs.CompanyProfileData.r1
import com.quantonedge.app.ai.term.packs.CompanyProfileData.r2
import java.time.LocalDate
import java.util.TreeMap

/** Who a company is: /profile, /snapshot and /memberships, all read off NSE's own quote of the company. */
object CompanyProfileIdentity {
    private val FAMILY = ArtifactCatalog.Family.COMPANY

    private suspend fun identity(arg: String, f: Fetch): Pair<String, CompanyProfileData.Identity>? {
        val sym = arg.trim().takeIf { it.isNotEmpty() }?.let { f.resolve(it) } ?: return null
        return CompanyProfileData.identity(f.nse(StockFeeds.quotePath(sym)))?.let { sym to it }
    }
    private fun noQuote(arg: String, usage: String) =
        if (arg.isBlank()) Card.error("Which company? Try $usage.") else Card.error("NSE returned no quote for \"${arg.trim()}\". Check the symbol: it must be an NSE-listed company, e.g. $usage.")

    // ---------------------------------------------------------------- /profile

    object Profile : Feature {
        override val id = "profile"
        override val usage = "/profile INFY"
        override val help = "Who a company is: NSE industry ladder, listing age, size, indices and what it filed lately"
        override val group = Group.STOCK
        override val method = "NSE's quote of the company gives its four-level industry classification (macro, sector, industry, basic industry), listing date, " +
            "face value, shares issued, market cap and free-float market cap, and the NSE indices it is in. The size bucket is read off that list " +
            "(Nifty 100 = large, Midcap 150 = mid, Smallcap 250 = small). Its NSE announcements of the last six months are sorted on the phone into what " +
            "the company did (results, deals, people, capital, payouts, business) by keyword rules; routine filings are left out of the chart."
        override val visuals = listOf(
            Visual("idstrip", "Company identity strip", FAMILY, "See in one strip what a company is, how long it has been listed and how big it is",
                "Whether this is the business and size you thought it was", "INFY", listOf("profile", "industry", "listing", "about")),
            Visual("timeline", "What the company filed lately", FAMILY, "See the last six months of a company's filings, sorted by what it did",
                "Which recent act to read about first", "INFY", listOf("filings", "lately", "what it did", "activity")),
            Visual("block:table", "Company identity facts", FAMILY, "Read the ISIN, listing date, face value, shares, market cap and free float",
                "Which identifiers and size figures to use", "INFY", listOf("isin", "face value", "shares", "free float")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val (sym, id) = identity(arg, f) ?: return noQuote(arg, usage)
            val acts = CompanyProfileData.acts(f.nse(CompanyProfileData.announcementsPath(sym, f.today.minusDays(182), f.today)))
            return build(sym, id, acts, f.today)
        }

        fun build(sym: String, id: CompanyProfileData.Identity, acts: List<CompanyProfileData.Act>, today: LocalDate): String {
            val q = id.q
            val name = q.name.ifBlank { sym }
            val age = id.years(today)
            val size = CompanyProfileData.sizeBucket(q.indexList)
            val since = today.minusDays(182)
            val recent = acts.filter { !it.routine && !it.date.isBefore(since) }
            val lanes = recent.groupBy { it.group }.entries.sortedByDescending { it.value.size }.take(6)
            val facts = listOfNotNull(
                id.faceValue?.let { "Face value" to "₹" + N.num(it) },
                id.shares?.let { "Shares issued" to N.num(it / 1e7) + " Cr" },
                q.marketCap?.let { "Market cap" to StockFeeds.crore(it) },
                id.freeFloat?.let { "Free float" to fix(it) + "%" })
            val card = Card("$sym · company profile", "violet")
                .headline(name, listOfNotNull(id.basic.ifBlank { id.industry }.ifBlank { null }, id.listed?.let { "listed ${it.year}" + (age?.let { a -> " (${CompanyProfileData.years(a)} yrs)" } ?: "") },
                    size, if (q.indexList.isNotEmpty()) "in ${q.indexList.size} NSE indices" else null).joinToString(" · "))
                .viz("idstrip", 264, mapOf("name" to name, "symbol" to sym, "levels" to id.levels.map { mapOf("k" to it.first, "v" to it.second) },
                    "listed" to id.listed?.toString(), "asOf" to today.toString(), "facts" to facts.map { mapOf("k" to it.first, "v" to it.second) }),
                    "Top: NSE's industry ladder, broadest first. Middle: years listed on NSE, from the listing date to today. Bottom: size figures from NSE's quote.")
            if (lanes.isNotEmpty()) card.viz("timeline", 70 + lanes.size * 34, mapOf("lanes" to lanes.map { CompanyProfileData.shortGroup(it.key) }, "yLabel" to "What it did", "xLabel" to "Filed on",
                "points" to lanes.flatMap { (g, xs) -> xs.map { mapOf("t" to it.date.toString(), "label" to it.label + ": " + Flows.clip(it.gist, 40), "lane" to CompanyProfileData.shortGroup(g)) } }),
                "Each dot is one NSE filing in the last six months, on the day it was filed, in the row of what it says the company did. Routine filings are left out. Tap a dot.")
            val rows = listOfNotNull(
                id.isin.takeIf { it.isNotBlank() }?.let { listOf("ISIN", it) },
                id.listed?.let { listOf("Listed on NSE", Flows.show(it) + (age?.let { a -> " · ${CompanyProfileData.years(a)} yrs" } ?: "")) },
                id.levels.lastOrNull()?.let { listOf(it.first, it.second) },
                id.faceValue?.let { listOf("Face value", "₹" + N.num(it)) },
                id.shares?.let { listOf("Shares issued", N.num(it / 1e7) + " Cr") },
                q.marketCap?.let { listOf("Market cap", StockFeeds.crore(it) + (size?.let { s -> " · " + s.substringBefore(" ·") } ?: "")) },
                id.ffmc?.let { listOf("Free-float market cap", StockFeeds.crore(it) + (id.freeFloat?.let { p -> " · ${fix(p)}%" } ?: "")) },
                q.symbolPe?.let { listOf("P/E", StockFeeds.fix(it) + (q.sectorPe?.let { s -> " · ${q.sectorIndex.ifBlank { "sector" }} ${StockFeeds.fix(s)}" } ?: "")) },
                listOf("Status", listOf(id.status, id.board.takeIf { it.isNotBlank() }?.let { "$it board" }).filterNotNull().filter { it.isNotBlank() }.joinToString(" · ").ifBlank { "—" }),
            )
            card.table("Identity", listOf("Fact", "Value"), rows.map { Card.TableRow(it) })
            val latest = recent.lastOrNull()
            return card.note("NSE's listing date is when the company listed on NSE; NSE opened in 1994, so older companies may have listed elsewhere earlier. " +
                    "A profile says what the company is, not whether its shares are good value.")
                .sources(CompanyProfileData.SOURCE)
                .pills("/snapshot $sym", "/storyline $sym", "/memberships $sym", "/peersmap $sym", "/companyacts $sym")
                .put("symbol", sym)
                .json("$sym ($name): " + listOfNotNull(id.levels.joinToString(" › ") { it.second }.ifBlank { null },
                    id.listed?.let { "listed on NSE ${Flows.show(it)}" + (age?.let { a -> ", ${CompanyProfileData.years(a)} years ago" } ?: "") },
                    q.marketCap?.let { "market cap ${StockFeeds.crore(it)}" + (size?.let { s -> " (${s.substringBefore(" ·").lowercase()})" } ?: "") },
                    id.freeFloat?.let { "free float ${fix(it)}%" }, if (q.indexList.isNotEmpty()) "in ${q.indexList.size} NSE indices" else null,
                    "${recent.size} non-routine filings in six months" + (latest?.let { "; latest ${Flows.show(it.date)}: ${it.label} (${Flows.clip(it.gist, 60)})" } ?: "")).joinToString("; ") + ". Source: NSE.")
        }
    }

    // ---------------------------------------------------------------- /snapshot

    object Snapshot : Feature {
        override val id = "snapshot"
        override val usage = "/snapshot INFY"
        override val help = "One-screen company facts: 52-week position, moving averages, returns vs sector and market"
        override val group = Group.STOCK
        override val method = "Price, 52-week range, market cap, free float, P/E, NSE's annualised volatility and delivery come from NSE's quote. " +
            "The 50- and 200-day averages and the 1-week to 1-year returns come from the phone's own adjusted price history; the averages are " +
            "placed on today's price scale (their distance from the last adjusted close is kept). Sector and Nifty 50 returns come from NSE's index history on the phone."
        override val visuals = listOf(
            Visual("gauge", "52-week range with moving averages", FAMILY, "See where the price sits in its year and against its 50- and 200-day averages",
                "Whether the stock is near its high, its low or its averages", "INFY", listOf("52 week", "range", "moving average", "position")),
            Visual("groupbars", "Returns vs sector and Nifty 50", FAMILY, "Compare a stock's 1-week to 1-year returns with its sector index and the Nifty 50",
                "Whether the move is the stock's own or the market's", "INFY", listOf("returns", "vs sector", "vs nifty", "relative")),
            Visual("block:kpis", "Company snapshot figures", FAMILY, "Read market cap, free float, P/E, volatility and delivery at a glance",
                "Which figure to look into next", "INFY", listOf("snapshot", "market cap", "pe", "volatility")),
        )
        private val PERIODS = listOf("1W" to 5, "1M" to 21, "3M" to 63, "6M" to 126, "1Y" to 252)

        override suspend fun run(arg: String, f: Fetch): String {
            val (sym, id) = identity(arg, f) ?: return noQuote(arg, usage)
            val sectorIndex = id.q.sectorIndex.trim()
            val hist = f.indexHistory()
            return build(sym, id, f.market(300), CompanyProfileData.closes(hist, sectorIndex), CompanyProfileData.closes(hist, "Nifty 50"))
        }

        private fun indexChange(closes: Map<LocalDate, Double>, from: LocalDate, to: LocalDate): Double? {
            val t = TreeMap(closes); val a = t.floorEntry(from)?.value; val b = t.floorEntry(to)?.value
            return if (a == null || b == null || a <= 0 || t.firstKey() > from) null else (b / a - 1) * 100
        }

        fun build(sym: String, id: CompanyProfileData.Identity, panel: com.quantonedge.app.ai.data.Panel?, sector: Map<LocalDate, Double>, nifty: Map<LocalDate, Double>): String {
            val q = id.q
            val s = panel?.of(sym)
            val d = (panel?.days ?: 0) - 1
            val sectorName = CompanyProfileData.indexName(q.sectorIndex)
            val fromHigh = q.yearHigh?.let { (q.last / it - 1) * 100 }
            val card = Card("$sym · snapshot · ${StockFeeds.stamp(q.asOf).substringBefore(',')}", if ((q.pChange ?: 0.0) >= 0) "green" else "red")
                .headline(StockFeeds.price(q.last), listOfNotNull(q.pChange?.let { N.pct(it, 2) + " on the day" },
                    q.position?.let { "${fix(it, 0)}% up its 52-week range" }, fromHigh?.let { "${fix(-it)}% below the 52-week high" }).joinToString(" · "), N.tone(q.pChange ?: 0.0))
            val lastAdj = if (panel != null && s != null) panel.adj[s][d].toDouble() else Double.NaN
            val marks = if (s != null && !lastAdj.isNaN()) listOf("50-day avg" to 50, "200-day avg" to 200).mapNotNull { (k, n) ->
                Market.sma(panel!!, s, d, n)?.let { mapOf("label" to k, "value" to r2(it / lastAdj * q.last)) } } else emptyList()
            if (q.position != null) card.viz("gauge", 150, mapOf("title" to "52-week range", "axis" to "Price (₹)", "min" to q.yearLow, "max" to q.yearHigh, "value" to q.last,
                "minLabel" to "52-week low", "maxLabel" to "52-week high", "valueLabel" to "Last", "marks" to marks),
                "Price axis (₹) from the 52-week low to the high; the marker is the last price" + (if (marks.isNotEmpty()) ", with the 50- and 200-day average prices marked." else "."))
            val rets = if (s != null) PERIODS.mapNotNull { (k, n) ->
                val mine = Market.change(panel!!, s, d, n)?.times(100) ?: return@mapNotNull null
                Triple(k, mine, listOf(indexChange(sector, panel.dates[d - n], panel.dates[d]), indexChange(nifty, panel.dates[d - n], panel.dates[d])))
            } else emptyList()
            val withSector = sector.isNotEmpty() && rets.all { it.third[0] != null }
            val withNifty = nifty.isNotEmpty() && rets.all { it.third[1] != null }
            if (rets.size >= 3) card.viz("groupbars", 210, mapOf("unit" to "%", "xLabel" to "Period", "series" to listOfNotNull(sym, if (withSector) sectorName else null, if (withNifty) "Nifty 50" else null),
                "items" to rets.map { (k, mine, idx) -> mapOf("label" to k, "values" to listOfNotNull(r1(mine), if (withSector) r1(idx[0]!!) else null, if (withNifty) r1(idx[1]!!) else null)) }),
                "Price change (%) over each period to ${Flows.show(panel!!.dates[d])}: the stock (blue)" + (if (withSector) ", its sector index $sectorName" else "") + (if (withNifty) " and the Nifty 50" else "") + ".")
            card.kpis(listOfNotNull(
                q.marketCap?.let { Card.Kpi("Market cap", StockFeeds.crore(it), sub = CompanyProfileData.sizeBucket(q.indexList)?.substringBefore(" ·").orEmpty()) },
                id.freeFloat?.let { Card.Kpi("Free float", fix(it) + "%", sub = "of market cap") },
                q.symbolPe?.let { Card.Kpi("P/E", StockFeeds.fix(it), sub = q.sectorPe?.let { p -> "sector ${StockFeeds.fix(p)}" }.orEmpty()) },
                id.annualVol?.let { Card.Kpi("Volatility", fix(it) + "%", sub = "NSE, annualised") },
                q.deliveryPct?.let { Card.Kpi("Delivery", StockFeeds.share(it), sub = q.deliveryDate?.let { d0 -> StockFeeds.dayShort(d0) }.orEmpty()) },
                fromHigh?.let { Card.Kpi("From 52w high", N.pct(it), it, q.yearHighDate?.let { d0 -> "high on ${StockFeeds.day(d0)}" }.orEmpty()) }))
            val y1 = rets.firstOrNull { it.first == "1Y" }
            return card.note("Moving averages and returns use adjusted prices, so splits and bonuses do not show as falls. A snapshot describes; it does not say whether to act.")
                .sources(CompanyProfileData.SOURCE, "NSE index history (on this phone)")
                .pills("/profile $sym", "/storyline $sym", "/peersmap $sym", "/quote $sym", "/corpdna $sym")
                .put("symbol", sym).put("last", q.last)
                .json("$sym last ${StockFeeds.price(q.last)}" + (q.pChange?.let { " (${N.pct(it, 2)} on the day)" } ?: "") +
                    (q.position?.let { "; ${fix(it, 0)}% of the way from its 52-week low ${StockFeeds.price(q.yearLow!!)} to its high ${StockFeeds.price(q.yearHigh!!)}" } ?: "") +
                    (y1?.let { "; 1-year change ${N.pct(it.second)}" + (if (withSector) " vs $sectorName ${N.pct(it.third[0]!!)}" else "") + (if (withNifty) " and Nifty 50 ${N.pct(it.third[1]!!)}" else "") } ?: "") +
                    (q.marketCap?.let { "; market cap ${StockFeeds.crore(it)}" } ?: "") + (id.freeFloat?.let { ", free float ${fix(it)}%" } ?: "") + ". Source: NSE.")
        }
    }

    // ---------------------------------------------------------------- /memberships

    object Memberships : Feature {
        override val id = "memberships"
        override val usage = "/memberships INFY"
        override val help = "Every NSE index a stock is in, by family, with each index's 1-year return"
        override val group = Group.STOCK
        override val method = "The list of indices comes from NSE's quote of the company. Each index is placed in a family by its name: broad market, size, sector, " +
            "strategy (quality, value, momentum, low volatility, equal weight, dividend, ESG, Shariah…) or theme. 1-year returns come from NSE's index history " +
            "on the phone (an index without a year of history shows no return); the stock's own 1-year return is from its adjusted price history."
        override val visuals = listOf(
            Visual("orbit", "Index memberships orbit", FAMILY, "See how many NSE indices hold a stock and of which kind, in one picture",
                "How widely index money can reach this stock", "INFY", listOf("indices", "membership", "index funds", "constituent")),
            Visual("divbars", "1-year return of its indices", FAMILY, "Compare the stock's 1-year return with each index it belongs to",
                "Whether the stock led or lagged the indices that hold it", "INFY", listOf("index returns", "vs index", "1 year", "member")),
            Visual("block:table", "Index memberships by family", FAMILY, "Read the indices a stock is in, grouped by family", "Which index families to compare it with",
                "INFY", listOf("index list", "family", "nifty")),
        )
        val FAMILIES = listOf("Broad", "Size", "Sector", "Strategy", "Theme")
        private val BROAD = Regex("""^nifty ?(50|next 50|100|next 100|200|500|1000|total market)$""")
        private val STRATEGY = Regex("""momentum|quality|value|low.volatility|alpha|equal.weight|equal-cap|dividend|multifactor|shariah|esg|liquid|high beta|ahimsa|leaders|top \d+""")
        private val SIZE = Regex("""largemidcap|midsmallcap|largemidsmall|midcap|smallcap|microcap|multicap|flexicap""")
        private val SECTOR = Regex("""^nifty (auto|bank|cement|chemicals|financial services.*|fmcg|healthcare index|it|media|metal|pharma|private bank|psu bank|realty|consumer durables|oil & gas|capital goods|telecommunications|insurance|nbfc|capital markets|midsmall (financial services|healthcare|it & telecom))$|^nifty500 healthcare$""")

        fun family(index: String): String {
            val n = norm(index)
            return when {
                BROAD.matches(n) -> "Broad"
                STRATEGY.containsMatchIn(n) -> "Strategy"
                SIZE.containsMatchIn(n) -> "Size"
                SECTOR.matches(n) -> "Sector"
                else -> "Theme"
            }
        }
        private fun pretty(index: String) = CompanyProfileData.indexName(index)

        override suspend fun run(arg: String, f: Fetch): String {
            val (sym, id) = identity(arg, f) ?: return noQuote(arg, usage)
            val panel = f.market(300)
            val own = panel?.of(sym)?.let { s -> Market.change(panel, s, panel.days - 1, 252)?.times(100) }
            return build(sym, id, f.indexHistory(), own)
        }

        private fun oneYear(days: List<com.quantonedge.app.ai.data.Sectors.IndexDay>): Double? {
            val last = days.lastOrNull() ?: return null
            val start = last.date.minusDays(365)
            if (days.first().date.isAfter(start)) return null
            val base = days.lastOrNull { !it.date.isAfter(start) }?.close?.takeIf { it > 0 } ?: return null
            return (last.close / base - 1) * 100
        }

        fun build(sym: String, id: CompanyProfileData.Identity, history: Map<String, List<com.quantonedge.app.ai.data.Sectors.IndexDay>>, own: Double?): String {
            val list = id.q.indexList.distinct()
            if (list.isEmpty()) return Card.error("NSE lists no index memberships for $sym. It may be outside the Nifty indices; try /profile $sym.", "/profile $sym")
            val byName = history.entries.associate { norm(it.key) to it.value }
            val rows = list.map { Triple(it, family(it), byName[norm(it)]?.let(::oneYear)) }
            val fams = FAMILIES.map { fam -> fam to rows.filter { it.second == fam } }.filter { it.second.isNotEmpty() }
            val withRet = rows.filter { it.third != null }.sortedByDescending { it.third }
            val beat = own?.let { o -> withRet.count { o > it.third!! } }
            val card = Card("$sym · index memberships", "blue")
                .headline("In ${list.size} NSE indices", fams.joinToString(" · ") { "${it.second.size} ${it.first.lowercase()}" } +
                    (if (beat != null && withRet.isNotEmpty()) " · 1Y ${N.pct(own)}, ahead of $beat of ${withRet.size} with a year of history" else ""))
                .viz("orbit", 300, mapOf("centre" to sym, "sub" to "${list.size} indices", "unit" to "%", "valueLabel" to "1Y return",
                    "rings" to fams.map { (fam, xs) -> mapOf("name" to fam, "items" to xs.map { mapOf("label" to pretty(it.first), "value" to it.third?.let(::r1)) }) }),
                    "Each dot is one NSE index that holds $sym; rings are index families, innermost broadest. Colour: the index's 1-year return (grey: less than a year of history). Tap a dot.")
            if (withRet.isNotEmpty()) {
                val shown = withRet.take(if (own != null) 11 else 12)
                card.viz("divbars", 40 + 24 * (shown.size + if (own != null) 1 else 0), mapOf("unit" to "%", "digits" to 1, "xLabel" to "1-year return", "yLabel" to "Index",
                    "legend" to listOf("Index up", "Index down", sym),
                    "items" to listOfNotNull(own?.let { mapOf("label" to "▸ $sym", "value" to r1(it), "tone" to "flat", "note" to "the stock itself") }) +
                        shown.map { mapOf("label" to CompanyProfileData.indexShort(it.first), "value" to r1(it.third!!), "note" to pretty(it.first) + " · " + it.second.lowercase() + " index") }),
                    "1-year price change (%) of $sym (blue) and of each index it is in that has a year of history" + (if (shown.size < withRet.size) ", the ${shown.size} best of ${withRet.size}." else "."))
            }
            card.table("Indices by family", listOf("Family", "#", "Indices"), fams.map { (fam, xs) -> Card.TableRow(listOf(fam, "${xs.size}", xs.take(4).joinToString(", ") { pretty(it.first) } + if (xs.size > 4) " +${xs.size - 4}" else "")) })
            return card.note("Families are read from index names. Being in many indices means index funds and ETFs that track them must hold the stock; it says nothing about its value.")
                .sources(CompanyProfileData.SOURCE, "NSE index history (on this phone)")
                .pills("/profile $sym", "/snapshot $sym", "/peersmap $sym", "/indices")
                .put("symbol", sym).put("indices", list.size)
                .json("$sym is in ${list.size} NSE indices: " + fams.joinToString(", ") { "${it.second.size} ${it.first.lowercase()}" } + "." +
                    (withRet.firstOrNull()?.let { " Best 1-year index: ${pretty(it.first)} ${N.pct(it.third!!)}; weakest: ${pretty(withRet.last().first)} ${N.pct(withRet.last().third!!)}." } ?: "") +
                    (own?.let { " The stock itself: ${N.pct(it)} over one year." } ?: "") + " Source: NSE.")
        }
    }
}

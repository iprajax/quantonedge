package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.StockOntology
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.MarketPack
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Folio
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Sec
import com.quantonedge.app.ai.term.Visual
import kotlin.math.abs
import kotlin.math.sqrt

// The shape of the basket: how concentrated it is, which sectors and styles it leans on, and where each holding stands against its cost.

/** /folioconc — concentration: a Lorenz curve of value and of risk, the top-N shares against an equal split, and who carries more risk than their size. */
object FolioDeepConcFeature : Feature {
    override val id = "folioconc"
    override val usage = "/folioconc"
    override val help = "Portfolio concentration: Lorenz curve of value and of risk, top-5 share, effective number of holdings"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val method = "From your Kite holdings on the phone; nothing is sent anywhere. The Lorenz curve sorts holdings from smallest to largest and adds up their share of today's value; " +
        "the Gini figure is the gap between that curve and an equal split (0 = all equal). Effective holdings is 1 ÷ the sum of squared weights. " +
        "A holding's share of risk is how much of the basket's day-to-day variance over the past year came from it (today's quantities, NSE prices stored on the phone, " +
        "share splits and bonuses taken out); the shares of risk add up to 100%."
    override val triggers = listOf(Regex("""(?i)\b(lorenz curve|effective number of (holdings|stocks)|portfolio gini|top[- ]?5 (share|weight|concentration))\b"""))
    override val visuals = listOf(
        Visual("lorenz", "Lorenz curve of portfolio value and risk", Family.PORTFOLIO,
            whenToUse = "See how unevenly your money, and your risk, is spread across your holdings", decision = "Whether a few holdings decide the whole portfolio",
            keywords = listOf("concentration", "lorenz", "gini", "diversification", "spread")),
        Visual("divbars", "Share of risk minus share of value", Family.PORTFOLIO,
            whenToUse = "Find the holdings that carry more of the portfolio's swings than their size suggests", decision = "Which holding is a bigger bet than its weight shows",
            keywords = listOf("risk share", "risk contribution", "weight", "variance")),
        Visual("block:table", "Concentration measures against equal weight", Family.PORTFOLIO,
            whenToUse = "Read top-1, top-3, top-5, effective holdings and Gini next to their equal-weight values", decision = "Whether concentration is where you meant it to be"),
    )

    /** Gini of shares that add up to 1, given smallest first: 0 when all are equal, towards 1 when one holds everything. */
    fun gini(ascending: List<Double>): Double {
        var cum = 0.0; var area = 0.0
        for (s in ascending) { area += (2 * cum + s) / 2 / ascending.size; cum += s }
        return 1 - 2 * area
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val n = pos.size; val total = pos.sumOf { it.h.current }
        val asc = pos.sortedBy { it.weight }
        val g = gini(asc.map { it.weight }); val hhi = pos.sumOf { it.weight * it.weight }; val eff = 1 / hhi
        fun top(k: Int) = pos.take(k).sumOf { it.weight } * 100
        val big = pos.first()

        // share of risk, when the phone has a year of prices for at least two holdings
        val b = FolioDeep.book(f, pos)
        val run = b?.let { it.run(FolioDeep.span(it, "1y", "1y").from) }?.takeIf { it.lines.size >= 2 && it.returns.size >= Folio.MIN_RETURNS }
        class Risk(val l: FolioDeep.Line, val weight: Double, val share: Double)
        val risk = run?.let { r ->
            val rp = r.returns; val mp = Quant.mean(rp); val varP = rp.sumOf { (it - mp) * (it - mp) }
            if (varP <= 0) null else r.lines.map { l -> val a = r.adds(l); val ma = Quant.mean(a); Risk(l, r.weight(l), a.indices.sumOf { (a[it] - ma) * (rp[it] - mp) } / varP * 100) }
        }
        val riskGini = risk?.let { rs -> gini(rs.map { it.share / 100 }.sorted()) }
        val loud = risk?.maxByOrNull { it.share }

        val series = listOfNotNull(
            mapOf("name" to "By value", "color" to "blue", "gini" to Folio.r2(g), "points" to asc.map { mapOf("label" to it.sym, "share" to Folio.r4(it.weight * 100)) }),
            risk?.let { rs -> mapOf("name" to "By risk", "color" to "saffron", "gini" to Folio.r2(riskGini!!), "points" to rs.sortedBy { it.share }.map { mapOf("label" to it.l.sym, "share" to Folio.r4(it.share)) }) })
        val card = Card("Your portfolio · concentration · $n holdings", "violet")
            .headline("${Folio.f1(eff)} effective holdings of $n", "top ${minOf(5, n)} hold ${Folio.p(top(5))} of ${Folio.short(total)} · largest ${big.sym} ${Folio.p(big.weight * 100)} · Gini ${Folio.f2(g)}" +
                (loud?.let { " · ${it.l.sym} is ${Folio.p(it.share)} of the risk" } ?: ""))
            .viz("lorenz", 270, mapOf("xLabel" to "Holdings, smallest to largest (%)", "yLabel" to "Running share of the total (%)", "equalLabel" to "Equal split", "series" to series),
                "Across: holdings from smallest to largest, as a running % of their number. Up: their running share of the total. The further a curve sags below the dashed line, the more a few dominate.")
        if (risk != null) {
            val gaps = risk.sortedByDescending { it.share - it.weight }.let { if (it.size > 14) it.take(7) + it.takeLast(7) else it }
            card.viz("divbars", (56 + gaps.size * 19).coerceIn(160, 320), mapOf("unit" to "", "digits" to 1, "xLabel" to "Risk share minus value share (% pts)", "yLabel" to "Holding",
                "items" to gaps.map { mapOf("label" to it.l.sym, "value" to Folio.r2(it.share - it.weight), "tone" to "flat", "note" to "${Folio.p(it.weight)} of value, ${Folio.p(it.share)} of risk") }),
                "Right of zero: the holding supplies more of the basket's day-to-day swings than its share of the value; left: less. Past year of daily prices.")
        }
        val rows = listOfNotNull(
            Card.TableRow(listOf("Largest holding", "${big.sym} ${Folio.p(big.weight * 100)}", Folio.p(100.0 / n))),
            if (n > 3) Card.TableRow(listOf("Top 3", Folio.p(top(3)), Folio.p(300.0 / n))) else null,
            if (n > 5) Card.TableRow(listOf("Top 5", Folio.p(top(5)), Folio.p(500.0 / n))) else null,
            Card.TableRow(listOf("Effective holdings", Folio.f1(eff), n.toString()), highlight = true),
            Card.TableRow(listOf("Gini of value", Folio.f2(g), "0.00")),
            riskGini?.let { Card.TableRow(listOf("Gini of risk", Folio.f2(it), "—")) },
            loud?.let { Card.TableRow(listOf("Largest share of risk", "${it.l.sym} ${Folio.p(it.share)}", "its value share ${Folio.p(it.weight)}"), listOf("", if (it.share > it.weight) "warn" else "", "")) },
        )
        return card.table("How concentrated", listOf("Measure", "Yours", "If all equal"), rows)
            .note("Arithmetic, not a judgement: a concentrated portfolio is a choice, and these figures only show how much of the outcome rests on a few names. " +
                (if (run != null && risk != null) "Risk shares use today's quantities over ${run.period} for ${run.coverage()}. ${run.caveats()}" else "Share of risk needs a year of prices for at least two holdings on this phone (/data 1y).").trim())
            .sources(*listOfNotNull(FolioDeep.HOLDINGS, if (risk != null) FolioDeep.PRICES else null).toTypedArray())
            .put("holdings", n).put("effective", Folio.r2(eff))
            .pills("/foliosector", "/rebalance", "/correlation", "/foliobeta", "/xray")
            .json("Your $n holdings are worth ${N.inr(total)}. The largest, ${big.sym}, is ${Folio.p(big.weight * 100)}; the top ${minOf(5, n)} hold ${Folio.p(top(5))}. " +
                "That is as concentrated as ${Folio.f1(eff)} equal holdings (Gini ${Folio.f2(g)})." +
                (loud?.let { " By day-to-day risk over the past year ${it.l.sym} carries ${Folio.p(it.share)} against ${Folio.p(it.weight)} of the value." } ?: "") + " Source: your Kite holdings" + (if (risk != null) " and NSE prices" else "") + " on this phone.")
    }
}

/** /foliosector [1m|3m|6m|1y] — sector weights from NSE's own sector lists, how each sector has done against the Nifty 50, and your picks against their sector. */
object FolioDeepSectorFeature : Feature {
    override val id = "foliosector"
    override val usage = "/foliosector 3m"
    override val help = "Your sector weights, how each NSE sector index did against the Nifty 50, and your picks against their sector"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val requires = "market"
    override val method = "Your Kite holdings are matched on the phone; nothing is sent anywhere. A holding's sector is the first NSE sector index that lists it as a member " +
        "(NSE Indices' published lists, stored on the phone), taking the narrower indices first; a holding in none of them takes the app's built-in sector tag, or Other. " +
        "Sector and Nifty 50 changes are official index closes over the period. Your return in a sector is today's quantities of your holdings in it held through the period " +
        "(NSE daily prices on the phone, share splits and bonuses taken out)."
    override val triggers = listOf(Regex("""(?i)\b(my |portfolio )sector (weights?|allocation|exposure|mix|split)\b"""))
    override val visuals = listOf(
        Visual("donut", "Portfolio value by sector", Family.PORTFOLIO,
            whenToUse = "See how your portfolio's value splits across NSE sectors", decision = "Whether one sector decides too much of the outcome",
            keywords = listOf("sector allocation", "sector weights", "exposure", "diversification")),
        Visual("quadrant", "Sector weight vs sector strength", Family.PORTFOLIO,
            whenToUse = "Check whether your heaviest sectors have been leading or lagging the Nifty 50", decision = "Which large sector bet to re-examine",
            keywords = listOf("sector", "relative strength", "overweight", "lagging", "leading")),
        Visual("divbars", "Your picks against their sector index", Family.PORTFOLIO,
            whenToUse = "See in which sectors your own stocks beat or trailed the sector's index", decision = "Where stock choice helped and where it cost",
            keywords = listOf("stock selection", "sector index", "relative return")),
        Visual("block:table", "Sector weights and returns", Family.PORTFOLIO,
            whenToUse = "Read each sector's weight, its holdings and both returns in one place", decision = "Which sector row deserves a closer look"),
    )
    /** NSE sector indices from narrow to broad: the first one that lists a stock names its sector. */
    private val ORDER = listOf("Nifty IT", "Nifty Bank", "Nifty PSU Bank", "Nifty Private Bank", "Nifty Financial Services", "Nifty Auto", "Nifty Pharma", "Nifty Healthcare Index",
        "Nifty FMCG", "Nifty Consumer Durables", "Nifty Metal", "Nifty Realty", "Nifty Media", "Nifty Oil & Gas", "Nifty Energy", "Nifty Infrastructure", "Nifty Commodities", "Nifty PSE")
    private val COLOURS = listOf("blue", "saffron", "violet", "green", "pink", "muted")

    /** (sector name, its NSE index or null). */
    fun sectorOf(sym: String, members: Map<String, List<String>>): Pair<String, String?> {
        ORDER.firstOrNull { sym in members[it].orEmpty() }?.let { idx -> return (Sectors.ALL.firstOrNull { it.index == idx }?.short ?: idx.removePrefix("Nifty ")) to idx }
        val tag = StockOntology.resolve(sym)?.takeIf { it.type == StockOntology.EntityType.STOCK && it.symbol == sym }?.sector
        return (tag ?: "Other") to null
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
        val b = FolioDeep.book(f, pos) ?: return Card.error(FolioDeep.NO_HISTORY, "/data 1y")
        return build(pos, book, b, FolioDeep.span(b, arg, "3m"))
    }

    fun build(pos: List<Folio.Pos>, book: MarketPack.SectorBook, b: FolioDeep.Book, span: FolioDeep.Span): String {
        val run = b.run(span.from); val from = b.p.dates[span.from]; val to = b.asOf
        val total = pos.sumOf { it.h.current }
        val nifty = book.series[Sectors.BENCHMARK]?.change(from, to)?.times(100)
        class Sector(val name: String, val index: String?, val held: List<Folio.Pos>) {
            val value = held.sumOf { it.h.current }; val weight = value / total * 100
            val change = index?.let { book.series[it]?.change(from, to) }?.times(100)
            private val lines = run.lines.filter { l -> held.any { it === l.pos } }
            /** Today's quantities of the holdings in this sector, held through the period. */
            val mine = lines.takeIf { it.isNotEmpty() }?.let { ls -> (ls.sumOf { it.pos.h.current } / ls.sumOf { run.value(it, run.from) } - 1) * 100 }
            val names get() = held.joinToString(", ") { it.sym }
        }
        val sectors = pos.groupBy { sectorOf(it.sym, book.members) }.map { (k, v) -> Sector(k.first, k.second, v) }.sortedByDescending { it.value }
        val big = sectors.first()
        val slices = (if (sectors.size > 6) sectors.take(5) else sectors).mapIndexed { i, s -> mapOf("label" to s.name, "value" to Folio.r2(s.value), "color" to COLOURS[i]) } +
            (if (sectors.size > 6) listOf(mapOf("label" to "${sectors.size - 5} others", "value" to Folio.r2(sectors.drop(5).sumOf { it.value }), "color" to "muted")) else emptyList())
        val placed = sectors.filter { it.change != null && nifty != null }
        val picks = sectors.filter { it.change != null && it.mine != null }.sortedByDescending { it.mine!! - it.change!! }
        val heavyLag = placed.filter { it.change!! < nifty!! }.maxByOrNull { it.weight }

        val card = Card("Your portfolio · sectors · ${span.label}", "blue")
            .headline("${Folio.p(big.weight)} in ${big.name}", "${sectors.size} sectors across ${pos.size} holdings" +
                (big.change?.let { c -> " · ${big.index} ${N.pct(c)}" + (nifty?.let { " vs ${FolioDeep.NIFTY} ${N.pct(it)}" } ?: "") + " over ${span.label}" } ?: ""))
            .viz("donut", (40 + slices.size * 26).coerceIn(170, 230), mapOf("centre" to Folio.p(big.weight, 0), "centreLabel" to big.name.take(14), "nameLabel" to "Sector", "valueLabel" to "Value", "unit" to "₹", "items" to slices),
                "Each slice: the value of your holdings in one NSE sector today (₹) and its share of the portfolio. The table below lists every sector.")
        if (placed.isNotEmpty()) card.viz("quadrant", 270, mapOf("xLabel" to "Sector index minus ${FolioDeep.NIFTY} (% pts)", "yLabel" to "Your weight (%)", "xUnit" to "", "yUnit" to "%",
            "xMid" to 0, "yMid" to Folio.r2(100.0 / sectors.size), "quads" to listOf("HEAVY · LAGGING", "HEAVY · LEADING", "LIGHT · LAGGING", "LIGHT · LEADING"),
            "points" to placed.map { s -> mapOf("label" to s.name, "x" to Folio.r2(s.change!! - nifty!!), "y" to Folio.r2(s.weight), "size" to Folio.r2(s.weight), "color" to (if (s.change >= nifty) "green" else "red"),
                "note" to "${s.index} ${N.pct(s.change)} · ${FolioDeep.NIFTY} ${N.pct(nifty)} · ${s.names.take(40)}") }),
            "Across: the sector's NSE index against the ${FolioDeep.NIFTY} over ${span.label} (right = ahead). Up: your weight in it; the dashed line is an equal split across your ${sectors.size} sectors.")
        if (picks.isNotEmpty()) card.viz("divbars", (56 + picks.size * 24).coerceIn(150, 320), mapOf("unit" to "", "digits" to 1, "xLabel" to "Yours minus the sector index (% pts)", "yLabel" to "Sector",
            "legend" to listOf("Ahead of the sector", "Behind it"),
            "items" to picks.map { s -> mapOf("label" to s.name, "value" to Folio.r2(s.mine!! - s.change!!), "note" to "yours ${N.pct(s.mine)} (${s.names.take(30)}) · ${s.index} ${N.pct(s.change)}") }),
            "Each bar: the change in your holdings of that sector minus the change in the sector's own NSE index over ${span.label}, in % points.")
        val unmapped = sectors.filter { it.change == null }.map { it.name }
        return card.table("By sector · ${FolioDeep.date(from)} – ${FolioDeep.date(to)}", listOf("Sector · holdings", "Weight", "Index", "Yours"), sectors.take(12).map { s ->
            Card.TableRow(listOf("${s.name} · ${if (s.held.size == 1) s.names else s.held.size.toString()}", Folio.p(s.weight), s.change?.let { N.pct(it) } ?: "—", s.mine?.let { N.pct(it) } ?: "—"),
                listOf("", "", s.change?.let { N.tone(it) } ?: "", s.mine?.let { N.tone(it) } ?: ""), action = s.index?.let { "/sector ${s.name}" } ?: "") })
            .note(("Sectors are NSE's own index memberships, so a stock in several indices is counted once, in the narrowest. \"Yours\" is today's quantities held through the period, not your own return. " +
                "The Nifty 50's sector weights are not in the phone's store, so this compares returns, not weights, with the index. " +
                (if (unmapped.isEmpty()) "" else "No NSE sector index for ${FolioDeep.names(unmapped)}, so it is in the table only. ") + run.caveats()).trim())
            .sources(FolioDeep.HOLDINGS, "NSE sector indices and members (your copy)", FolioDeep.PRICES).put("asOf", to.toString())
            .pills("/sector ${big.name}", "/folioconc", "/foliocontrib ${span.key.takeIf { it in listOf("1m", "3m", "6m", "1y") } ?: "3m"}", "/sectorboard 3m", "/foliofactor")
            .json("Your ${pos.size} holdings sit in ${sectors.size} sectors: " + sectors.take(4).joinToString(", ") { "${it.name} ${Folio.p(it.weight)}" } + ". " +
                (big.change?.let { c -> "Over ${span.label} the ${big.index} changed ${N.pct(c)}" + (nifty?.let { " against the ${FolioDeep.NIFTY}'s ${N.pct(it)}" } ?: "") + ". " } ?: "") +
                (heavyLag?.let { "Largest weight in a sector behind the index: ${it.name} at ${Folio.p(it.weight)}. " } ?: "") +
                (picks.firstOrNull()?.let { "Your picks did best against their sector in ${it.name} (${FolioDeep.pts(it.mine!! - it.change!!, 1)})" + (picks.lastOrNull()?.takeIf { l -> l !== it }?.let { l -> " and worst in ${l.name} (${FolioDeep.pts(l.mine!! - l.change!!, 1)})" } ?: "") + ". " } ?: "") +
                "Source: your Kite holdings and NSE data on this phone.")
    }
}

/** /foliofactor — the basket's style: where its holdings rank among liquid NSE stocks on momentum, trend, volatility, beta and turnover. */
object FolioDeepFactorFeature : Feature {
    override val id = "foliofactor"
    override val usage = "/foliofactor"
    override val help = "Your portfolio's style tilts: momentum, trend, volatility, beta and turnover against liquid NSE stocks"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val requires = "market"
    override val method = "Your Kite holdings are matched on the phone; nothing is sent anywhere. Each liquid NSE stock in the phone's history (median traded value of ₹5 crore a day or more) is measured on: " +
        "momentum (12-month price change, skipping the latest month), trend (price against its 200-session average), the past month's change, volatility (yearly, from a year of daily changes), " +
        "beta to the Nifty 50 (a year of daily changes) and traded value (median of 60 sessions; the store has no market value, so this stands in for size). " +
        "Share splits and bonuses are taken out of prices first. A holding's rank is the percentage of those stocks below it; the portfolio figure is the average rank weighted by today's value."
    override val triggers = listOf(Regex("""(?i)\b(portfolio|my holdings'?) (factor|style) (tilts?|exposures?|fingerprint)\b"""))
    override val visuals = listOf(
        Visual("radar", "Portfolio style fingerprint", Family.PORTFOLIO,
            whenToUse = "See whether your holdings lean to momentum, calm, high-beta or heavily traded stocks", decision = "Which style your portfolio is really betting on",
            keywords = listOf("factor", "style", "momentum", "volatility", "tilt", "beta")),
        Visual("quadrant", "Holdings by momentum and volatility rank", Family.PORTFOLIO,
            whenToUse = "Place each holding among liquid NSE stocks by momentum and by how much it swings", decision = "Which holdings are the volatile laggards",
            keywords = listOf("momentum", "volatility", "rank", "percentile", "holdings")),
        Visual("block:table", "Each holding's factor readings and ranks", Family.PORTFOLIO,
            whenToUse = "Read each holding's momentum, volatility and turnover with its rank among liquid stocks", decision = "Which holdings set the portfolio's tilt"),
    )

    class Facts(val mom: Double?, val trend: Double?, val month: Double?, val vol: Double?, val beta: Double?, val traded: Double?)

    /** One stock's readings on the latest day, from its split-free prices. Null fields where the history is too short. */
    fun facts(p: Panel, s: Int, nifty: DoubleArray?): Facts {
        val px = FolioDeep.prices(p, s).first; val d = p.days - 1
        fun at(t: Int) = px.getOrNull(t)?.takeIf { !it.isNaN() && it > 0 }
        val mom = at(d - 21)?.let { a -> at(d - 252)?.let { a / it - 1 } }
        val trend = if (at(d - 199) != null) px[d] / (d - 199..d).sumOf { px[it] } * 200 - 1 else null
        val month = at(d)?.let { a -> at(d - 21)?.let { a / it - 1 } }
        val days = (maxOf(1, d - 251)..d).filter { at(it) != null && at(it - 1) != null }
        val r = days.map { px[it] / px[it - 1] - 1 }
        val vol = if (r.size >= 120) Quant.stdev(r) * sqrt(252.0) else null
        val beta = if (nifty != null && r.size >= 120 && days.all { !nifty[it - 1].isNaN() }) Quant.beta(r, days.map { nifty[it] / nifty[it - 1] - 1 }) else null
        val traded = (maxOf(0, d - 59)..d).map { p.value[s][it] }.filter { !it.isNaN() }.sorted().let { if (it.size >= 20) it[it.size / 2] / 1e7 else null }
        return Facts(mom?.times(100), trend?.times(100), month?.times(100), vol?.times(100), beta, traded)
    }

    /** The percentage of [sorted] values below [v] (ties count half). */
    fun rank(v: Double, sorted: DoubleArray): Double {
        val below = sorted.count { it < v }; val same = sorted.count { it == v }
        return (below + same / 2.0) / sorted.size * 100
    }

    private class Factor(val name: String, val pick: (Facts) -> Double?, val show: (Double) -> String, val meaning: String)
    private val FACTORS = listOf(
        Factor("Momentum", { it.mom }, { N.pct(it) }, "12-month price change, skipping the latest month"),
        Factor("Trend", { it.trend }, { N.pct(it) }, "price against its 200-session average"),
        Factor("Past month", { it.month }, { N.pct(it) }, "price change over the latest 21 sessions"),
        Factor("Volatility", { it.vol }, { Folio.p(it) }, "yearly volatility from a year of daily changes"),
        Factor("Beta", { it.beta }, { Folio.f2(it) }, "beta to the Nifty 50 over a year"),
        Factor("Traded value", { it.traded }, { "₹${N.num(it, 0)} Cr" }, "median traded value a day over 60 sessions"),
    )
    private fun ordinal(v: Double): String { val n = Math.round(v).toInt(); return "$n" + if (n % 100 in 11..13) "th" else when (n % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" } }

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val b = FolioDeep.book(f, pos) ?: return Card.error(FolioDeep.NO_HISTORY, "/data 1y")
        if (b.lines.isEmpty()) return FolioDeep.unpriced(b)
        val p = b.p; val d = p.days - 1
        val universe = Market.liquid(p, d).map { facts(p, it, b.nifty) }
        if (universe.size < 20) return Card.error("Too few liquid stocks (${universe.size}) in the price history on this phone to rank against. /data 1y refreshes it.", "/data 1y")
        val mine = b.lines.associateWith { facts(p, p.of(it.sym)!!, b.nifty) }
        class Tilt(val fc: Factor, val rank: Double, val value: Double, val ranks: Map<FolioDeep.Line, Double>, val covered: Int)
        val tilts = FACTORS.mapNotNull { fc ->
            val all = universe.mapNotNull { fc.pick(it) }.sorted().toDoubleArray(); if (all.size < 20) return@mapNotNull null
            val have = mine.mapNotNull { (l, fx) -> fc.pick(fx)?.let { l to it } }; val w = have.sumOf { it.first.pos.h.current }
            if (have.isEmpty() || w <= 0) return@mapNotNull null
            val ranks = have.associate { (l, v) -> l to rank(v, all) }
            Tilt(fc, have.sumOf { (l, _) -> l.pos.h.current * ranks.getValue(l) } / w, have.sumOf { (l, v) -> l.pos.h.current * v } / w, ranks, have.size)
        }
        if (tilts.size < 3) return Card.error("Style ranks need about a year of prices; the history on this phone covers ${p.days} sessions. /data 1y adds more.", "/data 1y")
        val lean = tilts.maxBy { abs(it.rank - 50) }
        fun tilt(name: String) = tilts.firstOrNull { it.fc.name == name }
        val mom = tilt("Momentum"); val vol = tilt("Volatility"); val traded = tilt("Traded value")
        val value = b.lines.sumOf { it.pos.h.current }

        val card = Card("Your portfolio · style · ${universe.size} liquid NSE stocks · ${FolioDeep.date(b.asOf)}", "violet")
            .headline("${lean.fc.name}: ${ordinal(lean.rank)} percentile", "its furthest lean from the middle (50) · " + tilts.filter { it !== lean }.take(4).joinToString(" · ") { "${it.fc.name.lowercase()} ${Math.round(it.rank)}" })
            .viz("radar", 240, mapOf("max" to 100, "ringLabel" to "percentile", "axes" to tilts.map {
                mapOf("label" to it.fc.name, "score" to Folio.r2(it.rank), "band" to "${it.fc.show(it.value)} on average: ${it.fc.meaning}, over ${it.covered} holdings") }),
                "Each spoke: where your holdings rank, on average by value, among liquid NSE stocks on that measure (0 = lowest, 50 = the middle stock, 100 = highest). Tap a point.")
        if (mom != null && vol != null) {
            val pts = b.lines.filter { it in mom.ranks && it in vol.ranks }
            if (pts.isNotEmpty()) card.viz("quadrant", 280, mapOf("xLabel" to "Momentum rank (percentile)", "yLabel" to "Volatility rank (percentile)", "xMid" to 50, "yMid" to 50,
                "quads" to listOf("SWINGS · WEAK", "SWINGS · STRONG", "STEADY · WEAK", "STEADY · STRONG"),
                "points" to pts.map { l -> val fx = mine.getValue(l)
                    mapOf("label" to l.sym, "x" to Folio.r2(mom.ranks.getValue(l)), "y" to Folio.r2(vol.ranks.getValue(l)), "size" to Folio.r2(l.pos.h.current / value * 100), "color" to (if (fx.mom!! >= 0) "green" else "red"),
                        "note" to "12-1 month change ${N.pct(fx.mom)} · volatility ${Folio.p(fx.vol!!)} · ${Folio.p(l.pos.h.current / value * 100)} of the portfolio") }),
                "Across: each holding's momentum rank among liquid NSE stocks; up: its volatility rank. Dashed lines: the middle stock. Green = up over the momentum window, red = down. Bubble = weight.")
        }
        fun cell(t: Tilt?, l: FolioDeep.Line, v: Double?) = if (t == null || v == null || l !in t.ranks) "—" else "${t.fc.show(v)} · ${Math.round(t.ranks.getValue(l))}"
        val late = b.lines.filter { mom == null || it !in mom.ranks }.map { it.sym }
        return card.table("By holding · reading · rank out of 100", listOf("Holding", "Momentum", "Volatility", "Traded a day"), b.lines.take(14).map { l -> val fx = mine.getValue(l)
            Card.TableRow(listOf(l.sym, cell(mom, l, fx.mom), cell(vol, l, fx.vol), cell(traded, l, fx.traded)), listOf("", fx.mom?.let { N.tone(it) } ?: "", "", ""), action = "/ta ${l.sym}") })
            .note(("Ranks describe the past year of prices against ${universe.size} liquid stocks; they are not scores and say nothing about what comes next. " +
                listOfNotNull(late.takeIf { it.isNotEmpty() }?.let { "Too little history for a momentum rank: ${FolioDeep.names(it)}." },
                    b.absent.takeIf { it.isNotEmpty() }?.let { a -> "Not in the price history on this phone: ${FolioDeep.names(a.map { it.sym })}." }).joinToString(" ")).trim())
            .sources(FolioDeep.HOLDINGS, FolioDeep.PRICES).put("asOf", b.asOf.toString())
            .pills("/foliobeta", "/foliosector", "/screens", "/folioconc", "/foliocontrib 1y")
            .json("Against ${universe.size} liquid NSE stocks on ${FolioDeep.date(b.asOf)}, your holdings rank on average (by value): " + tilts.joinToString(", ") { "${it.fc.name.lowercase()} ${ordinal(it.rank)} percentile (${it.fc.show(it.value)})" } +
                ". The furthest lean from the middle is ${lean.fc.name.lowercase()}. 50 is the middle stock. Source: your Kite holdings and NSE prices on this phone.")
    }
}

/** /folioage — where each holding stands against its cost: the range its P&L covered over the past year, and how long it has been above or below cost. */
object FolioDeepAgeFeature : Feature {
    override val id = "folioage"
    override val usage = "/folioage"
    override val help = "Gains by holding: each one's P&L range over the past year and how long it has sat above or below your cost"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val requires = "market"
    override val method = "Your Kite holdings (quantity, average cost, last price) are matched on the phone with the NSE daily prices stored on it; nothing is sent anywhere. " +
        "For each holding the past year's lowest and highest close (share splits and bonuses taken out) are turned into the profit or loss today's quantity would show at that price against today's average cost. " +
        "The days above or below cost count back from the latest session to the last close on the other side of your average cost. Kite gives no buy dates, so this is not how long you have held a stock."
    override val triggers = listOf(Regex("""(?i)\bhow long (has|have) my (stocks?|holdings?) been (in (profit|loss)|under ?water|above cost|below cost)\b"""))
    override val visuals = listOf(
        Visual("tornado", "P&L range of each holding over a year", Family.PORTFOLIO,
            whenToUse = "See which holdings' one-year price range swings your rupee P&L the most, and where each sits now", decision = "Which holding's swings matter most to your total",
            keywords = listOf("gains", "losses", "p&l range", "unrealised", "swing")),
        Visual("divbars", "Sessions above or below your cost", Family.PORTFOLIO,
            whenToUse = "Find how long each holding has stayed in profit or under water against your average cost", decision = "Which losing holding has been stuck the longest",
            keywords = listOf("under water", "in profit", "cost", "streak", "days")),
        Visual("block:table", "Holdings by gain with time above cost", Family.PORTFOLIO,
            whenToUse = "Read each holding's P&L, weight and how long it has been above or below cost", decision = "Which gains or losses to review first"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val b = FolioDeep.book(f, pos) ?: return Card.error(FolioDeep.NO_HISTORY, "/data 1y")
        if (b.lines.isEmpty()) return FolioDeep.unpriced(b)
        val p = b.p; val to = b.to; val yearAgo = FolioDeep.span(b, "1y", "1y").from
        class Row(val l: FolioDeep.Line) {
            val h = l.pos.h
            private val first = maxOf(yearAgo, l.px.indexOfFirst { !it.isNaN() })
            private val ratios = (first..to).map { l.px[it] / l.px[to] }
            val low = h.current * ratios.min() - h.invested; val high = h.current * ratios.max() - h.invested
            /** Sessions since the close was last on the other side of the average cost; [whole] when it never was in the history. */
            val streak: Int; val whole: Boolean
            init {
                val up = h.ltp >= h.avg; val start = l.px.indexOfFirst { !it.isNaN() }
                var t = to; while (t > start && (h.ltp * l.px[t - 1] / l.px[to] >= h.avg) == up) t--
                streak = to - t + 1; whole = t == start
            }
            val since get() = if (whole) "for all ${streak} sessions of its history here" else "since ${FolioDeep.date(p.dates[to - streak + 1])}"
        }
        val rows = b.lines.map { Row(it) }
        val all = pos.map { it.h }; val pnl = all.sumOf { it.pnl }; val invested = all.sumOf { it.invested }
        val winners = all.count { it.pnl >= 0 }; val widest = rows.maxBy { it.high - it.low }
        val stuck = rows.filter { it.h.pnl < 0 }.maxByOrNull { it.streak }
        val byStreak = rows.sortedByDescending { if (it.h.pnl >= 0) it.streak else -it.streak }.let { if (it.size > 14) it.take(7) + it.takeLast(7) else it }
        val value = pos.sumOf { it.h.current }

        return Card("Your portfolio · gains by holding · ${pos.size} holdings", if (pnl >= 0) "green" else "red")
            .headline(Folio.signed(pnl), "${N.pct(if (invested > 0) pnl / invested * 100 else 0.0)} unrealised · $winners in profit, ${all.size - winners} in loss · widest one-year swing ${widest.l.sym} " +
                "${Folio.short(widest.low)} to ${Folio.short(widest.high)}" + (stuck?.let { " · ${it.l.sym} below cost for ${it.streak} sessions" } ?: ""), N.tone(pnl))
            .viz("tornado", (70 + minOf(rows.size, 12) * 20).coerceIn(180, 320), mapOf("unit" to "₹", "centreLabel" to "Your cost", "lowLabel" to "At its 1-year low", "highLabel" to "At its 1-year high", "nowLabel" to "Today",
                "xLabel" to "Unrealised P&L on today's quantity (₹)", "yLabel" to "Holding",
                "rows" to rows.sortedByDescending { it.high - it.low }.take(12).map { mapOf("label" to it.l.sym, "low" to Folio.r2(it.low), "high" to Folio.r2(it.high), "now" to Folio.r2(it.h.pnl),
                    "note" to "${N.pct(it.h.pnlPct)} on ${Folio.short(it.h.invested)} · ${Folio.p(it.h.current / value * 100)} of the portfolio") }),
                "Each bar: the P&L today's quantity would show at the stock's lowest and highest close of the past year, against your average cost (centre line). Dot = today. Widest swing on top.")
            .viz("divbars", (56 + byStreak.size * 19).coerceIn(160, 320), mapOf("unit" to "", "digits" to 0, "xLabel" to "Sessions above (+) or below (−) cost", "yLabel" to "Holding", "legend" to listOf("Above cost", "Below cost"),
                "items" to byStreak.map { mapOf("label" to it.l.sym, "value" to (if (it.h.pnl >= 0) it.streak else -it.streak), "note" to "${it.since} · P&L ${Folio.signed(it.h.pnl)}") }),
                "How many sessions in a row each holding has closed above (right) or below (left) your average cost, counting back from ${FolioDeep.date(b.asOf)}.")
            .table("By holding", listOf("Holding", "P&L", "%", "Above or below cost"), pos.sortedByDescending { it.h.pnl }.let { if (it.size > 14) it.take(7) + it.takeLast(7) else it }.map { x ->
                val r = rows.firstOrNull { it.l.pos === x }
                Card.TableRow(listOf(x.sym, Folio.signed(x.h.pnl), N.pct(x.h.pnlPct), r?.let { "${it.streak}${if (it.whole) "+" else ""} sessions" } ?: "—"),
                    listOf("", N.tone(x.h.pnl), N.tone(x.h.pnl), ""), action = "/levels ${x.sym}") })
            .note(("Unrealised, at the last price Kite showed, before charges and tax. The range uses closes from ${FolioDeep.date(p.dates[yearAgo])} and today's average cost, which changes whenever you buy more; " +
                "the session counts are about the price against that cost, not how long you have owned the stock. " +
                (b.absent.takeIf { it.isNotEmpty() }?.let { a -> "Not in the price history on this phone, so shown in the table only: ${FolioDeep.names(a.map { it.sym })}." } ?: "")).trim())
            .sources(FolioDeep.HOLDINGS, FolioDeep.PRICES).put("asOf", b.asOf.toString())
            .pills(*listOfNotNull(stuck?.let { "/why ${it.l.sym}" }, "/harvest", "/foliocontrib 1y", "/pnlflow", "/foliodd").toTypedArray())
            .json("Your ${pos.size} holdings show ${Folio.signed(pnl)} unrealised (${N.pct(if (invested > 0) pnl / invested * 100 else 0.0)}): $winners in profit and ${all.size - winners} in loss. " +
                "Over the past year ${widest.l.sym}'s price range moved its P&L between ${N.inr(widest.low)} and ${N.inr(widest.high)}, the widest swing." +
                (stuck?.let { " ${it.l.sym} has closed below your average cost ${it.since} (${it.streak} sessions)." } ?: "") + " Not how long you have held them: Kite gives no buy dates. Source: your Kite holdings and NSE prices on this phone.")
    }
}

package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.TechMath.r2
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * Quantitative models and head-to-head research:
 *  - `/deepcompare A B` : two stocks over five years (growth, volatility, Sharpe, drawdown, NSE P/E, dividend yield, delivery %)
 *  - `/dcf SYMBOL`      : 2-stage discounted cash flow and the growth the market price implies
 *  - `/fscore SYMBOL`   : nine pass/fail checks on valuation, growth, trend, risk and delivery
 *  - `/montecarlo`      : 1,000 simulated wealth paths calibrated to the Nifty 50's own history
 *  - `/pairs A B`       : price ratio of two stocks, its 60-day z-score and correlation
 */
object DeepCompareFeature : Feature {
    override val id = "deepcompare"
    override val usage = "/deepcompare INFY TCS"
    override val help = "Head-to-head comparison: 1Y/3Y/5Y CAGR, P/E, volatility, Sharpe, drawdown, dividends & delivery %"
    override val group = Group.STOCK
    override val triggers = listOf(
        Regex("""(?i)^deep\s*compare\s+([A-Za-z0-9&\-]+)\s+(?:vs\.?|and)?\s*([A-Za-z0-9&\-]+)$"""),
    )
    override val method = "Five years of daily quote-feed closes for each stock: yearly growth over 5, 3 and 1 years, annualised volatility of daily returns, the deepest fall from a peak, and Sharpe = (3-year growth − 6.5% risk-free) ÷ volatility. P/E comes from NSE's quote, delivery % from NSE's latest delivery file, dividend yield from the dividends the feed lists over the last 12 months. The radar turns each pair of figures into a relative gap around 50 (level); the table shows the figures themselves."
    override val visuals = listOf(
        Visual("duel", "Two stocks on their long-term pillars", Family.COMPARISON, "Put two stocks side by side on growth, steadiness, drawdown, valuation and dividends", "Which of the two suits a long holding period",
            arg = "INFY TCS", keywords = listOf("compare", "versus", "head to head", "long term", "which is better")),
        Visual("multiline", "Five-year growth of ₹100 in each stock", Family.COMPARISON, "See how the same money would have grown in each of two stocks over five years", "Which stock compounded better and how bumpy the ride was",
            arg = "INFY TCS", keywords = listOf("growth of 100", "five year", "relative performance")),
        Visual("block:verdict", "Head-to-head verdict with the tally", Family.COMPARISON, "Read who leads on how many measures and the reasons", "Which stock has the edge overall", arg = "INFY TCS"),
        Visual("block:table", "Metric-by-metric comparison with the edge", Family.COMPARISON, "Check every figure behind a two-stock comparison", "Where each stock is stronger", arg = "INFY TCS"),
    )

    data class EquitySnap(
        val sym: TechFeed.Sym,
        val last: Double,
        val r1y: Double?,
        val cagr3y: Double?,
        val cagr5y: Double?,
        val vol: Double?,
        val sharpe: Double?,
        val maxDd: Double?,
        val pe: Double?,
        val sectorPe: Double?,
        val divYield: Double?,
        val deliveryPct: Double?,
        val from52wHigh: Double?,
        val industry: String,
        val dates: List<LocalDate>,
        val close: List<Double>,
    )

    /** Dividends the feed lists in the 12 months to [asOf], as a percentage of [lastPrice]. */
    private fun trailingDivYield(chartJson: String, lastPrice: Double, asOf: LocalDate): Double? {
        if (lastPrice <= 0) return null
        val res = J.obj(chartJson)?.o("chart")?.getAsJsonArray("result")?.firstOrNull()?.asJsonObject ?: return null
        val divs = res.o("events")?.o("dividends") ?: return null
        val cutoff = asOf.minusYears(1).atStartOfDay(ZoneOffset.UTC).toEpochSecond()
        val sum = divs.entrySet().mapNotNull { (_, v) ->
            val obj = v.asJsonObject
            val dt = obj.get("date")?.asLong ?: return@mapNotNull null
            val amt = obj.get("amount")?.asDouble ?: return@mapNotNull null
            if (dt >= cutoff) amt else null
        }.sum()
        return if (sum > 0) (sum / lastPrice) * 100.0 else null
    }

    private suspend fun loadSnap(sym: TechFeed.Sym, f: Fetch, deliveryMap: Map<String, ExchangeFeeds.DeliveryRow>): EquitySnap? = coroutineScope {
        val chartAsync = async { TechFeed.chart(f, sym, "5y", "1d") }
        val quoteAsync = async { if (!sym.index) runCatching { StockFeeds.quote(f.nse(StockFeeds.quotePath(sym.label, "EQ"))) }.getOrNull() else null }
        val chartJson = chartAsync.await()
        val b = TechFeed.bars(chartJson) ?: return@coroutineScope null
        val s = b.s
        val nseQ = quoteAsync.await()

        fun retOver(years: Long): Double? {
            val base = TechMath.closeAt(s.dates, s.close, b.asOf.minusYears(years), 12) ?: return null
            if (base <= 0) return null
            return if (years == 1L) (s.last / base - 1.0) * 100.0 else Quant.cagr(base, s.last, years.toDouble())
        }

        val dailyRets = s.returns()
        val vol = if (dailyRets.size >= 40) Quant.volatility(dailyRets) else null
        val cagr3 = retOver(3)
        val r1y = retOver(1)
        val annRet = cagr3 ?: r1y
        val hi52 = s.close.takeLast(252).max()
        EquitySnap(sym, s.last, r1y, cagr3, retOver(5), vol,
            sharpe = if (annRet != null && vol != null && vol > 0.5) (annRet - 6.5) / vol else null,
            maxDd = TechMath.worstDrawdown(s.close)?.depth,
            pe = nseQ?.symbolPe?.takeIf { it > 0 }, sectorPe = nseQ?.sectorPe?.takeIf { it > 0 },
            divYield = trailingDivYield(chartJson, s.last, b.asOf), deliveryPct = deliveryMap[sym.label]?.deliveryPct ?: nseQ?.deliveryPct,
            from52wHigh = if (hi52 > 0) (s.last / hi52 - 1.0) * 100.0 else null, industry = nseQ?.sectorIndex.orEmpty(), dates = s.dates, close = s.close)
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val (names, _) = TechCompareFeature.parse(arg)
        if (names.size < 2) return Card.error("Give two stocks to compare — e.g. /deepcompare INFY TCS.")
        val sA = TechFeed.resolve(names[0], f) ?: return Card.error("Could not recognise \"${names[0]}\". Try NSE symbols like INFY and TCS.")
        val sB = TechFeed.resolve(names[1], f) ?: return Card.error("Could not recognise \"${names[1]}\". Try NSE symbols like INFY and TCS.")
        if (sA.feed == sB.feed) return Card.error("Give two different stocks to compare.")

        val deliveryMap = runCatching { ExchangeFeeds.latestDelivery(f)?.second?.associateBy { it.symbol } }.getOrNull().orEmpty()
        val (a, b) = coroutineScope {
            val aJob = async { loadSnap(sA, f, deliveryMap) }
            val bJob = async { loadSnap(sB, f, deliveryMap) }
            aJob.await() to bJob.await()
        }
        if (a == null || b == null) return Card.error("Could not load 5-year price history for ${if (a == null) sA.label else sB.label}. Check web access and try again.")

        val mapA = a.dates.zip(a.close).toMap()
        val mapB = b.dates.zip(b.close).toMap()
        val common = a.dates.filter { it in mapB }
        val sampled = TechFeed.thin(common.size, 150).map { common[it] }

        fun fPct(v: Double?) = v?.let { N.pct(it) } ?: "—"
        fun fNum(v: Double?, suf: String = "") = v?.let { String.format(Locale.US, "%.1f", it) + suf } ?: "—"
        /** One radar spoke: both stocks placed around 50 by their relative gap (the better one above 50), or nothing when a figure is missing. */
        fun pillar(label: String, va: Double?, vb: Double?, higherWins: Boolean, textA: String, textB: String): Map<String, Any>? {
            if (va == null || vb == null) return null
            val diff = if (higherWins) va - vb else vb - va
            val delta = (diff / (abs(va) + abs(vb)).coerceAtLeast(1.0) * 45.0).coerceIn(-40.0, 40.0)
            return mapOf("label" to label, "a" to r2(50.0 + delta), "b" to r2(50.0 - delta), "textA" to textA, "textB" to textB)
        }
        val pillars = listOfNotNull(
            pillar("5Y growth", a.cagr5y, b.cagr5y, true, fPct(a.cagr5y) + " a year", fPct(b.cagr5y) + " a year"),
            pillar("3Y growth", a.cagr3y, b.cagr3y, true, fPct(a.cagr3y) + " a year", fPct(b.cagr3y) + " a year"),
            pillar("Steadiness", a.vol, b.vol, false, fNum(a.vol, "% volatility"), fNum(b.vol, "% volatility")),
            pillar("Drawdown", a.maxDd, b.maxDd, true, fPct(a.maxDd) + " deepest fall", fPct(b.maxDd) + " deepest fall"),
            pillar("Valuation", a.pe, b.pe, false, "P/E " + fNum(a.pe, "x"), "P/E " + fNum(b.pe, "x")),
            pillar("Dividend", a.divYield, b.divYield, true, fNum(a.divYield, "% yield"), fNum(b.divYield, "% yield")),
        )
        fun edge(va: Double?, vb: Double?, higherWins: Boolean): Pair<String, String> {
            if (va == null || vb == null) return "—" to ""
            val diff = if (higherWins) va - vb else vb - va
            val eps = (abs(va) + abs(vb)) * 0.02 + 0.05
            return when {
                diff > eps -> a.sym.label to "blue"
                diff < -eps -> b.sym.label to "up"
                else -> "Even" to ""
            }
        }
        val edges = listOf(
            edge(a.cagr5y, b.cagr5y, true),
            edge(a.cagr3y, b.cagr3y, true),
            edge(a.r1y, b.r1y, true),
            edge(a.pe, b.pe, false),
            edge(a.vol, b.vol, false),
            edge(a.maxDd, b.maxDd, true),
            edge(a.sharpe, b.sharpe, true),
            edge(a.divYield, b.divYield, true),
            edge(a.deliveryPct, b.deliveryPct, true),
        )
        val aWins = edges.count { it.first == a.sym.label }
        val bWins = edges.count { it.first == b.sym.label }
        val overallBadge = when {
            aWins > bWins + 1 -> "${a.sym.label} leads $aWins–$bWins"
            bWins > aWins + 1 -> "${b.sym.label} leads $bWins–$aWins"
            else -> "Close call · $aWins–$bWins"
        }
        val overallTone = when { aWins > bWins + 1 -> "blue"; bWins > aWins + 1 -> "up"; else -> "warn" }

        val ca = a.cagr5y; val cb = b.cagr5y
        val growthEdge = when {
            ca == null || cb == null -> "Five years of history are not available for both"
            ca > cb + 1.0 -> "${a.sym.label} leads 5Y growth (${fPct(ca)} vs ${fPct(cb)} a year)"
            cb > ca + 1.0 -> "${b.sym.label} leads 5Y growth (${fPct(cb)} vs ${fPct(ca)} a year)"
            else -> "Near-tied 5Y growth (${fPct(ca)} vs ${fPct(cb)} a year)"
        }
        val va = a.vol; val vb = b.vol
        val riskEdge = when {
            va == null || vb == null -> "volatility not measurable yet"
            va < vb - 1.5 -> "${a.sym.label} steadier (${fNum(va, "%")} vs ${fNum(vb, "%")} volatility)"
            vb < va - 1.5 -> "${b.sym.label} steadier (${fNum(vb, "%")} vs ${fNum(va, "%")} volatility)"
            else -> "similar volatility (${fNum(va, "%")} vs ${fNum(vb, "%")})"
        }
        val pa = a.pe; val pb = b.pe
        val valEdge = if (pa != null && pb != null) {
            if (pa < pb) "${a.sym.label} is cheaper on P/E (${fNum(pa, "x")} vs ${fNum(pb, "x")})" else "${b.sym.label} is cheaper on P/E (${fNum(pb, "x")} vs ${fNum(pa, "x")})"
        } else "NSE did not report a P/E for both"

        val c = Card("${a.sym.label} vs ${b.sym.label} · five years", overallTone)
            .headline("${a.sym.label} ₹${N.num(a.last)}  vs  ${b.sym.label} ₹${N.num(b.last)}", "$growthEdge · $riskEdge")
            .verdict(
                title = "Long-term scorecard",
                badge = overallBadge,
                tone = overallTone,
                summary = "$growthEdge; $riskEdge. $valEdge.",
                items = listOf(
                    Card.VerdictItem("5Y growth a year", "${a.sym.label} ${fPct(a.cagr5y)} vs ${b.sym.label} ${fPct(b.cagr5y)}", edges[0].second),
                    Card.VerdictItem("P/E", "${a.sym.label} ${fNum(a.pe, "x")} vs ${b.sym.label} ${fNum(b.pe, "x")}", edges[3].second),
                    Card.VerdictItem("Volatility", "${a.sym.label} ${fNum(a.vol, "%")} vs ${b.sym.label} ${fNum(b.vol, "%")}", edges[4].second),
                    Card.VerdictItem("Deepest fall", "${a.sym.label} ${fPct(a.maxDd)} vs ${b.sym.label} ${fPct(b.maxDd)}", edges[5].second),
                )
            )
        if (pillars.size >= 3) c.viz("duel", 240, mapOf("a" to a.sym.label, "b" to b.sym.label, "colorA" to "blue", "colorB" to "green", "axes" to pillars),
            "Each spoke places the two stocks around 50 by their relative gap on that measure: further out is better. The figures in the legend are the average across spokes; tap a spoke for the real numbers.")
        if (sampled.size >= 10) {
            val baseA = mapA.getValue(sampled.first()); val baseB = mapB.getValue(sampled.first())
            c.viz("multiline", 215, mapOf(
                "t" to sampled.map { it.toString() }, "base" to 100, "yLabel" to "₹100 at the start", "xLabel" to "Date",
                "series" to listOf(
                    mapOf("name" to a.sym.label, "color" to "blue", "v" to sampled.map { r2(mapA.getValue(it) / baseA * 100.0) }),
                    mapOf("name" to b.sym.label, "color" to "green", "v" to sampled.map { r2(mapB.getValue(it) / baseB * 100.0) }),
                ),
            ), "Growth of ₹100 put into each stock ${ChronoUnit.DAYS.between(sampled.first(), sampled.last()) / 365} years ago, by price alone (dividends not added).")
        }

        c.table("Head-to-head", listOf("Metric", a.sym.label, b.sym.label, "Edge"), listOf(
            Card.TableRow(listOf("Last price", "₹${N.num(a.last)}", "₹${N.num(b.last)}", "")),
            Card.TableRow(listOf("From 52-week high", fPct(a.from52wHigh), fPct(b.from52wHigh), "")),
            Card.TableRow(listOf("5Y growth a year", fPct(a.cagr5y), fPct(b.cagr5y), edges[0].first), listOf("", "", "", edges[0].second), highlight = true),
            Card.TableRow(listOf("3Y growth a year", fPct(a.cagr3y), fPct(b.cagr3y), edges[1].first), listOf("", "", "", edges[1].second)),
            Card.TableRow(listOf("1Y return", fPct(a.r1y), fPct(b.r1y), edges[2].first), listOf("", "", "", edges[2].second)),
            Card.TableRow(listOf("P/E", fNum(a.pe, "x"), fNum(b.pe, "x"), edges[3].first), listOf("", "", "", edges[3].second), highlight = true),
            Card.TableRow(listOf("Volatility a year", fNum(a.vol, "%"), fNum(b.vol, "%"), edges[4].first), listOf("", "", "", edges[4].second)),
            Card.TableRow(listOf("Deepest fall (5Y)", fPct(a.maxDd), fPct(b.maxDd), edges[5].first), listOf("", "", "", edges[5].second)),
            Card.TableRow(listOf("Sharpe (6.5% risk-free)", fNum(a.sharpe), fNum(b.sharpe), edges[6].first), listOf("", "", "", edges[6].second)),
            Card.TableRow(listOf("Dividend yield", fNum(a.divYield, "%"), fNum(b.divYield, "%"), edges[7].first), listOf("", "", "", edges[7].second)),
            Card.TableRow(listOf("Delivery %", fNum(a.deliveryPct, "%"), fNum(b.deliveryPct, "%"), edges[8].first), listOf("", "", "", edges[8].second)),
        ))

        val summary = "$overallBadge: $growthEdge, $riskEdge. $valEdge. ${a.sym.label} ₹${N.num(a.last)} (5Y ${fPct(a.cagr5y)}, vol ${fNum(a.vol, "%")}, deepest fall ${fPct(a.maxDd)}) vs ${b.sym.label} ₹${N.num(b.last)} (5Y ${fPct(b.cagr5y)}, vol ${fNum(b.vol, "%")}, deepest fall ${fPct(b.maxDd)})."

        return c.note("The edge on a row needs a gap of more than about 2%. Past returns and volatility describe the last five years, not the next five. Educational, not a recommendation.")
            .sources("NSE", "NSE Archives", TechFeed.SOURCE)
            .pills("/dcf ${a.sym.label}", "/dcf ${b.sym.label}", "/pairs ${a.sym.label} ${b.sym.label}", "/fscore ${a.sym.label}", "/results ${a.sym.label}")
            .put("symbols", listOf(a.sym.label, b.sym.label))
            .put("tally", overallBadge)
            .json(summary)
    }
}

/** /dcf SYMBOL [growth%] [wacc%] — 2-stage discounted cash flow and the growth the market price implies. */
object DcfModelFeature : Feature {
    override val id = "dcf"
    override val usage = "/dcf INFY 12 11"
    override val help = "2-stage DCF intrinsic value & Reverse-DCF implied growth rate model (optional: growth% wacc%)"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\b(dcf|intrinsic value|reverse dcf|discounted cash flow)\b"""))
    override val method = "Earnings per share = the quote-feed price ÷ NSE's reported P/E. Free cash flow per share is assumed to be 85% of that. It grows at the growth rate typed (12% if none) for five years, fades over the next five to a 5% terminal rate, and is discounted at the rate typed (11.5% if none). Bear and bull use growth 4 points lower and higher. The reverse DCF solves for the growth at which the value equals the price."
    override val visuals = listOf(
        Visual("football", "Valuation ranges against the market price", Family.VALUATION, "Line up a DCF range, a sector-multiple range and the 52-week range against today's price", "Is the price inside, above or below the fair-value ranges",
            arg = "INFY", keywords = listOf("dcf", "fair value", "intrinsic value", "football field", "valuation")),
        Visual("curve", "DCF value at each growth rate vs the price", Family.VALUATION, "See how the DCF value changes with the growth you assume, and the growth today's price already assumes", "Is the growth priced in believable",
            arg = "INFY", keywords = listOf("reverse dcf", "implied growth", "sensitivity", "priced in")),
        Visual("block:verdict", "Reverse-DCF verdict: growth the price implies", Family.VALUATION, "Read the growth rate the market price needs and the base fair value", "Whether the stock prices in more growth than you expect", arg = "INFY"),
        Visual("block:table", "Bear, base and bull DCF values", Family.VALUATION, "Compare fair value under three growth rates with the price", "How much the answer depends on the growth assumed", arg = "INFY"),
    )

    /** Pure 2-stage DCF per share: 5Y explicit growth [g], 5Y fade to terminal [gt], discounted at [wacc]. */
    fun dcfValue(fcfPerShare: Double, g: Double, wacc: Double, gt: Double = 0.05): Double {
        if (fcfPerShare <= 0 || wacc <= gt + 0.005) return 0.0
        var pv = 0.0
        var cf = fcfPerShare
        for (yr in 1..5) {
            cf *= (1.0 + g)
            pv += cf / (1.0 + wacc).pow(yr)
        }
        for (yr in 6..10) {
            val fadeG = g + (gt - g) * ((yr - 5) / 5.0)
            cf *= (1.0 + fadeG)
            pv += cf / (1.0 + wacc).pow(yr)
        }
        val tv = cf * (1.0 + gt) / (wacc - gt)
        return pv + tv / (1.0 + wacc).pow(10)
    }

    /** Binary search for the 5-year annual growth rate that makes DCF equal to [marketPrice]. */
    fun impliedGrowth(fcfPerShare: Double, marketPrice: Double, wacc: Double, gt: Double = 0.05): Double {
        var lo = -0.15; var hi = 0.60
        repeat(40) {
            val mid = (lo + hi) / 2.0
            if (dcfValue(fcfPerShare, mid, wacc, gt) < marketPrice) lo = mid else hi = mid
        }
        return (lo + hi) / 2.0 * 100.0
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val parts = arg.trim().split(Regex("""\s+""")).filter { it.isNotBlank() }
        val sym = parts.firstOrNull()?.let { TechFeed.resolve(it, f) } ?: return TechFeed.which(usage)
        val userG = parts.getOrNull(1)?.removeSuffix("%")?.toDoubleOrNull()?.div(100.0)
        val userW = parts.getOrNull(2)?.removeSuffix("%")?.toDoubleOrNull()?.div(100.0)
        val wacc = (userW ?: 0.115).coerceIn(0.08, 0.22)
        val gt = 0.05
        fun p1(v: Double) = String.format(Locale.US, "%.1f", v)

        val (chartJson, nseQ) = coroutineScope {
            val c = async { TechFeed.chart(f, sym, "1y", "1d") }
            val q = async { runCatching { StockFeeds.quote(f.nse(StockFeeds.quotePath(sym.label, "EQ"))) }.getOrNull() }
            c.await() to q.await()
        }
        val b = TechFeed.bars(chartJson) ?: return TechFeed.noData(sym, usage)
        val price = b.s.last
        val pe = nseQ?.symbolPe?.takeIf { it > 1.0 && it < 500.0 }
            ?: return Card.error("NSE did not report a usable P/E for ${sym.label}, so there are no earnings to value. Try a profitable NSE stock, e.g. /dcf INFY.")
        val eps = price / pe
        val fcfPerShare = eps * 0.85
        val gBase = (userG ?: 0.12).coerceIn(0.0, 0.50)
        val gBear = (gBase - 0.04).coerceAtLeast(0.02); val gBull = gBase + 0.04
        val bear = dcfValue(fcfPerShare, gBear, wacc, gt)
        val base = dcfValue(fcfPerShare, gBase, wacc, gt)
        val bull = dcfValue(fcfPerShare, gBull, wacc, gt)
        val implied = impliedGrowth(fcfPerShare, price, wacc, gt)
        val mos = (base / price - 1.0) * 100.0

        val secPe = nseQ.sectorPe?.takeIf { it > 1.0 }
        val year = b.s.close.takeLast(252)
        val lo52 = year.min(); val hi52 = year.max()
        val fbRows = buildList {
            add(mapOf("label" to "2-stage DCF", "low" to r2(bear), "mid" to r2(base), "high" to r2(bull), "color" to "blue", "note" to "Growth ${p1(gBear * 100)}% / ${p1(gBase * 100)}% / ${p1(gBull * 100)}%"))
            if (secPe != null) add(mapOf("label" to "Sector P/E ±15%", "low" to r2(eps * secPe * 0.85), "mid" to r2(eps * secPe), "high" to r2(eps * secPe * 1.15), "color" to "green", "note" to "EPS × sector P/E ${p1(secPe)}x, 15% either side"))
            add(mapOf("label" to "52-week range", "low" to r2(lo52), "mid" to r2((lo52 + hi52) / 2.0), "high" to r2(hi52), "color" to "violet", "note" to "Lowest and highest close of the last ${year.size} sessions"))
        }
        val gLo = minOf(0.0, Math.floor(implied) - 2).coerceAtLeast(-15.0); val gHi = maxOf(25.0, Math.ceil(implied) + 5).coerceAtMost(60.0)
        val grid = generateSequence(gLo) { it + 0.5 }.takeWhile { it <= gHi }.toList()
        val card = Card("${sym.label} · DCF and the growth priced in", if (mos >= 0) "green" else "saffron")
            .headline("Price implies ${p1(implied)}% a year growth",
                "${sym.label} ₹${N.num(price)} · P/E ${p1(pe)}x · EPS ₹${N.num(eps)} · discount rate ${p1(wacc * 100)}%",
                if (mos >= 0) "up" else "warn")
            .verdict(
                title = if (mos >= 0) "Below the base DCF value" else "Above the base DCF value",
                badge = "${N.pct(mos)} vs base",
                tone = if (mos >= 0) "up" else "warn",
                summary = "At ₹${N.num(price)}, ${sym.label} needs free cash flow to grow ${p1(implied)}% a year for five years at a ${p1(wacc * 100)}% discount rate. The base case assumes ${p1(gBase * 100)}%.",
                items = listOf(
                    Card.VerdictItem("Growth priced in", "${p1(implied)}% a year", if (implied <= gBase * 100) "up" else "warn"),
                    Card.VerdictItem("Base value", "₹${N.num(base)} at ${p1(gBase * 100)}%", "blue"),
                    Card.VerdictItem("Cash flow a share", "₹${N.num(fcfPerShare)} (85% of EPS)", "blue"),
                    Card.VerdictItem("Discount / terminal", "${p1(wacc * 100)}% / 5%", "violet"),
                )
            )
            .viz("football", 180, mapOf("unit" to "₹", "current" to r2(price), "currentLabel" to "Price ₹${N.num(price, 0)}", "rows" to fbRows),
                "Each bar is a value range in ₹ a share (the dot is its middle): the DCF from bear to bull growth, earnings at the sector's P/E, and the 52-week trading range. The dashed line is the price.")
            .viz("curve", 220, mapOf("xLabel" to "Growth assumed for 5 years (% a year)", "yLabel" to "Value a share (₹)", "yFmt" to "price",
                "series" to listOf(mapOf("name" to "DCF value", "color" to "blue", "points" to grid.map { listOf(it, r2(dcfValue(fcfPerShare, it / 100, wacc, gt))) }),
                    mapOf("name" to "Market price", "color" to "saffron", "points" to grid.map { listOf(it, r2(price)) })),
                "markers" to listOf(mapOf("x" to Math.round(implied * 10) / 10.0, "label" to "Priced in"))),
                "DCF value a share (₹) at each growth rate, against today's price. Where the two lines cross is the growth the price already assumes.")
            .table("DCF scenarios", listOf("Scenario", "Growth", "Value", "vs price"), listOf(
                Card.TableRow(listOf("Bear", "${p1(gBear * 100)}%", "₹${N.num(bear)}", N.pct((bear / price - 1) * 100)), listOf("", "", "", if (bear >= price) "up" else "down")),
                Card.TableRow(listOf("Base", "${p1(gBase * 100)}%", "₹${N.num(base)}", N.pct(mos)), listOf("", "", "", if (mos >= 0) "up" else "down"), highlight = true),
                Card.TableRow(listOf("Bull", "${p1(gBull * 100)}%", "₹${N.num(bull)}", N.pct((bull / price - 1) * 100)), listOf("", "", "", if (bull >= price) "up" else "down")),
            ))
            .note("Assumptions: free cash flow = 85% of earnings; growth ${p1(gBase * 100)}%${if (userG == null) " (default)" else ""} for five years, fading to 5%; discount rate ${p1(wacc * 100)}%${if (userW == null) " (default)" else ""}. " +
                "Type your own as /dcf ${sym.label} 15 11. A DCF is only as good as its inputs; this is a sensitivity lens, not a price target.")
            .sources("NSE", TechFeed.SOURCE)
            .pills("/dcf ${sym.label} 15 11", "/fscore ${sym.label}", "/peband ${sym.label}", "/results ${sym.label}")
        return card.json("${sym.label} at ₹${N.num(price)} (P/E ${p1(pe)}x, EPS ₹${N.num(eps)}) implies ${p1(implied)}% a year free-cash-flow growth for five years at a ${p1(wacc * 100)}% discount rate. " +
            "With ${p1(gBase * 100)}% growth the DCF value is ₹${N.num(base)} (bear ₹${N.num(bear)}, bull ₹${N.num(bull)}), ${N.pct(mos)} against the price. Cash flow is assumed to be 85% of earnings.")
    }
}

/** /fscore SYMBOL — nine pass/fail checks on valuation, growth, trend, risk and delivery. */
object FScoreFeature : Feature {
    override val id = "fscore"
    override val usage = "/fscore INFY"
    override val help = "9-point Quality & Fundamental Strength scorecard (profitability, growth, valuation, drawdown & momentum)"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\b(f[- ]?score|piotroski|quality score|fundamental score)\b"""))
    override val method = "Nine pass/fail checks, each on a real reading: NSE's P/E and sector P/E; 3-year yearly growth, 1-year return, 50- and 200-day averages, annualised volatility and the deepest fall, from up to five years of daily quote-feed closes; and delivery % from NSE's latest delivery file. A check whose reading is not available is left out of the score rather than guessed."
    override val visuals = listOf(
        Visual("overlay", "Price against its 50- and 200-day averages", Family.TECHNICAL, "See the trend checks behind a quality score: price against its two moving averages", "Is the stock in an established uptrend or below its averages",
            arg = "INFY", keywords = listOf("200 dma", "50 dma", "trend", "moving average")),
        Visual("block:verdict", "Quality and trend score out of nine", Family.DECISION, "Get a one-line score from nine checks on valuation, growth, trend and risk", "Whether the stock clears a basic quality bar",
            arg = "INFY", keywords = listOf("fscore", "piotroski", "quality score", "checklist")),
        Visual("block:table", "The nine checks with their readings", Family.DECISION, "Read each check's real reading and whether it passed", "Which weaknesses to look into before going further", arg = "INFY"),
    )

    private class Check(val name: String, val ok: Boolean?, val reading: String)

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = TechFeed.resolve(arg, f) ?: return TechFeed.which(usage)
        val (chartJson, nseQ, delivPair) = coroutineScope {
            val c = async { TechFeed.chart(f, sym, "5y", "1d") }
            val q = async { runCatching { StockFeeds.quote(f.nse(StockFeeds.quotePath(sym.label, "EQ"))) }.getOrNull() }
            val d = async { runCatching { ExchangeFeeds.latestDelivery(f) }.getOrNull() }
            Triple(c.await(), q.await(), d.await())
        }
        val b = TechFeed.bars(chartJson) ?: return TechFeed.noData(sym, usage)
        val s = b.s
        fun x1(v: Double) = String.format(Locale.US, "%.1f", v)
        val pe = nseQ?.symbolPe
        val secPe = nseQ?.sectorPe
        val deliv = delivPair?.second?.firstOrNull { it.symbol.equals(sym.label, true) }?.deliveryPct ?: nseQ?.deliveryPct

        val ma50 = Quant.sma(s.close, 50); val ma200 = Quant.sma(s.close, 200)
        val sma50 = ma50.last(); val sma200 = ma200.last()
        val r1y = TechMath.closeAt(s.dates, s.close, b.asOf.minusYears(1), 10)?.let { (s.last / it - 1.0) * 100.0 }
        val cagr3y = TechMath.closeAt(s.dates, s.close, b.asOf.minusYears(3), 15)?.let { Quant.cagr(it, s.last, 3.0) }
        val rets = s.returns()
        val vol = if (rets.size >= 60) Quant.volatility(rets) else null
        val dd = TechMath.worstDrawdown(s.close)?.depth ?: 0.0
        val fromHigh = (s.last / s.close.takeLast(252).max() - 1.0) * 100.0

        val checks = listOf(
            Check("Positive earnings", nseQ?.let { pe != null }, pe?.let { "P/E ${x1(it)}x" } ?: if (nseQ == null) "NSE quote not available" else "No positive P/E on NSE"),
            Check("P/E within 15% of sector", if (pe != null && secPe != null) pe <= secPe * 1.15 else null, if (pe != null && secPe != null) "${x1(pe)}x vs sector ${x1(secPe)}x" else "Not available"),
            Check("3-year growth above 10% a year", cagr3y?.let { it >= 10.0 }, cagr3y?.let { "${N.pct(it)} a year" } ?: "Under 3 years of history"),
            Check("Up over 1 year", r1y?.let { it > 0.0 }, r1y?.let { N.pct(it) } ?: "Under 1 year of history"),
            Check("Above its 200-day average", sma200?.let { s.last > it }, sma200?.let { "${sym.money(s.last)} vs ${sym.money(it)}" } ?: "Under 200 sessions"),
            Check("50-day above 200-day average", if (sma50 != null && sma200 != null) sma50 > sma200 else null, if (sma50 != null && sma200 != null) "${sym.money(sma50)} vs ${sym.money(sma200)}" else "Under 200 sessions"),
            Check("Volatility under 30% a year", vol?.let { it < 30.0 }, vol?.let { "${x1(it)}%" } ?: "Too little history"),
            Check("Deepest fall under 35%", dd > -35.0, N.pct(dd)),
            Check("Delivery at least 45%", deliv?.let { it >= 45.0 }, deliv?.let { "${x1(it)}% delivered" } ?: "Not available"),
        )
        val known = checks.filter { it.ok != null }
        val score = known.count { it.ok == true }
        val strong = score * 9 >= known.size * 7; val fair = score * 9 >= known.size * 5
        val band = if (strong) "Strong on quality and trend" else if (fair) "Mixed" else "Weak on quality and trend"
        val fTone = if (strong) "up" else if (fair) "warn" else "down"
        val missing = checks.size - known.size

        val from = (s.size - 500).coerceAtLeast(0)
        val keep = TechFeed.thin(s.size - from, 130).map { it + from }
        val card = Card("${sym.label} · quality and trend score", if (strong) "green" else if (fair) "saffron" else "red")
            .headline("$score of ${known.size} checks passed", "$band · ${sym.money(s.last)}, ${N.pct(fromHigh)} from its 52-week high" + (if (missing > 0) " · $missing not available" else ""), fTone)
            .verdict(
                title = "${sym.label} checklist",
                badge = "$score / ${known.size}",
                tone = fTone,
                summary = "$band: passed $score of ${known.size} checks on valuation, growth, trend, risk and delivery" + (if (missing > 0) "; $missing could not be read." else "."),
                items = listOf(
                    Card.VerdictItem("Passed", "$score checks", "up"),
                    Card.VerdictItem("Missed", "${known.size - score} checks", if (known.size - score <= 2) "blue" else "down"),
                    Card.VerdictItem("3-year growth", cagr3y?.let { "${N.pct(it)} a year" } ?: "—", cagr3y?.let { if (it >= 10) "up" else "warn" } ?: ""),
                    Card.VerdictItem("Deepest fall", N.pct(dd), if (dd > -35) "up" else "down"),
                )
            )
            .viz("overlay", 230, mapOf("t" to keep.map { s.dates[it].toString() }, "price" to keep.map { r2(s.close[it]) }, "name" to sym.label, "unit" to sym.unit, "yLabel" to sym.priceAxis, "xLabel" to "Date",
                "lines" to listOf(mapOf("name" to "50-day average", "color" to "blue", "v" to r2(keep.map { ma50[it] })), mapOf("name" to "200-day average", "color" to "saffron", "v" to r2(keep.map { ma200[it] })))),
                "Daily close with its 50- and 200-day averages over about two years: the picture behind the two trend checks.")
            .table("The 9 checks", listOf("Check", "Reading", "Result"), checks.map { c ->
                Card.TableRow(listOf(c.name, c.reading, when (c.ok) { true -> "PASS"; false -> "MISS"; null -> "N/A" }), listOf("", "", when (c.ok) { true -> "up"; false -> "down"; null -> "" }))
            })
            .note("A simple screen in the spirit of Piotroski's F-score, built from price, valuation and delivery readings rather than balance-sheet items. The thresholds are fixed rules shown in each row. Educational only.")
            .sources("NSE", "NSE Archives", TechFeed.SOURCE)
            .pills("/dcf ${sym.label}", "/results ${sym.label}", "/delivery ${sym.label}", "/ta ${sym.label}")
        return card.json("${sym.label} passed $score of ${known.size} checks ($band): passed ${known.filter { it.ok == true }.joinToString(", ") { "${it.name} (${it.reading})" }.ifBlank { "none" }}; " +
            "missed ${known.filter { it.ok == false }.joinToString(", ") { "${it.name} (${it.reading})" }.ifBlank { "none" }}." + (if (missing > 0) " Not available: ${checks.filter { it.ok == null }.joinToString(", ") { it.name }}." else ""))
    }
}

/** /montecarlo [years] [monthly_sip] [return% or starting ₹] — 1,000 simulated wealth paths. */
object MonteCarloFeature : Feature {
    override val id = "montecarlo"
    override val usage = "/montecarlo 10 25000"
    override val help = "1,000-path Monte Carlo wealth simulator using real Nifty 50 drift & volatility (optional: years monthly_sip)"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val triggers = listOf(Regex("""(?i)\b(monte ?carlo|wealth simulation|portfolio simulation|simulate (my )?wealth)\b"""))
    override val method = "A simulation, not a forecast: 1,000 random monthly paths (geometric Brownian motion, fixed seed) of a starting amount plus a monthly instalment. The typical path grows at the Nifty 50's own yearly price growth and the spread is its daily volatility annualised — both measured from NSE index history on the phone, or from five years of quote-feed closes; if neither is there, 12% and 16% are assumed and the card says so. A return you type replaces the measured one. The fixed-deposit line compounds at an assumed 7% a year."
    override val visuals = listOf(
        Visual("fan", "Range of simulated wealth by year", Family.QUANT_RISK, "See the spread of outcomes a monthly investment could reach, from the unlucky tenth to the lucky tenth", "How wide the range around your goal is",
            arg = "10 25000", keywords = listOf("monte carlo", "simulation", "probability", "wealth range", "sip outcome")),
        Visual("block:verdict", "Odds of beating a fixed deposit", Family.QUANT_RISK, "Read the share of simulated paths that end above a fixed deposit and above the money put in", "Whether equity risk is worth taking for this horizon", arg = "10 25000"),
        Visual("block:table", "Ending wealth at each percentile", Family.QUANT_RISK, "Compare the weak, typical and strong endings with the money invested", "What to plan for if markets disappoint", arg = "10 25000"),
    )

    /** Sorted simulated values at the end of each year 1…[years]; the last array holds the final values. */
    private fun yearEnds(initial: Double, monthlySip: Double, years: Int, muAnnual: Double, sigmaAnnual: Double, count: Int): List<DoubleArray> {
        val rng = java.util.Random(42L + years * 131L + monthlySip.toLong())
        val months = (years * 12).coerceIn(12, 480)
        val dt = 1.0 / 12.0
        val drift = (muAnnual - 0.5 * sigmaAnnual * sigmaAnnual) * dt
        val diff = sigmaAnnual * sqrt(dt)
        val ends = List(months / 12) { DoubleArray(count) }
        for (p in 0 until count) {
            var v = initial
            for (m in 0 until months) {
                v += monthlySip
                v *= exp(drift + diff * rng.nextGaussian())
                if ((m + 1) % 12 == 0) ends[(m + 1) / 12 - 1][p] = v
            }
        }
        ends.forEach { it.sort() }
        return ends
    }

    /** Pure deterministic 1,000-path monthly GBM simulator. */
    fun simulate(initial: Double, monthlySip: Double, years: Int, muAnnual: Double, sigmaAnnual: Double, paths: Int = 1000): DoubleArray =
        yearEnds(initial, monthlySip, years, muAnnual, sigmaAnnual, paths).last()

    /** Yearly growth and volatility (as fractions) measured from real Nifty 50 history, with where they came from; null when no history is at hand. */
    private suspend fun measured(f: Fetch): Triple<Double, Double, String>? {
        val local = f.indexHistory(listOf("Nifty 50"))["Nifty 50"].orEmpty().filter { it.close > 0 }.sortedBy { it.date }
        var dates = local.map { it.date }; var closes = local.map { it.close }; var src = "NSE index history on your phone"
        if (closes.size < 250 && f.webOn) TechFeed.bars(f.chart(TechFeed.NIFTY.feed, "5y", "1d"))?.let { dates = it.s.dates; closes = it.s.close; src = TechFeed.SOURCE }
        if (closes.size < 250) return null
        val span = ChronoUnit.DAYS.between(dates.first(), dates.last()) / 365.25
        return Triple(Quant.cagr(closes.first(), closes.last(), span) / 100, Quant.volatility(closes.zipWithNext { a, b -> b / a - 1 }) / 100, "$src, ${String.format(Locale.US, "%.1f", span)} years")
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val nums = Regex("""\d+(?:\.\d+)?""").findAll(arg.replace(",", "")).mapNotNull { it.value.toDoubleOrNull() }.toList()
        val given = nums.isNotEmpty()
        val years = (nums.getOrNull(0)?.toInt() ?: 10).coerceIn(1, 35)
        val monthlySip = nums.getOrNull(1) ?: if (given) 0.0 else 25_000.0
        val typedReturn = nums.drop(2).firstOrNull { it <= 40.0 }
        val initial = nums.drop(2).firstOrNull { it > 40.0 } ?: f.holdings.sumOf { it.current }
        val invested = initial + monthlySip * years * 12
        if (invested <= 0) return Card.error("Type the years and a monthly amount — e.g. $usage. A third number sets the yearly return (%) or a starting amount (₹).")
        fun p1(v: Double) = String.format(Locale.US, "%.1f", v)
        fun fmtCr(v: Double) = if (v >= 1e7) "₹${String.format(Locale.US, "%.2f", v / 1e7)} Cr" else "₹${p1(v / 1e5)} L"
        fun mult(v: Double) = String.format(Locale.US, "%.1fx", v / invested)

        val real = measured(f)
        val sigma = real?.second ?: 0.16
        val growth = typedReturn?.div(100) ?: real?.first ?: 0.12
        val basis = when {
            typedReturn != null && real != null -> "${p1(growth * 100)}% a year as typed; volatility ${p1(sigma * 100)}% from Nifty 50 (${real.third})"
            typedReturn != null -> "${p1(growth * 100)}% a year as typed; volatility an assumed 16%"
            real != null -> "Nifty 50's own ${p1(growth * 100)}% a year price growth and ${p1(sigma * 100)}% volatility (${real.third})"
            else -> "an assumed 12% a year and 16% volatility (no Nifty 50 history at hand)"
        }
        // GBM drift such that the typical (median) path grows at `growth` a year
        val ends = yearEnds(initial, monthlySip, years, ln(1 + growth) + 0.5 * sigma * sigma, sigma, 1000)
        val finals = ends.last()
        fun pick(a: DoubleArray, q: Double) = a[(a.size * q).toInt().coerceAtMost(a.size - 1)]
        val p10 = pick(finals, 0.10); val p25 = pick(finals, 0.25); val p50 = pick(finals, 0.50); val p75 = pick(finals, 0.75); val p90 = pick(finals, 0.90)
        val fdMonthly = 1.07.pow(1.0 / 12)
        var fdFinal = initial
        repeat(years * 12) { fdFinal = (fdFinal + monthlySip) * fdMonthly }
        val beatFdPct = finals.count { it > fdFinal } * 100.0 / finals.size
        val profitPct = finals.count { it > invested } * 100.0 / finals.size

        val stepY = if (years > 15) 2 else 1
        val yrList = ((0..years step stepY).toList() + years).distinct()
        val fanPoints = yrList.map { yr ->
            if (yr == 0) mapOf("x" to 0, "p10" to initial, "p25" to initial, "p50" to initial, "p75" to initial, "p90" to initial)
            else ends[yr - 1].let { a -> mapOf("x" to yr, "p10" to pick(a, 0.10), "p25" to pick(a, 0.25), "p50" to pick(a, 0.50), "p75" to pick(a, 0.75), "p90" to pick(a, 0.90)) }
        }

        val card = Card("Monte Carlo · 1,000 paths · $years years", "violet")
            .headline("Typical ending ${fmtCr(p50)}", (if (initial > 0) "Start ${fmtCr(initial)} + " else "") + "₹${N.num(monthlySip, 0)} a month · ${fmtCr(invested)} put in · range ${fmtCr(p10)} to ${fmtCr(p90)}")
            .verdict(
                title = "Odds over $years years",
                badge = "${String.format(Locale.US, "%.0f", beatFdPct)}% beat a 7% FD",
                tone = if (beatFdPct >= 65) "up" else "warn",
                summary = "Simulated on $basis. The typical path ends at ${fmtCr(p50)} (${mult(p50)} the money put in); a 7% fixed deposit would reach ${fmtCr(fdFinal)}.",
                items = listOf(
                    Card.VerdictItem("Weak (1 in 10)", fmtCr(p10), if (p10 >= invested) "warn" else "down"),
                    Card.VerdictItem("Typical", fmtCr(p50), "blue"),
                    Card.VerdictItem("Strong (1 in 10)", fmtCr(p90), "up"),
                    Card.VerdictItem("Ends above money in", "${String.format(Locale.US, "%.0f", profitPct)}% of paths", if (profitPct >= 80) "up" else "warn"),
                )
            )
            .viz("fan", 230, mapOf("unit" to "inr", "xLabel" to "Years", "yLabel" to "Portfolio (₹)", "target" to mapOf("value" to fdFinal, "label" to "7% FD ${fmtCr(fdFinal)}"), "points" to fanPoints),
                "Simulated wealth (₹) by year: the outer band holds 8 in 10 paths (P10–P90), the inner band the middle half, the bold line the typical path. The dashed line is a 7% fixed deposit.")
            .table("Ending wealth after $years years", listOf("Outcome", "Wealth", "vs put in", "Multiple"), listOf(
                Card.TableRow(listOf("Money put in", fmtCr(invested), "—", "1.0x")),
                Card.TableRow(listOf("Weak (P10)", fmtCr(p10), N.pct((p10 / invested - 1) * 100), mult(p10)), listOf("", "", if (p10 >= invested) "warn" else "down", "")),
                Card.TableRow(listOf("7% FD (assumed)", fmtCr(fdFinal), N.pct((fdFinal / invested - 1) * 100), mult(fdFinal))),
                Card.TableRow(listOf("Lower (P25)", fmtCr(p25), N.pct((p25 / invested - 1) * 100), mult(p25))),
                Card.TableRow(listOf("Typical (P50)", fmtCr(p50), N.pct((p50 / invested - 1) * 100), mult(p50)), listOf("", "", "blue", "blue"), highlight = true),
                Card.TableRow(listOf("Upper (P75)", fmtCr(p75), N.pct((p75 / invested - 1) * 100), mult(p75)), listOf("", "", "up", "")),
                Card.TableRow(listOf("Strong (P90)", fmtCr(p90), N.pct((p90 / invested - 1) * 100), mult(p90)), listOf("", "", "up", "up")),
            ))
            .note((if (given) "" else "No figures were typed, so this is an example ($usage). ") + "Simulated on $basis. The index figures exclude dividends. " +
                "This is a simulation of random paths, not a forecast: real markets have crashes and long flat spells that a smooth model understates.")
            .sources(if (real != null) real.third.substringBefore(',') else "Stated assumptions")
            .pills("/montecarlo ${years + 5} ${monthlySip.toLong()}", "/montecarlo $years ${monthlySip.toLong()} 10", "/stress", "/fire", "/rupeecost ${monthlySip.toLong().coerceAtLeast(1000)}")
        return card.json("1,000-path, $years-year simulation of " + (if (initial > 0) "${fmtCr(initial)} plus " else "") + "₹${N.num(monthlySip, 0)} a month (${fmtCr(invested)} put in), on $basis: " +
            "weak P10 ${fmtCr(p10)}, typical P50 ${fmtCr(p50)}, strong P90 ${fmtCr(p90)}. ${p1(beatFdPct)}% of paths beat an assumed 7% fixed deposit (${fmtCr(fdFinal)}); ${p1(profitPct)}% end above the money put in. A simulation, not a forecast.")
    }
}

/** /pairs A B — the price ratio of two stocks, its 60-day z-score and correlation. */
object PairsFeature : Feature {
    override val id = "pairs"
    override val usage = "/pairs INFY TCS"
    override val help = "Statistical pairs trading model: price ratio, 60-day rolling z-score, correlation & mean-reversion signal"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\b(pairs?(?: trade| trading)?|spread z[- ]?score|ratio spread)\b"""))
    override val method = "Two years of daily quote-feed closes on the days both stocks traded. Ratio = first price ÷ second price (drawn rebased to 100). The band is its 60-day average ± 2 standard deviations; the z-score is how many of those deviations the ratio sits from that average. Correlation is Pearson's, of daily log returns over the whole window."
    override val visuals = listOf(
        Visual("overlay", "Price ratio of two stocks inside its 60-day band", Family.COMPARISON, "See whether one stock has run ahead of a close peer or fallen behind it", "Is the pair stretched from its recent normal",
            arg = "INFY TCS", keywords = listOf("pairs", "ratio", "spread", "relative value", "mean reversion")),
        Visual("oscillator", "Z-score of the price ratio over time", Family.COMPARISON, "Track how many standard deviations the ratio of two stocks sits from its 60-day average", "Is the gap extreme enough to look into",
            arg = "INFY TCS", keywords = listOf("z-score", "pairs trading", "statistical arbitrage", "divergence")),
        Visual("block:verdict", "Pair verdict: stretched or in balance", Family.COMPARISON, "Read the current z-score, the 60-day band and the pair's correlation", "Whether the two stocks are behaving like a pair at all", arg = "INFY TCS"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val (names, _) = TechCompareFeature.parse(arg)
        if (names.size < 2) return Card.error("Give two stocks for a pairs model — e.g. /pairs INFY TCS or /pairs HDFCBANK ICICIBANK.")
        val sA = TechFeed.resolve(names[0], f) ?: return Card.error("Could not recognise \"${names[0]}\".")
        val sB = TechFeed.resolve(names[1], f) ?: return Card.error("Could not recognise \"${names[1]}\".")
        if (sA.feed == sB.feed) return Card.error("Give two different stocks for a pair.")
        val (jA, jB) = coroutineScope {
            val a = async { TechFeed.chart(f, sA, "2y", "1d") }
            val b = async { TechFeed.chart(f, sB, "2y", "1d") }
            a.await() to b.await()
        }
        val bA = TechFeed.bars(jA) ?: return TechFeed.noData(sA, usage)
        val bB = TechFeed.bars(jB) ?: return TechFeed.noData(sB, usage)
        val mapA = bA.s.dates.zip(bA.s.close).toMap()
        val mapB = bB.s.dates.zip(bB.s.close).toMap()
        val cut = minOf(bA.asOf, bB.asOf).minusYears(2)
        val dates = bA.s.dates.filter { it in mapB && !it.isBefore(cut) }
        if (dates.size < 65) return Card.error("Need at least 65 overlapping trading sessions for ${sA.label} and ${sB.label}.")

        val pa = dates.map { mapA.getValue(it) }; val pb = dates.map { mapB.getValue(it) }
        val ratios = pa.indices.map { pa[it] / pb[it] }
        val corr = Quant.correlation(pa.zipWithNext { x, y -> ln(y / x) }, pb.zipWithNext { x, y -> ln(y / x) })
        val index = ratios.map { it / ratios.first() * 100 }
        val band = TechMath.bollinger(index, 60, 2.0)
        val zs = index.indices.map { i -> val m = band.mid[i]; val u = band.upper[i]; if (m == null || u == null) null else (index[i] - m) / ((u - m) / 2).coerceAtLeast(1e-9) }
        val win = ratios.takeLast(60)
        val mean60 = win.average()
        val std60 = sqrt(win.sumOf { (it - mean60) * (it - mean60) } / win.size).coerceAtLeast(1e-9)
        val curRatio = ratios.last()
        val z = (curRatio - mean60) / std60
        fun x2(v: Double) = String.format(Locale.US, "%.2f", v)
        fun x3(v: Double) = String.format(Locale.US, "%.3f", v)
        val zText = String.format(Locale.US, "%+.2f", z)
        val stretched = abs(z) >= 1.75
        val regime = when {
            z >= 1.75 -> "${sA.label} is stretched high against ${sB.label} (above +1.75σ)"
            z <= -1.75 -> "${sA.label} is stretched low against ${sB.label} (below −1.75σ)"
            abs(z) >= 1.0 -> "Moderate gap ($zText σ from the 60-day average)"
            else -> "Close to its 60-day average"
        }
        val pairLike = if (corr >= 0.65) "Strong pair" else if (corr >= 0.45) "Moderate" else "Weak pair"

        val keep = TechFeed.thin(dates.size, 130)
        val zFrom = zs.indexOfFirst { it != null }
        val zKeep = TechFeed.thin(dates.size - zFrom, 130).map { it + zFrom }
        val card = Card("${sA.label} ÷ ${sB.label} · pair over ${dates.size} sessions", if (stretched) "saffron" else "blue")
            .headline("z = $zText σ · r = ${x2(corr)}", regime, if (stretched) "warn" else "")
            .verdict(
                title = "Pair check",
                badge = "$zText σ",
                tone = if (stretched) "warn" else "blue",
                summary = "$regime. Daily returns correlate at r = ${x2(corr)} over two years: ${pairLike.lowercase()}.",
                items = listOf(
                    Card.VerdictItem("Ratio now", x3(curRatio), "blue"),
                    Card.VerdictItem("60-day average ± 1σ", "${x3(mean60)} ± ${x3(std60)}", "violet"),
                    Card.VerdictItem("Correlation (2Y)", "${x2(corr)} · $pairLike", if (corr >= 0.65) "up" else "warn"),
                    Card.VerdictItem("State", if (stretched) "Stretched" else "In balance", if (stretched) "warn" else "up"),
                )
            )
            .viz("overlay", 225, mapOf("t" to keep.map { dates[it].toString() }, "price" to keep.map { r2(index[it]) }, "name" to "${sA.label} ÷ ${sB.label}", "unit" to "", "yLabel" to "Ratio (first day = 100)", "xLabel" to "Date",
                "lines" to listOf(mapOf("name" to "60-day average", "color" to "saffron", "v" to r2(keep.map { band.mid[it] }))),
                "band" to mapOf("name" to "±2σ band", "upper" to r2(keep.map { band.upper[it] }), "lower" to r2(keep.map { band.lower[it] }))),
                "${sA.label} price ÷ ${sB.label} price, rebased to 100, with its 60-day average and a band two standard deviations either side. Outside the band the pair is unusually stretched.")
            .viz("oscillator", 190, mapOf("t" to zKeep.map { dates[it].toString() }, "line" to zKeep.map { zs[it]?.let { v -> r2(v) } }, "name" to "z-score (60-day)", "color" to "blue", "digits" to 1,
                "yLabel" to "Z-score", "xLabel" to "Date", "thresholds" to listOf(mapOf("value" to 2, "label" to "+2σ"), mapOf("value" to -2, "label" to "−2σ"))),
                "How many standard deviations the ratio sits from its 60-day average on each day. Beyond ±2 is rare; whether it snaps back depends on the pair staying related.")
            .table("Pair statistics", listOf("Measure", "Reading", "Meaning"), listOf(
                Card.TableRow(listOf("Price ratio", x3(curRatio), "${sA.label} ÷ ${sB.label}")),
                Card.TableRow(listOf("60-day average / σ", "${x3(mean60)} / ${x3(std60)}", "Recent normal")),
                Card.TableRow(listOf("z-score", "$zText σ", if (stretched) "Stretched" else "Normal range"), listOf("", if (stretched) "warn" else "blue", ""), highlight = true),
                Card.TableRow(listOf("Correlation (2Y)", x2(corr), pairLike), listOf("", if (corr >= 0.65) "up" else "warn", "")),
            ))
            .note("A statistical lens over ${dates.size} sessions. A change in either business can move the ratio for good, so a stretched reading is a prompt to look closer, not a signal. Educational only.")
            .sources(TechFeed.SOURCE)
            .pills("/deepcompare ${sA.label} ${sB.label}", "/compare ${sA.label} ${sB.label}", "/dcf ${sA.label}", "/ta ${sA.label}")
        return card.json("Pair ${sA.label}/${sB.label}: ratio ${x3(curRatio)} against a 60-day average of ${x3(mean60)}, z-score $zText σ; two-year correlation of daily returns ${x2(corr)}. $regime.")
    }
}

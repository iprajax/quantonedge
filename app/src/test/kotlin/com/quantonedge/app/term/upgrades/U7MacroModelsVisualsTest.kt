package com.quantonedge.app.term.upgrades

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.term.DcfModelFeature
import com.quantonedge.app.ai.term.DeepCompareFeature
import com.quantonedge.app.ai.term.FScoreFeature
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.MacroWealthDeskFeatures
import com.quantonedge.app.ai.term.MonteCarloFeature
import com.quantonedge.app.ai.term.PairsFeature
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.TechFeed
import com.quantonedge.app.ai.term.TechMath
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale

/** /yieldcurve … /pairs against recorded quote-feed, NSE quote and NSE delivery responses plus the shared real history. */
class U7MacroModelsVisualsTest {
    private val unit = "u7-macro-models"
    private val feedFiles = mapOf(
        "^IRX" to "irx", "^FVX" to "fvx", "^TNX" to "tnx", "^TYX" to "tyx", "BZ=F" to "brent", "USDINR=X" to "usdinr", "DX-Y.NYB" to "dxy",
        "^NSEI" to "nsei", "^GSPC" to "gspc", "GC=F" to "gold", "^VIX" to "vix", "BTC-USD" to "btc", "^IXIC" to "ixic", "^N225" to "n225",
        "SI=F" to "silver", "EEM" to "eem", "^NSEBANK" to "nsebank", "^CNXFMCG" to "cnxfmcg", "^CNXIT" to "cnxit", "INFY.NS" to "infy_2y", "TCS.NS" to "tcs_2y",
    )
    private val charts by lazy { feedFiles.mapValues { PackTesting.fixture(unit, "${it.value}.json") } }
    private fun quotePath(sym: String) = "NextApi/apiClient/GetQuoteApi?functionName=getSymbolData&marketType=N&series=EQ&symbol=$sym"
    private fun fetch(holdings: List<Stock.Holding> = emptyList()) = PackTesting.real(
        charts = charts,
        nse = mapOf(quotePath("INFY") to PackTesting.fixture(unit, "quote_infy.json"), quotePath("TCS") to PackTesting.fixture(unit, "quote_tcs.json")),
        pages = mapOf("sec_bhavdata_full_11122026" to PackTesting.fixture(unit, "deliv_11122026.csv")),
        holdings = holdings,
    )

    private fun macro(id: String): Feature = MacroWealthDeskFeatures.ALL.first { it.id == id }
    private fun run(f: Feature, arg: String, fetch: com.quantonedge.app.ai.term.Fetch = fetch()) = runBlocking { f.run(arg, fetch) }
    private fun card(json: String): JsonObject = TermTesting.card(json).getAsJsonObject("card")
    private fun headline(json: String) = card(json)["headline"].asString + " | " + card(json)["sub"].asString
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString
    private fun f2(v: Double) = String.format(Locale.US, "%.2f", v)
    private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)

    /** Last close of a recorded quote-feed response, read straight from its JSON arrays. */
    private fun lastClose(file: String): Double {
        val r = JsonParser.parseString(PackTesting.fixture(unit, "$file.json")).asJsonObject.getAsJsonObject("chart").getAsJsonArray("result")[0].asJsonObject
        val close = r.getAsJsonObject("indicators").getAsJsonArray("quote")[0].asJsonObject.getAsJsonArray("close")
        return close.last { !it.isJsonNull }.asDouble
    }
    private fun series(file: String) = TechFeed.bars(PackTesting.fixture(unit, "$file.json"))!!.s
    /** Closes of two recorded series on the days both have one. */
    private fun common(a: String, b: String): Pair<List<Double>, List<Double>> {
        val x = series(a); val y = series(b).let { s -> s.dates.zip(s.close).toMap() }
        val keep = x.dates.indices.filter { x.dates[it] in y }
        return keep.map { x.close[it] } to keep.map { y.getValue(x.dates[it]) }
    }
    private fun holdings(vararg qty: Pair<String, Double>): List<Stock.Holding> = qty.map { (sym, q) ->
        val p = PackTesting.panel; val ltp = p.adj[p.of(sym)!!].last { !it.isNaN() }.toDouble()
        Stock.Holding(sym, q, ltp, q * ltp, ltp)
    }

    @Test fun everyMacroAndCalculatorFeatureDrawsWhatItDeclares() {
        val withHoldings = fetch(holdings("INFY" to 400.0, "TCS" to 60.0, "HDFCBANK" to 300.0, "ITC" to 500.0, "RELIANCE" to 80.0))
        for (f in MacroWealthDeskFeatures.ALL.filter { it.visuals.isNotEmpty() }) PackTesting.assertVisuals(f, if (f.id in setOf("sectorcaps", "rebalplan")) withHoldings else fetch())
    }

    @Test fun modelFeaturesDrawWhatTheyDeclare() {
        for (f in listOf(DeepCompareFeature, DcfModelFeature, FScoreFeature, MonteCarloFeature, PairsFeature)) PackTesting.assertVisuals(f, fetch())
    }

    @Test fun yieldCurveReadsTheTenYearAndAllFourMaturities() {
        val json = run(macro("yieldcurve"), "")
        assertTrue(headline(json), headline(json).startsWith("US 10-year ${f2(lastClose("tnx"))}%"))
        val curve = TermTesting.viz(json, "curve").getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("points")
        assertEquals(4, curve.size())
        assertEquals(lastClose("tyx"), curve.last().asJsonArray[1].asDouble, 0.01)
    }

    @Test fun crudeAndDollarCardsMultiplyTheRecordedCloses() {
        val (brent, inr) = common("brent", "usdinr")
        val crude = run(macro("crudeinr"), "")
        assertTrue(headline(crude), headline(crude).contains("Brent $${f2(brent.last())} × ₹${f2(inr.last())}"))
        val (dxy, inr2) = common("dxy", "usdinr")
        val dollar = run(macro("dollarpulse"), "")
        assertTrue(headline(dollar), headline(dollar).startsWith("DXY ${f2(dxy.last())} · USD/INR ₹${f2(inr2.last())}"))
    }

    @Test fun riskOnScoresTheRealOneMonthMoves() {
        val json = run(macro("riskon"), "")
        val s = series("nsei")
        val nifty = (s.last / TechMath.closeAt(s.dates, s.close, s.dates.last().minusMonths(1), 10)!! - 1) * 100
        val items = TermTesting.viz(json, "divbars").getAsJsonArray("items").map { it.asJsonObject }
        assertEquals(5, items.size)
        assertEquals(TechMath.r2(nifty), items.first { it["label"].asString == "Nifty 50" }["value"].asDouble, 0.001)
    }

    @Test fun globalCorrelationCountsCommonSessions() {
        val json = run(macro("globalcorr"), "")
        val (n, sp) = common("nsei", "gspc")
        val r = Quant.correlation(n.zipWithNext { x, y -> y / x - 1 }, sp.zipWithNext { x, y -> y / x - 1 })
        val item = TermTesting.viz(json, "divbars").getAsJsonArray("items").map { it.asJsonObject }.first { it["label"].asString == "S&P 500" }
        assertEquals(TechMath.r2(r), item["value"].asDouble, 0.001)
        assertNotNull(TermTesting.viz(json, "oscillator"))
    }

    @Test fun ratioCardsPrintTheRecordedRatio() {
        val (g, s) = common("gold", "silver")
        val json = run(macro("goldsilver"), "")
        assertTrue(summary(json), summary(json).contains("The ratio is ${f2(g.last() / s.last())}"))
        val (bank, fmcg) = common("nsebank", "cnxfmcg")
        val cyc = run(macro("sectorcycles"), "")
        assertTrue(summary(cyc), summary(cyc).contains("The ratio is ${f2(bank.last() / fmcg.last())}"))
    }

    @Test fun calculatorsShowTheirArithmetic() {
        assertTrue(headline(run(macro("fire"), "100000")).startsWith("₹3.60 Cr at 30× today"))
        // ₹20 L salary: taxable 19.25 L in the new regime = 20k + 40k + 60k + 65k = 1,85,000, plus 4% cess
        assertTrue(headline(run(macro("regime80c"), "2000000")).contains("New regime tax ₹1,92,400"))
        assertTrue(headline(run(macro("glidepath"), "35")).startsWith("70% equity · 20% debt · 10% gold at 35"))
        assertTrue(headline(run(macro("xirr"), "500000 950000 4")).startsWith("+17.4% a year"))
        assertTrue(headline(run(macro("margincheck"), "2")).startsWith("A 50.0% fall wipes out your money"))
        assertTrue(headline(run(macro("debtladder"), "100000")).startsWith("₹12.0 L for 12 months"))
        val cash = run(macro("cashpark"), "1000000")
        assertTrue(headline(cash), headline(cash).startsWith("Arbitrage >1 yr keeps ₹60,900"))
        assertTrue(headline(run(macro("tergap"), "25000 15")).contains("Direct ₹1.26 Cr at 12.0%"))
    }

    @Test fun breakEvenMeasuresTheRealFallFromTheYearHigh() {
        val p = PackTesting.panel; val closes = p.adj[p.of("TATASTEEL")!!].filter { !it.isNaN() }.takeLast(250).map { it.toDouble() }
        val fall = (1 - closes.last() / closes.max()) * 100
        val json = run(macro("breakeven"), "TATASTEEL")
        if (fall > 0) assertTrue(headline(json), headline(json).startsWith("A ${f1(fall)}% fall needs"))
        assertNotNull(TermTesting.viz(json, "curve"))
    }

    @Test fun rupeeCostBuysTheRealNiftyOnTheFirstSessionOfEachMonth() {
        val hist = PackTesting.indexHistory.getValue("Nifty 50").filter { it.close > 0 }.sortedBy { it.date }
        val buys = hist.groupBy { YearMonth.from(it.date) }.toSortedMap().values.map { it.first() }.drop(1).takeLast(36)
        val units = buys.sumOf { 10_000 / it.close }
        val json = run(macro("rupeecost"), "10000")
        assertTrue(headline(json), headline(json).contains("Average cost ${com.quantonedge.app.ai.term.N.num(360_000 / units, 0)}"))
        assertEquals(buys.first().close, TermTesting.viz(json, "overlay").getAsJsonArray("price")[0].asDouble, 0.01)
    }

    @Test fun divLadderUsesNseDividendYields() {
        val dy = PackTesting.indexHistory.getValue("Nifty 50").last { (it.dy ?: 0.0) > 0 }.dy!!
        val json = run(macro("divladder"), "50000")
        assertTrue(headline(json), headline(json).contains("at Nifty 50's ${f2(dy)}%"))
    }

    @Test fun portfolioGuardrailsUseTheHoldingsOnThePhone() {
        val h = holdings("INFY" to 400.0, "TCS" to 60.0, "HDFCBANK" to 300.0, "ITC" to 500.0, "RELIANCE" to 80.0)
        val total = h.sumOf { it.current }; val top = h.maxBy { it.current }
        val caps = run(macro("sectorcaps"), "", fetch(h))
        assertTrue(headline(caps), headline(caps).contains("Largest ${top.name} ${f1(top.current * 100 / total)}%"))
        val rebal = run(macro("rebalplan"), "", fetch(h))
        val fresh = h.sumOf { top.current - it.current }
        assertEquals(fresh, TermTesting.viz(rebal, "bars").getAsJsonArray("items").sumOf { it.asJsonObject["value"].asDouble }, h.size.toDouble())
    }

    @Test fun modelsReadNseValuationAndDelivery() {
        val dc = run(DeepCompareFeature, "INFY TCS")
        val rows = TermTesting.blocks(dc).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { it.asJsonObject.getAsJsonArray("cells").map { c -> c.asString } }
        assertEquals(listOf("P/E", "16.2x", "18.6x"), rows.first { it[0] == "P/E" }.take(3))
        assertEquals(listOf("Delivery %", "70.7%", "45.3%"), rows.first { it[0] == "Delivery %" }.take(3))
        assertTrue(headline(run(DcfModelFeature, "INFY")).contains("P/E 16.2x"))
        val fs = run(FScoreFeature, "INFY")
        assertTrue(summary(fs), summary(fs).contains("70.7% delivered"))
        val pairs = run(PairsFeature, "INFY TCS")
        val (i, t) = common("infy_2y", "tcs_2y")
        assertTrue(summary(pairs), summary(pairs).contains("ratio ${String.format(Locale.US, "%.3f", i.last() / t.last())}"))
    }

    @Test fun monteCarloIsCalibratedOnRealNiftyHistory() {
        val hist = PackTesting.indexHistory.getValue("Nifty 50").filter { it.close > 0 }.sortedBy { it.date }
        val years = java.time.temporal.ChronoUnit.DAYS.between(hist.first().date, hist.last().date) / 365.25
        val growth = Quant.cagr(hist.first().close, hist.last().close, years)
        val json = run(MonteCarloFeature, "10 25000")
        assertTrue(summary(json), summary(json).contains("Nifty 50's own ${f1(growth)}% a year"))
        assertTrue(summary(json).contains("(₹30.0 L put in)"))
    }

    @Test fun networkCardsFailCleanlyWithoutData() {
        val dead = PackTesting.real()
        for (id in listOf("yieldcurve", "crudeinr", "dollarpulse", "riskon", "globalcorr", "goldsilver", "usindia", "itfx")) assertNotNull(id, TermTesting.error(run(macro(id), "", dead)))
        for (f in listOf(DeepCompareFeature to "INFY TCS", DcfModelFeature to "INFY", FScoreFeature to "INFY", PairsFeature to "INFY TCS")) assertNotNull(f.first.id, TermTesting.error(run(f.first, f.second, dead)))
        assertNotNull(TermTesting.error(run(macro("sectorcaps"), "", dead)))
        assertNotNull(TermTesting.error(run(macro("rebalplan"), "", dead)))
    }

    @Test fun fixturesAreRecentSessions() = assertTrue(series("tnx").dates.last() >= LocalDate.of(2026, 12, 10))
}

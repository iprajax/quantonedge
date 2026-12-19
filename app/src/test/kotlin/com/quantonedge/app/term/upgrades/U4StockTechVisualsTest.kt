package com.quantonedge.app.term.upgrades

import com.google.gson.JsonObject
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.ResultsFlowFeature
import com.quantonedge.app.ai.term.StockHistoryFeature
import com.quantonedge.app.ai.term.StockMindmapFeature
import com.quantonedge.app.ai.term.StockPeersFeature
import com.quantonedge.app.ai.term.StockQuoteFeature
import com.quantonedge.app.ai.term.StockScorecardFeature
import com.quantonedge.app.ai.term.StockShareholdingFeature
import com.quantonedge.app.ai.term.TechCompareFeature
import com.quantonedge.app.ai.term.TechDrawdownFeature
import com.quantonedge.app.ai.term.TechFeed
import com.quantonedge.app.ai.term.TechLevelsFeature
import com.quantonedge.app.ai.term.TechMacdFeature
import com.quantonedge.app.ai.term.TechMath
import com.quantonedge.app.ai.term.TechReturnsFeature
import com.quantonedge.app.ai.term.TechRsiFeature
import com.quantonedge.app.ai.term.TechSeasonalityFeature
import com.quantonedge.app.ai.term.TechTaFeature
import com.quantonedge.app.ai.term.TechVolatilityFeature
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import kotlin.math.sqrt

/** Every command of the stock and technical packs really draws what it declares, from recorded NSE and quote-feed responses. */
class U4StockTechVisualsTest {
    private fun fx(name: String) = PackTesting.fixture("u4-stock-tech", name)
    private fun term(name: String) = TermTesting.fixture(name)
    private val quoteApi = "NextApi/apiClient/GetQuoteApi?functionName="
    private val recorded = LocalDate.of(2026, 11, 17)      // the day the quote-feed chart fixtures were recorded

    private fun stock() = PackTesting.real(nse = mapOf(
        quoteApi + "getSymbolData" to fx("quote_infy.json"), quoteApi + "getMetaData" to fx("meta_infy.json"), quoteApi + "getHistoricalTradeData" to fx("history_infy.json"),
        "corporate-share-holdings-master" to fx("shp_infy.json"), "results-comparision" to fx("rescomp_infy.json"), "top-corp-info" to fx("topcorp_infy.json"),
        "heatmap-symbols" to fx("peers_it.json")))
    private fun charts(vararg c: Pair<String, String>) = PackTesting.real(charts = c.associate { it.first to term(it.second) }, today = recorded)
    private fun infyFiling() = PackTesting.real(nse = mapOf("top-corp-info" to term("flow_topcorp.json")), pages = mapOf("INTEGRATED_FILING" to term("flow_xbrl.xml")))
    private val daily get() = charts("INFY.NS" to "tech_infy_2y.json")
    private val weekly get() = charts("INFY.NS" to "tech_infy_5y_1wk.json", "^NSEI" to "tech_nsei_5y_1wk.json")
    private val monthly get() = charts("INFY.NS" to "tech_infy_10y_1mo.json")
    private val pair get() = charts("INFY.NS" to "tech_infy_2y.json", "TCS.NS" to "tech_tcs_6mo.json")

    private fun run(f: Feature, arg: String, fetch: Fetch) = runBlocking { f.run(arg, fetch) }
    private fun vizzes(json: String, type: String) = TermTesting.blocks(json).filter { it["type"].asString == "viz" && it["viz"].asString == type }.map { it.getAsJsonObject("data") }
    private fun items(d: JsonObject, key: String = "items") = d.getAsJsonArray(key).map { it.asJsonObject }
    private fun item(d: JsonObject, label: String, key: String = "items") = items(d, key).first { it["label"].asString == label }
    private fun doubles(d: JsonObject, key: String) = d.getAsJsonArray(key).map { it.asDouble }
    private fun closes(name: String) = TechFeed.bars(term(name))!!.s

    @Test fun everyCommandDrawsWhatItDeclares() {
        listOf(StockQuoteFeature, StockShareholdingFeature, StockMindmapFeature, StockPeersFeature, StockHistoryFeature).forEach { PackTesting.assertVisuals(it, stock()) }
        PackTesting.assertVisuals(StockScorecardFeature, charts("INFY.NS" to "stock_chart_infy.json"))
        PackTesting.assertVisuals(ResultsFlowFeature, infyFiling())
        listOf(TechTaFeature, TechLevelsFeature, TechRsiFeature, TechMacdFeature, TechVolatilityFeature).forEach { PackTesting.assertVisuals(it, daily) }
        listOf(TechDrawdownFeature, TechReturnsFeature).forEach { PackTesting.assertVisuals(it, weekly) }
        PackTesting.assertVisuals(TechSeasonalityFeature, monthly)
        PackTesting.assertVisuals(TechCompareFeature, pair)
    }

    @Test fun stockCardsCarryTheExchangeFigures() {
        // quote_infy.json: yearLow 980.4, yearHigh 1728, lastPrice 1204, dayLow 1201.8, dayHigh 1220
        val gauges = vizzes(run(StockQuoteFeature, "INFY", stock()), "gauge")
        assertEquals(listOf(980.4, 1728.0, 1204.0), listOf("min", "max", "value").map { gauges[0][it].asDouble })
        assertEquals(listOf(1201.8, 1220.0), listOf("min", "max").map { gauges[1][it].asDouble })

        // shp_infy.json, pr_and_prgrp: 13.9 for 30-SEP-2026, 13.82 for 30-JUN-2026, 14.38 for 31-MAR-2026
        val holding = run(StockShareholdingFeature, "INFY", stock())
        val changes = items(vizzes(holding, "netbars").single())
        assertEquals(8, changes.size); assertEquals("30 Sep 2026", changes[0]["label"].asString)
        assertEquals(0.08, changes[0]["value"].asDouble, 1e-9); assertEquals(-0.56, changes[1]["value"].asDouble, 1e-9)
        assertEquals("Promoters 13.82% → 13.90%", changes[0]["note"].asString)
        assertEquals(13.9, doubles(items(vizzes(holding, "stream").single(), "points").last(), "values")[0], 1e-9)

        val map = TermTesting.card(run(StockMindmapFeature, "INFY", stock()))["summary"].asString
        assertTrue(map, map.contains("last ₹1,204.00") && map.contains("promoters 13.90%"))

        // peers_it.json: COFORGE lastPrice 2269, pChange 1.52
        val peers = run(StockPeersFeature, "IT", stock())
        assertEquals(1.52, item(vizzes(peers, "percentbars").single(), "COFORGE")["value"].asDouble, 1e-9)
        assertEquals(2269.0, item(vizzes(peers, "treemap").single(), "COFORGE")["price"].asDouble, 1e-9)

        // history_infy.json, 11-Dec-2026: close 1204, vwap 1210.15, chTotTradedVal 21243866659.9, chTotalTrades 213358
        val history = run(StockHistoryFeature, "INFY", stock())
        assertEquals(1204.0, items(vizzes(history, "candles").single(), "points").last()["c"].asDouble, 1e-9)
        val panels = vizzes(history, "sparkgrid").single()
        assertEquals(listOf("Turnover ₹ Cr", "Trades ’000", "Avg trade ₹", "Close vs VWAP"), items(panels).map { it["label"].asString })
        assertEquals(2124.38666599, doubles(item(panels, "Turnover ₹ Cr"), "v").last(), 1e-6)
        assertEquals(213.358, doubles(item(panels, "Trades ’000"), "v").last(), 1e-9)
        assertEquals(21243866659.9 / 213358, doubles(item(panels, "Avg trade ₹"), "v").last(), 1e-6)
        assertEquals((1204 / 1210.15 - 1) * 100, doubles(item(panels, "Close vs VWAP"), "v").last(), 1e-9)
        assertEquals(21, doubles(item(panels, "Close vs VWAP"), "v").size)

        // stock_chart_infy.json: 248 daily closes, the first 1507.6
        val line = items(vizzes(run(StockScorecardFeature, "INFY", charts("INFY.NS" to "stock_chart_infy.json")), "history").single(), "points")
        assertEquals(248, line.size); assertEquals(1507.6, line[0]["c"].asDouble, 1e-9)
    }

    @Test fun flowOfACompanyFiling() {
        // flow_xbrl.xml: RevenueFromOperations 407190000000, ProfitLossForPeriod 78930000000; flow_topcorp.json, 30 Sep 2026: income 4242100 lakh, proLossAftTax 789300 lakh
        val json = run(ResultsFlowFeature, "INFY", infyFiling())
        val flow = vizzes(json, "sankey").single()
        assertEquals(40719.0, items(flow, "links").first { it["from"].asString == "sales" }["value"].asDouble, 1e-9)
        assertEquals(7893.0, items(flow, "links").first { it["to"].asString == "profit" }["value"].asDouble, 1e-9)
        val margins = items(vizzes(json, "netbars").single())
        assertEquals(5, margins.size); assertEquals("Q2 FY27", margins.first()["label"].asString)       // newest on top
        assertEquals(Math.round(789300.0 / 4242100 * 1000) / 10.0, margins.first()["value"].asDouble, 1e-9)
    }

    @Test fun flowOfABankUsesBankingWordsAndBalances() {
        // xbrl_hdfcbank.xml (quarter to 30 Sep 2026, rupees): InterestEarned 834266000000, OtherIncome 138310200000, InterestExpended 488074200000,
        // ProvisionsOtherThanTaxAndContingencies 35736200000, ProfitLossFromOrdinaryActivitiesBeforeTax 259098000000, TaxExpense 63998400000, ProfitLossForThePeriod 195099600000
        val bank = PackTesting.real(nse = mapOf("top-corp-info" to fx("topcorp_hdfcbank.json")), pages = mapOf("INTEGRATED_FILING" to fx("xbrl_hdfcbank.xml")))
        val json = run(ResultsFlowFeature, "HDFCBANK", bank); PackTesting.dump(json, "flow_HDFCBANK")
        val flow = vizzes(json, "sankey").single(); val nodes = items(flow, "nodes").map { it["label"].asString }; val links = items(flow, "links")
        // node names are short enough to print whole on a phone; the caption spells them out
        assertEquals(listOf("Interest", "Other inc.", "Income", "Int. paid", "Staff", "Provisions", "Other opex", "Pre-tax", "Tax", "Net profit"), nodes)
        val caption = TermTesting.blocks(json).first { it["type"].asString == "viz" && it["viz"].asString == "sankey" }["caption"].asString
        assertTrue(caption, caption.contains("income (interest earned, other income), where it went (interest paid, staff, provisions, other operating costs), tax and the profit left"))
        fun link(to: String) = links.first { it["to"].asString == to }["value"].asDouble
        assertEquals(83426.6, links.first { it["from"].asString == "sales" }["value"].asDouble, 1e-6); assertEquals(48807.42, link("Int. paid"), 1e-6)
        assertEquals(3573.62, link("Provisions"), 1e-6); assertEquals(25909.8, link("pbt"), 1e-6); assertEquals(6399.84, link("tax"), 1e-6); assertEquals(19509.96, link("profit"), 1e-6)
        // every rupee of income is accounted for, and pre-tax profit splits into tax and net profit
        assertEquals(83426.6 + 13831.02, links.filter { it["from"].asString == "income" }.sumOf { it["value"].asDouble }, 0.01)
        assertEquals(link("pbt"), link("tax") + link("profit"), 0.01)
        val summary = TermTesting.card(json)["summary"].asString
        assertTrue(summary, summary.startsWith("HDFCBANK Q2 FY27: total income ₹97,258 Cr, net profit ₹19,510 Cr (net margin 20.1%), tax ₹6,400 Cr"))
        assertTrue(summary, summary.endsWith("Standalone figures from the bank's XBRL filing with NSE."))
        assertFalse(json, json.contains("\"Sales\"") || json.contains("Depreciation") || json.contains("on sales of"))

        // the filing can't be fetched: only total income and profit after tax are known (topcorp_hdfcbank.json: income 9725762 lakh, proLossAftTax 1950996 lakh), so no tax line is drawn or stated
        val snapshot = run(ResultsFlowFeature, "HDFCBANK", PackTesting.real(nse = mapOf("top-corp-info" to fx("topcorp_hdfcbank.json"))))
        val plain = vizzes(snapshot, "sankey").single()
        assertEquals(listOf("Total income", "Costs, tax", "Net profit"), items(plain, "nodes").map { it["label"].asString })
        val split = items(plain, "links").map { it["value"].asDouble }
        assertEquals(2, split.size); assertEquals(97257.62 - 19509.96, split[0], 0.005); assertEquals(19509.96, split[1], 0.005)
        val words = TermTesting.card(snapshot)["summary"].asString
        assertTrue(words, words.startsWith("HDFCBANK Q2 FY27: total income ₹97,258 Cr, net profit ₹19,510 Cr (net margin 20.1%);") && !words.contains("tax ₹"))
    }

    @Test fun techCardsMatchTheRecordedCloses() {
        val s = closes("tech_infy_2y.json"); val last = s.close.last()
        assertEquals(1145.1, last, 1e-9)

        val gap = item(vizzes(run(TechTaFeature, "INFY", daily), "divbars").single(), "50-day average")
        assertEquals((last / s.close.takeLast(50).average() - 1) * 100, gap["value"].asDouble, 0.005)

        // 16 Nov 2026: high 1,159.90, low 1,138.20, close 1,145.10 → P = (H + L + C) ÷ 3; 52-week high 1,728
        val ladder = vizzes(run(TechLevelsFeature, "INFY", daily), "pivotladder").single()
        assertEquals((1159.9 + 1138.2 + 1145.1) / 3, item(ladder, "P", "rungs")["value"].asDouble, 0.005)
        assertEquals(1728.0, item(ladder, "52-week high", "edges")["value"].asDouble, 1e-9)
        assertEquals(items(ladder, "rungs").map { it["value"].asDouble }.sorted(), items(ladder, "rungs").map { it["value"].asDouble })

        val rsi = run(TechRsiFeature, "INFY", daily); val price = vizzes(rsi, "overlay").single()
        assertEquals(s.close.takeLast(126), doubles(price, "price")); assertEquals(vizzes(rsi, "oscillator").single()["t"], price["t"])

        // MACD is the 12-day EMA minus the 26-day EMA: the two lines on the price pane must differ by the MACD line
        val macd = run(TechMacdFeature, "INFY", daily); val ema = items(vizzes(macd, "overlay").single(), "lines")
        assertEquals(listOf("12-day EMA", "26-day EMA"), ema.map { it["name"].asString })
        assertEquals(doubles(vizzes(macd, "oscillator").single(), "line").last(), doubles(ema[0], "v").last() - doubles(ema[1], "v").last(), 0.011)

        // the cone's 10-day "now" = standard deviation of the last ten daily returns × √252
        val cone = vizzes(run(TechVolatilityFeature, "INFY", daily), "bandchart").single()
        val r = s.close.takeLast(11).zipWithNext { a, b -> b / a - 1 }; val mean = r.average()
        assertEquals(sqrt(r.sumOf { (it - mean) * (it - mean) } / (r.size - 1)) * sqrt(252.0) * 100, item(cone, "10-day")["mark"].asDouble, 0.005)
        assertEquals(listOf("10-day", "20-day", "30-day", "60-day", "120-day"), items(cone).map { it["label"].asString })
        items(cone).forEach { i -> val v = listOf("lo", "q1", "mid", "q3", "hi").map { i[it].asDouble }; assertEquals(v.sorted(), v); assertTrue(i["mark"].asDouble in v.first()..v.last()) }
    }

    @Test fun riskAndReturnCardsMatchTheRecordedCloses() {
        // tech_infy_5y_1wk.json: highest close 1,999.70 (week of 9 Dec 2024), lowest after it 1,000.20 (week of 21 Sep 2026); year-end closes 1,542.90 (2023) and 1,938.75 (2024)
        val fall = run(TechDrawdownFeature, "INFY", weekly)
        assertEquals((1000.2 / 1999.7 - 1) * 100, item(vizzes(fall, "netbars").single(), "2026")["value"].asDouble, 0.005)
        val episodes = TermTesting.blocks(fall).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { row -> row.asJsonObject.getAsJsonArray("cells").map { it.asString } }
        assertEquals(listOf("9 Dec 2024", "21 Sep 2026", "−50.0% · 651 days", "Not yet"), episodes[0]); assertEquals(5, episodes.size)

        val returns = run(TechReturnsFeature, "INFY", weekly)
        assertEquals((1938.75 / 1542.9 - 1) * 100, item(vizzes(returns, "divbars").single(), "2024")["value"].asDouble, 0.005)
        // tech_infy_5y_1wk.json: the week of 10 Nov 2025 closed at 1,502.80 and the last close is 1,145.10; the Nifty 50 went from 25,910.05 to 25,277.30
        val year = item(vizzes(returns, "netbars").single(), "1 year")
        assertEquals((1145.1 / 1502.8 - 1) * 100, year["value"].asDouble, 0.005); assertEquals("Nifty 50 −2.4%", year["note"].asString)

        // tech_infy_10y_1mo.json: January 2026 closed at 1,641.00 and February 2026 at 1,300.10, the worst February of the ten
        val feb = item(vizzes(run(TechSeasonalityFeature, "INFY", monthly), "bandchart").single(), "Feb")
        assertEquals((1300.1 / 1641.0 - 1) * 100, feb["mark"].asDouble, 0.005); assertEquals(feb["mark"].asDouble, feb["lo"].asDouble, 1e-9); assertEquals(10, feb["n"].asInt)

        // tech_tcs_6mo.json: TCS closed at 2,283.20 on 18 May 2026, the first day both symbols traded
        val tcs = closes("tech_tcs_6mo.json"); val end = tcs.dates.indexOf(LocalDate.of(2026, 11, 16))
        val dots = vizzes(run(TechCompareFeature, "INFY TCS 6m", pair), "scatter").single()
        assertEquals(2283.2, tcs.close[0], 1e-9); assertEquals((tcs.close[end] / 2283.2 - 1) * 100, item(dots, "TCS", "points")["y"].asDouble, 0.005)
        assertTrue(items(dots, "points").all { it["x"].asDouble > 0 && it["note"].asString.startsWith("Deepest fall −") })
    }

    @Test fun deadNetworkGivesAPlainErrorNotAChart() {
        val features = listOf(StockQuoteFeature, StockShareholdingFeature, StockMindmapFeature, StockScorecardFeature, StockPeersFeature, StockHistoryFeature, ResultsFlowFeature,
            TechTaFeature, TechLevelsFeature, TechRsiFeature, TechMacdFeature, TechVolatilityFeature, TechDrawdownFeature, TechReturnsFeature, TechSeasonalityFeature, TechCompareFeature)
        assertEquals(16, features.map { it.id }.distinct().size)
        for (f in features) for (arg in f.visuals.map { it.arg }.distinct() + "") {
            val json = run(f, arg, PackTesting.real())
            assertNotNull("/${f.id} '$arg' with no data must say so", TermTesting.error(json))
            assertNull("/${f.id} '$arg'", TermTesting.card(json)["card"])
        }
    }

    @Test fun percentilesAndDrawdownEpisodes() {
        assertEquals(2.5, TechMath.percentile(listOf(4.0, 1.0, 3.0, 2.0), 50.0), 1e-9); assertEquals(1.75, TechMath.percentile(listOf(4.0, 1.0, 3.0, 2.0), 25.0), 1e-9)
        assertEquals(4.0, TechMath.percentile(listOf(4.0, 1.0, 3.0, 2.0), 100.0), 1e-9); assertEquals(0.0, TechMath.percentile(emptyList(), 50.0), 1e-9)
        // 120 → 60 (−50%, never back) ranks ahead of 100 → 90 (−10%, back at the peak one session later)
        val e = TechMath.drawdownEpisodes(listOf(100.0, 90.0, 100.0, 120.0, 60.0, 90.0))
        assertEquals(2, e.size); assertEquals(-50.0, e[0].depth, 1e-9); assertEquals(-10.0, e[1].depth, 1e-9)
        assertNull(e[0].recovered); assertEquals(listOf(0, 1, 2), listOf(e[1].peak, e[1].trough, e[1].recovered))
        assertTrue(TechMath.drawdownEpisodes(listOf(1.0, 2.0, 3.0)).isEmpty())
        // on real closes the deepest episode is the one the headline reports
        val c = closes("tech_infy_5y_1wk.json").close; val worst = TechMath.worstDrawdown(c)!!; val top = TechMath.drawdownEpisodes(c).first()
        assertEquals(listOf(worst.peak, worst.trough, worst.recovered), listOf(top.peak, top.trough, top.recovered)); assertEquals(worst.depth, top.depth, 1e-9)
    }
}

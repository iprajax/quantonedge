package com.quantonedge.app.term.upgrades

import com.google.gson.JsonObject
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Positioning
import com.quantonedge.app.ai.data.Screener
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.data.Surveillance
import com.quantonedge.app.ai.term.AnomaliesFeature
import com.quantonedge.app.ai.term.BriefFeature
import com.quantonedge.app.ai.term.ConcallFeature
import com.quantonedge.app.ai.term.FindFeature
import com.quantonedge.app.ai.term.Folio
import com.quantonedge.app.ai.term.FolioCorrelationFeature
import com.quantonedge.app.ai.term.FolioIncomeFeature
import com.quantonedge.app.ai.term.FolioMapFeature
import com.quantonedge.app.ai.term.FolioPnlFlowFeature
import com.quantonedge.app.ai.term.FolioRebalanceFeature
import com.quantonedge.app.ai.term.FolioRiskFeature
import com.quantonedge.app.ai.term.FolioRiskReturnFeature
import com.quantonedge.app.ai.term.FolioStressFeature
import com.quantonedge.app.ai.term.FolioXrayFeature
import com.quantonedge.app.ai.term.HarvestFeature
import com.quantonedge.app.ai.term.HealthFeature
import com.quantonedge.app.ai.term.HealthScoreFeature
import com.quantonedge.app.ai.term.Knowledge
import com.quantonedge.app.ai.term.PositioningFeature
import com.quantonedge.app.ai.term.RedFlagsFeature
import com.quantonedge.app.ai.term.RegimeFeature
import com.quantonedge.app.ai.term.ScreenFeature
import com.quantonedge.app.ai.term.ScreensFeature
import com.quantonedge.app.ai.term.StrategiesFeature
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

/**
 * The u3 upgrades: every portfolio, advisor and pro command draws what it declares, from recorded real data.
 * Prices, dividends, surveillance lists, participant OI and filings are real responses; the holdings are made up
 * (round quantities and costs, last prices from the recorded quote replies), because a user's holdings cannot be recorded.
 */
class U3FolioAdvisorVisualsTest {
    private val unit = "u3-folio-advisor"
    private fun h(name: String, qty: Double, avg: Double, ltp: Double) = Stock.Holding(name, qty, avg, qty * avg, ltp)
    private val holdings = listOf(
        h("ITC", 400.0, 310.0, 295.1), h("INFY", 60.0, 1300.0, 1145.1), h("HDFCBANK", 150.0, 700.0, 816.5), h("RELIANCE", 50.0, 1250.0, 1344.8), h("TATASTEEL", 500.0, 150.0, 182.26))
    private val charts = holdings.associate { it.name to TermTesting.fixture("folio_chart_${it.name.lowercase()}.json") }
    private val nifty = TermTesting.fixture("folio_chart_nsei.json")
    // holdings are priced from the phone's NSE history (here: built from the same real closes); dividends from NSE's action list
    private fun folio() = PackTesting.real(charts = mapOf("^NSEI" to nifty), holdings = holdings, market = TermTesting.panelFrom(charts),
        nse = mapOf("corporates-corporateActions" to TermTesting.fixture("folio_actions.json")))
    private fun run(f: com.quantonedge.app.ai.term.Feature, arg: String, fetch: com.quantonedge.app.ai.term.Fetch) = runBlocking { f.run(arg, fetch) }
    private fun items(d: JsonObject, key: String = "items") = d.getAsJsonArray(key).map { it.asJsonObject }
    private fun block(json: String, type: String) = TermTesting.blocks(json).first { it["type"].asString == type }

    @Test fun portfolioCardsFromHoldingsOnly() {
        listOf(FolioXrayFeature, FolioPnlFlowFeature, FolioRebalanceFeature, FolioMapFeature).forEach { PackTesting.assertVisuals(it, folio()) }
        val x = run(FolioXrayFeature, "", folio())
        val rows = block(x, "table").getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
        assertEquals(listOf("HDFCBANK", "₹1.22 L", "26.2%", "+16.6%"), rows[0])          // 150 × 816.50 of ₹4,67,591; (816.5 / 700 − 1)
        assertEquals(5, rows.size)
    }

    @Test fun portfolioCardsWithRealPrices() {
        listOf(FolioRiskFeature, FolioCorrelationFeature, FolioRiskReturnFeature, FolioStressFeature, FolioIncomeFeature).forEach { PackTesting.assertVisuals(it, folio()) }
        val m = Folio.market(holdings, charts, nifty)!!
        // risk: every one of the 89 shared days is in exactly one bin, and the tail sits left of the actual 1-in-20 loss
        val hist = TermTesting.viz(run(FolioRiskFeature, "", folio()), "histogram")
        val bins = items(hist, "bins")
        assertEquals(m.days, bins.sumOf { it["count"].asInt })
        val oneIn20 = items(hist, "markers")[1]["x"].asDouble
        assertEquals(-1.36, oneIn20, 1e-9)
        assertTrue(bins.filter { it["tail"].asBoolean }.all { it["x1"].asDouble <= oneIn20 + 1e-9 })
        // stress: each holding's bar is value today × its own beta × 10%
        val bars = items(TermTesting.viz(run(FolioStressFeature, "", folio()), "divbars"))
        val rel = m.lines.first { it.pos.sym == "RELIANCE" }
        assertEquals(-50 * 1344.8 * m.beta(rel)!! / 10, bars.first { it["label"].asString == "RELIANCE" }["value"].asDouble, 0.01)
        assertEquals(m.lines.maxBy { it.pos.h.current * Math.abs(m.beta(it)!!) }.pos.sym, bars.first()["label"].asString)
        // income: ITC's two recorded dividends (₹6.50 on 4 Feb, ₹8 on 27 May 2026) × 400 shares
        val pts = items(TermTesting.viz(run(FolioIncomeFeature, "", folio()), "timeline"), "points").filter { it["label"].asString.startsWith("ITC") }
        assertEquals(listOf("2026-02-04" to 2600.0, "2026-05-27" to 3200.0), pts.map { it["t"].asString to it["value"].asDouble }.sortedBy { it.first })
        // no prices → an error, not an empty chart
        assertTrue(TermTesting.error(run(FolioRiskFeature, "", PackTesting.real(holdings = holdings, market = null)))!!.isNotBlank())
        assertTrue(TermTesting.error(run(FolioIncomeFeature, "", PackTesting.real(holdings = holdings)))!!.isNotBlank())
    }

    @Test fun briefAndRegimeDrawBreadthHistory() {
        PackTesting.assertVisuals(BriefFeature, PackTesting.real(holdings = holdings))
        PackTesting.assertVisuals(RegimeFeature, PackTesting.real())
        val p = PackTesting.panel; val r = Market.regime(p)
        val series = items(TermTesting.viz(run(RegimeFeature, "", PackTesting.real()), "multiline"), "series")
        assertEquals(Math.round(r.above50 * 10) / 10.0, series[0].getAsJsonArray("v").last().asDouble, 1e-9)
        assertEquals(Math.round(r.above200 * 10) / 10.0, series[1].getAsJsonArray("v").last().asDouble, 1e-9)
        assertEquals(190, series[0].getAsJsonArray("v").size())
        // the brief's sector bars are NSE's own 1-week index changes
        val sec = items(TermTesting.viz(run(BriefFeature, "", PackTesting.real()), "divbars"))
        val board = Sectors.board(PackTesting.sectorBook.series, PackTesting.sectorBook.meta).associateBy { it.sector.short }
        val first = sec.first()
        assertEquals(Math.round(board.getValue(first["label"].asString).changes[Sectors.Period.W1]!! * 1000) / 10.0, first["value"].asDouble, 1e-9)
        assertEquals(board.values.maxOf { it.changes[Sectors.Period.W1] ?: -9.0 }, board.getValue(first["label"].asString).changes[Sectors.Period.W1]!!, 1e-12)
    }

    @Test fun anomaliesStrategiesScreenHealthFind() {
        val p = PackTesting.panel
        listOf(AnomaliesFeature, StrategiesFeature, ScreenFeature, HealthFeature, FindFeature).forEach { PackTesting.assertVisuals(it, PackTesting.real()) }
        // anomalies: each dot's height is the stock's real move that day
        val a = Market.anomalies(p, p.days - 1, 15)
        val dots = items(TermTesting.viz(run(AnomaliesFeature, "", PackTesting.real()), "scatter"), "points")
        val d0 = dots.first { it["label"].asString == a.first().symbol }
        assertEquals(Math.round(a.first().move * 1000) / 10.0, d0["y"].asDouble, 1e-9)
        // strategies: one bar per backtested rule, each its excess over the market
        val tests = Market.backtestAll(p)
        val bars = items(TermTesting.viz(run(StrategiesFeature, "", PackTesting.real()), "divbars"))
        assertEquals(tests.size, bars.size)
        val best = tests.maxBy { it.second.rate - it.second.benchRate }
        assertEquals(best.first.name, bars.first()["label"].asString)
        assertEquals(Math.round((best.second.rate - best.second.benchRate) * 1000) / 10.0, bars.first()["value"].asDouble, 1e-9)
        // health: the overlay's last close and 52-week high are INFY's own
        val o = TermTesting.viz(run(HealthFeature, "INFY", PackTesting.real()), "overlay")
        val s = p.of("INFY")!!
        assertEquals(Math.round(p.adj[s][p.days - 1] * 100.0) / 100.0, o.getAsJsonArray("price").last().asDouble, 1e-6)
        assertEquals(Math.round((maxOf(0, p.days - 253) until p.days).maxOf { p.adj[s][it].toDouble() } * 100) / 100.0, items(o, "levels")[0]["value"].asDouble, 1e-6)
        // health over holdings: one bar per holding, its distance from the 200-day average
        val hj = run(HealthFeature, "", PackTesting.real(holdings = holdings)); PackTesting.dump(hj, "health_holdings")
        val hb = items(TermTesting.viz(hj, "divbars"))
        assertEquals(Math.round(Market.health(p, "INFY")!!.vs200!! * 1000) / 10.0, hb.first { it["label"].asString == "INFY" }["value"].asDouble, 1e-9)
        // find: every dot passes the checks
        val q = "above 200 day near 52 week high"
        val pts = items(TermTesting.viz(run(FindFeature, q, PackTesting.real()), "scatter"), "points")
        assertTrue(pts.size >= 2)
        pts.forEach { pt -> val fx = Screener.facts(p, p.of(pt["label"].asString)!!, p.days - 1)!!
            assertTrue(Screener.parse(q).all { it.test(fx) }); assertEquals(Math.round(fx.vs200!! * 1000) / 10.0, pt["x"].asDouble, 1e-9) }
    }

    @Test fun healthScoreAndHarvest() {
        val inPanel = listOf(h("INFY", 60.0, 1300.0, 1145.1), h("HDFCBANK", 150.0, 700.0, 816.5), h("TCS", 20.0, 3500.0, 3100.0), h("RELIANCE", 50.0, 1250.0, 1344.8))
        PackTesting.assertVisuals(HealthScoreFeature, PackTesting.real(holdings = inPanel))
        PackTesting.assertVisuals(HarvestFeature, PackTesting.real(holdings = inPanel))
        val j = run(HealthScoreFeature, "", PackTesting.real(holdings = inPanel))
        val axes = items(TermTesting.viz(j, "radar"), "axes")
        assertEquals(block(j, "gauge")["value"].asDouble, axes.map { it["score"].asDouble }.average(), 0.06)
        assertEquals("Diversification", axes[0]["label"].asString)
        val bars = items(TermTesting.viz(run(HarvestFeature, "80000", PackTesting.real(holdings = inPanel)), "divbars"))
        assertEquals(listOf("RELIANCE" to 4740.0, "HDFCBANK" to 17475.0, "INFY" to -9294.0, "TCS" to -8000.0).sortedByDescending { it.second }, bars.map { it["label"].asString to it["value"].asDouble })
    }

    @Test fun surveillanceAndPositioningFromRecordedNseFiles() {
        fun res(n: String) = File("src/test/resources/data/$n").readText()
        val lists = mapOf("reportASM" to res("nse_asm.json"), "reportGSM" to res("nse_gsm.json"), "reportESM" to res("nse_esm.json"))
        PackTesting.assertVisuals(RedFlagsFeature, PackTesting.real(nse = lists))
        val flags = Surveillance.parse(lists.getValue("reportASM"), lists.getValue("reportGSM"), lists.getValue("reportESM")).values.flatten()
        val stages = items(TermTesting.viz(run(RedFlagsFeature, "", PackTesting.real(nse = lists)), "netbars"))
        assertEquals(flags.size, stages.sumOf { it["value"].asInt })
        // GSM's stage field is a combination code; 67 rows of the recorded list are really GSM stage 0 (37 plain, 21 IBC, 9 with ASM/ESM)
        assertEquals(67, stages.first { it["label"].asString == "GSM · Stage 0" }["value"].asInt)
        assertTrue(TermTesting.error(run(RedFlagsFeature, "", PackTesting.real()))!!.isNotBlank())

        val days = listOf("11122026", "10122026", "09122026", "08122026", "07122026", "04122026")
        val pages = days.associate { "fao_participant_oi_$it" to PackTesting.fixture(unit, "fao_participant_oi_$it.csv") }
        PackTesting.assertVisuals(PositioningFeature, PackTesting.real(pages = pages))
        val j = run(PositioningFeature, "", PackTesting.real(pages = pages))
        val fii = Positioning.parse(pages.getValue("fao_participant_oi_11122026")).getValue("FII")
        val v = items(TermTesting.viz(j, "multiline"), "series").first { it["name"].asString == "FII" }.getAsJsonArray("v")
        assertEquals(days.size, v.size()); assertEquals(fii.longPct, v.last().asDouble, 1e-9)
        assertEquals("%.0f%%".format(fii.longPct), items(block(j, "kpis")).first { it["label"].asString.startsWith("FII") }["value"].asString)
        assertTrue(TermTesting.error(run(PositioningFeature, "", PackTesting.real()))!!.isNotBlank())
    }

    @Test fun concallTimelineFromRecordedFilings() {
        val nse = mapOf("corporate-announcements" to PackTesting.fixture(unit, "concall_infy.json"))
        PackTesting.assertVisuals(ConcallFeature, PackTesting.real(nse = nse))
        val d = TermTesting.viz(run(ConcallFeature, "INFY", PackTesting.real(nse = nse)), "timeline")
        val pts = items(d, "points")
        assertEquals("2026-10-28", pts.single { it["lane"].asString == "Transcript" }["t"].asString)
        assertEquals("2026-10-23", pts.single { it["lane"].asString == "Results" }["t"].asString)
        assertEquals(8, pts.count { it["lane"].asString == "Investor meet" })
        assertTrue(TermTesting.error(run(ConcallFeature, "INFY", PackTesting.real()))!!.isNotBlank())
    }

    @Test fun screensThemesFromTheShippedBank() {
        val kb = Knowledge.parse(File("../docs/knowledge/screens-v1.kb").readBytes())
        val f = TermTesting.Fake(knowledge = kb)
        PackTesting.assertVisuals(ScreensFeature, f)
        val bars = items(TermTesting.viz(run(ScreensFeature, "", f), "divbars"))
        assertEquals(kb.themes().first().first, bars.first()["label"].asString)
        assertEquals(kb.themes().first().second, bars.first()["value"].asInt)
    }

    @Test fun everyDeclaredVisualIsWellFormed() {
        val mine = listOf("xray", "pnlflow", "rebalance", "foliomap", "risk", "correlation", "riskreturn", "stress", "income", "brief", "regime", "anomalies", "strategies",
            "screen", "health", "redflags", "positioning", "find", "healthscore", "harvest", "concall", "screens")
        for (id in mine) {
            val f = Terminal.find(id); assertNotNull(id, f)
            assertTrue(id, f!!.visuals.isNotEmpty() && f.visuals.count { it.renderer.startsWith("block:") } <= 2)
            f.visuals.forEach { v -> assertTrue("$id ${v.name}", v.keywords.size in 3..8) }
        }
    }
}

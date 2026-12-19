package com.quantonedge.app.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.packs.IndexValKit
import com.quantonedge.app.ai.term.packs.IndexValPack
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class IndexValPackTest {
    private val u = "indexval"
    private val f = PackTesting.real(pages = mapOf("ind_nifty50list" to PackTesting.fixture(u, "ind_nifty50list.csv"), "ind_niftyitlist" to PackTesting.fixture(u, "ind_niftyitlist.csv")))
    private val empty = TermTesting.Fake(webOn = true)
    private fun feature(id: String): Feature = IndexValPack.features.first { it.id == id }
    private fun run(id: String, arg: String, fetch: com.quantonedge.app.ai.term.Fetch = f) = runBlocking { feature(id).run(arg, fetch) }
    private fun hist(name: String) = PackTesting.indexHistory.getValue(name)
    private fun rows(json: String, type: String, key: String) = TermTesting.viz(json, type).getAsJsonArray(key).map { it.asJsonObject }
    private fun assertOffline(id: String, arg: String) { val e = TermTesting.error(run(id, arg, empty)); assertNotNull("/$id with no history must be an error", e) }

    @Test fun everyFeatureDrawsWhatItDeclares() {
        for (feat in IndexValPack.features) PackTesting.assertVisuals(feat, f)
        assertEquals(listOf("indexpe", "indexval", "indexmap", "indexyield", "indexladder", "indexrange", "indexrisk", "constituents", "indexmix"), IndexValPack.features.map { it.id })
    }

    @Test fun namesResolveAndShorten() {
        val names = PackTesting.indexHistory.keys
        assertEquals("Nifty IT", IndexValKit.resolve("it", names))
        assertEquals("Nifty Bank", IndexValKit.resolve("NIFTY BANK", names))
        assertEquals("Nifty PSU Bank", IndexValKit.resolve("psu bank", names))
        assertEquals("Nifty Midcap 150", IndexValKit.resolve("midcap 150", names))
        assertEquals("Nifty Next 50", IndexValKit.resolve("next50", names))
        assertEquals("Nifty 50", IndexValKit.resolve("nifty", names))
        assertEquals("Nifty Financial Services", IndexValKit.resolve("fin services", names))
        assertEquals("100 LowVol 30", IndexValKit.short("Nifty100 Low Volatility 30")); assertEquals("Nifty 50", IndexValKit.short("Nifty 50"))
        assertEquals("Fin Svcs", IndexValKit.short("Nifty Financial Services"))
        assertEquals("broad", IndexValKit.group("NIFTY Midcap 100")); assertEquals("sector", IndexValKit.group("Nifty IT"))
        assertEquals("strategy", IndexValKit.group("Nifty200 Momentum 30")); assertEquals("thematic", IndexValKit.group("Nifty India Defence"))
    }

    @Test fun indexPeReadsNseNumbers() {
        val json = run("indexpe", "Nifty 50")
        val last = hist("Nifty 50").last()
        assertEquals(21.11, last.pe!!, 1e-9)
        val o = TermTesting.viz(json, "overlay")
        assertEquals(last.pe!!, o.getAsJsonArray("price").last().asDouble, 1e-9)
        assertEquals(740, o.getAsJsonArray("price").size())
        val pes = hist("Nifty 50").mapNotNull { it.pe }
        val pct = (pes.count { it < 21.11 } + pes.count { it == 21.11 } / 2.0) / pes.size * 100
        assertTrue(TermTesting.card(json)["card"].asJsonObject["headline"].asString, TermTesting.card(json)["card"].asJsonObject["headline"].asString == "P/E 21.1 · ${IndexValKit.ord(pct)} percentile")
        assertEquals(pes.size, rows(json, "histogram", "bins").sumOf { it["count"].asInt } + pes.sorted().let { s -> s.count { it < IndexValKit.quantile(s, .01) || it > IndexValKit.quantile(s, .99) } })
        // price = earnings × P/E: the three rebased lines agree on the last day
        val ml = TermTesting.viz(json, "multiline").getAsJsonArray("series").map { it.asJsonObject["v"].asJsonArray.last().asDouble }
        assertEquals(ml[0], ml[1] * ml[2] / 100, 1e-6)
        assertOffline("indexpe", "Nifty 50")
        assertTrue(TermTesting.error(run("indexpe", "Nifty Zzz"))!!.contains("No stored"))
    }

    @Test fun indexValRanksOwnPercentiles() {
        val json = run("indexval", "")
        for (r in rows(json, "dotrange", "rows")) assertEquals(hist(r["note"].asString.substringBefore(':')).last().pe!!, r["now"].asDouble, 1e-9)
        assertEquals(12, rows(json, "dotrange", "rows").size)
        val t = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { it.asJsonObject["cells"].asJsonArray.map { c -> c.asString } }
        assertEquals(16, t.size)                                    // 29 broad + sector indices with full history → top 8 and bottom 8
        val all = rows(json, "dotrange", "rows").map { it["pct"].asDouble }
        assertEquals(all.sortedDescending(), all)
        val grid = TermTesting.viz(json, "heatgrid")
        assertEquals(listOf("2Y ago", "1Y ago", "3M ago", "Now"), grid.getAsJsonArray("cols").map { it.asString })
        assertOffline("indexval", "")
    }

    @Test fun indexMapMatchesNseOneYearChange() {
        val json = run("indexmap", "")
        val p = rows(json, "quadrant", "points").first { it["label"].asString == "Nifty 50" }
        val h = hist("Nifty 50"); val then = h.last { !it.date.isAfter(LocalDate.of(2025, 12, 11)) }
        assertEquals((h.last().close / then.close - 1) * 100, p["x"].asDouble, 1e-9)
        // NSE's own allIndices feed (recorded) reports the same 1-year change for the NIFTY 50
        val nse = J.arr(PackTesting.fixture(u, "allIndices.json"), "data").first { it.s("index") == "NIFTY 50" }
        assertEquals(nse.d("perChange365d")!!, p["x"].asDouble, 0.01)
        assertEquals(nse.d("oneYearAgoVal")!!, then.close, 1e-9)
        val sc = rows(json, "scatter", "points").first { it["label"].asString == "Nifty 50" }
        assertEquals((1 + p["x"].asDouble / 100), (1 + sc["x"].asDouble / 100) * (1 + sc["y"].asDouble / 100), 1e-9)
        assertOffline("indexmap", "")
    }

    @Test fun indexYieldRanksPublishedYields() {
        val json = run("indexyield", "")
        val items = rows(json, "divbars", "items")
        assertEquals("IT", items.first()["label"].asString)
        assertEquals(hist("Nifty IT").last().dy!!, items.first()["value"].asDouble, 1e-9)
        assertEquals(3.36, items.first()["value"].asDouble, 1e-9)
        assertTrue(TermTesting.card(json)["summary"].asString.contains("Nifty 50 1.32%"))
        assertOffline("indexyield", "")
    }

    @Test fun indexLadderRanksReturns() {
        val json = run("indexladder", "1y")
        val r = rows(json, "rankdots", "rows")
        val ys = r.map { it["values"].asJsonArray[2].asDouble }
        assertEquals(ys.sortedDescending(), ys)
        val h = hist("Nifty Bank"); val then = h.last { !it.date.isAfter(LocalDate.of(2025, 12, 11)) }
        r.firstOrNull { it["label"].asString == "Bank" }?.let { assertEquals((h.last().close / then.close - 1) * 100, it["values"].asJsonArray[2].asDouble, 1e-9) }
        val sp = rows(json, "sparkgrid", "items")
        assertEquals(6, sp.size)
        assertEquals(r.first()["values"].asJsonArray[2].asDouble, sp.first()["change"].asDouble, 1e-9)
        assertOffline("indexladder", "")
    }

    @Test fun indexRangeShowsEveryMeasure() {
        val json = run("indexrange", "Nifty Bank")
        val r = rows(json, "dotrange", "rows").associateBy { it["label"].asString }
        assertEquals(14.27, r.getValue("P/E")["now"].asDouble, 1e-9)
        assertEquals(1.94, r.getValue("P/B")["now"].asDouble, 1e-9)
        assertEquals(0.97, r.getValue("Div yield")["now"].asDouble, 1e-9)
        assertEquals(100 / 14.27, r.getValue("Earn yield")["now"].asDouble, 1e-9)
        assertEquals(64552.9, r.getValue("Level")["now"].asDouble, 1e-9)
        assertOffline("indexrange", "Nifty Bank")
    }

    @Test fun indexRiskFromStoredCloses() {
        val json = run("indexrisk", "Nifty Bank")
        val closes = hist("Nifty Bank").map { it.close }
        var peak = 0.0; val worst = closes.minOf { peak = maxOf(peak, it); (it / peak - 1) * 100 }
        assertEquals(worst, TermTesting.viz(json, "underwater").getAsJsonArray("dd").minOf { it.asDouble }, 1e-9)
        val g = run("indexrisk", "")
        val bars = rows(g, "divbars", "items")
        val nifty = PackTesting.indexHistory.getValue("Nifty 50").map { it.close }
        peak = 0.0; val nWorst = nifty.minOf { peak = maxOf(peak, it); (it / peak - 1) * 100 }
        bars.firstOrNull { it["label"].asString == "Nifty 50" }?.let { assertEquals(nWorst, it["value"].asDouble, 1e-9) }
        assertOffline("indexrisk", "")
    }

    @Test fun constituentsFromTheOfficialList() {
        val json = run("constituents", "NIFTY 50")
        val csv = PackTesting.fixture(u, "ind_nifty50list.csv").lines().drop(1).filter { it.isNotBlank() }.map { it.split(',') }
        val p = PackTesting.panel; val d = p.days - 1
        fun cr(sym: String) = p.of(sym)?.let { i -> (d - 62..d).map { p.value[i][it] }.filter { !it.isNaN() }.takeIf { it.size >= 20 }?.average()?.div(1e7) }
        val priced = csv.filter { cr(it[2]) != null }
        val leaves = TermTesting.viz(json, "icicle").getAsJsonObject("root").getAsJsonArray("children").flatMap { it.asJsonObject.getAsJsonArray("children").map { c -> c.asJsonObject } }
        assertEquals(priced.size, leaves.size)
        val top = priced.maxBy { cr(it[2])!! }[2]
        val t = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").first().asJsonObject["cells"].asJsonArray.map { it.asString }
        assertEquals(top, t[0])
        val i = p.of(top)!!
        assertEquals(N.pct(Market.change(p, i, d, 21)!! * 100), t[3])
        assertTrue(TermTesting.card(json)["card"].asJsonObject["headline"].asString.startsWith("50 members in 15 industries"))
        assertTrue(TermTesting.error(run("constituents", "NIFTY 50", PackTesting.real()))!!.contains("did not load"))
        assertTrue(TermTesting.error(run("constituents", "Nifty Zzz"))!!.contains("No official member list"))
        val it = run("constituents", "Nifty IT")
        assertEquals(1, TermTesting.viz(it, "icicle").getAsJsonObject("root").getAsJsonArray("children").size())
    }

    @Test fun indexMixCountsIndustries() {
        val json = run("indexmix", "Nifty 50")
        val t = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { it.asJsonObject["cells"].asJsonArray.map { c -> c.asString } }
        assertEquals("12", t.first { it[0] == "Fin" }[1])           // 12 Financial Services members in NSE Indices' Nifty 50 list
        assertEquals(15, t.size)
        val g = rows(json, "groupbars", "items").first { it["label"].asString == "Fin" }
        assertEquals(24.0, g["values"].asJsonArray[0].asDouble, 1e-9)
        assertTrue(TermTesting.error(run("indexmix", "Nifty 50", PackTesting.real()))!!.contains("did not load"))
    }

}

package com.quantonedge.app.term.packs

import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.GlobalKit
import com.quantonedge.app.ai.term.GlobalWorldBank
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.packs.CrossAssetMacroPack
import com.quantonedge.app.term.PackTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class CrossAssetMacroPackTest {
    private val unit = "crossasset"
    private fun file(sym: String) = sym.replace("^", "").replace(Regex("[=.\\-]"), "_").lowercase()
    private fun charts(prefix: String, vararg syms: String) = syms.filter { File("src/test/resources/packs/$unit/${prefix}_${file(it)}.json").exists() }
        .associateWith { PackTesting.fixture(unit, "${prefix}_${file(it)}.json") }
    // five years of weekly closes for the assets the quilt and gold split use; the two-year commands read the same recordings
    private val fiveYears = charts("q", "^NSEI", "GC=F", "SI=F", "BZ=F", "USDINR=X", "^GSPC", "BTC-USD")
    private val weekly = fiveYears + charts("w", "^NSEI", "^GSPC", "^IXIC", "^FTSE", "^GDAXI", "^N225", "^HSI", "000001.SS", "^KS11", "GC=F", "SI=F", "HG=F", "PL=F", "BZ=F",
        "USDINR=X", "EURINR=X", "GBPINR=X", "JPYINR=X", "SGDINR=X", "AEDINR=X", "DX-Y.NYB", "^TNX", "^INDIAVIX", "^VIX", "BTC-USD").filterKeys { it !in fiveYears }
    private val wb: Map<String, String> = File("src/test/resources/packs/$unit").listFiles().orEmpty().filter { it.name.startsWith("wb_") }.associate { f ->
        val (c, ind) = f.name.removePrefix("wb_").removeSuffix(".json").split("_", limit = 2)
        "country/${c.uppercase()}/indicator/${ind.replace('_', '.')}?" to f.readText()
    }
    private fun f(id: String): Feature = CrossAssetMacroPack.features.first { it.id == id }
    private fun card(json: String) = JsonParser.parseString(json).asJsonObject
    private fun run(id: String, fetch: com.quantonedge.app.ai.term.Fetch, arg: String = "") = runBlocking { f(id).run(arg, fetch) }
    private fun last(json: String) = Series.parse(json)!!.last
    /** The close of the last weekly bar of [year] in a recorded reply (bars dated by the Monday their week starts). */
    private fun yearEnd(json: String, year: Int): Double { val s = Series.parse(json)!!
        val keyed = s.dates.indices.associateBy({ s.dates[it].plusDays(1).with(java.time.temporal.TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY)) }, { s.close[it] }).toSortedMap()
        return keyed.filterKeys { it.year == year }.values.last() }

    @Test fun pack_ids_are_the_reserved_ones() {
        val ids = CrossAssetMacroPack.features.map { it.id }
        val reserved = setOf("assetquilt", "crossasset", "assetcorr", "globalheat", "fxboard", "goldinr", "metals", "riskmeter", "macroboard", "indiaworld", "macroclock", "reserves", "tradebal")
        assertTrue(ids.toString(), ids.all { it in reserved } && ids.size == ids.toSet().size)
    }

    @Test fun assetquilt() {
        val fetch = PackTesting.real(charts = fiveYears)
        PackTesting.assertVisuals(f("assetquilt"), fetch)
        // Nifty 50's 2025 return from the last weekly closes of 2024 and 2025 in the recorded feed
        val n = fiveYears.getValue("^NSEI")
        val r2025 = Math.round((yearEnd(n, 2025) / yearEnd(n, 2024) - 1) * 1000) / 10.0
        val rows = card(run("assetquilt", fetch)).getAsJsonObject("card").getAsJsonArray("blocks").first { it.asJsonObject.get("viz")?.asString == "quilt" }
            .asJsonObject.getAsJsonObject("data").getAsJsonArray("rows")
        val y2025 = rows.first { it.asJsonObject.get("label").asString == "2025" }.asJsonObject.getAsJsonArray("values")[0].asDouble
        assertEquals(r2025, y2025, 0.001)
    }

    @Test fun crossasset() {
        val fetch = PackTesting.real(charts = weekly)
        PackTesting.assertVisuals(f("crossasset"), fetch)
        val nifty = Series.parse(weekly.getValue("^NSEI"))!!
        val keyed = nifty.dates.indices.associateBy({ nifty.dates[it].plusDays(1).with(java.time.temporal.TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY)) }, { nifty.close[it] }).toSortedMap()
        val v = keyed.values.toList().takeLast(53)
        assertTrue(card(run("crossasset", fetch)).get("summary").asString.contains("Nifty 50 ${N.pct((v.last() / v.first() - 1) * 100)}"))
    }

    @Test fun assetcorr() {
        val fetch = PackTesting.real(charts = weekly)
        PackTesting.assertVisuals(f("assetcorr"), fetch)
        val grid = card(run("assetcorr", fetch)).getAsJsonObject("card").getAsJsonArray("blocks").first { it.asJsonObject.get("viz")?.asString == "heatgrid" }
            .asJsonObject.getAsJsonObject("data").getAsJsonArray("cells")
        assertEquals(1.0, grid[0].asJsonArray[0].asDouble, 0.0)
        assertTrue(grid.all { r -> r.asJsonArray.all { it.isJsonNull || it.asDouble in -1.0..1.0 } })
    }

    @Test fun globalheat() {
        val fetch = PackTesting.real(charts = weekly)
        PackTesting.assertVisuals(f("globalheat"), fetch)
        assertTrue(run("globalheat", fetch).contains(GlobalKit.num(last(weekly.getValue("^N225")), 0)))
    }

    @Test fun fxboard() {
        val fetch = PackTesting.real(charts = weekly)
        PackTesting.assertVisuals(f("fxboard"), fetch)
        assertEquals(Math.round(last(weekly.getValue("USDINR=X")) * 100) / 100.0, card(run("fxboard", fetch)).get("usdinr").asDouble, 0.0)
    }

    @Test fun goldinr() {
        val fetch = PackTesting.real(charts = fiveYears)
        PackTesting.assertVisuals(f("goldinr"), fetch)
        val g = fiveYears.getValue("GC=F")
        assertTrue(run("goldinr", fetch).contains(N.pct((yearEnd(g, 2025) / yearEnd(g, 2024) - 1) * 100)))
    }

    @Test fun metals() {
        val fetch = PackTesting.real(charts = weekly)
        PackTesting.assertVisuals(f("metals"), fetch)
        assertTrue(card(run("metals", fetch)).get("summary").asString.contains("Silver ${GlobalKit.usd(last(weekly.getValue("SI=F")), 2)}"))
    }

    @Test fun riskmeter() {
        val fetch = PackTesting.real(charts = weekly)
        PackTesting.assertVisuals(f("riskmeter"), fetch)
        val c = card(run("riskmeter", fetch))
        assertTrue(c.get("summary").asString.contains("India VIX ${GlobalKit.num(last(weekly.getValue("^INDIAVIX")), 2)}"))
        assertTrue(c.get("risk_off").asInt in 0..c.get("gauges").asInt)
    }

    @Test fun indiaworld() {
        val fetch = PackTesting.real(pages = wb)
        PackTesting.assertVisuals(f("indiaworld"), fetch)
        val india = GlobalWorldBank.parse(wb.getValue("country/IN/indicator/NY.GDP.MKTP.KD.ZG?"))!!.points.last()
        assertTrue(card(run("indiaworld", fetch)).get("summary").asString.contains("India ${GlobalKit.level(india.second)}"))
    }

    @Test fun macroboard() {
        val fetch = PackTesting.real(pages = wb)
        PackTesting.assertVisuals(f("macroboard"), fetch)
        val cpi = GlobalWorldBank.parse(wb.getValue("country/IN/indicator/FP.CPI.TOTL.ZG?"))!!.points.last()
        assertTrue(card(run("macroboard", fetch)).get("summary").asString.contains("CPI inflation ${GlobalKit.num(cpi.second, 1)}% in ${cpi.first}"))
    }

    @Test fun macroclock() {
        val fetch = PackTesting.real(pages = wb)
        PackTesting.assertVisuals(f("macroclock"), fetch)
        val g = GlobalWorldBank.parse(wb.getValue("country/CN/indicator/NY.GDP.MKTP.KD.ZG?"))!!.points.last()
        assertTrue(run("macroclock", fetch, "china").contains("growth ${GlobalKit.level(g.second)}"))
        assertTrue(card(run("macroclock", fetch, "Atlantis")).has("error"))
    }

    @Test fun reserves() {
        val fetch = PackTesting.real(pages = wb)
        PackTesting.assertVisuals(f("reserves"), fetch)
        val r = GlobalWorldBank.parse(wb.getValue("country/IN/indicator/FI.RES.TOTL.CD?"))!!.points.last()
        assertTrue(card(run("reserves", fetch)).get("summary").asString.contains("$${GlobalKit.num(r.second / 1e9, 0)} bn at the end of ${r.first}"))
    }

    @Test fun tradebal() {
        val fetch = PackTesting.real(pages = wb)
        PackTesting.assertVisuals(f("tradebal"), fetch)
        val ca = GlobalWorldBank.parse(wb.getValue("country/IN/indicator/BN.CAB.XOKA.GD.ZS?"))!!.points.last()
        assertTrue(card(run("tradebal", fetch)).getAsJsonObject("card").get("headline").asString.startsWith(if (ca.second < 0) "−" else "+"))
    }

    @Test fun no_data_gives_an_error_card_not_an_exception() {
        val empty = PackTesting.real()
        for (feature in CrossAssetMacroPack.features) {
            val json = runBlocking { feature.run(feature.visuals.first().arg, empty) }
            assertNotNull("/${feature.id} should explain what is missing", card(json).get("error"))
        }
    }
}

package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.packs.SurveillancePack
import com.quantonedge.app.term.PackTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SurveillancePackTest {
    private val unit = "surveil"
    private fun fx(name: String) = PackTesting.fixture(unit, name)
    private fun feature(id: String): Feature = SurveillancePack.features.first { it.id == id }

    private val dated = File("src/test/resources/packs/$unit").listFiles()!!.map { it.name }
        .filter { it.startsWith("fo_secban_") || it.startsWith("shortselling_") || it.startsWith("eq_band_changes_") }

    private fun fetch() = PackTesting.real(
        nse = mapOf("reportASM" to fx("asm.json"), "reportGSM" to fx("gsm.json"), "reportESM" to fx("esm.json"),
            "circulars" to fx("circulars.json"), "corporate-announcements" to fx("announcements.json")),
        pages = dated.associate { it.removeSuffix(".csv") to fx(it) } + mapOf(
            "content/fo/fo_secban.csv" to fx("fo_secban.csv"),
            "C_VAR1_11122026_6" to fx("C_VAR1_11122026_6.DAT"),
            "sec_list_11122026" to fx("sec_list_11122026.csv"),
            "sid=4&ssid=38" to fx("sebi_consultation.html"),
            "sid=1&ssid=7" to fx("sebi_circulars.html"),
            "sid=2&ssid=9" to fx("sebi_orders.html"),
        ),
    )

    private fun card(id: String, arg: String = ""): JsonObject = runBlocking { JsonParser.parseString(feature(id).run(arg, fetch())).asJsonObject }
    private fun blocks(o: JsonObject) = o.getAsJsonObject("card").getAsJsonArray("blocks").map { it.asJsonObject }
    private fun viz(o: JsonObject, type: String) = blocks(o).first { it.get("viz")?.asString == type }.getAsJsonObject("data")
    private fun table(o: JsonObject) = blocks(o).first { it.get("type").asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun headline(o: JsonObject) = o.getAsJsonObject("card").get("headline").asString

    @Test fun packShape() {
        val ids = SurveillancePack.features.map { it.id }
        assertEquals(listOf("riskflags", "asmmap", "gsmlist", "survmix", "shorts", "varmargin", "bandchanges", "banstreak", "circmix", "regmap", "sebilanes", "penalties"), ids)
        SurveillancePack.features.forEach { f ->
            assertTrue(f.id, f.usage.startsWith("/${f.id}") && f.help.length in 12..110)
            assertTrue(f.id, f.visuals.count { it.renderer.startsWith("block:") } <= 2)
        }
    }

    @Test fun everyDeclaredVisualIsDrawn() { SurveillancePack.features.forEach { PackTesting.assertVisuals(it, fetch()) } }

    @Test fun noDataGivesErrorNotCrash() = runBlocking {
        SurveillancePack.features.forEach { f ->
            val out = JsonParser.parseString(f.run("", PackTesting.real())).asJsonObject
            assertTrue("/${f.id} should fail cleanly", out.has("error"))
        }
    }

    @Test fun riskflagsJoinsListsBanBandAndMargin() {
        // INFY is on no list, margin 15.79 in C_VAR1_11122026_6.DAT; SAIL is in fo_secban.csv for 14-DEC-2026
        val o = card("riskflags", "INFY SAIL")
        val rows = viz(o, "flagmatrix").getAsJsonArray("rows").map { it.asJsonObject }
        val infy = rows.first { it.get("label").asString == "INFY" }.getAsJsonArray("cells")
        assertEquals("16", infy[6].asJsonObject.get("t").asString)
        val sail = rows.first { it.get("label").asString == "SAIL" }.getAsJsonArray("cells")
        assertEquals("BAN", sail[4].asJsonObject.get("t").asString)
        assertEquals("1 of 2 stocks flagged", headline(o))
        // index members from the phone's sector store
        assertTrue(headline(card("riskflags", "NIFTY METAL")).endsWith("Nifty Metal stocks flagged"))
        assertTrue(runBlocking { feature("riskflags").run("NOSUCHSTOCK", fetch()) }.contains("\"error\""))
    }

    @Test fun asmTilesCountEveryStage() {
        val o = card("asmmap")
        val groups = viz(o, "tiles").getAsJsonArray("groups").map { it.asJsonObject }
        // asm.json: LTASM - IV (16) has 11 stocks, STASM - I (11) has 42; 170 rows, AAATECH and BNAGROCHEM listed twice → 168 stocks
        assertEquals(11, groups.first { it.get("label").asString == "LT-ASM stage IV" }.getAsJsonArray("items").size())
        assertEquals(42, groups.first { it.get("label").asString == "ST-ASM stage I" }.getAsJsonArray("items").size())
        assertEquals("168 stocks on ASM", headline(o))
    }

    @Test fun gsmReadsStageFromTheCode() {
        val o = card("gsmlist")
        // gsm.json: 68 stocks, 19 with code "IBC - Receipt & GSM 0 (62)" and 1 "GSM II & IBC - Receipt (64)"
        val reasons = viz(o, "donut").getAsJsonArray("items").map { it.asJsonObject }.associate { it.get("label").asString to it.get("value").asInt }
        assertEquals(20, reasons["Insolvency (IBC)"])
        assertEquals("68 stocks on GSM", headline(o))
    }

    @Test fun survmixCountsEachList() {
        val o = card("survmix")
        val root = viz(o, "sunburst").getAsJsonObject("root").getAsJsonArray("children").map { it.asJsonObject }
        val esm = root.first { it.get("name").asString == "ESM" }.getAsJsonArray("children").sumOf { it.asJsonObject.get("value").asInt }
        assertEquals(222, esm)   // esm.json: 223 rows, BALAXI listed twice
        assertEquals(5, root.first { it.get("name").asString == "F&O ban" }.getAsJsonArray("children")[0].asJsonObject.get("value").asInt)
    }

    @Test fun shortsValueSharesAtLastClose() {
        // shortselling_*.csv: HDFCBANK sold short on 6 of the 10 sessions, 120811 + 267 + 55 + 1 + 350 + 55 = 121539 shares
        val row = table(card("shorts", "HDFCBANK")).first { it[0] == "HDFCBANK" }
        assertEquals("6", row[1])
        assertEquals("121539", row[2].replace(",", ""))
        assertEquals(10, viz(card("shorts"), "stackcal").getAsJsonArray("days").size())
    }

    @Test fun varmarginReadsTheClearingFile() {
        val o = card("varmargin", "INFY")
        // C_VAR1_11122026_6.DAT: INFY,EQ,…,12.29,0.00,12.29,3.50,0.00,15.79
        assertEquals("INFY margin 15.8%", headline(o))
        assertEquals(listOf("INFY", "12.3%", "3.5%", "0%", "15.8%"), table(o).first())
    }

    @Test fun bandChangesCountNarrowedAndWidened() {
        val o = card("bandchanges")
        val days = viz(o, "stackcal").getAsJsonArray("days").map { it.asJsonObject }
        // eq_band_changes_11122026.csv: 9 revisions, 7 narrowed (e.g. EBIX 10 → 5) and 2 widened (HEGRAPHITE 5 → 20, WATRANA 5 → 20)
        val d11 = days.first { it.get("date").asString == "2026-12-11" }.getAsJsonArray("values").map { it.asInt }
        assertEquals(listOf(7, 2), d11)
        assertTrue(table(o).any { it[0] == "HEGRAPHITE" && it[2] == "5% → 20%" })
    }

    @Test fun banStreakCountsConsecutiveSessions() {
        val o = card("banstreak")
        // APLAPOLLO is in every file from 26-Nov to 14-Dec (13 sessions); KAYNES 7–11 Dec + 14 Dec and 18–20 Nov
        val rows = table(o)
        assertEquals(listOf("APLAPOLLO", "In ban", "13", "13 of 16"), rows.first { it[0] == "APLAPOLLO" })
        assertEquals("6", rows.first { it[0] == "KAYNES" }[2])
    }

    @Test fun circmixAndRegmapReadNseCirculars() {
        val c = card("circmix")
        assertEquals("326 circulars in 10 sessions", headline(c))
        val r = card("regmap")
        val rows = viz(r, "flagmatrix").getAsJsonArray("rows").map { it.asJsonObject.get("label").asString }
        assertTrue(rows.containsAll(listOf("ST-ASM", "ASM", "ESM", "GSM", "Pledge")))
        // circulars.json: one "Applicability of Short-Term Additional Surveillance Measure (ST-ASM)" circular on each of the 10 sessions
        val st = viz(r, "flagmatrix").getAsJsonArray("rows").map { it.asJsonObject }.first { it.get("label").asString == "ST-ASM" }
        assertEquals(10, st.getAsJsonArray("cells").sumOf { c -> if (c.isJsonNull) 0 else c.asJsonObject.get("t").asString.toInt() })
    }

    @Test fun sebiLanesParseAllThreeLists() {
        val o = card("sebilanes")
        val pts = viz(o, "timeline").getAsJsonArray("points").map { it.asJsonObject }
        assertTrue(pts.any { it.get("lane").asString == "Circulars" && it.get("t").asString == "2026-12-09" })
        assertTrue(pts.any { it.get("lane").asString == "Orders" && it.get("t").asString == "2026-12-11" })
        assertTrue(pts.any { it.get("lane").asString == "Consultation" && it.get("t").asString == "2026-12-10" })
    }

    @Test fun penaltiesClassifyRegulatoryFilings() {
        val o = card("penalties")
        // announcements.json: TVVISION filed "Corporate Insolvency Resolution Process" three times
        val tv = viz(o, "netbars").getAsJsonArray("items").map { it.asJsonObject }.first { it.get("label").asString == "TVVISION" }
        assertEquals(3, tv.get("value").asInt)
        assertTrue(table(card("penalties", "SRF")).isNotEmpty())
    }
}

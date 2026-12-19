package com.quantonedge.app.term.packs

import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.packs.OwnershipData
import com.quantonedge.app.ai.term.packs.OwnershipFiiShift
import com.quantonedge.app.ai.term.packs.OwnershipHoldMix
import com.quantonedge.app.ai.term.packs.OwnershipHoldTrend
import com.quantonedge.app.ai.term.packs.OwnershipHoldVs
import com.quantonedge.app.ai.term.packs.OwnershipInsiderLanes
import com.quantonedge.app.ai.term.packs.OwnershipInsiderMap
import com.quantonedge.app.ai.term.packs.OwnershipInsiderNet
import com.quantonedge.app.ai.term.packs.OwnershipPack
import com.quantonedge.app.ai.term.packs.OwnershipPitMix
import com.quantonedge.app.ai.term.packs.OwnershipPromoterBuys
import com.quantonedge.app.ai.term.packs.OwnershipPromoterShift
import com.quantonedge.app.ai.term.packs.OwnershipPublicFloat
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

class OwnershipPackTest {
    private fun fx(name: String) = PackTesting.fixture("ownership", name)

    /** Every recorded XBRL file, keyed by its file name (the URLs in the recorded lists end with it). */
    private val files: Map<String, String> by lazy {
        listOf("shp", "pit").flatMap { d -> File("src/test/resources/packs/ownership/$d").listFiles()!!.map { it.name to it.readText() } }.toMap()
    }

    private val fetch by lazy {
        PackTesting.real(
            nse = mapOf(
                "corporate-share-holdings-master?index=equities&symbol=INFY" to fx("shp_INFY.json"),
                "corporate-share-holdings-master?index=equities&symbol=TCS" to fx("shp_TCS.json"),
                "corporate-share-holdings-master?index=equities&symbol=HDFCBANK" to fx("shp_HDFCBANK.json"),
                "corporates-pit-gg?index=equities&from_date=" to fx("pit_week.json"),
                "corporates-pit-gg?index=equities&symbol=INFY" to fx("pit_INFY.json"),
                "corporate-sast-reg29?index=equities" to fx("sast.json"),
            ),
            pages = files,
        )
    }

    private fun run(f: Feature, arg: String) = runBlocking { f.run(arg, fetch) }
    private fun items(json: String, type: String, key: String = "items") = TermTesting.viz(json, type).getAsJsonArray(key).map { it.asJsonObject }
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString

    @Test fun everyCommandDrawsWhatItDeclares() {
        for (f in OwnershipPack.features) PackTesting.assertVisuals(f, fetch)
    }

    @Test fun nothingScriptedMeansAnErrorCardNotACrash() = runBlocking {
        val dead = PackTesting.real()
        for (f in OwnershipPack.features) {
            val arg = f.visuals.first().arg
            assertNotNull("/${f.id} $arg with no data", TermTesting.error(f.run(arg, dead)))
        }
        assertNotNull(TermTesting.error(OwnershipHoldVs.run("INFY", fetch)))
    }

    @Test fun bothShareholdingTaxonomiesParse() {
        // 2025 taxonomy files fractions: INFY Sep 2026, FII 0.2744 → 27.44%
        val now = OwnershipData.pattern(LocalDate.of(2026, 9, 30), files.getValue("SHP_1742200_20102026120732_WEB.xml"))!!
        assertEquals(13.9, now.promoter, 1e-9); assertEquals(27.44, now.fii, 1e-9); assertEquals(42.85, now.dii, 1e-9)
        assertEquals(22.96, now.pct(OwnershipData.Cat.MF), 1e-9); assertEquals(2948049.0, now.holders(OwnershipData.Cat.PUBLIC)!!, 0.0)
        assertEquals(100.0, now.parts().sumOf { it.second }, 0.05)
        // 2022 taxonomy files percentages and spells some members differently: INFY Mar 2025
        val old = OwnershipData.pattern(LocalDate.of(2025, 3, 31), files.getValue("SHP_198016_1418484_18042025024826_WEB.xml"))!!
        assertEquals(14.6, old.promoter, 1e-9); assertEquals(32.88, old.fii, 1e-9); assertEquals(20.45, old.pct(OwnershipData.Cat.MF), 1e-9)
        assertEquals(31.77, old.pct(OwnershipData.Cat.FPI1), 1e-9)
    }

    @Test fun holdTrendReadsFiveQuarters() {
        val json = run(OwnershipHoldTrend, "INFY")
        val pts = items(json, "areashare", "points")
        assertEquals(listOf("2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"), pts.map { it["t"].asString })
        assertEquals(27.44, pts.last().getAsJsonArray("values")[1].asDouble, 1e-9)
        val fii = items(json, "dumbbell").first { it["label"].asString == "Foreign inst." }
        assertEquals(30.07, fii["a"].asDouble, 1e-9); assertEquals(27.44, fii["b"].asDouble, 1e-9)
        assertTrue(summary(json), summary(json).startsWith("INFY ownership Sep 2025 → Sep 2026"))
    }

    @Test fun holdMixWithoutPromoters() {
        val json = run(OwnershipHoldMix, "HDFCBANK")
        val w = items(json, "waffle")
        assertEquals(39.4, w.first { it["label"].asString == "Foreign inst." }["value"].asDouble, 1e-9)
        assertEquals(0.0, w.first { it["label"].asString == "Promoters" }["value"].asDouble, 0.0)
        assertTrue(summary(json).startsWith("HDFCBANK shareholding as of Sep 2026: Promoters 0.00%, Foreign inst. 39.40%, Domestic inst. 43.63%"))
        assertTrue(TermTesting.error(run(OwnershipPromoterShift, "HDFCBANK"))!!.contains("no promoter group"))
    }

    @Test fun fiiShiftAndPublicFloat() {
        val json = run(OwnershipFiiShift, "INFY")
        val bars = items(json, "netbars")
        assertEquals(listOf("Dec '25", "Mar '26", "Jun '26", "Sep '26"), bars.map { it["label"].asString })
        assertEquals(0.35, bars.last()["value"].asDouble, 1e-9)              // FII 27.09% → 27.44%
        assertTrue(summary(json), summary(json).contains("mutual funds 22.73% → 22.96% (+0.23 pts)"))
        val float = run(OwnershipPublicFloat, "INFY")
        assertTrue(TermTesting.card(float)["card"].asJsonObject["headline"].asString, TermTesting.card(float)["card"].asJsonObject["headline"].asString == "Float 85.88% · 29.48 lakh holders")
        assertEquals(28.35, items(float, "donut").first { it["label"].asString == "Retail" }["value"].asDouble / 1e5, 0.01)
    }

    @Test fun promoterShiftUsesEveryFiling() {
        val json = run(OwnershipPromoterShift, "INFY")
        assertEquals("Promoters 13.90%", TermTesting.card(json)["card"].asJsonObject["headline"].asString)
        val bars = items(json, "netbars")
        assertEquals(0.08, bars.first()["value"].asDouble, 1e-9)             // 13.82% → 13.90%, newest first
        assertEquals(48, TermTesting.viz(json, "multiline").getAsJsonArray("t").size())
    }

    @Test fun holdVsComparesTwoCompanies() {
        val json = run(OwnershipHoldVs, "INFY TCS")
        val prom = items(json, "dumbbell").first { it["label"].asString == "Promoters" }
        assertEquals(13.9, prom["a"].asDouble, 1e-9); assertEquals(71.77, prom["b"].asDouble, 1e-9)
    }

    @Test fun marketInsiderTradesFromXbrl() {
        val map = run(OwnershipInsiderMap, "")
        val baj = items(map, "treemap").first { it["label"].asString == "BAJFINANCE" }
        assertEquals(7720.38, baj["value"].asDouble, 0.01); assertEquals(-100.0, baj["change"].asDouble, 1e-9)
        assertTrue(summary(map), summary(map).contains("28 companies, bought ₹51.21 Cr, sold ₹131.20 Cr"))
        assertTrue(summary(map), summary(map).contains("(36 readable)"))       // today's four filings are not on the archive yet
        val net = run(OwnershipInsiderNet, "")
        assertEquals(-77.2, items(net, "divbars").first { it["label"].asString == "BAJFINANCE" }["value"].asDouble, 1e-9)
        assertEquals(39.47, items(net, "divbars").first { it["label"].asString == "GOKEX" }["value"].asDouble, 0.01)
        val mix = run(OwnershipPitMix, "")
        assertTrue(summary(mix), summary(mix).contains(": 81 lines;"))
    }

    @Test fun oneCompanysInsiderLanes() {
        val json = run(OwnershipInsiderLanes, "INFY")
        val raja = items(json, "divbars").first { it["label"].asString.startsWith("Raja Madhusudan") }
        assertEquals(-3.81, raja["value"].asDouble, 1e-9)                    // market sale of ₹3,80,95,226 on 8 Dec
        assertTrue(TermTesting.viz(json, "timeline").getAsJsonArray("lanes").map { it.asString }.contains("Employees"))
    }

    @Test fun promoterBuysFromSast() {
        val json = run(OwnershipPromoterBuys, "")
        val top = items(json, "dumbbell").first()
        assertEquals("IIFLCAPS", top["label"].asString); assertEquals(41.28, top["a"].asDouble, 1e-9); assertEquals(53.09, top["b"].asDouble, 1e-9)
        assertEquals("28 promoter buys in 19 companies", TermTesting.card(json)["card"].asJsonObject["headline"].asString)
    }
}

package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.ai.term.packs.CompanyProfileData
import com.quantonedge.app.ai.term.packs.CompanyProfileIdentity
import com.quantonedge.app.ai.term.packs.CompanyProfilePack
import com.quantonedge.app.ai.term.packs.CompanyProfilePeers
import com.quantonedge.app.ai.term.packs.CompanyProfileStory
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class CompanyProfilePackTest {
    private fun fx(name: String) = PackTesting.fixture("company", name)
    private fun fetch() = PackTesting.real(
        nse = mapOf("NextApi/apiClient/GetQuoteApi?functionName=getSymbolData" to fx("quote_infy.json"), "corporate-announcements" to fx("ann_infy.json"),
            "top-corp-info" to fx("corp_infy.json")),
        charts = mapOf("INFY.NS" to fx("chart_infy.json")),
        pages = mapOf("EQUITY_L.csv" to fx("equity_l.csv")))
    private fun run(f: com.quantonedge.app.ai.term.Feature, arg: String = "INFY", fetch: com.quantonedge.app.ai.term.Fetch = fetch()) = runBlocking { f.run(arg, fetch) }
    private fun card(json: String) = JsonParser.parseString(json).asJsonObject
    private fun blocks(json: String) = card(json).getAsJsonObject("card").getAsJsonArray("blocks").map { it.asJsonObject }
    private fun viz(json: String, type: String): JsonObject = blocks(json).first { it["type"].asString == "viz" && it["viz"].asString == type }.getAsJsonObject("data")
    private fun table(json: String) = blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun headline(json: String) = card(json).getAsJsonObject("card")["headline"].asString
    private fun sub(json: String) = card(json).getAsJsonObject("card")["sub"].asString
    private fun isError(json: String) = card(json).has("error")
    private val all = CompanyProfilePack.features

    @Test fun packIsRegisteredWithItsReservedIds() {
        assertEquals(listOf("profile", "snapshot", "memberships", "storyline", "companyacts", "peersmap", "vintage", "corpdna"), all.map { it.id })
        all.forEach { assertEquals(it, Terminal.find(it.id)) }
    }

    @Test fun everyDeclaredVisualIsDrawnFromRecordedData() { all.forEach { PackTesting.assertVisuals(it, fetch()) } }

    @Test fun profileReadsNseIdentity() {
        val json = run(CompanyProfileIdentity.Profile)
        assertEquals("Infosys Limited", headline(json))
        val strip = viz(json, "idstrip")
        assertEquals(listOf("Information Technology", "Information Technology", "IT - Software", "Computers - Software & Consulting"), strip.getAsJsonArray("levels").map { it.asJsonObject["v"].asString })
        assertEquals("1995-02-08", strip["listed"].asString)
        val rows = table(json).associate { it[0] to it[1] }
        assertEquals("INE009A01021", rows["ISIN"])
        assertEquals("₹5.00", rows["Face value"])
        // 4,05,85,75,630 shares issued → 405.86 crore; free float = ffmc / market cap = 4,241,059,077,015 / 4,886,525,058,520
        assertEquals("405.86 Cr", rows["Shares issued"])
        assertTrue(rows["Free-float market cap"]!!.endsWith("86.8%"))
        assertTrue(sub(json).contains("Large cap · Nifty 100") && sub(json).contains("in 35 NSE indices") && sub(json).contains("listed 1995 (31.8 yrs)"))
    }

    @Test fun filingsAreSortedIntoActs() {
        val acts = CompanyProfileData.acts(fx("ann_infy.json"))
        assertEquals(177, acts.size)
        assertEquals("Takeover-code disclosure", acts.first { it.subject == "Disclosure under SEBI Takeover Regulations" }.label)
        assertEquals("Results", acts.first { it.gist.startsWith("Report of auditors on financial statements for the quarter and half year ended September 30, 2026") }.label)
        assertEquals("ESOP allotment", acts.first { it.gist == "Allotment of 283474 Shares" }.label)
        assertEquals("Board meeting", acts.first { it.gist.startsWith("Infosys to Announce Second Quarter Results") }.label)
        assertEquals("Partnership / JV", acts.first { it.gist.startsWith("Infosys and TITAN Group Enter Strategic Collaboration") }.label)
        assertEquals("Results", acts.first { it.subject == "Outcome of Board Meeting" && it.date == LocalDate.of(2026, 10, 23) }.label)
    }

    @Test fun snapshotPlacesThePriceInItsYear() {
        val json = run(CompanyProfileIdentity.Snapshot)
        assertEquals("₹1,204.00", headline(json))
        val g = viz(json, "gauge")
        assertEquals(980.4, g["min"].asDouble, 0.0); assertEquals(1728.0, g["max"].asDouble, 0.0)
        val p = PackTesting.panel; val s = p.of("INFY")!!; val d = p.days - 1
        val oneYear = viz(json, "groupbars").getAsJsonArray("items").map { it.asJsonObject }.first { it["label"].asString == "1Y" }
        assertEquals(CompanyProfileData.r1(Market.change(p, s, d, 252)!! * 100), oneYear.getAsJsonArray("values")[0].asDouble, 0.0)
        assertEquals(3, oneYear.getAsJsonArray("values").size())
    }

    @Test fun membershipsCountsNseIndexList() {
        val json = run(CompanyProfileIdentity.Memberships)
        assertEquals("In 35 NSE indices", headline(json))
        val rings = viz(json, "orbit").getAsJsonArray("rings").map { it.asJsonObject }
        assertEquals(35, rings.sumOf { it.getAsJsonArray("items").size() })
        assertEquals(listOf("Nifty 50", "Nifty 100", "Nifty 1000", "Nifty 200", "Nifty 500", "Nifty Total Market"), rings.first { it["name"].asString == "Broad" }.getAsJsonArray("items").map { it.asJsonObject["label"].asString })
        assertEquals("Sector", CompanyProfileIdentity.Memberships.family("NIFTY IT"))
        assertEquals("Strategy", CompanyProfileIdentity.Memberships.family("NIFTY100 QUALITY 30"))
        assertEquals("Size", CompanyProfileIdentity.Memberships.family("NIFTY LARGEMIDCAP 250"))
    }

    @Test fun storylineMeasuresTheMoveAroundEachFiling() {
        val json = run(CompanyProfileStory.Storyline)
        val series = Series.parse(fx("chart_infy.json"))!!
        val line = viz(json, "annotline")
        assertEquals(series.size, line.getAsJsonArray("v").size())
        // Q2 results were filed on 23 Oct 2026 after the close, so the move is 23 Oct close → next session's close
        val ev = line.getAsJsonArray("events").map { it.asJsonObject }.first { it["t"].asString == "2026-10-23" }
        val i = series.dates.indexOf(LocalDate.of(2026, 10, 23))
        assertEquals(Math.round((series.close[i + 1] / series.close[i] - 1) * 10000) / 100.0, ev["move"].asDouble, 0.0)
        assertTrue(ev["label"].asString.contains("Results"))
        assertTrue(line.getAsJsonArray("events").any { it.asJsonObject["label"].asString == "Ex-date" && it.asJsonObject["t"].asString == "2026-11-03" })
    }

    @Test fun companyActsCountsEveryFiling() {
        val json = run(CompanyProfileStory.Acts)
        assertEquals("177 filings", headline(json))
        val months = viz(json, "netbars").getAsJsonArray("items").map { it.asJsonObject["value"].asInt }.sum()
        val acts = CompanyProfileData.acts(fx("ann_infy.json")).filter { !it.routine }
        assertEquals(acts.size, months)
    }

    @Test fun peersmapRanksTheSectorIndex() {
        val json = run(CompanyProfilePeers.Peersmap)
        val p = PackTesting.panel; val d = p.days - 1
        val pts = viz(json, "quadrant").getAsJsonArray("points").map { it.asJsonObject }
        val withYear = PackTesting.sectorBook.members.getValue("Nifty IT").filter { p.of(it)?.let { s -> Market.change(p, s, d, 252) } != null }
        assertEquals(withYear.sorted(), pts.map { it["label"].asString }.sorted())
        val infy = pts.first { it["label"].asString == "INFY" }
        assertEquals(CompanyProfileData.r1(Market.change(p, p.of("INFY")!!, d, 252)!! * 100), infy["y"].asDouble, 0.0)
        assertEquals("violet", infy["color"].asString)
    }

    @Test fun vintageReadsListingDates() {
        val json = run(CompanyProfilePeers.Vintage)
        val rows = table(json).associateBy { it[0] }
        assertEquals("08 Feb 1995", rows["INFY"]!![1])
        assertEquals("25 Aug 2004", rows["TCS"]!![1])
        assertTrue(headline(json).startsWith("Listed 31.8 years ago"))
        assertEquals(CompanyProfilePeers.Vintage.listings(fx("equity_l.csv")).size, 211)
    }

    @Test fun corpdnaScoresMeasuredTraits() {
        val json = run(CompanyProfilePeers.Corpdna)
        val p = PackTesting.panel; val d = p.days - 1
        val axes = viz(json, "radar").getAsJsonArray("axes").map { it.asJsonObject }
        assertEquals(6, axes.size)
        val row = table(json).first { it[0] == "1Y return" }
        assertEquals(com.quantonedge.app.ai.term.N.pct(Market.change(p, p.of("INFY")!!, d, 252)!! * 100), row[1])
        assertEquals(listOf("Dec 2025", "Dec 2026"), viz(json, "groupbars").getAsJsonArray("series").map { it.asString })
    }

    @Test fun missingDataIsAnErrorNotACrash() {
        val dead = PackTesting.real()
        listOf(CompanyProfileIdentity.Profile, CompanyProfileIdentity.Snapshot, CompanyProfileIdentity.Memberships, CompanyProfileStory.Storyline, CompanyProfileStory.Acts, CompanyProfilePeers.Vintage)
            .forEach { assertTrue("/${it.id}", isError(run(it, "INFY", dead))) }
        val noPanel = TermTesting.Fake(webOn = true)
        listOf(CompanyProfilePeers.Peersmap, CompanyProfilePeers.Corpdna, CompanyProfilePeers.Vintage).forEach { assertTrue("/${it.id}", isError(run(it, "INFY", noPanel))) }
        all.forEach { assertTrue("/${it.id} blank", isError(run(it, " ", fetch()))) }
        assertTrue(isError(run(CompanyProfilePeers.Peersmap, "NOSUCHCO", fetch())))
    }
}

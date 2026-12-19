package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.data.EventActs.Act
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.packs.ActsWire
import com.quantonedge.app.ai.term.packs.ActsWireActs
import com.quantonedge.app.ai.term.packs.ActsWireCal
import com.quantonedge.app.ai.term.packs.ActsWireCapital
import com.quantonedge.app.ai.term.packs.ActsWireExits
import com.quantonedge.app.ai.term.packs.ActsWireFundRaise
import com.quantonedge.app.ai.term.packs.ActsWireLanes
import com.quantonedge.app.ai.term.packs.ActsWireMix
import com.quantonedge.app.ai.term.packs.ActsWireMna
import com.quantonedge.app.ai.term.packs.ActsWireOrders
import com.quantonedge.app.ai.term.packs.ActsWirePack
import com.quantonedge.app.ai.term.packs.ActsWireRatings
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every number asserted here is checked against the recorded NSE responses in src/test/resources/packs/actswire (see its README.txt). */
class ActsWirePackTest {
    private val ann = "corporate-announcements?index=equities"
    private fun fx(name: String) = PackTesting.fixture("actswire", name)
    private fun rows(name: String): List<JsonObject> = JsonParser.parseString(fx(name)).asJsonArray.map { it.asJsonObject }
    private fun subject(s: String) = "$ann&subject=${WebData.encode(s)}&"

    private fun fetch(watched: List<String> = emptyList(), cut: (String) -> String = { it }) = PackTesting.real(watched = watched, nse = linkedMapOf(
        subject("Acquisition") to fx("s_acquisition.json"), subject("Amalgamation/Merger") to fx("s_merger.json"), subject("Scheme of Arrangement") to fx("s_scheme.json"),
        subject("Sale or disposal") to fx("s_sale.json"), subject("Public Announcement-Open Offer") to fx("s_openoffer.json"),
        subject("Issue of Securities") to fx("s_issue.json"), subject("Qualified Institutional Placement") to fx("s_qip.json"), subject("Preferential issue") to fx("s_pref.json"),
        subject("Rights Issue") to fx("s_rights.json"), subject("Buyback") to fx("s_buyback.json"), subject("Dividend") to fx("s_dividend.json"),
        subject("Bagging/Receiving of orders/contracts") to fx("s_bagging.json"), subject("Awarding of order(s)/contract(s)") to fx("s_awarding.json"),
        "$ann&symbol=RELIANCE&from_date=12-12-2025&to_date=12-12-2026" to fx("sym_reliance.json"),
        "$ann&from_date=10-12-2026&to_date=12-12-2026" to fx("market_latest.json"),
        "$ann&from_date=07-12-2026&to_date=09-12-2026" to fx("market_prev.json"),
        "corporate-credit-rating?index=equities&from_date=12-11-2026&to_date=12-12-2026" to fx("rating.json"),
    ).mapValuesTo(linkedMapOf()) { cut(it.value) })

    private fun run(f: Feature, arg: String = "") = runBlocking { f.run(arg, fetch()) }
    private fun items(json: String, viz: String) = TermTesting.viz(json, viz).getAsJsonArray("items").map { it.asJsonObject }
    private fun value(json: String, viz: String, label: String) = items(json, viz).first { it["label"].asString == label }["value"].asDouble
    private fun spokes(json: String) = TermTesting.viz(json, "actwheel").getAsJsonArray("groups").flatMap { it.asJsonObject.getAsJsonArray("items").map { i -> i.asJsonObject } }
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString

    @Test fun everyCommandDrawsWhatItDeclares() {
        assertEquals(listOf("acts", "actsmix", "mna", "fundraise", "exits", "orderwins", "ratingacts", "actlanes", "actcal", "capitalacts"), ActsWirePack.features.map { it.id })
        for (f in ActsWirePack.features) PackTesting.assertVisuals(f, fetch())
    }

    @Test fun noDataIsAnErrorCardNotAnException() = runBlocking {
        for (f in ActsWirePack.features) assertNotNull("/${f.id}", TermTesting.error(f.run(f.visuals.first().arg, PackTesting.real())))
        assertTrue(TermTesting.error(ActsWireLanes.run("", fetch()))!!.startsWith("Which company?"))
        assertTrue(TermTesting.error(ActsWireCal.run("", fetch()))!!.startsWith("Which company?"))
        assertTrue(TermTesting.error(ActsWireActs.build(ActsWire.parse(fx("market_latest.json")), PackTesting.TODAY.minusDays(2), PackTesting.TODAY, Act.IPO))!!.contains("none is a filing about: IPO"))
    }

    @Test fun truncatedOrGarbledRepliesNeverThrow() = runBlocking {
        for (cut in listOf<(String) -> String>({ it.take(it.length / 2) }, { "<html>Access denied</html>" }, { "{\"data\":[{}]}" }))
            for (f in ActsWirePack.features) for (v in f.visuals) assertTrue("/${f.id}", f.run(v.arg, fetch(cut = cut)).isNotBlank())
    }

    @Test fun requestsCarryOnlyPublicIdentifiers() = runBlocking {
        val f = fetch(watched = listOf("ZZPRIVATE"))
        for (feature in ActsWirePack.features) feature.run(feature.visuals.first().arg, f)
        assertEquals(24, f.asked.size)
        assertTrue(f.asked.toString(), f.asked.all { it.startsWith("nse:$ann&") || it.startsWith("nse:corporate-credit-rating?index=equities&from_date=12-11-2026&to_date=12-12-2026") })
        assertFalse(f.asked.any { it.contains("ZZPRIVATE") })
        assertEquals(2, f.asked.count { it.contains("symbol=") }); assertTrue(f.asked.filter { it.contains("symbol=") }.all { it.contains("symbol=RELIANCE&from_date=12-12-2025&to_date=12-12-2026") })
    }

    @Test fun acts() {
        val latest = rows("market_latest.json")
        val json = run(ActsWireActs)
        // one resignation was filed twice (in words and as a wordless structured twin): it counts once
        assertEquals(2, latest.count { it["symbol"].asString == "TREL" })
        assertTrue(summary(json), summary(json).startsWith("NSE company filings 10 Dec – 12 Dec 26: ${latest.size - 1} announcements, 53 material"))
        assertEquals(53, spokes(json).sumOf { it["value"].asInt })
        assertEquals(latest.count { it["desc"].asString.startsWith("Credit Rating") }, spokes(json).first { it["label"].asString == "Rating" }["value"].asInt)
        assertEquals("53", TermTesting.viz(json, "actwheel")["centre"].asString)
        assertEquals(2.0, value(json, "netbars", "PATELENG"), 1e-9); assertEquals(2, latest.count { it["symbol"].asString == "PATELENG" })
        assertEquals("CHEMPLASTS", table(json).first()[0]); assertEquals("12-Dec-2026 12:34:42", latest.first { it["symbol"].asString == "CHEMPLASTS" }["an_dt"].asString)
        // "/acts exits" narrows to one act; a company's name opens its own year
        val exits = run(ActsWireActs, "exits")
        assertTrue(TermTesting.card(exits).getAsJsonObject("card")["headline"].asString, TermTesting.card(exits).getAsJsonObject("card")["headline"].asString.startsWith("10 Resignation / exit filings"))
        assertEquals(Act.ORDER_WIN, ActsWire.actOf("orders")); assertEquals(Act.QIP, ActsWire.actOf("QIP")); assertEquals(Act.BUYBACK, ActsWire.actOf("buyback")); assertNull(ActsWire.actOf("reliance"))
        assertEquals(run(ActsWireLanes, "RELIANCE"), run(ActsWireActs, "RELIANCE"))
    }

    @Test fun actsMix() {
        val json = run(ActsWireMix)
        val grid = TermTesting.viz(json, "heatgrid")
        assertEquals(listOf("Mon 7", "Tue 8", "Wed 9", "Thu 10", "Fri 11", "Sat 12"), grid.getAsJsonArray("cols").map { it.asString })
        assertEquals(listOf("Deals", "Capital", "Payouts", "People", "Business", "Numbers", "Legal"), grid.getAsJsonArray("rows").map { it.asString })
        val all = rows("market_latest.json").size + rows("market_prev.json").size - 1
        assertEquals(all, items(json, "groupbars").sumOf { i -> i.getAsJsonArray("values").sumOf { it.asInt } })
        assertEquals(92, grid.getAsJsonArray("cells").sumOf { r -> r.asJsonArray.sumOf { it.asInt } })
        assertEquals(grid["max"].asInt, grid.getAsJsonArray("cells").maxOf { r -> r.asJsonArray.maxOf { it.asInt } })
        assertTrue(summary(json), summary(json).contains("$all announcements, 92 material") && summary(json).contains("59 of 92 material filings (64%) arrived after the 15:30 close"))
        val verdict = TermTesting.blocks(json).first { it["type"].asString == "verdict" }
        assertEquals("64% after close", verdict["badge"].asString)
        // the three days of the newer response: 28 + 37 + 3 rows, less the twin, so Friday is the busiest
        assertTrue(verdict.getAsJsonArray("items").first().asJsonObject["detail"].asString, verdict.getAsJsonArray("items").first().asJsonObject["detail"].asString == "Fri 11 Dec · 36 filings")
        assertEquals(37, rows("market_latest.json").count { it["an_dt"].asString.startsWith("11-Dec-2026") })
    }

    @Test fun mna() {
        val json = run(ActsWireMna)
        val lanes = TermTesting.viz(json, "swimlane").getAsJsonArray("lanes").map { it.asJsonObject["label"].asString }
        assertEquals(listOf("Acquisition", "Merger/demerger", "Stake sale", "Open offer"), lanes)
        val dots = items(json, "swimlane")
        fun lane(name: String) = dots.count { it["lane"].asInt == lanes.indexOf(name) }
        assertEquals(rows("s_merger.json").size + rows("s_scheme.json").size, lane("Merger/demerger"))
        assertEquals(rows("s_sale.json").size, lane("Stake sale")); assertEquals(rows("s_openoffer.json").size, lane("Open offer"))
        // filings under "Acquisition" that only set up or fund a subsidiary are not deals
        assertEquals(27, lane("Acquisition")); assertEquals(42, rows("s_acquisition.json").size)
        assertEquals(4692.0, value(json, "netbars", "UPL"), 1e-9)
        assertTrue(rows("s_acquisition.json").first { it["symbol"].asString == "UPL" }["voiceSummary"].asString.contains("valued at approximately INR 4,692 crore"))
        assertEquals(133.5, value(json, "netbars", "TRIVENI"), 1e-9)
        assertTrue(rows("s_sale.json").first { it["symbol"].asString == "TRIVENI" }["voiceSummary"].asString.contains("The lump sum consideration is INR 133.50 crore"))
        // a turnover quoted in NSE's summary is not a deal size
        assertTrue(items(json, "netbars").none { it["label"].asString == "ASTRAMICRO" || it["label"].asString == "MIRZAINT" })
        assertTrue(summary(json), summary(json).startsWith("NSE deal filings 12 Nov – 12 Dec 26: 105 in all — Acquisition 27, Merger/demerger 55, Stake sale 15, Open offer 8."))
    }

    @Test fun fundRaise() {
        val json = run(ActsWireFundRaise)
        assertEquals(4000.0, value(json, "netbars", "CGCL"), 1e-9)
        assertTrue(rows("s_issue.json").first { it["symbol"].asString == "CGCL" }["attchmntText"].asString.contains("raising of funds up to Rs. 4,000 Crore"))
        assertEquals(rows("s_qip.json").size.toDouble(), value(json, "donut", "QIP placement"), 1e-9)
        assertEquals(rows("s_rights.json").size.toDouble(), value(json, "donut", "Rights issue"), 1e-9)
        assertEquals(33, TermTesting.viz(json, "donut")["centre"].asInt); assertEquals(33.0, items(json, "donut").sumOf { it["value"].asDouble }, 1e-9)
        // an allotment to a staff stock-option trust is filed under "Issue of Securities" but is not a fund raise
        assertEquals(34, listOf("s_issue.json", "s_qip.json", "s_pref.json", "s_rights.json").sumOf { rows(it).size })
        assertTrue(table(json).none { it[0] == "JSL" }); assertTrue(rows("s_issue.json").any { it["symbol"].asString == "JSL" })
    }

    @Test fun exits() {
        val latest = rows("market_latest.json")
        val json = run(ActsWireExits)
        val left = listOf("Resignation", "Cessation", "Demise", "Resignation of Director/KMP/SMP")
        assertEquals(latest.count { it["desc"].asString in left } - 1, TermTesting.viz(json, "donut")["centre"].asInt)      // TREL's twin counted once
        assertEquals(10.0, items(json, "donut").sumOf { it["value"].asDouble }, 1e-9)
        assertEquals(2.0, value(json, "donut", "MD / CEO"), 1e-9)
        assertEquals(listOf("FISCHER", "TREL"), table(json).take(2).map { it[0] })
        assertTrue(latest.first { it["symbol"].asString == "FISCHER" }["attchmntText"].asString.contains("Demise of  Mr Ravindran Govindan, Chairman & Managing Director"))
        val dots = items(json, "swimlane")
        assertEquals(16, dots.size); assertEquals(10, dots.count { it["tone"].asString == "down" }); assertEquals(1, dots.count { it["label"].asString == "TREL" })
        assertEquals("2026-12-12T11:19", dots.first { it["label"].asString == "FISCHER" }["date"].asString)
        assertTrue(latest.first { it["symbol"].asString == "FISCHER" }["an_dt"].asString.startsWith("12-Dec-2026 11:19:"))
    }

    @Test fun orderWins() {
        val json = run(ActsWireOrders)
        val bars = items(json, "netbars")
        assertEquals("COALINDIA", bars.first()["label"].asString); assertEquals(8000.0, bars.first()["value"].asDouble, 1e-9)
        assertTrue(rows("s_bagging.json").first { it["symbol"].asString == "COALINDIA" }["voiceSummary"].asString.contains("The estimated project cost is Rs 8000 Crore"))
        assertEquals(650.0, value(json, "netbars", "HAL"), 1e-9)
        // Patel Engineering filed the same ₹4,534 Cr packages twice: one bar
        assertEquals(1, bars.count { it["label"].asString == "PATELENG" }); assertEquals(4534.0, value(json, "netbars", "PATELENG"), 1e-9)
        val days = TermTesting.viz(json, "calheat").getAsJsonArray("days").map { it.asJsonObject }
        val all = rows("s_bagging.json") + rows("s_awarding.json")
        assertEquals(all.count { it["an_dt"].asString.startsWith("03-Dec-2026") }, days.first { it["date"].asString == "2026-12-03" }["value"].asInt)
        // SEPC's "order" filing is a termination letter: every other row is an order win
        assertEquals(all.size - 1, days.sumOf { it["value"].asInt })
        assertTrue(summary(json), summary(json).startsWith("NSE order-win filings 12 Nov – 12 Dec 26: 69, of which 25 state a value. Largest stated: COALINDIA ₹8,000 Cr, PATELENG ₹4,534 Cr"))
    }

    @Test fun ratingActs() {
        val rated = rows("rating.json")
        val json = run(ActsWireRatings)
        fun s(o: JsonObject, k: String) = o.get(k)?.takeIf { !it.isJsonNull }?.asString.orEmpty()
        assertEquals(rated.map { o -> listOf("CompanyName", "NameOfCRAgency", "RatingAction", "SpecifyOthRatingActn", "CreditRating", "Outlook").map { s(o, it).lowercase() } + s(o, "BroadcastDateTime").take(11) }.distinct().size,
            TermTesting.viz(json, "donut")["centre"].asInt)
        assertEquals(rated.filter { s(it, "RatingAction") == "Upgrade" }.map { s(it, "CompanyName") + s(it, "NameOfCRAgency") }.distinct().size.toDouble(), value(json, "donut", "Upgraded"), 1e-9)
        assertEquals(64.0, items(json, "netbars").sumOf { it["value"].asDouble }, 1e-9)
        assertEquals(24.0, value(json, "netbars", "AAA"), 1e-9)
        assertEquals("AAA", ActsWireRatings.band("IND AAA")); assertEquals("AA", ActsWireRatings.band("CARE AA+n(Double A Plus)")); assertEquals("A", ActsWireRatings.band("ICRAA-"))
        assertEquals("Short-term", ActsWireRatings.band("[ICRA]A1+")); assertEquals("BBB", ActsWireRatings.band("IVR BBB+")); assertEquals("No grade", ActsWireRatings.band("WD"))
        // Indian Overseas Bank, ICRA, 17 Nov 2026: AA → AA+ — shown under its NSE symbol
        assertEquals(listOf("Upgraded", "Upgraded", "Upgraded", "New rating"), table(json).take(4).map { it[3] })
        assertTrue(table(json).toString(), table(json).any { it == listOf("IOB", "ICRA", "AA → AA+", "Upgraded") })
        assertTrue(rated.any { s(it, "CompanyName") == "Indian Overseas Bank" && s(it, "CreditRatingEarlier") == "AA" && s(it, "CreditRating") == "AA+" && s(it, "RatingAction") == "Upgrade" })
    }

    @Test fun actLanesAndCalendar() {
        val filed = rows("sym_reliance.json")
        val lanes = run(ActsWireLanes, "RELIANCE")
        assertEquals(filed.count { it["desc"].asString == "Credit Rating" }, spokes(lanes).first { it["label"].asString == "Rating" }["value"].asInt)
        assertEquals(59, items(lanes, "swimlane").size); assertEquals(59, spokes(lanes).sumOf { it["value"].asInt })
        assertTrue(summary(lanes), summary(lanes).startsWith("RELIANCE on NSE, 12 Dec 25 – 12 Dec 26: ${filed.size} filings, 59 material."))
        assertEquals("11 Dec 26", table(lanes).first()[0]); assertTrue(filed.first()["an_dt"].asString.startsWith("11-Dec-2026"))
        assertEquals(false, TermTesting.viz(lanes, "swimlane")["tickers"].asBoolean)

        val cal = run(ActsWireCal, "RELIANCE")
        val days = TermTesting.viz(cal, "calheat").getAsJsonArray("days").map { it.asJsonObject }
        assertEquals(59, days.sumOf { it["value"].asInt }); assertEquals(44, days.size)
        // 24 Apr 2026: five filings, one of them routine
        assertEquals(4, days.first { it["date"].asString == "2026-04-24" }["value"].asInt); assertEquals(5, filed.count { it["an_dt"].asString.startsWith("24-Apr-2026") })
        val grid = TermTesting.viz(cal, "heatgrid")
        assertEquals(13, grid.getAsJsonArray("rows").size()); assertEquals("Dec 25", grid.getAsJsonArray("rows").first().asString); assertEquals("Dec 26", grid.getAsJsonArray("rows").last().asString)
        assertEquals(59, grid.getAsJsonArray("cells").sumOf { r -> r.asJsonArray.sumOf { it.asInt } })
        assertEquals(listOf("24 Apr 26", "4 filings — Results, Dividend ×2, Partnership"), table(cal).first())
    }

    @Test fun capitalActs() {
        val json = run(ActsWireCapital)
        assertEquals(rows("s_buyback.json").size.toDouble(), value(json, "divbars", "Buyback"), 1e-9)
        assertEquals(rows("s_dividend.json").size.toDouble(), value(json, "divbars", "Dividend"), 1e-9)
        assertEquals("up", items(json, "divbars").first { it["label"].asString == "Buyback" }["tone"].asString)
        assertEquals("flat", items(json, "divbars").first { it["label"].asString == "Rights" }["tone"].asString)
        val weeks = items(json, "groupbars")
        assertEquals(listOf("9 Nov", "16 Nov", "23 Nov", "30 Nov", "7 Dec"), weeks.map { it["label"].asString })
        assertEquals(33, weeks.sumOf { it.getAsJsonArray("values")[0].asInt }); assertEquals(32, weeks.sumOf { it.getAsJsonArray("values")[1].asInt })
        assertTrue(summary(json), summary(json).startsWith("NSE capital filings 12 Nov – 12 Dec 26: 33 about raising capital, 32 about returning it."))
        assertEquals("NIITMTS", table(json).first()[0]); assertTrue(table(json).first()[1], table(json).first()[1].startsWith("11 Dec · Buyback · ₹181.5 Cr — "))
    }
}

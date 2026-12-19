package com.quantonedge.app.term.packs

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.GmpData
import com.quantonedge.app.ai.term.packs.PrimaryIssues
import com.quantonedge.app.ai.term.packs.PrimaryMarketPack
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

/** Every figure asserted here can be read off a recorded response in src/test/resources/packs/primary (see its README.txt). */
class PrimaryMarketPackTest {
    private fun fx(name: String) = PackTesting.fixture("primary", name)
    private fun feature(id: String) = PrimaryMarketPack.features.first { it.id == id }

    /** NSE serves `public-past-issues` as one array; the recording is stored as one file per year of opening. */
    private val past: String by lazy { JsonArray().also { all -> (2022..2026).forEach { all.addAll(JsonParser.parseString(fx("past_$it.json")).asJsonArray) } }.toString() }
    private val debuts = listOf("INTEGRIS", "TRAVELPLUS", "TMCINDIA", "SBTAPES", "ENCUBE", "SWARA", "MONOMARK", "MATANGI")

    private val nse: Map<String, String> by lazy {
        mapOf("ipo-current-issue" to fx("current.json"), "all-upcoming-issues" to fx("upcoming.json"), "public-past-issues" to past,
            "ipo-detail?symbol=ATOMBERG" to fx("detail_ATOMBERG.json"), "ipo-detail?symbol=MILEGEARS" to fx("detail_MILEGEARS.json"),
            "ipo-detail?symbol=YOGIRAJ&series=SME" to fx("detail_YOGIRAJ_sme.json"),
            "corporates-corporateActions?index=equities" to fx("actions_equities.json"), "corporates-corporateActions?index=sme" to fx("actions_sme.json")) +
            debuts.associate { "historicalOR/generateSecurityWiseHistoricalData?symbol=$it&" to fx("hist_$it.json") }
    }
    private val pages: Map<String, String> by lazy {
        mapOf("sec_bhavdata_full_11122026" to fx("bhav_11122026.csv"), GmpData.HOST to fx("gmp_table.html"), "EQUITY_L" to File("src/test/resources/data/equity_l.csv").readText())
    }

    private fun fetch() = PackTesting.real(nse = nse, pages = pages)
    private fun run(id: String, arg: String = "") = runBlocking { feature(id).run(arg, fetch()) }
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString
    private fun rows(data: JsonObject, key: String) = data.getAsJsonArray(key).map { it.asJsonObject }
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { it.asJsonObject }
    private fun cells(row: JsonObject) = row.getAsJsonArray("cells").map { it.asString }
    private fun stages(json: String) = rows(TermTesting.viz(json, "funnel"), "stages").map { it["label"].asString to it.getAsJsonArray("parts").map { p -> p.asInt } }
    private fun meter(json: String) = rows(TermTesting.viz(json, "subscribe"), "items").associate { it["label"].asString to it["times"].asDouble }
    private fun values(data: JsonObject) = rows(data, "items").associate { it["label"].asString to it["value"].asDouble }
    private fun dots(data: JsonObject) = rows(data, "rows").flatMap { rows(it, "dots") }

    @Test fun everyDeclaredVisualIsDrawnFromRecordedData() {
        assertEquals(listOf("ipopipe", "ipodemand", "iposize", "ipocal", "listings", "ipogains", "ipoyear", "ipovintage", "smeipo"), PrimaryMarketPack.features.map { it.id })
        PrimaryMarketPack.features.forEach { PackTesting.assertVisuals(it, fetch()) }
    }

    @Test fun nothingReadableGivesAnErrorCardNotAnException() = runBlocking {
        for (f in PrimaryMarketPack.features) for (arg in listOf("", "2025", "NOSUCHIPO")) {
            val json = f.run(arg, PackTesting.real())
            assertNotNull("/${f.id} $arg should say it has no data", TermTesting.error(json))
        }
    }

    @Test fun garbledRepliesNeverThrow() = runBlocking {
        for (bad in listOf("<html>Access denied</html>", past.take(past.length / 2), "[{}]", "{\"data\":[{}],\"activeCat\":{\"dataList\":[{}]}}")) {
            val fetches = listOf(PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad)),
                PackTesting.real(nse = nse.mapValues { (k, v) -> if (k == "public-past-issues" || k == "ipo-current-issue") v else bad }, pages = pages.mapValues { bad }))
            for (fetch in fetches) for (f in PrimaryMarketPack.features) for (arg in listOf("", "2025", "ATOMBERG", "YOGIRAJ"))
                assertTrue("/${f.id} $arg on ${bad.take(20)}", f.run(arg, fetch).isNotBlank())
        }
    }

    @Test fun onlyPublicIssueRequestsLeaveThePhone() {
        val f = PackTesting.real(nse = nse, pages = pages, watched = listOf("ZZWATCHED"))
        runBlocking { PrimaryMarketPack.features.forEach { it.run(if (it.id == "ipovintage") "2025" else "", f) } }
        val allowed = listOf("nse:ipo-current-issue", "nse:all-upcoming-issues?category=ipo", "nse:public-past-issues", "nse:ipo-detail?symbol=", "nse:corporates-corporateActions?index=",
            "nse:historicalOR/generateSecurityWiseHistoricalData?symbol=", "get:")
        assertTrue(f.asked.toString(), f.asked.isNotEmpty() && f.asked.all { a -> allowed.any { a.startsWith(it) } } && f.asked.none { it.contains("ZZWATCHED") })
        val pagesAsked = f.asked.filter { it.startsWith("get:") }
        assertTrue(pagesAsked.toString(), pagesAsked.all { it.contains(GmpData.HOST) || it.contains("sec_bhavdata_full_") || it.contains("EQUITY_L") })
    }

    @Test fun pipelineCountsEachStageOfNsesLists() {
        val json = run("ipopipe")
        // upcoming.json: two SME issues opening 15 Dec; current.json: four main-board issues open; past_2026.json: five closed since 9 Dec with no listing date, fifteen listed since 12 Nov
        assertEquals(listOf("Upcoming" to listOf(0, 2), "Open for bids" to listOf(4, 0), "Awaiting listing" to listOf(3, 2), "Listed, 30 days" to listOf(10, 5)), stages(json))
        // shares on offer × top of the band: FIBE 5,65,24,311 × 179 + LALBABA 1,69,22,502 × 422 + ATOMBERG 5,77,36,392 × 127 + PRISMOYO 1,53,58,67,422 × 13 = ₹4,456 Cr
        assertTrue(summary(json), summary(json).contains("4 open (₹4,456 Cr on offer at the top of the band, anchor excluded; ₹3,735 Cr bid so far)"))
        assertEquals(mapOf("Atomberg Technologies" to 2.0, "Lalbaba Engineering" to 1.53, "Oravel Stays" to 0.4, "Social Worth Technologies" to 0.38), meter(json))
        val months = rows(TermTesting.viz(json, "groupbars"), "items").associate { it["label"].asString to it.getAsJsonArray("values").map { v -> v.asInt } }
        assertEquals(listOf("Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"), months.keys.toList())
        assertEquals(listOf(34, 12), months["Sep"]); assertEquals(listOf(14, 4), months["Dec"])
        assertTrue(summary(json).endsWith("18 issues have opened this month against 7 last month."))
        assertEquals("/ipodemand FIBE", table(json).first()["action"].asString)
    }

    @Test fun demandIsNsesBidTableCategoryByCategory() {
        val json = run("ipodemand")
        assertEquals("with no symbol, the most subscribed open issue", "Atomberg Technologies: 2.00× subscribed", TermTesting.card(json).getAsJsonObject("card")["headline"].asString)
        assertEquals(mapOf("Institutions (QIB)" to 0.66, "Non-institutional" to 2.74, "· above ₹10 lakh" to 2.16, "· ₹2–10 lakh" to 3.89, "Retail" to 4.92, "Employees" to 1.05, "Whole issue" to 2.0), meter(json))
        // lakh shares bid: FIIs 2,04,91,172 · other QIBs 1,45,494 · non-institutional 4,28,84,976 · retail 5,13,06,754 · employees 3,56,596
        assertEquals(mapOf("Foreign (FIIs)" to 204.9, "Other QIBs" to 1.5, "Non-institutional" to 428.8, "Retail" to 513.1, "Employees" to 3.6), values(TermTesting.viz(json, "donut")))
        assertEquals(listOf("Whole issue", "5.77 Cr", "11.52 Cr", "2.00×"), cells(table(json).last()))
        assertTrue(summary(json), summary(json).contains("subscribed 2.00× overall, retail 4.92×, non-institutional 2.74×, employees 1.05×, institutions 0.66× (11.52 Cr shares bid for 5.77 Cr on offer)"))
        assertTrue(summary(json).endsWith("Source: NSE, 11-Dec-2026 17:03:00."))

        // an SME issue: NSE gives bids by category but no quotas, so one multiple (1,11,29,600 bid ÷ 65,10,400 on offer) and a table of bidders
        val f = fetch(); val sme = runBlocking { feature("ipodemand").run("yogiraj", f) }
        assertTrue(f.asked.toString(), f.asked.contains("nse:ipo-detail?symbol=YOGIRAJ&series=SME"))
        assertEquals(mapOf("Whole issue" to 1.71), meter(sme))
        assertEquals(listOf(listOf("Non-institutional", "20.74 L", "18.6%"), listOf("Individuals", "90.56 L", "81.4%")), table(sme).map(::cells))

        // found by name once it has closed: Milestone Gears, bids as of 10 Dec
        val gears = run("ipodemand", "milestone gears")
        assertEquals(mapOf("Institutions (QIB)" to 2.72, "Non-institutional" to 0.29, "· above ₹10 lakh" to 0.21, "· ₹2–10 lakh" to 0.45, "Retail" to 0.33, "Whole issue" to 1.01), meter(gears))
        assertEquals(134.2, values(TermTesting.viz(gears, "donut"))["Mutual funds"]!!, 0.0)

        assertTrue(TermTesting.error(run("ipodemand", "ADD"))!!.startsWith("Alps Digital Devices opens for bids on 15 Dec"))
        assertTrue(TermTesting.error(run("ipodemand", "NOSUCHIPO"))!!.startsWith("No IPO matching"))
    }

    @Test fun sizesAreTheTrackersIssueSizes() {
        val json = run("iposize")
        val lanes = rows(TermTesting.viz(json, "dotplot"), "rows")
        assertEquals(listOf("Main board" to 21, "SME board" to 16), lanes.map { it["label"].asString to it.getAsJsonArray("dots").size() })
        assertEquals(listOf(967.0, 42.0), lanes.map { Math.rint(it["mark"].asDouble) })
        val names = dots(TermTesting.viz(json, "dotplot")).map { it["label"].asString }
        assertTrue(fx("gmp_table.html").contains("NDR InvIT Trust InvIT")); assertTrue("an InvIT is not a share IPO", names.none { it.contains("InvIT") })
        val oyo = GmpData.parseList(fx("gmp_table.html"), PackTesting.TODAY).first { it.name == "OYO" }
        assertEquals("₹3350.00 Cr", oyo.size); assertEquals("0.44x", oyo.subscribed)
        assertEquals(listOf("OYO", "Main board", "₹3,350 Cr", "Open now · 0.44x"), cells(table(json).first()))
        assertEquals(mapOf("Upcoming" to 4259.0, "Open now" to 7137.0, "Closed" to 4333.0, "Listed" to 6675.0), values(TermTesting.viz(json, "donut")))
        assertTrue(summary(json), summary(json).contains("37 issues worth ₹22,403 Cr in all, of which ₹15,728 Cr is upcoming, open or awaiting listing"))
    }

    @Test fun calendarPlacesEveryIssueOnItsDates() {
        val json = run("ipocal")
        val line = TermTesting.viz(json, "dotplot")
        assertEquals("2026-12-12", line["today"].asString); assertEquals(12, rows(line, "rows").size)
        fun atomberg(data: JsonObject) = rows(data, "rows").first { it["label"].asString == "Atomberg Technologies" }
        // current.json: bids 11-Dec-2026 to 15-Dec-2026; the tracker's table dates its allotment 16 Dec and its listing 18 Dec
        assertEquals("2026-12-11" to "2026-12-15", atomberg(line)["from"].asString to atomberg(line)["to"].asString)
        assertEquals(listOf("2026-12-16", "2026-12-18"), rows(atomberg(line), "dots").map { it["v"].asString })
        val grid = TermTesting.viz(json, "heatgrid")
        assertEquals(listOf("10 Dec", "11 Dec", "14 Dec", "15 Dec", "16 Dec", "17 Dec", "18 Dec", "21 Dec"), grid.getAsJsonArray("cols").map { it.asString })
        val cells = grid.getAsJsonArray("cells").map { r -> r.asJsonArray.map { if (it.isJsonNull) null else it.asInt } }
        assertEquals(listOf(2, 2, null, 2, null, null, null, null), cells[0]); assertEquals(listOf(2, null, 2, 2, null, 2, null, null), cells[1])
        assertTrue(summary(json), summary(json).startsWith("IPO calendar from 12 Dec 2026, next 7 days: 2 issues open, 6 close, 8 list. Closing 14 Dec: Social Worth Technologies, Lalbaba Engineering."))

        // the tracker unreachable: NSE's own dates still draw, expected dates are simply absent
        val bare = runBlocking { feature("ipocal").run("", PackTesting.real(nse = nse, pages = pages - GmpData.HOST)) }
        assertEquals(listOf("NSE"), TermTesting.card(bare).getAsJsonArray("sources").map { it.asString })
        assertEquals(0, rows(atomberg(TermTesting.viz(bare, "dotplot")), "dots").size)
    }

    @Test fun listingsMeasureEachDebutFromItsIssuePrice() {
        val json = run("listings")
        val journey = rows(TermTesting.viz(json, "dotplot"), "rows")
        assertEquals(debuts, journey.map { it["label"].asString })
        // hist_ENCUBE.json: issue ₹657, opened 945 and closed 996.75 on 10 Dec, closed 979.7 on 11 Dec
        val encube = journey.first { it["label"].asString == "ENCUBE" }
        assertEquals(listOf(43.84, 51.71, 49.12), rows(encube, "dots").map { it["v"].asDouble }); assertEquals("+49.1%", encube["value"].asString)
        val afterOpen = values(TermTesting.viz(json, "divbars"))
        assertEquals(5.5, afterOpen["ENCUBE"]!!, 0.0); assertEquals(10.0, afterOpen["TMCINDIA"]!!, 0.0); assertEquals(8, afterOpen.size)
        assertTrue(summary(json), summary(json).startsWith("Of the 8 newest IPO listings on NSE (since 8 Dec), 5 opened above issue price and the median first-day close was +5.7% against issue. " +
            "Best first day: Encube Ethicals +51.7% (issue ₹657, close ₹996.75)"))

        val blind = runBlocking { feature("listings").run("", PackTesting.real(nse = nse.filterKeys { !it.startsWith("corporates") }, pages = pages)) }
        assertTrue("no split data, no unadjusted moves", TermTesting.error(blind)!!.contains("corporate actions"))
    }

    @Test fun gainsAreAdjustedForSplitsAndBonuses() {
        val json = run("ipogains")
        assertEquals(listOf("Listed, 180 days" to listOf(94, 42), "At or above issue" to listOf(59, 16), "Up 25% or more" to listOf(40, 12), "Doubled or more" to listOf(8, 6)), stages(json))
        val swarm = TermTesting.viz(json, "dotplot")
        assertEquals(listOf(13.93, -6.33), rows(swarm, "rows").map { it["mark"].asDouble })
        val dot = dots(swarm).associateBy { it["label"].asString }
        // CORDELIA: issue ₹808, face value split 10 → 1 on 25 Aug, closed ₹89.12 on 11 Dec: +10.3%, not −89%
        assertEquals(10.3, dot["CORDELIA"]!!["v"].asDouble, 0.0); assertTrue(dot["CORDELIA"]!!["note"].asString.startsWith("₹80.8 → ₹89.12 (issue ₹808 ÷ 10)"))
        // AASTHA: issue ₹136, bonus 1:1 on 28 Sep, closed ₹22.31
        assertEquals(-67.19, dot["AASTHA"]!!["v"].asDouble, 0.0); assertTrue(dot["AASTHA"]!!["note"].asString.startsWith("₹68 → ₹22.31 (issue ₹136 ÷ 2)"))
        // SHREEDHAR: no split or bonus, issue ₹53, closed ₹198.45
        assertEquals(274.43, dot["SHREEDHAR"]!!["v"].asDouble, 0.0)
        val byMonth = values(TermTesting.viz(json, "divbars"))
        assertEquals(listOf("Jun 2026", "Jul 2026", "Aug 2026", "Sep 2026", "Oct 2026", "Nov 2026", "Dec 2026"), byMonth.keys.toList()); assertEquals(34.5, byMonth["Aug 2026"]!!, 0.0)
        assertTrue(summary(json), summary(json).startsWith("Of 136 IPOs listed on NSE in the last 180 days that traded on 11 Dec 2026, 75 are at or above issue price, 52 are up 25% or more and " +
            "14 have at least doubled; the median change is +7.1%. Main board: median +13.9% across 94; SME board: median −6.3% across 42. Best: Shreedhar Spinners +274.4%; worst: Vinod Texworld −76.6%."))
        assertTrue(TermTesting.blocks(json).first { it["type"].asString == "note" }["text"].asString.endsWith("2 listings here had one."))
    }

    @Test fun yearsCountIposByTheDateTheyOpened() {
        val json = run("ipoyear")
        val perYear = rows(TermTesting.viz(json, "groupbars"), "items").associate { it["label"].asString to it.getAsJsonArray("values").map { v -> v.asInt } }
        assertEquals(mapOf("2022" to listOf(40, 56), "2023" to listOf(55, 120), "2024" to listOf(87, 174), "2025" to listOf(100, 117), "2026" to listOf(126, 74)), perYear)
        val grid = TermTesting.viz(json, "heatgrid")
        assertEquals(listOf("2022", "2023", "2024", "2025", "2026"), grid.getAsJsonArray("cols").map { it.asString })
        assertEquals(listOf(8, 16, 11, 4, 7, 15, 16, 34, 46, 18, 7, 18), grid.getAsJsonArray("cells").map { it.asJsonArray.last().asInt })
        // equity_l.csv: listing dates of the 2,632 companies on NSE's main board
        assertEquals(mapOf("1990s" to 312.0, "2000s" to 584.0, "2010s" to 531.0, "2020s" to 1205.0), values(TermTesting.viz(json, "donut")))
        assertEquals("IPOs opened on NSE in 2026 to 12 Dec: 200 (126 main board, 74 SME), against 209 by the same date in 2025 and 217 in all of 2025. " +
            "Busiest month of the last 5 years: Sep 2026 with 46. Of 2,632 companies on NSE's main board, 46% have a listing date in the 2020s.", summary(json))
    }

    @Test fun vintageIsMeasuredOnThePhonesOwnHistory() {
        val json = run("ipovintage", "2025")
        val total = values(TermTesting.viz(json, "divbars"))
        val p = PackTesting.panel
        // past_2025.json: the issue prices; the latest close is the adjusted close in the shared price panel
        for ((symbol, issue) in mapOf("ATHERENERG" to 321.0, "MEESHO" to 111.0, "GROWW" to 100.0, "LENSKART" to 402.0))
            assertEquals(symbol, (p.adj[p.of(symbol)!!].last { !it.isNaN() } / issue - 1) * 100, total[symbol]!!, 0.06)
        assertEquals(4, total.size)
        assertEquals(setOf("ATHERENERG", "MEESHO", "GROWW", "LENSKART"), rows(TermTesting.viz(json, "quadrant"), "points").map { it["label"].asString }.toSet())
        assertEquals(listOf("Apr–Jun 2025", "Oct–Dec 2025"), rows(TermTesting.viz(json, "dotplot"), "rows").map { it["label"].asString })
        val verdict = TermTesting.blocks(json).first { it["type"].asString == "verdict" }
        assertTrue(verdict.toString(), verdict.toString().contains("4 of 216 listings"))
        assertTrue(summary(json), summary(json).startsWith("IPO class of 2025 (4 of the 216 NSE listings that year are in the phone's price history, to 11 Dec 2026)"))

        assertEquals("NSE lists no IPO that listed in 1999.", TermTesting.error(run("ipovintage", "1999")))
        val noHistory = runBlocking { feature("ipovintage").run("2025", TermTesting.Fake(nse = nse, today = PackTesting.TODAY)) }
        assertTrue(TermTesting.error(noHistory)!!.contains("/data 3y"))
    }

    @Test fun smeBoardShowsHowThinlyNewListingsTrade() {
        val json = run("smeipo")
        val thin = TermTesting.viz(json, "dotplot")
        assertEquals(listOf("Up to 30 days", "31–90 days", "91–180 days"), rows(thin, "rows").map { it["label"].asString })
        // bhav_11122026.csv: SBTAPES (series ST) closed 119.7 against an issue price of ₹114, ₹1,368.62 lakh in 526 trades
        val tapes = dots(thin).first { it["label"].asString == "SBTAPES" }
        assertEquals(1368.62, tapes["v"].asDouble, 0.0); assertTrue(tapes["note"].asString.startsWith("526 trades · +5.0% vs issue · listed 11 Dec"))
        val rank = values(TermTesting.viz(json, "divbars"))
        assertEquals(10, rank.size); assertEquals(274.4, rank["SHREEDHAR"]!!, 0.0); assertEquals(-76.6, rank["VINOD"]!!, 0.0)
        assertTrue(summary(json), summary(json).startsWith("SME IPOs on NSE listed in the last 180 days: 16 of 42 that traded on 11 Dec 2026 are at or above issue price, median −6.3%. " +
            "Median traded value that day was ₹17.20 L; 2 more did not trade at all."))
        assertTrue(summary(json).endsWith("4 SME issues are upcoming, open or awaiting listing."))
    }

    @Test fun parsesNseIssueLists() {
        val live = PrimaryIssues.parseLive(fx("current.json"))
        assertEquals(listOf("FIBE", "LALBABA", "ATOMBERG", "PRISMOYO"), live.map { it.symbol })
        val today = PackTesting.TODAY
        assertTrue(live.all { it.stage(today) == PrimaryIssues.Stage.OPEN })
        assertTrue(PrimaryIssues.parseLive(fx("upcoming.json")).all { it.sme && it.stage(today) == PrimaryIssues.Stage.UPCOMING })
        val old = PrimaryIssues.parsePast(past)
        val gears = old.first { it.symbol == "MILEGEARS" }
        assertEquals(LocalDate.of(2026, 12, 10), gears.closes); assertNull(gears.listed); assertNull(gears.price)
        assertEquals(211.0, gears.low!!, 0.0); assertEquals(222.0, gears.high!!, 0.0)
        assertEquals(PrimaryIssues.Stage.WAITING, gears.stage(today))
        assertTrue("bonds, InvITs and REITs are not IPOs", old.none { it.symbol == "ADANIENPP1" })
        assertEquals(emptyList<PrimaryIssues.Issue>(), PrimaryIssues.parsePast("""{"msg":"no data found"}"""))
        assertEquals(emptyList<PrimaryIssues.Issue>(), PrimaryIssues.parseLive("<html>Access denied</html>"))
    }

    @Test fun parsesBidsPricesAndCorporateActions() {
        val atomberg = PrimaryIssues.parseDetail(fx("detail_ATOMBERG.json"), sme = false)!!
        assertEquals(57736392.0, atomberg.offered!!, 0.0); assertEquals(115184992.0, atomberg.bid, 0.0); assertEquals("11-Dec-2026 17:03:00", atomberg.asOf)
        assertEquals(4.9164, atomberg.cats.first { it.key == "3" }.times!!, 0.0001)
        val yogiraj = PrimaryIssues.parseDetail(fx("detail_YOGIRAJ_sme.json"), sme = true)!!
        assertEquals(11129600.0, yogiraj.bid, 0.0); assertEquals(6510400.0, yogiraj.offered!!, 0.0); assertTrue(yogiraj.cats.all { it.offered == null })
        assertNull(PrimaryIssues.parseDetail("<html>Access denied</html>", sme = false))

        val days = PrimaryIssues.parseHistory(fx("hist_ENCUBE.json"))
        assertEquals(listOf(LocalDate.of(2026, 12, 10), LocalDate.of(2026, 12, 11)), days.map { it.date })
        assertEquals(listOf(657.0, 945.0, 996.75, 45.26), days[0].let { listOf(it.prev, it.open, it.close, it.delivery) }); assertEquals(5258.93, days[0].valueCr, 0.01)
        assertEquals(emptyList<PrimaryIssues.Day>(), PrimaryIssues.parseHistory(""))

        val quotes = PrimaryIssues.parseQuotes(fx("bhav_11122026.csv"))
        assertEquals(PrimaryIssues.Quote(979.7, 136717.71, 376906), quotes["ENCUBE"]); assertEquals(PrimaryIssues.Quote(119.7, 1368.62, 526), quotes["SBTAPES"])
        assertEquals(emptyMap<String, PrimaryIssues.Quote>(), PrimaryIssues.parseQuotes("<html>404</html>"))

        // subjects as NSE writes them in actions_equities.json and actions_sme.json
        assertEquals(10.0, PrimaryIssues.shareRatio("Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share")!!, 0.0)
        assertEquals(2.0, PrimaryIssues.shareRatio("Bonus 1:1")!!, 0.0); assertEquals(1.5, PrimaryIssues.shareRatio("BONUS 1:2")!!, 0.0); assertEquals(6.0, PrimaryIssues.shareRatio("BONUS 5:1")!!, 0.0)
        assertNull(PrimaryIssues.shareRatio("DIVIDEND - RE 0.05 PER SHARE")); assertNull(PrimaryIssues.shareRatio("BUY BACK"))
    }

    @Test fun plainQuestionsMatchOnlyTheirOwnCommand() {
        fun hits(id: String, text: String) = feature(id).triggers.any { it.containsMatchIn(text) }
        assertTrue(hits("ipopipe", "ipo pipeline")); assertTrue(hits("ipodemand", "QIB subscription")); assertTrue(hits("iposize", "ipo sizes")); assertTrue(hits("ipocal", "IPO calendar"))
        assertTrue(hits("listings", "latest listings")); assertTrue(hits("ipogains", "ipos below issue price")); assertTrue(hits("ipoyear", "how many IPOs this year")); assertTrue(hits("smeipo", "sme ipos"))
        assertEquals("2025", feature("ipovintage").triggers.firstNotNullOf { it.find("ipo class of 2025") }.groups["sym"]!!.value)
        for (word in listOf("ipo", "listing", "subscription", "retail portion")) assertTrue(word, PrimaryMarketPack.features.none { f -> f.triggers.any { it.containsMatchIn(word) } })
    }
}

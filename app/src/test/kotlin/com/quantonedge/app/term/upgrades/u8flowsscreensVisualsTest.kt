package com.quantonedge.app.term.upgrades

import com.google.gson.JsonObject
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.term.AmfiNavFeature
import com.quantonedge.app.ai.term.BseFilingsFeature
import com.quantonedge.app.ai.term.DeliveryFeature
import com.quantonedge.app.ai.term.ExchangeFeeds
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.InstitutionalFlowsFeatures
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.ScreenerPresets
import com.quantonedge.app.ai.term.SyncFeature
import com.quantonedge.app.ai.term.VisualCheck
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

/**
 * The flows, exchange-wire and screener commands draw what they declare, from files recorded off NSE, BSE, NSE Indices and AMFI
 * on 11–12 Dec 2026 (src/test/resources/packs/u8-flows-screens) and from the shared real market history. Every expected number
 * below is read out of the recorded file itself.
 */
class U8FlowsScreensVisualsTest {
    private fun fx(name: String) = PackTesting.fixture("u8-flows-screens", name)
    private val flows = InstitutionalFlowsFeatures.ALL.associateBy { it.id }
    private val screens = ScreenerPresets.ALL.associateBy { it.id }
    private val oiDays = listOf("30112026", "01122026", "02122026", "03122026", "04122026", "07122026", "08122026", "09122026", "10122026", "11122026")

    private val pages: Map<String, String> by lazy {
        oiDays.associate { "fao_participant_oi_$it" to fx("part_oi_$it.csv") } + mapOf(
            "fao_participant_vol_11122026" to fx("part_vol_11122026.csv"),
            "fo_secban" to fx("fo_secban.csv"),
            "CMVOLT_11122026" to fx("CMVOLT_11122026.CSV"),
            "CM_52_wk_High_low_11122026" to fx("CM_52_wk_High_low_11122026.csv"),
            "sec_bhavdata_full_11122026" to fx("sec_bhavdata_full_11122026.csv"),
            "equities/block.csv" to fx("block.csv"),
            "equities/bulk.csv" to fx("bulk.csv"),
            "Corporate_action.xml" to fx("Corporate_action.xml"),
            "Board_Meetings.xml" to fx("Board_Meetings.xml"),
            "Circulars.xml" to fx("Circulars.xml"),
            "Annual_Reports.xml" to fx("Annual_Reports.xml"),
            "Online_announcements.xml" to fx("Online_announcements.xml"),
            "Insider_Trading.xml" to fx("Insider_Trading.xml"),
            "Financial_Results.xml" to fx("Financial_Results.xml"),
            "xml/notices.xml" to fx("bse_notices.xml"),
            "ind_nifty50list" to fx("ind_nifty50list.csv"),
            "ind_niftymidcap150list" to fx("ind_niftymidcap150list.csv"),
            "ind_niftysmallcap250list" to fx("ind_niftysmallcap250list.csv"),
            "ind_niftydivopp50list" to fx("ind_niftydivopp50list.csv"),
            "NAVAll.txt" to fx("NAVAll.txt"),
        )
    }
    private fun live(holdings: List<Stock.Holding> = emptyList()) =
        PackTesting.real(nse = mapOf("historicalOR/generateSecurityWiseHistoricalData" to fx("hist_deliv_infy.json")), pages = pages, holdings = holdings)

    private fun run(f: Feature, arg: String = "", fetch: com.quantonedge.app.ai.term.Fetch = live()) = runBlocking { f.run(arg, fetch) }
    private fun table(json: String): List<List<String>> = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun headline(json: String) = TermTesting.card(json).getAsJsonObject("card")["headline"].asString
    private fun sub(json: String) = TermTesting.card(json).getAsJsonObject("card")["sub"].asString
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString
    private fun JsonObject.list(key: String) = getAsJsonArray(key).map { it.asJsonObject }
    private fun r1(v: Double) = Math.round(v * 10) / 10.0

    /** One participant's line of an NSE participant file as numbers: index-futures long, short, stock-futures long, short, … */
    private fun participant(csv: String, type: String) = csv.lines().first { it.startsWith("$type,") }.split(',').drop(1).map { it.trim().toLong() }

    // ------------------------------------------------------------------ participants

    @Test fun partoiDrawsLongsAgainstShortsAndTheTenSessionTrend() {
        val f = flows.getValue("partoi")
        PackTesting.assertVisuals(f, live())
        val json = run(f)
        val fii = participant(fx("part_oi_11122026.csv"), "FII")
        assertEquals(listOf(48515L, 131265L), fii.take(2))
        val row = TermTesting.viz(json, "flowbars").list("rows").first { it["label"].asString == "FIIs" }
        assertEquals(fii[1], row["left"].asLong); assertEquals(fii[0], row["right"].asLong)
        val trend = TermTesting.viz(json, "multiline")
        assertEquals(10, trend.getAsJsonArray("t").size())
        assertEquals("2026-11-30", trend.getAsJsonArray("t")[0].asString)
        val fiiLine = trend.list("series").first { it["name"].asString == "FIIs" }.getAsJsonArray("v")
        assertEquals(r1(fii[0] * 100.0 / (fii[0] + fii[1])), fiiLine.last().asDouble, 1e-9)
        val first = participant(fx("part_oi_30112026.csv"), "FII")
        assertEquals(r1(first[0] * 100.0 / (first[0] + first[1])), fiiLine.first().asDouble, 1e-9)
        assertTrue(headline(json), headline(json).startsWith("FII 27.0% Long"))
        // DIIs hold index futures too, so all four desks are on the chart; the labels are words, never a bare ticker-like "FII"
        assertEquals(listOf("FIIs", "DIIs", "Prop", "Clients"), TermTesting.viz(json, "flowbars").list("rows").map { it["label"].asString })
    }

    @Test fun partoiWithOnlyOneSessionSkipsTheTrendInsteadOfInventingOne() {
        val one = PackTesting.real(pages = mapOf("fao_participant_oi_11122026" to fx("part_oi_11122026.csv")))
        val json = run(flows.getValue("partoi"), fetch = one)
        assertNull(VisualCheck.missing(json, "flowbars"))
        assertNotNull(VisualCheck.missing(json, "multiline"))
        assertFalse(sub(json).contains("was "))
    }

    @Test fun partvolSharesComeStraightFromTheVolumeFile() {
        val f = flows.getValue("partvol")
        PackTesting.assertVisuals(f, live())
        val json = run(f)
        val csv = fx("part_vol_11122026.csv")
        val types = listOf("Client", "DII", "FII", "Pro")
        val idxFut = types.associateWith { participant(csv, it).let { p -> p[0] + p[1] } }
        val bars = TermTesting.viz(json, "groupbars")
        val series = bars.getAsJsonArray("series").map { it.asString }
        val idx = bars.list("items").first { it["label"].asString == "Index fut" }.getAsJsonArray("values").map { it.asDouble }
        assertEquals(r1(idxFut.getValue("FII") * 100.0 / idxFut.values.sum()), idx[series.indexOf("FIIs")], 1e-9)
        assertEquals(100.0, idx.sum(), 0.2)
        val fii = TermTesting.viz(json, "flowbars").list("rows").first { it["label"].asString == "FIIs" }
        assertEquals(12041L, fii["left"].asLong); assertEquals(13994L, fii["right"].asLong)
        // stock options are what is left of the total after the three segments the file itemises
        val pro = participant(csv, "Pro"); val all = types.map { participant(csv, it) }
        fun stockOpt(p: List<Long>) = p[8] + p[9] + p[10] + p[11]
        val opt = bars.list("items").first { it["label"].asString == "Stock opt" }.getAsJsonArray("values").map { it.asDouble }
        assertEquals(r1(stockOpt(pro) * 100.0 / all.sumOf { stockOpt(it) }), opt[series.indexOf("Prop")], 1e-9)
    }

    // ------------------------------------------------------------------ ban list, volatility, 52-week range

    @Test fun fobanPlacesEachBannedStockByItsRecordedVolatilityAndMove() {
        val f = flows.getValue("foban")
        val fetch = live(holdings = listOf(Stock.Holding("SAIL", 10.0, 100.0, 1000.0, 120.0)))
        PackTesting.assertVisuals(f, fetch)
        val json = run(f, fetch = fetch)
        val volt = ExchangeFeeds.parseCmVoltCsv(fx("CMVOLT_11122026.CSV")).associateBy { it.symbol }
        val points = TermTesting.viz(json, "quadrant").list("points")
        assertEquals(setOf("AMBUJACEM", "APLAPOLLO", "KAYNES", "MANAPPURAM", "SAIL"), points.map { it["label"].asString }.toSet())
        val sail = points.first { it["label"].asString == "SAIL" }
        assertEquals(r1(volt.getValue("SAIL").annualVolPct), sail["x"].asDouble, 1e-9)
        assertEquals(Math.round(volt.getValue("SAIL").changePct * 100) / 100.0, sail["y"].asDouble, 1e-9)
        assertEquals(5, table(json).size)
        // the holding only highlights a row on the phone; nothing about it goes out
        assertTrue(fetch.asked.none { it.contains("SAIL") })
    }

    @Test fun cmvoltPutsTheStockInTheWholeMarketsSpread() {
        val f = flows.getValue("cmvolt")
        PackTesting.assertVisuals(f, live())
        val rows = ExchangeFeeds.parseCmVoltCsv(fx("CMVOLT_11122026.CSV"))
        val one = run(f, "INFY")
        val map = TermTesting.viz(one, "screenmap")
        assertEquals(rows.size, map.list("bins").sumOf { it["count"].asInt })
        val infy = map.list("markers").first { it["label"].asString.startsWith("INFY") }
        assertEquals(36.87, infy["x"].asDouble, 1e-6)
        assertEquals("36.9% ann. vol", headline(one))
        val market = run(f)
        val median = rows.map { it.annualVolPct }.sorted()[rows.size / 2]
        assertEquals(median, TermTesting.viz(market, "screenmap").list("markers").single()["x"].asDouble, 1e-9)
        assertTrue(table(market).all { r -> rows.first { it.symbol == r[0] }.close >= 100.0 })
    }

    @Test fun wk52ShowsTheCloseInsideTheRecordedRangeAndCountsEveryFreshExtreme() {
        val f = flows.getValue("wk52")
        PackTesting.assertVisuals(f, live())
        val gauge = TermTesting.viz(run(f, "INFY"), "gauge")
        assertEquals(980.40, gauge["min"].asDouble, 1e-9); assertEquals(1728.00, gauge["max"].asDouble, 1e-9); assertEquals(1204.02, gauge["value"].asDouble, 1e-9)
        assertEquals(1227.98, gauge.list("marks").single()["value"].asDouble, 1e-9)
        val rows = ExchangeFeeds.parseWk52Csv(fx("CM_52_wk_High_low_11122026.csv"))
        val market = run(f)
        // the file in force on 11 Dec holds extremes up to the session before it
        assertTrue(rows.none { it.highDate == "11-DEC-2026" || it.lowDate == "11-DEC-2026" })
        val highs = rows.count { it.highDate == "10-DEC-2026" }; val lows = rows.count { it.lowDate == "10-DEC-2026" }
        assertTrue(highs > 0)
        assertEquals("$highs new 52W highs · $lows lows", headline(market))
        val december = TermTesting.viz(market, "flowbars").list("rows").first { it["label"].asString.startsWith("Dec '26") }
        assertEquals(rows.count { it.highDate.endsWith("-DEC-2026") }, december["right"].asInt)
        assertEquals(rows.count { it.lowDate.endsWith("-DEC-2026") }, december["left"].asInt)
    }

    // ------------------------------------------------------------------ the four NSE wires

    @Test fun corpactionsPlotsEachRecordedExDate() {
        val f = flows.getValue("corpactions")
        PackTesting.assertVisuals(f, live())
        val points = TermTesting.viz(run(f), "timeline").list("points")
        assertEquals(3, points.size)
        val bosch = points.first { it["label"].asString.contains("Bosch", true) }
        assertEquals("2026-12-23", bosch["t"].asString); assertEquals("Split", bosch["lane"].asString)
        assertEquals(2, points.count { it["lane"].asString == "Dividend" && it["t"].asString == "2026-12-11" })
    }

    @Test fun boardmeetsKeepsOneDotPerCompanyAndDate() {
        val f = flows.getValue("boardmeets")
        PackTesting.assertVisuals(f, live())
        val json = run(f)
        val points = TermTesting.viz(json, "timeline").list("points")
        assertEquals(listOf("2026-12-17", "2026-12-19"), points.map { it["t"].asString }.sorted())
        assertEquals("Fund raising", points.first { it["t"].asString == "2026-12-17" }["lane"].asString)
        assertTrue(headline(json), headline(json).startsWith("2 official"))
    }

    @Test fun circularsCountsEveryCircularUnderItsDepartment() {
        val f = flows.getValue("circulars")
        PackTesting.assertVisuals(f, live())
        val items = TermTesting.viz(run(f), "netbars").list("items")
        val xml = fx("Circulars.xml")
        assertEquals(Regex("<item>").findAll(xml).count(), items.sumOf { it["value"].asInt })
        assertEquals(Regex("/CML\\d+\\.").findAll(xml).count(), items.first { it["label"].asString == "Listing" }["value"].asInt)
        assertTrue(items.all { it["label"].asString.length <= 17 })
    }

    @Test fun annualreportsReadsTheYearEachReportCovers() {
        val f = flows.getValue("annualreports")
        PackTesting.assertVisuals(f, live())
        val timeline = TermTesting.viz(run(f), "timeline")
        val xml = fx("Annual_Reports.xml")
        assertEquals(Regex("<item>").findAll(xml).count(), timeline.list("points").size)
        assertEquals(Regex("_2025_2026_").findAll(xml).count(), timeline.list("points").count { it["lane"].asString == "FY 2025-26" })
        assertEquals(Regex("AS ON DATE : 11-DEC-26").findAll(xml).count(), timeline.list("points").count { it["t"].asString == "2026-12-11" })
        assertEquals(Regex("AS ON DATE : 27-OCT-26").findAll(xml).count(), timeline.list("points").count { it["t"].asString == "2026-10-27" })
    }

    // ------------------------------------------------------------------ delivery

    @Test fun deliveryScreensMatchTheBhavcopyRowForRow() {
        val rows = ExchangeFeeds.parseDeliveryCsv(fx("sec_bhavdata_full_11122026.csv"))
        val liquid = rows.filter { it.turnoverCr >= 50.0 }
        val expected = mapOf(
            "delivleaders" to rows.filter { it.turnoverCr >= 50.0 && it.deliveryPct >= 65.0 && it.changePct >= 0.0 },
            "delivdist" to rows.filter { it.turnoverCr >= 50.0 && it.deliveryPct >= 65.0 && it.changePct < 0.0 },
            "intradaychurn" to rows.filter { it.turnoverCr >= 100.0 && it.deliveryPct <= 28.0 },
        )
        for ((id, hits) in expected) {
            val f = flows.getValue(id)
            PackTesting.assertVisuals(f, live())
            val json = run(f)
            assertEquals("${hits.size} qualifying liquid stocks", headline(json))
            val map = TermTesting.viz(json, "screenmap")
            assertEquals(liquid.size, map.list("bins").sumOf { it["count"].asInt })
            assertEquals(hits.size, map.list("bins").sumOf { it["picks"].asInt })
            val top = table(json).first()
            val row = rows.first { it.symbol == top[0] }
            assertEquals(String.format("%.1f%%", row.deliveryPct), top[3])
            val point = TermTesting.viz(json, "quadrant").list("points").first { it["label"].asString == top[0] }
            assertEquals(r1(row.deliveryPct), point["x"].asDouble, 1e-9)
        }
    }

    @Test fun deliveryShowsOneStocksRecordedTrendAndTheDaysBigMoney() {
        val fetch = live()
        PackTesting.assertVisuals(DeliveryFeature, fetch)
        val one = run(DeliveryFeature, "INFY", fetch)
        assertEquals("70.7% delivery", headline(one))
        val osc = TermTesting.viz(one, "oscillator")
        val line = osc.getAsJsonArray("line").map { it.asDouble }
        assertEquals(70.66, line.last(), 1e-9); assertEquals(56.71, line[line.size - 2], 1e-9); assertEquals(46.87, line[line.size - 3], 1e-9)
        assertEquals("2026-12-11", osc.getAsJsonArray("t").last().asString)
        assertEquals(r1(line.average()), osc.list("thresholds").single()["value"].asDouble, 1e-9)
        assertEquals(70.66, TermTesting.viz(one, "screenmap").list("markers").first()["x"].asDouble, 1e-9)
        assertTrue(fetch.asked.any { it.startsWith("nse:historicalOR/") && it.contains("symbol=INFY") && it.contains("to=12-12-2026") })

        val rows = ExchangeFeeds.parseDeliveryCsv(fx("sec_bhavdata_full_11122026.csv"))
        val market = run(DeliveryFeature)
        val points = TermTesting.viz(market, "quadrant").list("points")
        assertEquals(rows.sortedByDescending { it.turnoverCr }.take(14).map { it.symbol }, points.map { it["label"].asString })
        val infy = points.first { it["label"].asString == "INFY" }
        assertEquals(70.7, infy["x"].asDouble, 1e-9); assertEquals(2124.3867, infy["size"].asDouble, 1e-6)
    }

    @Test fun deliveryWithoutTheHistoryArchiveStillPlacesTheStockInTheMarket() {
        val json = run(DeliveryFeature, "INFY", PackTesting.real(pages = pages))
        assertNull(TermTesting.error(json))
        assertNotNull(VisualCheck.missing(json, "oscillator"))
        assertNull(VisualCheck.missing(json, "screenmap"))
    }

    // ------------------------------------------------------------------ deals

    @Test fun blocktapeFollowsTheMoneyFromSellerToBuyers() {
        val f = flows.getValue("blocktape")
        PackTesting.assertVisuals(f, live())
        val json = run(f)
        val flow = TermTesting.viz(json, "sankey")
        val links = flow.list("links")
        val sold = links.filter { it["to"].asString == "s:SHADOWFAX" }.sumOf { it["value"].asDouble }
        val bought = links.filter { it["from"].asString == "s:SHADOWFAX" }.sumOf { it["value"].asDouble }
        assertEquals(2180331 * 300.40 / 1e7, sold, 0.006)
        assertEquals((55805 + 2124526) * 300.40 / 1e7, bought, 0.011)
        assertEquals(listOf("Qualcomm Ventures LLC"), flow.list("nodes").filter { it["col"].asInt == 0 }.map { it["label"].asString })
        assertEquals(3, table(json).size)
    }

    @Test fun bulktapeNetsEachStocksReportedBuyingAndSelling() {
        val f = flows.getValue("bulktape")
        PackTesting.assertVisuals(f, live())
        val json = run(f)
        val deals = ExchangeFeeds.parseDealsCsv(fx("bulk.csv"), "Bulk")
        val byStock = deals.groupBy { it.symbol }.entries.sortedByDescending { e -> e.value.sumOf { it.valueCr } }
        val rows = TermTesting.viz(json, "flowbars").list("rows")
        assertEquals(byStock.take(10).map { it.key }, rows.map { it["label"].asString })
        val top = byStock.first()
        assertEquals(top.value.filter { it.buy }.sumOf { it.valueCr }, rows.first()["right"].asDouble, 0.006)
        assertEquals(top.value.filterNot { it.buy }.sumOf { it.valueCr }, rows.first()["left"].asDouble, 0.006)
        assertTrue(headline(json), headline(json).startsWith("${deals.size} bulk deal entries in ${byStock.size} stocks"))
    }

    // ------------------------------------------------------------------ index lists and the exchange wire

    @Test fun indexlistCountsMembersByIndustryFromTheOfficialList() {
        val f = flows.getValue("indexlist")
        PackTesting.assertVisuals(f, live())
        val json = run(f, "nifty50")
        val members = ExchangeFeeds.parseIndexConstituents(fx("ind_nifty50list.csv"))
        val slices = TermTesting.viz(json, "donut").list("items")
        assertEquals(members.size, slices.sumOf { it["value"].asInt })
        assertEquals(members.count { it.industry == "Financial Services" }, slices.first { it["label"].asString == "Financial Services" }["value"].asInt)
        assertEquals("${members.size} listed companies", headline(json))
        val small = run(f, "smallcap250")
        assertEquals(ExchangeFeeds.parseIndexConstituents(fx("ind_niftysmallcap250list.csv")).size, TermTesting.viz(small, "donut").list("items").sumOf { it["value"].asInt })
    }

    @Test fun bseSortsTheWireIntoKindsOfFiling() {
        PackTesting.assertVisuals(BseFilingsFeature, live())
        val json = run(BseFilingsFeature)
        val items = TermTesting.viz(json, "netbars").list("items")
        val counted = Regex("""(\d+) live filings""").find(headline(json))!!.groupValues[1].toInt()
        val results = Regex("<item>").findAll(fx("Financial_Results.xml")).count()
        // the results wire's own items, plus any announcement whose subject is a results filing
        assertTrue(items.first { it["label"].asString == "Results" }["value"].asInt >= results)
        assertEquals(20, items.first { it["label"].asString == "BSE notice" }["value"].asInt)
        assertTrue(items.sumOf { it["value"].asInt } <= counted)
        assertEquals(60 + results + Regex("<item>").findAll(fx("Insider_Trading.xml")).count().coerceAtMost(15) + 20, counted)
    }

    @Test fun amfiPairsDirectAndRegularPlansOfTheSameScheme() {
        PackTesting.assertVisuals(AmfiNavFeature, live())
        val json = run(AmfiNavFeature, "Parag Parikh Flexi Cap")
        assertEquals("₹97.27", headline(json))
        val growth = table(json).first { it[0].endsWith("· Growth") }
        assertEquals(listOf("Parag Parikh Flexi Cap Fund · Growth", "₹97.27", "₹88.48"), growth)
        // one scheme alone has nothing to compare its gap with
        assertNotNull(VisualCheck.missing(json, "netbars"))
    }

    @Test fun amfiGapIsTheDirectGrowthNavOverTheRegularOne() {
        val json = run(AmfiNavFeature, "Nifty 50 Index Fund")
        val items = TermTesting.viz(json, "netbars").list("items")
        val navs = fx("NAVAll.txt").lines().map { it.split(';') }.filter { it.size == 8 && it[5].contains("growth", true) && !it[5].contains("idcw", true) }
        fun gap(scheme: String): Double {
            val plans = navs.filter { it[3] == scheme }
            return (plans.first { it[4].startsWith("Direct") }[6].toDouble() / plans.first { it[4].startsWith("Regular") }[6].toDouble() - 1.0) * 100.0
        }
        for (item in items) {
            val scheme = item["note"].asString.substringBefore("<br>")
            assertEquals(scheme, Math.round(gap(scheme) * 100) / 100.0, item["value"].asDouble, 1e-9)
        }
        assertEquals(items.map { it["value"].asDouble }, items.map { it["value"].asDouble }.sortedDescending())
        // 270.9822 direct over 264.0050 regular, both GROWTH, in the recorded file
        val absl = items.firstOrNull { it["note"].asString.startsWith("Aditya Birla Sun Life Nifty 50 Index Fund<br>") }
        if (absl != null) assertEquals(2.64, absl["value"].asDouble, 1e-9)
        assertTrue(items.all { it["label"].asString.length <= 17 && !it["label"].asString.contains("Index Fund") })
    }

    // ------------------------------------------------------------------ screeners on the real market history

    private val full = PackTesting.panel
    private val cuts = HashMap<Int, Panel>()
    /** The real history as it stood after its first [days] sessions. */
    private fun historyTo(days: Int) = cuts.getOrPut(days) {
        if (days == full.days) full
        else Panel(full.dates.take(days), full.symbols, Array(full.symbols.size) { full.adj[it].copyOf(days) }, Array(full.symbols.size) { full.ret[it].copyOf(days) },
            Array(full.symbols.size) { full.value[it].copyOf(days) }, Array(full.symbols.size) { full.volume[it].copyOf(days) })
    }
    private fun phoneOn(days: Int) = TermTesting.Fake(panel = historyTo(days), today = full.dates[days - 1].plusDays(1), pages = pages, webOn = true)

    @Test fun everyScreenDrawsItsMarketMapTrendMapAndTableFromRealHistory() {
        val indexTier = setOf("largecapmom", "midcapmom", "smallcapmom", "divleaders", "niftyrot")
        val noMatchOnLastDay = mutableListOf<String>()
        for (f in ScreenerPresets.ALL.filter { it.id !in indexTier }) {
            var days = full.days
            var json = run(f, fetch = phoneOn(days))
            // a screen nothing passes on the latest day still answers with the market map; its other visuals are checked on the last real session that had a match
            if (VisualCheck.missing(json, "quadrant") != null) {
                noMatchOnLastDay += f.id
                assertNull("/${f.id}", TermTesting.error(json))
                assertEquals("No stocks pass today", headline(json))
                assertNull(VisualCheck.missing(json, "screenmap"))
                assertEquals(0, TermTesting.viz(json, "screenmap").list("bins").sumOf { it["picks"].asInt })
                PackTesting.dump(json, "${f.id}_nomatch")
                while (VisualCheck.missing(json, "quadrant") != null) {
                    days--
                    assertTrue("/${f.id}: no session with a match in the last 300", days > full.days - 300)
                    json = run(f, fetch = phoneOn(days))
                }
            }
            PackTesting.assertVisuals(f, phoneOn(days))
            val p = historyTo(days)
            val scanned = Regex("""Scanned (\d+) liquid""").find(sub(json))!!.groupValues[1].toInt()
            val passed = Regex("""^(\d+) qualifying""").find(headline(json))!!.groupValues[1].toInt()
            val bins = TermTesting.viz(json, "screenmap").list("bins")
            assertEquals("/${f.id} picks", passed, bins.sumOf { it["picks"].asInt })
            assertTrue("/${f.id} scanned", bins.sumOf { it["count"].asInt } in 1..scanned)
            assertTrue("/${f.id}", bins.all { it["picks"].asInt <= it["count"].asInt })
            val rows = table(json)
            assertEquals("/${f.id}", minOf(passed, 12), rows.size)
            for (row in rows) assertEquals("/${f.id} ${row[0]}", "₹" + N.num(p.adj[p.of(row[0])!!][days - 1].toDouble()), row[1])
            assertFalse("/${f.id} prints a missing value as a number", json.contains("NaN"))
        }
        assertTrue("screens with no match on 11 Dec 2026: $noMatchOnLastDay", noMatchOnLastDay.size < 20)
    }

    @Test fun momentumScreenSignalsAreTheHistorysOwnReturns() {
        val d = full.days - 1
        fun back(sym: String, n: Int) = full.adj[full.of(sym)!!].let { (it[d].toDouble() / it[d - n].toDouble() - 1.0) * 100.0 }
        for ((id, n) in listOf("mom6m" to 126, "mom3m" to 63, "laggards" to 250)) {
            val json = run(screens.getValue(id), fetch = phoneOn(full.days))
            if (TermTesting.blocks(json).none { it["type"].asString == "table" }) continue
            for (row in table(json)) assertEquals("/$id ${row[0]}", N.pct(back(row[0], n)), row[2])
        }
        val leaders = table(run(screens.getValue("mom6m"), fetch = phoneOn(full.days)))
        assertTrue(leaders.isNotEmpty())
        assertEquals(leaders.map { it[0] }, leaders.map { it[0] }.sortedByDescending { back(it, 126) })
    }

    @Test fun indexTierScreensRankOnlyOfficialMembers() {
        val d = full.days - 1
        for ((id, list) in listOf("largecapmom" to "ind_nifty50list.csv", "midcapmom" to "ind_niftymidcap150list.csv", "smallcapmom" to "ind_niftysmallcap250list.csv", "divleaders" to "ind_niftydivopp50list.csv")) {
            val f = screens.getValue(id)
            PackTesting.assertVisuals(f, live())
            val json = run(f)
            val members = ExchangeFeeds.parseIndexConstituents(fx(list)).map { it.symbol }.toSet()
            val rows = table(json)
            assertTrue("/$id", rows.all { it[0] in members })
            val top = rows.first()[0]
            val sixMonths = full.adj[full.of(top)!!].let { (it[d].toDouble() / it[d - 126].toDouble() - 1.0) * 100.0 }
            assertEquals("/$id $top", N.pct(sixMonths), rows.first()[2])
            val found = Regex("""(\d+) of the (\d+) official""").find(sub(json))!!.groupValues
            assertEquals(members.size, found[2].toInt())
            assertEquals(found[1].toInt(), TermTesting.viz(json, "screenmap").list("bins").sumOf { it["count"].asInt })
            assertEquals(found[1].toInt(), members.count { full.of(it) != null && !full.adj[full.of(it)!!][d - 126].isNaN() && !full.adj[full.of(it)!!][d].isNaN() && !splitInYear(it) })
        }
    }

    /** A one-session fall of 30% or more (or a doubling) in the stored closes over the last year: a split or bonus they are not adjusted for. */
    private fun splitInYear(sym: String): Boolean {
        val d = full.days - 1
        return full.of(sym)?.let { s -> (d - 250..d).any { i -> val r = full.ret[s][i]; !r.isNaN() && (r <= -0.3f || r >= 1f) } } ?: false
    }

    @Test fun screensLeaveOutStocksWhoseClosesBreakOnASplit() {
        // KOTAKBANK's stored close goes from 2084.80 to 411.56 on 14 Jan 2026 (a 1:5 split); measured raw it would read as a 1-year crash
        val k = full.of("KOTAKBANK")!!; val day = full.dates.indexOf(LocalDate.of(2026, 1, 14))
        assertEquals(2084.80, full.adj[k][day - 1].toDouble(), 0.01); assertEquals(411.56, full.adj[k][day].toDouble(), 0.01)
        assertTrue(splitInYear("KOTAKBANK")); assertTrue(splitInYear("MCX")); assertFalse(splitInYear("INFY"))
        val json = run(screens.getValue("laggards"), fetch = phoneOn(full.days))
        val listed = table(json).map { it[0] }
        assertTrue(listed.none { splitInYear(it) })
        val note = TermTesting.blocks(json).first { it["type"].asString == "note" }["text"].asString
        assertTrue(note, note.contains("KOTAKBANK") && note.contains("MCX"))
        val nifty = run(screens.getValue("largecapmom"))
        assertTrue(table(nifty).none { it[0] == "KOTAKBANK" })
    }

    @Test fun niftyrotComparesNsesOwnIndexCloses() {
        val f = screens.getValue("niftyrot")
        PackTesting.assertVisuals(f, PackTesting.real())
        val json = run(f, fetch = PackTesting.real())
        val hist = PackTesting.indexHistory
        val lines = TermTesting.viz(json, "multiline")
        val start = LocalDate.parse(lines.getAsJsonArray("t")[0].asString)
        assertEquals("2026-12-11", lines.getAsJsonArray("t").last().asString)
        assertTrue(start.isAfter(LocalDate.of(2025, 12, 11)))
        for (name in listOf("Nifty 50", "Nifty Midcap 150", "Nifty Smallcap 250")) {
            val days = hist.getValue(name)
            val expected = days.last().close / days.first { it.date == start }.close * 100.0
            assertEquals(name, expected, lines.list("series").first { it["name"].asString == name }.getAsJsonArray("v").last().asDouble, 0.006)
        }
        val bars = TermTesting.viz(json, "groupbars")
        val year = bars.list("items").first { it["label"].asString == "1Y" }.getAsJsonArray("values").map { it.asDouble }
        val n50 = hist.getValue("Nifty 50")
        assertEquals(r1((n50.last().close / n50[n50.size - 251].close - 1.0) * 100.0), year[0], 1e-9)
        // no web is needed and none is used
        val offline = TermTesting.Fake(indices = hist, webOn = false)
        assertNull(TermTesting.error(run(f, fetch = offline)))
        assertTrue(offline.asked.isEmpty())
    }

    @Test fun marketMapBinsCountEveryStockOnceAndNeverStraddleTheRule() {
        val vols = ExchangeFeeds.parseCmVoltCsv(fx("CMVOLT_11122026.CSV")).map { it.annualVolPct }
        for (cut in listOf(42.0, 26.0, 5.0, 400.0)) {
            val picks = vols.filter { it >= cut }
            val bins = com.quantonedge.app.ai.term.ScreenMap.bins(vols, picks, anchor = cut)
            assertEquals("cut $cut", vols.size, bins.sumOf { it.getValue("count") as Int })
            assertEquals("cut $cut", picks.size, bins.sumOf { it.getValue("picks") as Int })
            val edges = bins.map { it.getValue("x0") as Double to it.getValue("x1") as Double }
            assertTrue("cut $cut", edges.all { it.first < it.second })
            assertEquals("cut $cut", edges.drop(1).map { it.first }, edges.dropLast(1).map { it.second })
            // every bin that holds a pick lies wholly at or beyond the cut-off, and every other bin wholly before it
            for (b in bins) {
                val x0 = b.getValue("x0") as Double; val x1 = b.getValue("x1") as Double
                if (b.getValue("picks") as Int > 0) assertTrue("cut $cut: $b", x0 >= cut - 1e-9 && b.getValue("picks") == b.getValue("count"))
                else assertTrue("cut $cut: $b", x1 <= cut + 1e-9 || b.getValue("count") == 0)
            }
            // no end bin is a sliver, unless its inner edge is the rule itself
            if (edges.size > 3) {
                val step = edges[1].second - edges[1].first
                assertTrue("cut $cut: $edges", edges.first().let { it.second - it.first >= step / 2 - 1e-9 || Math.abs(it.second - cut) < 1e-9 })
                assertTrue("cut $cut: $edges", edges.last().let { it.second - it.first >= step / 2 - 1e-9 || Math.abs(it.first - cut) < 1e-9 })
            }
            assertTrue("cut $cut: the axis reaches the rule",edges.first().first <= cut && edges.last().second >= cut || picks.isEmpty() || picks.size == vols.size)
        }
        assertTrue(com.quantonedge.app.ai.term.ScreenMap.bins(listOf(7.0), listOf(7.0)).isEmpty())
        assertTrue(com.quantonedge.app.ai.term.ScreenMap.bins(listOf(7.0, 7.0, 7.0)).isEmpty())
    }

    // ------------------------------------------------------------------ no data, no card

    @Test fun withNothingToReadEveryCommandSaysWhatIsMissing() {
        val dead = PackTesting.real()
        for (f in InstitutionalFlowsFeatures.ALL + listOf(DeliveryFeature, BseFilingsFeature, AmfiNavFeature) + ScreenerPresets.ALL.filter { it.id.endsWith("mom") || it.id == "divleaders" }) {
            val json = run(f, fetch = dead)
            assertTrue("/${f.id} must say what is missing", TermTesting.error(json)!!.length > 20)
            assertTrue("/${f.id} INFY", TermTesting.error(run(f, "INFY", dead))!!.isNotBlank())
        }
        val noHistory = TermTesting.Fake(webOn = true)
        for (f in ScreenerPresets.ALL) {
            val json = TermTesting.card(run(f, fetch = noHistory))
            assertTrue("/${f.id}", json["error"].asString.contains("/data 3y"))
            assertEquals("/${f.id}", "/data 3y", json.getAsJsonArray("actions")[0].asString)
        }
    }

    @Test fun garbledRepliesNeverThrow() {
        val bhav = fx("sec_bhavdata_full_11122026.csv")
        for (bad in listOf("<html>Access denied</html>", bhav.take(bhav.length / 2), "{\"data\":[{}]}", "<?xml version=\"1.0\"?><rss><channel><item/></channel></rss>"))
            for (f in InstitutionalFlowsFeatures.ALL + listOf(DeliveryFeature, BseFilingsFeature, AmfiNavFeature)) for (arg in listOf("") + f.visuals.map { it.arg }.distinct())
                assertTrue("/${f.id} on ${bad.take(20)}", run(f, arg, PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad))).isNotBlank())
    }

    @Test fun syncStaysAStatusUtilityWithNoChart() {
        assertTrue(SyncFeature.visuals.isEmpty())
    }
}

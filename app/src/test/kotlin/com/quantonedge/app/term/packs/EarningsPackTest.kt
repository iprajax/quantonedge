package com.quantonedge.app.term.packs

import com.quantonedge.app.Stock
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.ai.term.packs.EarningsBoard
import com.quantonedge.app.ai.term.packs.EarningsBoardCalFeature
import com.quantonedge.app.ai.term.packs.EarningsCostMixFeature
import com.quantonedge.app.ai.term.packs.EarningsData
import com.quantonedge.app.ai.term.packs.EarningsEpsTrendFeature
import com.quantonedge.app.ai.term.packs.EarningsFilingRushFeature
import com.quantonedge.app.ai.term.packs.EarningsMarginTrendFeature
import com.quantonedge.app.ai.term.packs.EarningsPack
import com.quantonedge.app.ai.term.packs.EarningsProfitBridgeFeature
import com.quantonedge.app.ai.term.packs.EarningsQoqFeature
import com.quantonedge.app.ai.term.packs.EarningsSalesGrowthFeature
import com.quantonedge.app.ai.term.packs.EarningsSeasonFeature
import com.quantonedge.app.ai.term.packs.EarningsVsFeature
import com.quantonedge.app.ai.term.packs.EarningsWireFeature
import com.quantonedge.app.ai.term.packs.EarningsYoyFeature
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth

/**
 * The earnings pack against recorded NSE responses (src/test/resources/packs/earnings, see its README.txt):
 * filing lists and XBRL results documents of INFY, TCS, HDFCBANK and BAJFINANCE, the board-meeting list,
 * the event calendar and the market-wide results-filing lists. Expected figures are the ones in those documents.
 */
class EarningsPackTest {
    private fun fx(name: String) = PackTesting.fixture("earnings", name)
    private fun has(name: String) = File("src/test/resources/packs/earnings/$name").exists()

    /** Every recorded results document of [symbol], keyed by the file name its row on NSE's filing list points at. */
    private fun documents(symbol: String): Map<String, String> =
        (EarningsData.parseList(fx("list_$symbol.json")) + if (has("older_$symbol.json")) EarningsData.parseOlder(fx("older_$symbol.json")) else emptyList())
            .filter { it.consolidated }
            .mapNotNull { r -> "x_${symbol}_${YearMonth.from(r.end)}.xml".takeIf(::has)?.let { r.url.substringAfterLast('/') to fx(it) } }.toMap()

    private fun company(vararg symbols: String) = PackTesting.real(
        nse = symbols.flatMap { s ->
            listOfNotNull("integrated-filing-results?index=equities&symbol=$s&" to fx("list_$s.json"),
                "older_$s.json".takeIf(::has)?.let { "corporates-financial-results?index=equities&period=Quarterly&symbol=$s&" to fx(it) })
        }.toMap(),
        pages = symbols.flatMap { documents(it).toList() }.toMap())

    private fun market(holdings: List<Stock.Holding> = emptyList(), watched: List<String> = emptyList()) = PackTesting.real(
        nse = mapOf(
            "corporate-board-meetings?index=equities&from_date=07-12-2026&to_date=03-01-2027" to fx("board_meetings.json"),
            "event-calendar?index=equities&from_date=01-10-2026&to_date=02-01-2027" to fx("event_calendar.json"),
            "integrated-filing-results?index=equities&from_date=05-12-2026&to_date=12-12-2026" to fx("filings_week.json"),
            "integrated-filing-results?index=equities&from_date=12-11-2026&to_date=12-12-2026" to fx("filings_month.json"),
        ),
        pages = File("src/test/resources/packs/earnings").listFiles { f -> f.name.startsWith("wire_") }.orEmpty().associate { it.name.removePrefix("wire_").removeSuffix(".xml") to it.readText() },
        holdings = holdings, watched = watched)

    private fun run(f: Feature, arg: String, fetch: com.quantonedge.app.ai.term.Fetch) = runBlocking { f.run(arg, fetch) }
    private fun items(json: String, type: String, key: String = "items") = TermTesting.viz(json, type).getAsJsonArray(key).map { it.asJsonObject }
    private fun block(json: String, type: String) = TermTesting.blocks(json).first { it["type"].asString == type }
    private fun headline(json: String) = TermTesting.card(json).getAsJsonObject("card")["headline"].asString
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString

    // ------------------------------------------------------------------ reading the filings

    @Test fun readsACompanyQuarterFromItsFiling() {
        val q = EarningsData.parse(fx("x_INFY_2026-09.xml"))!!
        assertEquals(LocalDate.of(2026, 9, 30), q.end)
        assertEquals("Q2 FY27", q.label)
        assertTrue(q.consolidated)
        assertEquals(EarningsData.Layout.COMPANY, q.layout)
        assertEquals(49244.0, q.revenue, 0.5)
        assertEquals(848.0, q.otherIncome, 0.5)
        assertEquals(25483.0, q.cost("Employees"), 0.5)
        assertEquals(12072.0, q.cost("Other expenses"), 0.5)
        assertEquals(1359.0, q.cost("Depreciation"), 0.5)
        assertEquals(115.0, q.cost("Interest"), 0.5)
        assertEquals(11063.0, q.pbt, 0.5)
        assertEquals(3225.0, q.tax, 0.5)
        assertEquals(7838.0, q.profit, 0.5)
        assertEquals(7823.0, q.owners!!, 0.5)
        assertEquals(19.32, q.eps!!, 0.001)
        // the lines add up: income − costs + one-offs = pre-tax profit
        assertEquals(q.pbt, q.income - q.totalCosts + q.exceptional, 0.01)
        assertEquals(15.92, q.netMargin!!, 0.01)
    }

    @Test fun readsABankAndALender() {
        val bank = EarningsData.parse(fx("x_HDFCBANK_2026-09.xml"))!!
        assertEquals(EarningsData.Layout.BANK, bank.layout)
        assertEquals(95131.6, bank.revenue, 0.1)
        assertEquals(129358.7, bank.income, 0.1)
        assertEquals(50667.4, bank.cost("Interest paid"), 0.1)
        assertEquals(4209.0, bank.cost("Provisions"), 0.1)
        assertEquals(-837.1, bank.exceptional, 0.1)
        assertEquals(27825.5, bank.pbt, 0.1)
        assertEquals(20700.0, bank.profit, 0.1)
        assertEquals(13.43, bank.eps!!, 0.001)
        assertEquals(bank.pbt, bank.income - bank.totalCosts + bank.exceptional, 0.01)

        val lender = EarningsData.parse(fx("x_BAJFINANCE_2026-06.xml"))!!
        assertEquals(EarningsData.Layout.LENDER, lender.layout)
        assertEquals(23165.5, lender.revenue, 0.1)
        assertEquals(7942.1, lender.cost("Interest paid"), 0.1)
        assertEquals(1993.4, lender.cost("Loan losses"), 0.1)
        assertEquals(8143.9, lender.pbt, 0.1)
        assertEquals(6080.6, lender.profit, 0.1)
        assertEquals(5.1, lender.afterTaxOther, 0.1)
        assertEquals(9.62, lender.eps!!, 0.001)
    }

    @Test fun aPageThatIsNotAFilingIsNotAQuarter() {
        assertNull(EarningsData.parse(""))
        assertNull(EarningsData.parse("<html><body>Access Denied</body></html>".repeat(20)))
    }

    @Test fun nineQuartersOnOneBasisUsingTheOlderListForTheEarliest() = runBlocking {
        val f = company("INFY")
        val refs = EarningsData.filings("INFY", f, 9)!!
        assertEquals(9, refs.size)
        assertTrue(refs.all { it.consolidated })
        assertEquals(LocalDate.of(2026, 9, 30), refs.first().end)
        assertEquals(LocalDate.of(2024, 9, 30), refs.last().end)
        assertEquals(LocalDateTime.of(2026, 10, 23, 20, 16), refs.first().at)
        assertEquals(1, f.asked.count { it.startsWith("nse:corporates-financial-results") })
        assertNull(EarningsData.filings("INFY", PackTesting.real(), 9))
    }

    // ------------------------------------------------------------------ one company

    @Test fun qoqDrawsSixQuartersAndTheLineByLineChange() {
        val f = company("INFY")
        PackTesting.assertVisuals(EarningsQoqFeature, f)
        val json = run(EarningsQoqFeature, "infy", f)
        val bars = items(json, "combo")
        assertEquals(6, bars.size)
        val last = bars.last()
        assertEquals("Q2 FY27", last["label"].asString)
        assertEquals(49244.0, last.getAsJsonArray("bars")[0].asDouble, 0.5)
        assertEquals(7838.0, last.getAsJsonArray("bars")[1].asDouble, 0.5)
        assertEquals(2.1, last.getAsJsonArray("lines")[0].asDouble, 0.05)      // 49,244 against 48,211 the quarter before
        assertEquals(0.8, last.getAsJsonArray("lines")[1].asDouble, 0.05)      // 7,838 against 7,775
        assertEquals("+2.1% revenue · +0.8% profit", headline(json))
        val change = items(json, "divbars").associate { it["label"].asString to it }
        assertEquals("flat", change.getValue("Employees")["tone"].asString)
        assertEquals("up", change.getValue("Net profit")["tone"].asString)
        assertEquals(6, block(json, "table").getAsJsonArray("rows").size())
        assertTrue(summary(json), summary(json).contains("₹49,244 Cr"))
    }

    @Test fun yoyComparesWithTheSameQuarterLastYear() {
        val f = company("INFY")
        PackTesting.assertVisuals(EarningsYoyFeature, f)
        val json = run(EarningsYoyFeature, "INFY", f)
        val bars = items(json, "combo")
        assertEquals(5, bars.size)
        assertEquals(44490.0, bars.last().getAsJsonArray("bars")[0].asDouble, 0.5)   // Q2 FY26
        assertEquals(49244.0, bars.last().getAsJsonArray("bars")[1].asDouble, 0.5)
        assertEquals(10.7, bars.last().getAsJsonArray("lines")[0].asDouble, 0.05)
        assertEquals(6.3, bars.last().getAsJsonArray("lines")[1].asDouble, 0.05)
        assertEquals("+10.7% revenue · +6.3% profit", headline(json))
    }

    @Test fun salesGrowthSaysWhenGrowthIsSlowing() {
        val f = company("INFY")
        PackTesting.assertVisuals(EarningsSalesGrowthFeature, f)
        val json = run(EarningsSalesGrowthFeature, "INFY", f)
        assertEquals(9, items(json, "combo").size)
        // +10.7% now against +14.0% the quarter before (48,211 on 42,279)
        assertEquals("Slowing", block(json, "verdict")["badge"].asString)
        // four quarters: 49,244 + 48,211 + 46,402 + 45,479
        assertTrue(summary(json), summary(json).contains("last 12 months ₹1,89,336 Cr"))
        val jaws = TermTesting.viz(json, "multiline").getAsJsonArray("series")
        assertEquals(2, jaws.size())
        assertEquals(10.7, jaws[0].asJsonObject.getAsJsonArray("v").last().asDouble, 0.05)
    }

    @Test fun marginTrendShowsThreeMarginsAndTheYearsShift() {
        val f = company("INFY")
        PackTesting.assertVisuals(EarningsMarginTrendFeature, f)
        val json = run(EarningsMarginTrendFeature, "INFY", f)
        val series = TermTesting.viz(json, "multiline").getAsJsonArray("series").map { it.asJsonObject }
        assertEquals(listOf("Operating", "Pre-tax", "Net"), series.map { it["name"].asString })
        assertEquals(23.74, series[0].getAsJsonArray("v").last().asDouble, 0.01)     // (49,244 − 25,483 − 12,072) ÷ 49,244
        assertEquals(22.47, series[1].getAsJsonArray("v").last().asDouble, 0.01)
        assertEquals(15.92, series[2].getAsJsonArray("v").last().asDouble, 0.01)
        // the year's shift: Q2 FY26 beside Q2 FY27 for each margin; net margin was 7,375 ÷ 44,490
        val pairs = items(json, "combo")
        assertEquals(listOf("Operating", "Pre-tax", "Net"), pairs.map { it["label"].asString })
        assertEquals(16.6, pairs[2].getAsJsonArray("bars")[0].asDouble, 0.05)
        assertEquals(15.9, pairs[2].getAsJsonArray("bars")[1].asDouble, 0.05)
    }

    @Test fun epsTrendAddsFourQuartersForTheTwelveMonthFigure() {
        val f = company("INFY")
        PackTesting.assertVisuals(EarningsEpsTrendFeature, f)
        val json = run(EarningsEpsTrendFeature, "INFY", f)
        val last = items(json, "combo").last()
        assertEquals(19.32, last.getAsJsonArray("bars")[0].asDouble, 0.001)
        assertEquals(75.69, last.getAsJsonArray("lines")[0].asDouble, 0.001)          // 19.32 + 19.19 + 21.01 + 16.17
        assertEquals("₹19.32 EPS", headline(json))
    }

    @Test fun epsFiledBeforeABonusIsRestatedForIt() {
        val f = company("INFY")
        val series = runBlocking { com.quantonedge.app.ai.term.packs.EarningsDesk.company("INFY", f, "epstrend").series!! }
        val q = series.latest; val earlier = series.chrono.filter { it.eps != null }.dropLast(1).last()
        // a hypothetical 1:1 bonus that went ex the day before the latest filing: only the quarters filed before it change
        val ex = q.filed!!.toLocalDate().minusDays(1)
        val bonus = com.quantonedge.app.ai.data.SplitAdjust.Action("INFY", ex, 2.0, "Bonus 1:1")
        val json = EarningsEpsTrendFeature.card(series, listOf(bonus))
        val bars = items(json, "combo")
        assertEquals(19.32, bars.last().getAsJsonArray("bars")[0].asDouble, 0.001)
        assertEquals(earlier.eps!! / 2, bars[bars.size - 2].getAsJsonArray("bars")[0].asDouble, 0.01)
        assertTrue(TermTesting.blocks(json).any { it["type"].asString == "note" && it["text"].asString.contains("restated for Bonus 1:1") })
        // without a record the figures are as filed, and the note says NSE shows none
        val plain = EarningsEpsTrendFeature.card(series)
        assertEquals(earlier.eps!!, items(plain, "combo").let { it[it.size - 2] }.getAsJsonArray("bars")[0].asDouble, 0.01)
    }

    @Test fun profitBridgeWalksFromRevenueToProfitWithTwoDownloads() {
        val f = company("INFY")
        PackTesting.assertVisuals(EarningsProfitBridgeFeature, f)
        val asked = f.asked.count { it.startsWith("get:") }
        assertEquals("only the latest quarter and the year-ago quarter are downloaded", 2, asked)
        val json = run(EarningsProfitBridgeFeature, "INFY", f)
        val bridges = TermTesting.blocks(json).filter { it["type"].asString == "viz" && it["viz"].asString == "bridge" }.map { b -> b.getAsJsonObject("data").getAsJsonArray("steps").map { it.asJsonObject } }
        assertEquals(2, bridges.size)
        val steps = bridges[0]
        assertEquals("Revenue", steps.first()["label"].asString)
        assertEquals(49244.0, steps.first()["value"].asDouble, 0.5)
        assertEquals(-3225.0, steps.first { it["label"].asString == "Tax" }["value"].asDouble, 0.5)
        assertEquals(7838.0, steps.last()["value"].asDouble, 0.5)
        fun deltas(b: List<com.google.gson.JsonObject>) = b.filter { it["kind"].asString == "delta" }.sumOf { it["value"].asDouble }
        // the bridge closes: the first bar plus every step equals the last bar
        assertEquals(steps.last()["value"].asDouble, steps.first()["value"].asDouble + deltas(steps), 1.0)
        // the year's walk: from 7,375 (Q2 FY26) to 7,838; revenue added 49,244 − 44,490 and the steps add up to the change
        val walk = bridges[1]
        assertEquals("Q2 FY26 profit", walk.first()["label"].asString)
        assertEquals(7375.0, walk.first()["value"].asDouble, 0.5)
        assertEquals(4754.0, walk.first { it["label"].asString == "Revenue" }["value"].asDouble, 0.5)
        assertEquals(7838.0, walk.last()["value"].asDouble, 0.5)
        assertEquals(463.0, deltas(walk), 1.5)
    }

    @Test fun profitBridgeReadsABank() {
        val f = company("HDFCBANK")
        val json = run(EarningsProfitBridgeFeature, "HDFCBANK", f)
        PackTesting.dump(json, "profitbridge_HDFCBANK")
        val steps = items(json, "bridge", "steps")
        assertEquals("Interest earned", steps.first()["label"].asString)
        assertEquals(95131.6, steps.first()["value"].asDouble, 0.1)
        assertEquals(-4209.0, steps.first { it["label"].asString == "Provisions" }["value"].asDouble, 0.1)
        assertEquals(20700.0, steps.last()["value"].asDouble, 0.1)
        assertTrue(headline(json), headline(json).startsWith("₹20,700 Cr"))
    }

    @Test fun costMixSplitsEachHundredRupeesOfRevenue() {
        val f = company("INFY")
        PackTesting.assertVisuals(EarningsCostMixFeature, f)
        val json = run(EarningsCostMixFeature, "INFY", f)
        val data = TermTesting.viz(json, "combo")
        val names = data.getAsJsonArray("bars").map { it.asString }
        val last = data.getAsJsonArray("items").last().asJsonObject.getAsJsonArray("bars").map { it.asDouble }
        assertEquals(51.75, last[names.indexOf("Employees")], 0.01)                   // 25,483 ÷ 49,244
        assertEquals(100.0, last.sum(), 0.05)
        assertTrue(data["stacked"].asBoolean)
    }

    @Test fun earnVsPutsTwoCompaniesSideBySide() {
        val f = company("INFY", "TCS")
        PackTesting.assertVisuals(EarningsVsFeature, f)
        for (arg in listOf("INFY vs TCS", "infy, tcs", "INFY and TCS")) {
            val json = run(EarningsVsFeature, arg, f)
            assertNull(arg, TermTesting.error(json))
            assertEquals(listOf("INFY", "TCS"), TermTesting.viz(json, "multiline").getAsJsonArray("series").map { it.asJsonObject["name"].asString })
            val last = items(json, "combo").last().getAsJsonArray("bars").map { it.asDouble }
            assertEquals(10.7, last[0], 0.05)       // INFY 49,244 on 44,490
            assertEquals(11.2, last[1], 0.05)       // TCS 73,188 on 65,799
        }
        assertNotNull(TermTesting.error(run(EarningsVsFeature, "INFY", f)))
        assertNotNull(TermTesting.error(run(EarningsVsFeature, "INFY INFY", f)))
    }

    // ------------------------------------------------------------------ the market's calendar

    @Test fun boardCalendarCountsEachMeetingOnceByPurpose() {
        val f = market()
        PackTesting.assertVisuals(EarningsBoardCalFeature, f)
        val meetings = EarningsBoard.meetings(fx("board_meetings.json"))
        assertEquals(44, meetings.size)                                               // 86 rows, 44 company-dates
        assertEquals(16, meetings.count { it.date >= PackTesting.TODAY })
        assertEquals(EarningsBoard.Kind.DIVIDEND, meetings.first { it.symbol == "CANFINHOME" }.kind)
        assertEquals("ESOP", meetings.first { it.symbol == "HEGRAPHITE" }.purpose)
        assertEquals(EarningsBoard.Kind.FUNDS, meetings.first { it.symbol == "HDBFS" }.kind)
        assertEquals(EarningsBoard.Kind.RESULTS, meetings.first { it.symbol == "CRYSTALCP" }.kind)
        val json = run(EarningsBoardCalFeature, "", f)
        assertEquals("16 board meetings ahead", headline(json))
        assertEquals(16.0, items(json, "donut").sumOf { it["value"].asDouble }, 0.0)
        val days = items(json, "weekstrip", "days")
        assertEquals(44, days.sumOf { d -> d.getAsJsonObject("counts").entrySet().sumOf { it.value.asInt } })
        val dividends = run(EarningsBoardCalFeature, "dividend", f)
        assertTrue(block(dividends, "table").getAsJsonArray("rows").all { it.asJsonObject.getAsJsonArray("cells")[2].asString.contains("Dividend", true) })
    }

    @Test fun seasonCountsEachCompanyOnItsResultsDay() {
        val f = market()
        PackTesting.assertVisuals(EarningsSeasonFeature, f)
        val json = run(EarningsSeasonFeature, "", f)
        // the fixture keeps the companies whose symbol starts with I or T: 234 of them held a results meeting, all before today
        assertTrue(summary(json), summary(json).contains("234 of 234 companies (100.0%)"))
        val days = items(json, "combo")
        assertEquals(234, days.sumOf { it.getAsJsonArray("bars")[0].asInt })
        assertEquals(100.0, days.last().getAsJsonArray("lines")[0].asDouble, 0.0)
        assertEquals(30, days.maxOf { it.getAsJsonArray("bars")[0].asInt })           // 5 November
        assertTrue(summary(json).contains("5 Nov with 30 companies"))
    }

    @Test fun wireListsWhoFiledAndReadsTheBestKnown() {
        val f = market()
        PackTesting.assertVisuals(EarningsWireFeature, f)
        val json = run(EarningsWireFeature, "", f)
        assertEquals("71 companies filed results", headline(json))
        assertTrue(summary(json), summary(json).contains("(5 first filings, 66 revised)"))
        val days = items(json, "weekstrip", "days")
        assertEquals(71, days.sumOf { d -> d.getAsJsonObject("counts").entrySet().sumOf { it.value.asInt } })
        val rows = block(json, "table").getAsJsonArray("rows").map { it.asJsonObject.getAsJsonArray("cells").map { c -> c.asString } }
        assertTrue(rows.isNotEmpty())
        // every company whose figures are shown was read from its own filing, and only those documents were downloaded
        val got = f.asked.filter { it.startsWith("get:") }.distinct()
        assertTrue(got.size <= 6)
        assertTrue(got.all { it.contains("nsearchives.nseindia.in/corporate/xbrl/") })
    }

    @Test fun filingRushBucketsFilingsByHourAndLeavesOutTheCutDay() {
        val f = market()
        PackTesting.assertVisuals(EarningsFilingRushFeature, f)
        val json = run(EarningsFilingRushFeature, "", f)
        // 72 recorded rows; NSE had more than it sent, so the oldest day (12 Nov, 2 rows) is incomplete and left out: 70
        val hours = items(json, "combo")
        assertEquals(70, hours.sumOf { it.getAsJsonArray("bars")[0].asInt })
        assertEquals(100.0, hours.last().getAsJsonArray("lines")[0].asDouble, 0.0)
        // 37 after the close, 26 on a weekend, 1 before the open, 6 in market hours → 64 of 70 outside market hours
        assertEquals("91.4% land outside market hours", headline(json))
        assertEquals("52.9% after close", block(json, "verdict")["badge"].asString)
        assertEquals("weekend", EarningsFilingRushFeature.timing(LocalDateTime.of(2026, 11, 14, 17, 0)))
        assertEquals("before", EarningsFilingRushFeature.timing(LocalDateTime.of(2026, 12, 11, 9, 14)))
        assertEquals("market", EarningsFilingRushFeature.timing(LocalDateTime.of(2026, 12, 11, 15, 29)))
        assertEquals("after", EarningsFilingRushFeature.timing(LocalDateTime.of(2026, 12, 11, 15, 30)))
    }

    // ------------------------------------------------------------------ when there is nothing to show

    @Test fun everyCommandAnswersPlainlyWhenNseIsUnreachable() {
        val dead = PackTesting.real()
        for (f in EarningsPack.features) {
            val arg = f.visuals.first().arg
            val json = run(f, arg, dead)
            assertNotNull("/${f.id} must say it has no data", TermTesting.error(json))
            assertFalse("/${f.id} must not show a card", TermTesting.card(json).has("card"))
        }
    }

    @Test fun garbledRepliesNeverThrow() {
        for (bad in listOf("<html>Access denied</html>", "{\"data\":[{}]}", "{\"data\":[{\"symbol\":\"INFY\",\"xbrl\":\"https://nsearchives.nseindia.com/x.xml\"", "[{}]"))
            for (f in EarningsPack.features) for (arg in f.visuals.map { it.arg }.distinct())
                assertTrue("/${f.id} on $bad", run(f, arg, PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad))).isNotBlank())
    }

    @Test fun companyCommandsAskWhichCompanyAndRejectUnknownNames() {
        val f = company("INFY")
        for (c in EarningsPack.features.filter { it.visuals.first().arg.isNotBlank() }) {
            assertTrue("/${c.id}", TermTesting.error(run(c, "", f)).orEmpty().isNotBlank())
            assertTrue("/${c.id}", TermTesting.error(run(c, "no such company zzz", f)).orEmpty().isNotBlank())
        }
        // listed, but NSE has no filing rows for it
        assertTrue(TermTesting.error(run(EarningsQoqFeature, "TCS", f)).orEmpty().contains("NSE"))
    }

    @Test fun aFilingThatCannotBeReadIsLeftOutNotGuessed() {
        // the filing list answers but only two of the documents download
        val docs = documents("INFY").toList().take(2).toMap()
        val f = PackTesting.real(nse = mapOf("integrated-filing-results?index=equities&symbol=INFY&" to fx("list_INFY.json")), pages = docs)
        val json = run(EarningsQoqFeature, "INFY", f)
        assertNull(TermTesting.error(json))
        assertEquals(2, items(json, "combo").size)
        val none = PackTesting.real(nse = mapOf("integrated-filing-results?index=equities&symbol=INFY&" to fx("list_INFY.json")))
        assertTrue(TermTesting.error(run(EarningsQoqFeature, "INFY", none)).orEmpty().contains("couldn't read"))
    }

    // ------------------------------------------------------------------ privacy and wiring

    @Test fun holdingsAndWatchListNeverLeaveThePhone() {
        val mine = listOf(Stock.Holding("KOTAKBANK", 7.0, 1800.0, 12600.0, 1900.0), Stock.Holding("ZZPRIVATE", 3.0, 10.0, 30.0, 11.0))
        val f = market(holdings = mine, watched = listOf("GAIL", "YYWATCHED"))
        val board = run(EarningsBoardCalFeature, "", f)
        run(EarningsSeasonFeature, "", f); run(EarningsWireFeature, "", f); run(EarningsFilingRushFeature, "", f)
        for (q in f.asked) for (secret in listOf("KOTAKBANK", "ZZPRIVATE", "GAIL", "YYWATCHED")) assertFalse("$secret in $q", q.contains(secret))
        // they are still marked on the card, from the public list
        val rows = block(board, "table").getAsJsonArray("rows").map { it.asJsonObject }
        assertTrue(rows.first { it.getAsJsonArray("cells")[1].asString.endsWith("KOTAKBANK") }["highlight"].asBoolean)
        assertTrue(rows.first { it.getAsJsonArray("cells")[1].asString.endsWith("GAIL") }["highlight"].asBoolean)
    }

    @Test fun commandsAreRegisteredAndPlainQuestionsReachThem() {
        assertEquals(listOf("qoq", "yoy", "salesgrowth", "margintrend", "epstrend", "profitbridge", "costmix", "earnvs", "boardcal", "earnseason", "resultswire", "filingrush"),
            EarningsPack.features.map { it.id })
        for (f in EarningsPack.features) assertEquals(f, Terminal.find(f.id))
        assertEquals("profitbridge" to "INFY", Terminal.match("profit bridge for INFY")?.let { it.first.id to it.second })
        assertEquals("costmix" to "Infosys", Terminal.match("cost structure of Infosys")?.let { it.first.id to it.second })
        assertEquals("margintrend" to "TCS", Terminal.match("margin trend of TCS")?.let { it.first.id to it.second })
        assertEquals("epstrend" to "TCS", Terminal.match("eps trend for TCS")?.let { it.first.id to it.second })
        assertEquals("earnseason", Terminal.match("how is the results season going")?.first?.id)
        assertEquals("boardcal", Terminal.match("board meetings this week")?.first?.id)
    }
}

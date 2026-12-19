package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.packs.CorpActionsBonuses
import com.quantonedge.app.ai.term.packs.CorpActionsBuybacks
import com.quantonedge.app.ai.term.packs.CorpActionsData
import com.quantonedge.app.ai.term.packs.CorpActionsData.Kind
import com.quantonedge.app.ai.term.packs.CorpActionsDivCal
import com.quantonedge.app.ai.term.packs.CorpActionsDivGrowth
import com.quantonedge.app.ai.term.packs.CorpActionsDivHistory
import com.quantonedge.app.ai.term.packs.CorpActionsDivYield
import com.quantonedge.app.ai.term.packs.CorpActionsExDates
import com.quantonedge.app.ai.term.packs.CorpActionsPack
import com.quantonedge.app.ai.term.packs.CorpActionsPayouts
import com.quantonedge.app.ai.term.packs.CorpActionsRights
import com.quantonedge.app.ai.term.packs.CorpActionsSplits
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

/** Every command of the corporate-actions pack against NSE responses recorded on 2026-12-12 (see resources/packs/corpactions/README.txt). */
class CorpActionsPackTest {
    private fun fx(name: String) = PackTesting.fixture("corpactions", name)
    private val actionsPath = "corporates-corporateActions?index=equities&"

    /** Keys are the exact request paths the pack makes on 2026-12-12, so a changed window or path stops matching its recording. */
    private fun fetch() = PackTesting.real(nse = linkedMapOf(
        actionsPath + "symbol=INFY&from_date=12-12-2016&to_date=10-02-2027" to fx("ca_infy.json"),
        actionsPath + "symbol=KOTAKBANK&from_date=12-12-2016&to_date=10-02-2027" to fx("ca_kotakbank.json"),
        actionsPath + "from_date=09-11-2026&to_date=16-01-2027" to fx("ca_near.json"),
        actionsPath + "from_date=21-11-2025&to_date=10-02-2027" to fx("ca_year.json"),
        "corporate-board-meetings?index=equities&from_date=12-12-2026&to_date=16-01-2027" to fx("board_meetings.json"),
        "NextApi/apiClient/indexTrackerApi?functionName=getIndicesHeatMap&&index=NIFTY%2050" to fx("heat_nifty50.json"),
    ))

    private fun run(f: Feature, arg: String = "") = runBlocking { f.run(arg, fetch()) }
    private fun items(json: String, viz: String, key: String = "items") = TermTesting.viz(json, viz).getAsJsonArray(key).map { it.asJsonObject }
    private fun JsonObject.str(k: String) = get(k).asString
    private fun JsonObject.num(k: String) = get(k).asDouble
    private fun tables(json: String) = TermTesting.blocks(json).filter { it["type"].asString == "table" }
    private fun cells(json: String) = tables(json).flatMap { t -> t.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } } }
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString
    private fun headline(json: String) = TermTesting.card(json).getAsJsonObject("card").let { it["headline"].asString + " | " + it["sub"].asString }

    /** The latest session's average traded price in the shared real panel: traded value ÷ shares traded. */
    private fun price(symbol: String, on: LocalDate = PackTesting.panel.dates.last()): Double {
        val p = PackTesting.panel; val s = p.of(symbol)!!; val d = p.dates.indexOf(on)
        return p.value[s][d].toDouble() / p.volume[s][d]
    }

    @Test fun readsNseRowsIntoTypedActions() {
        val infy = CorpActionsData.parse(fx("ca_infy.json"))!!
        assertEquals(24, infy.size)
        val agm2018 = infy.single { it.ex == LocalDate.of(2018, 6, 14) }     // "Annual General Meeting/ Final Dividend Rs 20.50 Per Shar/ Special Dividend - Rs 10 Per Share"
        assertEquals(listOf(CorpActionsData.Part("Final", 20.5), CorpActionsData.Part("Special", 10.0)), agm2018.parts)
        assertEquals(13.0, infy.single { it.ex == LocalDate.of(2017, 10, 31) && it.kind == Kind.DIVIDEND }.perShare, 1e-9)     // "Rs 13/- Per Share (Purpose Revised)"
        val bonus = infy.single { it.kind == Kind.BONUS }
        assertEquals(1 to 1, bonus.ratio); assertEquals(2.0, bonus.factor, 1e-9); assertEquals(LocalDate.of(2018, 9, 5), bonus.record)
        assertEquals(2, infy.count { it.kind == Kind.BUYBACK })
        assertEquals(2.0, CorpActionsData.factorAfter(infy, LocalDate.of(2018, 6, 14), LocalDate.of(2026, 12, 12)), 1e-9)
        assertEquals(1.0, CorpActionsData.factorAfter(infy, LocalDate.of(2018, 9, 4), LocalDate.of(2026, 12, 12)), 1e-9)

        val year = CorpActionsData.parse(fx("ca_year.json"))!!
        val split = year.single { it.symbol == "KOTAKBANK" && it.kind == Kind.SPLIT }     // "From Rs 5/- Per Share To Re 1/- Per Share"
        assertEquals(5.0 to 1.0, split.faces); assertEquals(5.0, split.factor, 1e-9)
        val rights = year.single { it.symbol == "NATCOPHARM" && it.kind == Kind.RIGHTS }     // "Rights 2:21 @ Premium Rs 748/-", face value 2
        assertEquals(2 to 21, rights.ratio); assertEquals(748.0, rights.premium!!, 1e-9); assertEquals(750.0, rights.issuePrice!!, 1e-9)
        assertEquals(Kind.OTHER, year.first { it.symbol == "TVSHLTD" && it.subject.contains("Ncrps") }.kind)     // bonus preference shares are not an equity bonus
        val tcs = year.single { it.symbol == "TCS" && it.ex == LocalDate.of(2026, 1, 16) }     // "Interim Dividend Rs 11 Per Share/ Special Dividend Rs 46 Per Share"
        assertEquals(57.0, tcs.perShare, 1e-9); assertEquals("Interim ₹11 + Special ₹46", tcs.terms)
        val near = CorpActionsData.parse(fx("ca_near.json"))!!
        assertEquals("the recording has 129 rows, 7 of them government-bond interest", 122, near.size)
        assertTrue(near.none { it.symbol.contains("GS20") })
        val trust = near.single { it.symbol == "NHIT" }     // series IV: "Distribution - Rs 2.529 Per Unit Consisting Of Rs 2.518 Per Unit As Interest / Re 0.011 Per Unit As Other Income"
        assertEquals(Kind.TRUST, trust.kind); assertEquals(2.529, trust.perShare, 1e-9); assertTrue(trust.payout)
        assertEquals(0.05, near.single { it.symbol == "IRB" }.perShare, 1e-9)     // "Interim Dividend - Re 0.05 Per Share"
        assertNull(CorpActionsData.parse("<html>blocked</html>")); assertEquals(0, CorpActionsData.parse("[]")!!.size)
        assertEquals("17.50", CorpActionsData.money(17.5)); assertEquals("26", CorpActionsData.money(26.0)); assertEquals("0.005", CorpActionsData.money(0.005))
        assertEquals(2027, CorpActionsData.fy(LocalDate.of(2026, 4, 1))); assertEquals(2026, CorpActionsData.fy(LocalDate.of(2026, 3, 31)))
    }

    @Test fun trailingDividendsCountEachInstalmentOnce() {
        val infy = CorpActionsData.paid(CorpActionsData.parse(fx("ca_infy.json"))!!)
        fun sum(on: String) = CorpActionsData.trailing(infy, LocalDate.parse(on)).sumOf { it.amount }
        // ₹17.50 went ex on 2 Jun 2023 and the next year's ₹20 + ₹8 special on 31 May 2024: for two days both are inside 12 months, and only the newer counts
        assertEquals(20.0 + 8 + 18, sum("2024-06-01"), 1e-9)
        // ₹22 went ex on 30 May 2025 and the next year's ₹25 only on 10 Jun 2026: in between, last year's stands in
        assertEquals(22.0 + 23, sum("2026-06-05"), 1e-9)
        assertEquals(25.0 + 23, sum("2026-06-10"), 1e-9)
        assertEquals(25.0 + 23, sum("2026-10-30"), 1e-9)     // interim: 27 Oct 2025, then 3 Nov 2026
        assertEquals(25.0 + 26, sum("2026-12-12"), 1e-9)
        // KOTAKBANK paid ₹0.80 on 12 Jul 2019 and nothing in 2020: the stand-in lasts three weeks, not for ever
        val kotak = CorpActionsData.paid(CorpActionsData.parse(fx("ca_kotakbank.json"))!!)
        assertEquals(0.8, CorpActionsData.trailing(kotak, LocalDate.of(2020, 7, 20)).sumOf { it.amount }, 1e-9)
        assertTrue(CorpActionsData.trailing(kotak, LocalDate.of(2020, 8, 10)).isEmpty())
    }

    @Test fun divcalDrawsTheCalendarFromRecordedExDates() {
        PackTesting.assertVisuals(CorpActionsDivCal, fetch())
        val json = run(CorpActionsDivCal)
        val grid = TermTesting.viz(json, "monthgrid")
        assertEquals("2026-11-09", grid.str("from")); assertEquals("2026-12-12", grid.str("today"))
        assertEquals("the grid ends with the week of the last announced date (CANFINHOME's board on 22 Dec)", "2026-12-27", grid.str("to"))
        val days = grid.getAsJsonArray("days").map { it.asJsonObject }.associateBy { it.str("d") }
        val dec11 = days.getValue("2026-12-11")     // MLKFOOD and PATANJALI, both "Interim Dividend - Rs 1.25 Per Share"
        assertEquals(2, dec11["n"].asInt)
        assertTrue(dec11.getAsJsonArray("lines").map { it.asString }.containsAll(listOf("MLKFOOD ₹1.25", "PATANJALI ₹1.25")))
        val nov12 = days.getValue("2026-11-12")
        assertEquals("HINDUNILVR", nov12.str("top")); assertEquals(14, nov12["n"].asInt)     // 12 dividends and 2 InvIT distributions went ex that day
        val gail = days.getValue("2026-12-16")     // board meeting notice: "To consider dividend and other business matters"
        assertEquals(0, gail["n"].asInt); assertTrue(gail["mark"].asBoolean); assertEquals("GAIL", gail.str("top"))
        // HINDUNILVR "Interim Dividend - Rs 19 Per Share" against its real traded price on 11 Dec
        val bars = items(json, "netbars").associate { it.str("label") to it.num("value") }
        assertEquals(19.0 / price("HINDUNILVR") * 100, bars.getValue("HINDUNILVR"), 0.006)
        assertTrue(headline(json), headline(json).startsWith("No dividend ex-date announced ahead yet | 102 went ex since 9 Nov · latest MLKFOOD ₹1.25 on 11 Dec"))
        assertTrue(summary(json), summary(json).contains("Latest: MLKFOOD ₹1.25 on 11 Dec.") && summary(json).contains("2 boards to decide: GAIL 16 Dec, CANFINHOME 22 Dec."))
        assertTrue(cells(json).any { it.take(3) == listOf("16 Dec", "GAIL", "Board to decide") })
    }

    @Test fun exdatesCountsDownToTheNextExDateAndBoardDecisions() {
        PackTesting.assertVisuals(CorpActionsExDates, fetch())
        val json = run(CorpActionsExDates)
        val rows = items(json, "gantt", "rows")
        val bosch = rows.single { it.str("label") == "BOSCHLTD" }     // "Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share", ex 23-Dec-2026
        assertEquals("2026-12-12", bosch.str("from")); assertEquals("2026-12-23", bosch.str("to")); assertEquals("Split ₹10 → ₹2", bosch.str("sub"))
        val gail = rows.single { it.str("label") == "GAIL" }
        assertTrue(gail["pending"].asBoolean); assertEquals("2026-12-16", gail.str("to")); assertEquals("Board: dividend", gail.str("sub"))
        val patanjali = rows.single { it.str("label") == "PATANJALI" }
        assertEquals("2026-12-11", patanjali.str("at")); assertEquals("Dividend ₹1.25", patanjali.str("sub"))
        assertEquals(10, rows.size)     // 1 ex-date ahead, 6 board decisions, and the 3 latest that went ex
        assertEquals("Next ex-date: BOSCHLTD, 23 Dec | Split ₹10 → ₹2 · in 11 days · 6 board decisions due, first PFOCUS (bonus) on 12 Dec · 7 went ex in the last week", headline(json))
        val shah = rows.single { it.str("label") == "SHAH" }     // NSE files it under "Stock Split"; the agenda reads "To consider Consolidation of equity shares and other business matters"
        assertEquals("Board: consolidation", shah.str("sub")); assertEquals("2026-12-14", shah.str("to"))
        assertTrue(cells(json).contains(listOf("23 Dec", "BOSCHLTD", "Split ₹10 → ₹2")))
        assertTrue(cells(json).contains(listOf("12 Dec", "PFOCUS", "Board to decide: bonus")))
    }

    @Test fun divyieldRanksIndexMembersByWhatTheyPaid() {
        PackTesting.assertVisuals(CorpActionsDivYield, fetch())
        val json = run(CorpActionsDivYield, "NIFTY 50")
        val bars = items(json, "netbars")
        assertEquals(12, bars.size)
        assertTrue("ranked high to low", bars.zipWithNext().all { (a, b) -> a.num("value") >= b.num("value") })
        // INFY: "Dividend - Rs 25" (10 Jun 2026) + "Interim Dividend - Rs 26" (3 Nov 2026) against lastPrice 1204 in the index feed
        assertEquals(51.0 / 1204 * 100, bars.single { it.str("label") == "INFY" }.num("value"), 0.006)
        val points = items(json, "scatter", "points").associateBy { it.str("label") }
        // TECHM traded at half the price after its 1:1 bonus (30 Nov 2026): the one-year change is counted on today's shares
        val techm = PackTesting.panel.let { p -> price("TECHM") * 2 / price("TECHM", p.dates.first { !it.isBefore(LocalDate.of(2025, 12, 12)) }) - 1 } * 100
        assertEquals(techm, points.getValue("TECHM").num("x"), 0.06)
        assertEquals("saffron", points.getValue("TCS").str("color"))     // TCS's year includes the ₹46 special
        assertFalse("VEDL demerged during the year, so its price change is not comparable", points.containsKey("VEDL"))
        assertTrue(headline(json), headline(json).contains("highest in NIFTY 50") && headline(json).contains("index yield"))
        assertTrue(cells(json).any { it.first() == "INFY" && it[1] == "₹51 · 2×" && it[2] == "₹1,204.00" && it[3] == "4.24%" })
        assertTrue(runBlocking { fetch().also { CorpActionsDivYield.run("bank", it) }.asked }.any { it.endsWith("index=NIFTY%20BANK") })
    }

    @Test fun divhistoryPutsEveryYearOnTodaysShareCount() {
        PackTesting.assertVisuals(CorpActionsDivHistory, fetch())
        val json = run(CorpActionsDivHistory, "INFY")
        val bars = items(json, "yearbars").associate { it.str("label") to it.num("value") }
        assertEquals(listOf("FY18", "FY19", "FY20", "FY21", "FY22", "FY23", "FY24", "FY25", "FY26", "FY27"), bars.keys.toList())
        assertEquals(51.0, bars.getValue("FY27"), 1e-9)                               // 25 + 26
        assertEquals(49.0, bars.getValue("FY25"), 1e-9)                               // 8 special + 20 + 21
        assertEquals((20.5 + 10) / 2 + 7 + 4, bars.getValue("FY19"), 1e-9)            // the June 2018 payouts came before the 1:1 bonus of September 2018
        assertEquals((14.75 + 13) / 2, bars.getValue("FY18"), 0.006)
        val line = TermTesting.viz(json, "multiline")
        val own = line.getAsJsonArray("series")[0].asJsonObject
        assertEquals("INFY", own.str("name")); assertEquals("Nifty 50", line.getAsJsonArray("series")[1].asJsonObject.str("name"))
        assertEquals(51.0 / price("INFY") * 100, own.getAsJsonArray("v").last().asDouble, 0.006)
        assertEquals("2026-12-11", line.getAsJsonArray("t").last().asString)
        assertTrue(headline(json), headline(json).startsWith("₹51 a share in the last 12 months | yield "))
        assertEquals(listOf("3 Nov", "Interim", "₹26"), cells(json).first())
        assertTrue(summary(json), summary(json).contains("FY27 ₹51 so far, FY26 ₹45, FY25 ₹49"))

        val kotak = run(CorpActionsDivHistory, "KOTAKBANK")     // ₹2.50 a share in July 2025, then a ₹5 → ₹1 split in January 2026
        assertEquals(0.5, items(kotak, "yearbars").single { it.str("label") == "FY26" }.num("value"), 1e-9)
        assertTrue(cells(kotak).contains(listOf("18 Jul 2025", "Dividend", "₹2.50", "₹0.50")))
        val kotakLine = TermTesting.viz(kotak, "multiline")
        val yields = kotakLine.getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("v").map { it.asDouble }
        val afterSplit = kotakLine.getAsJsonArray("t").indexOfFirst { it.asString >= "2026-01-14" }
        assertTrue("the yield does not jump when the price divides by five: ${yields[afterSplit - 1]} → ${yields[afterSplit]}", Math.abs(yields[afterSplit] - yields[afterSplit - 1]) < 0.03)
        assertEquals(0.5 / price("KOTAKBANK", LocalDate.parse(kotakLine.getAsJsonArray("t")[afterSplit].asString)) * 100, yields[afterSplit], 0.006)
    }

    @Test fun divgrowthMeasuresTheRegularDividend() {
        PackTesting.assertVisuals(CorpActionsDivGrowth, fetch())
        val json = run(CorpActionsDivGrowth, "INFY")
        val steps = items(json, "stairs").associateBy { it.str("label") }
        assertEquals(41.0, steps.getValue("FY25").num("value"), 1e-9); assertEquals(8.0, steps.getValue("FY25").num("extra"), 1e-9)      // 20 + 21 regular, 8 special
        assertEquals(20.5 / 2 + 7, steps.getValue("FY19").num("value"), 1e-9); assertEquals(10.0 / 2 + 4, steps.getValue("FY19").num("extra"), 1e-9)
        assertTrue(steps.getValue("FY27")["partial"].asBoolean); assertFalse(steps.getValue("FY26")["partial"].asBoolean)
        val growth = items(json, "netbars").associate { it.str("label") to it.num("value") }
        assertEquals(listOf("1 year", "3 years", "5 years", "8 years"), growth.keys.toList())
        assertEquals((45.0 / 41 - 1) * 100, growth.getValue("1 year"), 0.06)
        assertEquals((Math.pow(45.0 / 21.5, 1 / 5.0) - 1) * 100, growth.getValue("5 years"), 0.06)
        val verdict = TermTesting.blocks(json).single { it["type"].asString == "verdict" }
        assertEquals("Raised 8 years running", verdict.str("badge"))     // 13.88 → 17.25 → 18.50 → 21.50 → 30 → 32.50 → 35.50 → 41 → 45
        assertTrue(summary(json), summary(json).contains("₹13.88 in FY18 to ₹45 in FY26") && summary(json).contains("Specials on top: FY19 ₹9, FY25 ₹8."))

        val kotak = items(run(CorpActionsDivGrowth, "KOTAKBANK"), "stairs").associate { it.str("label") to it.num("value") }
        assertEquals(0.5, kotak.getValue("FY26"), 1e-9); assertEquals(0.65, kotak.getValue("FY27"), 1e-9)
    }

    @Test fun bonusesShowRatioAndTheMoveSince() {
        PackTesting.assertVisuals(CorpActionsBonuses, fetch())
        val json = run(CorpActionsBonuses)
        val sized = items(json, "netbars")
        assertEquals("TECHM", sized.first().str("label")); assertEquals(100.0, sized.first().num("value"), 1e-9)      // "Bonus 1:1", ex 30-Nov-2026: the latest
        assertEquals(150.0, sized.single { it.str("label") == "PASHUPATI" }.num("value"), 1e-9)                      // "Bonus 3:2"
        val moved = items(json, "divbars").associate { it.str("label") to it.num("value") }
        assertEquals((price("TECHM") / price("TECHM", LocalDate.of(2026, 11, 30)) - 1) * 100, moved.getValue("TECHM"), 0.06)
        assertTrue(moved.keys.containsAll(listOf("TECHM", "LICI", "CUPID")))
        assertTrue(headline(json), headline(json).startsWith("39 bonus issues in 12 months | Latest: TECHM 1:1 on 30 Nov · board to decide: PFOCUS 12 Dec"))
        assertEquals(listOf("30 Nov", "TECHM", "1:1"), cells(json).first().take(3))
        assertTrue(cells(json).contains(listOf("12 Dec", "PFOCUS", "Bonus/Other business matters")))
    }

    @Test fun splitsShowSharesPerShareAndTheMoveSince() {
        PackTesting.assertVisuals(CorpActionsSplits, fetch())
        val json = run(CorpActionsSplits)
        val sized = items(json, "netbars")
        assertEquals("BOSCHLTD", sized.first().str("label")); assertEquals(5.0, sized.first().num("value"), 1e-9)      // ₹10 → ₹2, ex 23-Dec-2026: still ahead
        assertEquals(2.5, sized.single { it.str("label") == "VGL" }.num("value"), 1e-9)                               // ₹5 → ₹2
        val moved = items(json, "divbars").associate { it.str("label") to it.num("value") }
        assertEquals((price("KOTAKBANK") / price("KOTAKBANK", LocalDate.of(2026, 1, 14)) - 1) * 100, moved.getValue("KOTAKBANK"), 0.06)
        assertFalse("a split that is still ahead has no move since", moved.containsKey("BOSCHLTD"))
        assertTrue(headline(json), headline(json).startsWith("46 splits in 12 months · 1 ahead | Next: BOSCHLTD ₹10 → ₹2 on 23 Dec (in 11 days)"))
        assertTrue(cells(json).contains(listOf("14 Dec", "SHAH", "To consider Consolidation of equity shares and other business matters")))
    }

    @Test fun buybacksCountRecordDatesByMonth() {
        PackTesting.assertVisuals(CorpActionsBuybacks, fetch())
        val json = run(CorpActionsBuybacks)
        val months = items(json, "netbars").associate { it.str("label") to it["value"].asInt }
        assertEquals(13, months.size)
        assertEquals("NURECA, VLSFINANCE, ECLERX and NECLIFE, from 12 Dec 2025 on", 4, months.getValue("Dec ’25"))
        assertEquals("every buyback of the 12 months is in one bar", 42, months.values.sum())
        val recorded = CorpActionsData.parse(fx("ca_year.json"))!!.filter { it.kind == Kind.BUYBACK }
        assertEquals(listOf("Dec ’25", "Jan ’26", "Feb"), months.keys.take(3))
        assertEquals(6, months.getValue("Nov")); assertEquals(recorded.count { it.ex.year == 2026 && it.ex.monthValue == 11 }, months.getValue("Nov"))     // JYOTHYLAB, FDC, GLOBAL, JMA, MEDIASSIST, ZEEL
        assertEquals(2, months.getValue("Dec"))                                                                                                              // SUKHJITS, ALLDIGI
        val moved = items(json, "divbars").associate { it.str("label") to it.num("value") }
        assertEquals((price("WIPRO") / price("WIPRO", LocalDate.of(2026, 6, 5)) - 1) * 100, moved.getValue("WIPRO"), 0.06)
        assertTrue(headline(json), headline(json).startsWith("42 buybacks in 12 months | Latest: ALLDIGI on 10 Dec"))
        assertEquals(listOf("10 Dec", "ALLDIGI", "Alldigi Tech"), cells(json).first().take(3))
    }

    @Test fun rightsIssuesShowDilutionAndCashAsked() {
        PackTesting.assertVisuals(CorpActionsRights, fetch())
        val json = run(CorpActionsRights)
        val sized = items(json, "netbars").associate { it.str("label") to it.num("value") }
        assertEquals(100.0, sized.getValue("BONLON"), 1e-9)                                // "Rights 1:1 @ Premium Rs 20/-": the latest
        assertEquals(2 * 100.0 / 7, sized.getValue("SMLMAH"), 0.006)                       // "Rights 2:7 @ Premium Rs 3496/-"
        val cash = items(json, "bars").associate { it.str("label") to it.num("value") }
        assertEquals(100.0 * (20 + 10), cash.getValue("BONLON"), 0.01)                     // 100 new shares at ₹20 premium + ₹10 face value
        assertEquals(2 * 100.0 / 7 * (3496 + 10), cash.getValue("SMLMAH"), 0.01)
        assertFalse("PRAXIS's row names no premium, so no price is made up for it", cash.containsKey("PRAXIS"))
        assertEquals(listOf("25 Nov", "BONLON", "1:1 at ₹30"), cells(json).first().take(3))
        assertTrue(headline(json), headline(json).startsWith("41 rights issues in 12 months | Latest: BONLON 1:1 at ₹30 on 25 Nov"))
    }

    @Test fun payoutsCountsEveryKindInTheRecordedYear() {
        PackTesting.assertVisuals(CorpActionsPayouts, fetch())
        val json = run(CorpActionsPayouts)
        val recorded = CorpActionsData.parse(fx("ca_year.json"))!!.filter { !it.ex.isAfter(LocalDate.of(2026, 12, 12)) }
        val mix = items(json, "donut").associate { it.str("label") to it["value"].asInt }
        assertEquals(mapOf("Bonus" to 39, "Split" to 46, "Buyback" to 42, "Rights" to 41, "Demerger" to 11), mix)
        assertEquals("179", TermTesting.viz(json, "donut").str("centre"))
        val months = items(json, "netbars").associate { it.str("label") to it["value"].asInt }
        assertEquals(listOf("Dec ’25", "Jan ’26", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"), months.keys.toList())
        assertEquals(recorded.count { it.payout && !it.ex.isBefore(LocalDate.of(2025, 12, 12)) }, months.values.sum())
        assertEquals("February dividends of the Nifty 50 and panel stocks kept in the trimmed recording, ITC (4 Feb) to PFC (20 Feb)", 15, months.getValue("Feb"))
        assertEquals(recorded.count { it.payout && it.ex.year == 2026 && it.ex.monthValue == 11 }, months.getValue("Nov"))
        assertTrue(cells(json).contains(listOf("Buybacks", "42", "ALLDIGI · 10 Dec")))
        assertTrue(summary(json), summary(json).contains("39 bonus issues, 46 splits, 42 buybacks, 41 rights issues, 11 demergers"))
    }

    @Test fun deadNetworkAndBadInputGiveAnErrorCardNotAnException() = runBlocking {
        val dead = PackTesting.real()
        for (f in CorpActionsPack.features) {
            val arg = f.visuals.first().arg
            val json = f.run(arg, dead)
            assertNotNull("/${f.id} $arg should say what is missing", TermTesting.error(json))
            assertTrue("/${f.id}: the error offers a way forward", TermTesting.card(json).getAsJsonArray("actions").size() > 0)
        }
        assertTrue(TermTesting.error(CorpActionsDivHistory.run("", fetch()))!!.startsWith("Which company?"))
        assertTrue(TermTesting.error(CorpActionsDivGrowth.run("   ", fetch()))!!.startsWith("Which company?"))
        // a member list without the actions feed, and an index NSE does not know
        val onlyIndex = PackTesting.real(nse = mapOf("NextApi/apiClient/indexTrackerApi" to fx("heat_nifty50.json")))
        assertTrue(TermTesting.error(CorpActionsDivYield.run("", onlyIndex))!!.startsWith("Couldn't read NSE's corporate actions"))
        val onlyActions = PackTesting.real(nse = mapOf(actionsPath to fx("ca_year.json")))
        assertTrue(TermTesting.error(CorpActionsDivYield.run("NIFTY XYZ", onlyActions))!!.startsWith("NSE returned no member list for NIFTY XYZ"))
    }

    @Test fun packOwnsItsReservedCommands() {
        assertEquals(listOf("divcal", "exdates", "divyield", "divhistory", "divgrowth", "bonuses", "splits", "buybacks", "rightsissues", "payouts"), CorpActionsPack.features.map { it.id })
        assertTrue(CorpActionsPack.hosts.isEmpty())
        for (f in CorpActionsPack.features) for (re in f.triggers) assertNull("/${f.id}: a trigger must not catch a bare topic word", listOf("dividend", "bonus", "split", "buyback", "rights", "calendar").firstOrNull { re.matches(it) })
    }
}

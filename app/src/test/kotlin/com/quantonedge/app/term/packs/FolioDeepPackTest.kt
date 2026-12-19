package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Folio
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.packs.FolioDeepActsFeature
import com.quantonedge.app.ai.term.packs.FolioDeepAgeFeature
import com.quantonedge.app.ai.term.packs.FolioDeepBetaFeature
import com.quantonedge.app.ai.term.packs.FolioDeepConcFeature
import com.quantonedge.app.ai.term.packs.FolioDeepContribFeature
import com.quantonedge.app.ai.term.packs.FolioDeep
import com.quantonedge.app.ai.term.packs.FolioDeepPack
import com.quantonedge.app.ai.term.packs.FolioDeepDivFeature
import com.quantonedge.app.ai.term.packs.FolioDeepDrawdownFeature
import com.quantonedge.app.ai.term.packs.FolioDeepFactorFeature
import com.quantonedge.app.ai.term.packs.FolioDeepSectorFeature
import com.quantonedge.app.ai.term.packs.FolioDeepVsNiftyFeature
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
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

/**
 * The portfolio deep-dive pack against the real shared price history and recorded NSE lists. The holdings are test input:
 * a quantity and a buy day each, with the average cost and last price read from the real panel.
 */
class FolioDeepPackTest {
    private val panel = PackTesting.panel
    private val last = panel.days - 1
    private fun raw(sym: String, t: Int) = panel.adj[panel.of(sym)!!][t].toDouble()
    private fun day(date: String) = Market.dayAt(panel, LocalDate.parse(date))

    private fun holding(sym: String, qty: Int, boughtOn: String): Stock.Holding {
        val px = FolioDeep.prices(panel, panel.of(sym)!!).first; val ltp = raw(sym, last); val avg = ltp * px[day(boughtOn)] / px[last]
        return Stock.Holding(sym, qty.toDouble(), avg, qty * avg, ltp)
    }
    /** Thirteen holdings across seven sectors: four with a split or bonus in the history, one listed in 2025, one with a split coming. */
    private val book by lazy { listOf(
        holding("INFY", 40, "2024-06-03"), holding("TCS", 15, "2025-02-03"), holding("TECHM", 30, "2025-09-01"), holding("HDFCBANK", 60, "2024-01-15"),
        holding("KOTAKBANK", 50, "2025-06-02"), holding("SBIN", 80, "2024-03-01"), holding("RELIANCE", 45, "2024-07-01"), holding("ITC", 150, "2025-01-06"),
        holding("MARUTI", 4, "2024-09-02"), holding("BOSCHLTD", 2, "2025-11-03"), holding("BEL", 200, "2024-02-01"), holding("SUNPHARMA", 25, "2025-07-01"),
        holding("ETERNAL", 120, "2025-08-01")) }
    /** Five holdings with no split or bonus in three years, so the test can redo the arithmetic from raw closes. */
    private val plain by lazy { listOf(holding("INFY", 40, "2024-06-03"), holding("TCS", 15, "2025-02-03"), holding("SBIN", 80, "2024-03-01"), holding("MARUTI", 4, "2024-09-02"), holding("SUNPHARMA", 25, "2025-07-01")) }

    private val lists = mapOf(
        "corporate-announcements" to PackTesting.fixture("foliodeep", "announcements_7d.json"),
        "corporates-corporateActions" to PackTesting.fixture("foliodeep", "corp_actions.json"),
        "corporate-board-meetings" to PackTesting.fixture("foliodeep", "board_meetings_ahead.json"))
    private fun fetch(holdings: List<Stock.Holding> = book) = PackTesting.real(nse = lists, holdings = holdings)
    private fun run(f: Feature, arg: String = "", holdings: List<Stock.Holding> = book) = runBlocking { f.run(arg, fetch(holdings)) }
    private fun rows(fixture: String) = JsonParser.parseString(lists.getValue(fixture)).asJsonArray.map { it.asJsonObject }
    private fun items(data: JsonObject, key: String = "items") = data.getAsJsonArray(key).map { it.asJsonObject }
    private fun headline(json: String) = TermTesting.card(json).getAsJsonObject("card")["headline"].asString
    private fun sub(json: String) = TermTesting.card(json).getAsJsonObject("card")["sub"].asString
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString
    private fun note(json: String) = TermTesting.blocks(json).first { it["type"].asString == "note" }["text"].asString
    /** Today's quantities of [holdings] valued at day [t]'s raw close. */
    private fun value(holdings: List<Stock.Holding>, t: Int) = holdings.sumOf { it.qty * raw(it.name, t) }
    private fun nifty(date: LocalDate) = PackTesting.indexHistory.getValue("Nifty 50").first { it.date == date }.close

    @Test fun everyCommandDrawsTheVisualsItDeclares() {
        assertEquals(10, FolioDeepPack.features.size)
        FolioDeepPack.features.forEach { PackTesting.assertVisuals(it, fetch()) }
        // the other periods, drawn for the screenshots too
        for ((f, arg) in listOf(FolioDeepContribFeature to "1y", FolioDeepVsNiftyFeature to "3y", FolioDeepDrawdownFeature to "1y", FolioDeepBetaFeature to "3y", FolioDeepSectorFeature to "1y")) {
            val json = run(f, arg); assertNull("/${f.id} $arg", TermTesting.error(json)); PackTesting.dump(json, "${f.id}_$arg")
        }
    }

    @Test fun splitsAndBonusesAreTakenOutOnTheOfficialExDates() {
        val exDate = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)
        fun official(sym: String, word: String) = LocalDate.parse(rows("corporates-corporateActions").first { it["symbol"].asString == sym && it["subject"].asString.contains(word) }["exDate"].asString, exDate)
        fun steps(sym: String) = FolioDeep.prices(panel, panel.of(sym)!!).second.map { panel.dates[it] }
        assertEquals(LocalDate.of(2026, 1, 14), official("KOTAKBANK", "Split"))
        assertEquals(listOf(official("KOTAKBANK", "Split")), steps("KOTAKBANK"))
        assertEquals(listOf(official("TECHM", "Bonus")), steps("TECHM"))
        assertEquals(emptyList<LocalDate>(), steps("INFY"))
        // a real one-day crash on seven times the usual turnover is kept as a fall, not treated as a split
        val crash = day("2026-09-24"); assertTrue(raw("POLICYBZR", crash) / raw("POLICYBZR", crash - 1) - 1 < -0.30)
        assertEquals(emptyList<LocalDate>(), steps("POLICYBZR"))
        // HDFCBANK's 1:1 bonus shows as a 50% drop in the raw file and is gone from the cleaned series
        val px = FolioDeep.prices(panel, panel.of("HDFCBANK")!!).first
        assertTrue((1..last).minOf { raw("HDFCBANK", it) / raw("HDFCBANK", it - 1) - 1 } < -0.45)
        assertTrue((1..last).minOf { px[it] / px[it - 1] - 1 } > -0.15)
    }

    @Test fun contributionsAddUpToTheBasketReturn() {
        val json = run(FolioDeepContribFeature, "1y", plain); val from = day("2025-12-11")
        val bridge = TermTesting.viz(json, "contrib")
        val expected = (value(plain, last) / value(plain, from) - 1) * 100
        assertEquals(expected, bridge.getAsJsonObject("total")["value"].asDouble, 1e-3)
        assertEquals(expected, items(bridge).sumOf { it["value"].asDouble }, 1e-3)
        assertEquals("${N.pct(expected)} over 1 year", headline(json))
        // INFY's bar: its rupee change over the basket's value a year ago
        val infy = plain.first { it.name == "INFY" }
        assertEquals(infy.qty * (raw("INFY", last) - raw("INFY", from)) / value(plain, from) * 100, items(bridge).first { it["label"].asString == "INFY" }["value"].asDouble, 1e-3)
        // the Nifty 50 line is the index's own change between the same two closes
        val index = (nifty(LocalDate.of(2026, 12, 11)) / nifty(LocalDate.of(2025, 12, 11)) - 1) * 100
        assertEquals(index, bridge.getAsJsonObject("ref")["value"].asDouble, 1e-3)
        // the grid's basket row repeats the same arithmetic for each window
        val grid = TermTesting.viz(json, "heatgrid"); val cols = grid.getAsJsonArray("cols").map { it.asString }
        assertEquals(listOf("1M", "3M", "6M", "1Y"), cols)
        assertEquals(expected, grid.getAsJsonArray("cells").last().asJsonArray[3].asDouble, 0.006)
        assertEquals((value(plain, last) / value(plain, day("2026-09-11")) - 1) * 100, grid.getAsJsonArray("cells").last().asJsonArray[1].asDouble, 0.006)
    }

    @Test fun aBridgeWithManyHoldingsStillAddsUp() {
        val bridge = TermTesting.viz(run(FolioDeepContribFeature, "1y"), "contrib")
        assertEquals(13, items(bridge).size)
        assertEquals(bridge.getAsJsonObject("total")["value"].asDouble, items(bridge).sumOf { it["value"].asDouble }, 1e-3)
        // past 13 bars the middle ones are added into one row, so the bars still reach the total
        val parts = items(bridge).map { FolioDeep.Part(it["label"].asString, it["value"].asDouble, "") }
        val folded = FolioDeep.bridge(parts, 9)
        assertEquals(9, folded.size)
        assertEquals("5 others", folded[4]["label"])
        assertEquals(parts.sumOf { it.value }, folded.sumOf { it["value"] as Double }, 1e-3)
    }

    @Test fun basketAgainstNiftyUsesTheIndexFile() {
        val json = run(FolioDeepVsNiftyFeature, "3y", plain)
        val lines = items(TermTesting.viz(json, "multiline"), "series")
        assertEquals(listOf("Your basket", "Nifty 50"), lines.map { it["name"].asString })
        // both closes are in the shared index file: 20,997.1 on 11 Dec 2023 and 25,921.8 on 11 Dec 2026
        assertEquals(Folio.r2(25921.8 / 20997.1 * 100), lines[1].getAsJsonArray("v").last().asDouble, 1e-9)
        assertEquals(Folio.r2(value(plain, last) / value(plain, 0) * 100), lines[0].getAsJsonArray("v").last().asDouble, 1e-9)
        val mine = (value(plain, last) / value(plain, 0) - 1) * 100; val index = (25921.8 / 20997.1 - 1) * 100
        assertEquals("${N.pct(mine)} vs Nifty 50 ${N.pct(index)}", headline(json))
        // half-year bars: basket minus index between the half-year ends
        val bars = items(TermTesting.viz(json, "netbars"))
        assertEquals(listOf("H1’24", "H2’24", "H1’25", "H2’25", "H1’26", "H2’26"), bars.map { it["label"].asString })
        val a = day("2023-12-29"); val b = day("2024-06-28")
        assertEquals(LocalDate.of(2023, 12, 29), panel.dates[a]); assertEquals(LocalDate.of(2024, 6, 28), panel.dates[b])
        val gap = (value(plain, b) / value(plain, a) - 1) * 100 - (nifty(panel.dates[b]) / nifty(panel.dates[a]) - 1) * 100
        assertEquals(gap, bars.first()["value"].asDouble, 0.006)
        assertTrue(sub(json), sub(json).contains("ahead in 4 of 6 half-years"))
    }

    @Test fun aHoldingListedLaterIsLeftOutAndNamed() {
        val json = run(FolioDeepVsNiftyFeature, "3y")
        assertTrue(note(json), note(json).contains("Left out, no price on 11 Dec 2023: ETERNAL."))
        assertTrue(note(json), note(json).contains("HDFCBANK 26 Aug 2025") && note(json).contains("RELIANCE 28 Oct 2024") && note(json).contains("KOTAKBANK 14 Jan 2026") && note(json).contains("TECHM 30 Nov 2026"))
        assertTrue(summary(json), summary(json).contains("12 of 13 holdings"))
    }

    @Test fun deepestFallIsMeasuredFromTheRunningPeak() {
        val json = run(FolioDeepDrawdownFeature, "3y", plain)
        val v = (0..last).map { value(plain, it) }
        var peak = 0; var worst = 0.0; var worstPeak = 0; var worstLow = 0
        for (i in v.indices) { if (v[i] > v[peak]) peak = i; val dd = (v[i] / v[peak] - 1) * 100; if (dd < worst) { worst = dd; worstPeak = peak; worstLow = i } }
        assertEquals("${N.pct(worst)} deepest fall", headline(json))
        val marks = TermTesting.viz(json, "underwater").getAsJsonObject("marks")
        assertEquals(panel.dates[worstPeak].toString(), marks["peak"].asString); assertEquals(panel.dates[worstLow].toString(), marks["trough"].asString)
        assertEquals(Folio.r2(worst), TermTesting.viz(json, "underwater").getAsJsonArray("dd").minOf { it.asDouble }, 1e-9)
        // who drove it: the parts add up to the fall
        val bridge = TermTesting.viz(json, "contrib")
        assertEquals(worst, bridge.getAsJsonObject("total")["value"].asDouble, 1e-3)
        assertEquals(worst, items(bridge).sumOf { it["value"].asDouble }, 1e-3)
        val falls = FolioDeepDrawdownFeature.falls(v.toDoubleArray())
        assertEquals(worst, falls.first().depth, 1e-9); assertTrue(falls.zipWithNext().all { (a, b) -> a.depth <= b.depth })
    }

    @Test fun betaPartsAddUpToThePortfolioBeta() {
        val json = run(FolioDeepBetaFeature, "1y", plain); val from = day("2025-12-11")
        val mine = (from + 1..last).map { value(plain, it) / value(plain, it - 1) - 1 }
        val index = (from + 1..last).map { nifty(panel.dates[it]) / nifty(panel.dates[it - 1]) - 1 }
        val beta = Quant.beta(mine, index)
        assertEquals("Beta ${Folio.f2(beta)}", headline(json))
        val bridge = TermTesting.viz(json, "contrib")
        assertEquals(beta, bridge.getAsJsonObject("total")["value"].asDouble, 1e-3)
        assertEquals(beta, items(bridge).sumOf { it["value"].asDouble }, 1e-3)
        assertEquals(1.0, bridge.getAsJsonObject("ref")["value"].asDouble, 0.0)
        // the rolling line ends on the beta of the latest 60 sessions
        val rolling = TermTesting.viz(json, "oscillator")
        assertEquals(Quant.beta(mine.takeLast(60), index.takeLast(60)), rolling.getAsJsonArray("line").last().asDouble, 1e-3)
        assertEquals(panel.dates[last].toString(), rolling.getAsJsonArray("t").last().asString)
    }

    @Test fun concentrationComesFromTheWeightsAlone() {
        val json = run(FolioDeepConcFeature)
        val total = book.sumOf { it.current }; val w = book.map { it.current / total }
        val effective = 1 / w.sumOf { it * it }
        val gini = w.sumOf { a -> w.sumOf { b -> abs(a - b) } } / (2 * w.size)
        assertEquals("${Folio.f1(effective)} effective holdings of 13", headline(json))
        val curves = items(TermTesting.viz(json, "lorenz"), "series")
        assertEquals(listOf("By value", "By risk"), curves.map { it["name"].asString })
        assertEquals(Folio.r2(gini), curves[0]["gini"].asDouble, 1e-9)
        assertEquals(100.0, items(curves[0], "points").sumOf { it["share"].asDouble }, 1e-2)
        assertEquals(100.0, items(curves[1], "points").sumOf { it["share"].asDouble }, 1e-2)
        val big = book.maxBy { it.current }
        assertEquals(big.name, items(curves[0], "points").last()["label"].asString)
        assertEquals(big.current / total * 100, items(curves[0], "points").last()["share"].asDouble, 1e-3)
        // risk minus value shares cancel out across the basket
        assertEquals(0.0, items(TermTesting.viz(json, "divbars")).sumOf { it["value"].asDouble }, 0.07)
        assertEquals(0.0, FolioDeepConcFeature.gini(listOf(0.25, 0.25, 0.25, 0.25)), 1e-12)
        assertEquals(0.75, FolioDeepConcFeature.gini(listOf(0.0, 0.0, 0.0, 1.0)), 1e-12)
    }

    @Test fun concentrationWorksWithoutPriceHistory() {
        val json = runBlocking { FolioDeepConcFeature.run("", TermTesting.Fake(holdings = book)) }
        assertNull(TermTesting.error(json))
        assertEquals(listOf("By value"), items(TermTesting.viz(json, "lorenz"), "series").map { it["name"].asString })
        assertTrue(TermTesting.blocks(json).none { it["type"].asString == "viz" && it["viz"].asString == "divbars" })
    }

    @Test fun sectorsFollowNsesOwnMemberLists() {
        val members = PackTesting.sectorBook.members
        assertEquals("IT" to "Nifty IT", FolioDeepSectorFeature.sectorOf("INFY", members))
        assertEquals("Bank" to "Nifty Bank", FolioDeepSectorFeature.sectorOf("HDFCBANK", members))
        assertEquals("PSE" to "Nifty PSE", FolioDeepSectorFeature.sectorOf("BEL", members))
        val json = run(FolioDeepSectorFeature, "3m")
        val slices = items(TermTesting.viz(json, "donut"))
        val tech = book.filter { it.name in setOf("INFY", "TCS", "TECHM") }.sumOf { it.current }
        assertEquals(tech, slices.first { it["label"].asString == "IT" }["value"].asDouble, 0.006)
        assertEquals(book.sumOf { it.current }, slices.sumOf { it["value"].asDouble }, 0.1)
        // IT's place on the map: the index file's Nifty IT change minus the Nifty 50's over the same three months
        fun change(index: String) = PackTesting.indexHistory.getValue(index).let { h -> h.first { it.date == LocalDate.of(2026, 12, 11) }.close / h.first { it.date == LocalDate.of(2026, 9, 11) }.close - 1 } * 100
        val point = items(TermTesting.viz(json, "quadrant"), "points").first { it["label"].asString == "IT" }
        assertEquals(change("Nifty IT") - change("Nifty 50"), point["x"].asDouble, 0.006)
        assertEquals(tech / book.sumOf { it.current } * 100, point["y"].asDouble, 0.006)
        // HDFCBANK, KOTAKBANK and SBIN are all Nifty Bank members, so "yours" is their joint move
        val banks = items(TermTesting.viz(json, "divbars")).first { it["label"].asString == "Bank" }
        assertTrue(banks["note"].asString, banks["note"].asString.contains("HDFCBANK") && banks["note"].asString.contains("SBIN"))
    }

    @Test fun factorReadingsComeFromThePanel() {
        val infy = FolioDeepFactorFeature.facts(panel, panel.of("INFY")!!, null)
        assertEquals((raw("INFY", last - 21) / raw("INFY", last - 252) - 1) * 100, infy.mom!!, 1e-9)
        assertEquals((raw("INFY", last) / raw("INFY", last - 21) - 1) * 100, infy.month!!, 1e-9)
        assertEquals((raw("INFY", last) / ((last - 199..last).sumOf { raw("INFY", it) } / 200) - 1) * 100, infy.trend!!, 1e-9)
        assertNull(infy.beta)
        assertEquals(50.0, FolioDeepFactorFeature.rank(2.0, doubleArrayOf(1.0, 2.0, 3.0)), 1e-12)
        assertEquals(0.0, FolioDeepFactorFeature.rank(0.5, doubleArrayOf(1.0, 2.0, 3.0)), 1e-12)
        val json = run(FolioDeepFactorFeature)
        val axes = items(TermTesting.viz(json, "radar"), "axes")
        assertEquals(listOf("Momentum", "Trend", "Past month", "Volatility", "Beta", "Traded value"), axes.map { it["label"].asString })
        assertTrue(axes.all { it["score"].asDouble in 0.0..100.0 })
        val points = items(TermTesting.viz(json, "quadrant"), "points")
        assertEquals(book.map { it.name }.toSet(), points.map { it["label"].asString }.toSet())
        assertEquals(100.0, points.sumOf { it["size"].asDouble }, 0.1)
    }

    @Test fun gainRangeAndTimeAboveCostComeFromThePanel() {
        val json = run(FolioDeepAgeFeature, "", plain)
        val sbin = plain.first { it.name == "SBIN" }; val yearAgo = day("2025-12-11")
        val row = items(TermTesting.viz(json, "tornado"), "rows").first { it["label"].asString == "SBIN" }
        assertEquals(sbin.qty * (yearAgo..last).minOf { raw("SBIN", it) } - sbin.invested, row["low"].asDouble, 0.006)
        assertEquals(sbin.qty * (yearAgo..last).maxOf { raw("SBIN", it) } - sbin.invested, row["high"].asDouble, 0.006)
        assertEquals(sbin.pnl, row["now"].asDouble, 0.006)
        // sessions in a row on today's side of the average cost
        var t = last; while (t > 0 && (sbin.ltp * raw("SBIN", t - 1) / raw("SBIN", last) >= sbin.avg) == (sbin.ltp >= sbin.avg)) t--
        val streak = last - t + 1
        assertEquals((if (sbin.pnl >= 0) streak else -streak).toDouble(), items(TermTesting.viz(json, "divbars")).first { it["label"].asString == "SBIN" }["value"].asDouble, 0.0)
        assertEquals(Folio.signed(plain.sumOf { it.pnl }), headline(json))
    }

    @Test fun filingsArePickedOutOnThePhone() {
        val f = fetch(); val json = runBlocking { FolioDeepActsFeature.run("", f) }
        val held = book.map { it.name }.toSet()
        val mine = rows("corporate-announcements").filter { it["symbol"].asString in held }
        assertEquals(27, mine.size)
        assertEquals("${mine.size} filings from ${mine.map { it["symbol"].asString }.distinct().size} of your 13 holdings", headline(json))
        val grid = TermTesting.viz(json, "heatgrid")
        assertEquals(mine.size, grid.getAsJsonArray("cells").sumOf { r -> r.asJsonArray.sumOf { if (it.isJsonNull) 0 else it.asInt } })
        assertEquals(mine.map { it["symbol"].asString }.toSet(), grid.getAsJsonArray("rows").map { it.asString }.toSet())
        // every filing falls on one day's bar
        assertEquals(mine.size, items(TermTesting.viz(json, "netbars")).sumOf { it["value"].asInt })
        // Sun Pharma's "Completion of Acquisition of Organon & Co." is in the recording and reaches the table
        val table = TermTesting.blocks(json).first { it["type"].asString == "table" }.toString()
        assertTrue(table, table.contains("SUNPHARMA") && table.contains("Acquisition"))
        assertTrue(table, table.contains("Completion of Acquisition of Organon") && table.contains("· 11 Dec"))
        // NSE's sentence opener ("Infosys Limited has informed the Exchange regarding …") is cut, the news is kept
        assertTrue(table, table.contains("Infosys and TITAN Group Enter Strategic Collaboration"))
        assertFalse(table, table.contains("has informed the Exchange"))
        // Maruti's "Intimation under Regulation 30 … Disclosure Requirements" is not a plant closure, Tech Mahindra's "step down subsidiary" is not a resignation
        assertFalse(table, table.contains("Shutdown") || table.contains("Resignation"))
        // one request, dates only
        assertEquals(listOf("nse:corporate-announcements?index=equities&from_date=05-12-2026&to_date=12-12-2026"), f.asked)
    }

    @Test fun dividendsAreCountedOnTheSharesOfTheDay() {
        val f = fetch(); val json = runBlocking { FolioDeepDivFeature.run("", f) }
        fun qty(sym: String) = book.first { it.name == sym }.qty
        val months = items(TermTesting.viz(json, "netbars")).associate { it["label"].asString to it["value"].asDouble }
        assertEquals(13, months.size)
        // January 2026 in the recording: TCS "Interim Dividend Rs 11 Per Share/ Special Dividend Rs 46 Per Share" (ex 16 Jan)
        assertEquals((11 + 46) * qty("TCS"), months.getValue("Jan 2026"), 1e-6)
        // July 2026: TECHM Rs 36 (before its 1:1 bonus of 30 Nov, so Rs 18 on today's shares), SUNPHARMA Rs 5, TCS Rs 12, KOTAKBANK Re 0.65 (after its split)
        assertEquals(36 / 2.0 * qty("TECHM") + 5 * qty("SUNPHARMA") + 12 * qty("TCS") + 0.65 * qty("KOTAKBANK"), months.getValue("Jul 2026"), 1e-6)
        assertEquals("${N.inr(months.values.sum())} in dividends over 12 months", headline(json))
        // what is coming: Bosch's split on 23 Dec and Kotak's board meeting on 19 Dec are both in the recordings
        val points = items(TermTesting.viz(json, "timeline"), "points")
        assertTrue(points.any { it["t"].asString == "2026-12-23" && it["lane"].asString == "Bonus / split" && it["label"].asString.startsWith("BOSCHLTD") })
        assertTrue(points.any { it["t"].asString == "2026-12-19" && it["lane"].asString == "Board meeting" && it["label"].asString == "KOTAKBANK · Fund Raising" })
        assertTrue(sub(json), sub(json).contains("next: KOTAKBANK board meets: Fund Raising on 19 Dec"))
        // two requests, dates only
        assertEquals(listOf("nse:corporates-corporateActions?index=equities&from_date=12-12-2025&to_date=12-03-2027", "nse:corporate-board-meetings?index=equities&from_date=12-12-2026&to_date=12-02-2027"), f.asked)
    }

    @Test fun corporateActionWordingIsReadAsNseWritesIt() {
        fun act(subject: String) = FolioDeepDivFeature.Action("X", LocalDate.of(2026, 1, 1), subject)
        assertEquals(57.0, act("Interim Dividend Rs 11 Per Share/ Special Dividend Rs 46 Per Share").perShare!!, 1e-12)
        assertEquals(0.55, act("Interim Dividend - Re 0.55 Per Share").perShare!!, 1e-12)
        assertEquals(2.0, act("Bonus 1:1").factor, 1e-12)
        assertEquals(5.0, act("Face Value Split (Sub-Division) - From Rs 5/- Per Share To Re 1/- Per Share").factor, 1e-12)
        assertNull(act("Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share").perShare)
        assertEquals(1.0, act("Scheme Of Arrangement - Bonus Ncrps 4:1").factor, 1e-12)
        assertEquals("Other action", act("Buy Back").lane)
        // bond interest and InvIT distributions in the same list are not equity actions
        assertTrue(rows("corporates-corporateActions").any { it["series"].asString == "GS" })
        assertTrue(FolioDeepDivFeature.actions(lists.getValue("corporates-corporateActions")).none { it.subject == "Interest Payment" })
    }

    @Test fun garbledRepliesNeverThrow() {
        val acts = lists.getValue("corporates-corporateActions")
        for (bad in listOf("<html>Access denied</html>", acts.take(acts.length / 2), "[{}]", "{\"data\":[{}]}"))
            for (f in FolioDeepPack.features) for (arg in listOf("") + f.visuals.map { it.arg }.distinct())
                assertTrue("/${f.id} on ${bad.take(20)}", runBlocking { f.run(arg, PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad), holdings = book)) }.isNotBlank())
    }

    @Test fun holdingsNeverLeaveThePhone() {
        val f = fetch()
        FolioDeepPack.features.forEach { feature -> runBlocking { feature.run("", f) } }
        assertEquals(3, f.asked.size)
        assertTrue(f.asked.toString(), f.asked.all { it.startsWith("nse:corp") })
        for (asked in f.asked) for (sym in book.map { it.name }) assertFalse("$sym is in $asked", asked.contains(sym, ignoreCase = true))
        assertTrue(FolioDeepPack.hosts.isEmpty())
    }

    @Test fun withoutHoldingsEveryCommandAsksToConnectKite() {
        val f = PackTesting.real(nse = lists)
        for (feature in FolioDeepPack.features) {
            val json = runBlocking { feature.run("", f) }
            assertEquals("/${feature.id}", FolioDeep.CONNECT, TermTesting.error(json))
            assertEquals(listOf("Connect Kite"), TermTesting.card(json).getAsJsonArray("actions").map { it.asString })
        }
        assertTrue(f.asked.isEmpty())
    }

    @Test fun aDeadNetworkOrMissingHistoryIsAnErrorCardNotAnException() {
        val offline = PackTesting.real(holdings = book)
        for (feature in listOf(FolioDeepActsFeature, FolioDeepDivFeature)) assertNotNull("/${feature.id}", TermTesting.error(runBlocking { feature.run("", offline) }))
        // no price history on the phone: every command but /folioconc points at the download
        val bare = TermTesting.Fake(holdings = book)
        for (feature in FolioDeepPack.features - setOf(FolioDeepConcFeature, FolioDeepActsFeature, FolioDeepDivFeature)) {
            val json = runBlocking { feature.run("", bare) }
            assertNotNull("/${feature.id}", TermTesting.error(json))
            assertTrue("/${feature.id}", TermTesting.card(json).getAsJsonArray("actions").map { it.asString }.any { it.startsWith("/data") })
        }
        // a holding that is not in the history at all
        val unknown = runBlocking { FolioDeepContribFeature.run("", PackTesting.real(holdings = listOf(Stock.Holding("NOTLISTED", 10.0, 100.0, 1000.0, 120.0)))) }
        assertTrue(TermTesting.error(unknown)!!.contains("NOTLISTED"))
    }
}

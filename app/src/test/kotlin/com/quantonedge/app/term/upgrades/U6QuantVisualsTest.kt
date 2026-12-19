package com.quantonedge.app.term.upgrades

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.BloombergQuantFeatures
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.StockFeeds
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlin.math.pow

/** /wacc … /cagrbench against recorded quote-feed, NSE quote and NSE index-close files (packs/u6-quant) plus the shared real index history. */
class U6QuantVisualsTest {
    private fun fx(name: String) = PackTesting.fixture("u6-quant", name)
    private val infy by lazy { fx("chart_infy_ns_5y.json") }

    /** The overnight-money index on the two dates the recorded NSE index files cover, added to the shared history's last two sessions. */
    private val cash: List<Sectors.IndexDay> by lazy {
        fun day(file: String, d: LocalDate) = Bhavcopy.parseIndices(fx(file)).first { it.name == "Nifty 1D Rate Index" }.let { Sectors.IndexDay(d, it.close, null, null, null) }
        listOf(day("ind_close_all_12122023.csv", LocalDate.of(2023, 12, 12)), day("ind_close_all_12122025.csv", LocalDate.of(2025, 12, 12))) +
            PackTesting.indexHistory["Nifty 1D Rate Index"].orEmpty()
    }

    private fun fetch() = TermTesting.Fake(
        nse = mapOf(StockFeeds.quotePath("INFY", "EQ") to fx("nse_quote_infy.json")),
        charts = mapOf("INFY.NS" to infy, "^NSEI" to fx("chart_nsei_5y.json"), "GC=F" to fx("chart_gc_f_5y.json"), "USDINR=X" to fx("chart_usdinr_x_5y.json")),
        today = PackTesting.TODAY, panel = PackTesting.panel, names = PackTesting.names, book = PackTesting.sectorBook, webOn = true,
        indices = PackTesting.indexHistory + ("Nifty 1D Rate Index" to cash))

    private fun feature(id: String): Feature = BloombergQuantFeatures.ALL.first { it.id == id }
    private fun run(id: String, arg: String = "INFY") = runBlocking { feature(id).run(arg, fetch()) }
    private fun stat(json: String, label: String) = TermTesting.blocks(json).filter { it["type"].asString == "stats" }
        .flatMap { it.getAsJsonArray("items").map { i -> i.asJsonObject } }.first { it["label"].asString == label }["value"].asString

    private fun window(months: Long): Series {
        val s = Series.parse(infy)!!; val from = s.dates.last().minusMonths(months); val i = s.dates.indexOfFirst { it.isAfter(from) }
        return Series(s.symbol, s.name, s.dates.drop(i), s.open.drop(i), s.high.drop(i), s.low.drop(i), s.close.drop(i), s.volume.drop(i))
    }

    @Test fun everyCommandDrawsWhatItDeclares() {
        assertEquals(30, BloombergQuantFeatures.ALL.size)
        for (f in BloombergQuantFeatures.ALL) PackTesting.assertVisuals(f, fetch())
    }

    @Test fun mtfBarsAreTheRealGapsNotFixedValues() {
        val json = run("mtf")
        val items = TermTesting.viz(json, "divbars").getAsJsonArray("items").map { it.asJsonObject }
        val s = window(60); val sma200 = s.close.takeLast(200).average()
        val long = items.first { it["label"].asString == "vs 200-day" }["value"].asDouble
        assertEquals((s.last / sma200 - 1) * 100, long, 0.01)
        assertTrue(items.none { it["value"].asDouble == 86.0 || it["value"].asDouble == 24.0 })
        assertTrue(TermTesting.blocks(json).none { it["type"].asString == "viz" && it["viz"].asString == "bullet" })
    }

    @Test fun ddmUsesTheFeedsDividends() {
        val json = run("ddm")
        // INFY dividend events in the fixture: 10 Jun 2026 ₹25 and 3 Nov 2026 ₹26 in the last 12 months; 2024: ₹28 + ₹21
        assertEquals("₹51.00", stat(json, "Dividends, last 12 mo"))
        val items = TermTesting.viz(json, "yearbars").getAsJsonArray("items").map { it.asJsonObject }
        assertEquals(49.0, items.first { it["label"].asString == "2024" }["value"].asDouble, 1e-9)
        assertFalse("no assumed discount rate", json.contains("Discount rate"))
        assertEquals("+11.5%/yr", stat(json, "Dividend growth 2022–2025"))   // (₹45 in 2025 ÷ ₹32.5 in 2022)^(1/3) − 1
    }

    @Test fun pivotsComeFromTheLastSession() {
        val s = window(1); val h = s.high.last(); val l = s.low.last(); val c = s.last
        assertTrue(TermTesting.card(run("pivots")).getAsJsonObject("card")["headline"].asString.contains(com.quantonedge.app.ai.term.N.num((h + l + c) / 3)))
    }

    @Test fun riskRatiosUseTheRecordedCashRate() {
        val s = window(36)
        val a = cash.first { it.date == LocalDate.of(2023, 12, 12) }; val b = cash.last()
        val rf = ((b.close / a.close).pow(365.25 / ChronoUnit.DAYS.between(a.date, b.date)) - 1) * 100
        assertEquals(s.dates.first(), LocalDate.of(2023, 12, 12))
        assertEquals(String.format(java.util.Locale.US, "%.2f%%/yr", rf), stat(run("sortino"), "Hurdle (cash)"))
        assertEquals(String.format(java.util.Locale.US, "%.2f%%/yr", rf), stat(run("stockbeta"), "Cash rate used"))
    }

    @Test fun peAndEarningsYieldComeFromNse() {
        // nse_quote_infy.json: pdSymbolPe 16.19, pdSectorInd NIFTY IT
        val pe = run("peband"); val ey = run("eyield")
        assertEquals("16.2×", stat(pe, "Stock P/E"))
        assertTrue(TermTesting.card(pe).getAsJsonObject("card")["headline"].asString.contains("Nifty IT"))
        assertEquals(String.format(java.util.Locale.US, "%.2f%%", 100 / 16.19), stat(ey, "INFY earnings yield"))
        assertFalse(ey.contains("G-Sec"))
    }

    @Test fun cagrBenchHasNoAssumedReturns() {
        val json = run("cagrbench")
        val s = window(60)
        val cagr = ((s.last / s.close.first()).pow(365.25 / ChronoUnit.DAYS.between(s.dates.first(), s.dates.last())) - 1) * 100
        val rows = TermTesting.blocks(json).first { it["type"].asString == "bars" }.getAsJsonArray("rows").map { it.asJsonObject }
        assertEquals(cagr, rows.first { it["label"].asString == "INFY" }["value"].asDouble, 1e-6)
        assertEquals(listOf("INFY", "Nifty 50", "Gold (₹)"), rows.map { it["label"].asString })
        assertFalse(json.contains("FD"))
    }

    @Test fun waccShowsCostOfEquityOnlyFromTypedRates() {
        val plain = run("wacc"); val typed = run("wacc", "INFY 6.6 5.5")
        assertFalse(plain.contains("Cost of equity ("))
        val beta = stat(typed, "3-yr beta").toDouble()
        assertEquals(String.format(java.util.Locale.US, "%.1f%%", 6.6 + beta * 5.5).substringBefore('%').toDouble(), stat(typed, "Cost of equity (your rates)").removeSuffix("%").toDouble(), 0.06)
        assertNotNull(TermTesting.viz(plain, "oscillator"))
    }

    @Test fun noDataGivesAnErrorNotACrash() = runBlocking {
        for (f in BloombergQuantFeatures.ALL) {
            val json = f.run("INFY", PackTesting.real())
            assertNotNull("/${f.id} should explain the missing data", TermTesting.error(json))
            assertNotNull(TermTesting.error(f.run("", PackTesting.real())))
        }
    }
}

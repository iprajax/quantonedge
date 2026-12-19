package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.TechFeed
import com.quantonedge.app.ai.term.packs.VolLabClusters
import com.quantonedge.app.ai.term.packs.VolLabCone
import com.quantonedge.app.ai.term.packs.VolLabDays
import com.quantonedge.app.ai.term.packs.VolLabGap
import com.quantonedge.app.ai.term.packs.VolLabPack
import com.quantonedge.app.ai.term.packs.VolLabRange
import com.quantonedge.app.ai.term.packs.VolLabRank
import com.quantonedge.app.ai.term.packs.VolLabRegime
import com.quantonedge.app.ai.term.packs.VolLabTail
import com.quantonedge.app.ai.term.packs.VolLabVs
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.math.abs
import kotlin.math.sqrt

class VolLabPackTest {
    private val charts = mapOf("INFY.NS" to "infy_5y.json", "TCS.NS" to "tcs_5y.json", "^NSEI" to "nsei_5y.json").mapValues { PackTesting.fixture("vollab", it.value) }
    private fun fetch() = PackTesting.real(charts = charts)
    private fun run(f: Feature, arg: String) = runBlocking { f.run(arg, fetch()) }
    private fun obj(json: String): JsonObject = JsonParser.parseString(json).asJsonObject
    private fun summary(json: String) = obj(json).get("summary").asString
    private fun blocks(json: String, type: String) = obj(json).getAsJsonObject("card").getAsJsonArray("blocks").map { it.asJsonObject }.filter { it.get("type").asString == type }
    private fun f2(v: Double) = String.format(Locale.US, "%.2f", v)

    /** The settled daily bars of a recorded fixture, read straight from the raw JSON: nulls and the feed's zero-range holiday copies left out. */
    private class Bars(val date: List<LocalDate>, val open: List<Double>, val high: List<Double>, val low: List<Double>, val close: List<Double>)
    private fun bars(feed: String): Bars {
        val r = obj(charts.getValue(feed)).getAsJsonObject("chart").getAsJsonArray("result")[0].asJsonObject
        val ts = r.getAsJsonArray("timestamp").map { it.asLong }
        val q = r.getAsJsonObject("indicators").getAsJsonArray("quote")[0].asJsonObject
        fun col(k: String) = q.getAsJsonArray(k).map { if (it.isJsonNull) null else it.asDouble }
        val o = col("open"); val h = col("high"); val l = col("low"); val c = col("close")
        val keep = ArrayList<Int>()
        ts.indices.filter { c[it] != null && o[it] != null }.forEach { i -> if (keep.isEmpty() || h[i] != l[i] || c[i] != c[keep.last()]) keep += i }
        return Bars(keep.map { Instant.ofEpochSecond(ts[it]).atZone(ZoneId.of("Asia/Kolkata")).toLocalDate() }, keep.map { o[it]!! }, keep.map { h[it]!! }, keep.map { l[it]!! }, keep.map { c[it]!! })
    }
    private fun returns(b: Bars) = b.close.zipWithNext { a, c -> c / a - 1 }

    @Test fun everyCommandDrawsWhatItDeclares() {
        VolLabPack.features.forEach { PackTesting.assertVisuals(it, fetch()) }
        assertEquals(9, VolLabPack.features.size)
    }

    @Test fun coneHeadlineIsTheTwentyDayVolatilityOfTheFixture() {
        val ret = returns(bars("INFY.NS"))
        val card = obj(run(VolLabCone, "INFY"))
        assertEquals(Math.round(Quant.volatility(ret.takeLast(20)) * 100) / 100.0, card.get("vol_20d_pct").asDouble, 1e-9)
        assertEquals("2026-12-11", card.get("as_of").asString)
        val cone = blocks(run(VolLabCone, "INFY"), "viz").first { it.get("viz").asString == "cone" }.getAsJsonObject("data").getAsJsonArray("points")
        assertEquals(listOf("10d", "20d", "40d", "60d", "120d", "250d"), cone.map { it.asJsonObject.get("label").asString })
    }

    @Test fun rangeWidestDayMatchesTheFixture() {
        val b = bars("INFY.NS")
        val i = (1 until b.close.size).maxByOrNull { (b.high[it] - b.low[it]) / b.close[it - 1] }!!
        val s = summary(run(VolLabRange, "INFY"))
        assertTrue(s, s.contains("widest ${f2((b.high[i] - b.low[i]) / b.close[i - 1] * 100)}% on ${TechFeed.day(b.date[i])}"))
    }

    @Test fun gapLargestMatchesTheFixture() {
        val b = bars("TCS.NS")
        val i = (1 until b.close.size).maxByOrNull { abs(b.open[it] / b.close[it - 1] - 1) }!!
        val s = summary(run(VolLabGap, "TCS"))
        assertTrue(s, s.contains("largest ${N.pct((b.open[i] / b.close[i - 1] - 1) * 100, 2)} on ${TechFeed.day(b.date[i])}"))
    }

    @Test fun regimeNamesTheSpellAndItsLatestVolatility() {
        val card = obj(run(VolLabRegime, "NIFTY"))
        assertTrue(card.get("regime").asString in listOf("Calm", "Normal", "Stormy"))
        assertEquals("2026-12-11", card.get("as_of").asString)
        val table = blocks(run(VolLabRegime, "NIFTY"), "table").single().getAsJsonArray("rows")
        val days = table.sumOf { it.asJsonObject.getAsJsonArray("cells")[1].asString.toInt() }
        assertEquals(bars("^NSEI").close.size - 1 - 20, days)
    }

    @Test fun clustersCountBigDaysLikeTheFixture() {
        val ret = returns(bars("INFY.NS")); val m = Quant.mean(ret); val sd = Quant.stdev(ret)
        assertEquals(ret.count { abs(it - m) >= 2 * sd }, obj(run(VolLabClusters, "INFY")).get("big_days").asInt)
    }

    @Test fun tailWorstDayIsTheFixturesWorstDay() {
        val b = bars("INFY.NS"); val ret = returns(b); val j = ret.indices.minByOrNull { ret[it] }!!
        val s = summary(run(VolLabTail, "INFY"))
        assertTrue(s, s.contains("The worst day, ${N.pct(ret[j] * 100, 2)} on ${TechFeed.day(b.date[j + 1])}"))
    }

    @Test fun versusTableShowsEachWorstDay() {
        val json = run(VolLabVs, "INFY vs TCS")
        val row = blocks(json, "table").single().getAsJsonArray("rows").map { it.asJsonObject.getAsJsonArray("cells").map { c -> c.asString } }.first { it[0] == "Worst day" }
        fun worst(feed: String) = N.pct(returns(bars(feed)).minOrNull()!! * 100, 2)
        assertEquals(listOf("Worst day", worst("INFY.NS"), worst("TCS.NS")), row)
        val a = Quant.volatility(returns(bars("INFY.NS")).takeLast(20)); val b = Quant.volatility(returns(bars("TCS.NS")).takeLast(20))
        assertEquals(if (a >= b) "INFY" else "TCS", obj(json).get("wilder").asString)
    }

    @Test fun rankTopStockVolatilityComesFromThePanel() {
        val json = run(VolLabRank, "")
        val top = blocks(json, "table").single().getAsJsonArray("rows")[0].asJsonObject.getAsJsonArray("cells").map { it.asString }
        val p = PackTesting.panel; val s = p.of(top[0])!!
        val r = p.ret[s].takeLast(20).filter { !it.isNaN() && abs(it) <= 0.35f }.map { it.toDouble() }
        assertEquals(String.format(Locale.US, "%.1f", Quant.stdev(r) * sqrt(252.0) * 100) + "%", top[1])
        assertEquals(p.dates.last().toString(), obj(json).get("as_of").asString)
        val techm = blocks(json, "viz").first { it.get("viz").asString == "scatter" }.getAsJsonObject("data").getAsJsonArray("points").map { it.asJsonObject }.firstOrNull { it.get("label").asString == "TECHM" }
        assertTrue("the unadjusted −47.6% TECHM day of 30 Nov 2026 must not count as volatility", techm!!.get("x").asDouble < 100)
        val sector = obj(run(VolLabRank, "IT"))
        assertTrue(sector.get("stocks").asInt in 5..10)
    }

    @Test fun vixDaysUseTheLatestIndiaVixClose() {
        val vix = PackTesting.indexHistory.getValue("India VIX").last()
        val card = obj(run(VolLabDays, ""))
        assertEquals(Math.round(vix.close * 100) / 100.0, card.get("vix").asDouble, 1e-9)
        assertEquals(vix.date.toString(), card.get("as_of").asString)
    }

    @Test fun noDataGivesAnErrorNotAnException() = runBlocking {
        listOf(VolLabCone, VolLabRange, VolLabGap, VolLabRegime, VolLabClusters, VolLabTail).forEach { f ->
            assertNotNull(f.id, obj(f.run("INFY", PackTesting.real())).get("error"))
            assertNotNull(f.id, obj(f.run("", PackTesting.real())).get("error"))
        }
        assertNotNull(obj(VolLabVs.run("INFY TCS", PackTesting.real())).get("error"))
        assertNotNull(obj(VolLabVs.run("INFY", fetch())).get("error"))
        assertNotNull(obj(VolLabVs.run("INFY INFY", fetch())).get("error"))
        assertNotNull(obj(VolLabRank.run("", TermTesting.Fake())).get("error"))
        assertNotNull(obj(VolLabRank.run("zzqx", fetch())).get("error"))
        assertNotNull(obj(VolLabDays.run("", TermTesting.Fake())).get("error"))
    }
}

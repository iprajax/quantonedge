package com.quantonedge.app.term.packs

import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.TechMath
import com.quantonedge.app.ai.term.packs.PricePatCandlestats
import com.quantonedge.app.ai.term.packs.PricePatDowstats
import com.quantonedge.app.ai.term.packs.PricePatExpiryweek
import com.quantonedge.app.ai.term.packs.PricePatHeikin
import com.quantonedge.app.ai.term.packs.PricePatHolidays
import com.quantonedge.app.ai.term.packs.PricePatMonthheat
import com.quantonedge.app.ai.term.packs.PricePatRangeexp
import com.quantonedge.app.ai.term.packs.PricePatStreaks
import com.quantonedge.app.ai.term.packs.PricePatSwingmap
import com.quantonedge.app.ai.term.packs.PricePatTrendage
import com.quantonedge.app.ai.term.packs.PricePatTurnofmonth
import com.quantonedge.app.ai.term.packs.PricePatVolprofile
import com.quantonedge.app.ai.term.packs.PricePatYearpath
import com.quantonedge.app.ai.term.packs.PricePatternsPack
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth

class PricePatternsPackTest {
    private fun fx(name: String) = PackTesting.fixture("pricepat", name)
    private val infy by lazy { fx("infy_5y_1d.json") }
    private val nifty by lazy { fx("nifty_5y_1d.json") }
    private val reliance by lazy { fx("reliance_5y_1d.json") }
    private val daily by lazy { PackTesting.real(charts = mapOf("INFY.NS" to infy, "^NSEI" to nifty, "RELIANCE.NS" to reliance)) }
    private fun series(json: String) = Series.parse(json)!!
    private fun num(o: com.google.gson.JsonObject, k: String) = o[k].asDouble

    @Test fun packIsWiredAndEveryCommandDeclaresRealVisuals() {
        assertEquals(13, PricePatternsPack.features.size)
        val ids = PricePatternsPack.features.map { it.id }.toSet()
        val reserved = setOf("volprofile", "heikin", "candlestats", "rangeexp", "swingmap", "trendage", "monthheat", "dowstats", "streaks", "turnofmonth", "expiryweek", "holidays", "yearpath")
        assertEquals(reserved, ids)
        PricePatternsPack.features.forEach { f -> assertTrue(f.id, f.visuals.count { !it.renderer.startsWith("block:") } >= 2) }
    }

    @Test fun volumeProfileConservesVolumeAndFindsTheBusiestBand() {
        PackTesting.assertVisuals(PricePatVolprofile, daily)
        val json = runBlocking { PricePatVolprofile.run("RELIANCE", daily) }
        val d = TermTesting.viz(json, "volprofile"); val bins = d.getAsJsonArray("bins").map { it.asJsonObject }
        val s = series(reliance); val want = s.volume.takeLast(125).sum()
        assertEquals(want, bins.sumOf { it["v"].asDouble }, bins.size.toDouble())                // every share lands in a band
        val poc = bins.maxByOrNull { it["v"].asDouble }!!
        assertTrue(num(d, "poc") in num(poc, "lo")..num(poc, "hi"))
        assertTrue(num(d, "val") <= num(d, "poc") && num(d, "poc") <= num(d, "vah"))
        assertEquals(s.close.last(), num(d, "last"), 0.01)
        val fly = TermTesting.viz(json, "butterfly").getAsJsonArray("rows").map { it.asJsonObject }
        assertEquals(want, fly.sumOf { it["left"].asDouble + it["right"].asDouble }, 2.0 * fly.size)
        assertTrue(TermTesting.error(runBlocking { PricePatVolprofile.run("NIFTY", daily) })!!.contains("no traded volume"))
        assertNotNull(TermTesting.error(runBlocking { PricePatVolprofile.run("RELIANCE", PackTesting.real()) }))
    }

    @Test fun heikinAshiIsWorkedOutFromTheRealBars() {
        PackTesting.assertVisuals(PricePatHeikin, daily)
        val json = runBlocking { PricePatHeikin.run("INFY", daily) }
        val pts = TermTesting.viz(json, "candles").getAsJsonArray("points").map { it.asJsonObject }
        val s = series(infy); val i = s.size - 1
        assertEquals(60, pts.size)
        assertEquals((s.open[i] + s.high[i] + s.low[i] + s.close[i]) / 4, num(pts.last(), "c"), 0.006)
        assertEquals(s.dates[i].toString(), pts.last()["t"].asString)
        val prev = pts[pts.size - 2]; assertEquals((num(prev, "o") + num(prev, "c")) / 2, num(pts.last(), "o"), 0.011)
        assertNotNull(TermTesting.error(runBlocking { PricePatHeikin.run("INFY", PackTesting.real()) }))
    }

    @Test fun candleStatsSplitEverySession() {
        PackTesting.assertVisuals(PricePatCandlestats, daily)
        val json = runBlocking { PricePatCandlestats.run("INFY", daily) }
        val items = TermTesting.viz(json, "donut").getAsJsonArray("items").map { it.asJsonObject }
        assertEquals(252, items.sumOf { it["value"].asInt })
        val s = series(infy).let { Series(it.symbol, it.name, it.dates.takeLast(253), it.open.takeLast(253), it.high.takeLast(253), it.low.takeLast(253), it.close.takeLast(253), it.volume.takeLast(253)) }
        val inside = (1 until s.size).count { s.high[it] < s.high[it - 1] && s.low[it] > s.low[it - 1] }
        assertEquals(inside, items.first { it["label"].asString == "Inside day" }["value"].asInt)
        assertNotNull(TermTesting.error(runBlocking { PricePatCandlestats.run("INFY", PackTesting.real()) }))
    }

    @Test fun rangeRatioUsesTrueRange() {
        PackTesting.assertVisuals(PricePatRangeexp, daily)
        val json = runBlocking { PricePatRangeexp.run("INFY", daily) }
        val s = series(infy); val n = s.size
        val tr = (n - 100 until n).map { i -> (maxOf(s.high[i], s.close[i - 1]) - minOf(s.low[i], s.close[i - 1])) / s.close[i - 1] * 100 }
        val want = tr.takeLast(10).average() / tr.average()
        val line = TermTesting.viz(json, "oscillator").getAsJsonArray("line")
        assertEquals(want, line.last().asDouble, 0.001)
        assertEquals(want, TermTesting.card(json)["range_ratio"].asDouble, 0.001)
        assertNotNull(TermTesting.error(runBlocking { PricePatRangeexp.run("INFY", PackTesting.real()) }))
    }

    @Test fun renkoBricksStackWithoutGaps() {
        PackTesting.assertVisuals(PricePatSwingmap, daily)
        val json = runBlocking { PricePatSwingmap.run("INFY", daily) }
        val d = TermTesting.viz(json, "renko"); val b = num(d, "brick")
        val bricks = d.getAsJsonArray("bricks").map { it.asJsonObject }
        assertTrue(bricks.size in 4..70)
        bricks.forEach { assertEquals(b, num(it, "hi") - num(it, "lo"), 0.02) }
        bricks.zipWithNext().forEach { (p, q) ->
            if (p["up"].asBoolean == q["up"].asBoolean) assertEquals(if (q["up"].asBoolean) num(p, "hi") else num(p, "lo"), if (q["up"].asBoolean) num(q, "lo") else num(q, "hi"), 0.02)
        }
        assertEquals(series(infy).close.last(), num(d, "last"), 0.01)
        assertNotNull(TermTesting.error(runBlocking { PricePatSwingmap.run("INFY", PackTesting.real()) }))
    }

    @Test fun trendAgeCountsSessionsSinceTheCross() {
        PackTesting.assertVisuals(PricePatTrendage, daily)
        val json = runBlocking { PricePatTrendage.run("INFY", daily) }
        val c = series(infy).close; val m50 = Quant.sma(c, 50); val m200 = Quant.sma(c, 200)
        val side = m50.last()!! > m200.last()!!
        val age = (c.indices.reversed().takeWhile { it >= 199 && (m50[it]!! > m200[it]!!) == side }).count()
        assertEquals(if (side) age else -age, TermTesting.card(json)["trend_sessions"].asInt)
        val bars = TermTesting.viz(json, "netbars").getAsJsonArray("items")
        assertEquals((if (side) age else -age).toDouble(), bars.last().asJsonObject["value"].asDouble, 0.0)
        assertNotNull(TermTesting.error(runBlocking { PricePatTrendage.run("INFY", PackTesting.real()) }))
    }

    @Test fun monthDialCountsEveryCompleteMonth() {
        val raw = fx("nifty_max_1mo.json"); val f = PackTesting.real(charts = mapOf("^NSEI" to raw))
        PackTesting.assertVisuals(PricePatMonthheat, f)
        val json = runBlocking { PricePatMonthheat.run("NIFTY", f) }
        val s = series(raw); val all = TechMath.monthlyReturns(s.dates, s.close).filterKeys { it.isBefore(YearMonth.of(2026, 12)) }
        val dec = all.filterKeys { it.monthValue == 12 }.values
        val m = TermTesting.viz(json, "polarmonth").getAsJsonArray("months").map { it.asJsonObject }.first { it["label"].asString == "Dec" }
        assertEquals(dec.size, m["n"].asInt); assertEquals(dec.count { it > 0 }, m["up"].asInt); assertEquals(dec.average(), num(m, "avg"), 0.006)
        assertEquals(all.size, TermTesting.card(json)["months"].asInt)
        val years = TermTesting.viz(json, "yearbars").getAsJsonArray("items").map { it.asJsonObject }
        val y2025 = s.close[s.dates.indexOfLast { it.year == 2025 }] / s.close[s.dates.indexOfLast { it.year == 2024 }] * 100 - 100
        assertEquals(y2025, num(years.first { it["label"].asString == "2025" }, "value"), 0.06)
        assertNotNull(TermTesting.error(runBlocking { PricePatMonthheat.run("NIFTY", PackTesting.real()) }))
    }

    @Test fun yearPathAgainstPastYears() {
        val raw = fx("nifty_10y_1wk.json"); val f = PackTesting.real(charts = mapOf("^NSEI" to raw))
        PackTesting.assertVisuals(PricePatYearpath, f)
        val json = runBlocking { PricePatYearpath.run("NIFTY", f) }
        val s = series(raw)
        val base = s.close[s.dates.indexOfLast { it.with(DayOfWeek.MONDAY).plusDays(4).year == 2025 }]
        val now = TermTesting.viz(json, "seasonline").getAsJsonArray("now").last().asJsonArray
        assertEquals((s.close.last() / base - 1) * 100, now[1].asDouble, 0.006)
        val bars = TermTesting.viz(json, "yearbars").getAsJsonArray("items").map { it.asJsonObject["label"].asString }
        assertEquals((2017..2026).map { it.toString() }, bars)
        assertNotNull(TermTesting.error(runBlocking { PricePatYearpath.run("NIFTY", PackTesting.real()) }))
    }

    @Test fun weekdayStatsCountEverySession() {
        PackTesting.assertVisuals(PricePatDowstats, daily)
        val json = runBlocking { PricePatDowstats.run("NIFTY", daily) }
        val s = series(nifty)
        val fri = (1 until s.size).filter { s.dates[it].dayOfWeek == DayOfWeek.FRIDAY }.map { (s.close[it] / s.close[it - 1] - 1) * 100 }
        val bar = TermTesting.viz(json, "divbars").getAsJsonArray("items").map { it.asJsonObject }.first { it["label"].asString == "Fri" }
        assertEquals(fri.average(), num(bar, "value"), 0.0006)
        assertTrue(bar["note"].asString.endsWith("of ${fri.size}"))
        assertNotNull(TermTesting.error(runBlocking { PricePatDowstats.run("NIFTY", PackTesting.real()) }))
    }

    @Test fun streaksFindTheCurrentRun() {
        PackTesting.assertVisuals(PricePatStreaks, daily)
        val json = runBlocking { PricePatStreaks.run("NIFTY", daily) }
        val c = series(nifty).close; val dir = c.last().compareTo(c[c.size - 2])
        val len = (c.size - 1 downTo 1).takeWhile { c[it].compareTo(c[it - 1]) == dir }.count()
        assertEquals(dir.coerceIn(-1, 1) * len, TermTesting.card(json)["current_run"].asInt)
        val rows = TermTesting.viz(json, "butterfly").getAsJsonArray("rows").map { it.asJsonObject }
        val ups = rows.sumOf { it["right"].asInt }; val downs = rows.sumOf { it["left"].asInt }
        assertTrue(kotlin.math.abs(ups - downs) <= 2)                                              // runs alternate (ties aside)
        assertNotNull(TermTesting.error(runBlocking { PricePatStreaks.run("NIFTY", PackTesting.real()) }))
    }

    @Test fun turnOfMonthLabelsTheRightSessions() {
        PackTesting.assertVisuals(PricePatTurnofmonth, daily)
        val json = runBlocking { PricePatTurnofmonth.run("NIFTY", daily) }
        val s = series(nifty)
        val firsts = s.dates.indices.drop(1).groupBy { YearMonth.from(s.dates[it]) }.toSortedMap().values.drop(1).map { it.first() }
        val want = firsts.map { (s.close[it] / s.close[it - 1] - 1) * 100 }.average()
        val bar = TermTesting.viz(json, "divbars").getAsJsonArray("items").map { it.asJsonObject }.first { it["label"].asString == "1st" }
        assertEquals(want, num(bar, "value"), 0.0006)
        assertNotNull(TermTesting.error(runBlocking { PricePatTurnofmonth.run("NIFTY", PackTesting.real()) }))
    }

    @Test fun expiryFollowsNseRuleAndHolidays() {
        val days = series(nifty).dates
        assertEquals(LocalDate.of(2025, 8, 28), PricePatExpiryweek.expiry(YearMonth.of(2025, 8), days))       // last Thursday
        assertEquals(LocalDate.of(2025, 9, 30), PricePatExpiryweek.expiry(YearMonth.of(2025, 9), days))       // last Tuesday from Sep 2025
        assertTrue(LocalDate.of(2026, 11, 24) !in days)                                                        // Guru Nanak Jayanti, no session
        assertEquals(LocalDate.of(2026, 11, 23), PricePatExpiryweek.expiry(YearMonth.of(2026, 11), days))     // moved to the session before
        assertEquals(null, PricePatExpiryweek.expiry(YearMonth.of(2026, 12), days))                           // not reached yet
        PackTesting.assertVisuals(PricePatExpiryweek, daily)
        val json = runBlocking { PricePatExpiryweek.run("NIFTY", daily) }
        val last = TermTesting.viz(json, "netbars").getAsJsonArray("items").last().asJsonObject
        assertEquals("Nov '26", last["label"].asString)
        val s = series(nifty); val fri = s.dates.indexOf(LocalDate.of(2026, 11, 27)); val prevFri = s.dates.indexOf(LocalDate.of(2026, 11, 20))
        assertEquals((s.close[fri] / s.close[prevFri] - 1) * 100, num(last, "value"), 0.006)
        assertNotNull(TermTesting.error(runBlocking { PricePatExpiryweek.run("NIFTY", PackTesting.real()) }))
    }

    @Test fun holidaysFromNseList() {
        val f = PackTesting.real(nse = mapOf("holiday-master" to fx("holidays.json")))
        PackTesting.assertVisuals(PricePatHolidays, f)
        val json = runBlocking { PricePatHolidays.run("", f) }
        val card = TermTesting.card(json)["card"].asJsonObject
        assertTrue(card["headline"].asString, card["headline"].asString.startsWith("Christmas · Fri 25 Dec"))
        val months = TermTesting.viz(json, "netbars").getAsJsonArray("items").map { it.asJsonObject["value"].asInt }
        assertEquals(261 - 16, months.sum())                     // 2026 has 261 weekdays; 16 of the 20 listed holidays fall on one
        assertEquals(23 - 1, months[11])                          // December: 23 weekdays less Christmas
        assertTrue(TermTesting.card(json)["summary"].asString.contains("245 weekday sessions"))
        assertTrue(TermTesting.error(runBlocking { PricePatHolidays.run("", PackTesting.real()) })!!.contains("holiday list"))
    }
}

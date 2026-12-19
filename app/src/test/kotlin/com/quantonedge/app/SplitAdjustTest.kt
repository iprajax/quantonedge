package com.quantonedge.app

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.PanelFile
import com.quantonedge.app.ai.data.SplitAdjust
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

/** Real NSE history (3 years, recorded on the phone) and NSE's own corporate-action records for the same stocks. */
class SplitAdjustTest {
    private val res = "src/test/resources/packs"
    private fun panel() = PanelFile.read(File("$res/shared/panel_real.bin"))!!
    private fun actions() = listOf("hdfcbank", "reliance", "kotakbank", "techm").flatMap { SplitAdjust.parse(File("$res/splits/ca_$it.json").readText()) }

    @Test fun ratiosAreReadFromNseWording() {
        assertEquals(2.0, SplitAdjust.factor("Bonus 1:1")!!, 1e-9)
        assertEquals(2.5, SplitAdjust.factor("Bonus 3:2")!!, 1e-9)
        assertEquals(5.0, SplitAdjust.factor("Face Value Split (Sub-Division) - From Rs 5/- Per Share To Re 1/- Per Share")!!, 1e-9)
        assertEquals(5.0, SplitAdjust.factor("Face Value Split From Rs.10/- To Rs.2/-")!!, 1e-9)
        assertEquals(2.5, SplitAdjust.factor("Face Value Split (Sub-Division) - From Rs 5/- Per Share To Rs 2/- Per Share")!!, 1e-9)
        assertNull(SplitAdjust.factor("Scheme Of Arrangement - Bonus Ncrps 4:1"))
        assertNull(SplitAdjust.factor("Dividend - Rs 11 Per Share"))
    }

    @Test fun exDateCrashesInRealHistoryBecomeTheRealMove() {
        val p = panel()
        fun ret(sym: String, day: String) = p.ret[p.of(sym)!!][p.dates.indexOf(LocalDate.parse(day))].toDouble()
        val before = mapOf("HDFCBANK" to "2025-08-26", "RELIANCE" to "2024-10-28", "KOTAKBANK" to "2026-01-14", "TECHM" to "2026-11-30")
        before.forEach { (s, d) -> assertTrue("$s $d raw ${ret(s, d)}", ret(s, d) < -0.4) }
        val lastBefore = before.keys.associateWith { s -> p.adj[p.of(s)!!].last() }

        val applied = SplitAdjust.apply(p, actions())
        assertEquals(before.keys, applied.map { it.symbol }.toSet())
        before.forEach { (s, d) -> assertTrue("$s $d adjusted ${ret(s, d)}", kotlin.math.abs(ret(s, d)) < 0.08) }
        // the latest price is still the real traded close; only the days before the ex-date are rescaled
        lastBefore.forEach { (s, v) -> assertEquals(v, p.adj[p.of(s)!!].last(), 1e-3f) }
        // older records (2017-2019 splits/bonuses) fall outside the stored window and change nothing
        assertTrue(applied.all { it.exDate.year >= 2024 })
    }

    @Test fun aDayThatDoesNotMatchTheRatioIsLeftAlone() {
        val p = panel()
        val s = p.of("INFY")!!; val d = p.dates.size - 3
        val r = p.ret[s][d]
        val applied = SplitAdjust.apply(p, listOf(SplitAdjust.Action("INFY", p.dates[d], 2.0, "Bonus 1:1")))
        assertTrue(applied.isEmpty()); assertEquals(r, p.ret[s][d])
    }

    // Real NSE history of five stocks (recorded on the phone, Dec 2023 to Dec 2026), NSE's own records for them, and
    // SIEMENS's row from NSE's daily file for its demerger ex-date (7 Apr 2025).
    private fun kinds() = PanelFile.read(File("$res/splits/panel_kinds.bin"))!!
    private fun kindActions() = SplitAdjust.parse(File("$res/splits/ca_kinds.json").readText())
    private fun Panel.retOn(sym: String, day: String) = ret[of(sym)!!][dates.indexOf(LocalDate.parse(day))].toDouble()

    @Test fun rightsDividendDemergerAndALateExDateAreReadFromNseFigures() {
        val p = kinds()
        val days = mapOf("NAGREEKEXP" to "2024-01-30", "SETCO" to "2026-06-02", "SIEMENS" to "2025-04-07", "DOLPHIN" to "2024-01-29")
        days.forEach { (s, d) -> assertTrue("$s $d raw ${p.retOn(s, d)}", p.retOn(s, d) < -0.4) }
        val row = Bhavcopy.parse(File("$res/splits/bhav_20250407_siemens.csv").readText()).single { it.symbol == "SIEMENS" }
        assertEquals(2450.0, row.open, 1e-9); assertEquals(4928.15, row.prev, 1e-9)
        val acts = kindActions().map { if (it.symbol == "SIEMENS" && it.isDemerger) it.copy(dayRatio = row.prev / row.open) else it }
        val last = days.keys.associateWith { p.adj[p.of(it)!!].last() }

        val applied = SplitAdjust.apply(p, acts).associateBy { it.symbol }
        assertEquals(days.keys, applied.keys)
        days.forEach { (s, d) -> assertTrue("$s $d adjusted ${p.retOn(s, d)}", kotlin.math.abs(p.retOn(s, d)) < 0.25) }
        // SIEMENS: ₹4,928.15 the day before ÷ ₹2,450 set by the special pre-open session
        assertEquals(4928.15 / 2450, applied["SIEMENS"]!!.factor, 0.002)
        // DOLPHIN: the 10:1 split's record is dated 25 Jan 2024, but the stock next traded (and moved) on 29 Jan
        assertEquals(10.0, applied["DOLPHIN"]!!.factor, 1e-9)
        // small dividends never move a day by 15% or more, so they change nothing
        assertTrue(applied.values.none { it.symbol == "SIEMENS" && it.exDate.year == 2026 })
        last.forEach { (s, v) -> assertEquals(v, p.adj[p.of(s)!!].last(), 1e-3f) }
    }

    @Test fun aDemergerWithoutItsOpeningPriceIsLeftAlone() {
        val p = kinds()
        val raw = p.retOn("SIEMENS", "2025-04-07")
        SplitAdjust.apply(p, kindActions().filter { it.symbol == "SIEMENS" })
        assertEquals(raw, p.retOn("SIEMENS", "2025-04-07"), 1e-9)
    }

    @Test fun theRightsRatioIsTheTheoreticalExRightsPrice() {
        // 3 new for every 2 held at face value ₹5 + premium ₹15 = ₹20, on a ₹100 previous close: (2×100 + 3×20) ÷ 5 = 52
        val a = SplitAdjust.Action("X", LocalDate.of(2024, 1, 30), 1.0, "Rights 3:2 @ Premium Rs 15/-", faceValue = 5.0)
        assertEquals(100.0 / 52, SplitAdjust.ratio(a, 100.0), 1e-9)
        // an issue priced above the market adds nothing to adjust
        assertEquals(1.0, SplitAdjust.ratio(a, 15.0), 1e-9)
    }

    @Test fun rightsEntitlementsAreNotShares() {
        assertTrue(Bhavcopy.isEntitlement("IRIS-RE")); assertTrue(Bhavcopy.isEntitlement("BHANDA-RE1"))
        assertTrue(!Bhavcopy.isEntitlement("RELIANCE")); assertTrue(!Bhavcopy.isEntitlement("SHRE"))
        assertTrue(!Bhavcopy.isCompany("IRIS-RE", "INE00EX01016"))
    }

    @Test fun recordsSurviveTheLocalFile() {
        val a = actions()
        assertEquals(a, SplitAdjust.decode(SplitAdjust.encode(a)))
    }
}

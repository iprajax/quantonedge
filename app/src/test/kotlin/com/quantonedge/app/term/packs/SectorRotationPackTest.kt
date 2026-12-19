package com.quantonedge.app.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.ai.term.packs.SectorRotationKit
import com.quantonedge.app.ai.term.packs.SectorRotationPack
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.roundToInt

class SectorRotationPackTest {
    private val fetch = PackTesting.real()
    private fun run(f: com.quantonedge.app.ai.term.Feature, arg: String = "") = runBlocking { f.run(arg, fetch) }
    private fun items(json: String, type: String) = TermTesting.viz(json, type).getAsJsonArray("items").map { it.asJsonObject }
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }

    /** The index close on [d] or the last session before it, straight from the recorded history. */
    private fun close(name: String, d: LocalDate) = PackTesting.indexHistory.getValue(name).last { !it.date.isAfter(d) }.close
    private fun r1(v: Double) = (v * 10).roundToInt() / 10.0
    private val last = LocalDate.of(2026, 12, 11)

    @Test fun everyCommandDrawsWhatItDeclares() {
        assertEquals(9, SectorRotationPack.features.size)
        SectorRotationPack.features.forEach { PackTesting.assertVisuals(it, fetch) }
    }

    @Test fun commandsAreRegisteredAndOffline() {
        val ids = Terminal.FEATURES.map { it.id }
        SectorRotationPack.features.forEach { f -> assertEquals(1, ids.count { it == f.id }); assertTrue(!f.needsWeb) }
    }

    @Test fun rrgBarsAreThePlainThirteenWeekRelativeReturn() {
        val json = run(SectorRotationPack.Rrg)
        val it = items(json, "divbars").first { it["label"].asString == "IT" }["value"].asDouble
        // weekly closes: 11 Dec 2026 against 11 Sep 2026, thirteen weeks earlier
        val want = ((close("Nifty IT", last) / close("Nifty 50", last)) / (close("Nifty IT", LocalDate.of(2026, 9, 11)) / close("Nifty 50", LocalDate.of(2026, 9, 11))) - 1) * 100
        assertEquals(r1(want), it, 1e-9)
        val pts = TermTesting.viz(json, "rrg").getAsJsonArray("points")
        assertEquals(18, pts.size())
        assertTrue(pts.all { p -> p.asJsonObject.getAsJsonArray("tail").size() == 5 })
    }

    @Test fun rrgReadsNamedSectorsAndClassifiesQuadrants() {
        assertEquals(listOf("Nifty Private Bank", "Nifty IT", "Nifty Auto"), SectorRotationKit.named("private bank, it auto").map { it.index }.sortedBy { listOf("Nifty Private Bank", "Nifty IT", "Nifty Auto").indexOf(it) })
        assertEquals(listOf("Nifty PSU Bank"), SectorRotationKit.named("psu bank").map { it.index })
        val json = run(SectorRotationPack.Rrg, "bank it")
        val pts = TermTesting.viz(json, "rrg").getAsJsonArray("points")
        assertEquals(2, pts.size()); assertEquals(13, pts[0].asJsonObject.getAsJsonArray("tail").size())
        val q = SectorRotationKit.quad(SectorRotationKit.Rrg(last, 101.0, 99.0, 1.0))
        assertEquals(SectorRotationKit.Quad.WEAKENING, q)
        assertNotNull(TermTesting.error(run(SectorRotationPack.Rrg, "zzz")))
    }

    @Test fun heatCellsAreIndexReturns() {
        val json = run(SectorRotationPack.SectorHeat)
        val d = TermTesting.viz(json, "corrgrid")
        val rows = d.getAsJsonArray("rows").map { it.asString }; val cols = d.getAsJsonArray("cols").map { it.asString }
        val cell = { r: String, c: String -> d.getAsJsonArray("cells")[rows.indexOf(r)].asJsonArray[cols.indexOf(c)].asDouble }
        assertEquals(r1((close("Nifty 50", last) / close("Nifty 50", LocalDate.of(2025, 12, 31)) - 1) * 100), cell("Nifty 50", "YTD"), 1e-9)
        assertEquals(r1((close("Nifty IT", last) / close("Nifty IT", LocalDate.of(2025, 12, 31)) - 1) * 100), cell("IT", "YTD"), 1e-9)
        val rel = TermTesting.viz(run(SectorRotationPack.SectorHeat, "vs nifty"), "corrgrid")
        assertTrue("Nifty 50" !in rel.getAsJsonArray("rows").map { it.asString })
    }

    @Test fun bumpLeaderHasTheBestThreeMonthReturn() {
        val json = run(SectorRotationPack.SectorBump)
        val best = com.quantonedge.app.ai.data.Sectors.ALL.maxBy { close(it.index, last) / close(it.index, last.minusMonths(3)) }
        assertTrue(TermTesting.card(json).getAsJsonObject("card")["headline"].asString.startsWith(SectorRotationKit.label(best)))
        val series = TermTesting.viz(json, "bump").getAsJsonArray("series").map { it.asJsonObject }
        assertEquals(18, series.size)
        val leader = series.first { s -> s.getAsJsonArray("ranks").last().asInt == 1 }
        assertEquals(SectorRotationKit.label(best), leader["name"].asString)
    }

    @Test fun correlationGridIsSymmetricAndMatchesThePairwiseFormula() {
        val json = run(SectorRotationPack.SectorCorr)
        val d = TermTesting.viz(json, "corrgrid")
        val labels = d.getAsJsonArray("labels").map { it.asString }
        assertEquals(12, labels.size)
        val m = d.getAsJsonArray("cells").map { r -> r.asJsonArray.map { it.asDouble } }
        val i = labels.indexOf("IT"); val j = labels.indexOf("Bank")
        assertEquals(m[i][j], m[j][i], 1e-12); assertEquals(1.0, m[i][i], 1e-12)
        // independent check: Pearson correlation of the last 250 shared daily returns
        val names = SectorRotationKit.DISTINCT + "Nifty 50"
        val maps = names.associateWith { n -> PackTesting.indexHistory.getValue(n).associate { it.date to it.close } }
        val dates = PackTesting.indexHistory.getValue("Nifty 50").map { it.date }.filter { dd -> maps.values.all { dd in it } }.takeLast(251)
        fun rets(n: String) = dates.zipWithNext().map { (a, b) -> maps.getValue(n).getValue(b) / maps.getValue(n).getValue(a) - 1 }
        val a = rets("Nifty IT"); val b = rets("Nifty Bank"); val ma = a.average(); val mb = b.average()
        val c = a.indices.sumOf { (a[it] - ma) * (b[it] - mb) } / Math.sqrt(a.sumOf { (it - ma) * (it - ma) } * b.sumOf { (it - mb) * (it - mb) })
        assertEquals((c * 100).roundToInt() / 100.0, m[i][j], 1e-9)
        assertEquals(18, TermTesting.viz(run(SectorRotationPack.SectorCorr, "all"), "corrgrid").getAsJsonArray("labels").size())
    }

    @Test fun breadthCountsMembersAboveTheirFiftyDayAverage() {
        val json = run(SectorRotationPack.SectorWidth)
        val p = PackTesting.panel; val day = p.days - 1
        val members = PackTesting.sectorBook.members.getValue("Nifty IT").mapNotNull { p.of(it) }
        val measured = members.filter { s -> !p.adj[s][day].isNaN() && Market.sma(p, s, day, 50) != null }
        val up = measured.count { s -> p.adj[s][day] > Market.sma(p, s, day, 50)!! }
        val row = table(json).first { it[0] == "IT" }
        assertEquals("${(up * 100.0 / measured.size).roundToInt()}%", row[1])
        assertEquals("${measured.size}/10", row[4])
    }

    @Test fun valuationUsesNsePublishedPe() {
        val itPe = PackTesting.indexHistory.getValue("Nifty IT").last().pe!!
        val one = run(SectorRotationPack.SectorValue, "IT")
        val pe = TermTesting.viz(one, "overlay").getAsJsonArray("price").last().asDouble
        assertEquals(itPe, pe, 1e-9)
        val board = run(SectorRotationPack.SectorValue)
        val bar = items(board, "divbars").first { it["label"].asString == "IT" }
        assertTrue(bar["note"].asString.startsWith("P/E ${String.format(java.util.Locale.US, "%.1f", itPe)}"))
        assertNotNull(TermTesting.error(run(SectorRotationPack.SectorValue, "qwerty")))
    }

    @Test fun leadGapIsSectorMinusNifty() {
        val json = run(SectorRotationPack.SectorLead)
        val from = last.minusMonths(3)
        val want = ((close("Nifty IT", last) / close("Nifty IT", from) - 1) - (close("Nifty 50", last) / close("Nifty 50", from) - 1)) * 100
        assertEquals(r1(want), items(json, "divbars").first { it["label"].asString == "IT" }["value"].asDouble, 1e-9)
    }

    @Test fun pathTableComparesWithNifty() {
        val json = run(SectorRotationPack.SectorPath, "IT")
        val y = table(json).first { it[0] == "1Y" }
        val it1y = (close("Nifty IT", last) / close("Nifty IT", last.minusYears(1)) - 1) * 100
        assertEquals((if (it1y > 0) "+" else "−") + String.format(java.util.Locale.US, "%.1f", abs(it1y)) + "%", y[1])
        assertNotNull(TermTesting.error(run(SectorRotationPack.SectorPath)))
    }

    @Test fun turnoverShareIsMembersOverEveryStock() {
        val json = run(SectorRotationPack.SectorMix)
        val p = PackTesting.panel; val day = p.days - 1
        fun sum(stocks: Collection<Int>) = stocks.sumOf { s -> (day - 19..day).sumOf { i -> p.value[s][i].takeIf { v -> !v.isNaN() }?.toDouble() ?: 0.0 } }
        val bank = PackTesting.sectorBook.members.getValue("Nifty Bank").mapNotNull { p.of(it) }
        val want = sum(bank) / sum(p.symbols.indices.toList()) * 100
        assertEquals(r1(want), items(json, "netbars").first { it["label"].asString == "Bank" }["value"].asDouble, 1e-9)
    }

    @Test fun otherPeriodsAndSectorsAlsoDraw() {
        listOf(SectorRotationPack.SectorBump to "1m", SectorRotationPack.SectorCorr to "3m", SectorRotationPack.SectorPath to "psu bank 3y",
            SectorRotationPack.SectorPath to "metal 6m", SectorRotationPack.SectorValue to "media", SectorRotationPack.SectorLead to "1y", SectorRotationPack.Rrg to "bank it auto pharma metal").forEach { (f, a) ->
            val json = run(f, a)
            assertEquals("/${f.id} $a", null, TermTesting.error(json))
            PackTesting.dump(json, "x_${f.id}_" + a.replace(Regex("[^A-Za-z0-9]+"), "_"))
        }
    }

    @Test fun withoutLocalHistoryEveryCommandSaysWhatIsMissing() = runBlocking {
        val empty = TermTesting.Fake()
        SectorRotationPack.features.forEach { f -> assertNotNull("/${f.id}", TermTesting.error(f.run(f.visuals.first().arg, empty))) }
    }
}

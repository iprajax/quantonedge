package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.packs.BreadthPack
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every figure checked here is recomputed straight from the shared real NSE history (PackTesting.panel), not read back from the pack's own code. */
class BreadthPackTest {
    private val p = PackTesting.panel
    private val last = p.days - 1
    private val liquid = Market.liquid(p, last)
    private val adv = liquid.count { p.ret[it][last] > 0f }
    private val dec = liquid.count { p.ret[it][last] < 0f }

    private fun feature(id: String): Feature = BreadthPack.features.first { it.id == id }
    private fun card(id: String): JsonObject = runBlocking { TermTesting.card(feature(id).run("", PackTesting.real())) }.also { assertTrue(it["error"] == null) }
    private fun JsonObject.text(key: String) = getAsJsonObject("card")[key].asString
    private fun number(s: String): Double = Regex("""[+−-]?\d[\d,]*(\.\d+)?""").find(s)!!.value.replace("−", "-").replace(",", "").toDouble()
    private fun median(xs: List<Double>): Double { val s = xs.sorted(); val i = (s.size - 1) / 2.0; return (s[i.toInt()] + s[kotlin.math.ceil(i).toInt()]) / 2 }
    private fun asOf(s: Int, d: Int): Float { var i = d; while (i >= 0) { if (!p.adj[s][i].isNaN()) return p.adj[s][i]; i-- }; return Float.NaN }
    private fun universeAt(d: Int) = Market.liquid(p, Market.monthEnds(p).last { it <= d })

    @Test fun everyCommandDrawsWhatItDeclares() {
        assertEquals(listOf("adline", "hilo", "above200", "thrust", "mcclellan", "updownvol", "dispersion", "participation", "breadthmap"), BreadthPack.features.map { it.id })
        for (f in BreadthPack.features) PackTesting.assertVisuals(f, PackTesting.real())
    }

    @Test fun withoutMarketHistoryEveryCommandAsksForIt() = runBlocking {
        for (f in BreadthPack.features) {
            val err = TermTesting.error(f.run("", TermTesting.Fake()))
            assertNotNull("/${f.id} should explain what is missing", err)
            assertTrue("/${f.id}: $err", err!!.contains("/data"))
        }
    }

    @Test fun adlineCountsTodaysAdvancesAndDeclines() {
        assertTrue(adv + dec > 50)
        assertTrue(card("adline").text("sub").contains("today $adv up, $dec down"))
    }

    @Test fun hiloCountsNewClosingHighs() {
        val highs = liquid.count { s ->
            val win = (last - 252..last).map { p.adj[s][it] }.filter { !it.isNaN() }
            win.size > 126 && !p.adj[s][last].isNaN() && p.adj[s][last] >= win.max()
        }
        assertEquals(highs.toDouble(), number(card("hilo").text("headline")), 0.0)
    }

    @Test fun above200MatchesTheShareAboveTheirOwnAverage() {
        val known = liquid.mapNotNull { s -> Market.sma(p, s, last, 200)?.let { p.adj[s][last] > it } }
        assertEquals(known.count { it } * 100.0 / known.size, number(card("above200").text("headline")), 0.5)
    }

    @Test fun thrustShowsTodaysAdvancingShare() {
        val share = adv * 100.0 / (adv + dec)
        assertTrue(card("thrust").text("sub").contains("(${String.format(java.util.Locale.US, "%.1f", share)}% advancing)"))
    }

    @Test fun mcclellanVerdictCarriesTodaysNetAdvances() {
        val v = TermTesting.blocks(card("mcclellan").toString()).first { it["type"].asString == "verdict" }
        val item = v.getAsJsonArray("items").map { it.asJsonObject }.first { it["label"].asString == "Today's net advances" }
        assertEquals("$adv up − $dec down", item["detail"].asString)
    }

    @Test fun updownvolSharesTradedValueByDirection() {
        var up = 0.0; var down = 0.0
        for (s in liquid) { val v = p.value[s][last].toDouble().takeIf { !it.isNaN() } ?: 0.0; if (p.ret[s][last] > 0f) up += v else if (p.ret[s][last] < 0f) down += v }
        assertEquals(up * 100 / (up + down), number(card("updownvol").text("headline")), 0.5)
    }

    @Test fun dispersionHeadlineIsTheLatestMonthsMedianStock() {
        val ends = Market.monthEnds(p); val a = ends[ends.size - 2]
        val r = Market.liquid(p, a).mapNotNull { s -> val x = asOf(s, a); val y = asOf(s, last); if (x.isNaN() || y.isNaN() || x <= 0f) null else (y / x - 1.0) * 100 }
        assertEquals(median(r), number(card("dispersion").text("headline")), 0.05)
    }

    @Test fun participationCountsStocksBeatingTheNifty() {
        val nifty = PackTesting.indexHistory.getValue("Nifty 50").sortedBy { it.date }
        fun close(d: Int) = nifty.last { !it.date.isAfter(p.dates[d]) }.close
        val a = last - 63; val ix = (close(last) / close(a) - 1) * 100
        val r = universeAt(a).mapNotNull { s -> val x = asOf(s, a); val y = asOf(s, last); if (x.isNaN() || y.isNaN() || x <= 0f) null else (y / x - 1.0) * 100 }
        val c = card("participation")
        assertEquals(r.count { it > ix } * 100.0 / r.size, number(c.text("headline")), 0.5)
        assertTrue(c.text("headline").endsWith("over 3 months"))
    }

    @Test fun breadthmapUsesOfficialSectorMembers() {
        val members = PackTesting.sectorBook.members.getValue("Nifty IT").mapNotNull { p.of(it) }.distinct().filter { !p.adj[it][last].isNaN() }
        val known = members.mapNotNull { s -> Market.sma(p, s, last, 50)?.let { p.adj[s][last] > it } }
        val items = TermTesting.viz(card("breadthmap").toString(), "thermo").getAsJsonArray("items").map { it.asJsonObject }
        assertEquals(known.count { it } * 100.0 / known.size, items.first { it["name"].asString == "IT" }["value"].asDouble, 0.05)
    }
}

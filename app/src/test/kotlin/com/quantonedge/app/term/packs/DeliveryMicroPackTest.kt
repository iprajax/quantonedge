package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.ai.term.packs.DeliveryMicroCircuitsFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroMapFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroScatterFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroTrendFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroPack
import com.quantonedge.app.ai.term.packs.DeliveryMicroLiquidityFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroPriceBandsFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroSeriesMixFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroTradeSizeFeature
import com.quantonedge.app.ai.term.packs.DeliveryMicroTurnoverTopFeature
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every card is built from recorded NSE responses (see src/test/resources/packs/delivmicro/README.txt): the full bhavcopy with
 * delivery for ten sessions to 11 Dec 2026, the security list with price bands, and the price-band hitters feed.
 */
class DeliveryMicroPackTest {
    private val unit = "delivmicro"
    private val sessions = listOf("30112026", "01122026", "02122026", "03122026", "04122026", "07122026", "08122026", "09122026", "10122026", "11122026")
    private val latest = PackTesting.fixture(unit, "bhav_11122026.csv")
    private val pages = sessions.associate { "sec_bhavdata_full_$it" to PackTesting.fixture(unit, "bhav_$it.csv") } + ("sec_list.csv" to PackTesting.fixture(unit, "sec_list.csv"))
    private val bandHitters = PackTesting.fixture(unit, "price_band_hitter.json")
    private fun fetch() = PackTesting.real(nse = mapOf("live-analysis-price-band-hitter" to bandHitters), pages = pages)

    private fun run(f: Feature, arg: String = "", with: Fetch = fetch()) = runBlocking { f.run(arg, with) }
    private fun headline(json: String) = TermTesting.card(json).getAsJsonObject("card")["headline"].asString
    private fun sub(json: String) = TermTesting.card(json).getAsJsonObject("card")["sub"].asString
    private fun kicker(json: String) = TermTesting.card(json).getAsJsonObject("card")["kicker"].asString
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun JsonObject.items(key: String = "items") = getAsJsonArray(key).map { it.asJsonObject }

    /** The fixture's own rows, read independently of the pack: symbol, series and the raw cells. */
    private val rows = latest.lines().drop(1).filter { it.isNotBlank() }.map { line -> line.split(',').map { it.trim() } }
    private fun lacs(series: Set<String>) = rows.filter { it[1] in series }.sumOf { it[11].toDouble() }

    @Test fun packIsWellFormed() {
        assertEquals(9, DeliveryMicroPack.features.size)
        assertEquals(setOf("delivmap", "delivscatter", "delivtrend", "turnovertop", "tradesize", "liquidity", "circuits", "pricebands", "seriesmix"), DeliveryMicroPack.features.map { it.id }.toSet())
        assertTrue(DeliveryMicroPack.hosts.isEmpty())
        for (f in DeliveryMicroPack.features) assertTrue("/${f.id} draws fewer than two D3 charts", f.visuals.count { !it.renderer.startsWith("block:") } >= 2)
        assertEquals(DeliveryMicroTrendFeature to "INFY", Terminal.match("delivery trend of INFY"))
        assertEquals(DeliveryMicroLiquidityFeature to "INFY", Terminal.match("how liquid is INFY"))
        assertEquals(DeliveryMicroTurnoverTopFeature to "", Terminal.match("turnover concentration"))
    }

    @Test fun delivMapSizesTilesByRupeesDelivered() {
        PackTesting.assertVisuals(DeliveryMicroMapFeature, fetch())
        val json = run(DeliveryMicroMapFeature)
        assertEquals("40 most-traded stocks · delivery map · 11 Dec", kicker(json))
        // INFY, 11 Dec: 1,24,03,872 shares delivered at an average ₹1,210.15 = ₹1,501.05 Cr; close 1204.00 against 1228.00
        val infy = TermTesting.viz(json, "treemap").items().first { it["label"].asString == "INFY" }
        assertEquals(1501.05, infy["value"].asDouble, 1e-9)
        assertEquals(-1.95, infy["change"].asDouble, 1e-9)
        assertEquals(1204.0, infy["price"].asDouble, 1e-9)
        val dot = TermTesting.viz(json, "strip").items("rows").single().items("points").first { it["label"].asString == "INFY" }
        assertEquals(70.66, dot["x"].asDouble, 1e-9)
        assertEquals(2124.39, dot["size"].asDouble, 1e-9)
        assertEquals("red", dot["color"].asString)
        assertEquals(40, TermTesting.viz(json, "treemap").items().size)
        assertTrue(table(json).any { it[0] == "INFY" && it[1] == "₹1,501 Cr" && it[2] == "70.7%" && it[3] == "−1.95%" })
        assertTrue(TermTesting.card(json)["summary"].asString.contains("Source: NSE Archives."))
    }

    @Test fun delivMapForASectorUsesItsOfficialMembers() {
        val json = run(DeliveryMicroMapFeature, "it")
        assertEquals("Nifty IT · delivery map · 11 Dec", kicker(json))
        val members = PackTesting.sectorBook.members.getValue("Nifty IT").toSet()
        val tiles = TermTesting.viz(json, "treemap").items().map { it["label"].asString }
        assertTrue(tiles.isNotEmpty() && tiles.all { it in members } && "INFY" in tiles)
        assertTrue(TermTesting.card(json).getAsJsonArray("pills").map { it.asString }.contains("/delivscatter IT"))
        assertNotNull(TermTesting.error(run(DeliveryMicroMapFeature, "not a sector")))
    }

    @Test fun delivScatterPlotsDeliveryAgainstTheMove() {
        PackTesting.assertVisuals(DeliveryMicroScatterFeature, fetch())
        val json = run(DeliveryMicroScatterFeature)
        val q = TermTesting.viz(json, "quadrant")
        val infy = q.items("points").first { it["label"].asString == "INFY" }
        assertEquals(70.66, infy["x"].asDouble, 1e-9)
        assertEquals(-1.95, infy["y"].asDouble, 1e-9)
        assertEquals(30, q.items("points").size)
        assertEquals(0.0, q["yMid"].asDouble, 1e-9)
        // the dividing line is rupees delivered ÷ rupees traded over the same main-board rows the delivery map totals
        val market = TermTesting.card(run(DeliveryMicroScatterFeature))["market_delivery_pct"].asDouble
        assertTrue("market delivery share $market", market in 30.0..50.0)
        assertEquals(market, q["xMid"].asDouble, 1e-9)
        val boxes = TermTesting.viz(json, "boxplot").items("groups")
        assertTrue(boxes.size >= 3 && boxes.all { it["lo"].asDouble <= it["q1"].asDouble && it["q1"].asDouble <= it["med"].asDouble && it["med"].asDouble <= it["q3"].asDouble && it["q3"].asDouble <= it["hi"].asDouble })
        val liquid = rows.count { it[1] == "EQ" && it[0] in PackTesting.names && it[11].toDouble() >= 1000.0 && it[14] != "-" }
        assertTrue(sub(json).startsWith("$liquid stocks with ₹10 Cr+ traded"))
        assertEquals(liquid, boxes.sumOf { it["n"].asInt })
    }

    @Test fun turnoverTopRanksByRupeesTraded() {
        PackTesting.assertVisuals(DeliveryMicroTurnoverTopFeature, fetch())
        val json = run(DeliveryMicroTurnoverTopFeature)
        val p = TermTesting.viz(json, "pareto")
        // SWIGGY, 11 Dec: TURNOVER_LACS 508702.55 = ₹5,087.03 Cr, the day's largest
        assertEquals("SWIGGY", p.items()[0]["label"].asString)
        assertEquals(5087.03, p.items()[0]["value"].asDouble, 1e-9)
        assertEquals(12, p.items().size)
        val stocks = rows.filter { it[1] in setOf("SM", "ST") || (it[1] in setOf("EQ", "BE", "BZ") && it[0] in PackTesting.names) }
        assertEquals(stocks.sumOf { it[11].toDouble() } / 100, p["total"].asDouble, 0.01)
        val top10 = stocks.map { it[11].toDouble() }.sortedDescending().take(10).sum() / stocks.sumOf { it[11].toDouble() } * 100
        assertEquals(top10, TermTesting.card(json)["top10_share_pct"].asDouble, 0.006)
        assertEquals("Top 10 stocks = ${"%.1f".format(top10)}% of turnover", headline(json))
        val curve = TermTesting.viz(json, "curve").items("series").single().getAsJsonArray("points").map { it.asJsonArray }
        assertEquals(1, curve.first()[0].asInt)
        assertEquals(5087.03 / p["total"].asDouble * 100, curve.first()[1].asDouble, 0.006)
        assertTrue(curve.zipWithNext().all { (a, b) -> a[0].asInt < b[0].asInt && a[1].asDouble <= b[1].asDouble } && curve.last()[1].asDouble >= 90.0)
        assertEquals(listOf("SWIGGY", "₹5,087 Cr"), table(json).first().take(2))
    }

    @Test fun tradeSizeIsRupeesPerTrade() {
        PackTesting.assertVisuals(DeliveryMicroTradeSizeFeature, fetch())
        // INFY, 11 Dec: ₹2,124.39 Cr over 2,13,358 trades = ₹99,569 a trade
        val json = run(DeliveryMicroTradeSizeFeature, "INFY")
        assertEquals("₹99,569 per trade", headline(json))
        assertTrue(sub(json).startsWith("INFY · 2,13,358 trades made ₹2,124 Cr"))
        val box = TermTesting.viz(json, "boxplot")
        assertEquals(listOf("Top 100", "101–500", "501+", "SME", "T2T"), box.items("groups").map { it["label"].asString })
        assertEquals(99569.0, box.items("groups").first()["mark"].asDouble, 1e-9)
        assertEquals(100, box.items("groups").first()["n"].asInt)
        assertEquals("INFY", box["markLabel"].asString)
        val dots = TermTesting.viz(json, "strip").items("rows").single().items("points")
        assertEquals(100, dots.size)
        assertEquals(99569.0, dots.first { it["label"].asString == "INFY" }["x"].asDouble, 1e-9)
        assertTrue(dots.first { it["label"].asString == "INFY" }["tag"].asBoolean)
        val plain = run(DeliveryMicroTradeSizeFeature)
        assertTrue(headline(plain).endsWith("median trade in the 100 busiest stocks"))
        assertNull(TermTesting.viz(plain, "boxplot")["markLabel"])
        assertNotNull(TermTesting.error(run(DeliveryMicroTradeSizeFeature, "NOSUCHSYMBOL")))
    }

    @Test fun seriesMixSplitsTheCashMarket() {
        PackTesting.assertVisuals(DeliveryMicroSeriesMixFeature, fetch())
        val json = run(DeliveryMicroSeriesMixFeature)
        val slices = TermTesting.viz(json, "donut").items().associate { it["label"].asString to it["value"].asDouble }
        assertEquals(lacs(setOf("SM", "ST")) / 100, slices.getValue("SME platform"), 0.006)
        assertEquals(lacs(setOf("BE", "BZ")) / 100, slices.getValue("Trade-for-trade"), 0.006)
        assertEquals(lacs(setOf("RR", "IV")) / 100, slices.getValue("REITs & InvITs"), 0.006)
        val etfs = rows.filter { it[1] == "EQ" && it[0] !in PackTesting.names }.sumOf { it[11].toDouble() } / 100
        assertEquals(etfs, slices.getValue("ETFs & fund units"), 0.006)
        assertTrue("main-board stocks are left out of the ring", slices.keys.none { it.startsWith("Main-board") })
        val seg = table(json).first { it[0] == "SME platform" }
        assertEquals("SM, ST", seg[1])
        assertEquals(rows.count { it[1] == "SM" || it[1] == "ST" }.toString(), seg[2])
        assertEquals(rows.size, table(json).sumOf { it[2].replace(",", "").toInt() })
        assertTrue(TermTesting.viz(json, "boxplot")["log"].asBoolean)
    }

    @Test fun priceBandsJoinsTheBandListToTheDay() {
        PackTesting.assertVisuals(DeliveryMicroPriceBandsFeature, fetch())
        val json = run(DeliveryMicroPriceBandsFeature)
        val list = PackTesting.fixture(unit, "sec_list.csv").lines().drop(1).filter { it.isNotBlank() }.map { it.split(',').map { c -> c.trim() } }
            .filter { it[1] in setOf("SM", "ST") || (it[1] in setOf("EQ", "BE", "BZ") && it[0] in PackTesting.names) }
        val slices = TermTesting.viz(json, "donut").items().associate { it["label"].asString to it["value"].asInt }
        assertEquals(list.count { it[3] == "5" }, slices.getValue("5% band"))
        assertEquals(list.count { it[3] == "20" }, slices.getValue("20% band"))
        assertEquals(list.count { it[3] == "No Band" }, slices.getValue("No fixed band"))
        assertEquals(list.size, slices.values.sum())
        val bars = TermTesting.viz(json, "groupbars").items()
        assertEquals(100.0, bars.sumOf { it.getAsJsonArray("values")[0].asDouble }, 0.3)
        assertEquals(100.0, bars.sumOf { it.getAsJsonArray("values")[1].asDouble }, 0.3)
        // HFCL: 5% band in sec_list.csv; 11 Dec close 182.55 against 185.80, TURNOVER_LACS 26745.27
        assertEquals(listOf("HFCL", "5%", "−1.75%", "₹267 Cr"), table(json).first())
        assertEquals("NSE's price-band list could not be loaded right now. Check the web switch and try again in a minute.",
            TermTesting.error(run(DeliveryMicroPriceBandsFeature, with = PackTesting.real(pages = pages - "sec_list.csv"))))
    }

    @Test fun delivTrendFollowsOneStockThroughTenSessions() {
        PackTesting.assertVisuals(DeliveryMicroTrendFeature, fetch())
        val json = run(DeliveryMicroTrendFeature, "INFY")
        assertEquals("INFY · delivery trend · 30 Nov → 11 Dec", kicker(json))
        assertEquals("70.7% delivered on 11 Dec", headline(json))
        val bars = TermTesting.viz(json, "yearbars")
        // DELIV_PER of INFY in each of the ten recorded files, oldest first
        assertEquals(listOf(58.55, 48.38, 56.29, 51.21, 52.59, 48.08, 57.98, 46.87, 56.71, 70.66), bars.items().map { it["value"].asDouble })
        assertEquals(listOf("30", "1", "2", "3", "4", "7", "8", "9", "10", "11"), bars.items().map { it["label"].asString })
        assertEquals("Session · 30 Nov → 11 Dec", bars["xLabel"].asString)
        assertEquals(54.73, bars["avg"].asDouble, 1e-9)
        val box = TermTesting.viz(json, "boxplot")
        assertEquals(10, box.items("groups").size)
        assertEquals(70.66, box.items("groups").last()["mark"].asDouble, 1e-9)
        val grid = TermTesting.viz(json, "sparkgrid").items()
        assertEquals(1204.0, grid.first { it["label"].asString == "Close" }.getAsJsonArray("v").last().asDouble, 1e-9)
        assertEquals(213358, grid.first { it["label"].asString == "Trades" }.getAsJsonArray("v").last().asInt)
        assertEquals(listOf("11 Dec", "₹1,204.00", "−1.95%", "70.7%", "₹1,501 Cr"), table(json).first())
        assertNotNull(TermTesting.error(run(DeliveryMicroTrendFeature, "NOSUCHSYMBOL")))
    }

    @Test fun delivTrendWithoutASymbolTotalsTheMarket() {
        val json = run(DeliveryMicroTrendFeature)
        assertEquals("NSE stocks · delivery trend · 30 Nov → 11 Dec", kicker(json))
        val stocks = rows.filter { it[1] == "EQ" && it[0] in PackTesting.names && it[14] != "-" && it[11].toDouble() > 0 }
        val share = stocks.sumOf { it[13].toDouble() * it[9].toDouble() / 1e7 } / (stocks.sumOf { it[11].toDouble() } / 100) * 100
        assertEquals(share, TermTesting.card(json)["delivery_share_pct"].asDouble, 0.006)
        assertEquals(share, TermTesting.viz(json, "yearbars").items().last()["value"].asDouble, 0.006)
        assertEquals(10, TermTesting.viz(json, "boxplot").items("groups").size)
        assertEquals(10, table(json).size)
        // the same figure is the dividing line of the scatter and the reference line of the map
        assertEquals(TermTesting.card(run(DeliveryMicroScatterFeature))["market_delivery_pct"].asDouble, TermTesting.card(json)["delivery_share_pct"].asDouble, 1e-9)
    }

    @Test fun liquidityReadsThePhonesOwnHistory() {
        PackTesting.assertVisuals(DeliveryMicroLiquidityFeature, PackTesting.real())
        val json = run(DeliveryMicroLiquidityFeature, "INFY", PackTesting.real())
        val panel = PackTesting.panel; val s = panel.of("INFY")!!
        val traded = panel.value[s].last().toDouble()
        assertEquals(Math.round(traded), TermTesting.card(json)["traded_value"].asLong)
        // the local history and the recorded bhavcopy agree on INFY's 11 Dec turnover (TURNOVER_LACS 212438.67)
        assertEquals(212438.67 * 1e5, traded, 212438.67 * 1e5 * 1e-6)
        assertEquals("₹2,124 Cr traded on 11 Dec", headline(json))
        val window = panel.value[s].toList().takeLast(250)
        assertEquals(window.count { it < panel.value[s].last() } * 100.0 / 250, TermTesting.card(json)["percentile"].asDouble, 0.06)
        val lines = TermTesting.viz(json, "balance").items("series")
        assertEquals(250, lines[0].getAsJsonArray("points").size())
        assertEquals("2026-12-11", lines[0].getAsJsonArray("points").last().asJsonArray[0].asString)
        assertEquals("Traded value (₹ Cr a day)", TermTesting.viz(json, "balance")["yLabel"].asString)
        assertEquals(2124.39, lines[0].getAsJsonArray("points").last().asJsonArray[1].asDouble, 1e-9)
        val months = TermTesting.viz(json, "boxplot").items("groups")
        assertEquals(12, months.size)
        assertEquals("Dec", months.last()["label"].asString)
        assertEquals(Math.round(traded).toDouble(), months.last()["mark"].asDouble, 1e-9)
        assertEquals("Latest", table(json).first()[0])
        // offline: nothing was fetched, and the gaps are answered, not thrown
        val fake = PackTesting.real(); run(DeliveryMicroLiquidityFeature, "INFY", fake)
        assertTrue(fake.asked.none { it.startsWith("get:") || it.startsWith("nse:") || it.startsWith("chart:") })
        assertNotNull(TermTesting.error(run(DeliveryMicroLiquidityFeature, "")))
        assertNotNull(TermTesting.error(run(DeliveryMicroLiquidityFeature, "NOSUCHSYMBOL", PackTesting.real())))
        assertTrue(TermTesting.error(run(DeliveryMicroLiquidityFeature, "INFY", TermTesting.Fake()))!!.contains("/data 1y"))
    }

    @Test fun circuitsCountsHitsByBandAndWhoStayedLocked() {
        PackTesting.assertVisuals(DeliveryMicroCircuitsFeature, fetch())
        val json = run(DeliveryMicroCircuitsFeature)
        // the feed's own count block: UPPER 71, LOWER 91, BOTH 15
        assertEquals("71 upper · 91 lower", headline(json))
        assertEquals("Circuit hitters · NSE · 11 Dec 2026", kicker(json))
        val feed = JsonParser.parseString(bandHitters).asJsonObject
        fun listed(side: String) = feed.getAsJsonObject(side).getAsJsonObject("AllSec").getAsJsonArray("data").map { it.asJsonObject }.distinctBy { it["symbol"].asString }
        val byBand = TermTesting.viz(json, "butterfly").items("rows").associate { it["strike"].asInt to (it["left"].asInt to it["right"].asInt) }
        for (band in listOf(2, 5, 10, 20)) assertEquals(listed("lower").count { it["priceBand"].asString == "$band" } to listed("upper").count { it["priceBand"].asString == "$band" }, byBand[band])
        assertEquals(78 to 52, byBand[5])
        val lockedUp = listed("upper").count { it["ltp"].asString.toDouble() >= it["highPrice"].asDouble }
        val lockedLo = listed("lower").count { it["ltp"].asString.toDouble() <= it["lowPrice"].asDouble }
        assertEquals(lockedUp, TermTesting.card(json)["locked_upper"].asInt)
        assertEquals(lockedLo, TermTesting.card(json)["locked_lower"].asInt)
        val strip = TermTesting.viz(json, "strip").items("rows")
        assertEquals(listOf("Hit upper band", "Hit lower band"), strip.map { it["label"].asString })
        // EMUDHRA: nearWKH 18.94…, turnovercsv 599606120.28 — the most-traded upper-band stock
        val emudhra = strip[0].items("points").first()
        assertEquals("EMUDHRA", emudhra["label"].asString)
        assertEquals(18.9, emudhra["x"].asDouble, 1e-9)
        assertEquals(59.96, emudhra["size"].asDouble, 1e-9)
        assertEquals(listOf("HFCL", "Lower", "5%", "−1.59%", "₹267 Cr"), table(json).first())
    }

    @Test fun garbledRepliesNeverThrow() {
        val head = latest.lineSequence().take(40).joinToString("\n")
        for (bad in listOf("<html>Access denied</html>", head, head.dropLast(30), "{\"upper\":{\"data\":[{}]}}", "[{}]"))
            for (f in DeliveryMicroPack.features) for (arg in f.visuals.map { it.arg }.distinct())
                assertTrue("/${f.id} on ${bad.take(20)}", run(f, arg, PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad))).isNotBlank())
    }

    @Test fun withoutDataEveryCardSaysSoInsteadOfThrowing() {
        val dead = PackTesting.real()
        for (f in DeliveryMicroPack.features.filter { it.needsWeb }) {
            val arg = f.visuals.first().arg
            assertNotNull("/${f.id} must answer with an error when NSE is unreachable", TermTesting.error(run(f, arg, dead)))
        }
        assertNotNull(TermTesting.error(DeliveryMicroCircuitsFeature.build("""{"upper":{"AllSec":{"data":[]}},"lower":{"AllSec":{"data":[]}}}""")))
        assertNotNull(TermTesting.error(DeliveryMicroCircuitsFeature.build("<html>Access Denied</html>")))
    }
}

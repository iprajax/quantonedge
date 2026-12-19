package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.ai.term.packs.OptionsLabExpMoveFeature
import com.quantonedge.app.ai.term.packs.OptionsLabGexFeature
import com.quantonedge.app.ai.term.packs.OptionsLabIvSmirkFeature
import com.quantonedge.app.ai.term.packs.OptionsLabIvTermFeature
import com.quantonedge.app.ai.term.packs.OptionsLabLotValueFeature
import com.quantonedge.app.ai.term.packs.OptionsLabOiLadderFeature
import com.quantonedge.app.ai.term.packs.OptionsLabOiShiftFeature
import com.quantonedge.app.ai.term.packs.OptionsLabOiWallFeature
import com.quantonedge.app.ai.term.packs.OptionsLabPack
import com.quantonedge.app.ai.term.packs.OptionsLabStrikeHeatFeature
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.sqrt

/**
 * The options lab against real NSE replies recorded on Saturday 12 Dec 2026 (the 11 Dec close, snapshot 15:45):
 * NIFTY chains for six expiries and RELIANCE chains for three (rows within 6% / 9% of spot kept, nothing edited),
 * NSE's lot-size file, and the 11 Dec full bhavcopy cut to the F&O symbols. NIFTY spot 25,921.80, RELIANCE 1,284.70.
 */
class OptionsLabPackTest {
    private fun fx(name: String) = PackTesting.fixture("optionslab", name)
    private val niftyExpiries = listOf("15-Dec-2026" to "20261215", "22-Dec-2026" to "20261222", "29-Dec-2026" to "20261229", "05-Jan-2027" to "20270105", "25-Jan-2027" to "20270125", "23-Feb-2027" to "20270223")
    private val relianceExpiries = listOf("29-Dec-2026" to "20261229", "25-Jan-2027" to "20270125", "23-Feb-2027" to "20270223")
    private val nse: Map<String, String> by lazy {
        mapOf("option-chain-contract-info?symbol=NIFTY" to fx("info_nifty.json"), "option-chain-contract-info?symbol=RELIANCE" to fx("info_reliance.json")) +
            niftyExpiries.associate { (d, file) -> "option-chain-v3?type=Indices&symbol=NIFTY&expiry=$d" to fx("chain_nifty_$file.json") } +
            relianceExpiries.associate { (d, file) -> "option-chain-v3?type=Equity&symbol=RELIANCE&expiry=$d" to fx("chain_reliance_$file.json") }
    }
    private val pages by lazy { mapOf("fo_mktlots" to fx("fo_mktlots.csv"), "sec_bhavdata_full_11122026" to fx("sec_bhavdata_full_11122026.csv")) }
    private fun web() = PackTesting.real(nse = nse, pages = pages)
    private fun run(f: Feature, arg: String, fetch: com.quantonedge.app.ai.term.Fetch = web()) = runBlocking { f.run(arg, fetch) }

    private fun head(json: String) = TermTesting.card(json).getAsJsonObject("card")
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun vizAll(json: String, type: String) = TermTesting.blocks(json).filter { it["type"].asString == "viz" && it["viz"].asString == type }.map { it.getAsJsonObject("data") }
    private fun JsonObject.rowAt(key: String, value: Double) = getAsJsonArray("rows").map { it.asJsonObject }.first { it[key].asDouble == value }

    /** A leg of the recorded chain, read straight from the fixture: strike 26000, "CE", "openInterest". */
    private fun raw(file: String, strike: Int, side: String, field: String): Double =
        JsonParser.parseString(fx(file)).asJsonObject.getAsJsonObject("records").getAsJsonArray("data").map { it.asJsonObject }
            .first { it["strikePrice"].asInt == strike }.getAsJsonObject(side)[field].asDouble
    private fun rawRows(file: String) = JsonParser.parseString(fx(file)).asJsonObject.getAsJsonObject("records").getAsJsonArray("data").map { it.asJsonObject }
    private val near = "chain_nifty_20261215.json"

    @Test fun packIsWiredAndEveryPillIsARealCommand() {
        assertEquals(listOf("oiwall", "oiladder", "oishift", "strikeheat", "ivsmirk", "ivterm", "expmove", "gex", "lotvalue"), OptionsLabPack.features.map { it.id })
        assertTrue(OptionsLabPack.hosts.isEmpty())
        for (f in OptionsLabPack.features) {
            assertEquals(f, Terminal.find(f.id))
            val arg = f.visuals.first().arg
            val pills = TermTesting.card(run(f, arg)).getAsJsonArray("pills").map { it.asString }
            assertTrue("/${f.id}: 3–5 follow-ups", pills.size in 3..5)
            for (p in pills) assertNotNull("/${f.id} pill $p is not a command", Terminal.find(p.removePrefix("/").substringBefore(' ')))
            assertTrue("/${f.id} should lead to another card of this pack", pills.any { p -> OptionsLabPack.features.any { it !== f && p.startsWith("/${it.id}") } })
        }
    }

    @Test fun everyDeclaredVisualIsDrawnFromTheRecordedChains() {
        for (f in OptionsLabPack.features) PackTesting.assertVisuals(f, web())
    }

    @Test fun nothingScriptedMeansAnErrorCardNotACrash() {
        for (f in OptionsLabPack.features) for (arg in listOf("", "NIFTY", "RELIANCE")) assertNotNull("/${f.id} $arg", TermTesting.error(run(f, arg, PackTesting.real())))
        // NSE lists the contracts but answers every chain with nothing (as it can off-hours)
        val hollow = PackTesting.real(nse = mapOf("option-chain-contract-info" to fx("info_nifty.json"), "option-chain-v3" to TermTesting.fixture("deriv_chain_empty.json")), pages = pages)
        for (f in OptionsLabPack.features - OptionsLabLotValueFeature) assertTrue(TermTesting.error(run(f, "NIFTY", hollow))!!.contains("empty option chain"))
    }

    @Test fun garbledRepliesNeverThrow() {
        val chain = fx(near); val info = fx("info_nifty.json")
        for (bad in listOf("<html>Access denied</html>", chain.take(chain.length / 2), "{\"records\":{\"data\":[{}],\"underlyingValue\":0}}", "[{}]"))
            for (fetch in listOf(PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad)), PackTesting.real(nse = mapOf("option-chain-contract-info" to info, "option-chain-v3" to bad), pages = mapOf("" to bad))))
                for (f in OptionsLabPack.features) for (arg in listOf("", "NIFTY", "RELIANCE"))
                    assertTrue("/${f.id} $arg on ${bad.take(20)}", run(f, arg, fetch).isNotBlank())
    }

    @Test fun stockChainsDrawToo() {
        for (f in OptionsLabPack.features - OptionsLabLotValueFeature) {
            val json = run(f, "RELIANCE")
            assertNull("/${f.id} RELIANCE: ${TermTesting.error(json)}", TermTesting.error(json))
            PackTesting.dump(json, f.id + "_RELIANCE")
            assertTrue(head(json)["kicker"].asString.startsWith("RELIANCE"))
        }
    }

    @Test fun oiWallReadsTheWallsAndTheirChange() {
        val json = run(OptionsLabOiWallFeature, "NIFTY")
        assertEquals("25,000 ↔ 27,000", head(json)["headline"].asString)
        val ladder = TermTesting.viz(json, "ladder")
        assertEquals(25921.8, ladder["spot"].asDouble, 0.0)
        val k = ladder.rowAt("strike", 26000.0)
        assertEquals(raw(near, 26000, "CE", "openInterest"), k["right"].asDouble, 0.0)                 // 158,325 calls open
        assertEquals(-93480.0, k["dRight"].asDouble, 0.0)                                            // and 93,480 closed today
        assertEquals(raw(near, 26000, "PE", "openInterest"), k["left"].asDouble, 0.0)
        assertEquals(19, ladder.getAsJsonArray("rows").size())
        // the wall is the biggest strike on its side of spot, straight from the fixture
        assertEquals(252404.0, raw(near, 27000, "CE", "openInterest"), 0.0)
        assertTrue(table(json).contains(listOf("27,000", "Call", "2,52,404", "+10,040", "+4.2%")))
        assertTrue(table(json).contains(listOf("25,000", "Put", "1,81,634", "+43,911", "−3.6%")))
        val corridor = TermTesting.viz(json, "termcurve")
        assertEquals("range", corridor["shape"].asString)
        val boxes = corridor.getAsJsonArray("points").map { it.asJsonObject }
        assertEquals(listOf("15 Dec", "22 Dec", "29 Dec"), boxes.map { it["label"].asString })
        assertEquals(25000.0, boxes[0]["low"].asDouble, 0.0)
        assertEquals(27000.0, boxes[0]["high"].asDouble, 0.0)
        assertEquals(com.quantonedge.app.ai.term.DerivMath.maxPain(com.quantonedge.app.ai.term.DerivChain.parse("NIFTY", fx(near))!!.all)!!, boxes[0]["value"].asDouble, 0.0)
        assertEquals(25921.8, corridor.getAsJsonObject("start")["value"].asDouble, 0.0)
        assertTrue(summary(json).contains("put wall 25,000 (1,81,634 contracts, +43,911 today)"))
    }

    @Test fun oiLadderPairsOiChangeWithPremiumChange() {
        val json = run(OptionsLabOiLadderFeature, "NIFTY")
        val ladder = TermTesting.viz(json, "ladder")
        assertEquals("change", ladder["mode"].asString)
        val k = ladder.rowAt("strike", 26000.0)
        assertEquals(raw(near, 26000, "CE", "changeinOpenInterest"), k["right"].asDouble, 0.0)        // −93,480
        assertEquals(8338.0, k["left"].asDouble, 0.0)
        // 26,000 CE: premium +40.30 to 111.10 while open interest fell → short covering; it is today's biggest change
        assertEquals(listOf("26,000 CE", "−93,480", "₹111.10 (+57%)", "Short covering"), table(json).first())
        val p = TermTesting.viz(json, "quadrant").getAsJsonArray("points").map { it.asJsonObject }.first { it["label"].asString == "26,000 CE" }
        assertEquals(40.3 / (111.1 - 40.3) * 100, p["x"].asDouble, 1e-9)
        assertEquals(-93.48, p["y"].asDouble, 1e-9)
        // puts were added while their premium fell → short build-up
        assertEquals("Short build-up", table(json).first { it[0] == "25,600 PE" }[3])
        val calls = rawRows(near).sumOf { it.getAsJsonObject("CE")["changeinOpenInterest"].asDouble }
        assertTrue(head(json)["headline"].asString.startsWith("Calls " + com.quantonedge.app.ai.term.DerivChain.signed(calls)))
        assertEquals(mapOf(26000.0 to (40.3 to -141.45)), OptionsLabOiLadderFeature.premiumChanges(fx(near)).filterKeys { it == 26000.0 })
    }

    @Test fun oiShiftRebuildsThePreviousClose() {
        val json = run(OptionsLabOiShiftFeature, "NIFTY")
        val levels = TermTesting.viz(json, "netbars").getAsJsonArray("items").map { it.asJsonObject }.associateBy { it["label"].asString }
        // yesterday 26,000 held 158,325 + 93,480 = 251,805 calls against 242,364 at 27,000; today 27,000 leads
        assertEquals(1000.0, levels.getValue("Call wall 27,000")["value"].asDouble, 0.0)
        assertEquals("26,000 at the previous close, 27,000 now", levels.getValue("Call wall 27,000")["note"].asString)
        assertEquals(0.0, levels.getValue("Put wall 25,000")["value"].asDouble, 0.0)
        assertEquals(5, levels.size)
        val rows = rawRows(near)
        fun sum(side: String, field: String) = rows.sumOf { it.getAsJsonObject(side)[field].asDouble }
        val now = sum("PE", "openInterest") / sum("CE", "openInterest")
        val was = (sum("PE", "openInterest") - sum("PE", "changeinOpenInterest")) / (sum("CE", "openInterest") - sum("CE", "changeinOpenInterest"))
        assertEquals(String.format(java.util.Locale.US, "PCR %.2f → %.2f", was, now), head(json)["headline"].asString)
        val bars = TermTesting.viz(json, "divbars").getAsJsonArray("items").map { it.asJsonObject }
        assertEquals("15 Dec calls", bars[0]["label"].asString)
        assertEquals(sum("CE", "changeinOpenInterest") / (sum("CE", "openInterest") - sum("CE", "changeinOpenInterest")) * 100, bars[0]["value"].asDouble, 1e-9)
        assertEquals(8, bars.size)
        assertTrue(summary(json).contains("call wall 26,000 → 27,000, put wall stays 25,000"))
    }

    @Test fun strikeHeatSumsStrikesIntoBands() {
        val json = run(OptionsLabStrikeHeatFeature, "NIFTY")
        val boards = vizAll(json, "surface")
        assertEquals(2, boards.size)
        assertEquals(listOf("15 Dec", "22 Dec", "29 Dec", "5 Jan", "25 Jan", "23 Feb"), boards[0].getAsJsonArray("cols").map { it.asString })
        assertEquals(200.0, boards[0]["step"].asDouble, 0.0)
        // the 27,000 row gathers strikes 27,000–27,150 of the 15 Dec chain: [puts, calls]
        val band = listOf(27000, 27050, 27100, 27150)
        val cell = boards[0].rowAt("key", 27000.0).getAsJsonArray("values")[0].asJsonArray
        assertEquals(band.sumOf { raw(near, it, "PE", "openInterest") }, cell[0].asDouble, 1e-6)
        assertEquals(band.sumOf { raw(near, it, "CE", "openInterest") }, cell[1].asDouble, 1e-6)
        assertEquals("27,000–27,150", boards[0].rowAt("key", 27000.0)["tip"].asString)
        val changed = boards[1].rowAt("key", 26000.0).getAsJsonArray("values")[0].asJsonArray
        assertEquals("change", boards[1]["mode"].asString)
        assertEquals(listOf(26000, 26050, 26100, 26150).sumOf { raw(near, it, "CE", "changeinOpenInterest") }, changed[1].asDouble, 1e-6)
        assertEquals(6, table(json).size)
        assertEquals("15 Dec", table(json)[0][0])
    }

    @Test fun ivSmirkComparesEqualDistancesFromTheForward() {
        val json = run(OptionsLabIvSmirkFeature, "NIFTY")
        // forward = 25,950 + 135.55 − 136.25 = 25,949.30; 3% either side lands on the 25,150 put and the 26,750 call
        val bar = TermTesting.viz(json, "netbars").getAsJsonArray("items").map { it.asJsonObject }.first { it["label"].asString == "3%" }
        assertEquals(raw(near, 25150, "PE", "impliedVolatility") - raw(near, 26750, "CE", "impliedVolatility"), bar["value"].asDouble, 1e-9)
        assertEquals("Put 25,150 at 15.96% · call 26,750 at 13.62%", bar["note"].asString)
        assertEquals(listOf("3%", "25,150 · 15.96%", "26,750 · 13.62%", "+2.3 pts"), table(json).first { it[0] == "3%" })
        // the baseline: the 25,950 put (12.18%) against its own call (12.91%)
        assertEquals(listOf("ATM", "25,950 · 12.18%", "25,950 · 12.91%", "−0.7 pts"), table(json)[0])
        assertEquals("Puts +2.3 pts vs calls", head(json)["headline"].asString)
        val curve = TermTesting.viz(json, "curve")
        assertEquals(listOf("15 Dec", "22 Dec", "29 Dec"), curve.getAsJsonArray("series").map { it.asJsonObject["name"].asString })
        val wing = curve.getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("points").map { it.asJsonArray }
        val put = wing.first { kotlin.math.abs(it[0].asDouble - (25150 / 25949.3 - 1) * 100) < 1e-9 }
        assertEquals(15.96, put[1].asDouble, 0.0)
        assertTrue(summary(json).contains("forward 25,949.30"))
    }

    @Test fun ivTermReadsAtmIvPerExpiry() {
        val json = run(OptionsLabIvTermFeature, "NIFTY")
        val curve = TermTesting.viz(json, "termcurve")
        val pts = curve.getAsJsonArray("points").map { it.asJsonObject }
        assertEquals(listOf("15 Dec", "22 Dec", "29 Dec", "5 Jan", "25 Jan", "23 Feb"), pts.map { it["label"].asString })
        assertEquals(listOf(3, 10, 17, 24, 44, 73), pts.map { it["days"].asInt })
        assertEquals((raw(near, 25950, "CE", "impliedVolatility") + raw(near, 25950, "PE", "impliedVolatility")) / 2, pts[0]["value"].asDouble, 1e-9)   // (12.91 + 12.18) / 2
        assertEquals(listOf("15 Dec", "3", "25,950"), table(json)[0].take(3))
        assertEquals("12.91% / 12.18%", table(json)[0][4])
        // India VIX and realised volatility come from the real history in the shared fixtures
        val refs = curve.getAsJsonArray("refs").map { it.asJsonObject }
        assertEquals(PackTesting.indexHistory.getValue("India VIX").last().close, refs[0]["value"].asDouble, 0.0)
        assertEquals("India VIX 14.85", refs[0]["label"].asString)
        val closes = PackTesting.indexHistory.getValue("Nifty 50").map { it.close }.takeLast(21)
        val r = closes.zipWithNext { a, b -> ln(b / a) }; val m = r.average()
        assertEquals(sqrt(r.sumOf { (it - m) * (it - m) } / 19) * sqrt(252.0) * 100, refs[1]["value"].asDouble, 1e-9)
        // forward volatility between the first two expiries, from the formula in the method text
        val a = pts[0]["value"].asDouble; val b = pts[1]["value"].asDouble
        val fwd = TermTesting.viz(json, "netbars").getAsJsonArray("items")[0].asJsonObject
        assertEquals("15 Dec → 22 Dec", fwd["label"].asString)
        assertEquals(sqrt((b * b * 10 - a * a * 3) / 7), fwd["value"].asDouble, 1e-9)
        val grid = TermTesting.viz(json, "surface")
        assertEquals(raw(near, 25200, "PE", "impliedVolatility"), grid.rowAt("key", 25200.0).getAsJsonArray("values")[0].asDouble, 0.0)
        assertEquals(raw(near, 26800, "CE", "impliedVolatility"), grid.rowAt("key", 26800.0).getAsJsonArray("values")[0].asDouble, 0.0)
        // no VIX line for a stock; its realised volatility comes from the panel
        val stock = TermTesting.viz(run(OptionsLabIvTermFeature, "RELIANCE"), "termcurve")
        assertEquals(1, stock.getAsJsonArray("refs").size())
        assertTrue(stock.getAsJsonArray("refs")[0].asJsonObject["label"].asString.startsWith("20-day realised"))
    }

    @Test fun expMoveIsTheStraddleAroundItsStrike() {
        val json = run(OptionsLabExpMoveFeature, "NIFTY")
        val straddle = raw(near, 25950, "CE", "lastPrice") + raw(near, 25950, "PE", "lastPrice")     // 135.55 + 136.25
        assertEquals(271.8, straddle, 1e-9)
        assertEquals("±272 points by 15 Dec", head(json)["headline"].asString)
        val cone = TermTesting.viz(json, "termcurve")
        val p = cone.getAsJsonArray("points")[0].asJsonObject
        assertEquals(25950 - straddle, p["low"].asDouble, 1e-9)
        assertEquals(25950 + straddle, p["high"].asDouble, 1e-9)
        assertEquals(25950 + 135.55 - 136.25, p["value"].asDouble, 1e-9)
        val iv = (12.91 + 12.18) / 2 / 100
        assertEquals(p["value"].asDouble * exp(iv * sqrt(3 / 365.0)), p["high2"].asDouble, 1e-6)
        assertEquals(25921.8, cone.getAsJsonObject("start")["value"].asDouble, 0.0)
        assertEquals(listOf("15 Dec · 3d", "271.80", "±1.05%", "25,678–26,222"), table(json)[0].take(4))
        // Saturday → Tuesday expiry is two sessions; history's average two-session move is recomputed here from the same closes
        val series = TermTesting.viz(json, "curve").getAsJsonArray("series").map { it.asJsonObject }
        val first = series[0].getAsJsonArray("points")[0].asJsonArray
        assertEquals(2, first[0].asInt)
        assertEquals(straddle / 25921.8 * 100, first[1].asDouble, 1e-9)
        val closes = PackTesting.indexHistory.getValue("Nifty 50").map { it.close }
        val moves = (2 until closes.size).map { kotlin.math.abs(closes[it] / closes[it - 2] - 1) * 100 }
        assertEquals(moves.average(), series[1].getAsJsonArray("points")[1].asJsonArray[1].asDouble, 1e-9)
        val beat = Math.round(moves.count { it > first[1].asDouble } * 100.0 / moves.size)
        assertEquals("$beat%", table(json)[0][4])
        // without local history the cone still draws; the comparison is left out rather than guessed
        val bare = OptionsLabExpMoveFeature.build(listOf(com.quantonedge.app.ai.term.DerivChain.parse("NIFTY", fx(near))!!), PackTesting.TODAY, emptyList())
        assertNull(TermTesting.error(bare))
        assertTrue(vizAll(bare, "curve").isEmpty())
        assertEquals("—", table(bare)[0][4])
    }

    @Test fun gexFollowsItsStatedFormula() {
        val json = run(OptionsLabGexFeature, "NIFTY")
        // Black-76 gamma at the money: φ(d1) ÷ (F·σ·√T)
        assertEquals(exp(-0.005) / sqrt(2 * PI) / (100 * 0.2), com.quantonedge.app.ai.term.packs.OptionsLab.gamma(100.0, 100.0, 20.0, 1.0), 1e-12)
        // the 26,000 call rung, 15 Dec + 22 Dec, rebuilt by hand: gamma × OI × F × 1% is contracts of delta; × lot (65) × F is rupees
        val next = "chain_nifty_20261222.json"
        fun leg(file: String, fwd: Double, days: Int, lot: Int?): Double {
            val s = raw(file, 26000, "CE", "impliedVolatility") / 100 * sqrt(days / 365.0)
            val d1 = ln(fwd / 26000) / s + s / 2
            return exp(-d1 * d1 / 2) / sqrt(2 * PI) / (fwd * s) * raw(file, 26000, "CE", "openInterest") * fwd * 0.01 * (if (lot != null) lot * fwd / 1e7 else 1.0)
        }
        fun rung(lot: Int?) = leg(near, 25950 + 135.55 - 136.25, 3, lot) + leg(next, 25950 + raw(next, 25950, "CE", "lastPrice") - raw(next, 25950, "PE", "lastPrice"), 10, lot)
        val expected = rung(65)
        val ladder = TermTesting.viz(json, "ladder")
        assertEquals(expected, ladder.rowAt("strike", 26000.0)["right"].asDouble, expected * 1e-9)
        val verdict = TermTesting.blocks(json).first { it["type"].asString == "verdict" }
        val items = verdict.getAsJsonArray("items").map { it.asJsonObject }.associate { it["label"].asString to it["detail"].asString }
        assertEquals("65", items["Lot size"])                                                        // NIFTY's row in fo_mktlots.csv
        assertTrue(verdict["title"].asString.contains("model estimate"))
        // the profile is net gamma at each listed strike; where it changes sign is the flip the card names
        val profile = TermTesting.viz(json, "curve").getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("points").map { it.asJsonArray[0].asDouble to it.asJsonArray[1].asDouble }
        val flip = TermTesting.card(json)["flip"].asDouble
        val (lo, hi) = profile.zipWithNext().first { (a, b) -> a.first <= flip && flip <= b.first }
        assertTrue(lo.second * hi.second < 0)
        assertEquals(TermTesting.card(json)["net_gamma"].asDouble, profile.first { it.first == 25921.8 }.second, 0.0)
        assertTrue(head(json)["headline"].asString.startsWith("Net gamma "))
        // no lot-size file → the same model in contracts of delta, said plainly
        val noLots = run(OptionsLabGexFeature, "NIFTY", PackTesting.real(nse = nse))
        assertTrue(TermTesting.viz(noLots, "ladder")["unit"].asString.startsWith("contracts of delta"))
        assertEquals(rung(null), TermTesting.viz(noLots, "ladder").rowAt("strike", 26000.0)["right"].asDouble, rung(null) * 1e-9)
    }

    @Test fun lotValueIsLotTimesClose() {
        val json = run(OptionsLabLotValueFeature, "RELIANCE")
        // fo_mktlots.csv: RELIANCE 500; bhavcopy 11 Dec: RELIANCE close 1284.70 → ₹6,42,350
        assertTrue(fx("fo_mktlots.csv").lines().any { it.split(',').map(String::trim).take(3) == listOf("RELIANCE INDUSTRIES LTD", "RELIANCE", "500") })
        assertTrue(fx("sec_bhavdata_full_11122026.csv").lines().any { it.startsWith("RELIANCE, EQ, 11-Dec-2026, 1278.80, 1274.00, 1291.00, 1269.00, 1284.70, 1284.70") })
        assertEquals("RELIANCE · ₹6.42 L a lot", head(json)["headline"].asString)
        assertEquals(listOf("RELIANCE", "500", "₹1,284.70", "₹6.42 L"), table(json)[0].take(4))
        val bars = TermTesting.viz(json, "netbars").getAsJsonArray("items").map { it.asJsonObject }
        assertEquals(218, bars.sumOf { it["value"].asInt })                                           // every F&O stock is in exactly one band
        assertTrue(bars.first { it["label"].asString == "₹6–8 L" }["note"].asString.startsWith("RELIANCE is here"))
        val dot = TermTesting.viz(json, "scatter").getAsJsonArray("points").map { it.asJsonObject }.first { it["label"].asString == "RELIANCE" }
        assertEquals(6.4235, dot["x"].asDouble, 1e-9)
        val p = PackTesting.panel; val i = p.of("RELIANCE")!!
        val typical = p.ret[i].takeLast(20).sumOf { kotlin.math.abs(it.toDouble()) } / 20 * 100
        assertEquals(typical, dot["y"].asDouble, 1e-9)
        assertEquals(642350 * typical / 100, dot["size"].asDouble, 1e-6)
        assertEquals("saffron", dot["color"].asString)

        val all = run(OptionsLabLotValueFeature, "")
        assertTrue(head(all)["headline"].asString.endsWith("the median F&O lot"))
        assertTrue(head(all)["sub"].asString.contains("218 F&O stocks"))
        // an index lot is priced off the index history on the phone: NIFTY 65 × 25,921.80
        assertEquals("NIFTY · ₹16.85 L a lot", head(run(OptionsLabLotValueFeature, "NIFTY"))["headline"].asString)
        assertTrue(TermTesting.error(run(OptionsLabLotValueFeature, "NOSUCH"))!!.contains("has no F&O lot"))
    }

    @Test fun lotFileAndExpiryHelpers() {
        val lots = com.quantonedge.app.ai.term.packs.OptionsLab.lots(fx("fo_mktlots.csv"))
        assertEquals(224, lots.size)
        assertEquals(6, lots.values.count { it.index })
        assertEquals(65, lots.getValue("NIFTY").now)
        assertEquals("DEC-26", lots.getValue("NIFTY").months.first().first)
        assertEquals(2625, lots.getValue("BHEL").now)                                                 // BHEL: 2625 for DEC-26, 1250 from JAN-27
        assertEquals("JAN-27" to 1250, lots.getValue("BHEL").next)
        assertNull(lots.getValue("RELIANCE").next)
        assertTrue(com.quantonedge.app.ai.term.packs.OptionsLab.lots("").isEmpty())
        val dates = com.quantonedge.app.ai.term.DerivChain.expiries(fx("info_nifty.json"), PackTesting.TODAY)
        assertEquals(listOf("2026-12-15", "2026-12-22", "2026-12-29", "2027-01-05", "2027-01-25", "2027-02-23"), com.quantonedge.app.ai.term.packs.OptionsLab.spread(dates).map { it.toString() })
        assertEquals(2, com.quantonedge.app.ai.term.packs.OptionsLab.sessions(PackTesting.TODAY, dates[0]))       // Mon 14, Tue 15
        assertEquals(1, com.quantonedge.app.ai.term.packs.OptionsLab.sessions(dates[0], dates[0]))
    }
}

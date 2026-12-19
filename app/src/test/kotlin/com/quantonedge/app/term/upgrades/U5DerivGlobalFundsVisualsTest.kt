package com.quantonedge.app.term.upgrades

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.DerivExpiriesFeature
import com.quantonedge.app.ai.term.DerivIvSmileFeature
import com.quantonedge.app.ai.term.DerivMaxPainFeature
import com.quantonedge.app.ai.term.DerivOiChangeFeature
import com.quantonedge.app.ai.term.DerivOptionChainFeature
import com.quantonedge.app.ai.term.DerivPcrFeature
import com.quantonedge.app.ai.term.DerivStraddleFeature
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.FundsCompareFeature
import com.quantonedge.app.ai.term.FundsEmiFeature
import com.quantonedge.app.ai.term.FundsFundFeature
import com.quantonedge.app.ai.term.FundsLumpsumFeature
import com.quantonedge.app.ai.term.FundsMath
import com.quantonedge.app.ai.term.FundsRetireFeature
import com.quantonedge.app.ai.term.FundsSipFeature
import com.quantonedge.app.ai.term.FundsSipRealFeature
import com.quantonedge.app.ai.term.FundsStepUpFeature
import com.quantonedge.app.ai.term.FundsSwpFeature
import com.quantonedge.app.ai.term.GlobalCommoditiesFeature
import com.quantonedge.app.ai.term.GlobalCryptoFeature
import com.quantonedge.app.ai.term.GlobalFxFeature
import com.quantonedge.app.ai.term.GlobalGdpFeature
import com.quantonedge.app.ai.term.GlobalGoldFeature
import com.quantonedge.app.ai.term.GlobalInflationFeature
import com.quantonedge.app.ai.term.GlobalMarketsFeature
import com.quantonedge.app.ai.term.GlobalVixFeature
import com.quantonedge.app.ai.term.GlobalYieldsFeature
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import kotlin.math.abs

/**
 * Every command of the derivatives, global-markets and funds files draws what it declares, from recorded real replies:
 * NSE option chains recorded 12 Dec 2026 (snapshot 11-Dec-2026 15:45), and the quote-feed, World Bank and mfapi.in
 * replies already kept under resources/term (captured 17 Nov 2026). One number per chart is re-derived from the fixture.
 */
class U5DerivGlobalFundsVisualsTest {
    private fun rec(name: String) = PackTesting.fixture("u5-deriv-global-funds", name)
    private fun bundle(name: String): Map<String, String> = JsonParser.parseString(TermTesting.fixture(name)).asJsonObject.entrySet().associate { it.key to it.value.toString() }
    private fun run(f: Feature, arg: String, fetch: Fetch) = runBlocking { f.run(arg, fetch) }
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }
    private fun cells(json: String) = table(json).getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun digits(s: String) = s.replace(",", "")
    private fun items(json: String, type: String) = TermTesting.viz(json, type).getAsJsonArray("items").map { it.asJsonObject }

    /** With nothing scripted the network is dead: the command must say so, not draw. */
    private fun assertNoData(f: Feature, arg: String = "") {
        val json = run(f, arg, PackTesting.real())
        assertNotNull("/${f.id} with no data must be an error card: $json", TermTesting.error(json))
        assertTrue(json, TermTesting.card(json)["card"] == null || TermTesting.card(json).getAsJsonObject("card").getAsJsonArray("blocks").none { it.asJsonObject["type"].asString == "viz" })
    }

    // ---------------------------------------------------------------- derivatives (NSE, today 12 Dec 2026)

    private val nse by lazy {
        mapOf("option-chain-contract-info?symbol=NIFTY" to rec("info_nifty.json"),
            "option-chain-v3?type=Indices&symbol=NIFTY&expiry=15-Dec-2026" to rec("chain_nifty_15dec.json"),
            "option-chain-v3?type=Indices&symbol=NIFTY&expiry=22-Dec-2026" to rec("chain_nifty_22dec.json"),
            "option-chain-v3?type=Indices&symbol=NIFTY&expiry=29-Dec-2026" to rec("chain_nifty_29dec.json"),
            "option-chain-contract-info?symbol=RELIANCE" to rec("info_reliance.json"),
            "option-chain-v3?type=Equity&symbol=RELIANCE&expiry=29-Dec-2026" to rec("chain_reliance_29dec.json"))
    }
    private fun deriv() = PackTesting.real(nse = nse)

    private class Row(val strike: Double, val ce: JsonObject?, val pe: JsonObject?) {
        fun ce(k: String) = ce?.get(k)?.asDouble ?: 0.0
        fun pe(k: String) = pe?.get(k)?.asDouble ?: 0.0
    }
    private class Chain(json: String) {
        private val records = JsonParser.parseString(json).asJsonObject.getAsJsonObject("records")
        val spot = records["underlyingValue"].asDouble
        val rows = records.getAsJsonArray("data").map { it.asJsonObject }.map { Row(it["strikePrice"].asDouble, it.getAsJsonObject("CE"), it.getAsJsonObject("PE")) }
        val near get() = rows.filter { abs(it.strike - spot) <= spot * 0.06 }
        fun at(strike: Double) = rows.first { it.strike == strike }
        /** The strike nearest spot where both sides carry [field]. */
        fun atm(field: String) = near.filter { it.ce(field) > 0 && it.pe(field) > 0 }.minBy { abs(it.strike - spot) }
    }
    private val nifty by lazy { Chain(rec("chain_nifty_15dec.json")) }

    @Test fun optionChainDrawsOpenInterestAndItsHeaviestStrikes() {
        PackTesting.assertVisuals(DerivOptionChainFeature, deriv())
        val json = run(DerivOptionChainFeature, "NIFTY", deriv())
        val atm = nifty.atm("openInterest")
        val bar = TermTesting.viz(json, "butterfly").getAsJsonArray("rows").map { it.asJsonObject }.first { it["strike"].asDouble == atm.strike }
        assertEquals(atm.pe("openInterest"), bar["left"].asDouble, 1e-9); assertEquals(atm.ce("openInterest"), bar["right"].asDouble, 1e-9)
        assertEquals(25921.8, TermTesting.viz(json, "butterfly")["spot"].asDouble, 1e-9)

        val topCall = nifty.near.maxBy { it.ce("openInterest") }; val topPut = nifty.near.maxBy { it.pe("openInterest") }
        val t = cells(json)
        assertEquals(6, t.size); assertEquals(4, table(json).getAsJsonArray("headers").size())
        assertEquals("${"%.0f".format(topCall.strike)} CE", digits(t[0][0])); assertEquals("%.0f".format(topCall.ce("openInterest")), digits(t[0][1]))
        assertEquals("+" + "%.0f".format(topCall.ce("changeinOpenInterest")), digits(t[0][2])); assertEquals("%.1f".format(topCall.ce("impliedVolatility")) + "%", t[0][3])
        assertEquals("${"%.0f".format(topPut.strike)} PE", digits(t[3][0])); assertEquals("%.0f".format(topPut.pe("openInterest")), digits(t[3][1]))
        // a stock chain draws too
        assertNull(TermTesting.error(run(DerivOptionChainFeature, "RELIANCE", deriv())))
        assertNoData(DerivOptionChainFeature, "NIFTY")
    }

    @Test fun pcrDrawsEachExpiryAndTheBalanceByStrike() {
        PackTesting.assertVisuals(DerivPcrFeature, deriv())
        val json = run(DerivPcrFeature, "NIFTY", deriv())
        val byExpiry = items(json, "groupbars")
        assertEquals(listOf("15 Dec", "22 Dec", "29 Dec"), byExpiry.map { it["label"].asString })
        listOf("chain_nifty_15dec.json", "chain_nifty_22dec.json", "chain_nifty_29dec.json").forEachIndexed { i, name ->
            val c = Chain(rec(name)); val v = byExpiry[i].getAsJsonArray("values")
            assertEquals(c.rows.sumOf { it.ce("openInterest") }, v[0].asDouble, 1e-6); assertEquals(c.rows.sumOf { it.pe("openInterest") }, v[1].asDouble, 1e-6)
        }
        val net = items(json, "netbars")
        assertEquals(DerivPcrFeature.NET_STRIKES, net.size)
        assertEquals(net.map { digits(it["label"].asString).toDouble() }.sortedDescending(), net.map { digits(it["label"].asString).toDouble() })
        net.forEach { val r = nifty.at(digits(it["label"].asString).toDouble()); assertEquals(r.pe("openInterest") - r.ce("openInterest"), it["value"].asDouble, 1e-9) }
        assertTrue(net.any { it["value"].asDouble > 0 } && net.any { it["value"].asDouble < 0 })
        assertNoData(DerivPcrFeature, "NIFTY")
    }

    @Test fun maxPainCurveBottomsAtTheStrikeTheFixtureGives() {
        PackTesting.assertVisuals(DerivMaxPainFeature, deriv())
        val json = run(DerivMaxPainFeature, "NIFTY", deriv())
        fun payout(level: Double) = nifty.rows.sumOf { it.ce("openInterest") * maxOf(0.0, level - it.strike) + it.pe("openInterest") * maxOf(0.0, it.strike - level) }
        val expected = nifty.rows.map { it.strike }.minBy { payout(it) }
        assertEquals(expected, TermTesting.card(json)["maxPain"].asDouble, 1e-9)
        val curve = TermTesting.viz(json, "curve")
        val pts = curve.getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("points").map { it.asJsonArray }
        assertEquals(expected, pts.minBy { it[1].asDouble }[0].asDouble, 1e-9)
        assertEquals(payout(expected), pts.minOf { it[1].asDouble }, 1.0)
        assertEquals(nifty.spot, curve.getAsJsonArray("markers")[0].asJsonObject["x"].asDouble, 1e-9)
        assertNoData(DerivMaxPainFeature, "NIFTY")
    }

    @Test fun ivSmileDrawsTheSmileAndAtTheMoneyIvAcrossExpiries() {
        PackTesting.assertVisuals(DerivIvSmileFeature, deriv())
        val json = run(DerivIvSmileFeature, "NIFTY", deriv())
        val term = items(json, "netbars")
        assertEquals(listOf("15 Dec", "22 Dec", "29 Dec"), term.map { it["label"].asString })
        listOf("chain_nifty_15dec.json", "chain_nifty_22dec.json", "chain_nifty_29dec.json").forEachIndexed { i, name ->
            val atm = Chain(rec(name)).atm("impliedVolatility")
            assertEquals((atm.ce("impliedVolatility") + atm.pe("impliedVolatility")) / 2, term[i]["value"].asDouble, 0.006)
        }
        assertEquals(12.73, term[0]["value"].asDouble, 1e-9)                                   // (13.11 + 12.35) / 2 at the 25,900 strike
        val smile = TermTesting.viz(json, "curve").getAsJsonArray("series").map { it.asJsonObject }
        assertEquals(2, smile.size)
        smile.flatMap { s -> s.getAsJsonArray("points").map { it.asJsonArray } }.forEach { p ->
            val r = nifty.at(p[0].asDouble); assertTrue(p[1].asDouble == r.ce("impliedVolatility") || p[1].asDouble == r.pe("impliedVolatility")) }
        // a stock with one listed chain in the fixtures: the smile alone, no term chart made up
        val one = DerivIvSmileFeature.build("RELIANCE", rec("chain_reliance_29dec.json"))
        assertNull(TermTesting.error(one)); assertEquals(listOf("curve"), TermTesting.blocks(one).filter { it["type"].asString == "viz" }.map { it["viz"].asString })
        assertNoData(DerivIvSmileFeature, "NIFTY")
    }

    @Test fun straddleDrawsPremiumByStrikeAndTheResultAtExpiry() {
        PackTesting.assertVisuals(DerivStraddleFeature, deriv())
        val json = run(DerivStraddleFeature, "NIFTY", deriv())
        val atm = nifty.atm("lastPrice"); val cost = atm.ce("lastPrice") + atm.pe("lastPrice")
        assertEquals(277.4, cost, 1e-9)                                                        // 163.5 + 113.9 at 25,900
        val payoff = TermTesting.viz(json, "payoff")
        assertEquals(listOf(atm.strike - cost, atm.strike + cost), payoff.getAsJsonArray("breakevens").map { it.asDouble })
        assertEquals(nifty.spot, payoff["spot"].asDouble, 1e-9)
        val pts = payoff.getAsJsonArray("points").map { it.asJsonArray[0].asDouble to it.asJsonArray[1].asDouble }
        assertEquals(DerivStraddleFeature.PAYOFF_STEPS + 1, pts.size)
        pts.forEach { (level, result) -> assertEquals(abs(level - atm.strike) - cost, result, 0.011) }
        assertEquals(-cost, pts.minOf { it.second }, 0.011); assertEquals(atm.strike, pts.minBy { it.second }.first, 1e-9)
        assertEquals(cost, pts.first().second, 0.011); assertEquals(cost, pts.last().second, 0.011)
        assertNoData(DerivStraddleFeature, "NIFTY")
    }

    @Test fun oiChangeDrawsTheChangeAndSetsItAgainstThePremium() {
        PackTesting.assertVisuals(DerivOiChangeFeature, deriv())
        val json = run(DerivOiChangeFeature, "NIFTY", deriv())
        val dots = TermTesting.viz(json, "scatter").getAsJsonArray("points").map { it.asJsonObject }
        assertEquals(DerivOiChangeFeature.MAP_LEGS, dots.size)
        dots.forEach { d ->
            val (strike, type) = d["label"].asString.split(' '); val leg = nifty.at(strike.toDouble()).let { if (type == "CE") it.ce else it.pe }!!
            val last = leg["lastPrice"].asDouble; val by = leg["change"].asDouble
            assertEquals(by / (last - by) * 100, d["x"].asDouble, 0.051)
            assertEquals(leg["pChange"].asDouble, d["x"].asDouble, 0.051)                       // NSE's own percentage for the same option
            assertEquals(leg["changeinOpenInterest"].asDouble / 1000, d["y"].asDouble, 1e-9)
            assertEquals(if (type == "CE") "blue" else "saffron", d["color"].asString)
        }
        val biggest = nifty.near.flatMap { listOf(it.ce("changeinOpenInterest"), it.pe("changeinOpenInterest")) }.maxBy { abs(it) }
        assertEquals(biggest / 1000, dots.maxBy { abs(it["y"].asDouble) }["y"].asDouble, 1e-9)
        assertEquals(0.0, TermTesting.viz(json, "scatter").getAsJsonArray("refs")[0].asJsonObject["value"].asDouble, 0.0)
        assertTrue(items(json, "groupbars").isNotEmpty())
        assertNoData(DerivOiChangeFeature, "NIFTY")
    }

    @Test fun expiriesDrawsDaysToEachListedExpiry() {
        PackTesting.assertVisuals(DerivExpiriesFeature, deriv())
        val json = run(DerivExpiriesFeature, "NIFTY", deriv())
        val bars = items(json, "netbars")
        val listed = JsonParser.parseString(rec("info_nifty.json")).asJsonObject.getAsJsonArray("expiryDates").map { it.asString }
        assertEquals("15-Dec-2026", listed[0]); assertEquals("15 Dec", bars[0]["label"].asString); assertEquals(3, bars[0]["value"].asInt)      // 12 Dec → 15 Dec
        assertEquals("22-Dec-2026", listed[1]); assertEquals(10, bars[1]["value"].asInt)
        assertEquals("15 Dec · Tuesday · weekly", bars[0]["note"].asString)
        assertNoData(DerivExpiriesFeature, "NIFTY")
    }

    // ---------------------------------------------------------------- global markets (quote feed and World Bank, 17 Nov 2026)

    private val asOf = LocalDate.of(2026, 11, 17)
    private fun feed(vararg bundles: String) = PackTesting.real(charts = bundles.flatMap { bundle(it).entries }.associate { it.key to it.value }, today = asOf)
    private fun closes(chart: String): List<Double> = JsonParser.parseString(chart).asJsonObject.getAsJsonObject("chart").getAsJsonArray("result")[0].asJsonObject
        .getAsJsonObject("indicators").getAsJsonArray("quote")[0].asJsonObject.getAsJsonArray("close").filter { !it.isJsonNull }.map { it.asDouble }
    private fun line(json: String, name: String) = TermTesting.viz(json, "multiline").getAsJsonArray("series").map { it.asJsonObject }.first { it["name"].asString == name }
        .getAsJsonArray("v").filter { !it.isJsonNull }.map { it.asDouble }

    @Test fun worldIndicesDrawThePanelsAndTheRebasedRace() {
        PackTesting.assertVisuals(GlobalMarketsFeature, feed("global_indices.json"))
        val json = run(GlobalMarketsFeature, "", feed("global_indices.json"))
        val b = bundle("global_indices.json")
        mapOf("S&P 500" to "^GSPC", "Nifty 50" to "^NSEI", "DAX" to "^GDAXI", "Nikkei 225" to "^N225", "Hang Seng" to "^HSI").forEach { (name, symbol) ->
            val c = closes(b.getValue(symbol)); val v = line(json, name)
            assertEquals(c.size, v.size); assertEquals(100.0, v.first(), 1e-9); assertEquals(c.last() / c.first() * 100, v.last(), 0.006)
        }
        assertEquals(109.21, line(json, "Nifty 50").last(), 1e-9)                              // 25,277.30 against 23,146.15
        val m = TermTesting.viz(json, "multiline")
        assertEquals(m.getAsJsonArray("t").size(), m.getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("v").size())
        assertEquals(10, items(json, "sparkgrid").size)
        assertNoData(GlobalMarketsFeature)
    }

    @Test fun cryptoDrawsThePanelsAndBitcoinAgainstEther() {
        PackTesting.assertVisuals(GlobalCryptoFeature, feed("global_crypto.json"))
        val json = run(GlobalCryptoFeature, "", feed("global_crypto.json"))
        val b = bundle("global_crypto.json")
        val btc = closes(b.getValue("BTC-USD")); val eth = closes(b.getValue("ETH-USD"))
        assertEquals(btc.last() / btc.first() * 100, line(json, "Bitcoin").last(), 0.006); assertEquals(79.78, line(json, "Bitcoin").last(), 1e-9)
        assertEquals(eth.last() / eth.first() * 100, line(json, "Ether").last(), 0.006)
        assertEquals(2, TermTesting.viz(json, "multiline").getAsJsonArray("series").size())
        assertNoData(GlobalCryptoFeature)
    }

    @Test fun vixDrawsTheYearAndWhereTodaySitsInIt() {
        PackTesting.assertVisuals(GlobalVixFeature, feed("global_vix.json"))
        val json = run(GlobalVixFeature, "", feed("global_vix.json"))
        val c = closes(bundle("global_vix.json").getValue("^INDIAVIX"))
        val h = TermTesting.viz(json, "histogram"); val bins = h.getAsJsonArray("bins").map { it.asJsonObject }
        assertEquals(c.size, bins.sumOf { it["count"].asInt }); assertEquals(49, c.size)
        assertEquals(c.min(), bins.first()["x0"].asDouble, 1e-9); assertEquals(c.max(), bins.last()["x1"].asDouble, 1e-9)
        bins.forEachIndexed { i, bin -> val last = i == bins.size - 1
            assertEquals(c.count { it >= bin["x0"].asDouble - 1e-9 && (it < bin["x1"].asDouble - 1e-9 || last) }, bin["count"].asInt) }
        val marks = h.getAsJsonArray("markers").map { it.asJsonObject }
        assertEquals(15.68, marks[0]["x"].asDouble, 1e-9); assertEquals(c.last(), marks[0]["x"].asDouble, 1e-9); assertEquals(c.average(), marks[1]["x"].asDouble, 1e-9)
        assertTrue(TermTesting.blocks(json).first { it["type"].asString == "viz" && it["viz"].asString == "histogram" }["caption"].asString.contains("${c.count { it < c.last() }} closes were below"))
        // a series that never moves has no range to place today in: say so rather than invent a midpoint
        val flat = bundle("global_vix.json").getValue("^INDIAVIX").let { raw ->
            val root = JsonParser.parseString(raw).asJsonObject; val q = root.getAsJsonObject("chart").getAsJsonArray("result")[0].asJsonObject.getAsJsonObject("indicators").getAsJsonArray("quote")[0].asJsonObject
            val arr = q.getAsJsonArray("close"); for (i in 0 until arr.size()) if (!arr[i].isJsonNull) arr[i] = com.google.gson.JsonPrimitive(c.last()); root.toString() }
        assertNotNull(TermTesting.error(GlobalVixFeature.build(flat)))
        assertNoData(GlobalVixFeature)
    }

    @Test fun goldDrawsRupeeGoldAndWhatMovedIt() {
        PackTesting.assertVisuals(GlobalGoldFeature, feed("global_gold.json"))
        val json = run(GlobalGoldFeature, "", feed("global_gold.json"))
        val g = closes(bundle("global_gold.json").getValue("GC=F"))
        val usd = line(json, "Gold in US$"); val inr = line(json, "Gold in ₹"); val fx = line(json, "USD/INR")
        assertEquals(g.last() / g.first() * 100, usd.last(), 0.006); assertEquals(95.05, usd.last(), 1e-9)     // 3,877.7 against 4,079.5
        assertEquals(usd.size, inr.size); assertEquals(usd.size, fx.size)
        usd.indices.forEach { i -> assertEquals(usd[i] * fx[i] / 100, inr[i], 0.02) }           // rupee gold is the other two multiplied
        assertNoData(GlobalGoldFeature)
    }

    @Test fun yieldsDrawThePanelsAndTheCurveSpread() {
        PackTesting.assertVisuals(GlobalYieldsFeature, feed("global_yields.json"))
        val json = run(GlobalYieldsFeature, "", feed("global_yields.json"))
        val b = bundle("global_yields.json"); val ten = closes(b.getValue("^TNX")); val bill = closes(b.getValue("^IRX"))
        val o = TermTesting.viz(json, "oscillator"); val spread = o.getAsJsonArray("line").map { it.asInt }
        assertEquals(Math.round((ten.last() - bill.last()) * 100).toInt(), spread.last()); assertEquals(100, spread.last())      // 5.121 − 4.125
        assertEquals(Math.round((ten.first() - bill.first()) * 100).toInt(), spread.first())
        assertEquals(spread.size, o.getAsJsonArray("t").size()); assertEquals(0, o.getAsJsonArray("thresholds")[0].asJsonObject["value"].asInt)
        assertNoData(GlobalYieldsFeature)
    }

    @Test fun commoditiesDrawThePanelsAndTheMonthRanking() {
        PackTesting.assertVisuals(GlobalCommoditiesFeature, feed("global_commodities.json"))
        val json = run(GlobalCommoditiesFeature, "", feed("global_commodities.json"))
        val b = bundle("global_commodities.json"); val rank = items(json, "divbars")
        assertEquals(6, rank.size); assertEquals(rank.map { it["value"].asDouble }.sortedDescending(), rank.map { it["value"].asDouble })
        mapOf("Gold" to "GC=F", "Silver" to "SI=F", "Natural gas" to "NG=F").forEach { (name, symbol) ->
            val c = closes(b.getValue(symbol)); assertEquals((c.last() / c.first() - 1) * 100, rank.first { it["label"].asString.startsWith(name) }["value"].asDouble, 0.051) }
        assertEquals(-16.7, rank.first { it["label"].asString.startsWith("Silver") }["value"].asDouble, 1e-9)          // 47.475 against 56.995
        assertNoData(GlobalCommoditiesFeature)
    }

    @Test fun fxDrawsTheDollarAndTheRupeeAgainstSixCurrencies() {
        PackTesting.assertVisuals(GlobalFxFeature, feed("global_fx.json"))
        val json = run(GlobalFxFeature, "", feed("global_fx.json"))
        val b = bundle("global_fx.json"); val moves = items(json, "divbars")
        assertEquals(6, moves.size)
        val usd = closes(b.getValue("USDINR=X")); val eur = closes(b.getValue("EURINR=X"))
        assertEquals((usd.last() / usd.first() - 1) * 100, moves.first { it["label"].asString == "US dollar" }["value"].asDouble, 0.0051)
        assertEquals(4.83, moves.first { it["label"].asString == "US dollar" }["value"].asDouble, 1e-9)               // 93.6775 against 89.3648
        assertEquals((eur.last() / eur.first() - 1) * 100, moves.first { it["label"].asString == "Euro" }["value"].asDouble, 0.0051)
        assertTrue(moves.first { it["label"].asString == "Euro" }["value"].asDouble < 0)
        assertEquals(moves.map { it["value"].asDouble }.sortedDescending(), moves.map { it["value"].asDouble })
        assertNoData(GlobalFxFeature)
    }

    private fun worldBank(name: String): List<Pair<Int, Double>> = JsonParser.parseString(TermTesting.fixture(name)).asJsonArray[1].asJsonArray.map { it.asJsonObject }
        .filter { !it["value"].isJsonNull }.map { it["date"].asString.toInt() to it["value"].asDouble }.sortedBy { it.first }.takeLast(15)

    private fun assertYearly(f: Feature, fixture: String, indicator: String, level: Double) {
        val fetch = PackTesting.real(pages = mapOf("indicator/$indicator" to TermTesting.fixture(fixture)), today = asOf)
        PackTesting.assertVisuals(f, fetch)
        val json = run(f, "", fetch); val wb = worldBank(fixture)
        assertEquals(wb.map { it.second }, items(json, "yearbars").map { it["value"].asDouble })
        val path = TermTesting.viz(json, "balance").getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("points").map { it.asJsonArray[0].asInt to it.asJsonArray[1].asDouble }
        assertEquals(wb.first().first - 1 to 100.0, path.first()); assertEquals(wb.size + 1, path.size)
        assertEquals(wb.fold(100.0) { acc, (_, pct) -> acc * (1 + pct / 100) }, path.last().second, 0.051)
        assertEquals(level, path.last().second, 1e-9); assertEquals(wb.last().first, path.last().first)
        assertNoData(f)
    }

    @Test fun inflationDrawsTheYearlyRateAndThePriceLevelItAddsUpTo() = assertYearly(GlobalInflationFeature, "global_wb_cpi.json", "FP.CPI.TOTL.ZG", 233.1)
    @Test fun gdpDrawsYearlyGrowthAndTheSizeItAddsUpTo() = assertYearly(GlobalGdpFeature, "global_wb_gdp.json", "NY.GDP.MKTP.KD.ZG", 240.5)

    // ---------------------------------------------------------------- mutual funds (mfapi.in, 17 Nov 2026)

    private fun funds() = PackTesting.real(pages = mapOf("search?q=parag" to TermTesting.fixture("funds_search_parag.json"), "search?q=nifty" to TermTesting.fixture("funds_search_nifty.json"),
        "/mf/122639?" to TermTesting.fixture("funds_nav_ppfas.json"), "/mf/118881?" to TermTesting.fixture("funds_nav_taurus_nifty.json")), today = asOf)
    /** NAVs in a recorded mfapi.in reply, oldest first. */
    private fun navs(name: String): List<Pair<LocalDate, Double>> = JsonParser.parseString(TermTesting.fixture(name)).asJsonObject.getAsJsonArray("data").map { it.asJsonObject }
        .map { val (d, m, y) = it["date"].asString.split('-').map(String::toInt); LocalDate.of(y, m, d) to it["nav"].asString.toDouble() }.sortedBy { it.first }

    @Test fun fundDrawsItsNavAndItsFallsFromTheHigh() {
        PackTesting.assertVisuals(FundsFundFeature, funds())
        val json = run(FundsFundFeature, "parag flexi", funds())
        val nav = navs("funds_nav_ppfas.json")
        var high = 0.0; val fall = nav.map { (_, v) -> high = maxOf(high, v); (v / high - 1) * 100 }
        val u = TermTesting.viz(json, "underwater"); val dd = u.getAsJsonArray("dd").map { it.asDouble }; val t = u.getAsJsonArray("t").map { it.asString }
        assertEquals(fall.min(), dd.min(), 0.0051)
        assertEquals(nav[fall.indexOf(fall.min())].first.toString(), u.getAsJsonObject("marks")["trough"].asString); assertEquals(t[dd.indexOf(dd.min())], u.getAsJsonObject("marks")["trough"].asString)
        assertEquals(nav.last().first.toString(), t.last()); assertEquals(fall.last(), dd.last(), 0.0051)
        assertTrue(dd.all { it <= 0.0 } && dd.size <= 152 && dd.size == t.size)
        t.forEachIndexed { i, day -> assertEquals(fall[nav.indexOfFirst { it.first.toString() == day }], dd[i], 0.0051) }
        assertTrue(u["xLabel"].asString.isNotBlank() && u["yLabel"].asString.isNotBlank())
        val deepest = TermTesting.blocks(json).first { it["type"].asString == "stats" }.getAsJsonArray("items").map { it.asJsonObject }.first { it["label"].asString == "Deepest fall from a high" }["value"].asString
        assertTrue(deepest, deepest.startsWith("−" + "%.1f".format(-fall.min()) + "%"))
        assertNoData(FundsFundFeature, "parag flexi")
    }

    @Test fun fundCompareDrawsBothFundsTheLeadAndTheTable() {
        PackTesting.assertVisuals(FundsCompareFeature, funds())
        val json = run(FundsCompareFeature, "parag flexi vs nifty 50 index", funds())
        val a = navs("funds_nav_ppfas.json"); val b = navs("funds_nav_taurus_nifty.json")
        val end = minOf(a.last().first, b.last().first)
        fun over(s: List<Pair<LocalDate, Double>>, months: Long) = (s.last { it.first <= end }.second / s.last { it.first <= end.minusMonths(months) }.second - 1) * 100
        val lead = items(json, "netbars")
        assertEquals(listOf("1 mo", "3 mo", "6 mo", "1 yr", "2 yr", "3 yr"), lead.map { it["label"].asString })
        mapOf("1 mo" to 1L, "6 mo" to 6L, "1 yr" to 12L, "2 yr" to 24L).forEach { (label, m) ->
            assertEquals(over(a, m) - over(b, m), lead.first { it["label"].asString == label }["value"].asDouble, 0.0051) }
        val rows = cells(json)
        assertEquals(lead.size, rows.size); assertEquals(listOf("Period", "Parag Parikh", "Taurus Nifty", "Lead"), table(json).getAsJsonArray("headers").map { it.asString })
        val year = rows.first { it[0] == "1 yr" }
        assertEquals(over(a, 12), year[1].replace("−", "-").removeSuffix("%").toDouble(), 0.0051); assertEquals(over(b, 12), year[2].replace("−", "-").removeSuffix("%").toDouble(), 0.0051)
        assertTrue(year[3].endsWith(" pts"))
        // the full-window bar is the gap between the two rebased lines' ends
        val ends = TermTesting.viz(json, "balance").getAsJsonArray("series").map { it.asJsonObject.getAsJsonArray("points").last().asJsonArray[1].asDouble }
        assertEquals(ends[0] - ends[1], lead.last()["value"].asDouble, 0.011)
        assertNoData(FundsCompareFeature, "parag flexi vs nifty 50 index")
    }

    @Test fun sipRealDrawsTheSipAndWhatEachYearsInstalmentsAreWorth() {
        PackTesting.assertVisuals(FundsSipRealFeature, funds())
        val json = run(FundsSipRealFeature, "parag flexi 10000 5y", funds())
        val years = items(json, "groupbars")
        val put = years.sumOf { it.getAsJsonArray("values")[0].asDouble }; val worth = years.sumOf { it.getAsJsonArray("values")[1].asDouble }
        val line = TermTesting.viz(json, "balance").getAsJsonArray("series").map { it.asJsonObject.getAsJsonArray("points").last().asJsonArray[1].asDouble }
        assertEquals(line.min(), put, 1e-6); assertEquals(line.max(), worth, years.size.toDouble())                       // the bars add up to the line's last point
        assertEquals(0.0, put % 10000.0, 1e-9)
        // the first calendar year, re-derived from the recorded NAVs: one instalment a month, five years back from the latest NAV, at the first NAV on or after its date
        val nav = navs("funds_nav_ppfas.json"); val first = years.first(); val year = first["label"].asString.toInt()
        val start = nav.last().first.minusYears(5)
        val buys = generateSequence(start) { it.plusMonths(1) }.map { d -> nav.first { it.first >= d } }.takeWhile { it.first.year == year }.map { it.second }.toList()
        assertEquals(buys.size * 10000.0, first.getAsJsonArray("values")[0].asDouble, 1e-9)
        assertEquals(buys.sumOf { 10000.0 / it } * nav.last().second, first.getAsJsonArray("values")[1].asDouble, 1.0)
        assertTrue(TermTesting.viz(json, "groupbars")["xLabel"].asString.isNotBlank() && TermTesting.viz(json, "groupbars")["yLabel"].asString.isNotBlank())
        assertNoData(FundsSipRealFeature, "parag flexi 10000 5y")
    }

    // ---------------------------------------------------------------- calculators: the user's own figures, no network

    @Test fun calculatorsDrawWhatTheyDeclareFromTheFiguresTyped() {
        val offline = PackTesting.real()
        listOf(FundsSipFeature, FundsStepUpFeature, FundsSwpFeature, FundsEmiFeature, FundsRetireFeature, FundsLumpsumFeature).forEach { f ->
            assertTrue("/${f.id} must declare the figures its example draws", f.visuals.all { it.arg.isNotBlank() })
            PackTesting.assertVisuals(f, offline)
        }
        val sip = run(FundsSipFeature, "10000 12% 15y", offline)
        assertEquals(FundsMath.sipValue(10000.0, 12.0, 180), TermTesting.card(sip)["corpus"].asDouble, 1.0)
        val emi = run(FundsEmiFeature, "50 lakh 8.5% 20y", offline)
        val owed = TermTesting.viz(emi, "balance").getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("points").map { it.asJsonArray[1].asDouble }
        assertEquals(5e6, owed.first(), 1e-6); assertEquals(0.0, owed.last(), 1.0)
    }

    @Test fun garbledRepliesNeverThrow() {
        val chain = rec("chain_nifty_15dec.json")
        val web = listOf(DerivExpiriesFeature, DerivIvSmileFeature, DerivMaxPainFeature, DerivOiChangeFeature, DerivOptionChainFeature, DerivPcrFeature, DerivStraddleFeature,
            FundsCompareFeature, FundsFundFeature, FundsSipRealFeature, GlobalCommoditiesFeature, GlobalCryptoFeature, GlobalFxFeature, GlobalGoldFeature, GlobalMarketsFeature, GlobalVixFeature, GlobalYieldsFeature)
        for (bad in listOf("<html>Access denied</html>", chain.take(chain.length / 2), "{\"records\":{\"data\":[{}]},\"expiryDates\":[\"x\"]}", "{\"chart\":{\"result\":[{}]}}", "[{}]"))
            for (f in web) for (arg in listOf("") + f.visuals.map { it.arg }.distinct())
                assertTrue("/${f.id} on ${bad.take(20)}", run(f, arg, PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad))).isNotBlank())
    }
}

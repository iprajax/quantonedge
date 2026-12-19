package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.data.Filings
import com.quantonedge.app.ai.data.News
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.packs.NewsActsActs
import com.quantonedge.app.ai.term.packs.NewsActsBuzz
import com.quantonedge.app.ai.term.packs.NewsActsDeals
import com.quantonedge.app.ai.term.packs.NewsActsMap
import com.quantonedge.app.ai.term.packs.NewsActsPack
import com.quantonedge.app.ai.term.packs.NewsActsPulse
import com.quantonedge.app.ai.term.packs.NewsActsRead
import com.quantonedge.app.ai.term.packs.NewsActsRiver
import com.quantonedge.app.ai.term.packs.NewsActsTone
import com.quantonedge.app.ai.term.packs.NewsActsWhat
import com.quantonedge.app.ai.term.packs.NewsActsWho
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.roundToInt

/**
 * Recorded 12 Dec 2026 with scripts/kp/fixture.sh: the Economic Times, Mint, Business Standard and CNBC-TV18 market RSS feeds
 * (BusinessLine refused the connection twice, so it plays a dead feed) and Google News RSS for "Bharat Heavy Electricals BHEL".
 */
class NewsActsPackTest {
    private fun fx(name: String) = PackTesting.fixture("newsacts", name)
    private val feeds = mapOf("economictimes.indiatimes.com" to fx("et.xml"), "livemint.com" to fx("mint.xml"),
        "business-standard.com" to fx("bs.xml"), "cnbctv18.com" to fx("cnbc.xml"))
    /** What Fetch.newsItems gives on the phone: Google News items without SEO quote pages or buy/sell calls. */
    private val bhel = News.parse(fx("gnews_bhel.xml"), WebData.GNEWS_NAME).filterNot { News.isSeoQuotePage(it.title) || Filings.isCall(it.title) }
    private fun fetch() = PackTesting.real(pages = feeds, news = bhel)
    private fun run(f: Feature, arg: String = "") = runBlocking { f.run(arg, fetch()) }
    private fun items(json: String, viz: String, key: String = "items") = TermTesting.viz(json, viz).getAsJsonArray(key).map { it.asJsonObject }
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }.getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun headline(json: String) = TermTesting.card(json).getAsJsonObject("card")["headline"].asString
    private fun JsonObject.num(k: String) = this[k].asDouble

    @Test fun everyCommandDrawsWhatItDeclares() {
        assertEquals(listOf("newsacts", "newsmap", "dealflow", "buzz", "tonemap", "newsriver", "whatdoes", "newspulse", "newswho"), NewsActsPack.features.map { it.id })
        for (f in NewsActsPack.features) PackTesting.assertVisuals(f, fetch())
    }

    @Test fun deadFeedsGiveAnErrorNotACrash() = runBlocking {
        for (f in NewsActsPack.features) {
            val json = f.run(if (f.id == "whatdoes") "BHEL" else "", PackTesting.real())
            assertNotNull("/${f.id} should explain the missing feeds", TermTesting.error(json))
        }
        assertNotNull(TermTesting.error(NewsActsWhat.run("", fetch())))
    }

    @Test fun linkerNamesTheRightCompanies() {
        val l = NewsActsRead.Linker(PackTesting.names)
        assertEquals(listOf("ADANIGREEN"), l.link("Adani Green Energy signs 25-year power purchase agreements for 410 MW solar, wind projects"))
        assertEquals(listOf("DCBBANK"), l.link("Aditya Birla Sun Life Insurance to invest ₹250 crore in DCB Bank via preferential issue"))
        assertEquals(listOf("UNIONBANK"), l.link("Union Bank of India issues 10-year bonds worth ₹7,000 crore at 7.94% coupon"))
        assertEquals(listOf("LICI", "TATAPOWER"), l.link("LIC raises stake in Tata Power to 7% after buying additional 2% over one year"))
        assertEquals(listOf("INFY", "TCS"), l.link("Infosys, TCS, three other IT stocks downgraded by CLSA; Check its two top IT bets for 2027"))
        assertEquals(emptyList<String>(), l.link("US Dollar set for longest weekly winning streak since 2024 Trump election win"))
    }

    @Test fun newsactsCountsActsAndListsTheirHeadlines() {
        val json = run(NewsActsActs)
        val total = Regex("""^(\d+) company acts in (\d+) headlines$""").find(headline(json))!!.groupValues
        val bubbles = TermTesting.viz(json, "bubbles").getAsJsonArray("groups").flatMap { g -> g.asJsonObject.getAsJsonArray("items").map { it.asJsonObject } }
        assertEquals(total[1].toInt(), bubbles.sumOf { it.num("value").toInt() })
        assertTrue(bubbles.any { it["label"].asString == "IPO / listing" } && bubbles.any { it["label"].asString == "Acquisition" })
        assertTrue(table(json).any { it[0] == "Acquisition" && it[1] == "SUNPHARMA" && it[2].startsWith("Sun Pharma completes acquisition of Organon") })
    }

    @Test fun dealflowDrawsOnlyTwoSidedDealsWithTheirStatedSizes() {
        val json = run(NewsActsDeals)
        val links = items(json, "arcs", "links")
        assertTrue(links.any { it["from"].asString == "LICI" && it["to"].asString == "TATAPOWER" && it["label"].asString == "Stake buy" })
        assertTrue(links.any { it["from"].asString == "gqg partners" && it["to"].asString == "JSWENERGY" && it["label"].asString == "Stake sale" })
        assertTrue(links.any { it["from"].asString == "SUNPHARMA" && it["to"].asString == "organon" })
        val sizes = items(json, "netbars").associate { it["label"].asString to it.num("value") }
        assertEquals(713.0, sizes.getValue("JSW Energy"), 0.0)          // "GQG Partners pares 1% stake in JSW Energy for Rs 713 crore"
        assertEquals(250.0, sizes.getValue("DCB Bank"), 0.0)            // "…to invest ₹250 crore in DCB Bank via preferential issue"
        assertTrue(table(json).any { it[0] == "GQG Partners → JSW Energy" && it[2] == "₹713 Cr · 1%" })
    }

    @Test fun buzzRanksNamedCompaniesAndRebasesTheirPrices() {
        val json = run(NewsActsBuzz)
        val top = items(json, "lollipop")
        assertEquals(top.map { it.num("value") }, top.map { it.num("value") }.sortedDescending())
        val panel = PackTesting.panel
        val path = items(json, "sparkgrid").first()
        val i = panel.of(path["label"].asString)!!
        val days = panel.dates.indices.toList().takeLast(21).filter { !panel.adj[i][it].isNaN() }
        assertEquals(((panel.adj[i][days.last()] / panel.adj[i][days.first()] - 1) * 1000).roundToInt() / 10.0, path.num("change"), 1e-9)
        assertEquals(100.0, path.getAsJsonArray("v").first().asDouble, 0.0)
    }

    @Test fun newsmapColoursTheStocksByTheirLastSession() {
        val json = run(NewsActsMap)
        val panel = PackTesting.panel
        for (t in items(json, "treemap")) {
            val r = panel.ret[panel.of(t["label"].asString)!!].last()
            assertEquals((r * 10000).roundToInt() / 100.0, t.num("change"), 1e-9)
        }
        assertTrue(TermTesting.viz(json, "bubbles").getAsJsonArray("groups").map { it.asJsonObject["name"].asString }.contains("IT"))
    }

    @Test fun tonemapSetsToneAgainstTheSectorIndex() {
        val json = run(NewsActsTone)
        val series = PackTesting.sectorBook.series
        for (p in items(json, "quadrant", "points")) {
            val pts = series.getValue(com.quantonedge.app.ai.data.Sectors.ALL.first { it.short == p["label"].asString }.index).points
            assertEquals(((pts.last().second / pts[pts.size - 2].second - 1) * 10000).roundToInt() / 100.0, p.num("y"), 1e-9)
        }
        assertTrue(items(json, "divbars").isNotEmpty())
    }

    @Test fun newsriverFlowsBalance() {
        val json = run(NewsActsRiver)
        val links = items(json, "sankey", "links")
        val fromOutlets = links.filter { it["from"].asString.startsWith("o:") }.sumOf { it.num("value") }
        val toTone = links.filter { it["to"].asString.startsWith("t:") }.sumOf { it.num("value") }
        assertEquals(fromOutlets, toTone, 0.0)
        assertTrue(TermTesting.viz(json, "multiline").getAsJsonArray("series").size() in 1..4)
    }

    @Test fun whatdoesReadsBhelsOwnHeadlines() {
        val json = run(NewsActsWhat, "BHEL")
        val acts = items(json, "lollipop").associate { it["label"].asString to it.num("value") }
        assertTrue(acts.getValue("Order / contract win") >= 2)
        assertTrue(table(json).any { it[1] == "Order / contract win" && it[2].startsWith("BHEL wins Rs 2,500 crore gas turbine order from Dangote Projects") })
        assertTrue(table(json).any { it[1] == "Regulatory action" && it[2].startsWith("BHEL fined ₹14.47 lakh by BSE and NSE for director vacancies") })
        assertTrue(table(json).none { it[2].contains("Bank of Baroda") })
    }

    @Test fun newspulseAndNewswhoCountByOutlet() {
        val pulse = run(NewsActsPulse)
        val outlets = items(pulse, "donut").associate { it["label"].asString to it.num("value") }
        assertEquals(setOf("Economic Times", "Mint", "Business Standard", "CNBC-TV18"), outlets.keys)
        assertEquals(outlets.values.sum(), TermTesting.viz(pulse, "donut")["centre"].asString.toDouble(), 0.0)
        val who = run(NewsActsWho)
        val share = items(who, "percentbars")
        assertTrue(share.all { it.num("value") in 0.0..100.0 })
        for (r in TermTesting.viz(who, "matrix").getAsJsonArray("rows").map { it.asJsonObject })
            assertTrue(r.getAsJsonArray("values").map { it.asDouble }.all { it in -100.0..100.0 })
    }
}

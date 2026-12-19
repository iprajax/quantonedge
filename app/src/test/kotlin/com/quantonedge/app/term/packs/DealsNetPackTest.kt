package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.packs.DealsNetHeat
import com.quantonedge.app.ai.term.packs.DealsNetGraph
import com.quantonedge.app.ai.term.packs.DealsNetRepeat
import com.quantonedge.app.ai.term.packs.DealsNetSankey
import com.quantonedge.app.ai.term.packs.DealsNetSide
import com.quantonedge.app.ai.term.packs.DealsNetSize
import com.quantonedge.app.ai.term.packs.DealsNetValue
import com.quantonedge.app.ai.term.packs.DealsNetDealers
import com.quantonedge.app.ai.term.packs.DealsNet
import com.quantonedge.app.ai.term.packs.DealsNetPack
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every figure asserted here can be found in the recorded NSE responses in src/test/resources/packs/dealsnet:
 * bulk.csv + block.csv (archive files for 11 Dec 2026), largedeal.json (the same session from NSE's snapshot),
 * bhav_11122026.csv (that day's bhavcopy, trimmed to the dealt stocks plus the first rows), and hist_* (deal history by symbol).
 */
class DealsNetPackTest {
    private fun fx(name: String) = PackTesting.fixture("dealsnet", name)
    private val hist = "historicalOR/bulk-block-short-deals?optionType="
    private val archives = mapOf("content/equities/bulk.csv" to fx("bulk.csv"), "content/equities/block.csv" to fx("block.csv"))
    private val bhav = mapOf("sec_bhavdata_full_11122026" to fx("bhav_11122026.csv"))
    private val history = mapOf(
        "${hist}bulk_deals&symbol=SHADOWFAX&from=12-12-2025&to=12-12-2026" to fx("hist_bulk_SHADOWFAX_365.json"),
        "${hist}block_deals&symbol=SHADOWFAX&from=12-12-2025&to=12-12-2026" to fx("hist_block_SHADOWFAX_365.json"),
        "${hist}bulk_deals&symbol=PCJEWELLER&from=12-12-2025&to=12-12-2026" to fx("hist_bulk_PCJEWELLER_365.json"),
        "${hist}bulk_deals&symbol=PCJEWELLER&from=13-09-2026&to=12-12-2026" to fx("hist_bulk_PCJEWELLER_90.json"),
        "${hist}block_deals&symbol=PCJEWELLER" to fx("hist_block_PCJEWELLER.json"),
        "${hist}bulk_deals&symbol=MRF&from=12-12-2025&to=12-12-2026" to fx("hist_bulk_MRF_365.json"),
        "${hist}block_deals&symbol=MRF&from=12-12-2025&to=12-12-2026" to fx("hist_block_MRF_365.json"),
    )
    private fun live() = PackTesting.real(nse = history, pages = archives + bhav)
    private fun run(f: Feature, arg: String = "", fetch: Fetch = live()): String = runBlocking { f.run(arg, fetch) }

    private fun head(json: String) = TermTesting.card(json).getAsJsonObject("card")
    private fun headline(json: String) = head(json)["headline"].asString
    private fun sub(json: String) = head(json)["sub"].asString
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString
    private fun JsonObject.list(key: String) = getAsJsonArray(key).map { it.asJsonObject }
    private fun table(json: String) = TermTesting.blocks(json).first { it["type"].asString == "table" }.list("rows").map { r -> r.getAsJsonArray("cells").map { it.asString } }
    private fun has(json: String, type: String) = TermTesting.blocks(json).any { it["type"].asString == "viz" && it["viz"].asString == type }

    @Test fun everyCommandDrawsWhatItDeclares() {
        assertEquals(listOf("dealnet", "dealers", "dealheat", "dealsize", "dealsankey", "dealside", "dealrepeat", "dealvalue"), DealsNetPack.features.map { it.id })
        for (f in DealsNetPack.features) PackTesting.assertVisuals(f, live())
        assertTrue(DealsNetPack.hosts.isEmpty())
    }

    @Test fun networkJoinsClientsToStocks() {
        val json = run(DealsNetGraph)
        assertEquals("49 clients ↔ 23 stocks", headline(json))
        assertEquals("79 client–stock links · 16 clients dealt in more than one stock · ₹4,021.60 Cr disclosed, 93% of it round trips", sub(json))
        val net = TermTesting.viz(json, "network")
        val links = net.list("links")
        assertEquals(40, links.size)
        // bulk.csv: GRAVITON bought 23,344,407 SWIGGY @ 208.37 and sold 23,656,030 @ 208.12 → ₹978.7567 Cr, both ways (grey)
        val swiggy = links.first { it["a"].asString == "c:GRAVITON RESEARCH CAPITAL LLP" && it["b"].asString == "s:SWIGGY" }
        assertEquals(978.7567, swiggy["value"].asDouble, 1e-4); assertEquals("muted", swiggy["color"].asString)
        assertEquals("bought ₹486.43 Cr · sold ₹492.33 Cr", swiggy["note"].asString)
        // block.csv: QUALCOMM VENTURES LLC,SELL,2180331,300.40 (red) against SMALLCAP WORLD FUND INC,BUY,2124526,300.40 (green)
        assertEquals("red", links.first { it["a"].asString == "c:QUALCOMM VENTURES LLC" }["color"].asString)
        assertEquals("green", links.first { it["a"].asString == "c:SMALLCAP WORLD FUND INC" }["color"].asString)
        val nodes = net.list("nodes")
        assertEquals(nodes.size, nodes.map { it["id"].asString }.toSet().size)
        assertEquals("hub", nodes.first { it["id"].asString == "s:SWIGGY" }["kind"].asString)
        val graviton = nodes.first { it["id"].asString == "c:GRAVITON RESEARCH CAPITAL LLP" }
        assertEquals("Graviton…", graviton["short"].asString); assertFalse(graviton["tag"].asBoolean)
        assertTrue(nodes.first { it["id"].asString == "c:QUALCOMM VENTURES LLC" }["tag"].asBoolean)        // one-way clients are named first
        val crowd = TermTesting.viz(json, "netbars").list("items")
        assertEquals("HPL", crowd[0]["label"].asString); assertEquals(15, crowd[0]["value"].asInt)       // 15 distinct clients in bulk.csv's 32 HPL rows
        assertEquals(listOf("QUALCOMM VENTURES LLC", "SHADOWFAX", "Sold", "₹65.50 Cr"), table(json)[0])    // 2,180,331 × 300.40
        assertTrue(summary(json), summary(json).contains("49 clients in 23 stocks (79 client–stock links, ₹4,021.60 Cr)"))

        val one = run(DealsNetGraph, "SHADOWFAX")
        assertEquals("SHADOWFAX: 3 clients", headline(one))
        assertEquals(4, TermTesting.viz(one, "network").list("nodes").size)
        // a crowded stock: its 15 clients and the other stocks those same clients dealt in that day
        val ego = run(DealsNetGraph, "HPL").also { PackTesting.dump(it, "dealnet_HPL") }
        assertEquals("HPL: 15 clients", headline(ego))
        val around = TermTesting.viz(ego, "network")
        assertEquals(15, around.list("nodes").count { it["kind"].asString == "leaf" })
        assertTrue(around.list("nodes").filter { it["kind"].asString == "hub" }.map { it["label"].asString }.containsAll(listOf("HPL", "QUICKHEAL", "HIKAL")))
        assertTrue(TermTesting.error(run(DealsNetGraph, "MRF"))!!.contains("no bulk or block deal in MRF on 11 Dec 2026"))
    }

    @Test fun dealersRankClientsByValueAndByWhatTheyKept() {
        val json = run(DealsNetDealers)
        assertEquals("GRAVITON RESEARCH CAPITAL LLP", headline(json))
        assertEquals("most active: ₹1,248.48 Cr in 2 stocks, net −₹10.73 Cr · top 5 of 49 clients dealt 53% of the value", sub(json))
        val active = TermTesting.viz(json, "netbars").list("items")
        assertEquals(10, active.size)
        assertEquals("Graviton Research…", active[0]["label"].asString); assertEquals(1248.48, active[0]["value"].asDouble, 1e-9)
        val kept = TermTesting.viz(json, "divbars").list("items")
        assertEquals("Smallcap World Fund", kept.first()["label"].asString); assertEquals(63.8, kept.first()["value"].asDouble, 1e-9)       // 2,124,526 × 300.40
        assertEquals("Qualcomm Ventures", kept.last()["label"].asString); assertEquals(-65.5, kept.last()["value"].asDouble, 1e-9)
        assertEquals(kept.size, kept.map { it["label"].asString }.toSet().size)
        assertEquals(listOf("GRAVITON RESEARCH CAPIT…", "2", "₹1,248.48 Cr", "−₹10.73 Cr"), table(json)[0])

        val mine = run(DealsNetDealers, "graviton").also { PackTesting.dump(it, "dealers_graviton") }
        assertEquals("GRAVITON RESEARCH CAPITAL LLP", headline(mine))
        assertEquals(listOf("SWIGGY", "PIIND"), TermTesting.viz(mine, "divbars").list("items").map { it["label"].asString })
        assertEquals(listOf("SWIGGY", "₹486.43 Cr", "₹492.33 Cr", "−₹5.90 Cr"), table(mine)[0])
        assertTrue(TermTesting.error(run(DealsNetDealers, "zzzz"))!!.contains("No client matching \"zzzz\""))
    }

    @Test fun heatGridsShowWhoWasInWhatAndWhen() {
        val json = run(DealsNetHeat)
        val grid = TermTesting.viz(json, "heatgrid")
        assertEquals(listOf("SWIGGY", "HPL", "QUICKHEAL", "HIKAL", "PIIND", "SHALPAINTS"), grid.getAsJsonArray("cols").map { it.asString })
        assertEquals("Graviton Research…", grid.getAsJsonArray("rows")[0].asString)
        val cells = grid.getAsJsonArray("cells").map { it.asJsonArray }
        // only Graviton dealt in SWIGGY and in PIIND: all of each stock's deal value, and nothing elsewhere
        assertEquals(listOf(100.0, null, null, null, 100.0, null), cells[0].map { if (it.isJsonNull) null else it.asDouble })
        // bulk.csv HPL: MICROCURVES bought 1,848,283 @ 320.55 and sold 1,848,283 @ 320.99 of the stock's ₹902.76 Cr
        assertEquals(13.0, cells[1][1].asDouble, 1e-9)
        assertEquals(8, cells.size)
        assertEquals("Graviton Research… × SWIGGY", headline(json))

        val past = run(DealsNetHeat, "SHADOWFAX")
        assertEquals("12 clients on 5 deal days", headline(past))
        val g = TermTesting.viz(past, "heatgrid")
        assertEquals(listOf("24 Jul", "31 Jul", "6 Oct", "30 Nov", "11 Dec"), g.getAsJsonArray("cols").map { it.asString })
        val rows = g.getAsJsonArray("rows").map { it.asString }
        assertEquals(listOf("Eight Roads Investmen…", "Flipkart Internet", "Junomoneta Finsol", "Irage Broking Services", "NEO Apex Share Brokin…", "Newquest Asia Fund IV…", "Ishares Core Msci…", "Qualcomm Ventures", "Smallcap World Fund"), rows)
        // hist_bulk_SHADOWFAX: EIGHT ROADS sold 5,464,406 @ 204.62 and 41,612,566 @ 204.88 on 24-JUL-2026 → ₹964.37 Cr
        val eight = g.getAsJsonArray("cells")[0].asJsonArray
        assertEquals(-964.0, eight[0].asDouble, 1e-9); assertTrue(eight[1].isJsonNull)
        assertEquals(-65.0, g.getAsJsonArray("cells")[7].asJsonArray[4].asDouble, 1e-9)       // hist_block: QUALCOMM sold 2,180,331 @ 300.40 = ₹65.497 Cr
        assertEquals(-g["min"].asDouble, g["max"].asDouble, 0.0)
        assertTrue(g["max"].asDouble < 964.0)
        assertEquals(listOf("24 Jul", "EIGHT ROADS INVESTMENTS…", "Sold", "₹964.37 Cr"), table(past)[0])
    }

    @Test fun sizesPlotEveryDealAndItsShareOfTheDay() {
        val json = run(DealsNetSize)
        assertEquals("Median deal ₹17.09 Cr", headline(json))
        assertEquals("144 deals from ₹856 to ₹492.33 Cr · 18 one-way, 126 legs of same-day round trips", sub(json))
        val swarm = TermTesting.viz(json, "beeswarm")
        val points = swarm.list("points")
        assertEquals(144, points.size)
        assertEquals(18, points.count { it["lane"].asString == "One-way" })
        // bulk.csv: 11-DEC-2026,AFIL,…,ARIHANT CAPITAL MARKETS LIMITED,BUY,6928762,9.63
        val afil = points.first { it["note"].asString == "ARIHANT CAPITAL MARKETS LIMITED<br>bought 69,28,762 shares @ ₹9.63" }
        assertEquals(66723978.0, afil["value"].asDouble, 1e-9); assertEquals("AFIL", afil["label"].asString); assertEquals("muted", afil["color"].asString)
        assertEquals(170857652.22, swarm.list("refs")[0]["value"].asDouble, 0.01)
        assertTrue(points.first { it["label"].asString == "SHADOWFAX" && it["color"].asString == "red" }["note"].asString.endsWith("· block deal"))
        // bhavcopy: SWIGGY prev 192.80, close 217.23, 242,289,392 shares; Graviton sold 23,656,030 of them
        val swiggy = TermTesting.viz(json, "scatter").list("points").first { it["label"].asString == "SWIGGY" }
        assertEquals(12.67, swiggy["x"].asDouble, 1e-9); assertEquals(9.76, swiggy["y"].asDouble, 1e-9); assertEquals(978.76, swiggy["size"].asDouble, 1e-9)
        // bhavcopy USHAFIN: previous close 59.45, open 30.95. Not a 48% fall but a previous close that is not comparable, so it is not plotted
        assertTrue(TermTesting.viz(json, "scatter").list("points").none { it["label"].asString == "USHAFIN" })
        assertEquals(22, TermTesting.viz(json, "scatter").list("points").size)
        val caption = TermTesting.blocks(json).first { it["type"].asString == "viz" && it["viz"].asString == "scatter" }["caption"].asString
        assertTrue(caption, caption.contains("USHAFIN is left out: no comparable previous close"))
        assertEquals(listOf("SWIGGY", "GRAVITON RESEARCH CAP…", "Sold ₹492.33 Cr", "9.8%"), table(json)[0])

        val bare = run(DealsNetSize, "", PackTesting.real(pages = archives))        // the day's bhavcopy is not there: no guessing, no scatter
        assertFalse(has(bare, "scatter")); assertTrue(has(bare, "beeswarm"))
        assertEquals("–", table(bare)[0][3])
    }

    @Test fun sankeyFollowsOneWayMoneyForTheDayAndForOneStock() {
        val json = run(DealsNetSankey)
        assertEquals("₹298.69 Cr changed hands one-way", headline(json))
        val flow = TermTesting.viz(json, "sankey")
        assertEquals(listOf("SHADOWFAX", "STYLEBAAZA", "INTEGRIS", "HUBTOWN"), flow.list("nodes").filter { it["col"].asInt == 1 }.map { it["label"].asString })
        val links = flow.list("links")
        assertEquals(63.82, links.first { it["from"].asString == "b:SMALLCAP WORLD FUND INC" && it["to"].asString == "x:SHADOWFAX" }["value"].asDouble, 1e-9)
        assertEquals(65.5, links.first { it["from"].asString == "x:SHADOWFAX" && it["to"].asString == "s:QUALCOMM VENTURES LLC" }["value"].asDouble, 1e-9)
        assertEquals(listOf("QUALCOMM VENTURES LLC", "SHADOWFAX", "Net sold", "₹65.50 Cr"), table(json)[0])

        val past = run(DealsNetSankey, "SHADOWFAX")
        assertEquals("SHADOWFAX · deal flow · since 12 Dec 2025", head(past)["kicker"].asString)
        assertEquals("₹1,834.56 Cr net sold · ₹289.56 Cr net bought", headline(past))
        val out = TermTesting.viz(past, "sankey").list("links")
        assertEquals(964.37, out.first { it["to"].asString == "s:EIGHT ROADS INVESTMENTS MAURITIUS II LIMITED" }["value"].asDouble, 1e-9)
        // hist_bulk_SHADOWFAX: 30-NOV-2026 ISHARES CORE MSCI EMERGING MARKETS ETF BUY 3,959,848 @ 311.58
        assertEquals(123.38, out.first { it["from"].asString == "b:ISHARES CORE MSCI EMERGING MARKETS ETF" }["value"].asDouble, 1e-9)
        assertEquals(listOf("EIGHT ROADS INVESTMENTS…", "24 Jul", "Net sold", "₹964.37 Cr"), table(past)[0])
        assertTrue(summary(past), summary(past).contains("across 18 bulk and block deals on 5 days"))
    }

    @Test fun historyShortensItsLookBackWhenNseCapsTheList() {
        // PCJEWELLER's year comes back as exactly 70 rows ending 19-OCT-2026 (capped); the 90-day list has 57 and is complete
        assertEquals(DealsNet.CAP, TermTesting.card(fx("hist_bulk_PCJEWELLER_365.json")).getAsJsonArray("data").size())
        val fetch = live()
        val json = run(DealsNetValue, "PCJEWELLER", fetch).also { PackTesting.dump(it, "dealvalue_PCJEWELLER") }
        assertEquals("PCJEWELLER · deal value by day · last 90 days", head(json)["kicker"].asString)
        assertEquals("₹8,525.89 Cr on 18 deal days", headline(json))
        assertEquals(10, TermTesting.viz(json, "netbars").list("items").size)
        assertTrue(summary(json), summary(json).startsWith("PCJEWELLER, last 90 days: 57 bulk and block deals worth ₹8,525.89 Cr on 18 days"))
        assertEquals(4, fetch.asked.count { it.startsWith("nse:") })

        // the same shortened look-back, as a grid (months, because there are more than seven deal days) and as a flow
        val grid = TermTesting.viz(run(DealsNetHeat, "PCJEWELLER").also { PackTesting.dump(it, "dealheat_PCJEWELLER") }, "heatgrid")
        assertEquals(listOf("Sep '26", "Oct '26", "Nov '26", "Dec '26"), grid.getAsJsonArray("cols").map { it.asString })
        assertEquals(5, grid.getAsJsonArray("rows").size())
        assertEquals("PCJEWELLER · deal flow · last 90 days", head(run(DealsNetSankey, "PCJEWELLER").also { PackTesting.dump(it, "dealsankey_PCJEWELLER") })["kicker"].asString)
        assertTrue(TermTesting.error(run(DealsNetSankey, "MRF"))!!.contains("NSE lists no bulk or block deals in MRF in the last 12 months"))
        // a list that is full however short the look-back: the real capped page answers every window
        val full = PackTesting.real(nse = mapOf("${hist}bulk_deals&symbol=PCJEWELLER" to fx("hist_bulk_PCJEWELLER_365.json"), "${hist}block_deals&symbol=PCJEWELLER" to fx("hist_block_PCJEWELLER.json")))
        assertTrue(TermTesting.error(run(DealsNetHeat, "PCJEWELLER", full))!!.contains("more than 70 disclosed deals in the last week"))
    }

    @Test fun sidesSetOneWayDealsAgainstTheDaysPrices() {
        val json = run(DealsNetSide)
        assertEquals("STYLEBAAZA: ₹31.87 Cr net sold", headline(json))         // bulk.csv: DINESH AGARWAL (HUF) sold 520,000 @ 612.95
        assertTrue(sub(json), sub(json).startsWith("price +5.8% that day · "))  // bhavcopy: 585.10 → 619.05
        val pts = TermTesting.viz(json, "quadrant").list("points")
        val style = pts.first { it["label"].asString == "STYLEBAAZA" }
        assertEquals(-31.87, style["x"].asDouble, 1e-9); assertEquals(5.8, style["y"].asDouble, 1e-9)
        val paid = TermTesting.viz(json, "divbars").list("items")
        // block at 300.40 against a close of 323.10 → 7.0% under; STYLEBAAZA at 612.95 against 619.05 → 1.0% under
        fun paidBy(symbol: String, tone: String) = paid.single { it["label"].asString.substringBefore(" ") == symbol && it["tone"].asString == tone }
        assertEquals(-7.0, paidBy("SHADOWFAX", "down")["value"].asDouble, 1e-9); assertEquals("sold ₹65.50 Cr", paidBy("SHADOWFAX", "down")["note"].asString)
        assertEquals(-7.0, paidBy("SHADOWFAX", "up")["value"].asDouble, 1e-9); assertEquals("bought ₹65.50 Cr", paidBy("SHADOWFAX", "up")["note"].asString)
        assertEquals(-1.0, paidBy("STYLEBAAZA", "down")["value"].asDouble, 1e-9)
        assertEquals(listOf("SHADOWFAX buy", "SHADOWFAX sell"), paid.map { it["label"].asString }.filter { it.startsWith("SHADOWFAX") }.sorted())
        assertTrue(pts.none { it["label"].asString == "USHAFIN" })
        assertEquals(listOf("SHADOWFAX", "₹65.50 Cr", "₹65.50 Cr", "+4.4%"), table(json)[0])

        val bare = run(DealsNetSide, "", PackTesting.real(pages = archives)).also { PackTesting.dump(it, "dealside_noprices") }
        assertFalse(has(bare, "quadrant"))
        assertEquals(-31.9, TermTesting.viz(bare, "divbars").list("items").last()["value"].asDouble, 1e-9)
        assertEquals("–", table(bare)[0][3])
    }

    @Test fun repeatClientsAndTheStocksTheyShare() {
        val json = run(DealsNetRepeat)
        assertEquals("16 of 49 clients dealt in several stocks", headline(json))
        assertEquals("they account for 80% of the ₹4,021.60 Cr disclosed · most stocks: JUNOMONETA FINSOL PRIVATE L… (5)", sub(json))
        val chord = TermTesting.viz(json, "chord")
        val groups = chord.list("groups")
        assertEquals(8, groups.count { it["side"].asString == "a" })
        assertTrue(groups.filter { it["side"].asString == "b" }.map { it["label"].asString }.containsAll(listOf("SWIGGY", "PIIND", "HPL", "QUICKHEAL", "HIKAL", "FAZE3Q")))
        assertEquals(978.7567, chord.list("links").first { it["a"].asString == "c:GRAVITON RESEARCH CAPITAL LLP" && it["b"].asString == "s:SWIGGY" }["value"].asDouble, 1e-4)
        val grid = TermTesting.viz(json, "heatgrid"); val names = grid.getAsJsonArray("rows").map { it.asString }
        assertEquals(listOf("HPL", "QUICKHEAL", "HIKAL", "FAZE3Q"), names.take(4))
        val cells = grid.getAsJsonArray("cells").map { r -> r.asJsonArray.map { it.asInt } }
        assertEquals(12, cells[0][0]); assertEquals(9, cells[0][1]); assertEquals(cells[0][1], cells[1][0])     // 12 repeat clients in HPL, 9 of them also in QUICKHEAL
        val verdict = TermTesting.blocks(json).first { it["type"].asString == "verdict" }
        assertEquals("16 of 16 only traded both ways", verdict["badge"].asString)
        assertTrue(verdict["summary"].asString, verdict["summary"].asString.contains("dealt ₹3,197.22 Cr; ₹3,167.01 Cr of it (99%) was bought and sold back"))
    }

    @Test fun valueSplitsTheDayAndWalksOneStockDayByDay() {
        val json = run(DealsNetValue)
        assertEquals("₹4,021.60 Cr in 144 deals", headline(json))
        assertEquals("23 stocks · 141 bulk, 3 block · 93% was bought and sold back the same day", sub(json))
        val swiggy = TermTesting.viz(json, "treemap").list("items").first { it["label"].asString == "SWIGGY" }
        assertEquals(978.76, swiggy["value"].asDouble, 1e-9); assertEquals(12.67, swiggy["change"].asDouble, 1e-9); assertEquals(217.23, swiggy["price"].asDouble, 1e-9)
        assertEquals(22, TermTesting.viz(json, "treemap").list("items").size)       // 23 dealt stocks less USHAFIN, whose previous close is not comparable
        val kinds = TermTesting.viz(json, "donut")
        assertEquals(listOf(3722.91, 139.36, 159.33), kinds.list("items").map { it["value"].asDouble })
        assertEquals("₹4,021.60", kinds["centre"].asString)
        assertEquals("93% round trips", TermTesting.blocks(json).first { it["type"].asString == "verdict" }["badge"].asString)
        assertFalse(has(run(DealsNetValue, "", PackTesting.real(pages = archives)), "treemap"))

        val past = run(DealsNetValue, "SHADOWFAX")
        assertEquals("₹2,889.91 Cr on 5 deal days", headline(past))
        val bars = TermTesting.viz(past, "netbars").list("items")
        assertEquals(listOf("24 Jul 2026", "31 Jul 2026", "06 Oct 2026", "30 Nov 2026", "11 Dec 2026"), bars.map { it["label"].asString })
        // hist_bulk_SHADOWFAX: 06-OCT-2026 NEWQUEST ASIA FUND IV (SINGAPORE) PTE. LIMITED. SELL 4,000,000 @ 287
        assertEquals(114.8, bars[2]["value"].asDouble, 1e-9); assertEquals("sold ₹114.80 Cr", bars[2]["note"].asString)
        assertEquals(2338.07, bars[0]["value"].asDouble, 1e-9); assertEquals("bought ₹391.76 Cr · sold ₹1,946.31 Cr", bars[0]["note"].asString)
        assertEquals(listOf("11 Dec 2026", "3", "₹65.50 Cr", "₹65.50 Cr", "₹0"), table(past)[0])
        assertEquals(listOf("24 Jul 2026", "6", "₹391.76 Cr", "₹1,946.31 Cr", "−₹1,554.55 Cr"), table(past).last())
    }

    @Test fun snapshotStandsInWhenTheArchiveFilesAreMissing() {
        val snap = PackTesting.real(nse = mapOf("snapshot-capital-market-largedeal" to fx("largedeal.json")))
        val json = run(DealsNetValue, "", snap)
        assertEquals("₹4,021.60 Cr in 144 deals", headline(json))
        assertEquals(listOf("NSE"), TermTesting.card(json).getAsJsonArray("sources").map { it.asString })
        assertEquals("49 clients ↔ 23 stocks", headline(run(DealsNetGraph, "", snap)))
    }

    @Test fun halfTheDataIsNeverShownAsAllOfIt() {
        // the bulk file without the block file (or the reverse) is not the session: no card unless the snapshot can stand in
        val bulkOnly = PackTesting.real(pages = mapOf("content/equities/bulk.csv" to fx("bulk.csv")))
        val blockOnly = PackTesting.real(pages = mapOf("content/equities/block.csv" to fx("block.csv")))
        for (f in listOf(DealsNetValue, DealsNetGraph, DealsNetSide)) { assertNotNull(TermTesting.error(run(f, "", bulkOnly))); assertNotNull(TermTesting.error(run(f, "", blockOnly))) }
        val notCsv = PackTesting.real(pages = mapOf("content/equities/bulk.csv" to "<html>Access Denied</html>", "content/equities/block.csv" to fx("block.csv")),
            nse = mapOf("snapshot-capital-market-largedeal" to fx("largedeal.json")))
        assertEquals("₹4,021.60 Cr in 144 deals", headline(run(DealsNetValue, "", notCsv)))
        // one stock's history: the bulk list without the block list is refused too
        val noBlocks = PackTesting.real(nse = mapOf("${hist}bulk_deals&symbol=SHADOWFAX" to fx("hist_bulk_SHADOWFAX_365.json")))
        assertTrue(TermTesting.error(run(DealsNetSankey, "SHADOWFAX", noBlocks))!!.contains("Couldn't read NSE's deal history for SHADOWFAX"))
    }

    @Test fun deadNetworkIsAnErrorNotAChart() {
        for (f in DealsNetPack.features) for (arg in listOf("", "SHADOWFAX")) {
            val json = run(f, arg, PackTesting.real())
            assertNotNull("/${f.id} $arg", TermTesting.error(json))
            assertNull(TermTesting.card(json).get("card"))
        }
        assertTrue(TermTesting.error(run(DealsNetSankey, "no such company", PackTesting.real()))!!.contains("Couldn't match"))
    }

    @Test fun clientNamesReadAsLabels() {
        assertEquals("Graviton Research Capital", DealsNet.name("GRAVITON RESEARCH CAPITAL LLP"))
        assertEquals("Newquest Asia Fund IV (Singapore)", DealsNet.name("NEWQUEST ASIA FUND IV (SINGAPORE) PTE. LIMITED."))
        assertEquals("Lic", DealsNet.name("LIC"))        // a one-word name must not read as a ticker on a chart
        assertEquals("Graviton…", DealsNet.label("GRAVITON RESEARCH CAPITAL LLP", 11)); assertEquals("Dinesh Aga…", DealsNet.label("DINESH AGARWAL (HUF)", 11))
        // two schemes of one fund house: the labels must stay apart
        val pair = DealsNet.labels(listOf("AMERICAN FUNDS INSURANCE SERIES GLOBAL SMALL CAPITALIZATION FUND", "AMERICAN FUNDS INSURANCE SERIES GROWTH FUND"), 18)
        assertEquals(2, pair.toSet().size); assertTrue(pair.all { it.length <= 18 })
        assertEquals("QE Securities", DealsNet.name("QE SECURITIES LLP"))
        assertEquals("J4S Financial Solutions", DealsNet.name("J4S FINANCIAL SOLUTIONS LLP"))
        assertEquals("Dinesh Agarwal (HUF)", DealsNet.name("DINESH AGARWAL (HUF)"))
        assertEquals(17.0, DealsNet.median(listOf(30.0, 4.0, 17.0)), 0.0); assertEquals(10.5, DealsNet.median(listOf(4.0, 17.0)), 0.0)
    }
}

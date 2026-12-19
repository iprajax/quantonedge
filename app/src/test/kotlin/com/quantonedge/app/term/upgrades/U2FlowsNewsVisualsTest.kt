package com.quantonedge.app.term.upgrades

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.FlowsAnnouncementsFeature
import com.quantonedge.app.ai.term.FlowsDealsFeature
import com.quantonedge.app.ai.term.FlowsEtfsFeature
import com.quantonedge.app.ai.term.FlowsFiiDiiFeature
import com.quantonedge.app.ai.term.FlowsFilingsFeature
import com.quantonedge.app.ai.term.FlowsInsiderFeature
import com.quantonedge.app.ai.term.FlowsOiSpurtsFeature
import com.quantonedge.app.ai.term.FlowsSgbFeature
import com.quantonedge.app.ai.term.NewsFeature
import com.quantonedge.app.ai.term.RadarFeature
import com.quantonedge.app.ai.term.SebiFeature
import com.quantonedge.app.ai.term.TapeFeedFeature
import com.quantonedge.app.ai.term.WhyFeature
import com.quantonedge.app.term.PackTesting
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Every command of the flows-and-news unit really draws what it declares, from recorded real responses
 * (src/test/resources/packs/u2-flows-news, plus the unit's older recordings in resources/term and resources/data),
 * with at least one number on each chart traced back to the recording. Dead-network paths answer with an error card.
 */
class U2FlowsNewsVisualsTest {
    private fun fx(name: String) = PackTesting.fixture("u2-flows-news", name)
    private fun old(name: String) = TermTesting.fixture(name)
    private fun data(name: String) = File("src/test/resources/data/$name").readText()
    private fun run(f: Feature, arg: String, fetch: Fetch) = runBlocking { f.run(arg, fetch) }
    private fun charts(json: String, type: String) = TermTesting.blocks(json).filter { it["type"].asString == "viz" && it["viz"].asString == type }.map { it.getAsJsonObject("data") }
    private fun items(viz: JsonObject, key: String = "items") = viz.getAsJsonArray(key).map { it.asJsonObject }
    private fun JsonObject.str(k: String) = get(k)?.takeIf { !it.isJsonNull }?.asString.orEmpty()
    private fun JsonObject.num(k: String) = get(k).asDouble
    private fun rows(json: String) = TermTesting.blocks(json).filter { it["type"].asString == "rows" }.flatMap { it.getAsJsonArray("rows").map { r -> r.asJsonObject } }
    private fun summary(json: String) = TermTesting.card(json)["summary"].asString

    /** The day the unit's older recordings (resources/term/flows_*.json) were made. */
    private val nov = LocalDate.of(2026, 11, 17)

    // ------------------------------------------------------------------ flows: market

    @Test fun fiiDiiDrawsBoughtSoldAndNet() {
        val raw = old("flows_fiidii.json")
        PackTesting.assertVisuals(FlowsFiiDiiFeature, PackTesting.real(nse = mapOf("fiidiiTradeReact" to raw), today = nov))
        val dii = JsonParser.parseString(raw).asJsonArray.map { it.asJsonObject }.first { it.str("category") == "DII" }
        val json = FlowsFiiDiiFeature.build(raw)
        assertEquals(dii.str("netValue").toDouble(), items(TermTesting.viz(json, "netbars")).first { it.str("label") == "DII" }.num("value"), 1e-9)
        assertEquals(listOf(dii.str("buyValue").toDouble(), dii.str("sellValue").toDouble()),
            items(TermTesting.viz(json, "groupbars")).first { it.str("label") == "DII" }.getAsJsonArray("values").map { it.asDouble })
    }

    @Test fun dealsDrawNetBuyingByStock() {
        val large = old("flows_largedeal.json")
        PackTesting.assertVisuals(FlowsDealsFeature, PackTesting.real(nse = mapOf("snapshot-capital-market-largedeal" to large, "block-deal" to old("flows_blockdeal.json")), today = nov))
        // INOXWIND's bar is its disclosed buying minus selling in the recording, in ₹ crore
        val root = JsonParser.parseString(large).asJsonObject
        val net = listOf("BULK_DEALS_DATA", "BLOCK_DEALS_DATA").flatMap { root.getAsJsonArray(it).map { d -> d.asJsonObject } }.filter { it.str("symbol") == "INOXWIND" }
            .sumOf { (if (it.str("buySell") == "BUY") 1 else -1) * it.str("qty").toDouble() * it.str("watp").toDouble() } / 1e7
        val bar = items(TermTesting.viz(FlowsDealsFeature.build(large, old("flows_blockdeal.json")), "netbars")).first { it.str("label") == "INOXWIND" }
        assertEquals(net, bar.num("value"), 0.006)
    }

    @Test fun oiSpurtsDrawChangeAndActivity() {
        val raw = old("flows_oispurts.json")
        PackTesting.assertVisuals(FlowsOiSpurtsFeature, PackTesting.real(nse = mapOf("live-analysis-oi-spurts-underlyings" to raw), today = nov))
        val kaynes = JsonParser.parseString(raw).asJsonObject.getAsJsonArray("data").map { it.asJsonObject }.first { it.str("symbol") == "KAYNES" }
        val json = FlowsOiSpurtsFeature.build(raw)
        assertEquals(kaynes.num("avgInOI"), items(TermTesting.viz(json, "netbars")).first { it.str("label") == "KAYNES" }.num("value"), 1e-9)
        val dot = items(TermTesting.viz(json, "scatter"), "points").first { it.str("label") == "KAYNES" }
        assertEquals(kaynes.num("avgInOI"), dot.num("x"), 1e-9)
        assertEquals(kaynes.num("volume") / 1e5, dot.num("y"), 0.006)         // contracts traded, in lakh
        assertEquals(kaynes.num("total"), dot.num("size"), 1e-6)
        // a feed without traded contracts keeps the bars and draws no scatter
        val bare = FlowsOiSpurtsFeature.build("""{"data":[{"symbol":"AAA","latestOI":12,"prevOI":10,"avgInOI":20},{"symbol":"BBB","latestOI":9,"prevOI":10,"avgInOI":-10},{"symbol":"CCC","latestOI":11,"prevOI":10,"avgInOI":10}]}""")
        assertEquals(1, charts(bare, "netbars").size); assertTrue(charts(bare, "scatter").isEmpty())
    }

    // ------------------------------------------------------------------ flows: one company

    @Test fun insiderDrawsMonthlyNetAndEachTrade() {
        val raw = old("flows_insider.json")
        PackTesting.assertVisuals(FlowsInsiderFeature, PackTesting.real(nse = mapOf("corporates-pit?index=equities&symbol=RELIANCE" to raw), today = nov))
        val json = FlowsInsiderFeature.build("RELIANCE", raw)
        // every trade the recording reports with a side and a value is one stem, and the monthly bars add up to the same net
        val dealt = JsonParser.parseString(raw).asJsonObject.getAsJsonArray("data").map { it.asJsonObject }.mapNotNull { o ->
            val type = o.str("tdpTransactionType").lowercase(); val mode = o.str("acqMode")
            val sign = when { type == "buy" -> 1; type == "sell" -> -1; mode.contains("Purchase", true) -> 1; mode.contains("Sale", true) -> -1; else -> 0 }
            val value = o.str("secVal").toDoubleOrNull() ?: 0.0
            if (sign == 0 || value <= 0) null else sign * value
        }
        assertEquals(dealt.size, items(TermTesting.viz(json, "timeline"), "points").size)
        assertEquals(dealt.sum() / 1e7, items(TermTesting.viz(json, "netbars")).sumOf { it.num("value") }, 0.01)
    }

    @Test fun announcementsDrawEveryFilingOnItsDay() {
        val raw = old("flows_announce.json")
        PackTesting.assertVisuals(FlowsAnnouncementsFeature, PackTesting.real(nse = mapOf("corporate-announcements?index=equities&symbol=TCS" to raw), today = nov))
        val filed = JsonParser.parseString(raw).asJsonArray.map { it.asJsonObject }
        val points = items(TermTesting.viz(FlowsAnnouncementsFeature.build("TCS", raw), "timeline"), "points")
        assertEquals(filed.size, points.size)
        assertEquals(filed.map { it.str("sort_date").take(10) }.toSet(), points.map { it.str("t") }.toSet())
    }

    @Test fun filingsDrawCalendarAndQuarterlyFigures() {
        val raw = old("flows_topcorp.json")
        PackTesting.assertVisuals(FlowsFilingsFeature, PackTesting.real(nse = mapOf("top-corp-info?symbol=RELIANCE" to raw), today = nov))
        // income arrives in ₹ lakh and is drawn in ₹ crore
        val results = JsonParser.parseString(raw).asJsonObject.getAsJsonObject("financial_results").getAsJsonArray("data").map { it.asJsonObject }
        val bars = items(TermTesting.viz(FlowsFilingsFeature.build("RELIANCE", raw, nov), "groupbars"))
        assertEquals(results.size, bars.size)
        assertEquals(results.map { Math.round(it.str("income").toDouble() / 100 * 100) / 100.0 }.toSet(), bars.map { it.getAsJsonArray("values")[0].asDouble }.toSet())
    }

    // ------------------------------------------------------------------ flows: funds

    @Test fun etfsDrawTradedValueAndLongerReturns() {
        val raw = old("flows_etf.json")
        PackTesting.assertVisuals(FlowsEtfsFeature, PackTesting.real(nse = mapOf("etf" to raw), today = nov))
        val silver = JsonParser.parseString(raw).asJsonObject.getAsJsonArray("data").map { it.asJsonObject }.first { it.str("symbol") == "SILVERBEES" }
        val json = FlowsEtfsFeature.build(raw)
        assertEquals(silver.str("trdVal").toDouble() / 1e7, items(TermTesting.viz(json, "netbars")).first { it.str("label") == "SILVERBEES" }.num("value"), 0.006)
        val dot = items(TermTesting.viz(json, "scatter"), "points").first { it.str("label") == "SILVERBEES" }
        assertEquals(silver.num("perChange30d"), dot.num("x"), 1e-9)
        assertEquals(silver.num("perChange365d"), dot.num("y"), 1e-9)
        // a feed that carries no 30-day and 1-year change draws the traded-value bars alone
        val bare = FlowsEtfsFeature.build("""{"data":[{"symbol":"AAA","ltP":"10","per":"1","trdVal":"100","qty":"10","assets":"x"},{"symbol":"BBB","ltP":"10","per":"-1","trdVal":"90","qty":"9","assets":"y"},{"symbol":"CCC","ltP":"10","per":"0","trdVal":"80","qty":"8","assets":"z"}]}""")
        assertEquals(1, charts(bare, "netbars").size); assertTrue(charts(bare, "scatter").isEmpty())
    }

    @Test fun goldBondsDrawGainOverIssuePrice() {
        val raw = old("flows_sgb.json")
        PackTesting.assertVisuals(FlowsSgbFeature, PackTesting.real(nse = mapOf("sovereign-gold-bonds" to raw), today = nov))
        val bond = JsonParser.parseString(raw).asJsonObject.getAsJsonArray("data").map { it.asJsonObject }.first { it.str("symbol") == "SGBSEP31II" }
        val json = FlowsSgbFeature.build(raw)
        assertEquals("Issue ₹5,873 · last ₹13,909.01", items(TermTesting.viz(json, "netbars")).first { it.str("label") == "SGBSEP31II" }.str("note"))
        assertEquals(listOf("5873", "13909.01"), listOf(bond.str("issue_price"), bond.str("ltP")))
        assertEquals((bond.str("ltP").toDouble() / bond.str("issue_price").toDouble() - 1) * 100, items(TermTesting.viz(json, "netbars")).first { it.str("label") == "SGBSEP31II" }.num("value"), 0.06)
    }

    // ------------------------------------------------------------------ the tape

    private val newsPages get() = mapOf("economictimes.indiatimes.com" to fx("news_et.xml"), "livemint.com" to fx("news_mint.xml"),
        "business-standard.com" to fx("news_bs.xml"), "cnbctv18.com" to fx("news_cnbc.xml"))
    private val tapePages get() = newsPages + mapOf("sec_bhavdata_full_11122026" to fx("delivery_11122026.csv"), "equities/bulk.csv" to fx("bulk.csv"), "equities/block.csv" to fx("block.csv"),
        "Online_announcements.xml" to fx("nse_announcements.xml"), "Insider_Trading.xml" to fx("nse_insider.xml"), "notices.xml" to fx("bse_notices.xml"))
    private fun deliveryRow(symbol: String) = fx("delivery_11122026.csv").lineSequence().map { l -> l.split(',').map { it.trim() } }.first { it[0] == symbol && it[1] == "EQ" }
    private fun strip(json: String) = TermTesting.viz(json, "tapestrip")
    private fun cell(strip: JsonObject, symbol: String, column: String): Double? {
        val j = items(strip, "cols").indexOfFirst { it.str("label") == column }
        return items(strip, "rows").first { it.str("label") == symbol }.getAsJsonArray("cells")[j].takeIf { !it.isJsonNull }?.asDouble
    }

    @Test fun tapeLinesUpEverySignalPerStock() {
        PackTesting.assertVisuals(TapeFeedFeature, PackTesting.real(pages = tapePages))
        val json = run(TapeFeedFeature, "", PackTesting.real(pages = tapePages))
        val strip = strip(json)
        assertEquals(listOf("Move", "Vol", "Deliv", "Deals", "News"), items(strip, "cols").map { it.str("label") })
        val drawn = items(strip, "rows").map { it.str("label") }
        assertTrue("2..10 stocks, each once: $drawn", drawn.size in 2..10 && drawn.distinct().size == drawn.size)
        // every delivery figure and price change is the delivery file's own, for every stock the strip shows
        var checked = 0
        for (sym in drawn) {
            val file = fx("delivery_11122026.csv").lineSequence().map { l -> l.split(',').map { it.trim() } }.firstOrNull { it[0] == sym && it[1] == "EQ" } ?: continue
            assertEquals("$sym delivery %", file[14].toDouble(), cell(strip, sym, "Deliv")!!, 0.006)
            assertEquals("$sym move %", (file[8].toDouble() / file[3].toDouble() - 1) * 100, cell(strip, sym, "Move")!!, 0.006)
            checked++
        }
        assertTrue("delivery cells checked: $checked", checked >= 2)
        // the block deal: two funds bought and one seller sold SHADOWFAX at ₹300.40 — the cell is buying minus selling in ₹ crore
        val block = fx("block.csv").lineSequence().drop(1).filter { it.isNotBlank() }.map { it.split(',') }.toList()
        assertTrue(drawn.contains("SHADOWFAX"))
        assertEquals(block.sumOf { (if (it[4] == "BUY") 1 else -1) * it[5].toDouble() * it[6].toDouble() } / 1e7, cell(strip, "SHADOWFAX", "Deals")!!, 0.006)
        // SWIGGY traded 14.7× its 20-day median on the phone's own history (the anomaly scan says the same in words)
        val p = PackTesting.panel; val s = p.of("SWIGGY")!!; val d = p.days - 1
        val median = (d - 20 until d).map { p.volume[s][it] }.sorted()[10]
        assertEquals((p.volume[s][d] / median).toDouble(), cell(strip, "SWIGGY", "Vol")!!, 0.006)
        assertTrue(rows(json).any { it.str("title") == "SWIGGY — 14.7× its usual volume" && it.str("badge") == "Volume spike" })
    }

    @Test fun tapeShowsDeliveryAndSourceAsPlainLabelledValues() {
        val json = run(TapeFeedFeature, "", PackTesting.real(pages = tapePages))
        val all = rows(json) + rows(run(TapeFeedFeature, "deals", PackTesting.real(pages = tapePages)))
        // the list renderer turns a bare "70.7%" into a green change badge; a delivery share is not a price change
        val bare = Regex("""^[+\-−]?\d+(\.\d+)?%$""")
        val delivery = all.filter { it.str("badge") == "High delivery" }
        assertTrue(delivery.isNotEmpty())
        for (r in delivery) {
            assertFalse(r.str("value"), bare.matches(r.str("value")))
            assertTrue(r.str("value"), Regex("""^Delivery \d+\.\d%$""").matches(r.str("value")))
            assertEquals("", r.str("tone"))
            val sym = r.str("title").substringBefore(" — ")
            assertEquals(deliveryRow(sym)[14].toDouble(), r.str("value").removePrefix("Delivery ").removeSuffix("%").toDouble(), 0.051)
            assertTrue("turnover of at least ₹50 Cr: $sym", deliveryRow(sym)[11].toDouble() / 100 >= 50.0)
        }
        // a news outlet is named in the line under the headline, never as a badge
        val outlets = setOf("Economic Times", "Mint", "Business Standard", "BusinessLine", "CNBC-TV18")
        assertTrue(all.none { it.str("badge") in outlets })
        val news = rows(json).filter { it.str("badge").startsWith("News") }
        assertTrue(news.isNotEmpty())
        assertTrue(news.all { r -> outlets.any { r.str("sub").startsWith(it) } && r.str("value").isEmpty() })
        // nothing on the card claims to know who was behind a trade
        assertFalse(json.contains("nstitutional"))
    }

    @Test fun tapeFiltersAndQuietPaths() {
        val fetch = PackTesting.real(pages = tapePages, holdings = listOf(Stock.Holding("SHADOWFAX", 10.0, 250.0, 2500.0, 300.4)))
        val mine = run(TapeFeedFeature, "folio", fetch)
        assertNull(TermTesting.error(mine))
        assertTrue(rows(mine).isNotEmpty() && rows(mine).all { it.str("title").contains("SHADOWFAX", ignoreCase = true) })
        val filings = run(TapeFeedFeature, "filings", PackTesting.real(pages = tapePages))
        assertTrue(rows(filings).isNotEmpty() && rows(filings).all { it.str("sub").startsWith("NSE") || it.str("sub").startsWith("BSE") })
        // web off: the phone's own history still gives the price-and-volume signals, and no delivery, deal, filing or news column
        val offline = run(TapeFeedFeature, "", TermTesting.Fake(panel = PackTesting.panel, names = PackTesting.names, today = PackTesting.TODAY))
        assertEquals(listOf("Move", "Vol"), items(strip(offline), "cols").map { it.str("label") })
        // nothing at all: an error card, not an empty chart
        assertNotNull(TermTesting.error(run(TapeFeedFeature, "", TermTesting.Fake())))
        assertNotNull(TermTesting.error(run(TapeFeedFeature, "folio", PackTesting.real(pages = tapePages))))
    }

    // ------------------------------------------------------------------ regulator and filings

    @Test fun sebiDrawsNoticesByTypeAndDay() {
        val page = data("sebi_whatsnew.html")
        val fetch = PackTesting.real(pages = mapOf("sebi.gov.in" to page), today = nov)
        PackTesting.assertVisuals(SebiFeature, fetch)
        val json = run(SebiFeature, "", fetch)
        val river = TermTesting.viz(json, "flowriver"); val points = items(river, "points")
        // the recording lists 25 items; 7 of them are recovery proceedings, all dated 13 Nov 2026
        assertEquals(25, points.sumOf { it.get("n").asInt })
        assertEquals("Recovery Proceedings", river.getAsJsonArray("lanes")[0].asString)
        val recovery = points.filter { it.str("lane") == "Recovery Proceedings" }
        assertEquals(listOf("2026-11-13" to 7), recovery.map { it.str("t") to it.get("n").asInt })
        assertTrue(page.contains("Nov 13, 2026"))
        assertTrue(TermTesting.blocks(json).none { it["type"].asString == "bars" })
        assertTrue(summary(json).contains("7 recovery proceedings"))
        assertNotNull(TermTesting.error(run(SebiFeature, "", PackTesting.real())))
    }

    private val radarNse get() = mapOf("corporate-announcements?index=equities&from_date" to fx("radar_announcements.json"),
        "corporate-sast-reg29" to fx("radar_sast.json"), "corporate-credit-rating" to fx("radar_rating.json"))

    @Test fun radarDrawsFilingsByKindAndHour() {
        PackTesting.assertVisuals(RadarFeature, PackTesting.real(nse = radarNse))
        val json = run(RadarFeature, "", PackTesting.real(nse = radarNse))
        val filed = JsonParser.parseString(fx("radar_announcements.json")).asJsonArray.map { it.asJsonObject }
        val river = TermTesting.viz(json, "flowriver"); val points = items(river, "points")
        // every filing in the recording is in exactly one mark (fund NAV notices are dropped before counting)
        val counted = Regex("""(\d+) filings over two days""").find(summary(json))!!.groupValues[1].toInt()
        assertEquals(counted, points.sumOf { it.get("n").asInt })
        assertTrue("$counted of ${filed.size}", counted in 1..filed.size)
        // a mark sits in the middle of the four-hour window (IST) the exchange stamped its filings in
        val windows = filed.map { it.str("sort_date") }.filter { it.length >= 13 }.map { it.take(10) + "T%02d:00".format(it.substring(11, 13).toInt() / 4 * 4 + 2) }.toSet()
        assertEquals(windows, points.map { it.str("t") }.toSet())
        // 11 Dec 16:00–20:00, the hours after the close, as the recording has it: every filing stamped in that window is in one of its marks
        val evening = filed.count { it.str("sort_date").startsWith("2026-12-11 1") && it.str("sort_date").substring(11, 13).toInt() in 16..19 && !it.str("desc").contains("declaration of nav", true) }
        assertEquals(evening, points.filter { it.str("t") == "2026-12-11T18:00" }.sumOf { it.get("n").asInt })
        assertTrue(points.filter { it.str("t") == "2026-12-11T18:00" }.all { it.str("when") == "Fri 11 Dec, 16:00–20:00" })
        val lanes = river.getAsJsonArray("lanes").map { it.asString }
        assertTrue(lanes.all { it.length <= 18 } && points.all { it.str("lane") in lanes })
        assertTrue(TermTesting.blocks(json).none { it["type"].asString == "bars" })
        // every rating action in the recording is for an issuer that is not listed ("NOTLISTED" / "NotListed"): none is shown as a stock
        assertTrue(rows(json).none { it.str("title").contains("NotListed", ignoreCase = true) })
        // your stocks are ringed on the chart and listed first
        val one = filed.first { it.str("symbol").isNotBlank() }.str("symbol")
        val mine = run(RadarFeature, "", PackTesting.real(nse = radarNse, watched = listOf(one)))
        assertTrue(items(TermTesting.viz(mine, "flowriver"), "points").any { it.get("mine").asBoolean })
        assertTrue(rows(mine).first().str("title").startsWith("★ $one"))
        assertNotNull(TermTesting.error(run(RadarFeature, "", PackTesting.real())))
    }

    // ------------------------------------------------------------------ why it moved

    @Test fun whySplitsTheMoveAndShowsTheDrift() {
        val fetch = PackTesting.real(nse = mapOf("corporate-announcements?index=equities&symbol=INFY" to fx("why_infy_announcements.json")), pages = newsPages)
        PackTesting.assertVisuals(WhyFeature, fetch)
        val json = run(WhyFeature, "INFY", fetch)
        val p = PackTesting.panel; val s = p.of("INFY")!!; val d = p.days - 1
        val parts = items(TermTesting.viz(json, "netbars")).associate { it.str("label") to it.num("value") }
        assertEquals(setOf("Market", "Sector", "Stock", "Total"), parts.keys)
        assertEquals(p.ret[s][d] * 100.0, parts.getValue("Total"), 0.006)
        assertEquals(parts.getValue("Total"), parts.getValue("Market") + parts.getValue("Sector") + parts.getValue("Stock"), 0.021)
        // the Nifty 50 part is beta × the index's own move that day, from the recorded index history
        val nifty = PackTesting.indexHistory.getValue("Nifty 50"); val last = nifty.last(); val prev = nifty[nifty.size - 2]
        assertEquals(p.dates[d], last.date)
        val beta = Regex("""beta (-?\d+\.\d+)""").find(json)!!.groupValues[1].toDouble()
        assertEquals(beta * (last.close / prev.close - 1) * 100, parts.getValue("Market"), 0.02)
        val lines = TermTesting.viz(json, "multiline"); val series = items(lines, "series")
        assertEquals(listOf("INFY", "Nifty 50"), listOf(series.first().str("name"), series.last().str("name")))
        val t = lines.getAsJsonArray("t").map { it.asString }
        assertEquals(p.dates[d].toString(), t.last())
        val start = p.dates.indexOf(LocalDate.parse(t.first()))
        assertEquals(p.adj[s][d] / p.adj[s][start] * 100.0, series.first().getAsJsonArray("v").last().asDouble, 0.006)
        assertEquals(100.0, series.first().getAsJsonArray("v").first().asDouble, 1e-9)
        // the filing Infosys made that evening is in the evidence
        assertTrue(rows(json).any { it.str("title") == "Filed: Copy of Newspaper Publication" })
        // without the phone's history there is nothing honest to split
        assertNotNull(TermTesting.error(run(WhyFeature, "INFY", TermTesting.Fake())))
        assertNotNull(TermTesting.error(run(WhyFeature, "NOSUCHSYM", PackTesting.real())))
    }

    // ------------------------------------------------------------------ news

    @Test fun newsDrawsStoriesByToneOnTheClock() {
        PackTesting.assertVisuals(NewsFeature, PackTesting.real(pages = newsPages))
        val json = run(NewsFeature, "", PackTesting.real(pages = newsPages))
        val river = TermTesting.viz(json, "flowriver"); val points = items(river, "points")
        assertEquals(listOf("Positive", "Neutral", "Negative"), river.getAsJsonArray("lanes").map { it.asString })
        // the marks are the card's own count of positive and negative stories
        val told = Regex("""(\d+) stories today \((\d+) positive, (\d+) negative\)""").find(summary(json))!!.groupValues.drop(1).map { it.toInt() }
        assertEquals(told[0], points.size)
        assertEquals(told[1], points.count { it.str("lane") == "Positive" }); assertEquals(told[2], points.count { it.str("lane") == "Negative" })
        // a story sits at the minute its outlet published it, in Indian time
        val rfc = DateTimeFormatter.RFC_1123_DATE_TIME
        val stamp = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm", Locale.ENGLISH)
        val feed = Regex("""<item>([\s\S]*?)</item>""").findAll(fx("news_mint.xml")).map { it.groupValues[1] }.toList()
        var placed = 0
        for (item in feed) {
            val title = Regex("""<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:]]>)?</title>""").find(item)!!.groupValues[1].trim()
            val at = ZonedDateTime.parse(Regex("""<pubDate>(?:<!\[CDATA\[)?([^<\]]+)""").find(item)!!.groupValues[1].trim(), rfc).withZoneSameInstant(ZoneId.of("Asia/Kolkata")).format(stamp)
            val mark = points.firstOrNull { it.str("label").startsWith("Mint: " + title.take(30)) } ?: continue
            assertEquals(title, at, mark.str("t")); placed++
        }
        assertTrue("Mint stories checked against their pubDate: $placed", placed >= 3)
        // the list stays compact: one line under each headline, at most eight latest
        val latest = TermTesting.blocks(json).last { it["type"].asString == "rows" }.getAsJsonArray("rows").map { it.asJsonObject }
        assertTrue(latest.size <= 8 && latest.all { !it.str("sub").contains('\n') })
        assertNotNull(TermTesting.error(run(NewsFeature, "", PackTesting.real())))
    }

    @Test fun garbledRepliesNeverThrow() {
        val all = listOf(FlowsFiiDiiFeature, FlowsDealsFeature, FlowsOiSpurtsFeature, FlowsInsiderFeature, FlowsAnnouncementsFeature, FlowsFilingsFeature, FlowsEtfsFeature, FlowsSgbFeature,
            TapeFeedFeature, SebiFeature, RadarFeature, WhyFeature, NewsFeature)
        for (bad in listOf("<html>Access denied</html>", "{\"data\":[{}]}", "{\"data\":[{\"symbol\":\"X\"", "[{}]"))
            for (f in all) for (arg in f.visuals.map { it.arg }.distinct())
                assertTrue("/${f.id} on $bad", run(f, arg, PackTesting.real(nse = mapOf("" to bad), pages = mapOf("" to bad))).isNotBlank())
    }

    @Test fun declaredTextsFitTheCatalogue() {
        val all = listOf(FlowsFiiDiiFeature, FlowsDealsFeature, FlowsOiSpurtsFeature, FlowsInsiderFeature, FlowsAnnouncementsFeature, FlowsFilingsFeature, FlowsEtfsFeature, FlowsSgbFeature,
            TapeFeedFeature, SebiFeature, RadarFeature, WhyFeature, NewsFeature)
        for (f in all) {
            assertTrue("/${f.id}", f.visuals.isNotEmpty())
            for (v in f.visuals) {
                assertTrue("/${f.id} name: ${v.name}", v.name.length in 6..60)
                assertTrue("/${f.id} whenToUse (${v.whenToUse.length})", v.whenToUse.length in 16..140)
                assertTrue("/${f.id} decision (${v.decision.length})", v.decision.length in 12..120)
                assertTrue("/${f.id} keywords", v.keywords.size in 3..8)
            }
        }
        // the dead-network path of every feed-only command is an error card, never an exception or a chart
        for (f in listOf(FlowsFiiDiiFeature, FlowsDealsFeature, FlowsOiSpurtsFeature, FlowsEtfsFeature, FlowsSgbFeature))
            assertNotNull("/${f.id}", TermTesting.error(run(f, "", PackTesting.real())))
        for (f in listOf(FlowsInsiderFeature, FlowsAnnouncementsFeature, FlowsFilingsFeature))
            assertNotNull("/${f.id}", TermTesting.error(run(f, "RELIANCE", PackTesting.real())))
    }
}

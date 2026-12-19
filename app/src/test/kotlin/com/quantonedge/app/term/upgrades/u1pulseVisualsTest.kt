package com.quantonedge.app.term.upgrades

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Mood
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.HeatmapFeature
import com.quantonedge.app.ai.term.MarketReportFeature
import com.quantonedge.app.ai.term.MoodFeature
import com.quantonedge.app.ai.term.Nse
import com.quantonedge.app.ai.term.PreopenFeature
import com.quantonedge.app.ai.term.PulseActiveFeature
import com.quantonedge.app.ai.term.PulseBandsFeature
import com.quantonedge.app.ai.term.PulseBreadthFeature
import com.quantonedge.app.ai.term.PulseFeature
import com.quantonedge.app.ai.term.PulseHighsFeature
import com.quantonedge.app.ai.term.PulseIndicesFeature
import com.quantonedge.app.ai.term.PulseMoversFeature
import com.quantonedge.app.ai.term.PulseSectorsFeature
import com.quantonedge.app.ai.term.PulseStatusFeature
import com.quantonedge.app.ai.term.PulseVolumeFeature
import com.quantonedge.app.ai.term.SectorBoardFeature
import com.quantonedge.app.ai.term.SectorFeature
import com.quantonedge.app.ai.term.SectorMoversFeature
import com.quantonedge.app.ai.term.Spark
import com.quantonedge.app.ai.term.Sparks
import com.quantonedge.app.ai.term.WatchFeature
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
 * Every market-pulse command really draws what it declares, from recorded replies.
 * packs/u1-pulse holds NSE's replies for the session of Fri 11 Dec 2026 (pre-open: every other row of NSE's 218, whole);
 * the term/pulse_ files are the older trimmed NSE replies of 16 Nov 2026; price history is the shared real panel.
 */
class U1PulseVisualsTest {
    private fun fx(name: String) = PackTesting.fixture("u1-pulse", "$name.json")
    private fun old(name: String) = TermTesting.fixture("pulse_$name.json")
    private fun run(f: Feature, arg: String, fetch: com.quantonedge.app.ai.term.Fetch) = runBlocking { f.run(arg, fetch) }
    private fun vizzes(json: String) = TermTesting.blocks(json).filter { it["type"].asString == "viz" }
    private fun block(json: String, type: String) = TermTesting.blocks(json).first { it["type"].asString == type }
    private fun JsonObject.list(key: String) = getAsJsonArray(key).map { it.asJsonObject }
    private fun JsonObject.row(label: String) = list("rows").first { it["label"].asString == label }
    private fun JsonObject.item(label: String) = list("items").first { it["label"].asString == label }
    private fun data(name: String) = JsonParser.parseString(fx(name)).asJsonObject.list("data")

    private val heat = mapOf("NIFTY BANK" to "bank", "NIFTY IT" to "it", "NIFTY AUTO" to "auto", "NIFTY PHARMA" to "pharma", "NIFTY FMCG" to "fmcg", "NIFTY METAL" to "metal",
        "NIFTY REALTY" to "realty", "NIFTY ENERGY" to "energy", "NIFTY PSU BANK" to "psu_bank", "NIFTY MEDIA" to "media", "NIFTY 50" to "nifty50")
    /** The whole recorded NSE session, keyed by the API path each command asks for. */
    private val session: Map<String, String> by lazy {
        heat.entries.associate { (index, file) -> Nse.heatmapPath(index) to fx("heatmap_$file") } + mapOf(
            "allIndices" to fx("allindices"), "live-analysis-variations?index=gainers" to fx("gainers"), "live-analysis-variations?index=loosers" to fx("losers"),
            "fiidiiTradeReact" to fx("fiidii"), "marketStatus" to fx("status"), "market-data-pre-open?key=FO" to fx("preopen_fo"),
            "live-analysis-advance" to old("advance"), "market-turnover" to old("turnover"),
            "live-analysis-most-active-securities?index=volume" to old("active_volume"), "live-analysis-most-active-securities?index=value" to old("active_value"),
            "live-analysis-data-52weekhighstock" to old("52high"), "live-analysis-data-52weeklowstock" to old("52low"),
            "live-analysis-price-band-hitter" to old("bands"), "live-analysis-volume-gainers" to old("volume"))
    }
    private fun real() = PackTesting.real(nse = session)

    /** Every card here: charts with a real caption and a sane height, a source, and no advice. */
    private fun sound(json: String) {
        assertNull(json.take(300), TermTesting.error(json))
        vizzes(json).forEach { v -> assertTrue(v["viz"].asString, v["caption"].asString.length > 40); assertTrue(v["viz"].asString + " " + v["height"], v["height"].asInt in 120..460) }
        assertTrue(TermTesting.card(json).getAsJsonArray("sources").size() > 0)
        assertFalse(Regex("""(?i)\b(should (buy|sell)|buy now|sell now|recommend(ed)?\b(?! ation)|target price|strong buy)""").containsMatchIn(json.replace("Not a recommendation", "")))
        assertFalse("a non-finite number reached the card", Regex("""\b(NaN|Infinity)\b""").containsMatchIn(json))
    }

    // ---------------------------------------------------------------- /report

    @Test fun reportShowsParticipationByMarketTier() {
        PackTesting.assertVisuals(MarketReportFeature, real())
        val json = run(MarketReportFeature, "", real()); sound(json)
        val d = TermTesting.viz(json, "breadthbar")
        assertEquals(listOf("Nifty 50", "Next 50", "Midcap 100", "Smallcap 100", "Nifty 500"), d.list("rows").map { it["label"].asString })
        // NSE's own counts for 11 Dec 2026: NIFTY 50 had 34 up and 16 down and closed +0.79%
        val n50 = data("allindices").first { it["index"].asString == "NIFTY 50" }
        assertEquals("34", n50["advances"].asString); assertEquals("16", n50["declines"].asString); assertEquals(0.79, n50["percentChange"].asDouble, 1e-9)
        d.row("Nifty 50").let { assertEquals(34, it["up"].asInt); assertEquals(16, it["down"].asInt); assertEquals(0, it["flat"].asInt); assertEquals(0.79, it["value"].asDouble, 1e-9) }
        d.row("Smallcap 100").let { assertEquals(46, it["up"].asInt); assertEquals(54, it["down"].asInt); assertEquals(-0.4, it["value"].asDouble, 1e-9) }
        // the unchanged count is NSE's (1 of the Nifty 500), not 500 minus the other two
        d.row("Nifty 500").let { assertEquals(246, it["up"].asInt); assertEquals(253, it["down"].asInt); assertEquals(1, it["flat"].asInt) }
        val read = TermTesting.card(json)["summary"].asString
        assertTrue(read, read.contains("Nifty 50 closed at 25,921.80 (+0.79%)") && read.contains("246 of the Nifty 500 up, 253 down"))
        assertTrue(read, read.contains("Top Nifty gainer TMPV +3.35%, top loser DRREDDY −3.47%"))
        // FII −444.45 crore and DII +1,272.32 crore, as NSE published them
        assertTrue(read, read.contains("FIIs were net sellers of ₹444 Cr") || read.contains("444.45"))
        // no quote-feed prices were supplied, so it is not named as a source and no tick is made up for it
        assertEquals(listOf("NSE"), TermTesting.card(json).getAsJsonArray("sources").map { it.asString })
        assertTrue(block(json, "tape").list("items").none { it["label"].asString in setOf("SENSEX", "USD/INR", "GOLD $/oz") })
        assertNotNull(TermTesting.error(run(MarketReportFeature, "", PackTesting.real())))
    }

    @Test fun reportFallsBackToTheNifty500BarWhenOnlyOneTierIsPublished() {
        val one = JsonObject().apply { add("data", JsonArray().apply { data("allindices").filter { it["index"].asString in setOf("NIFTY 50", "NIFTY BANK") }.forEach { add(it) } }) }.toString()
        val json = MarketReportFeature.build(one, emptyList(), emptyList(), "", "", emptyMap(), emptyList(), emptySet())
        assertNull(TermTesting.error(json)); assertTrue(vizzes(json).isEmpty())
        assertTrue("no Nifty 500 row in the feed → no breadth bar at all", TermTesting.blocks(json).none { it["type"].asString == "breadth" })
    }

    // ---------------------------------------------------------------- /sectormovers

    @Test fun sectorMoversShowsEachSectorsMoveAndItsBreadth() {
        PackTesting.assertVisuals(SectorMoversFeature, real())
        val json = run(SectorMoversFeature, "", real()); sound(json)
        val d = TermTesting.viz(json, "breadthbar"); val rows = d.list("rows")
        assertEquals(10, rows.size); assertEquals("Sector today", d["valueLabel"].asString)
        assertEquals(rows.map { it["value"].asDouble }.sortedDescending(), rows.map { it["value"].asDouble })
        // NIFTY AUTO +1.64% with 13 of its 15 stocks up; NIFTY IT −0.88% with 3 of 10 up (COFORGE +1.52% the best)
        val auto = data("heatmap_auto"); assertEquals(15, auto.size); assertEquals(13, auto.count { it["pchange"].asDouble > 0 })
        rows.first().let { assertEquals("Auto", it["label"].asString); assertEquals(1.64, it["value"].asDouble, 1e-9); assertEquals(13, it["up"].asInt); assertEquals(2, it["down"].asInt) }
        rows.last().let { assertEquals("IT", it["label"].asString); assertEquals(-0.88, it["value"].asDouble, 1e-9); assertEquals(3, it["up"].asInt); assertEquals(7, it["down"].asInt)
            assertTrue(it["note"].asString, it["note"].asString.contains("COFORGE +1.52%") && it["note"].asString.contains("MPHASIS −2.36%")) }
        assertEquals("5 of 10 sectors up", TermTesting.card(json).getAsJsonObject("card")["headline"].asString)
        // without NSE's index list the move is the members' plain average and is labelled as that everywhere
        val avg = SectorMoversFeature.build("", mapOf("NIFTY IT" to fx("heatmap_it"), "NIFTY AUTO" to fx("heatmap_auto")))
        val a = TermTesting.viz(avg, "breadthbar")
        assertEquals("Member average", a["valueLabel"].asString)
        assertEquals(data("heatmap_it").map { it["pchange"].asDouble }.average(), a.row("IT")["value"].asDouble, 1e-9)
        assertTrue(TermTesting.blocks(avg).filter { it["type"].asString == "movers" }.all { it["title"].asString.endsWith("(member average)") })
        assertNotNull(TermTesting.error(run(SectorMoversFeature, "", PackTesting.real())))
    }

    // ---------------------------------------------------------------- /preopen

    @Test fun preopenMapsMatchedValueAndCountsTheGaps() {
        PackTesting.assertVisuals(PreopenFeature, real())
        val json = run(PreopenFeature, "", real()); sound(json)
        val meta = data("preopen_fo").map { it.getAsJsonObject("metadata") }
        assertEquals(109, meta.size)
        // the map: the 20 stocks with the most value matched in the auction; SAIL matched the most (₹46.06 crore) at an IEP of 157.25, −0.94%
        val tiles = TermTesting.viz(json, "treemap").list("items")
        assertEquals(20, tiles.size); assertEquals(tiles.map { it["value"].asDouble }.sortedDescending(), tiles.map { it["value"].asDouble })
        val top = meta.maxBy { it["totalTurnover"].asDouble }
        assertEquals("SAIL", top["symbol"].asString)
        tiles.first().let { assertEquals("SAIL", it["label"].asString); assertEquals(460626764.0, it["value"].asDouble, 1e-3); assertEquals(-0.94, it["change"].asDouble, 1e-9); assertEquals(157.25, it["price"].asDouble, 1e-9) }
        tiles.forEach { t -> val m = meta.first { it["symbol"].asString == t["label"].asString }
            assertEquals(m["totalTurnover"].asDouble, t["value"].asDouble, 1e-3); assertEquals(m["pChange"].asDouble, t["change"].asDouble, 1e-9) }
        // the bands: every stock counted once, positive counts, coloured by direction
        val bands = TermTesting.viz(json, "divbars").list("items")
        assertEquals(109, bands.sumOf { it["value"].asInt }); assertTrue(bands.all { it["value"].asInt >= 0 })
        assertEquals(meta.count { it["pChange"].asDouble == 0.0 }, bands.first { it["label"].asString == "unchanged" }["value"].asInt)
        assertEquals(meta.count { it["pChange"].asDouble <= -2 }, bands.first { it["label"].asString == "below −2%" }["value"].asInt)
        assertEquals("down", bands.last()["tone"].asString); assertEquals("up", bands.first()["tone"].asString)
        // the headline keeps NSE's own totals for the whole F&O list (8 up, 201 down, 9 unchanged of 218)
        assertEquals("8 gap up · 201 gap down", TermTesting.card(json).getAsJsonObject("card")["headline"].asString)
        block(json, "breadth").let { assertEquals(8, it["up"].asInt); assertEquals(201, it["down"].asInt); assertEquals(9, it["flat"].asInt) }
        // "gap-ups" never lists a stock that is indicated lower
        TermTesting.blocks(json).first { it["type"].asString == "movers" && it["title"].asString == "Biggest gap-ups" }.list("rows").forEach { assertTrue(it["change"].asDouble > 0) }
        assertNotNull(TermTesting.error(run(PreopenFeature, "", PackTesting.real())))
        assertNotNull(TermTesting.error(PreopenFeature.build("<html>Access Denied</html>")))
    }

    // ---------------------------------------------------------------- /watch

    /**
     * The quote feed's recorded replies for six NSE stocks, wrapped the way its batch endpoint returns them (symbol + response) and read by the app's own parser.
     * These are the daily bars recorded on 17 Nov 2026 (term/folio_chart_*, tech_tcs_6mo): a five-minute session could not be recorded from the build
     * sandbox, which cannot reach the quote host. The numbers are the feed's, unedited; the test proves the drawing and the arithmetic on them.
     */
    private val quotes: Map<String, Spark> by lazy {
        val results = listOf("folio_chart_reliance", "folio_chart_hdfcbank", "folio_chart_infy", "folio_chart_itc", "folio_chart_tatasteel", "tech_tcs_6mo")
            .map { JsonParser.parseString(TermTesting.fixture("$it.json")).asJsonObject.getAsJsonObject("chart").getAsJsonArray("result")[0].asJsonObject }
        Sparks.parse(JsonObject().apply { add("spark", JsonObject().apply { add("result", JsonArray().apply { results.forEach { r ->
            add(JsonObject().apply { addProperty("symbol", r.getAsJsonObject("meta")["symbol"].asString); add("response", JsonArray().apply { add(r) }) }) } }) }) }.toString())
    }

    @Test fun watchDrawsAWallAndPlacesEachStockInItsRange() {
        assertEquals(6, quotes.size)
        val fetch = PackTesting.real(sparks = quotes)
        PackTesting.assertVisuals(WatchFeature, fetch)
        val json = run(WatchFeature, "RELIANCE HDFCBANK INFY TCS ITC TATASTEEL", fetch); sound(json)
        val wall = TermTesting.viz(json, "tickerwall"); val tiles = wall.list("items")
        assertEquals(6, tiles.size); assertEquals(2, wall["cols"].asInt)
        // RELIANCE in the recorded reply: last 1344.8 against a previous close of 1518.9
        val rel = tiles.first { it["label"].asString == "RELIANCE" }; val q = quotes.getValue("RELIANCE.NS")
        assertEquals(1344.8, q.last!!, 1e-9); assertEquals(1518.9, q.prevClose!!, 1e-9)
        assertEquals((1344.8 / 1518.9 - 1) * 100, rel["change"].asDouble, 0.006); assertEquals("₹1,344.80", rel["value"].asString); assertEquals(1518.9, rel["base"].asDouble, 1e-9)
        assertEquals(q.closes, rel.getAsJsonArray("spark").map { it.asDouble })
        // TATASTEEL is the only one above its previous close (182.26 vs 174.26), so it leads the wall
        assertEquals("TATASTEEL", tiles.first()["label"].asString); assertEquals((182.26 / 174.26 - 1) * 100, tiles.first()["change"].asDouble, 0.006)
        // the TCS reply carries no previous close: its tile has a price and a path but no change, and it is not placed on the map
        val tcs = tiles.first { it["label"].asString == "TCS" }
        assertTrue(tcs["change"] == null || tcs["change"].isJsonNull); assertEquals("₹2,405.00", tcs["value"].asString)
        val map = TermTesting.viz(json, "quadrant"); val dots = map.list("points")
        assertEquals(5, dots.size); assertTrue(dots.none { it["label"].asString == "TCS" })
        val lo = q.closes.min(); val hi = q.closes.max()
        dots.first { it["label"].asString == "RELIANCE" }.let { assertEquals((1344.8 - lo) / (hi - lo) * 100, it["y"].asDouble, 0.006); assertEquals(rel["change"].asDouble, it["x"].asDouble, 1e-9) }
        assertTrue(dots.all { it["y"].asDouble in 0.0..100.0 })
        assertTrue(TermTesting.card(json)["summary"].asString, TermTesting.card(json)["summary"].asString.startsWith("Watching 6 stocks: 1 of 6 up today. Best TATASTEEL"))

        // typed symbols are the only thing asked of the feed; with nothing typed the remembered list is used, as before
        val remembered = run(WatchFeature, "", PackTesting.real(sparks = quotes, watched = listOf("INFY", "ITC"))); sound(remembered)
        assertEquals(listOf("ITC", "INFY").sorted(), TermTesting.viz(remembered, "tickerwall").list("items").map { it["label"].asString }.sorted())
        assertTrue(TermTesting.card(remembered)["summary"].asString.startsWith("Your watch list: "))
        assertTrue("two stocks are too few for the map", vizzes(remembered).none { it["viz"].asString == "quadrant" })
        assertTrue(TermTesting.error(run(WatchFeature, "", PackTesting.real()))!!.contains("Nothing to watch yet"))
        assertTrue(TermTesting.error(run(WatchFeature, "INFY TCS", PackTesting.real()))!!.contains("Couldn't get prices for INFY, TCS"))
    }

    // ---------------------------------------------------------------- /pulse, /mood (the phone's own NSE history)

    @Test fun pulseMapsTheMostTradedStocks() {
        PackTesting.assertVisuals(PulseFeature, real())
        val json = run(PulseFeature, "", real()); sound(json)
        val p = PackTesting.panel; val last = p.days - 1
        val tiles = TermTesting.viz(json, "treemap").list("items")
        assertEquals(20, tiles.size); assertEquals(tiles.map { it["value"].asDouble }.sortedDescending(), tiles.map { it["value"].asDouble })
        // every tile is that stock's own traded value and return on the panel's last day (11 Dec 2026)
        tiles.forEach { t -> val s = p.of(t["label"].asString)!!
            assertEquals(p.value[s][last].toDouble(), t["value"].asDouble, 1.0); assertEquals(p.ret[s][last] * 100.0, t["change"].asDouble, 0.006) }
        val liquid = Market.liquid(p, last)
        assertEquals(p.symbols[liquid.maxBy { p.value[it][last] }], tiles.first()["label"].asString)
        val mood = Mood.compute(p, 6).last()
        assertEquals(mood.score, block(json, "gauge")["value"].asDouble, 1e-9)
        assertTrue(TermTesting.card(json)["summary"].asString.contains("most traded: ${tiles.first()["label"].asString} ("))
        assertNotNull(TermTesting.error(run(PulseFeature, "", TermTesting.Fake())))
    }

    @Test fun moodPlotsItsOwnHistoryInZones() {
        PackTesting.assertVisuals(MoodFeature, real())
        val json = run(MoodFeature, "", real()); sound(json)
        val r = Mood.compute(PackTesting.panel)
        val d = TermTesting.viz(json, "oscillator"); val line = d.getAsJsonArray("line").map { it.asDouble }
        assertEquals(r.size, line.size); assertEquals(r.map { it.date.toString() }, d.getAsJsonArray("t").map { it.asString })
        r.zip(line).forEach { (day, v) -> assertEquals(day.score, v, 0.006) }
        assertEquals(0, d["min"].asInt); assertEquals(100, d["max"].asInt)
        // the bands are the method's own zone limits, and nothing but the mood itself is plotted
        assertEquals(listOf(75 to 100, 55 to 75, 25 to 45, 0 to 25), d.list("zones").map { it["from"].asInt to it["to"].asInt })
        assertFalse(json.contains("\"Neutral\""))
        assertEquals(r.last().score, block(json, "gauge")["value"].asDouble, 1e-9)
        assertEquals(6, block(json, "bars").list("rows").size)
        assertNotNull(TermTesting.error(run(MoodFeature, "", TermTesting.Fake())))
    }

    // ---------------------------------------------------------------- /sectorboard, /sector (official index history)

    @Test fun sectorBoardFollowsLeadersAndLaggards() {
        PackTesting.assertVisuals(SectorBoardFeature, real())
        val json = run(SectorBoardFeature, "1m", real()); sound(json)
        val book = PackTesting.sectorBook
        val board = Sectors.board(book.series, book.meta).filter { it.changes[Sectors.Period.M1] != null }.sortedByDescending { it.changes[Sectors.Period.M1] }
        val d = TermTesting.viz(json, "multiline"); val lines = d.list("series")
        assertEquals(listOf(board[0], board[1], board[board.size - 2], board.last()).map { it.sector.short } + "Nifty 50", lines.map { it["name"].asString })
        // each line is the official index rebased to 100 at the window's first day; its last point is the index's own move over the window
        val days = d.getAsJsonArray("t").map { java.time.LocalDate.parse(it.asString) }
        lines.forEach { l -> assertEquals(100.0, l.getAsJsonArray("v")[0].asDouble, 1e-9) }
        val best = book.series.getValue(board[0].sector.index)
        assertEquals(best.at(days.last())!!.second / best.at(days.first())!!.second * 100, lines[0].getAsJsonArray("v").last().asDouble, 0.006)
        // the native ranking shows only sectors with a real figure for the period
        val bars = block(json, "bars").list("rows")
        assertEquals(board.size, bars.size); assertEquals(board[0].changes[Sectors.Period.M1]!! * 100, bars[0]["value"].asDouble, 1e-9)
        assertTrue(TermTesting.card(json)["summary"].asString, TermTesting.card(json)["summary"].asString.contains("${board[0].sector.short} led"))
        // a one-day board still draws a path: the last month up to that day
        val day = run(SectorBoardFeature, "1d", real()); sound(day)
        assertTrue(vizzes(day).single()["caption"].asString.contains("the last month"))
        // a long window is drawn from every k-th trading day, never more than ~260 points, and still ends on the last real close
        val long = run(SectorBoardFeature, "3y", real()); sound(long)
        val t = TermTesting.viz(long, "multiline").getAsJsonArray("t").map { it.asString }
        val nifty = book.series.getValue(Sectors.BENCHMARK)
        assertTrue(t.size.toString(), t.size in 200..262); assertTrue(nifty.points.size > 700)
        assertEquals(nifty.last!!.first.toString(), t.last()); assertTrue(vizzes(long).single()["caption"].asString.contains("one point every 3 trading days"))
        assertNotNull(TermTesting.error(run(SectorBoardFeature, "", TermTesting.Fake())))
    }

    @Test fun sectorMapsItsMembers() {
        PackTesting.assertVisuals(SectorFeature, real())
        val json = run(SectorFeature, "IT", real()); sound(json)
        val p = PackTesting.panel; val last = p.days - 1; val book = PackTesting.sectorBook
        val it = Sectors.find("IT")!!
        val tiles = TermTesting.viz(json, "treemap").list("items")
        assertTrue(tiles.size >= 3); assertTrue(tiles.all { t -> t["label"].asString in book.members.getValue(it.index) })
        // size = that member's traded value on the last day; colour = its move over the month, from the same price history the gainers list uses
        val asOf = book.series.getValue(it.index).last!!.first
        tiles.forEach { t -> val s = p.of(t["label"].asString)!!
            assertEquals(p.value[s][last].toDouble(), t["value"].asDouble, 1.0)
            assertEquals(Market.changeBetween(p, s, Sectors.Period.M1.start(asOf), asOf)!! * 100, t["change"].asDouble, 0.006) }
        val up = block(json, "breadth")
        assertEquals(tiles.count { t -> t["change"].asDouble > 0 }, up["up"].asInt)
        // the line: the sector index rebased to 100 a year ago, so its last point is 100 × (1 + the 1-year change)
        val line = TermTesting.viz(json, "multiline").list("series")
        assertEquals(listOf("IT", "Nifty 50"), line.map { l -> l["name"].asString })
        val ser = book.series.getValue(it.index); val year = ser.points.filter { pt -> pt.first >= asOf.minusYears(1) }
        assertEquals(year.last().second / year.first().second * 100, line[0].getAsJsonArray("v").last().asDouble, 0.006)
        assertTrue(TermTesting.blocks(json).any { b -> b["type"].asString == "movers" })
        assertNotNull(TermTesting.error(run(SectorFeature, "IT", TermTesting.Fake())))
    }

    // ---------------------------------------------------------------- the NSE pulse cards

    @Test fun indicesRankTodayAndPlaceEachInItsRange() {
        PackTesting.assertVisuals(PulseIndicesFeature, real())
        val json = run(PulseIndicesFeature, "sectoral", real()); sound(json)
        val rows = data("allindices").filter { it["key"].asString == "SECTORAL INDICES" }
        val bars = TermTesting.viz(json, "divbars").list("items")
        // NIFTY AUTO led the sector indices on 11 Dec 2026 at +1.64%; NIFTY IT was last at −0.88%
        assertEquals(1.64, rows.first { it["index"].asString == "NIFTY AUTO" }["percentChange"].asDouble, 1e-9)
        bars.first().let { assertEquals("AUTO", it["label"].asString); assertEquals(1.64, it["value"].asDouble, 1e-9) }
        bars.last().let { assertEquals("IT", it["label"].asString); assertEquals(-0.88, it["value"].asDouble, 1e-9) }
        // where each index stands between its 52-week low and high, nearest the high first — worked out here from NSE's own three numbers
        val placed = TermTesting.viz(json, "bullet").list("items")
        assertEquals(14, placed.size); assertEquals(placed.map { it["value"].asDouble }.sortedDescending(), placed.map { it["value"].asDouble })
        val pvt = rows.first { it["index"].asString == "NIFTY PRIVATE BANK" }
        val at = (pvt["last"].asDouble - pvt["yearLow"].asDouble) / (pvt["yearHigh"].asDouble - pvt["yearLow"].asDouble) * 100
        placed.first { it["label"].asString == "PVT BANK" }.let { assertEquals(at, it["value"].asDouble, 1e-6); assertEquals("%.0f%%".format(at), it["text"].asString)
            assertEquals(if (at >= 80) "up" else if (at <= 20) "down" else "", it["status"].asString) }
        assertTrue(placed.all { it["value"].asDouble in 0.0..100.0 })
        assertNotNull(TermTesting.error(run(PulseIndicesFeature, "", PackTesting.real())))
    }

    @Test fun sectorsMapTrendAgainstTheLastMonth() {
        PackTesting.assertVisuals(PulseSectorsFeature, real())
        val json = run(PulseSectorsFeature, "", real()); sound(json)
        val map = TermTesting.viz(json, "quadrant"); val dots = map.list("points")
        // split at the NIFTY 50's own 1-year (+0.09%) and 30-day (+2.64%) changes
        assertEquals(0.09, map["xMid"].asDouble, 1e-9); assertEquals(2.64, map["yMid"].asDouble, 1e-9)
        val sect = data("allindices").filter { it["key"].asString == "SECTORAL INDICES" }
        val auto = sect.first { it["index"].asString == "NIFTY AUTO" }
        dots.first { it["label"].asString == "AUTO" }.let { assertEquals(auto["perChange365d"].asDouble, it["x"].asDouble, 1e-9); assertEquals(auto["perChange30d"].asDouble, it["y"].asDouble, 1e-9) }
        assertEquals(sect.count { it["perChange365d"].asDouble != 0.0 && it["perChange30d"].asDouble != 0.0 }, dots.size)
        assertEquals(sect.size, TermTesting.viz(json, "divbars").list("items").size)
        assertNotNull(TermTesting.error(run(PulseSectorsFeature, "", PackTesting.real())))
    }

    @Test fun moversBreadthAndStatusDrawTheirFeeds() {
        PackTesting.assertVisuals(PulseMoversFeature, real())
        val fno = run(PulseMoversFeature, "fno", real()); sound(fno)
        val topGainer = JsonParser.parseString(fx("gainers")).asJsonObject.getAsJsonObject("FOSec").list("data").maxBy { it["perChange"].asDouble }
        val bars = TermTesting.viz(fno, "divbars").list("items")
        assertEquals(topGainer["symbol"].asString, bars.first()["label"].asString); assertEquals(topGainer["perChange"].asDouble, bars.first()["value"].asDouble, 1e-9)
        assertNotNull(TermTesting.error(run(PulseMoversFeature, "fno", PackTesting.real())))

        PackTesting.assertVisuals(PulseBreadthFeature, real())
        val breadth = run(PulseBreadthFeature, "", real()); sound(breadth)
        val count = JsonParser.parseString(old("advance")).asJsonObject.getAsJsonObject("advance").getAsJsonObject("count")
        val slices = TermTesting.viz(breadth, "donut").list("items")
        assertEquals(count["Advances"].asDouble, slices.first { it["label"].asString.startsWith("Advanc") }["value"].asDouble, 1e-9)
        assertEquals(count["Declines"].asDouble, slices.first { it["label"].asString.startsWith("Declin") }["value"].asDouble, 1e-9)
        assertNotNull(TermTesting.error(run(PulseBreadthFeature, "", PackTesting.real())))

        PackTesting.assertVisuals(PulseStatusFeature, real())
        val status = run(PulseStatusFeature, "", real()); sound(status)
        assertTrue(TermTesting.viz(status, "donut").list("items").size >= 2)
        assertTrue(status, status.contains("25,921.80"))      // NIFTY 50's close in the recorded market status
        assertNotNull(TermTesting.error(run(PulseStatusFeature, "", PackTesting.real())))
    }

    @Test fun activeHighsBandsAndVolumeDrawTheirFeeds() {
        PackTesting.assertVisuals(PulseActiveFeature, real())
        val active = run(PulseActiveFeature, "", real()); sound(active)
        val byValue = JsonParser.parseString(old("active_value")).asJsonObject.list("data").maxBy { it["totalTradedValuecsv"].asDouble }
        assertTrue(active, active.contains(byValue["symbol"].asString))
        assertEquals(2, vizzes(active).size)

        PackTesting.assertVisuals(PulseHighsFeature, real())
        val highs = run(PulseHighsFeature, "", real()); sound(highs)
        val hi = JsonParser.parseString(old("52high")).asJsonObject; val lo = JsonParser.parseString(old("52low")).asJsonObject
        val slices = TermTesting.viz(highs, "donut").list("items")
        // the ring counts the distinct stocks listed in each feed (the feed repeats some)
        assertEquals(hi.list("data").map { it["symbol"].asString }.distinct().size.toDouble(), slices.first { it["label"].asString == "Highs" }["value"].asDouble, 1e-9)
        assertEquals(lo.list("data").map { it["symbol"].asString }.distinct().size.toDouble(), slices.first { it["label"].asString == "Lows" }["value"].asDouble, 1e-9)

        PackTesting.assertVisuals(PulseBandsFeature, real())
        val bands = run(PulseBandsFeature, "", real()); sound(bands)
        assertTrue(TermTesting.viz(bands, "donut").list("items").sumOf { it["value"].asDouble } > 0)

        PackTesting.assertVisuals(PulseVolumeFeature, real())
        val volume = run(PulseVolumeFeature, "", real()); sound(volume)
        assertTrue(TermTesting.viz(volume, "divbars").list("items").all { it["value"].asDouble > 1 })

        listOf(PulseActiveFeature, PulseHighsFeature, PulseBandsFeature, PulseVolumeFeature).forEach { assertNotNull(it.id, TermTesting.error(run(it, "", PackTesting.real()))) }
    }

    @Test fun heatmapSizesTilesOnlyByRealTradedValue() {
        PackTesting.assertVisuals(HeatmapFeature, real())
        val json = run(HeatmapFeature, "NIFTY BANK", real()); sound(json)
        val rows = data("heatmap_bank"); val tiles = TermTesting.viz(json, "treemap").list("items")
        assertEquals(14, rows.size); assertEquals(14, tiles.size)
        // AXISBANK on 11 Dec 2026: +3.05% on ₹1,300.38 crore traded, last 1467.5
        TermTesting.viz(json, "treemap").item("AXISBANK").let { assertEquals(13003814275.02, it["value"].asDouble, 1e-2); assertEquals(3.05, it["change"].asDouble, 1e-9); assertEquals(1467.5, it["price"].asDouble, 1e-9) }
        // a row the feed sends without a traded value gets no tile (it is not sized by a stand-in), and one without a price shows no price
        val gap = JsonObject().apply { add("data", JsonArray().apply { rows.forEachIndexed { i, r -> add(r.deepCopy().apply { if (i == 0) remove("tradedValue"); if (i == 1) remove("lastPrice") }) } }) }.toString()
        val cut = HeatmapFeature.build("NIFTY BANK", gap, emptySet()); assertNull(TermTesting.error(cut))
        val left = TermTesting.viz(cut, "treemap").list("items")
        assertEquals(13, left.size); assertTrue(left.none { it["label"].asString == rows[0]["symbol"].asString })
        left.first { it["label"].asString == rows[1]["symbol"].asString }.let { assertTrue(it["price"] == null || it["price"].isJsonNull) }
        assertFalse(cut.contains("₹0.00"))
        // the whole NIFTY 50 (34 up, 16 down on 11 Dec 2026): every stock gets a tile, and the map grows taller so 50 names stay readable
        val n50 = run(HeatmapFeature, "", real()); sound(n50); PackTesting.dump(n50, "heatmap_NIFTY_50")
        val all = data("heatmap_nifty50")
        assertEquals(50, all.size); assertEquals(50, TermTesting.viz(n50, "treemap").list("items").size)
        assertEquals("${all.count { it["pchange"].asDouble > 0 }} up · ${all.count { it["pchange"].asDouble < 0 }} down", TermTesting.card(n50).getAsJsonObject("card")["headline"].asString)
        assertEquals("34 up · 16 down", TermTesting.card(n50).getAsJsonObject("card")["headline"].asString)
        assertTrue(vizzes(n50).single()["height"].asInt > vizzes(json).single()["height"].asInt)
        assertNotNull(TermTesting.error(run(HeatmapFeature, "NIFTY BANK", PackTesting.real())))
    }

    // ---------------------------------------------------------------- a figure the feed does not send is never shown as zero

    /** A recorded reply with one field taken out of the object [at] points to — what a feed gap looks like. Nothing is added or changed. */
    private fun without(json: String, field: String, at: (JsonObject) -> List<JsonObject>): String =
        JsonParser.parseString(json).asJsonObject.also { root -> at(root).forEach { it.remove(field) } }.toString()

    @Test fun aMissingFigureIsLeftOutNotShownAsZero() {
        // breadth: no declines count → no card (it used to read as "0 down"); no unchanged count → two slices and no "unchanged" claim
        val count: (JsonObject) -> List<JsonObject> = { listOf(it.getAsJsonObject("advance").getAsJsonObject("count")) }
        assertTrue(TermTesting.error(PulseBreadthFeature.build(without(old("advance"), "Declines", count)))!!.contains("may not have traded"))
        val noFlat = PulseBreadthFeature.build(without(old("advance"), "Unchange", count)); assertNull(TermTesting.error(noFlat))
        assertEquals(listOf("Advances", "Declines"), TermTesting.viz(noFlat, "donut").list("items").map { it["label"].asString })
        assertFalse(TermTesting.card(noFlat)["summary"].asString.contains("unchanged"))

        // most active / unusual volume: a row without a price change prints no change (it used to print +0.00%), and its neutral colour is named "no data"
        val rows: (JsonObject) -> List<JsonObject> = { it.list("data") }
        val active = PulseActiveFeature.build(without(old("active_volume"), "pChange", rows), without(old("active_value"), "pChange", rows)); assertNull(TermTesting.error(active))
        vizzes(active).forEach { v -> val d = v.getAsJsonObject("data"); assertEquals("Flat / no data", d.getAsJsonArray("legend")[2].asString)
            d.list("items").forEach { assertEquals("flat", it["tone"].asString); assertFalse(it["note"].asString.contains("%")) } }
        assertFalse(TermTesting.card(active)["summary"].asString.contains("%"))
        val volume = PulseVolumeFeature.build(without(old("volume"), "pChange", rows)); assertNull(TermTesting.error(volume))
        assertEquals("Flat / no data", TermTesting.viz(volume, "divbars").getAsJsonArray("legend")[2].asString)
        TermTesting.viz(volume, "divbars").list("items").forEach { assertEquals("flat", it["tone"].asString); assertFalse(it["note"].asString.contains("price")) }
        assertFalse(TermTesting.card(volume)["summary"].asString.contains("price")); assertFalse(volume.contains("0.00%"))

        // 52-week highs: a stock without a change is still counted as a new high but is not ranked among "moved most"
        val first = JsonParser.parseString(old("52high")).asJsonObject.list("data").first()["symbol"].asString
        val highs = PulseHighsFeature.build(without(old("52high"), "pChange") { it.list("data").filter { r -> r["symbol"].asString == first } }, old("52low")); assertNull(TermTesting.error(highs))
        assertEquals(JsonParser.parseString(old("52high")).asJsonObject.list("data").map { it["symbol"].asString }.distinct().size.toDouble(), TermTesting.viz(highs, "donut").item("Highs")["value"].asDouble, 1e-9)
        assertTrue(TermTesting.viz(highs, "divbars").list("items").none { it["label"].asString == first })

        // institutional flows: a row without its buy figure is dropped rather than shown as "bought ₹0"
        assertEquals(2, Nse.fiiDii(fx("fiidii")).size)
        assertEquals(-444.45, Nse.fiiDii(fx("fiidii")).first { it.who.startsWith("FII") }.net, 1e-9)
        val flows = JsonParser.parseString(fx("fiidii")).asJsonArray.also { a -> a.map { it.asJsonObject }.first { it["category"].asString.startsWith("FII") }.remove("buyValue") }.toString()
        assertEquals(listOf("DII"), Nse.fiiDii(flows).map { it.who.take(3) })
        // index and stock rows without a change are skipped, not read as 0%
        val noChange = without(fx("allindices"), "percentChange") { it.list("data").filter { r -> r["index"].asString == "NIFTY IT" } }
        assertTrue(Nse.indices(noChange).none { it.name == "NIFTY IT" }); assertEquals(Nse.indices(fx("allindices")).size - 1, Nse.indices(noChange).size)
        val gainers = JsonParser.parseString(fx("gainers")).asJsonObject
        val top = gainers.getAsJsonObject("NIFTY").list("data").first()["symbol"].asString
        gainers.getAsJsonObject("NIFTY").list("data").first().apply { remove("perChange"); remove("net_price") }
        assertTrue(Nse.variations(gainers.toString()).none { it.symbol == top })
    }
}

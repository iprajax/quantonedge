package com.quantonedge.app.term.packs

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.packs.FundsLabAmfi
import com.quantonedge.app.ai.term.packs.FundsLabAmfiCards.AmcMap
import com.quantonedge.app.ai.term.packs.FundsLabAmfiCards.MfCat
import com.quantonedge.app.ai.term.packs.FundsLabAmfiCards.MfRank
import com.quantonedge.app.ai.term.packs.FundsLabAmfiCards.MfRisk
import com.quantonedge.app.ai.term.packs.FundsLabEtfCards.EtfMap
import com.quantonedge.app.ai.term.packs.FundsLabEtfCards.EtfPremium
import com.quantonedge.app.ai.term.packs.FundsLabEtfCards.EtfTrack
import com.quantonedge.app.ai.term.packs.FundsLabEtfCards.SgbMap
import com.quantonedge.app.ai.term.packs.FundsLabMath
import com.quantonedge.app.ai.term.packs.FundsLabNavCards.MfDd
import com.quantonedge.app.ai.term.packs.FundsLabNavCards.MfRoll
import com.quantonedge.app.ai.term.packs.FundsLabNavCards.MfSipx
import com.quantonedge.app.ai.term.packs.FundsLabNavCards.MfVs
import com.quantonedge.app.ai.term.packs.FundsLabPack
import com.quantonedge.app.term.PackTesting
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import kotlin.math.pow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FundsLabPackTest {
    private fun fx(name: String) = PackTesting.fixture("fundslab", name)

    private val pages by lazy {
        linkedMapOf(
            "spages/NAVAll.txt" to fx("navall.txt"),
            "frmdt=11-Dec-2025" to fx("navhist_2025.txt"),
            "frmdt=11-Dec-2023" to fx("navhist_2023.txt"),
            "mf/search?q=parag" to fx("search_parag.json"),
            "mf/search?q=hdfc" to fx("search_hdfc.json"),
            "mf/122639?" to fx("nav_122639.json"),
            "mf/118955?" to fx("nav_118955.json"),
            "mf/151379?" to fx("nav_151379.json"),
            "mf/149763?" to fx("nav_149763.json"),
            "mf/152135?" to fx("nav_152135.json"),
            "mf/151895?" to fx("nav_151895.json"),
            "mf/129046?" to fx("nav_129046.json"),
            "mf/140084?" to fx("nav_140084.json"),
            "eq_etfseclist.csv" to fx("etflist.csv"),
        )
    }
    private val nse by lazy { mapOf("etf" to fx("etf.json"), "sovereign-gold-bonds" to fx("sgb.json")) }
    private val charts by lazy { mapOf("NIFTYBEES.NS" to fx("chart_niftybees.json"), "GC=F" to fx("chart_gold.json"), "USDINR=X" to fx("chart_usdinr.json")) }
    private val fetch by lazy { PackTesting.real(nse = nse, charts = charts, pages = pages) }

    private fun card(f: Feature, arg: String): JsonObject = JsonParser.parseString(runBlocking { f.run(arg, fetch) }).asJsonObject
    private fun blocks(c: JsonObject) = c.getAsJsonObject("card").getAsJsonArray("blocks").map { it.asJsonObject }
    private fun viz(c: JsonObject, type: String) = blocks(c).first { it.get("viz")?.asString == type }.getAsJsonObject("data")

    private fun rows(c: JsonObject, i: Int = 0) = blocks(c).filter { it.get("type").asString == "table" }[i].getAsJsonArray("rows").map { r -> r.asJsonObject.getAsJsonArray("cells").map { it.asString } }
    private fun item(c: JsonObject, type: String, label: String, i: Int = 0) = blocks(c).filter { it.get("viz")?.asString == type }[i].getAsJsonObject("data").getAsJsonArray("items")
        .map { it.asJsonObject }.first { it.get("label").asString == label }.get("value").asDouble
    private fun points(c: JsonObject, name: String) = viz(c, "balance").getAsJsonArray("series").map { it.asJsonObject }.first { it.get("name").asString.startsWith(name) }
        .getAsJsonArray("points").map { it.asJsonArray.let { p -> p[0].asString to p[1].asDouble } }
    private fun navs(name: String): List<Pair<LocalDate, Double>> = JsonParser.parseString(fx(name)).asJsonObject.getAsJsonArray("data")
        .map { it.asJsonObject.let { o -> LocalDate.parse(o.get("date").asString, DateTimeFormatter.ofPattern("dd-MM-yyyy")) to o.get("nav").asString.toDouble() } }.sortedBy { it.first }
    private fun board(name: String, symbol: String) = JsonParser.parseString(fx(name)).asJsonObject.getAsJsonArray("data").map { it.asJsonObject }.first { it.get("symbol").asString == symbol }
    private fun amfi(name: String) = fx(name).lines().map { it.trim().split(';') }.filter { it.size >= 8 && it[0].all(Char::isDigit) && it[0].isNotEmpty() }

    @Test fun amfi_cards_count_and_rank_what_the_file_holds() {
        var amc = ""; val live = mutableSetOf<Pair<String, String>>()
        val day = DateTimeFormatter.ofPattern("dd-MMM-yyyy", java.util.Locale.ENGLISH)
        fx("navall.txt").lines().map { it.trim() }.filter { it.isNotEmpty() }.forEach { l ->
            if (';' !in l) { if ("Scheme" !in l) amc = l; return@forEach }
            val p = l.split(';'); val d = runCatching { LocalDate.parse(p[7], day) }.getOrNull() ?: return@forEach
            if ((p[6].toDoubleOrNull() ?: 0.0) > 0 && !d.isBefore(LocalDate.of(2026, 11, 11))) live += amc to p[3]
        }
        val cat = card(MfCat, ""); val houses = card(AmcMap, "")
        assertEquals(live.size, cat.get("schemes").asInt); assertEquals(live.map { it.first }.toSet().size, cat.get("amcs").asInt)
        assertEquals(live.size, houses.get("schemes").asInt)
        assertEquals(live.count { it.first == "ICICI Prudential Mutual Fund" }.toString(), rows(houses).first { it[0] == "ICICI Prudential" }[1])

        val now = amfi("navall.txt").first { it[3] == "ITI Flexi Cap Fund" && it[4] == "Direct Plan" && it[5].startsWith("Growth") }
        val then = amfi("navhist_2025.txt").first { it[0] == now[0] }
        val rank = card(MfRank, "flexi cap")
        assertEquals((now[6].toDouble() / then[6].toDouble() - 1) * 100, item(rank, "rankbars", "ITI"), 0.05)
        assertEquals("ITI", rows(rank)[0][1])
        assertEquals(pct(rank.get("median").asDouble), rows(cat).first { it[0] == "Flexi cap" }[3])
    }

    private fun pct(v: Double) = (if (v >= 0) "+" else "−") + String.format(java.util.Locale.ENGLISH, "%.1f", kotlin.math.abs(v)) + "%"

    @Test fun nav_cards_match_the_nav_history() {
        val pp = navs("nav_122639.json")
        var peak = 0.0; var deepest = 0.0
        pp.forEach { (_, v) -> peak = maxOf(peak, v); deepest = minOf(deepest, (v / peak - 1) * 100) }
        assertEquals(deepest, card(MfDd, "parag flexi").get("max_drawdown").asDouble, 0.05)

        val yearAgo = pp.last { !it.first.isAfter(pp.last().first.minusYears(1)) }.second
        val roll = card(MfRoll, "parag flexi")
        val series = blocks(roll).first { it.get("viz")?.asString == "rolling" }.getAsJsonObject("data").getAsJsonArray("series")[0].asJsonObject.getAsJsonArray("v")
        assertEquals((pp.last().second / yearAgo - 1) * 100, series.last().asDouble, 0.05)

        val end25 = pp.last { it.first.year == 2025 }.second
        val vs = rows(card(MfVs, "parag flexi vs hdfc flexi cap")).first { it[0] == "2026" }
        assertEquals(pct((pp.last().second / end25 - 1) * 100), vs[1])

        val hd = navs("nav_118955.json").let { n -> n.filter { !it.first.isBefore(n.last().first.minusYears(3)) } }
        val years = ChronoUnit.DAYS.between(hd.first().first, hd.last().first) / 365.25
        val risk = rows(card(MfRisk, "flexi cap")).first { it[0] == "HDFC" }
        assertEquals(pct(((hd.last().second / hd.first().second).pow(1 / years) - 1) * 100), risk[1])

        val sip = card(MfSipx, "parag flexi")
        val lump = points(sip, "Lump sum"); val start = pp.last { !it.first.isAfter(LocalDate.parse(lump.first().first)) }.second
        assertEquals(360000.0, points(sip, "Put in").last().second, 1.0)
        assertEquals(360000.0 * pp.last().second / start, lump.last().second, 2.0)
    }

    @Test fun exchange_cards_match_the_nse_board() {
        val nb = board("etf.json", "NIFTYBEES")
        val gap = (nb.get("prevClose").asString.toDouble() / nb.get("nav").asString.toDouble() - 1) * 100
        assertEquals(gap, item(card(EtfPremium, "nifty 50"), "rankbars", "NIFTYBEES"), 0.005)

        val traded = JsonParser.parseString(fx("etf.json")).asJsonObject.getAsJsonArray("data").sumOf { it.asJsonObject.get("trdVal").asString.toDoubleOrNull() ?: 0.0 }
        assertEquals(traded, card(EtfMap, "").get("traded").asDouble, 1.0)

        val track = card(EtfTrack, "NIFTYBEES")
        assertEquals(navs("nav_140084.json").last().second, points(track, "NAV").last().second, 0.0001)

        val sgb = board("sgb.json", "SGBFEB32IV")
        assertEquals(2.5 * sgb.get("issue_price").asString.toDouble() / sgb.get("ltP").asString.toDouble(), item(card(SgbMap, ""), "rankbars", "FEB32IV"), 0.005)
    }

    @Test fun pack_ids_are_the_reserved_ones() {
        assertEquals(setOf("mfcat", "mfrank", "mfroll", "mfdd", "mfvs", "mfsipx", "amcmap", "mfrisk", "etfmap", "etfpremium", "etftrack", "sgbmap"), FundsLabPack.features.map { it.id }.toSet())
    }

    @Test fun every_feature_draws_what_it_declares() { FundsLabPack.features.forEach { PackTesting.assertVisuals(it, fetch) } }

    @Test fun no_data_gives_an_error_not_a_crash() = runBlocking {
        val empty = PackTesting.real()
        FundsLabPack.features.forEach { f -> f.visuals.map { it.arg }.distinct().forEach { arg ->
            val out = f.run(arg, empty)
            assertTrue("/${f.id} $arg should be an error without data: ${out.take(200)}", JsonParser.parseString(out).asJsonObject.has("error"))
        } }
    }

    @Test fun amfi_file_is_read_by_header_with_categories() {
        val book = FundsLabAmfi.book(fx("navall.txt"))!!
        assertEquals(LocalDate.of(2026, 12, 11), book.asOf)
        val nb = book.rows.first { "INF204KB14I2" in it.isins }
        assertEquals(140084, nb.code); assertEquals(295.8514, nb.nav, 1e-9); assertEquals("Nippon India Mutual Fund", nb.amc)
        val pp = book.rows.first { it.name == "Parag Parikh Flexi Cap Fund" && it.direct && it.growth }
        assertEquals("Equity" to "Flexi cap", pp.type to pp.category)
        assertEquals("Equity" to "Flexi cap", FundsLabAmfi.classify("Open Ended Schemes ( Equity Schemes - Flexi Cap Fund )"))
        assertEquals("Debt" to "Short duration", FundsLabAmfi.classify("Open Ended Schemes(Income/Debt Oriented Schemes - Short Term Fund)"))
        assertEquals("ETFs" to "Gold ETFs", FundsLabAmfi.classify("Open Ended Schemes(Other Scheme - Gold ETF)"))
        assertEquals("Flexi cap", FundsLabAmfi.category(book, "flexi cap"))
        assertEquals("ELSS", FundsLabAmfi.category(book, "tax saver"))
    }

    @Test fun sgb_maturity_is_read_from_the_symbol() {
        assertEquals(YearMonth.of(2032, 2), SgbMap.maturity("SGBFEB32IV"))
        assertEquals(YearMonth.of(2028, 11), SgbMap.maturity("SGBN28VIII"))
        assertEquals(YearMonth.of(2029, 6), SgbMap.maturity("SGBJU29III"))
        assertEquals(YearMonth.of(2031, 12), SgbMap.maturity("SGBDE31III"))
    }

    @Test fun drawdown_episodes_end_at_a_new_high() {
        val d = (0 until 6).map { LocalDate.of(2026, 1, 1).plusDays(it.toLong()) }
        val e = FundsLabMath.episodes(d, listOf(100.0, 90.0, 80.0, 100.0, 95.0, 96.0), -3.0)
        assertEquals(2, e.size); assertEquals(-20.0, e[0].depth, 1e-9); assertEquals(d[3], e[0].recovered); assertEquals(null, e[1].recovered)
    }
}

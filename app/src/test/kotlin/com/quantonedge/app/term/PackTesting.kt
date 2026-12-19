package com.quantonedge.app.term

import com.quantonedge.app.Stock
import com.quantonedge.app.ai.data.MarketPack
import com.quantonedge.app.ai.data.News
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.PanelFile
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Spark
import com.quantonedge.app.ai.term.VisualCheck
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** Helpers for data-pack and upgrade tests: recorded real responses, and the "does it really draw it" contract. */
object PackTesting {
    /** A recorded real response: src/test/resources/packs/<unit>/<name> (captured with scripts/kp/fixture.sh). */
    fun fixture(unit: String, name: String): String = File("src/test/resources/packs/$unit/$name").readText()

    /**
     * Runs [f] once per example argument it declares and fails, with the reason, if any declared visual is not in the
     * card with data. Each card is also written to build/kp-cards/<name>.json so scripts/kp/viz-shot.py can draw it.
     */
    fun assertVisuals(f: Feature, fetch: Fetch) = runBlocking {
        assertTrue("/${f.id} declares no visuals", f.visuals.isNotEmpty())
        for ((arg, group) in f.visuals.groupBy { it.arg }) {
            val json = f.run(arg, fetch)
            dump(json, f.id + if (arg.isBlank()) "" else "_" + arg.replace(Regex("[^A-Za-z0-9]+"), "_"))
            for (v in group) assertNull("/${f.id} $arg does not really draw ${v.renderer} (${v.name})", VisualCheck.missing(json, v.renderer))
        }
    }

    // ---- real market history, cut from the app's own on-phone store (see src/test/resources/packs/shared/README.txt) ----
    private const val SHARED = "src/test/resources/packs/shared"
    /** The day after the last session in the shared fixtures. */
    val TODAY: LocalDate = LocalDate.of(2026, 12, 12)

    /** 740 real trading days (2023-12-11 → 2026-12-11) × 97 liquid NSE stocks: adjusted close, daily return, traded value, volume. */
    val panel: Panel by lazy { PanelFile.read(File("$SHARED/panel_real.bin"))!! }
    /** NSE symbol → company name. */
    val names: Map<String, String> by lazy { File("$SHARED/names.csv").readLines().drop(1).filter { it.contains(',') }.associate { it.substringBefore(',') to it.substringAfter(',') } }
    /** Real NSE index history (close, P/E, P/B, yield): full daily history for 41 indices, the last two sessions for all 169. */
    val indexHistory: Map<String, List<Sectors.IndexDay>> by lazy {
        val out = LinkedHashMap<String, MutableList<Sectors.IndexDay>>()
        File("$SHARED/index_history.csv").readLines().drop(1).forEach { line ->
            val c = line.split(','); if (c.size < 6) return@forEach
            out.getOrPut(c[0]) { mutableListOf() } += Sectors.IndexDay(LocalDate.parse(c[1], DateTimeFormatter.BASIC_ISO_DATE), c[2].toDouble(), c[3].toDoubleOrNull(), c[4].toDoubleOrNull(), c[5].toDoubleOrNull())
        }
        out
    }
    /** What Fetch.sectors() returns on the phone: sector index series, latest valuations and official members. */
    val sectorBook: MarketPack.SectorBook by lazy {
        val want = Sectors.ALL.map { it.index } + Sectors.BENCHMARK
        val hist = indexHistory.filterKeys { it in want }
        val members = File("$SHARED/members.csv").readLines().drop(1).filter { it.contains(',') }.groupBy({ it.substringBefore(',') }, { it.substringAfter(',') })
        MarketPack.SectorBook(hist.mapValues { e -> Sectors.Series(e.value.map { it.date to it.close }) }, hist.mapValues { e -> e.value.last().let { Triple(it.pe, it.pb, it.dy) } }, members)
    }
    /** A scripted [Fetch] already loaded with the real local history above; script the network parts with recorded fixtures. */
    fun real(nse: Map<String, String> = emptyMap(), charts: Map<String, String> = emptyMap(), pages: Map<String, String> = emptyMap(),
             holdings: List<Stock.Holding> = emptyList(), news: List<News.Item> = emptyList(), sparks: Map<String, Spark> = emptyMap(),
             watched: List<String> = emptyList(), today: LocalDate = TODAY, market: com.quantonedge.app.ai.data.Panel? = panel) =
        TermTesting.Fake(nse = nse, charts = charts, pages = pages, holdings = holdings, today = today, panel = market, names = names, book = sectorBook,
            news = news, sparks = sparks, webOn = true, watched = watched, indices = indexHistory)

    fun dump(json: String, name: String) { File("build/kp-cards").apply { mkdirs() }.resolve("$name.json").writeText(json) }
}

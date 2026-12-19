package com.quantonedge.app.term

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.term.Fetch
import java.io.File
import java.time.LocalDate

/** Shared helpers for terminal feature tests: fixtures from src/test/resources/term and a scripted [Fetch]. */
object TermTesting {
    fun fixture(name: String): String = File("src/test/resources/term/$name").readText()

    /** A market panel (the phone's NSE history) made from real daily-price replies, keyed by symbol. */
    fun panelFrom(charts: Map<String, String>): com.quantonedge.app.ai.data.Panel {
        val series = charts.mapValues { com.quantonedge.app.ai.term.Series.parse(it.value)!! }
        val dates = series.values.flatMap { it.dates }.toSortedSet().toList(); val syms = series.keys.toList()
        val adj = Array(syms.size) { s -> val m = series.getValue(syms[s]).let { x -> x.dates.zip(x.close).toMap() }; FloatArray(dates.size) { d -> m[dates[d]]?.toFloat() ?: Float.NaN } }
        val ret = Array(syms.size) { s -> FloatArray(dates.size) { d -> if (d == 0) Float.NaN else adj[s][d] / adj[s][d - 1] - 1 } }
        return com.quantonedge.app.ai.data.Panel(dates, syms, adj, ret, Array(syms.size) { FloatArray(dates.size) { Float.NaN } }, Array(syms.size) { FloatArray(dates.size) { Float.NaN } })
    }
    fun card(json: String): JsonObject = JsonParser.parseString(json).asJsonObject
    fun blocks(json: String) = card(json).getAsJsonObject("card").getAsJsonArray("blocks").map { it.asJsonObject }
    fun viz(json: String, type: String): JsonObject = blocks(json).first { it["type"].asString == "viz" && it["viz"].asString == type }.getAsJsonObject("data")
    fun error(json: String): String? = card(json)["error"]?.asString

    /** A [Fetch] that answers from maps; anything not scripted returns "" (as a dead network would). */
    class Fake(
        private val nse: Map<String, String> = emptyMap(), private val charts: Map<String, String> = emptyMap(), private val pages: Map<String, String> = emptyMap(),
        override val holdings: List<Stock.Holding> = emptyList(), override val today: LocalDate = LocalDate.of(2026, 11, 17),
        private val panel: com.quantonedge.app.ai.data.Panel? = null, override val profile: List<String> = emptyList(),
        override val knowledge: com.quantonedge.app.ai.term.Knowledge? = null,
        private val names: Map<String, String> = emptyMap(), private val book: com.quantonedge.app.ai.data.MarketPack.SectorBook? = null,
        private val news: List<com.quantonedge.app.ai.data.News.Item> = emptyList(), private val sparks: Map<String, com.quantonedge.app.ai.term.Spark> = emptyMap(),
        override val webOn: Boolean = false, override val watched: List<String> = emptyList(),
        private val indices: Map<String, List<com.quantonedge.app.ai.data.Sectors.IndexDay>> = emptyMap(),
    ) : Fetch {
        override suspend fun indexHistory(names: Collection<String>) = if (names.isEmpty()) indices else indices.filterKeys { it in names }
        override suspend fun market(days: Int) = panel
        override suspend fun names() = names
        override suspend fun sectors() = book
        override suspend fun newsItems(query: String): List<com.quantonedge.app.ai.data.News.Item> { asked += "news:$query"; return news }
        override suspend fun spark(symbols: List<String>, range: String, interval: String): Map<String, com.quantonedge.app.ai.term.Spark> { asked += "spark:${symbols.joinToString(",")}"; return sparks.filterKeys { it in symbols } }
        val asked = mutableListOf<String>()
        override suspend fun nse(path: String): String { asked += "nse:$path"; return nse.entries.firstOrNull { path.startsWith(it.key) }?.value.orEmpty() }
        override suspend fun chart(symbol: String, range: String, interval: String): String { asked += "chart:$symbol:$range:$interval"; return charts[symbol].orEmpty() }
        override suspend fun get(url: String): String { asked += "get:$url"; return pages.entries.firstOrNull { url.contains(it.key) }?.value.orEmpty() }
        override suspend fun search(query: String): List<WebData.Result> { asked += "search:$query"; return emptyList() }
        override suspend fun symbol(query: String): String? = query.trim().removePrefix("@").uppercase().takeIf { it.isNotBlank() && !it.contains(' ') }
    }
}

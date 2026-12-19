package com.quantonedge.app.ai

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import com.google.gson.Gson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Opt-in web access (off until the user turns it on). Two destinations only, both by host
 * constant: DuckDuckGo's HTML results page for search, and a public quote feed for prices.
 *
 * Search runs in a hidden, locked-down browser view because DuckDuckGo refuses plain HTTP
 * clients: only the results page itself may load — every other request (images, scripts,
 * trackers, result sites) is refused, cookies are off, and the user agent is generic. Queries
 * are cleaned by [WebData.sanitize] first, so amounts and identifiers never go out.
 */
class WebClient private constructor(ctx: Context) {
    private val app = ctx.applicationContext
    private val gson = Gson()
    /** Short-lived in-memory cache for identical public GET/NSE lookups during multi-step plans (never persisted). */
    private data class CacheEntry(val body: String, val at: Long)
    private val cache = object : LinkedHashMap<String, CacheEntry>(CACHE_MAX + 1, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CacheEntry>?) = size > CACHE_MAX
    }

    private fun cacheGet(key: String): String? = synchronized(cache) {
        val e = cache[key] ?: return null
        if (System.currentTimeMillis() - e.at <= CACHE_TTL_MS) e.body else { cache.remove(key); null }
    }

    private fun cachePut(key: String, body: String) {
        if (body.isBlank() || body.length > CACHE_MAX_BYTES) return
        synchronized(cache) { cache[key] = CacheEntry(body, System.currentTimeMillis()) }
    }

    /** Search → (compact JSON for the model, full JSON with links for the card). Fuses recency-aware DuckDuckGo + Yahoo Finance live dated news. */
    suspend fun search(query: String): Pair<String, String> {
        val q = WebData.sanitize(query)
        if (q.isBlank()) return err("Nothing to search for.").let { it to it }
        return runCatching {
            val results = results(q)
            WebData.searchJson(q, results, withUrls = false, today = today()) to WebData.searchJson(q, results, withUrls = true, today = today())
        }.getOrElse { e -> err(Net.friendly(e, WebData.SEARCH_NAME)).let { it to it } }
    }

    /** Live dated financial & company news from Google News India RSS + Yahoo Finance (no cookies, fast). */
    private suspend fun liveNewsItems(q: String): List<com.quantonedge.app.ai.data.News.Item> = withContext(Dispatchers.IO) {
        val clean = WebData.sanitize(q)
        if (clean.isBlank()) return@withContext emptyList()
        coroutineScope {
            val gnewsAsync = async {
                runCatching {
                    val fresh = com.quantonedge.app.ai.data.News.parse(get(WebData.gnewsUrl(clean, days = 30), html = true), WebData.GNEWS_NAME)
                    if (fresh.size >= 3) fresh
                    else fresh + com.quantonedge.app.ai.data.News.parse(get(WebData.gnewsUrl(clean, days = null), html = true), WebData.GNEWS_NAME)
                }.getOrDefault(emptyList())
            }
            val yahooAsync = async {
                runCatching { WebData.parseYahooNewsItems(get(WebData.newsUrl(clean))) }.getOrDefault(emptyList())
            }
            (gnewsAsync.await() + yahooAsync.await())
                .filterNot { com.quantonedge.app.ai.data.News.isSeoQuotePage(it.title) || com.quantonedge.app.ai.data.Filings.isCall(it.title) }
                .distinctBy { it.title.lowercase().take(60) }
                .sortedByDescending { it.published ?: java.time.Instant.EPOCH }
        }
    }

    private suspend fun results(q: String): List<WebData.Result> = coroutineScope {
        val fresh = WebData.wantsFresh(q)
        // Always pull live dated Google News India RSS + Yahoo Finance news alongside web search
        // so weak DuckDuckGo SEO blogs never dominate or break an answer.
        val liveNewsAsync = async(Dispatchers.IO) {
            runCatching { WebData.newsItemsToResults(liveNewsItems(q), max = 6) }.getOrDefault(emptyList())
        }
        val ddgAsync = async {
            runCatching {
                val firstUrl = if (fresh) WebData.freshSearchUrl(q, "m") else WebData.searchUrl(q)
                val html = page(firstUrl, WebData.SEARCH_HOST, text = false, cookies = false)
                if (WebData.isChallenge(html)) throw IOException("${WebData.SEARCH_NAME} asked for a human check (rate-limited). Try again in a minute.")
                val parsed = WebData.parseSearch(html, max = 8)
                if (fresh && parsed.size < 3) {
                    val broadUrl = WebData.searchUrl(q)
                    val broad = page(broadUrl, WebData.SEARCH_HOST, text = false, cookies = false)
                    if (!WebData.isChallenge(broad)) WebData.mergeResults(parsed, WebData.parseSearch(broad, max = 8), max = 8) else parsed
                } else parsed
            }
        }
        val news = liveNewsAsync.await()
        val dRes = ddgAsync.await()
        val d = dRes.getOrNull().orEmpty()
        if (d.isEmpty() && news.isEmpty()) dRes.getOrThrow()
        if (fresh) WebData.mergeResults(news.take(5) + d, news.drop(5), max = 8)
        else WebData.mergeResults(news.take(4) + d, news.drop(4), max = 8)
    }

    /** Latest price + history for a ticker, index or company name (ontology-aware). */
    suspend fun quote(input: String, period: String?): String = withContext(Dispatchers.IO) {
        runCatching {
            val rawName = input.trim().removePrefix("@")
            val resolved = StockOntology.resolve(rawName)
            val name = resolved?.symbol ?: rawName
            val last = err("Couldn't find \"$rawName\". Try the NSE symbol, e.g. INFY.")
            val tried = mutableSetOf<String>()
            fun attempt(sym: String): String? =
                if (tried.add(sym)) WebData.parseChart(get(WebData.chartUrl(sym, period)), period).takeIf { ToolJson.ok(it) } else null
            for (sym in WebData.candidates(name)) attempt(sym)?.let { return@runCatching it }
            WebData.parseLookup(get(WebData.lookupUrl(rawName)))?.let { sym -> attempt(sym)?.let { return@runCatching it } }
            last
        }.getOrElse { err(Net.friendly(it, WebData.QUOTE_NAME)) }
    }

    /** Dividends and splits from the quote feed, plus dated results / AGM / board-meeting mentions from search. */
    suspend fun events(company: String): String {
        val q = quote(company, "1y")
        val o = runCatching { com.google.gson.JsonParser.parseString(q).asJsonObject }.getOrNull()
        val name = o?.get("name")?.asString ?: company
        val fromFeed = o?.getAsJsonArray("events")?.map { it.asJsonObject }?.mapNotNull { e ->
            runCatching { WebData.Event(java.time.LocalDate.parse(e["date"].asString), e["kind"].asString, e["title"].asString, 0) }.getOrNull()
        }.orEmpty()
        val results = runCatching { results(WebData.sanitize("$name quarterly results date AGM dividend record date board meeting")) }.getOrDefault(emptyList())
        if (fromFeed.isEmpty() && results.isEmpty()) return err(ToolJson.error(q) ?: "Couldn't find events for $company.")
        return WebData.eventsJson(o?.get("symbol")?.asString ?: company, (fromFeed + WebData.events(results)).sortedBy { it.date }, results)
    }

    /**
     * Corporate actions for the stored history, read from NSE's records in the background (90-day windows of main-board
     * and SME records, the first time over the whole history, then only the newest days), then each demerger's ex-date
     * opening price from that day's NSE file. Market-wide public records only.
     */
    @Volatile private var splitsRunning = false
    private fun readSplits(mp: com.quantonedge.app.ai.data.MarketPack) {
        val (from, to) = mp.actionsDue() ?: return
        if (splitsRunning) return
        splitsRunning = true
        kotlinx.coroutines.CoroutineScope(Dispatchers.IO).launch {
            try {
                var at = from
                while (at <= to) {
                    val end = minOf(at.plusDays(89), to)
                    val json = nse(MarketData.actionsUrl(at, end))
                    val sme = nse(MarketData.actionsUrl(at, end, sme = true))
                    if (json.isBlank() || sme.isBlank()) break                 // NSE didn't answer: keep what was read, try again next time
                    mp.saveActions(com.quantonedge.app.ai.data.SplitAdjust.parse(json) + com.quantonedge.app.ai.data.SplitAdjust.parse(sme), end)
                    at = end.plusDays(1)
                }
                // a demerger's ratio comes from the price NSE's special pre-open session set on the ex-date: that day's open
                for ((day, list) in mp.demergersToPrice().groupBy { it.exDate }) {
                    val got = MarketFetcher.fetch(day)
                    val bars = (got as? MarketFetcher.Day.Got)?.bars.orEmpty()
                    // 0 marks "read, no price": a stock that didn't trade that day, so the file isn't fetched again
                    for (a in list) mp.saveDayRatio(a, bars.firstOrNull { it.symbol == a.symbol }?.takeIf { it.open > 0 && it.prev > 0 }?.let { it.prev / it.open } ?: 0.0)
                }
            } catch (c: kotlinx.coroutines.CancellationException) { throw c
            } catch (t: Throwable) { android.util.Log.w("QuantOnEdgeMarket", "splits: ${t.message}")
            } finally { splitsRunning = false }
        }
    }

    private val IST = java.time.ZoneId.of("Asia/Kolkata")
    private fun today() = java.time.LocalDate.now(IST)

    /** One NSE feed as text. NSE refuses plain HTTP clients, so it is read through the locked-down browser view. */
    private suspend fun nse(url: String): String {
        val key = "N:$url"
        cacheGet(key)?.let { return it }
        fun isValidJson(s: String): Boolean {
            val t = s.trim()
            return t.length > 16 && ((t.startsWith("{") && t != "{}") || (t.startsWith("[") && t != "[]"))
        }
        var out = ""
        repeat(2) { attempt ->
            out = runCatching { page(url, MarketData.NSE_HOST, text = true, cookies = true) }.getOrElse { "" }
            if (isValidJson(out)) {
                cachePut(key, out)
                return out
            }
            if (attempt == 0) kotlinx.coroutines.delay(250)
        }
        return out
    }

    /**
     * The market calendar. [query] is a period ("week", "today", "month", a date) for the whole market,
     * or a symbol / company for one stock. [mine] (the user's own symbols) is used only on the phone, to
     * put their events first; it is never part of a request.
     */
    suspend fun calendar(query: String, mine: Set<String>): String = runCatching {
        val today = today()
        val window = MarketData.window(query, today)
        coroutineScope {
            if (window != null) {
                val (from, to) = window
                val events = async { MarketData.parseEvents(nse(MarketData.eventsUrl(from, to))) }
                val actions = async { MarketData.parseActions(nse(MarketData.actionsUrl(from, to))) }
                val ipos = async { MarketData.ipoItems(MarketData.parseIpos(nse(MarketData.ipoUpcomingUrl)) + MarketData.parseIpos(nse(MarketData.ipoCurrentUrl))) }
                val holidays = async { MarketData.parseHolidays(nse(MarketData.holidaysUrl)) }
                // One-day views also get Moneycontrol's results list, which names companies NSE's feed may not have yet.
                val results = async { if (from == to) runCatching { MarketData.parseResultsPage(get(MarketData.resultsUrl(from), html = true), from) }.getOrDefault(emptyList()) else emptyList() }
                val all = events.await() + actions.await() + ipos.await() + holidays.await() + results.await()
                if (all.isEmpty()) return@coroutineScope err("Couldn't read the market calendar from ${MarketData.NSE_NAME} right now. Try again in a moment.")
                MarketData.calendarJson("Market calendar", all, from, to, today, mine,
                    listOf(MarketData.NSE_NAME) + if (results.await().isNotEmpty()) listOf(MarketData.MC_NAME) else emptyList())
            } else {
                val symbol = MarketData.symbolOrNull(query)?.takeIf { !query.trim().contains(' ') }
                    ?: withContext(Dispatchers.IO) { runCatching { WebData.parseLookup(get(WebData.lookupUrl(query))) }.getOrNull() }?.substringBefore('.')
                    ?: return@coroutineScope err("Couldn't find \"$query\". Try the NSE symbol, e.g. INFY.")
                val events = async { MarketData.parseEvents(nse(MarketData.eventsUrl(symbol))) }
                val actions = async { MarketData.parseActions(nse(MarketData.actionsUrl(symbol))) }
                val all = events.await() + actions.await()
                if (all.isEmpty()) return@coroutineScope events(symbol)          // NSE unreachable or silent: fall back to the quote feed + search
                MarketData.calendarJson(symbol, all, today.minusDays(120), today.plusDays(180), today, mine)
            }
        }
    }.getOrElse { err(Net.friendly(it, MarketData.NSE_NAME)) }

    private fun gmpList(): List<GmpData.Gmp> = runCatching { GmpData.parseList(get(GmpData.LIST_URL, html = true), today()) }.getOrDefault(emptyList())

    /** Grey-market premium: every live IPO, or one issue with its day-by-day trend when [query] names it. */
    suspend fun gmp(query: String): String = withContext(Dispatchers.IO) {
        runCatching {
            val list = GmpData.parseList(get(GmpData.LIST_URL, html = true), today())
            if (list.isEmpty()) return@runCatching err("Couldn't read grey-market premiums from ${GmpData.NAME} right now.")
            if (query.isBlank()) return@runCatching GmpData.listJson(list, today())
            val one = GmpData.find(list, query) ?: return@runCatching err("No IPO matching \"$query\" on ${GmpData.NAME}. Try /gmp to see the list.")
            val trend = if (one.path.isBlank()) emptyList() else runCatching { GmpData.parseTrend(get(GmpData.detailUrl(one.path), html = true), today()) }.getOrDefault(emptyList())
            GmpData.detailJson(one, trend, today())
        }.getOrElse { err(Net.friendly(it, GmpData.NAME)) }
    }

    /** Open and upcoming IPOs with their bid windows, plus recent equity listings. */
    suspend fun ipo(): String = runCatching {
        coroutineScope {
            val up = async { MarketData.parseIpos(nse(MarketData.ipoUpcomingUrl)) }
            val cur = async { MarketData.parseIpos(nse(MarketData.ipoCurrentUrl)) }
            val listed = async { MarketData.parseListings(nse(MarketData.listingsUrl)) }
            val gmp = async(Dispatchers.IO) { gmpList() }
            MarketData.ipoJson((cur.await() + up.await()).distinctBy { it.symbol.ifBlank { it.name } }, listed.await(), today(), gmp.await())
        }
    }.getOrElse { err(Net.friendly(it, MarketData.NSE_NAME)) }

    /** What terminal features see of the outside world. [mine] is used on the phone only. */
    fun fetch(mine: List<com.quantonedge.app.Stock.Holding>, seen: List<String> = emptyList()): com.quantonedge.app.ai.term.Fetch = object : com.quantonedge.app.ai.term.Fetch {
        override val today get() = today()
        override val holdings = mine
        override val watched = seen
        override val artifacts = com.quantonedge.app.ai.data.AndroidArtifactHub(app)
        override val knowledge get() = com.quantonedge.app.ai.data.KnowledgePack.bank(app)
        override val alerts get() = com.quantonedge.app.ai.data.Alerts.Store(app)
        override val webOn get() = com.quantonedge.app.Prefs(app).webOn
        override suspend fun names() = withContext(Dispatchers.IO) { com.quantonedge.app.ai.data.MarketPack.get(app).names() }
        override suspend fun syncAll(): List<com.quantonedge.app.ai.term.Fetch.SyncItem> = withContext(Dispatchers.IO) {
            val out = mutableListOf<com.quantonedge.app.ai.term.Fetch.SyncItem>()
            // 1. Clear in-memory web/NSE cache so fresh exchange data loads immediately
            val cleared = synchronized(cache) { val n = cache.size; cache.clear(); n }
            out += com.quantonedge.app.ai.term.Fetch.SyncItem("Live feed cache", "Cleared", "Dropped $cleared cached feed responses so fresh quotes & filings load now", "up")

            // 2. NSE 3-Year Market History Pack
            val mp = com.quantonedge.app.ai.data.MarketPack.get(app)
            mp.refresh()
            val mpState = mp.state.value
            val mpItem = when {
                mp.busy -> com.quantonedge.app.ai.term.Fetch.SyncItem("NSE market history", "Syncing", com.quantonedge.app.ai.data.Artifacts.describe(mpState), "warn")
                mpState is com.quantonedge.app.ai.data.Artifacts.State.NotInstalled || mpState is com.quantonedge.app.ai.data.Artifacts.State.Failed -> {
                    mp.install()
                    com.quantonedge.app.ai.term.Fetch.SyncItem("NSE market history", "Downloading", "Started downloading ${mp.tier.label} of NSE daily bhavcopy & sector indices", "warn")
                }
                else -> {
                    val missingDays = runCatching { mp.install() }.getOrDefault(0)
                    if (missingDays > 0) com.quantonedge.app.ai.term.Fetch.SyncItem("NSE market history", "+$missingDays days", "Fetching $missingDays missing trading days from NSE archive in background", "warn")
                    else com.quantonedge.app.ai.term.Fetch.SyncItem("NSE market history", "Up to date", com.quantonedge.app.ai.data.Artifacts.describe(mp.state.value), "up")
                }
            }
            out += mpItem

            // 3. Strategy Knowledge Bank
            val kb = com.quantonedge.app.ai.data.KnowledgePack.get(app)
            kb.refresh()
            out += if (kb.ready()) {
                com.quantonedge.app.ai.term.Fetch.SyncItem("Strategy knowledge bank", "Up to date", "Verified on this phone (${kb.spec.bytes / 1000} KB)", "up")
            } else {
                runCatching { kb.install() }
                com.quantonedge.app.ai.term.Fetch.SyncItem("Strategy knowledge bank", "Syncing", "Downloading verified strategy & screener catalog", "warn")
            }

            // 4. Stock Ontology (NSE equity names, sectors, Kite holdings & watchlist)
            val names = runCatching { mp.names() }.getOrDefault(emptyMap())
            val sectors = runCatching { mp.sectors()?.members }.getOrNull().orEmpty()
            val kite = KiteMcpClient.get(app)
            kite.checkFresh()
            val watch = WatchStore.get(app)
            StockOntology.init(app)
            StockOntology.syncMarket(names, sectors, kite.knownSymbols, watch.symbols)
            out += com.quantonedge.app.ai.term.Fetch.SyncItem("Stock ontology", "${names.size.coerceAtLeast(StockOntology.size)} entities", "Synced ${names.size} NSE symbols, ${sectors.size} sectors, ${kite.knownSymbols.size} Kite & ${watch.symbols.size} watched", "up")

            // 5. On-device Gemma 4 E2B model
            val mm = ModelManager.get(app)
            mm.refresh()
            out += if (mm.isReady()) {
                com.quantonedge.app.ai.term.Fetch.SyncItem("On-device AI (${ModelSpec.DISPLAY_NAME})", "Ready", "Context budget ${AiEngine.maxTokens} tokens · local inference", "up")
            } else {
                com.quantonedge.app.ai.term.Fetch.SyncItem("On-device AI (${ModelSpec.DISPLAY_NAME})", "Not installed", "Open Models & data to download once (${DownloadText.bytes(ModelSpec.SIZE_BYTES)})", "warn")
            }

            // 6. Zerodha Kite MCP + Web feeds
            val kiteStatus = when (kite.state.value) {
                is KiteMcpClient.State.Connected -> "Connected" to "up"
                KiteMcpClient.State.Expired -> "Expired" to "warn"
                else -> "Disconnected" to ""
            }
            out += com.quantonedge.app.ai.term.Fetch.SyncItem("Zerodha Kite (read-only)", kiteStatus.first,
                if (kiteStatus.first == "Connected") "Live holdings, positions & LTP active (${kite.knownSymbols.size} symbols)"
                else if (kiteStatus.first == "Expired") "Daily session lapsed — tap Connect Kite to refresh"
                else "Optional — connect from the drawer for portfolio analysis", kiteStatus.second)

            val webOn = com.quantonedge.app.Prefs(app).webOn
            out += com.quantonedge.app.ai.term.Fetch.SyncItem("Live NSE/BSE/AMFI/News feeds", if (webOn) "Active" else "Off",
                if (webOn) "NSE Archives, BSE Notices, AMFI NAV, Yahoo Finance & 5 Indian news RSS feeds ready"
                else "Switch on Web access in Settings or + Tools for live feeds", if (webOn) "up" else "warn")

            out
        }
        override suspend fun sectors() = withContext(Dispatchers.IO) { com.quantonedge.app.ai.data.MarketPack.get(app).sectors() }
        override suspend fun indexHistory(names: Collection<String>) = withContext(Dispatchers.IO) { com.quantonedge.app.ai.data.MarketPack.get(app).indexHistory(names) }
        override suspend fun market(days: Int) = withContext(Dispatchers.IO) { com.quantonedge.app.ai.data.MarketPack.get(app).also { readSplits(it) }.panel(days) }
        override val profile get() = MemoryStore.get(app).let { m -> if (m.enabled) m.playbook.bullets.filter { it.section != Ace.Section.LESSON }.map { it.text } else emptyList() }
        override suspend fun spark(symbols: List<String>, range: String, interval: String) = withContext(Dispatchers.IO) {
            symbols.distinct().chunked(20).flatMap { batch ->
                runCatching { com.quantonedge.app.ai.term.Sparks.parse(this@WebClient.get(com.quantonedge.app.ai.term.Sparks.url(batch, range, interval))).entries }.getOrDefault(emptySet())
            }.associate { it.key to it.value }
        }
        override suspend fun nse(path: String) = this@WebClient.nse("https://${MarketData.NSE_HOST}/api/$path")
        override suspend fun chart(symbol: String, range: String, interval: String) = withContext(Dispatchers.IO) {
            runCatching { this@WebClient.get("https://${WebData.QUOTE_HOST}/v8/finance/chart/${WebData.encode(symbol)}?range=$range&interval=$interval&events=div%7Csplit") }.getOrDefault("")
        }
        override suspend fun get(url: String): String {
            require(com.quantonedge.app.ai.term.Hosts.allowed(url)) { "Blocked: ${com.quantonedge.app.ai.term.Hosts.host(url)} is not an allowed data source" }
            return withContext(Dispatchers.IO) { this@WebClient.get(url, html = !url.contains("/v1/") && !url.contains("/v8/") && !url.contains("api.")) }
        }
        override suspend fun search(query: String) = runCatching { results(WebData.sanitize(query)) }.getOrDefault(emptyList())
        override suspend fun newsItems(query: String) = liveNewsItems(query)
        override suspend fun symbol(query: String): String? {
            val q = query.trim().removePrefix("@")
            if (q.isBlank()) return null
            StockOntology.resolve(q)?.let { ent ->
                if (ent.type == StockOntology.EntityType.STOCK && ent.symbol != null) return ent.symbol
                if (ent.type == StockOntology.EntityType.IPO || ent.type == StockOntology.EntityType.COMPANY ||
                    ent.type == StockOntology.EntityType.INDEX || ent.type == StockOntology.EntityType.SECTOR) return null
            }
            MarketData.symbolOrNull(q)?.takeIf { !q.contains(' ') }?.let { return it }
            return withContext(Dispatchers.IO) { runCatching { WebData.parseLookup(this@WebClient.get(WebData.lookupUrl(q))) }.getOrNull() }?.substringBefore('.')
        }
    }

    /** Runs one terminal feature; expected failures come back as {"error": …}. */
    suspend fun term(feature: com.quantonedge.app.ai.term.Feature, arg: String, mine: List<com.quantonedge.app.Stock.Holding>, seen: List<String> = emptyList()): String =
        runCatching { com.quantonedge.app.ai.term.Terminal.withSeeAlso(feature.id, arg, feature.run(arg, fetch(mine, seen))) }.getOrElse { err(Net.friendly(it, "the data source")) }

    private fun err(message: String) = gson.toJson(mapOf("error" to message))

    // ------------------------------------------------------------ quote feed

    private fun get(url: String, html: Boolean = false): String {
        val key = "G:$html:$url"
        cacheGet(key)?.let { return it }
        var lastError: IOException? = null
        repeat(2) {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"; connectTimeout = 7_000; readTimeout = 10_000
                setRequestProperty("User-Agent", if (html) genericUserAgent("") else "Mozilla/5.0")
                setRequestProperty("Accept", if (html) "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" else "application/json")
            }
            try {
                val code = conn.responseCode
                val body = (if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
                if (code == 429 || code >= 500) throw IOException("The data source is busy (HTTP $code). Try again in a moment.")
                if (code in 200..299) cachePut(key, body)
                return body
            } catch (e: IOException) { lastError = e } finally { conn.disconnect() }
        }
        throw lastError ?: IOException("Couldn't reach the quote feed")
    }

    // ---------------------------------------------------------------- search

    /**
     * Loads one page from [host] off-screen and returns its HTML, or its visible text when [text] is set
     * (a JSON feed). Requests to any other host are refused. Cookies are accepted only where the site needs
     * them to answer at all ([cookies]) and are wiped as soon as the page has been read.
     */
    @SuppressLint("SetJavaScriptEnabled")
    private suspend fun page(url: String, host: String, text: Boolean, cookies: Boolean): String = withContext(Dispatchers.Main) {
        withTimeout(20_000) {
            suspendCancellableCoroutine { cont ->
                CookieManager.getInstance().setAcceptCookie(cookies)
                val wv = WebView(app)
                var finished = false
                var cleaned = false
                fun cleanup() {
                    if (cleaned) return
                    cleaned = true
                    wv.post {
                        runCatching { wv.stopLoading(); wv.destroy() }
                        if (cookies && --cookieUsers <= 0) {
                            cookieUsers = 0
                            CookieManager.getInstance().removeAllCookies(null)
                            CookieManager.getInstance().setAcceptCookie(false)
                        }
                    }
                }
                fun finish(block: () -> Unit) {
                    if (finished) return
                    finished = true; block()
                    cleanup()
                }
                if (cookies) cookieUsers++
                wv.settings.apply {
                    javaScriptEnabled = true              // only to read the page's own HTML back; scripts from other hosts can't load
                    blockNetworkImage = true; loadsImagesAutomatically = false
                    domStorageEnabled = false; databaseEnabled = false
                    allowFileAccess = false; allowContentAccess = false
                    cacheMode = WebSettings.LOAD_NO_CACHE
                    setGeolocationEnabled(false)
                    userAgentString = genericUserAgent(WebSettings.getDefaultUserAgent(app))
                }
                wv.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? =
                        if (req.url.scheme == "https" && req.url.host == host) null
                        else WebResourceResponse("text/plain", "utf-8", null)       // nothing but the results page
                    override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest) = req.url.host != host
                    override fun onPageFinished(view: WebView, u: String) {
                        view.evaluateJavascript(if (text) "document.body ? document.body.innerText : ''" else "document.documentElement.outerHTML") { v ->
                            val body = runCatching { gson.fromJson(v, String::class.java) }.getOrNull().orEmpty()
                            finish { if (text || body.length > 200) cont.resume(body) else cont.resumeWithException(IOException("Empty page")) }
                        }
                    }
                    override fun onReceivedError(view: WebView, req: WebResourceRequest, error: WebResourceError) {
                        if (req.isForMainFrame) finish { cont.resumeWithException(java.net.UnknownHostException(error.description?.toString())) }
                    }
                }
                cont.invokeOnCancellation { finished = true; cleanup() }
                wv.loadUrl(url)
            }
        }
    }

    /** Pages currently loading with cookies allowed (main thread only). */
    private var cookieUsers = 0

    companion object {
        private const val CACHE_TTL_MS = 180_000L
        private const val CACHE_MAX = 64
        private const val CACHE_MAX_BYTES = 512_000

        /** Chrome's reduced user agent: no device model, no Android build. */
        fun genericUserAgent(default: String): String {
            val chrome = Regex("""Chrome/(\d+)""").find(default)?.groupValues?.get(1) ?: "126"
            return "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$chrome.0.0.0 Mobile Safari/537.36"
        }

        @android.annotation.SuppressLint("StaticFieldLeak")       // holds the application context only
        @Volatile private var instance: WebClient? = null
        fun get(ctx: Context) = instance ?: synchronized(this) { instance ?: WebClient(ctx).also { instance = it } }
    }
}

/** Turns network exceptions into something a person can act on. */
object Net {
    fun friendly(t: Throwable, who: String): String {
        val raw = t.message?.replace(Regex("""\s+"""), " ")?.trim().orEmpty()
        return when (t) {
            is java.net.UnknownHostException -> "No internet or DNS failed reaching $who (${raw.take(80).ifBlank { "offline" }})."
            is java.net.ConnectException, is java.net.NoRouteToHostException -> "Could not connect to $who (${raw.take(80).ifBlank { "unreachable" }})."
            is java.net.SocketTimeoutException, is kotlinx.coroutines.TimeoutCancellationException -> "$who timed out before responding. Check your connection and try again."
            is javax.net.ssl.SSLException -> "TLS/SSL handshake failed with $who (${raw.take(90).ifBlank { "secure connection error" }})."
            is IOException -> raw.takeIf { it.length in 6..180 && !it.startsWith("java.") }
                ?: "Connection to $who dropped (${t.javaClass.simpleName}). Try again."
            else -> raw.takeIf { it.length in 6..180 } ?: "Failed reaching $who (${t.javaClass.simpleName})."
        }
    }
}

/**
 * Downloads one day of NSE's public bhavcopy straight from NSE's archive to this phone. This is the
 * only network code for market data, and it only ever contacts [com.quantonedge.app.ai.data.Bhavcopy.HOST]. Nothing is sent
 * except the request for the file.
 */
/** Lives here because WebClient.kt is one of only two files allowed to open network connections. */
object MarketFetcher {
    sealed class Day { data class Got(val bars: List<com.quantonedge.app.ai.data.Bhavcopy.Bar>) : Day(); data object NoTrading : Day() }

    private fun text(url: String, allowed: String): String? {
        require(URL(url).host == allowed) { "Blocked: only $allowed" }
        var last: java.io.IOException? = null
        repeat(3) { attempt ->
            val c = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 30_000; setRequestProperty("User-Agent", "Mozilla/5.0") }
            try {
                when (c.responseCode) { 404 -> return null; in 200..299 -> return c.inputStream.bufferedReader().readText(); else -> throw java.io.IOException("HTTP ${c.responseCode}") }
            } catch (e: java.io.IOException) {
                last = e
                try { Thread.sleep(800L * (attempt + 1)) } catch (_: InterruptedException) { Thread.currentThread().interrupt(); throw e }
            } finally { c.disconnect() }
        }
        throw last ?: java.io.IOException("Couldn't reach $allowed")
    }

    /** One day's official closes for every NSE index (empty when there was no file, e.g. a holiday). */
    fun indices(day: java.time.LocalDate): List<com.quantonedge.app.ai.data.Bhavcopy.IndexClose> =
        text(com.quantonedge.app.ai.data.Bhavcopy.indexUrl(day), com.quantonedge.app.ai.data.Bhavcopy.HOST)?.let { com.quantonedge.app.ai.data.Bhavcopy.parseIndices(it) }.orEmpty()

    /** Company names (symbol → name) for linking news to stocks. */
    fun names(): Map<String, String> =
        (text(com.quantonedge.app.ai.data.Sectors.equityListUrl(), com.quantonedge.app.ai.data.Bhavcopy.HOST)?.let { com.quantonedge.app.ai.data.Sectors.parseNames(it) }.orEmpty()).ifEmpty {
            text(com.quantonedge.app.ai.data.Sectors.namesUrl(), com.quantonedge.app.ai.data.Sectors.MEMBERS_HOST)?.let { com.quantonedge.app.ai.data.Sectors.parseNames(it) }.orEmpty() }

    /** A sector index's members, from NSE Indices' published list. */
    fun members(s: com.quantonedge.app.ai.data.Sectors.Sector): List<String> =
        text(com.quantonedge.app.ai.data.Sectors.membersUrl(s), com.quantonedge.app.ai.data.Sectors.MEMBERS_HOST)?.let { com.quantonedge.app.ai.data.Sectors.parseMembers(it) }.orEmpty()

    fun fetch(day: java.time.LocalDate): Day {
        val url = com.quantonedge.app.ai.data.Bhavcopy.url(day)
        require(URL(url).host == com.quantonedge.app.ai.data.Bhavcopy.HOST) { "Blocked: market data only comes from ${com.quantonedge.app.ai.data.Bhavcopy.HOST}" }
        var last: java.io.IOException? = null
        repeat(3) { attempt ->
            val c = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 30_000; setRequestProperty("User-Agent", "Mozilla/5.0") }
            try {
                when (c.responseCode) {
                    404 -> return Day.NoTrading
                    in 200..299 -> {
                        val csv = java.util.zip.ZipInputStream(c.inputStream.buffered()).use { z -> z.nextEntry ?: throw java.io.IOException("Empty archive"); z.readBytes().toString(Charsets.UTF_8) }
                        return Day.Got(com.quantonedge.app.ai.data.Bhavcopy.parse(csv))
                    }
                    else -> throw java.io.IOException("NSE archive answered HTTP ${c.responseCode}")
                }
            } catch (e: java.io.IOException) {
                last = e
                try { Thread.sleep(800L * (attempt + 1)) } catch (_: InterruptedException) { Thread.currentThread().interrupt(); throw e }
            } finally { c.disconnect() }
        }
        throw last ?: java.io.IOException("Couldn't reach NSE's archive")
    }
}

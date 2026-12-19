package com.quantonedge.app.ai

import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.quantonedge.app.Fmt
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Pure helpers for the opt-in web tools: building and cleaning queries, reading DuckDuckGo's
 * result page with freshness/authority ranking, reading Yahoo Finance quotes & live news,
 * and finding dated company events in snippets.
 * No networking here — that lives in WebClient, the only web file allowed to connect.
 */
object WebData {
    const val SEARCH_HOST = "html.duckduckgo.com"
    const val QUOTE_HOST = "query1.finance.yahoo.com"
    const val GNEWS_HOST = "news.google.com"
    const val SEARCH_NAME = "DuckDuckGo"
    const val QUOTE_NAME = "Yahoo Finance"
    const val GNEWS_NAME = "Google News"

    data class Result(
        val n: Int,
        val title: String,
        val url: String,
        val site: String,
        val snippet: String,
        val date: String = "",
    )

    private val gson = Gson()
    private val IST: ZoneId = ZoneId.of("Asia/Kolkata")
    private val DATE_FMT = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

    /** Authoritative Indian business, market, regulatory & startup-IPO publications boosted in search ranking. */
    private val AUTHORITY_SITES = setOf(
        "economictimes.indiatimes.com", "livemint.com", "moneycontrol.com", "business-standard.com",
        "cnbctv18.com", "thehindubusinessline.com", "financialexpress.com", "ndtvprofit.com",
        "reuters.com", "bloomberg.com", "nseindia.com", "nseindia.in", "bseindia.com", "sebi.gov.in",
        "screener.in", "trendlyne.com", "chittorgarh.com", "investorgain.com", "entrackr.com",
        "inc42.com", "yourstory.com", "vccircle.com", "the-ken.com", "forbesindia.com", "businesstoday.in",
        "zeebiz.com", "goodreturns.in", "groww.in", "zerodha.com", "valueresearchonline.com",
    )

    /** Thin SEO / affiliate blogspam domains demoted below real financial journalism and exchange data. */
    private val LOW_QUALITY_SITES = setOf(
        "investwithmithun.com", "returnscreener.com", "investsights.in", "walletinvestor.com",
        "stockanalysis.com", "macroaxis.com", "alphaspread.com", "simplywall.st", "smart-investing.in",
        "equitymaster.com", "tradebrains.in", "5paisa.com", "angelone.in", "upstox.com", "bajajfinserv.in",
    )

    /** Generic SEO quote-page templates that carry zero news/analysis substance. */
    private val BOILERPLATE = Regex("""(?i)^(get latest|track live|check live|view live).{0,50}(share price|stock price|nse|bse)""")

    // ----------------------------------------------------------------- queries

    /**
     * What may leave the phone in a search: topic words only. Rupee amounts, long digit runs
     * (quantities, account or phone numbers) and e-mail addresses are removed, whoever wrote the query.
     */
    fun sanitize(query: String): String = query
        .replace(Regex("""[\w.+-]+@[\w-]+\.[\w.]+"""), " ")
        .replace(Regex("""(?i)(₹|\brs\.?|\binr)\s*[\d,]+(\.\d+)?\s*(lakhs?|lacs?|crores?|cr|k)?\b"""), " ")
        .replace(Regex("""\b[\d,]*\d{5,}[\d,]*\b"""), " ")
        .replace(Regex("""\b\d+(\.\d+)?\s*(lakhs?|lacs?|crores?)\b""", RegexOption.IGNORE_CASE), " ")
        .replace(Regex("""[\u0000-\u001f"<>]"""), " ")
        .replace(Regex("""\s+"""), " ").trim().take(120)

    fun encode(s: String): String = buildString {
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = (b.toInt() and 0xff).toChar()
            if (c.isLetterOrDigit() && c.code < 128 || c in "-_.~") append(c) else if (c == ' ') append('+') else append('%').append(String.format(Locale.US, "%02X", b.toInt() and 0xff))
        }
    }

    fun decode(s: String): String {
        val out = java.io.ByteArrayOutputStream(); var i = 0
        while (i < s.length) {
            val c = s[i]
            val hex = if (c == '%' && i + 3 <= s.length) s.substring(i + 1, i + 3).toIntOrNull(16) else null
            if (hex != null) { out.write(hex); i += 3 }
            else if (c == '+') { out.write(' '.code); i++ }
            else { out.write(c.toString().toByteArray(Charsets.UTF_8)); i++ }
        }
        return out.toString("UTF-8")
    }

    fun searchUrl(query: String) = "https://$SEARCH_HOST/html/?kl=in-en&q=" + encode(sanitize(query))

    /** Recency-filtered DuckDuckGo URL (`df=w` week, `df=m` month, `df=y` year). */
    fun freshSearchUrl(query: String, fresh: String = "m") =
        "https://$SEARCH_HOST/html/?kl=in-en&df=${fresh.take(1)}&q=" + encode(sanitize(query))

    /** True when the user's query implies they want current/latest news, IPO, results, or market developments. */
    fun wantsFresh(query: String): Boolean = Regex(
        """(?i)\b(latest|news|today|recent|update|updates|happening|ipo|gmp|drhp|results|q[1-4]|earnings|dividend|forecast|outlook|why|fall|fell|rise|rose|rally|surge|2025|2026|2027)\b"""
    ).containsMatchIn(query)

    // ------------------------------------------------------- DuckDuckGo results

    private val LINK = Regex("""<a\b[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*>(.*?)</a>""", RegexOption.DOT_MATCHES_ALL)
    private val SNIPPET = Regex("""class="[^"]*\bresult__snippet\b[^"]*"[^>]*>(.*?)</(?:a|div|span)>""", RegexOption.DOT_MATCHES_ALL)
    private val HREF = Regex("""href="([^"]+)"""")
    private val REL_AGE = Regex("""\b(\d{1,2}\s+(?:min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|month|months)\s+ago)\b""", RegexOption.IGNORE_CASE)

    /** DuckDuckGo sometimes shows a "prove you're human" page instead of results. */
    fun isChallenge(html: String) = html.contains("anomaly-modal") || html.contains("bots use DuckDuckGo") || html.contains("challenge-form")

    private fun extractDateLabel(snippet: String): String {
        REL_AGE.find(snippet)?.let { return it.groupValues[1] }
        DMY.find(snippet)?.let { m -> date(m.groupValues[1], m.groupValues[2], m.groupValues[3])?.let { return it.format(DATE_FMT) } }
        MDY.find(snippet)?.let { m -> date(m.groupValues[2], m.groupValues[1], m.groupValues[3])?.let { return it.format(DATE_FMT) } }
        return ""
    }

    fun parseSearch(html: String, max: Int = 8): List<Result> {
        val links = LINK.findAll(html).toList()
        val raw = mutableListOf<Result>()
        for ((i, m) in links.withIndex()) {
            val url = unwrap(HREF.find(m.value)?.groupValues?.get(1) ?: continue) ?: continue
            val site = site(url)
            if (site.isEmpty() || site.endsWith("duckduckgo.com")) continue          // ads and internal links
            val region = html.substring(m.range.last + 1, links.getOrNull(i + 1)?.range?.first ?: html.length)
            val snippet = SNIPPET.find(region)?.groupValues?.get(1)?.let(::text).orEmpty()
            val title = text(m.groupValues[1])
            if (title.isEmpty() || raw.any { it.url == url }) continue
            val dateLabel = extractDateLabel(snippet)
            raw += Result(raw.size + 1, title.take(140), url, site, snippet.take(420), dateLabel)
            if (raw.size == max * 2) break
        }
        // Rank authoritative & dated Indian finance/news results above thin SEO quote templates while preserving relevance
        val nonBoilerplate = raw.filterNot { BOILERPLATE.containsMatchIn(it.snippet) }
        val pool = if (nonBoilerplate.size >= 3) nonBoilerplate else raw
        return pool.withIndex().sortedByDescending { (idx, r) ->
            var score = (pool.size - idx) * 2
            if (r.site in AUTHORITY_SITES || AUTHORITY_SITES.any { r.site.endsWith(".$it") }) score += 8
            if (r.site in LOW_QUALITY_SITES || LOW_QUALITY_SITES.any { r.site.endsWith(".$it") }) score -= 9
            if (r.date.isNotBlank()) score += 3
            if (r.snippet.length >= 120) score += 2
            score
        }.take(max).mapIndexed { i, (_, r) -> r.copy(n = i + 1) }
    }

    /** Result links are wrapped in a redirect ("…/l/?uddg=<encoded target>"): returns the target. Only http(s) links survive. */
    fun unwrap(href: String): String? {
        val h = href.replace("&amp;", "&")
        val target = Regex("""[?&]uddg=([^&]+)""").find(h)?.groupValues?.get(1)?.let(::decode) ?: if (h.startsWith("//")) "https:$h" else h
        return target.takeIf { it.startsWith("https://") || it.startsWith("http://") }
    }

    fun site(url: String) = url.substringAfter("://").substringBefore('/').substringBefore('?').removePrefix("www.").lowercase()

    fun text(fragment: String): String = fragment.replace(Regex("<[^>]+>"), "")
        .replace("&amp;", "&").replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ")
        .replace(Regex("""&#(\d+);""")) { it.groupValues[1].toIntOrNull()?.takeIf { c -> c in 32..0xFFFF }?.toChar()?.toString() ?: " " }
        .replace(Regex("""\s+"""), " ").trim()

    /** Merges live dated news items with DuckDuckGo search results, deduplicating by URL and headline overlap. */
    fun mergeResults(primary: List<Result>, secondary: List<Result>, max: Int = 8): List<Result> {
        val out = mutableListOf<Result>()
        val seenUrls = HashSet<String>()
        val seenTitles = mutableListOf<Set<String>>()
        fun words(s: String) = Regex("""[a-z0-9]{3,}""").findAll(s.lowercase()).map { it.value }.toSet()
        for (r in primary + secondary) {
            if (r.url.isNotBlank() && !seenUrls.add(r.url)) continue
            val w = words(r.title)
            if (w.size >= 3 && seenTitles.any { prev -> val inter = (prev intersect w).size; inter >= 3 && inter.toDouble() / (prev union w).size >= 0.55 }) continue
            seenTitles += w
            out += r.copy(n = out.size + 1)
            if (out.size >= max) break
        }
        return out
    }

    /** Tool result. [withUrls] = false is the compact form the model reads; the card gets the links. */
    fun searchJson(query: String, results: List<Result>, withUrls: Boolean, today: LocalDate = LocalDate.now(IST)): String {
        if (results.isEmpty()) return gson.toJson(mapOf("error" to "No web results for \"$query\". Try different words."))
        return gson.toJson(mapOf(
            "summary" to "Latest web results for \"$query\" as of ${today.format(DATE_FMT)} (${results.size} sources).",
            "query" to query,
            "today" to today.format(DATE_FMT),
            "instructions" to "Today is ${today.format(DATE_FMT)}. Answer only from these results — prioritize the most recent dated facts. Lead with a crisp 2-sentence takeaway, then 3-5 bullets with dates, key figures, and [1] citations. Never fabricate numbers.",
            "results" to results.map { r ->
                buildMap<String, Any> {
                    put("n", r.n); put("title", r.title); put("site", r.site); put("snippet", r.snippet)
                    if (r.date.isNotBlank()) put("date", r.date)
                    if (withUrls) put("url", r.url)
                }
            }))
    }

    /** The results inside a search or events tool result (for the sources card and cited fallbacks). */
    fun resultsOf(json: String): List<Result> = runCatching {
        JsonParser.parseString(json).asJsonObject.getAsJsonArray("results").map { it.asJsonObject }.map { r ->
            Result(
                r["n"].asInt,
                r["title"].asString,
                r["url"]?.takeIf { !it.isJsonNull }?.asString.orEmpty(),
                r["site"].asString,
                r["snippet"].asString,
                r["date"]?.takeIf { !it.isJsonNull }?.asString.orEmpty(),
            )
        }
    }.getOrDefault(emptyList())

    /**
     * A rich, dated, cited extract built directly from search results (every line cited).
     */
    fun extract(results: List<Result>, max: Int = 5): String {
        if (results.isEmpty()) return ""
        val good = results.filter { it.snippet.length > 25 }.take(max)
        if (good.isEmpty()) {
            return results.take(max).joinToString("\n") { r ->
                val when_ = if (r.date.isNotBlank()) " (${r.date})" else ""
                "- **${r.title}**$when_ — ${r.site} [${r.n}]"
            }
        }
        val lead = good.first()
        val leadDate = if (lead.date.isNotBlank()) " (${lead.date})" else ""
        val lines = mutableListOf("**${lead.title}**$leadDate — ${lead.snippet.trimEnd(' ', '.', '…')}. [${lead.n}]")
        for (r in good.drop(1)) {
            val d = if (r.date.isNotBlank()) " · *${r.date}*" else ""
            lines += "- **${r.title}**$d — ${r.snippet.trimEnd(' ', '.', '…')}. [${r.n}]"
        }
        return lines.joinToString("\n")
    }

    /** Human-readable sectioned web briefing (`### Quick Take` + `### Latest Updates`) for chat display. */
    fun extractBriefing(results: List<Result>, max: Int = 5): String {
        val raw = extract(results, max)
        if (raw.isBlank()) return ""
        val lines = raw.lines()
        if (lines.first().startsWith("- ")) return "### Latest Updates\n$raw"
        return buildString {
            append("### Quick Take\n")
            append(lines.first())
            val rest = lines.drop(1)
            if (rest.isNotEmpty()) {
                append("\n\n### Latest Updates\n")
                append(rest.joinToString("\n"))
            }
        }
    }

    // -------------------------------------------------------------- quote & live news feed (Yahoo Finance)

    private val INDEX = mapOf("NIFTY" to "^NSEI", "NIFTY50" to "^NSEI", "NIFTY 50" to "^NSEI", "SENSEX" to "^BSESN",
        "BANKNIFTY" to "^NSEBANK", "NIFTY BANK" to "^NSEBANK", "BANK NIFTY" to "^NSEBANK")

    /** Feed symbols to try for what the user typed: an index, a ticker on NSE then BSE, or nothing (search by name first). */
    fun candidates(input: String): List<String> {
        val s = input.trim().uppercase().removePrefix("NSE:").removePrefix("BSE:")
        INDEX[s]?.let { return listOf(it) }
        if (s.startsWith("^") || s.endsWith(".NS") || s.endsWith(".BO")) return listOf(s)
        return if (Regex("""[A-Z0-9&\-]{1,20}""").matches(s)) listOf("$s.NS", "$s.BO") else emptyList()
    }

    /** period → (range, interval) for the feed. */
    fun range(period: String?): Pair<String, String> = when (period?.lowercase()?.trim()) {
        "1w" -> "5d" to "30m"
        "1m" -> "1mo" to "1d"
        "3m" -> "3mo" to "1d"
        "1y" -> "1y" to "1d"
        "5y" -> "5y" to "1wk"
        else -> "6mo" to "1d"
    }

    fun chartUrl(symbol: String, period: String?): String {
        val (r, i) = range(period)
        return "https://$QUOTE_HOST/v8/finance/chart/${encode(symbol)}?range=$r&interval=$i&events=div%7Csplit"
    }

    fun lookupUrl(name: String) = "https://$QUOTE_HOST/v1/finance/search?quotesCount=8&newsCount=0&q=" + encode(sanitize(name))

    /** Live Indian business & company news RSS (real-time timestamps, exact publisher names, zero cookies). */
    fun gnewsUrl(query: String, days: Int? = 30): String {
        val q = sanitize(query)
        val scoped = if (days != null && !q.contains("when:", true)) "$q when:${days}d" else q
        return "https://$GNEWS_HOST/rss/search?q=" + encode(scoped) + "&hl=en-IN&gl=IN&ceid=IN:en"
    }

    /** Converts [News.Item]s (Google News RSS / Yahoo News) into dated [Result] entries for fused web answers. */
    fun newsItemsToResults(items: List<com.quantonedge.app.ai.data.News.Item>, now: Instant = Instant.now(), max: Int = 6): List<Result> =
        items.sortedByDescending { it.published ?: Instant.EPOCH }.take(max).mapIndexed { i, it ->
            val age = com.quantonedge.app.ai.data.News.ago(it.published, now)
            val cal = it.published?.atZone(IST)?.toLocalDate()?.format(DATE_FMT).orEmpty()
            val dateLabel = listOf(age, cal).filter { s -> s.isNotBlank() }.distinct().joinToString(" · ")
            val snip = it.summary.takeIf { s -> s.length > 20 && !s.equals(it.title, true) } ?: it.title
            Result(
                n = i + 1,
                title = it.title.take(140),
                url = it.link,
                site = it.source.ifBlank { site(it.link) },
                snippet = snip.take(420),
                date = dateLabel,
            )
        }

    /** Live dated financial news feed from Yahoo Finance's public search endpoint (no cookies, fast JSON). */
    fun newsUrl(query: String, count: Int = 10) =
        "https://$QUOTE_HOST/v1/finance/search?quotesCount=4&newsCount=$count&q=" + encode(sanitize(query))

    /** Parses Yahoo Finance search JSON into dated [News.Item]s, newest first. */
    fun parseYahooNewsItems(json: String): List<com.quantonedge.app.ai.data.News.Item> = runCatching {
        val arr = JsonParser.parseString(json).asJsonObject.getAsJsonArray("news") ?: return emptyList()
        arr.mapNotNull { el ->
            val o = el.asJsonObject
            val title = o["title"]?.takeIf { !it.isJsonNull }?.asString?.trim().orEmpty()
            if (title.isBlank()) return@mapNotNull null
            val link = o["link"]?.takeIf { !it.isJsonNull }?.asString?.trim().orEmpty()
            val pub = o["publisher"]?.takeIf { !it.isJsonNull }?.asString?.trim().orEmpty().ifBlank { QUOTE_NAME }
            val epoch = o["providerPublishTime"]?.takeIf { !it.isJsonNull }?.asLong
            val published = epoch?.takeIf { it > 1_500_000_000L }?.let { Instant.ofEpochSecond(it) }
            val tickers = o.getAsJsonArray("relatedTickers")?.mapNotNull { it.asString.substringBefore('.').takeIf { s -> s.isNotBlank() } }.orEmpty()
            val summary = if (tickers.isNotEmpty()) "Related: ${tickers.take(4).joinToString(", ")}" else ""
            com.quantonedge.app.ai.data.News.Item(title, link, pub, published, summary)
        }.sortedByDescending { it.published ?: Instant.EPOCH }
    }.getOrDefault(emptyList())

    /** Converts Yahoo Finance news JSON into dated [Result] entries for fused web search answers. */
    fun parseYahooNewsResults(json: String, now: Instant = Instant.now(), max: Int = 5): List<Result> =
        parseYahooNewsItems(json).take(max).mapIndexed { i, it ->
            val age = com.quantonedge.app.ai.data.News.ago(it.published, now)
            val cal = it.published?.atZone(IST)?.toLocalDate()?.format(DATE_FMT).orEmpty()
            val dateLabel = listOf(age, cal).filter { s -> s.isNotBlank() }.distinct().joinToString(" · ")
            Result(
                n = i + 1,
                title = it.title.take(140),
                url = it.link,
                site = it.source.ifBlank { site(it.link) },
                snippet = listOf(it.title, it.summary).filter { s -> s.isNotBlank() }.joinToString(" — ").take(420),
                date = dateLabel,
            )
        }

    /** First Indian listing in a name-search reply. */
    fun parseLookup(json: String): String? = runCatching {
        val quotes = JsonParser.parseString(json).asJsonObject.getAsJsonArray("quotes").map { it.asJsonObject }
        (quotes.firstOrNull { it["exchange"]?.asString == "NSI" } ?: quotes.firstOrNull { it["exchange"]?.asString == "BSE" })?.get("symbol")?.asString
    }.getOrNull()

    private fun JsonObject.d(k: String) = get(k)?.takeIf { !it.isJsonNull }?.let { runCatching { it.asDouble }.getOrNull() }

    /**
     * Quote + price history from one chart reply, in the same shape the Kite chart uses
     * (summary, last, high, low, change_percent, points) plus the day's quote and past dividends.
     */
    fun parseChart(json: String, period: String?): String {
        val root = runCatching { JsonParser.parseString(json).asJsonObject.getAsJsonObject("chart") }.getOrNull()
            ?: return gson.toJson(mapOf("error" to "Unreadable reply from the quote feed"))
        val res = root.get("result")?.takeIf { it.isJsonArray && it.asJsonArray.size() > 0 }?.asJsonArray?.get(0)?.asJsonObject
            ?: return gson.toJson(mapOf("error" to (root.getAsJsonObject("error")?.get("description")?.asString ?: "No data for that symbol")))
        val meta = res.getAsJsonObject("meta")
        val ts = res.getAsJsonArray("timestamp")?.map { it.asLong } ?: emptyList()
        val q = res.getAsJsonObject("indicators")?.getAsJsonArray("quote")?.get(0)?.asJsonObject
        fun col(k: String) = q?.getAsJsonArray(k)?.map { if (it.isJsonNull) null else it.asDouble } ?: emptyList()
        val o = col("open"); val h = col("high"); val l = col("low"); val c = col("close"); val v = col("volume")
        val intraday = range(period).second.endsWith("m")
        val pts = ts.indices.filter { c.getOrNull(it) != null }.map { i ->
            val t = Instant.ofEpochSecond(ts[i]).atZone(IST)
            mapOf("t" to if (intraday) t.toLocalDateTime().toString() else t.toLocalDate().toString(),
                "o" to (o.getOrNull(i) ?: c[i]!!), "h" to (h.getOrNull(i) ?: c[i]!!), "l" to (l.getOrNull(i) ?: c[i]!!), "c" to c[i]!!, "v" to (v.getOrNull(i) ?: 0.0))
        }
        val price = meta.d("regularMarketPrice") ?: pts.lastOrNull()?.get("c") as? Double ?: return gson.toJson(mapOf("error" to "No price available"))
        val lastDay = meta.get("regularMarketTime")?.asLong?.let { Instant.ofEpochSecond(it).atZone(IST).toLocalDate() }
        val prev = ts.indices.lastOrNull { c.getOrNull(it) != null && Instant.ofEpochSecond(ts[it]).atZone(IST).toLocalDate() != lastDay }?.let { c[it] }
            ?: meta.d("chartPreviousClose")
        val dayChg = if (prev != null && prev > 0) Math.round((price - prev) / prev * 1000) / 10.0 else null
        val first = (pts.firstOrNull()?.get("c") as? Double) ?: price
        val hi = pts.maxOfOrNull { it["h"] as Double } ?: price; val lo = pts.minOfOrNull { it["l"] as Double } ?: price
        val chg = if (first > 0) Math.round((price - first) / first * 1000) / 10.0 else 0.0
        val sym = meta.get("symbol")?.asString.orEmpty().removeSuffix(".NS").removeSuffix(".BO")
        val name = (meta.get("longName") ?: meta.get("shortName"))?.takeIf { !it.isJsonNull }?.asString ?: sym
        val asOf = meta.get("regularMarketTime")?.asLong?.let { Instant.ofEpochSecond(it).atZone(IST).format(DateTimeFormatter.ofPattern("d MMM yyyy, h:mm a", Locale.ENGLISH)) }
        val index = meta.get("symbol")?.asString.orEmpty().startsWith("^")
        val unit = if (index) "" else "₹"
        fun p(x: Double) = unit + Fmt.price(x)
        val events = res.getAsJsonObject("events")?.let { ev ->
            (ev.getAsJsonObject("dividends")?.entrySet()?.map { (_, e) -> e.asJsonObject.let { d -> Event(day(d["date"].asLong), "Dividend", "Dividend ₹${Fmt.qty(d["amount"].asDouble)} a share", 0) } } ?: emptyList()) +
                (ev.getAsJsonObject("splits")?.entrySet()?.map { (_, e) -> e.asJsonObject.let { d -> Event(day(d["date"].asLong), "Split", "Split ${d["splitRatio"]?.asString ?: ""}".trim(), 0) } } ?: emptyList())
        }.orEmpty().sortedBy { it.date }
        return gson.toJson(mapOf(
            "summary" to "$name ($sym) last traded at ${p(price)}" + (dayChg?.let { ", ${if (it >= 0) "+" else "−"}${kotlin.math.abs(it)}% on the day" } ?: "") +
                (asOf?.let { " (as of $it IST)" } ?: "") + ". 52-week range ${meta.d("fiftyTwoWeekLow")?.let(::p) ?: "—"} to ${meta.d("fiftyTwoWeekHigh")?.let(::p) ?: "—"}. " +
                "Over ${label(period)}: ${if (chg >= 0) "+" else "−"}${kotlin.math.abs(chg)}%, high ${p(hi)}, low ${p(lo)}. Source: $QUOTE_NAME, may be delayed.",
            "symbol" to sym, "name" to name, "exchange" to (meta.get("fullExchangeName")?.asString ?: ""), "price" to price, "prev_close" to prev,
            "day_change_percent" to dayChg, "day_high" to meta.d("regularMarketDayHigh"), "day_low" to meta.d("regularMarketDayLow"),
            "high_52w" to meta.d("fiftyTwoWeekHigh"), "low_52w" to meta.d("fiftyTwoWeekLow"), "as_of" to asOf, "source" to QUOTE_NAME, "unit" to unit,
            "period" to (period ?: "6m"), "first" to first, "last" to price, "change_percent" to chg, "high" to hi, "low" to lo,
            "points" to pts, "events" to events.map { mapOf("date" to it.date.toString(), "kind" to it.kind, "title" to it.title) }))
    }

    private fun day(epoch: Long) = Instant.ofEpochSecond(epoch).atZone(IST).toLocalDate()
    private fun label(p: String?) = when (p?.lowercase()) { "1w" -> "1 week"; "1m" -> "1 month"; "3m" -> "3 months"; "1y" -> "1 year"; "5y" -> "5 years"; else -> "6 months" }

    // ------------------------------------------------------------------ events

    /** [source] is the citation number of the search result it came from (0 = the quote feed). */
    data class Event(val date: LocalDate, val kind: String, val title: String, val source: Int)

    private val MONTHS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
    private const val MON = """(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?"""
    private val DMY = Regex("""\b(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-–]\s*\d{1,2})?\s+$MON,?\s+(\d{4})\b""", RegexOption.IGNORE_CASE)
    private val MDY = Regex("""\b$MON\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-–]\s*\d{1,2})?,?\s+(\d{4})\b""", RegexOption.IGNORE_CASE)
    private val KINDS = listOf(
        "AGM" to Regex("""(?i)\b(agm|annual general meeting)\b"""),
        "Dividend" to Regex("""(?i)\b(dividend|record date|ex-date|ex-dividend)\b"""),
        "Bonus / split" to Regex("""(?i)\b(bonus|stock split|split)\b"""),
        "Results" to Regex("""(?i)\b(results?|earnings|q[1-4]\b|quarter(ly)?)"""),
        "Board meeting" to Regex("""(?i)\bboard\b.*\bmeeting\b|\bmeeting\b.*\bboard\b"""),
    )

    private fun date(d: String, mon: String, y: String): LocalDate? = runCatching {
        LocalDate.of(y.toInt(), MONTHS.indexOf(mon.lowercase().take(3)) + 1, d.toInt())
    }.getOrNull()?.takeIf { it.year in 2000..2100 }

    /** Dated company events mentioned in search snippets. Only dates that sit next to an event word are kept. */
    fun events(results: List<Result>): List<Event> {
        val out = mutableListOf<Event>()
        for (r in results) for (sentence in (r.title + ". " + r.snippet).split(Regex("""(?<=[.!?|])\s+"""))) {
            val kind = KINDS.firstOrNull { it.second.containsMatchIn(sentence) }?.first ?: continue
            val dates = DMY.findAll(sentence).mapNotNull { date(it.groupValues[1], it.groupValues[2], it.groupValues[3]) } +
                MDY.findAll(sentence).mapNotNull { date(it.groupValues[2], it.groupValues[1], it.groupValues[3]) }
            for (d in dates) if (out.none { it.date == d && it.kind == kind }) out += Event(d, kind, sentence.trim().take(120), r.n)
        }
        return out.sortedBy { it.date }
    }

    fun eventsJson(company: String, events: List<Event>, results: List<Result>, today: LocalDate = LocalDate.now(IST)): String {
        if (events.isEmpty() && results.isEmpty()) return gson.toJson(mapOf("error" to "Couldn't find events for $company on the web."))
        val fmt = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
        val recent = events.filter { it.date >= today.minusYears(2) }.takeLast(12)
        val next = recent.firstOrNull { it.date >= today }
        val last = recent.lastOrNull { it.date < today }
        val summary = buildString {
            append(company.uppercase()).append(": ")
            append(next?.let { "next dated event found is ${it.kind} on ${it.date.format(fmt)}" } ?: "no confirmed upcoming date was found on the web")
            last?.let { append("; most recent is ${it.kind} on ${it.date.format(fmt)}") }
            append(". Dates come from $QUOTE_NAME and web snippets — confirm on the exchange or company site.")
        }
        return gson.toJson(mapOf("summary" to summary, "company" to company.uppercase(), "today" to today.toString(),
            "events" to recent.map { mapOf("date" to it.date.toString(), "kind" to it.kind, "title" to it.title, "source" to it.source, "upcoming" to (it.date >= today)) },
            "results" to results.map { mapOf("n" to it.n, "title" to it.title, "site" to it.site, "snippet" to it.snippet, "url" to it.url, "date" to it.date) }))
    }
}

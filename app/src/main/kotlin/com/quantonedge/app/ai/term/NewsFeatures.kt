package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.StockOntology
import com.quantonedge.app.ai.data.News
import java.time.Instant
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/** The public news, regulator and filings feeds the phone reads (opt-in web). Each host is on [Hosts.ALLOWED]. */
object Feeds {
    data class Feed(val name: String, val url: String)
    const val ET = "economictimes.indiatimes.com"
    const val MINT = "www.livemint.com"
    const val BS = "www.business-standard.com"
    const val BL = "www.thehindubusinessline.com"
    const val CNBC = "www.cnbctv18.com"
    const val SEBI_HOST = "www.sebi.gov.in"
    const val BSE_HOST = "www.bseindia.com"
    const val AMFI_HOST = "portal.amfiindia.com"
    val HOSTS = setOf(ET, MINT, BS, BL, CNBC, SEBI_HOST, BSE_HOST, AMFI_HOST)

    /** Five market feeds, each checked live (all RSS 2.0, newest item under 1.5 h old when tested). */
    val NEWS = listOf(
        Feed("Economic Times", "https://$ET/markets/stocks/news/rssfeeds/2146843.cms"),
        Feed("Mint", "https://$MINT/rss/markets"),
        Feed("Business Standard", "https://$BS/rss/markets-106.rss"),
        Feed("BusinessLine", "https://$BL/markets/feeder/default.rss"),
        Feed("CNBC-TV18", "https://$CNBC/commonfeeds/v1/cne/rss/market.xml"),
    )
    /** SEBI's What's New list (its RSS is often empty; this page always has the latest 25). */
    val SEBI = Feed("SEBI", "https://$SEBI_HOST/sebiweb/home/HomeAction.do?doListingAll=yes")
    /** NSE's live announcements feed (no cookies needed), for when the announcements API is unavailable. */
    val NSE_FILINGS = Feed("NSE", "https://${com.quantonedge.app.ai.data.Bhavcopy.HOST}/content/RSS/Online_announcements.xml")
}

/** Shared news reading: fetch every feed the user's phone can reach, then fold, tag and link (all on the phone). */
internal object NewsRead {
    suspend fun stories(f: Fetch, max: Int = 40): List<News.Story> {
        val items = coroutineScope {
            Feeds.NEWS.map { feed -> async { runCatching { News.parse(f.get(feed.url), feed.name) }.getOrDefault(emptyList()) } }
                .map { it.await() }
        }.flatten().filterNot { com.quantonedge.app.ai.data.Filings.isCall(it.title) }          // the app never relays a buy/sell call
        val names = f.names()
        return News.stories(items, News.matcher(names), names.keys + f.watched.toSet(), max)
    }

    fun mover(s: News.Story, now: Instant, mine: Set<String>): Card.Row {
        val when_ = News.ago(s.item.published, now)
        val who = (listOf(s.item.source) + s.also).joinToString(", ")
        val inPort = s.tickers.any { it in mine }
        // the headline already links the companies it names; tag only the ones it doesn't
        val linked = com.quantonedge.app.ai.StockOntology.findInText(s.item.title).map { it.entity.symbol ?: it.entity.id }.toSet()
        val tick = s.tickers.filter { it !in linked }.take(3).joinToString(" · ")
        val meta = listOf(when_, who, tick).filter { it.isNotBlank() }.joinToString(" · ")
        val titlePrefix = s.item.title.take(36)
        val blurb = s.item.summary
            .replace("&nbsp;", " ").replace(Regex("\\s+"), " ").trim()
            .takeIf { it.length > 28 && !it.equals(s.item.title, true) && !it.startsWith(titlePrefix, true) && !it.startsWith("Related:") }
            ?.take(150)
        val sub = if (blurb != null) "$meta\n$blurb" else meta
        val badge = when {
            inPort -> "In Portfolio"
            s.tone > 0 -> "Positive"
            s.tone < 0 -> "Negative"
            else -> ""
        }
        val badgeTone = when {
            inPort -> "saffron"
            s.tone > 0 -> "up"
            s.tone < 0 -> "down"
            else -> ""
        }
        return Card.Row(
            title = s.item.title,
            sub = sub,
            value = "",
            tone = when (s.tone) { 1 -> "up"; -1 -> "down"; else -> "" },
            action = s.item.link.takeIf { it.startsWith("https://") } ?: s.tickers.firstOrNull()?.let { "/news $it" }.orEmpty(),
            badge = badge,
            badgeTone = badgeTone,
            pinned = inPort,
        )
    }

    /** The same story as one compact list row: the headline, then when and who on a single line (no blurb, no loosely matched tickers). */
    fun brief(s: News.Story, now: Instant, mine: Set<String>): Card.Row = mover(s, now, mine)
        .copy(sub = listOf(News.ago(s.item.published, now), (listOf(s.item.source) + s.also).joinToString(", ")).filter { it.isNotBlank() }.joinToString(" · "))

    private val IST = java.time.ZoneId.of("Asia/Kolkata")
    private val CLOCK = java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm")
    val TONE_LANES = listOf("Positive", "Neutral", "Negative")

    /**
     * Stories on a clock axis (IST) in three lanes by tone, for the "flowriver" chart: one mark per story, bigger when
     * more outlets carried it, ringed when it names one of [mine]. Stories without a publication time are left out.
     */
    fun river(stories: List<News.Story>, mine: Set<String>): List<Map<String, Any?>> = stories.mapNotNull { s ->
        val at = s.item.published ?: return@mapNotNull null
        mapOf("t" to at.atZone(IST).toLocalDateTime().format(CLOCK), "lane" to TONE_LANES[1 - s.tone], "tone" to when (s.tone) { 1 -> "up"; -1 -> "down"; else -> "flat" },
            "n" to 1 + s.also.size, "mine" to s.tickers.any { it in mine }, "label" to s.item.source + ": " + Flows.clip(s.item.title, 60))
    }
}

/**
 * /news [ENTITY] — multi-source, always-latest market & company news:
 *  - Market-wide: 5 Indian business RSS feeds, folded one story per event, tone-tagged, entity-linked.
 *  - Specific entity (listed stock, multi-word company, unlisted/IPO like Atomberg, or sector):
 *    resolves via [StockOntology], combines live Indian RSS feeds (matched by ticker + company aliases),
 *    live Yahoo Finance dated news, and recency-filtered DuckDuckGo web search so every answer has
 *    deep, fresh, dated coverage and zero dead-end follow-up pills.
 */
object NewsFeature : Feature {
    override val id = "news"; override val usage = "/news INFY"; override val group = Group.MARKET
    override val help = "Latest news from Indian business outlets, Yahoo Finance & web — works for any stock, IPO or company"
    override val method = "Headlines combine public RSS feeds of 5 Indian business outlets (ET, Mint, Business Standard, BusinessLine, CNBC-TV18), " +
        "Yahoo Finance live dated news, and recency-filtered web search when needed. Stories are deduplicated, sorted newest-first, tone-tagged, " +
        "and resolved through the phone's on-device stock ontology (supporting aliases, renames, sectors and IPO/unlisted companies)."
    override val visuals = listOf(
        Visual("flowriver", "News flow by tone, hour by hour", ArtifactCatalog.Family.NEWS,
            whenToUse = "See whether the day's market headlines lean positive or negative, and when the mood shifted",
            decision = "Whether the news flow is turning, and which story to read first",
            arg = "", keywords = listOf("news", "headlines", "sentiment", "tone", "mood", "today")),
    )
    override val triggers = listOf(Regex("""(?i)^((latest |today'?s |market |business )?(news|headlines)( today| now)?|what('s| is) in the news( today)?|any (market )?news)\??$"""))

    override suspend fun run(arg: String, f: Fetch): String {
        val rawQuery = arg.trim().removePrefix("@").trim()
        val now = Instant.now()
        val mine = f.holdings.map { it.name.uppercase() }.toSet()

        // ---- 1. Whole-market news ----
        if (rawQuery.isBlank()) {
            val all = NewsRead.stories(f)
            if (all.isEmpty()) return Card.error("Couldn't reach the news feeds just now.", "/news")
            val pos = all.count { it.tone > 0 }; val neg = all.count { it.tone < 0 }
            val yours = all.filter { s -> s.tickers.any { it in mine } }
            val outlets = all.map { it.item.source }.distinct()
            val c = Card("Market news · ${all.size} stories · ${outlets.size} outlets", "blue")
                .headline(when { pos > neg * 1.5 -> "Mostly upbeat"; neg > pos * 1.5 -> "Mostly downbeat"; else -> "Mixed" } + " headlines",
                    "$pos positive · $neg negative · ${all.size - pos - neg} neutral, from ${outlets.joinToString(", ")}")
            flow(c, all, mine)
            if (yours.isNotEmpty()) c.rows("About your holdings", yours.take(4).map { NewsRead.brief(it, now, mine) })
            c.rows("Latest", all.filter { it !in yours.take(4) }.take(8).map { NewsRead.brief(it, now, mine) })
            return c.note("Tone is a count of positive and negative words in the headline, not a judgement — tap any story to read it.")
                .sources(*outlets.toTypedArray()).put("links", all.take(12).map { it.item.link })
                .pills("/pulse", "/tape", "/radar", "/sebi", "/ipo")
                .json("${all.size} stories today ($pos positive, $neg negative). Top headlines: " + all.take(4).joinToString("; ") { it.item.title } + ". Sources: " + outlets.joinToString(", ") + ".")
        }

        // ---- 2. Entity-specific multi-source latest news (listed stock, IPO, unlisted company, or sector) ----
        val entity = StockOntology.resolve(rawQuery)
        val sym = when {
            entity?.type == StockOntology.EntityType.STOCK && entity.symbol != null -> entity.symbol
            entity != null -> null
            else -> f.resolve(rawQuery)
        }
        val displayName = when {
            entity != null -> entity.shortName
            sym != null -> sym
            else -> rawQuery
        }
        val matchPhrases = buildSet {
            add(StockOntology.norm(rawQuery))
            add(StockOntology.norm(displayName))
            entity?.let { e ->
                add(StockOntology.norm(e.name))
                e.aliases.forEach { if (it.length >= 4) add(it) }
            }
        }.filter { it.length >= 3 }

        val rssAndYahoo = coroutineScope {
            val rssAsync = async { NewsRead.stories(f, 60) }
            val yahooQuery = when {
                entity != null && entity.type != StockOntology.EntityType.STOCK -> "${entity.shortName} India"
                sym != null && entity != null -> "${entity.shortName} $sym stock NSE"
                sym != null -> "$sym stock NSE India"
                else -> rawQuery
            }
            val yahooAsync = async { runCatching { f.newsItems(yahooQuery) }.getOrDefault(emptyList()) }
            val namesAsync = async { f.names() }
            Triple(rssAsync.await(), yahooAsync.await(), namesAsync.await())
        }

        val (allRss, yahooItems, names) = rssAndYahoo
        val matcher = News.matcher(names)
        val knownSyms = names.keys + f.watched.toSet()

        // Match RSS stories by exact ticker OR by entity name/alias in headline/summary
        val rssHits = allRss.filter { s ->
            (sym != null && sym in s.tickers) ||
                StockOntology.norm(s.item.title + " " + s.item.summary).let { hay ->
                    matchPhrases.any { p -> hay.contains(p) }
                }
        }
        // Convert relevant live news items (Google News RSS + Yahoo) into Stories, filtering out SEO quote-page junk
        val yahooRelevant = yahooItems
            .filterNot { News.isSeoQuotePage(it.title) || com.quantonedge.app.ai.data.Filings.isCall(it.title) }
            .filter { it ->
                val hay = StockOntology.norm(it.title + " " + it.summary)
                (sym != null && hay.contains(sym.lowercase())) || matchPhrases.any { p -> hay.contains(p) } || yahooItems.size <= 5
            }
        val yahooStories = News.stories(yahooRelevant, matcher, knownSyms, max = 10)
        // Combine RSS + Yahoo and deduplicate newest-first
        val combinedItems = (rssHits.map { it.item } + yahooStories.map { it.item })
        val mergedStories = News.stories(combinedItems, matcher, knownSyms, max = 12)

        // When RSS + Yahoo have fewer than 4 stories, always enrich with recency-filtered web news search!
        val webResults = if (mergedStories.size < 4) {
            val searchPrompt = when {
                entity?.type == StockOntology.EntityType.IPO || entity?.type == StockOntology.EntityType.COMPANY ->
                    "${entity.shortName} India latest news IPO revenue ${f.today.year}"
                entity?.type == StockOntology.EntityType.SECTOR ->
                    "${entity.name} sector India stocks latest news ${f.today.year}"
                sym != null -> "${entity?.shortName ?: sym} $sym share latest news ${f.today.year}"
                else -> "$rawQuery India latest news ${f.today.year}"
            }
            runCatching { f.search(searchPrompt) }.getOrDefault(emptyList())
        } else emptyList()

        if (mergedStories.isEmpty() && webResults.isEmpty()) {
            val fallbackPills = entityPills(entity, sym, displayName)
            return Card.error("No recent news found for $displayName right now.", *fallbackPills.toTypedArray())
        }

        val label = if (sym != null && entity != null && !entity.shortName.equals(sym, true)) "${entity.shortName} ($sym)" else displayName
        val pos = mergedStories.count { it.tone > 0 }
        val neg = mergedStories.count { it.tone < 0 }
        val totalCount = mergedStories.size + webResults.size
        val accent = when {
            pos > neg -> "green"
            neg > pos -> "saffron"
            entity?.type == StockOntology.EntityType.IPO || entity?.type == StockOntology.EntityType.COMPANY -> "teal"
            else -> "blue"
        }

        val headlineText = when {
            mergedStories.isNotEmpty() && pos > neg -> "Upbeat recent coverage"
            mergedStories.isNotEmpty() && neg > pos -> "Cautious / negative coverage"
            mergedStories.isNotEmpty() -> "$totalCount latest updates"
            else -> "${webResults.size} latest web stories"
        }
        val subLine = buildList {
            if (entity?.status?.isNotBlank() == true) add(entity.status.replace('_', ' '))
            entity?.sector?.let { add(it) }
            if (mergedStories.isNotEmpty()) add("${mergedStories.size} live news ($pos pos · $neg neg)")
            if (webResults.isNotEmpty()) add("${webResults.size} web reports")
        }.joinToString(" · ")

        val card = Card("$label · latest news", accent).headline(headlineText, subLine)
        if (mergedStories.count { it.item.published != null } >= 3) flow(card, mergedStories, mine)
        if (mergedStories.isNotEmpty()) {
            card.rows(if (webResults.isNotEmpty()) "Live news feeds" else null, mergedStories.take(8).map { NewsRead.brief(it, now, mine) })
        }
        if (webResults.isNotEmpty()) {
            val webRows = webResults.take(if (mergedStories.isEmpty()) 6 else 4).map { r ->
                val meta = listOf(r.date, r.site).filter { it.isNotBlank() }.joinToString(" · ")
                val body = listOf(meta, Flows.clip(r.snippet, 120)).filter { it.isNotBlank() }.joinToString("\n")
                Card.Row(r.title, body, "", "", action = r.url.takeIf { it.startsWith("https://") }.orEmpty())
            }
            card.rows(if (mergedStories.isNotEmpty()) "Latest from the web" else null, webRows)
        }

        val peers = entity?.let { StockOntology.peersOf(it, 4) }.orEmpty()
        if (peers.isNotEmpty() && entity?.type != StockOntology.EntityType.STOCK) {
            card.note("${entity?.name ?: displayName} is ${entity?.status?.lowercase()?.replace('_', ' ') ?: "not yet NSE-listed"} in ${entity?.sector ?: "its sector"}. Listed NSE peers: ${peers.joinToString(", ")}. Tap any stock or story to explore.")
        } else {
            card.note("Sorted newest-first across live feeds and web search. Tap any headline to read or any entity to drill deeper.")
        }

        val srcs = (mergedStories.map { it.item.source } + (if (webResults.isNotEmpty()) listOf("Web search") else emptyList())).distinct()
        val links = (mergedStories.map { it.item.link } + webResults.map { it.url }).filter { it.isNotBlank() }.take(12)
        val pills = entityPills(entity, sym, displayName)

        // Rich multi-point summary so the takeaway & model synthesis have real depth and dates
        val summaryBits = buildList {
            mergedStories.take(3).forEach { s ->
                val age = News.ago(s.item.published, now).let { if (it.isNotBlank()) " ($it)" else "" }
                add("${s.item.title}$age [${s.item.source}]")
            }
            if (size < 3) {
                webResults.take(4 - size).forEach { r ->
                    val d = if (r.date.isNotBlank()) " (${r.date})" else ""
                    val snip = r.snippet.take(140).trimEnd(' ', '.', '…')
                    add("${r.title}$d — $snip")
                }
            }
        }
        val summary = buildString {
            append("Latest news on $label (${f.today}): ")
            append(summaryBits.joinToString(" • "))
            if (peers.isNotEmpty() && sym == null) append(". Listed sector peers: ${peers.joinToString(", ")}.")
        }
        return card.sources(*srcs.toTypedArray()).put("links", links).put("entity", entity?.id ?: sym ?: displayName)
            .pills(*pills.toTypedArray()).json(summary)
    }

    /** The stories as a river on a clock axis, one lane per tone. Drawn only when at least two stories carry a time. */
    private fun flow(card: Card, stories: List<News.Story>, mine: Set<String>) {
        val marks = NewsRead.river(stories, mine)
        if (marks.size < 2) return
        val folded = stories.any { it.also.isNotEmpty() }
        card.viz("flowriver", 190, mapOf("lanes" to NewsRead.TONE_LANES, "yLabel" to "Tone of the headline", "xLabel" to "Time published (IST)",
            "sizeLabel" to (if (folded) "Bigger = more outlets" else null), "points" to marks),
            "Each mark is one story at the time it was published, in the lane of its headline's tone; the figure at the right is the lane's total" +
                (if (folded) "; a bigger mark was carried by more outlets" else "") + (if (mine.isNotEmpty()) "; a ringed mark names one of your holdings" else "") + ". Tap a mark for the headline.")
    }

    private fun entityPills(entity: StockOntology.Entity?, sym: String?, displayName: String): List<String> = when {
        sym != null -> listOf("/announcements $sym", "/events $sym", "/health $sym", "/chart $sym 1m", "/peers $sym")
        entity != null && (entity.type == StockOntology.EntityType.IPO || entity.type == StockOntology.EntityType.COMPANY) -> {
            val q = entity.shortName
            val peers = StockOntology.peersOf(entity, 3)
            listOfNotNull(
                "/gmp $q",
                "/web $q India IPO valuation financials latest",
                if (peers.size >= 2) "/compare ${peers.take(3).joinToString(" ")}" else null,
                entity.sector?.let { "/sector $it" },
                "/ipo",
            )
        }
        entity?.type == StockOntology.EntityType.SECTOR -> listOf("/sector ${entity.name}", "/peers ${entity.name}", "/sectorboard", "/pulse")
        else -> listOf("/web $displayName India latest analysis", "/ipo", "/news")
    }
}

package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.data.Filings
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.News
import com.quantonedge.app.ai.data.Panel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

/**
 * /tape [filter] — the market's signal wire: stocks whose day stood out against their own history, high-delivery
 * sessions, bulk and block deals, fresh exchange filings and news, with the user's holdings and watched stocks first.
 * A strip chart lines the measures up per stock, so a stock named by several kinds of signal is easy to spot.
 */
object TapeFeedFeature : Feature {
    override val id = "tape"
    override val usage = "/tape"
    override val help = "Live market anomaly & signal wire: volume spikes, delivery surges, block deals & filings"
    override val group = Group.MARKET
    override val needsWeb = false
    override val method = "Five wires merged on the phone. From your NSE history: stocks whose latest day stood out against their own past (volume 4× its 20-day median, " +
        "a 3.5-sigma move, a 7-session streak, or a 52-week high on double volume). With web on: NSE's delivery file for the latest session (listed companies with ₹50 Cr " +
        "or more traded and at least 62% of traded shares delivered; exchange-traded funds are left out), NSE's bulk and block deal files, NSE and BSE filing feeds from the last three days, and five news outlets. " +
        "Your holdings and watched stocks are matched on the phone and listed first; the rest are ordered by the size of the signal. The strip chart shows, per stock, " +
        "the day's price change, volume against its 20-day median, delivery share, disclosed deal buying minus selling, and how many filings and stories name it."
    override val visuals = listOf(
        Visual("tapestrip", "Signal strip: every wire, stock by stock", ArtifactCatalog.Family.MICRO,
            whenToUse = "See which stocks are named by several signals at once: price, volume, delivery, deals, filings, news",
            decision = "Which stock on today's tape deserves the first closer look",
            arg = "", keywords = listOf("tape", "signals", "volume spike", "delivery", "bulk deal", "unusual", "anomaly", "wire")),
    )
    override val triggers = listOf(
        Regex("""(?i)^(live )?(market )?(tape|feed|wire|stream|radar feed|anomaly feed|what('s| is) bubbling( up)?|trending anomalies)\??$"""),
        Regex("""(?i)^tape\s+(?<sym>[A-Za-z0-9&\-]+)$"""),
    )

    private val NICE_DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    private fun niceDate(d: LocalDate) = d.format(NICE_DAY)
    private fun titleCaseClient(s: String): String {
        val clean = Flows.clip(s.trim(), 42)
        if (clean.isBlank()) return "Client not named"
        return clean.lowercase().split(' ').joinToString(" ") { w ->
            when (w) {
                "llc", "llp", "ltd", "ltd.", "inc", "inc.", "vcc", "amc", "etf", "fpi", "dii", "fii", "nse", "bse" -> w.uppercase()
                "of", "and", "for", "the", "in" -> w
                else -> w.replaceFirstChar { it.uppercase() }
            }
        }
    }

    data class PulsePost(
        val badge: String,
        val badgeTone: String,
        val title: String,
        val detail: String,
        val value: String,
        val tone: String,
        val heat: Double,
        val proseLine: String,
        val symbol: String? = null,
        val mine: Boolean = false,
        val action: String = "",
        val category: String = "wire",
    )

    /** One exchange filing or notice on the wire. [rank]: its place in [Filings.ORDER] (lower = scanned first). */
    private class Filed(val exchange: String, val kind: String, val symbol: String?, val title: String, val detail: String, val date: LocalDate?, val link: String, val rank: Int)
    private class Wires(val panel: Panel?, val delivery: Pair<LocalDate, List<ExchangeFeeds.DeliveryRow>>?, val deals: List<ExchangeFeeds.CsvDeal>,
                        val filed: List<Filed>, val stories: List<News.Story>, val listed: Set<String>)

    /** Only filings and notices dated in the last three days count as "on the wire"; an old or undated feed item is not a signal. */
    private const val FRESH_DAYS = 3L
    private const val DELIVERY_FLOOR = 62.0
    private const val TURNOVER_FLOOR_CR = 50.0
    private val ROUTINE_FROM = Filings.ORDER.indexOf("Meetings & calls")

    private suspend fun wires(f: Fetch): Wires = coroutineScope {
        val panel = async { runCatching { f.market(260) }.getOrNull() }
        val names = f.names()
        if (!f.webOn) return@coroutineScope Wires(panel.await(), null, emptyList(), emptyList(), emptyList(), names.keys)
        val delivery = async { runCatching { ExchangeFeeds.latestDelivery(f) }.getOrNull() }
        val bulk = async { runCatching { ExchangeFeeds.parseDealsCsv(f.get(ExchangeFeeds.BULK_CSV_URL), "Bulk") }.getOrDefault(emptyList()) }
        val block = async { runCatching { ExchangeFeeds.parseDealsCsv(f.get(ExchangeFeeds.BLOCK_CSV_URL), "Block") }.getOrDefault(emptyList()) }
        val announced = async { runCatching { f.get(ExchangeFeeds.NSE_ANNOUNCEMENTS_RSS) }.getOrDefault("") }
        val insider = async { runCatching { ExchangeFeeds.parseExchangeRss(f.get(ExchangeFeeds.NSE_INSIDER_RSS), "NSE", "Insider", 10) }.getOrDefault(emptyList()) }
        val notices = async { runCatching { ExchangeFeeds.parseExchangeRss(f.get(ExchangeFeeds.BSE_NOTICES_RSS), "BSE", "Notice", 8) }.getOrDefault(emptyList()) }
        val news = async { runCatching { NewsRead.stories(f, 18) }.getOrDefault(emptyList()) }
        val byName = names.entries.associate { News.key(it.value) to it.key }
        // the feed's file names start with the symbol for a PDF and with the form's code for XBRL ("AIATOP_…"): only a listed symbol counts
        fun symbolOf(fromFeed: String?, company: String) = fromFeed?.takeIf { names.isEmpty() || it in names } ?: byName[News.key(company)]
        val since = f.today.minusDays(FRESH_DAYS)
        fun fresh(d: LocalDate?) = d != null && !d.isBefore(since)
        val filings = Filings.parseNse(announced.await(), byName).map { x -> val sym = symbolOf(x.symbol, x.company)
            Filed("NSE", x.category, sym, "${sym ?: x.company} — ${x.subject.ifBlank { x.category }}", Flows.gist(x.text), x.at?.toLocalDate(), x.link, Filings.ORDER.indexOf(x.category)) }
        val trades = insider.await().map { x -> val sym = symbolOf(x.symbol, x.title)
            Filed("NSE", "Insider", sym, "${sym ?: x.title} — insider trading disclosure", x.description, Flows.date(x.pubDate), x.link, -1) }
        val bse = notices.await().map { x -> Filed("BSE", "Notice", x.symbol, x.title.replace(Regex("""^\s*[-:|]+\s*"""), ""), x.description, Flows.date(x.pubDate), x.link, ROUTINE_FROM) }
        Wires(panel.await(), delivery.await(), (block.await() + bulk.await()).sortedByDescending { it.valueCr }, (trades + filings + bse).filter { fresh(it.date) }, news.await(), names.keys)
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val rawFilter = arg.trim().removePrefix("@")
        val mode = rawFilter.lowercase()
        val onlyFolio = mode in setOf("folio", "portfolio", "mine", "holdings")
        val onlyDeals = mode in setOf("deals", "delivery", "flows", "blocks")
        val onlyFilings = mode in setOf("filings", "bse", "nse", "insider")
        val stockSym = if (rawFilter.isNotBlank() && !onlyFolio && !onlyDeals && !onlyFilings) {
            f.resolve(rawFilter) ?: rawFilter.uppercase()
        } else null

        val mine = (f.holdings.map { it.name.uppercase() } + f.watched.map { it.uppercase() }).toSet()
        val now = Instant.now()
        val posts = mutableListOf<PulsePost>()
        val usedSources = linkedSetOf<String>()
        val w = wires(f)

        // 1. A day that stood out against the stock's own history (local NSE market pack)
        w.panel?.let { panel ->
            val day = niceDate(panel.dates.last())
            val anomalies = runCatching { Market.anomalies(panel, max = 14) }.getOrDefault(emptyList())
            if (anomalies.isNotEmpty()) usedSources += "NSE (your copy)"
            anomalies.forEach { a ->
                val isMine = a.symbol in mine
                posts += PulsePost(
                    badge = a.kind,
                    badgeTone = if (a.move >= 0) "up" else "down",
                    title = "${a.symbol} — ${a.detail}",
                    detail = "Price change on $day at right · measured against its own history",
                    value = N.pct(a.move * 100),
                    tone = N.tone(a.move),
                    heat = (a.score * 18.0).coerceIn(30.0, 95.0) + if (isMine) 50.0 else 0.0,
                    proseLine = "${a.symbol}: ${a.kind.lowercase()}, ${a.detail} (${N.pct(a.move * 100)})",
                    symbol = a.symbol,
                    mine = isMine,
                    action = "/why ${a.symbol}",
                    category = "anomaly",
                )
            }
        }

        // 2. Sessions where most of the traded shares were taken into delivery (NSE delivery file)
        w.delivery?.let { (day, rows) ->
            usedSources += "NSE delivery file"
            // the file also lists exchange-traded and liquid funds, which settle by delivery as a matter of course: only listed companies count
            rows.filter { it.turnoverCr >= TURNOVER_FLOOR_CR && (it.symbol in mine || it.symbol == stockSym || (it.deliveryPct >= DELIVERY_FLOOR && (w.listed.isEmpty() || it.symbol in w.listed))) }
                .sortedWith(compareByDescending<ExchangeFeeds.DeliveryRow> { it.symbol in mine || it.symbol == stockSym }
                    .thenByDescending { it.deliveryPct * (1.0 + kotlin.math.ln(it.turnoverCr.coerceAtLeast(1.0)) / 10.0) })
                .take(8)
                .forEach { r ->
                    val isMine = r.symbol in mine
                    val dpStr = String.format(Locale.US, "%.1f", r.deliveryPct)
                    val turnStr = N.num(r.turnoverCr, 0)
                    posts += PulsePost(
                        badge = if (r.deliveryPct >= DELIVERY_FLOOR) "High delivery" else "Delivery",
                        badgeTone = "blue",
                        title = "${r.symbol} — $dpStr% of traded shares delivered",
                        detail = "₹$turnStr Cr turnover · closed at ₹${N.num(r.close)} (${N.pct(r.changePct)}) on ${niceDate(day)}",
                        value = "Delivery $dpStr%",
                        tone = "",
                        heat = (r.deliveryPct * 0.95).coerceIn(45.0, 90.0) + if (isMine) 45.0 else 0.0,
                        proseLine = "${r.symbol}: $dpStr% of traded shares delivered on ₹$turnStr Cr turnover (${niceDate(day)})",
                        symbol = r.symbol,
                        mine = isMine,
                        action = "/delivery ${r.symbol}",
                        category = "deals",
                    )
                }
        }

        // 3. Bulk and block deals (NSE deal files)
        if (w.deals.isNotEmpty()) {
            usedSources += "NSE bulk & block deals"
            w.deals.take(10).forEach { d ->
                val isMine = d.symbol in mine
                val sideWord = if (d.buy) "bought" else "sold"
                val crStr = "₹${String.format(Locale.US, "%.1f", d.valueCr)} Cr"
                val clientNice = titleCaseClient(d.client)
                posts += PulsePost(
                    badge = "${d.kind} ${if (d.buy) "Buy" else "Sell"}",
                    badgeTone = if (d.buy) "up" else "down",
                    title = "${d.symbol} — $clientNice",
                    detail = "${sideWord.replaceFirstChar { it.uppercase() }} ${Flows.count(d.qty.toDouble())} shares at ₹${N.num(d.price)} · ${Flows.date(d.date)?.let(::niceDate) ?: d.date}",
                    value = crStr,
                    tone = if (d.buy) "up" else "down",
                    heat = (60.0 + d.valueCr.coerceAtMost(200.0) * 0.2) + (if (d.kind == "Block") 12.0 else 0.0) + if (isMine) 50.0 else 0.0,
                    proseLine = "${d.symbol}: $crStr ${d.kind.lowercase()} deal, $sideWord by $clientNice",
                    symbol = d.symbol,
                    mine = isMine,
                    action = "/deals ${d.symbol}",
                    category = "deals",
                )
            }
        }

        // 4. Fresh NSE filings that investors scan for, insider disclosures and BSE notices
        val scanned = w.filed.filter { it.rank < ROUTINE_FROM }.sortedWith(compareBy<Filed> { it.rank }.thenByDescending { it.date }).take(9) +
            w.filed.filter { it.kind == "Notice" }.take(4)
        if (scanned.isNotEmpty()) {
            usedSources += scanned.map { "${it.exchange} filings" }.distinct()
            scanned.forEach { x ->
                val isMine = x.symbol != null && x.symbol in mine
                posts += PulsePost(
                    badge = when (x.kind) { "Insider" -> "Insider Trade"; "Notice" -> "${x.exchange} Notice"; else -> x.kind },
                    badgeTone = "violet",
                    title = x.title,
                    detail = listOfNotNull(x.exchange, x.date?.let(::niceDate), x.detail.take(110).takeIf { it.isNotBlank() }).joinToString(" · "),
                    value = "",
                    tone = "",
                    heat = (when (x.kind) { "Insider" -> 72.0; "Notice" -> 50.0; else -> 64.0 - x.rank }) + if (isMine) 45.0 else 0.0,
                    proseLine = "${x.exchange} ${if (x.kind == "Notice") "notice" else "filing"}: ${x.title.take(64)}",
                    symbol = x.symbol,
                    mine = isMine,
                    action = x.link.takeIf { it.startsWith("https://") } ?: x.symbol?.let { "/why $it" }.orEmpty(),
                    category = "filings",
                )
            }
        }

        // 5. Headlines from the business outlets
        if (w.stories.isNotEmpty()) {
            usedSources += w.stories.take(8).map { it.item.source }.distinct()
            w.stories.take(8).forEach { s ->
                val hitMine = s.tickers.any { it in mine }
                val mainSym = s.tickers.firstOrNull()
                posts += PulsePost(
                    badge = when (s.tone) { 1 -> "News · positive"; -1 -> "News · negative"; else -> "News" },
                    badgeTone = when (s.tone) { 1 -> "up"; -1 -> "down"; else -> "blue" },
                    title = s.item.title,
                    detail = listOf((listOf(s.item.source) + s.also).joinToString(", "), News.ago(s.item.published, now)).filter { it.isNotBlank() }.joinToString(" · "),
                    value = "",
                    tone = "",
                    heat = (52.0 + s.also.size * 10.0 + abs(s.tone) * 6.0) + if (hitMine) 45.0 else 0.0,
                    proseLine = s.item.title,
                    symbol = mainSym,
                    mine = hitMine,
                    action = s.item.link.takeIf { it.startsWith("https://") } ?: mainSym?.let { "/news $it" }.orEmpty(),
                    category = "wire",
                )
            }
        }

        val filtered = posts.filter { p ->
            when {
                onlyFolio -> p.mine
                onlyDeals -> p.category == "deals"
                onlyFilings -> p.category == "filings"
                stockSym != null -> p.symbol.equals(stockSym, true) || p.title.contains(stockSym, true) || p.detail.contains(stockSym, true)
                else -> true
            }
        }.sortedByDescending { it.heat }

        if (filtered.isEmpty()) {
            val hint = when {
                !f.webOn -> "Web access is currently off and no local anomalies matched. Enable Web in Tools or run Sync all data."
                onlyFolio -> "None of your portfolio holdings or watched stocks has an anomaly, a bulk or block deal, or a fresh filing on the wire."
                stockSym != null -> "No anomaly, bulk or block deal, or fresh exchange filing on the wire for $stockSym right now."
                else -> "Could not load live signals right now. Check your connection or tap Sync all data."
            }
            return Card.error(hint, "/tape")
        }

        val mineCount = filtered.count { it.mine }
        val spikeCount = filtered.count { it.category == "anomaly" }
        val dealCount = filtered.count { it.category == "deals" }
        val filingCount = filtered.count { it.category == "filings" }
        val storyCount = filtered.count { it.category == "wire" }
        val filterLabel = when {
            onlyFolio -> "Portfolio signal wire"
            onlyDeals -> "Deals & delivery wire"
            onlyFilings -> "NSE & BSE filings wire"
            stockSym != null -> "$stockSym live wire"
            else -> "Live market tape"
        }

        val card = Card("$filterLabel · ${filtered.size} signals", "blue")
            .headline("${filtered.size} signals on the tape",
                listOfNotNull(
                    if (mineCount > 0) "$mineCount in your stocks" else null,
                    if (spikeCount > 0) "$spikeCount price & volume" else null,
                    if (dealCount > 0) "$dealCount deals & delivery" else null,
                    if (filingCount > 0) "$filingCount filings" else null,
                    if (storyCount > 0) "$storyCount stories" else null,
                ).joinToString(" · "))
        val strip = strip(filtered, w, mine)
        strip?.let { card.viz("tapestrip", it.height, it.data, it.caption) }

        fun toRow(p: PulsePost) = Card.Row(
            title = p.title,
            sub = p.detail,
            value = p.value,
            tone = p.tone,
            action = p.action,
            badge = p.badge,
            badgeTone = p.badgeTone,
            pinned = p.mine,
        )

        val pinned = filtered.filter { it.mine }.take(5)
        // the largest few of every kind of signal, so one busy wire (a day of matched bulk deals) cannot crowd the others off the card
        val left = filtered.filterNot { it in pinned }
        val kinds = left.groupBy(::kind)
        val rest = kinds.values.flatMap { it.take(maxOf(2, 8 / kinds.size)) }.sortedByDescending { it.heat }
        if (pinned.isNotEmpty() && !onlyFolio) {
            card.rows("Your holdings & watchlist", pinned.map(::toRow))
        }
        card.rows(if (kinds.size > 1) "Largest of each kind of signal" else "Largest signals",
            (if (onlyFolio) filtered.take(12) else rest).map(::toRow))

        val leadLines = filtered.take(3).joinToString("; ") { it.proseLine }
        return card.note("Your stocks come first; then the largest few of each kind of signal, biggest first (volume multiple, deal value, delivery share). A signal says a day was unusual, not what follows. Tap an item to look closer.")
            .sources(*usedSources.ifEmpty { setOf("On-Device") }.toTypedArray())
            .pills(*listOfNotNull((strip?.lead ?: filtered.firstOrNull { it.symbol != null && it.category != "wire" }?.symbol)?.let { "/why $it" },
                "/tape deals", "/tape filings", "/tape folio", "/partoi").toTypedArray())
            .json("$filterLabel: ${filtered.size} signals ($mineCount in your stocks). Largest: $leadLines.")
    }

    private class Strip(val data: Map<String, Any?>, val caption: String, val height: Int, val lead: String)

    /** Which wire a post came from: price & volume, deals, delivery, filings or news. */
    private fun kind(p: PulsePost) = if (p.action.startsWith("/delivery")) "delivery" else p.category

    /** Volume on the panel's last day against the median of the 20 sessions before it — the same measure the anomaly scan uses. */
    private fun volumeMultiple(p: Panel, s: Int): Double? {
        val d = p.days - 1
        val today = p.volume[s][d].takeIf { !it.isNaN() } ?: return null
        val past = (maxOf(0, d - 20) until d).map { p.volume[s][it] }.filter { !it.isNaN() }.sorted()
        val median = past.getOrNull(past.size / 2)?.takeIf { it > 0f } ?: return null
        return (today / median).toDouble()
    }

    /** Up to ten stocks on the tape, each with every measure the wires hold for it. Null when fewer than two stocks carry a signal. */
    private fun strip(posts: List<PulsePost>, w: Wires, mine: Set<String>): Strip? {
        // a row needs an exchange signal; a headline alone does not put a stock on the strip (names in headlines are matched loosely)
        val named = posts.filter { it.symbol != null && it.category != "wire" }.groupBy { it.symbol!!.uppercase() }
        val picked = named.entries.sortedWith(compareByDescending<Map.Entry<String, List<PulsePost>>> { it.key in mine }
            .thenByDescending { e -> e.value.map(::kind).distinct().size }.thenByDescending { e -> e.value.maxOf { it.heat } }).take(10)
        if (picked.size < 2) return null
        val day = w.delivery?.first
        val delivered = w.delivery?.second.orEmpty().associateBy { it.symbol }
        // the volume multiple is only shown when the phone's history ends on the same session as the delivery file
        val panel = w.panel?.takeIf { day == null || it.dates.last() == day }
        val deals = w.deals.groupBy { it.symbol }
        val filed = w.filed.mapNotNull { it.symbol }.groupingBy { it }.eachCount()
        val told = w.stories.flatMap { it.tickers.distinct() }.groupingBy { it }.eachCount()
        class Col(val spec: Map<String, Any?>, val value: (String) -> Double?)
        val cols = listOf(
            Col(mapOf("label" to "Move", "sub" to "% day", "unit" to "%", "signed" to true, "name" to "Day's price change")) { sym ->
                delivered[sym]?.changePct ?: panel?.let { p -> p.of(sym)?.let { s -> p.ret[s][p.days - 1].takeIf { !it.isNaN() }?.let { it * 100.0 } } } },
            Col(mapOf("label" to "Vol", "sub" to "× usual", "unit" to "×", "color" to "blue", "name" to "Volume against its 20-day median")) { sym ->
                panel?.let { p -> p.of(sym)?.let { volumeMultiple(p, it) } } },
            Col(mapOf("label" to "Deliv", "sub" to "% taken", "unit" to "%", "color" to "saffron", "name" to "Traded shares taken into delivery")) { sym -> delivered[sym]?.deliveryPct },
            Col(mapOf("label" to "Deals", "sub" to "net ₹ Cr", "unit" to "₹ Cr", "signed" to true, "name" to "Disclosed bulk & block buying minus selling")) { sym ->
                deals[sym]?.sumOf { if (it.buy) it.valueCr else -it.valueCr } },
            Col(mapOf("label" to "Filings", "sub" to "on wire", "unit" to "", "color" to "violet", "name" to "Fresh exchange filings")) { sym -> filed[sym]?.toDouble() },
            Col(mapOf("label" to "News", "sub" to "stories", "unit" to "", "color" to "pink", "name" to "Stories naming it")) { sym -> told[sym]?.toDouble() },
        )
        val table = picked.map { (sym, _) -> cols.map { c -> c.value(sym)?.takeIf { it.isFinite() }?.let { Flows.round(it, 2) } } }
        val live = cols.indices.filter { j -> table.any { it[j] != null } }
        if (live.isEmpty()) return null
        val rows = picked.mapIndexed { i, (sym, list) -> mapOf("label" to sym, "mine" to (sym in mine), "cells" to live.map { table[i][it] }, "note" to list.maxByOrNull { it.heat }?.proseLine?.removePrefix("$sym: ")?.replaceFirstChar { it.uppercase() }) }
        val asOf = (day ?: w.panel?.dates?.last())?.let { " Session: ${niceDate(it)}." }.orEmpty()
        return Strip(mapOf("rowLabel" to "Stock", "cols" to live.map { cols[it].spec }, "rows" to rows),
            "One row per stock on the tape: your stocks first, then those named by the most kinds of signal. Each column has its own unit and its own bar scale; " +
                "a dot means the wires hold nothing for that stock.$asOf Tap a cell.",
            38 + rows.size * 26, picked.first().key)
    }
}

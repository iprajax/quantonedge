package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.data.Filings
import com.quantonedge.app.ai.data.News
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.format.DateTimeFormatter

private val DMY = DateTimeFormatter.ofPattern("dd-MM-yyyy")
private val CLOCK = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm")
private val HOUR = DateTimeFormatter.ofPattern("d MMM HH:mm", java.util.Locale.ENGLISH)
private val WINDOW_FROM = DateTimeFormatter.ofPattern("EEE d MMM, HH:mm", java.util.Locale.ENGLISH)

/** /sebi [circulars|orders|press|consultation] — the regulator's latest: circulars, orders, press releases, consultation papers. */
object SebiFeature : Feature {
    override val id = "sebi"; override val usage = "/sebi"; override val group = Group.MARKET
    override val help = "SEBI's latest: circulars, orders, press releases and consultation papers, by type"
    override val method = "Read from SEBI's own What's New list on sebi.gov.in (the 25 newest items: date, type, title, link), fetched by this phone. " +
        "Nothing about you is sent. Tap an item to read it on SEBI's site."
    override val visuals = listOf(
        Visual("flowriver", "SEBI notices by type and day", ArtifactCatalog.Family.SURVEILLANCE,
            whenToUse = "See what the regulator published this week: orders, circulars, public issues, by day",
            decision = "Whether there is a new rule or order worth reading today",
            arg = "", keywords = listOf("sebi", "regulator", "circular", "order", "rules", "notices")),
    )
    override val triggers = listOf(Regex("""(?i)^((latest |new )?sebi( news| updates?| circulars?| orders?| rules?)?|what('s| is) new (at|from) sebi|regulator updates?)\??$"""))

    /** How many types the chart gives a lane to; the rest stay in the list. */
    private const val LANES = 8

    override suspend fun run(arg: String, f: Fetch): String {
        val all = runCatching { Filings.parseSebi(f.get(Feeds.SEBI.url)) }.getOrDefault(emptyList())
        if (all.isEmpty()) return Card.error("Couldn't read SEBI's What's New list just now.", "/sebi")
        val want = arg.trim().lowercase()
        val list = if (want.isBlank()) all else all.filter { it.category.lowercase().startsWith(want.take(5)) }.ifEmpty { all }
        val counts = all.groupingBy { it.category }.eachCount().entries.sortedByDescending { it.value }
        val newest = all.mapNotNull { it.date }.maxOrNull()
        val oldest = all.mapNotNull { it.date }.minOrNull()
        val card = Card("SEBI · what's new" + (newest?.let { " · ${Sec.d(it)}" } ?: ""), "violet")
            .headline("${all.size} latest from the regulator", counts.take(4).joinToString(" · ") { "${it.value} ${it.key.lowercase()}" })
        // one mark per type per day, sized by how many items SEBI published that day
        val lanes = counts.take(LANES).map { it.key }
        val marks = all.filter { it.date != null && it.category in lanes }.groupBy { it.date!! to it.category }.map { (k, items) ->
            mapOf("t" to k.first.toString(), "lane" to k.second, "n" to items.size, "label" to Flows.clip(items.first().title, 60) + if (items.size > 1) " +${items.size - 1} more" else "") }
        if (marks.isNotEmpty()) card.viz("flowriver", 56 + lanes.size * 26, mapOf("lanes" to lanes, "yLabel" to "Type", "xLabel" to "Date published", "sizeLabel" to "Bigger = more that day", "points" to marks),
            "Each mark is one type of item on the day SEBI published it; a bigger mark with a number means several that day. The figure at the right is the type's total" +
                (if (counts.size > lanes.size) " (the ${lanes.size} most frequent of ${counts.size} types)" else "") + ". Tap a mark.")
        return card
            .rows(if (list.size < all.size) "${list.first().category} only" else null, list.take(12).map { n -> Card.Row(n.title, listOfNotNull(n.date?.let(Sec::d), n.category).joinToString(" · "), "", "", action = n.link) })
            .note("Straight from sebi.gov.in. Circulars and orders change rules and name parties; read the full text before drawing conclusions.")
            .sources("SEBI").put("links", list.take(12).map { it.link })
            .pills(*(counts.take(3).map { "/sebi ${it.key.lowercase().substringBefore(' ')}" } + "/radar").toTypedArray())
            .json("SEBI's latest ${all.size}" + (if (oldest != null && newest != null) " (${Sec.d(oldest)} – ${Sec.d(newest)})" else "") + ": " + counts.joinToString(", ") { "${it.value} ${it.key.lowercase()}" } +
                ". Newest: " + all.take(3).joinToString("; ") { it.title } + ". Source: sebi.gov.in.")
    }
}

/** /radar [mine] — exchange filings in the last two days, sorted into what matters, your stocks first; plus takeover/pledge and rating actions. */
object RadarFeature : Feature {
    override val id = "radar"; override val usage = "/radar"; override val group = Group.MARKET
    override val help = "Filings radar: the last two days' exchange filings sorted by what matters, your stocks first"
    override val method = "Company filings come from NSE's corporate-announcements list for the last two days (or NSE's live announcements feed if that's unavailable), " +
        "read by this phone; fund NAV notices are dropped. Each filing is sorted into one category by its subject and first lines (results, orders and deals, ratings, " +
        "management changes, pledge and takeover, insider trading, legal and regulatory, dividends and corporate actions, fund raising, meetings). Takeover (SAST Reg 29) " +
        "and credit-rating actions come from NSE's own disclosure lists. Your holdings and watched stocks are matched on the phone and shown first."
    override val visuals = listOf(
        Visual("flowriver", "Exchange filings by kind and time of day", ArtifactCatalog.Family.EVENTS,
            whenToUse = "See what companies filed over the last two days and when each kind of filing came in",
            decision = "Which kind of filing, and which evening's batch, to read first",
            arg = "", keywords = listOf("filings", "announcements", "disclosures", "results", "orders", "exchange")),
    )
    override val triggers = listOf(Regex("""(?i)^((latest |today'?s |new )?(filings?|disclosures?|corporate announcements?|exchange announcements?)( today)?|filings? radar|any filings( today)?)\??$"""))

    /** Lane names that fit a phone; the card's rows keep [Filings.ORDER]'s full names. */
    private val SHORT = mapOf("Management change" to "Management", "Dividend & corporate action" to "Dividend & actions")

    /** Filings bunch after the market closes; four-hour windows keep a busy evening's marks apart on a phone. */
    private const val WINDOW_HOURS = 4

    /** One mark per category per four-hour window (IST): how many filings arrived in it, and which companies (yours first). */
    private fun river(all: List<Filings.Filing>, mine: Set<String>): Pair<List<String>, List<Map<String, Any?>>> {
        val timed = all.filter { it.at != null }
        val lanes = Filings.ORDER.filter { c -> timed.any { it.category == c } }
        val marks = timed.groupBy { it.category to it.at!!.let { t -> t.toLocalDate().atTime(t.hour / WINDOW_HOURS * WINDOW_HOURS, 0) } }.map { (k, items) ->
            val from = k.second; val who = items.sortedBy { it.symbol !in mine }.map { it.symbol ?: it.company }.distinct()
            mapOf("t" to from.plusHours(WINDOW_HOURS / 2L).format(CLOCK), "when" to from.format(WINDOW_FROM) + "–" + "%02d:00".format(from.hour + WINDOW_HOURS),
                "lane" to (SHORT[k.first] ?: k.first), "n" to items.size, "mine" to items.any { it.symbol in mine },
                "label" to who.take(3).joinToString(", ") + if (who.size > 3) " +${who.size - 3} more" else "")
        }
        return lanes.map { SHORT[it] ?: it } to marks
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val to = f.today; val from = to.minusDays(2)
        val range = "from_date=${from.format(DMY)}&to_date=${to.format(DMY)}"
        var all = Filings.parseNseApi(runCatching { f.nse("corporate-announcements?index=equities&$range") }.getOrDefault(""))
        var src = "NSE announcements"
        if (all.isEmpty()) {
            // the live feed names companies, not symbols; its file names start with the symbol for a PDF and with the form's code for XBRL, so only a listed symbol counts
            val names = f.names(); val byName = names.entries.associate { News.key(it.value) to it.key }
            all = runCatching { Filings.parseNse(f.get(Feeds.NSE_FILINGS.url), byName) }.getOrDefault(emptyList())
                .map { x -> if (x.symbol == null || names.isEmpty() || x.symbol in names) x else x.copy(symbol = byName[News.key(x.company)]) }
            src = "NSE live feed"
        }
        if (all.isEmpty()) return Card.error("Couldn't read NSE's filings just now.", "/radar")
        val mine = (f.holdings.map { it.name.uppercase() } + f.watched.map { it.uppercase() }).toSet()
        val onlyMine = arg.trim().equals("mine", true)
        val shown = (if (onlyMine) all.filter { it.symbol in mine } else all).sortedWith(compareBy<Filings.Filing>({ it.symbol !in mine }, { Filings.ORDER.indexOf(it.category) }).thenByDescending { it.at })
        val counts = all.groupingBy { it.category }.eachCount().entries.sortedBy { Filings.ORDER.indexOf(it.key) }
        fun row(x: Filings.Filing) = Card.Row((if (x.symbol in mine) "★ " else "") + (x.symbol ?: x.company),
            listOfNotNull(x.category, x.subject.takeIf { it.isNotBlank() && it != x.category }, x.at?.let { "${it.dayOfMonth} ${it.month.name.take(3).lowercase().replaceFirstChar { c -> c.uppercase() }} ${"%02d:%02d".format(it.hour, it.minute)}" }).joinToString(" · ") +
                (Flows.gist(x.text).takeIf { it.isNotBlank() && !it.equals(x.subject, true) }?.let { "\n" + Flows.clip(it, 110) } ?: ""), "", if (x.category == "Legal & regulatory" || x.category == "Pledge & takeover") "warn" else "", action = x.link)
        val busiest = all.mapNotNull { it.at }.groupingBy { it.withMinute(0).withSecond(0).withNano(0) }.eachCount().maxByOrNull { it.value }
            ?.let { (hour, n) -> "busiest hour ${hour.format(HOUR)} ($n filings)" }
        val aboutMine = shown.count { it.symbol in mine }
        val c = Card("Filings radar · ${all.size} filings · ${Sec.d(from)} – ${Sec.d(to)}", "blue")
            .headline(if (aboutMine > 0 || onlyMine) "$aboutMine about your stocks" else "${all.size} filings in two days",
                (counts.take(4).map { "${it.value} ${it.key.lowercase()}" } + listOfNotNull(busiest)).joinToString(" · "))
        val (lanes, marks) = river(all, mine)
        if (marks.isNotEmpty()) c.viz("flowriver", (54 + lanes.size * 22).coerceAtMost(320), mapOf("lanes" to lanes, "yLabel" to "Kind of filing", "xLabel" to "Time filed (IST)", "sizeLabel" to "Bigger = more filings", "points" to marks),
            "Each mark is the filings of one kind that reached NSE in a four-hour window (Indian time); its size and number are how many. The figure at the right is the kind's total. " +
                (if (mine.isNotEmpty()) "A ringed mark includes one of your stocks. " else "") + "Tap a mark for the companies.")
        val yours = shown.filter { it.symbol in mine }
        if (yours.isNotEmpty()) c.rows("Your stocks", yours.take(6).map(::row))
        // the newest filing of each kind that matters, then the next newest: a results-heavy evening does not hide an order, a pledge or a rating
        val key = shown.filter { it.symbol !in mine && it.category in Filings.ORDER.take(7) }.groupBy { it.category }.values.toList()
        val picked = (0 until 8).flatMap { i -> key.mapNotNull { it.getOrNull(i) } }.take(8)
        if (picked.isNotEmpty() && !onlyMine) c.rows("What matters · newest of each kind", picked.map(::row))
        // takeover and pledge disclosures, and credit-rating actions, fetched concurrently from NSE's own lists
        val (sastRaw, ratingsRaw) = coroutineScope {
            val a = async { runCatching { f.nse("corporate-sast-reg29?index=equities&$range") }.getOrDefault("") }
            val b = async { runCatching { f.nse("corporate-credit-rating?index=equities&$range") }.getOrDefault("") }
            a.await() to b.await()
        }
        val sast = runCatching { com.google.gson.JsonParser.parseString(sastRaw).let { if (it.isJsonArray) it.asJsonArray else it.asJsonObject.getAsJsonArray("data") } }.getOrNull()
        fun com.google.gson.JsonObject.str(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        sast?.mapNotNull { runCatching { it.asJsonObject }.getOrNull() }?.take(4)?.takeIf { it.isNotEmpty() }?.let { rows -> c.rows("Takeover disclosures (SAST)", rows.map { o ->
            fun s(k: String) = o.str(k)
            Card.Row((if (s("symbol") in mine) "★ " else "") + s("symbol").ifBlank { s("company") }, listOf(s("acquirerName"), s("acqSaleType"), s("regType")).filter { it.isNotBlank() }.joinToString(" · "), "", "warn") }) }
        val ratings = runCatching { com.google.gson.JsonParser.parseString(ratingsRaw).let { if (it.isJsonArray) it.asJsonArray else it.asJsonObject.getAsJsonArray("data") } }.getOrNull()
        ratings?.mapNotNull { runCatching { it.asJsonObject }.getOrNull() }?.filter { it.str("Symbol").let { s -> s.isNotBlank() && !s.equals("NOTLISTED", true) } }
            ?.sortedBy { it.str("RatingAction").startsWith("Reaffirm", true) }?.take(4)?.takeIf { it.isNotEmpty() }?.let { rows -> c.rows("Credit rating actions", rows.map { o ->
            fun s(k: String) = o.str(k)
            val down = s("RatingAction").contains("down", true)
            Card.Row((if (s("Symbol") in mine) "★ " else "") + s("Symbol"), listOf(s("NameOfCRAgency"), s("RatingAction"), s("CreditRating"), s("Outlook")).filter { it.isNotBlank() }.joinToString(" · "), "", if (down) "down" else "") }) }
        return c.note("Filings are as companies submitted them to the exchange. Tap one to open the document; tap a stock for its wheel.")
            .sources(src).put("links", shown.take(12).map { it.link })
            .pills(*listOfNotNull(yours.firstOrNull()?.symbol?.let { "/why $it" }, if (!onlyMine) "/radar mine" else null, "/sebi", "/news").toTypedArray())
            .json("${all.size} filings over two days: " + counts.joinToString(", ") { "${it.value} ${it.key.lowercase()}" } + (busiest?.let { "; $it" } ?: "") + ". " +
                (if (yours.isNotEmpty()) "About your stocks: " + yours.take(3).joinToString("; ") { "${it.symbol} — ${it.subject.ifBlank { it.category }}" } + ". " else "None about your stocks. ") + "Source: $src.")
    }
}


package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.Fmt
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.data.EventActs
import com.quantonedge.app.ai.data.EventActs.Act
import com.quantonedge.app.ai.data.EventActs.Group as Kind
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.s
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale

/** What companies did, read off NSE's corporate announcements: every filing sorted into an act by [EventActs]. */
object ActsWirePack : Pack {
    override val name = "Corporate acts wire"
    override val features: List<Feature> = listOf(
        ActsWireActs, ActsWireMix, ActsWireMna, ActsWireFundRaise, ActsWireExits, ActsWireOrders, ActsWireRatings, ActsWireLanes, ActsWireCal, ActsWireCapital,
    )
}

/** Shared by the pack's commands: NSE announcements → filings with an act, a stated size and one line of what was said. */
object ActsWire {
    private const val ANNOUNCEMENTS = "corporate-announcements?index=equities"
    const val METHOD = "Every NSE corporate announcement is sorted into an act by fixed keyword rules on the phone, with no model: the subject the company picked decides, and the " +
        "filing's first lines decide where the subject is a catch-all (Updates, Press Release, Outcome of Board Meeting). Routine compliance filings and investor-meet notices are " +
        "counted but not charted. A ₹ size is the first rupee total the filing or NSE's summary of it states, skipping face values, per-share prices and the company's own turnover or net worth."
    const val NO_REPLY = "NSE didn't send its announcements just now. Try again in a minute."

    /** NSE prints "12-Dec-2026 13:55:24" on announcements and "12-DEC-2026 11:16:02" on rating actions. */
    val STAMP: DateTimeFormatter = DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern("dd-MMM-yyyy HH:mm:ss").toFormatter(Locale.ENGLISH)
    private val QUERY_DAY = DateTimeFormatter.ofPattern("dd-MM-yyyy")
    private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    private val DAY_YEAR = DateTimeFormatter.ofPattern("d MMM yy", Locale.ENGLISH)
    private val MINUTE = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm")
    private val ENTITY = Regex("""&#(\d{2,6});""")
    private val SENTENCE_END = Regex("""(?<!\b(?:Mr|Ms|Mrs|Dr|Shri|Smt|No|Rs|Ltd|Pvt|Sr|Jr))\.\s+(?=[A-Z])""")

    class Lane(val kind: Kind, val label: String, val color: String)
    /** The seven kinds of act that are charted, in the order and colour every card uses. */
    val LANES = listOf(
        Lane(Kind.DEALS, "Deals", "blue"), Lane(Kind.CAPITAL, "Capital", "violet"), Lane(Kind.PAYOUT, "Payouts", "green"), Lane(Kind.PEOPLE, "People", "saffron"),
        Lane(Kind.BUSINESS, "Business", "pink"), Lane(Kind.NUMBERS, "Numbers", "muted"), Lane(Kind.COMPLIANCE, "Legal", "red"),
    )

    private val SHORT = mapOf(
        Act.MERGER to "Merger", Act.BLOCK_DEAL to "Block deal", Act.OPEN_OFFER to "Open offer", Act.PREFERENTIAL to "Preferential", Act.RIGHTS_ISSUE to "Rights", Act.DEBT_RAISE to "Debt / NCD",
        Act.IPO to "IPO", Act.BONUS_SPLIT to "Bonus / split", Act.RESIGNATION to "Exit", Act.AUDITOR to "Auditor", Act.ORDER_WIN to "Order win", Act.PARTNERSHIP to "Partnership",
        Act.EXPANSION to "Expansion", Act.PRODUCT to "Launch", Act.CLOSURE to "Disruption", Act.GUIDANCE to "Guidance", Act.RATING to "Rating", Act.ANALYST_MEET to "Investor meet",
        Act.REGULATORY to "Regulatory", Act.LITIGATION to "Legal", Act.INSOLVENCY to "Insolvency", Act.INSIDER to "Insider",
    )
    /** An act's name short enough for a chart label. */
    fun short(a: Act): String = SHORT[a] ?: a.label

    /** "buyback", "orders", "QIP" → the act asked about; null when the words name no act (so they may be a company). */
    fun actOf(words: String): Act? {
        val q = words.trim().lowercase()
        val named = Act.entries.filter { it != Act.OTHER && it != Act.ROUTINE }.firstOrNull { a ->
            listOf(a.label, short(a), a.name.replace('_', ' ')).any { n -> n.lowercase().split(' ', '/').any { w -> w.length > 3 && (w == q || "${w}s" == q || w == "${q}s") } }
        }
        return named ?: EventActs.classify(q).takeIf { it != Act.OTHER && it != Act.ROUTINE }
    }

    class Filing(val symbol: String, val company: String, val subject: String, val text: String, val voice: String, val at: LocalDateTime) {
        val act: Act = EventActs.ofFiling(subject, text)
        val day: LocalDate get() = at.toLocalDate()
        /** The company's own line, when it says more than the subject does. */
        val own: String? = EventActs.detail(text).takeIf { it.isNotBlank() && !it.equals(subject, ignoreCase = true) }
        /** NSE also lists a structured twin of some filings that carries no words of its own. */
        val bare: Boolean get() = own == null && voice.isBlank()
        val material: Boolean get() = act.group != Kind.ROUTINE && act != Act.ANALYST_MEET
        val sizeCr: Double? by lazy { EventActs.sizeCr(text) ?: EventActs.sizeCr(voice) }
        /** One line of what was filed: the company's own words, else the first sentence of NSE's summary, else the subject. */
        val gist: String get() = own ?: SENTENCE_END.split(voice.removePrefix(company).trim(), 2).first().ifBlank { subject }
    }

    private fun plain(s: String) = s.replace(ENTITY) { it.groupValues[1].toInt().toChar().toString() }.replace("&amp;", "&").replace(Regex("""\s+"""), " ").trim()

    /** NSE's corporate-announcements rows → filings, newest first; an event filed twice (words + structured twin) counts once. */
    fun parse(json: String): List<Filing> {
        val all = J.arr(json, "data").mapNotNull { o ->
            val at = runCatching { LocalDateTime.parse(o.s("an_dt"), STAMP) }.getOrNull() ?: return@mapNotNull null
            val subject = o.s("desc")
            if (o.s("symbol").isEmpty() || subject.contains("declaration of nav", ignoreCase = true)) return@mapNotNull null
            Filing(o.s("symbol"), o.s("sm_name"), subject, plain(o.s("attchmntText")), plain(o.s("voiceSummary")), at)
        }
        val told = all.filterNot { it.bare }.map { Triple(it.symbol, it.act, it.day) }.toSet()
        return all.filterNot { it.bare && Triple(it.symbol, it.act, it.day) in told }.sortedByDescending { it.at }
    }

    fun window(from: LocalDate, to: LocalDate) = "&from_date=${from.format(QUERY_DAY)}&to_date=${to.format(QUERY_DAY)}"
    private suspend fun ask(f: Fetch, query: String) = parse(runCatching { f.nse(ANNOUNCEMENTS + query) }.getOrDefault(""))

    /** Every company's filings between two days (about 400 a weekday, so keep the window to a few days). */
    suspend fun market(f: Fetch, from: LocalDate, to: LocalDate): List<Filing> = ask(f, window(from, to))
    /** The last [days] days of filings under NSE's own subject lines: one light request per subject. */
    suspend fun bySubject(f: Fetch, subjects: List<String>, days: Long = 30): List<Filing> = coroutineScope {
        subjects.map { s -> async { ask(f, "&subject=${WebData.encode(s)}${window(f.today.minusDays(days), f.today)}") } }.awaitAll().flatten().sortedByDescending { it.at }
    }
    /** One company's filings over the last twelve months. */
    suspend fun company(f: Fetch, symbol: String): List<Filing> = ask(f, "&symbol=${WebData.encode(symbol)}${window(f.today.minusMonths(12), f.today)}")

    fun clip(s: String, n: Int) = if (s.length <= n) s else s.take(n - 1).trimEnd() + "…"
    fun day(d: LocalDate): String = d.format(DAY)
    fun dayYear(d: LocalDate): String = d.format(DAY_YEAR)
    fun span(from: LocalDate, to: LocalDate) = "${day(from)} – ${dayYear(to)}"
    fun count(n: Int): String = Fmt.amount(n.toDouble())
    fun cr(v: Double): String = "₹" + Fmt.price(v).trimEnd('0').trimEnd('.') + " Cr"
    fun tally(counts: List<Pair<String, Int>>, n: Int = 4) = counts.filter { it.second > 0 }.sortedByDescending { it.second }.take(n).joinToString(" · ") { "${it.first} ${it.second}" }

    /** One dot on a swimlane chart. */
    fun dot(f: Filing, lane: Int, label: String = f.symbol, tone: String = "", sized: Boolean = true) = mapOf(
        "lane" to lane, "date" to f.at.format(MINUTE), "label" to label, "size" to f.sizeCr.takeIf { sized }, "tone" to tone, "note" to clip(f.gist, 60),
    )

    /** The largest sizes stated, one per company and amount (a deal announced in two filings counts once). */
    fun sized(rows: List<Filing>, n: Int = 8) = rows.filter { it.sizeCr != null }.distinctBy { it.symbol to it.sizeCr }.sortedByDescending { it.sizeCr }.take(n)
    fun sizeBars(rows: List<Filing>, note: (Filing) -> String) = mapOf(
        "unit" to "₹ Cr", "horizontal" to true, "color" to "blue", "yLabel" to "Company", "xLabel" to "Size stated (₹ Cr)",
        "items" to rows.map { mapOf("label" to it.symbol, "value" to it.sizeCr, "note" to note(it)) },
    )

    /** Filings as a two-column table: the company, then when · what · how big — and the filing's own line. */
    fun rows(list: List<Filing>, n: Int = 8, lead: (Filing) -> String = { short(it.act) }) = list.take(n).map { f ->
        Card.TableRow(listOf(f.symbol, listOfNotNull(day(f.day), lead(f).ifBlank { null }, f.sizeCr?.let(::cr)).joinToString(" · ") + " — " + clip(f.gist, 100)), action = "/actlanes ${f.symbol}")
    }
}

package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.J.d
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import java.util.Locale

/** NSE's corporate-action and board-meeting lists read into typed records: what kind of action, how big, and when. */
internal object CorpActionsData {
    enum class Kind(val label: String, val plural: String, val color: String, val command: String) {
        DIVIDEND("Dividend", "dividends", "green", "/divcal"),
        TRUST("Trust payout", "REIT / InvIT payouts", "green", "/divcal"),
        BONUS("Bonus", "bonus issues", "pink", "/bonuses"),
        SPLIT("Split", "splits", "violet", "/splits"),
        BUYBACK("Buyback", "buybacks", "saffron", "/buybacks"),
        RIGHTS("Rights", "rights issues", "blue", "/rightsissues"),
        DEMERGER("Demerger", "demergers", "red", "/exdates"),
        OTHER("Other", "other actions", "muted", "/exdates"),
    }

    /** One declared amount inside a dividend line: "Interim" | "Special" | "Final" | "Dividend" | "Distribution", in ₹ per share or unit. */
    data class Part(val type: String, val amount: Double)

    data class Action(
        val symbol: String, val company: String, val subject: String, val ex: LocalDate, val record: LocalDate?, val faceValue: Double?, val kind: Kind,
        val parts: List<Part> = emptyList(), val ratio: Pair<Int, Int>? = null, val faces: Pair<Double, Double>? = null, val premium: Double? = null,
    ) {
        val perShare get() = parts.sumOf { it.amount }
        val payout get() = kind == Kind.DIVIDEND || kind == Kind.TRUST
        /** Shares held afterwards for each share held before: 2.0 for a 1:1 bonus, 5.0 for a ₹10 → ₹2 split, 1.0 for everything else. */
        val factor: Double get() = when (kind) {
            Kind.BONUS -> ratio?.let { (a, b) -> (a + b).toDouble() / b } ?: 1.0
            Kind.SPLIT -> faces?.let { (from, to) -> from / to } ?: 1.0
            else -> 1.0
        }
        /** What a rights share costs: the premium plus the face value NSE lists. */
        val issuePrice get() = if (kind == Kind.RIGHTS && premium != null && faceValue != null) premium + faceValue else null
        /** The terms in a few words: "Interim ₹26", "1:1", "₹10 → ₹2", "1:9 at ₹101". */
        val terms: String get() = when (kind) {
            Kind.DIVIDEND -> parts.joinToString(" + ") { "${it.type} ₹${money(it.amount)}" }.ifBlank { subject.take(36) }
            Kind.TRUST -> if (parts.isEmpty()) "Distribution" else "₹${money(perShare)} a unit"
            Kind.BONUS -> ratio?.let { "${it.first}:${it.second}" } ?: subject.take(36)
            Kind.SPLIT -> faces?.let { "₹${money(it.first)} → ₹${money(it.second)}" } ?: subject.take(36)
            Kind.RIGHTS -> ratio?.let { r -> "${r.first}:${r.second}" + (issuePrice?.let { " at ₹${money(it)}" } ?: "") } ?: subject.take(36)
            Kind.BUYBACK -> "Record date"
            Kind.DEMERGER -> "Demerger"
            Kind.OTHER -> subject.take(36)
        }
    }

    /** A board meeting called to decide on an action: the step before an ex-date exists. [word] is the action in one word, [text] the agenda as the company filed it. */
    data class Agenda(val symbol: String, val company: String, val date: LocalDate, val kind: Kind, val word: String, val text: String)

    private val NSE_DATE = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)
    private val DMY = DateTimeFormatter.ofPattern("dd-MM-yyyy")
    private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    private val DAY_YEAR = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
    val ISO: DateTimeFormatter = DateTimeFormatter.ISO_LOCAL_DATE

    private val DIVIDEND = Regex("""(?i)(special|final|int\w*?)?\s*dividend\s*[-–:]?\s*(?:r[se])?\.?\s*(\d+(?:\.\d+)?)(?![\d.]*\s*%)""")
    private val DISTRIBUTION = Regex("""(?i)distribut\w*\s*[-–:]?\s*(?:r[se])?\.?\s*(\d+(?:\.\d+)?)""")
    private val RUPEES = Regex("""(?i)\br[se]\.?\s*(\d+(?:\.\d+)?)""")
    private val RATIO = Regex("""(\d+)\s*:\s*(\d+)""")
    private val PREMIUM = Regex("""(?i)premium\s*(?:r[se]\.?)?\s*(\d+(?:\.\d+)?)""")
    private val BUYBACK = Regex("""buy[- ]?back""")
    private val NOT_EQUITY_BONUS = Regex("""ncrps|preference|debenture|\bncd""")

    fun day(d: LocalDate, today: LocalDate): String = d.format(if (d.year == today.year) DAY else DAY_YEAR)

    /** "today", "tomorrow", "in 11 days", "3 days ago". */
    fun away(d: LocalDate, today: LocalDate): String = when (val n = ChronoUnit.DAYS.between(today, d)) {
        0L -> "today"; 1L -> "tomorrow"; -1L -> "yesterday"
        else -> if (n > 0) "in $n days" else "${-n} days ago"
    }

    /** 26.0 → "26", 17.5 → "17.50", 0.005 → "0.005", 1234.5 → "1,234.50". */
    fun money(v: Double): String = when {
        v == Math.floor(v) -> com.quantonedge.app.Fmt.amount(v)
        Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 -> com.quantonedge.app.Fmt.price(v)
        else -> String.format(Locale.US, "%.4f", v).trimEnd('0')
    }
    fun pc(v: Double, digits: Int = 1): String = String.format(Locale.US, "%.${digits}f%%", v)
    fun round(v: Double, digits: Int = 2): Double { val k = Math.pow(10.0, digits.toDouble()); return Math.round(v * k) / k }

    private fun kind(series: String, subject: String): Kind? {
        val s = subject.lowercase()
        return when {
            series == "GS" -> null
            "distribut" in s -> Kind.TRUST
            "bonus" in s -> if (NOT_EQUITY_BONUS.containsMatchIn(s)) Kind.OTHER else Kind.BONUS
            "split" in s || "sub-division" in s || "consolidation" in s -> Kind.SPLIT
            BUYBACK.containsMatchIn(s) -> Kind.BUYBACK
            "rights" in s -> Kind.RIGHTS
            "demerger" in s -> Kind.DEMERGER
            "dividend" in s -> Kind.DIVIDEND
            "interest" in s || "redemption" in s -> null
            else -> Kind.OTHER
        }
    }

    private fun partType(prefix: String) = when {
        prefix.startsWith("spec", true) -> "Special"
        prefix.startsWith("int", true) -> "Interim"
        prefix.startsWith("fin", true) -> "Final"
        else -> "Dividend"
    }

    /** NSE's corporate-action rows as typed actions, oldest ex-date first; null when the text is not that list. Government-bond interest rows are left out. */
    fun parse(json: String): List<Action>? {
        val el = J.parse(json)?.takeIf { it.isJsonArray } ?: return null
        return el.asJsonArray.filter { it.isJsonObject }.mapNotNull { e ->
            val o = e.asJsonObject
            val subject = o.s("subject").replace(Regex("""\s+"""), " ")
            val ex = date(o.s("exDate")) ?: return@mapNotNull null
            val kind = kind(o.s("series"), subject) ?: return@mapNotNull null
            val symbol = o.s("symbol").uppercase().ifBlank { return@mapNotNull null }
            val ratio = if (kind == Kind.BONUS || kind == Kind.RIGHTS) RATIO.find(subject)?.let { m -> (m.groupValues[1].toInt() to m.groupValues[2].toInt()).takeIf { it.first > 0 && it.second > 0 } } else null
            val faces = if (kind == Kind.SPLIT) RUPEES.findAll(subject).map { it.groupValues[1].toDouble() }.toList().takeIf { it.size >= 2 && it[0] > 0 && it[1] > 0 }?.let { it[0] to it[1] } else null
            val parts = when (kind) {
                Kind.DIVIDEND -> DIVIDEND.findAll(subject).map { Part(partType(it.groupValues[1]), it.groupValues[2].toDouble()) }.filter { it.amount > 0 }.toList()
                Kind.TRUST -> DISTRIBUTION.find(subject)?.groupValues?.get(1)?.toDoubleOrNull()?.takeIf { it > 0 }?.let { listOf(Part("Distribution", it)) }.orEmpty()
                else -> emptyList()
            }
            Action(symbol, o.s("comp"), subject, ex, date(o.s("recDate")), o.d("faceVal"), kind, parts, ratio, faces,
                if (kind == Kind.RIGHTS) PREMIUM.find(subject)?.groupValues?.get(1)?.toDoubleOrNull() else null)
        }.sortedBy { it.ex }
    }

    private fun date(s: String) = runCatching { LocalDate.parse(s.trim(), NSE_DATE) }.getOrNull()
    private fun range(from: LocalDate, to: LocalDate) = "from_date=${from.format(DMY)}&to_date=${to.format(DMY)}"

    /** Every action with an ex-date from [from] to [to]; null when NSE could not be read. */
    suspend fun window(f: Fetch, from: LocalDate, to: LocalDate): List<Action>? =
        parse(runCatching { f.nse("corporates-corporateActions?index=equities&${range(from, to)}") }.getOrDefault(""))

    /** One company's actions over the last [years] years and any already announced for the next 60 days. */
    suspend fun history(f: Fetch, symbol: String, years: Long = 10): List<Action>? =
        parse(runCatching { f.nse("corporates-corporateActions?index=equities&symbol=${WebData.encode(symbol)}&${range(f.today.minusYears(years), f.today.plusDays(AHEAD))}") }.getOrDefault(""))

    private val SPLIT_AGENDA = Regex("""stock split|sub-?division|consolidation of""")
    private val RIGHTS_AGENDA = Regex("""rights? issue""")
    private val NOTICE = Regex("""(?i)has informed the exchange about board meeting.*?to consider(?: and approve)?\s+(.+?)\.?\s*$""")

    /**
     * Board meetings from [from] to [to] called to decide a dividend, bonus, split, buyback or rights issue. NSE lists most meetings twice,
     * as a notice line and as the agenda itself; the agenda's own words are kept where it has any.
     */
    suspend fun agenda(f: Fetch, from: LocalDate, to: LocalDate): List<Agenda> =
        J.arr(runCatching { f.nse("corporate-board-meetings?index=equities&${range(from, to)}") }.getOrDefault("")).mapNotNull { o ->
            val on = date(o.s("bm_date")) ?: return@mapNotNull null
            val purpose = o.s("bm_purpose").trim(); val desc = o.s("bm_desc").replace(Regex("""\s+"""), " ").trim()
            val text = "$purpose $desc".lowercase()
            val kind = when {
                "bonus" in text -> Kind.BONUS
                SPLIT_AGENDA.containsMatchIn(text) -> Kind.SPLIT
                BUYBACK.containsMatchIn(text) -> Kind.BUYBACK
                RIGHTS_AGENDA.containsMatchIn(text) -> Kind.RIGHTS
                "dividend" in text -> Kind.DIVIDEND
                else -> return@mapNotNull null
            }
            val notice = NOTICE.find(desc)
            val (rank, shown) = when {
                notice != null -> 2 to notice.groupValues[1]
                desc.isBlank() || desc.startsWith("Board Meeting Intimation", true) -> 1 to purpose
                else -> 0 to desc
            }
            rank to Agenda(o.s("bm_symbol").uppercase(), o.s("sm_name"), on, kind, if (kind == Kind.SPLIT && "consolidation" in text) "consolidation" else kind.label.lowercase(), shown)
        }.sortedBy { it.first }.map { it.second }
            .filter { it.symbol.isNotBlank() && !it.date.isBefore(from) }.distinctBy { Triple(it.symbol, it.date, it.kind) }.sortedBy { it.date }

    const val AHEAD = 60L
    const val BOARD_DAYS = 35L

    /** The weeks around today: actions from the Monday four weeks back to five weeks ahead, and the board decisions due in that time. */
    class Near(val start: LocalDate, val end: LocalDate, val actions: List<Action>?, val boards: List<Agenda>)
    suspend fun near(f: Fetch): Near = coroutineScope {
        val start = f.today.minusDays(28).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)); val end = f.today.plusDays(BOARD_DAYS)
        val a = async { window(f, start, end) }; val b = async { agenda(f, f.today, end) }
        Near(start, end, a.await(), b.await())
    }

    /** The last twelve months of actions plus those announced for the next 60 days, the board decisions due, and local prices. */
    class Year(all: List<Action>, from: LocalDate, val boards: List<Agenda>, val prices: Prices) {
        val actions = all.filter { !it.ex.isBefore(from) }
        private val bySymbol = all.groupBy { it.symbol }
        /** One company's actions, including the three weeks before the twelve months that [trailing] looks at. */
        fun of(symbol: String) = bySymbol[symbol].orEmpty()
    }
    suspend fun year(f: Fetch): Year? = coroutineScope {
        val from = f.today.minusYears(1)
        val a = async { window(f, from.minusDays(LATE), f.today.plusDays(AHEAD)) }; val b = async { agenda(f, f.today, f.today.plusDays(BOARD_DAYS)) }
        val p = async { Prices(runCatching { f.market() }.getOrNull()) }
        a.await()?.let { Year(it, from, b.await(), p.await()) }
    }

    /** One declared dividend amount with its ex-date. The final and the plain "Dividend" are the same yearly instalment. */
    data class Paid(val ex: LocalDate, val type: String, val amount: Double) { val slot get() = if (type == "Final" || type == "Dividend") "Regular" else type }
    fun paid(actions: List<Action>): List<Paid> = actions.filter { it.kind == Kind.DIVIDEND }.flatMap { a -> a.parts.map { Paid(a.ex, it.type, it.amount) } }

    /**
     * The dividends of the 12 months to [t], each yearly instalment counted once. Ex-dates drift by a few days from year to year: when this year's
     * came early, last year's is still inside the 12 months and is left out; when it is up to three weeks late, last year's is kept until it arrives.
     */
    fun trailing(paid: List<Paid>, t: LocalDate): List<Paid> {
        val past = paid.filter { !it.ex.isAfter(t) }
        return past.filter { d -> d.ex.isAfter(t.minusYears(1).minusDays(LATE)) && past.none { it.slot == d.slot && it.ex.isAfter(d.ex.plusDays(SAME_AGAIN)) } }
    }
    private const val LATE = 21L
    private const val SAME_AGAIN = 330L

    /** How many shares one share held just after [after] has become by [upTo], from the bonuses and splits in between. */
    fun factorAfter(actions: List<Action>, after: LocalDate, upTo: LocalDate): Double =
        actions.filter { it.ex.isAfter(after) && !it.ex.isAfter(upTo) }.fold(1.0) { k, a -> k * a.factor }

    /**
     * Real traded prices from the phone's own NSE history: a session's traded value ÷ shares traded (its average price).
     * Unlike the stored adjusted series this is the price people actually paid that day, so it can be compared with a per-share payout.
     */
    class Prices(private val p: Panel?) {
        val asOf: LocalDate? = p?.dates?.lastOrNull()
        private fun at(s: Int, d: Int): Double? {
            val v = p!!.value[s][d]; val q = p.volume[s][d]
            return if (v.isNaN() || q.isNaN() || q <= 0f || v <= 0f) null else v.toDouble() / q
        }
        /** The latest session's average price (looking back up to five sessions for a stock that did not trade). */
        fun last(symbol: String): Double? {
            val s = p?.of(symbol) ?: return null
            return (p.days - 1 downTo maxOf(0, p.days - 5)).firstNotNullOfOrNull { at(s, it) }
        }
        /** The average price on the first session on or after [date] (within five sessions), with that session's date. */
        fun from(symbol: String, date: LocalDate): Pair<LocalDate, Double>? {
            val s = p?.of(symbol) ?: return null
            val i = p.dates.indexOfFirst { !it.isBefore(date) }.takeIf { it >= 0 } ?: return null
            return (i until minOf(p.days, i + 5)).firstNotNullOfOrNull { d -> at(s, d)?.let { p.dates[d] to it } }
        }
        /** (date, average price) for every [step]-th session counted back from the latest, oldest first. */
        fun series(symbol: String, step: Int): List<Pair<LocalDate, Double>> {
            val s = p?.of(symbol) ?: return emptyList()
            return (p.days - 1 downTo 0 step step).mapNotNull { d -> at(s, d)?.let { p.dates[d] to it } }.reversed()
        }
    }

    /** The user's own stocks (holdings and watch list), matched on the phone only to mark rows. */
    fun mine(f: Fetch): Set<String> = (f.holdings.map { it.name.uppercase() } + f.watched.map { it.uppercase() }).toSet()

    /** India's financial year of a date: April 2025 – March 2026 is 2026 ("FY26"). */
    fun fy(d: LocalDate) = if (d.monthValue >= 4) d.year + 1 else d.year
    fun fyLabel(fy: Int) = "FY" + String.format(Locale.US, "%02d", fy % 100)
}

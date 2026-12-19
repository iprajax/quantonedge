package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.term.Feeds
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.FundsMath
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.Quant
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** AMFI's daily NAV file and its dated history report: every scheme with its AMC, SEBI category, plan and NAV. */
internal object FundsLabAmfi {
    const val SOURCE = "AMFI India"
    private val DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)
    private val INCOME = Regex("""(?i)\b(idcw|dividend|payout|reinvest\w*|bonus|income distribution|withdrawal)\b""")

    fun historyUrl(d: LocalDate) = "https://${Feeds.AMFI_HOST}/DownloadNAVHistoryReport_Po.aspx?frmdt=" + d.format(DAY)

    class Row(val code: Int, val name: String, val amc: String, val type: String, val category: String, val plan: String, val option: String,
              val isins: List<String>, val nav: Double, val date: LocalDate) {
        private val planText get() = plan.ifBlank { name }
        /** A direct growth plan, or the only plan of a scheme sold without one (ETFs): the plan whose NAV shows the fund's own return. */
        val growth get() = !planText.contains("regular", true) && !INCOME.containsMatchIn("$option $name")
        val direct get() = planText.contains("direct", true)
    }

    /** "Open Ended Schemes(Equity Scheme - Flexi Cap Fund)" → ("Equity", "Flexi cap"). Both of AMFI's naming schemes map to one label. */
    fun classify(heading: String): Pair<String, String> {
        val structure = heading.substringBefore('(').trim()
        val inner = heading.substringAfter('(', "").substringBeforeLast(')').replace("**", "").replace(Regex("""\s+"""), " ").trim()
        val group = inner.substringBefore(" - ").trim(); val sub = inner.substringAfter(" - ", inner).trim()
        val s = sub.lowercase().replace(Regex("""\b(funds?|schemes?)\b"""), " ").replace(Regex("""\s+"""), " ").trim().trimEnd('-').trim()
        return when {
            structure.startsWith("Close", true) -> "Close-ended" to if (s.contains("fixed term")) "Fixed term plans" else "Close-ended ${s.ifEmpty { "other" }}"
            structure.startsWith("Interval", true) -> "Close-ended" to "Interval"
            inner.contains("ETF") || group.contains("Exchange Traded", true) -> "ETFs" to when {
                s.contains("gold") -> "Gold ETFs"; s.contains("silver") -> "Silver ETFs"; s.contains("overseas") -> "Overseas ETFs"
                s.contains("equity") -> "Equity ETFs"; s.contains("debt") -> "Debt ETFs"; s.contains("hybrid") -> "Hybrid ETFs"; else -> "Other ETFs" }
            inner.contains("Index Fund", true) -> "Index funds" to "Index funds"
            inner.contains("FoF") || inner.contains("Fund of Funds", true) -> "Fund of funds" to if (inner.contains("overseas", true)) "Overseas FoF" else "Domestic FoF"
            group.startsWith("Equity", true) -> "Equity" to when {
                s.startsWith("elss") -> "ELSS"; s.contains("sectoral") || s.contains("thematic") -> "Sectoral/thematic"; else -> label(s) }
            group.contains("Debt", true) -> "Debt" to label(DEBT.entries.firstOrNull { s == it.key }?.value ?: s)
            group.startsWith("Hybrid", true) -> "Hybrid" to label(if (s.contains("balanced advantage")) "balanced advantage" else s)
            group.contains("Solution", true) || group.contains("Children", true) || group.contains("Life Cycle", true) -> "Solution" to when {
                inner.contains("retire", true) -> "Retirement"; inner.contains("child", true) -> "Children's"; else -> "Life cycle" }
            else -> "Other" to label(s.ifEmpty { group.lowercase() })
        }
    }

    private val DEBT = mapOf("ultra short term" to "ultra short duration", "short term" to "short duration", "medium term" to "medium duration",
        "medium to long term" to "medium to long duration", "long term" to "long duration", "dynamic term" to "dynamic bond",
        "banking and psu debt" to "banking and psu", "floating interest rates" to "floater")

    private fun label(s: String) = s.replaceFirstChar { it.uppercase() }.replace("psu", "PSU").replace("Psu", "PSU")

    /** Rows of NAVAll.txt or of the history report (their columns differ; both are read by header name). Bad lines are skipped. */
    fun parse(text: String): List<Row> {
        val lines = text.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.iterator()
        if (!lines.hasNext()) return emptyList()
        val head = lines.next().split(';').map { it.trim() }
        fun col(p: (String) -> Boolean) = head.indexOfFirst(p)
        val cName = col { it.equals("Scheme Name", true) }; val cPlan = col { it.equals("Plan", true) }; val cOpt = col { it.equals("Option", true) }
        val cNav = col { it.startsWith("Net Asset Value", true) }; val cDate = col { it.equals("Date", true) }
        val cIsin = head.indices.filter { head[it].contains("ISIN", true) }
        if (cName < 0 || cNav < 0 || cDate < 0) return emptyList()
        var heading = ""; var amc = ""; var cls = "Other" to "Other"
        val out = ArrayList<Row>()
        for (line in lines) {
            if (!line.contains(';')) {
                if (Regex("""^(Open Ended|Close Ended|Interval)""", RegexOption.IGNORE_CASE).containsMatchIn(line)) { heading = line; cls = classify(line) } else amc = line
                continue
            }
            val p = line.split(';')
            if (p.size <= maxOf(cName, cNav, cDate)) continue
            val code = p[0].trim().toIntOrNull() ?: continue
            val nav = p[cNav].trim().toDoubleOrNull()?.takeIf { it > 0 } ?: continue
            val date = Flows.date(p[cDate]) ?: continue
            if (heading.isEmpty()) continue
            out += Row(code, p[cName].trim(), amc, cls.first, cls.second, p.getOrNull(cPlan)?.trim().orEmpty(), p.getOrNull(cOpt)?.trim().orEmpty(),
                cIsin.mapNotNull { p.getOrNull(it)?.trim()?.takeIf { s -> s.startsWith("IN") } }, nav, date)
        }
        return out
    }

    /** The NAV file read once: [asOf] is the date most schemes carry; [live] drops schemes whose last NAV is over 30 days older (wound up or merged). */
    class Book(val rows: List<Row>, val asOf: LocalDate) {
        val live = rows.filter { !it.date.isBefore(asOf.minusDays(30)) }
    }

    fun book(text: String): Book? {
        val rows = parse(text); if (rows.size < 20) return null
        return Book(rows, rows.groupingBy { it.date }.eachCount().maxBy { it.value }.key)
    }

    /** NAVs of every scheme on one past day. */
    class Snap(val date: LocalDate, val nav: Map<Int, Double>)

    fun snap(text: String): Snap? {
        val rows = parse(text); if (rows.size < 20) return null
        return Snap(rows.groupingBy { it.date }.eachCount().maxBy { it.value }.key, rows.associate { it.code to it.nav })
    }

    private suspend fun get(f: Fetch, url: String) = runCatching { f.get(url) }.getOrDefault("")

    suspend fun book(f: Fetch): Book? = book(get(f, com.quantonedge.app.ai.term.ExchangeFeeds.AMFI_NAV_URL))

    /** AMFI's NAVs on [target], or on the nearest earlier business day that has them (up to a week back). */
    suspend fun snapshot(f: Fetch, target: LocalDate): Snap? {
        for (back in 0..7L) {
            val d = target.minusDays(back)
            if (d.dayOfWeek == DayOfWeek.SATURDAY || d.dayOfWeek == DayOfWeek.SUNDAY) continue
            snap(get(f, historyUrl(d)))?.takeIf { it.nav.size >= 20 }?.let { return it }
        }
        return null
    }

    /** One plan's change from a past snapshot to its latest NAV: total % when [years] ≤ 1, compound % a year when longer. */
    fun change(r: Row, snap: Snap?): Double? {
        val then = snap?.nav?.get(r.code) ?: return null
        val days = ChronoUnit.DAYS.between(snap.date, r.date).toDouble(); if (days < 300) return null
        return if (days < 500) (r.nav / then - 1) * 100 else Quant.cagr(then, r.nav, days / 365.25)
    }

    /** "HDFC Mutual Fund" → "HDFC". */
    fun amcShort(amc: String) = amc.replace(Regex("""(?i)\s*mutual fund\s*$"""), "").trim().ifEmpty { amc }

    /** "Parag Parikh Flexi Cap Fund" in "Flexi cap" → "Parag Parikh": the words that tell funds of one category apart. */
    fun fundShort(name: String, category: String): String {
        val parts = category.lowercase().split(Regex("[^a-z0-9]+"))
        val drop = (parts + parts.joinToString("") + listOf("fund", "plan", "scheme", "the", "formerly", "known", "as")).filter { it.isNotEmpty() }.toSet()
        val words = name.replace(Regex("""\(.*?\)"""), " ").split(Regex("""\s+""")).filter { it.isNotEmpty() && it.lowercase().trim('-', '–', ',') !in drop && it != "-" }
        return words.joinToString(" ").trim('-', '–', ' ').ifEmpty { name }
    }

    fun median(v: List<Double>): Double? = if (v.isEmpty()) null else v.sorted().let { s -> if (s.size % 2 == 1) s[s.size / 2] else (s[s.size / 2 - 1] + s[s.size / 2]) / 2 }

    /** The category a person typed ("flexi cap", "elss", "gold etf", "liquid") among those in [book]; null if none matches. */
    fun category(book: Book, query: String): String? {
        val q = query.lowercase().replace(Regex("""\b(funds?|schemes?|category)\b"""), " ").replace("tax saver", "elss").replace(Regex("""\s+"""), " ").trim()
        if (q.isEmpty()) return null
        val cats = book.live.map { it.category }.distinct()
        cats.firstOrNull { it.lowercase() == q || it.lowercase().removeSuffix("s") == q }?.let { return it }
        val words = q.split(' ')
        return cats.filter { c -> words.all { w -> c.lowercase().contains(w.removeSuffix("s")) } }.minByOrNull { it.length }
    }
}

/** NSE's ETF list (underlying, ISIN, asset class) and its live ETF board (price, NAV, value traded). */
internal object FundsLabEtfs {
    val LIST_URL = "https://${Bhavcopy.HOST}/content/equities/eq_etfseclist.csv"

    class Listed(val symbol: String, val underlying: String, val isin: String, val assetClass: String, val key: String)
    class Quote(val symbol: String, val about: String, val price: Double, val prevClose: Double, val nav: Double?, val change: Double, val traded: Double, val year: Double?) {
        /** Previous close against the NAV NSE shows (both for the NAV date), in %. */
        val premium get() = nav?.takeIf { it > 0 && prevClose > 0 }?.let { (prevClose / it - 1) * 100 }
    }
    class Board(val quotes: List<Quote>, val asOf: String, val navDate: LocalDate?)

    fun board(json: String): Board? {
        val root = J.obj(json) ?: return null
        val q = J.arr(json, "data").mapNotNull { o ->
            val sym = o.s("symbol").ifEmpty { return@mapNotNull null }; val p = o.d("ltP") ?: return@mapNotNull null
            Quote(sym, o.s("assets"), p, o.d("prevClose") ?: p, o.d("nav"), o.d("per") ?: 0.0, o.d("trdVal") ?: 0.0, o.d("perChange365d"))
        }
        return if (q.isEmpty()) null else Board(q, Flows.stamp(root.s("timestamp")), Flows.date(root.s("navDate")))
    }

    private fun split(line: String): List<String> {
        val out = mutableListOf<String>(); val cur = StringBuilder(); var quoted = false
        for (ch in line) when {
            ch == '"' -> quoted = !quoted
            ch == ',' && !quoted -> { out += cur.toString().trim(); cur.setLength(0) }
            else -> cur.append(ch)
        }
        out += cur.toString().trim(); return out
    }

    fun list(csv: String): Map<String, Listed> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        if (lines.size < 2) return emptyMap()
        val head = split(lines[0]).map { it.lowercase() }
        val cSym = head.indexOf("symbol"); val cUnd = head.indexOf("underlying asset"); val cIsin = head.indexOfFirst { it.startsWith("isin") }
        val cCls = head.indexOf("etf underlying"); val cKey = head.indexOf("underlying key")
        if (cSym < 0 || cIsin < 0) return emptyMap()
        return lines.drop(1).mapNotNull { l ->
            val p = split(l); val sym = p.getOrNull(cSym)?.uppercase()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val und = p.getOrNull(cUnd).orEmpty()
            Listed(sym, und, p.getOrNull(cIsin).orEmpty(), assetClass(p.getOrNull(cCls).orEmpty()), p.getOrNull(cKey)?.takeIf { it.isNotBlank() } ?: und)
        }.associateBy { it.symbol }
    }

    private fun assetClass(s: String) = when {
        s.equals("equity", true) -> "Equity"; s.equals("commodity", true) -> "Commodity"; s.equals("debt", true) -> "Debt"
        s.contains("global", true) -> "Global"; s.isBlank() -> "Other"; else -> s.lowercase().replaceFirstChar { it.uppercase() }
    }

    /** Underlying keys are spelt inconsistently ("NIFTY 50 Equal Weight" / "Nifty 50 Equal Weight", "GOLD"): one display name per key. */
    fun keyName(k: String) = k.trim().replace(Regex("""\s+"""), " ").let { t -> if (t == t.uppercase() && t.length >= 4) t.lowercase().split(' ').joinToString(" ") { w -> w.replaceFirstChar { it.uppercase() } } else t }

    /** A tile-sized name: "Nifty Bank" → "Bank", "Overnight ETFs and Liquid ETF" → "Liquid", "Nifty 50" stays. */
    fun tileName(key: String) = when {
        key.contains("liquid", true) || key.contains("overnight", true) -> "Liquid"
        key.startsWith("Global", true) -> "Global"
        key.startsWith("Nifty ", true) && !key.drop(6).first().isDigit() -> key.drop(6)
        else -> key
    }
}

/** Arithmetic on one NAV history. Pure. */
internal object FundsLabMath {
    /** Return over [months] ending on each day, oldest first: total % up to a year, compound % a year beyond. Skips days whose start falls in a gap of over 10 days. */
    fun rolling(dates: List<LocalDate>, navs: List<Double>, months: Int): List<Pair<LocalDate, Double>> = dates.indices.mapNotNull { i ->
        val target = dates[i].minusMonths(months.toLong())
        val j = FundsMath.atOrBefore(dates, target) ?: return@mapNotNull null
        if (ChronoUnit.DAYS.between(dates[j], target) > 10) return@mapNotNull null
        dates[i] to if (months <= 12) (navs[i] / navs[j] - 1) * 100 else Quant.cagr(navs[j], navs[i], months / 12.0)
    }

    fun pctile(sorted: List<Double>, p: Double): Double {
        if (sorted.size == 1) return sorted[0]
        val x = p * (sorted.size - 1); val lo = x.toInt().coerceAtMost(sorted.size - 2)
        return sorted[lo] + (sorted[lo + 1] - sorted[lo]) * (x - lo)
    }

    /** A fall from a high to the next new high (or to today when not yet regained). */
    class Episode(val peak: LocalDate, val trough: LocalDate, val recovered: LocalDate?, val depth: Double)

    fun episodes(dates: List<LocalDate>, navs: List<Double>, min: Double): List<Episode> {
        val out = mutableListOf<Episode>(); var peakI = 0; var troughI = 0
        fun depth() = (navs[troughI] / navs[peakI] - 1) * 100
        for (i in 1 until navs.size) {
            if (navs[i] >= navs[peakI]) {
                if (depth() <= min) out += Episode(dates[peakI], dates[troughI], dates[i], depth())
                peakI = i; troughI = i
            } else if (navs[i] < navs[troughI]) troughI = i
        }
        if (depth() <= min) out += Episode(dates[peakI], dates[troughI], null, depth())
        return out
    }

    /** First index on or after [day] (the size when every date is earlier). */
    fun from(dates: List<LocalDate>, day: LocalDate) = dates.binarySearch(day).let { if (it >= 0) it else -it - 1 }

    /** Evenly spaced indices from [from] to the end (always keeping the first, the last and any index in [keep]). */
    fun sample(size: Int, max: Int, from: Int = 0, keep: Collection<Int> = emptyList()): List<Int> {
        val n = size - from; if (n <= max) return (from until size).toList()
        val step = Math.ceil(n / max.toDouble()).toInt()
        return ((from until size step step) + (size - 1) + keep.filter { it in from until size }).distinct().sorted()
    }
}

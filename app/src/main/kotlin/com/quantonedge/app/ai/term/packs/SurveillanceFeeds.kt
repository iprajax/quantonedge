package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.term.Feeds
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.a
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.J.s
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale

/** The exchange's and the regulator's own lists and files behind the surveillance pack: URL builders and parsers. */
internal object SurveillanceFeeds {
    private val DDMMYYYY = DateTimeFormatter.ofPattern("ddMMyyyy", Locale.ENGLISH)
    private val DMY = DateTimeFormatter.ofPattern("dd-MM-yyyy", Locale.ENGLISH)
    private val DMONY = DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern("dd-MMM-yyyy").toFormatter(Locale.ENGLISH)
    private val ANN_TIME = DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern("dd-MMM-yyyy HH:mm:ss").toFormatter(Locale.ENGLISH)
    private val SEBI_DATE = DateTimeFormatter.ofPattern("MMM dd, yyyy", Locale.ENGLISH)
    private val YMD = DateTimeFormatter.BASIC_ISO_DATE
    private val ARCH = Bhavcopy.HOST

    // ---------------------------------------------------------------- ASM / GSM / ESM

    /** One stock on one NSE surveillance list. [frame] is LT-ASM, ST-ASM, GSM or ESM; [stage] a roman numeral or "0". */
    data class Listing(val symbol: String, val company: String, val frame: String, val stage: String, val code: String)

    val FRAMES = listOf("LT-ASM", "ST-ASM", "GSM", "ESM")
    private val ROMAN = listOf("0", "I", "II", "III", "IV", "V", "VI")
    fun rank(stage: String) = ROMAN.indexOf(stage).coerceAtLeast(0)

    fun parseLists(asm: String, gsm: String, esm: String): List<Listing> {
        val a = J.obj(asm)
        val asmRows = listOf("longterm", "shortterm").flatMap { k -> a?.o(k)?.a("data").orEmpty() }.mapNotNull { o ->
            val sym = o.s("symbol").ifBlank { return@mapNotNull null }
            val frame = if (o.s("survCode").uppercase().startsWith("ST")) "ST-ASM" else "LT-ASM"
            Listing(sym, o.s("companyName"), frame, o.s("asmSurvIndicator").removePrefix("Stage").trim(), o.s("survCode"))
        }
        val gsmRows = J.arr(gsm, "data").mapNotNull { o ->
            val sym = o.s("symbol").ifBlank { return@mapNotNull null }
            val stage = Regex("""GSM\s*-?\s*(VI|IV|V|III|II|I|0)\b""").find(o.s("survCode"))?.groupValues?.get(1) ?: o.s("gsmStage")
            Listing(sym, o.s("companyName"), "GSM", stage, o.s("survCode"))
        }
        val esmRows = J.arr(esm, "data").mapNotNull { o ->
            val sym = o.s("symbol").ifBlank { return@mapNotNull null }
            Listing(sym, o.s("companyName"), "ESM", o.s("esmSurvIndicator").removePrefix("Stage").trim(), o.s("survCode"))
        }
        return (asmRows + gsmRows + esmRows).filter { it.stage in ROMAN }.distinctBy { it.symbol + it.frame }
    }

    suspend fun lists(f: Fetch): List<Listing> = coroutineScope {
        val asm = async { runCatching { f.nse("reportASM") }.getOrDefault("") }
        val gsm = async { runCatching { f.nse("reportGSM") }.getOrDefault("") }
        val esm = async { runCatching { f.nse("reportESM") }.getOrDefault("") }
        parseLists(asm.await(), gsm.await(), esm.await())
    }

    // ---------------------------------------------------------------- F&O ban

    data class Ban(val date: LocalDate, val symbols: List<String>)

    fun banUrl(d: LocalDate) = "https://$ARCH/archives/fo/sec_ban/fo_secban_${d.format(DDMMYYYY)}.csv"
    val BAN_NEXT_URL = "https://$ARCH/content/fo/fo_secban.csv"

    fun parseBan(csv: String): Ban? {
        val lines = csv.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        val m = Regex("""(?i)^Securities in Ban For Trade Date\s+(\d{2}-[A-Z]{3}-\d{4})""").find(lines.firstOrNull() ?: return null) ?: return null
        val date = runCatching { LocalDate.parse(m.groupValues[1], DMONY) }.getOrNull() ?: return null
        val syms = lines.drop(1).mapNotNull { l -> l.split(',').getOrNull(1)?.trim()?.uppercase()?.takeIf { it.matches(Regex("""[A-Z][A-Z0-9&\-]{1,18}""")) } }
        return Ban(date, syms)
    }

    /** Ban lists of the last [n] weekdays that have a file, plus the list NSE has already posted for the next session; oldest first. */
    suspend fun banHistory(f: Fetch, n: Int): List<Ban> = coroutineScope {
        val next = async { runCatching { parseBan(f.get(BAN_NEXT_URL)) }.getOrNull() }
        val past = daily(f, n) { d -> parseBan(f.get(banUrl(d))) }
        (past + listOfNotNull(next.await())).distinctBy { it.date }.sortedBy { it.date }
    }

    // ---------------------------------------------------------------- short selling

    data class Short(val symbol: String, val name: String, val date: LocalDate, val qty: Long)

    fun shortUrl(d: LocalDate) = "https://$ARCH/archives/equities/shortSelling/shortselling_${d.format(DDMMYYYY)}.csv"

    fun parseShorts(csv: String): List<Short> {
        val lines = csv.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        if (lines.isEmpty() || !lines[0].contains("Symbol", true) || !lines[0].contains("Quantity", true)) return emptyList()
        return lines.drop(1).mapNotNull { l ->
            val p = splitCsv(l).map { it.trim() }
            if (p.size < 4) return@mapNotNull null
            val date = runCatching { LocalDate.parse(p[2], DMONY) }.getOrNull() ?: return@mapNotNull null
            val qty = p[3].replace(",", "").toLongOrNull()?.takeIf { it > 0 } ?: return@mapNotNull null
            Short(p[1].uppercase(), p[0], date, qty)
        }
    }

    // ---------------------------------------------------------------- VaR margins

    /** NSE Clearing's VaR margin rates for one security, all in % of value. [applicable] is what a buyer must put up. */
    data class Margin(val symbol: String, val secVar: Double, val idxVar: Double, val varMargin: Double, val elm: Double, val adhoc: Double, val applicable: Double)

    fun varUrl(d: LocalDate) = "https://$ARCH/archives/nsccl/var/C_VAR1_${d.format(DDMMYYYY)}_6.DAT"

    private val EQUITY_SERIES = setOf("EQ", "BE", "BZ", "SM", "ST")

    /** Equity rows only (EQ, trade-for-trade BE/BZ and SME SM/ST), where surveillance stocks trade. */
    fun parseVar(text: String): Map<String, Margin> = text.lineSequence().mapNotNull { l ->
        val p = l.trim().split(',')
        if (p.size < 10 || p[0] != "20" || p[2] !in EQUITY_SERIES) return@mapNotNull null
        val v = (4..9).map { p[it].trim().toDoubleOrNull() ?: return@mapNotNull null }
        Margin(p[1].trim().uppercase(), v[0], v[1], v[2], v[3], v[4], v[5])
    }.associateBy { it.symbol }

    suspend fun margins(f: Fetch): Pair<LocalDate, Map<String, Margin>>? = latest(f) { d -> parseVar(f.get(varUrl(d))).takeIf { it.size >= 100 } }

    // ---------------------------------------------------------------- price bands

    data class Band(val symbol: String, val series: String, val band: String, val remarks: String)
    data class BandChange(val date: LocalDate, val symbol: String, val series: String, val name: String, val from: Int, val to: Int)

    fun bandListUrl(d: LocalDate) = "https://$ARCH/content/equities/sec_list_${d.format(DDMMYYYY)}.csv"
    fun bandChangeUrl(d: LocalDate) = "https://$ARCH/content/equities/eq_band_changes_${d.format(DDMMYYYY)}.csv"

    fun parseBands(csv: String): Map<String, Band> {
        val lines = csv.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        if (lines.isEmpty() || !lines[0].startsWith("Symbol", true) || !lines[0].contains("Band", true)) return emptyMap()
        return lines.drop(1).mapNotNull { l ->
            val p = splitCsv(l).map { it.trim() }
            if (p.size < 4 || p[0].isBlank()) null else Band(p[0].uppercase(), p[1], p[3], p.getOrNull(4).orEmpty().trim('-', ' '))
        }.associateBy { it.symbol }
    }

    fun parseBandChanges(date: LocalDate, csv: String): List<BandChange>? {
        val lines = csv.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        if (lines.isEmpty() || !lines[0].startsWith("Sr", true) || !lines[0].contains("From", true)) return null
        return lines.drop(1).mapNotNull { l ->
            val p = l.split(',').map { it.trim() }
            if (p.size < 6) return@mapNotNull null
            val from = p[p.size - 2].toIntOrNull() ?: return@mapNotNull null
            val to = p[p.size - 1].toIntOrNull() ?: return@mapNotNull null
            BandChange(date, p[1].uppercase(), p[2], p.subList(3, p.size - 2).joinToString(","), from, to)
        }
    }

    suspend fun bands(f: Fetch): Pair<LocalDate, Map<String, Band>>? = latest(f) { d -> parseBands(f.get(bandListUrl(d))).takeIf { it.size >= 100 } }

    // ---------------------------------------------------------------- NSE circulars

    data class Circular(val date: LocalDate, val category: String, val department: String, val dept: String, val number: String, val subject: String, val link: String)

    fun parseCirculars(json: String): List<Circular> = J.arr(json, "data").mapNotNull { o ->
        val date = runCatching { LocalDate.parse(o.s("cirDate"), YMD) }.getOrNull() ?: return@mapNotNull null
        Circular(date, o.s("circCategory"), o.s("circDepartment"), o.s("fileDept"), o.s("circDisplayNo"), o.s("sub").replace(Regex("""\s+"""), " "), o.s("circFilelink"))
    }

    suspend fun circulars(f: Fetch, days: Long): List<Circular> =
        parseCirculars(runCatching { f.nse("circulars?fromDate=${f.today.minusDays(days).format(DMY)}&toDate=${f.today.format(DMY)}") }.getOrDefault(""))

    // ---------------------------------------------------------------- SEBI listings

    data class SebiItem(val lane: String, val date: LocalDate, val title: String, val link: String)

    /** SEBI's own listing pages (the 25 newest of each kind): consultation papers, circulars, enforcement orders. */
    val SEBI_LANES = listOf(
        "Consultation" to "https://${Feeds.SEBI_HOST}/sebiweb/home/HomeAction.do?doListing=yes&sid=4&ssid=38&smid=35",
        "Circulars" to "https://${Feeds.SEBI_HOST}/sebiweb/home/HomeAction.do?doListing=yes&sid=1&ssid=7&smid=0",
        "Orders" to "https://${Feeds.SEBI_HOST}/sebiweb/home/HomeAction.do?doListing=yes&sid=2&ssid=9&smid=0",
    )

    fun parseSebiListing(lane: String, html: String): List<SebiItem> = Regex("""<tr[^>]*>([\s\S]*?)</tr>""").findAll(html).mapNotNull { m ->
        val row = m.groupValues[1]
        val date = Regex("""[A-Z][a-z]{2} \d{2}, \d{4}""").find(row)?.value?.let { runCatching { LocalDate.parse(it, SEBI_DATE) }.getOrNull() } ?: return@mapNotNull null
        val a = Regex("""<a\s+href="([^"]+)"[^>]*?title="([^"]*)"""").find(row) ?: return@mapNotNull null
        val title = a.groupValues[2].substringBefore("<a ").replace("​", "").replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'")
            .replace(Regex("""\s+"""), " ").trim()
        SebiItem(lane, date, title, a.groupValues[1]).takeIf { title.isNotBlank() }
    }.toList()

    suspend fun sebi(f: Fetch): List<SebiItem> = coroutineScope {
        SEBI_LANES.map { (lane, url) -> async { runCatching { parseSebiListing(lane, f.get(url)) }.getOrDefault(emptyList()) } }.awaitAll().flatten()
    }

    // ---------------------------------------------------------------- company filings

    data class Filing(val symbol: String, val company: String, val subject: String, val text: String, val at: LocalDateTime, val link: String)

    fun parseFilings(json: String): List<Filing> = J.arr(json, "data").mapNotNull { o ->
        val at = runCatching { LocalDateTime.parse(o.s("an_dt"), ANN_TIME) }.getOrNull() ?: return@mapNotNull null
        Filing(o.s("symbol").uppercase(), o.s("sm_name"), o.s("desc"), o.s("attchmntText").replace(Regex("""\s+"""), " "), at, o.s("attchmntFile"))
    }

    suspend fun filings(f: Fetch, days: Long, symbol: String?): List<Filing> = parseFilings(runCatching {
        f.nse("corporate-announcements?index=equities&from_date=${f.today.minusDays(days).format(DMY)}&to_date=${f.today.format(DMY)}" + (symbol?.let { "&symbol=$it" } ?: ""))
    }.getOrDefault(""))

    // ---------------------------------------------------------------- shared

    fun weekdays(today: LocalDate, n: Int): List<LocalDate> = generateSequence(today) { it.minusDays(1) }.filter { it.dayOfWeek.value <= 5 }.take(n).toList()

    /** One parsed file per weekday for the last [n] weekdays (fetched together); days with no file are left out. */
    suspend fun <T> daily(f: Fetch, n: Int, read: suspend (LocalDate) -> T?): List<T> = coroutineScope {
        weekdays(f.today, n).map { d -> async { runCatching { read(d) }.getOrNull() } }.awaitAll().filterNotNull()
    }

    /** The newest weekday file that parses, walking back a week. */
    private suspend fun <T> latest(f: Fetch, read: suspend (LocalDate) -> T?): Pair<LocalDate, T>? {
        for (d in weekdays(f.today, 6)) runCatching { read(d) }.getOrNull()?.let { return d to it }
        return null
    }

    /** The last close in the phone's market history, or null when the stock isn't in it. */
    fun lastClose(p: Panel?, symbol: String): Double? {
        val s = p?.of(symbol) ?: return null
        return (p.days - 1 downTo maxOf(0, p.days - 10)).firstOrNull { !p.adj[s][it].isNaN() }?.let { p.adj[s][it].toDouble() }
    }

    fun splitCsv(line: String): List<String> {
        val out = mutableListOf<String>(); val cur = StringBuilder(); var q = false
        for (ch in line) when {
            ch == '"' -> q = !q
            ch == ',' && !q -> { out += cur.toString(); cur.setLength(0) }
            else -> cur.append(ch)
        }
        out += cur.toString()
        return out
    }
}

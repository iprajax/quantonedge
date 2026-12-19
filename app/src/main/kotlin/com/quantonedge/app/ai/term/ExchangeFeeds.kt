package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.data.EventActs
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Direct, free, public Indian exchange & regulator data feeds (zero API key, zero cookies):
 *  - NSE Archives Full Delivery Bhavcopy (`sec_bhavdata_full_DDMMYYYY.csv` — includes DELIV_QTY & DELIV_PER!)
 *  - NSE Archives Bulk & Block Deals CSVs (`bulk.csv`, `block.csv`)
 *  - NSE Archives Official RSS feeds (Corporate Announcements, PIT Insider Trading, Financial Results, Corporate Actions, Board Meetings, Circulars)
 *  - BSE India Official Exchange Notices RSS (`www.bseindia.com/data/xml/notices.xml`)
 *  - AMFI India Official Daily Mutual Fund NAV Dump (`portal.amfiindia.com/spages/NAVAll.txt`)
 *
 * Pure URL builders + parsers; all network fetches pass through [Fetch.get] on [Hosts.ALLOWED].
 */
object ExchangeFeeds {
    private val DDMMYYYY = DateTimeFormatter.ofPattern("ddMMyyyy", Locale.ENGLISH)

    /** Official NSE full equity bhavcopy WITH delivery quantity & delivery percentage (`DELIV_PER`). */
    fun deliveryUrl(day: LocalDate) = "https://${Bhavcopy.HOST}/products/content/sec_bhavdata_full_${day.format(DDMMYYYY)}.csv"

    val BULK_CSV_URL = "https://${Bhavcopy.HOST}/content/equities/bulk.csv"
    val BLOCK_CSV_URL = "https://${Bhavcopy.HOST}/content/equities/block.csv"
    val NSE_ANNOUNCEMENTS_RSS = "https://${Bhavcopy.HOST}/content/RSS/Online_announcements.xml"
    val NSE_CORP_ACTIONS_RSS = "https://${Bhavcopy.HOST}/content/RSS/Corporate_action.xml"
    val NSE_BOARD_RSS = "https://${Bhavcopy.HOST}/content/RSS/Board_Meetings.xml"
    val NSE_INSIDER_RSS = "https://${Bhavcopy.HOST}/content/RSS/Insider_Trading.xml"
    val NSE_RESULTS_RSS = "https://${Bhavcopy.HOST}/content/RSS/Financial_Results.xml"
    val NSE_CIRCULARS_RSS = "https://${Bhavcopy.HOST}/content/RSS/Circulars.xml"
    val NSE_ANNUAL_REPORTS_RSS = "https://${Bhavcopy.HOST}/content/RSS/Annual_Reports.xml"
    val BSE_NOTICES_RSS = "https://${Feeds.BSE_HOST}/data/xml/notices.xml"
    val AMFI_NAV_URL = "https://${Feeds.AMFI_HOST}/spages/NAVAll.txt"
    val FO_BAN_CSV_URL = "https://${Bhavcopy.HOST}/content/fo/fo_secban.csv"

    /** FII / DII / Pro / Client exact F&O Open Interest CSV (zero auth). */
    fun participantOiUrl(day: LocalDate) = "https://${Bhavcopy.HOST}/content/nsccl/fao_participant_oi_${day.format(DDMMYYYY)}.csv"
    /** FII / DII / Pro / Client daily F&O Trading Volume CSV (zero auth). */
    fun participantVolUrl(day: LocalDate) = "https://${Bhavcopy.HOST}/content/nsccl/fao_participant_vol_${day.format(DDMMYYYY)}.csv"
    /** NSE Clearing Corporation official EWMA daily & annualized equity volatility CSV. */
    fun cmVoltUrl(day: LocalDate) = "https://${Bhavcopy.HOST}/archives/nsccl/volt/CMVOLT_${day.format(DDMMYYYY)}.CSV"
    /** NSE official corporate-action-adjusted 52-week High & Low CSV. */
    fun wk52Url(day: LocalDate) = "https://${Bhavcopy.HOST}/content/CM_52_wk_High_low_${day.format(DDMMYYYY)}.csv"
    /** Official Nifty Indices constituent CSV (`nifty50`, `niftymidcap150`, `niftysmallcap250`, `niftydivopp50`). */
    fun niftyIndexUrl(slug: String) = "https://${com.quantonedge.app.ai.data.Sectors.MEMBERS_HOST}/IndexConstituent/ind_${slug}list.csv"

    data class ParticipantRow(
        val type: String,
        val futIdxLong: Long, val futIdxShort: Long,
        val futStkLong: Long, val futStkShort: Long,
        val optIdxCallLong: Long, val optIdxPutLong: Long,
        val optIdxCallShort: Long, val optIdxPutShort: Long,
        val totalLong: Long, val totalShort: Long,
    ) {
        val futIdxNet get() = futIdxLong - futIdxShort
        val futIdxLongPct get() = if (futIdxLong + futIdxShort > 0) futIdxLong * 100.0 / (futIdxLong + futIdxShort) else 50.0
        val futStkNet get() = futStkLong - futStkShort
    }

    data class VoltRow(val symbol: String, val date: String, val close: Double, val prevClose: Double, val dailyVolPct: Double, val annualVolPct: Double) {
        val changePct get() = if (prevClose > 0) (close - prevClose) / prevClose * 100.0 else 0.0
    }

    data class Wk52Row(val symbol: String, val high52: Double, val highDate: String, val low52: Double, val lowDate: String)

    data class IndexMember(val company: String, val industry: String, val symbol: String, val isin: String)

    data class DeliveryRow(
        val symbol: String,
        val date: String,
        val close: Double,
        val prevClose: Double,
        val volume: Long,
        val turnoverCr: Double,
        val deliveryQty: Long,
        val deliveryPct: Double,
    ) {
        val changePct get() = if (prevClose > 0) (close - prevClose) / prevClose * 100.0 else 0.0
    }

    data class CsvDeal(
        val kind: String,
        val date: String,
        val symbol: String,
        val company: String,
        val client: String,
        val buy: Boolean,
        val qty: Long,
        val price: Double,
    ) {
        val valueCr get() = qty * price / 1e7
    }

    data class ExchangeItem(
        val exchange: String,
        val kind: String,
        val title: String,
        val description: String,
        val pubDate: String,
        val link: String,
        val symbol: String? = null,
    )

    data class AmfiScheme(
        val code: String,
        val name: String,
        val amc: String,
        val nav: Double,
        val date: String,
        val direct: Boolean,
        /** The scheme without its plan and option, and those two on their own, where AMFI publishes them as separate columns. */
        val scheme: String = name,
        val plan: String = "",
        val option: String = "",
    )

    /** One session of a stock's delivery history from NSE's security-wise archive. */
    data class DeliveryDay(val date: LocalDate, val close: Double, val deliveryPct: Double)

    private val DD_MM_YYYY = DateTimeFormatter.ofPattern("dd-MM-yyyy", Locale.ENGLISH)
    private val D_MMM_YYYY = DateTimeFormatter.ofPattern("dd-MMM-yyyy", Locale.ENGLISH)

    /** NSE API path (for [Fetch.nse]) of one stock's daily price, volume and delivery between two dates. */
    fun deliveryHistoryPath(symbol: String, from: LocalDate, to: LocalDate) =
        "historicalOR/generateSecurityWiseHistoricalData?from=${from.format(DD_MM_YYYY)}&to=${to.format(DD_MM_YYYY)}&symbol=${com.quantonedge.app.ai.WebData.encode(symbol)}&type=priceVolumeDeliverable&series=ALL"

    /** Parses the security-wise archive reply into EQ-series sessions, oldest first. */
    fun parseDeliveryHistory(json: String): List<DeliveryDay> = J.arr(json, "data").mapNotNull { o ->
        with(J) {
            if (o.s("CH_SERIES") != "EQ") return@mapNotNull null
            val day = runCatching { LocalDate.parse(o.s("mTIMESTAMP"), D_MMM_YYYY) }.getOrNull() ?: return@mapNotNull null
            val pct = o.d("COP_DELIV_PERC") ?: return@mapNotNull null
            val close = o.d("CH_CLOSING_PRICE")?.takeIf { it > 0 } ?: return@mapNotNull null
            DeliveryDay(day, close, pct)
        }
    }.sortedBy { it.date }

    /** Parses NSE's `sec_bhavdata_full_DDMMYYYY.csv` into EQ-series delivery rows. */
    fun parseDeliveryCsv(csv: String): List<DeliveryRow> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        if (lines.size < 2) return emptyList()
        val head = lines[0].split(',').map { it.trim().uppercase() }
        fun idx(name: String) = head.indexOf(name)
        val cSym = idx("SYMBOL"); val cSer = idx("SERIES"); val cDate = idx("DATE1")
        val cPrev = idx("PREV_CLOSE"); val cClose = idx("CLOSE_PRICE")
        val cVol = idx("TTL_TRD_QNTY"); val cTurn = idx("TURNOVER_LACS")
        val cDQ = idx("DELIV_QTY"); val cDP = idx("DELIV_PER")
        if (cSym < 0 || cClose < 0 || cDP < 0) return emptyList()
        return lines.drop(1).mapNotNull { line ->
            val p = line.split(',').map { it.trim() }
            if (cSer >= 0 && p.getOrNull(cSer) != "EQ") return@mapNotNull null
            val sym = p.getOrNull(cSym)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val close = p.getOrNull(cClose)?.toDoubleOrNull()?.takeIf { it > 0 } ?: return@mapNotNull null
            val prev = p.getOrNull(cPrev)?.toDoubleOrNull() ?: close
            val vol = p.getOrNull(cVol)?.toLongOrNull() ?: 0L
            val turnCr = (p.getOrNull(cTurn)?.toDoubleOrNull() ?: 0.0) / 100.0
            val dq = p.getOrNull(cDQ)?.toLongOrNull() ?: 0L
            val dp = p.getOrNull(cDP)?.toDoubleOrNull() ?: return@mapNotNull null
            DeliveryRow(sym, p.getOrNull(cDate).orEmpty(), close, prev, vol, turnCr, dq, dp)
        }
    }

    /** Fetches the latest available NSE delivery CSV (walks back up to 6 days over weekends/holidays). */
    suspend fun latestDelivery(f: Fetch): Pair<LocalDate, List<DeliveryRow>>? {
        for (back in 0..6) {
            val d = f.today.minusDays(back.toLong())
            if (d.dayOfWeek.value > 5) continue
            val raw = runCatching { f.get(deliveryUrl(d)) }.getOrDefault("")
            val rows = parseDeliveryCsv(raw)
            if (rows.size >= 50) return d to rows
        }
        return null
    }

    /** Parses NSE's official `bulk.csv` or `block.csv` (RFC-4180 aware for quoted client names). */
    fun parseDealsCsv(csv: String, kind: String): List<CsvDeal> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        if (lines.size < 2) return emptyList()
        return lines.drop(1).mapNotNull { line ->
            val p = splitCsvLine(line)
            if (p.size < 7) return@mapNotNull null
            val sym = p[1].trim().uppercase()
            val qty = p[5].replace(",", "").trim().toLongOrNull() ?: return@mapNotNull null
            val price = p[6].replace(",", "").trim().toDoubleOrNull() ?: return@mapNotNull null
            if (sym.isBlank() || qty <= 0 || price <= 0) return@mapNotNull null
            CsvDeal(
                kind = kind,
                date = p[0].trim(),
                symbol = sym,
                company = p[2].trim(),
                client = p[3].trim(),
                buy = p[4].trim().uppercase().startsWith("B"),
                qty = qty,
                price = price,
            )
        }
    }

    private fun splitCsvLine(line: String): List<String> {
        val out = mutableListOf<String>()
        val cur = StringBuilder()
        var inQuotes = false
        for (ch in line) {
            when {
                ch == '"' -> inQuotes = !inQuotes
                ch == ',' && !inQuotes -> { out += cur.toString(); cur.setLength(0) }
                else -> cur.append(ch)
            }
        }
        out += cur.toString()
        return out
    }

    private val ITEM_RE = Regex("""<item\b[^>]*>(.*?)</item>""", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE))
    private fun xmlTag(block: String, tag: String): String {
        val m = Regex("""<$tag\b[^>]*>(.*?)</$tag>""", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE)).find(block) ?: return ""
        return m.groupValues[1]
            .replace(Regex("""<!\[CDATA\[(.*?)]]>""", RegexOption.DOT_MATCHES_ALL), "$1")
            .replace(Regex("""<[^>]+>"""), " ")
            .replace("&amp;", "&").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&apos;", "'")
            .replace(Regex("""\s+"""), " ").trim()
    }

    /** Parses any NSE or BSE official RSS 2.0 feed cleanly into structured exchange items. */
    fun parseExchangeRss(xml: String, exchange: String, kind: String, max: Int = 25): List<ExchangeItem> {
        if (xml.isBlank() || !xml.contains("<item", ignoreCase = true)) return emptyList()
        return ITEM_RE.findAll(xml).take(max).mapNotNull { m ->
            val b = m.groupValues[1]
            val title = xmlTag(b, "title")
            if (title.isBlank()) return@mapNotNull null
            val desc = xmlTag(b, "description")
            val pub = xmlTag(b, "pubDate")
            val link = xmlTag(b, "link")
            val symGuess = Regex("""^([A-Z0-9&\-]{2,15})\s*[-:|]""").find(title)?.groupValues?.get(1)
            ExchangeItem(exchange, kind, title.take(150), desc.take(220), pub, link, symGuess)
        }.toList()
    }

    /**
     * Searches AMFI's official daily semicolon-delimited `NAVAll.txt` dump for matching mutual fund schemes.
     * Reads both layouts AMFI has published: `…;Scheme Name;NAV;Date` and `…;Scheme Name;Plan;Option;NAV;Date`.
     */
    fun parseAmfiNav(text: String, query: String, max: Int = 20): List<AmfiScheme> {
        if (text.isBlank()) return emptyList()
        val words = query.trim().lowercase().split(Regex("""\s+""")).filter { it.length >= 2 }
        var curAmc = ""
        val out = mutableListOf<AmfiScheme>()
        for (raw in text.lineSequence()) {
            val line = raw.trim()
            if (line.isBlank()) continue
            if (!line.contains(';')) {
                if (!line.startsWith("Open Ended", true) && !line.startsWith("Close Ended", true) && !line.startsWith("Interval", true)) {
                    curAmc = line
                }
                continue
            }
            val p = line.split(';')
            if (p.size < 6) continue
            val code = p[0].trim()
            if (!code.all { it.isDigit() } || code.length < 5) continue
            val wide = p.size >= 8
            val parts = if (wide) listOf(p[3], p[4], p[5]).map { it.trim() } else listOf(p[3].trim(), "", "")
            val name = parts.filter { it.isNotEmpty() && it != "-" }.joinToString(" - ")
            val nav = p[if (wide) 6 else 4].trim().toDoubleOrNull() ?: continue
            val date = p[if (wide) 7 else 5].trim()
            val hay = "$name $curAmc $code".lowercase()
            if (words.isNotEmpty() && !words.all { it in hay }) continue
            out += AmfiScheme(code, name, curAmc, nav, date, direct = name.contains("Direct", true), scheme = parts[0], plan = parts[1], option = parts[2])
            if (out.size >= max * 3) break
        }
        // Prefer Direct Growth plans first when displaying search hits
        return out.sortedWith(compareByDescending<AmfiScheme> { it.direct && it.name.contains("Growth", true) }.thenByDescending { it.direct }).take(max)
    }

    /** Parses NSE `fao_participant_oi_*.csv` or `fao_participant_vol_*.csv` into FII/DII/Pro/Client rows. */
    fun parseParticipantCsv(csv: String): List<ParticipantRow> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        val headerIdx = lines.indexOfFirst { it.startsWith("Client Type", ignoreCase = true) }
        if (headerIdx < 0) return emptyList()
        return lines.drop(headerIdx + 1).mapNotNull { line ->
            val p = line.split(',').map { it.trim() }
            if (p.size < 15) return@mapNotNull null
            val t = p[0]
            if (t.equals("TOTAL", true) || t.isBlank()) return@mapNotNull null
            fun l(i: Int) = p.getOrNull(i)?.toDoubleOrNull()?.toLong() ?: 0L
            ParticipantRow(t, l(1), l(2), l(3), l(4), l(5), l(6), l(7), l(8), l(13), l(14))
        }
    }

    /** Parses NSE `fo_secban.csv` → (tradeDateLabel, list of banned NSE symbols). */
    fun parseFoBanCsv(csv: String): Pair<String, List<String>> {
        val lines = csv.lineSequence().map { it.trimEnd('\r').trim() }.filter { it.isNotBlank() }.toList()
        if (lines.isEmpty()) return "" to emptyList()
        val head = Regex("""(?i)Trade Date\s*([^:]+)""").find(lines.first())?.groupValues?.get(1)?.trim().orEmpty()
        val syms = lines.drop(1).mapNotNull { line ->
            val parts = line.split(',').map { it.trim() }
            val sym = if (parts.size >= 2) parts[1] else parts[0]
            sym.uppercase().takeIf { Regex("""^[A-Z][A-Z0-9&\-]{1,18}$""").matches(it) }
        }
        return head to syms
    }

    /** Parses NSE Clearing Corporation `CMVOLT_DDMMYYYY.CSV`. */
    fun parseCmVoltCsv(csv: String): List<VoltRow> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        if (lines.size < 2) return emptyList()
        return lines.drop(1).mapNotNull { line ->
            val p = line.split(',').map { it.trim() }
            if (p.size < 8) return@mapNotNull null
            val sym = p[1].uppercase(); val close = p[2].toDoubleOrNull() ?: return@mapNotNull null
            val prev = p[3].toDoubleOrNull() ?: close
            val dVol = (p[6].toDoubleOrNull() ?: return@mapNotNull null) * 100.0
            val aVol = (p[7].toDoubleOrNull() ?: return@mapNotNull null) * 100.0
            if (sym.isBlank() || close <= 0 || aVol <= 0) return@mapNotNull null
            VoltRow(sym, p[0], close, prev, dVol, aVol)
        }
    }

    /** Parses NSE official corporate-action-adjusted `CM_52_wk_High_low_DDMMYYYY.csv`. */
    fun parseWk52Csv(csv: String): List<Wk52Row> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        val hiIdx = lines.indexOfFirst { it.contains("Adjusted_52_Week_High", ignoreCase = true) }
        if (hiIdx < 0) return emptyList()
        return lines.drop(hiIdx + 1).mapNotNull { line ->
            val p = splitCsvLine(line).map { it.trim() }
            if (p.size < 6 || p[1] != "EQ") return@mapNotNull null
            val hi = p[2].toDoubleOrNull() ?: return@mapNotNull null
            val lo = p[4].toDoubleOrNull() ?: return@mapNotNull null
            Wk52Row(p[0].uppercase(), hi, p[3], lo, p[5])
        }
    }

    /** Parses official Nifty Indices constituent CSVs (`niftyindices.com`). */
    fun parseIndexConstituents(csv: String): List<IndexMember> {
        val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
        if (lines.size < 2 || !lines.first().contains("Symbol", true)) return emptyList()
        return lines.drop(1).mapNotNull { line ->
            val p = splitCsvLine(line).map { it.trim() }
            if (p.size < 5) return@mapNotNull null
            val sym = p[2].uppercase().takeIf { it.isNotBlank() } ?: return@mapNotNull null
            IndexMember(p[0], p[1], sym, p[4])
        }
    }

    suspend fun latestParticipantOi(f: Fetch): Pair<LocalDate, List<ParticipantRow>>? = latestByDay(f, ::participantOiUrl, ::parseParticipantCsv, minRows = 3)
    suspend fun latestParticipantVol(f: Fetch): Pair<LocalDate, List<ParticipantRow>>? = latestByDay(f, ::participantVolUrl, ::parseParticipantCsv, minRows = 3)
    suspend fun latestCmVolt(f: Fetch): Pair<LocalDate, List<VoltRow>>? = latestByDay(f, ::cmVoltUrl, ::parseCmVoltCsv, minRows = 50)
    suspend fun latestWk52(f: Fetch): Pair<LocalDate, List<Wk52Row>>? = latestByDay(f, ::wk52Url, ::parseWk52Csv, minRows = 50)

    private suspend fun <T> latestByDay(f: Fetch, urlFor: (LocalDate) -> String, parse: (String) -> List<T>, minRows: Int): Pair<LocalDate, List<T>>? {
        for (back in 0..6) {
            val d = f.today.minusDays(back.toLong())
            if (d.dayOfWeek.value > 5) continue
            val raw = runCatching { f.get(urlFor(d)) }.getOrDefault("")
            val rows = parse(raw)
            if (rows.size >= minRows) return d to rows
        }
        return null
    }
}

/** Bins and markers for the "screenmap" chart: every scanned stock counted into round-edged bins of one measure, the picks counted inside their bin. */
internal object ScreenMap {
    /**
     * [all] holds the measure for every scanned stock, [picks] the same measure for the stocks that passed.
     * The outer 2% on each side are folded into the end bins (marked open), so one outlier cannot flatten the picture.
     * With [anchor] (a rule's cut-off) one bin edge falls exactly on it, so no bin straddles the rule.
     */
    fun bins(all: List<Double>, picks: List<Double> = emptyList(), target: Int = 14, anchor: Double? = null): List<Map<String, Any>> {
        val v = all.filter { it.isFinite() }.sorted()
        if (v.size < 2) return emptyList()
        var lo = v[((v.size - 1) * 0.02).toInt()]; var hi = v[Math.ceil((v.size - 1) * 0.98).toInt()]
        if (hi <= lo) { lo = v.first(); hi = v.last() }
        if (hi <= lo) return emptyList()
        if (anchor != null) { if (v.last() >= anchor) hi = maxOf(hi, anchor); if (v.first() < anchor) lo = minOf(lo, anchor) }
        val raw = (hi - lo) / target
        val mag = Math.pow(10.0, Math.floor(Math.log10(raw)))
        val step = listOf(1.0, 2.0, 2.5, 5.0, 10.0).map { it * mag }.first { it >= raw * 0.999 }
        var start = if (anchor == null) Math.floor(lo / step) * step else anchor + Math.floor((lo - anchor) / step + 1e-9) * step
        var n = Math.ceil((hi - start) / step - 1e-9).toInt().coerceAtLeast(1)
        // values on either side of the rule get a bin of their own on that side
        if (anchor != null && v.first() < anchor && start > anchor - step / 2) { start -= step; n++ }
        if (anchor != null && v.last() >= anchor && start + n * step < anchor + step / 2) n++
        val end = start + n * step
        fun slot(x: Double) = Math.floor((x - start) / step).toInt().coerceIn(0, n - 1)
        val count = IntArray(n); val hit = IntArray(n)
        v.forEach { count[slot(it)]++ }
        picks.filter { it.isFinite() }.forEach { hit[slot(it)]++ }
        // an end bin stops where the values do (to a fifth of a step), so the axis does not run into a range no stock can be in
        val fine = step / 5
        val first = (Math.floor(v.first() / fine + 1e-9) * fine).takeIf { it > start && start + step - it >= fine - 1e-9 } ?: start
        val last = (Math.ceil(v.last() / fine - 1e-9) * fine).takeIf { it < end && it - (end - step) >= fine - 1e-9 } ?: end
        val out = (0 until n).map { i ->
            val bin = mutableMapOf<String, Any>("x0" to Flows.round(if (i == 0) first else start + i * step, 6), "x1" to Flows.round(if (i == n - 1) last else start + (i + 1) * step, 6), "count" to count[i], "picks" to hit[i])
            if (i == 0 && v.first() < start) bin["open"] = "lo"
            if (i == n - 1 && v.last() > end) bin["open"] = "hi"
            bin
        }.toMutableList()
        // an end bin cut down to a sliver joins its neighbour, unless the edge between them is the rule
        fun join(i: Int) {
            val a = out[i]; val b = out[i + 1]
            out[i] = (a + b + mapOf("x0" to a.getValue("x0"), "count" to (a.getValue("count") as Int) + (b.getValue("count") as Int), "picks" to (a.getValue("picks") as Int) + (b.getValue("picks") as Int))).toMutableMap()
            out.removeAt(i + 1)
        }
        fun notRule(edge: Double) = anchor == null || Math.abs(edge - anchor) > 1e-9
        if (out.size > 2 && last - (end - step) < step / 2 - 1e-9 && notRule(end - step)) join(out.size - 2)
        if (out.size > 2 && start + step - first < step / 2 - 1e-9 && notRule(start + step)) join(0)
        return out
    }

    fun marker(x: Double, label: String, color: String = "") = mapOf("x" to x, "label" to label, "color" to color)
    fun median(values: List<Double>): Double? = values.filter { it.isFinite() }.sorted().let { if (it.isEmpty()) null else it[it.size / 2] }
}

/** /delivery [SYMBOL] — NSE delivery %: one stock's trend and standing, or where the day's heaviest turnover was taken home. */
object DeliveryFeature : Feature {
    override val id = "delivery"
    override val usage = "/delivery INFY"
    override val help = "NSE delivery % and institutional accumulation — for one stock or top high-delivery liquid stocks"
    override val group = Group.MARKET
    override val method = "NSE's full bhavcopy with delivery (sec_bhavdata_full) for the latest session; one stock's trend comes from NSE's security-wise archive for the last 45 days. Liquid means ₹50 Cr or more traded that day; the median is taken over those stocks."
    override val triggers = listOf(
        Regex("""(?i)\b(delivery (?:percentage|pct|%|volume|data|surge|spikes?|accumulation))\b"""),
        Regex("""(?i)^delivery(?:\s+of|\s+for|\s+in)?\s+@?(?<sym>[A-Za-z][A-Za-z0-9&\-]{1,14})$"""),
    )
    override val visuals = listOf(
        Visual("oscillator", "Delivery % trend over the last 30 sessions", ArtifactCatalog.Family.MICRO,
            whenToUse = "See whether the share of a stock's volume taken to demat has been building or fading", decision = "Is delivery-backed interest building or fading",
            arg = "INFY", keywords = listOf("delivery", "delivery percentage", "demat", "accumulation")),
        Visual("screenmap", "One stock's delivery % against the market", ArtifactCatalog.Family.MICRO,
            whenToUse = "Check whether a stock's delivery share today is unusual next to every liquid NSE stock", decision = "Is today's delivery share out of the ordinary",
            arg = "INFY", keywords = listOf("delivery", "delivery rank", "liquid stocks")),
        Visual("quadrant", "Most-traded stocks: delivery vs day move", ArtifactCatalog.Family.MICRO,
            whenToUse = "See whether the day's heaviest turnover was taken home or squared off intraday", decision = "Which big-money moves had delivery behind them",
            keywords = listOf("delivery scanner", "turnover", "accumulation", "distribution")),
        Visual("block:table", "Highest delivery among liquid stocks", ArtifactCatalog.Family.MICRO,
            whenToUse = "Read the liquid stocks with the highest delivery share on up days and on down days", decision = "Which high-delivery names to open first", keywords = listOf("high delivery stocks", "delivery list", "delivery ranking")),
    )

    private const val LIQUID_CR = 50.0
    private val DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
    private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)

    override suspend fun run(arg: String, f: Fetch): String {
        val (day, rows) = ExchangeFeeds.latestDelivery(f)
            ?: return Card.error("Could not load NSE's delivery bhavcopy archive right now. Check web access or try again shortly.")
        val liquid = rows.filter { it.turnoverCr >= LIQUID_CR }
        val median = ScreenMap.median(liquid.map { it.deliveryPct })
        val q = arg.trim().removePrefix("@")
        if (q.isNotBlank()) {
            val sym = f.resolve(q) ?: q.uppercase()
            val row = rows.firstOrNull { it.symbol.equals(sym, true) }
                ?: return Card.error("No EQ-series delivery record for $sym on ${day.format(DAY)} in NSE's archive. Try /delivery for the market-wide scan.")
            val rank = rows.filter { it.turnoverCr >= 25.0 }.sortedByDescending { it.deliveryPct }.indexOfFirst { it.symbol == row.symbol } + 1
            val signal = when {
                row.deliveryPct >= 65.0 && row.changePct >= 0.5 -> "High delivery on an up day"
                row.deliveryPct >= 65.0 && row.changePct <= -0.5 -> "High delivery on a down day"
                row.deliveryPct >= 55.0 -> "Above-average delivery"
                row.deliveryPct <= 25.0 -> "Mostly intraday trading"
                else -> "Usual mix of delivery and intraday trading"
            }
            val hist = runCatching { ExchangeFeeds.parseDeliveryHistory(f.nse(ExchangeFeeds.deliveryHistoryPath(row.symbol, f.today.minusDays(45), f.today))) }.getOrDefault(emptyList())
            val avg = hist.takeIf { it.size >= 5 }?.map { it.deliveryPct }?.average()
            val above = if (liquid.isEmpty()) null else liquid.count { it.deliveryPct <= row.deliveryPct } * 100.0 / liquid.size
            val c = Card("${row.symbol} · NSE delivery · ${row.date}", if (row.deliveryPct >= 55.0) "green" else "blue")
                .headline("${f1(row.deliveryPct)}% delivery",
                    "Close ₹${N.num(row.close)} (${N.pct(row.changePct)}) · $signal", if (row.deliveryPct >= 55.0) "up" else "")
            if (avg != null) c.viz("oscillator", 210, mapOf(
                "t" to hist.map { it.date.toString() }, "line" to hist.map { it.deliveryPct }, "name" to "Delivery %", "color" to "blue",
                "min" to 0, "max" to 100, "digits" to 1, "suffix" to "%", "yLabel" to "Delivered share of volume (%)", "xLabel" to "Session",
                "thresholds" to listOf(mapOf("value" to Flows.round(avg, 1))),
            ), "Share of ${row.symbol}'s traded shares taken to demat each session. The dashed line is its own average over these ${hist.size} sessions (${f1(avg)}%).")
            val bins = ScreenMap.bins(liquid.map { it.deliveryPct })
            if (bins.isNotEmpty()) c.viz("screenmap", 200, mapOf(
                "xLabel" to "Delivery (%)", "yLabel" to "Stocks", "unit" to "%", "restLabel" to "Liquid NSE stocks", "bins" to bins,
                "markers" to listOfNotNull(ScreenMap.marker(row.deliveryPct, "${row.symbol} ${f1(row.deliveryPct)}%", "saffron"), median?.let { ScreenMap.marker(it, "Median ${f1(it)}%") }),
            ), "The ${liquid.size} NSE stocks with ₹50 Cr or more traded on ${row.date}, counted by delivery %. The marker is ${row.symbol}.")
            return c.stats(
                    "Delivery qty" to Flows.count(row.deliveryQty.toDouble()),
                    "Total traded qty" to Flows.count(row.volume.toDouble()),
                    "Turnover" to "₹${f1(row.turnoverCr)} Cr",
                    "Close / Prev" to "₹${N.num(row.close)} / ₹${N.num(row.prevClose)}",
                    "Liquid delivery rank" to (if (rank > 0) "#$rank among ₹25Cr+ stocks" else "Below ₹25Cr turnover"),
                    *listOfNotNull(avg?.let { "${hist.size}-session average" to "${f1(it)}%" }).toTypedArray(),
                )
                .note("Delivery % measures the share of traded volume taken home into demat accounts rather than squared off intraday. The file says how much was delivered, not who took it. Source: NSE Archives.")
                .sources("NSE Archives")
                .pills("/why ${row.symbol}", "/deals ${row.symbol}", "/ta ${row.symbol}", "/delivery")
                .put("symbol", row.symbol).put("delivery_pct", row.deliveryPct)
                .json("${row.symbol} recorded ${f1(row.deliveryPct)}% delivery on ${row.date} (${Flows.count(row.deliveryQty.toDouble())} of ${Flows.count(row.volume.toDouble())} shares, turnover ₹${f1(row.turnoverCr)} Cr, close ₹${N.num(row.close)}, ${N.pct(row.changePct)})" +
                    (avg?.let { ", against its ${hist.size}-session average of ${f1(it)}%" } ?: "") +
                    (above?.let { "; that is at or above ${String.format(Locale.US, "%.0f", it)}% of the ${liquid.size} liquid stocks" } ?: "") + ". $signal. Source: NSE Archives.")
        }

        val highAcc = liquid.filter { it.deliveryPct >= 55.0 && it.changePct >= 0.0 }.sortedByDescending { it.deliveryPct }.take(8)
        val highDist = liquid.filter { it.deliveryPct >= 55.0 && it.changePct < 0.0 }.sortedByDescending { it.deliveryPct }.take(5)
        val busiest = rows.sortedByDescending { it.turnoverCr }.take(14)
        val c = Card("NSE delivery scanner · ${day.format(DAY)}", "blue")
            .headline("${liquid.count { it.deliveryPct >= 60.0 }} high-delivery stocks",
                "Scanned ${rows.size} NSE equities (${liquid.size} with ≥₹50 Cr turnover)" + (median?.let { " · median delivery ${f1(it)}%" } ?: ""))
        if (busiest.isNotEmpty() && median != null) c.viz("quadrant", 250, mapOf(
            "xLabel" to "Delivery (%)", "yLabel" to "Day move (%)", "xUnit" to "%", "yUnit" to "%", "xMid" to Flows.round(median, 1), "yMid" to 0,
            "quads" to listOf("CHURN · UP", "DELIVERED · UP", "CHURN · DOWN", "DELIVERED · DOWN"),
            "points" to busiest.map { r ->
                mapOf("label" to r.symbol, "x" to Flows.round(r.deliveryPct, 1), "y" to Flows.round(r.changePct, 2), "size" to r.turnoverCr,
                    "color" to if (r.changePct >= 0) "green" else "red", "note" to "Turnover ₹${String.format(Locale.US, "%.0f", r.turnoverCr)} Cr")
            },
        ), "The ${busiest.size} most-traded stocks of the day. Right of the dashed line = more delivery than the liquid-stock median (${f1(median)}%); above zero = closed up. Bubble = turnover.")
        val leaders = (highAcc + highDist).sortedByDescending { it.deliveryPct }
        c.table("Highest delivery, ≥₹50 Cr turnover (tap for the stock)", listOf("Stock", "Move", "Deliv %", "Turnover"), leaders.map { r ->
            Card.TableRow(
                cells = listOf(r.symbol, N.pct(r.changePct), "${f1(r.deliveryPct)}%", "₹${String.format(Locale.US, "%.0f", r.turnoverCr)} Cr"),
                tones = listOf("", N.tone(r.changePct), "blue", ""),
                action = "/delivery ${r.symbol}",
            )
        })
        val topNames = highAcc.take(4).joinToString(", ") { "${it.symbol} (${String.format(Locale.US, "%.0f", it.deliveryPct)}%)" }
        return c.note("Direct from NSE Archives (`sec_bhavdata_full`). High delivery % means most of the day's volume changed hands for keeps instead of being squared off intraday.")
            .sources("NSE Archives").pills("/delivleaders", "/delivdist", "/intradaychurn", "/tape", "/deals")
            .json("NSE delivery scan for ${day.format(DAY)} across ${rows.size} equities: ${liquid.count { it.deliveryPct >= 60.0 }} liquid stocks (≥₹50 Cr turnover) posted ≥60% delivery" +
                (median?.let { "; the median liquid stock saw ${f1(it)}%" } ?: "") + (if (topNames.isEmpty()) "" else ". Highest delivery on an up day: $topNames") + ". Source: NSE Archives.")
    }
}

/** /bse [SYMBOL] — Live BSE Exchange Notices & NSE Official RSS Filings (Announcements, Insider, Results, Corp Actions). */
object BseFilingsFeature : Feature {
    override val id = "bse"
    override val usage = "/bse INFY"
    override val help = "Live BSE notices & NSE exchange filings RSS (announcements, insider trades, financial results, corp actions)"
    override val group = Group.MARKET
    override val method = "The latest items of NSE's announcement, results and insider-trading RSS wires and BSE's notices wire. Each NSE announcement is sorted into a type on the phone from the words of its subject; routine compliance filings are listed last."
    override val triggers = listOf(Regex("""(?i)\b(bse notices?|bse filings?|exchange filings?|nse rss|corporate filings? wire)\b"""))
    override val visuals = listOf(
        Visual("netbars", "What the exchange wire is about right now", ArtifactCatalog.Family.EVENTS,
            whenToUse = "See what kinds of filings are coming through NSE and BSE right now, most common first", decision = "Which type of filing to read first",
            keywords = listOf("filings", "announcements", "exchange wire", "bse notices", "nse filings")),
    )

    private class Filing(val item: ExchangeFeeds.ExchangeItem, val kind: String, val routine: Boolean)

    private fun filing(it: ExchangeFeeds.ExchangeItem): Filing = when (it.kind) {
        "Results" -> Filing(it, "Results", false)
        "Insider" -> Filing(it, "Insider trade", false)
        "Notice" -> Filing(it, "BSE notice", false)
        else -> EventActs.classify(it.description.ifBlank { it.title }).let { a -> Filing(it, a.label, a.group == EventActs.Group.ROUTINE) }
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.trim().removePrefix("@")
        val sym = if (q.isNotBlank()) (f.resolve(q) ?: q.uppercase()) else null
        val (bseItems, nseAnn, nseRes, nseIns) = coroutineScope {
            val a = async { runCatching { ExchangeFeeds.parseExchangeRss(f.get(ExchangeFeeds.BSE_NOTICES_RSS), "BSE", "Notice", 20) }.getOrDefault(emptyList()) }
            val b = async { runCatching { ExchangeFeeds.parseExchangeRss(f.get(ExchangeFeeds.NSE_ANNOUNCEMENTS_RSS), "NSE", "Announcement", 60) }.getOrDefault(emptyList()) }
            val c = async { runCatching { ExchangeFeeds.parseExchangeRss(f.get(ExchangeFeeds.NSE_RESULTS_RSS), "NSE", "Results", 15) }.getOrDefault(emptyList()) }
            val d = async { runCatching { ExchangeFeeds.parseExchangeRss(f.get(ExchangeFeeds.NSE_INSIDER_RSS), "NSE", "Insider", 15) }.getOrDefault(emptyList()) }
            listOf(a.await(), b.await(), c.await(), d.await())
        }
        val all = (nseAnn + nseRes + nseIns + bseItems).filter { item ->
            if (sym == null) true
            else item.title.contains(sym, true) || item.description.contains(sym, true) || item.title.contains(q, true)
        }.map(::filing).sortedBy { it.routine }
        if (all.isEmpty()) return Card.error(
            if (sym != null) "No recent NSE/BSE RSS filings matched $sym in the latest exchange wire. Try /bse for the full exchange feed."
            else "Could not load NSE/BSE RSS filings feeds right now. Check web access and try again."
        )
        val mix = all.groupBy { it.kind }.entries.sortedByDescending { it.value.size }.take(9)
        val c = Card(if (sym != null) "$sym · NSE & BSE filings wire" else "NSE & BSE live filings wire", "violet")
            .headline("${all.size} live filings", "NSE Announcements (${nseAnn.size}) · Results (${nseRes.size}) · Insider (${nseIns.size}) · BSE Notices (${bseItems.size})")
        if (mix.size >= 2) c.viz("netbars", 52 + mix.size * 22, mapOf(
            "unit" to "", "horizontal" to true, "color" to "blue", "yLabel" to "Filing type", "xLabel" to "Filings in the latest wire",
            "items" to mix.map { (kind, list) -> mapOf("label" to Flows.clip(kind, 17), "value" to list.size, "note" to Flows.clip("Latest: " + list.first().item.title, 44)) },
        ), "How many of the latest ${all.size} filings fall under each type, sorted on the phone from the words of each filing's subject.")
        c.rows("Latest exchange filings", all.take(12).map { fl ->
            val it = fl.item
            Card.Row(
                title = it.title,
                sub = listOf(it.pubDate.take(22), it.description.take(120)).filter { s -> s.isNotBlank() }.joinToString(" · "),
                value = it.exchange,
                tone = "",
                action = it.link.takeIf { u -> u.startsWith("https://") }.orEmpty(),
                badge = fl.kind,
                badgeTone = if (fl.routine) "" else if (it.kind == "Insider" || it.kind == "Results") "up" else "violet",
            )
        })
        return c.note("Direct official exchange RSS feeds from NSE Archives & BSE India — zero third-party scraping, zero cookie locks. Tap any item to open the official filing.")
            .sources("NSE Archives", "BSE India")
            .pills("/tape", "/deals", "/delivery", "/sebi")
            .json("${all.size} official NSE & BSE filings loaded (${nseAnn.size} announcements, ${nseRes.size} financial results, ${nseIns.size} insider disclosures, ${bseItems.size} BSE notices). Most common types: " +
                mix.take(4).joinToString(", ") { "${it.key} ${it.value.size}" } + ". Latest: " + all.take(3).joinToString("; ") { "[${it.item.exchange}] ${it.item.title}" } + ".")
    }
}

/** /amfi [query] — Official AMFI Daily Mutual Fund NAV Dump lookup (all ~15,000 Indian schemes). */
object AmfiNavFeature : Feature {
    override val id = "amfi"
    override val usage = "/amfi Parag Parikh Flexi Cap"
    override val help = "Official AMFI daily mutual fund NAV lookup across all Indian AMCs (Direct & Regular plans)"
    override val group = Group.FUNDS
    override val method = "AMFI's daily NAVAll.txt file, searched on the phone for schemes whose name or fund house contains every word typed. The direct and regular plans of one scheme and option are shown on one line."
    override val triggers = listOf(Regex("""(?i)\bamfi\s+(?:nav|fund|schemes?)?\b"""))
    override val visuals = listOf(
        Visual("netbars", "How far each direct plan's NAV is ahead of regular", ArtifactCatalog.Family.FUNDS,
            whenToUse = "Compare, scheme by scheme, how much higher the direct growth NAV stands than the regular growth NAV today", decision = "How much the regular plan's extra cost has added up to",
            arg = "Nifty 50 Index Fund", keywords = listOf("direct vs regular", "expense ratio", "commission", "nav gap", "amfi")),
        Visual("block:table", "Direct and regular NAVs side by side", ArtifactCatalog.Family.FUNDS,
            whenToUse = "Look up today's official NAV of a fund and find its direct and regular plan on one line", decision = "Which scheme and plan to open next",
            arg = "Nifty 50 Index Fund", keywords = listOf("nav", "amfi", "mutual fund", "direct plan", "regular plan")),
    )

    private fun nav(v: Double) = "₹" + String.format(Locale.US, "%.2f", v)
    private fun growth(s: ExchangeFeeds.AmfiScheme) = s.option.contains("growth", true) && !s.option.contains("idcw", true)

    private class Gap(val scheme: String, val amc: String, val pct: Double, val direct: Double, val regular: Double)
    private val NOISE = setOf("fund", "index", "plan", "mf", "mutual")

    /**
     * Chart labels short enough for a phone: the fund house (its initials when it runs to three words) and whatever else sets a scheme
     * apart from the others shown. Also returns the words every scheme shares, which the labels leave out.
     */
    private fun labels(gaps: List<Gap>): Pair<List<String>, List<String>> {
        val words = gaps.map { g -> g.scheme.split(' ').filter { it.isNotBlank() && it != "-" } }
        val common = words.map { w -> w.map { it.lowercase() }.toSet() }.reduce { a, b -> a intersect b }
        val labels = gaps.mapIndexed { i, g ->
            val house = g.amc.lowercase().split(' ').filter { it !in NOISE }.toSet()
            val own = words[i].takeWhile { it.lowercase() in house }
            val short = when { own.size >= 3 -> own.joinToString("") { it.take(1).uppercase() }; own.joinToString(" ").length > 9 -> own.first(); else -> own.joinToString(" ") }
            val rest = words[i].drop(own.size).filter { it.lowercase() !in common && it.lowercase() !in NOISE }
            Flows.clip((listOf(short) + rest).filter { it.isNotBlank() }.joinToString(" ").ifBlank { g.scheme }, 17)
        }
        return labels to words.first().filter { it.lowercase() in common }.distinct()
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.trim()
        val raw = runCatching { f.get(ExchangeFeeds.AMFI_NAV_URL) }.getOrDefault("")
        if (raw.isBlank()) return Card.error("Could not fetch AMFI's official NAV dump (portal.amfiindia.com) right now. Check web access and try again.")
        val hits = ExchangeFeeds.parseAmfiNav(raw, q.ifBlank { "Nifty 50 Index Fund Growth" }, max = 400)
        if (hits.isEmpty()) return Card.error("No AMFI mutual fund scheme matched \"$q\". Try fewer words, e.g. /amfi Parag Parikh or /amfi HDFC Mid Cap.")
        val lead = hits.first()
        val lines = hits.groupBy { if (it.plan.isBlank()) it.name else it.scheme + " · " + it.option }.entries.take(12)
        // direct and regular growth plans of one scheme hold the same portfolio, so the gap between their NAVs is the regular plan's extra expense, compounded since both began
        val gaps = hits.filter(::growth).groupBy { it.scheme }.mapNotNull { (scheme, plans) ->
            val d = plans.firstOrNull { it.direct }; val r = plans.firstOrNull { !it.direct && it.nav > 0 }
            if (d == null || r == null) null else Gap(scheme, d.amc, (d.nav / r.nav - 1.0) * 100.0, d.nav, r.nav)
        }.sortedByDescending { it.pct }
        val shown = gaps.take(12)
        val c = Card("AMFI official NAV · ${lead.date}", "green")
            .headline(nav(lead.nav), "${lead.name} (Code ${lead.code}) · ${lead.amc}")
        if (shown.size >= 2) {
            val (names, shared) = labels(shown)
            c.viz("netbars", 52 + shown.size * 22, mapOf(
                "unit" to "%", "horizontal" to true, "color" to "blue", "signed" to true, "yLabel" to "Fund house · scheme", "xLabel" to "Direct NAV above regular (%)",
                "items" to shown.mapIndexed { i, g -> mapOf("label" to names[i], "value" to Flows.round(g.pct, 2), "note" to "${g.scheme}<br>Direct ${nav(g.direct)} · Regular ${nav(g.regular)}") },
            ), (if (gaps.size > shown.size) "The ${shown.size} widest of ${gaps.size} schemes: " else "") +
                "how far each scheme's direct growth NAV stands above its regular growth NAV on ${lead.date}" + (if (shared.isEmpty()) "" else " (labels leave out \"${shared.joinToString(" ")}\")") +
                ". The gap widens the longer both plans run; below zero means they began on different days and do not compare.")
        }
        c.table("${lines.size} of ${hits.size} matching plans (tap for returns)", listOf("Scheme · option", "Direct", "Regular"), lines.map { (title, plans) ->
                val direct = plans.firstOrNull { it.direct }; val regular = plans.firstOrNull { !it.direct }
                Card.TableRow(
                    cells = listOf(Flows.clip(title, 36), direct?.let { nav(it.nav) } ?: "–", regular?.let { nav(it.nav) } ?: "–"),
                    tones = listOf("", "up", ""),
                    action = "/fund ${(direct ?: regular ?: plans.first()).code}",
                    highlight = plans.any { it.code == lead.code },
                )
            })
        return c.note("Direct from AMFI India's official daily NAVAll.txt feed, dated ${lead.date}. NAV levels of different schemes are not comparable with each other; tap a scheme for its returns, drawdown and SIP history.")
            .sources("AMFI India")
            .pills("/fund ${lead.code}", "/fundcompare ${lead.code} nifty 50 index", "/sip 10000 12 15")
            .json("Official AMFI NAV as of ${lead.date}: ${lead.name} (${lead.amc}) is ${nav(lead.nav)} (Scheme ${lead.code}). Found ${hits.size} matching plans." +
                (gaps.firstOrNull()?.let { g -> " Widest direct-over-regular growth NAV gap of ${gaps.size} schemes: ${g.scheme} at ${String.format(Locale.US, "%.2f", g.pct)}%." } ?: "") + " Source: AMFI India.")
    }
}

/** /sync — One-tap sync & freshness check for EVERY local pack, ontology, Kite cache, and live feed. */
object SyncFeature : Feature {
    override val id = "sync"
    override val usage = "/sync"
    override val help = "Check and sync all local data packs, NSE history, ontology, Kite cache and live feeds"
    override val group = Group.TOOLS
    override val needsWeb = false
    override val triggers = listOf(Regex("""(?i)^(sync( all)?( data| packs?)?|update all( data)?|refresh all( data)?|check data status)\??$"""))

    override suspend fun run(arg: String, f: Fetch): String {
        val items = f.syncAll()
        if (items.isEmpty()) return Card.error("Sync status is available on the phone app. Open Settings → Sync all data.")
        val ok = items.count { it.tone == "up" }
        val syncing = items.count { it.status.contains("Sync", true) || it.status.contains("Download", true) || it.status.startsWith("+") }
        val c = Card("Data sync · all systems", if (syncing > 0) "saffron" else "green")
            .headline(if (syncing > 0) "Syncing $syncing source${if (syncing > 1) "s" else ""}" else "All data synced ($ok/${items.size})",
                "Checked NSE history, knowledge bank, stock ontology, on-device AI, Kite & live feeds", if (syncing > 0) "warn" else "up")
            .rows("System & data status", items.map { Card.Row(it.name, it.detail, it.status, it.tone) })
        return c.note("Incremental downloads run in the background straight from NSE Archives to this phone. Nothing leaves your device.")
            .sources("On-Device", "NSE Archives")
            .pills("/tape", "/brief", "/pulse", "/delivery")
            .json("Data sync check complete ($ok/${items.size} ready, $syncing updating): " + items.joinToString("; ") { "${it.name}: ${it.status} (${it.detail})" } + ".")
    }
}

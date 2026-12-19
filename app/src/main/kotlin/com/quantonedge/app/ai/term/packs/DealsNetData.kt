package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.ExchangeFeeds
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.a
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.s
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * NSE's bulk and block deal disclosures read as a network: clients on one side, stocks on the other.
 * Everything here is arithmetic on the disclosed rows (date, stock, client, side, shares, price); nothing is estimated.
 */
object DealsNet {
    /** NSE's deal-history list answers with at most this many rows (the earliest in the range), so a full page means "there may be more". */
    const val CAP = 70
    private val WINDOWS = listOf(365L, 90L, 30L, 7L)
    private val DMY = DateTimeFormatter.ofPattern("dd-MM-yyyy")
    private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)

    const val METHOD = "A bulk deal is one client trading more than 0.5% of a company's shares in a day; a block deal is one large trade in a separate window. " +
        "Value = shares × price as disclosed. For every client in every stock the phone nets what it bought against what it sold that day: the matched part is a " +
        "round trip (bought and sold back the same day), the rest is one-way. Only clients named by the exchange are counted, so buying and selling need not match."

    class Deal(val block: Boolean, val date: LocalDate, val symbol: String, val client: String, val buy: Boolean, val qty: Double, val price: Double) {
        val value get() = qty * price
    }

    /** One client in one stock on one day: everything it bought and sold there. */
    class Link(val client: String, val symbol: String, val date: LocalDate, val deals: List<Deal>) {
        val bought = deals.filter { it.buy }.sumOf { it.value }
        val sold = deals.filter { !it.buy }.sumOf { it.value }
        val boughtQty = deals.filter { it.buy }.sumOf { it.qty }
        val soldQty = deals.filter { !it.buy }.sumOf { it.qty }
        val gross get() = bought + sold
        val net get() = bought - sold
        /** Both legs of what was bought and sold back the same day. */
        val roundTrip get() = 2 * min(bought, sold)
        val twoWay get() = bought > 0 && sold > 0
        val tone get() = if (twoWay) "muted" else if (bought > 0) "green" else "red"
    }

    /** Totals over any set of links: a stock, a client, a day, the whole session. */
    class Sum(val links: List<Link>) {
        val gross = links.sumOf { it.gross }
        val bought = links.sumOf { it.bought }
        val sold = links.sumOf { it.sold }
        val roundTrip = links.sumOf { it.roundTrip }
        val netBought = links.sumOf { max(it.net, 0.0) }
        val netSold = links.sumOf { max(-it.net, 0.0) }
        val oneWay get() = netBought + netSold
        val net get() = netBought - netSold
        /** Mostly round trips (grey), else the side the one-way money was on. */
        val tone get() = if (roundTrip > gross / 2) "muted" else if (net >= 0) "green" else "red"
    }

    class Book(val deals: List<Deal>) {
        val links: List<Link> = deals.groupBy { Triple(it.client, it.symbol, it.date) }.map { (k, v) -> Link(k.first, k.second, k.third, v) }
        val all = Sum(links)
        val stocks: List<Pair<String, Sum>> = links.groupBy { it.symbol }.map { it.key to Sum(it.value) }.sortedByDescending { it.second.gross }
        val clients: List<Pair<String, Sum>> = links.groupBy { it.client }.map { it.key to Sum(it.value) }.sortedByDescending { it.second.gross }
        val days: List<LocalDate> = deals.map { it.date }.distinct().sorted()
    }

    class Session(val date: LocalDate, val book: Book, val source: String) { val day get() = Flows.show(date) }

    /** A stock's own deals over the longest look-back NSE's list returns in full. */
    class History(val symbol: String, val from: LocalDate, val window: Long, val book: Book) {
        val span get() = if (window == WINDOWS.first()) "since ${Flows.show(from)}" else "last $window days"
    }

    /** NSE's widest daily price band, %. An open further than this from the previous close means that close is not comparable (bonus, split, listing day). */
    const val BAND = 20

    /** A stock's close, previous close, open and traded shares on the deal day, from NSE's full bhavcopy. */
    class Day(val close: Double, val prev: Double, val open: Double, val volume: Double) {
        /** The day's price change, %, or null when the previous close is not comparable. */
        val change: Double? get() = if (abs(open / prev - 1) * 100 > BAND + 0.5) null else (close / prev - 1) * 100
    }

    // ---- reading ----

    private fun csv(text: String, block: Boolean) = ExchangeFeeds.parseDealsCsv(text, if (block) "Block" else "Bulk").mapNotNull { c ->
        Flows.date(c.date)?.let { Deal(block, it, c.symbol, c.client, c.buy, c.qty.toDouble(), c.price) }
    }

    private fun snapshot(json: String): List<Deal> {
        val root = J.obj(json) ?: return emptyList()
        return listOf("BULK_DEALS_DATA" to false, "BLOCK_DEALS_DATA" to true).flatMap { (key, block) ->
            root.a(key).mapNotNull { o ->
                val date = Flows.date(o.s("date")); val qty = o.d("qty"); val price = o.d("watp"); val side = o.s("buySell").uppercase()
                if (date == null || qty == null || price == null || qty <= 0 || price <= 0 || side.isEmpty() || o.s("symbol").isEmpty()) null
                else Deal(block, date, o.s("symbol").uppercase(), o.s("clientName"), side.startsWith("B"), qty, price)
            }
        }
    }

    private fun isDealsCsv(text: String) = text.trimStart().startsWith("Date,", ignoreCase = true)

    /**
     * The latest session's bulk and block deals: NSE's two archive files, or its large-deal snapshot when either file cannot be read.
     * One file alone would pass off part of the session as all of it.
     */
    suspend fun latest(f: Fetch): Session? {
        val (bulk, block) = coroutineScope {
            val a = async { runCatching { f.get(ExchangeFeeds.BULK_CSV_URL) }.getOrDefault("") }; val b = async { runCatching { f.get(ExchangeFeeds.BLOCK_CSV_URL) }.getOrDefault("") }
            a.await() to b.await()
        }
        val archive = if (isDealsCsv(bulk) && isDealsCsv(block)) csv(bulk, false) + csv(block, true) else emptyList()
        val deals = archive.ifEmpty { snapshot(f.nse("snapshot-capital-market-largedeal")) }
        val day = deals.maxOfOrNull { it.date } ?: return null
        return Session(day, Book(deals.filter { it.date == day }), if (archive.isEmpty()) "NSE" else "NSE archives")
    }

    suspend fun session(f: Fetch, card: suspend (Session) -> String): String = latest(f)?.let { card(it) }
        ?: Card.error("Couldn't read NSE's bulk and block deal lists right now. They are published in the evening after each trading day — try again in a minute.", "/deals")

    /** One page of NSE's deal history for [symbol]: every row it returned, parsed (null when the list cannot be read). */
    private suspend fun past(f: Fetch, type: String, block: Boolean, symbol: String, from: LocalDate): List<Deal>? {
        val json = f.nse("historicalOR/bulk-block-short-deals?optionType=$type&symbol=${WebData.encode(symbol)}&from=${from.format(DMY)}&to=${f.today.format(DMY)}")
        val root = J.obj(json) ?: return null
        return root.a("data").mapNotNull { o ->
            val date = Flows.date(o.s("BD_DT_DATE")); val qty = o.d("BD_QTY_TRD"); val price = o.d("BD_TP_WATP"); val side = o.s("BD_BUY_SELL").uppercase()
            if (date == null || qty == null || price == null || qty <= 0 || price <= 0 || side.isEmpty()) null
            else Deal(block, date, o.s("BD_SYMBOL").uppercase(), o.s("BD_CLIENT_NAME"), side.startsWith("B"), qty, price)
        }
    }

    /**
     * One stock's deals over the past year — or a shorter look-back when the year has more rows than NSE's list returns
     * ([CAP], earliest first): 90, 30, then 7 days, so the window shown is always complete up to today.
     */
    suspend fun history(f: Fetch, arg: String, card: suspend (History) -> String): String {
        val symbol = f.resolve(arg) ?: return Card.error("Couldn't match \"${arg.trim()}\" to an NSE stock. Try its symbol, like SHADOWFAX.")
        for (window in WINDOWS) {
            val from = f.today.minusDays(window)
            val (bulk, block) = coroutineScope {
                val a = async { past(f, "bulk_deals", false, symbol, from) }; val b = async { past(f, "block_deals", true, symbol, from) }
                a.await() to b.await()
            }
            // both lists or nothing: bulk deals without the block deals would be half the story
            if (bulk == null || block == null) return Card.error("Couldn't read NSE's deal history for $symbol right now. Try again in a minute.", "/dealnet")
            if (bulk.size >= CAP || block.size >= CAP) continue
            val deals = (bulk + block).filter { it.symbol == symbol }
            if (deals.isEmpty()) return Card.error("NSE lists no bulk or block deals in $symbol ${if (window == WINDOWS.first()) "in the last 12 months" else "in the last $window days"}. /dealnet shows the stocks dealt in the latest session.", "/dealnet", "/deals")
            return card(History(symbol, from, window, Book(deals)))
        }
        return Card.error("$symbol has more than $CAP disclosed deals in the last week alone, more than NSE's history list returns in one go. /dealnet $symbol shows its latest session in full.", "/dealnet $symbol")
    }

    /** Close, previous close and shares traded for every stock on [date], or empty when NSE's bhavcopy for that day cannot be read. */
    suspend fun dayStats(f: Fetch, date: LocalDate): Map<String, Day> {
        val lines = runCatching { f.get(ExchangeFeeds.deliveryUrl(date)) }.getOrDefault("").lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        if (lines.size < 2) return emptyMap()
        val head = lines[0].split(',').map { it.trim().uppercase() }
        val cSym = head.indexOf("SYMBOL"); val cPrev = head.indexOf("PREV_CLOSE"); val cOpen = head.indexOf("OPEN_PRICE"); val cClose = head.indexOf("CLOSE_PRICE"); val cVol = head.indexOf("TTL_TRD_QNTY")
        if (cSym < 0 || cPrev < 0 || cOpen < 0 || cClose < 0 || cVol < 0) return emptyMap()
        val out = HashMap<String, Day>()
        for (line in lines.drop(1)) {
            val p = line.split(',').map { it.trim() }
            val close = p.getOrNull(cClose)?.toDoubleOrNull() ?: continue; val prev = p.getOrNull(cPrev)?.toDoubleOrNull() ?: continue
            val open = p.getOrNull(cOpen)?.toDoubleOrNull() ?: continue; val vol = p.getOrNull(cVol)?.toDoubleOrNull() ?: continue
            if (close <= 0 || prev <= 0 || open <= 0 || vol <= 0) continue
            val sym = p[cSym].uppercase()
            if (vol > (out[sym]?.volume ?: 0.0)) out[sym] = Day(close, prev, open, vol)      // a stock listed in two series: keep the busier one
        }
        return out
    }

    // ---- wording ----

    private val LEGAL = setOf("PRIVATE", "PVT", "PTE", "LIMITED", "LTD", "LLP", "LLC", "INC")

    private val SMALL = setOf("OF", "AND", "FOR", "AS", "THE", "IN")

    /** "GRAVITON RESEARCH CAPITAL LLP" → "Graviton Research Capital": the exchange's capitals as a readable chart label. */
    fun name(client: String): String {
        val words = client.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }
        val kept = words.filter { it.uppercase().trimEnd('.', ',') !in LEGAL }.ifEmpty { words }
        return kept.mapIndexed { i, w ->
            val at = w.indexOfFirst { it.isLetter() }
            when {
                i > 0 && w.uppercase() in SMALL -> w.lowercase()
                at < 0 || kept.size > 1 && (w.count { it.isLetter() } <= 3 || w.any { it.isDigit() }) -> w
                else -> w.substring(0, at + 1).uppercase() + w.substring(at + 1).lowercase()
            }
        }.joinToString(" ")
    }

    /** At most [n] characters, cut after a whole word where that keeps at least two thirds of them. */
    fun label(client: String, n: Int): String {
        val full = name(client)
        if (full.length <= n) return full
        val whole = full.take(n).substringBeforeLast(' ', "")
        return if (whole.length * 3 >= n * 2) "$whole…" else Flows.clip(full, n)
    }

    /** Labels for a chart axis, where two bars must never share one: schemes of one fund house differ only at the end of the name. */
    fun labels(clients: List<String>, n: Int): List<String> {
        val short = clients.map { label(it, n) }
        val told = clients.mapIndexed { i, c ->
            if (short.count { it == short[i] } == 1) short[i] else name(c).let { it.take(n / 2 - 1).trimEnd() + "…" + it.takeLast(n - n / 2).trimStart() }
        }
        return told.mapIndexed { i, l -> val before = told.take(i).count { it == l }; if (before == 0) l else "$l (${before + 1})" }
    }

    /** Rupees → ₹ crore for a chart, two decimals. */
    fun cr(v: Double) = Flows.round(v / 1e7)
    fun share(part: Double, whole: Double) = if (whole > 0) String.format(Locale.US, "%.0f%%", part / whole * 100) else "0%"
    fun signed(v: Double) = (if (v > 0) "+" else "") + Flows.rupees(v)
    fun day(d: LocalDate): String = d.format(DAY)
    fun plural(n: Int, one: String, many: String = one + "s") = "$n ${if (n == 1) one else many}"
    fun median(values: List<Double>): Double { val s = values.sorted(); return if (s.size % 2 == 1) s[s.size / 2] else (s[s.size / 2 - 1] + s[s.size / 2]) / 2 }
}

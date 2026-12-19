package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.HeatmapFeature
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.CorpActionsData.Kind
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import kotlin.math.pow
import com.quantonedge.app.ai.term.packs.CorpActionsData as D

/** /divyield [index] — the stocks of an index ranked by the dividends they actually paid in the last 12 months against today's price. */
object CorpActionsDivYield : Feature {
    override val id = "divyield"
    override val usage = "/divyield NIFTY 50"
    override val help = "Trailing dividend yield of an index's stocks, ranked, from 12 months of NSE ex-dates"
    override val group = Group.MARKET
    override val method = "Members and last prices are NSE's own list for the index. Dividends are every NSE corporate-action row with an ex-date in the last 12 months; the per-share amounts are read from NSE's purpose line " +
        "and divided by any bonus or split that followed, so they are on today's share count. Yield = those 12 months of dividends ÷ last price. $CORP_ACTIONS_ONCE " +
        "The one-year price change uses the average traded price (traded value ÷ shares traded) from the NSE history on this phone, adjusted for the same bonuses and splits; stocks with a demerger in the year are left out of that chart. " +
        "A special dividend lifts the trailing yield and may not repeat."
    override val triggers = listOf(Regex("""(?i)\b(highest|top) dividend[- ]yield(ing)?( stocks)?\b|\bdividend yield ranking\b"""))
    override val visuals = listOf(
        Visual("netbars", "Highest trailing dividend yields in an index", Family.ACTIONS, "Rank an index's stocks by the dividends paid in the last 12 months against price", "Which stocks pay the most income for the price today",
            arg = "NIFTY 50", keywords = listOf("dividend yield", "high yield", "income stocks", "ranking", "payout")),
        Visual("scatter", "Dividend yield against one-year price change", Family.ACTIONS, "Check whether a high yield comes with a share price that fell over the year", "Whether a yield is high because the payout is big or the price is down",
            arg = "NIFTY 50", keywords = listOf("dividend yield", "yield trap", "price change", "special dividend")),
        Visual("block:table", "Yield table with payout and price", Family.ACTIONS, "Read the top yields with rupees paid, number of payouts and price", "Which stock's dividend record to open next", arg = "NIFTY 50"),
    )

    private class Line(val symbol: String, val price: Double, val paid: Double, val payouts: Int, val special: Double, val change: Double?) { val rate get() = paid / price * 100 }

    /** NSE's index names as the phone's index history spells them: "NIFTY PSU BANK" → "Nifty PSU Bank". */
    private fun storeName(index: String) = index.split(' ').joinToString(" ") { w ->
        if (w in ACRONYMS || w.none { it.isLetter() } || w.any { it.isDigit() }) w else w.lowercase().replaceFirstChar { it.uppercase() }
    }
    private val ACRONYMS = setOf("IT", "PSU", "PSE", "CPSE", "FMCG", "MNC")

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today; val from = today.minusYears(1)
        val index = HeatmapFeature.index(arg)
        val (heat, year) = coroutineScope {
            val a = async { runCatching { f.nse("NextApi/apiClient/indexTrackerApi?functionName=getIndicesHeatMap&&index=" + WebData.encode(index).replace("+", "%20")) }.getOrDefault("") }
            val b = async { D.year(f) }
            a.await() to b.await()
        }
        val members = J.arr(heat, "data").mapNotNull { o -> o.d("lastPrice")?.takeIf { it > 0 }?.let { o.s("symbol").uppercase() to it } }.filter { it.first.isNotBlank() }.distinctBy { it.first }
        if (members.isEmpty()) return Card.error("NSE returned no member list for $index. Try /divyield NIFTY 50, NIFTY BANK or NIFTY IT; /indexlist has the names.", "/divyield NIFTY 50", "/indexlist")
        year ?: return Card.error("Couldn't read NSE's corporate actions just now. Check the connection and try again.", "/divyield $index")

        val lines = members.map { (symbol, price) ->
            val acts = year.of(symbol)
            val divs = D.trailing(D.paid(acts), today).map { it.copy(amount = it.amount / D.factorAfter(acts, it.ex, today)) }
            val change = if (acts.any { it.kind == Kind.DEMERGER && it.ex.isAfter(from) && !it.ex.isAfter(today) }) null else year.prices.from(symbol, from)?.let { (on, then) ->
                year.prices.last(symbol)?.let { now -> (now * D.factorAfter(acts, on, today) / then - 1) * 100 } }
            Line(symbol, price, divs.sumOf { it.amount }, divs.map { it.ex }.distinct().size, divs.filter { it.type == "Special" }.sumOf { it.amount }, change)
        }
        val payers = lines.filter { it.paid > 0 }.sortedByDescending { it.rate }
        if (payers.isEmpty()) return Card.error("NSE lists no dividend ex-date in the last 12 months for the ${members.size} stocks of $index.", "/divyield NIFTY 50", "/divcal")
        val sorted = lines.map { it.rate }.sorted(); val median = if (sorted.size % 2 == 1) sorted[sorted.size / 2] else (sorted[sorted.size / 2 - 1] + sorted[sorted.size / 2]) / 2
        val indexYield = runCatching { storeName(index).let { n -> f.indexHistory(listOf(n))[n]?.lastOrNull() } }.getOrNull()?.takeIf { it.dy != null }
        val top = payers.first()
        fun paidText(l: Line) = "₹${D.money(D.round(l.paid))}" + (if (l.special > 0) " incl. ₹${D.money(D.round(l.special))} special" else "")

        val card = Card("$index · trailing dividend yield · ${members.size} stocks", "green")
            .headline("${top.symbol} ${D.pc(top.rate, 2)} — highest in $index",
                listOfNotNull("${paidText(top)} a share in 12 months at ₹${N.num(top.price)}", "median ${D.pc(median, 2)}", "${payers.size} of ${lines.size} paid a dividend",
                    indexYield?.let { "index yield ${D.pc(it.dy!!, 2)} (NSE, ${D.day(it.date, today)})" }).joinToString(" · "), "blue")
            .viz("netbars", (62 + 22 * minOf(12, payers.size)).coerceIn(150, 330), mapOf("unit" to "%", "horizontal" to true, "color" to "blue", "yLabel" to "Stock", "xLabel" to "12-month dividends ÷ price (%)",
                "items" to payers.take(12).map { l -> mapOf("label" to l.symbol, "value" to D.round(l.rate), "note" to "${paidText(l)} over ${l.payouts} payout${if (l.payouts == 1) "" else "s"} · price ₹${N.num(l.price)}") }),
                "Dividends with an ex-date in the last 12 months, on today's share count, as % of the last price. Tap a bar for the rupees paid; a special dividend may not repeat.")
        val plotted = lines.filter { it.change != null }
        if (plotted.size >= 3) card.viz("scatter", 280, mapOf("xLabel" to "1-year price change (%)", "yLabel" to "Trailing yield (%)", "xUnit" to "%", "yUnit" to "%", "xShort" to "1y", "yShort" to "yield",
            "legend" to listOfNotNull(listOf("Regular dividends", "blue"), listOf("Includes a special", "saffron").takeIf { plotted.any { it.special > 0 } }),
            "refs" to listOf(mapOf("axis" to "y", "value" to D.round(median), "label" to "Median ${D.pc(median, 1)}")),
            "points" to plotted.map { l -> mapOf("label" to l.symbol, "x" to D.round(l.change!!, 1), "y" to D.round(l.rate), "color" to if (l.special > 0) "saffron" else "blue", "note" to if (l.paid > 0) paidText(l) else "No dividend in 12 months") }),
            "Each dot is a stock: right = price up over a year, higher = more dividend for today's price. A high yield far to the left comes with a fallen price. Dashed line: the index's median stock.")
        return card.table("Top ${minOf(10, payers.size)} by trailing yield", listOf("Stock", "Paid in 12 months", "Price", "Yield"), payers.take(10).map { l ->
            Card.TableRow(listOf(l.symbol, "${paidText(l)} · ${l.payouts}×", "₹${N.num(l.price)}", D.pc(l.rate, 2)), listOf("", if (l.special > 0) "warn" else "", "", "blue"), "/divhistory ${l.symbol}") })
            .sources("NSE").pills("/divhistory ${top.symbol}", "/divgrowth ${top.symbol}", if (index == "NIFTY 50") "/divyield NIFTY BANK" else "/divyield NIFTY 50", "/divcal", "/income")
            .json("Trailing 12-month dividend yield in $index (${lines.size} stocks, ${payers.size} paid a dividend): highest ${payers.take(3).joinToString(", ") { "${it.symbol} ${D.pc(it.rate, 2)}" }}; median ${D.pc(median, 2)}." +
                (indexYield?.let { " NSE puts the index's own yield at ${D.pc(it.dy!!, 2)}." } ?: "") + " ${top.symbol} paid ${paidText(top)} a share against a last price of ₹${N.num(top.price)}. Source: NSE.")
    }
}

/** One dividend amount as NSE declared it, and the same amount on today's share count (after any later bonus or split). */
private class CorpActionsPaid(val ex: LocalDate, val type: String, val declared: Double, val now: Double)

private const val CORP_ACTIONS_ONCE = "Each yearly instalment is counted once: if this year's went ex a few weeks earlier than last year's only the newer one counts, " +
    "and if it is running up to three weeks late last year's is kept until it arrives."

/** A company's ten-year dividend record from NSE, with financial-year totals on today's share count. */
private class CorpActionsRecord(val symbol: String, val actions: List<D.Action>, val today: LocalDate) {
    private val declared: List<D.Paid> = D.paid(actions)
    private fun on(t: LocalDate, list: List<D.Paid>): List<CorpActionsPaid> = list.map { CorpActionsPaid(it.ex, it.type, it.amount, it.amount / D.factorAfter(actions, it.ex, t)) }
    val paid: List<CorpActionsPaid> = on(today, declared)
    val past = paid.filter { !it.ex.isAfter(today) }
    val thisFy = D.fy(today)
    private val firstFy = maxOf(D.fy(today.minusYears(10)) + 1, past.minOfOrNull { D.fy(it.ex) } ?: thisFy)
    /** Financial years to show: from the first full one in the window with a dividend to the running one (only once it has paid something). */
    val years = (firstFy..thisFy).filter { it < thisFy || total(it) > 0 }
    fun total(fy: Int) = past.filter { D.fy(it.ex) == fy }.sumOf { it.now }
    fun special(fy: Int) = past.filter { D.fy(it.ex) == fy && it.type == "Special" }.sumOf { it.now }
    fun regular(fy: Int) = total(fy) - special(fy)
    fun payouts(fy: Int) = past.filter { D.fy(it.ex) == fy }.map { it.ex }.distinct().size
    /** The dividends of the 12 months to [t], on the share count of [t]. */
    fun trailingAt(t: LocalDate): List<CorpActionsPaid> = on(t, D.trailing(declared, t))
    val trailing = trailingAt(today)
    val reshaped = actions.filter { (it.kind == Kind.BONUS || it.kind == Kind.SPLIT) && it.factor != 1.0 && !it.ex.isAfter(today) }
}

private suspend fun corpActionsRecord(arg: String, f: Fetch, id: String, build: suspend (CorpActionsRecord) -> String): String {
    val q = arg.trim()
    if (q.isEmpty()) return Card.error("Which company? Type /$id and a name or NSE symbol.", "/$id INFY", "/$id ITC", "/$id TCS")
    val symbol = f.symbol(q) ?: return Card.error("Couldn't find a listed company for \"${q.take(40)}\". Try its NSE symbol.", "/$id INFY")
    val actions = D.history(f, symbol) ?: return Card.error("Couldn't read NSE's corporate actions for $symbol just now. Check the connection and try again.", "/$id $symbol")
    val record = CorpActionsRecord(symbol, actions, f.today)
    if (record.past.isEmpty()) return Card.error("NSE lists no dividend from $symbol in the last 10 years.", "/divyield", "/events $symbol")
    return build(record)
}

private const val RECORD_METHOD = "Dividends are every row of NSE's corporate-actions list for the company over the last 10 years; amounts and their type (interim, special, final) are read from NSE's purpose line. " +
    "Each amount is divided by the bonuses and splits that came after it, so every year is on today's share count. Years are India's financial years (April–March) by ex-date, which is when the dividend is earned by a holder."

/** /divhistory SYMBOL — what a company has paid per share, year by year, and what that meant as a yield at the market price. */
object CorpActionsDivHistory : Feature {
    override val id = "divhistory"
    override val usage = "/divhistory INFY"
    override val help = "A company's dividend record: per share by financial year, the yield over time, every payout"
    override val group = Group.STOCK
    override val method = "$RECORD_METHOD The yield line divides the dividends of the 12 months before each date (on that date's share count) by the stock's average traded price that day " +
        "(traded value ÷ shares traded, from the NSE history on this phone), weekly; the comparison line is the Nifty 50 dividend yield NSE publishes, also from the phone. $CORP_ACTIONS_ONCE"
    override val triggers = listOf(Regex("""(?i)\bdividend (history|track record|record) (of|for)\b"""))
    override val visuals = listOf(
        Visual("yearbars", "Dividend per share by financial year", Family.ACTIONS, "See what a company paid per share in each of the last ten financial years", "Whether the dividend is steady, growing or patchy",
            arg = "INFY", keywords = listOf("dividend history", "dividend per share", "DPS", "payout record", "yearly dividend")),
        Visual("multiline", "Trailing dividend yield against Nifty 50", Family.ACTIONS, "Compare a stock's trailing yield with its own past three years and with the index", "Whether today's yield is high or low for this stock",
            arg = "INFY", keywords = listOf("dividend yield", "yield history", "trailing yield", "nifty yield")),
        Visual("block:table", "Every recent payout with type and date", Family.ACTIONS, "Read the latest dividends one by one with ex-date and type", "When the next payout is likely and how big the last ones were", arg = "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String = corpActionsRecord(arg, f, id) { r ->
        val today = r.today; val symbol = r.symbol
        val prices = D.Prices(runCatching { f.market() }.getOrNull())
        val trailing = r.trailing.sumOf { it.now }; val price = prices.last(symbol)
        val yieldNow = price?.let { trailing / it * 100 }
        val full = r.years.filter { it < r.thisFy }
        val average = full.takeIf { it.isNotEmpty() }?.map { r.total(it) }?.average()
        val latest = r.past.maxByOrNull { it.ex }!!
        val ahead = r.paid.filter { it.ex.isAfter(today) }.minByOrNull { it.ex }

        val card = Card("$symbol · dividend record · 10 years", "green")
            .headline(if (trailing > 0) "₹${D.money(D.round(trailing))} a share in the last 12 months" else "No dividend in the last 12 months",
                listOfNotNull(yieldNow?.takeIf { it > 0 }?.let { "yield ${D.pc(it, 2)} at ₹${N.num(price!!)}" + (prices.asOf?.let { d -> " (${D.day(d, today)})" } ?: "") },
                    "${r.trailing.map { it.ex }.distinct().size} payouts".takeIf { trailing > 0 },
                    "latest ${latest.type.lowercase()} ₹${D.money(latest.declared)} on ${D.day(latest.ex, today)}",
                    ahead?.let { "next ex-date ${D.day(it.ex, today)}: ₹${D.money(it.declared)}" }).joinToString(" · "), if (trailing > 0) "blue" else "warn")
            .viz("yearbars", 220, mapOf("unit" to "", "yLabel" to "Dividend per share (₹)", "xLabel" to "Financial year (by ex-date)", "avg" to average?.let { D.round(it) }, "avgLabel" to "Average of full years",
                "items" to r.years.map { mapOf("label" to D.fyLabel(it), "value" to D.round(r.total(it))) }),
                "Rupees per share that went ex in each financial year, on today's share count." + (if (r.thisFy in r.years) " ${D.fyLabel(r.thisFy)} is still running." else ""))

        val weekly = prices.series(symbol, 5)
        if (weekly.size > 8) {
            val nifty = runCatching { f.indexHistory(listOf(NIFTY))[NIFTY] }.getOrNull().orEmpty().filter { it.dy != null }
            var k = 0
            val market = weekly.map { (t, _) -> while (k < nifty.size - 1 && !nifty[k + 1].date.isAfter(t)) k++; nifty.getOrNull(k)?.takeIf { !it.date.isAfter(t) }?.dy }
            val own = weekly.map { (t, p) -> D.round(r.trailingAt(t).sumOf { it.now } / p * 100) }
            card.viz("multiline", 220, mapOf("t" to weekly.map { it.first.format(D.ISO) }, "yLabel" to "Trailing 12-month yield (%)", "xLabel" to "Date",
                "series" to listOfNotNull(mapOf("name" to symbol, "v" to own), mapOf("name" to NIFTY, "v" to market).takeIf { m -> market.count { it != null } > 1 })),
                "The dividends of the previous 12 months as % of the price on each date. It rises when the payout grows or the price falls. $NIFTY is the index yield NSE publishes.")
        }
        val shown = (listOfNotNull(ahead) + r.past.sortedByDescending { it.ex }).take(9)
        val adjusted = shown.any { Math.abs(it.now - it.declared) > 1e-9 }
        card.table("Payouts, latest first", listOf("Ex-date", "Type", "Per share") + (if (adjusted) listOf("On today's shares") else emptyList()), shown.map { p ->
            Card.TableRow(listOf(D.day(p.ex, today), p.type, "₹${D.money(p.declared)}") + (if (adjusted) listOf("₹${D.money(D.round(p.now))}") else emptyList()),
                listOf(if (p.ex.isAfter(today)) "blue" else "", if (p.type == "Special") "warn" else "", "") + (if (adjusted) listOf("") else emptyList())) })
        if (r.reshaped.isNotEmpty()) card.note("On today's share count after: " + r.reshaped.joinToString(", ") { "${it.kind.label.lowercase()} ${it.terms} (${D.day(it.ex, today)})" } + ".")
        card.sources("NSE").pills("/divgrowth $symbol", "/divyield", "/events $symbol", "/divcal", "/income")
            .json("$symbol dividends (NSE): ₹${D.money(D.round(trailing))} a share with an ex-date in the 12 months to ${D.day(today, today)}" +
                (yieldNow?.let { ", a ${D.pc(it, 2)} yield on the latest average traded price of ₹${N.num(price!!)}" } ?: "") + ". By financial year: " +
                r.years.takeLast(3).reversed().joinToString(", ") { "${D.fyLabel(it)} ₹${D.money(D.round(r.total(it)))}" + if (it == r.thisFy) " so far" else "" } +
                ". Latest: ${latest.type.lowercase()} ₹${D.money(latest.declared)}, ex-date ${D.day(latest.ex, today)}. Source: NSE.")
    }

    private const val NIFTY = "Nifty 50"
}

/** /divgrowth SYMBOL — the regular dividend as a staircase by financial year, with growth rates over one, three, five and all years. */
object CorpActionsDivGrowth : Feature {
    override val id = "divgrowth"
    override val usage = "/divgrowth INFY"
    override val help = "Dividend growth: the regular dividend per share as steps by year, growth over 1, 3 and 5 years"
    override val group = Group.STOCK
    override val method = "$RECORD_METHOD The steps are the regular dividend (interim and final; specials are drawn as a separate cap because they need not repeat). " +
        "Growth a year over N years = (latest full year ÷ the year N before)^(1/N) − 1. The running financial year is shown as 'so far' and is left out of every growth figure."
    override val triggers = listOf(Regex("""(?i)\bdividend growth (of|for)\b"""))
    override val visuals = listOf(
        Visual("stairs", "Regular dividend per share, step by step", Family.ACTIONS, "See each year's raise or cut in a company's regular dividend over ten years", "Whether the dividend has been raised steadily or cut along the way",
            arg = "INFY", keywords = listOf("dividend growth", "dividend raise", "dividend cut", "DPS growth", "staircase")),
        Visual("netbars", "Dividend growth a year over 1, 3 and 5 years", Family.ACTIONS, "Compare the pace of dividend growth over short and long spans", "Whether dividend growth is speeding up or slowing down",
            arg = "INFY", keywords = listOf("dividend CAGR", "growth rate", "dividend growth")),
        Visual("block:verdict", "Dividend growth record at a glance", Family.ACTIONS, "Get the streak of raises, the cuts and the specials in one box", "How dependable the dividend has been", arg = "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String = corpActionsRecord(arg, f, id) { r ->
        val symbol = r.symbol
        val full = r.years.filter { it < r.thisFy }
        if (full.size < 2) return@corpActionsRecord Card.error("$symbol has fewer than two full financial years of dividends on NSE's list, so there is no growth to measure yet.", "/divhistory $symbol")
        val last = full.last(); val first = full.first()
        fun label(fy: Int) = D.fyLabel(fy)
        fun rupees(v: Double) = "₹${D.money(D.round(v))}"
        fun growth(n: Int): Double? { val a = r.regular(last - n); val b = r.regular(last); return if (last - n < first || a <= 0 || b <= 0) null else ((b / a).pow(1.0 / n) - 1) * 100 }
        val horizons = listOf(1, 3, 5, last - first).distinct().sorted().mapNotNull { n -> growth(n)?.let { n to it } }
        val step = if (r.regular(last - 1) > 0) (r.regular(last) / r.regular(last - 1) - 1) * 100 else null
        var streak = 0; while (last - streak - 1 >= first && r.regular(last - streak) > r.regular(last - streak - 1)) streak++
        val cuts = full.drop(1).filter { r.regular(it) < r.regular(it - 1) }
        val specials = r.years.filter { r.special(it) > 0 }
        val longest = horizons.lastOrNull()

        val card = Card("$symbol · dividend growth · ${label(first)}–${label(last)}", "green")
            .headline(longest?.let { (n, g) -> "Regular dividend ${N.pct(g)} a year over $n year${if (n == 1) "" else "s"}" } ?: "Regular dividend ${rupees(r.regular(last))} in ${label(last)}",
                listOfNotNull("${rupees(r.regular(first))} (${label(first)}) → ${rupees(r.regular(last))} (${label(last)})",
                    if (streak >= 2) "raised $streak years running" else step?.let { "${N.pct(it)} in ${label(last)}" },
                    "${label(r.thisFy)} so far ${rupees(r.total(r.thisFy))}".takeIf { r.thisFy in r.years }).joinToString(" · "), longest?.let { N.tone(it.second) } ?: "")
            .viz("stairs", 240, mapOf("unit" to "₹", "yLabel" to "Regular dividend per share", "xLabel" to "Financial year (by ex-date)", "extraLabel" to "Special (one-off)", "partialLabel" to "so far",
                "items" to r.years.map { fy -> mapOf("label" to label(fy), "value" to D.round(r.regular(fy)), "extra" to D.round(r.special(fy)).takeIf { it > 0 }, "partial" to (fy == r.thisFy),
                    "note" to "${r.payouts(fy)} payout${if (r.payouts(fy) == 1) "" else "s"}") }),
                "Each step is a financial year's regular dividend per share on today's share count; the % is the change from the year before. Dashed = the year still running. Tap a year.")
        if (horizons.isNotEmpty()) card.viz("netbars", 190, mapOf("unit" to "%", "signed" to true, "yLabel" to "Growth a year (%)", "xLabel" to "Span ending ${label(last)}",
            "items" to horizons.map { (n, g) -> mapOf("label" to "$n year${if (n == 1) "" else "s"}", "value" to D.round(g, 1), "note" to "${rupees(r.regular(last - n))} in ${label(last - n)} → ${rupees(r.regular(last))} in ${label(last)}") }),
            "Compound growth a year in the regular dividend over each span ending ${label(last)}. Shorter spans above longer ones = growth speeding up; below = slowing.")
        val tone = when { r.regular(last) <= 0 -> "warn"; step == null -> "blue"; step > 0 -> "up"; step < 0 -> "down"; else -> "blue" }
        card.verdict("$symbol · regular dividend", when {
            r.regular(last) <= 0 -> "None in ${label(last)}"
            streak >= 2 -> "Raised $streak years running"
            step == null -> "Resumed in ${label(last)}"
            step > 0 -> "Raised in ${label(last)}"
            step < 0 -> "Cut in ${label(last)}"
            else -> "Held in ${label(last)}"
        }, tone, "From ${rupees(r.regular(first))} a share in ${label(first)} to ${rupees(r.regular(last))} in ${label(last)}, on today's share count" +
            (longest?.let { (n, g) -> ": ${N.pct(g)} a year over $n year${if (n == 1) "" else "s"}." } ?: "."),
            listOfNotNull(
                Card.VerdictItem("Latest full year", "${label(last)} ${rupees(r.regular(last))}" + (step?.let { " (${N.pct(it)})" } ?: ""), step?.let { N.tone(it) } ?: ""),
                horizons.firstOrNull { it.first == 5 }?.let { Card.VerdictItem("5-year growth", "${N.pct(it.second)} a year", N.tone(it.second)) },
                Card.VerdictItem("Cuts in ${full.size} years", if (cuts.isEmpty()) "None" else "${cuts.size} · " + cuts.joinToString(", ") { label(it) }, if (cuts.isEmpty()) "up" else "warn"),
                Card.VerdictItem("Specials", if (specials.isEmpty()) "None" else specials.joinToString(", ") { "${label(it)} ${rupees(r.special(it))}" }, ""),
                Card.VerdictItem("${label(r.thisFy)} so far", rupees(r.total(r.thisFy)), "").takeIf { r.thisFy in r.years },
            ))
        card.sources("NSE").pills("/divhistory $symbol", "/divyield", "/fscore $symbol", "/dcf $symbol", "/divcal")
            .json("$symbol regular dividend per share (NSE, on today's share count): ${rupees(r.regular(first))} in ${label(first)} to ${rupees(r.regular(last))} in ${label(last)}" +
                (if (horizons.isEmpty()) "" else "; growth a year " + horizons.joinToString(", ") { (n, g) -> "${N.pct(g)} over $n year${if (n == 1) "" else "s"}" }) +
                ". " + (if (streak >= 2) "Raised $streak years running. " else "") + (if (cuts.isEmpty()) "No cut in ${full.size} full years." else "Cut in ${cuts.joinToString(", ") { label(it) }}.") +
                (if (specials.isEmpty()) "" else " Specials on top: " + specials.joinToString(", ") { "${label(it)} ${rupees(r.special(it))}" } + ".") + " Source: NSE.")
    }
}

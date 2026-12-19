package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.data.SplitAdjust
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.StockFeeds
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.EarningsData.Quarter
import com.quantonedge.app.ai.term.packs.EarningsData.Series
import com.quantonedge.app.ai.term.packs.EarningsData.cr
import com.quantonedge.app.ai.term.packs.EarningsData.growth
import com.quantonedge.app.ai.term.packs.EarningsData.pct
import com.quantonedge.app.ai.term.packs.EarningsData.pts
import com.quantonedge.app.ai.term.packs.EarningsData.r1
import com.quantonedge.app.ai.term.packs.EarningsData.r2
import com.quantonedge.app.ai.term.packs.EarningsData.share
import com.quantonedge.app.ai.term.packs.EarningsData.tone
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlin.math.abs

/** What the single-company earnings cards share: loading a company's quarters and the wording around them. */
object EarningsDesk {
    /** Two years plus one quarter: enough for five year-on-year comparisons and eight sequential ones. */
    const val QUARTERS = 9

    class Loaded(val series: Series?, val error: String)

    suspend fun company(arg: String, f: Fetch, id: String, want: Int = QUARTERS, keep: (List<EarningsData.Filing>) -> List<EarningsData.Filing> = { it }): Loaded {
        val q = arg.trim()
        if (q.isEmpty()) return Loaded(null, Card.error("Which company? Try /$id INFY.", "/$id INFY", "/$id TCS"))
        val sym = f.resolve(q) ?: return Loaded(null, Card.error("Couldn't find a listed company called \"${q.take(30)}\". Try its NSE symbol, e.g. /$id INFY."))
        val refs = EarningsData.filings(sym, f, want)
            ?: return Loaded(null, Card.error("Couldn't reach NSE's results filings just now. Check the connection and try again.", "/$id $sym"))
        if (refs.isEmpty()) return Loaded(null, Card.error("NSE lists no quarterly results filings for $sym.", "/flow $sym", "/news $sym"))
        val quarters = EarningsData.load(keep(refs), f)
        if (quarters.isEmpty()) return Loaded(null, Card.error("Found $sym's results filings on NSE but couldn't read their figures just now. Try again in a moment.", "/$id $sym"))
        return Loaded(Series(sym, quarters), "")
    }

    fun topName(s: Series) = if (s.lender) "Total income" else "Revenue"
    fun amount(v: Double) = if (abs(v) < 100) StockFeeds.fix(v, 1).replace("-", "−") else N.num(v, 0).replace("-", "−")
    fun basis(s: Series) = "${s.basis} figures from ${s.symbol}'s results filings with NSE. ${s.latest.label} is ${EarningsData.months(s.latest.end)}" +
        (if (s.latest.audited) " (audited)." else " (unaudited).")
    fun combo(unit: String, bars: List<String>, lineUnit: String, lines: List<String>, items: List<Map<String, Any?>>, vararg more: Pair<String, Any?>): Map<String, Any?> =
        mapOf("unit" to unit, "bars" to bars, "lineUnit" to lineUnit, "lines" to lines, "items" to items) + more

    /** One line of the income statement for a like-for-like comparison between two quarters. */
    data class Line(val label: String, val value: Double, val cost: Boolean)

    fun lines(q: Quarter): List<Line> = buildList {
        add(Line(if (q.layout == EarningsData.Layout.BANK) "Interest earned" else "Revenue", q.revenue, false))
        add(Line("Other income", q.otherIncome, false))
        q.costs.forEach { add(Line(it.label, it.value, true)) }
        add(Line("Pre-tax profit", q.pbt, false)); add(Line("Tax", q.tax, true)); add(Line("Net profit", q.profit, false))
    }

    /** Percentage change of every statement line between two quarters, as diverging bars. Cost lines are drawn in a neutral colour. */
    fun changeBars(now: Quarter, then: Quarter): Map<String, Any?> {
        val before = lines(then).associateBy { it.label }
        val items = lines(now).mapNotNull { l ->
            val b = before[l.label] ?: return@mapNotNull null
            val g = growth(l.value, b.value) ?: return@mapNotNull null
            if (l.value == 0.0) return@mapNotNull null
            mapOf("label" to l.label, "value" to r1(g), "tone" to if (l.cost) "flat" else if (g >= 0) "up" else "down", "note" to "${cr(b.value)} → ${cr(l.value)}")
        }
        return mapOf("unit" to "", "digits" to 1, "xLabel" to "Change from ${then.label} (%)", "yLabel" to "Line", "legend" to listOf("Up", "Down", "Cost line"), "items" to items)
    }
}

private val EARN = Family.EARNINGS

/** /qoq SYMBOL — the last six quarters, each against the quarter before it. */
object EarningsQoqFeature : Feature {
    override val id = "qoq"
    override val usage = "/qoq INFY"
    override val help = "Quarter on quarter: revenue and profit for six quarters, each against the one before, line by line"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " Growth here compares each quarter with the quarter just before it, so seasonal businesses swing; /yoy compares with the same quarter last year."
    override val triggers = listOf(Regex("""(?i)\b(qoq|quarter[- ]on[- ]quarter) (growth|results|numbers)\b"""))
    override val visuals = listOf(
        Visual("combo", "Revenue and profit by quarter with q/q growth", EARN, "See if sales and profit rose or fell from the previous quarter, six quarters in a row",
            "Is the latest quarter a step up or a step down", "INFY", listOf("quarter on quarter", "qoq", "sequential growth", "quarterly results", "revenue", "profit")),
        Visual("divbars", "What changed since last quarter, line by line", EARN, "Find which line of the income statement moved most since the previous quarter",
            "Which cost or income line explains the quarter", "INFY", listOf("income statement", "cost change", "line items", "quarter change")),
        Visual("block:table", "Six quarters of revenue and profit", EARN, "Read the exact revenue and profit figures with their sequential growth", "Which quarter broke the trend", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val got = EarningsDesk.company(arg, f, id)
        return card(got.series ?: return got.error)
    }

    fun card(s: Series): String {
        val q = s.latest
        val p = s.prev(q) ?: return Card.error("Two quarters in a row are needed to compare; NSE has ${s.quarters.size} readable for ${s.symbol}.", "/profitbridge ${s.symbol}")
        val top = EarningsDesk.topName(s); val shown = s.chrono.takeLast(6)
        val rev = growth(q.base, p.base); val prof = growth(q.profit, p.profit)
        val items = shown.map { x ->
            val b = s.prev(x)
            mapOf("label" to x.label, "bars" to listOf(r1(x.base), r1(x.profit)), "lines" to listOf(growth(x.base, b?.base)?.let(::r1), growth(x.profit, b?.profit)?.let(::r1)))
        }
        val rows = shown.reversed().mapIndexed { i, x ->
            val b = s.prev(x); val g = growth(x.base, b?.base); val gp = growth(x.profit, b?.profit)
            Card.TableRow(listOf(x.label, EarningsDesk.amount(x.base), pct(g), EarningsDesk.amount(x.profit), pct(gp)), listOf("", "", tone(g), "", tone(gp)), highlight = i == 0)
        }
        return Card("${s.symbol} · Quarter on quarter · ${s.basis}", if ((prof ?: rev ?: 0.0) >= 0) "green" else "red")
            .headline("${pct(rev)} ${top.lowercase()} · ${pct(prof)} profit", "${q.label} vs ${p.label} · ${top.lowercase()} ${cr(q.base)} · net profit ${cr(q.profit)}", tone(prof ?: rev))
            .viz("combo", 250, EarningsDesk.combo("₹ Cr", listOf(top, "Net profit"), "%", listOf("${top} q/q", "Profit q/q"), items, "yLabel" to "₹ crore", "lineLabel" to "Growth q/q"),
                "Bars: $top and net profit, ₹ crore (left axis). Lines: growth over the previous quarter, % (right axis).")
            .viz("divbars", 230, EarningsDesk.changeBars(q, p), "${q.label} against ${p.label}: % change in each line of the income statement. Cost lines are blue: a rising cost is not good news.")
            .table("Last ${shown.size} quarters", listOf("Quarter", "$top ₹ Cr", "q/q", "Profit ₹ Cr", "q/q"), rows)
            .note(EarningsDesk.basis(s))
            .sources(EarningsData.SOURCE).pills("/yoy ${s.symbol}", "/margintrend ${s.symbol}", "/profitbridge ${s.symbol}", "/costmix ${s.symbol}", "/flow ${s.symbol}")
            .put("symbol", s.symbol).put("quarter", q.label)
            .json("${s.symbol} ${q.label} (${s.basis.lowercase()}): ${top.lowercase()} ${cr(q.base)}, ${pct(rev)} over ${p.label}; net profit ${cr(q.profit)}, ${pct(prof)} over ${p.label}. Source: company results filings on NSE.")
    }
}

/** /yoy SYMBOL — each of the last five quarters against the same quarter a year earlier. */
object EarningsYoyFeature : Feature {
    override val id = "yoy"
    override val usage = "/yoy INFY"
    override val help = "Year on year: each quarter's revenue and profit against the same quarter last year, line by line"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " Growth here compares each quarter with the same quarter one year earlier, which removes seasonality."
    override val triggers = listOf(Regex("""(?i)\b(yoy|year[- ]on[- ]year) (growth|results|numbers)\b"""))
    override val visuals = listOf(
        Visual("combo", "Revenue this year vs last year, with y/y growth", EARN, "Compare each quarter with the same quarter a year ago, free of seasonal swings",
            "Is growth speeding up or fading over the year", "INFY", listOf("year on year", "yoy", "annual growth", "same quarter last year", "revenue growth", "profit growth")),
        Visual("divbars", "What changed since the same quarter last year", EARN, "See which income and cost lines grew faster than sales over twelve months",
            "Whether costs are outrunning revenue", "INFY", listOf("cost growth", "income statement", "year ago", "line items")),
        Visual("block:table", "Five quarters against their year-ago quarters", EARN, "Read exact revenue and profit with year-on-year growth for each quarter", "Which quarter had the strongest growth", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val got = EarningsDesk.company(arg, f, id)
        return card(got.series ?: return got.error)
    }

    fun card(s: Series): String {
        val top = EarningsDesk.topName(s)
        val shown = s.chrono.filter { s.yearAgo(it) != null }.takeLast(5)
        val q = shown.lastOrNull()?.takeIf { it === s.latest }
            ?: return Card.error("The same quarter a year earlier is needed; NSE has ${s.quarters.size} readable quarter(s) for ${s.symbol}.", "/qoq ${s.symbol}")
        val y = s.yearAgo(q)!!
        val rev = growth(q.base, y.base); val prof = growth(q.profit, y.profit)
        val items = shown.map { x ->
            val b = s.yearAgo(x)!!
            mapOf("label" to x.label, "bars" to listOf(r1(b.base), r1(x.base)), "lines" to listOf(growth(x.base, b.base)?.let(::r1), growth(x.profit, b.profit)?.let(::r1)))
        }
        val rows = shown.reversed().mapIndexed { i, x ->
            val b = s.yearAgo(x)!!; val g = growth(x.base, b.base); val gp = growth(x.profit, b.profit)
            Card.TableRow(listOf(x.label, EarningsDesk.amount(x.base), pct(g), EarningsDesk.amount(x.profit), pct(gp)), listOf("", "", tone(g), "", tone(gp)), highlight = i == 0)
        }
        return Card("${s.symbol} · Year on year · ${s.basis}", if ((prof ?: rev ?: 0.0) >= 0) "green" else "red")
            .headline("${pct(rev)} ${top.lowercase()} · ${pct(prof)} profit", "${q.label} vs ${y.label} · ${top.lowercase()} ${cr(q.base)} · net profit ${cr(q.profit)}", tone(prof ?: rev))
            .viz("combo", 250, EarningsDesk.combo("₹ Cr", listOf("Year ago", top), "%", listOf("$top y/y", "Profit y/y"), items,
                "barColors" to listOf("muted", "blue"), "yLabel" to "₹ crore", "lineLabel" to "Growth y/y"),
                "Bars: $top in the same quarter a year ago (grey) and now (blue), ₹ crore. Lines: growth over that year-ago quarter, %.")
            .viz("divbars", 230, EarningsDesk.changeBars(q, y), "${q.label} against ${y.label}: % change in each line of the income statement. Cost lines are blue: a rising cost is not good news.")
            .table("Against the same quarter last year", listOf("Quarter", "$top ₹ Cr", "y/y", "Profit ₹ Cr", "y/y"), rows)
            .note(EarningsDesk.basis(s))
            .sources(EarningsData.SOURCE).pills("/qoq ${s.symbol}", "/salesgrowth ${s.symbol}", "/margintrend ${s.symbol}", "/epstrend ${s.symbol}", "/profitbridge ${s.symbol}")
            .put("symbol", s.symbol).put("quarter", q.label)
            .json("${s.symbol} ${q.label} (${s.basis.lowercase()}) against ${y.label}: ${top.lowercase()} ${cr(q.base)}, ${pct(rev)}; net profit ${cr(q.profit)}, ${pct(prof)}. Source: company results filings on NSE.")
    }
}

/** /salesgrowth SYMBOL — sales by quarter with both growth rates, sales growth against cost growth, and whether growth is speeding up. */
object EarningsSalesGrowthFeature : Feature {
    override val id = "salesgrowth"
    override val usage = "/salesgrowth INFY"
    override val help = "Sales momentum: nine quarters of revenue, growth vs costs, and whether growth is speeding up"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " 12-month sales add the latest four quarters and compare them with the four before. Growth is called speeding up or slowing " +
        "when the latest year-on-year rate differs from the previous quarter's by more than one percentage point."
    override val triggers = listOf(Regex("""(?i)\b(sales|revenue|top[- ]?line) (growth|momentum) (of|for)\b"""))
    override val visuals = listOf(
        Visual("combo", "Nine quarters of sales with y/y and q/q growth", EARN, "See the level of quarterly sales and how fast it is growing on both measures",
            "Is the top line still compounding", "INFY", listOf("sales growth", "revenue trend", "top line", "quarterly sales", "momentum")),
        Visual("multiline", "Sales growth against cost growth", EARN, "Check whether costs are growing faster than sales, quarter by quarter, year on year",
            "Will margins widen or get squeezed", "INFY", listOf("operating leverage", "cost growth", "jaws", "sales vs costs")),
        Visual("block:verdict", "Is sales growth speeding up or slowing", EARN, "Get the direction of sales growth and the 12-month total in one box", "Whether growth is accelerating or fading", "INFY"),
        Visual("block:table", "Sales by quarter with both growth rates", EARN, "Read exact quarterly sales with year-on-year and sequential growth", "Which quarters grew fastest", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val got = EarningsDesk.company(arg, f, id)
        return card(got.series ?: return got.error)
    }

    fun card(s: Series): String {
        val top = EarningsDesk.topName(s); val all = s.chrono; val q = s.latest
        if (all.size < 2) return Card.error("At least two quarters are needed; NSE has ${all.size} readable for ${s.symbol}.", "/profitbridge ${s.symbol}")
        fun yy(x: Quarter) = growth(x.base, s.yearAgo(x)?.base)
        fun qq(x: Quarter) = growth(x.base, s.prev(x)?.base)
        fun costYy(x: Quarter) = growth(x.totalCosts, s.yearAgo(x)?.totalCosts)
        val items = all.map { x -> mapOf("label" to x.label, "bars" to listOf(r1(x.base)), "lines" to listOf(yy(x)?.let(::r1), qq(x)?.let(::r1))) }
        val now = yy(q); val before = s.prev(q)?.let(::yy)
        val turn = if (now != null && before != null) now - before else null
        val badge = when { turn == null -> "Growth ${pct(now ?: qq(q))}"; turn > 1 -> "Speeding up"; turn < -1 -> "Slowing"; else -> "Steady" }
        val year = s.trailing(q); val yearBefore = s.yearAgo(q)?.let(s::trailing)
        val ttm = year?.sumOf { it.base }; val ttmGrowth = growth(ttm, yearBefore?.sumOf { it.base })
        val jaws = all.filter { yy(it) != null && costYy(it) != null }
        val gap = if (now != null) costYy(q)?.let { now - it } else null
        val c = Card("${s.symbol} · Sales growth · ${s.basis}", "blue")
            .headline(if (now != null) "${pct(now)} y/y" else "${pct(qq(q))} q/q", "${q.label} ${top.lowercase()} ${cr(q.base)}" + (ttm?.let { " · last 12 months ${cr(it)}" } ?: ""), tone(now ?: qq(q)))
            .viz("combo", 250, EarningsDesk.combo("₹ Cr", listOf(top), "%", listOf("y/y", "q/q"), items, "yLabel" to "₹ crore", "lineLabel" to "Growth"),
                "Bars: $top by quarter, ₹ crore. Lines: growth over the same quarter last year (y/y) and over the previous quarter (q/q), %.")
        if (jaws.size >= 2) c.viz("multiline", 220, mapOf(
            "t" to jaws.map { it.end.toString() }, "base" to 0, "yLabel" to "Growth vs a year ago (%)", "xLabel" to "Quarter ended",
            "series" to listOf(mapOf("name" to "$top growth", "color" to "blue", "v" to jaws.map { r1(yy(it)!!) }), mapOf("name" to "Cost growth", "color" to "saffron", "v" to jaws.map { r1(costYy(it)!!) }))),
            "Year-on-year growth of ${top.lowercase()} and of total costs. When the blue line is above the saffron one, margins are widening.")
        return c.verdict("Sales momentum", badge, if (turn != null && turn < -1) "warn" else "blue",
            if (now != null && before != null) "${top} grew ${pct(now)} over a year ago in ${q.label}, against ${pct(before)} the quarter before." else "${top} changed ${pct(qq(q))} from the previous quarter.",
            listOfNotNull(
                now?.let { Card.VerdictItem("Latest y/y", pct(it), tone(it)) },
                before?.let { Card.VerdictItem("Previous quarter's y/y", pct(it), tone(it)) },
                ttm?.let { Card.VerdictItem("Last 12 months", cr(it) + (ttmGrowth?.let { g -> " (${pct(g)})" } ?: ""), tone(ttmGrowth)) },
                gap?.let { Card.VerdictItem("${top} growth less cost growth", pts(it), if (it >= 0) "up" else "warn") },
            ))
            .table("By quarter", listOf("Quarter", "$top ₹ Cr", "y/y", "q/q"), all.reversed().take(8).mapIndexed { i, x ->
                Card.TableRow(listOf(x.label, EarningsDesk.amount(x.base), pct(yy(x)), pct(qq(x))), listOf("", "", tone(yy(x)), tone(qq(x))), highlight = i == 0) })
            .note(EarningsDesk.basis(s))
            .sources(EarningsData.SOURCE).pills("/yoy ${s.symbol}", "/margintrend ${s.symbol}", "/costmix ${s.symbol}", "/qoq ${s.symbol}", "/scorecard ${s.symbol}")
            .put("symbol", s.symbol).put("quarter", q.label)
            .json("${s.symbol} ${q.label} (${s.basis.lowercase()}): ${top.lowercase()} ${cr(q.base)}, ${pct(now)} year on year and ${pct(qq(q))} over the previous quarter" +
                (ttm?.let { "; last 12 months ${cr(it)}" + (ttmGrowth?.let { g -> " (${pct(g)})" } ?: "") } ?: "") + ". Growth: ${badge.lowercase()}. Source: company results filings on NSE.")
    }
}

/** /margintrend SYMBOL — operating, pre-tax and net margin by quarter, and how they moved in a year. */
object EarningsMarginTrendFeature : Feature {
    override val id = "margintrend"
    override val usage = "/margintrend INFY"
    override val help = "Margins by quarter: operating, pre-tax and net margin for nine quarters and the shift in a year"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " Operating margin = (revenue − materials − staff − other expenses) ÷ revenue, i.e. before depreciation, interest and other income. " +
        "For banks and lenders the first line is the pre-provision margin on total income. Pre-tax and net margin use the same base. " +
        "Margins are called widening or narrowing when the first line moved more than half a percentage point against the year-ago quarter."
    override val triggers = listOf(Regex("""(?i)\b(margin|margins) trend\b"""))
    override val visuals = listOf(
        Visual("multiline", "Operating, pre-tax and net margin by quarter", EARN, "See whether the company keeps more or less of each rupee of sales over nine quarters",
            "Are margins widening, holding or eroding", "INFY", listOf("margin trend", "operating margin", "net margin", "profitability", "ebitda margin")),
        Visual("combo", "Margins a year ago vs now", EARN, "Compare the three margins with the same quarter last year in one glance", "How much profitability shifted in a year", "INFY",
            listOf("margin change", "year ago", "margin shift")),
        Visual("block:verdict", "Margin direction and tax rate", EARN, "Get the direction of margins and the tax rate in one box", "Whether profitability is improving", "INFY"),
        Visual("block:table", "Margins and tax rate by quarter", EARN, "Read exact margins and the tax rate for each quarter", "Which quarter was the odd one out", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val got = EarningsDesk.company(arg, f, id)
        return card(got.series ?: return got.error)
    }

    fun card(s: Series): String {
        val q = s.latest; val all = s.chrono.filter { it.base > 0 }
        val om = q.operatingMargin ?: return Card.error("${s.symbol} reported no ${s.baseName} in ${q.label}, so margins cannot be worked out.", "/profitbridge ${s.symbol}")
        if (all.size < 2) return Card.error("At least two quarters are needed for a trend; NSE has ${all.size} readable for ${s.symbol}.", "/profitbridge ${s.symbol}")
        val ref = s.yearAgo(q)?.takeIf { it.base > 0 } ?: all.first()
        val op = s.operatingName
        val move = om - ref.operatingMargin!!
        val badge = if (move > 0.5) "Widening" else if (move < -0.5) "Narrowing" else "Steady"
        fun line(name: String, color: String, pick: (Quarter) -> Double?) = mapOf("name" to name, "color" to color, "v" to all.map { pick(it)?.let(::r2) })
        fun pair(name: String, now: Double?, then: Double?) = if (now != null && then != null) mapOf("label" to name, "bars" to listOf(r1(then), r1(now))) else null
        fun item(name: String, now: Double?, then: Double?) = now?.let { Card.VerdictItem(name, share(it) + (then?.let { t -> " (${pts(it - t)})" } ?: ""), if (then == null) "" else tone(r1(it - then))) }
        return Card("${s.symbol} · Margins · ${s.basis}", if (move >= 0) "green" else "red")
            .headline("${share(om)} ${op.lowercase()} margin", "${q.label} · ${pts(move)} vs ${ref.label} · net margin ${share(q.netMargin)}", tone(r1(move)))
            .viz("multiline", 230, mapOf("t" to all.map { it.end.toString() }, "yLabel" to "Margin (% of ${s.baseName})", "xLabel" to "Quarter ended",
                "series" to listOf(line(op, "blue") { it.operatingMargin }, line("Pre-tax", "saffron") { it.pretaxMargin }, line("Net", "green") { it.netMargin })),
                "Each line is profit at that level as a share of ${s.baseName}: ${op.lowercase()} (before depreciation and interest), pre-tax, and net.")
            .viz("combo", 200, EarningsDesk.combo("%", listOf(ref.label, q.label), "%", emptyList(),
                listOfNotNull(pair(op, om, ref.operatingMargin), pair("Pre-tax", q.pretaxMargin, ref.pretaxMargin), pair("Net", q.netMargin, ref.netMargin)),
                "barColors" to listOf("muted", "blue"), "barLabels" to true, "yLabel" to "% of ${s.baseName}"),
                "The same three margins in ${ref.label} (grey) and in ${q.label} (blue), % of ${s.baseName}.")
            .verdict("Margin direction", badge, if (move > 0.5) "up" else if (move < -0.5) "down" else "blue",
                "${op} margin is ${share(om)} in ${q.label}, ${pts(move)} against ${ref.label}.",
                listOfNotNull(item("$op margin", om, ref.operatingMargin), item("Pre-tax margin", q.pretaxMargin, ref.pretaxMargin), item("Net margin", q.netMargin, ref.netMargin),
                    q.taxRate?.let { Card.VerdictItem("Tax rate", share(it) + " of pre-tax profit") }))
            .table("By quarter (% of ${s.baseName})", listOf("Quarter", op, "Pre-tax", "Net", "Tax rate"), all.reversed().take(8).mapIndexed { i, x ->
                Card.TableRow(listOf(x.label, share(x.operatingMargin), share(x.pretaxMargin), share(x.netMargin), share(x.taxRate)), highlight = i == 0) })
            .note(EarningsDesk.basis(s))
            .sources(EarningsData.SOURCE).pills("/costmix ${s.symbol}", "/profitbridge ${s.symbol}", "/yoy ${s.symbol}", "/salesgrowth ${s.symbol}", "/scorecard ${s.symbol}")
            .put("symbol", s.symbol).put("quarter", q.label)
            .json("${s.symbol} ${q.label} (${s.basis.lowercase()}): ${op.lowercase()} margin ${share(om)} (${pts(move)} vs ${ref.label}), pre-tax margin ${share(q.pretaxMargin)}, " +
                "net margin ${share(q.netMargin)}" + (q.taxRate?.let { ", tax rate ${share(it)}" } ?: "") + ". Margins: ${badge.lowercase()}. Source: company results filings on NSE.")
    }
}

/** /epstrend SYMBOL — earnings per share by quarter, the 12-month total, and profit against share count. */
object EarningsEpsTrendFeature : Feature {
    override val id = "epstrend"
    override val usage = "/epstrend INFY"
    override val help = "Earnings per share by quarter, the 12-month EPS, and whether profit or share count moved it"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " EPS is the basic earnings per share each filing states. 12-month EPS adds four quarters in a row. Share count = paid-up equity capital ÷ face value. " +
        "A bonus or split that went ex after a quarter's filing is taken from NSE's corporate-action records, and that quarter's EPS is divided by the ratio " +
        "(its share count multiplied by it), so every quarter is per share as the shares stand today. A filing made after the ex-date already states EPS that way."
    override val triggers = listOf(Regex("""(?i)\b(eps|earnings per share) trend\b"""))
    override val visuals = listOf(
        Visual("combo", "EPS by quarter with the 12-month EPS", EARN, "See earnings per share each quarter and the rolling 12-month figure that valuations use",
            "Is per-share profit still climbing", "INFY", listOf("eps", "earnings per share", "ttm eps", "eps trend", "per share")),
        Visual("multiline", "Profit, EPS and share count, rebased to 100", EARN, "Tell whether EPS moved because of profit or because shares were bought back or issued",
            "Is EPS growth earned or engineered", "INFY", listOf("buyback", "dilution", "share count", "eps vs profit")),
        Visual("block:kpis", "12-month EPS, its growth and the share count", EARN, "Read the 12-month EPS, its growth and how the share count changed", "Whether per-share profit is compounding", "INFY"),
        Visual("block:table", "EPS by quarter with y/y growth", EARN, "Read the exact EPS of each quarter and its year-on-year change", "Which quarter moved the 12-month EPS", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val got = EarningsDesk.company(arg, f, id)
        val s = got.series ?: return got.error
        val splits = runCatching { f.nse("corporates-corporateActions?index=equities&symbol=${WebData.encode(s.symbol)}") }.getOrDefault("")
            .let { SplitAdjust.parse(it) }.filter { it.symbol == s.symbol && it.factor > 1.0001 }
        return card(s, splits)
    }

    /** [splits]: the company's splits and bonuses; each quarter filed before one went ex is restated by its ratio. */
    fun card(raw: Series, splits: List<SplitAdjust.Action> = emptyList()): String {
        val restated = ArrayList<SplitAdjust.Action>()
        val s = if (splits.isEmpty()) raw else Series(raw.symbol, raw.quarters.map { x ->
            val filed = x.filed?.toLocalDate() ?: x.end
            val later = splits.filter { it.exDate.isAfter(filed) }.distinctBy { it.exDate to it.factor }
            restated += later
            val k = later.fold(1.0) { a, b -> a * b.factor }
            if (k == 1.0) x else x.copy(eps = x.eps?.div(k), shares = x.shares?.times(k))
        })
        val restateNote = restated.distinctBy { it.exDate to it.factor }.sortedBy { it.exDate }.joinToString("; ") { "${it.subject} (ex ${it.exDate.format(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy", java.util.Locale.ENGLISH))})" }
        val all = s.chrono.filter { it.eps != null }; val q = s.latest
        val eps = q.eps ?: return Card.error("${s.symbol}'s ${q.label} filing states no earnings per share.", "/qoq ${s.symbol}")
        if (all.size < 2) return Card.error("At least two quarters are needed for a trend; NSE has ${all.size} readable for ${s.symbol}.", "/qoq ${s.symbol}")
        fun ttm(x: Quarter) = s.trailing(x)?.takeIf { t -> t.all { it.eps != null } }?.sumOf { it.eps!! }
        val year = ttm(q); val yearBefore = s.yearAgo(q)?.let(::ttm)
        val yy = growth(eps, s.yearAgo(q)?.eps)
        val items = all.map { x -> mapOf("label" to x.label, "bars" to listOf(r2(x.eps!!)), "lines" to listOf(ttm(x)?.let(::r2))) }
        val first = all.first()
        val shareMove = growth(q.shares, first.shares)
        val rebased = listOfNotNull(
            if (first.profit > 0) mapOf("name" to "Net profit", "color" to "green", "v" to all.map { r1(it.profit / first.profit * 100) }) else null,
            if (first.eps!! > 0) mapOf("name" to "EPS", "color" to "blue", "v" to all.map { r1(it.eps!! / first.eps * 100) }) else null,
            first.shares?.let { base -> mapOf("name" to "Share count", "color" to "saffron", "v" to all.map { x -> x.shares?.let { r1(it / base * 100) } }) },
        )
        val c = Card("${s.symbol} · Earnings per share · ${s.basis}", "blue")
            .headline("₹${N.num(eps)} EPS", "${q.label}" + (yy?.let { " · ${pct(it)} vs ${s.yearAgo(q)!!.label}" } ?: "") + (year?.let { " · last 12 months ₹${N.num(it)}" } ?: ""), tone(yy))
            .viz("combo", 240, EarningsDesk.combo("₹", listOf("EPS for the quarter"), "₹", listOf("12-month EPS"), items, "yLabel" to "₹ per share", "lineLabel" to "12 months", "lineZero" to false, "lineSigned" to false),
                "Bars: basic earnings per share for each quarter (left axis). Line: the sum of the latest four quarters (right axis), both in ₹.")
        if (rebased.size >= 2) c.viz("multiline", 220, mapOf("t" to all.map { it.end.toString() }, "base" to 100, "yLabel" to "${first.label} = 100", "xLabel" to "Quarter ended", "series" to rebased),
            "Net profit, EPS and the number of shares, each set to 100 in ${first.label}. EPS rising faster than profit means fewer shares (buybacks); slower means dilution.")
        return c.kpis(listOfNotNull(
            year?.let { Card.Kpi("12-month EPS", "₹${N.num(it)}", growth(it, yearBefore), "sum of the last four quarters") },
            yy?.let { Card.Kpi("${q.label} EPS y/y", pct(it), it, "₹${N.num(s.yearAgo(q)!!.eps!!)} a year ago") },
            shareMove?.let { Card.Kpi("Share count", "${StockFeeds.fix(q.shares!!, 1)} Cr", it, "since ${first.label}") },
        ))
            .table("By quarter", listOf("Quarter", "EPS ₹", "y/y", "12-month ₹"), all.reversed().take(8).mapIndexed { i, x ->
                val g = growth(x.eps, s.yearAgo(x)?.eps)
                Card.TableRow(listOf(x.label, N.num(x.eps!!), pct(g), ttm(x)?.let { N.num(it) } ?: "—"), listOf("", "", tone(g), ""), highlight = i == 0) })
            .note(EarningsDesk.basis(s) + " EPS is basic EPS as each filing states it" +
                (if (restateNote.isEmpty()) "; NSE's records show no bonus or split since the earliest of these filings." else ", restated for $restateNote."))
            .sources(EarningsData.SOURCE)
            .pills("/yoy ${s.symbol}", "/margintrend ${s.symbol}", "/dcf ${s.symbol}", "/shareholding ${s.symbol}", "/profitbridge ${s.symbol}")
            .put("symbol", s.symbol).put("quarter", q.label)
            .json("${s.symbol} ${q.label} (${s.basis.lowercase()}): basic EPS ₹${N.num(eps)}" + (yy?.let { ", ${pct(it)} year on year" } ?: "") +
                (year?.let { "; 12-month EPS ₹${N.num(it)}" + (growth(it, yearBefore)?.let { g -> " (${pct(g)})" } ?: "") } ?: "") +
                (shareMove?.let { "; share count ${pct(it)} since ${first.label}" } ?: "") +
                ". Source: company results filings on NSE.")
    }
}

/** /profitbridge SYMBOL — the latest quarter from revenue down to net profit, and what moved profit against a year ago. */
object EarningsProfitBridgeFeature : Feature {
    override val id = "profitbridge"
    override val usage = "/profitbridge INFY"
    override val help = "Profit bridge: the latest quarter from revenue to net profit, and from last year's profit to this year's"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " The bridge starts at revenue, adds other income, takes off each cost line and tax, and ends at net profit; " +
        "any difference between the filed lines is folded into other expenses so the steps add up. The second bridge starts at the profit of the same quarter a year earlier " +
        "and adds each line's change, signed by its effect on profit (a higher cost takes away), to arrive at this quarter's profit."
    override val triggers = listOf(Regex("""(?i)\b(profit|earnings|income) (bridge|waterfall)\b"""))
    override val visuals = listOf(
        Visual("bridge", "Revenue to profit, and last year's profit to this year's", EARN, "See where the quarter's revenue went, and which lines moved profit against the same quarter last year",
            "Which cost takes the biggest bite, and what drove profit", "INFY", listOf("profit bridge", "waterfall", "revenue to profit", "profit drivers", "income statement", "costs", "tax")),
        Visual("block:table", "The income statement with shares of revenue", EARN, "Read each line in ₹ crore, as a share of revenue, and its change in a year", "Which line to question first", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val got = EarningsDesk.company(arg, f, id, want = 5) { refs ->
            val yearAgo = java.time.YearMonth.from(refs.first().end).minusYears(1)
            listOfNotNull(refs.first(), refs.firstOrNull { java.time.YearMonth.from(it.end) == yearAgo })
        }
        return card(got.series ?: return got.error)
    }

    fun card(s: Series): String {
        val q = s.latest; val y = s.yearAgo(q)
        val rev = if (q.layout == EarningsData.Layout.BANK) "Interest earned" else "Revenue"
        fun step(label: String, value: Double, kind: String, vararg more: Pair<String, Any?>) = mapOf("label" to label, "value" to r1(value), "kind" to kind) + more
        fun ofBase(v: Double) = q.share(abs(v))?.let { StockFeeds.fix(it, 1) + "%" }
        val steps = buildList<Map<String, Any?>> {
            add(step(rev, q.revenue, "total"))
            if (q.otherIncome != 0.0) add(step("Other income", q.otherIncome, "delta"))
            q.costs.filter { it.value != 0.0 }.forEach { add(step(it.label, -it.value, "delta", "share" to ofBase(it.value))) }
            if (q.exceptional != 0.0) add(step("One-off items", q.exceptional, "delta"))
            add(step("Pre-tax profit", q.pbt, "subtotal", "share" to ofBase(q.pbt)))
            if (q.tax != 0.0) add(step("Tax", -q.tax, "delta", "share" to ofBase(q.tax)))
            if (abs(q.afterTaxOther) >= 0.05) add(step("Associates, other", q.afterTaxOther, "delta"))
            add(step("Net profit", q.profit, "total", "share" to ofBase(q.profit)))
        }
        val c = Card("${s.symbol} · Profit bridge · ${q.label} · ${s.basis}", if (q.profit >= 0) "green" else "red")
            .headline("${cr(q.profit)} net profit", "from ${rev.lowercase()} of ${cr(q.revenue)} · ${share(q.netMargin)} of ${s.baseName} kept" +
                (y?.let { " · ${pct(growth(q.profit, it.profit))} vs ${it.label}" } ?: ""), tone(q.profit))
            .viz("bridge", (steps.size * 24 + 50).coerceIn(190, 320), mapOf("unit" to "₹ Cr", "xLabel" to "₹ crore", "yLabel" to "${q.label}: ${rev.lowercase()} to profit", "shareOf" to "of ${s.baseName}", "steps" to steps),
                "Read top to bottom: ${rev.lowercase()}, plus other income, less each cost and tax, down to net profit. Figures in ₹ crore; the small figure is the share of ${s.baseName}.")
        if (y != null && y.layout == q.layout) {
            val before = EarningsDesk.lines(y).associateBy { it.label }
            val moves = (EarningsDesk.lines(q).filter { it.label != "Pre-tax profit" && it.label != "Net profit" }.map { l ->
                val was = before.getValue(l.label).value
                Triple(l.label, if (l.cost) was - l.value else l.value - was, "${cr(was)} → ${cr(l.value)}")
            } + Triple("One-off items", q.exceptional - y.exceptional, "${cr(y.exceptional)} → ${cr(q.exceptional)}") +
                Triple("Associates, other", q.afterTaxOther - y.afterTaxOther, "${cr(y.afterTaxOther)} → ${cr(q.afterTaxOther)}")).filter { abs(it.second) >= 0.05 }
            val walk = listOf(step("${y.label} profit", y.profit, "total")) +
                moves.map { step(it.first, it.second, "delta", "color" to if (it.second < 0) "red" else null, "note" to it.third) } + step("${q.label} profit", q.profit, "total")
            c.viz("bridge", (walk.size * 24 + 50).coerceIn(190, 320), mapOf("unit" to "₹ Cr", "xLabel" to "₹ crore", "yLabel" to "${y.label} profit to ${q.label} profit", "steps" to walk),
                "Why net profit moved by ${cr(q.profit - y.profit).replace("₹", if (q.profit >= y.profit) "+₹" else "₹")} in a year: each line's change, as what it did to profit. Green added, red took away (a higher cost takes away).")
        }
        val then = y?.let { EarningsDesk.lines(it).associateBy { l -> l.label } }
        return c.table("${q.label} income statement", listOfNotNull("Line", "₹ Cr", "% of ${if (s.lender) "income" else "revenue"}", y?.let { "vs ${it.label}" }),
            EarningsDesk.lines(q).filter { it.value != 0.0 }.map { l ->
                val g = then?.get(l.label)?.let { growth(l.value, it.value) }
                Card.TableRow(listOfNotNull(l.label, EarningsDesk.amount(l.value), share(q.share(l.value)), y?.let { pct(g) }), listOfNotNull("", "", "", y?.let { if (l.cost) "" else tone(g) }),
                    highlight = l.label == "Net profit")
            })
            .note(EarningsDesk.basis(s))
            .sources(EarningsData.SOURCE).pills("/costmix ${s.symbol}", "/margintrend ${s.symbol}", "/yoy ${s.symbol}", "/flow ${s.symbol}", "/epstrend ${s.symbol}")
            .put("symbol", s.symbol).put("quarter", q.label)
            .json("${s.symbol} ${q.label} (${s.basis.lowercase()}): ${rev.lowercase()} ${cr(q.revenue)}, other income ${cr(q.otherIncome)}, costs ${cr(q.totalCosts)}, pre-tax profit ${cr(q.pbt)}, " +
                "tax ${cr(q.tax)}" + (q.taxRate?.let { " (${share(it)} of pre-tax profit)" } ?: "") + ", net profit ${cr(q.profit)} (${share(q.netMargin)} of ${s.baseName})" + (y?.let { "; net profit ${pct(growth(q.profit, it.profit))} vs ${it.label}" } ?: "") +
                ". Source: company results filing on NSE.")
    }
}

/** /costmix SYMBOL — where each ₹100 of revenue goes, quarter by quarter, and which cost lines grew or shrank in a year. */
object EarningsCostMixFeature : Feature {
    override val id = "costmix"
    override val usage = "/costmix INFY"
    override val help = "Cost mix: where each ₹100 of revenue goes by quarter, and which costs took more of it in a year"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " Every cost line is divided by revenue (total income for banks and lenders); what is left is profit before other income, one-off items and tax. " +
        "The second chart is the change in each share, in percentage points, against the same quarter a year earlier."
    override val triggers = listOf(Regex("""(?i)\b(cost|expense) (mix|structure|break-?up)\b"""))
    override val visuals = listOf(
        Visual("combo", "Where each ₹100 of revenue goes, by quarter", EARN, "See how revenue splits between staff, materials, other costs and what is left, over eight quarters",
            "Which cost is eating more of each rupee earned", "INFY", listOf("cost mix", "cost structure", "expense breakup", "employee cost", "share of revenue")),
        Visual("divbars", "Cost shares: change in a year", EARN, "Spot the cost lines that took a bigger or smaller share of revenue than a year ago",
            "Which cost to watch in the next result", "INFY", listOf("cost change", "percentage points", "cost creep", "margin pressure")),
        Visual("block:table", "Cost lines as a share of revenue", EARN, "Read each cost in ₹ crore, as a share of revenue now and a year ago", "Where the margin went", "INFY"),
    )
    private val COLORS = mapOf("Materials" to "violet", "Employees" to "blue", "Other expenses" to "saffron", "Other operating" to "saffron", "Depreciation" to "pink", "Interest" to "muted",
        "Interest paid" to "violet", "Fees paid" to "muted", "Loan losses" to "red", "Provisions" to "red")
    private const val LEFT = "Left before tax"

    override suspend fun run(arg: String, f: Fetch): String {
        val got = EarningsDesk.company(arg, f, id)
        return card(got.series ?: return got.error)
    }

    fun card(s: Series): String {
        val q = s.latest; val all = s.chrono.filter { it.base > 0 }.takeLast(8)
        if (q.base <= 0 || all.isEmpty()) return Card.error("${s.symbol} reported no ${s.baseName} in ${q.label}, so cost shares cannot be worked out.", "/profitbridge ${s.symbol}")
        val names = q.costs.map { it.label }.filter { n -> all.any { it.cost(n) != 0.0 } }
        val y = s.yearAgo(q)?.takeIf { it.base > 0 }
        fun left(x: Quarter) = x.base - x.totalCosts
        val biggest = q.costs.maxBy { it.value }
        val items = all.map { x -> mapOf("label" to x.label, "bars" to names.map { n -> r2(x.cost(n) / x.base * 100) } + r2(left(x) / x.base * 100)) }
        val c = Card("${s.symbol} · Cost mix · ${s.basis}", "blue")
            .headline("${share(q.share(q.totalCosts))} of ${s.baseName} goes to costs", "${q.label} · biggest: ${biggest.label.lowercase()} ${share(q.share(biggest.value))}" +
                (y?.let { " · costs were ${share(it.share(it.totalCosts))} in ${it.label}" } ?: ""))
            .viz("combo", 260, EarningsDesk.combo("%", names + LEFT, "%", emptyList(), items, "stacked" to true, "barColors" to names.map { COLORS[it] ?: "muted" } + "green",
                "yLabel" to "% of ${s.baseName}", "max" to if (all.all { left(it) >= 0 }) 100 else null), "Each bar is one quarter's ${s.baseName} (100%), split into cost lines; the green part is what was left before other income, one-off items and tax.")
        fun shareOf(x: Quarter, n: String) = (if (n == LEFT) left(x) else x.cost(n)) / x.base * 100
        if (y != null) c.viz("divbars", ((names.size + 1) * 26 + 60).coerceIn(170, 260), mapOf("unit" to "pts", "digits" to 2,
            "xLabel" to "Share of ${s.baseName} vs ${y.label} (pts)", "yLabel" to "Line", "legend" to listOf("More left", "Less left", "Cost line"),
            "items" to (names + LEFT).map { n ->
                val move = shareOf(q, n) - shareOf(y, n)
                mapOf("label" to n, "value" to r2(move), "tone" to if (n != LEFT) "flat" else if (move >= 0) "up" else "down", "note" to "${share(shareOf(y, n))} → ${share(shareOf(q, n))}")
            }), "How many percentage points of ${s.baseName} each line gained or gave up since ${y.label}. A cost bar to the right took a bigger share.")
        return c.table("${q.label} costs", listOfNotNull("Cost line", "₹ Cr", "% of ${if (s.lender) "income" else "revenue"}", y?.let { it.label }, y?.let { "Change" }),
            (names.map { n -> Triple(n, q.cost(n), y?.cost(n)) } + Triple(LEFT, left(q), y?.let(::left))).map { (n, now, then) ->
                val a = now / q.base * 100; val b = if (then != null) then / y!!.base * 100 else null
                Card.TableRow(listOfNotNull(n, EarningsDesk.amount(now), share(a), b?.let(::share), b?.let { pts(a - it) }), highlight = n == LEFT)
            })
            .note(EarningsDesk.basis(s))
            .sources(EarningsData.SOURCE).pills("/margintrend ${s.symbol}", "/profitbridge ${s.symbol}", "/salesgrowth ${s.symbol}", "/yoy ${s.symbol}", "/flow ${s.symbol}")
            .put("symbol", s.symbol).put("quarter", q.label)
            .json("${s.symbol} ${q.label} (${s.basis.lowercase()}): costs took ${share(q.share(q.totalCosts))} of ${s.baseName}; " +
                names.joinToString(", ") { "${it.lowercase()} ${share(q.cost(it) / q.base * 100)}" } + "; ${share(left(q) / q.base * 100)} left before other income and tax" +
                (y?.let { " (${pts(left(q) / q.base * 100 - left(it) / it.base * 100)} vs ${it.label})" } ?: "") + ". Source: company results filings on NSE.")
    }
}

/** /earnvs A B — two companies' quarters side by side: growth and margins. */
object EarningsVsFeature : Feature {
    override val id = "earnvs"
    override val usage = "/earnvs INFY TCS"
    override val help = "Two companies' quarterly results side by side: growth, margins and per-share profit"
    override val group = Group.STOCK
    override val method = EarningsData.METHOD + " Both companies are read the same way and compared quarter by quarter; growth is against the same quarter a year earlier. " +
        "A bank or lender's first margin is its pre-provision margin on total income, which is not comparable with a company's operating margin."
    override val visuals = listOf(
        Visual("multiline", "Operating margin of two companies by quarter", EARN, "See which of two companies keeps more of each rupee of sales, and whose margin is moving",
            "Which company is the more profitable operator", "INFY TCS", listOf("compare results", "margin comparison", "peer results", "versus", "earnings comparison")),
        Visual("combo", "Revenue and profit growth, side by side", EARN, "Compare year-on-year revenue and profit growth of two companies quarter by quarter",
            "Which company is growing faster right now", "INFY TCS", listOf("growth comparison", "revenue growth", "profit growth", "peer growth")),
        Visual("block:table", "Latest quarter, metric by metric", EARN, "Read the two latest quarters next to each other: size, growth, margins, EPS", "Which numbers set the two apart", "INFY TCS"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val named = arg.trim().split(Regex("""(?i)\s*(?:,|\bvs\.?|\bversus\b|\band\b)\s*""")).map { it.trim() }.filter { it.isNotEmpty() }
        val two = if (named.size >= 2) named.take(2) else arg.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }.take(2)
        if (two.size < 2) return Card.error("Name two companies, e.g. /earnvs INFY TCS.", "/earnvs INFY TCS", "/earnvs HDFCBANK ICICIBANK")
        val (a, b) = coroutineScope {
            val x = async { EarningsDesk.company(two[0], f, id) }; val y = async { EarningsDesk.company(two[1], f, id) }
            x.await() to y.await()
        }
        val sa = a.series ?: return a.error; val sb = b.series ?: return b.error
        if (sa.symbol == sb.symbol) return Card.error("Those are the same company. Name two different ones, e.g. /earnvs INFY TCS.", "/earnvs INFY TCS")
        return card(sa, sb)
    }

    fun card(a: Series, b: Series): String {
        val qa = a.latest; val qb = b.latest
        val months = a.chrono.map { it.ym }.filter { m -> b.quarters.any { it.ym == m } }
        if (months.size < 2) return Card.error("${a.symbol} and ${b.symbol} have fewer than two quarters in common on NSE's filing list.", "/qoq ${a.symbol}", "/qoq ${b.symbol}")
        fun at(s: Series, m: java.time.YearMonth) = s.quarters.first { it.ym == m }
        fun yy(s: Series, q: Quarter, pick: (Quarter) -> Double) = s.yearAgo(q)?.let { growth(pick(q), pick(it)) }
        val grown = months.filter { m -> yy(a, at(a, m)) { it.base } != null && yy(b, at(b, m)) { it.base } != null }.takeLast(5)
        val ga = yy(a, qa) { it.base }; val gb = yy(b, qb) { it.base }
        val margin = if (a.lender && b.lender) "Pre-provision margin" else "Operating margin"
        val c = Card("${a.symbol} vs ${b.symbol} · Quarterly results", "blue")
            .headline("${a.symbol} ${share(qa.operatingMargin)} · ${b.symbol} ${share(qb.operatingMargin)}",
                "${margin.lowercase()}, ${if (qa.ym == qb.ym) qa.label else "latest quarter of each"}" + (if (ga != null && gb != null) " · revenue growth ${pct(ga)} vs ${pct(gb)} y/y" else ""))
            .viz("multiline", 220, mapOf("t" to months.map { it.atEndOfMonth().toString() }, "yLabel" to "$margin (%)", "xLabel" to "Quarter ended",
                "series" to listOf(mapOf("name" to a.symbol, "color" to "blue", "v" to months.map { at(a, it).operatingMargin?.let(::r2) }),
                    mapOf("name" to b.symbol, "color" to "saffron", "v" to months.map { at(b, it).operatingMargin?.let(::r2) }))),
                "Operating profit (before depreciation, interest and other income) as a share of revenue, quarter by quarter. For a bank or lender: pre-provision profit on total income.")
        if (grown.isNotEmpty()) c.viz("combo", 250, EarningsDesk.combo("%", listOf("${a.symbol} revenue", "${b.symbol} revenue"), "%", listOf("${a.symbol} profit", "${b.symbol} profit"),
            grown.map { m -> mapOf("label" to EarningsData.label(m.atEndOfMonth()), "bars" to listOf(yy(a, at(a, m)) { it.base }?.let(::r1), yy(b, at(b, m)) { it.base }?.let(::r1)),
                "lines" to listOf(yy(a, at(a, m)) { it.profit }?.let(::r1), yy(b, at(b, m)) { it.profit }?.let(::r1))) },
            "sameAxis" to true, "barSigned" to true, "barColors" to listOf("blue", "saffron"), "lineColors" to listOf("violet", "pink"), "yLabel" to "Growth y/y (%)"),
            "Growth over the same quarter a year earlier, %. Bars: revenue. Lines: net profit.")
        fun row(name: String, x: String, y: String, vx: Double?, vy: Double?) =
            Card.TableRow(listOf(name, x, y), listOf("", if (vx != null && vy != null && vx > vy) "blue" else "", if (vx != null && vy != null && vy > vx) "blue" else ""))
        fun eps(q: Quarter) = q.eps?.let { "₹" + N.num(it) } ?: "—"
        val pa = yy(a, qa) { it.profit }; val pb = yy(b, qb) { it.profit }
        val ea = a.yearAgo(qa)?.let { growth(qa.eps, it.eps) }; val eb = b.yearAgo(qb)?.let { growth(qb.eps, it.eps) }
        return c.table("Latest quarter (higher figure in blue)", listOf("Metric", a.symbol, b.symbol), listOf(
            row("Quarter", "${qa.label} · ${a.basis.take(4).lowercase()}.", "${qb.label} · ${b.basis.take(4).lowercase()}.", null, null),
            row(if (a.lender && b.lender) "Total income" else "Revenue", cr(qa.base), cr(qb.base), qa.base, qb.base),
            row("  growth y/y", pct(ga), pct(gb), ga, gb),
            row("Net profit", cr(qa.profit), cr(qb.profit), qa.profit, qb.profit),
            row("  growth y/y", pct(pa), pct(pb), pa, pb),
            row(margin, share(qa.operatingMargin), share(qb.operatingMargin), qa.operatingMargin, qb.operatingMargin),
            row("Net margin", share(qa.netMargin), share(qb.netMargin), qa.netMargin, qb.netMargin),
            row("EPS", eps(qa), eps(qb), null, null),
            row("  growth y/y", pct(ea), pct(eb), ea, eb),
        ))
            .note("${a.symbol}: ${a.basis.lowercase()}; ${b.symbol}: ${b.basis.lowercase()}, both from their results filings with NSE." +
                (if (a.lender != b.lender) " One of these is a bank or lender: its margins are on total income and are not like-for-like with the other's." else ""))
            .sources(EarningsData.SOURCE).pills("/yoy ${a.symbol}", "/yoy ${b.symbol}", "/margintrend ${a.symbol}", "/margintrend ${b.symbol}", "/deepcompare ${a.symbol} ${b.symbol}")
            .put("symbols", listOf(a.symbol, b.symbol))
            .json("${a.symbol} ${qa.label}: revenue ${cr(qa.base)} (${pct(ga)} y/y), net profit ${cr(qa.profit)} (${pct(pa)} y/y), ${margin.lowercase()} ${share(qa.operatingMargin)}, net margin ${share(qa.netMargin)}. " +
                "${b.symbol} ${qb.label}: revenue ${cr(qb.base)} (${pct(gb)} y/y), net profit ${cr(qb.profit)} (${pct(pb)} y/y), ${margin.lowercase()} ${share(qb.operatingMargin)}, net margin ${share(qb.netMargin)}. " +
                "Source: company results filings on NSE.")
    }
}

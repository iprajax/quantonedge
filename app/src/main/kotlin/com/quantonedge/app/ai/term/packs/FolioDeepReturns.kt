package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Folio
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Visual
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// How today's basket has moved: who drove it, against the Nifty 50, how far it has fallen, and how hard it moves with the market.

/** /foliocontrib [1m|3m|6m|1y] — each holding's contribution to the basket's return, as a bridge that adds up to the total. */
object FolioDeepContribFeature : Feature {
    override val id = "foliocontrib"
    override val usage = "/foliocontrib 3m"
    override val help = "Which holdings added to or took from your portfolio's return over 1M, 3M, 6M or 1Y"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val requires = "market"
    override val method = FolioDeep.METHOD + " A holding's contribution is its rupee change over the period divided by the basket's value at the start, " +
        "so the contributions add up to the basket's return. The Nifty 50's change over the same days is from NSE's index file on the phone."
    override val triggers = listOf(Regex("""(?i)\b(portfolio|holdings) (return )?(contribution|attribution)s?\b"""))
    override val visuals = listOf(
        Visual("contrib", "Return contribution bridge by holding", Family.PORTFOLIO,
            whenToUse = "See which holdings added to and which took from your portfolio's return over a period", decision = "Which holding's move to look into first",
            keywords = listOf("contribution", "attribution", "drivers", "drag", "portfolio return")),
        Visual("heatgrid", "Contribution by holding across 1M to 1Y", Family.PORTFOLIO,
            whenToUse = "Check whether the same holdings drove your portfolio in every window or only lately", decision = "Whether a holding's drag is new or long-running",
            keywords = listOf("contribution", "periods", "holdings", "heat grid")),
        Visual("block:table", "Holding returns and what each added", Family.PORTFOLIO,
            whenToUse = "Read each holding's return, rupee change and contribution side by side", decision = "Which holdings moved the rupee total most"),
    )
    private val GRID = listOf("1m", "3m", "6m", "1y")

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val b = FolioDeep.book(f, pos) ?: return Card.error(FolioDeep.NO_HISTORY, "/data 1y")
        if (b.lines.isEmpty()) return FolioDeep.unpriced(b)
        val span = FolioDeep.span(b, arg, "3m"); val run = b.run(span.from)
        if (run.lines.isEmpty()) return FolioDeep.tooShort(run, id)

        class Row(val l: FolioDeep.Line, r: FolioDeep.Run) {
            val then = r.value(l, r.from); val now = l.pos.h.current
            val change = now - then; val ret = (now / then - 1) * 100; val add = change / r.start * 100
        }
        val rows = run.lines.map { Row(it, run) }.sortedByDescending { it.add }
        val best = rows.first(); val worst = rows.last(); val nifty = run.niftyChange
        val added = rows.filter { it.add > 0 }.take(2); val took = rows.filter { it.add < 0 }.takeLast(2).reversed()
        val parts = rows.map { FolioDeep.Part(it.l.sym, it.add, "${Folio.signed(it.change)} · its own return ${N.pct(it.ret)} · ${Folio.p(run.weight(it.l))} of the basket") }
        val bridge = mapOf("unit" to "pts", "digits" to 2, "xLabel" to "Running total of the return (% points)", "yLabel" to "Holding",
            "total" to mapOf("label" to "Your basket", "value" to Folio.r4(run.change)), "items" to FolioDeep.bridge(parts)) +
            (nifty?.let { mapOf("ref" to mapOf("label" to "${FolioDeep.NIFTY} ${N.pct(it)}", "value" to Folio.r4(it))) } ?: emptyMap())

        // the same arithmetic in every window, for the largest holdings: who drove which stretch
        val windows = GRID.map { FolioDeep.span(b, it, it) }.distinctBy { it.from }.map { it to b.run(it.from) }.filter { it.second.lines.isNotEmpty() }
        val shown = b.lines.take(9)
        val cells = shown.map { l -> windows.map { (_, r) -> if (l in r.lines) Folio.r2((l.pos.h.current - r.value(l, r.from)) / r.start * 100) else null } }
        val reach = cells.flatten().filterNotNull().maxOfOrNull { kotlin.math.abs(it) }?.takeIf { it > 0 } ?: 1.0
        val grid = mapOf("rows" to shown.map { it.sym } + "Basket", "cols" to windows.map { it.first.key.uppercase() },
            "cells" to cells + listOf(windows.map { Folio.r2(it.second.change) }), "min" to -reach, "max" to reach, "digits" to 1,
            "unit" to "% points added to the return", "xLabel" to "Period to ${FolioDeep.day(b.asOf)}", "yLabel" to "Holding")

        val table = (if (rows.size > 14) rows.take(7) + rows.takeLast(7) else rows).map { r ->
            Card.TableRow(listOf(r.l.sym, N.pct(r.ret), FolioDeep.pts(r.add), Folio.signed(r.change)), listOf("", N.tone(r.ret), N.tone(r.add), N.tone(r.change)), action = "/why ${r.l.sym}")
        }
        return Card("Your portfolio · who drove it · ${span.label}", if (run.change >= 0) "green" else "red")
            .headline("${N.pct(run.change)} over ${span.label}", "most: ${best.l.sym} ${FolioDeep.pts(best.add)} · least: ${worst.l.sym} ${FolioDeep.pts(worst.add)}" + (nifty?.let { " · ${FolioDeep.NIFTY} ${N.pct(it)}" } ?: ""), N.tone(run.change))
            .viz("contrib", FolioDeep.bridgeHeight(parts.size), bridge,
                "Top to bottom: holdings from most added to most taken. Each bar starts where the one above ended, so the last bar is the basket's return (% points). Tap a bar for rupees.")
            .viz("heatgrid", (98 + (shown.size + 1) * 22).coerceIn(160, 320), grid,
                "Rows: your largest holdings; columns: look-back periods. Each cell: the % points that holding added to (saffron) or took from (blue) the basket's return.")
            .table("By holding · ${run.period}", listOf("Holding", "Return", "Added", "₹ change"), table)
            .note("Today's quantities held through the period: ${Folio.short(run.start)} then, ${Folio.short(run.end)} now. It is not your own return, which depends on when you bought. Dividends are not counted. ${run.caveats()}".trim())
            .sources(FolioDeep.HOLDINGS, FolioDeep.PRICES).put("asOf", b.asOf.toString())
            .pills("/foliovsnifty", "/why ${(took.firstOrNull() ?: best).l.sym}", "/foliodd", "/foliobeta", "/foliocontrib ${if (span.key == "1y") "3m" else "1y"}")
            .json("Over ${span.label} (${run.period}) today's holdings (${run.coverage()}) went from ${N.inr(run.start)} to ${N.inr(run.end)}, ${N.pct(run.change, 2)}" +
                (nifty?.let { "; the ${FolioDeep.NIFTY} ${N.pct(it, 2)}" } ?: "") + ". Most added: ${added.joinToString(", ") { "${it.l.sym} ${FolioDeep.pts(it.add)}" }.ifBlank { "none" }}; " +
                "most taken: ${took.joinToString(", ") { "${it.l.sym} ${FolioDeep.pts(it.add)}" }.ifBlank { "none" }}. Today's quantities held throughout, not your own return. Source: your Kite holdings and NSE prices on this phone.")
    }
}

/** /foliovsnifty [6m|1y|2y|3y] — today's basket against the Nifty 50: growth of 100, and who was ahead period by period. */
object FolioDeepVsNiftyFeature : Feature {
    override val id = "foliovsnifty"
    override val usage = "/foliovsnifty 1y"
    override val help = "Today's holdings against the Nifty 50: growth of 100, months ahead and behind, risk side by side"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val requires = "market"
    override val method = FolioDeep.METHOD + " Both lines start at 100 on the first day. The bars are the basket's change minus the Nifty 50's in each full calendar month " +
        "(quarters beyond a year, half-years beyond two) and in the one still running. Volatility is the yearly figure from daily changes; the deepest fall is from a running peak."
    override val triggers = listOf(Regex("""(?i)\b(my )?(portfolio|holdings) (vs\.?|versus|against|compared (to|with)) (the )?nifty\b"""), Regex("""(?i)\b(am i|is my portfolio) beating (the )?(nifty|market|index)\b"""))
    override val visuals = listOf(
        Visual("multiline", "Your basket vs Nifty 50, growth of 100", Family.PORTFOLIO,
            whenToUse = "See whether today's holdings would have beaten the Nifty 50 over the last year or three", decision = "Whether stock picking has paid over an index",
            keywords = listOf("benchmark", "nifty", "outperform", "beat the market", "alpha")),
        Visual("netbars", "Months ahead of and behind the Nifty 50", Family.PORTFOLIO,
            whenToUse = "Find the months in which your holdings pulled ahead of or fell behind the index", decision = "Whether the lead came steadily or from one stretch",
            keywords = listOf("excess return", "monthly", "relative", "nifty")),
        Visual("block:table", "Basket and Nifty 50 side by side", Family.PORTFOLIO,
            whenToUse = "Compare return, volatility and deepest fall of your holdings with the index", decision = "Whether the extra return came with extra risk"),
    )
    private val MONTH = DateTimeFormatter.ofPattern("MMM", Locale.ENGLISH)

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val b = FolioDeep.book(f, pos) ?: return Card.error(FolioDeep.NO_HISTORY, "/data 1y")
        if (b.lines.isEmpty()) return FolioDeep.unpriced(b)
        val span = FolioDeep.span(b, arg, "1y"); val run = b.run(span.from)
        if (run.lines.isEmpty()) return FolioDeep.tooShort(run, id)
        val idx = run.nifty ?: return Card.error(FolioDeep.NO_INDEX, "/data update")
        val dates = run.dates; val v = run.values
        val mine = run.change; val nifty = run.niftyChange!!; val gap = mine - nifty

        // calendar buckets inside the period: months up to about a year, quarters up to two, half-years beyond
        val size = ChronoUnit.MONTHS.between(dates.first(), dates.last()).let { if (it <= 12) 1 else if (it <= 24) 3 else 6 }
        fun bucket(d: LocalDate) = (d.year * 12 + d.monthValue - 1) / size
        fun label(d: LocalDate) = when (size) { 1 -> d.format(MONTH); 3 -> "Q${(d.monthValue - 1) / 3 + 1}’${d.year % 100}"; else -> "H${(d.monthValue - 1) / 6 + 1}’${d.year % 100}" }
        val ends = dates.indices.filter { it == dates.size - 1 || bucket(dates[it + 1]) != bucket(dates[it]) }
        class Leg(val label: String, val basket: Double, val index: Double) { val gap get() = basket - index }
        val legs = ends.zipWithNext { a, e -> Leg(label(dates[e]), (v[e] / v[a] - 1) * 100, (idx[e] / idx[a] - 1) * 100) }
        val ahead = legs.count { it.gap > 0 }; val unit = when (size) { 1 -> "month"; 3 -> "quarter"; else -> "half-year" }

        val years = ChronoUnit.DAYS.between(dates.first(), dates.last()) / 365.25
        val volMine = Quant.volatility(run.returns); val volIdx = Quant.volatility(run.niftyReturns!!)
        val ddMine = Quant.drawdown(v.toList()).min(); val ddIdx = Quant.drawdown(idx.toList()).min()
        fun row(name: String, a: Double, c: Double, fmt: (Double) -> String, gapFmt: (Double) -> String, toned: Boolean) =
            Card.TableRow(listOf(name, fmt(a), fmt(c), gapFmt(a - c)), if (toned) listOf("", N.tone(a), N.tone(c), N.tone(a - c)) else emptyList())
        val table = listOfNotNull(
            row("Return", mine, nifty, { N.pct(it) }, { FolioDeep.pts(it, 1) }, true),
            if (years > 1.1) row("A year (CAGR)", Quant.cagr(v.first(), v.last(), years), Quant.cagr(idx.first(), idx.last(), years), { N.pct(it) }, { FolioDeep.pts(it, 1) }, true) else null,
            row("Volatility", volMine, volIdx, { Folio.p(it) }, { FolioDeep.pts(it, 1) }, false),
            row("Deepest fall", ddMine, ddIdx, { N.pct(it) }, { FolioDeep.pts(it, 1) }, false),
            legs.maxByOrNull { it.basket }?.let { m -> Card.TableRow(listOf("Best $unit", "${m.label} ${N.pct(m.basket)}", legs.maxBy { it.index }.let { "${it.label} ${N.pct(it.index)}" }, "")) },
            legs.minByOrNull { it.basket }?.let { m -> Card.TableRow(listOf("Worst $unit", "${m.label} ${N.pct(m.basket)}", legs.minBy { it.index }.let { "${it.label} ${N.pct(it.index)}" }, "")) },
        )
        val card = Card("Your portfolio · against the ${FolioDeep.NIFTY} · ${span.label}", if (gap >= 0) "green" else "red")
            .headline("${N.pct(mine)} vs ${FolioDeep.NIFTY} ${N.pct(nifty)}", "today's holdings ${if (gap >= 0) "ahead" else "behind"} by ${FolioDeep.pts(kotlin.math.abs(gap), 1).removePrefix("+")}" +
                (if (legs.isNotEmpty()) " · ahead in $ahead of ${legs.size} ${unit}s" else "") + " · volatility ${Folio.p(volMine)} vs ${Folio.p(volIdx)}", N.tone(gap))
            .viz("multiline", 250, mapOf("t" to dates.map { it.toString() }, "base" to 100, "yLabel" to "Start = 100", "xLabel" to "Date", "series" to listOf(
                mapOf("name" to "Your basket", "color" to "blue", "v" to v.map { Folio.r2(it / v.first() * 100) }),
                mapOf("name" to FolioDeep.NIFTY, "color" to "saffron", "v" to idx.map { Folio.r2(it / idx.first() * 100) }))),
                "Both start at 100 on ${FolioDeep.date(dates.first())}. Blue: today's quantities of your holdings; saffron: the ${FolioDeep.NIFTY}. Drag to read any day.")
        if (legs.isNotEmpty()) card.viz("netbars", (56 + legs.size * 19).coerceIn(150, 300), mapOf("unit" to "pts", "signed" to true, "horizontal" to true,
            "yLabel" to unit.replaceFirstChar { it.uppercase() }, "xLabel" to "Basket minus ${FolioDeep.NIFTY} (% points)",
            "items" to legs.map { mapOf("label" to it.label, "value" to Folio.r2(it.gap), "note" to "basket ${N.pct(it.basket)} · ${FolioDeep.NIFTY} ${N.pct(it.index)}") }),
            "Each bar: the basket's change minus the ${FolioDeep.NIFTY}'s in that $unit, in % points. Right of zero = ahead of the index. The last bar is the $unit so far.")
        return card.table("Side by side · ${run.period}", listOf("", "Your basket", FolioDeep.NIFTY, "Gap"), table)
            .note("Today's quantities held through the period, so it shows how this set of stocks did, not what you earned: you may have bought some of them along the way. Dividends are left out on both sides (the index is the price index). ${run.caveats()}".trim())
            .sources(FolioDeep.HOLDINGS, FolioDeep.PRICES, "NSE index history (your copy)").put("asOf", b.asOf.toString())
            .pills("/foliocontrib ${span.key.takeIf { it in listOf("6m", "1y") } ?: "1y"}", "/foliodd", "/foliobeta", "/foliovsnifty ${if (span.key == "3y") "1y" else "3y"}", "/foliofactor")
            .json("Over ${span.label} (${run.period}) today's holdings (${run.coverage()}) changed ${N.pct(mine, 2)} against the ${FolioDeep.NIFTY}'s ${N.pct(nifty, 2)}, a gap of ${FolioDeep.pts(gap)}" +
                (if (legs.isNotEmpty()) "; ahead in $ahead of ${legs.size} ${unit}s" else "") + ". Volatility ${Folio.p(volMine)} vs ${Folio.p(volIdx)}; deepest fall ${N.pct(ddMine)} vs ${N.pct(ddIdx)}. " +
                "Today's quantities held throughout, price only. Source: your Kite holdings and NSE data on this phone.")
    }
}

/** /foliodd [1y|2y|3y] — how far today's basket has been below its running peak, and which holdings drove the deepest fall. */
object FolioDeepDrawdownFeature : Feature {
    override val id = "foliodd"
    override val usage = "/foliodd 3y"
    override val help = "Portfolio drawdown: how far today's holdings fell from their peak, how long it lasted, and who drove it"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val requires = "market"
    override val method = FolioDeep.METHOD + " The fall on each day is the basket's value against its highest value so far in the period. An episode runs from a peak to the day that peak is passed again. " +
        "A holding's share of the deepest fall is its rupee change from the peak day to the low, over the basket's value at the peak."
    override val triggers = listOf(Regex("""(?i)\b(portfolio|holdings) (max(imum)? )?draw ?downs?\b"""))
    override val visuals = listOf(
        Visual("underwater", "Portfolio drawdown from its running peak", Family.PORTFOLIO,
            whenToUse = "See how deep and how long today's holdings have sat below their peak", decision = "Whether you could sit through a fall of that size again",
            keywords = listOf("drawdown", "underwater", "peak to trough", "recovery", "portfolio fall")),
        Visual("contrib", "Who drove the portfolio's deepest fall", Family.PORTFOLIO,
            whenToUse = "Find which holdings caused most of the portfolio's worst fall from its peak", decision = "Which holding carries the downside you felt",
            keywords = listOf("drawdown", "contribution", "worst fall", "holdings")),
        Visual("block:table", "The deepest falls and how long they took", Family.PORTFOLIO,
            whenToUse = "Read the dates, depth and recovery time of each large fall in your basket", decision = "How long a recovery to be ready for"),
    )

    class Fall(val peak: Int, val low: Int, val back: Int?, val depth: Double)

    /** Every stretch below a peak, deepest first: from the peak, to its lowest day, to the day the peak is passed again (null if not yet). */
    fun falls(v: DoubleArray): List<Fall> {
        val out = ArrayList<Fall>(); var peak = 0; var low = 0
        for (i in 1 until v.size) {
            if (v[i] >= v[peak]) { if (low > peak) out += Fall(peak, low, i, (v[low] / v[peak] - 1) * 100); peak = i; low = i }
            else if (v[i] < v[low]) low = i
        }
        if (low > peak) out += Fall(peak, low, null, (v[low] / v[peak] - 1) * 100)
        return out.sortedBy { it.depth }
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val b = FolioDeep.book(f, pos) ?: return Card.error(FolioDeep.NO_HISTORY, "/data 1y")
        if (b.lines.isEmpty()) return FolioDeep.unpriced(b)
        val span = FolioDeep.span(b, arg, "3y"); val run = b.run(span.from)
        if (run.lines.isEmpty()) return FolioDeep.tooShort(run, id)
        val v = run.values; val dates = run.dates; val dd = Quant.drawdown(v.toList())
        val falls = falls(v)
        val worst = falls.firstOrNull() ?: return Card.error("Today's holdings never closed below an earlier high over ${span.label} (${run.period}), so there is no fall to draw.", "/foliovsnifty")
        val now = dd.last()
        val parts = run.lines.map { l -> val a = run.value(l, run.from + worst.peak); val z = run.value(l, run.from + worst.low)
            FolioDeep.Part(l.sym, (z - a) / v[worst.peak] * 100, "${Folio.signed(z - a)} · its own move ${N.pct((z / a - 1) * 100)}") }
        val driver = parts.minBy { it.value }
        val niftyDd = run.nifty?.let { Quant.drawdown(it.toList()).min() }
        fun sessions(n: Int) = "$n session${if (n == 1) "" else "s"}"
        val back = worst.back?.let { "back above it on ${FolioDeep.date(dates[it])}, ${sessions(it - worst.low)} later" } ?: "not back to that peak yet"
        val table = falls.take(5).map { x ->
            Card.TableRow(listOf("${FolioDeep.date(dates[x.peak])} → ${FolioDeep.day(dates[x.low])}", N.pct(x.depth), sessions(x.low - x.peak), x.back?.let { sessions(it - x.low) } ?: "not yet"),
                listOf("", "down", "", if (x.back == null) "warn" else ""), highlight = x === worst)
        }
        return Card("Your portfolio · falls from the peak · ${span.label}", "red")
            .headline("${N.pct(worst.depth)} deepest fall", "${FolioDeep.date(dates[worst.peak])} → ${FolioDeep.date(dates[worst.low])} · $back · " +
                (if (now < -0.05) "now ${Folio.p(-now)} below the high" else "now at its high") + (niftyDd?.let { " · ${FolioDeep.NIFTY}'s deepest ${N.pct(it)}" } ?: ""), "down")
            .viz("underwater", 250, mapOf("t" to dates.map { it.toString() }, "dd" to dd.map { Folio.r2(it) }, "yLabel" to "Below the running peak (%)", "xLabel" to "Date",
                "marks" to listOfNotNull("peak" to dates[worst.peak].toString(), "trough" to dates[worst.low].toString(), worst.back?.let { "recovered" to dates[it].toString() }).toMap()),
                "How far today's quantities of your holdings were below their highest value so far, day by day (%). The shaded stretch is the deepest fall. Drag to read a day.")
            .viz("contrib", FolioDeep.bridgeHeight(parts.size), mapOf("unit" to "pts", "digits" to 2, "xLabel" to "Running total of the fall (% points)", "yLabel" to "Holding",
                "total" to mapOf("label" to "Basket fall", "value" to Folio.r4(worst.depth)), "items" to FolioDeep.bridge(parts)),
                "The deepest fall split by holding: each bar is what that holding took from (red) or added to (green) the basket between ${FolioDeep.day(dates[worst.peak])} and ${FolioDeep.day(dates[worst.low])}, in % points.")
            .table("Deepest falls · ${run.period}", listOf("Peak → low", "Depth", "Fell for", "Back in"), table)
            .note("A fall is measured on closing values of today's quantities, so it describes this set of stocks, not what your account showed then. Past falls do not bound future ones. ${run.caveats()}".trim())
            .sources(FolioDeep.HOLDINGS, FolioDeep.PRICES).put("asOf", b.asOf.toString())
            .pills("/why ${driver.label}", "/foliobeta", "/stress", "/foliovsnifty", "/folioconc")
            .json("Over ${span.label} (${run.period}) today's holdings (${run.coverage()}) fell at most ${N.pct(worst.depth, 2)} from a peak, between ${FolioDeep.date(dates[worst.peak])} and ${FolioDeep.date(dates[worst.low])}; $back. " +
                "${driver.label} drove most of it (${FolioDeep.pts(driver.value)}). " + (if (now < -0.05) "The basket is now ${Folio.p(-now, 2)} below its high" else "The basket is now at its high") +
                (niftyDd?.let { "; the ${FolioDeep.NIFTY}'s deepest fall in the period was ${N.pct(it, 2)}" } ?: "") + ". Today's quantities held throughout. Source: your Kite holdings and NSE prices on this phone.")
    }
}

/** /foliobeta [1y|2y|3y] — the basket's beta to the Nifty 50, what each holding adds to it, and how it has drifted. */
object FolioDeepBetaFeature : Feature {
    override val id = "foliobeta"
    override val usage = "/foliobeta 1y"
    override val help = "Portfolio beta to the Nifty 50 from your own price history: what each holding adds, and how it has drifted"
    override val group = Group.PORTFOLIO
    override val needsWeb = false
    override val requires = "market"
    override val method = FolioDeep.METHOD + " Beta is the slope of the basket's daily changes on the Nifty 50's over the period. What a holding adds is the slope of its daily rupee change " +
        "(as a share of the basket) on the index, so the parts add up to the basket's beta. The rolling line uses the latest 60 sessions at each point. " +
        "Up-day and down-day capture are the basket's average change over the index's on days the index rose or fell."
    override val triggers = listOf(Regex("""(?i)\b(what each holding adds to|holding[- ]wise|rolling) (portfolio )?beta\b"""))
    override val visuals = listOf(
        Visual("contrib", "What each holding adds to portfolio beta", Family.PORTFOLIO,
            whenToUse = "See which holdings supply most of your portfolio's sensitivity to the Nifty 50", decision = "Where the market risk in the basket really sits",
            keywords = listOf("beta", "market sensitivity", "nifty", "risk contribution")),
        Visual("oscillator", "Rolling 60-session portfolio beta", Family.PORTFOLIO,
            whenToUse = "Check whether your holdings have been moving more or less with the market lately", decision = "Whether today's beta is typical or a recent shift",
            keywords = listOf("rolling beta", "market sensitivity", "trend")),
        Visual("block:table", "Each holding's own beta and what it adds", Family.PORTFOLIO,
            whenToUse = "Compare each holding's own beta with what it adds to the basket at its weight", decision = "Which holdings raise or damp market swings"),
    )
    private const val ROLL = 60

    override suspend fun run(arg: String, f: Fetch): String {
        val pos = Folio.positions(f.holdings); if (pos.isEmpty()) return Card.error(FolioDeep.CONNECT, "Connect Kite")
        val b = FolioDeep.book(f, pos) ?: return Card.error(FolioDeep.NO_HISTORY, "/data 1y")
        if (b.lines.isEmpty()) return FolioDeep.unpriced(b)
        val span = FolioDeep.span(b, arg, "1y"); val run = b.run(span.from)
        if (run.lines.isEmpty()) return FolioDeep.tooShort(run, id)
        val rm = run.niftyReturns ?: return Card.error(FolioDeep.NO_INDEX, "/data update")
        val rp = run.returns
        if (rp.size < Folio.MIN_RETURNS) return Card.error("Beta needs at least ${Folio.MIN_RETURNS} sessions of prices; ${span.label} has ${rp.size}. Try a longer period.", "/foliobeta 1y", "/data 1y")
        val beta = Quant.beta(rp, rm); val corr = Quant.correlation(rp, rm)
        class Row(val l: FolioDeep.Line) { val own = Quant.beta(run.returns(l), rm); val adds = Quant.beta(run.adds(l), rm) }
        val rows = run.lines.map { Row(it) }.sortedByDescending { it.adds }
        val up = rm.indices.filter { rm[it] > 0 }; val down = rm.indices.filter { rm[it] < 0 }
        fun capture(days: List<Int>) = days.takeIf { it.size >= 10 }?.let { d -> d.sumOf { rp[it] } / d.sumOf { rm[it] } * 100 }
        val upCap = capture(up); val downCap = capture(down)
        val parts = rows.map { FolioDeep.Part(it.l.sym, it.adds, "own beta ${Folio.f2(it.own)} · ${Folio.p(run.weight(it.l))} of the basket") }
        val rolling = (ROLL..rp.size).map { i -> run.dates[i] to Quant.beta(rp.subList(i - ROLL, i), rm.subList(i - ROLL, i)) }
        val high = rows.maxBy { it.own }; val low = rows.minBy { it.own }

        val card = Card("Your portfolio · beta to the ${FolioDeep.NIFTY} · ${span.label}", "saffron")
            .headline("Beta ${Folio.f2(beta)}", "a 1% ${FolioDeep.NIFTY} day went with about ${Folio.f2(beta)}% in today's holdings · correlation ${Folio.f2(corr)} · ${rows.first().l.sym} adds ${Folio.f2(rows.first().adds)}")
            .viz("contrib", FolioDeep.bridgeHeight(parts.size), mapOf("unit" to "", "digits" to 2, "xLabel" to "Running total of beta", "yLabel" to "Holding",
                "total" to mapOf("label" to "Your basket", "value" to Folio.r4(beta)), "ref" to mapOf("label" to "Market = 1.00", "value" to 1.0), "items" to FolioDeep.bridge(parts)),
                "What each holding adds to the basket's beta at its size (its own beta × its share, day by day). The bars stack up to the basket's beta; the dashed line is the market's 1.00.")
        if (rolling.size >= 20) card.viz("oscillator", 220, mapOf("t" to rolling.map { it.first.toString() }, "line" to rolling.map { Folio.r4(it.second) }, "name" to "$ROLL-session beta", "color" to "blue",
            "digits" to 2, "yLabel" to "Beta to ${FolioDeep.NIFTY}", "xLabel" to "Date", "thresholds" to listOf(mapOf("value" to 1))),
            "The basket's beta over the latest $ROLL sessions at each date. The dashed line is 1.00, moving one for one with the ${FolioDeep.NIFTY}: above it the basket swung more, below it less. Drag to read a day.")
        return card.stats(*listOfNotNull("Beta" to Folio.f2(beta), "Correlation" to Folio.f2(corr),
            upCap?.let { "Up-day capture · ${up.size} days" to Folio.p(it, 0) }, downCap?.let { "Down-day capture · ${down.size} days" to Folio.p(it, 0) },
            "Highest own beta" to "${high.l.sym} ${Folio.f2(high.own)}", "Lowest own beta" to "${low.l.sym} ${Folio.f2(low.own)}").toTypedArray())
            .table("By holding · ${run.period}", listOf("Holding", "Weight", "Own beta", "Adds"), rows.take(14).map {
                Card.TableRow(listOf(it.l.sym, Folio.p(run.weight(it.l)), Folio.f2(it.own), Folio.f2(it.adds)), listOf("", "", if (it.own > 1.2) "warn" else "", ""), action = "/quote ${it.l.sym}") })
            .note("Beta describes ordinary days in the period; in sharp falls stocks often move together more than their beta suggests, and betas drift. ${run.caveats()}".trim())
            .sources(FolioDeep.HOLDINGS, FolioDeep.PRICES, "NSE index history (your copy)").put("asOf", b.asOf.toString()).put("beta", Folio.r2(beta))
            .pills("/stress", "/foliodd", "/folioconc", "/foliofactor", "/foliovsnifty")
            .json("Over ${span.label} (${run.period}, ${rp.size} sessions) today's holdings (${run.coverage()}) had a beta of ${Folio.f2(beta)} to the ${FolioDeep.NIFTY} and a correlation of ${Folio.f2(corr)}. " +
                "${rows.first().l.sym} adds the most (${Folio.f2(rows.first().adds)} of it); highest own beta ${high.l.sym} ${Folio.f2(high.own)}, lowest ${low.l.sym} ${Folio.f2(low.own)}" +
                (if (upCap != null && downCap != null) "; it captured ${Folio.p(upCap, 0)} of the index's up days and ${Folio.p(downCap, 0)} of its down days" else "") +
                ". Source: your Kite holdings and NSE data on this phone.")
    }
}

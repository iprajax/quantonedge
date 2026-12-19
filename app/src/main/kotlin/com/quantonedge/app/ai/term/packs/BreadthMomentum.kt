package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor

/** /thrust — Zweig's breadth thrust: the 10-day advancing share against the 40% and 61.5% lines. */
internal object BreadthThrust : Feature {
    private const val LOW = 40.0
    private const val HIGH = 61.5
    private const val WITHIN = 10

    override val id = "thrust"
    override val usage = "/thrust 1y"
    override val help = "Breadth thrust: the 10-day advancing share against the classic 40% and 61.5% lines"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "Advancing share = advances ÷ (advances + declines) among liquid stocks each day; the line is its 10-day exponential average. " +
        "Martin Zweig's breadth thrust is that line rising from below 40% to above 61.5% within 10 sessions — a rare event he read as the start of a broad advance. " +
        "The histogram counts sessions by their daily advancing share, in 5-point steps, with today marked. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\b(breadth|zweig) thrust\b"""))
    override val visuals = listOf(
        Visual("oscillator", "10-day advancing share with thrust lines", Family.BREADTH,
            whenToUse = "Check how close the market is to a breadth thrust, or how washed out it has become", decision = "Whether a broad surge is under way, setting up or absent",
            keywords = listOf("thrust", "zweig", "advancing", "surge", "breadth", "washed")),
        Visual("histogram", "How unusual today's advancing share is", Family.BREADTH,
            whenToUse = "Place today's share of rising stocks among every session in the window", decision = "Whether today was an ordinary day or an extreme one",
            keywords = listOf("advancing", "share", "distribution", "extreme", "today")),
        Visual("block:verdict", "Thrust watch: signal, setup or neither", Family.BREADTH,
            whenToUse = "Get the state of the thrust rule with the dates it last touched each line", decision = "Whether the thrust rule has fired, is armed or is idle"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val u = c.u; val last = c.last
        val valid = u.first + WITHIN
        if (last < valid + 21) return BreadthKit.short("The 10-day advancing share needs about two months of history", c)
        val day = BreadthMath.daily(u)
        val share = DoubleArray(p.days) { Double.NaN }
        for (d in u.first..last) { val k = day.adv[d] + day.dec[d]; if (k > 0) share[d] = day.adv[d] * 100.0 / k }
        val line = BreadthMath.ema(share, u.first, 10)
        var low = -1; var high = -1
        val thrusts = ArrayList<Pair<Int, Int>>()
        for (d in valid..last) {
            if (line[d] < LOW) low = d
            if (line[d] > HIGH) { high = d; if (line[d - 1] <= HIGH && low >= 0 && d - low <= WITHIN) thrusts += d to d - low }
        }
        val w = BreadthKit.window(arg, c, valid)
        val t = BreadthKit.dates(p, w.from, last)
        val days = (w.from..last).mapNotNull { share[it].takeIf { v -> !v.isNaN() } }.toDoubleArray()
        if (days.isEmpty()) return BreadthKit.short("No advances or declines in the window", c)
        val today = share[last]
        val rank = if (today.isNaN() || days.isEmpty()) null else days.count { it < today } * 100.0 / days.size
        val step = 5.0; val lo = floor(days.min() / step) * step; val hi = floor(days.max() / step) * step + step
        val counts = BreadthMath.bins(days, lo, hi, step)
        val fired = thrusts.lastOrNull()?.takeIf { last - it.first <= 21 }
        val armed = low >= 0 && last - low < WITHIN && line[last] <= HIGH
        fun on(d: Int) = if (d < 0) "Not since ${BreadthKit.day(p.dates[valid])}" else "${BreadthKit.day(p.dates[d])} (${BreadthKit.share(line[d], 1)})"
        fun closed(d: Int, where: String) = if (d < 0) "has not closed $where since ${BreadthKit.day(p.dates[valid])}" else "last closed $where on ${BreadthKit.day(p.dates[d])}"
        val (badge, tone, summary) = when {
            fired != null -> Triple("THRUST", "up", "A breadth thrust completed on ${BreadthKit.day(p.dates[fired.first])}: the 10-day advancing share went from below 40% to above 61.5% in ${fired.second} sessions.")
            armed -> Triple("SETUP", "blue", "The line closed below 40% on ${BreadthKit.day(p.dates[low])}; the rule needs it above 61.5% within ${WITHIN - (last - low)} more sessions.")
            else -> Triple("IDLE", "", "No thrust in progress: the line ${closed(low, "below 40%")} and ${closed(high, "above 61.5%")}.")
        }
        val card = Card("Breadth thrust · ${BreadthKit.whole(c.stocks.toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", if (line[last] >= 50) "green" else "saffron")
            .headline("10-day advancing share ${BreadthKit.share(line[last], 1)}",
                "Today ${day.adv[last]} up, ${day.dec[last]} down" + (if (today.isNaN()) "" else " (${BreadthKit.share(today, 1)} advancing)") + " · thrust lines at 40% and 61.5%", N.tone(line[last] - 50))
            .viz("oscillator", 220, mapOf("t" to t, "line" to BreadthKit.series(line, w.from, last, 1), "name" to "10-day advancing share", "color" to "blue", "digits" to 1, "suffix" to "%",
                "yLabel" to "Stocks advancing", "xLabel" to "Date",
                "zones" to listOf(mapOf("from" to HIGH, "to" to 100, "color" to "green", "label" to "Thrust zone"), mapOf("from" to 0, "to" to LOW, "color" to "red", "label" to "Washed out")),
                "thresholds" to listOf(mapOf("value" to HIGH, "label" to "61.5%"), mapOf("value" to LOW, "label" to "40%"))),
                "10-day exponential average of the share of liquid stocks that rose each day, over ${w.label}. A thrust is a move from under 40% to over 61.5% inside 10 sessions.")
            .viz("histogram", 200, mapOf("xLabel" to "Stocks advancing on the day (%)", "yLabel" to "Sessions", "xUnit" to "",
                "bins" to counts.mapIndexed { i, n -> mapOf("x0" to lo + i * step, "x1" to lo + (i + 1) * step, "count" to n) },
                "markers" to listOfNotNull(mapOf("x" to 50, "label" to "Even", "color" to "muted"), today.takeIf { !it.isNaN() }?.let { mapOf("x" to Math.round(it * 10) / 10.0, "label" to "Today", "color" to "saffron") })),
                "Sessions over ${w.label} grouped by the share of stocks that rose that day." + (rank?.let { " Today's ${BreadthKit.share(today, 1)} is higher than ${BreadthKit.share(it)} of them." } ?: ""))
            .verdict("Thrust watch", badge, tone, summary, listOfNotNull(
                Card.VerdictItem("10-day share", BreadthKit.share(line[last], 1), N.tone(line[last] - 50)),
                rank?.let { Card.VerdictItem("Today vs ${w.short}", "above ${BreadthKit.share(it)} of days", N.tone(today - 50)) },
                Card.VerdictItem("Last below 40%", on(low), if (low >= 0) "down" else ""),
                Card.VerdictItem("Last above 61.5%", on(high), if (high >= 0) "up" else ""),
                Card.VerdictItem("Thrusts in your history", thrusts.lastOrNull()?.let { "${thrusts.size} · latest ${BreadthKit.day(p.dates[it.first])}" } ?: "None since ${BreadthKit.day(p.dates[valid])}", if (thrusts.isEmpty()) "" else "up"),
            ))
            .note("The thrust rule is a description of how broad a surge is. It has been rare, and a past pattern is not a promise.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills("/mcclellan", "/updownvol", "/adline", "/above200", "/mood")
            .json("${BreadthKit.day(c.date)}: the 10-day advancing share of ${c.stocks} liquid stocks is ${BreadthKit.share(line[last], 1)} (today ${day.adv[last]} up, ${day.dec[last]} down). $summary " +
                "Breadth thrusts in this history: ${thrusts.size}. Source: NSE daily data on this phone.")
    }
}

/** /mcclellan — the McClellan Oscillator and Summation Index from daily advances and declines. */
internal object BreadthMcClellan : Feature {
    override val id = "mcclellan"
    override val usage = "/mcclellan 1y"
    override val help = "McClellan Oscillator and Summation Index from daily advances and declines of liquid stocks"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "Ratio-adjusted net advances = (advances − declines) ÷ (advances + declines) × 1,000 among liquid stocks, so the reading does not depend on how many stocks trade. " +
        "Oscillator = its 19-day exponential average minus its 39-day one: above zero, breadth is gaining momentum. Summation Index = the running total of the oscillator, from Miekka's formula " +
        "(19 × the 39-day average − 9 × the 19-day average) so its level does not depend on where your history starts; zero is neutral. " +
        "The dashed lines on the oscillator are its own top and bottom 10% of days in your history. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\bmcclellan\b"""))
    override val visuals = listOf(
        Visual("oscillator", "McClellan Oscillator with its own extremes", Family.BREADTH,
            whenToUse = "See whether the momentum of advances over declines is building or fading", decision = "Whether breadth momentum is positive, negative or stretched",
            keywords = listOf("mcclellan", "oscillator", "momentum", "advances", "declines", "breadth")),
        Visual("areaband", "McClellan Summation Index and its 20-day average", Family.BREADTH,
            whenToUse = "Follow the slower, cumulative breadth trend and where it turned", decision = "Whether the medium-term breadth trend is rising or falling",
            keywords = listOf("summation", "mcclellan", "cumulative", "trend")),
        Visual("block:verdict", "Breadth momentum: building, cooling or negative", Family.BREADTH,
            whenToUse = "Read the oscillator and Summation Index together as one state", decision = "Whether breadth momentum backs the current move"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val u = c.u; val last = c.last
        val valid = u.first + 78
        if (last < valid + 40) return BreadthKit.short("The McClellan Oscillator needs about six months of history for its 39-day average to settle", c)
        val day = BreadthMath.daily(u)
        val net = DoubleArray(p.days) { Double.NaN }
        for (d in u.first..last) { val k = day.adv[d] + day.dec[d]; if (k > 0) net[d] = (day.adv[d] - day.dec[d]) * 1000.0 / k }
        val e19 = BreadthMath.ema(net, u.first, 19); val e39 = BreadthMath.ema(net, u.first, 39)
        val osc = DoubleArray(p.days) { e19[it] - e39[it] }; val sum = DoubleArray(p.days) { 19 * e39[it] - 9 * e19[it] }
        val avg = BreadthMath.sma(sum, valid, 20)
        val own = (valid..last).map { osc[it] }.toDoubleArray().also { it.sort() }
        val top = BreadthMath.quantile(own, 0.9); val bottom = BreadthMath.quantile(own, 0.1)
        val rank = own.count { it < osc[last] } * 100.0 / own.size
        var streak = 1; while (last - streak >= valid && (osc[last - streak] > 0) == (osc[last] > 0)) streak++
        val w = BreadthKit.window(arg, c, valid + 19)
        val t = BreadthKit.dates(p, w.from, last)
        val up = osc[last] > 0; val positive = sum[last] > 0
        val (badge, tone, summary) = when {
            up && positive -> Triple("BUILDING", "up", "Breadth momentum is positive and the cumulative index is above neutral: advances have been outpacing declines and still are.")
            up -> Triple("RECOVERING", "blue", "Breadth momentum has turned positive while the cumulative index is still below neutral: a repair, not yet a surplus.")
            positive -> Triple("COOLING", "warn", "Breadth momentum has turned negative while the cumulative index is still above neutral: the surplus of advances is being run down.")
            else -> Triple("NEGATIVE", "down", "Breadth momentum is negative and the cumulative index is below neutral: declines have been outpacing advances and still are.")
        }
        val since = BreadthKit.day(p.dates[last - streak + 1])
        val card = Card("McClellan · ${BreadthKit.whole(c.stocks.toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", if (up) "green" else "saffron")
            .headline("Oscillator ${BreadthKit.signed(osc[last])}", "${if (up) "Above" else "Below"} zero for $streak sessions (since $since) · Summation Index ${BreadthKit.signed(sum[last])}", N.tone(osc[last]))
            .viz("oscillator", 220, mapOf("t" to t, "line" to BreadthKit.series(osc, w.from, last, 1), "name" to "McClellan Oscillator", "color" to "blue", "digits" to 0, "yLabel" to "Oscillator", "xLabel" to "Date",
                "thresholds" to listOf(mapOf("value" to Math.round(top * 10) / 10.0, "label" to "Top 10% of days"), mapOf("value" to Math.round(bottom * 10) / 10.0, "label" to "Bottom 10%"))),
                "19-day minus 39-day average of net advances (per 1,000 stocks) over ${w.label}. Above zero, more stocks are joining the advance; the dashed lines are its own extremes in your history.")
            .viz("areaband", 220, mapOf("t" to t, "a" to BreadthKit.series(sum, w.from, last, 0), "b" to BreadthKit.series(avg, w.from, last, 0), "aName" to "Summation Index", "bName" to "20-day average",
                "digits" to 0, "thresholds" to listOf(mapOf("value" to 0)), "yLabel" to "Summation Index", "xLabel" to "Date"),
                "Running total of the oscillator: the slower breadth trend; the dashed line is zero (neutral). Green where it is above its 20-day average (rising), red where it is below.")
            .verdict("Breadth momentum", badge, tone, summary, listOf(
                Card.VerdictItem("Oscillator", "${BreadthKit.signed(osc[last])} · ${if (up) "above" else "below"} zero $streak sessions", N.tone(osc[last])),
                Card.VerdictItem("Summation Index", "${BreadthKit.signed(sum[last])} · ${if (up) "rising" else "falling"}", N.tone(sum[last])),
                Card.VerdictItem("Against its own history", "above ${BreadthKit.share(rank)} of days", if (osc[last] >= top) "up" else if (osc[last] <= bottom) "down" else ""),
                Card.VerdictItem("Today's net advances", "${day.adv[last]} up − ${day.dec[last]} down", N.tone((day.adv[last] - day.dec[last]).toDouble())),
            ))
            .note("An oscillator in its own top or bottom 10% says breadth momentum is stretched, not that it must reverse. Not a recommendation.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills("/thrust", "/adline", "/updownvol", "/hilo", "/regime")
            .json("${BreadthKit.day(c.date)}: McClellan Oscillator ${BreadthKit.signed(osc[last])} (${if (up) "above" else "below"} zero for $streak sessions, higher than ${BreadthKit.share(rank)} of days in this history), " +
                "Summation Index ${BreadthKit.signed(sum[last])}; ${c.stocks} liquid stocks. $summary Source: NSE daily data on this phone.")
    }
}

/** /updownvol — rupees traded in rising stocks against falling ones. */
internal object BreadthUpDownVolume : Feature {
    private val WEEKDAY = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)

    override val id = "updownvol"
    override val usage = "/updownvol 1y"
    override val help = "Up-volume vs down-volume: rupees traded in rising stocks against falling ones, day by day"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "Each day: the rupees traded in liquid stocks that closed up (up-volume) and in those that closed down (down-volume). Traded value is used rather than share counts, so a ₹5 stock does not outweigh a ₹5,000 one. " +
        "Up-volume share = up ÷ (up + down); the line is its 10-day simple average. A day with a share of 90% or more is called a 90% up day, 10% or less a 90% down day, and likewise for 80%. " + BreadthKit.UNIVERSE
    override val triggers = listOf(Regex("""(?i)\bup[- ]?(/|and|vs|versus)?[- ]?down[- ]volume\b|\bup[- ]volume\b"""))
    override val visuals = listOf(
        Visual("oscillator", "Up-volume share, 10-day average", Family.BREADTH,
            whenToUse = "See whether money has been going into rising stocks or falling ones over weeks", decision = "Whether buying or selling pressure has the weight of turnover",
            keywords = listOf("volume", "up-volume", "down-volume", "turnover", "pressure", "money")),
        Visual("netbars", "Up minus down traded value, last 10 sessions", Family.BREADTH,
            whenToUse = "Read each recent session's rupee gap between rising and falling stocks", decision = "Which recent days carried real weight, and in which direction",
            keywords = listOf("volume", "sessions", "net", "rupees", "traded")),
        Visual("block:table", "Most lopsided volume days", Family.BREADTH,
            whenToUse = "Find the 80% and 90% up or down volume days in the window", decision = "Whether a selling climax or a buying surge has occurred, and when"),
    )

    private fun kind(share: Double) = when {
        share >= 90 -> "90% up day"; share >= 80 -> "80% up day"; share <= 10 -> "90% down day"; share <= 20 -> "80% down day"; else -> "—"
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val c = BreadthKit.ctx(f) ?: return BreadthKit.need()
        val p = c.p; val u = c.u; val last = c.last
        if (last < u.first + 30) return BreadthKit.short("Up and down volume need about two months of history", c)
        val day = BreadthMath.daily(u)
        val share = DoubleArray(p.days) { Double.NaN }
        for (d in u.first..last) { val k = day.upValue[d] + day.downValue[d]; if (k > 0) share[d] = day.upValue[d] * 100 / k }
        if (share[last].isNaN()) return Card.error("No traded value in your history for ${BreadthKit.day(c.date)}.", "/data update")
        val avg = BreadthMath.sma(share, u.first, 10)
        val w = BreadthKit.window(arg, c, u.first + 9)
        val t = BreadthKit.dates(p, w.from, last)
        val upCr = day.upValue[last] / 1e7; val downCr = day.downValue[last] / 1e7
        val recent = (maxOf(u.first, last - 9)..last).reversed().toList()
        val lopsided = (w.from..last).filter { !share[it].isNaN() }.sortedByDescending { abs(share[it] - 50) }.take(6).sortedDescending()
        val strong = (w.from..last).count { share[it] >= 80 }; val weak = (w.from..last).count { share[it] <= 20 }
        val card = Card("Up vs down volume · ${BreadthKit.whole(c.stocks.toDouble())} liquid stocks · ${BreadthKit.day(c.date)}", if (share[last] >= 50) "green" else "red")
            .headline("${BreadthKit.share(share[last])} of traded value was in rising stocks",
                "${N.cr(upCr)} in advancers vs ${N.cr(downCr)} in decliners · 10-day average ${BreadthKit.share(avg[last])}", N.tone(share[last] - 50))
            .viz("oscillator", 210, mapOf("t" to t, "line" to BreadthKit.series(avg, w.from, last, 1), "name" to "Up-volume share (10-day)", "color" to "blue", "digits" to 0, "suffix" to "%",
                "yLabel" to "Share of traded value", "xLabel" to "Date", "thresholds" to listOf(mapOf("value" to 50))),
                "10-day average of the share of traded rupees that went through rising stocks, over ${w.label}; the dashed line is 50%. Above it, turnover has been on the side of the advancers.")
            .viz("netbars", (recent.size * 22 + 56).coerceIn(180, 300), mapOf("unit" to "₹ Cr", "horizontal" to true, "signed" to true, "yLabel" to "Session", "xLabel" to "Up minus down (₹ Cr)",
                "items" to recent.map { d -> mapOf("label" to p.dates[d].format(WEEKDAY), "value" to Math.round((day.upValue[d] - day.downValue[d]) / 1e7),
                    "note" to (if (share[d].isNaN()) "" else "up-volume ${BreadthKit.share(share[d])}") + " · ${day.adv[d]} up, ${day.dec[d]} down") }),
                "Rupees traded in rising stocks minus rupees traded in falling ones, for each of the last ${recent.size} sessions (latest on top).")
            .table("Most lopsided days · ${w.label}", listOf("Day", "Up share", "Up–down", "Kind"), lopsided.map { d ->
                Card.TableRow(listOf(BreadthKit.day(p.dates[d]), BreadthKit.share(share[d]), "${day.adv[d]}–${day.dec[d]}", kind(share[d])),
                    listOf("", N.tone(share[d] - 50), N.tone((day.adv[d] - day.dec[d]).toDouble()), if (kind(share[d]) == "—") "" else N.tone(share[d] - 50)), highlight = d == last)
            })
            .note("Volume here is rupees traded, summed over liquid stocks by the direction of their close. Heavy one-sided days show conviction, not what happens next.")
        return card.sources(BreadthKit.SOURCE).put("asOf", c.date.toString())
            .pills("/thrust", "/mcclellan", "/adline", "/volume", "/fiidii")
            .json("${BreadthKit.day(c.date)}: ${BreadthKit.share(share[last])} of the rupees traded in ${c.stocks} liquid stocks went through rising stocks (${N.cr(upCr)} up vs ${N.cr(downCr)} down); " +
                "the 10-day average is ${BreadthKit.share(avg[last])}. Over ${w.label} there were $strong days with an up-volume share of 80% or more and $weak with 20% or less. Source: NSE daily data on this phone.")
    }
}

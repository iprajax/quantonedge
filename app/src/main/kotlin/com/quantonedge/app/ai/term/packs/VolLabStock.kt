package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.TechFeed
import com.quantonedge.app.ai.term.TechMath.r2
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.VolLab.f1
import com.quantonedge.app.ai.term.packs.VolLab.f2
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.pow
import kotlin.math.sqrt

private const val FEED_NOTE = "Daily bars for five years from the quote feed; holiday placeholders and a session still in progress are left out. " +
    "An opening gap beyond ±35% is taken to be a corporate action the feed has not adjusted (a demerger, say), and the bars before it are rescaled by that gap."
private val CONE_WINDOWS = listOf(10, 20, 40, 60, 120, 250)

/** /volcone SYMBOL — realised volatility now against its own history, for look-back windows from 10 to 250 sessions. */
internal object VolLabCone : Feature {
    override val id = "volcone"
    override val usage = "/volcone INFY"
    override val help = "Volatility cone: today's swings against the stock's own 5-year range, for 10 to 250-day windows"
    override val group = Group.STOCK
    override val method = "$FEED_NOTE For each look-back window of 10, 20, 40, 60, 120 and 250 sessions, the annualised standard deviation of daily returns is worked out at every close; " +
        "the cone shows the lowest, 25th percentile, median, 75th percentile and highest of those readings, and the dot is the latest. A percentile is the share of the other readings that were lower. " +
        "Typical daily move = volatility ÷ √252."
    override val triggers = listOf(Regex("""(?i)\bvol(atility)? cones?\b"""))
    override val visuals = listOf(
        Visual("cone", "Volatility cone: now vs own history", Family.QUANT_RISK, "See whether a stock's swings are unusually big or small for it, over short and long windows",
            "Is today's volatility normal for this stock", "INFY", listOf("volatility cone", "realised volatility", "vol percentile", "how wild", "swings")),
        Visual("bullet", "Volatility percentile by window", Family.QUANT_RISK, "Read the exact percentile of today's volatility for each look-back window",
            "Which horizon is most out of line", "INFY", listOf("volatility percentile", "vol rank", "look-back window")),
        Visual("block:verdict", "Volatility verdict: calm, usual or stormy", Family.QUANT_RISK, "Get a one-line read of how wild a stock is now against its own past",
            "Whether to expect bigger daily moves than usual", "INFY", listOf("volatility verdict", "stormy", "calm")),
    )
    private const val MIN_READINGS = 120

    override suspend fun run(arg: String, f: Fetch) = VolLab.stock(arg, f, usage, VolLab.WINDOW + MIN_READINGS + 1, ::build)

    private class Col(val w: Int, val all: List<Double>) {
        val sorted = all.sorted(); val now = all.last()
        val min = sorted.first(); val max = sorted.last()
        val p25 = VolLab.pctl(sorted, 0.25); val p50 = VolLab.pctl(sorted, 0.5); val p75 = VolLab.pctl(sorted, 0.75)
        val rank = VolLab.rank(all, now); val pct = Math.round(rank).toInt()
        val tone = if (rank >= 75) "warn" else if (rank <= 25) "blue" else ""
    }

    fun build(x: VolLab.Sample): String {
        val cols = CONE_WINDOWS.filter { x.ret.size >= it + MIN_READINGS }.map { Col(it, VolLab.rolling(x.ret, it)) }
        val head = cols.first { it.w == VolLab.WINDOW }; val long = cols.last(); val label = x.sym.label
        val badge = when { head.rank >= 90 -> "Very stormy"; head.rank >= 75 -> "Stormier than usual"; head.rank <= 10 -> "Very calm"; head.rank <= 25 -> "Calmer than usual"; else -> "Usual for $label" }
        val daily = head.now / sqrt(VolLab.YEAR); val usual = head.p50 / sqrt(VolLab.YEAR)
        val shape = when {
            long.w == head.w -> null
            head.now > long.now * 1.1 -> "Short-term swings are bigger than the ${long.w}-day ones: the storm is recent"
            head.now < long.now * 0.9 -> "Short-term swings are smaller than the ${long.w}-day ones: it has been calming"
            else -> "Short and ${long.w}-day swings are about the same size"
        }
        val summary = "$label's 20-day volatility is ${f1(head.now)}% a year ${x.at}, higher than on ${head.pct}% of days in the last ${x.span} (usual ${f1(head.p50)}%, range ${f1(head.min)}%–${f1(head.max)}%). " +
            "That is about ±${f2(daily)}% on a typical day, against ±${f2(usual)}% usually."
        val items = listOfNotNull(cols.firstOrNull { it.w == 20 }?.let { "Short · 20 sessions" to it }, cols.firstOrNull { it.w == 60 }?.let { "Medium · 60 sessions" to it },
            long.takeIf { it.w > 60 }?.let { "Long · ${it.w} sessions" to it })
            .map { (name, c) -> Card.VerdictItem(name, "${f1(c.now)}% · above ${c.pct}% of its history", c.tone) } +
            Card.VerdictItem("Typical day now", "±${f2(daily)}% (usually ±${f2(usual)}%)", head.tone) +
            listOfNotNull(shape?.let { Card.VerdictItem("Shape", it) })
        val card = Card("$label · volatility cone · ${x.span}", if (head.tone == "warn") "saffron" else "blue")
            .headline("${f1(head.now)}% a year", "20-day volatility ${x.at} · higher than on ${head.pct}% of days in ${x.span} · usual ${f1(head.p50)}%", head.tone)
            .viz("cone", 250, mapOf("unit" to "%", "xLabel" to "Look-back window (sessions)", "yLabel" to "Volatility (% a year)",
                "points" to cols.map { c -> mapOf("label" to "${c.w}d", "min" to r2(c.min), "p25" to r2(c.p25), "p50" to r2(c.p50), "p75" to r2(c.p75), "max" to r2(c.max), "now" to r2(c.now), "rank" to VolLab.r1(c.rank)) }),
                "Each column is a look-back window in sessions. Bands: the lowest-to-highest and the middle half of that window's volatility over ${x.span}; dashed: its median; dots: now (saffron = top quarter, blue = bottom quarter). Annualised %. Tap a column.")
            .viz("bullet", 20 + 24 * cols.size, mapOf("max" to 100, "items" to cols.map { c ->
                mapOf("label" to "${c.w} sessions", "value" to c.pct, "text" to "${VolLab.ord(c.pct)} pct", "status" to (if (c.tone == "warn") "warn" else ""), "note" to "Now ${f1(c.now)}% · usual ${f1(c.p50)}%") }),
                "Where today's volatility ranks in its own ${x.span} history for each window: 0 = the calmest it has been, 100 = the wildest. Saffron = top quarter.")
            .verdict("$label · how wild now", badge, head.tone.ifEmpty { "blue" }, summary, items)
            .sources(TechFeed.SOURCE)
            .put("symbol", label).put("vol_20d_pct", r2(head.now)).put("percentile", head.pct).put("as_of", x.asOf.toString())
        if (x.sym.index) card.pills("/volregime $label", "/tailrisk $label", "/rangestats $label", "/voldays", "/volatility $label")
        else card.pills("/volregime $label", "/tailrisk $label", "/rangestats $label", "/volvs $label NIFTY", "/cmvolt $label")
        return card.json("$summary ${long.w}-day volatility is ${f1(long.now)}% (above ${long.pct}% of its history). Source: ${TechFeed.SOURCE}.")
    }
}

/** /rangestats SYMBOL — the day's high-low range: its distribution by year and by weekday, and a ladder of how wide a day can be. */
internal object VolLabRange : Feature {
    override val id = "rangestats"
    override val usage = "/rangestats INFY"
    override val help = "Daily high-low range: how wide a normal day is, year by year and by weekday, and where the last one sits"
    override val group = Group.STOCK
    override val method = "$FEED_NOTE A day's range = (high − low) ÷ previous close. The violin shows the spread of that range in each calendar year with at least 60 sessions; " +
        "the weekday bars are medians over the whole period; the ladder gives the 50th, 75th, 90th and 95th percentiles, also in rupees at the latest close."
    override val triggers = listOf(Regex("""(?i)\b(daily|day'?s|intraday) range (stats?|distribution|history)\b"""))
    override val visuals = listOf(
        Visual("violin", "Daily range by year (violin)", Family.TECHNICAL, "See how wide a normal trading day has been each year and whether this year is wilder",
            "How much intraday room to allow for this stock", "INFY", listOf("daily range", "high low range", "intraday range", "violin", "atr")),
        Visual("netbars", "Typical range by weekday", Family.CALENDAR, "Check whether some weekdays swing more than others for a stock or index",
            "Whether the weekday matters for intraday swings", "INFY", listOf("weekday range", "day of week", "expiry day swing")),
        Visual("block:table", "Range ladder in % and rupees", Family.TECHNICAL, "Turn the range history into rupee distances: a normal day, a wide day, an extreme day",
            "How far a stop or target sits from a normal day's swing", "INFY", listOf("range ladder", "expected range", "stop distance")),
    )
    private const val MIN_YEAR = 60
    private const val MIN_WEEKDAY = 20

    override suspend fun run(arg: String, f: Fetch) = VolLab.stock(arg, f, usage, MIN_YEAR + 1, ::build)

    fun build(x: VolLab.Sample): String {
        val s = x.s; val idx = (1 until s.size).toList(); val label = x.sym.label
        val range = idx.map { x.range(it) }; val sorted = range.sorted()
        fun q(p: Double) = VolLab.pctl(sorted, p)
        val med = q(0.5); val p90 = q(0.9)
        val widest = idx.maxByOrNull { x.range(it) }!!
        val last = range.last(); val lastRank = Math.round(VolLab.rank(range, last)).toInt()
        val recent = VolLab.median(range.takeLast(VolLab.WINDOW))
        val years = idx.groupBy { s.dates[it].year }.filter { it.value.size >= MIN_YEAR }.toSortedMap()
        if (years.isEmpty()) return VolLab.tooShort(x, MIN_YEAR + 1)
        val groups = years.map { (year, days) ->
            val v = days.map { x.range(it) }.sorted()
            mapOf("label" to "$year", "values" to v.map(::r2), "highlight" to (year == x.asOf.year), "n" to v.size,
                "q1" to r2(VolLab.pctl(v, 0.25)), "med" to r2(VolLab.pctl(v, 0.5)), "q3" to r2(VolLab.pctl(v, 0.75)), "max" to r2(v.last()))
        }
        val first = years.entries.first(); val latest = years.entries.last()
        fun yearMed(e: Map.Entry<Int, List<Int>>) = VolLab.median(e.value.map { x.range(it) })
        val weekdays = (DayOfWeek.MONDAY.value..DayOfWeek.FRIDAY.value).map { DayOfWeek.of(it) }.mapNotNull { wd ->
            val v = idx.filter { s.dates[it].dayOfWeek == wd }.map { x.range(it) }.sorted()
            if (v.size < MIN_WEEKDAY) null else Triple(wd.getDisplayName(TextStyle.SHORT, Locale.ENGLISH), v, VolLab.pctl(v, 0.5))
        }
        val wide = weekdays.maxByOrNull { it.third }; val narrow = weekdays.minByOrNull { it.third }
        val tone = if (recent > q(0.75)) "warn" else if (recent < q(0.25)) "blue" else ""
        fun rupees(pct: Double) = x.sym.money(pct * s.last / 100)
        val ladder = listOf("Half of all days" to med, "3 days in 4" to q(0.75), "9 days in 10" to p90, "19 days in 20" to q(0.95))
            .map { (name, v) -> Card.TableRow(listOf(name, "up to ${f2(v)}%", rupees(v))) } +
            Card.TableRow(listOf("Widest · ${VolLab.day(s.dates[widest])}", "${f2(x.range(widest))}%", rupees(x.range(widest))), listOf("", "warn", "")) +
            Card.TableRow(listOf("Last · ${VolLab.day(x.asOf)}", "${f2(last)}%", rupees(last)), listOf("", if (last > p90) "warn" else "", ""), highlight = true)
        val card = Card("$label · daily range · ${x.span}", "violet")
            .headline("${f2(med)}% typical daily range", "High to low, as % of the previous close · last session ${f2(last)}% (wider than $lastRank% of days) · last 20 sessions ${f2(recent)}%", tone)
            .viz("violin", 260, mapOf("unit" to "%", "digits" to 2, "xLabel" to "Year", "yLabel" to "Day's range (% of previous close)", "cap" to r2(q(0.99)),
                "ref" to mapOf("value" to r2(recent), "label" to "Last 20 sessions"), "groups" to groups),
                "Each shape is one year: the wider it is at a level, the more days had that high-to-low range. Bar: the middle half of days; dot and the figure below: the median; ▲: the widest day, off the scale. Tap a year.")
        if (weekdays.size >= 3) card.viz("netbars", 190, mapOf("unit" to "%", "color" to "blue", "yLabel" to "Typical range (%)", "xLabel" to "Weekday",
            "items" to weekdays.map { (name, v, m) -> mapOf("label" to name, "value" to r2(m), "note" to "1 day in 10 above ${f2(VolLab.pctl(v, 0.9))}% · ${v.size} sessions") }),
            "Median high-to-low range on each weekday over ${x.span}. Widest: ${wide!!.first} ${f2(wide.third)}%; narrowest: ${narrow!!.first} ${f2(narrow.third)}%. Tap a bar for its wide-day figure.")
        return card.table("How wide a day gets · at ${x.sym.money(s.last)}", listOf("How often", "Range", if (x.sym.index) "≈ points" else "≈ per share"), ladder)
            .sources(TechFeed.SOURCE).pills("/gapstats $label", "/volcone $label", "/volregime $label", "/levels $label", "/volatility $label")
            .put("symbol", label).put("median_range_pct", r2(med)).put("as_of", x.asOf.toString())
            .json("$label's daily high-to-low range over ${x.span} (${range.size} sessions): median ${f2(med)}% of the previous close, 9 days in 10 under ${f2(p90)}%, widest ${f2(x.range(widest))}% on ${TechFeed.day(s.dates[widest])}. " +
                "Median by year: ${first.key} ${f2(yearMed(first))}%, ${latest.key} ${f2(yearMed(latest))}%. Last session ${f2(last)}%, last 20 sessions ${f2(recent)}%. Source: ${TechFeed.SOURCE}.")
    }
}

/** /gapstats SYMBOL — overnight gaps: how big they are, and how often the price trades back to the previous close the same day. */
internal object VolLabGap : Feature {
    override val id = "gapstats"
    override val usage = "/gapstats INFY"
    override val help = "Overnight gaps: how big they usually are and how often a gap is filled the same day, by gap size"
    override val group = Group.STOCK
    override val method = "$FEED_NOTE Gap = open ÷ previous close − 1. A gap up counts as filled when that day's low reaches the previous close, a gap down when the day's high does. " +
        "Gaps under 0.25% are ignored for fill rates. \"After\" is the average move from the open to the close on those days."
    override val triggers = listOf(Regex("""(?i)\bgap[- ]fill(s|ed| rate| stats?)?\b"""), Regex("""(?i)\bovernight gaps?\b"""))
    override val visuals = listOf(
        Visual("histogram", "Overnight gap distribution", Family.TECHNICAL, "See how big the opening gap usually is for a stock and how rare a large one is",
            "Whether today's opening gap is out of the ordinary", "INFY", listOf("overnight gap", "opening gap", "gap up", "gap down")),
        Visual("divbars", "Gap fill rate by size", Family.TECHNICAL, "Check how often gaps of each size were closed the same day, for gap ups and gap downs",
            "Whether a gap of this size tends to fade or hold", "INFY", listOf("gap fill", "gap fade", "fill rate")),
        Visual("block:table", "Gap sizes: count, filled, move after open", Family.TECHNICAL, "Read the sample size, fill rate and average open-to-close move for each gap size",
            "How much weight the fill rates deserve", "INFY", listOf("gap table", "gap statistics")),
    )
    private const val MIN_GAP = 0.25
    private const val MIN_BUCKET = 5
    private const val BIN = 0.25
    private val SIZES = listOf(Triple("0.25–0.5%", 0.25, 0.5), Triple("0.5–1%", 0.5, 1.0), Triple("1–2%", 1.0, 2.0), Triple("2%+", 2.0, Double.MAX_VALUE))

    override suspend fun run(arg: String, f: Fetch) = VolLab.stock(arg, f, usage, 120, ::build)

    private class Gap(val i: Int, val pct: Double, val filled: Boolean, val after: Double)
    private class Bucket(val name: String, val up: Boolean, val gaps: List<Gap>) {
        val n get() = gaps.size
        val fill get() = gaps.count { it.filled } * 100.0 / n
        val after get() = gaps.map { it.after }.average()
    }

    fun build(x: VolLab.Sample): String {
        val s = x.s; val label = x.sym.label
        val gaps = (1 until s.size).map { i ->
            val prev = s.close[i - 1]; val g = x.gap(i)
            Gap(i, g, if (g > 0) s.low[i] <= prev else s.high[i] >= prev, (s.close[i] / s.open[i] - 1) * 100)
        }
        val real = gaps.filter { abs(it.pct) >= MIN_GAP }
        if (real.size < 20) return Card.error("$label has had only ${real.size} overnight gaps of ${MIN_GAP}% or more in ${gaps.size} sessions — too few for fill rates.")
        val buckets = SIZES.flatMap { (name, lo, hi) -> listOf(true, false).map { up -> Bucket(name, up, real.filter { (it.pct > 0) == up && abs(it.pct) >= lo && abs(it.pct) < hi }) } }
        val fillAll = real.count { it.filled } * 100.0 / real.size
        val small = real.filter { abs(it.pct) < 0.5 }; val large = real.filter { abs(it.pct) >= 2 }
        val typical = VolLab.median(gaps.map { abs(it.pct) })
        val biggest = gaps.maxByOrNull { abs(it.pct) }!!; val last = gaps.last()
        val cap = (ceil(VolLab.pctl(gaps.map { abs(it.pct) }.sorted(), 0.98) * 2) / 2).coerceIn(1.0, 6.0)
        val bins = (0 until (2 * cap / BIN).toInt()).map { k ->
            val x0 = -cap + k * BIN
            mapOf("x0" to r2(x0), "x1" to r2(x0 + BIN), "count" to gaps.count { it.pct >= x0 && it.pct < x0 + BIN })
        }
        val outside = gaps.count { it.pct < -cap || it.pct >= cap }
        fun rate(g: List<Gap>) = "${Math.round(g.count { it.filled } * 100.0 / g.size)}%"
        val sub = listOfNotNull("Gaps of ${MIN_GAP}%+ that traded back to the previous close the same day",
            small.takeIf { it.size >= MIN_BUCKET }?.let { "under 0.5%: ${rate(it)}" }, large.takeIf { it.size >= MIN_BUCKET }?.let { "over 2%: ${rate(it)}" },
            "typical gap ±${f2(typical)}%").joinToString(" · ")
        val drawn = buckets.filter { it.n >= MIN_BUCKET }
        val lastText = if (abs(last.pct) < MIN_GAP) "opened flat (${N.pct(last.pct, 2)})" else "gapped ${N.pct(last.pct, 2)} and ${if (last.filled) "filled it" else "did not fill it"}"
        val rows = SIZES.map { (name, _, _) ->
            val up = buckets.first { it.name == name && it.up }; val down = buckets.first { it.name == name && !it.up }
            fun cell(b: Bucket) = if (b.n == 0) "none" else "${b.n} · ${Math.round(b.fill)}%"
            fun then(b: Bucket) = if (b.n == 0) "—" else N.pct(b.after, 2)
            Card.TableRow(listOf(name, cell(up), cell(down), "${then(up)} / ${then(down)}"))
        }
        val card = Card("$label · overnight gaps · ${x.span}", "blue")
            .headline("${Math.round(fillAll)}% of gaps filled the same day", sub)
            .viz("histogram", 210, mapOf("xLabel" to "Gap at the open (%)", "yLabel" to "Sessions", "xUnit" to "%", "bins" to bins,
                "markers" to listOfNotNull(last.takeIf { it.pct >= -cap && it.pct < cap }?.let { mapOf("x" to r2(it.pct), "label" to "Last ${N.pct(it.pct, 2)}", "color" to "saffron") })),
                "How many sessions opened each distance from the previous close, in ${BIN}% steps, over ${x.span}." +
                    (if (outside > 0) " $outside gaps beyond ±${f1(cap)}% are not drawn; the largest was ${N.pct(biggest.pct, 2)} on ${TechFeed.day(s.dates[biggest.i])}." else "") + " Tap a bar.")
        if (drawn.isNotEmpty()) card.viz("divbars", 60 + 22 * drawn.size, mapOf("unit" to "%", "digits" to 0, "xLabel" to "Filled the same day (% of gaps)", "yLabel" to "Gap size", "legend" to listOf("Gap up", "Gap down"),
            "items" to drawn.map { b -> mapOf("label" to "${if (b.up) "Up" else "Down"} ${b.name}", "value" to Math.round(b.fill).toDouble(), "tone" to (if (b.up) "up" else "down"),
                "note" to "% filled · ${b.n} gaps · then ${N.pct(b.after, 2)} open to close") }),
            "Share of gaps of each size that traded back to the previous close before the session ended. Green: gap ups; red: gap downs. Sizes with fewer than $MIN_BUCKET gaps are left out. Tap a bar for the count.")
        return card.table("Gap sizes · count and % filled", listOf("Gap", "Ups · filled", "Downs · filled", "After: up / down"), rows)
            .note("\"After\" is the average move from the open to the close on those days. Last session (${VolLab.day(x.asOf)}): $label $lastText. A fill rate from a handful of gaps is weak evidence; past gaps do not say what the next one will do.")
            .sources(TechFeed.SOURCE).pills("/rangestats $label", "/tailrisk $label", "/volcone $label", "/why $label", "/preopen")
            .put("symbol", label).put("fill_rate_pct", Math.round(fillAll)).put("as_of", x.asOf.toString())
            .json("$label overnight gaps over ${x.span}: ${real.size} gaps of ${MIN_GAP}% or more in ${gaps.size} sessions, ${Math.round(fillAll)}% filled the same day" +
                (if (small.size >= MIN_BUCKET && large.size >= MIN_BUCKET) " (${rate(small)} of gaps under 0.5%, ${rate(large)} of gaps over 2%)" else "") +
                ". Typical gap ±${f2(typical)}%; largest ${N.pct(biggest.pct, 2)} on ${TechFeed.day(s.dates[biggest.i])}. Source: ${TechFeed.SOURCE}.")
    }
}

/** /volregime SYMBOL — the price on a background of calm / normal / stormy spells, and what each regime has meant for the next day. */
internal object VolLabRegime : Feature {
    override val id = "volregime"
    override val usage = "/volregime INFY"
    override val help = "Price shaded by calm, normal and stormy spells of its own volatility, and what past storms did"
    override val group = Group.STOCK
    override val method = "$FEED_NOTE Volatility is an exponentially weighted average of squared daily returns (decay 0.94, annualised). Calm = below the 25th percentile of its own five-year readings, " +
        "stormy = above the 75th. On the chart a finished change of regime shorter than 5 sessions is folded into the spell before it; the table counts every day by its own reading. " +
        "A spell's price change runs from the close before it began to its last close."
    override val triggers = listOf(Regex("""(?i)\bvol(atility)? regimes?\b"""))
    override val visuals = listOf(
        Visual("regimeband", "Price with calm / stormy bands", Family.QUANT_RISK, "See when a stock was in calm or stormy spells and what its price did through them",
            "Whether the stock is in a storm now and how long it has lasted", "INFY", listOf("volatility regime", "calm", "stormy", "regime bands", "ewma")),
        Visual("divbars", "Past stormy spells and the price change", Family.QUANT_RISK, "Compare the last stormy spells: when they began, how long they ran, where the price ended",
            "What a storm has usually meant for this stock", "INFY", listOf("stormy spells", "volatility spike", "storm history")),
        Visual("block:table", "Regime table: typical day and day after", Family.QUANT_RISK, "Read how big a normal day is in each regime and the day after one",
            "How much daily movement to expect in the current regime", "INFY", listOf("regime table", "expected move")),
    )
    private const val NEED = 280
    private const val SPELLS = 8

    override suspend fun run(arg: String, f: Fetch) = VolLab.stock(arg, f, usage, NEED, ::build)

    fun build(x: VolLab.Sample): String {
        val s = x.s; val label = x.sym.label
        val ew = VolLab.ewma(x.ret); val sorted = ew.filterNotNull().sorted()
        val lo = VolLab.pctl(sorted, 0.25); val hi = VolLab.pctl(sorted, 0.75)
        val state = ew.map { v -> v?.let { VolLab.regime(it, lo, hi) } }
        val runs = VolLab.runs(state); val now = runs.last(); val vol = ew.last()!!
        val keep = TechFeed.thin(s.size, 300)
        val spells = runs.filter { it.k == 2 }.takeLast(SPELLS).reversed()
        fun change(r: VolLab.Run) = (s.close[r.to] / s.close[r.from - 1] - 1) * 100
        val up = spells.count { change(it) > 0 }
        val rows = VolLab.REGIMES.indices.map { k ->
            val days = state.indices.filter { state[it] == k }
            val next = days.filter { it < s.size - 1 }.map { abs(x.move(it + 1)) }
            val name = VolLab.REGIMES[k] + when (k) { 0 -> " · under ${f1(lo)}%"; 2 -> " · over ${f1(hi)}%"; else -> "" }
            Card.TableRow(listOf(name, "${days.size}", "±${f2(days.map { abs(x.move(it)) }.average())}%", "±${f2(next.average())}%", N.pct(days.minOf { x.move(it) }, 2)),
                listOf(VolLab.TONES[k], "", "", "", "down"), highlight = k == now.k)
        }
        val nextNow = state.indices.filter { state[it] == now.k && it < s.size - 1 }.map { abs(x.move(it + 1)) }.average()
        val card = Card("$label · volatility regime · ${x.span}", if (now.k == 2) "saffron" else "blue")
            .headline("${VolLab.REGIMES[now.k]} · session ${now.days} of this spell",
                "Volatility ${f1(vol)}% a year ${x.at} · stormy above ${f1(hi)}%, calm below ${f1(lo)}% · this spell began ${TechFeed.day(s.dates[now.from])}", VolLab.TONES[now.k])
            .viz("regimeband", 300, mapOf("t" to keep.map { s.dates[it].toString() }, "v" to keep.map { r2(s.close[it]) }, "name" to label, "unit" to x.sym.unit, "yLabel" to x.sym.priceAxis, "xLabel" to "Date",
                "regimes" to VolLab.LEGEND, "bands" to runs.map { mapOf("from" to s.dates[it.from].toString(), "to" to s.dates[it.to].toString(), "k" to it.k) },
                "driver" to mapOf("name" to "Volatility (% a year)", "v" to keep.map { i -> ew[i]?.let(::r2) }, "unit" to "%", "lo" to r2(lo), "hi" to r2(hi))),
                "Top: the close by date, shaded blue in calm spells and saffron in stormy ones. Bottom: the volatility that decides the shading, with the calm line (${f1(lo)}%) and the storm line (${f1(hi)}%). Drag to read a day.")
        if (spells.isNotEmpty()) card.viz("divbars", 56 + 22 * spells.size, mapOf("unit" to "%", "digits" to 1, "xLabel" to "Price change over the spell (%)", "yLabel" to "Stormy spell", "legend" to listOf("Higher", "Lower"),
            "items" to spells.map { r -> mapOf("label" to "${if (r === now) "Now" else VolLab.month(s.dates[r.from])} · ${r.days}d", "value" to VolLab.r1(change(r)),
                "note" to "${VolLab.day(s.dates[r.from])} to ${VolLab.day(s.dates[r.to])} · peak volatility ${f1((r.from..r.to).maxOf { ew[it]!! })}%") }),
            "The last ${spells.size} stormy spells, newest first: the month each began, how many sessions it ran, and the price change from the close before it to its last close (so far, for a spell still running). $up of ${spells.size} ended higher. Tap for dates.")
        return card.table("What each regime has looked like", listOf("Regime", "Days", "Typical day", "Day after", "Worst day"), rows)
            .note("\"Day after\" is the average size of the next session's move, up or down: it is the practical meaning of a regime. Storms describe the size of moves, not their direction.")
            .sources(TechFeed.SOURCE).pills("/volcone $label", "/volclusters $label", "/tailrisk $label", "/drawdown $label", "/voldays")
            .put("symbol", label).put("regime", VolLab.REGIMES[now.k]).put("as_of", x.asOf.toString())
            .json("$label is in a ${VolLab.REGIMES[now.k].lowercase()} volatility regime ${x.at}: exponentially weighted volatility ${f1(vol)}% a year against a calm line of ${f1(lo)}% and a storm line of ${f1(hi)}% " +
                "(25th and 75th percentiles of ${x.span}); session ${now.days} of a spell that began ${TechFeed.day(s.dates[now.from])}. After ${VolLab.REGIMES[now.k].lowercase()} days the next session moved ±${f2(nextNow)}% on average. Source: ${TechFeed.SOURCE}.")
    }
}

/** /volclusters SYMBOL — do big days come in bunches? Daily moves through time, and how long the after-shock of a big day lasts. */
internal object VolLabClusters : Feature {
    override val id = "volclusters"
    override val usage = "/volclusters INFY"
    override val help = "Do big days come in bunches? Daily moves through time and how long the after-shock of a big day lasts"
    override val group = Group.STOCK
    override val method = "$FEED_NOTE A big day is a daily move more than 2 standard deviations from the five-year average move. Bunched = a big day within 5 sessions of the previous big day; " +
        "the chance figure is what scattering the same number of big days at random would give, 1 − (1 − p)^5. The after-shock curve averages the size of the move 1 to 10 sessions after every big day."
    override val triggers = listOf(Regex("""(?i)\bvol(atility)? cluster(s|ing)?\b"""))
    override val visuals = listOf(
        Visual("oscillator", "Daily moves through time (seismograph)", Family.QUANT_RISK, "See when the big up and down days came and whether they arrived together",
            "Whether the stock is in a bunch of big days now", "INFY", listOf("volatility clustering", "big days", "daily moves", "absolute returns")),
        Visual("curve", "After-shock: moves after a big day", Family.QUANT_RISK, "See how much larger than normal the next sessions are after a big day, and how fast it fades",
            "How many days to stay braced after a shock", "INFY", listOf("after shock", "after a big move", "volatility decay")),
        Visual("block:table", "Bunches of big days", Family.QUANT_RISK, "List the recent bunches of big days with their dates and the net price move",
            "Which episodes to read up on", "INFY", listOf("volatility clusters", "episodes")),
    )
    private const val BIG = 2.0
    private const val WEEK = 5
    private const val AFTER = 10
    private const val SHOW = 500
    private const val NEED = 260

    override suspend fun run(arg: String, f: Fetch) = VolLab.stock(arg, f, usage, NEED, ::build)

    fun build(x: VolLab.Sample): String {
        val s = x.s; val label = x.sym.label; val ret = x.ret; val n = ret.size
        val mean = Quant.mean(ret); val sd = Quant.stdev(ret)
        val big = ret.indices.filter { abs(ret[it] - mean) >= BIG * sd }
        if (big.size < 8) return Card.error("$label has had only ${big.size} big days in ${x.span} — too few to say whether they bunch.")
        val bunched = big.zipWithNext().count { (a, b) -> b - a <= WEEK } * 100.0 / (big.size - 1)
        val chance = (1 - (1 - big.size.toDouble() / n).pow(WEEK)) * 100
        val base = ret.map { abs(it) }.average() * 100
        val after = (1..AFTER).map { k -> k to big.filter { it + k < n }.map { abs(ret[it + k]) }.average() * 100 }
        val calmBy = after.firstOrNull { it.second <= base * 1.1 }?.first
        val clusters = ArrayList<MutableList<Int>>()
        big.forEach { j -> if (clusters.isNotEmpty() && j - clusters.last().last() <= WEEK) clusters.last() += j else clusters += mutableListOf(j) }
        val bunches = clusters.filter { it.size >= 2 }
        val from = maxOf(VolLab.WINDOW, s.size - SHOW)
        val shown = (from until s.size).toList()
        val upper = (mean + BIG * sd) * 100; val lower = (mean - BIG * sd) * 100
        val sinceLast = n - 1 - big.last()
        val tone = if (bunched >= chance * 1.5) "warn" else ""
        val card = Card("$label · big days and bunches · ${x.span}", if (tone == "warn") "saffron" else "blue")
            .headline("${Math.round(bunched)}% of big days came in bunches",
                "Within $WEEK sessions of another big day; scattered at random it would be ${Math.round(chance)}% · big = beyond ${N.pct(lower, 2)} or ${N.pct(upper, 2)} · ${big.size} in ${x.span}", tone)
            .viz("oscillator", 230, mapOf("t" to shown.map { s.dates[it].toString() }, "line" to shown.map { i -> r2((i - VolLab.WINDOW + 1..i).map { abs(x.move(it)) }.average()) },
                "name" to "20-day average size", "color" to "saffron", "digits" to 2, "suffix" to "%", "hist" to shown.map { r2(x.move(it)) }, "histName" to "Daily move",
                "thresholds" to listOf(mapOf("value" to r2(upper), "label" to "Big day"), mapOf("value" to r2(lower), "label" to "Big day")), "yLabel" to "Daily move (%)", "xLabel" to "Date"),
                "Bars: each day's move (green up, red down) over the last ${shown.size} sessions. Line: the average size of a day's move over the previous 20 sessions. Dashed: the big-day lines. Drag to read a day.")
            .viz("curve", 200, mapOf("xLabel" to "Sessions after a big day", "yLabel" to "Average size of move (%)", "yFmt" to "pct",
                "series" to listOf(mapOf("name" to "After a big day", "color" to "saffron", "points" to after.map { listOf(it.first, r2(it.second)) }),
                    mapOf("name" to "Any day", "color" to "blue", "points" to (1..AFTER).map { listOf(it, r2(base)) }))),
                "Average size of the move (up or down) 1 to $AFTER sessions after each of the ${big.size} big days, against the average of all days (${f2(base)}%). Tap to read a day.")
        if (bunches.isNotEmpty()) card.table("Bunches of big days, newest first", listOf("When", "Big days", "Net move"), bunches.takeLast(6).reversed().map { c ->
            val a = c.first(); val b = c.last(); val net = (s.close[b + 1] / s.close[a] - 1) * 100
            Card.TableRow(listOf("${VolLab.day(s.dates[a + 1])} – ${VolLab.day(s.dates[b + 1])}", "${c.size} in ${b - a + 1} sessions", N.pct(net)), listOf("", "", N.tone(net)))
        })
        return card
            .note("The last big day was ${VolLab.day(s.dates[big.last() + 1])} (${N.pct(ret[big.last()] * 100, 2)}), $sinceLast sessions before the latest close. Bunching says big days attract more big days, not which way they go.")
            .sources(TechFeed.SOURCE).pills("/volregime $label", "/tailrisk $label", "/volcone $label", "/why $label", "/gapstats $label")
            .put("symbol", label).put("big_days", big.size).put("bunched_pct", Math.round(bunched)).put("as_of", x.asOf.toString())
            .json("$label had ${big.size} big days (moves beyond 2 standard deviations, about ±${f2(BIG * sd * 100)}%) in ${x.span}; ${Math.round(bunched)}% of them came within $WEEK sessions of another, against ${Math.round(chance)}% if they were scattered at random. " +
                "The session after a big day moved ±${f2(after.first().second)}% on average against ±${f2(base)}% for all days" + (calmBy?.let { ", back near normal by session $it" } ?: "") + ". Source: ${TechFeed.SOURCE}.")
    }
}

/** /tailrisk SYMBOL — how many extreme days there were against what a bell curve with the same volatility expects, and when the biggest came. */
internal object VolLabTail : Feature {
    override val id = "tailrisk"
    override val usage = "/tailrisk INFY"
    override val help = "Extreme days against what a bell curve expects, with the biggest falls and rises and their dates"
    override val group = Group.STOCK
    override val method = "$FEED_NOTE Each daily return is measured in standard deviations from the five-year average. The counts of days beyond 2, 3 and 4 standard deviations are set against " +
        "what a normal (bell-curve) distribution with the same average and volatility expects: sessions × the normal tail probability. \"Once in N years\" = 1 ÷ (tail probability × 252)."
    override val triggers = listOf(Regex("""(?i)\b(fat tails?|tail risk)\b"""))
    override val visuals = listOf(
        Visual("bullet", "Extreme days vs the bell curve", Family.QUANT_RISK, "See how many more very large falls and rises a stock has had than a normal curve predicts",
            "How far to trust volatility-based risk numbers", "INFY", listOf("tail risk", "fat tails", "extreme days", "bell curve", "sigma")),
        Visual("divbars", "Biggest falls and rises with dates", Family.QUANT_RISK, "See the largest one-day falls and rises of the last five years and when they happened",
            "How bad a single day has actually been", "INFY", listOf("worst day", "best day", "biggest fall", "crash")),
        Visual("block:verdict", "Tail verdict: fat tails or bell curve", Family.QUANT_RISK, "Get a plain read on whether extreme days are more common than volatility alone suggests",
            "Whether to size for shocks beyond the usual swings", "INFY", listOf("tail verdict", "kurtosis")),
    )
    private const val NEED = 260
    private const val TOP = 5

    override suspend fun run(arg: String, f: Fetch) = VolLab.stock(arg, f, usage, NEED, ::build)

    private fun expected(v: Double) = if (v >= 10) "${Math.round(v)}" else if (v >= 0.1) f1(v) else "<0.1"
    private fun rarity(z: Double): String {
        val perYear = VolLab.tail(abs(z)) * VolLab.YEAR
        return when { perYear >= 1.5 -> "about ${Math.round(perYear)} times a year"; perYear > 2.0 / 3 -> "about once a year"; perYear >= 0.001 -> "once in ${Math.round(1 / perYear)} years"; else -> "less than once in 1,000 years" }
    }

    fun build(x: VolLab.Sample): String {
        val s = x.s; val label = x.sym.label; val ret = x.ret; val n = ret.size
        val mean = Quant.mean(ret); val sd = Quant.stdev(ret)
        if (sd == 0.0) return Card.error("$label's price has not moved in the ${s.size} sessions on the quote feed, so there are no tails to measure.")
        val z = ret.map { (it - mean) / sd }
        class Level(val k: Int) { val falls = z.count { it <= -k }; val rises = z.count { it >= k }; val each = VolLab.tail(k.toDouble()) * n; val size = k * sd * 100 }
        val levels = listOf(2, 3, 4).map { Level(it) }; val three = levels[1]
        val ratio = (three.falls + three.rises) / (2 * three.each)
        val order = ret.indices.sortedBy { ret[it] }; val worst = order.first(); val best = order.last()
        val kurt = z.sumOf { it.pow(4) } / n - 3
        val (badge, tone) = when { ratio >= 2 -> "Fat tails" to "warn"; ratio <= 1.2 -> "Close to a bell curve" to "blue"; else -> "Slightly fat tails" to "" }
        val summary = "$label had ${three.falls + three.rises} days beyond ±${f1(three.size)}% (3 standard deviations) in $n sessions: ${three.falls} falls and ${three.rises} rises. " +
            "A bell curve with the same volatility expects about ${expected(2 * three.each)}. The worst day, ${N.pct(ret[worst] * 100, 2)} on ${TechFeed.day(s.dates[worst + 1])}, was ${f1(abs(z[worst]))} standard deviations — on a bell curve, ${rarity(z[worst])}."
        val extremes = (order.take(TOP) + order.takeLast(TOP).reversed()).distinct()
        return Card("$label · tail risk · ${x.span}", if (tone == "warn") "saffron" else "blue")
            .headline("${three.falls + three.rises} extreme days · bell curve expects ${expected(2 * three.each)}",
                "Days beyond ±${f1(three.size)}% (3 standard deviations) in $n sessions · ${three.falls} falls, ${three.rises} rises · worst ${N.pct(ret[worst] * 100, 2)} on ${TechFeed.day(s.dates[worst + 1])}", tone)
            .viz("bullet", 20 + 24 * levels.size * 2, mapOf("items" to levels.flatMap { l ->
                listOf(Triple("Falls over ${f1(l.size)}%", l.falls, "falls"), Triple("Rises over ${f1(l.size)}%", l.rises, "rises")).map { (name, count, word) ->
                    mapOf("label" to name, "value" to count, "target" to r2(l.each), "max" to r2(maxOf(l.falls.toDouble(), l.rises.toDouble(), l.each) * 1.15),
                        "text" to "$count vs ${expected(l.each)}", "status" to (if (count >= 2 * l.each && count - l.each >= 2) "warn" else ""),
                        "note" to "$count $word beyond ${l.k} standard deviations; a bell curve expects ${expected(l.each)}")
                }
            }), "Bar: days the move was bigger than each size (2, 3 and 4 standard deviations). Tick: what a bell curve with the same volatility expects. Right: actual vs expected. Each pair has its own scale.")
            .viz("divbars", 56 + 20 * extremes.size, mapOf("unit" to "%", "digits" to 2, "xLabel" to "One-day move (%)", "yLabel" to "Date", "legend" to listOf("Rise", "Fall"),
                "items" to extremes.map { j -> mapOf("label" to VolLab.day(s.dates[j + 1]), "value" to r2(ret[j] * 100), "note" to "${f1(abs(z[j]))} standard deviations · bell curve: ${rarity(z[j])}") }),
                "The $TOP biggest one-day falls and $TOP biggest rises in ${x.span}, with their dates. Tap one to see how unlikely a bell curve says it was.")
            .verdict("$label · tails", badge, tone.ifEmpty { "blue" }, summary, levels.map { l ->
                Card.VerdictItem("Beyond ±${f1(l.size)}%", "${l.falls + l.rises} days vs ${expected(2 * l.each)} expected", if (l.falls + l.rises >= 4 * l.each && l.falls + l.rises - 2 * l.each >= 2) "warn" else "")
            } + listOf(Card.VerdictItem("Worst day", "${N.pct(ret[worst] * 100, 2)} · ${VolLab.day(s.dates[worst + 1])}", "down"), Card.VerdictItem("Best day", "${N.pct(ret[best] * 100, 2)} · ${VolLab.day(s.dates[best + 1])}", "up"),
                Card.VerdictItem("Tail weight", "Excess kurtosis ${f1(kurt)} (bell curve = 0)", if (kurt >= 1) "warn" else "")))
            .sources(TechFeed.SOURCE).pills("/volclusters $label", "/drawdown $label", "/volcone $label", "/gapstats $label", "/volregime $label")
            .put("symbol", label).put("days_beyond_3sd", three.falls + three.rises).put("as_of", x.asOf.toString())
            .json("$summary Source: ${TechFeed.SOURCE}.")
    }
}

/** /volvs A B — which of two stocks or indices is the wilder one, now and through time. */
internal object VolLabVs : Feature {
    override val id = "volvs"
    override val usage = "/volvs INFY TCS"
    override val help = "Which of two stocks or indices is wilder: volatility through time, by window, and rough edges"
    override val group = Group.STOCK
    override val method = "$FEED_NOTE Volatility is the annualised standard deviation of daily returns over the stated number of sessions. The time chart uses 20 sessions on the days both traded; " +
        "the percentile is each symbol's latest 20-day reading against its own five years. Range = (high − low) ÷ previous close; gap = open ÷ previous close − 1; 3-sd days are moves beyond 3 standard deviations of its own daily returns."
    override val visuals = listOf(
        Visual("multiline", "Two volatilities through time", Family.COMPARISON, "See which of two stocks has swung more over five years and when that flipped",
            "Which of the two is the bumpier holding", "INFY TCS", listOf("volatility compare", "which is riskier", "wilder", "volatility vs")),
        Visual("curve", "Volatility now by window, side by side", Family.COMPARISON, "Compare today's volatility of two stocks over short and long look-back windows",
            "Whether one is wilder only lately or all along", "INFY TCS", listOf("term structure", "short term vs long term volatility")),
        Visual("block:table", "Rough edges side by side", Family.COMPARISON, "Compare range, gaps, worst day and extreme days of two stocks in one table",
            "Which stock asks for more risk room", "INFY TCS", listOf("risk comparison", "worst day", "gap", "range")),
    )
    private const val NEED = 260
    private val FILLER = setOf("vs", "vs.", "v", "versus", "and", "with", "against")

    override suspend fun run(arg: String, f: Fetch): String {
        val names = arg.trim().split(Regex("""[\s,]+""")).filter { it.isNotBlank() && it.lowercase() !in FILLER }.map { it.removePrefix("@") }
        if (names.size < 2) return Card.error("Give two stocks or indices — e.g. $usage, or /volvs INFY NIFTY.")
        val syms = names.take(2).map { TechFeed.resolve(it, f) ?: return Card.error("Couldn't recognise \"$it\". Try $usage.") }
        if (syms[0].feed == syms[1].feed) return Card.error("Give two different symbols — e.g. $usage.")
        val xs = syms.map { VolLab.sample(it, TechFeed.chart(f, it, VolLab.RANGE, "1d")) ?: return TechFeed.noData(it, usage) }
        xs.firstOrNull { it.s.size < NEED }?.let { return VolLab.tooShort(it, NEED) }
        return build(xs[0], xs[1])
    }

    private class Side(val x: VolLab.Sample) {
        val label = x.sym.label
        val vols = VolLab.rolling(x.ret, VolLab.WINDOW)
        val byDate = x.s.dates.drop(VolLab.WINDOW).zip(vols).toMap()
        val now = vols.last(); val usual = VolLab.median(vols); val pct = Math.round(VolLab.rank(vols, now)).toInt()
        private val idx = (1 until x.s.size)
        val range = VolLab.median(idx.map { x.range(it) }); val gap = VolLab.median(idx.map { abs(x.gap(it)) })
        val worst = idx.minByOrNull { x.move(it) }!!
        private val mean = Quant.mean(x.ret); private val sd = Quant.stdev(x.ret)
        val shocks = x.ret.count { abs(it - mean) >= 3 * sd }
        fun vol(w: Int) = if (x.ret.size > w) Quant.volatility(x.ret.takeLast(w)) else null
    }

    fun build(xa: VolLab.Sample, xb: VolLab.Sample): String {
        val a = Side(xa); val b = Side(xb)
        val days = a.byDate.keys.intersect(b.byDate.keys).sorted()
        if (days.size < 60) return Card.error("${a.label} and ${b.label} have only ${days.size} trading days in common on the quote feed — too few to compare.")
        val above = days.count { a.byDate[it]!! > b.byDate[it]!! } * 100.0 / days.size
        val wild = if (a.now >= b.now) a else b; val tame = if (wild === a) b else a
        val keep = TechFeed.thin(days.size, 260)
        val term = CONE_WINDOWS.mapNotNull { w -> val va = a.vol(w); val vb = b.vol(w); if (va != null && vb != null) Triple(w, va, vb) else null }
        val span = VolLab.span(days.first(), days.last())
        fun row(name: String, va: Double, vb: Double, text: (Double) -> String) =
            Card.TableRow(listOf(name, text(va), text(vb)), listOf("", if (va > vb) "warn" else "", if (vb > va) "warn" else ""))
        val rows = listOf(
            row("20-day volatility now", a.now, b.now) { "${f1(it)}%" },
            row("Vs own $span", a.pct.toDouble(), b.pct.toDouble()) { "${VolLab.ord(it.toInt())} pct" },
            row("Usual 20-day volatility", a.usual, b.usual) { "${f1(it)}%" },
            row("Typical day's range", a.range, b.range) { "${f2(it)}%" },
            row("Typical overnight gap", a.gap, b.gap) { "±${f2(it)}%" },
            row("Worst day", -xa.move(a.worst), -xb.move(b.worst)) { N.pct(-it, 2) },
            row("Days beyond 3 sd", a.shocks.toDouble(), b.shocks.toDouble()) { "${it.toInt()}" },
        )
        return Card("${a.label} vs ${b.label} · volatility · $span", "blue")
            .headline("${wild.label} is the wilder one now", "20-day volatility ${f1(wild.now)}% a year against ${f1(tame.now)}% for ${tame.label} · ${a.label} was the wilder of the two on ${Math.round(above)}% of days in $span")
            .viz("multiline", 250, mapOf("t" to keep.map { days[it].toString() }, "yLabel" to "20-day volatility (% a year)", "xLabel" to "Date",
                "series" to listOf(mapOf("name" to a.label, "v" to keep.map { r2(a.byDate[days[it]]!!) }), mapOf("name" to b.label, "v" to keep.map { r2(b.byDate[days[it]]!!) }))),
                "Annualised volatility of the previous 20 daily returns, by date, for both. The figures on the right are the latest readings. Drag to read a day.")
            .viz("curve", 200, mapOf("xLabel" to "Look-back window (sessions)", "yLabel" to "Volatility now (% a year)", "yFmt" to "pct",
                "series" to listOf(mapOf("name" to a.label, "color" to "blue", "points" to term.map { listOf(it.first, r2(it.second)) }), mapOf("name" to b.label, "color" to "saffron", "points" to term.map { listOf(it.first, r2(it.third)) }))),
                "Today's volatility of each, measured over the last ${term.first().first} to ${term.last().first} sessions: left = the most recent swings, right = the whole year. Tap to read a window.")
            .table("Rough edges · saffron = the wilder of the two", listOf("Measure", a.label, b.label), rows)
            .sources(TechFeed.SOURCE).pills("/volcone ${wild.label}", "/volcone ${tame.label}", "/tailrisk ${wild.label}", "/compare ${a.label} ${b.label}", "/pairs ${a.label} ${b.label}")
            .put("wilder", wild.label).put("as_of", days.last().toString())
            .json("20-day volatility at the close of ${TechFeed.day(days.last())}: ${a.label} ${f1(a.now)}% a year (${VolLab.ord(a.pct)} percentile of its own $span, usual ${f1(a.usual)}%), ${b.label} ${f1(b.now)}% (${VolLab.ord(b.pct)} percentile, usual ${f1(b.usual)}%). " +
                "${a.label} was the wilder of the two on ${Math.round(above)}% of days. Worst day: ${a.label} ${N.pct(xa.move(a.worst), 2)}, ${b.label} ${N.pct(xb.move(b.worst), 2)}. Source: ${TechFeed.SOURCE}.")
    }
}

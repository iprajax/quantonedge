package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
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
import kotlin.math.abs
import kotlin.math.sqrt

private const val LOCAL_SOURCE = "NSE (your local market history)"

/** /volrank [sector] — which stocks are swinging harder or softer than usual for themselves, from the phone's own NSE history. */
internal object VolLabRank : Feature {
    override val id = "volrank"
    override val usage = "/volrank [sector]"
    override val help = "Stocks ranked by how wild they are now against their own 3-year history, market-wide or in a sector"
    override val group = Group.MARKET
    override val needsWeb = false
    override val requires = "market"
    override val method = "Your local NSE history (up to three years of daily closes). For each stock, the annualised standard deviation of its last 20 daily returns is worked out at every close; " +
        "its percentile is the share of its own readings that were lower. Stormy = in its own top quarter, calm = in its own bottom quarter (the cut-offs use the stock's whole history). " +
        "A one-day move beyond ±35% is taken to be a corporate action the price file does not adjust (a demerger, say) and is left out; a reading needs 16 of the 20 days. " +
        "Universe: stocks with a median ₹5 crore or more traded a day over 60 sessions, or the official members of the sector index you name. The chart plots the most traded."
    override val triggers = listOf(Regex("""(?i)\b(volatility|vol) (rank|ranking|percentile)s?\b"""))
    override val visuals = listOf(
        Visual("scatter", "Volatility now vs each stock's own history", Family.QUANT_RISK, "Spot stocks swinging far more, or less, than they usually do, and how big the swings are",
            "Which stocks are unusually stormy right now", "", listOf("volatility rank", "vol percentile", "stormy stocks", "calm stocks")),
        Visual("multiline", "Share of stocks in a storm, through time", Family.QUANT_RISK, "See whether storms are spreading across the market or fading, day by day over three years",
            "Is the whole market getting wilder or only a few names", "", listOf("market volatility", "storm breadth", "vol breadth")),
        Visual("block:table", "Most out-of-line volatility, ranked", Family.SCREENER, "Read the stocks most and least volatile against their own past, with now and usual figures",
            "Which stock's volatility to look into first", "", listOf("volatility screen", "vol ranking", "unusual volatility")),
    )
    private const val WINDOW = VolLab.WINDOW
    private const val MIN_READINGS = 250
    private const val PLOT = 40
    private const val JUMP = VolLab.JUMP.toFloat()

    private class Row(val sym: String, val series: List<Double?>, val traded: Double) {
        private val sorted = series.filterNotNull().sorted()
        val n = sorted.size
        val now = series.last()
        val usual = VolLab.pctl(sorted, 0.5); val lo = VolLab.pctl(sorted, 0.25); val hi = VolLab.pctl(sorted, 0.75)
        val pct = now?.let { v -> sorted.count { it < v } * 100.0 / (n - 1).coerceAtLeast(1) } ?: 0.0
    }

    private fun vol(r: FloatArray, d: Int): Double? {
        val x = (d - WINDOW + 1..d).map { r[it] }.filter { !it.isNaN() && abs(it) <= JUMP }.map { it.toDouble() }
        return if (x.size * 5 < WINDOW * 4) null else Quant.volatility(x)
    }

    private fun traded(p: Panel, s: Int): Double {
        val v = p.value[s].takeLast(60).filter { !it.isNaN() }.sorted()
        return if (v.isEmpty()) 0.0 else v[v.size / 2].toDouble()
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val p = f.market(740) ?: return Card.error("This view runs on your local NSE market history. Run /data 3y or Sync all data to install it.", "/data 3y")
        val q = arg.trim()
        val sector = if (q.isEmpty()) null else Sectors.find(q) ?: return Card.error("Couldn't match \"$q\" to a sector index. Try /volrank IT, /volrank bank, or /volrank alone for the most traded stocks.")
        val last = p.days - 1
        if (last < WINDOW + MIN_READINGS) return Card.error("Your local market history has only ${p.days} sessions — this view needs at least ${WINDOW + MIN_READINGS + 1}. Run /data 3y.", "/data 3y")
        val universe = if (sector == null) Market.liquid(p, last) else {
            val members = f.sectors()?.members?.get(sector.index).orEmpty()
            if (members.isEmpty()) return Card.error("The members of ${sector.index} aren't on the phone yet. Sync all data, then try again.", "/data 3y")
            members.mapNotNull { p.of(it) }
        }
        val days = (WINDOW - 1..last).toList()
        val rows = universe.map { s -> Row(p.symbols[s], days.map { d -> vol(p.ret[s], d) }, traded(p, s)) }
            .filter { it.now != null && it.n >= MIN_READINGS }
        if (rows.size < 5) return Card.error("Only ${rows.size} stocks${sector?.let { " of ${it.index}" } ?: ""} have ${MIN_READINGS}+ days of local history — too few to rank. Run /data 3y.", "/data 3y")
        return build(p, rows, days, sector?.index)
    }

    private fun build(p: Panel, rows: List<Row>, days: List<Int>, sector: String?): String {
        val asOf = p.dates.last(); val scope = sector ?: "most traded NSE stocks"
        val stormy = rows.filter { it.pct >= 75 }; val calm = rows.filter { it.pct <= 25 }
        val medPct = VolLab.median(rows.map { it.pct })
        val span = VolLab.span(p.dates[days.first()], asOf)
        val tone = if (stormy.size * 100 >= rows.size * 40) "warn" else if (calm.size * 100 >= rows.size * 40) "blue" else ""
        val share = days.indices.mapNotNull { k ->
            val live = rows.filter { it.series[k] != null }
            if (live.size * 2 < rows.size) null else Triple(p.dates[days[k]], live.count { it.series[k]!! > it.hi } * 100.0 / live.size, live.count { it.series[k]!! < it.lo } * 100.0 / live.size)
        }
        val keep = TechFeed.thin(share.size, 260)
        val peak = share.maxByOrNull { it.second } ?: return Card.error("Too few of these stocks traded on the same days to chart a storm through time.")
        val plot = rows.sortedByDescending { it.traded }.take(PLOT)
        val ranked = rows.sortedByDescending { it.pct }
        fun line(r: Row, t: String) = Card.TableRow(listOf(r.sym, "${f1(r.now!!)}%", "${f1(r.usual)}%", VolLab.ord(Math.round(r.pct).toInt())), listOf("", t, "", t), action = "/volcone ${r.sym}")
        val table = ranked.take(8).map { line(it, if (it.pct >= 75) "warn" else "") } + ranked.takeLast(minOf(4, ranked.size - 8).coerceAtLeast(0)).map { line(it, if (it.pct <= 25) "blue" else "") }
        val top = ranked.first(); val low = ranked.last()
        val summary = "${stormy.size} of ${rows.size} $scope have 20-day volatility in the top quarter of their own $span and ${calm.size} in their bottom quarter, at the close of ${TechFeed.day(asOf)}; " +
            "the middle stock sits at its ${VolLab.ord(Math.round(medPct).toInt())} percentile. Most out of line: ${top.sym} (${f1(top.now!!)}% a year, ${VolLab.ord(Math.round(top.pct).toInt())} percentile, usual ${f1(top.usual)}%)."
        val card = Card("${sector ?: "Market"} · volatility vs own history · ${rows.size} stocks", if (tone == "warn") "saffron" else "blue")
            .headline("${stormy.size} of ${rows.size} stocks are stormier than usual",
                "20-day volatility in the top quarter of their own $span · ${calm.size} in their calm quarter · middle stock at its ${VolLab.ord(Math.round(medPct).toInt())} percentile", tone)
            .viz("scatter", 300, mapOf("xLabel" to "20-day volatility now (% a year)", "yLabel" to "Percentile vs own history", "xShort" to "Volatility", "yShort" to "Percentile",
                "xUnit" to "%", "yUnit" to "", "legend" to listOf(listOf("Stormy", "saffron"), listOf("Usual", "muted"), listOf("Calm", "blue")),
                "refs" to listOf(mapOf("axis" to "y", "value" to 75, "label" to "75th pct"), mapOf("axis" to "y", "value" to 25, "label" to "25th pct")),
                "points" to plot.map { r -> mapOf("label" to r.sym, "x" to r2(r.now!!), "y" to VolLab.r1(r.pct), "color" to (if (r.pct >= 75) "saffron" else if (r.pct <= 25) "blue" else "muted"),
                    "note" to "Usual ${f1(r.usual)}% · stormy above ${f1(r.hi)}%") }),
                "Each dot is a stock: across, how much it swings now (annualised % of the last 20 sessions); up, how that ranks in its own $span (100 = its wildest). " +
                    (if (rows.size > plot.size) "The ${plot.size} most traded of ${rows.size} are drawn; the table ranks all. " else "") + "Tap a dot.")
            .viz("multiline", 230, mapOf("t" to keep.map { share[it].first.toString() }, "yLabel" to "Share of stocks (%)", "xLabel" to "Date",
                "series" to listOf(mapOf("name" to "Stormy for itself", "color" to "saffron", "v" to keep.map { VolLab.r1(share[it].second) }),
                    mapOf("name" to "Calm for itself", "color" to "blue", "v" to keep.map { VolLab.r1(share[it].third) }))),
                "Each day, the share of these stocks whose 20-day volatility was in their own top quarter (saffron) or bottom quarter (blue). Peak storm: ${f1(peak.second)}% on ${TechFeed.day(peak.first)}. Drag to read a day.")
            .table("Most out of line with their own past", listOf("Stock", "Now", "Usual", "Pctl"), table)
            .note("Volatility is the size of daily moves, not their direction. A stock can be stormy for itself and still calmer than a naturally wild one: compare the across and up positions.")
            .sources(LOCAL_SOURCE)
            .pills("/volcone ${top.sym}", "/volregime ${top.sym}", "/voldays", if (sector == null) "/volrank IT" else "/volrank", "/regime")
            .put("stocks", rows.size).put("stormy", stormy.size).put("calm", calm.size).put("as_of", asOf.toString())
        return card.json("$summary Calmest for itself: ${low.sym} (${VolLab.ord(Math.round(low.pct).toInt())} percentile). Source: $LOCAL_SOURCE.")
    }
}

/** /voldays — India VIX regimes over three years, the Nifty through them, and how well VIX foretold the Nifty's real swings. */
internal object VolLabDays : Feature {
    override val id = "voldays"
    override val usage = "/voldays"
    override val help = "India VIX calm and stormy spells over 3 years, the Nifty through them, and VIX vs the swings that followed"
    override val group = Group.DERIVATIVES
    override val needsWeb = false
    override val requires = "market"
    override val method = "NSE's daily closes of India VIX and the Nifty 50 from your local market history. Calm = VIX below its own 25th percentile over the period, stormy = above its 75th; " +
        "on the chart a finished change of regime shorter than 5 sessions is folded into the spell before it, the table counts every day by its own close. " +
        "VIX ÷ √252 is the one-standard-deviation daily Nifty move the options market priced; it is set against the standard deviation of the Nifty's next 21 daily returns. Days are grouped into ten equal bands by VIX."
    override val triggers = listOf(Regex("""(?i)\bvix (regimes?|history|spells?)\b"""))
    override val visuals = listOf(
        Visual("regimeband", "Nifty through India VIX regimes", Family.QUANT_RISK, "See when India VIX ran calm or stormy over three years and what the Nifty did meanwhile",
            "Whether the market is in a calm or stormy VIX spell and for how long", "", listOf("india vix history", "vix regime", "fear index", "calm market", "stormy market")),
        Visual("curve", "What VIX priced vs what the Nifty did", Family.DERIVATIVES, "Check whether India VIX over- or under-stated the Nifty's real daily swings in the month after",
            "How much to trust the VIX-implied daily move", "", listOf("implied vs realised", "vix accuracy", "volatility premium")),
        Visual("block:table", "VIX regimes: Nifty's day and next month", Family.QUANT_RISK, "Read the Nifty's typical day and its next month in each VIX regime",
            "What a VIX regime has meant for the Nifty", "", listOf("vix table", "nifty after vix")),
    )
    private const val NEED = 250
    private const val AHEAD = 21
    private const val BANDS = 10

    override suspend fun run(arg: String, f: Fetch): String {
        val h = f.indexHistory(listOf("India VIX", "Nifty 50"))
        val nifty = h["Nifty 50"].orEmpty().filter { it.close > 0 }.associate { it.date to it.close }
        val vix = h["India VIX"].orEmpty().filter { it.close > 0 && it.date in nifty }.sortedBy { it.date }
        if (vix.size < NEED) return Card.error("India VIX history isn't on the phone yet (${vix.size} sessions; this view needs $NEED). Run /data 3y or Sync all data.", "/data 3y")
        return build(vix.map { it.date }, vix.map { it.close }, vix.map { nifty[it.date]!! })
    }

    fun build(dates: List<java.time.LocalDate>, vix: List<Double>, nifty: List<Double>): String {
        val n = vix.size
        val sorted = vix.sorted(); val lo = VolLab.pctl(sorted, 0.25); val hi = VolLab.pctl(sorted, 0.75)
        val state = vix.map { VolLab.regime(it, lo, hi) }
        val runs = VolLab.runs(state); val now = runs.last(); val v = vix.last()
        val ret = (1 until n).map { nifty[it] / nifty[it - 1] - 1 }
        fun move(i: Int) = ret[i - 1] * 100
        val ahead = (0 until n - AHEAD).map { i -> Quant.stdev(ret.subList(i, i + AHEAD)) * 100 }
        val implied = vix.map { it / sqrt(VolLab.YEAR) }
        val over = ahead.indices.count { implied[it] > ahead[it] } * 100.0 / ahead.size
        val byVix = ahead.indices.sortedBy { vix[it] }
        val bands = (0 until BANDS).map { b -> byVix.subList(b * byVix.size / BANDS, (b + 1) * byVix.size / BANDS) }.filter { it.isNotEmpty() }
        fun mid(ix: List<Int>, of: (Int) -> Double) = VolLab.median(ix.map(of))
        val keep = TechFeed.thin(n, 300)
        val span = VolLab.span(dates.first(), dates.last())
        val rows = VolLab.REGIMES.indices.map { k ->
            val days = state.indices.filter { state[it] == k }
            val next = days.filter { it + AHEAD < n }.map { (nifty[it + AHEAD] / nifty[it] - 1) * 100 }
            val name = VolLab.REGIMES[k] + when (k) { 0 -> " · VIX < ${f1(lo)}"; 2 -> " · VIX > ${f1(hi)}"; else -> "" }
            val med = if (next.isEmpty()) null else VolLab.median(next)
            Card.TableRow(listOf(name, "${days.size}", "±${f2(days.filter { it > 0 }.map { abs(move(it)) }.average())}%", med?.let { N.pct(it, 1) } ?: "—"),
                listOf(VolLab.TONES[k], "", "", med?.let(N::tone) ?: ""), highlight = k == now.k)
        }
        val stormSpells = runs.count { it.k == 2 }
        val summary = "India VIX closed at ${f1(v)} on ${TechFeed.day(dates.last())}: ${VolLab.REGIMES[now.k].lowercase()} against its own $span (calm below ${f1(lo)}, stormy above ${f1(hi)}), " +
            "session ${now.days} of a spell that began ${TechFeed.day(dates[now.from])}. It implies about ±${f2(implied.last())}% on a Nifty day; over $span the VIX-implied move was larger than the Nifty's next-month swings on ${Math.round(over)}% of days."
        return Card("India VIX · regimes · $span", if (now.k == 2) "saffron" else "blue")
            .headline("VIX ${f1(v)} · ${VolLab.REGIMES[now.k]}, session ${now.days}",
                "Calm below ${f1(lo)}, stormy above ${f1(hi)} (its own $span) · implies ±${f2(implied.last())}% a Nifty day · spell began ${TechFeed.day(dates[now.from])}", VolLab.TONES[now.k])
            .viz("regimeband", 300, mapOf("t" to keep.map { dates[it].toString() }, "v" to keep.map { r2(nifty[it]) }, "name" to "Nifty 50", "unit" to "", "yLabel" to "Nifty 50", "xLabel" to "Date",
                "regimes" to VolLab.LEGEND, "bands" to runs.map { mapOf("from" to dates[it.from].toString(), "to" to dates[it.to].toString(), "k" to it.k) },
                "driver" to mapOf("name" to "India VIX", "v" to keep.map { r2(vix[it]) }, "unit" to "", "lo" to r2(lo), "hi" to r2(hi))),
                "Top: the Nifty 50 close, shaded blue in calm VIX spells and saffron in stormy ones ($stormSpells stormy spells in $span). Bottom: India VIX with its calm (${f1(lo)}) and storm (${f1(hi)}) lines. Drag to read a day.")
            .viz("curve", 220, mapOf("xLabel" to "India VIX at the close", "yLabel" to "Daily Nifty move, 1 sd (%)", "yFmt" to "pct",
                "series" to listOf(mapOf("name" to "VIX priced", "color" to "saffron", "points" to bands.map { b -> listOf(r2(mid(b) { vix[it] }), r2(mid(b) { implied[it] })) }),
                    mapOf("name" to "Nifty then moved", "color" to "blue", "points" to bands.map { b -> listOf(r2(mid(b) { vix[it] }), r2(mid(b) { ahead[it] })) })),
                "markers" to listOf(mapOf("x" to r2(v), "label" to "Now", "color" to "text"))),
                "Days grouped into $BANDS bands by VIX (across: each band's median VIX). Saffron: the daily move VIX priced (VIX ÷ √252). Blue: the standard deviation of the Nifty's next $AHEAD daily returns. Gap between them = how much VIX over-priced the swings. Tap a band.")
            .table("VIX regimes · Nifty that day and the next month", listOf("Regime", "Days", "Nifty day", "Next ${AHEAD}d"), rows)
            .note("\"Nifty day\" is the average size of the Nifty's move on those days, up or down; \"Next ${AHEAD}d\" is the median Nifty change over the following $AHEAD sessions. VIX is about the size of moves, not their direction; past spells do not say how the next one ends.")
            .sources(LOCAL_SOURCE)
            .pills("/vix", "/volregime NIFTY", "/volcone NIFTY", "/volrank", "/optionchain NIFTY")
            .put("vix", r2(v)).put("regime", VolLab.REGIMES[now.k]).put("as_of", dates.last().toString())
            .json("$summary Source: $LOCAL_SOURCE.")
    }
}

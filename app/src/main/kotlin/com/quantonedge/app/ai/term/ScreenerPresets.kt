package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Panel
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max

/**
 * 35 live institutional Quant Factor, Momentum, Technical, Quality & Index-Tier Screeners running
 * in milliseconds across the phone's 3-year NSE market panel (+ official Nifty Indices constituent CSVs).
 */
object ScreenerPresets {
    private val DAY_FMT = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
    private fun f1(v: Double) = if (v.isFinite()) String.format(Locale.US, "%.1f", v) else "–"
    private fun f2(v: Double) = if (v.isFinite()) String.format(Locale.US, "%.2f", v) else "–"
    private fun pct(v: Double) = if (v.isFinite()) N.pct(v) else "–"
    private fun rupees(v: Double) = if (v.isFinite()) "₹${N.num(v)}" else "–"
    private fun r1(v: Double) = Math.round(v * 10) / 10.0

    /**
     * Per-stock precomputed metrics snapshot for ultra-fast screening across all liquid NSE equities.
     * A measure the stock's history cannot support is NaN: it prints as "–" and fails every rule that tests it.
     */
    private class Snap(
        val sym: String,
        val last: Double,
        val r1d: Double, val r5d: Double, val r1m: Double, val r3m: Double, val r6m: Double, val r1y: Double, val r12_1: Double,
        val sma20: Double, val sma50: Double, val sma150: Double, val sma200: Double,
        val prevSma50: Double, val prevSma200: Double,
        val rsi14: Double, val rsi2: Double,
        val volAnn: Double, val volShort: Double, val maxDd1y: Double,
        val hi52: Double, val lo52: Double,
        val hi20: Double, val hi55: Double,
        val volRatio: Double, val turnoverCr: Double,
        val sharpe: Double, val calmar: Double, val rSquared: Double, val trendUp: Boolean, val posMonthsPct: Double,
        val rsAlpha: Double, val range7Ratio: Double,
    ) {
        val distHi52 get() = (last / hi52 - 1.0) * 100.0
        val distLo52 get() = (last / lo52 - 1.0) * 100.0
        val crossPct get() = (sma50 / sma200 - 1.0) * 100.0
    }

    /** The stocks measured, and those left out because their closes break in the year (see [jumped]). */
    private class Scan(val snaps: List<Snap>, val skipped: List<String>)

    /**
     * The stored closes are not adjusted for splits and bonuses, so such a day reads as a fall of 30% or more (or a doubling).
     * NSE's price bands make a real one-day move that large next to impossible, so a stock with one in the year is left out rather than mis-measured.
     */
    private fun jumped(p: Panel, s: Int, d: Int) = (max(1, d - 250)..d).any { i -> val r = p.ret[s][i]; !r.isNaN() && (r <= -0.3f || r >= 1f) }

    private fun skippedNote(scan: Scan) = if (scan.skipped.isEmpty()) "" else
        " Left out ${scan.skipped.size} stock${if (scan.skipped.size == 1) "" else "s"} whose stored close falls 30% or more (or doubles) in one session this year, the mark of a split or bonus the history does not adjust for: " +
            scan.skipped.take(6).joinToString(", ") + (if (scan.skipped.size > 6) " and ${scan.skipped.size - 6} more" else "") + "."

    private fun computeSnaps(p: Panel, allowSymbols: Set<String>? = null): Scan {
        val d = p.days - 1
        if (d < 60) return Scan(emptyList(), emptyList())
        val (broken, clean) = Market.liquid(p, d).partition { jumped(p, it, d) }
        fun allowed(s: Int) = allowSymbols == null || p.symbols[s] in allowSymbols
        fun change(a: FloatArray, from: Int, to: Int): Double {
            if (from < 0) return Double.NaN
            val then = a[from].toDouble(); val now = a[to].toDouble()
            return if (then > 0 && !now.isNaN()) (now / then - 1.0) * 100.0 else Double.NaN
        }
        // the median liquid stock's 1-year return: the yardstick for relative strength
        val mkt1y = ScreenMap.median(clean.map { change(p.adj[it], d - 250, d) }) ?: Double.NaN
        val liquid = clean.filter(::allowed)

        val out = ArrayList<Snap>(liquid.size)
        for (s in liquid) {
            val sym = p.symbols[s]
            val adj = p.adj[s]; val ret = p.ret[s]; val vol = p.volume[s]
            val last = adj[d].toDouble()
            if (last.isNaN() || last <= 5.0) continue

            fun sma(end: Int, len: Int): Double {
                val st = end - len + 1
                if (st < 0) return Double.NaN
                var sum = 0.0; var cnt = 0
                for (i in st..end) { val v = adj[i]; if (!v.isNaN()) { sum += v; cnt++ } }
                return if (cnt >= len * 0.9) sum / cnt else Double.NaN
            }
            fun rsi(len: Int): Double {
                val st = d - len + 1
                if (st < 1) return Double.NaN
                var g = 0.0; var l = 0.0
                for (i in st..d) {
                    val r = ret[i].toDouble(); if (r.isNaN()) return Double.NaN
                    if (r >= 0) g += r else l -= r
                }
                return if (l <= 1e-9) 100.0 else 100.0 - 100.0 / (1.0 + g / l)
            }
            fun priorHigh(len: Int) = (max(0, d - len) until d).mapNotNull { i -> adj[i].takeIf { !it.isNaN() }?.toDouble() }.takeIf { it.size >= len * 0.9 }?.max() ?: Double.NaN

            val s50 = sma(d, 50)
            if (s50.isNaN()) continue
            val win250 = (max(0, d - 250)..d).mapNotNull { i -> adj[i].takeIf { !it.isNaN() }?.toDouble() }
            if (win250.size < 60) continue

            val r1y = change(adj, d - 250, d)
            var pk = 0.0; var ddMin = 0.0
            for (v in win250) { if (v > pk) pk = v; val dd = (v / pk - 1.0) * 100.0; if (dd < ddMin) ddMin = dd }

            val rets250 = (max(1, d - 250)..d).mapNotNull { i -> ret[i].takeIf { !it.isNaN() }?.toDouble() }
            val volAnn = if (rets250.size >= 60) Quant.volatility(rets250) else Double.NaN
            val volShort = if (rets250.size >= 20) Quant.volatility(rets250.takeLast(20)) else Double.NaN
            val sharpe = if (volAnn > 0) (r1y - 6.5) / volAnn else Double.NaN
            val calmar = if (ddMin < 0) r1y / abs(ddMin) else Double.NaN

            // Straight-line fit of log price over the last 120 sessions: R² says how smooth the trend is, the sign of the fit which way it runs
            val seg = win250.takeLast(120)
            val fit = if (seg.size == 120) Quant.correlation(seg.indices.map { it.toDouble() }, seg.map { kotlin.math.ln(it) }) else Double.NaN

            // Share of the year's 21-session blocks that ended higher than they began
            val blocks = (0 until win250.size - 21 step 21).map { i -> win250[i + 21] > win250[i] }
            val posMonths = if (blocks.size >= 6) blocks.count { it } * 100.0 / blocks.size else Double.NaN

            val vols20 = (max(0, d - 20) until d).mapNotNull { i -> vol[i].takeIf { !it.isNaN() && it > 0 }?.toDouble() }
            val volRatio = if (vols20.size >= 15) vol[d].toDouble() / vols20.average() else Double.NaN

            val moves7 = (max(1, d - 6)..d).map { i -> abs(ret[i].toDouble()) }
            val range7Ratio = if (moves7.size == 7 && moves7.none { it.isNaN() } && moves7.average() > 0) moves7.last() / moves7.average() else Double.NaN

            out += Snap(
                sym, last, ret[d].toDouble() * 100.0, change(adj, d - 5, d), change(adj, d - 21, d), change(adj, d - 63, d), change(adj, d - 126, d), r1y, change(adj, d - 250, d - 21),
                sma(d, 20), s50, sma(d, 150), sma(d, 200), sma(d - 5, 50), sma(d - 5, 200),
                rsi(14), rsi(2), volAnn, volShort, ddMin, win250.max(), win250.min(), priorHigh(20), priorHigh(55),
                volRatio, p.value[s][d].toDouble() / 1e7, sharpe, calmar, fit * fit * 100.0, fit > 0, posMonths, r1y - mkt1y, range7Ratio,
            )
        }
        return Scan(out, broken.filter(::allowed).map { p.symbols[it] }.sorted())
    }

    /** The one number a screen's rule turns on, for the market map: its axis title, unit, the rule's cut-off and what to call it. */
    private class Measure(val label: String, val unit: String, val digits: Int, val cut: Double, val cutLabel: String, val of: (Snap) -> Double)
    private fun pctMeasure(label: String, cut: Double, cutLabel: String, of: (Snap) -> Double) = Measure(label, "%", 0, cut, cutLabel, of)

    private fun screen(
        id: String,
        title: String,
        help: String,
        badge: String,
        badgeTone: String = "blue",
        filter: (Snap) -> Boolean,
        rank: (Snap) -> Double,
        metric: (Snap) -> String,
        detail: (Snap) -> String,
        measure: Measure,
    ): Feature = object : Feature {
        override val id = id; override val usage = "/$id"; override val help = help; override val group = Group.MARKET
        override val needsWeb = false; override val requires = "market"
        override val method = "Worked out on the phone from your downloaded NSE history (daily closes, volume, traded value) for every liquid stock. " +
            "Rule: $help. A measure that a stock's history is too short for is left blank, and the stock cannot pass on it."
        override val visuals = listOf(
            Visual("screenmap", "$badge · where matches sit in the market", ArtifactCatalog.Family.SCREENER,
                whenToUse = "See how selective the $badge screen is today: every liquid NSE stock counted, the matches filled in", decision = "How rare a pass is and how close the rest are",
                keywords = listOf("screener", "stock screen", badge.lowercase(), id)),
            Visual("quadrant", "$badge · 3-month vs 1-year return", ArtifactCatalog.Family.SCREENER,
                whenToUse = "Check whether the stocks that passed are rising on both horizons, fading, or only now recovering", decision = "Which matches are strong on both horizons", keywords = listOf("trend map", "momentum check", badge.lowercase())),
            Visual("block:table", "$badge · ranked matches", ArtifactCatalog.Family.SCREENER,
                whenToUse = "Read the top-ranked matches with last price, the screen's own signal and the 1-year return", decision = "Which match to open first", keywords = listOf("screen results", "ranked stocks", badge.lowercase())),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val p = f.market(300) ?: return Card.error("This screener runs on your local NSE market history. Run /data 3y or Sync all data to install it.", "/data 3y")
            val scan = computeSnaps(p)
            val snaps = scan.snaps
            val asOf = p.dates.last().format(DAY_FMT)
            if (snaps.isEmpty()) return Card.error("Your local NSE history is too short to run $title as of $asOf. Run /data 3y to extend it.", "/data 3y")
            val all = snaps.filter { filter(it) && rank(it).isFinite() }.sortedByDescending(rank)
            val hits = all.take(12)
            val bins = ScreenMap.bins(snaps.map(measure.of), all.map(measure.of), anchor = measure.cut)
            val map = mapOf(
                "xLabel" to measure.label, "yLabel" to "Stocks", "unit" to measure.unit, "digits" to measure.digits, "restLabel" to "Liquid NSE stocks", "pickLabel" to "Passed", "bins" to bins,
                "markers" to listOf(ScreenMap.marker(measure.cut, measure.cutLabel)),
            )
            val tint = if (badgeTone == "up") "green" else if (badgeTone == "down") "red" else "blue"
            if (hits.isEmpty()) {
                val c = Card("$title · $asOf", tint).headline("No stocks pass today", "Scanned ${snaps.size} liquid NSE equities · $help")
                if (bins.isNotEmpty()) c.viz("screenmap", 200, map, "All ${snaps.size} liquid stocks counted by ${measure.label.lowercase()}. None meets every condition of this screen as of $asOf.")
                return c.note("On-device factor screen from NSE bhavcopy history. Educational filter only — not advice." + skippedNote(scan))
                    .sources("NSE History").pills("/tape", "/delivery", "/artifacts screeners")
                    .json("$title ($asOf): none of the ${snaps.size} liquid NSE stocks scanned meets the rule ($help).")
            }
            val mine = f.holdings.map { it.name.uppercase() }.toSet()
            val top = hits.first()
            val medRet = ScreenMap.median(hits.map { it.r1y }) ?: Double.NaN
            val medVol = ScreenMap.median(hits.map { it.volAnn }) ?: Double.NaN
            val qPts = hits.filter { it.r3m.isFinite() && it.r1y.isFinite() }.map { s ->
                mapOf(
                    "label" to s.sym, "x" to r1(s.r3m), "y" to r1(s.r1y),
                    "color" to if (s.sym in mine) "saffron" else if (s.r1y >= 0 && s.r3m >= 0) "green" else if (s.r1y < 0 && s.r3m < 0) "red" else "blue",
                    "note" to detail(s),
                ) + if (s.turnoverCr.isFinite()) mapOf("size" to s.turnoverCr) else emptyMap()
            }
            // when the screen's own signal IS the 1Y return, the last column shows 3M instead of the same number twice
            val dup = hits.all { metric(it) == pct(it.r1y) }
            val c = Card("$title · $asOf", tint)
                .headline("${all.size} qualifying stock${if (all.size == 1) "" else "s"}", "Scanned ${snaps.size} liquid NSE equities · Top: ${top.sym} (${metric(top)})")
                .verdict(
                    title = "$title Signal",
                    badge = "${all.size} hit${if (all.size == 1) "" else "s"}",
                    tone = badgeTone,
                    summary = "Led by ${hits.take(3).joinToString(", ") { it.sym }} · Median 1Y ${pct(medRet)} at ${f1(medVol)}% volatility.",
                    items = listOfNotNull(
                        Card.VerdictItem("Top Ranked", "${top.sym} (${metric(top)})", "up"),
                        Card.VerdictItem("Median 1Y", pct(medRet), N.tone(medRet)),
                        Card.VerdictItem("Median Vol", "${f1(medVol)}%", "blue"),
                        if (mine.isEmpty()) null else Card.VerdictItem("In Portfolio", "${hits.count { it.sym in mine }} matched", "warn"),
                    )
                )
            if (bins.isNotEmpty()) c.viz("screenmap", 200, map,
                "All ${snaps.size} liquid stocks counted by ${measure.label.lowercase()}; the filled part of each bar is the ${all.size} that pass every condition of the screen.")
            if (qPts.isNotEmpty()) c.viz("quadrant", 215, mapOf(
                "xLabel" to "3-month return (%)", "yLabel" to "1-year return (%)", "xUnit" to "%", "yUnit" to "%", "xMid" to 0, "yMid" to 0,
                "quads" to listOf("FADING", "RISING", "FALLING", "RECOVERING"),
                "points" to qPts,
            ), "The top ${qPts.size} matches by 3-month and 1-year return; the dashed lines are zero. Bubble size = the day's turnover. Tap any stock.")
            c.table("Top Ranked Matches (Tap any stock)", listOf("Stock", "LTP", "Signal", if (dup) "3M" else "1Y"), hits.map { s ->
                val sigTone = if (badgeTone in setOf("up", "down", "warn")) badgeTone else N.tone(s.r1m)
                val shown = if (dup) s.r3m else s.r1y
                Card.TableRow(
                    cells = listOf(s.sym, rupees(s.last), metric(s), pct(shown)),
                    tones = listOf(if (s.sym in mine) "warn" else "", "", sigTone, N.tone(shown)),
                    action = "/ta ${s.sym}",
                    highlight = s.sym in mine,
                )
            })
            return c.note("On-device factor screen from NSE bhavcopy history. Educational filter only — not advice." + skippedNote(scan))
                .sources("NSE History").pills("/tape", "/delivery", "/artifacts screeners")
                .json("$title ($asOf) matched ${all.size} of ${snaps.size} liquid NSE stocks. Leaders: " + hits.take(5).joinToString(", ") { "${it.sym} (${metric(it)})" } + ".")
        }
    }

    private fun indexMomScreen(id: String, slug: String, indexTitle: String, help: String): Feature = object : Feature {
        override val id = id; override val usage = "/$id"; override val help = help; override val group = Group.MARKET
        override val requires = "market"
        override val method = "The official $indexTitle constituent list from NSE Indices, matched to your downloaded NSE history. Members with six months of liquid history are ranked by 6-month return; " +
            "volatility is the annualised standard deviation of a year of daily returns. The medians are over those members."
        override val visuals = listOf(
            Visual("screenmap", "$indexTitle · where the leaders sit in the index", ArtifactCatalog.Family.SCREENER,
                whenToUse = "See the spread of 6-month returns across $indexTitle members and how far ahead the leaders are", decision = "How far ahead of the index's middle the leaders are",
                keywords = listOf("momentum", "index leaders", indexTitle.lowercase(), "6 month return")),
            Visual("quadrant", "$indexTitle leaders · volatility vs 6-month return", ArtifactCatalog.Family.SCREENER,
                whenToUse = "Compare the index's 6-month leaders by how bumpy the ride was against the median member", decision = "Which leaders rose without outsized volatility", keywords = listOf("volatility vs return", "index leaders", indexTitle.lowercase())),
            Visual("block:table", "$indexTitle · 6-month leaders ranked", ArtifactCatalog.Family.SCREENER,
                whenToUse = "Read the top members of the index by 6-month return with price and volatility", decision = "Which index leader to open first", keywords = listOf("index leaders list", "6 month leaders", indexTitle.lowercase())),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val p = f.market(300) ?: return Card.error("Needs local NSE market history (/data 3y).", "/data 3y")
            val members = ExchangeFeeds.parseIndexConstituents(runCatching { f.get(ExchangeFeeds.niftyIndexUrl(slug)) }.getOrDefault(""))
            val allow = members.map { it.symbol }.toSet().takeIf { it.isNotEmpty() }
                ?: return Card.error("Could not load official $indexTitle constituents from Nifty Indices.")
            val scan = computeSnaps(p, allow)
            val found = scan.snaps.filter { it.r6m.isFinite() }.sortedByDescending { it.r6m }
            if (found.isEmpty()) return Card.error("None of the ${allow.size} $indexTitle constituents has six months of liquid history in your local NSE data. Run /data 3y to refresh it.", "/data 3y")
            val snaps = found.take(12)
            val mine = f.holdings.map { it.name.uppercase() }.toSet()
            val medRet = ScreenMap.median(found.map { it.r6m })
            val medVol = ScreenMap.median(found.map { it.volAnn })
            val asOf = p.dates.last().format(DAY_FMT)
            val c = Card("$indexTitle · Momentum Leaders", "green")
                .headline("Top ${snaps.size} of ${found.size} in $indexTitle",
                    "Ranked by 6-month return as of $asOf · ${found.size} of the ${allow.size} official constituents could be measured from your history" + (medRet?.let { " · median ${pct(it)}" } ?: ""))
                .verdict(
                    title = "$indexTitle Leadership",
                    badge = "Top ${snaps.size}",
                    tone = "up",
                    summary = "Led by ${snaps.take(3).joinToString(", ") { "${it.sym} (${pct(it.r6m)})" }}.",
                )
            val bins = ScreenMap.bins(found.map { it.r6m }, snaps.map { it.r6m })
            if (bins.isNotEmpty()) c.viz("screenmap", 200, mapOf(
                "xLabel" to "6-month return (%)", "yLabel" to "Stocks", "unit" to "%", "restLabel" to "Index members", "pickLabel" to "Top ${snaps.size}", "bins" to bins,
                "markers" to listOfNotNull(medRet?.let { ScreenMap.marker(it, "Median ${pct(it)}") }),
            ), "The ${found.size} $indexTitle members in your history counted by 6-month return; the filled part is the top ${snaps.size}.")
            val qPts = snaps.filter { it.volAnn.isFinite() }.map { s ->
                mapOf("label" to s.sym, "x" to r1(s.volAnn), "y" to r1(s.r6m),
                    "color" to if (s.sym in mine) "saffron" else if (s.r6m > 0) "green" else "red",
                    "note" to "1Y ${pct(s.r1y)} · ${pct(s.distHi52)} from 52W high")
            }
            if (qPts.isNotEmpty() && medVol != null) c.viz("quadrant", 210, mapOf(
                "xLabel" to "Volatility (%)", "yLabel" to "6-month return (%)", "xUnit" to "%", "yUnit" to "%", "xMid" to r1(medVol), "yMid" to 0,
                "quads" to listOf("CALMER · UP", "BUMPIER · UP", "CALMER · DOWN", "BUMPIER · DOWN"),
                "points" to qPts,
            ), "The top ${qPts.size} by 6-month return. Left of the dashed line = calmer than the median member (${f1(medVol)}% volatility); the horizontal line is zero.")
            c.table("$indexTitle Leaders (Tap stock)", listOf("Stock", "LTP", "6M", "Vol"), snaps.map { s ->
                Card.TableRow(
                    cells = listOf(s.sym, rupees(s.last), pct(s.r6m), "${f1(s.volAnn)}%"),
                    tones = listOf(if (s.sym in mine) "warn" else "", "", N.tone(s.r6m), ""),
                    action = "/ta ${s.sym}",
                    highlight = s.sym in mine,
                )
            })
            if (scan.skipped.isNotEmpty()) c.note(skippedNote(scan).trim())
            return c.sources("Nifty Indices", "NSE History").pills("/indexlist $slug", "/niftyrot", "/minervini")
                .json("$indexTitle 6M momentum leaders as of $asOf (${found.size} of ${allow.size} constituents in local history" + (medRet?.let { ", median ${pct(it)}" } ?: "") + "): " +
                    snaps.take(5).joinToString(", ") { "${it.sym} (${pct(it.r6m)})" } + ".")
        }
    }

    val ALL: List<Feature> = listOf(
        // 1. /minervini — Stage-2 Trend Template
        screen("minervini", "Minervini Stage-2 Trend", "Minervini Stage-2 uptrend template (Price > 50 > 150 > 200 DMA near 52W highs)",
            "Stage-2 Trend", "up",
            { it.last > it.sma50 && it.sma50 > it.sma150 && it.sma150 > it.sma200 && it.distHi52 >= -22.0 && it.distLo52 >= 25.0 },
            { it.rsAlpha }, { pct(it.r1y) }, { "${rupees(it.last)} · ${pct(it.distHi52)} from 52W high · RS ${pct(it.rsAlpha)}" },
            pctMeasure("Distance from 52-week high (%)", -22.0, "Rule: within 22%") { it.distHi52 }),

        // 2. /golden — Golden Cross (50-DMA crossing above 200-DMA)
        screen("golden", "Golden Cross Scanner", "Liquid NSE stocks with fresh 50-DMA crossing above 200-DMA",
            "Golden Cross", "up",
            { it.sma50 > it.sma200 && it.prevSma50 <= it.prevSma200 * 1.01 && it.last > it.sma50 },
            { it.r1m }, { pct(it.r1m) }, { "${rupees(it.last)} · 50D ${rupees(it.sma50)} > 200D ${rupees(it.sma200)}" },
            pctMeasure("50-DMA above or below 200-DMA (%)", 0.0, "Cross-over") { it.crossPct }),

        // 3. /deathcross — Death Cross Warning
        screen("deathcross", "Death Cross Alert", "Liquid NSE stocks where 50-DMA fell below 200-DMA (bearish trend shift)",
            "Death Cross", "down",
            { it.sma50 < it.sma200 && it.prevSma50 >= it.prevSma200 * 0.99 && it.last < it.sma50 },
            { -it.r1m }, { pct(it.r1m) }, { "${rupees(it.last)} · 50D ${rupees(it.sma50)} < 200D ${rupees(it.sma200)}" },
            pctMeasure("50-DMA above or below 200-DMA (%)", 0.0, "Cross-over") { it.crossPct }),

        // 4. /rsi2 — Connors RSI(2) Pullback Above 200-DMA
        screen("rsi2", "RSI(2) Uptrend Pullbacks", "Connors RSI(2) deeply oversold short-term pullbacks still above 200-DMA",
            "RSI(2) Dip", "up",
            { it.last > it.sma200 && it.rsi2 <= 18.0 },
            { 100.0 - it.rsi2 }, { "RSI2 ${f1(it.rsi2)}" }, { "${rupees(it.last)} · 5D ${pct(it.r5d)} · Above 200D ${rupees(it.sma200)}" },
            Measure("2-day RSI", "", 0, 18.0, "Rule: 18 or less") { it.rsi2 }),

        // 5. /oversold — RSI-14 Oversold
        screen("oversold", "Oversold Quality (RSI < 34)", "Liquid NSE equities with 14-day RSI below 34 (potential rebound radar)",
            "Oversold", "warn",
            { it.rsi14 <= 34.0 },
            { 100.0 - it.rsi14 }, { "RSI ${f1(it.rsi14)}" }, { "${rupees(it.last)} · 1M ${pct(it.r1m)} · 52W ${pct(it.distHi52)}" },
            Measure("14-day RSI", "", 0, 34.0, "Rule: 34 or less") { it.rsi14 }),

        // 6. /overbought — Extended Momentum (RSI > 72)
        screen("overbought", "Extended Leaders (RSI > 72)", "Liquid NSE stocks with strong momentum and RSI-14 above 72",
            "Extended", "warn",
            { it.rsi14 >= 72.0 },
            { it.rsi14 }, { "RSI ${f1(it.rsi14)}" }, { "${rupees(it.last)} · 1M ${pct(it.r1m)} · 3M ${pct(it.r3m)}" },
            Measure("14-day RSI", "", 0, 72.0, "Rule: 72 or more") { it.rsi14 }),

        // 7. /pocketpivot — Institutional Pocket Pivot Volume Breakouts
        screen("pocketpivot", "Pocket Pivot Breakouts", "Up-day breakouts with >1.8× average volume above 50-DMA",
            "Pocket Pivot", "up",
            { it.r1d >= 2.0 && it.volRatio >= 1.8 && it.last > it.sma50 },
            { it.volRatio * it.r1d }, { "${f1(it.volRatio)}× Vol" }, { "${rupees(it.last)} (${pct(it.r1d)}) · Turnover ₹${f1(it.turnoverCr)} Cr" },
            Measure("Volume vs its 20-day average (×)", "×", 1, 1.8, "Rule: 1.8× or more") { it.volRatio }),

        // 8. /vcp — Volatility Contraction Pattern
        screen("vcp", "Volatility Contraction (VCP)", "Uptrending stocks near highs with tightening 20-day volatility vs 1Y",
            "VCP Tight", "blue",
            { it.last > it.sma50 && it.sma50 > it.sma200 && it.distHi52 >= -15.0 && it.volShort < it.volAnn * 0.72 },
            { it.volAnn / it.volShort }, { "${f1(it.volShort)}% Vol" }, { "${rupees(it.last)} · Tightened from ${f1(it.volAnn)}% 1Y vol · ${pct(it.distHi52)} from high" },
            Measure("20-day ÷ 1-year volatility (×)", "×", 2, 0.72, "Rule: under 0.72×") { it.volShort / it.volAnn }),

        // 9. /turtle20 — 20-Day High Breakouts
        screen("turtle20", "20-Day Donchian Breakouts", "Liquid NSE stocks closing at fresh 20-day channel highs",
            "20D Breakout", "up",
            { it.last > it.hi20 && it.r1d > 0 },
            { it.volRatio }, { pct(it.r1d) }, { "${rupees(it.last)} · Broke ${rupees(it.hi20)} · ${f1(it.volRatio)}× avg vol" },
            pctMeasure("Close vs the prior 20-day high (%)", 0.0, "Prior 20-day high") { (it.last / it.hi20 - 1.0) * 100.0 }),

        // 10. /turtle55 — 55-Day Trend Breakouts
        screen("turtle55", "55-Day Major Breakouts", "Liquid NSE stocks breaking above 55-day Donchian channel highs",
            "55D Breakout", "up",
            { it.last > it.hi55 && it.r1d > 0 },
            { it.r3m }, { pct(it.r3m) }, { "${rupees(it.last)} · Cleared 55D high ${rupees(it.hi55)} · ${f1(it.volRatio)}× vol" },
            pctMeasure("Close vs the prior 55-day high (%)", 0.0, "Prior 55-day high") { (it.last / it.hi55 - 1.0) * 100.0 }),

        // 11. /newhighs — Within 3% of 52-Week High
        screen("newhighs", "Near 52-Week Highs", "Liquid NSE stocks trading within 3% of their 52-week highs",
            "Near 52W High", "up",
            { it.distHi52 >= -3.0 },
            { it.r6m }, { pct(it.distHi52) }, { "${rupees(it.last)} · 52W High ${rupees(it.hi52)} · 6M ${pct(it.r6m)}" },
            pctMeasure("Distance from 52-week high (%)", -3.0, "Rule: within 3%") { it.distHi52 }),

        // 12. /nearlows — Contrarian Near 52-Week Lows
        screen("nearlows", "Near 52-Week Lows", "Liquid NSE stocks trading within 6% of their 52-week lows",
            "Near 52W Low", "down",
            { it.distLo52 <= 6.0 },
            { -it.r1y }, { pct(it.r1y) }, { "${rupees(it.last)} · 52W Low ${rupees(it.lo52)} · Max DD ${pct(it.maxDd1y)}" },
            pctMeasure("Above the 52-week low (%)", 6.0, "Rule: within 6%") { it.distLo52 }),

        // 13. /turnaround — Basing Turnarounds Reclaiming 50-DMA
        screen("turnaround", "Basing Turnarounds", "Stocks down >25% from 52W highs now reclaiming their 50-DMA",
            "Turnaround", "blue",
            { it.distHi52 <= -25.0 && it.last > it.sma50 && it.r1m >= 5.0 },
            { it.r1m }, { pct(it.r1m) }, { "${rupees(it.last)} · Still ${pct(it.distHi52)} off peak · Above 50D ${rupees(it.sma50)}" },
            pctMeasure("Distance from 52-week high (%)", -25.0, "Rule: 25% or more below") { it.distHi52 }),

        // 14. /lowvol — Low-Volatility Defensive Compounders
        screen("lowvol", "Low-Volatility Factor", "Liquid NSE stocks with the lowest 1-year annualized volatility & positive trend",
            "Low Vol", "up",
            { it.r1y > 0 && it.volAnn <= 26.0 },
            { -it.volAnn }, { "${f1(it.volAnn)}% Vol" }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · Max DD ${pct(it.maxDd1y)}" },
            pctMeasure("1-year volatility (%)", 26.0, "Rule: 26% or less") { it.volAnn }),

        // 15. /highbeta — High-Volatility Tactical Movers
        screen("highbeta", "High-Volatility Movers", "Most volatile liquid NSE equities for tactical risk tracking",
            "High Vol", "warn",
            { it.volAnn >= 42.0 && it.turnoverCr >= 25.0 },
            { it.volAnn }, { "${f1(it.volAnn)}% Vol" }, { "${rupees(it.last)} · 3M ${pct(it.r3m)} · Turnover ₹${f1(it.turnoverCr)} Cr" },
            pctMeasure("1-year volatility (%)", 42.0, "Rule: 42% or more") { it.volAnn }),

        // 16. /sharpe1y — Top 1-Year Sharpe Ratio Leaders
        screen("sharpe1y", "Top Risk-Adjusted (Sharpe)", "Liquid NSE equities with the highest 1-year Sharpe ratio vs 6.5% risk-free rate",
            "High Sharpe", "up",
            { it.sharpe >= 0.8 },
            { it.sharpe }, { "Sharpe ${f2(it.sharpe)}" }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · Vol ${f1(it.volAnn)}%" },
            Measure("1-year Sharpe ratio", "", 1, 0.8, "Rule: 0.8 or more") { it.sharpe }),

        // 17. /calmar — Top Drawdown-Adjusted Calmar Compounders
        screen("calmar", "Top Calmar Compounders", "Highest 1-year return per unit of maximum drawdown",
            "High Calmar", "up",
            { it.calmar >= 1.2 && it.r1y > 10.0 },
            { it.calmar }, { "Calmar ${f2(it.calmar)}" }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · Max DD ${pct(it.maxDd1y)}" },
            Measure("1-year return ÷ deepest fall (Calmar)", "", 1, 1.2, "Rule: 1.2 or more") { it.calmar }),

        // 18. /mom121 — Academic 12-1 Month Momentum Factor
        screen("mom121", "12-1 Month Momentum Factor", "Classic Fama-French 12-1 month momentum leaders (skips last month reversal)",
            "12-1M Mom", "up",
            { it.r12_1 >= 20.0 && it.last > it.sma200 },
            { it.r12_1 }, { pct(it.r12_1) }, { "${rupees(it.last)} · 1M ${pct(it.r1m)} · Sharpe ${f2(it.sharpe)}" },
            pctMeasure("12-1 month return (%)", 20.0, "Rule: 20% or more") { it.r12_1 }),

        // 19. /mom6m — 6-Month Intermediate Momentum
        screen("mom6m", "6-Month Momentum Leaders", "Strongest liquid 6-month trend performers above 50-DMA",
            "6M Leader", "up",
            { it.r6m >= 15.0 && it.last > it.sma50 },
            { it.r6m }, { pct(it.r6m) }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · Vol ${f1(it.volAnn)}%" },
            pctMeasure("6-month return (%)", 15.0, "Rule: 15% or more") { it.r6m }),

        // 20. /mom3m — 3-Month Fast Rotation Leaders
        screen("mom3m", "3-Month Rotation Leaders", "Fastest-rising liquid NSE stocks over the past quarter",
            "3M Leader", "up",
            { it.r3m >= 12.0 && it.last > it.sma20 },
            { it.r3m }, { pct(it.r3m) }, { "${rupees(it.last)} · 1M ${pct(it.r1m)} · ${pct(it.distHi52)} from 52W high" },
            pctMeasure("3-month return (%)", 12.0, "Rule: 12% or more") { it.r3m }),

        // 21. /meanrev — 5-Day Pullback Mean-Reversion Above 200-DMA
        screen("meanrev", "5-Day Pullback Reversion", "Short-term 5-day dips (>4%) inside intact long-term uptrends (>200-DMA)",
            "Mean Reversion", "blue",
            { it.last > it.sma200 && it.r5d <= -4.0 },
            { -it.r5d }, { pct(it.r5d) }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · Above 200D ${rupees(it.sma200)}" },
            pctMeasure("5-day move (%)", -4.0, "Rule: down 4% or more") { it.r5d }),

        // 22. /consistent — Smooth Compounders (Highest % Positive Months)
        screen("consistent", "Consistent Monthly Compounders", "Stocks with the highest percentage of positive months over the last year",
            "Consistent", "up",
            { it.posMonthsPct >= 66.0 && it.r1y > 10.0 },
            { it.posMonthsPct * 10 + it.sharpe }, { "${f1(it.posMonthsPct)}% Mo" }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · R² ${f1(it.rSquared)}%" },
            pctMeasure("Rising 21-day blocks in a year (%)", 66.0, "Rule: 66% or more") { it.posMonthsPct }),

        // 23. /volbreak — Multi-Sigma Volume Expansion
        screen("volbreak", "Volume Expansion Spikes", "Stocks trading at >2.5× 20-day average volume on strong turnover",
            "Volume Spike", "up",
            { it.volRatio >= 2.5 && it.turnoverCr >= 20.0 },
            { it.volRatio }, { "${f1(it.volRatio)}× Vol" }, { "${rupees(it.last)} (${pct(it.r1d)}) · Turnover ₹${f1(it.turnoverCr)} Cr" },
            Measure("Volume vs its 20-day average (×)", "×", 1, 2.5, "Rule: 2.5× or more") { it.volRatio }),

        // 24. /quietacc — Quiet Accumulation (Tight Price + Rising Volume)
        screen("quietacc", "Quiet Accumulation", "Tight daily price action (<2% move) with elevated volume (>1.5× avg) above 50-DMA",
            "Accumulation", "blue",
            { abs(it.r1d) <= 2.0 && it.r1d >= 0 && it.volRatio >= 1.5 && it.last > it.sma50 },
            { it.volRatio }, { "${f1(it.volRatio)}× Vol" }, { "${rupees(it.last)} (${pct(it.r1d)}) · Calm tape with steady absorption" },
            Measure("Volume vs its 20-day average (×)", "×", 1, 1.5, "Rule: 1.5× or more") { it.volRatio }),

        // 25. /drawdownrec — Shallowest Drawdowns Near Peaks
        screen("drawdownrec", "Resilient Low-Drawdown Leaders", "Positive 1Y return stocks with shallowest maximum drawdowns (<15%)",
            "Resilient", "up",
            { it.r1y >= 8.0 && it.maxDd1y >= -15.0 },
            { it.maxDd1y + it.r1y * 0.2 }, { "DD ${pct(it.maxDd1y)}" }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · Vol ${f1(it.volAnn)}%" },
            pctMeasure("Deepest fall in the last year (%)", -15.0, "Rule: no deeper than 15%") { it.maxDd1y }),

        // 26. /laggards — Deepest 1-Year Underperformers
        screen("laggards", "1-Year Deepest Laggards", "Liquid NSE stocks with the steepest 1-year declines vs market",
            "Laggard", "down",
            { it.r1y <= -15.0 },
            { -it.r1y }, { pct(it.r1y) }, { "${rupees(it.last)} · Max DD ${pct(it.maxDd1y)} · RS ${pct(it.rsAlpha)}" },
            pctMeasure("1-year return (%)", -15.0, "Rule: down 15% or more") { it.r1y }),

        // 27–30. Official Nifty Index Tier Momentum Screens (niftyindices.com + NSE Panel)
        indexMomScreen("largecapmom", "nifty50", "Nifty 50", "Top 6-month momentum leaders inside the official Nifty 50 index"),
        indexMomScreen("midcapmom", "niftymidcap150", "Midcap 150", "Top 6-month momentum leaders inside the official Nifty Midcap 150 index"),
        indexMomScreen("smallcapmom", "niftysmallcap250", "Smallcap 250", "Top 6-month momentum leaders inside the official Nifty Smallcap 250 index"),
        indexMomScreen("divleaders", "niftydivopp50", "Dividend 50", "Top momentum & quality leaders inside Nifty Dividend Opportunities 50"),

        // 31. /niftyrot — Large-Cap vs Mid-Cap vs Small-Cap Rotation Ratio
        object : Feature {
            override val id = "niftyrot"; override val usage = "/niftyrot"; override val group = Group.MARKET
            override val help = "Large-cap (Nifty 50) vs Mid-cap vs Small-cap relative leadership rotation"
            override val needsWeb = false; override val requires = "market"
            override val method = "NSE's own daily closes of the Nifty 50, Nifty Midcap 150 and Nifty Smallcap 250 from the index history on the phone. " +
                "Each line is rebased to 100 one year back; the window returns count 21, 63, 126 and 250 sessions back from the latest close."
            override val visuals = listOf(
                Visual("multiline", "Large, mid and small caps rebased over a year", ArtifactCatalog.Family.INDICES,
                    whenToUse = "See which market-cap tier has led over the last year and when the leadership changed hands", decision = "Which cap tier is leading, and since when",
                    keywords = listOf("largecap vs midcap", "smallcap", "rotation", "cap tiers", "midcap rally")),
                Visual("groupbars", "Cap-tier returns over 1, 3, 6 and 12 months", ArtifactCatalog.Family.INDICES,
                    whenToUse = "Compare large, mid and small-cap index returns window by window to see if a lead is new or old", decision = "Is the current leadership recent or fading",
                    keywords = listOf("midcap returns", "smallcap returns", "nifty 50 returns")),
            )
            override suspend fun run(arg: String, f: Fetch): String {
                val tiers = listOf(Triple("Nifty 50", "Large caps", "blue"), Triple("Nifty Midcap 150", "Mid caps", "green"), Triple("Nifty Smallcap 250", "Small caps", "saffron"))
                val stored = f.indexHistory(tiers.map { it.first })
                val have = tiers.mapNotNull { t -> stored[t.first]?.filter { it.close > 0 }?.sortedBy { it.date }?.takeIf { it.size > 21 }?.let { t to it } }
                if (have.size < 2) return Card.error("This comparison runs on NSE's own index history kept on your phone (Nifty 50, Midcap 150, Smallcap 250). Run /data 3y to install it.", "/data 3y")
                val end = have.minOf { it.second.last().date }
                val closes = have.map { (_, days) -> days.associate { it.date to it.close } }
                val t = closes.map { it.keys }.reduce { a, b -> a intersect b }.filter { it > end.minusYears(1) && it <= end }.sorted()
                if (t.size < 22) return Card.error("The index history on your phone covers too few common sessions to compare the cap tiers. Run /data 3y to extend it.", "/data 3y")
                val windows = listOf("1M" to 21, "3M" to 63, "6M" to 126, "1Y" to 250).filter { (_, n) -> have.all { it.second.size > n } }
                fun back(days: List<com.quantonedge.app.ai.data.Sectors.IndexDay>, n: Int) = (days.last().close / days[days.size - 1 - n].close - 1.0) * 100.0
                val (longName, longN) = windows.last()
                val ranked = have.map { (tier, days) -> tier to back(days, longN) }.sortedByDescending { it.second }
                val leader = ranked.first()
                val recent = windows.firstOrNull { it.first == "3M" && it.second < longN }?.let { (_, n) -> have.map { (tier, days) -> tier to back(days, n) }.maxByOrNull { it.second } }
                val shift = recent?.takeIf { it.first != leader.first }
                val c = Card("Cap-Tier Rotation · ${end.format(DAY_FMT)}", "blue")
                    .headline("${leader.first.second} lead over $longName (${pct(leader.second)})",
                        ranked.joinToString(" · ") { "${it.first.second} ${pct(it.second)}" } + (shift?.let { " · last 3M: ${it.first.second.lowercase()} ahead" } ?: ""), N.tone(leader.second))
                    .viz("multiline", 230, mapOf(
                        "t" to t.map { it.toString() },
                        "series" to have.mapIndexed { i, (tier, _) -> mapOf("name" to tier.first, "color" to tier.third, "v" to t.map { d -> Flows.round(closes[i].getValue(d) / closes[i].getValue(t.first()) * 100.0, 2) }) },
                        "base" to 100, "yLabel" to "Index level, rebased to 100", "xLabel" to "Date",
                    ), "NSE's own index closes, each rebased to 100 on ${t.first().format(DAY_FMT)}. The line on top has gained the most since then.")
                if (windows.size >= 2) c.viz("groupbars", 210, mapOf(
                    "unit" to "% return", "xLabel" to "Window ending ${end.format(DAY_FMT)}",
                    "series" to have.map { (tier, _) -> tier.second },
                    "items" to windows.map { (name, n) -> mapOf("label" to name, "values" to have.map { (_, days) -> r1(back(days, n)) }) },
                ), "Return of each tier's index over the last 1, 3, 6 and 12 months. A tier that leads the short windows but not the long ones has only recently taken over.")
                return c.note("Price-index returns from NSE's daily index file (dividends not included). Educational comparison only — not advice.")
                    .sources("NSE Indices").pills("/largecapmom", "/midcapmom", "/smallcapmom")
                    .json("India market-cap rotation as of ${end.format(DAY_FMT)} (NSE index closes): " +
                        windows.joinToString("; ") { (name, n) -> "$name " + have.joinToString(", ") { (tier, days) -> "${tier.first} ${pct(back(days, n))}" } } + ".")
            }
        },

        // 32. /rsleaders — Top Mansfield Relative Strength Leaders vs Market
        screen("rsleaders", "Relative Strength Leaders", "Liquid NSE stocks generating the strongest 1-year alpha over the median stock",
            "RS Leader", "up",
            { it.rsAlpha >= 20.0 && it.last > it.sma50 },
            { it.rsAlpha }, { "RS ${pct(it.rsAlpha)}" }, { "${rupees(it.last)} · 1Y ${pct(it.r1y)} · 3M ${pct(it.r3m)}" },
            pctMeasure("1-year return vs the median stock (%)", 20.0, "Rule: 20 points or more") { it.rsAlpha }),

        // 33. /narrowrange — NR7 Coiled-Spring Volatility Contraction
        screen("narrowrange", "NR7 Coiled-Spring Setups", "Uptrending stocks showing unusually tight 7-day range contraction",
            "NR7 Coil", "blue",
            { it.last > it.sma50 && it.range7Ratio <= 0.45 && it.distHi52 >= -15.0 },
            { 1.0 / it.range7Ratio.coerceAtLeast(0.05) }, { "${f2(it.range7Ratio)}× Rng" }, { "${rupees(it.last)} · Latest daily move compressed vs 7D norm" },
            Measure("Latest move ÷ 7-day average move (×)", "×", 2, 0.45, "Rule: 0.45× or less") { it.range7Ratio }),

        // 34. /gapup — Strong Up-Gap Impulse Leaders
        screen("gapup", "Strong Up-Day Impulse", "Liquid stocks posting strong daily gains (>3%) on expanded volume above 50-DMA",
            "Impulse Up", "up",
            { it.r1d >= 3.0 && it.volRatio >= 1.4 && it.last > it.sma50 },
            { it.r1d }, { pct(it.r1d) }, { "${rupees(it.last)} · ${f1(it.volRatio)}× avg vol · ₹${f1(it.turnoverCr)} Cr" },
            pctMeasure("Day move (%)", 3.0, "Rule: up 3% or more") { it.r1d }),

        // 35. /steadytrend — Highest Linear-Regression R² Smooth Uptrends
        screen("steadytrend", "Smooth Linear Uptrends (R²)", "Stocks with the cleanest, lowest-noise 6-month linear uptrend (highest R²)",
            "Smooth Trend", "up",
            { it.trendUp && it.rSquared >= 70.0 && it.r6m > 10.0 },
            { it.rSquared }, { "R² ${f1(it.rSquared)}%" }, { "${rupees(it.last)} · 6M ${pct(it.r6m)} · Max DD ${pct(it.maxDd1y)}" },
            pctMeasure("120-session trend fit (R², %)", 70.0, "Rule: 70% or more") { it.rSquared }),
    )
}

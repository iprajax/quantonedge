package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.term.TechFeed.Sym
import com.quantonedge.app.ai.term.TechMath.r2

/** /ta SYMBOL — a year of price with its 20/50/200-day moving averages and Bollinger bands. */
object TechTaFeature : Feature {
    override val id = "ta"
    override val usage = "/ta INFY"
    override val help = "Price with 20/50/200-day moving averages and Bollinger bands"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\b(moving averages?|bollinger|technical (chart|analysis)|\d{2,3}[- ]?(dma|day moving))\b"""))
    override val method = "Daily closes from the quote feed (two years). 20/50/200-day simple averages; Bollinger band = 20-day average ± 2 population standard deviations. The gap chart is the last close against each of those levels, in percent."
    override val visuals = listOf(
        Visual("overlay", "Price with 20/50/200-day averages", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "See a year of price against its moving averages and Bollinger band", decision = "Whether the trend is above or below its averages",
            arg = "INFY", keywords = listOf("moving average", "bollinger", "trend", "200 dma", "technical")),
        Visual("divbars", "Gap from each average and band", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "Read how far the last price is from each average and band edge, in percent", decision = "How stretched the price is from its averages",
            arg = "INFY", keywords = listOf("distance", "stretched", "average", "band", "gap")),
    )
    private const val SHOWN = 252

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = TechFeed.resolve(arg, f) ?: return TechFeed.which(usage)
        return build(sym, TechFeed.chart(f, sym, "2y", "1d"))      // two years, so the 200-day average covers the whole year drawn
    }

    /** Pure: quote-feed chart JSON → card. Draws the last year of whatever history it is given. */
    fun build(sym: Sym, json: String): String {
        val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
        val s = b.s; val c = s.close
        if (c.size < 21) return Card.error("${sym.label} has only ${c.size} sessions of history on the quote feed — too few for a 20-day average.")
        val m20 = Quant.sma(c, 20); val m50 = Quant.sma(c, 50); val m200 = Quant.sma(c, 200); val bb = TechMath.bollinger(c, 20, 2.0)
        val from = maxOf(0, c.size - SHOWN); val last = c.last()
        fun <T> cut(x: List<T>) = x.subList(from, x.size)
        val avgs = listOf(Triple("20-day", m20, "saffron"), Triple("50-day", m50, "violet"), Triple("200-day", m200, "pink")).filter { it.second.last() != null }
        val above = avgs.filter { last > it.second.last()!! }.map { it.first }; val below = avgs.filter { last <= it.second.last()!! }.map { it.first }
        fun join(x: List<String>) = when (x.size) { 0 -> ""; 1 -> x[0]; else -> x.dropLast(1).joinToString(", ") + " and " + x.last() }
        fun avgWord(x: List<String>) = join(x) + if (x.size > 1) " averages" else " average"
        val where = listOfNotNull(above.takeIf { it.isNotEmpty() }?.let { "above its ${avgWord(it)}" }, below.takeIf { it.isNotEmpty() }?.let { "below its ${avgWord(it)}" }).joinToString(", ")
        val up = bb.upper.last()!!; val lo = bb.lower.last()!!; val pos = TechMath.position(last, lo, up)
        val refs = avgs.map { (k, v, _) -> "$k average" to v.last()!! } + listOf("Upper band" to up, "Lower band" to lo)
        val card = Card("${sym.label} · moving averages & Bollinger bands", "blue")
            .headline(sym.money(last), where.replaceFirstChar { it.uppercase() } + " · ${b.whenText}")
            .viz("overlay", 260, mapOf(
                "t" to cut(s.dates).map { it.toString() }, "price" to r2(cut(c)), "name" to (if (sym.index) "Level" else "Price"), "unit" to sym.unit,
                "lines" to avgs.map { (k, v, col) -> mapOf("name" to "$k avg", "color" to col, "v" to r2(cut(v))) },
                "band" to mapOf("name" to "Bollinger band", "upper" to r2(cut(bb.upper)), "lower" to r2(cut(bb.lower))),
                "yLabel" to sym.priceAxis, "xLabel" to "Date"),
                "${sym.priceAxis} by date. Lines: daily close and its 20/50/200-day simple averages. Shaded: Bollinger band (20-day average ± 2 standard deviations). Drag to read values.")
            .viz("divbars", maxOf(150, 56 + 24 * refs.size), mapOf("unit" to "%", "digits" to 1, "yLabel" to "Level", "xLabel" to "Last ${if (sym.index) "level" else "price"} vs level (%)",
                "legend" to listOf("Above the level", "Below the level"),
                "items" to refs.map { (k, v) -> mapOf("label" to k, "value" to r2((last / v - 1) * 100), "note" to "level " + sym.money(v)) }),
                "How far the last ${if (sym.index) "level" else "price"} (${sym.money(last)}) is from each average and from the two Bollinger band edges, in percent: right of zero = above that level, left = below it. Tap a bar.")
            .stats(*(avgs.map { (k, v, _) -> "$k average" to sym.money(v.last()!!) } + listOf(
                "Bollinger upper" to sym.money(up), "Bollinger lower" to sym.money(lo), "Position in band" to "${Math.round(pos)}% (0 = lower, 100 = upper)")).toTypedArray())
            .note("Moving averages and bands summarise past prices; they do not say where the price goes next. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/rsi ${sym.label}", "/macd ${sym.label}", "/levels ${sym.label}", "/returns ${sym.label}")
            .put("symbol", sym.label).put("as_of", b.asOf.toString())
        return card.json("${sym.label} ${b.verb} ${sym.money(last)} on ${TechFeed.day(b.asOf)}: " + avgs.joinToString(", ") { (k, v, _) -> "$k average ${sym.money(v.last()!!)}" } +
            "; Bollinger band (20, 2) ${sym.money(lo)} to ${sym.money(up)}. Source: ${TechFeed.SOURCE}.")
    }
}

/** /levels SYMBOL — classic floor pivots from the last completed session, and the 52-week high and low, drawn on the recent price. */
object TechLevelsFeature : Feature {
    override val id = "levels"
    override val usage = "/levels INFY"
    override val help = "Support and resistance: classic pivot levels from the last session, plus the 52-week high and low"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\b(support (and|&|/|or) resistance|pivot (points?|levels?)|(support|resistance) levels?)\b"""))
    override val method = "Classic floor pivots from the last completed session's high, low and close on the quote feed: P = (H + L + C) ÷ 3, R1 = 2P − L, S1 = 2P − H, R2 = P + (H − L), S2 = P − (H − L), R3 = H + 2(P − L), S3 = L − 2(H − P). The 52-week high and low are the extremes of the last year of daily bars."
    override val visuals = listOf(
        Visual("pivotladder", "Pivot ladder with gaps from last price", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "See S3 to R3 drawn to scale with the last price among them and the gap to each", decision = "Which level is nearest and how far away it is",
            arg = "INFY", keywords = listOf("pivot", "support", "resistance", "levels", "ladder", "52 week")),
        Visual("overlay", "Recent price against pivot levels", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "See where the last 60 sessions traded against today's support and resistance bands", decision = "Whether price is testing support or resistance",
            arg = "INFY", keywords = listOf("support", "resistance", "pivot", "price levels", "recent price")),
    )
    private const val SHOWN = 60

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = TechFeed.resolve(arg, f) ?: return TechFeed.which(usage)
        return build(sym, TechFeed.chart(f, sym, "1y", "1d"))
    }

    fun build(sym: Sym, json: String): String {
        val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
        val s = b.s; val ref = if (b.live) s.size - 2 else s.size - 1       // pivots need a finished session
        if (ref < 0) return TechFeed.noData(sym, usage)
        val p = TechMath.pivots(s.high[ref], s.low[ref], s.close[ref]); val last = s.last
        val yearAgo = b.asOf.minusYears(1); val yr = s.dates.indices.filter { !s.dates[it].isBefore(yearAgo) }
        val hiI = yr.maxByOrNull { s.high[it] }!!; val loI = yr.minByOrNull { s.low[it] }!!; val hi = s.high[hiI]; val lo = s.low[loI]
        val ladder = listOf("S3" to p.s3, "S2" to p.s2, "S1" to p.s1, "Pivot" to p.p, "R1" to p.r1, "R2" to p.r2, "R3" to p.r3)
        val under = ladder.lastOrNull { it.second <= last }; val over = ladder.firstOrNull { it.second > last }
        val where = when { under == null -> "below S3 (${sym.money(p.s3)})"; over == null -> "above R3 (${sym.money(p.r3)})"
            else -> "between ${under.first} (${sym.money(under.second)}) and ${over.first} (${sym.money(over.second)})" }
        val from = maxOf(0, s.size - SHOWN); val refDay = TechFeed.day(s.dates[ref])
        fun gap(v: Double) = if (last > 0) N.pct((v / last - 1) * 100, 2) else "—"
        fun level(label: String, v: Double, color: String, short: String = label) = mapOf("label" to label, "short" to short, "value" to r2(v), "color" to color)
        fun rung(k: String, v: Double) = mapOf("label" to (if (k == "Pivot") "P" else k), "value" to r2(v), "kind" to (if (k == "Pivot") "pivot" else if (k.startsWith("R")) "res" else "sup"),
            "name" to (if (k == "Pivot") "Pivot" else (if (k.startsWith("R")) "Resistance " else "Support ") + k.drop(1)))
        val far = listOf("52-week high" to hi, "52-week low" to lo)
        fun inside(v: Double) = v in minOf(p.s3, last)..maxOf(p.r3, last)
        val shown = s.close.subList(from, s.size)
        fun plotted(v: Double) = v in minOf(shown.min(), p.s2)..maxOf(shown.max(), p.r2)       // already on the price chart's scale, so it does not squash the pivots
        return Card("${sym.label} · support & resistance · pivots from $refDay", "saffron")
            .headline(sym.money(last), "${where.replaceFirstChar { it.uppercase() }} · ${b.whenText}")
            .viz("pivotladder", 290, mapOf("unit" to sym.unit, "last" to r2(last), "lastLabel" to (if (b.live) "Now" else "Last"), "priceLabel" to sym.priceAxis,
                "rungs" to (ladder.map { (k, v) -> rung(k, v) } + far.filter { inside(it.second) }.map { (k, v) -> mapOf("label" to (if (k.endsWith("high")) "52wH" else "52wL"), "name" to k, "value" to r2(v), "kind" to "ref") }),
                "edges" to far.filter { !inside(it.second) }.map { (k, v) -> mapOf("label" to k, "value" to r2(v)) }),
                "Price levels drawn to scale, highest on top: resistances (R), the pivot (P) and supports (S) from the session of $refDay. The thick line and the pill are the last ${if (sym.index) "level" else "price"}; the shaded step is where it sits. Right column: each level's gap from it. Tap a level.")
            .viz("overlay", 270, mapOf(
                "t" to s.dates.subList(from, s.size).map { it.toString() }, "price" to r2(shown), "name" to (if (sym.index) "Level" else "Price"), "unit" to sym.unit,
                "zones" to listOf(mapOf("lo" to r2(p.s2), "hi" to r2(p.s1), "color" to "green", "label" to "Support"), mapOf("lo" to r2(p.r1), "hi" to r2(p.r2), "color" to "red", "label" to "Resistance")),
                "levels" to listOf(level("R2", p.r2, "red"), level("R1", p.r1, "red"), level("P", p.p, "saffron"), level("S1", p.s1, "green"), level("S2", p.s2, "green")) +
                    listOf(Triple("52-wk high", hi, "52wH"), Triple("52-wk low", lo, "52wL")).filter { plotted(it.second) }.map { (k, v, short) -> level(k, v, "muted", short) },
                "yLabel" to sym.priceAxis, "xLabel" to "Date"),
                "${sym.priceAxis} by date, last ${s.size - from} sessions. Dashed lines: pivot (P), supports (S) and resistances (R) worked out from the session of $refDay. Green band: S2 to S1. Red band: R1 to R2." +
                    (if (plotted(hi) && plotted(lo)) "" else " A 52-week extreme far from this range is on the ladder above, not here."))
            .stats("52-week high · ${TechFeed.day(s.dates[hiI])}" to "${sym.money(hi)} · ${gap(hi)}", "52-week low · ${TechFeed.day(s.dates[loI])}" to "${sym.money(lo)} · ${gap(lo)}",
                "Nearest above" to (over?.let { "${it.first} ${sym.money(it.second)} · ${gap(it.second)}" } ?: "None: above R3"),
                "Nearest below" to (under?.let { "${it.first} ${sym.money(it.second)} · ${gap(it.second)}" } ?: "None: below S3"))
            .note("Classic floor pivots are plain arithmetic on one session's high (${sym.money(s.high[ref])}), low (${sym.money(s.low[ref])}) and close (${sym.money(s.close[ref])}). They are reference points many traders watch, not forecasts. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/ta ${sym.label}", "/rsi ${sym.label}", "/volatility ${sym.label}", "/price ${sym.label}")
            .put("symbol", sym.label).put("as_of", b.asOf.toString())
            .json("${sym.label} ${b.verb} ${sym.money(last)} on ${TechFeed.day(b.asOf)}; classic pivots from the session of $refDay: pivot ${sym.money(p.p)}, support ${sym.money(p.s1)} and ${sym.money(p.s2)}, resistance ${sym.money(p.r1)} and ${sym.money(p.r2)}. " +
                "Its 52-week range is ${sym.money(lo)} to ${sym.money(hi)}. Source: ${TechFeed.SOURCE}.")
    }
}

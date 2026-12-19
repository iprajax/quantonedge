package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.term.TechFeed.Sym
import com.quantonedge.app.ai.term.TechMath.r2
import java.util.Locale
import kotlin.math.abs
import kotlin.math.sqrt

private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)
private fun signed2(v: Double) = (if (v < 0) "−" else "") + String.format(Locale.US, "%.2f", abs(v))

/** /rsi SYMBOL — 14-day RSI (Wilder) over six months with the 30 and 70 zones, and what the latest reading describes. */
object TechRsiFeature : Feature {
    override val id = "rsi"
    override val usage = "/rsi INFY"
    override val help = "14-day RSI with the 30/70 zones and what the latest reading means in plain words"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\b(rsi|relative strength index|overbought|oversold)\b"""))
    override val method = "Daily closes from the quote feed (one year). RSI is Wilder's 14-session relative strength index: 100 − 100 ÷ (1 + average gain ÷ average loss), with Wilder smoothing. The last 126 sessions are drawn, with the price over the same sessions underneath."
    override val visuals = listOf(
        Visual("oscillator", "14-day RSI with the 30 and 70 zones", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "Check whether recent gains or losses have dominated, over six months", decision = "Whether momentum is stretched above 70 or below 30",
            arg = "INFY", keywords = listOf("rsi", "overbought", "oversold", "momentum", "relative strength")),
        Visual("overlay", "Price over the same sessions as RSI", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "Line up turns in price with turns in RSI on one shared date axis", decision = "Whether price and RSI are moving together or apart",
            arg = "INFY", keywords = listOf("divergence", "price", "rsi", "compare", "momentum")),
    )
    private const val SHOWN = 126

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = TechFeed.resolve(arg, f) ?: return TechFeed.which(usage)
        return build(sym, TechFeed.chart(f, sym, "1y", "1d"))
    }

    /** Short label and a plain description of an RSI reading. Describes; never advises. */
    fun reading(r: Double): Pair<String, String> = when {
        r >= 70 -> "Above 70" to "above 70, the area chartists call overbought: gains have dominated the last 14 sessions"
        r <= 30 -> "Below 30" to "below 30, the area chartists call oversold: losses have dominated the last 14 sessions"
        r >= 50 -> "Upper half of the neutral 30–70 range" to "in the upper half of the neutral 30–70 range: gains have outweighed losses over the last 14 sessions"
        else -> "Lower half of the neutral 30–70 range" to "in the lower half of the neutral 30–70 range: losses have outweighed gains over the last 14 sessions"
    }

    fun build(sym: Sym, json: String): String {
        val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
        val s = b.s; val rsi = TechMath.rsi(s.close, 14)
        val now = rsi.lastOrNull() ?: return Card.error("${sym.label} has only ${s.size} sessions of history on the quote feed — a 14-day RSI needs at least 15.")
        val from = maxOf(rsi.indexOfFirst { it != null }, s.size - SHOWN); val win = rsi.subList(from, s.size).map { it!! }
        val (short, long) = reading(now); val weekAgo = rsi.getOrNull(s.size - 6)
        val hiI = win.indices.maxByOrNull { win[it] }!!; val loI = win.indices.minByOrNull { win[it] }!!
        return Card("${sym.label} · RSI (14-day)", "violet")
            .headline("RSI " + f1(now), "$short · ${b.whenText}")
            .viz("oscillator", 220, mapOf(
                "t" to s.dates.subList(from, s.size).map { it.toString() }, "line" to r2(win), "name" to "RSI (14)", "min" to 0, "max" to 100, "digits" to 1,
                "zones" to listOf(mapOf("from" to 70, "to" to 100, "color" to "red", "label" to "Above 70"), mapOf("from" to 0, "to" to 30, "color" to "green", "label" to "Below 30")),
                "thresholds" to listOf(mapOf("value" to 70), mapOf("value" to 30)),
                "yLabel" to "RSI (0–100)", "xLabel" to "Date"),
                "14-day RSI (0–100) by date, last ${win.size} sessions. Shaded: above 70 and below 30. Drag to read values.")
            .viz("overlay", 170, mapOf("t" to s.dates.subList(from, s.size).map { it.toString() }, "price" to r2(s.close.subList(from, s.size)), "name" to (if (sym.index) "Level" else "Price"),
                "unit" to sym.unit, "yLabel" to sym.priceAxis, "xLabel" to "Date"),
                "${sym.priceAxis} by date over the same ${win.size} sessions and on the same date axis as the RSI above, so a new high or low in one can be checked against the other.")
            .stats(*listOfNotNull("RSI now" to f1(now), weekAgo?.let { "5 sessions ago" to f1(it) },
                "Highest in view" to "${f1(win[hiI])} · ${TechFeed.day(s.dates[from + hiI])}", "Lowest in view" to "${f1(win[loI])} · ${TechFeed.day(s.dates[from + loI])}",
                "Sessions above 70" to "${win.count { it >= 70 }} of ${win.size}", "Sessions below 30" to "${win.count { it <= 30 }} of ${win.size}").toTypedArray())
            .note("The reading is $long. RSI only measures the balance of recent gains and losses — a share can stay above 70 or below 30 for weeks, and the reading says nothing about value or what comes next. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/macd ${sym.label}", "/ta ${sym.label}", "/levels ${sym.label}", "/volatility ${sym.label}")
            .put("symbol", sym.label).put("rsi", r2(now)).put("as_of", b.asOf.toString())
            .json("${sym.label}'s 14-day RSI was ${f1(now)} ${b.whenText}, $long" + (weekAgo?.let { "; it was ${f1(it)} five sessions earlier" } ?: "") + ". Source: ${TechFeed.SOURCE}.")
    }
}

/** /macd SYMBOL — MACD (12, 26, 9): the line, its signal line and the histogram over six months. */
object TechMacdFeature : Feature {
    override val id = "macd"
    override val usage = "/macd INFY"
    override val help = "MACD (12, 26, 9): MACD line, signal line and histogram, with the latest crossover"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\bmacd\b"""))
    override val method = "Daily closes from the quote feed (one year). MACD line = 12-session exponential average − 26-session exponential average; signal = 9-session exponential average of the MACD line; histogram = MACD − signal. Averages are seeded with a simple average."
    override val visuals = listOf(
        Visual("oscillator", "MACD line, signal and histogram", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "See whether short-term momentum is above or below its own signal line", decision = "When momentum last crossed its signal line",
            arg = "INFY", keywords = listOf("macd", "signal line", "crossover", "histogram", "momentum")),
        Visual("overlay", "Price with its 12 and 26-day EMAs", ArtifactCatalog.Family.TECHNICAL,
            whenToUse = "See the two exponential averages MACD is built from, drawn on the price", decision = "Where the fast average crossed the slow one",
            arg = "INFY", keywords = listOf("ema", "exponential average", "crossover", "price", "macd")),
    )
    private const val SHOWN = 126

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = TechFeed.resolve(arg, f) ?: return TechFeed.which(usage)
        return build(sym, TechFeed.chart(f, sym, "1y", "1d"))
    }

    fun build(sym: Sym, json: String): String {
        val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
        val s = b.s; val m = TechMath.macd(s.close)
        val h = m.hist.lastOrNull() ?: return Card.error("${sym.label} has only ${s.size} sessions of history on the quote feed — MACD (12, 26, 9) needs at least 34.")
        val line = m.line.last()!!; val sig = m.signal.last()!!
        val first = m.hist.indexOfFirst { it != null }; val from = maxOf(first, s.size - SHOWN)
        // the latest session on which the histogram changed sign = the MACD line crossing its signal line
        val cross = (s.size - 1 downTo first + 1).firstOrNull { (m.hist[it]!! >= 0) != (m.hist[it - 1]!! >= 0) }
        val side = if (h >= 0) "above" else "below"; val zero = if (line >= 0) "above" else "below"
        val crossText = cross?.let { "it moved $side the signal line on ${TechFeed.day(s.dates[it])}, ${s.size - 1 - it} sessions ago" }
        val unit = if (sym.index) "points" else "₹"
        val fast = TechMath.ema(s.close, 12); val slow = TechMath.ema(s.close, 26)
        return Card("${sym.label} · MACD (12, 26, 9)", "blue")
            .headline("MACD " + signed2(line), "${side.replaceFirstChar { it.uppercase() }} its signal line (${signed2(sig)}) and $zero zero · ${b.whenText}")
            .viz("oscillator", 230, mapOf(
                "t" to s.dates.subList(from, s.size).map { it.toString() }, "line" to r2(m.line.subList(from, s.size)), "name" to "MACD (12, 26)",
                "signal" to r2(m.signal.subList(from, s.size)), "signalName" to "Signal (9)", "hist" to r2(m.hist.subList(from, s.size)), "histName" to "Histogram", "digits" to 2,
                "yLabel" to "MACD ($unit)", "xLabel" to "Date"),
                "MACD in $unit by date, last ${s.size - from} sessions. Blue: 12-day minus 26-day exponential average. Orange: its 9-day average (signal). Bars: the gap between the two.")
            .viz("overlay", 200, mapOf("t" to s.dates.subList(from, s.size).map { it.toString() }, "price" to r2(s.close.subList(from, s.size)), "name" to (if (sym.index) "Level" else "Price"), "unit" to sym.unit,
                "lines" to listOf(mapOf("name" to "12-day EMA", "color" to "saffron", "v" to r2(fast.subList(from, s.size))), mapOf("name" to "26-day EMA", "color" to "violet", "v" to r2(slow.subList(from, s.size)))),
                "yLabel" to sym.priceAxis, "xLabel" to "Date"),
                "${sym.priceAxis} by date with the two exponential averages MACD is built from. MACD is the 12-day line minus the 26-day line, so it is above zero where the 12-day line is on top.")
            .stats(*listOfNotNull("MACD line" to signed2(line), "Signal line" to signed2(sig), "Histogram" to signed2(h),
                cross?.let { "Latest crossover" to "${if (h >= 0) "Above" else "Below"} signal · ${TechFeed.day(s.dates[it])}" }).toTypedArray())
            .note("MACD compares a faster and a slower average of the price, so it follows the price with a lag. A crossover describes a change in recent momentum; it is not a forecast. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/rsi ${sym.label}", "/ta ${sym.label}", "/levels ${sym.label}", "/returns ${sym.label}")
            .put("symbol", sym.label).put("as_of", b.asOf.toString())
            .json("${sym.label} MACD (12, 26, 9) ${b.whenText}: MACD line ${signed2(line)}, signal ${signed2(sig)}, histogram ${signed2(h)} — the MACD line is $side its signal line and $zero zero" +
                (crossText?.let { "; $it" } ?: "") + ". Source: ${TechFeed.SOURCE}.")
    }
}

/** /volatility SYMBOL — rolling 30-day annualised volatility over a year, and where today's reading sits in that range. */
object TechVolatilityFeature : Feature {
    override val id = "volatility"
    override val usage = "/volatility INFY"
    override val help = "Rolling 30-day annualised volatility over a year, and the current reading against its own range"
    override val group = Group.STOCK
    override val triggers = listOf(Regex("""(?i)\b((historical|realised|realized|rolling) volatility|how volatile)\b"""))
    override val method = "Daily closes from the quote feed (two years). Volatility = standard deviation of daily returns over a window × √252, in percent a year. The cone repeats that for 10, 20, 30, 60 and 120-session windows and shows each window's lowest, quartiles, median, highest and latest reading."
    override val visuals = listOf(
        Visual("oscillator", "Rolling 30-day volatility over a year", ArtifactCatalog.Family.QUANT_RISK,
            whenToUse = "See how much a stock has been moving and how that changed through the year", decision = "Whether the stock is calmer or wilder than usual",
            arg = "INFY", keywords = listOf("volatility", "realised", "risk", "how volatile", "rolling")),
        Visual("bandchart", "Volatility cone by look-back window", ArtifactCatalog.Family.QUANT_RISK,
            whenToUse = "Compare today's volatility with its own two-year range at 10 to 120-session windows", decision = "Whether a volatility spike is short-lived or sustained",
            arg = "INFY", keywords = listOf("volatility cone", "range", "percentile", "risk", "window")),
    )
    private const val WINDOW = 30
    private const val YEAR = 252
    private val CONE = listOf(10, 20, 30, 60, 120)
    private const val CONE_MIN = 20

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = TechFeed.resolve(arg, f) ?: return TechFeed.which(usage)
        return build(sym, TechFeed.chart(f, sym, "2y", "1d"))      // two years, so a full year of 30-day windows exists
    }

    fun build(sym: Sym, json: String): String {
        val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
        val s = b.s; val vol = TechMath.rollingVol(s.close, WINDOW)
        val now = vol.lastOrNull() ?: return Card.error("${sym.label} has only ${s.size} sessions of history on the quote feed — 30-day volatility needs at least 31.")
        val from = maxOf(WINDOW, s.size - YEAR); val win = vol.subList(from, s.size).map { it!! }
        val loI = win.indices.minByOrNull { win[it] }!!; val hiI = win.indices.maxByOrNull { win[it] }!!; val lo = win[loI]; val hi = win[hiI]; val med = TechMath.median(win)
        val pos = TechMath.position(now, lo, hi)
        val third = when { pos < 100.0 / 3 -> "lower third"; pos <= 200.0 / 3 -> "middle third"; else -> "upper third" }
        val range = if (win.size >= YEAR - 2) "1-year range" else "range over the last ${win.size} sessions"
        fun p(v: Double) = f1(v) + "%"
        val cone = CONE.mapNotNull { w -> TechMath.rollingVol(s.close, w).filterNotNull().takeIf { it.size >= CONE_MIN }?.let { w to it } }
        val card = Card("${sym.label} · 30-day volatility (annualised)", "saffron")
            .headline(p(now) + " a year", "In the $third of its $range (${p(lo)} to ${p(hi)}) · ${b.whenText}")
            .viz("oscillator", 220, mapOf(
                "t" to s.dates.subList(from, s.size).map { it.toString() }, "line" to r2(win), "name" to "30-day volatility", "color" to "saffron", "suffix" to "%", "digits" to 1,
                "thresholds" to listOf(mapOf("value" to r2(hi), "label" to "High ${p(hi)}"), mapOf("value" to r2(med), "label" to "Median ${p(med)}"), mapOf("value" to r2(lo), "label" to "Low ${p(lo)}")),
                "yLabel" to "Volatility (% a year)", "xLabel" to "Date"),
                "Annualised volatility (%) of the previous 30 daily returns, by date, last ${win.size} sessions. Dashed: the high, median and low of that period.")
        if (cone.size >= 2) card.viz("bandchart", 230, mapOf("unit" to "%", "digits" to 1, "yLabel" to "Volatility (% a year)", "xLabel" to "Look-back window (sessions)", "markLabel" to "Now", "color" to "saffron",
            "items" to cone.map { (w, v) -> TechMath.spread(v) + mapOf("label" to "$w-day", "short" to "$w", "mark" to r2(v.last()), "n" to v.size) }),
            "Volatility cone over the ${s.size} sessions on the feed. For each look-back window: line = lowest to highest annualised volatility it has shown, box = the middle half of readings, tick = median, dot = the latest reading. Tap a column.")
        return card.stats("Now" to p(now), "Median" to p(med), "Low" to "${p(lo)} · ${TechFeed.day(s.dates[from + loI])}", "High" to "${p(hi)} · ${TechFeed.day(s.dates[from + hiI])}",
                "Position in range" to "${Math.round(pos)}% (0 = low, 100 = high)", "Typical daily move" to "±" + String.format(Locale.US, "%.2f", now / sqrt(252.0)) + "%")
            .note("Volatility measures how much the price has been moving, not in which direction. This is historical (realised) volatility from daily closes, not the implied volatility of options. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/drawdown ${sym.label}", "/ta ${sym.label}", "/returns ${sym.label}", "/compare ${sym.label} NIFTY")
            .put("symbol", sym.label).put("as_of", b.asOf.toString())
            .json("${sym.label}'s 30-day annualised volatility was ${p(now)} ${b.whenText}, in the $third of its $range of ${p(lo)} to ${p(hi)} (median ${p(med)}). Source: ${TechFeed.SOURCE}.")
    }
}

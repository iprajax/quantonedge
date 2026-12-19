package com.quantonedge.app.ai.term

import kotlin.math.sqrt

/** /vix — India VIX: level, where it sits in its 1-year range, and the daily move that level roughly implies. */
object GlobalVixFeature : Feature {
    override val id = "vix"
    override val usage = "/vix"
    override val help = "India VIX: level, position in its 1-year range and the daily move it roughly implies"
    override val group = Group.DERIVATIVES
    override val triggers = listOf(Regex("""(?i)\b(india )?vix\b"""), Regex("""(?i)\bfear (index|gauge)\b"""))
    override val method = "One year of India VIX daily closes from the Yahoo Finance quote feed (the index is computed by NSE from Nifty option prices). Position in range = (latest − low) ÷ (high − low); implied move = VIX ÷ √252, √52 or √12; the histogram counts the year's closes in equal-width bands."
    override val visuals = listOf(
        Visual("sparkgrid", "India VIX over one year", ArtifactCatalog.Family.QUANT_RISK,
            whenToUse = "See whether expected Nifty volatility is rising or falling and where it peaked this year", decision = "Whether the market is pricing calm or stress right now",
            keywords = listOf("vix", "india vix", "volatility", "fear index", "nifty")),
        Visual("histogram", "Where today's VIX sits in the year's closes", ArtifactCatalog.Family.QUANT_RISK,
            whenToUse = "Judge today's India VIX against how often each level was seen over the past year", decision = "Whether today's volatility level is ordinary or unusual for the year",
            keywords = listOf("vix", "distribution", "percentile", "volatility", "unusual")),
    )

    /** Equal-width bands over the closes: about √n of them, between 6 and 14. */
    internal fun bands(closes: List<Double>): List<Map<String, Any>> {
        val lo = closes.min(); val hi = closes.max()
        val n = Math.round(sqrt(closes.size.toDouble())).toInt().coerceIn(6, 14); val w = (hi - lo) / n
        return (0 until n).map { i -> mapOf("x0" to lo + i * w, "x1" to lo + (i + 1) * w, "count" to closes.count { c -> ((c - lo) / w).toInt().coerceAtMost(n - 1) == i }) }
    }

    const val SYMBOL = "^INDIAVIX"
    /** Annualised volatility (%) → rough one-standard-deviation move over 1/[periodsPerYear] of a year. */
    fun implied(vix: Double, periodsPerYear: Double) = vix / sqrt(periodsPerYear)

    override suspend fun run(arg: String, f: Fetch): String = build(f.chart(SYMBOL, "1y", "1d"))

    /** Pure: 1-year daily chart JSON for India VIX → card. */
    fun build(json: String): String {
        val q = Series.parse(json)?.let { GlobalKit.Quote(SYMBOL, "India VIX", it) } ?: return Card.error("Couldn't load India VIX from the quote feed just now. Try again in a minute.")
        if (q.high <= q.low) return Card.error("The quote feed returned an India VIX series that never moves, so its range can't be read. Try again in a minute.")
        val pos = (q.last - q.low) / (q.high - q.low) * 100
        val avg = Quant.mean(q.s.close)
        val daily = implied(q.last, 252.0); val weekly = implied(q.last, 52.0); val monthly = implied(q.last, 12.0)
        fun pm(v: Double) = "±" + GlobalKit.num(v) + "%"
        val vsAvg = if (q.last > avg) "above" else if (q.last < avg) "below" else "at"
        val below = q.s.close.count { it < q.last }
        return Card("India VIX · ${GlobalKit.date(q.date)}", "saffron")
            .headline(GlobalKit.num(q.last), "Day ${N.pct(q.day, 2)} · ${Math.round(pos)}% of the way up its 1-year range · implies roughly ${pm(daily)} a day")
            .viz("sparkgrid", 190, mapOf("cols" to 1, "yLabel" to "India VIX (annualised %) · low & high marked", "xLabel" to "Date",
                "items" to listOf(GlobalKit.panel(q, change = q.period, changeLabel = "1 yr", color = "saffron"))),
                "India VIX daily closes over one year (annualised expected volatility, %). Tap the line for a day's level.")
            .viz("histogram", 200, mapOf("xLabel" to "India VIX close", "yLabel" to "Sessions", "xUnit" to "", "bins" to bands(q.s.close),
                "markers" to listOf(mapOf("x" to q.last, "label" to "Now ${GlobalKit.num(q.last)}", "color" to "saffron"), mapOf("x" to avg, "label" to "Avg ${GlobalKit.num(avg)}", "color" to "violet"))),
                "How many of the ${q.s.size} closes in the past year fell in each band of India VIX. Dashed lines: the latest close and the year's average. $below closes were below the latest. Tap a bar.")
            .stats("Implied daily move" to pm(daily), "Implied weekly move" to pm(weekly), "Implied monthly move" to pm(monthly),
                "1-year low" to "${GlobalKit.num(q.low)} (${GlobalKit.date(q.lowDate)})", "1-year high" to "${GlobalKit.num(q.high)} (${GlobalKit.date(q.highDate)})", "1-year average" to GlobalKit.num(avg))
            .note("India VIX is worked out by NSE from Nifty option prices: the annualised volatility the options market expects over the next 30 days. Dividing by √252 gives an approximate one-standard-deviation daily move for the Nifty. It says nothing about direction, and actual moves can be larger.")
            .sources(GlobalKit.SOURCE, "NSE (index owner)").pills("/optionchain NIFTY", "/pcr", "/indices", "/global")
            .put("vix", q.last).put("range_position_pct", Math.round(pos))
            .json("India VIX is ${GlobalKit.num(q.last)} on ${GlobalKit.date(q.date)} (day ${N.pct(q.day, 2)}), ${Math.round(pos)}% of the way up its 1-year closing range of ${GlobalKit.num(q.low)}–${GlobalKit.num(q.high)} and $vsAvg its 1-year average of ${GlobalKit.num(avg)}. " +
                "That level implies an approximate daily Nifty move of ${pm(daily)} (VIX ÷ √252), in either direction. Source: ${GlobalKit.SOURCE}.")
    }
}

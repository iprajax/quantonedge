package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.data.Mood

/** /mood — the market mood index (fear ↔ greed) from the user's own NSE data: gauge, its six parts, and 60 days of history. */
object MoodFeature : Feature {
    override val id = "mood"; override val usage = "/mood"; override val group = Group.MARKET; override val needsWeb = false
    override val requires = "market"
    override val help = "Market mood index: fear to greed, 0–100, from breadth, trend, momentum, highs, calm and advancers"
    override val method = "Six parts, each scored 0–100 and averaged, all over liquid NSE stocks (median daily value ≥ ₹5 crore): breadth (share above their 50-day average); " +
        "trend (equal-weight market vs its 125-day average, ±8% maps to 0–100); momentum (equal-weight 1-month return, ±8%); highs vs lows (new 52-week highs ÷ highs + lows); " +
        "calm (100 minus where today's 20-day volatility sits in the past year); advancers (share of moving stocks that rose, 5-day average). Zones: under 25 extreme fear, 25–45 fear, " +
        "45–55 neutral, 55–75 greed, over 75 extreme greed. Computed on the phone from NSE's daily files."
    override val visuals = listOf(
        Visual("oscillator", "Market mood over the last 60 sessions", ArtifactCatalog.Family.BREADTH,
            whenToUse = "See whether fear or greed has been building or fading over the last three months",
            decision = "Whether today's mood is an extreme or part of a steady drift",
            keywords = listOf("mood", "fear", "greed", "sentiment", "history")),
        Visual("block:gauge", "Fear and greed gauge", ArtifactCatalog.Family.BREADTH, "Read the market's mood today on one 0 to 100 dial", "Whether sentiment is at an extreme right now"),
        Visual("block:bars", "What is driving the mood", ArtifactCatalog.Family.BREADTH, "See which of the six parts pull the mood toward fear or greed", "Which internals to check before trusting the mood"),
    )
    override val triggers = listOf(Regex("""(?i)^((what('s| is) the )?(market )?(mood|sentiment)( index| today| now)?|fear (and|&|or) greed( index)?|is the market (fearful|greedy|euphoric|scared))\??$"""))

    override suspend fun run(arg: String, f: Fetch): String {
        val p = f.market(1300) ?: return Card.error("The mood index uses your NSE history. Type /data 1y to download it.", "/data 1y", "/data 3y")
        val r = Mood.compute(p)
        if (r.isEmpty()) return Card.error("The mood index needs at least a year of history.", "/data 3y")
        val now = r.last(); val wk = r.getOrNull(r.size - 6); val mo = r.getOrNull(r.size - 22)
        fun d(x: Double?) = x?.let { "%+.0f".format(now.score - it) } ?: "—"
        return Card("Market mood · ${now.date} · your own NSE data", if (now.score >= 50) "green" else "saffron")
            .gauge("Fear ↔ greed", now.score, now.zone, "${d(wk?.score)} pts in a week · ${d(mo?.score)} in a month")
            .bars("What's driving it · each 0–100 (50 = neutral)", now.parts.map { Card.Bar(it.name, it.score - 50, "${it.score.toInt()} · ${it.detail}") }, "pts")
            .viz("oscillator", 220, mapOf("t" to r.map { it.date.toString() }, "line" to r.map { Pulse.round2(it.score) }, "name" to "Mood", "color" to "violet",
                "min" to 0, "max" to 100, "digits" to 0, "yLabel" to "Mood (0–100)", "xLabel" to "Date",
                "zones" to listOf(mapOf("from" to 75, "to" to 100, "color" to "green", "label" to "Extreme greed"), mapOf("from" to 55, "to" to 75, "color" to "green", "label" to "Greed"),
                    mapOf("from" to 25, "to" to 45, "color" to "red", "label" to "Fear"), mapOf("from" to 0, "to" to 25, "color" to "red", "label" to "Extreme fear")),
                "thresholds" to listOf(mapOf("value" to 75, "label" to ""), mapOf("value" to 25, "label" to ""))),
                "Line: the mood index on each of the last ${r.size} trading days, 0 (extreme fear) to 100 (extreme greed). Bands: the zones; 45–55 is neutral. Drag to read a day.")
            .note("Extreme fear has often come near lows and extreme greed near highs, but the index describes the market's mood — it doesn't time it. Not a recommendation.")
            .sources("NSE (your copy)").put("asOf", now.date.toString()).put("span", "${p.dates.first()} to ${p.dates.last()} · ${p.days} trading days")
            .pills("/regime", "/sectorboard 1w", "/anomalies", "/brief")
            .json("Market mood ${now.score.toInt()} of 100 — ${now.zone.lowercase()} (${d(wk?.score)} points in a week). Strongest part: ${now.parts.maxBy { it.score }.name.lowercase()}; weakest: ${now.parts.minBy { it.score }.name.lowercase()}. Source: NSE daily data on this phone.")
    }
}

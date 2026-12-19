package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.J.s

/** World Bank open data (no key): one indicator for India by year. */
object GlobalWorldBank {
    const val HOST = "api.worldbank.org"
    const val SOURCE = "World Bank"
    fun url(indicator: String) = "https://$HOST/v2/country/IN/indicator/$indicator?format=json&per_page=30"

    class Yearly(val name: String, val updated: String, val points: List<Pair<Int, Double>>)

    /** Reply is [ {paging…}, [ {date:"2025", value: 2.39, indicator:{value: name}}, … ] ]; years without a value are dropped. Oldest first. */
    fun parse(json: String): Yearly? {
        val root = J.parse(json)?.takeIf { it.isJsonArray }?.asJsonArray ?: return null
        if (root.size() < 2 || !root[1].isJsonArray) return null
        val rows = root[1].asJsonArray.filter { it.isJsonObject }.map { it.asJsonObject }
        val pts = rows.mapNotNull { r -> val y = r.s("date").toIntOrNull() ?: return@mapNotNull null; val v = r.d("value") ?: return@mapNotNull null; y to v }.sortedBy { it.first }
        if (pts.isEmpty()) return null
        return Yearly(rows.firstNotNullOfOrNull { it.o("indicator")?.s("value")?.takeIf { n -> n.isNotBlank() } }.orEmpty(), root[0].takeIf { it.isJsonObject }?.asJsonObject?.s("lastupdated").orEmpty(), pts)
    }

    const val METHOD = "World Bank open data for India, one value per year (no key needed). The bars are the published yearly rates; the level chart compounds those same rates from 100 in the year before the first bar."

    /** A level that starts at 100 in the year before [yearly]'s first year and grows by each year's rate (%). */
    fun compounded(yearly: List<Pair<Int, Double>>): List<Pair<Int, Double>> {
        var level = 100.0
        return listOf(yearly.first().first - 1 to level) + yearly.map { (y, pct) -> level *= 1 + pct / 100; y to level }
    }

    /** The two visuals both yearly cards draw. [what]: "CPI inflation"; [level]: "consumer prices". */
    internal fun visuals(what: String, level: String, decision: String, keywords: List<String>) = listOf(
        Visual("yearbars", "India $what by year", ArtifactCatalog.Family.MACRO,
            whenToUse = "See India's $what for each of the last 15 years against its 10-year average", decision = decision, keywords = keywords),
        Visual("balance", "India $level compounded over 15 years", ArtifactCatalog.Family.MACRO,
            whenToUse = "See what the yearly rates add up to: the level of $level against 15 years ago", decision = "How many times over $level multiplied in the period", keywords = keywords),
    )

    /** The shared shape of both yearly cards: bars for the last 15 years, the latest value and the average of the last 10; with [levelName], the compounded level too. */
    internal fun card(json: String, kicker: String, yLabel: String, what: String, verb: (Double) -> String, note: String, code: String, pills: Array<String>, levelName: String = ""): String? {
        val data = parse(json) ?: return null
        val pts = data.points; val (year, latest) = pts.last(); val prev = pts.getOrNull(pts.size - 2)
        val ten = pts.takeLast(10); val avg = ten.map { it.second }.average(); val span = "${ten.first().first}–${ten.last().first}"
        val avgName = "${ten.size}-year average"
        val shown = pts.takeLast(15); val hi = shown.maxBy { it.second }; val lo = shown.minBy { it.second }
        fun p(v: Double) = GlobalKit.level(v)
        val path = compounded(shown); val base = path.first().first; val times = path.last().second / 100
        val level = levelName.isNotBlank() && shown.zipWithNext().all { (a, b) -> b.first == a.first + 1 }          // a missing year would break the compounding
        val card = Card("$kicker · yearly · through $year", "blue")
            .headline("${p(latest)} in $year", "$avgName ${p(avg)} ($span)" + (prev?.let { " · ${it.first}: ${p(it.second)}" } ?: ""))
            .viz("yearbars", 230, mapOf("unit" to "%", "yLabel" to yLabel, "xLabel" to "Year", "avg" to avg, "avgLabel" to "$avgName ${p(avg)}",
                "items" to shown.map { mapOf("label" to it.first.toString(), "value" to it.second) }), "$yLabel by year, ${shown.first().first}–$year. Dashed line: $avgName. Tap a bar for its value.")
        if (level) card.viz("balance", 200, mapOf("x" to "year", "unit" to "num", "xLabel" to "Year", "yLabel" to "$levelName ($base = 100)",
            "series" to listOf(mapOf("name" to levelName, "color" to "violet", "points" to path.map { listOf(it.first, Math.round(it.second * 10) / 10.0) })),
            "marker" to mapOf("value" to 100, "label" to "$base = 100")),
            "$levelName with $base set to 100, compounding each year's rate from the bars above: ${GlobalKit.num(path.last().second, 1)} in $year, ${GlobalKit.num(times)} times the $base level. Tap or drag to read a year.")
        return card.stats(*listOfNotNull("Latest ($year)" to p(latest), avgName to p(avg), "Highest since ${shown.first().first}" to "${p(hi.second)} (${hi.first})", "Lowest since ${shown.first().first}" to "${p(lo.second)} (${lo.first})",
                if (level) "$levelName, $base = 100" to "${GlobalKit.num(path.last().second, 1)} in $year (×${GlobalKit.num(times)})" else null).toTypedArray())
            .note(note + (if (data.updated.isNotBlank()) " World Bank data last updated ${data.updated}." else ""))
            .sources(SOURCE).pills(*pills)
            .put("year", year).put("latest_pct", Math.round(latest * 10) / 10.0)
            .json("$what ${verb(latest)} in $year" + (prev?.let { " (${p(it.second)} in ${it.first})" } ?: "") + "; the $avgName for $span is ${p(avg)}. Source: $SOURCE ($code).")
    }
}

/** /inflation — India's consumer-price inflation by year, the latest value and the 10-year average. */
object GlobalInflationFeature : Feature {
    override val id = "inflation"
    override val usage = "/inflation"
    override val help = "India CPI inflation by year, the latest value and the 10-year average"
    override val group = Group.MACRO
    override val triggers = listOf(Regex("""(?i)\b(cpi|inflation (rate|in india|by year|history)|india'?s? inflation)\b"""))
    override val method = GlobalWorldBank.METHOD + " Indicator FP.CPI.TOTL.ZG: the yearly average change in consumer prices."
    override val visuals = GlobalWorldBank.visuals("CPI inflation", "consumer prices", "Whether inflation is running above or below its usual pace", listOf("inflation", "cpi", "prices", "cost of living", "india"))

    const val INDICATOR = "FP.CPI.TOTL.ZG"

    override suspend fun run(arg: String, f: Fetch): String = build(runCatching { f.get(GlobalWorldBank.url(INDICATOR)) }.getOrDefault(""))

    /** Pure: World Bank indicator JSON → card. */
    fun build(json: String): String = GlobalWorldBank.card(json, "India · CPI inflation", "CPI inflation (% a year)", "India's CPI inflation", { "was " + GlobalKit.level(it) },
        "Annual average change in consumer prices as published by the World Bank. It arrives with a lag: the monthly figures from India's statistics ministry are more recent and are not shown here. Your own cost of living can differ from the national basket.",
        INDICATOR, arrayOf("/gdp", "/gold", "/fx", "/yields"), "Consumer prices") ?: Card.error("Couldn't read India's inflation series from the World Bank just now. Try again in a minute.")
}

/** /gdp — India's real GDP growth by year. */
object GlobalGdpFeature : Feature {
    override val id = "gdp"
    override val usage = "/gdp"
    override val help = "India real GDP growth by year, the latest value and the 10-year average"
    override val group = Group.MACRO
    override val triggers = listOf(Regex("""(?i)\bgdp\b"""), Regex("""(?i)\beconomic growth\b"""))
    override val method = GlobalWorldBank.METHOD + " Indicator NY.GDP.MKTP.KD.ZG: growth of GDP at constant prices, by fiscal year."
    override val visuals = GlobalWorldBank.visuals("real GDP growth", "real GDP", "Whether the economy is growing faster or slower than its usual pace", listOf("gdp", "growth", "economy", "india", "real gdp"))

    const val INDICATOR = "NY.GDP.MKTP.KD.ZG"

    override suspend fun run(arg: String, f: Fetch): String = build(runCatching { f.get(GlobalWorldBank.url(INDICATOR)) }.getOrDefault(""))

    /** Pure: World Bank indicator JSON → card. */
    fun build(json: String): String = GlobalWorldBank.card(json, "India · real GDP growth", "Real GDP growth (% a year)", "India's real GDP",
        { if (it < 0) "shrank " + GlobalKit.level(-it) else "grew " + GlobalKit.level(it) },
        "Growth in GDP at constant prices as published by the World Bank, which reports India by fiscal year (April–March) under the year in which it starts. Figures are revised over time, and past growth does not tell you what the stock market or next year will do.",
        INDICATOR, arrayOf("/inflation", "/global", "/fx", "/yields"), "Real GDP") ?: Card.error("Couldn't read India's GDP growth series from the World Bank just now. Try again in a minute.")
}

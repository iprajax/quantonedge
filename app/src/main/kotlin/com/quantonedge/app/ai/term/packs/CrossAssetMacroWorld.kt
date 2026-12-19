package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.GlobalKit
import com.quantonedge.app.ai.term.GlobalWorldBank
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.CrossAssetMacroKit as K

/** World Bank commands of the cross-asset pack: India against peer economies on growth, inflation, external balance and reserves. */
internal object CrossAssetMacroWorld {
    private const val SRC = GlobalWorldBank.SOURCE
    private fun lv(v: Double) = GlobalKit.level(v)
    private fun pp(v: Double) = K.signed(v, 1) + "%"

    /** The latest year in which at least [min] countries have both series, or null. */
    private fun commonYear(pairs: List<Pair<List<Pair<Int, Double>>, List<Pair<Int, Double>>>>, min: Int): Int? =
        pairs.flatMap { p -> p.first.map { it.first } }.distinct().sortedDescending().firstOrNull { y -> pairs.count { (a, b) -> a.at(y) != null && b.at(y) != null } >= min }

    private fun List<Pair<Int, Double>>.at(y: Int) = firstOrNull { it.first == y }?.second

    /** /indiaworld — India against peer economies: growth and inflation in a common year, and ten-year average growth. */
    object World : Feature {
        override val id = "indiaworld"
        override val usage = "/indiaworld"
        override val help = "India vs ${K.PEERS.size - 1} economies on real GDP growth and CPI inflation, World Bank yearly data"
        override val group = Group.MACRO
        override val method = "World Bank open data, one request per country: real GDP growth (NY.GDP.MKTP.KD.ZG) and consumer-price inflation (FP.CPI.TOTL.ZG) for ${K.PEERS.joinToString(", ") { it.name }}. " +
            "The comparison year is the latest year most of them have reported; averages cover the last ten reported years."
        override val triggers = listOf(Regex("""(?i)\bindia (vs|versus|against) (the )?(world|peers|other (economies|countries))\b"""))
        override val visuals = listOf(
            Visual("scatter", "India vs ${K.PEERS.size - 1} economies: growth and inflation", Family.MACRO,
                "See where India's growth and inflation sit among large economies in the same year", "Whether India's growth comes with higher inflation than peers",
                keywords = listOf("india vs world", "gdp growth", "inflation", "economies", "peers")),
            Visual("divbars", "Ten-year average real GDP growth by country", Family.MACRO,
                "Compare long-run growth of India and ${K.PEERS.size - 1} economies", "How India's growth record ranks over a decade",
                keywords = listOf("gdp growth", "ten year", "india", "china")),
            Visual("block:table", "Growth and inflation table, India vs peers", Family.MACRO,
                "Read each economy's growth and inflation in the common year and on ten-year average", "Which economy to compare India with"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.worldBank(f, K.PEERS.flatMap { listOf(it.code to K.GROWTH, it.code to K.CPI) }))

        fun build(data: Map<Pair<String, String>, List<Pair<Int, Double>>>): String {
            val got = K.PEERS.mapNotNull { c -> val g = data[c.code to K.GROWTH]; val p = data[c.code to K.CPI]; if (g == null || p == null) null else Triple(c, g, p) }
            if (got.none { it.first === K.INDIA } || got.size < 3) return Card.error("Couldn't read growth and inflation for India and its peers from the World Bank just now. Try again in a minute.", "/gdp", "/inflation")
            val year = commonYear(got.map { it.second to it.third }, got.size - got.size / 4) ?: return Card.error("The World Bank series have no recent year in common.", "/gdp")
            val inYear = got.filter { it.second.at(year) != null && it.third.at(year) != null }.sortedByDescending { it.second.at(year) }
            val avg = got.map { Triple(it.first, K.avg(it.second, 10), K.avg(it.third, 10)) }.sortedByDescending { it.second }
            val india = inYear.indexOfFirst { it.first === K.INDIA }
            val ig = got.first { it.first === K.INDIA }
            val head = if (india >= 0) "India grew ${lv(inYear[india].second.at(year)!!)} in $year — ${india + 1} of ${inYear.size}" else "India's latest growth: ${lv(ig.second.last().second)} (${ig.second.last().first})"
            return Card("India vs ${got.size - 1} economies · World Bank · $year", "blue")
                .headline(head, "CPI inflation ${ig.third.at(year)?.let(::lv) ?: lv(ig.third.last().second)} · ten-year average growth ${lv(K.avg(ig.second, 10))} (rank ${avg.indexOfFirst { it.first === K.INDIA } + 1} of ${avg.size})")
                .viz("scatter", 260, mapOf("xLabel" to "CPI inflation $year (%)", "yLabel" to "Real GDP growth $year (%)", "xUnit" to "%", "yUnit" to "%", "xShort" to "Inflation", "yShort" to "Growth",
                    "xZero" to false, "legend" to listOf(listOf("India", "saffron"), listOf("Other economies", "blue")),
                    "points" to inYear.map { (c, g, p) -> mapOf("label" to c.short, "x" to K.r1(p.at(year)!!), "y" to K.r1(g.at(year)!!), "color" to if (c === K.INDIA) "saffron" else "blue") }),
                    "Each dot is an economy in $year: across, consumer-price inflation; up, real GDP growth. Tap a dot for its figures.")
                .viz("divbars", 40 + avg.size * 24, mapOf("unit" to "%", "digits" to 1, "xLabel" to "Average real GDP growth, last 10 years (%)", "yLabel" to "Economy", "legend" to listOf("Others", "Shrank", "India"),
                    "items" to avg.map { (c, g, _) -> mapOf("label" to c.name, "value" to K.r1(g), "tone" to if (c === K.INDIA) "flat" else if (g >= 0) "up" else "down") }),
                    "Average yearly real GDP growth over each economy's last ten reported years; India in blue.")
                .table("Growth and inflation · $year and 10-year average", listOf("Economy", "Growth", "CPI", "10y growth", "10y CPI"), got.sortedByDescending { it.second.at(year) ?: -99.0 }.map { (c, g, p) ->
                    Card.TableRow(listOf(c.name, g.at(year)?.let(::lv) ?: "—", p.at(year)?.let(::lv) ?: "—", lv(K.avg(g, 10)), lv(K.avg(p, 10))), highlight = c === K.INDIA,
                        action = "/macroclock ${c.code}")
                })
                .note("World Bank yearly figures arrive with a lag and are revised; India is reported by fiscal year (April–March) under the year it starts. Growth is in each country's own currency at constant prices, so it says nothing about stock returns.")
                .sources(SRC).pills("/macroclock IN", "/macroboard", "/globalheat", "/gdp")
                .json("Real GDP growth in $year: " + inYear.joinToString(", ") { "${it.first.name} ${lv(it.second.at(year)!!)} (CPI ${lv(it.third.at(year)!!)})" } +
                    ". Ten-year average growth: " + avg.take(4).joinToString(", ") { "${it.first.name} ${lv(it.second)}" } + ". Source: $SRC.")
        }
    }

    /** /macroboard — India's six external and price indicators over twenty years, each against its ten-year average. */
    object Board : Feature {
        override val id = "macroboard"
        override val usage = "/macroboard"
        override val help = "India's growth, inflation, current account, trade balance and reserves over twenty years"
        override val group = Group.MACRO
        override val method = "World Bank open data for India: real GDP growth, CPI inflation, current-account balance (% of GDP), exports minus imports of goods and services (% of GDP), " +
            "total reserves including gold (US$) and reserves in months of imports. Each is compared with its average over the last ten reported years."
        override val triggers = listOf(Regex("""(?i)\b(india'?s? )?macro (board|dashboard|indicators)\b"""))
        private class Ind(val code: String, val name: String, val short: String, val prefix: String, val suffix: String, val digits: Int, val scale: Double = 1.0)
        private val INDS = listOf(Ind(K.GROWTH, "Real GDP growth", "GDP growth", "", "%", 1), Ind(K.CPI, "CPI inflation", "Inflation", "", "%", 1),
            Ind(K.CURRENT, "Current account (% of GDP)", "Current acct", "", "%", 1), Ind(K.TRADE, "Goods & services balance (% of GDP)", "Trade bal.", "", "%", 1),
            Ind(K.COVER, "Reserves (months of imports)", "Import cover", "", " mo", 1), Ind(K.RESERVES, "Reserves incl. gold (US$ bn)", "Reserves", "$", " bn", 0, 1e9))
        override val visuals = listOf(
            Visual("smallmult", "India macro board: six indicators, 20 years", Family.MACRO,
                "Scan India's growth, inflation, external balance and reserves over two decades in one view", "Which part of India's macro picture is improving or worsening",
                keywords = listOf("india macro", "current account", "reserves", "inflation", "gdp")),
            Visual("block:table", "India's indicators vs their ten-year averages", Family.MACRO,
                "Read the latest value of each indicator against its average and ten years earlier", "Which indicator is unusually high or low today"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.worldBank(f, INDS.map { K.INDIA.code to it.code }))

        fun build(data: Map<Pair<String, String>, List<Pair<Int, Double>>>): String {
            val got = INDS.mapNotNull { i -> data[K.INDIA.code to i.code]?.map { it.first to it.second / i.scale }?.takeLast(20)?.takeIf { it.size >= 3 }?.let { i to it } }
            if (got.size < 3) return Card.error("Couldn't read India's yearly indicators from the World Bank just now. Try again in a minute.", "/gdp", "/inflation")
            fun f(i: Ind, v: Double) = i.prefix + GlobalKit.num(v, i.digits) + i.suffix
            val g = got.firstOrNull { it.first.code == K.GROWTH }; val p = got.firstOrNull { it.first.code == K.CPI }
            val ca = got.firstOrNull { it.first.code == K.CURRENT }; val res = got.firstOrNull { it.first.code == K.RESERVES }
            val last = got.maxOf { it.second.last().first }
            return Card("India macro board · World Bank · through $last", "blue")
                .headline(listOfNotNull(g?.let { "Growth ${f(it.first, it.second.last().second)}" }, p?.let { "CPI ${f(it.first, it.second.last().second)}" }).joinToString(" · ").ifEmpty { "India's indicators" } +
                    (g?.let { " in ${it.second.last().first}" } ?: ""),
                    listOfNotNull(ca?.let { "current account ${f(it.first, it.second.last().second)} of GDP (${it.second.last().first})" }, res?.let { "reserves ${f(it.first, it.second.last().second)} (${it.second.last().first})" })
                        .joinToString(" · ").replaceFirstChar { it.uppercase() })
                .viz("smallmult", 36 + ((got.size + 1) / 2) * 76, mapOf("cols" to 2, "shared" to false, "x" to "year", "yLabel" to "Yearly · dashed = 10-year average",
                    "items" to got.map { (i, s) -> val avg = K.avg(s, 10)
                        mapOf("label" to i.short, "t" to s.map { it.first }, "v" to s.map { K.r2(it.second) }, "value" to f(i, s.last().second), "ref" to K.r2(avg),
                            "refLabel" to "10-year average ${f(i, avg)}", "prefix" to i.prefix, "suffix" to i.suffix, "digits" to i.digits,
                            "tone" to if (s.last().second >= avg) "blue" else "warn") }),
                    "Each panel: one indicator by year on its own scale, with its 10-year average dashed; saffron when the latest year is below that average. Tap a panel for a year's value.")
                .table("Latest vs 10-year average", listOf("Indicator", "Latest", "10y avg", "10 yrs before"), got.map { (i, s) ->
                    val prev = s.dropLast(10).lastOrNull()
                    Card.TableRow(listOf(i.name, "${f(i, s.last().second)} (${s.last().first})", f(i, K.avg(s, 10)), prev?.let { "${f(i, it.second)} (${it.first})" } ?: "—"))
                })
                .note("World Bank yearly data, published with a lag (India by fiscal year, April–March, under the year it starts). A negative current account means India spends more abroad than it earns; reserves include gold.")
                .sources(SRC).pills("/indiaworld", "/macroclock IN", "/reserves", "/tradebal", "/fxboard")
                .json("India, World Bank yearly data: " + got.joinToString("; ") { (i, s) -> "${i.name} ${f(i, s.last().second)} in ${s.last().first} (10-year average ${f(i, K.avg(s, 10))})" } + ". Source: $SRC.")
        }
    }

    /** /macroclock [country] — the year-by-year path of an economy through growth and inflation, against its own medians. */
    object Clock : Feature {
        override val id = "macroclock"
        override val usage = "/macroclock IN"
        override val help = "Year-by-year path of growth vs inflation for India or a peer, against its own medians"
        override val group = Group.MACRO
        override val method = "World Bank open data: real GDP growth and CPI inflation for one economy, up to the last twenty years both are reported. The dashed lines are that economy's own medians " +
            "over those years, so the four corners mean faster or slower growth and hotter or cooler prices than usual for it. Countries: ${K.PEERS.joinToString(", ") { "${it.name} (${it.code})" }}."
        override val triggers = listOf(Regex("""(?i)\b(macro|investment|growth[- ]inflation) clock\b"""))
        override val visuals = listOf(
            Visual("clockpath", "Growth vs inflation path, year by year", Family.MACRO,
                "Trace how an economy moved between faster or slower growth and hotter or cooler prices", "Which phase the economy is in versus its own history",
                arg = "IN", keywords = listOf("macro clock", "growth", "inflation", "cycle", "stagflation")),
            Visual("balance", "Growth and inflation lines by year", Family.MACRO,
                "See the growth and inflation series over time side by side", "Whether growth and inflation are converging or drifting apart",
                arg = "IN", keywords = listOf("gdp growth", "inflation", "history")),
            Visual("block:table", "Recent years: growth, inflation, phase", Family.MACRO,
                "Read the last few years' figures and which corner each fell in", "Whether the latest year broke from the recent pattern", arg = "IN"),
        )

        private fun country(arg: String): K.Country? { val q = arg.trim(); if (q.isEmpty()) return K.INDIA
            return K.PEERS.firstOrNull { q.equals(it.code, true) || q.equals(it.name, true) || q.equals(it.short, true) || (q.length >= 4 && it.name.startsWith(q, true)) } }

        override suspend fun run(arg: String, f: Fetch): String {
            val c = country(arg) ?: return Card.error("Pick one of: " + K.PEERS.joinToString(", ") { "${it.name} (${it.code})" } + ".", "/macroclock IN", "/macroclock CN", "/macroclock US")
            return build(c, K.worldBank(f, listOf(c.code to K.GROWTH, c.code to K.CPI)))
        }

        private fun phase(g: Double, p: Double, gm: Double, pm: Double) = (if (g >= gm) "Faster growth" else "Slower growth") + ", " + (if (p >= pm) "hotter prices" else "cooler prices")

        fun build(c: K.Country, data: Map<Pair<String, String>, List<Pair<Int, Double>>>): String {
            val g = data[c.code to K.GROWTH]; val p = data[c.code to K.CPI]
            if (g == null || p == null) return Card.error("Couldn't read ${c.name}'s growth and inflation from the World Bank just now. Try again in a minute.", "/indiaworld")
            val pm = p.toMap()
            val pts = g.filter { it.first in pm }.takeLast(20).map { Triple(it.first, it.second, pm.getValue(it.first)) }
            if (pts.size < 5) return Card.error("The World Bank has fewer than five years with both growth and inflation for ${c.name}.", "/indiaworld")
            val gMed = K.median(pts.map { it.second }); val pMed = K.median(pts.map { it.third })
            val last = pts.last()
            val span = "${pts.first().first}–${last.first}"
            val ph = phase(last.second, last.third, gMed, pMed)
            return Card("${c.name} · growth vs inflation · $span · World Bank", "blue")
                .headline("${last.first}: growth ${lv(last.second)}, inflation ${lv(last.third)}", "$ph than ${c.name}'s $span medians (${lv(gMed)} growth, ${lv(pMed)} inflation)")
                .viz("clockpath", 290, mapOf("xLabel" to "Real GDP growth (%)", "yLabel" to "CPI inflation (%)", "unit" to "%", "xMid" to K.r2(gMed), "yMid" to K.r2(pMed),
                    "quads" to listOf("Slow · hot", "Fast · hot", "Slow · cool", "Fast · cool"), "points" to pts.map { mapOf("label" to it.first.toString(), "x" to K.r2(it.second), "y" to K.r2(it.third)) }),
                    "Each dot is a year ($span), joined in order; the ringed dot is ${last.first}. Across: real GDP growth; up: CPI inflation. Dashed lines: ${c.name}'s own medians. Tap a dot for its year.")
                .viz("balance", 210, mapOf("x" to "year", "unit" to "num", "yLabel" to "% a year", "xLabel" to "Year", "marker" to mapOf("value" to 0, "label" to ""),
                    "series" to listOf(mapOf("name" to "Real GDP growth", "color" to "blue", "points" to pts.map { listOf(it.first, K.r2(it.second)) }),
                        mapOf("name" to "CPI inflation", "color" to "saffron", "points" to pts.map { listOf(it.first, K.r2(it.third)) }))),
                    "Real GDP growth and CPI inflation by year, $span (%). Tap for a year's figures.")
                .table("Recent years", listOf("Year", "Growth", "CPI", "Phase"), pts.takeLast(8).reversed().map { (y, gv, pv) ->
                    Card.TableRow(listOf("$y", lv(gv), lv(pv), phase(gv, pv, gMed, pMed).replace("growth", "").replace(" prices", "").replace(" ,", ",").trim()))
                })
                .note("Phases are relative to ${c.name}'s own medians over $span, not to any official target, and they describe the past. World Bank data are yearly, lagged and revised" +
                    (if (c === K.INDIA) "; India is reported by fiscal year (April–March) under the year it starts." else "."))
                .sources(SRC).pills("/indiaworld", "/macroboard", *K.PEERS.filter { it !== c }.take(2).map { "/macroclock ${it.code}" }.toTypedArray())
                .json("${c.name} ${last.first}: real GDP growth ${lv(last.second)}, CPI inflation ${lv(last.third)} — ${ph.lowercase()} than its $span medians of ${lv(gMed)} and ${lv(pMed)}. Source: $SRC.")
        }
    }

    /** /reserves — India's foreign-exchange reserves by year, and how many months of imports they would pay for. */
    object Reserves : Feature {
        override val id = "reserves"
        override val usage = "/reserves"
        override val help = "India's foreign reserves by year and the months of imports they would pay for"
        override val group = Group.MACRO
        override val method = "World Bank open data for India: total reserves including gold, current US$ (FI.RES.TOTL.CD), and total reserves in months of imports (FI.RES.TOTL.MO), by year."
        override val triggers = listOf(Regex("""(?i)\b(forex|foreign exchange|fx) reserves\b"""))
        override val visuals = listOf(
            Visual("yearbars", "India's foreign reserves by year (US$ bn)", Family.MACRO,
                "See how India's foreign-exchange reserves have built up in recent years", "Whether India's reserve buffer is growing or being used",
                keywords = listOf("forex reserves", "rbi", "reserves", "india")),
            Visual("balance", "India's import cover in months, by year", Family.MACRO,
                "See how many months of imports India's reserves would pay for, year by year", "Whether the reserve buffer is keeping up with imports",
                keywords = listOf("import cover", "reserves", "external", "months")),
            Visual("block:table", "Reserves and import cover by year", Family.MACRO,
                "Read the reserve level and the months of import cover for recent years", "How the buffer changed in the latest year"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.worldBank(f, listOf(K.INDIA.code to K.RESERVES, K.INDIA.code to K.COVER)))

        fun build(data: Map<Pair<String, String>, List<Pair<Int, Double>>>): String {
            val res = data[K.INDIA.code to K.RESERVES]?.map { it.first to it.second / 1e9 }?.takeLast(20)
            if (res == null || res.size < 3) return Card.error("Couldn't read India's reserves from the World Bank just now. Try again in a minute.", "/macroboard")
            val cover = data[K.INDIA.code to K.COVER]?.takeLast(20).orEmpty()
            val coverAt = cover.toMap()
            val (y, v) = res.last(); val ten = res.dropLast(10).lastOrNull()
            fun bn(x: Double) = "$" + GlobalKit.num(x, 0) + " bn"
            fun mo(x: Double) = GlobalKit.num(x, 1) + " months"
            val c = Card("India's foreign reserves · World Bank · through $y", "blue")
                .headline("${bn(v)} at the end of $y", (ten?.let { "${bn(it.second)} in ${it.first} · " } ?: "") + (coverAt[y]?.let { "enough for ${mo(it)} of imports" } ?: "includes gold"))
                .viz("yearbars", 230, mapOf("unit" to "", "yLabel" to "Reserves (US$ bn)", "xLabel" to "Year", "avg" to K.r1(K.avg(res, 10)), "avgLabel" to "10-year average",
                    "items" to res.takeLast(7).map { mapOf("label" to it.first.toString(), "value" to Math.round(it.second)) }),
                    "India's total reserves including gold at each year-end, US$ billion, ${res.takeLast(7).first().first}–$y. Dashed: 10-year average. Tap a bar for its value.")
            if (cover.size >= 3) c.viz("balance", 210, mapOf("x" to "year", "unit" to "num", "yLabel" to "Months of imports", "xLabel" to "Year",
                "marker" to mapOf("value" to 3, "label" to "3 months, a common rule of thumb"),
                "series" to listOf(mapOf("name" to "Import cover", "color" to "blue", "points" to cover.map { listOf(it.first, K.r1(it.second)) }))),
                "How many months of imports of goods and services India's reserves would pay for, by year (${cover.first().first}–${cover.last().first}). Tap for a year's value.")
            return c.table("Reserves and import cover", listOf("Year", "Reserves", "Import cover"), res.takeLast(8).reversed().map { (yr, r) ->
                Card.TableRow(listOf("$yr", bn(r), coverAt[yr]?.let(::mo) ?: "—"))
            })
                .note("World Bank yearly figures (year-end, lagged); the Reserve Bank of India publishes weekly reserve data that is more recent. Reserves include gold, special drawing rights and the IMF position. Import cover is a rough adequacy measure; it ignores short-term debt due.")
                .sources(SRC).pills("/macroboard", "/tradebal", "/fxboard", "/indiaworld")
                .json("India's total reserves incl. gold were ${bn(v)} at the end of $y" + (ten?.let { " (${bn(it.second)} in ${it.first})" } ?: "") +
                    (coverAt[y]?.let { ", enough for ${mo(it)} of imports" } ?: "") + ". Source: $SRC.")
        }
    }

    /** /tradebal — India's current-account and goods-and-services balance by year. */
    object Trade : Feature {
        override val id = "tradebal"
        override val usage = "/tradebal"
        override val help = "India's current-account and trade balance by year, as % of GDP"
        override val group = Group.MACRO
        override val method = "World Bank open data for India: current-account balance as % of GDP (BN.CAB.XOKA.GD.ZS) and exports minus imports of goods and services as % of GDP (NE.RSB.GNFS.ZS), by year."
        override val triggers = listOf(Regex("""(?i)\b(current[- ]account|trade) (deficit|balance|surplus)\b"""))
        override val visuals = listOf(
            Visual("yearbars", "India's current-account balance by year (% of GDP)", Family.MACRO,
                "See whether India has been spending more abroad than it earns, year by year", "Whether India's external gap is widening or narrowing",
                keywords = listOf("current account deficit", "cad", "india", "external")),
            Visual("balance", "Current account vs goods-and-services balance", Family.MACRO,
                "Compare India's trade gap with its overall current account over the years", "How much remittances and income offset the trade gap",
                keywords = listOf("trade deficit", "current account", "remittances", "india")),
            Visual("block:table", "India: current account and trade balance by year", Family.MACRO,
                "Read the current account and the goods-and-services balance side by side", "Whether trade or other flows drive the gap"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.worldBank(f, listOf(K.INDIA.code to K.CURRENT, K.INDIA.code to K.TRADE)))

        fun build(data: Map<Pair<String, String>, List<Pair<Int, Double>>>): String {
            val ca = data[K.INDIA.code to K.CURRENT]?.takeLast(20)
            if (ca == null || ca.size < 3) return Card.error("Couldn't read India's current-account balance from the World Bank just now. Try again in a minute.", "/macroboard")
            val tradeList = data[K.INDIA.code to K.TRADE].orEmpty().filter { t -> t.first >= ca.first().first }
            val trade = tradeList.toMap()
            val (y, v) = ca.last(); val avg = K.avg(ca, 10)
            val gap = trade[y]?.let { v - it }
            val c = Card("India's current account · % of GDP · World Bank · through $y", "blue")
                .headline("${pp(v)} of GDP in $y", "10-year average ${pp(avg)}" + (trade[y]?.let { " · goods & services ${pp(it)}" } ?: "") + " · minus = more paid abroad than earned", if (v < 0) "warn" else "")
                .viz("yearbars", 230, mapOf("unit" to "%", "yLabel" to "Current account (% of GDP)", "xLabel" to "Year", "avg" to K.r2(avg), "avgLabel" to "10-year average",
                    "items" to ca.takeLast(12).map { mapOf("label" to it.first.toString(), "value" to K.r1(it.second)) }),
                    "India's current-account balance each year as % of GDP, ${ca.takeLast(12).first().first}–$y; below zero = deficit. Dashed: 10-year average. Tap a bar for its value.")
            if (tradeList.size >= 3) c.viz("balance", 220, mapOf("x" to "year", "unit" to "num", "yLabel" to "% of GDP", "xLabel" to "Year", "marker" to mapOf("value" to 0, "label" to "Balanced"),
                "series" to listOf(mapOf("name" to "Current account", "color" to "blue", "points" to ca.map { listOf(it.first, K.r2(it.second)) }),
                    mapOf("name" to "Goods & services", "color" to "saffron", "points" to tradeList.map { listOf(it.first, K.r2(it.second)) }))),
                "Current-account balance and exports minus imports of goods and services, each as % of GDP, by year. The gap between them is mostly remittances and income from abroad.")
            return c.table("India by year (% of GDP)", listOf("Year", "Current account", "Goods & services"), ca.takeLast(8).reversed().map { (yr, cv) ->
                Card.TableRow(listOf("$yr", pp(cv), trade[yr]?.let(::pp) ?: "—"), listOf("", if (cv < 0) "down" else "up", trade[yr]?.let { if (it < 0) "down" else "up" } ?: ""))
            })
                .note("The current account adds income and transfers (such as remittances) to trade in goods and services. World Bank yearly figures are lagged; India is reported by fiscal year (April–March) under the year it starts.")
                .sources(SRC).pills("/macroboard", "/reserves", "/fxboard", "/indiaworld")
                .json("India's current-account balance was ${pp(v)} of GDP in $y (10-year average ${pp(avg)})" + (trade[y]?.let { "; goods and services balance ${pp(it)}" } ?: "") +
                    (gap?.let { "; the difference (mainly remittances and income) came to ${K.signed(it, 1)} points of GDP" } ?: "") + ". Source: $SRC.")
        }
    }

    val ALL: List<Feature> = listOf(World, Board, Clock, Reserves, Trade)
}

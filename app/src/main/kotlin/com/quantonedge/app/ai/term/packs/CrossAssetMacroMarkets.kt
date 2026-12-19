package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.GlobalKit
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.pow
import com.quantonedge.app.ai.term.packs.CrossAssetMacroKit as K

/** Quote-feed commands of the cross-asset pack: asset classes in rupees, world indices, the rupee, gold, metals and risk gauges. */
internal object CrossAssetMacroMarkets {
    private const val WEEKS = 53

    /** /assetquilt — calendar-year returns of seven asset classes in rupees, ranked each year. */
    object Quilt : Feature {
        override val id = "assetquilt"
        override val usage = "/assetquilt"
        override val help = "Calendar-year returns of seven asset classes in rupees, ranked best to worst each year"
        override val group = Group.MACRO
        override val method = "Weekly closes over five years from the quote feed: Nifty 50, gold, silver and Brent futures, USD/INR, the S&P 500 and bitcoin. " +
            "Dollar prices are turned into rupees with the same week's USD/INR. A year's return runs from the last weekly close of one year to the last of the next (weeks are dated by their Monday, " +
            "so a year's last week can close on 1 or 2 January); the current year runs to the latest close. " +
            "Price only: no dividends, interest, costs or taxes."
        override val triggers = listOf(Regex("""(?i)\b(asset[- ]class(es)? returns?|periodic table of (returns|investments)|returns? quilt)\b"""))
        val ASSETS = listOf(K.NIFTY, K.GOLD, K.SILVER, K.BRENT, K.DOLLAR, K.SPX, K.BTC)
        override val visuals = listOf(
            Visual("quilt", "Asset-class returns quilt by year, in rupees", Family.CROSS_ASSET,
                "See which asset class led or lagged in each calendar year, measured in rupees", "Whether last year's leader tends to stay on top",
                keywords = listOf("asset classes", "calendar year", "quilt", "gold", "nifty", "bitcoin")),
            Visual("divbars", "Compound yearly return by asset class (₹)", Family.CROSS_ASSET,
                "Compare how fast each asset class has compounded in rupees over full calendar years", "Which assets have grown most over the long run",
                keywords = listOf("cagr", "long term", "asset classes", "compounding")),
            Visual("block:table", "Best, worst and up-years per asset class", Family.CROSS_ASSET,
                "Read each asset's best year, worst year and how often it ended a year higher", "How bumpy each asset's ride has been"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, ASSETS.map { it.symbol } + K.USDINR, "5y", "1wk"), f.today)

        private class Yearly(val line: K.Line, val ret: Map<Int, Double>)

        fun build(charts: Map<String, String>, today: LocalDate): String {
            val lines = ASSETS.mapNotNull { K.line(it, charts) }
            if (lines.size < 3) return Card.error("Couldn't load five years of weekly prices from the quote feed just now. Try again in a minute.", "/crossasset")
            val latest = lines.maxOf { it.t.last() }
            val partial = latest.year == today.year
            val ys = lines.map { l ->
                val ends = l.t.indices.groupBy { l.t[it].year }.mapValues { (_, idx) -> idx.last() }
                Yearly(l, ends.keys.mapNotNull { y ->
                    val a = ends[y - 1]?.takeIf { K.yearEnd(l.t[it]) } ?: return@mapNotNull null
                    val b = ends.getValue(y).takeIf { K.yearEnd(l.t[it]) || y == latest.year } ?: return@mapNotNull null
                    y to (l.v[b] / l.v[a] - 1) * 100
                }.toMap())
            }
            val years = (latest.year downTo latest.year - 9).filter { y -> ys.count { y in it.ret } >= 3 }
            if (years.size < 2) return Card.error("Not enough yearly history in the quote feed to rank asset classes.", "/crossasset")
            val full = years.filter { !(partial && it == latest.year) }.sorted()
            val idx = ASSETS.associateWith { a -> ys.firstOrNull { it.line.asset === a } }
            fun ranked(y: Int) = ys.filter { y in it.ret }.sortedByDescending { it.ret.getValue(y) }
            val rows = years.map { y -> mapOf("label" to y.toString(), "partial" to (partial && y == latest.year), "values" to ASSETS.map { a -> idx[a]?.ret?.get(y)?.let(K::r1) }) }

            // compound return over the full calendar years every asset was in the window for
            val first = full.first(); val last = full.last()
            val cagr = ys.mapNotNull { y -> if (full.all { it in y.ret }) y to (full.fold(1.0) { acc, yr -> acc * (1 + y.ret.getValue(yr) / 100) }.pow(1.0 / full.size) - 1) * 100 else null }
                .sortedByDescending { it.second }
            // did the leader of one year stay in the top three the next?
            val pairs = full.zipWithNext().filter { (a, b) -> ranked(a).size >= 3 && ranked(b).size >= 3 }
            val stayed = pairs.count { (a, b) -> ranked(b).take(3).any { it === ranked(a).first() } }

            val now = ranked(years.first()); val lead = now.first()
            val nifty = now.indexOfFirst { it.line.asset === K.NIFTY }
            val yrWord = if (partial && years.first() == latest.year) "${years.first()} so far" else "${years.first()}"
            val c = Card("Asset classes in rupees · calendar years ${years.last()}–${years.first()}", "violet")
                .headline("${lead.line.asset.name} leads $yrWord at ${N.pct(lead.ret.getValue(years.first()))}",
                    (if (nifty >= 0) "Nifty 50 ranks ${nifty + 1} of ${now.size} · " else "") + "a year's leader stayed in the next year's top three $stayed of ${pairs.size} times",
                    N.tone(lead.ret.getValue(years.first())))
                .viz("quilt", (24 + years.size * 29).coerceAtMost(320), mapOf("unit" to "%", "yLabel" to "Year", "xLabel" to "Best → worst", "focus" to 0,
                    "assets" to ASSETS.map { mapOf("name" to it.name, "short" to it.short, "color" to it.color) }, "rows" to rows),
                    "Each row is a calendar year (newest on top${if (partial) ", * = so far" else ""}); its assets are ordered from the best return on the left to the worst on the right, in rupees. Faded tiles lost money. Nifty is outlined; tap any tile to outline that asset instead.")
            if (cagr.size >= 2) c.viz("divbars", 40 + cagr.size * 26, mapOf("unit" to "%", "digits" to 1, "xLabel" to "Compound return a year (₹, %)", "yLabel" to "Asset",
                "items" to cagr.map { (y, v) -> mapOf("label" to y.line.asset.name.replace(" (₹)", ""), "value" to K.r1(v), "note" to "end-${first - 1} to end-$last") }),
                "Compound yearly return in rupees from the end of ${first - 1} to the end of $last (${full.size} full years), price only.")
            return c.table("Each asset's calendar years (${full.first()}–${full.last()})", listOf("Asset", "Best", "Worst", "Up years"), ys.filter { y -> full.any { it in y.ret } }.map { y ->
                val r = y.ret.filterKeys { it in full }
                val best = r.maxBy { it.value }; val worst = r.minBy { it.value }
                Card.TableRow(listOf(y.line.asset.name, "${N.pct(best.value, 0)} (${best.key})", "${N.pct(worst.value, 0)} (${worst.key})", "${r.count { it.value > 0 }} of ${r.size}"),
                    listOf("", "up", "down", ""), action = action(y.line.asset))
            })
                .note("Years are measured between last weekly closes. Rupee returns for an Indian holder, price only: gold, silver, crude and the S&P 500 are dollar prices times USD/INR; Nifty 50 excludes dividends; crude is the front-month Brent future, which an investor cannot hold for years without rolling costs. Past years say nothing certain about the next.")
                .sources(K.SOURCE).pills("/crossasset", "/goldinr", "/assetcorr", "/fxboard")
                .json("Calendar-year returns in rupees, ${years.last()}–$yrWord: ${lead.line.asset.name} leads $yrWord at ${N.pct(lead.ret.getValue(years.first()))}" +
                    (if (nifty >= 0) ", Nifty 50 ranks ${nifty + 1} of ${now.size}" else "") + ". " +
                    (if (cagr.isNotEmpty()) "Compound yearly return end-${first - 1} to end-$last: " + cagr.joinToString(", ") { "${it.first.line.asset.name} ${N.pct(it.second)}" } + ". " else "") +
                    "A year's leader stayed in the next year's top three $stayed of ${pairs.size} times. Source: ${K.SOURCE}.")
        }
    }

    private fun action(a: K.Asset) = when (a) { K.GOLD -> "/goldinr"; K.SILVER, K.COPPER -> "/metals"; K.DOLLAR -> "/fxboard"; K.SPX, K.NIFTY -> "/globalheat"; else -> "/crossasset" }

    /** /crossasset — eight assets in rupees over 52 weeks: paths on one scale, return against swing, and the falls. */
    object Board : Feature {
        override val id = "crossasset"
        override val usage = "/crossasset"
        override val help = "Eight asset classes in rupees over one year: paths on one scale, return vs swing, falls"
        override val group = Group.MACRO
        override val method = "Weekly closes over two years from the quote feed; the last 53 weekly closes (52 weeks) are used. Dollar prices are turned into rupees with the same week's USD/INR. " +
            "Volatility is the standard deviation of weekly returns × √52. The fall is the deepest drop from a running peak within the 52 weeks. Price only."
        override val triggers = listOf(Regex("""(?i)\bcross[- ]asset (returns?|performance|board|view)\b"""))
        val ASSETS = listOf(K.NIFTY, K.SPX, K.GOLD, K.SILVER, K.COPPER, K.BRENT, K.DOLLAR, K.BTC)
        override val visuals = listOf(
            Visual("smallmult", "One-year paths of eight assets in rupees", Family.CROSS_ASSET,
                "Compare how equities, metals, crude, the dollar and bitcoin moved this year, on one scale", "Which asset classes are trending and which are falling",
                keywords = listOf("cross asset", "asset classes", "one year", "gold", "crude", "dollar")),
            Visual("scatter", "Return against swing over one year (₹)", Family.CROSS_ASSET,
                "See which assets paid for their volatility over the past year", "Which assets gave the most return per unit of swing",
                keywords = listOf("risk return", "volatility", "asset classes")),
            Visual("block:table", "1M, 3M, 1Y returns and fall from high", Family.CROSS_ASSET,
                "Read each asset's recent returns and how far it sits below its 52-week high", "Which asset to look at more closely next"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, ASSETS.map { it.symbol } + K.USDINR, "2y", "1wk"))

        fun build(charts: Map<String, String>): String {
            val lines = ASSETS.mapNotNull { a -> K.line(a, charts)?.tail(WEEKS)?.takeIf { it.size >= 27 } }
            if (lines.size < 3) return Card.error("Couldn't load a year of weekly prices for the asset classes from the quote feed just now. Try again in a minute.", "/assetquilt")
            val asOf = K.asOf(charts[K.NIFTY.symbol].orEmpty()) ?: lines.maxOf { it.t.last() }
            val byRet = lines.sortedByDescending { it.change(WEEKS) }
            val best = byRet.first(); val worst = byRet.last()
            val nifty = lines.firstOrNull { it.asset === K.NIFTY }
            return Card("Asset classes in rupees · 52 weeks to ${GlobalKit.date(asOf)}", "violet")
                .headline("${best.asset.name} ${N.pct(best.change(WEEKS))} in a year", "Weakest: ${worst.asset.name} ${N.pct(worst.change(WEEKS))}" +
                    (nifty?.let { " · Nifty 50 ${N.pct(it.change(WEEKS))}" } ?: ""), N.tone(best.change(WEEKS)))
                .viz("smallmult", 36 + ((lines.size + 1) / 2) * 66, mapOf("cols" to 2, "shared" to true, "ref" to 0, "unit" to "%", "yLabel" to "Change since a year ago (₹, %)",
                    "items" to lines.map { l -> mapOf("label" to l.asset.name.replace(" (₹)", ""), "t" to l.t.map { it.toString() }, "v" to l.v.map { K.r1((it / l.v.first() - 1) * 100) },
                        "value" to N.pct(l.change(WEEKS)), "tone" to N.tone(l.change(WEEKS)), "suffix" to "%", "digits" to 1) }),
                    "Each panel: weekly closes in rupees as % change from 52 weeks ago, all on the same scale (dashed line = no change). Tap a panel for a week's figure.")
                .viz("scatter", 260, mapOf("xLabel" to "Volatility (annualised, %)", "yLabel" to "1-year return (₹, %)", "xUnit" to "%", "yUnit" to "%", "xShort" to "Volatility", "yShort" to "Return",
                    "points" to lines.map { l -> mapOf("label" to l.asset.short, "x" to K.r1(l.vol(52)), "y" to K.r1(l.change(WEEKS)), "color" to if (l.change(WEEKS) >= 0) "green" else "red",
                        "note" to "Deepest fall in the year ${N.pct(l.maxFall())}") }),
                    "Each dot is an asset: across, how much its weekly price swung (annualised); up, its 52-week return in rupees. Tap a dot for its figures.")
                .table("Returns in rupees (sorted by 1 year)", listOf("Asset", "1M", "3M", "1Y", "Off high"), byRet.map { l ->
                    Card.TableRow(listOf(l.asset.name.replace(" (₹)", ""), N.pct(l.change(4)), N.pct(l.change(13)), N.pct(l.change(WEEKS)), N.pct(l.offHigh())),
                        listOf("", N.tone(l.change(4)), N.tone(l.change(13)), N.tone(l.change(WEEKS)), if (l.offHigh() < -10) "down" else ""), action = action(l.asset), highlight = l.asset === K.NIFTY)
                })
                .note("All in rupees, price only: dollar-quoted assets are converted with USD/INR, so a weaker rupee lifts them. 1M = 4 weeks, 3M = 13 weeks, 1Y = 52 weeks of weekly closes. Crude and metals are front-month futures.")
                .sources(K.SOURCE).pills("/assetquilt", "/assetcorr", "/riskmeter", "/goldinr", "/globalheat")
                .json("Over the 52 weeks to ${GlobalKit.date(asOf)}, in rupees: " + byRet.joinToString(", ") { "${it.asset.name} ${N.pct(it.change(WEEKS))}" } +
                    ". Most volatile: ${lines.maxBy { it.vol(52) }.asset.name} (${K.r1(lines.maxBy { it.vol(52) }.vol(52))}% annualised). Source: ${K.SOURCE}.")
        }
    }

    /** /assetcorr — how the asset classes move together, week by week, and whether that changed from the year before. */
    object Corr : Feature {
        override val id = "assetcorr"
        override val usage = "/assetcorr"
        override val help = "How Nifty, gold, silver, crude, the dollar, the S&P 500 and bitcoin move together, in rupees"
        override val group = Group.MACRO
        override val method = "Correlation of weekly returns in rupees over the latest 52 weeks, from the quote feed (dollar prices × same-week USD/INR). Weekly rather than daily " +
            "returns, because Indian, European and US markets close at different hours. The rolling lines use the 26 weekly returns up to each week, over two years of data."
        override val triggers = listOf(Regex("""(?i)\b(asset|cross[- ]asset) correlations?\b"""), Regex("""(?i)\bdoes gold (hedge|diversify)\b"""))
        val ASSETS = listOf(K.NIFTY, K.SPX, K.GOLD, K.SILVER, K.BRENT, K.DOLLAR, K.BTC)
        override val visuals = listOf(
            Visual("heatgrid", "Correlation grid of asset classes in rupees", Family.CROSS_ASSET,
                "See which asset classes rise and fall together week to week, in rupees", "Which pairings actually spread risk and which do not",
                keywords = listOf("correlation", "diversification", "gold", "nifty", "hedge")),
            Visual("balance", "Nifty's rolling 26-week correlation with four assets", Family.CROSS_ASSET,
                "Check whether Nifty's links to the S&P 500, gold, crude and the dollar held steady or shifted", "Whether a diversifier can still be relied on",
                keywords = listOf("rolling correlation", "regime", "nifty", "gold")),
            Visual("block:table", "Most and least connected asset pairs", Family.CROSS_ASSET,
                "Read the pairs that moved most together and most apart this year", "Which pair to study for diversification"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, ASSETS.map { it.symbol } + K.USDINR, "2y", "1wk"))

        private const val ROLL = 27

        fun build(charts: Map<String, String>): String {
            val lines = ASSETS.mapNotNull { a -> K.line(a, charts)?.takeIf { it.size >= 30 } }
            if (lines.size < 3) return Card.error("Couldn't load enough weekly prices from the quote feed to work out correlations. Try again in a minute.", "/crossasset")
            val now = lines.map { it.tail(WEEKS) }
            val grid = now.map { a -> now.map { b -> if (a === b) 1.0 else K.corr(a, b)?.let(K::r2) } }
            val pairs = now.indices.flatMap { i -> (i + 1 until now.size).mapNotNull { j -> grid[i][j]?.let { Triple(now[i], now[j], it) } } }
            if (pairs.isEmpty()) return Card.error("The weekly price histories did not overlap enough to compare.", "/crossasset")
            val nifty = lines.firstOrNull { it.asset === K.NIFTY }?.tail(2 * WEEKS)
            val rolling = if (nifty == null || nifty.size < ROLL + 10) emptyList() else listOf(K.SPX to "violet", K.GOLD to "saffron", K.BRENT to "pink", K.DOLLAR to "blue").mapNotNull { (a, col) ->
                val other = lines.firstOrNull { it.asset === a } ?: return@mapNotNull null
                val pts = (ROLL - 1 until nifty.size).mapNotNull { e -> K.corr(K.Line(nifty.asset, nifty.t.subList(e - ROLL + 1, e + 1), nifty.v.subList(e - ROLL + 1, e + 1)), other)?.let { listOf(nifty.t[e].toString(), K.r2(it)) } }
                if (pts.size < 10) null else mapOf("name" to a.short, "color" to col, "points" to pts)
            }
            val sorted = pairs.sortedBy { it.third }
            val low = sorted.first(); val high = sorted.last()
            val withNifty = pairs.filter { it.first.asset === K.NIFTY || it.second.asset === K.NIFTY }.sortedByDescending { it.third }
            fun name(p: Triple<K.Line, K.Line, Double>) = "${p.first.asset.short} & ${p.second.asset.short}"
            val asOf = now.maxOf { it.t.last() }
            val c = Card("Asset correlations in rupees · weekly · 52 weeks to week of ${GlobalKit.day(asOf)}", "violet")
                .headline(withNifty.maxByOrNull { abs(it.third) }?.let { p -> "Nifty's strongest link: ${(if (p.first.asset === K.NIFTY) p.second else p.first).asset.short}, r ${K.signed(p.third)}" +
                    if (p.third < 0) " (moved apart)" else " (moved together)" } ?: "Most tied: ${name(high)} (r ${K.signed(high.third)})",
                    "Most tied pair: ${name(high)} (r ${K.signed(high.third)}) · r runs from −1 (opposite) to +1 (together)")
                .viz("heatgrid", 96 + now.size * 28, mapOf("rows" to now.map { it.asset.short }, "cols" to now.map { it.asset.short }, "cells" to grid, "min" to -1, "max" to 1,
                    "unit" to "correlation", "digits" to 2, "xLabel" to "Asset", "yLabel" to "Asset"),
                    "Correlation of weekly returns in rupees over 52 weeks: saffron = moved together, blue = moved apart, grey = little link. Tap a cell for the pair.")
            if (rolling.isNotEmpty()) c.viz("balance", 230, mapOf("x" to "date", "unit" to "num", "yLabel" to "Correlation with Nifty (r)", "xLabel" to "Week",
                "marker" to mapOf("value" to 0, "label" to "No link"), "series" to rolling),
                "Nifty 50's correlation with each asset over the 26 weeks up to each week, in rupees: above 0 = moved together, below = apart. Tap for a week's values.")
            val list = (sorted.take(3) + sorted.takeLast(3).reversed()).distinct()
            return c.table("Pairs that moved most apart and most together", listOf("Pair", "r", "Reading"), list.map { p ->
                Card.TableRow(listOf(name(p), K.signed(p.third), when { p.third <= -0.2 -> "Moved apart"; p.third < 0.2 -> "Little link"; p.third < 0.5 -> "Some link"; else -> "Moved together" }),
                    listOf("", if (p.third < 0) "blue" else "warn", ""))
            })
                .note("Correlation measures how often two weekly moves had the same direction and size; it is not cause, and it changes over time (see the rolling lines). Returns are in rupees, so a weaker rupee lifts every dollar asset together.")
                .sources(K.SOURCE).pills("/crossasset", "/assetquilt", "/riskmeter", "/goldinr")
                .json("Weekly return correlations in rupees, 52 weeks to the week of ${GlobalKit.date(asOf)}: most together ${name(high)} r ${K.signed(high.third)}, most apart ${name(low)} r ${K.signed(low.third)}. " +
                    "Nifty 50 with: " + withNifty.joinToString(", ") { "${(if (it.first.asset === K.NIFTY) it.second else it.first).asset.short} ${K.signed(it.third)}" } + ". Source: ${K.SOURCE}.")
        }
    }

    /** /globalheat — nine world stock indices across six look-back periods, and how far each sits below its 52-week high. */
    object Heat : Feature {
        override val id = "globalheat"
        override val usage = "/globalheat"
        override val help = "Nine world stock indices over 1 week to 2 years as a heat grid, and distance from 1-year highs"
        override val group = Group.MACRO
        override val method = "Weekly closes over two years from the quote feed, in each market's own currency. Periods are counted in weekly closes: 1M = 4 weeks, 3M = 13, 6M = 26, 1Y = 52, 2Y = 104. " +
            "Distance from high compares the latest close with the highest weekly close of the last 52 weeks."
        override val triggers = listOf(Regex("""(?i)\b(world|global) (indices|markets?) (heat ?map|returns?|performance)\b"""))
        private class Market(val symbol: String, val code: String, val name: String)
        private val MARKETS = listOf(Market("^NSEI", "IN", "Nifty 50"), Market("^GSPC", "US", "S&P 500"), Market("^IXIC", "US·N", "Nasdaq"), Market("^FTSE", "UK", "FTSE 100"),
            Market("^GDAXI", "DE", "DAX"), Market("^N225", "JP", "Nikkei 225"), Market("^HSI", "HK", "Hang Seng"), Market("000001.SS", "CN", "Shanghai"), Market("^KS11", "KR", "KOSPI"))
        val SYMBOLS get() = MARKETS.map { it.symbol }
        private val PERIODS = listOf("1W" to 1, "1M" to 4, "3M" to 13, "6M" to 26, "1Y" to 52, "2Y" to 104)
        override val visuals = listOf(
            Visual("matrix", "World indices heat grid, 1 week to 2 years", Family.CROSS_ASSET,
                "Compare India's stock market with eight others over six look-back periods at once", "Whether India is leading or lagging the world, and since when",
                keywords = listOf("world markets", "global indices", "heat map", "nifty vs world")),
            Visual("divbars", "World indices: distance from 1-year high", Family.CROSS_ASSET,
                "See which markets are near their highs and which are in a deep fall", "Which markets are in drawdown and which are at highs",
                keywords = listOf("drawdown", "52 week high", "world markets")),
            Visual("block:table", "World indices ranked by one-year return", Family.CROSS_ASSET,
                "Read each market's level, month and year change in its own currency", "Which market to look at next"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, SYMBOLS, "2y", "1wk"))

        fun build(charts: Map<String, String>): String {
            val ls = MARKETS.mapNotNull { m -> K.raw(m.symbol, m.name, charts)?.takeIf { it.size >= 14 }?.let { m to it } }
            if (ls.size < 3) return Card.error("Couldn't load world index prices from the quote feed just now. Try again in a minute, or /global for today's moves.", "/global")
            fun ch(l: K.Line, w: Int) = if (l.size > w) l.change(w) else null
            val ranked = ls.sortedByDescending { ch(it.second, 52) ?: Double.NEGATIVE_INFINITY }
            val india = ranked.indexOfFirst { it.first.code == "IN" }
            val lead = ranked.first(); val lag = ranked.last()
            val asOf = ls.maxOf { K.asOf(charts[it.first.symbol].orEmpty()) ?: it.second.t.last() }
            val off = ls.map { (m, l) -> m to l.tail(WEEKS).offHigh() }.sortedByDescending { it.second }
            val y1 = { l: K.Line -> ch(l, 52)?.let(N::pct) ?: "—" }
            return Card("World stock indices · own currencies · weekly closes to ${GlobalKit.date(asOf)}", "blue")
                .headline(if (india >= 0) "Nifty 50 ranks ${india + 1} of ${ls.size} over one year (${y1(ranked[india].second)})" else "${lead.first.name} leads over one year (${y1(lead.second)})",
                    "Leader ${lead.first.name} ${y1(lead.second)} · laggard ${lag.first.name} ${y1(lag.second)}", if (india >= 0) N.tone(ch(ranked[india].second, 52) ?: 0.0) else "")
                .viz("matrix", 40 + ranked.size * 26 + 34, mapOf("cols" to PERIODS.map { it.first }, "unit" to "%", "xLabel" to "Period", "yLabel" to "Market",
                    "rows" to ranked.map { (m, l) -> mapOf("label" to m.code, "values" to PERIODS.map { (_, w) -> ch(l, w)?.let(K::r1) }) }),
                    "Rows: markets, ranked by 1-year return (IN Nifty 50, US S&P 500, US·N Nasdaq, UK FTSE 100, DE DAX, JP Nikkei 225, HK Hang Seng, CN Shanghai, KR KOSPI). Columns: % change over each period in local currency. Tap a cell for the exact figure.")
                .viz("divbars", 40 + off.size * 24, mapOf("unit" to "%", "digits" to 1, "xLabel" to "Below 52-week high (%)", "yLabel" to "Market", "legend" to listOf("", "Below its high", "At its high"),
                    "items" to off.map { (m, v) -> mapOf("label" to m.name, "value" to K.r1(v), "tone" to if (v >= -0.05) "flat" else "down") }),
                    "How far each index's latest weekly close is below its highest weekly close of the past 52 weeks (0 = at the high).")
                .table("Ranked by 1-year change (own currency)", listOf("Market", "Last", "1M", "1Y"), ranked.map { (m, l) ->
                    Card.TableRow(listOf(m.name, GlobalKit.num(l.last, 0), ch(l, 4)?.let(N::pct) ?: "—", y1(l)),
                        listOf("", "", N.tone(ch(l, 4) ?: 0.0), N.tone(ch(l, 52) ?: 0.0)), highlight = m.code == "IN")
                })
                .note("Each index is in its own currency, so a rupee investor in a foreign market also gains or loses the currency move (see /fxboard). Markets close at different hours; weekly closes line them up week by week.")
                .sources(K.SOURCE).pills("/global", "/fxboard", "/crossasset", "/indiaworld")
                .json("World indices, local currency, weekly closes to ${GlobalKit.date(asOf)}: 1-year change " + ranked.joinToString(", ") { "${it.first.name} ${y1(it.second)}" } +
                    ". Nearest its 52-week high: ${off.first().first.name} (${N.pct(off.first().second)}); furthest: ${off.last().first.name} (${N.pct(off.last().second)}). Source: ${K.SOURCE}.")
        }
    }

    /** /fxboard — the rupee against six currencies over a year, as a strength index, plus the last three months. */
    object Fx : Feature {
        override val id = "fxboard"
        override val usage = "/fxboard"
        override val help = "The rupee's strength against USD, EUR, GBP, JPY, SGD and AED over a year and three months"
        override val group = Group.MACRO
        override val method = "Weekly closes over two years from the quote feed (rupees per unit of each currency; the yen per 100). The rupee's strength index is the rate 52 weeks ago " +
            "divided by the rate in each week × 100, so below 100 means the rupee buys less of that currency than a year ago. The dollar index (DXY) is shown for context."
        override val triggers = listOf(Regex("""(?i)\brupee (strength|against (major|all|other) currencies|vs (major|world) currencies)\b"""))
        private class Cur(val symbol: String, val code: String, val name: String, val color: String, val scale: Double = 1.0)
        private val CURS = listOf(Cur("USDINR=X", "USD", "US dollar", "blue"), Cur("EURINR=X", "EUR", "Euro", "violet"), Cur("GBPINR=X", "GBP", "British pound", "saffron"),
            Cur("JPYINR=X", "JPY", "Japanese yen (100)", "pink", 100.0), Cur("SGDINR=X", "SGD", "Singapore dollar", "muted"), Cur("AEDINR=X", "AED", "UAE dirham", "green"))
        const val DXY = "DX-Y.NYB"
        val SYMBOLS get() = CURS.map { it.symbol } + DXY
        override val visuals = listOf(
            Visual("multiline", "Rupee strength index vs five currencies, 1 year", Family.CROSS_ASSET,
                "See how much the rupee gained or lost against major currencies over the past year", "Which currency the rupee has weakened against most",
                keywords = listOf("rupee", "currency", "forex", "usd inr", "euro", "yen")),
            Visual("divbars", "Rupee change vs each currency, last 3 months", Family.CROSS_ASSET,
                "Check the rupee's most recent direction against each currency", "Whether the rupee's recent move is broad or against one currency",
                keywords = listOf("rupee", "3 months", "currency")),
            Visual("block:table", "Rupee rates with 3-month and 1-year change", Family.CROSS_ASSET,
                "Read the current rate and the rupee's change against each currency", "Which rate matters for your spending or remittance"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, SYMBOLS, "2y", "1wk"))

        fun build(charts: Map<String, String>): String {
            val ls = CURS.mapNotNull { c -> K.keyed(charts[c.symbol].orEmpty())?.takeIf { it.size >= 14 }?.let { c to it } }
            val usd = ls.firstOrNull { it.first.code == "USD" } ?: return Card.error("Couldn't load the rupee's exchange rates from the quote feed just now. Try again in a minute.", "/fx")
            val t = usd.second.keys.toList().takeLast(WEEKS)
            fun rupee(m: Map<LocalDate, Double>, back: Int): Double? { val k = m.keys.toList(); if (k.size <= back) return null; return (m.getValue(k[k.size - 1 - back]) / m.getValue(k.last()) - 1) * 100 }
            val y1 = ls.associate { (c, m) -> c.code to rupee(m, minOf(WEEKS - 1, m.size - 1))!! }
            val m3 = ls.mapNotNull { (c, m) -> rupee(m, 13)?.let { c to it } }.sortedByDescending { it.second }
            val dxy = K.keyed(charts[DXY].orEmpty())?.let { m -> val k = m.keys.toList().takeLast(WEEKS); (m.getValue(k.last()) / m.getValue(k.first()) - 1) * 100 }
            val asOf = K.asOf(charts[usd.first.symbol].orEmpty()) ?: t.last()
            val strongest = y1.maxBy { it.value }; val weakest = y1.minBy { it.value }
            val usdY = y1.getValue("USD")
            return Card("Rupee vs six currencies · weekly · to ${GlobalKit.date(asOf)}", "blue")
                .headline("Rupee ${N.pct(usdY)} against the US dollar in a year", "Best vs ${strongest.key} ${N.pct(strongest.value)} · worst vs ${weakest.key} ${N.pct(weakest.value)}" +
                    (dxy?.let { " · dollar index ${N.pct(it)}" } ?: ""), N.tone(usdY))
                .viz("multiline", 250, mapOf("t" to t.map { it.toString() }, "base" to 100, "yLabel" to "Rupee strength (100 = a year ago)", "xLabel" to "Week",
                    "series" to ls.filter { it.first.code != "AED" }.map { (c, m) -> val start = t.firstNotNullOfOrNull { m[it] }
                        mapOf("name" to c.code, "color" to c.color, "v" to t.map { k -> m[k]?.let { v -> if (start == null) null else K.r1(start / v * 100) } }) }),
                    "What a rupee buys of each currency, indexed to 100 one year ago: below 100 = rupee weaker against it. Tap for a week's figures. (AED is pegged to the dollar and tracks USD.)")
                .viz("divbars", 40 + m3.size * 26, mapOf("unit" to "%", "digits" to 2, "xLabel" to "Rupee change over 13 weeks (%)", "yLabel" to "Against", "legend" to listOf("Rupee stronger", "Rupee weaker"),
                    "items" to m3.map { (c, v) -> mapOf("label" to c.code, "value" to K.r2(v), "note" to c.name) }),
                    "The rupee's change against each currency over the last 13 weekly closes; positive = the rupee buys more of it.")
                .table("Rupees per unit · rupee's change", listOf("Currency", "Rate", "3M", "1Y"), ls.map { (c, m) ->
                    val r3 = rupee(m, 13)
                    Card.TableRow(listOf(c.code, "₹" + GlobalKit.num(m.lastEntry().value * c.scale), r3?.let(N::pct) ?: "—", N.pct(y1.getValue(c.code))), listOf("", "", N.tone(r3 ?: 0.0), N.tone(y1.getValue(c.code))))
                })
                .note("Changes are the rupee's own: −2% means a rupee buys 2% less of that currency, so that currency costs 2% more in rupees. " +
                    (dxy?.let { "Over the same 52 weeks the dollar index (against six rich-world currencies, not the rupee) moved ${N.pct(it)}. " } ?: "") +
                    "Indicative mid-market rates; banks and cards add a spread.")
                .sources(K.SOURCE).pills("/fx", "/goldinr", "/globalheat", "/riskmeter")
                .put("usdinr", K.r2(usd.second.lastEntry().value))
                .json("Over the 52 weeks to ${GlobalKit.date(asOf)} the rupee moved: " + ls.joinToString(", ") { "${it.first.code} ${N.pct(y1.getValue(it.first.code))}" } +
                    " (negative = rupee weaker). USD/INR ₹${GlobalKit.num(usd.second.lastEntry().value)}." + (dxy?.let { " Dollar index 1 year ${N.pct(it)}." } ?: "") + " Source: ${K.SOURCE}.")
        }
    }

    /** /goldinr — gold in rupees split into the dollar gold price and the rupee, year by year. */
    object Gold : Feature {
        override val id = "goldinr"
        override val usage = "/goldinr"
        override val help = "Gold in rupees year by year, split into the dollar gold price and the rupee's move"
        override val group = Group.FUNDS
        override val method = "Weekly closes over five years from the quote feed: the COMEX gold future (US$ per troy ounce) and USD/INR. Gold in rupees = gold in dollars × USD/INR of the same week. " +
            "A year runs from the last weekly close of one year to the last of the next; the current year runs to the latest close. (1 + gold ₹) = (1 + gold $) × (1 + USD/INR)."
        override val triggers = listOf(Regex("""(?i)\bgold (in|vs) (rupees?|inr|dollars?)\b"""), Regex("""(?i)\b(rupee|currency) (effect|impact) on gold\b"""))
        override val visuals = listOf(
            Visual("groupbars", "Gold's yearly change: in dollars, the rupee, in rupees", Family.CROSS_ASSET,
                "See how much of gold's yearly gain in rupees came from gold itself and how much from the rupee", "Whether gold's rupee return rests on the gold price or the currency",
                keywords = listOf("gold", "rupee", "gold in inr", "usd inr", "decomposition")),
            Visual("multiline", "Gold in ₹ vs gold in $ vs USD/INR, five years", Family.CROSS_ASSET,
                "Compare the paths of gold in rupees, gold in dollars and the dollar over five years", "How much the weaker rupee has added to gold",
                keywords = listOf("gold", "five years", "rupee", "long term")),
            Visual("block:table", "Gold by calendar year: $, USD/INR and ₹", Family.CROSS_ASSET,
                "Read each year's change in gold in dollars, the dollar-rupee rate and gold in rupees", "Which years gold in rupees was helped or hurt by the currency"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, listOf(K.GOLD.symbol, K.USDINR), "5y", "1wk"), f.today)

        fun build(charts: Map<String, String>, today: LocalDate): String {
            val g = K.keyed(charts[K.GOLD.symbol].orEmpty()); val fx = K.keyed(charts[K.USDINR].orEmpty())
            if (g == null || fx == null) return Card.error("Couldn't load ${if (g == null) "the gold price" else "USD/INR"} history from the quote feed just now. Try again in a minute.", "/gold")
            val keys = g.keys.filter { it in fx }
            if (keys.size < 60) return Card.error("Not enough overlapping gold and USD/INR history to split gold's return.", "/gold")
            val last = keys.last(); val partial = last.year == today.year
            val ends = keys.groupBy { it.year }.mapValues { it.value.last() }
            data class Yr(val year: Int, val usd: Double, val fx: Double, val inr: Double)
            val yrs = ends.keys.sorted().mapNotNull { y ->
                val a = ends[y - 1]?.takeIf { K.yearEnd(it) } ?: return@mapNotNull null
                val b = ends.getValue(y).takeIf { K.yearEnd(it) || y == last.year } ?: return@mapNotNull null
                val gu = (g.getValue(b) / g.getValue(a) - 1) * 100; val fr = (fx.getValue(b) / fx.getValue(a) - 1) * 100
                Yr(y, gu, fr, ((g.getValue(b) * fx.getValue(b)) / (g.getValue(a) * fx.getValue(a)) - 1) * 100)
            }.takeLast(10)
            if (yrs.size < 2) return Card.error("Not enough calendar years of gold and USD/INR history to split gold's return.", "/gold")
            val full = yrs.filter { !(partial && it.year == last.year) }
            fun cagr(sel: (Yr) -> Double) = (full.fold(1.0) { acc, y -> acc * (1 + sel(y) / 100) }.pow(1.0 / full.size) - 1) * 100
            val cInr = cagr { it.inr }; val cUsd = cagr { it.usd }; val cFx = cagr { it.fx }
            val now = yrs.last(); val word = if (partial && now.year == last.year) "${now.year} so far" else "${now.year}"
            val start = ends.getValue(full.first().year - 1)
            val path = keys.filter { !it.isBefore(start) }
            fun idx(m: Map<LocalDate, Double>) = path.map { K.r1(m.getValue(it) / m.getValue(start) * 100) }
            val inrMap = path.associateWith { g.getValue(it) * fx.getValue(it) }
            val fxShare = if (abs(cInr) > 0.01) cFx / cInr * 100 else null
            val asOf = K.asOf(charts[K.GOLD.symbol].orEmpty()) ?: last
            return Card("Gold in rupees · dollar price × USD/INR · ${GlobalKit.date(asOf)}", "saffron")
                .headline("Gold in rupees ${N.pct(now.inr)} in $word", "Gold in dollars ${N.pct(now.usd)} · USD/INR ${N.pct(now.fx)} · ${full.size}-year compound ₹ ${N.pct(cInr)} a year", N.tone(now.inr))
                .viz("groupbars", 240, mapOf("unit" to "%", "xLabel" to "Calendar year", "series" to listOf("Gold $", "USD/INR", "Gold ₹"),
                    "items" to yrs.map { y -> mapOf("label" to (if (partial && y.year == last.year) "’${y.year % 100}*" else "’${y.year % 100}"), "values" to listOf(K.r1(y.usd), K.r1(y.fx), K.r1(y.inr))) }),
                    "Each year's % change (last weekly close to last weekly close${if (partial) "; * = so far" else ""}): gold in dollars, the USD/INR rate (up = weaker rupee) and gold in rupees, which compounds the two. Tap a bar for its value.")
                .viz("multiline", 240, mapOf("t" to path.map { it.toString() }, "base" to 100, "yLabel" to "Index (end-${start.year} = 100)", "xLabel" to "Week",
                    "series" to listOf(mapOf("name" to "Gold ₹", "color" to "saffron", "v" to idx(inrMap)), mapOf("name" to "Gold $", "color" to "blue", "v" to idx(g)),
                        mapOf("name" to "USD/INR", "color" to "muted", "v" to idx(fx)))),
                    "Weekly closes indexed to 100 at the last close of ${start.year}: gold in rupees, gold in dollars and USD/INR. The gap between the gold lines is the rupee's contribution.")
                .table("Gold by calendar year", listOf("Year", "Gold $", "USD/INR", "Gold ₹"), yrs.reversed().map { y ->
                    Card.TableRow(listOf(if (partial && y.year == last.year) "${y.year} so far" else "${y.year}", N.pct(y.usd), N.pct(y.fx), N.pct(y.inr)), listOf("", N.tone(y.usd), "", N.tone(y.inr)))
                })
                .note("Compound a year over ${full.first().year}–${full.last().year}: gold in rupees ${N.pct(cInr)}, gold in dollars ${N.pct(cUsd)}, USD/INR ${N.pct(cFx)}" +
                    (fxShare?.let { ", so the rupee's yearly slide was about ${Math.round(it)}% of gold's yearly rupee return" } ?: "") +
                    ". Indian prices also carry import duty and GST, so shop prices are higher; see /gold for today's per-10 g figure.")
                .sources(K.SOURCE).pills("/gold", "/metals", "/fxboard", "/assetquilt")
                .json("Gold in rupees ${N.pct(now.inr)} in $word (gold in dollars ${N.pct(now.usd)}, USD/INR ${N.pct(now.fx)}). Compound a year ${full.first().year}–${full.last().year}: ₹ ${N.pct(cInr)}, $ ${N.pct(cUsd)}, USD/INR ${N.pct(cFx)}. Source: ${K.SOURCE}.")
        }
    }

    /** /metals — precious and industrial metals over a year, and the copper-to-gold ratio. */
    object Metals : Feature {
        override val id = "metals"
        override val usage = "/metals"
        override val help = "Gold, silver, platinum and copper over a year on one scale, plus the copper-to-gold ratio"
        override val group = Group.MACRO
        override val method = "Weekly closes over two years of front-month futures from the quote feed (US$). One-year paths use the last 53 weekly closes. The copper-to-gold ratio " +
            "is copper (US$/lb) ÷ gold (US$/oz) each week, indexed to 100 two years ago; it rises when the industrial metal outpaces the haven metal. Rupee returns use the same week's USD/INR."
        override val triggers = listOf(Regex("""(?i)\b(precious|industrial|base) metals?\b"""), Regex("""(?i)\bcopper[- ]to[- ]gold\b"""))
        private class Metal(val symbol: String, val name: String, val unit: String, val digits: Int)
        private val METALS = listOf(Metal("GC=F", "Gold", "per oz", 0), Metal("SI=F", "Silver", "per oz", 2), Metal("PL=F", "Platinum", "per oz", 0), Metal("HG=F", "Copper", "per lb", 3))
        val SYMBOLS get() = METALS.map { it.symbol } + K.USDINR
        override val visuals = listOf(
            Visual("smallmult", "Gold, silver, platinum, copper: one year", Family.CROSS_ASSET,
                "Compare this year's path of precious and industrial metals on one scale", "Which metal is running and which is stalling",
                keywords = listOf("metals", "silver", "platinum", "copper", "gold")),
            Visual("balance", "Copper-to-gold ratio, two years", Family.CROSS_ASSET,
                "Watch whether the industrial metal is beating the haven metal", "Whether metal markets lean to growth or to safety",
                keywords = listOf("copper gold ratio", "growth", "safe haven")),
            Visual("block:table", "Metal prices with 1M and 1Y change", Family.CROSS_ASSET,
                "Read each metal's price and its change in dollars and in rupees", "Which metal's move is about the rupee"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, SYMBOLS, "2y", "1wk"))

        fun build(charts: Map<String, String>): String {
            val ls = METALS.mapNotNull { m -> K.raw(m.symbol, m.name, charts)?.takeIf { it.size >= 27 }?.let { m to it } }
            if (ls.size < 2) return Card.error("Couldn't load metal futures from the quote feed just now. Try again in a minute.", "/commodities")
            val one = ls.map { (m, l) -> m to l.tail(WEEKS) }
            val best = one.maxBy { it.second.change(WEEKS) }
            val asOf = ls.maxOf { K.asOf(charts[it.first.symbol].orEmpty()) ?: it.second.t.last() }
            val gold = K.keyed(charts["GC=F"].orEmpty()); val copper = K.keyed(charts["HG=F"].orEmpty())
            val ratio = if (gold == null || copper == null) emptyList() else copper.keys.filter { it in gold }.map { it to copper.getValue(it) / gold.getValue(it) }
            val inr = one.associate { (m, _) -> m.symbol to K.line(K.Asset(m.symbol, m.name, m.name, "", true), charts)?.tail(WEEKS)?.change(WEEKS) }
            val c = Card("Metals · US$ futures · weekly to ${GlobalKit.date(asOf)}", "saffron")
                .headline("${best.first.name} ${N.pct(best.second.change(WEEKS))} in a year", one.filter { it !== best }.joinToString(" · ") { "${it.first.name} ${N.pct(it.second.change(WEEKS))}" }, N.tone(best.second.change(WEEKS)))
                .viz("smallmult", 36 + ((one.size + 1) / 2) * 70, mapOf("cols" to 2, "shared" to true, "ref" to 0, "unit" to "%", "yLabel" to "Change since a year ago (US$, %)",
                    "items" to one.map { (m, l) -> mapOf("label" to m.name, "t" to l.t.map { it.toString() }, "v" to l.v.map { K.r1((it / l.v.first() - 1) * 100) },
                        "value" to N.pct(l.change(WEEKS)), "tone" to N.tone(l.change(WEEKS)), "suffix" to "%") }),
                    "Weekly closes in dollars as % change from 52 weeks ago, all panels on one scale (dashed = no change). Tap a panel for a week's figure.")
            if (ratio.size >= 27) {
                val base = ratio.first().second
                val pts = ratio.map { listOf(it.first.toString(), K.r1(it.second / base * 100)) }
                val now = ratio.last().second / base * 100
                c.viz("balance", 210, mapOf("x" to "date", "unit" to "num", "yLabel" to "Copper ÷ gold (index)", "xLabel" to "Week", "marker" to mapOf("value" to 100, "label" to "${GlobalKit.day(ratio.first().first)} ’${ratio.first().first.year % 100} = 100"),
                    "series" to listOf(mapOf("name" to "Copper-to-gold ratio", "color" to "violet", "points" to pts))),
                    "Copper price ÷ gold price each week, indexed to 100 two years ago; now ${K.r1(now)}. Falling = gold outpacing copper. Tap for a week's value.")
            }
            return c.table("Metals (front-month futures)", listOf("Metal", "Price", "1M", "1Y", "1Y in ₹"), one.map { (m, l) ->
                Card.TableRow(listOf(m.name, GlobalKit.usd(l.last, m.digits) + " " + m.unit.removePrefix("per ").let { "/$it" }, N.pct(l.change(4)), N.pct(l.change(WEEKS)), inr[m.symbol]?.let(N::pct) ?: "—"),
                    listOf("", "", N.tone(l.change(4)), N.tone(l.change(WEEKS)), N.tone(inr[m.symbol] ?: 0.0)), action = if (m.name == "Gold") "/goldinr" else "")
            })
                .note("US-dollar futures prices; Indian (MCX) prices also reflect the rupee, import duty and local premiums. The copper-to-gold ratio is a market description, not a forecast of growth.")
                .sources(K.SOURCE).pills("/goldinr", "/commodities", "/crossasset", "/riskmeter")
                .json("Metals, 52 weeks to ${GlobalKit.date(asOf)} in US$: " + one.joinToString(", ") { "${it.first.name} ${GlobalKit.usd(it.second.last, it.first.digits)} (${N.pct(it.second.change(WEEKS))})" } +
                    (if (ratio.size >= 27) ". Copper-to-gold ratio ${K.r1(ratio.last().second / ratio.first().second * 100)} (two years ago = 100)" else "") + ". Source: ${K.SOURCE}.")
        }
    }

    /** /riskmeter — six risk gauges, each placed in its own one-year range; a plain count of how many lean risk-off. */
    object Risk : Feature {
        override val id = "riskmeter"
        override val usage = "/riskmeter"
        override val help = "Six risk gauges (VIX, dollar, US yield, rupee, gold vs Nifty) against their own 1-year range"
        override val group = Group.MACRO
        override val method = "Weekly closes over the last 52 weeks from the quote feed for India VIX, the US VIX, the dollar index, the US 10-year yield, USD/INR and the ratio of gold in rupees to the Nifty 50. " +
            "Each gauge's latest close is placed in its own 52-week range (percentile: the share of weeks it was lower) and compared with its 52-week median. " +
            "The count is simply how many gauges sit above their median — each counts once, with no weights and no model."
        override val triggers = listOf(Regex("""(?i)\brisk[- ]?(meter|gauges?|appetite)\b"""), Regex("""(?i)\brisk[- ]on or risk[- ]off\b"""))
        private class Gauge(val name: String, val short: String, val digits: Int, val suffix: String, val line: List<Pair<LocalDate, Double>>, val why: String)
        val SYMBOLS = listOf("^INDIAVIX", "^VIX", "DX-Y.NYB", "^TNX", K.USDINR, "GC=F", "^NSEI")
        override val visuals = listOf(
            Visual("bullet", "Risk gauges in their own 1-year range", Family.CROSS_ASSET,
                "See where volatility, the dollar, US yields, the rupee and gold-vs-equity sit versus their past year", "Whether markets are pricing more stress than usual",
                keywords = listOf("risk on", "risk off", "vix", "dollar", "fear")),
            Visual("smallmult", "Risk gauges over a year with their medians", Family.CROSS_ASSET,
                "Watch each risk gauge's path over the year against its median", "Which gauge is driving the stress reading",
                keywords = listOf("vix", "yields", "dollar index", "rupee", "risk")),
            Visual("block:verdict", "How many risk gauges lean risk-off", Family.DECISION,
                "Get a plain count of how many gauges are above their one-year median", "Whether to read today as a calm or a stressed market"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(K.charts(f, SYMBOLS, "2y", "1wk"))

        private fun pts(m: Map<LocalDate, Double>?) = m?.entries?.map { it.key to it.value }?.takeLast(WEEKS).orEmpty()

        fun build(charts: Map<String, String>): String {
            fun k(s: String) = K.keyed(charts[s].orEmpty())
            val goldInr = K.line(K.GOLD, charts); val nifty = k("^NSEI")
            val raw = if (goldInr == null || nifty == null) emptyList() else goldInr.t.indices.filter { goldInr.t[it] in nifty }.map { goldInr.t[it] to goldInr.v[it] / nifty.getValue(goldInr.t[it]) }.takeLast(WEEKS)
            val ratio = raw.firstOrNull()?.let { (_, base) -> raw.toMap().mapValues { it.value / base * 100 } }
            val gauges = listOf(
                Gauge("India VIX", "India VIX", 2, "", pts(k("^INDIAVIX")), "options price bigger Nifty swings"),
                Gauge("US VIX", "US VIX", 2, "", pts(k("^VIX")), "options price bigger S&P 500 swings"),
                Gauge("Dollar index", "Dollar idx", 2, "", pts(k("DX-Y.NYB")), "a stronger dollar tends to pull money from emerging markets"),
                Gauge("US 10-year yield", "US 10Y", 2, "%", pts(k("^TNX")), "higher safe yields compete with equities"),
                Gauge("USD/INR", "USD/INR", 2, "", pts(k(K.USDINR)), "a weaker rupee"),
                Gauge("Gold ₹ ÷ Nifty", "Gold÷Nifty", 1, "", pts(ratio), "gold outpacing Indian equities (index, 100 = a year ago)"),
            ).filter { it.line.size >= 26 }
            if (gauges.size < 3) return Card.error("Couldn't load enough of the risk gauges (VIX, dollar index, US yield, USD/INR, gold, Nifty) from the quote feed just now. Try again in a minute.", "/vix")
            fun vals(g: Gauge) = g.line.map { it.second }
            val pct = gauges.associateWith { K.percentile(vals(it)) }
            val med = gauges.associateWith { K.median(vals(it)) }
            val off = gauges.filter { vals(it).last() > med.getValue(it) }
            val n = gauges.size
            val tone = if (off.size * 3 >= n * 2) "warn" else if (off.size * 3 <= n) "blue" else ""
            fun num(g: Gauge, v: Double) = GlobalKit.num(v, g.digits) + g.suffix
            val asOf = gauges.maxOf { it.line.last().first }
            return Card("Risk gauges · each vs its own 52 weeks · week of ${GlobalKit.day(asOf)}", if (tone == "warn") "saffron" else "blue")
                .headline("${off.size} of $n gauges lean risk-off", if (off.isEmpty()) "All sit at or below their one-year median" else "Above their 1-year median: " + off.joinToString(", ") { it.short }, tone)
                .viz("bullet", 24 + n * 34, mapOf("max" to 100, "items" to gauges.map { g ->
                    val p = pct.getValue(g)
                    mapOf("label" to g.name, "value" to K.r1(p), "target" to 50, "status" to if (g in off) "warn" else "blue", "text" to "${Math.round(p)} / 100",
                        "note" to "Latest ${num(g, vals(g).last())} · median ${num(g, med.getValue(g))} · higher = ${g.why}")
                }), "Bar = where each gauge's latest weekly close sits in its 52-week range (0 = lowest week, 100 = highest); tick = the middle. Saffron = above its median, on the stress side.")
                .viz("smallmult", 36 + ((n + 1) / 2) * 70, mapOf("cols" to 2, "shared" to false, "yLabel" to "Weekly close · dashed = 1-year median",
                    "items" to gauges.map { g -> mapOf("label" to g.short, "t" to g.line.map { it.first.toString() }, "v" to vals(g), "value" to num(g, vals(g).last()),
                        "tone" to if (g in off) "warn" else "blue", "ref" to K.r2(med.getValue(g)), "refLabel" to "1-year median ${num(g, med.getValue(g))}", "digits" to g.digits, "suffix" to g.suffix) }),
                    "Each gauge's weekly closes over 52 weeks on its own scale, with its median dashed. Tap a panel for a week's value.")
                .verdict("Risk gauges vs their own year", "${off.size} of $n risk-off", tone,
                    "A plain count of gauges above their 52-week median, each counted once — no weights, no forecast. Each is read so that higher means more stress: ${gauges.joinToString("; ") { "${it.short} — ${it.why}" }}.",
                    gauges.map { g -> Card.VerdictItem(g.name, "${num(g, vals(g).last())} vs median ${num(g, med.getValue(g))}", if (g in off) "warn" else "blue") })
                .sources(K.SOURCE).pills("/vix", "/fxboard", "/crossasset", "/assetcorr", "/yields")
                .put("risk_off", off.size).put("gauges", n)
                .json("${off.size} of $n risk gauges sit above their 52-week median (week of ${GlobalKit.date(asOf)}): " +
                    gauges.joinToString(", ") { g -> "${g.name} ${num(g, vals(g).last())} (median ${num(g, med.getValue(g))}, ${Math.round(pct.getValue(g))}th percentile)" } + ". Source: ${K.SOURCE}.")
        }
    }

    val ALL: List<Feature> = listOf(Quilt, Board, Corr, Heat, Fx, Gold, Metals, Risk)
}

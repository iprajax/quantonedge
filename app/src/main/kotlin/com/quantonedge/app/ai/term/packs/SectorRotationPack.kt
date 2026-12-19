package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.MarketPack
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.data.Sectors.Period
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Sec
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.SectorRotationKit as K
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.roundToInt

/** Sector rotation from the phone's own NSE sector index history: who leads, who is improving, how sectors move together. */
object SectorRotationPack : Pack {
    override val name = "Sector rotation"
    override val features: List<Feature> = listOf(Rrg, SectorHeat, SectorBump, SectorCorr, SectorWidth, SectorValue, SectorLead, SectorPath, SectorMix)

    private const val SRC = "NSE (your copy)"
    private fun r1(v: Double) = (v * 10).roundToInt() / 10.0
    private fun r2(v: Double) = (v * 100).roundToInt() / 100.0
    private fun noBench() = Card.error("The Nifty 50's history is missing from your index download. Type /data update to fetch it.", "/data update")
    private fun periodIn(arg: String, default: Period, allowed: Set<Period>) =
        arg.split(Regex("""[\s,]+""")).firstNotNullOfOrNull { Sectors.period(it) }?.takeIf { it in allowed } ?: default

    // ------------------------------------------------------------------ /rrg

    object Rrg : Feature {
        override val id = "rrg"; override val usage = "/rrg [sectors]"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Relative rotation graph: sectors leading, weakening, lagging or improving vs the Nifty 50"
        override val method = K.RRG_METHOD + " Tails are the last 5 weekly points for all sectors, 8 for up to eight named sectors and 13 for up to four. " +
            "The bars are the plain 13-week relative return: (1 + sector change) ÷ (1 + Nifty 50 change) − 1, from the same weekly closes."
        override val triggers = listOf(Regex("""(?i)\b(relative rotation (graph|chart)|sector rotation (graph|chart|map))\b"""))
        override val visuals = listOf(
            Visual("rrg", "Sector rotation graph vs Nifty 50", Family.SECTORS, "See which sectors lead, weaken, lag or improve against the market, with their recent paths",
                "Which sectors are turning and deserve a closer look", "", listOf("rotation", "rrg", "relative strength", "sector", "leadership")),
            Visual("divbars", "13-week return vs Nifty 50 by sector", Family.SECTORS, "Read the plain quarter-long relative return behind each sector's place on the graph",
                "Which sectors really beat or trailed the index", "", listOf("relative return", "sector", "outperform", "underperform")),
            Visual("block:table", "Sectors that changed quadrant", Family.SECTORS, "See which sectors moved to a new quadrant in the last four weeks",
                "Which rotations are fresh rather than long-running", "", listOf("rotation", "quadrant", "sector", "turn")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val bench = book.series[K.BENCH] ?: return noBench()
            val named = K.named(arg)
            if (arg.isNotBlank() && named.isEmpty()) return Card.error("Which sectors? Name them, e.g. /rrg bank it auto. Known: ${Sectors.ALL.joinToString(", ") { it.short }}.", "/rrg")
            val chosen = named.ifEmpty { Sectors.ALL }
            val tailN = when { chosen.size <= 4 -> 13; chosen.size <= 8 -> 8; else -> 5 }
            val paths = chosen.mapNotNull { s -> book.series[s.index]?.let { K.rrg(it, bench) }?.takeIf { it.size > 13 }?.let { s to it } }
            if (paths.isEmpty()) return Card.error("The rotation graph needs about 30 weeks of sector history on your phone. A longer download fixes that.", "/data 1y")
            val asOf = paths.maxOf { it.second.last().date }
            data class Head(val s: Sectors.Sector, val path: List<K.Rrg>) {
                val now = path.last(); val q = K.quad(now); val weeks = K.weeksIn(path); val was = K.quad(path[path.size - 5])
                val rel13 = (now.rs / path[path.size - 14].rs - 1) * 100
            }
            val heads = paths.map { (s, p) -> Head(s, p) }
            val count = K.Quad.entries.associateWith { q -> heads.count { it.q == q } }
            val points = heads.map { h ->
                val tail = h.path.takeLast(tailN)
                mapOf("label" to K.label(h.s), "tail" to tail.map { listOf(r2(it.ratio), r2(it.mom)) }, "dates" to tail.map { it.date.toString() },
                    "quadrant" to h.q.label, "note" to "${h.q.label} for ${h.weeks} wk · 13-wk vs Nifty ${N.pct(h.rel13)}")
            }
            val fresh = heads.filter { it.q != it.was }
            val freshLead = heads.filter { it.q == K.Quad.LEADING && it.weeks <= 2 }.map { K.label(it.s) }
            val freshLag = heads.filter { it.q == K.Quad.LAGGING && it.weeks <= 2 }.map { K.label(it.s) }
            val top = heads.filter { it.q == K.Quad.LEADING }.maxByOrNull { it.now.ratio + it.now.mom }
            val turning = heads.filter { it.q == K.Quad.IMPROVING }.maxByOrNull { it.now.mom }
            val sub = when {
                freshLead.isNotEmpty() || freshLag.isNotEmpty() -> listOfNotNull(freshLead.takeIf { it.isNotEmpty() }?.let { "New in Leading: ${it.joinToString(", ")}" },
                    freshLag.takeIf { it.isNotEmpty() }?.let { "new in Lagging: ${it.joinToString(", ")}" }).joinToString(" · ")
                else -> listOfNotNull(top?.let { "Furthest into Leading: ${K.label(it.s)}" }, turning?.let { "strongest turn up: ${K.label(it.s)}" }).joinToString(" · ")
            }.ifBlank { "Week to ${K.d(asOf)}" }
            val order = listOf(K.Quad.LEADING, K.Quad.IMPROVING, K.Quad.WEAKENING, K.Quad.LAGGING)
            val bars = heads.sortedByDescending { it.rel13 }
            val c = Card("Sector rotation · vs Nifty 50 · week to ${K.d(asOf)}", "blue")
                .headline("${count[K.Quad.LEADING]} leading · ${count[K.Quad.IMPROVING]} improving", "$sub · of ${heads.size} sectors", "blue")
                .viz("rrg", 320, mapOf("xLabel" to "RS-Ratio", "yLabel" to "RS-Momentum", "centre" to 100, "points" to points),
                    "Across: RS-Ratio (above 100 = beating the Nifty 50's trend). Up: RS-Momentum (above 100 = gaining pace). Each tail is the last $tailN weeks; the big dot is this week. Sectors usually turn clockwise.")
                .viz("divbars", (bars.size * 15 + 56).coerceIn(140, 320), mapOf("unit" to "%", "digits" to 1, "xLabel" to "13-week return vs Nifty 50 (%)", "yLabel" to "Sector",
                    "legend" to listOf("Beat Nifty 50", "Trailed"),
                    "items" to bars.map { mapOf("label" to K.label(it.s), "value" to r1(it.rel13), "note" to "${it.q.label} · RS-Ratio ${K.f1(it.now.ratio)} · RS-Momentum ${K.f1(it.now.mom)}") }),
                    "Bars: how much each sector beat (+) or trailed (−) the Nifty 50 over the last 13 weeks, from weekly closes.")
            if (fresh.isNotEmpty()) c.table("Changed quadrant in the last 4 weeks", listOf("Sector", "4 wks ago", "Now", "Ratio", "Mom"),
                fresh.sortedBy { order.indexOf(it.q) }.map { h -> Card.TableRow(listOf(K.label(h.s), h.was.label, h.q.label, K.f1(h.now.ratio), K.f1(h.now.mom)),
                    listOf("", h.was.tone, h.q.tone, "", ""), "/sectorpath ${h.s.short}") })
            else c.table("Longest in their quadrant", listOf("Sector", "Quadrant", "Weeks", "Ratio", "Mom"),
                heads.sortedByDescending { it.weeks }.take(6).map { h -> Card.TableRow(listOf(K.label(h.s), h.q.label, "${h.weeks}", K.f1(h.now.ratio), K.f1(h.now.mom)),
                    listOf("", h.q.tone, "", "", ""), "/sectorpath ${h.s.short}") })
            val next = (turning ?: top ?: heads.first()).s.short
            return c.note("A rotation graph describes relative trend and its pace; it does not predict the next move.")
                .sources(SRC).put("asOf", asOf.toString())
                .pills("/sectorpath $next", "/sectorlead 3m", "/sectorbump", "/sectorheat", "/sectorcorr")
                .json("Sector rotation vs Nifty 50, week to ${K.d(asOf)}: " + order.joinToString("; ") { q -> "${q.label}: " + heads.filter { it.q == q }.joinToString(", ") { K.label(it.s) }.ifBlank { "none" } } +
                    ". Best 13-week relative return ${K.label(bars.first().s)} ${N.pct(bars.first().rel13)}, worst ${K.label(bars.last().s)} ${N.pct(bars.last().rel13)}. Source: NSE index closes on this phone, this app's open RRG formula.")
        }
    }

    // ------------------------------------------------------------------ /sectorheat

    object SectorHeat : Feature {
        override val id = "sectorheat"; override val usage = "/sectorheat [vs nifty]"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Heat grid of every sector's return over 1W, 1M, 3M, 6M, YTD and 1Y, or its gap to the Nifty 50"
        override val method = Sec.METHOD + " Add \"vs nifty\" to colour each cell by the sector's return minus the Nifty 50's over the same period (percentage points). Rows are sorted by 3M."
        private val PERIODS = listOf(Period.W1, Period.M1, Period.M3, Period.M6, Period.YTD, Period.Y1)
        override val visuals = listOf(
            Visual("corrgrid", "Sector × period return heat", Family.SECTORS, "Scan every sector's return from one week to one year in one grid",
                "Which sectors are hot or cold, and over which horizon", "", listOf("sector heat", "returns", "heatmap", "period")),
            Visual("quadrant", "Short vs long trend by sector", Family.SECTORS, "See which sectors are strong this month against how they did over the year",
                "Which sectors show fresh strength and which are fading", "", listOf("trend", "sector", "momentum", "fading")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val nifty = book.series[K.BENCH] ?: return noBench()
            val rel = Regex("""(?i)\b(vs|rel|relative|excess|nifty)\b""").containsMatchIn(arg)
            val rows = Sectors.board(book.series, book.meta).filter { it.changes[Period.M3] != null }.sortedByDescending { it.changes[Period.M3] }
            if (rows.size < 3) return Card.error(Sec.NEED, "/data update")
            val asOf = rows.maxOf { it.asOf }
            val nCh = PERIODS.associateWith { nifty.change(it, asOf) }
            fun cell(v: Double?, p: Period): Double? {
                val base = if (rel) nCh[p] ?: return null else 0.0
                return v?.let { r1((it - base) * 100) }
            }
            val gridRows = rows.map { K.label(it.sector) } + if (rel) emptyList() else listOf("Nifty 50")
            val cells = rows.map { r -> PERIODS.map { cell(r.changes[it], it) } } + if (rel) emptyList() else listOf(PERIODS.map { p -> nCh[p]?.let { r1(it * 100) } })
            val best = rows.first(); val worst = rows.last()
            val n3 = nCh[Period.M3]; val beat = rows.count { n3 != null && it.changes[Period.M3]!! > n3 }
            val y1 = nCh[Period.Y1]; val m1 = nCh[Period.M1]
            val pts = rows.filter { it.changes[Period.Y1] != null && it.changes[Period.M1] != null }
                .sortedByDescending { r -> abs(r.changes[Period.Y1]!! - (y1 ?: 0.0)) / 0.3 + abs(r.changes[Period.M1]!! - (m1 ?: 0.0)) / 0.06 }.map { r ->
                mapOf("label" to K.label(r.sector), "x" to r1(r.changes[Period.Y1]!! * 100), "y" to r1(r.changes[Period.M1]!! * 100),
                    "note" to "3M ${Sec.p(r.changes[Period.M3])} · 6M ${Sec.p(r.changes[Period.M6])}")
            }
            val c = Card("Sector heat · ${if (rel) "gap to Nifty 50" else "returns"} · ${K.d(asOf)}", "blue")
                .headline("${K.label(best.sector)} ${Sec.p(best.changes[Period.M3])} leads over 3M", "${K.label(worst.sector)} lags at ${Sec.p(worst.changes[Period.M3])} · " +
                    "Nifty 50 ${Sec.p(n3)} · $beat of ${rows.size} sectors beat it", N.tone(best.changes[Period.M3]!!))
                .viz("corrgrid", 320, mapOf("rows" to gridRows, "cols" to PERIODS.map { it.label }, "cells" to cells, "mode" to "change", "unit" to if (rel) " pts" else "%",
                    "digits" to 1, "mark" to "Nifty 50", "xLabel" to "Period", "yLabel" to "Sector, by 3M"),
                    if (rel) "Each cell: the sector's return minus the Nifty 50's over that period, in percentage points. Green beat the index, red trailed it."
                    else "Each cell: the sector index's return over that period (%). Rows sorted by 3M; the outlined row is the Nifty 50 for reference.")
            if (pts.size >= 3 && y1 != null && m1 != null) c.viz("quadrant", 300, mapOf("xLabel" to "1-year return", "yLabel" to "1-month return", "xUnit" to "%", "yUnit" to "%",
                "xMid" to r1(y1 * 100), "yMid" to r1(m1 * 100), "quads" to listOf("NEW STRENGTH", "STRONG BOTH", "WEAK BOTH", "FADING"), "points" to pts),
                "Dots: sectors by 1-year return (across) and 1-month return (up). Dashed lines are the Nifty 50's own 1Y (${Sec.p(y1)}) and 1M (${Sec.p(m1)}); top-right beat it on both.")
            return c.note("Index returns only; they describe the past, not what comes next.")
                .sources(SRC).put("asOf", asOf.toString())
                .pills(if (rel) "/sectorheat" else "/sectorheat vs nifty", "/rrg", "/sectorbump", "/sector ${best.sector.short} 3m", "/sectorlead 3m")
                .json("Sector returns to ${K.d(asOf)}: over 3M ${K.label(best.sector)} led at ${Sec.p(best.changes[Period.M3])} and ${K.label(worst.sector)} lagged at ${Sec.p(worst.changes[Period.M3])}; " +
                    "Nifty 50 3M ${Sec.p(n3)}, 1M ${Sec.p(m1)}, 1Y ${Sec.p(y1)}; $beat of ${rows.size} sectors beat it over 3M. Source: NSE index closes on this phone.")
        }
    }

    // ------------------------------------------------------------------ /sectorbump

    object SectorBump : Feature {
        override val id = "sectorbump"; override val usage = "/sectorbump [1m|3m|6m]"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Bump chart of every sector's rank by trailing 3M return at each month end for a year"
        override val method = "At the last session of each of the last 13 months, every sector index is ranked by its trailing return (3 months by default; 1m or 6m on request), " +
            "1 = best. Returns are NSE's official index closes from this phone: close at the month end ÷ close on (or just before) the same date one period earlier − 1."
        override val visuals = listOf(
            Visual("bump", "Sector rank race by month", Family.SECTORS, "Follow how each sector's rank by 3-month return rose or fell over the past year",
                "Which sectors are climbing into leadership and which are slipping", "", listOf("rank", "bump", "sector", "leadership", "rotation")),
            Visual("divbars", "Places gained or lost in a year", Family.SECTORS, "See how many rank places each sector climbed or fell since a year ago",
                "Which sectors changed leadership the most", "", listOf("rank change", "sector", "climbers", "fallers")),
            Visual("block:table", "Rank history of the movers", Family.SECTORS, "Read the leaders', laggards' and biggest movers' ranks now and 3, 6 and 12 months ago",
                "Whether a sector's leadership is new or long-standing", "", listOf("rank", "sector", "history")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val nifty = book.series[K.BENCH] ?: return noBench()
            val p = periodIn(arg, Period.M3, setOf(Period.M1, Period.M3, Period.M6))
            val allEnds = K.monthEnds(nifty.points.map { it.first }).takeLast(13)
            val all = Sectors.ALL.mapNotNull { s -> book.series[s.index]?.let { ser -> s to allEnds.map { e -> ser.change(p.start(e), e) } } }.filter { it.second.last() != null }
            // start at the first month end every sector can be ranked on (a short download ranks fewer months)
            val k0 = allEnds.indices.firstOrNull { i -> all.all { it.second[i] != null } } ?: allEnds.size
            val ends = allEnds.drop(k0); val rets = all.map { (s, r) -> s to r.drop(k0) }
            if (ends.size < 4 || rets.size < 4) return Card.error("The rank race needs about six months of sector index history on your phone.", "/data 1y")
            val ranks = rets.map { (s, r) -> s to ends.indices.map { i -> r[i]?.let { v -> 1 + rets.count { o -> o.second[i]!! > v } } } }
            val now = ranks.sortedBy { it.second.last() }
            val n = ranks.size
            val moved = ranks.map { (s, r) -> s to ((r.first() ?: 0) - (r.last() ?: 0)) }.sortedByDescending { it.second }
            val climber = moved.first(); val faller = moved.last()
            val color = HashMap<Sectors.Sector, String>()
            now.take(3).forEach { color[it.first] = "green" }; now.takeLast(3).forEach { color[it.first] = "red" }
            if (climber.second > 0) color.putIfAbsent(climber.first, "blue")
            if (faller.second < 0) color.putIfAbsent(faller.first, "saffron")
            val leader = now.first().first
            val firstCount = ranks.first { it.first == leader }.second.count { it == 1 }
            val retOf = rets.toMap()
            val asOf = ends.last()
            val series = ranks.map { (s, r) ->
                mapOf("name" to K.label(s), "ranks" to r, "values" to retOf.getValue(s).map { v -> v?.let { r1(it * 100) } }, "color" to color[s])
            }
            fun rk(r: List<Int?>, back: Int) = r.getOrNull(r.size - 1 - back)?.let { "#$it" } ?: "—"
            val table = now.filter { it.first in color }.map { (s, r) ->
                Card.TableRow(listOf(K.label(s), rk(r, 0), rk(r, 3), rk(r, 6), rk(r, 12), Sec.p(retOf.getValue(s).last())),
                    listOf("", when (color[s]) { "green" -> "up"; "red" -> "down"; else -> "" }, "", "", "", N.tone(retOf.getValue(s).last() ?: 0.0)), "/sectorpath ${s.short}")
            }
            return Card("Sector rank race · ${p.label} return · ${K.mon(ends.first())} to ${K.d(asOf)}", "blue")
                .headline("${K.label(leader)} ranks #1 on ${p.label} return", "#1 at $firstCount of ${ends.size} month ends · " +
                    (if (climber.second > 0) "${K.label(climber.first)} climbed ${climber.second} places in a year" else "no sector climbed") +
                    (if (faller.second < 0) " · ${K.label(faller.first)} fell ${-faller.second}" else ""), "blue")
                .viz("bump", 300, mapOf("t" to ends.map { it.toString() }, "n" to n, "yLabel" to "Rank by ${p.label} return", "xLabel" to "Month end", "valueLabel" to "${p.label} return", "series" to series),
                    "Lines: each sector's rank among $n by trailing ${p.label} return at each month end (1 = best, top). Green: top 3 now, red: bottom 3, blue: biggest climber, saffron: biggest faller; tap any line.")
                .viz("divbars", (moved.size * 15 + 56).coerceIn(140, 320), mapOf("unit" to "", "digits" to 0, "xLabel" to "Places gained since ${K.mon(ends.first())}", "yLabel" to "Sector",
                    "legend" to listOf("Climbed", "Fell", "Same"),
                    "items" to moved.map { (s, v) -> val r = ranks.first { it.first == s }.second; mapOf("label" to K.label(s), "value" to v, "note" to "#${r.first()} → #${r.last()}") }),
                    "Bars: rank places gained (right) or lost (left) between ${K.mon(ends.first())} and now, by ${p.label} return.")
                .table("Ranks now and 3, 6, 12 months ago", listOf("Sector", "Now", "3 mo", "6 mo", "12 mo", p.label), table)
                .sources(SRC).put("asOf", asOf.toString())
                .pills("/rrg", "/sectorheat", "/sectorpath ${(if (climber.second > 0) climber.first else leader).short}", "/sectorlead ${p.label.lowercase()}",
                    if (p == Period.M3) "/sectorbump 1m" else "/sectorbump")
                .json("Sector ranks by trailing ${p.label} return at month ends, ${K.mon(ends.first())} to ${K.d(asOf)}: now #1 ${K.label(leader)} (#1 at $firstCount of ${ends.size} month ends), last ${K.label(now.last().first)}; " +
                    "biggest climber ${K.label(climber.first)} (${climber.second} places), biggest faller ${K.label(faller.first)} (fell ${-faller.second} places). Source: NSE index closes on this phone.")
        }
    }

    // ------------------------------------------------------------------ /sectorcorr

    object SectorCorr : Feature {
        override val id = "sectorcorr"; override val usage = "/sectorcorr [3m|6m|1y] [all]"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Correlation grid of sector index daily returns, each sector's beta to Nifty 50, and the least linked pairs"
        override val method = "Daily returns of NSE's official sector index closes on the sessions they all share (last 250 by default; 3m = 63, 6m = 126). " +
            "Pearson correlation of every pair; beta = covariance with the Nifty 50 ÷ the Nifty 50's variance; volatility = standard deviation of daily returns × √252. " +
            "By default 12 sectors that are not mostly re-cuts of one another are shown; add \"all\" for all 18."
        override val triggers = listOf(Regex("""(?i)\bsector (correlations?|correlation (matrix|grid))\b"""))
        override val visuals = listOf(
            Visual("corrgrid", "Sector correlation grid", Family.SECTORS, "See which sectors move together day to day and which move apart",
                "Which sector pairs actually diversify each other", "", listOf("correlation", "sector", "diversify", "together")),
            Visual("divbars", "Sector beta to Nifty 50", Family.SECTORS, "Compare how strongly each sector swings with the Nifty 50",
                "Which sectors amplify market moves and which dampen them", "", listOf("beta", "sector", "defensive", "cyclical")),
            Visual("block:table", "Least and most linked sector pairs", Family.SECTORS, "Read the sector pairs with the lowest and highest correlation, a year vs 3 months",
                "Which pairs to look at for diversification", "", listOf("pairs", "correlation", "sector")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val nifty = book.series[K.BENCH] ?: return noBench()
            val p = periodIn(arg, Period.Y1, setOf(Period.M3, Period.M6, Period.Y1))
            val days = when (p) { Period.M3 -> 63; Period.M6 -> 126; else -> 250 }
            val all = Regex("""(?i)\ball\b""").containsMatchIn(arg)
            val chosen = (if (all) Sectors.ALL else Sectors.ALL.filter { it.index in K.DISTINCT }).filter { book.series[it.index] != null }
            val ret = K.returns(chosen.associate { it.index to book.series.getValue(it.index) } + (K.BENCH to nifty), days)
            if (chosen.size < 3 || ret.isEmpty() || ret.values.first().size < 40) return Card.error("Sector correlations need at least 40 shared sessions of index history on your phone.", "/data 1y")
            val ret3 = if (p == Period.M3) ret else K.returns(chosen.associate { it.index to book.series.getValue(it.index) }, 63)
            val n = chosen.size; val sessions = ret.values.first().size
            val m = Array(n) { i -> DoubleArray(n) { j -> if (i == j) 1.0 else K.corr(ret.getValue(chosen[i].index), ret.getValue(chosen[j].index)) } }
            data class Pair2(val i: Int, val j: Int, val v: Double, val v3: Double)
            val pairs = (0 until n).flatMap { i -> (0 until i).map { j -> Pair2(i, j, m[i][j], K.corr(ret3.getValue(chosen[i].index), ret3.getValue(chosen[j].index))) } }.sortedBy { it.v }
            val avg = pairs.map { it.v }.average()
            val lo = pairs.first(); val hi = pairs.last()
            val mk = ret.getValue(K.BENCH)
            val betas = chosen.map { s -> val r = ret.getValue(s.index); Triple(s, K.beta(r, mk), K.corr(r, mk)) to K.vol(r) }.sortedByDescending { it.first.second }
            val asOf = nifty.points.last().first
            fun nm(pr: Pair2) = "${K.label(chosen[pr.i])} × ${K.label(chosen[pr.j])}"
            val label = if (p == Period.Y1) "1 year" else p.label
            val table = (pairs.take(3) + pairs.takeLast(3).reversed()).map { pr ->
                Card.TableRow(listOf(nm(pr), K.f2(pr.v), K.f2(pr.v3), if (pr.v < avg) "apart" else "together"), listOf("", "", "", if (pr.v < avg) "blue" else "warn"), "/sectorpath ${chosen[pr.i].short}")
            }
            return Card("Sector correlation · $sessions sessions · to ${K.d(asOf)}", "blue")
                .headline("Average pair correlation ${K.f2(avg)}", "Least linked: ${nm(lo)} ${K.f2(lo.v)} · most: ${nm(hi)} ${K.f2(hi.v)} · $label of daily returns", "blue")
                .viz("corrgrid", (n * 22 + 64).coerceIn(200, 320), mapOf("mode" to "corr", "labels" to chosen.map { K.label(it) }, "cells" to m.map { row -> row.map { r2(it) } },
                    "digits" to 2, "unit" to "correlation of daily returns", "marks" to listOf(listOf(lo.i, lo.j), listOf(hi.i, hi.j))),
                    "Each cell: correlation of two sectors' daily returns over $sessions sessions (1 = move in step, 0 = unrelated). Read a sector's row to the left and its column down from its name; outlined: the lowest and highest pair.")
                .viz("divbars", (n * 16 + 56).coerceIn(140, 320), mapOf("unit" to "x", "digits" to 2, "xLabel" to "Beta to Nifty 50 ($label)", "yLabel" to "Sector",
                    "items" to betas.map { (t, v) -> mapOf("label" to K.label(t.first), "value" to r2(t.second), "tone" to "flat",
                        "note" to "correlation ${K.f2(t.third)} · volatility ${K.f1(v * 100)}% a year") }),
                    "Bars: beta of each sector to the Nifty 50 (1.0× = moves as much as the index on average; above it swings more). Tap for correlation and volatility.")
                .table("Most apart and most together", listOf("Pair", label, "3M", "Moves"), table)
                .note("Correlations change, and fall or jump in sharp sell-offs; a low number over a calm year is not a promise for the next one.")
                .sources(SRC).put("asOf", asOf.toString())
                .pills(if (all) "/sectorcorr" else "/sectorcorr all", if (p == Period.M3) "/sectorcorr 1y" else "/sectorcorr 3m", "/rrg", "/sectorpath ${chosen[lo.i].short}", "/sectorheat")
                .json("Sector daily-return correlations over $sessions sessions to ${K.d(asOf)}: average pair ${K.f2(avg)}; least linked ${nm(lo)} ${K.f2(lo.v)}, most linked ${nm(hi)} ${K.f2(hi.v)}; " +
                    "highest beta to Nifty 50 ${K.label(betas.first().first.first)} ${K.f2(betas.first().first.second)}, lowest ${K.label(betas.last().first.first)} ${K.f2(betas.last().first.second)}. Source: NSE index closes on this phone.")
        }
    }

    // ------------------------------------------------------------------ /sectorwidth

    object SectorWidth : Feature {
        override val id = "sectorwidth"; override val usage = "/sectorwidth"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Sector breadth: share of each sector's member stocks above their 50-day and 200-day averages"
        override val method = "Members are NSE Indices' official sector lists on this phone. For each member in your NSE price history (adjusted closes), " +
            "a member counts when its latest close is above its simple average of the last 50 (or 200) sessions; members with under 80% of those sessions traded are left out. " +
            "A month ago = 21 sessions back; the small lines step back 5 sessions at a time over 26 steps (about six months). A sector needs at least 3 measurable members."
        override val triggers = listOf(Regex("""(?i)\bsector (breadth|participation)\b"""))
        override val visuals = listOf(
            Visual("bullet", "Sector breadth above 50-day average", Family.SECTORS, "See how many stocks in each sector trade above their 50-day average, now vs a month ago",
                "Which sector moves are broad and which rest on a few stocks", "", listOf("breadth", "sector", "50 day", "participation")),
            Visual("sparkgrid", "Sector breadth over six months", Family.SECTORS, "Follow each sector's share of stocks above the 50-day average over six months",
                "Whether participation in a sector is widening or narrowing", "", listOf("breadth", "trend", "sector", "participation")),
            Visual("block:table", "Sector breadth table", Family.SECTORS, "Read each sector's share above the 50-day and 200-day averages and its month change",
                "Which sectors have the broadest and narrowest participation", "", listOf("breadth", "200 day", "sector")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val p = f.market(400) ?: return Card.error("Sector breadth needs your NSE price history on the phone.", "/data 1y")
            val day = p.days - 1
            if (day < 60 + 21) return Card.error("Sector breadth needs at least four months of price history.", "/data 1y")
            data class W(val s: Sectors.Sector, val total: Int, val up: Int, val m: Int, val up200: Int, val m200: Int, val prev: Double?, val hist: List<Pair<Int, Double>>) {
                val pct = up * 100.0 / m
            }
            val steps = (0 until 26).map { day - 5 * it }.filter { it >= 50 }.reversed()
            val rows = Sectors.ALL.mapNotNull { s ->
                val members = book.members[s.index].orEmpty(); val idx = members.mapNotNull { p.of(it) }
                val (up, m) = K.above(p, idx, day, 50)
                if (m < 3) return@mapNotNull null
                val (u2, m2) = K.above(p, idx, day, 200)
                val prev = K.above(p, idx, day - 21, 50).let { (a, b) -> if (b >= 3) a * 100.0 / b else null }
                val hist = steps.mapNotNull { d -> K.above(p, idx, d, 50).let { (a, b) -> if (b >= 3) d to a * 100.0 / b else null } }
                W(s, members.size, up, m, u2, m2, prev, hist)
            }.sortedByDescending { it.pct }
            if (rows.isEmpty()) return Card.error("None of the sector members are in your price history yet. Download more history first.", "/data 1y")
            val uniq = rows.flatMap { r -> book.members[r.s.index].orEmpty().mapNotNull { p.of(it) } }.toSet()
            val (uu, um) = K.above(p, uniq.toList(), day, 50); val (pu, pm) = K.above(p, uniq.toList(), day - 21, 50)
            val overall = uu * 100.0 / um; val overallPrev = if (pm > 0) pu * 100.0 / pm else null
            val asOf = p.dates[day]
            val widest = rows.first(); val narrowest = rows.last()
            val measured = rows.sumOf { it.m }; val listed = rows.sumOf { it.total }
            val skipped = Sectors.ALL.size - rows.size
            val c = Card("Sector breadth · above 50-day average · ${K.d(asOf)}", "blue")
                .headline("${K.label(widest.s)} broadest at ${widest.pct.roundToInt()}%", "${K.label(narrowest.s)} narrowest at ${narrowest.pct.roundToInt()}% · all ${um} sector stocks: ${overall.roundToInt()}% above their 50-day average" +
                    (overallPrev?.let { " (${K.pts(overall - it)} in a month)" } ?: ""), N.tone(overall - 50))
                .viz("bullet", (rows.size * 18 + 14).coerceIn(120, 330), mapOf("max" to 100, "items" to rows.map { r ->
                    mapOf("label" to K.label(r.s), "value" to r1(r.pct), "target" to r.prev?.let { r1(it) }, "status" to if (r.prev == null || r.pct >= r.prev) "up" else "down",
                        "text" to "${r.pct.roundToInt()}%", "note" to "${r.up} of ${r.m} measured members above 50-day avg · a month ago ${r.prev?.let { "${it.roundToInt()}%" } ?: "—"} · above 200-day ${if (r.m200 > 0) "${(r.up200 * 100.0 / r.m200).roundToInt()}%" else "—"}")
                }), "Bars: % of each sector's members above their 50-day average (0–100%). The tick marks a month ago; green bars widened since, red narrowed.")
            val grid = rows.filter { it.hist.size >= 4 }.sortedByDescending { abs(it.hist.last().second - it.hist.first().second) }.take(8)
            if (grid.isNotEmpty()) c.viz("sparkgrid", ((grid.size + 1) / 2 * 62 + 30).coerceIn(120, 300), mapOf("cols" to 2, "yLabel" to "% above 50-day", "xLabel" to "6 months",
                "items" to grid.map { r -> val ch = r.hist.last().second - r.hist.first().second
                    mapOf("label" to K.label(r.s), "t" to r.hist.map { p.dates[it.first].toString() }, "v" to r.hist.map { r1(it.second) }, "digits" to 0, "suffix" to "%",
                        "change" to r1(ch), "changeText" to (if (ch > 0) "+" else if (ch < 0) "−" else "") + abs(ch).roundToInt() + " pts") }),
                "Each panel: % of the sector's members above their 50-day average, every 5 sessions for about six months, for the ${grid.size} sectors whose breadth changed most; the tag is that change in points.")
            c.table("Breadth by sector", listOf("Sector", ">50d", ">200d", "1M chg", "Stocks"), rows.take(16).map { r ->
                val ch = r.prev?.let { r.pct - it }
                Card.TableRow(listOf(K.label(r.s), "${r.pct.roundToInt()}%", if (r.m200 > 0) "${(r.up200 * 100.0 / r.m200).roundToInt()}%" else "—", ch?.let { K.pts(it).replace(" pts", "") } ?: "—", "${r.m}/${r.total}"),
                    listOf("", "", "", ch?.let { N.tone(it) } ?: "", ""), "/sector ${r.s.short}")
            })
            if (measured < listed || skipped > 0) c.note("Measured $measured of $listed listed member slots" + (if (skipped > 0) "; $skipped sector${if (skipped > 1) "s" else ""} had under 3 members in your price history" else "") +
                ". A longer or fuller download (/data 1y) measures more.")
            return c.sources(SRC).put("asOf", asOf.toString())
                .pills("/sector ${narrowest.s.short}", "/sector ${widest.s.short}", "/breadth", "/rrg", "/sectormix")
                .json("Sector breadth on ${K.d(asOf)}: ${K.label(widest.s)} has ${widest.pct.roundToInt()}% of measured members above their 50-day average (broadest), ${K.label(narrowest.s)} ${narrowest.pct.roundToInt()}% (narrowest); " +
                    "across $um sector stocks ${overall.roundToInt()}% are above it${overallPrev?.let { ", vs ${it.roundToInt()}% a month ago" } ?: ""}. Source: NSE price history and NSE Indices members on this phone.")
        }
    }

    // ------------------------------------------------------------------ /sectorvalue

    object SectorValue : Feature {
        override val id = "sectorvalue"; override val usage = "/sectorvalue [sector]"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Sector P/E against its own 3-year range, and how much of the past year came from earnings vs re-rating"
        override val method = "NSE publishes a trailing P/E for each index every day; this phone keeps up to 3 years of it. Percentile = share of days in the window with a P/E at or below today's. " +
            "Premium = today's P/E ÷ the window's median − 1. Earnings per index unit are implied as close ÷ P/E, so over a year (1 + price change) = (1 + EPS change) × (1 + P/E change). " +
            "NSE's P/E uses reported trailing earnings, so the implied EPS steps when results come in."
        override val visuals = listOf(
            Visual("divbars", "Sector P/E vs its own 3-year median", Family.SECTORS, "See which sectors trade above or below their usual P/E of the last three years",
                "Which sector valuations are stretched or compressed against their own past", "", listOf("valuation", "pe", "sector", "median", "premium")),
            Visual("quadrant", "Earnings vs re-rating by sector", Family.SECTORS, "Split each sector's past-year move into earnings change and P/E change",
                "Whether a sector's rise was earned or came from a higher multiple", "", listOf("earnings", "rerating", "pe change", "sector")),
            Visual("block:table", "Sector P/E percentile table", Family.SECTORS, "Read P/E, 3-year range, percentile and P/B for the most and least stretched sectors",
                "Which sector valuations to study first", "", listOf("valuation", "percentile", "pb", "sector")),
            Visual("overlay", "One sector's P/E band over 3 years", Family.SECTORS, "See one sector's P/E history against its median, low and high",
                "Where today's multiple sits in the sector's own range", "IT", listOf("pe band", "valuation", "history")),
            Visual("multiline", "Sector price vs implied earnings", Family.SECTORS, "Compare one sector's price with its implied earnings, both rebased to 100",
                "Whether price has run ahead of or behind earnings", "IT", listOf("earnings", "price", "eps", "sector")),
        )

        private class V(val s: Sectors.Sector, val days: List<Sectors.IndexDay>) {
            val now = days.last(); val pe = now.pe!!
            val sorted = days.map { it.pe!! }.sorted()
            val med = sorted[sorted.size / 2]; val lo = sorted.first(); val hi = sorted.last()
            val pctile = sorted.count { it <= pe } * 100.0 / sorted.size
            val prem = (pe / med - 1) * 100
            private val yearAgo = days.lastOrNull { !it.date.isAfter(now.date.minusYears(1)) }?.takeIf { it.date >= now.date.minusYears(1).minusDays(10) }
            val epsCh = yearAgo?.let { ((now.close / pe) / (it.close / it.pe!!) - 1) * 100 }
            val peCh = yearAgo?.let { (pe / it.pe!! - 1) * 100 }
            val priceCh = yearAgo?.let { (now.close / it.close - 1) * 100 }
        }

        override suspend fun run(arg: String, f: Fetch): String {
            val hist = f.indexHistory(Sectors.ALL.map { it.index })
            if (hist.isEmpty()) return Card.error(Sec.NEED, "/data update")
            val vs = Sectors.ALL.mapNotNull { s ->
                val all = hist[s.index].orEmpty().filter { (it.pe ?: 0.0) > 0 && it.close > 0 }
                val end = all.lastOrNull()?.date ?: return@mapNotNull null
                all.filter { it.date > end.minusYears(3) }.takeIf { it.size >= 120 }?.let { V(s, it) }
            }
            if (vs.isEmpty()) return Card.error("Sector P/E history is not on your phone yet. NSE publishes it with the daily index file; a longer download fetches it.", "/data 3y")
            if (arg.isNotBlank()) {
                val s = Sectors.find(arg) ?: return Card.error("Which sector? Try ${Sectors.ALL.take(6).joinToString(", ") { it.short }}…", "/sectorvalue")
                return one(vs.firstOrNull { it.s == s } ?: return Card.error("${s.index} has under 120 days of P/E history on your phone.", "/sectorvalue"))
            }
            val asOf = vs.maxOf { it.now.date }
            val byPrem = vs.sortedByDescending { it.prem }
            val above = vs.count { it.pe > it.med }
            val top = vs.maxBy { it.pctile }; val bottom = vs.minBy { it.pctile }
            val dec = vs.filter { it.epsCh != null && it.peCh != null }
            val c = Card("Sector valuations · own 3-year P/E range · ${K.d(asOf)}", "blue")
                .headline("$above of ${vs.size} sectors above their 3-year median P/E", "Highest in own range: ${K.label(top.s)} (P/E ${K.f1(top.pe)}, ${K.ord(top.pctile.roundToInt())} percentile) · " +
                    "lowest: ${K.label(bottom.s)} (${K.f1(bottom.pe)}, ${K.ord(bottom.pctile.roundToInt())})", "blue")
                .viz("divbars", (byPrem.size * 15 + 56).coerceIn(140, 320), mapOf("unit" to "%", "digits" to 0, "xLabel" to "P/E vs own 3-year median (%)", "yLabel" to "Sector",
                    "items" to byPrem.map { v -> mapOf("label" to K.label(v.s), "value" to r1(v.prem), "tone" to "flat",
                        "note" to "P/E ${K.f1(v.pe)} · median ${K.f1(v.med)} · range ${K.f1(v.lo)}–${K.f1(v.hi)} · ${K.ord(v.pctile.roundToInt())} percentile") }),
                    "Bars: today's P/E against the sector's own median P/E over up to 3 years (right = above its usual multiple). Tap for the range and percentile.")
            if (dec.size >= 3) c.viz("quadrant", 300, mapOf("xLabel" to "Implied EPS change, 1Y", "yLabel" to "P/E change, 1Y", "xUnit" to "%", "yUnit" to "%", "xMid" to 0, "yMid" to 0,
                "quads" to listOf("P/E UP, EPS DOWN", "BOTH UP", "BOTH DOWN", "EPS UP, P/E DOWN"),
                "points" to dec.sortedByDescending { abs(it.epsCh!!) / 30 + abs(it.peCh!!) / 20 }.map { v -> mapOf("label" to K.label(v.s), "x" to r1(v.epsCh!!), "y" to r1(v.peCh!!), "note" to "price ${N.pct(v.priceCh!!)} over the year") }),
                "Dots: each sector's last-year change in implied earnings (across) and in P/E (up). Above the line the multiple expanded; right of it earnings grew.")
            val shown = vs.sortedByDescending { it.pctile }.let { if (it.size > 10) it.take(5) + it.takeLast(5) else it }
            return c.table("Most and least stretched vs own history", listOf("Sector", "P/E", "3Y range", "Pctile", "P/B"), shown.map { v ->
                Card.TableRow(listOf(K.label(v.s), K.f1(v.pe), "${K.f1(v.lo)}–${K.f1(v.hi)}", "${v.pctile.roundToInt()}", v.now.pb?.let { K.f1(it) } ?: "—"),
                    listOf("", "", "", if (v.pctile >= 80) "warn" else if (v.pctile <= 20) "blue" else "", ""), "/sectorvalue ${v.s.short}")
            })
                .note("A sector's P/E against its own past is one lens; earnings cycles and rates move what a fair multiple is. Not a recommendation.")
                .sources(SRC).put("asOf", asOf.toString())
                .pills("/sectorvalue ${top.s.short}", "/sectorvalue ${bottom.s.short}", "/sectorheat", "/rrg", "/sectorboard 1y")
                .json("Sector P/E vs own history to ${K.d(asOf)}: $above of ${vs.size} sectors above their 3-year median; highest in range ${K.label(top.s)} P/E ${K.f1(top.pe)} (${K.ord(top.pctile.roundToInt())} percentile, median ${K.f1(top.med)}), " +
                    "lowest ${K.label(bottom.s)} P/E ${K.f1(bottom.pe)} (${K.ord(bottom.pctile.roundToInt())} percentile). Source: NSE's published index P/E on this phone.")
        }

        private fun one(v: V): String {
            val t = v.days.map { it.date.toString() }
            val first = v.days.first()
            val eps0 = first.close / first.pe!!
            val c = Card("${v.s.index} · P/E band · ${K.d(v.days.first().date)} to ${K.d(v.now.date)}", "blue")
                .headline("P/E ${K.f1(v.pe)} · ${K.ord(v.pctile.roundToInt())} percentile of its range", "Median ${K.f1(v.med)} · low ${K.f1(v.lo)} · high ${K.f1(v.hi)}" +
                    (v.now.pb?.let { " · P/B ${K.f1(it)}" } ?: "") + (v.now.dy?.let { " · yield ${K.f2(it)}%" } ?: ""), if (v.pctile >= 80) "warn" else "blue")
                .viz("overlay", 260, mapOf("t" to t, "price" to v.days.map { r2(it.pe!!) }, "name" to "P/E", "unit" to "", "yLabel" to "P/E (×)", "xLabel" to "Date",
                    "levels" to listOf(mapOf("label" to "High", "short" to "Hi", "value" to v.hi, "color" to "red"), mapOf("label" to "Median", "short" to "Med", "value" to v.med, "color" to "saffron"),
                        mapOf("label" to "Low", "short" to "Lo", "value" to v.lo, "color" to "green"))),
                    "Line: NSE's daily trailing P/E for ${v.s.index}. Dashed: its median, low and high over the same ${v.days.size} sessions.")
                .viz("multiline", 220, mapOf("t" to t, "base" to 100, "yLabel" to "Rebased to 100", "xLabel" to "Date", "series" to listOf(
                    mapOf("name" to "Price", "color" to "blue", "v" to v.days.map { r1(it.close / first.close * 100) }),
                    mapOf("name" to "Implied EPS", "color" to "saffron", "v" to v.days.map { r1(it.close / it.pe!! / eps0 * 100) }))),
                    "Lines: the index level and its implied earnings (close ÷ P/E), both rebased to 100 at the start. A widening gap above means the multiple expanded.")
            if (v.epsCh != null) c.table("Past year, split", listOf("Price", "Implied EPS", "P/E"), listOf(Card.TableRow(listOf(N.pct(v.priceCh!!), N.pct(v.epsCh), N.pct(v.peCh!!)),
                listOf(N.tone(v.priceCh), N.tone(v.epsCh), N.tone(v.peCh)))))
            return c.note("P/E is NSE's trailing figure; earnings jump when quarterly results arrive. Not a recommendation.")
                .sources(SRC).put("asOf", v.now.date.toString())
                .pills("/sectorvalue", "/sectorpath ${v.s.short}", "/sector ${v.s.short} 1y", "/rrg")
                .json("${v.s.index} P/E ${K.f1(v.pe)} on ${K.d(v.now.date)}: ${K.ord(v.pctile.roundToInt())} percentile of ${v.days.size} sessions (median ${K.f1(v.med)}, range ${K.f1(v.lo)}–${K.f1(v.hi)})" +
                    (v.epsCh?.let { "; past year price ${N.pct(v.priceCh!!)} = implied EPS ${N.pct(it)} and P/E ${N.pct(v.peCh!!)}" } ?: "") + ". Source: NSE's published index P/E on this phone.")
        }
    }

    // ------------------------------------------------------------------ /sectorlead

    object SectorLead : Feature {
        override val id = "sectorlead"; override val usage = "/sectorlead [1m|3m|6m|1y]"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Sector leaders and laggards vs the Nifty 50, how that changed from the period before, and how steady"
        override val method = "Gap = sector index return − Nifty 50 return over the period (3 months by default), in percentage points, from NSE's official closes on this phone. " +
            "The period before is the same length ending where this one starts. Steadiness counts the weeks (of the last 26, each week's last close) in which the sector's weekly return beat the Nifty 50's."
        override val visuals = listOf(
            Visual("divbars", "Sector return gap to Nifty 50", Family.SECTORS, "See which sectors beat or trailed the Nifty 50 over the period, and by how much",
                "Which sectors lead the market now", "", listOf("leaders", "laggards", "sector", "outperform")),
            Visual("slope", "Sector gap: previous period vs latest", Family.SECTORS, "Compare each sector's gap to the index in the previous period with the latest one",
                "Which sectors flipped from laggard to leader or back", "", listOf("rotation", "flip", "sector", "change")),
            Visual("block:table", "Leaders and laggards with steadiness", Family.SECTORS, "Read the top and bottom sectors' gaps and how many of 26 weeks they beat the index",
                "Whether leadership is steady or rests on a few weeks", "", listOf("leaders", "consistency", "weeks", "sector")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val nifty = book.series[K.BENCH] ?: return noBench()
            val p = periodIn(arg, Period.M3, setOf(Period.M1, Period.M3, Period.M6, Period.Y1))
            val asOf = nifty.points.last().first
            val start = p.start(asOf); val prevStart = p.start(start)
            val nNow = nifty.change(start, asOf) ?: return Card.error("Your index history does not reach back ${p.label} yet.", "/data 1y")
            val nPrev = nifty.change(prevStart, start)
            val nw = K.weekly(nifty.points).takeLast(27)
            data class L(val s: Sectors.Sector, val gap: Double, val prev: Double?, val beat: Int, val weeks: Int)
            val rows = Sectors.ALL.mapNotNull { s ->
                val ser = book.series[s.index] ?: return@mapNotNull null
                val ch = ser.change(start, asOf) ?: return@mapNotNull null
                val prev = if (nPrev != null) ser.change(prevStart, start)?.let { (it - nPrev) * 100 } else null
                val wk = nw.zipWithNext().mapNotNull { (a, b) -> val x = ser.at(a.first)?.second; val y = ser.at(b.first)?.second
                    if (x == null || y == null) null else (y / x - 1) > (b.second / a.second - 1) }
                L(s, (ch - nNow) * 100, prev, wk.count { it }, wk.size)
            }.sortedByDescending { it.gap }
            if (rows.size < 3) return Card.error(Sec.NEED, "/data update")
            val beat = rows.count { it.gap > 0 }
            val top = rows.first(); val bottom = rows.last()
            val withPrev = rows.filter { it.prev != null }
            val sep = withPrev.flatMap { listOf(it.gap, it.prev!!) }.let { v -> ((v.maxOrNull() ?: 0.0) - (v.minOrNull() ?: 0.0)) / 11 }
            val flips = mutableListOf<L>()
            val better = withPrev.filter { it.gap > it.prev!! }.sortedByDescending { it.gap - it.prev!! }
            val worse = withPrev.filter { it.gap < it.prev!! }.sortedBy { it.gap - it.prev!! }
            (0 until maxOf(better.size, worse.size)).flatMap { listOfNotNull(better.getOrNull(it), worse.getOrNull(it)) }.forEach { r ->
                if (flips.size < 6 && flips.none { abs(it.prev!! - r.prev!!) < sep || abs(it.gap - r.gap) < sep }) flips += r }
            val c = Card("Sector leaders · ${p.label} vs Nifty 50 · ${K.d(start)} to ${K.d(asOf)}", "blue")
                .headline("${K.label(top.s)} ${K.pts(top.gap)} ahead of the Nifty 50", "${K.label(bottom.s)} ${K.pts(bottom.gap)} behind · $beat of ${rows.size} sectors beat it · Nifty 50 ${N.pct(nNow * 100)} over ${p.label}", "blue")
                .viz("divbars", (rows.size * 15 + 56).coerceIn(140, 320), mapOf("unit" to "%", "digits" to 1, "xLabel" to "Return minus Nifty 50's (pts)", "yLabel" to "Sector",
                    "legend" to listOf("Beat Nifty 50", "Trailed"),
                    "items" to rows.map { r -> mapOf("label" to K.label(r.s), "value" to r1(r.gap), "note" to "beat the index in ${r.beat} of ${r.weeks} weeks" + (r.prev?.let { " · previous ${p.label} ${K.pts(it)}" } ?: "")) }),
                    "Bars: each sector's ${p.label} return minus the Nifty 50's (${N.pct(nNow * 100)}), in percentage points.")
            if (flips.size >= 2) c.viz("slope", (flips.size * 26 + 60).coerceIn(180, 300), mapOf("leftLabel" to "Prev ${p.label}", "rightLabel" to "Last ${p.label}", "unit" to "%",
                "items" to flips.map { r -> mapOf("label" to K.label(r.s), "a" to r1(r.prev!!), "b" to r1(r.gap), "textA" to r.prev.roundToInt().let { if (it > 0) "+$it" else if (it < 0) "−${-it}" else "0" }, "textB" to K.pts(r.gap)) }),
                "Lines: gap to the Nifty 50 (points) in the previous ${p.label} (${K.d(prevStart)} to ${K.d(start)}) and the latest one, for sectors whose gap changed most (close neighbours left out so labels stay readable). Green improved, red worsened.")
            val shown = if (rows.size > 8) rows.take(4) + rows.takeLast(4) else rows
            return c.table("Leaders and laggards", listOf("Sector", "Gap", "Prev", "Weeks beat"), shown.map { r ->
                Card.TableRow(listOf(K.label(r.s), K.pts(r.gap).replace(" pts", ""), r.prev?.let { K.pts(it).replace(" pts", "") } ?: "—", "${r.beat}/${r.weeks}"),
                    listOf("", N.tone(r.gap), r.prev?.let { N.tone(it) } ?: "", ""), "/sectorpath ${r.s.short}")
            })
                .sources(SRC).put("asOf", asOf.toString())
                .pills("/sectorpath ${top.s.short}", "/sectorpath ${bottom.s.short}", "/rrg", if (p == Period.M3) "/sectorlead 1m" else "/sectorlead 3m", "/sectorheat vs nifty")
                .json("Over ${p.label} to ${K.d(asOf)} the Nifty 50 moved ${N.pct(nNow * 100)}; ${K.label(top.s)} led it by ${K.pts(top.gap)} (beat it in ${top.beat} of ${top.weeks} weeks) and ${K.label(bottom.s)} trailed by ${K.pts(bottom.gap)}; " +
                    "$beat of ${rows.size} sectors beat it. Source: NSE index closes on this phone.")
        }
    }

    // ------------------------------------------------------------------ /sectorpath

    object SectorPath : Feature {
        override val id = "sectorpath"; override val usage = "/sectorpath IT [6m|1y|3y]"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "One sector against the Nifty 50: relative line, month-by-month gap and its rotation path"
        override val method = "Relative line = sector index close ÷ Nifty 50 close, rebased to 100 at the start (rising = beating the index); its 50-session average uses the full history. " +
            "Monthly gap = sector's month return − Nifty 50's month return, between month-end closes (the latest month is to date). " + K.RRG_METHOD
        override val visuals = listOf(
            Visual("overlay", "Sector relative line vs Nifty 50", Family.SECTORS, "See whether one sector has been gaining or losing ground against the market",
                "Whether a sector's relative trend is rising, falling or turning", "IT", listOf("relative strength", "sector", "ratio", "vs nifty")),
            Visual("netbars", "Sector's monthly gap to Nifty 50", Family.SECTORS, "Read each month's gap between one sector and the Nifty 50 for a year",
                "In which months the sector won or lost ground", "IT", listOf("monthly", "relative", "sector", "gap")),
            Visual("rrg", "One sector's rotation path", Family.SECTORS, "Follow one sector's half-year path through the rotation quadrants",
                "Where the sector is in its relative cycle", "IT", listOf("rotation", "rrg", "path", "sector")),
            Visual("block:table", "Sector vs Nifty 50 by period", Family.SECTORS, "Compare one sector's return with the Nifty 50's from one month to three years",
                "Over which horizons the sector beat the index", "IT", listOf("returns", "periods", "sector", "benchmark")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val nifty = book.series[K.BENCH] ?: return noBench()
            val words = arg.replace(Regex("""(?i)\b(1m|3m|6m|1y|3y|5y|ytd)\b"""), " ").trim()
            if (words.isBlank()) return Card.error("Which sector? e.g. /sectorpath IT or /sectorpath PSU Bank.", "/sectorpath IT", "/sectorpath Bank", "/rrg")
            val s = Sectors.find(words) ?: return Card.error("Which sector? Try ${Sectors.ALL.take(6).joinToString(", ") { it.short }}…", "/rrg")
            val ser = book.series[s.index] ?: return Card.error("No history for ${s.index} yet.", "/data update")
            val p = periodIn(arg, Period.Y1, setOf(Period.M6, Period.Y1, Period.Y3))
            val bm = nifty.points.toMap()
            val rel = ser.points.mapNotNull { (d, c) -> bm[d]?.let { d to c / it } }
            val asOf = rel.lastOrNull()?.first ?: return Card.error("No shared history of ${s.index} and the Nifty 50 yet.", "/data update")
            val from = rel.indexOfFirst { it.first > p.start(asOf) }
            if (from < 0 || rel.size - from < 40) return Card.error("Your history of ${s.index} does not cover ${p.label} yet.", "/data 3y")
            val avg = rel.indices.map { i -> if (i < 49) null else (i - 49..i).sumOf { rel[it].second } / 50 }
            val base = rel[from].second
            val win = rel.drop(from)
            val relNow = win.last().second / base * 100
            val vsAvg = avg.last()?.let { (rel.last().second / it - 1) * 100 }
            val label = K.label(s)
            val ends = K.monthEnds(rel.map { it.first }).takeLast(13)
            val months = ends.zipWithNext().mapNotNull { (a, b) ->
                val sa = ser.at(a)?.second; val sb = ser.at(b)?.second; val na = bm[a]; val nb = bm[b]
                if (sa == null || sb == null || na == null || nb == null) null else Triple(b, (sb / sa - (nb / na)) * 100, sb / sa - 1)
            }
            val path = K.rrg(ser, nifty)
            val gap = ser.change(p, asOf)?.let { a -> nifty.change(p, asOf)?.let { (a - it) * 100 } } ?: (relNow - 100)
            val c = Card("${s.index} vs Nifty 50 · ${p.label} · to ${K.d(asOf)}", "blue")
                .headline("$label ${if (gap >= 0) "beat" else "trailed"} the Nifty 50 by ${K.f1(abs(gap))} pts over ${p.label}",
                    listOfNotNull(vsAvg?.let { "relative line ${K.f1(abs(it))}% ${if (it >= 0) "above" else "below"} its 50-day average" },
                        path.takeIf { it.size > 1 }?.let { "rotation: ${K.quad(it.last()).label} for ${K.weeksIn(it)} wk" }).joinToString(" · "), N.tone(gap))
                .viz("overlay", 240, mapOf("t" to win.map { it.first.toString() }, "price" to win.map { r2(it.second / base * 100) }, "name" to "$label ÷ Nifty 50", "unit" to "",
                    "yLabel" to "Relative, start = 100", "xLabel" to "Date",
                    "lines" to listOf(mapOf("name" to "50-day avg", "color" to "saffron", "v" to avg.drop(from).map { it?.let { a -> r2(a / base * 100) } }))),
                    "Line: ${s.index} ÷ Nifty 50, rebased to 100 at ${K.d(win.first().first)}; rising means the sector is beating the index. Saffron: its 50-day average.")
            if (months.size >= 3) c.viz("netbars", (months.size * 18 + 52).coerceIn(160, 300), mapOf("unit" to "%", "horizontal" to true, "signed" to true, "yLabel" to "Month",
                "xLabel" to "Gap to Nifty 50 (pts)", "items" to months.map { (d, g, r) -> mapOf("label" to K.mon(d) + if (d == asOf && d.lengthOfMonth() != d.dayOfMonth) "*" else "",
                    "value" to r2(g), "note" to "$label ${N.pct(r * 100)} in the month") }),
                "Bars: each month's sector return minus the Nifty 50's, in points (* = month to date). Right = the sector won ground that month.")
            if (path.size > 26) {
                val tail = path.takeLast(26)
                c.viz("rrg", 280, mapOf("xLabel" to "RS-Ratio", "yLabel" to "RS-Momentum", "centre" to 100, "points" to listOf(mapOf("label" to label,
                    "tail" to tail.map { listOf(r2(it.ratio), r2(it.mom)) }, "dates" to tail.map { it.date.toString() }, "quadrant" to K.quad(tail.last()).label,
                    "note" to "${K.quad(tail.last()).label} for ${K.weeksIn(path)} wk"))),
                    "Path: the sector's weekly position over 26 weeks on the rotation graph (RS-Ratio across, RS-Momentum up, 100 = in line with the Nifty 50). The big dot is this week.")
            }
            val per = listOf(Period.M1, Period.M3, Period.M6, Period.Y1, Period.Y3).mapNotNull { q ->
                val a = ser.change(q, asOf); val b = nifty.change(q, asOf); if (a == null || b == null) null else Triple(q, a, b)
            }
            c.table("$label vs Nifty 50", listOf("Period", label, "Nifty 50", "Gap"), per.map { (q, a, b) ->
                Card.TableRow(listOf(q.label, Sec.p(a), Sec.p(b), K.pts((a - b) * 100).replace(" pts", "")), listOf("", N.tone(a), N.tone(b), N.tone(a - b)))
            })
            return c.sources(SRC).put("asOf", asOf.toString())
                .pills("/sector ${s.short} 1y", "/sectorvalue ${s.short}", "/rrg", "/sectorlead", "/sectorwidth")
                .json("${s.index} vs Nifty 50 over ${p.label} to ${K.d(asOf)}: relative line ${K.f1(relNow)} (start 100)" + (vsAvg?.let { ", ${K.f1(it)}% vs its 50-day average" } ?: "") +
                    (path.lastOrNull()?.let { "; rotation quadrant ${K.quad(it).label} (RS-Ratio ${K.f1(it.ratio)}, RS-Momentum ${K.f1(it.mom)})" } ?: "") +
                    "; " + per.joinToString(", ") { (q, a, b) -> "${q.label} ${Sec.p(a)} vs ${Sec.p(b)}" } + ". Source: NSE index closes on this phone.")
        }
    }

    // ------------------------------------------------------------------ /sectormix

    object SectorMix : Feature {
        override val id = "sectormix"; override val usage = "/sectormix"; override val group = Group.MARKET; override val needsWeb = false
        override val requires = "market"
        override val help = "Where the market's trading money goes: each sector's share of traded value and how it shifted"
        override val method = "Traded value (₹) from NSE's daily bhavcopy in your price history. A sector's share = traded value of its official members (NSE Indices lists) over the last 20 sessions ÷ " +
            "traded value of every stock in your history over the same sessions. Sectors overlap (a bank is in Bank, Private Bank and Financial Services), so shares do not add up to 100%. " +
            "Compared with the 20 sessions ending 63 sessions earlier; \"vs 1Y\" = the last 20 sessions' daily average ÷ the daily average over the last 250 sessions."
        override val visuals = listOf(
            Visual("netbars", "Sector share of market turnover", Family.SECTORS, "See which sectors take the biggest share of the market's traded value right now",
                "Where trading attention is concentrated", "", listOf("turnover", "traded value", "sector", "share", "money")),
            Visual("divbars", "Shift in sector turnover share", Family.SECTORS, "See which sectors gained or lost share of traded value against three months ago",
                "Where trading money is rotating to and from", "", listOf("turnover", "rotation", "sector", "shift")),
            Visual("block:table", "Biggest turnover shifts", Family.SECTORS, "Read the sectors whose share of traded value moved most, with ₹ crore a day",
                "Which sectors' activity to check next", "", listOf("turnover", "crore", "sector", "activity")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val book = f.sectors() ?: return Card.error(Sec.NEED, "/data update")
            val p = f.market(300) ?: return Card.error("Sector turnover needs your NSE price history on the phone.", "/data 1y")
            val day = p.days - 1; val back = day - 63
            if (back < 19) return Card.error("Sector turnover needs at least four months of price history.", "/data 1y")
            val everyone = p.symbols.indices.toList()
            val total = K.turnover(p, everyone, day, 20); val totalPrev = K.turnover(p, everyone, back, 20)
            if (total <= 0 || totalPrev <= 0) return Card.error("No traded value in your price history for the last 20 sessions.", "/data update")
            val yearN = minOf(250, day + 1)
            data class X(val s: Sectors.Sector, val share: Double, val prev: Double, val crDay: Double, val surge: Double?, val found: Int, val listed: Int)
            val rows = Sectors.ALL.mapNotNull { s ->
                val members = book.members[s.index].orEmpty(); val idx = members.mapNotNull { p.of(it) }
                if (idx.isEmpty()) return@mapNotNull null
                val t = K.turnover(p, idx, day, 20); if (t <= 0) return@mapNotNull null
                val yr = K.turnover(p, idx, day, yearN)
                X(s, t / total * 100, K.turnover(p, idx, back, 20) / totalPrev * 100, t / 20 / 1e7, if (yr > 0 && yearN >= 120) (t / 20) / (yr / yearN) else null, idx.size, members.size)
            }.sortedByDescending { it.share }
            if (rows.size < 3) return Card.error("Too few sector members are in your price history to split turnover by sector.", "/data 1y")
            val asOf = p.dates[day]
            val shifts = rows.sortedByDescending { it.share - it.prev }
            val up = shifts.first(); val down = shifts.last(); val top = rows.first()
            val c = Card("Sector turnover · last 20 sessions · to ${K.d(asOf)}", "blue")
                .headline("${K.label(top.s)} stocks took ${K.f1(top.share)}% of traded value", "Biggest gain in share: ${K.label(up.s)} ${K.pts(up.share - up.prev)} · biggest drop: ${K.label(down.s)} ${K.pts(down.share - down.prev)} vs 3 months ago", "blue")
                .viz("netbars", (rows.size * 15 + 52).coerceIn(140, 320), mapOf("unit" to "%", "horizontal" to true, "color" to "blue", "yLabel" to "Sector", "xLabel" to "Share of traded value (%)",
                    "items" to rows.map { r -> mapOf("label" to K.label(r.s), "value" to r1(r.share), "note" to "₹${N.num(r.crDay, 0)} Cr a day · ${r.found} of ${r.listed} members in your history") }),
                    "Bars: share of the traded value of all ${p.symbols.size} stocks in your history that went to each sector's members over the last 20 sessions. Sectors overlap, so they add to more than 100%.")
                .viz("divbars", (shifts.size * 15 + 56).coerceIn(140, 320), mapOf("unit" to "%", "digits" to 1, "xLabel" to "Change in share vs 3 months ago (pts)", "yLabel" to "Sector",
                    "legend" to listOf("Gained share", "Lost share"),
                    "items" to shifts.map { r -> mapOf("label" to K.label(r.s), "value" to r1(r.share - r.prev), "note" to "${K.f1(r.prev)}% → ${K.f1(r.share)}%") }),
                    "Bars: change in each sector's share of traded value, last 20 sessions against the 20 sessions ending three months earlier (percentage points).")
            val moved = rows.sortedByDescending { abs(it.share - it.prev) }.take(8)
            return c.table("Biggest shifts", listOf("Sector", "Share", "3M ago", "₹ Cr/day", "vs 1Y"), moved.map { r ->
                Card.TableRow(listOf(K.label(r.s), "${K.f1(r.share)}%", "${K.f1(r.prev)}%", N.num(r.crDay, 0), r.surge?.let { "${K.f1(it)}×" } ?: "—"),
                    listOf("", N.tone(r.share - r.prev), "", "", r.surge?.let { if (it >= 1.3) "warn" else "" } ?: ""), "/sector ${r.s.short}")
            })
                .note("Traded value shows where activity is, not whether it was buying or selling.")
                .sources(SRC).put("asOf", asOf.toString())
                .pills("/sector ${up.s.short}", "/sectorwidth", "/rrg", "/sectorheat", "/volume")
                .json("Last 20 sessions to ${K.d(asOf)}: ${K.label(top.s)} members took ${K.f1(top.share)}% of traded value across ${p.symbols.size} stocks in the history; " +
                    "${K.label(up.s)} gained the most share (${K.f1(up.prev)}% → ${K.f1(up.share)}%), ${K.label(down.s)} lost the most (${K.f1(down.prev)}% → ${K.f1(down.share)}%). Source: NSE bhavcopy history on this phone.")
        }
    }
}

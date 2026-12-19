package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Sectors.Period
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.IndexValKit.Ix
import com.quantonedge.app.ai.term.packs.IndexValKit.band
import com.quantonedge.app.ai.term.packs.IndexValKit.d
import com.quantonedge.app.ai.term.packs.IndexValKit.f0
import com.quantonedge.app.ai.term.packs.IndexValKit.f1
import com.quantonedge.app.ai.term.packs.IndexValKit.f2
import com.quantonedge.app.ai.term.packs.IndexValKit.ord
import com.quantonedge.app.ai.term.packs.IndexValKit.short

/** Index valuation and structure: NSE's own P/E, P/B, dividend yield and closes for ~170 indices, read on the phone. */
object IndexValPack : Pack {
    override val name = "Index valuation & structure"
    override val features: List<Feature> get() = listOf(IndexPe, IndexVal, IndexMap, IndexYield, IndexLadder, IndexRange, IndexRisk, IndexValConstituents, IndexValMix)

    private const val DEFAULT = "Nifty 50"
    private fun pctTone(p: Double) = if (p >= 80) "warn" else if (p <= 20) "blue" else ""
    private fun pctWord(p: Double) = when { p >= 80 -> "rich vs its own 3 years"; p <= 20 -> "cheap vs its own 3 years"; else -> "mid-range for its own 3 years" }
    private fun span(ix: Ix) = "${d(ix.days.first().date)} – ${d(ix.last.date)}"

    private suspend fun one(arg: String, f: Fetch, need: (Ix) -> Boolean): Ix? {
        val all = IndexValKit.load(f); if (all.isEmpty()) return null
        val name = if (arg.isBlank()) DEFAULT else IndexValKit.resolve(arg, all.keys) ?: return null
        return all[name]?.takeIf(need)
    }
    private fun missing(arg: String, what: String) = Card.error("No stored $what for \"${arg.ifBlank { DEFAULT }}\". Name an NSE index such as Nifty 50, Bank, IT or Midcap 150 — or download 3 years of history.", "/data 3y", "/indexval")

    // ------------------------------------------------------------------ /indexpe
    object IndexPe : Feature {
        override val id = "indexpe"
        override val usage = "/indexpe Nifty 50"
        override val help = "An index's P/E over 3 years: its own band, percentile, and whether earnings or re-rating moved it"
        override val group = Group.MARKET
        override val needsWeb = false
        override val requires = "market"
        override val method = IndexValKit.METHOD + " Implied earnings = index level ÷ P/E, so over any span (1 + price change) = (1 + earnings change) × (1 + P/E change)."
        override val triggers = listOf(Regex("""(?i)\b(nifty|index)( \w+)? p/?e (history|band|percentile)\b"""))
        override val visuals = listOf(
            Visual("overlay", "Index P/E with its own 3-year band", Family.VALUATION, "See whether an index's P/E is high or low against its own recent past",
                "Whether today's index valuation is stretched or ordinary", "Nifty 50", listOf("index pe", "nifty pe", "valuation band", "pe history")),
            Visual("histogram", "How often the index traded at each P/E", Family.VALUATION, "Read how rare today's P/E is among every trading day of 3 years",
                "How unusual today's multiple is", "Nifty 50", listOf("pe distribution", "percentile", "nifty valuation")),
            Visual("multiline", "Price vs earnings vs re-rating", Family.INDICES, "Split an index's move into earnings growth and P/E change",
                "Whether a rally came from earnings or from paying more", "Nifty 50", listOf("earnings growth", "re-rating", "index eps")),
            Visual("block:verdict", "P/E percentile verdict", Family.VALUATION, "Get the index P/E, its percentile, median and 1-year change in one box",
                "Where the index sits in its own valuation range", "Nifty 50"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val ix = one(arg, f) { it.pes.size >= 120 } ?: return missing(arg, "P/E history")
            val pe = ix.days.filter { (it.pe ?: 0.0) > 0 }
            val b = band(ix.pes, pe.last().pe)!!
            val now = pe.last(); val s = short(ix.name)
            val yAgo = ix.at(now.date.minusYears(1))?.takeIf { (it.pe ?: 0.0) > 0 && ix.days.first().date <= now.date.minusYears(1).plusDays(7) }
            val price1 = yAgo?.let { (now.close / it.close - 1) * 100 }
            val eps1 = yAgo?.let { (IndexValKit.eps(now)!! / IndexValKit.eps(it)!! - 1) * 100 }
            val pe1 = yAgo?.let { (now.pe!! / it.pe!! - 1) * 100 }
            val lo = pe.minBy { it.pe!! }; val hi = pe.maxBy { it.pe!! }

            val sorted = ix.pes.sorted(); val x0 = IndexValKit.quantile(sorted, .01); val x1 = IndexValKit.quantile(sorted, .99)
            val inRange = sorted.filter { it in x0..x1 }; val left = sorted.size - inRange.size
            val k = 16; val w = (x1 - x0) / k
            val bins = (0 until k).map { i -> val a = x0 + i * w; val z = if (i == k - 1) x1 + 1e-9 else a + w
                mapOf("x0" to a, "x1" to a + w, "count" to inRange.count { it >= a && it < z }) }

            val base = pe.first(); val e0 = IndexValKit.eps(base)!!
            val c = Card("${ix.name} · P/E · ${span(ix)}", "blue")
                .headline("P/E ${f1(b.now)} · ${ord(b.pct)} percentile", "${pctWord(b.pct)} · median ${f1(b.med)} · range ${f1(b.min)}–${f1(b.max)}" +
                    (if (eps1 != null) " · 1Y earnings ${N.pct(eps1)}, price ${N.pct(price1!!)}" else ""), pctTone(b.pct))
                .viz("overlay", 240, mapOf("t" to pe.map { it.date.toString() }, "price" to pe.map { it.pe }, "name" to "$s P/E", "unit" to "", "yLabel" to "P/E (×)", "xLabel" to "Date",
                    "band" to mapOf("name" to "Middle 80% of days", "upper" to pe.map { b.p90 }, "lower" to pe.map { b.p10 }),
                    "levels" to listOf(mapOf("label" to "Median", "short" to "Med", "value" to b.med, "color" to "saffron"))),
                    "Line: ${ix.name}'s daily P/E as NSE publishes it. Shaded: the middle 80% of its own days (10th–90th percentile); dashed: the median.")
                .viz("histogram", 200, mapOf("bins" to bins, "xUnit" to "", "xLabel" to "P/E", "yLabel" to "Days",
                    "markers" to listOf(mapOf("x" to b.now, "label" to "Now ${f1(b.now)}", "color" to "saffron"), mapOf("x" to b.med, "label" to "Median", "color" to "muted"))),
                    "Bars: number of trading days at each P/E level over ${span(ix)}" + (if (left > 0) "; $left extreme days outside the 1st–99th percentile are left out" else "") + ".")
                .viz("multiline", 220, mapOf("t" to pe.map { it.date.toString() }, "base" to 100, "yLabel" to "Rebased to 100", "xLabel" to "Date", "series" to listOf(
                    mapOf("name" to "Price", "color" to "blue", "v" to pe.map { it.close / base.close * 100 }),
                    mapOf("name" to "Earnings", "color" to "green", "v" to pe.map { IndexValKit.eps(it)!! / e0 * 100 }),
                    mapOf("name" to "P/E", "color" to "saffron", "v" to pe.map { it.pe!! / base.pe!! * 100 }))),
                    "All three start at 100 on ${d(base.date)}. Earnings = level ÷ P/E; price = earnings × P/E, so the price line is the other two multiplied.")
                .verdict("${ix.name} P/E vs its own history", "${ord(b.pct)} pct", pctTone(b.pct).ifEmpty { "blue" },
                    "P/E ${f1(b.now)} is higher than on ${f0(b.pct)}% of ${b.n} trading days since ${d(ix.days.first().date)}; the middle 80% ran ${f1(b.p10)}–${f1(b.p90)}.",
                    listOfNotNull(Card.VerdictItem("Median P/E", f1(b.med)),
                        Card.VerdictItem("Low · high", "${f1(lo.pe!!)} (${d(lo.date)}) · ${f1(hi.pe!!)} (${d(hi.date)})"),
                        yAgo?.let { Card.VerdictItem("P/E a year ago", "${f1(it.pe!!)} → ${f1(b.now)} (${N.pct(pe1!!)})", N.tone(pe1)) },
                        eps1?.let { Card.VerdictItem("Earnings, 1 year", N.pct(it), N.tone(it)) },
                        price1?.let { Card.VerdictItem("Price, 1 year", N.pct(it), N.tone(it)) },
                        Card.VerdictItem("P/B · yield", "${now.pb?.let { f2(it) } ?: "—"} · ${now.dy?.let { f2(it) + "%" } ?: "—"}")))
                .note("Valuation is a description of the past three years, not a forecast. NSE computes index P/E from trailing reported earnings.")
                .pills("/indexrange ${ix.name}", "/indexval", "/indexmap", "/indexrisk ${ix.name}", "/indexyield")
                .sources(IndexValKit.SRC)
            return c.json("${ix.name} P/E ${f1(b.now)} on ${d(now.date)} is at the ${ord(b.pct)} percentile of ${b.n} days since ${d(ix.days.first().date)} (median ${f1(b.med)}, range ${f1(b.min)}–${f1(b.max)})" +
                (if (eps1 != null) "; over 1 year earnings ${N.pct(eps1)}, P/E ${N.pct(pe1!!)}, price ${N.pct(price1!!)}" else "") + ". Source: NSE index file on this phone.")
        }
    }

    // ------------------------------------------------------------------ /indexval
    private class Row(val ix: Ix, val b: IndexValKit.Band)
    private fun peRows(list: List<Ix>) = list.mapNotNull { ix -> if (ix.pes.size < 250) null else band(ix.pes, ix.last.pe)?.let { Row(ix, it) } }.sortedByDescending { it.b.pct }

    private fun dot(r: Row, now: Double = r.b.now, digits: Int = 1, suffix: String = "", label: String = short(r.ix.name)) = mapOf(
        "label" to label, "lo" to r.b.p5, "q1" to r.b.p25, "med" to r.b.med, "q3" to r.b.p75, "hi" to r.b.p95, "now" to now, "pct" to r.b.pct, "digits" to digits, "suffix" to suffix,
        "note" to "${r.ix.name}: ${f1(now)}$suffix now, median ${f1(r.b.med)}$suffix, 3-year low ${f1(r.b.min)}$suffix, high ${f1(r.b.max)}$suffix")

    object IndexVal : Feature {
        override val id = "indexval"
        override val usage = "/indexval sector"
        override val help = "Where every NSE index's P/E sits inside its own 3-year range (broad, sector, strategy, thematic, all)"
        override val group = Group.MARKET
        override val needsWeb = false
        override val requires = "market"
        override val method = IndexValKit.METHOD + " Bars span the 5th–95th percentile of each index's own daily P/E (thick part: 25th–75th); the dot is today. " +
            "The grid compares the P/E on four dates with the same index's 3-year median."
        override val triggers = listOf(Regex("""(?i)\b(index|indices|sector) valuations?\b"""), Regex("""(?i)\bwhich (index|indices|sectors?) (is|are) (cheap|expensive)\b"""))
        override val visuals = listOf(
            Visual("dotrange", "Each index's P/E inside its own range", Family.INDICES, "Compare how stretched each index is against its own history, not against others",
                "Which indices are rich or cheap relative to their usual P/E", "", listOf("index valuation", "pe range", "cheap index", "expensive index")),
            Visual("heatgrid", "P/E vs own median, 2 years to now", Family.VALUATION, "See which indices re-rated or de-rated over the last two years",
                "Whether a rich or cheap reading is new or long-standing", "", listOf("re-rating", "de-rating", "pe trend")),
            Visual("block:table", "Index P/E percentile table", Family.INDICES, "Look up any index's P/E, median and percentile", "Which index card to open next", ""),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val all = IndexValKit.load(f); if (all.isEmpty()) return Card.error(IndexValKit.NEED, "/data 3y")
            val (label, list) = IndexValKit.universe(all, arg)
            val rows = peRows(list)
            if (rows.size < 3) return Card.error("Fewer than 3 $label have a year of stored P/E history. Download 3 years of market history.", "/data 3y", "/indexval all")
            val asOf = rows.maxOf { it.ix.last.date }
            val shown = if (rows.size > 12) rows.take(6) + rows.takeLast(6) else rows
            val above = rows.count { it.b.now > it.b.med }
            val top = rows.first(); val bot = rows.last()
            val dates = listOf("2Y ago" to asOf.minusYears(2), "1Y ago" to asOf.minusYears(1), "3M ago" to asOf.minusMonths(3), "Now" to asOf)
            val cells = shown.map { r -> dates.map { (_, dt) -> r.ix.at(dt)?.takeIf { !r.ix.days.first().date.isAfter(dt.plusDays(7)) }?.pe?.takeIf { it > 0 }?.let { Math.round((it / r.b.med - 1) * 100).toDouble() } } }
            val lim = cells.flatten().filterNotNull().maxOfOrNull { kotlin.math.abs(it) }?.coerceAtLeast(5.0) ?: 5.0
            val table = (if (rows.size > 16) rows.take(8) + rows.takeLast(8) else rows).map { r ->
                Card.TableRow(listOf(short(r.ix.name), f1(r.b.now), f1(r.b.med), ord(r.b.pct), N.pct((r.b.now / r.b.med - 1) * 100, 0)),
                    listOf("", "", "", pctTone(r.b.pct), ""), action = "/indexpe ${r.ix.name}") }
            return Card("Index P/E vs own history · $label · ${d(asOf)}", "blue")
                .headline("$above of ${rows.size} above their own median P/E", "Richest vs own past: ${short(top.ix.name)} (${ord(top.b.pct)} pct) · cheapest: ${short(bot.ix.name)} (${ord(bot.b.pct)} pct)", if (above * 2 > rows.size) "warn" else "blue")
                .viz("dotrange", 36 + shown.size * 24, mapOf("lowLabel" to "5th pct", "highLabel" to "95th pct", "rows" to shown.map { dot(it) }),
                    "Each bar is one index's own 3-year P/E range (thin: 5th–95th percentile, thick: middle half, tick: median); the dot is today, with its percentile on the right." +
                        (if (shown.size < rows.size) " Showing the 6 richest and 6 cheapest of ${rows.size}." else ""))
                .viz("heatgrid", 62 + 40 + shown.size * 18, mapOf("rows" to shown.map { short(it.ix.name) }, "cols" to dates.map { it.first }, "cells" to cells,
                    "min" to -lim, "max" to lim, "digits" to 0, "unit" to "% vs own 3-year median P/E", "xLabel" to "When", "yLabel" to "Index"),
                    "Each cell: that day's P/E against the index's own 3-year median (%). Saffron = above its usual multiple, blue = below.")
                .table("P/E percentile (tap for the index)", listOf("Index", "P/E", "Median", "Pctile", "vs med"), table)
                .pills("/indexpe ${top.ix.name}", "/indexpe ${bot.ix.name}", "/indexmap", if (arg.isBlank()) "/indexval strategy" else "/indexval", "/indexyield")
                .sources(IndexValKit.SRC)
                .json("Of ${rows.size} $label, $above trade above their own 3-year median P/E (${d(asOf)}). Richest vs own history: ${top.ix.name} P/E ${f1(top.b.now)} (${ord(top.b.pct)} percentile, median ${f1(top.b.med)}); " +
                    "cheapest: ${bot.ix.name} P/E ${f1(bot.b.now)} (${ord(bot.b.pct)} percentile, median ${f1(bot.b.med)}). Source: NSE index file on this phone.")
        }
    }

    // ------------------------------------------------------------------ /indexmap
    object IndexMap : Feature {
        override val id = "indexmap"
        override val usage = "/indexmap"
        override val help = "Indices mapped by 1-year return against P/E percentile, and how much of each move was earnings"
        override val group = Group.MARKET
        override val needsWeb = false
        override val requires = "market"
        override val method = IndexValKit.METHOD + " 1-year change compares the latest close with the close a year earlier; earnings change uses level ÷ P/E on both dates."
        override val visuals = listOf(
            Visual("quadrant", "1-year return vs P/E percentile", Family.INDICES, "Spot indices that ran up and got expensive, or fell and got cheap",
                "Which corner of the market to study next", "", listOf("index map", "return vs valuation", "rich and rising")),
            Visual("scatter", "Earnings growth vs P/E change, 1 year", Family.VALUATION, "See whether each index's year came from earnings or from re-rating",
                "Whether a move rests on profits or on a higher multiple", "", listOf("earnings vs rerating", "pe change", "eps growth")),
            Visual("block:table", "Return, earnings and P/E change", Family.INDICES, "Read each index's 1-year price, earnings and P/E change", "Which index to open for its P/E band", ""),
        )

        private class Pt(val ix: Ix, val ret: Double, val eps: Double, val peCh: Double, val pct: Double)

        override suspend fun run(arg: String, f: Fetch): String {
            val all = IndexValKit.load(f); if (all.isEmpty()) return Card.error(IndexValKit.NEED, "/data 3y")
            val (label, list) = IndexValKit.universe(all, arg)
            val pts = peRows(list).mapNotNull { r ->
                val now = r.ix.last; val then = r.ix.at(now.date.minusYears(1)) ?: return@mapNotNull null
                if (r.ix.days.first().date.isAfter(now.date.minusYears(1).plusDays(7)) || (then.pe ?: 0.0) <= 0 || (now.pe ?: 0.0) <= 0) return@mapNotNull null
                Pt(r.ix, (now.close / then.close - 1) * 100, (IndexValKit.eps(now)!! / IndexValKit.eps(then)!! - 1) * 100, (now.pe!! / then.pe!! - 1) * 100, r.b.pct)
            }
            if (pts.size < 3) return Card.error("Fewer than 3 $label have a year of stored history with P/E. Download 3 years of market history.", "/data 3y")
            val asOf = pts.maxOf { it.ix.last.date }
            val shown = pts.sortedByDescending { kotlin.math.abs(it.ret) + kotlin.math.abs(it.pct - 50) / 2 }.take(30)
            val deRated = pts.count { it.peCh < 0 }
            val med = { l: List<Double> -> IndexValKit.quantile(l.sorted(), .5) }
            val richUp = pts.filter { it.ret > 0 && it.pct >= 60 }.maxByOrNull { it.ret }
            fun note(p: Pt) = "Earnings ${N.pct(p.eps)} · P/E ${N.pct(p.peCh)} · P/E ${ord(p.pct)} pct"
            val table = pts.sortedByDescending { it.ret }.let { if (it.size > 16) it.take(8) + it.takeLast(8) else it }.map { p ->
                Card.TableRow(listOf(short(p.ix.name), N.pct(p.ret), N.pct(p.eps), N.pct(p.peCh), ord(p.pct)), listOf("", N.tone(p.ret), N.tone(p.eps), "", pctTone(p.pct)), action = "/indexpe ${p.ix.name}") }
            return Card("Index map · $label · 1 year to ${d(asOf)}", "blue")
                .headline("$deRated of ${pts.size} indices de-rated over the year", "Median 1Y: price ${N.pct(med(pts.map { it.ret }))}, earnings ${N.pct(med(pts.map { it.eps }))}, P/E ${N.pct(med(pts.map { it.peCh }))}" +
                    (richUp?.let { " · rich and rising: ${short(it.ix.name)}" } ?: ""), "")
                .viz("quadrant", 290, mapOf("xLabel" to "1-year change", "yLabel" to "P/E percentile", "xUnit" to "%", "yUnit" to "", "xMid" to 0, "yMid" to 50,
                    "quads" to listOf("HIGH P/E · FELL", "HIGH P/E · ROSE", "LOW P/E · FELL", "LOW P/E · ROSE"),
                    "points" to shown.map { mapOf("label" to short(it.ix.name), "x" to it.ret, "y" to it.pct, "color" to if (it.ret >= 0) "green" else "red", "note" to note(it)) }),
                    "Across: 1-year price change. Up: today's P/E percentile within the index's own 3 years (50 = its median)." + (if (shown.size < pts.size) " The ${shown.size} most extreme of ${pts.size} are drawn." else ""))
                .viz("scatter", 260, mapOf("xLabel" to "Earnings change, 1Y", "yLabel" to "P/E change, 1Y", "xShort" to "Earnings", "yShort" to "P/E", "xUnit" to "%", "yUnit" to "%",
                    "legend" to listOf(listOf("Price up", "green"), listOf("Price down", "red")), "refs" to listOf(mapOf("axis" to "x", "value" to 0)),
                    "points" to shown.map { mapOf("label" to short(it.ix.name), "x" to it.eps, "y" to it.peCh, "color" to if (it.ret >= 0) "green" else "red", "note" to "Price ${N.pct(it.ret)}") }),
                    "Right of the dashed line: earnings grew. Above zero: investors paid a higher multiple. Price change = both combined.")
                .table("1 year · price, earnings, P/E (tap for the band)", listOf("Index", "Price", "Earn", "P/E", "Pctile"), table)
                .pills("/indexval", "/indexladder 1y", richUp?.let { "/indexpe ${it.ix.name}" } ?: "/indexpe", "/indexrisk", "/sectorboard 1y")
                .sources(IndexValKit.SRC)
                .json("Over the year to ${d(asOf)}, $deRated of ${pts.size} $label saw their P/E fall; median price change ${N.pct(med(pts.map { it.ret }))}, earnings ${N.pct(med(pts.map { it.eps }))}, P/E ${N.pct(med(pts.map { it.peCh }))}." +
                    (richUp?.let { " ${it.ix.name} rose ${N.pct(it.ret)} with its P/E at the ${ord(it.pct)} percentile." } ?: "") + " Source: NSE index file on this phone.")
        }
    }

    // ------------------------------------------------------------------ /indexyield
    object IndexYield : Feature {
        override val id = "indexyield"
        override val usage = "/indexyield"
        override val help = "NSE indices ranked by dividend yield, with yield history, own 3-year range and payout ratio"
        override val group = Group.MARKET
        override val needsWeb = false
        override val requires = "market"
        override val method = IndexValKit.METHOD + " Payout ratio = dividend yield × P/E (share of trailing earnings paid as dividends); earnings yield = 100 ÷ P/E."
        override val triggers = listOf(Regex("""(?i)\b(index|indices|sector) dividend yields?\b"""))
        override val visuals = listOf(
            Visual("divbars", "Index dividend yield ranking", Family.INDICES, "Find the NSE indices that pay the most dividends relative to price",
                "Which index groups to study for income", "", listOf("dividend yield", "high yield index", "income")),
            Visual("multiline", "Dividend yield history of top yielders", Family.VALUATION, "See whether high yields are steady or just a falling price",
                "Whether a high yield is normal for that index", "", listOf("yield history", "dividend trend")),
            Visual("block:table", "Yield, range and payout ratio", Family.VALUATION, "Compare yield with each index's own range and payout", "Which yield is unusually high", ""),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val all = IndexValKit.load(f); if (all.isEmpty()) return Card.error(IndexValKit.NEED, "/data 3y")
            val (label, list) = IndexValKit.universe(all, arg)
            val rows = list.mapNotNull { ix -> band(ix.dys, ix.last.dy)?.let { ix to it } }.filter { it.first.dys.size >= 120 }.sortedByDescending { it.second.now }
            if (rows.size < 3) return Card.error("Fewer than 3 $label have stored dividend-yield history. Download 3 years of market history.", "/data 3y")
            val asOf = rows.maxOf { it.first.last.date }
            val shown = rows.take(12)
            val nifty = all[DEFAULT]
            val lines = (rows.take(3).map { it.first } + listOfNotNull(nifty)).distinct()
            val ref = lines.first().days
            fun payout(ix: Ix) = ix.last.pe?.let { pe -> ix.last.dy?.let { it * pe } }
            val medYield = IndexValKit.quantile(rows.map { it.second.now }.sorted(), .5)
            val best = rows.first()
            val table = rows.take(16).map { (ix, b) ->
                Card.TableRow(listOf(short(ix.name), f2(b.now) + "%", "${f2(b.min)}–${f2(b.max)}", ord(b.pct), payout(ix)?.let { f0(it) + "%" } ?: "—"),
                    listOf("", "", "", if (b.pct >= 80) "blue" else if (b.pct <= 20) "warn" else "", ""), action = "/indexrange ${ix.name}") }
            val step = maxOf(1, ref.size / 160)
            val idx = ref.indices.filter { it % step == 0 || it == ref.size - 1 }
            return Card("Index dividend yields · $label · ${d(asOf)}", "blue")
                .headline("${short(best.first.name)} yields ${f2(best.second.now)}%", "Highest of ${rows.size} · median index ${f2(medYield)}%" + (nifty?.last?.dy?.let { " · Nifty 50 ${f2(it)}%" } ?: ""), "blue")
                .viz("divbars", 30 + shown.size * 20, mapOf("unit" to "", "digits" to 2, "xLabel" to "Dividend yield (%)", "yLabel" to "Index",
                    "items" to shown.map { (ix, b) -> mapOf("label" to short(ix.name), "value" to b.now, "tone" to "flat",
                        "note" to "own 3Y ${f2(b.min)}–${f2(b.max)}% · ${ord(b.pct)} pct" + (payout(ix)?.let { " · payout ${f0(it)}%" } ?: "")) }),
                    "Bars: trailing dividend yield NSE publishes for each index, highest first (top ${shown.size} of ${rows.size}). Tap for its own range and payout ratio.")
                .viz("multiline", 220, mapOf("t" to idx.map { ref[it].date.toString() }, "yLabel" to "Dividend yield (%)", "xLabel" to "Date",
                    "series" to lines.map { ix -> mapOf("name" to short(ix.name), "v" to idx.map { i -> ix.at(ref[i].date)?.dy?.takeIf { it > 0 } }) }),
                    "Dividend yield over time for the three highest yielders and the Nifty 50. A yield rises when prices fall or dividends grow.")
                .table("Yield · own 3-year range · payout of earnings", listOf("Index", "Yield", "3Y range", "Pctile", "Payout"), table)
                .pills("/indexrange ${best.first.name}", "/indexval", "/indexpe ${best.first.name}", "/indexladder", if (arg.isBlank()) "/indexyield strategy" else "/indexyield")
                .sources(IndexValKit.SRC)
                .json("Highest dividend yield among ${rows.size} $label on ${d(asOf)}: ${best.first.name} ${f2(best.second.now)}% (own 3-year range ${f2(best.second.min)}–${f2(best.second.max)}%); median ${f2(medYield)}%" +
                    (nifty?.last?.dy?.let { "; Nifty 50 ${f2(it)}%" } ?: "") + ". Source: NSE index file on this phone.")
        }
    }

    // ------------------------------------------------------------------ /indexladder
    object IndexLadder : Feature {
        override val id = "indexladder"
        override val usage = "/indexladder 3m"
        override val help = "NSE indices ranked by return over 1M, 3M or 1Y, with all three periods side by side"
        override val group = Group.MARKET
        override val needsWeb = false
        override val requires = "market"
        override val method = "NSE's daily index closes on this phone. 1M/3M/1Y compare the latest close with the close on (or just before) the same date that long ago. " +
            "The small charts follow the three leaders and three laggards over the chosen period."
        override val visuals = listOf(
            Visual("rankdots", "Index ladder: 1M, 3M and 1Y returns", Family.INDICES, "Rank indices by one period and see the other two at a glance",
                "Which indices lead consistently and which only lately", "", listOf("index ranking", "index returns", "leaders laggards", "ladder")),
            Visual("sparkgrid", "Paths of the top and bottom indices", Family.INDICES, "See how the leaders and laggards got there: a steady climb or one jump",
                "Whether a lead is a trend or a single move", "", listOf("leaders", "laggards", "index paths")),
            Visual("block:table", "Index returns table", Family.INDICES, "Look up 1M, 3M and 1Y returns of each index", "Which index to open next", ""),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val all = IndexValKit.load(f); if (all.isEmpty()) return Card.error(IndexValKit.NEED, "/data 3y")
            val words = arg.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
            val p = words.firstNotNullOfOrNull { w -> when (w.lowercase()) { "1m", "month" -> Period.M1; "3m", "quarter" -> Period.M3; "1y", "year", "12m" -> Period.Y1; else -> null } } ?: Period.M3
            val (label, list) = IndexValKit.universe(all, words.filter { com.quantonedge.app.ai.data.Sectors.period(it) == null && it.lowercase() !in setOf("month", "quarter", "year", "12m") }.joinToString(" "))
            val periods = listOf(Period.M1, Period.M3, Period.Y1)
            val rows = list.mapNotNull { ix -> val v = periods.map { ix.change(it) }; if (v.any { it == null }) null else ix to v.map { it!! } }
                .sortedByDescending { it.second[periods.indexOf(p)] }
            if (rows.size < 3) return Card.error("Fewer than 3 $label have a year of stored closes. Download more market history.", "/data 1y")
            val k = periods.indexOf(p)
            val asOf = rows.maxOf { it.first.last.date }
            val shown = if (rows.size > 14) rows.take(7) + rows.takeLast(7) else rows
            val up = rows.count { it.second[k] > 0 }
            val best = rows.first(); val worst = rows.last()
            val start = p.start(asOf)
            val paths = (rows.take(3) + rows.takeLast(3)).distinct().map { (ix, v) ->
                val pts = ix.days.filter { !it.date.isBefore(ix.at(start)?.date ?: start) }.let { l -> val st = maxOf(1, l.size / 120); l.filterIndexed { i, _ -> i % st == 0 || i == l.size - 1 } }
                mapOf("label" to short(ix.name), "t" to pts.map { it.date.toString() }, "v" to pts.map { it.close }, "digits" to 0, "change" to v[k]) }
            val table = (if (rows.size > 16) rows.take(8) + rows.takeLast(8) else rows).map { (ix, v) ->
                Card.TableRow(listOf("${rows.indexOfFirst { it.first == ix } + 1}", short(ix.name)) + v.map { N.pct(it) }, listOf("", "") + v.map { N.tone(it) }, action = "/indexpe ${ix.name}") }
            val c = Card("Index ladder · ${p.label} · $label · ${d(asOf)}", if (up * 2 >= rows.size) "green" else "red")
                .headline("${short(best.first.name)} leads at ${N.pct(best.second[k])} over ${p.label}", "$up of ${rows.size} up · last: ${short(worst.first.name)} ${N.pct(worst.second[k])}", N.tone(best.second[k]))
                .viz("rankdots", 52 + shown.size * 22, mapOf("unit" to "%", "periods" to periods.map { it.label }, "sortBy" to k, "xLabel" to "Return (%)",
                    "rows" to shown.map { (ix, v) -> mapOf("label" to short(ix.name), "values" to v, "note" to ix.name) }),
                    "Each row is an index, ranked by its ${p.label} return (value on the right); the three dots are its 1M, 3M and 1Y returns." +
                        (if (shown.size < rows.size) " Top 7 and bottom 7 of ${rows.size}." else ""))
            c.viz("sparkgrid", 270, mapOf("cols" to 2, "yLabel" to "Index level · low and high", "xLabel" to "Date", "items" to paths),
                "Index level over the last ${p.label} for the 3 leaders (top) and 3 laggards (bottom); the tag is the ${p.label} change.")
            return c.table("Rank by ${p.label} · 1M · 3M · 1Y", listOf("#", "Index", "1M", "3M", "1Y"), table)
                .pills("/indexpe ${best.first.name}", if (p == Period.M3) "/indexladder 1y" else "/indexladder 3m", "/indexmap", "/indexrisk", "/sectorboard ${p.label.lowercase()}")
                .sources(IndexValKit.SRC)
                .json("Over ${p.label} to ${d(asOf)}, $up of ${rows.size} $label rose; ${best.first.name} led at ${N.pct(best.second[k])} and ${worst.first.name} trailed at ${N.pct(worst.second[k])}. Source: NSE index file on this phone.")
        }
    }

    // ------------------------------------------------------------------ /indexrange
    object IndexRange : Feature {
        override val id = "indexrange"
        override val usage = "/indexrange Nifty Bank"
        override val help = "One index's P/E, P/B, dividend and earnings yield, and level, each inside its own 3-year band"
        override val group = Group.MARKET
        override val needsWeb = false
        override val requires = "market"
        override val method = IndexValKit.METHOD + " Earnings yield = 100 ÷ P/E. Bars span each measure's own 5th–95th percentile (thick: 25th–75th)."
        override val visuals = listOf(
            Visual("dotrange", "P/E, P/B, yields and level in own bands", Family.VALUATION, "Check one index on every valuation measure against its own 3 years at once",
                "Whether all measures agree the index is cheap or rich", "Nifty Bank", listOf("pb band", "yield band", "index valuation")),
            Visual("overlay", "Index P/B with its 3-year band", Family.VALUATION, "Follow price-to-book, the steadier measure for banks and cyclicals",
                "Whether book-value valuation is stretched", "Nifty Bank", listOf("price to book", "pb history", "bank valuation")),
            Visual("block:verdict", "Valuation band verdict", Family.VALUATION, "Get the count of measures above their own median for one index",
                "Whether valuation measures agree", "Nifty Bank"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val ix = one(arg, f) { it.pes.size >= 120 && it.pbs.size >= 120 } ?: return missing(arg, "P/E and P/B history")
            val now = ix.last
            val pe = band(ix.pes, now.pe); val pb = band(ix.pbs, now.pb); val dy = band(ix.dys, now.dy)
            val ey = band(ix.pes.map { 100 / it }, now.pe?.let { 100 / it }); val lvl = band(ix.days.map { it.close }, now.close)
            if (pe == null || pb == null) return missing(arg, "P/E and P/B history")
            fun row(label: String, b: IndexValKit.Band, digits: Int, suffix: String) = mapOf("label" to label, "lo" to b.p5, "q1" to b.p25, "med" to b.med, "q3" to b.p75, "hi" to b.p95,
                "now" to b.now, "pct" to b.pct, "digits" to digits, "suffix" to suffix,
                "note" to "$label ${String.format(java.util.Locale.US, "%.${digits}f", b.now)}$suffix now, median ${String.format(java.util.Locale.US, "%.${digits}f", b.med)}$suffix")
            val measures = listOfNotNull(Triple("P/E", pe, 1), Triple("P/B", pb, 2), dy?.let { Triple("Div yield", it, 2) }, ey?.let { Triple("Earn yield", it, 2) }, lvl?.let { Triple("Level", it, 0) })
            val rich = listOf(pe.now > pe.med, pb.now > pb.med, dy?.let { it.now < it.med }).count { it == true }
            val counted = listOfNotNull(pe, pb, dy).size
            val pbDays = ix.days.filter { (it.pb ?: 0.0) > 0 }
            val s = short(ix.name)
            return Card("${ix.name} · valuation bands · ${span(ix)}", "blue")
                .headline("P/E ${ord(pe.pct)} · P/B ${ord(pb.pct)} percentile", "of its own ${pe.n} days · " + (dy?.let { "dividend yield ${f2(it.now)}% (${ord(it.pct)}) · " } ?: "") +
                    "$rich of $counted measures richer than usual", if (rich == counted) "warn" else if (rich == 0) "blue" else "")
                .viz("dotrange", 36 + measures.size * 26, mapOf("lowLabel" to "5th pct", "highLabel" to "95th pct",
                    "rows" to measures.map { (l, b, dg) -> row(l, b, dg, if (l.endsWith("yield")) "%" else "") }),
                    "Each bar is that measure's own 3-year range for ${ix.name} (thin: 5th–95th percentile, thick: middle half, tick: median); the dot is today. Higher yields mean cheaper, higher P/E and P/B mean richer.")
                .viz("overlay", 220, mapOf("t" to pbDays.map { it.date.toString() }, "price" to pbDays.map { it.pb }, "name" to "$s P/B", "unit" to "", "yLabel" to "P/B (×)", "xLabel" to "Date",
                    "band" to mapOf("name" to "Middle 80% of days", "upper" to pbDays.map { pb.p90 }, "lower" to pbDays.map { pb.p10 }),
                    "levels" to listOf(mapOf("label" to "Median", "short" to "Med", "value" to pb.med, "color" to "saffron"))),
                    "Line: ${ix.name}'s daily price-to-book. Shaded: its middle 80% of days; dashed: the median.")
                .verdict("${ix.name} against its own 3 years", "$rich of $counted rich", if (rich == counted) "warn" else "blue",
                    "P/E ${f1(pe.now)} (median ${f1(pe.med)}), P/B ${f2(pb.now)} (median ${f2(pb.med)})" + (dy?.let { ", dividend yield ${f2(it.now)}% (median ${f2(it.med)}%)" } ?: "") + ".",
                    listOfNotNull(Card.VerdictItem("P/E", "${f1(pe.now)} · ${ord(pe.pct)} pct", pctTone(pe.pct)), Card.VerdictItem("P/B", "${f2(pb.now)} · ${ord(pb.pct)} pct", pctTone(pb.pct)),
                        dy?.let { Card.VerdictItem("Dividend yield", "${f2(it.now)}% · ${ord(it.pct)} pct") }, ey?.let { Card.VerdictItem("Earnings yield", "${f2(it.now)}%") },
                        lvl?.let { Card.VerdictItem("Level", "${N.num(it.now)} · ${ord(it.pct)} pct of 3Y closes") }))
                .pills("/indexpe ${ix.name}", "/indexrisk ${ix.name}", "/indexval", "/indexyield", com.quantonedge.app.ai.data.Sectors.ALL.firstOrNull { it.index == ix.name }?.let { "/sector ${it.short}" } ?: "/indexladder")
                .sources(IndexValKit.SRC)
                .json("${ix.name} on ${d(now.date)}: P/E ${f1(pe.now)} (${ord(pe.pct)} percentile of ${pe.n} days), P/B ${f2(pb.now)} (${ord(pb.pct)} percentile)" +
                    (dy?.let { ", dividend yield ${f2(it.now)}% (${ord(it.pct)} percentile)" } ?: "") + "; $rich of $counted measures richer than their own median. Source: NSE index file on this phone.")
        }
    }

    // ------------------------------------------------------------------ /indexrisk
    object IndexRisk : Feature {
        override val id = "indexrisk"
        override val usage = "/indexrisk Nifty Bank"
        override val help = "Volatility and worst drawdown of NSE indices from stored history, or one index's falls and swings"
        override val group = Group.MARKET
        override val needsWeb = false
        override val requires = "market"
        override val method = "NSE's daily index closes on this phone (up to 3 years). Volatility = standard deviation of daily log returns × √252 over the last 250 sessions; " +
            "drawdown = fall from the running peak over the stored window. Rolling volatility uses 60 sessions."
        override val visuals = listOf(
            Visual("divbars", "Worst fall from peak by index", Family.QUANT_RISK, "Compare how deep each index fell from a high within 3 years",
                "How much pain an index has delivered before", "", listOf("max drawdown", "index risk", "worst fall")),
            Visual("scatter", "Index volatility vs 1-year return", Family.QUANT_RISK, "See which indices paid for their swings over the last year",
                "Which indices gave return per unit of risk", "", listOf("volatility", "risk return", "index risk")),
            Visual("block:table", "Index risk table", Family.QUANT_RISK, "Look up volatility, worst drawdown and distance from peak", "Which index to inspect for its falls", ""),
            Visual("underwater", "One index's falls from its peaks", Family.QUANT_RISK, "See every drawdown of one index and how long recoveries took",
                "How deep and long this index's falls run", "Nifty Bank", listOf("drawdown chart", "recovery", "underwater")),
            Visual("multiline", "Rolling 60-day volatility vs Nifty 50", Family.QUANT_RISK, "See whether one index is calmer or wilder than usual and than the market",
                "Whether current swings are unusual", "Nifty Bank", listOf("rolling volatility", "index swings")),
        )

        private class Rk(val ix: Ix, val vol: Double, val ret: Double, val dd: Double, val off: Double)

        override suspend fun run(arg: String, f: Fetch): String {
            val all = IndexValKit.load(f); if (all.isEmpty()) return Card.error(IndexValKit.NEED, "/data 3y")
            if (arg.isNotBlank() && !IndexValKit.isGroupWord(arg)) {
                val name = IndexValKit.resolve(arg, all.keys) ?: return missing(arg, "price history")
                return single(all.getValue(name), all[DEFAULT])
            }
            val (label, list) = IndexValKit.universe(all, arg)
            val rows = list.mapNotNull { ix -> val v = IndexValKit.vol(ix) ?: return@mapNotNull null; val r = ix.change(Period.Y1) ?: return@mapNotNull null
                val dd = IndexValKit.drawdown(ix); Rk(ix, v, r, dd.min(), dd.last()) }.sortedBy { it.dd }
            if (rows.size < 3) return Card.error("Fewer than 3 $label have a year of stored closes. Download more market history.", "/data 3y")
            val asOf = rows.maxOf { it.ix.last.date }
            val shown = if (rows.size > 14) rows.take(7) + rows.takeLast(7) else rows
            val deep = rows.first(); val calm = rows.minBy { it.vol }; val wild = rows.maxBy { it.vol }
            val nifty = rows.firstOrNull { it.ix.name == DEFAULT }
            val pts = rows.sortedByDescending { kotlin.math.abs(it.ret) + it.vol }.take(30)
            val table = (if (rows.size > 16) rows.take(8) + rows.takeLast(8) else rows).map { r ->
                Card.TableRow(listOf(short(r.ix.name), f1(r.vol) + "%", N.pct(r.dd), N.pct(r.off), N.pct(r.ret)), listOf("", "", "down", if (r.off < -10) "warn" else "", N.tone(r.ret)), action = "/indexrisk ${r.ix.name}") }
            return Card("Index risk · $label · to ${d(asOf)}", "saffron")
                .headline("${short(deep.ix.name)} fell ${N.pct(deep.dd)} from a peak", "Deepest of ${rows.size} within the stored window · calmest ${short(calm.ix.name)} ${f1(calm.vol)}% vol · wildest ${short(wild.ix.name)} ${f1(wild.vol)}%", "down")
                .viz("divbars", 30 + shown.size * 20, mapOf("unit" to "%", "digits" to 1, "xLabel" to "Worst fall from peak (%)", "yLabel" to "Index",
                    "items" to shown.map { mapOf("label" to short(it.ix.name), "value" to it.dd, "note" to "now ${N.pct(it.off)} from peak · vol ${f1(it.vol)}%") }),
                    "Bars: each index's largest fall from a running high over ${span(deep.ix)}." + (if (shown.size < rows.size) " Deepest 7 and shallowest 7 of ${rows.size}." else ""))
                .viz("scatter", 260, mapOf("xLabel" to "Volatility, 1Y (%)", "yLabel" to "1-year change", "xShort" to "Vol", "yShort" to "1Y", "xUnit" to "%", "yUnit" to "%",
                    "refs" to listOfNotNull(nifty?.let { mapOf("axis" to "x", "value" to it.vol, "label" to "Nifty 50") }),
                    "points" to pts.map { mapOf("label" to short(it.ix.name), "x" to it.vol, "y" to it.ret, "color" to if (it.ret >= 0) "green" else "red", "note" to "worst fall ${N.pct(it.dd)}") }),
                    "Across: annualised volatility of daily moves over the last 250 sessions. Up: 1-year change." + (if (nifty != null) " Dashed: the Nifty 50's volatility." else ""))
                .table("Volatility · worst fall · now vs peak · 1Y", listOf("Index", "Vol", "Worst", "Now", "1Y"), table)
                .pills("/indexrisk ${deep.ix.name}", "/indexladder 1y", "/indexmap", "/indexval", "/regime")
                .sources(IndexValKit.SRC)
                .json("Over the stored window to ${d(asOf)}, ${deep.ix.name} had the deepest fall from a peak among ${rows.size} $label (${N.pct(deep.dd)}); 1-year volatility ranged from ${f1(calm.vol)}% (${calm.ix.name}) to ${f1(wild.vol)}% (${wild.ix.name})." +
                    (nifty?.let { " Nifty 50: volatility ${f1(it.vol)}%, worst fall ${N.pct(it.dd)}." } ?: "") + " Source: NSE index file on this phone.")
        }

        private fun single(ix: Ix, nifty: Ix?): String {
            if (ix.days.size < 80) return missing(ix.name, "price history")
            val dd = IndexValKit.drawdown(ix)
            val ti = dd.indices.minBy { dd[it] }; val trough = ix.days[ti]
            val pi = (0..ti).maxBy { ix.days[it].close }; val peak = ix.days[pi]
            val ri = (ti until ix.days.size).firstOrNull { ix.days[it].close >= peak.close }
            val n = 60
            val roll = ix.days.indices.map { i -> if (i < n) null else IndexValKit.vol(ix, n, i) }
            val nRoll = nifty?.takeIf { it.name != ix.name }?.let { b -> ix.days.indices.map { i -> if (i < n) null else b.days.indexOfLast { !it.date.isAfter(ix.days[i].date) }.takeIf { it >= n }?.let { j -> IndexValKit.vol(b, n, j) } } }
            val step = maxOf(1, ix.days.size / 180); val idx = ix.days.indices.filter { it >= n && (it % step == 0 || it == ix.days.size - 1) }
            val volNow = roll.last()!!; val vols = roll.filterNotNull(); val vb = IndexValKit.Band(vols, volNow)
            val s = short(ix.name)
            val days = ri?.let { java.time.temporal.ChronoUnit.DAYS.between(peak.date, ix.days[it].date) }
            return Card("${ix.name} · falls and swings · ${span(ix)}", "saffron")
                .headline("Worst fall ${N.pct(dd[ti])}", "${d(peak.date)} peak → ${d(trough.date)} low · " + (ri?.let { "recovered ${d(ix.days[it].date)} ($days days)" } ?: "not yet back to that peak") +
                    " · now ${N.pct(dd.last())} from peak", "down")
                .viz("underwater", 220, mapOf("t" to ix.days.map { it.date.toString() }, "dd" to dd, "yLabel" to "Below peak (%)", "xLabel" to "Date",
                    "marks" to mapOfNotNull("peak" to peak.date.toString(), "trough" to trough.date.toString(), ri?.let { "recovered" to ix.days[it].date.toString() })),
                    "Area: how far ${ix.name} stood below its running high each day.")
                .viz("multiline", 220, mapOf("t" to idx.map { ix.days[it].date.toString() }, "yLabel" to "Volatility (% a year)", "xLabel" to "Date",
                    "series" to listOfNotNull(mapOf("name" to s, "color" to "saffron", "v" to idx.map { roll[it] }), nRoll?.let { r -> mapOf("name" to "Nifty 50", "color" to "muted", "v" to idx.map { r[it] }) })),
                    "Lines: annualised volatility of daily moves over the previous 60 sessions" + (if (nRoll != null) ", for ${ix.name} and the Nifty 50." else "."))
                .verdict("${ix.name} risk", "${ord(vb.pct)} pct vol", if (vb.pct >= 80) "warn" else "blue",
                    "60-day volatility is ${f1(volNow)}% a year, higher than on ${f0(vb.pct)}% of days since ${d(ix.days[n].date)} (median ${f1(vb.med)}%).",
                    listOfNotNull(Card.VerdictItem("Worst fall", "${N.pct(dd[ti])} (${d(trough.date)})", "down"), Card.VerdictItem("Now from peak", N.pct(dd.last()), if (dd.last() < -10) "warn" else ""),
                        IndexValKit.vol(ix)?.let { Card.VerdictItem("1-year volatility", f1(it) + "%") }, ix.change(Period.Y1)?.let { Card.VerdictItem("1-year change", N.pct(it), N.tone(it)) }))
                .pills("/indexpe ${ix.name}", "/indexrange ${ix.name}", "/indexrisk", "/indexladder", "/indexval")
                .sources(IndexValKit.SRC)
                .json("${ix.name}: worst fall ${N.pct(dd[ti])} from ${d(peak.date)} to ${d(trough.date)}" + (ri?.let { ", recovered ${d(ix.days[it].date)}" } ?: ", not yet recovered") +
                    "; now ${N.pct(dd.last())} from its peak; 60-day volatility ${f1(volNow)}% (${ord(vb.pct)} percentile). Source: NSE index file on this phone.")
        }

        private fun <K, V> mapOfNotNull(vararg p: Pair<K, V>?): Map<K, V> = p.filterNotNull().toMap()
    }
}

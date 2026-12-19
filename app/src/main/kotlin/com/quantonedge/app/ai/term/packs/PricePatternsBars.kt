package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.TechFeed
import com.quantonedge.app.ai.term.TechFeed.Sym
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.PricePatKit.day
import com.quantonedge.app.ai.term.packs.PricePatKit.dm
import com.quantonedge.app.ai.term.packs.PricePatKit.median
import com.quantonedge.app.ai.term.packs.PricePatKit.pc
import com.quantonedge.app.ai.term.packs.PricePatKit.r
import com.quantonedge.app.ai.term.packs.PricePatKit.share
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.pow

private fun x2(v: Double) = String.format(Locale.US, "%.2f", v) + "×"
private fun sess(n: Int) = if (n == 1) "1 session" else "$n sessions"

/** Rounds a positive size to two significant figures (₹23.4 → ₹23, ₹0.874 → ₹0.87). */
private fun twoSig(v: Double): Double { if (v <= 0) return v; val p = 10.0.pow(floor(ln(v) / ln(10.0)) - 1); return Math.round(v / p) * p }

/** /volprofile SYMBOL — where six months of volume traded by price: point of control, value area, buyers' and sellers' zones. */
internal object PricePatVolprofile : Feature {
    override val id = "volprofile"
    override val usage = "/volprofile RELIANCE"
    override val help = "Volume-at-price profile over six months: point of control, value area and where buying met selling"
    override val group = Group.STOCK
    override val method = "Six months of daily bars from the quote feed. Each day's volume is spread evenly across its high–low range into 20 price bands; the point of control is the busiest band and the value area the 70% of volume around it."
    override val visuals = listOf(
        Visual("volprofile", "Volume at price with point of control", Family.TECHNICAL, "See at which prices most of the last six months' volume changed hands",
            "Which price zones acted as the market's reference levels", "RELIANCE", listOf("volume profile", "point of control", "value area", "volume at price")),
        Visual("butterfly", "Up-day against down-day volume by price", Family.TECHNICAL, "See at which prices volume came mostly on up days or on down days",
            "Which zones saw more buying days or selling days", "RELIANCE", listOf("volume", "supply", "demand", "price zone")),
        Visual("block:table", "Profile levels against the last price", Family.TECHNICAL, "Read the point of control and value area edges with their distance from the price",
            "How far the price is from its busiest levels", "RELIANCE"),
    )
    private const val BANDS = 20
    private const val DAYS = 125

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "1y", "1d", "", ::build)

    fun build(sym: Sym, json: String): String {
        if (sym.index) return Card.error("An index has no traded volume of its own, so it has no volume profile. Try a stock, e.g. $usage.")
        val l = PricePatKit.parse(sym, json) ?: return TechFeed.noData(sym, usage)
        val s = PricePatKit.tail(l.bars.s, DAYS)
        if (s.size < 40 || s.volume.sum() <= 0) return PricePatKit.noHistory(sym, "40 sessions with volume")
        val lo = s.low.min(); val hi = s.high.max(); val w = (hi - lo) / BANDS
        val up = DoubleArray(BANDS); val down = DoubleArray(BANDS)
        fun band(p: Double) = ((p - lo) / w).toInt().coerceIn(0, BANDS - 1)
        for (i in 0 until s.size) {
            val isUp = s.close[i] >= (if (i == 0) s.open[0] else s.close[i - 1]); val into = if (isUp) up else down
            val a = s.low[i]; val z = s.high[i]
            if (z - a <= 0 || w <= 0) { into[band(s.close[i])] += s.volume[i]; continue }
            for (k in band(a)..band(z)) { val bl = lo + k * w; val ov = minOf(z, bl + w) - maxOf(a, bl); if (ov > 0) into[k] += s.volume[i] * ov / (z - a) }
        }
        val vol = DoubleArray(BANDS) { up[it] + down[it] }; val total = vol.sum()
        val poc = vol.indices.maxByOrNull { vol[it] }!!
        var a = poc; var z = poc; var inside = vol[poc]
        while (inside < 0.7 * total && (a > 0 || z < BANDS - 1)) {
            val below = if (a > 0) vol[a - 1] else -1.0; val above = if (z < BANDS - 1) vol[z + 1] else -1.0
            if (above >= below) { z++; inside += above } else { a--; inside += below }
        }
        val pocPrice = lo + (poc + 0.5) * w; val vah = lo + (z + 1) * w; val vaL = lo + a * w; val last = s.last
        val where = when { last > vah -> "above the value area"; last < vaL -> "below the value area"; else -> "inside the value area" }
        fun gap(v: Double) = pc((v / last - 1) * 100, 1)
        val upShare = up.sum() / total * 100
        val from = s.dates.first(); val to = s.dates.last()
        return Card("${sym.label} · volume profile · ${dm(from)} to ${day(to)}", "blue")
            .headline("Point of control ${sym.money(pocPrice)}", "Busiest price band over ${s.size} sessions · last ${sym.money(last)} is $where (${sym.money(vaL)}–${sym.money(vah)})", if (last > vah) "up" else if (last < vaL) "down" else "")
            .viz("volprofile", 280, mapOf("unit" to sym.unit, "yLabel" to sym.priceAxis, "xLabel" to "Date · volume at price",
                "t" to s.dates.map { it.toString() }, "c" to s.close.map { r(it, 2) }, "poc" to r(pocPrice, 2), "vah" to r(vah, 2), "val" to r(vaL, 2), "last" to r(last, 2),
                "bins" to (0 until BANDS).map { k -> mapOf("lo" to r(lo + k * w, 2), "hi" to r(lo + (k + 1) * w, 2), "v" to Math.round(vol[k]), "share" to r(vol[k] / total * 100, 1)) }),
                "Left: daily close by date. Right: volume traded in each price band (bar length), sharing the price axis. Saffron: point of control; shaded bars: value area (70% of volume).")
            .viz("butterfly", 300, mapOf("left" to "Down-day volume", "right" to "Up-day volume", "spot" to r(last, 2), "yLabel" to "Price band (mid, ${sym.unit.ifEmpty { "level" }})", "xLabel" to "Shares traded",
                "rows" to (0 until BANDS).map { k -> mapOf("strike" to r(lo + (k + 0.5) * w, if (lo > 100) 0 else 1), "left" to Math.round(down[k]), "right" to Math.round(up[k])) }),
                "Volume in each price band split by days that closed down (left) and up (right). The dashed line is the last price.")
            .table("Levels", listOf("Level", "Price", "From last"), listOf(
                Card.TableRow(listOf("Point of control", sym.money(pocPrice), gap(pocPrice)), highlight = true),
                Card.TableRow(listOf("Value area high", sym.money(vah), gap(vah))),
                Card.TableRow(listOf("Value area low", sym.money(vaL), gap(vaL))),
                Card.TableRow(listOf("${s.size}-session high", sym.money(hi), gap(hi))),
                Card.TableRow(listOf("${s.size}-session low", sym.money(lo), gap(lo))),
                Card.TableRow(listOf("Volume on up days", "${Math.round(upShare)}%", "")))
            )
            .note("Built from daily bars, so each day's volume is assumed to trade evenly across its range; an intraday profile would be sharper. Busy price zones are reference points, not support or resistance that must hold. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/levels ${sym.label}", "/swingmap ${sym.label}", "/delivery ${sym.label}", "/heikin ${sym.label}", "/rangeexp ${sym.label}")
            .put("symbol", sym.label).put("poc", r(pocPrice, 2))
            .json("${sym.label} volume profile, ${day(from)} to ${day(to)}: point of control ${sym.money(pocPrice)}, value area (70% of volume) ${sym.money(vaL)} to ${sym.money(vah)}; " +
                "last price ${sym.money(last)} is $where. Source: ${TechFeed.SOURCE}.")
    }
}

/** /heikin SYMBOL — Heikin-Ashi candles worked out from the real daily bars, and the runs of same-coloured candles. */
internal object PricePatHeikin : Feature {
    override val id = "heikin"
    override val usage = "/heikin INFY"
    override val help = "Heikin-Ashi candles from real daily bars, the current colour run and how long past runs lasted"
    override val group = Group.STOCK
    override val method = "A year of daily bars from the quote feed. Heikin-Ashi close = (open + high + low + close) / 4; open = average of the previous Heikin-Ashi open and close; high and low include both. The last 60 are drawn."
    override val visuals = listOf(
        Visual("candles", "Heikin-Ashi candles", Family.TECHNICAL, "See the trend with day-to-day noise smoothed out of the candles",
            "Whether the swing is still intact or losing colour", "INFY", listOf("heikin ashi", "candles", "smoothed", "trend")),
        Visual("netbars", "Heikin-Ashi colour runs", Family.TECHNICAL, "See how long recent green and red Heikin-Ashi runs lasted, next to the current one",
            "Whether the current run is already long for this stock", "INFY", listOf("heikin ashi", "run", "trend length")),
        Visual("block:verdict", "Heikin-Ashi reading", Family.TECHNICAL, "Read the current run, shadowless candles and typical run length in one box",
            "How firm the current Heikin-Ashi swing looks", "INFY"),
    )
    private const val SHOWN = 60

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "1y", "1d", "", ::build)

    fun build(sym: Sym, json: String): String {
        val l = PricePatKit.parse(sym, json) ?: return TechFeed.noData(sym, usage)
        val s = PricePatKit.tail(l.bars.s, 260)
        if (s.size < 30) return PricePatKit.noHistory(sym, "30 sessions")
        val hc = s.close.indices.map { (s.open[it] + s.high[it] + s.low[it] + s.close[it]) / 4 }
        val ho = DoubleArray(s.size); ho[0] = (s.open[0] + s.close[0]) / 2
        for (i in 1 until s.size) ho[i] = (ho[i - 1] + hc[i - 1]) / 2
        val hh = s.close.indices.map { maxOf(s.high[it], ho[it], hc[it]) }; val hl = s.close.indices.map { minOf(s.low[it], ho[it], hc[it]) }
        val green = s.close.indices.map { hc[it] >= ho[it] }
        class Run(val g: Boolean, val a: Int, val z: Int) { val len get() = z - a + 1 }
        val runs = mutableListOf<Run>(); var a = 0
        for (i in 1..s.size) if (i == s.size || green[i] != green[a]) { runs += Run(green[a], a, i - 1); a = i }
        val now = runs.last()
        val clean = (now.a..now.z).count { i -> if (now.g) hl[i] >= minOf(ho[i], hc[i]) - 1e-9 else hh[i] <= maxOf(ho[i], hc[i]) + 1e-9 }
        val done = runs.dropLast(1).drop(1)
        val sameMed = median(done.filter { it.g == now.g }.map { it.len.toDouble() })
        val longer = done.count { it.g == now.g && it.len > now.len }; val sameN = done.count { it.g == now.g }
        val from = maxOf(0, s.size - SHOWN); val colour = if (now.g) "green" else "red"
        val firm = clean * 2 >= now.len && now.len >= 3
        val tone = if (now.g) "up" else "down"
        val shownRuns = runs.takeLast(10)
        return Card("${sym.label} · Heikin-Ashi · ${if (l.bars.live) "indicative, session in progress" else "to ${day(s.dates.last())}"}", if (now.g) "green" else "red")
            .headline("${now.len} $colour Heikin-Ashi ${if (now.len == 1) "candle" else "candles in a row"}", "$clean of ${now.len} without ${if (now.g) "a lower" else "an upper"} shadow · past $colour runs over the year: median ${sess(sameMed.toInt())}, $longer of $sameN longer than this", tone)
            .viz("candles", 260, mapOf("points" to (from until s.size).map { i -> mapOf("t" to s.dates[i].toString(), "o" to r(ho[i], 2), "h" to r(hh[i], 2), "l" to r(hl[i], 2), "c" to r(hc[i], 2), "v" to s.volume[i]) }),
                "Heikin-Ashi candles for the last ${s.size - from} sessions (green: HA close above HA open), worked out from the real daily open, high, low and close; volume underneath is the real daily volume.")
            .viz("netbars", 40 + 24 * shownRuns.size, mapOf("unit" to "", "signed" to true, "horizontal" to true, "yLabel" to "Run (first – last day)", "xLabel" to "Sessions (green +, red −)",
                "items" to shownRuns.map { u -> mapOf("label" to if (u.a == u.z) dm(s.dates[u.a]) else "${dm(s.dates[u.a])} – ${dm(s.dates[u.z])}", "value" to if (u.g) u.len else -u.len,
                    "note" to "${pc((s.close[u.z] / (if (u.a > 0) s.close[u.a - 1] else s.open[u.a]) - 1) * 100, 1)} close to close") }),
                "The last ${shownRuns.size} runs of same-coloured Heikin-Ashi candles: length in sessions, green to the right, red to the left; the bottom bar is the current run.")
            .verdict("Heikin-Ashi reading", if (firm) "Firm $colour run" else "${colour.replaceFirstChar { it.uppercase() }} run", if (now.g) "up" else "down",
                "${now.len} $colour ${if (now.len == 1) "candle" else "candles"} since ${day(s.dates[now.a])}; $clean of ${now.len} without ${if (now.g) "a lower" else "an upper"} shadow, which Heikin-Ashi readers take as a steady ${if (now.g) "rise" else "fall"}. A candle of the other colour would end the run.",
                listOf(Card.VerdictItem("Current run", "${now.len} $colour", tone), Card.VerdictItem("No-shadow candles", "$clean of ${now.len}", if (firm) tone else ""),
                    Card.VerdictItem("Median $colour run", sess(sameMed.toInt())), Card.VerdictItem("Price over the run", pc((s.last / (if (now.a > 0) s.close[now.a - 1] else s.open[now.a]) - 1) * 100, 1), N.tone(s.last - s.close[maxOf(0, now.a - 1)]))))
            .note("Heikin-Ashi prices are averages, not traded prices: the real last close is ${sym.money(s.last)}. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/swingmap ${sym.label}", "/streaks ${sym.label}", "/trendage ${sym.label}", "/ta ${sym.label}", "/candlestats ${sym.label}")
            .put("symbol", sym.label).put("ha_run", if (now.g) now.len else -now.len)
            .json("${sym.label} Heikin-Ashi on daily bars to ${day(s.dates.last())}: ${now.len} $colour ${if (now.len == 1) "candle" else "candles in a row"} since ${day(s.dates[now.a])}, $clean without ${if (now.g) "a lower" else "an upper"} shadow; " +
                "median $colour run over the year ${sess(sameMed.toInt())}. Last close ${sym.money(s.last)}. Source: ${TechFeed.SOURCE}.")
    }
}

/** /candlestats SYMBOL — what kind of day each session was (inside, outside, higher, lower, gaps, doji) and what the next day did. */
internal object PricePatCandlestats : Feature {
    override val id = "candlestats"
    override val usage = "/candlestats INFY"
    override val help = "Daily bar types over a year: inside, outside, higher, lower, gaps and doji, and what the next day did"
    override val group = Group.STOCK
    override val method = "A year of daily bars from the quote feed, each compared with the session before: inside (lower high, higher low), outside (higher high, lower low), higher or lower high-and-low; gaps open beyond the prior high or low; doji bodies are at most a tenth of the range."
    override val visuals = listOf(
        Visual("donut", "Share of each day type", Family.TECHNICAL, "See how a stock's sessions split into inside, outside, higher and lower days",
            "Whether the stock has been trending or coiling", "INFY", listOf("inside day", "outside day", "candlestick", "bar type")),
        Visual("divbars", "Next-day change after each day type", Family.TECHNICAL, "See what the following session did after each kind of day in the past year",
            "Whether today's bar type has had any follow-through", "INFY", listOf("inside day", "gap", "doji", "next day")),
        Visual("block:table", "Day type counts and follow-through", Family.TECHNICAL, "Read the count, share and next-day record for each day type", "Which bar types are common or rare for this stock", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "1y", "1d", "", ::build)

    private class Kind(val name: String, val short: String, val color: String, val test: (Series, Int) -> Boolean)
    private val SHAPES = listOf(
        Kind("Higher day", "Higher", "green") { s, i -> s.high[i] >= s.high[i - 1] && s.low[i] >= s.low[i - 1] && !(s.high[i] == s.high[i - 1] && s.low[i] == s.low[i - 1]) },
        Kind("Lower day", "Lower", "red") { s, i -> s.high[i] <= s.high[i - 1] && s.low[i] <= s.low[i - 1] && !(s.high[i] == s.high[i - 1] && s.low[i] == s.low[i - 1]) },
        Kind("Inside day", "Inside", "blue") { s, i -> s.high[i] < s.high[i - 1] && s.low[i] > s.low[i - 1] },
        Kind("Outside day", "Outside", "saffron") { s, i -> s.high[i] > s.high[i - 1] && s.low[i] < s.low[i - 1] },
    )
    private val FLAGS = listOf(
        Kind("Gap up", "Gap up", "green") { s, i -> s.open[i] > s.high[i - 1] },
        Kind("Gap down", "Gap down", "red") { s, i -> s.open[i] < s.low[i - 1] },
        Kind("Doji", "Doji", "violet") { s, i -> s.high[i] > s.low[i] && abs(s.close[i] - s.open[i]) <= 0.1 * (s.high[i] - s.low[i]) },
    )

    fun build(sym: Sym, json: String): String {
        val l = PricePatKit.parse(sym, json) ?: return TechFeed.noData(sym, usage)
        val s = PricePatKit.tail(l.s, 253)
        if (s.size < 60) return PricePatKit.noHistory(sym, "60 sessions")
        val rt = PricePatKit.rets(s); val days = 1 until s.size
        fun shape(i: Int) = SHAPES.firstOrNull { it.test(s, i) }
        class Stat(val k: Kind, val idx: List<Int>) {
            val next = idx.mapNotNull { rt.getOrNull(it + 1) }
            val avg = if (next.isEmpty()) 0.0 else next.average(); val up = next.count { it > 0 }
        }
        val stats = (SHAPES + FLAGS).map { k -> Stat(k, days.filter { if (k in SHAPES) shape(it) == k else k.test(s, it) }) }
        val other = days.count { shape(it) == null }
        val baseline = days.mapNotNull { rt.getOrNull(it + 1) }.average()
        val last = s.size - 1; val lastShape = shape(last); val lastFlags = FLAGS.filter { it.test(s, last) }
        val lastStat = stats.first { it.k == (lastShape ?: lastFlags.firstOrNull()) }.takeIf { lastShape != null || lastFlags.isNotEmpty() }
        val n = days.count()
        val what = listOfNotNull(lastShape?.name?.lowercase(), *lastFlags.map { it.name.lowercase() }.toTypedArray()).joinToString(", ").ifEmpty { "an ordinary day" }
        return Card("${sym.label} · day types · ${n} sessions to ${day(s.dates.last())}", "blue")
            .headline("Last session: $what", lastStat?.let { st -> "${Math.round(share(st.idx.size, n))}% of sessions this year · next day averaged ${pc(st.avg, 2)} (up ${st.up} of ${st.next.size}) against ${pc(baseline, 2)} for all days" }
                ?: "Range matched the day before", lastShape?.color?.let { if (it == "green") "up" else if (it == "red") "down" else "" } ?: "")
            .viz("donut", 220, mapOf("centre" to "$n", "centreLabel" to "sessions", "nameLabel" to "Day type", "valueLabel" to "Sessions", "unit" to "",
                "items" to stats.filter { it.k in SHAPES }.map { mapOf("label" to it.k.name, "value" to it.idx.size, "color" to it.k.color) } + listOfNotNull(other.takeIf { it > 0 }?.let { mapOf("label" to "Other", "value" to it, "color" to "muted") })),
                "Each session's high and low against the day before, ${day(s.dates[1])} to ${day(s.dates.last())}: higher = higher high and higher low, lower = lower high and lower low, inside = within the day before, outside = beyond it on both sides.")
            .viz("divbars", 56 + 24 * (stats.size + 1), mapOf("unit" to "", "digits" to 0, "yLabel" to "After a…", "xLabel" to "Next day, avg (bp)", "legend" to listOf("Rose", "Fell"),
                "items" to stats.filter { it.next.size >= 3 }.map { st -> mapOf("label" to st.k.short, "value" to r(st.avg * 100, 1), "note" to "${pc(st.avg, 2)} · ${st.next.size} cases · next day up ${st.up}") } +
                    mapOf("label" to "Any", "value" to r(baseline * 100, 1), "note" to "${pc(baseline, 2)} · all ${n - 1} next days")),
                "Average change of the session after each day type over the past year, in basis points (100 bp = 1%), with any day for reference. Types with fewer than 3 cases are left out.")
            .table("Day types", listOf("Type", "Days", "Share", "Next day", "Next up"), stats.map { st ->
                Card.TableRow(listOf(st.k.name, "${st.idx.size}", "${Math.round(share(st.idx.size, n))}%", if (st.next.isEmpty()) "—" else pc(st.avg, 2), if (st.next.isEmpty()) "—" else "${st.up}/${st.next.size}"),
                    listOf("", "", "", N.tone(st.avg), ""), highlight = st == lastStat) })
            .note("Higher/lower/inside/outside split every session; gaps and doji can overlap them. A year gives few cases for rare types, so their next-day average is noisy. ${PricePatKit.PAST}")
            .sources(TechFeed.SOURCE).pills("/rangeexp ${sym.label}", "/heikin ${sym.label}", "/streaks ${sym.label}", "/levels ${sym.label}", "/dowstats ${sym.label}")
            .put("symbol", sym.label)
            .json("${sym.label}, $n sessions to ${day(s.dates.last())}: " + stats.joinToString(", ") { "${it.k.name.lowercase()} ${it.idx.size}" } + ". The last session was $what" +
                (lastStat?.let { "; after such days the next session averaged ${pc(it.avg, 2)} (up ${it.up} of ${it.next.size})" } ?: "") + ". Source: ${TechFeed.SOURCE}.")
    }
}

/** /rangeexp SYMBOL — is the daily range contracting or expanding against its own norm, and what followed past contractions. */
internal object PricePatRangeexp : Feature {
    override val id = "rangeexp"
    override val usage = "/rangeexp INFY"
    override val help = "Range expansion and contraction: 10-day range against its 100-day norm, NR7 days and what followed"
    override val group = Group.STOCK
    override val method = "Five years of daily bars from the quote feed. True range = the larger of high and previous close minus the smaller of low and previous close, as % of the previous close. Ratio = 10-day average ÷ 100-day average; below 0.75 is a contraction, above 1.25 an expansion."
    override val visuals = listOf(
        Visual("oscillator", "Range ratio, 10-day against 100-day", Family.TECHNICAL, "See whether daily ranges are squeezing or widening against their own norm",
            "Whether a quiet spell or a volatile one is under way", "INFY", listOf("range expansion", "contraction", "squeeze", "nr7")),
        Visual("histogram", "Distribution of daily ranges", Family.TECHNICAL, "See how today's high–low range compares with every session of the year",
            "Whether today's range is unusually narrow or wide", "INFY", listOf("daily range", "true range", "atr")),
        Visual("block:verdict", "Range phase and what followed", Family.TECHNICAL, "Read the current range phase with what the next ten sessions did after past contractions",
            "Whether to expect a wider range after a squeeze", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "5y", "1d", "", ::build)

    fun build(sym: Sym, json: String): String {
        val s = PricePatKit.parse(sym, json)?.s ?: return TechFeed.noData(sym, usage)
        if (s.size < 200) return PricePatKit.noHistory(sym, "200 sessions")
        val tr = (1 until s.size).map { i -> (maxOf(s.high[i], s.close[i - 1]) - minOf(s.low[i], s.close[i - 1])) / s.close[i - 1] * 100 }
        val dates = s.dates.drop(1)
        val a10 = Quant.sma(tr, 10); val a100 = Quant.sma(tr, 100)
        val ratio = tr.indices.map { i -> val x = a10[i]; val y = a100[i]; if (x != null && y != null && y > 0) x / y else null }
        val now = ratio.last()!!; val trNow = tr.last()
        val nr7 = tr.takeLast(7).let { w -> w.last() <= w.min() }
        val from = maxOf(ratio.indexOfFirst { it != null }, tr.size - 250)
        val year = tr.subList(maxOf(0, tr.size - 250), tr.size)
        val rank = year.count { it < trNow } * 100.0 / year.size
        fun after(cond: (Double) -> Boolean): Pair<Double, Int>? {
            val idx = ratio.indices.filter { i -> ratio[i]?.let(cond) == true && i + 10 < tr.size }
            return if (idx.size < 5) null else idx.map { i -> tr.subList(i + 1, i + 11).average() }.average() to idx.size
        }
        val norm = tr.drop(99).average()
        val afterSqueeze = after { it < 0.75 }; val afterWide = after { it > 1.25 }
        val phase = when { now < 0.75 -> "Contraction"; now > 1.25 -> "Expansion"; else -> "Normal range" }
        val shown = ratio.subList(from, ratio.size).filterNotNull(); val hi = maxOf(1.6, shown.max()); val lo = minOf(0.5, shown.min())
        val cap = PricePatKit.quantile(year, 0.98); val bw = cap / 14
        val bins = (0 until 14).map { k -> mapOf("x0" to r(k * bw, 2), "x1" to r((k + 1) * bw, 2), "count" to year.count { v -> val b = minOf(13, (v / bw).toInt()); b == k }, "tail" to false) }
        return Card("${sym.label} · range expansion & contraction", "saffron")
            .headline("$phase: ${x2(now)} the usual range", "10-day average range ${pc(a10.last()!!, 2).removePrefix("+")} a day against ${pc(a100.last()!!, 2).removePrefix("+")} over 100 days" + (if (nr7) " · last session was an NR7 (narrowest of 7)" else "") + " · ${day(dates.last())}",
                if (now < 0.75) "blue" else if (now > 1.25) "warn" else "")
            .viz("oscillator", 220, mapOf("t" to dates.subList(from, dates.size).map { it.toString() }, "line" to ratio.subList(from, ratio.size).map { it?.let { v -> r(v, 3) } },
                "name" to "Range ratio", "color" to "saffron", "min" to r(floor(lo * 10) / 10, 1), "max" to r(Math.ceil(hi * 10) / 10, 1), "digits" to 2, "suffix" to "×",
                "zones" to listOf(mapOf("from" to 1.25, "to" to r(Math.ceil(hi * 10) / 10, 1), "color" to "red", "label" to "Expansion"), mapOf("from" to r(floor(lo * 10) / 10, 1), "to" to 0.75, "color" to "blue", "label" to "Contraction")),
                "thresholds" to listOf(mapOf("value" to 1, "label" to "Norm")), "yLabel" to "10-day ÷ 100-day range", "xLabel" to "Date"),
                "10-day average daily range divided by the 100-day average, last ${dates.size - from} sessions. 1 = normal; shaded above 1.25 (expansion) and below 0.75 (contraction).")
            .viz("histogram", 200, mapOf("xLabel" to "Daily true range (% of previous close)", "yLabel" to "Sessions", "xUnit" to "%", "bins" to bins,
                "markers" to listOf(mapOf("x" to r(minOf(trNow, cap), 2), "label" to "Last ${pc(trNow, 1).removePrefix("+")}", "color" to "saffron"), mapOf("x" to r(PricePatKit.median(year), 2), "label" to "Median", "color" to "muted"))),
                "How many of the last ${year.size} sessions had each size of daily range (%); ranges above ${pc(cap, 1).removePrefix("+")} are counted in the last bar. The last session ranks above ${Math.round(rank)}% of them.")
            .verdict("Range phase", phase, if (now < 0.75) "blue" else if (now > 1.25) "warn" else "",
                "The 10-day range is ${x2(now)} its 100-day norm." + (afterSqueeze?.let { (v, k) -> " After the $k past contraction readings, the next ten sessions' range averaged ${pc(v, 2).removePrefix("+")} a day against ${pc(norm, 2).removePrefix("+")} normally." } ?: ""),
                listOfNotNull(Card.VerdictItem("Ratio now", x2(now), if (now < 0.75) "blue" else if (now > 1.25) "warn" else ""),
                    Card.VerdictItem("Last range", "${pc(trNow, 2).removePrefix("+")} · ${if (nr7) "NR7" else "not NR7"}"),
                    Card.VerdictItem("Narrower days this year", "${Math.round(rank)}%"),
                    afterWide?.let { (v, _) -> Card.VerdictItem("After expansions", "${pc(v, 2).removePrefix("+")} next 10 days") }))
            .note("Ranges describe how much the price moved, not which way. Squeezes are often followed by wider ranges, but the direction is not given by the range. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/volatility ${sym.label}", "/candlestats ${sym.label}", "/swingmap ${sym.label}", "/expiryweek ${sym.label}", "/levels ${sym.label}")
            .put("symbol", sym.label).put("range_ratio", r(now, 3))
            .json("${sym.label} on ${day(dates.last())}: 10-day average daily range ${pc(a10.last()!!, 2).removePrefix("+")} against a 100-day average of ${pc(a100.last()!!, 2).removePrefix("+")} (${x2(now)}, ${phase.lowercase()}); last range ${pc(trNow, 2).removePrefix("+")}" +
                (if (nr7) ", the narrowest of the last seven sessions" else "") + ". Source: ${TechFeed.SOURCE}.")
    }
}

/** /swingmap SYMBOL — a renko brick chart of the year (time removed, only moves of a set size count) and the swings it shows. */
internal object PricePatSwingmap : Feature {
    override val id = "swingmap"
    override val usage = "/swingmap INFY"
    override val help = "Renko brick chart of the year with its swings: leg sizes, the current leg and its reversal level"
    override val group = Group.STOCK
    override val method = "A year of daily closes from the quote feed. Brick size = the average 14-day true range (rounded); a brick prints when the close moves one brick past the last one, and a reversal needs two. A swing is a run of same-colour bricks."
    override val visuals = listOf(
        Visual("renko", "Renko bricks for the year", Family.TECHNICAL, "See the year's moves with time and small wiggles removed, one brick per set-size move",
            "Whether the swing structure is up, down or sideways", "INFY", listOf("renko", "bricks", "swing", "trend")),
        Visual("netbars", "Size of recent swings", Family.TECHNICAL, "See how big the recent up and down swings were, next to the current one",
            "Whether the current swing is already large by recent standards", "INFY", listOf("swing", "leg", "zigzag")),
        Visual("block:table", "Swing legs with dates", Family.TECHNICAL, "Read each swing's start, end, move and length in sessions", "How long and how far swings usually run", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "1y", "1d", "", ::build)

    private class Brick(val lo: Double, val hi: Double, val up: Boolean, val i: Int)

    private fun bricks(c: List<Double>, b: Double): List<Brick> {
        val out = mutableListOf<Brick>(); var lo = c[0]; var hi = c[0]
        c.forEachIndexed { i, v ->
            if (v >= hi + b) while (v >= hi + b) { out += Brick(hi, hi + b, true, i); lo = hi; hi += b }
            else if (v <= lo - b) while (v <= lo - b) { out += Brick(lo - b, lo, false, i); hi = lo; lo -= b }
        }
        return out
    }

    fun build(sym: Sym, json: String): String {
        val l = PricePatKit.parse(sym, json) ?: return TechFeed.noData(sym, usage)
        val s = PricePatKit.tail(l.s, 252)
        if (s.size < 60) return PricePatKit.noHistory(sym, "60 sessions")
        val tr = (1 until s.size).map { i -> maxOf(s.high[i], s.close[i - 1]) - minOf(s.low[i], s.close[i - 1]) }
        var b = twoSig(Quant.sma(tr, 14).filterNotNull().average())
        var bs = bricks(s.close, b)
        while (bs.size > 70) { b = twoSig(b * 1.5); bs = bricks(s.close, b) }
        if (bs.size < 4) return Card.error("${sym.label} moved less than a few bricks of ${sym.money(b)} over the year, so there are no swings to map.")
        class Leg(val up: Boolean, val from: Brick, val to: Brick) {
            val start get() = if (up) from.lo else from.hi; val end get() = if (up) to.hi else to.lo
            val move get() = (end / start - 1) * 100; val bricks get() = abs(end - start) / (to.hi - to.lo)
        }
        val legs = mutableListOf<Leg>(); var a = 0
        for (k in 1..bs.size) if (k == bs.size || bs[k].up != bs[a].up) { legs += Leg(bs[a].up, bs[a], bs[k - 1]); a = k }
        val now = legs.last(); val lastB = bs.last()
        val reverse = if (now.up) lastB.lo - b else lastB.hi + b
        val upMed = median(legs.dropLast(1).filter { it.up }.map { it.move }); val downMed = median(legs.dropLast(1).filter { !it.up }.map { it.move })
        fun startDay(g: Leg) = s.dates[maxOf(0, legs.indexOf(g).let { k -> if (k == 0) 0 else legs[k - 1].to.i })]
        val shown = legs.takeLast(10)
        return Card("${sym.label} · renko swing map · bricks of ${sym.money(b)}", if (now.up) "green" else "red")
            .headline("${if (now.up) "Up" else "Down"} swing: ${pc(now.move, 1)} since ${day(startDay(now))}", "${now.bricks.toInt()} bricks of ${sym.money(b)} · a ${if (now.up) "down" else "up"} brick needs a close ${if (now.up) "below" else "above"} ${sym.money(reverse)} · median up swing ${pc(upMed, 1)}, down ${pc(downMed, 1)}", if (now.up) "up" else "down")
            .viz("renko", 260, mapOf("unit" to sym.unit, "brick" to r(b, 2), "reversal" to r(reverse, 2), "last" to r(s.last, 2), "yLabel" to sym.priceAxis, "xLabel" to "Bricks (time not to scale)",
                "bricks" to bs.map { k -> mapOf("lo" to r(k.lo, 2), "hi" to r(k.hi, 2), "up" to k.up, "t" to s.dates[k.i].toString()) }),
                "Each brick is a ${sym.money(b)} move in the daily close, ${day(s.dates.first())} to ${day(s.dates.last())}; green up, red down. Sideways days print nothing. Dashed: the close that would print the next opposite brick.")
            .viz("netbars", 40 + 24 * shown.size, mapOf("unit" to "%", "signed" to true, "horizontal" to true, "yLabel" to "Swing (start – end)", "xLabel" to "Move (%)",
                "items" to shown.map { g -> mapOf("label" to "${dm(startDay(g))} – ${dm(s.dates[g.to.i])}", "value" to r(g.move, 2), "note" to "${sym.money(g.start)} → ${sym.money(g.end)} · ${g.bricks.toInt()} bricks") }),
                "The last ${shown.size} swings in the renko chart, % move from the swing's first brick to its last; the bottom bar is the current swing.")
            .table("Swings", listOf("Swing", "From → to", "Move", "Sessions"), shown.reversed().map { g ->
                val d0 = startDay(g); val d1 = s.dates[g.to.i]
                Card.TableRow(listOf("${dm(d0)} – ${dm(d1)}", "${sym.money(g.start)} → ${sym.money(g.end)}", pc(g.move, 1), "${s.dates.indexOf(d1) - s.dates.indexOf(d0)}"),
                    listOf("", "", N.tone(g.move), ""), highlight = g === now) })
            .note("Renko prices are brick edges, not exact closes; the last close is ${sym.money(s.last)}. A different brick size draws different swings. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/heikin ${sym.label}", "/volprofile ${sym.label}", "/trendage ${sym.label}", "/levels ${sym.label}", "/rangeexp ${sym.label}")
            .put("symbol", sym.label).put("brick", r(b, 2))
            .json("${sym.label} renko on daily closes with ${sym.money(b)} bricks, ${day(s.dates.first())} to ${day(s.dates.last())}: ${bs.size} bricks in ${legs.size} swings; current ${if (now.up) "up" else "down"} swing ${pc(now.move, 1)} since ${day(startDay(now))}; " +
                "an opposite brick needs a close ${if (now.up) "below" else "above"} ${sym.money(reverse)}. Median up swing ${pc(upMed, 1)}, down swing ${pc(downMed, 1)}. Source: ${TechFeed.SOURCE}.")
    }
}

/** /trendage SYMBOL — how old the current 50/200-day trend is, against how long past ones lasted. */
internal object PricePatTrendage : Feature {
    override val id = "trendage"
    override val usage = "/trendage INFY"
    override val help = "Age of the trend: sessions since the last 50/200-day cross, and how long past trends lasted"
    override val group = Group.STOCK
    override val method = "Five years of daily closes from the quote feed. A golden cross is the 50-day simple average closing above the 200-day; a death cross the reverse. A trend runs from one cross to the next."
    override val visuals = listOf(
        Visual("overlay", "Price with 50 and 200-day averages", Family.TECHNICAL, "See the long trend and where the 50-day and 200-day averages crossed over several years",
            "Whether the long trend is still in place", "INFY", listOf("golden cross", "death cross", "200 day", "trend")),
        Visual("netbars", "Length of past trends", Family.TECHNICAL, "Compare how many sessions each past 50/200-day trend lasted with the current one",
            "Whether the current trend is young or old by this stock's standards", "INFY", listOf("trend age", "golden cross", "how long")),
        Visual("block:table", "Cross dates and moves", Family.TECHNICAL, "Read each golden and death cross with its date, price and the move until the next cross",
            "How much past trends delivered between crosses", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch) = PricePatKit.run(arg, f, usage, "5y", "1d", "", ::build)

    fun build(sym: Sym, json: String): String {
        val s = PricePatKit.parse(sym, json)?.s ?: return TechFeed.noData(sym, usage)
        if (s.size < 260) return PricePatKit.noHistory(sym, "260 sessions")
        val c = s.close; val m50 = Quant.sma(c, 50); val m200 = Quant.sma(c, 200)
        val start = 199
        val sign = c.indices.map { i -> if (i < start) 0 else if (m50[i]!! > m200[i]!!) 1 else -1 }
        class Reg(val up: Boolean, val a: Int, val z: Int, val crossed: Boolean) { val len get() = z - a + 1; val move get() = (c[z] / c[maxOf(0, a - 1)] - 1) * 100 }
        val regs = mutableListOf<Reg>(); var a = start
        for (i in start + 1..c.size) if (i == c.size || sign[i] != sign[a]) { regs += Reg(sign[a] > 0, a, i - 1, a > start); a = i }
        val now = regs.last()
        val above = c.indices.reversed().takeWhile { c[it] > m200[it]!! }.count()
        val below = c.indices.reversed().takeWhile { c[it] <= m200[it]!! }.count()
        val past = regs.filter { it.crossed && it !== now }
        val med = median(past.map { it.len.toDouble() })
        val keep = TechFeed.thin(c.size - start, 260).map { it + start }
        val crossName = if (now.up) "Golden cross" else "Death cross"
        val head = if (now.crossed) "$crossName ${sess(now.len)} ago" else "No 50/200 cross in ${sess(now.len)}"
        val shown = regs.takeLast(8)
        return Card("${sym.label} · trend age · 50/200-day averages", if (now.up) "green" else "red")
            .headline(head, "50-day average ${if (now.up) "above" else "below"} the 200-day since ${day(s.dates[now.a])} · price ${if (above > 0) "above" else "below"} its 200-day for ${sess(maxOf(above, below))}" +
                (if (past.isNotEmpty()) " · past trends lasted a median ${sess(med.toInt())}" else ""), if (now.up) "up" else "down")
            .viz("overlay", 250, mapOf("t" to keep.map { s.dates[it].toString() }, "price" to keep.map { r(c[it], 2) }, "name" to if (sym.index) "Level" else "Price", "unit" to sym.unit,
                "lines" to listOf(mapOf("name" to "50-day avg", "color" to "saffron", "v" to keep.map { r(m50[it]!!, 2) }), mapOf("name" to "200-day avg", "color" to "violet", "v" to keep.map { r(m200[it]!!, 2) })),
                "yLabel" to sym.priceAxis, "xLabel" to "Date"),
                "${sym.priceAxis} by date since ${day(s.dates[start])}, with the 50-day (saffron) and 200-day (violet) simple averages. Where they cross is a golden (up) or death (down) cross.")
            .viz("netbars", 40 + 26 * shown.size, mapOf("unit" to "", "signed" to true, "horizontal" to true, "yLabel" to "Trend start", "xLabel" to "Sessions (up +, down −)",
                "items" to shown.map { g -> mapOf("label" to PricePatKit.my(s.dates[g.a]), "value" to if (g.up) g.len else -g.len,
                    "note" to "${if (g.up) "50 above 200" else "50 below 200"} · ${day(s.dates[g.a])} – ${day(s.dates[g.z])} · price ${pc(g.move, 1)}" + if (!g.crossed) " · began before the data" else "") }),
                "Each bar is one trend between crosses, by the month it began: sessions with the 50-day above (green, right) or below (red, left) the 200-day. The bottom bar is the current trend, still running.")
            .table("Crosses", listOf("Date", "Cross", "Price then", "Move to next"), regs.filter { it.crossed }.reversed().take(8).map { g ->
                Card.TableRow(listOf(day(s.dates[g.a]), if (g.up) "Golden" else "Death", sym.money(c[g.a]), pc((c[g.z] / c[g.a] - 1) * 100, 1) + if (g === now) " so far" else ""),
                    listOf("", if (g.up) "up" else "down", "", N.tone(c[g.z] - c[g.a])), highlight = g === now) })
            .note("Averages lag price: a cross confirms a move that has already happened, and in sideways markets crosses flip back and forth. ${TechFeed.DELAY}")
            .sources(TechFeed.SOURCE).pills("/ta ${sym.label}", "/heikin ${sym.label}", "/swingmap ${sym.label}", "/drawdown ${sym.label}", "/returns ${sym.label}")
            .put("symbol", sym.label).put("trend_sessions", if (now.up) now.len else -now.len)
            .json("${sym.label} on ${day(s.dates.last())}: the 50-day average has been ${if (now.up) "above" else "below"} the 200-day for ${sess(now.len)} (since ${day(s.dates[now.a])}" + (if (now.crossed) ", a ${crossName.lowercase()}" else "") + "); " +
                "the price is ${if (above > 0) "above" else "below"} its 200-day average. " + (if (past.isNotEmpty()) "Past trends between crosses lasted a median ${sess(med.toInt())}. " else "") + "Source: ${TechFeed.SOURCE}.")
    }
}

package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.DerivChain
import com.quantonedge.app.ai.term.DerivChain.Companion.date
import com.quantonedge.app.ai.term.DerivChain.Companion.daysText
import com.quantonedge.app.ai.term.DerivChain.Companion.strike
import com.quantonedge.app.ai.term.DerivMath
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.OptionsLab.Tenor
import com.quantonedge.app.ai.term.packs.OptionsLab.apart
import com.quantonedge.app.ai.term.packs.OptionsLab.short
import com.quantonedge.app.ai.term.packs.OptionsLab.vol
import java.time.LocalDate
import java.util.Locale
import kotlin.math.abs
import kotlin.math.sqrt

private const val IV_CAVEAT = "Implied volatility is the yearly swing option prices assume, as NSE computes it from last traded prices; it measures the expected size of moves, not their direction."
private fun pts(v: Double): String = (if (v > 0) "+" else if (v < 0) "−" else "") + String.format(Locale.US, "%.1f", abs(v)) + " pts"

/** /ivsmirk [symbol] — how much more volatility out-of-the-money puts price than calls, by distance from the forward and by expiry. */
object OptionsLabIvSmirkFeature : Feature {
    override val id = "ivsmirk"
    override val usage = "/ivsmirk NIFTY"
    override val help = "IV smirk: how much more volatility downside puts price than upside calls, by distance and expiry"
    override val group = Group.DERIVATIVES
    override val method = "NSE option chain for the three nearest expiries. Each expiry's forward is read from put-call parity at the strike where the call and the put cost most nearly the same. The curve uses out-of-the-money options only — puts below the forward, calls above — that traded today and carry an NSE implied volatility, placed by their distance from the forward. The gap is put IV minus call IV at the strikes nearest the same distance either side (within half a percent); at 0% it is the at-the-money strike's put against its own call, the baseline the other gaps are read against."
    override val triggers = listOf(Regex("""(?i)\b(iv|vol|volatility) smirk\b"""), Regex("""(?i)\bput[- ]call skew\b"""))
    override val visuals = listOf(
        Visual("curve", "IV smirk by distance from forward, per expiry", Family.DERIVATIVES,
            whenToUse = "Compare how steeply implied volatility rises for downside puts versus upside calls across the next expiries",
            decision = "Whether downside protection is priced unusually rich", arg = "NIFTY", keywords = listOf("skew", "smirk", "implied volatility", "otm puts", "moneyness", "iv")),
        Visual("netbars", "Put-minus-call IV gap by distance", Family.DERIVATIVES,
            whenToUse = "Read the volatility premium of a put over a call the same distance from the forward, from 1% to 5% out",
            decision = "How far out the put premium over calls builds", arg = "NIFTY", keywords = listOf("risk reversal", "put premium", "skew gap", "iv difference")),
        Visual("block:table", "Skew table: put and call IV at equal distance", Family.DERIVATIVES,
            whenToUse = "Read the exact strikes and implied volatilities behind each skew reading",
            decision = "Which strikes carry the volatility premium", arg = "NIFTY"),
    )

    private class Gap(val pct: Int, val put: DerivMath.Strike, val call: DerivMath.Strike) {
        val gap get() = put.pe.iv - call.ce.iv
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage) { it.take(3) }
        return b.error?.let(Card::error) ?: build(b.chains, f.today)
    }

    fun build(chains: List<DerivChain>, today: LocalDate): String {
        val tenors = chains.mapNotNull { OptionsLab.tenor(it, today) }
        fun wing(t: Tenor) = t.chain.near.mapNotNull { k -> (if (k.strike < t.forward) k.pe else k.ce).takeIf { it.iv > 0 && it.vol > 0 }?.let { listOf((k.strike / t.forward - 1) * 100, it.iv) } }
        val wings = tenors.map { it to wing(it) }.filter { it.second.size >= 4 }
        val t = wings.firstOrNull()?.first ?: return OptionsLab.noChain(chains.first(), "implied volatility")
        val c = t.chain
        val puts = c.near.filter { it.strike < t.forward && it.pe.iv > 0 && it.pe.vol > 0 }; val calls = c.near.filter { it.strike > t.forward && it.ce.iv > 0 && it.ce.vol > 0 }
        val gaps = listOf(Gap(0, t.atm, t.atm)) + (1..5).mapNotNull { d ->
            val p = puts.minByOrNull { abs(it.strike - t.forward * (1 - d / 100.0)) }; val k = calls.minByOrNull { abs(it.strike - t.forward * (1 + d / 100.0)) }
            if (p == null || k == null || abs(p.strike / t.forward - 1 + d / 100.0) > 0.005 || abs(k.strike / t.forward - 1 - d / 100.0) > 0.005) null else Gap(d, p, k)
        }
        val ref = gaps.firstOrNull { it.pct == 3 } ?: gaps.lastOrNull { it.pct > 0 }
        val colors = listOf("blue", "saffron", "violet")
        val s = c.symbol
        val card = Card("$s · IV smirk · ${c.expiryText}", "violet")
            .headline(ref?.let { "Puts ${pts(it.gap)} vs calls" } ?: vol(t.iv), (ref?.let { "A put ${it.pct}% below the forward prices ${vol(it.put.pe.iv)} volatility, a call ${it.pct}% above ${vol(it.call.ce.iv)} · " } ?: "") + "at the money (${strike(t.atm.strike)}) the put prices ${vol(t.atm.pe.iv)}, the call ${vol(t.atm.ce.iv)}")
            .viz("curve", 240, mapOf("xLabel" to "Strike vs forward (%)", "yLabel" to "Implied volatility (% a year)", "yFmt" to "pct",
                "series" to wings.mapIndexed { i, (tn, w) -> mapOf("name" to tn.label, "color" to colors[i % colors.size], "points" to w) }, "markers" to listOf(mapOf("x" to 0, "label" to "Forward"))),
                "Across: how far a strike is from the forward, in % (left = below, puts; right = above, calls). Up: implied volatility of the out-of-the-money option there. One line per expiry. Tap the chart.")
        if (gaps.size > 1) card
            .viz("netbars", 200, mapOf("unit" to "pts", "signed" to true, "color" to "violet", "yLabel" to "Put IV − call IV (points)", "xLabel" to "Distance from forward, each side",
                "items" to gaps.map { mapOf("label" to "${it.pct}%", "value" to it.gap, "note" to "Put ${strike(it.put.strike)} at ${vol(it.put.pe.iv, 2)} · call ${strike(it.call.strike)} at ${vol(it.call.ce.iv, 2)}") }),
                "${short(c.expiry)} expiry: implied volatility of the put that far below the forward minus the call that far above, in volatility points. 0% is the at-the-money strike's put against its own call: read the other bars against it. Tap a bar.")
            .table("Skew · ${short(c.expiry)} · forward ${N.num(t.forward)}", listOf("Distance", "Put · IV", "Call · IV", "Gap"), gaps.map {
                Card.TableRow(listOf(if (it.pct == 0) "ATM" else "${it.pct}%", "${strike(it.put.strike)} · ${vol(it.put.pe.iv, 2)}", "${strike(it.call.strike)} · ${vol(it.call.ce.iv, 2)}", pts(it.gap)), tones = listOf("", "warn", "blue", ""), highlight = it === ref) })
        return card
            .note("$IV_CAVEAT NSE quotes a separate IV for the call and the put of one strike, and the two differ even at the money (${pts(gaps[0].gap)} here), which is the step where a line crosses the forward. A put premium over calls is normal for an index; how large it is, and how it changes, is the reading. Far strikes trade thinly, so their IV can jump. NSE ${c.asOf}; not live.")
            .sources("NSE").pills("/ivterm $s", "/expmove $s", "/ivsmile $s", "/gex $s", "/vix")
            .put("symbol", s).put("expiry", c.expiry.toString())
            .json("$s IV smirk, ${c.expiryText}, forward ${N.num(t.forward)}: at-the-money IV ${vol(t.iv)}" +
                (ref?.let { "; a put ${it.pct}% below the forward (${strike(it.put.strike)}) is at ${vol(it.put.pe.iv, 2)} and a call ${it.pct}% above (${strike(it.call.strike)}) at ${vol(it.call.ce.iv, 2)}, a gap of ${pts(it.gap)}" } ?: "") + ". Source: NSE, ${c.asOf}.")
    }
}

/** /ivterm [symbol] — at-the-money implied volatility expiry by expiry, the volatility priced between expiries, and the IV grid. */
object OptionsLabIvTermFeature : Feature {
    override val id = "ivterm"
    override val usage = "/ivterm NIFTY"
    override val help = "IV term structure: at-the-money implied volatility across expiries, against India VIX and realised"
    override val group = Group.DERIVATIVES
    override val method = "NSE option chains for up to six expiries (the nearest four, then the next two month-end contracts). At-the-money IV is the average of NSE's call and put IV at the traded strike nearest the forward, which is read from put-call parity. Forward volatility between two expiries is a model estimate: √((σ₂²T₂ − σ₁²T₁) ÷ (T₂ − T₁)) with T in calendar days. India VIX and the 20-day realised volatility (standard deviation of daily log returns × √252) come from the history on the phone."
    override val triggers = listOf(Regex("""(?i)\b(iv|vol|volatility) term structure\b"""), Regex("""(?i)\bterm structure of (iv|vol|volatility)\b"""))
    override val visuals = listOf(
        Visual("termcurve", "ATM IV term curve across expiries", Family.DERIVATIVES,
            whenToUse = "See whether near or far expiries price more volatility, against India VIX and recent realised volatility",
            decision = "Which expiry's options are priced richest", arg = "NIFTY", keywords = listOf("term structure", "implied volatility", "expiry", "contango", "vix", "iv")),
        Visual("netbars", "Forward volatility between expiries", Family.DERIVATIVES,
            whenToUse = "Find the window between two expiries where the options market prices the most volatility (model estimate)",
            decision = "Which stretch of the calendar is priced as eventful", arg = "NIFTY", keywords = listOf("forward volatility", "event", "window", "implied")),
        Visual("surface", "IV grid by strike and expiry", Family.DERIVATIVES,
            whenToUse = "Scan implied volatility of out-of-the-money options across strikes and expiries in one grid",
            decision = "Where on the board volatility is priced highest", arg = "NIFTY", keywords = listOf("volatility surface", "iv grid", "strike", "expiry")),
        Visual("block:table", "ATM IV by expiry", Family.DERIVATIVES,
            whenToUse = "Read each expiry's at-the-money strike with its call and put implied volatility",
            decision = "Which expiry to look at more closely", arg = "NIFTY"),
    )
    const val GRID_ROWS = 16
    private const val VIX = "India VIX"

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage, OptionsLab::spread)
        if (b.error != null) return Card.error(b.error)
        val vix = if (b.symbol == "NIFTY") f.indexHistory(listOf(VIX))[VIX]?.lastOrNull() else null
        return build(b.chains, f.today, vix, OptionsLab.realised(OptionsLab.closes(b.symbol, f)))
    }

    fun build(chains: List<DerivChain>, today: LocalDate, vix: Sectors.IndexDay?, realised: Double?): String {
        val tenors = chains.mapNotNull { OptionsLab.tenor(it, today) }
        if (tenors.size < 2) return OptionsLab.noChain(chains.first(), "implied volatility on two or more expiries")
        val first = tenors.first(); val last = tenors.last(); val c = first.chain; val s = c.symbol
        val slope = last.iv - first.iv
        val shape = if (abs(slope) < 0.3) "roughly flat across expiries" else if (slope > 0) "later expiries price more volatility" else "the nearest expiry prices the most volatility"
        val forwards = tenors.zipWithNext().mapNotNull { (a, b) ->
            val v = (b.iv * b.iv * b.years - a.iv * a.iv * a.years) / (b.years - a.years)
            if (b.years > a.years && v > 0) Triple(a, b, sqrt(v)) else null
        }
        val peak = forwards.maxByOrNull { it.third }
        val refs = listOfNotNull(vix?.let { mapOf("value" to it.close, "label" to "India VIX ${N.num(it.close)}", "color" to "saffron") }, realised?.let { mapOf("value" to it, "label" to "20-day realised ${vol(it)}", "color" to "violet") })
        // the grid: evenly spaced listed strikes around spot, each cell the out-of-the-money option's IV in that expiry
        val keys = c.near.map { it.strike }
        val gap = keys.zipWithNext { a, b -> b - a }.filter { it > 0 }.minOrNull() ?: 1.0
        val step = listOf(1, 2, 4, 5, 10, 20, 40, 50, 100).map { it * gap }.first { m -> (keys.last() - keys.first()) / m < GRID_ROWS || m == gap * 100 }
        val grid = keys.filter { (it / step) % 1.0 == 0.0 }.sortedDescending().map { k ->
            mapOf("label" to strike(k), "key" to k, "values" to tenors.map { t -> t.chain.near.firstOrNull { it.strike == k }?.let { if (k < t.forward) it.pe else it.ce }?.takeIf { it.iv > 0 && it.vol > 0 }?.iv })
        }.filter { row -> (row["values"] as List<*>).any { it != null } }

        val card = Card("$s · IV term structure · ${tenors.size} expiries", "violet")
            .headline("${vol(first.iv)} → ${vol(last.iv)}", "At-the-money IV from ${first.label} (${daysText(first.days)}) to ${last.label} (${daysText(last.days)}): $shape" +
                (vix?.let { " · India VIX ${N.num(it.close)}" } ?: "") + (realised?.let { " · 20-day realised ${vol(it)}" } ?: ""))
            .viz("termcurve", 250, mapOf("unit" to "%", "digits" to 1, "name" to "At-the-money IV", "yLabel" to "Implied volatility (% a year)", "xLabel" to "Expiry (√-time scale)", "refs" to refs,
                "points" to tenors.map { mapOf("days" to it.days, "label" to it.label, "value" to it.iv, "note" to "Strike ${strike(it.atm.strike)} · call ${vol(it.atm.ce.iv, 2)} · put ${vol(it.atm.pe.iv, 2)}") }),
                "Each dot is one expiry's at-the-money implied volatility; expiries are spaced by the square root of days away. Dashed lines: " +
                    (listOfNotNull(vix?.let { "India VIX (${short(it.date)} close)" }, realised?.let { "the last 20 sessions' realised volatility" }).joinToString(" and ").ifEmpty { "none available" }) + ". Tap a dot.")
        if (forwards.isNotEmpty()) card.viz("netbars", 62 + forwards.size * 28, mapOf("unit" to "%", "horizontal" to true, "color" to "blue", "yLabel" to "Between expiries", "xLabel" to "Forward implied volatility (% a year, model)",
            "items" to forwards.map { (a, b, v) -> mapOf("label" to "${a.label} → ${b.label}", "value" to v, "note" to "${b.days - a.days} days · from ATM IV ${vol(a.iv, 2)} and ${vol(b.iv, 2)}") }),
            "Model estimate: the volatility the two ATM IVs imply for the days between one expiry and the next. A window that stands out is one the market prices as eventful. Tap a bar.")
        if (grid.size >= 3) card.viz("surface", 78 + grid.size * 15, mapOf("cols" to tenors.map { it.label }, "colNotes" to tenors.map { "${it.days}d" }, "rows" to grid, "unit" to "%", "digits" to 1,
            "yLabel" to "Strike", "xLabel" to "Expiry", "mark" to mapOf("value" to c.spot, "label" to "Spot ${N.num(c.spot)}")),
            "Implied volatility (%) of the out-of-the-money option at each strike and expiry: puts below the forward, calls above. Darker = higher. Empty cells did not trade today. Tap a cell.")
        return card
            .table("At the money, by expiry", listOf("Expiry", "Days", "Strike", "ATM IV", "Call / put IV"), tenors.map {
                Card.TableRow(listOf(it.label, it.days.toString(), strike(it.atm.strike), vol(it.iv, 2), "${vol(it.atm.ce.iv, 2)} / ${vol(it.atm.pe.iv, 2)}"), highlight = it === first) })
            .note("$IV_CAVEAT The nearest expiry's IV swings most as it runs out of time. Forward volatility is arithmetic on two IVs, not a quote. NSE ${c.asOf}; not live.")
            .sources(*listOfNotNull("NSE", if (vix != null || realised != null) "NSE history on the phone" else null).toTypedArray())
            .pills("/ivsmirk $s", "/expmove $s", "/strikeheat $s", "/vix", "/volatility $s")
            .put("symbol", s).put("expiries", tenors.size)
            .json("$s at-the-money implied volatility by expiry: " + tenors.joinToString(", ") { "${it.label} ${vol(it.iv, 2)}" } + " — $shape" +
                (peak?.let { "; the richest window by forward volatility is ${it.first.label} → ${it.second.label} at ${vol(it.third)} (model estimate)" } ?: "") +
                (vix?.let { "; India VIX ${N.num(it.close)}" } ?: "") + (realised?.let { "; 20-day realised volatility ${vol(it)}" } ?: "") + ". Source: NSE, ${c.asOf}.")
    }
}

/** /expmove [symbol] — the move the at-the-money straddle prices in for every expiry, as a cone, against what history actually delivered. */
object OptionsLabExpMoveFeature : Feature {
    override val id = "expmove"
    override val usage = "/expmove NIFTY"
    override val help = "Expected move by expiry: the range each expiry's straddle prices in, against how far history moved"
    override val group = Group.DERIVATIVES
    override val method = "NSE option chains for up to six expiries. Model estimate: for each expiry the at-the-money straddle is the last price of the call plus the put at the traded strike nearest the forward (from put-call parity); its break-evens are strike ± straddle. The wider band is one standard deviation for a lognormal walk at the ATM IV: forward × e^(±σ√T), T in calendar days. History is the underlying's own closes on the phone: the average size of every N-session move, N = weekdays left to the expiry (exchange holidays not counted)."
    override val triggers = listOf(Regex("""(?i)\bexpected (move|range) (by|per|across|for each) expir(y|ies)\b"""), Regex("""(?i)\b(expiry|straddle) cone\b"""))
    override val visuals = listOf(
        Visual("termcurve", "Expected-move cone by expiry", Family.DERIVATIVES,
            whenToUse = "See the price range that option prices imply for each coming expiry, widening with time",
            decision = "Whether a level you care about sits inside or outside the priced-in range", arg = "NIFTY", keywords = listOf("expected move", "straddle", "range", "cone", "break-even", "expiry")),
        Visual("curve", "Implied move vs history's average move", Family.DERIVATIVES,
            whenToUse = "Check whether options price a bigger or smaller move than the underlying actually averaged over the same horizon",
            decision = "Whether options look rich or cheap against realised moves", arg = "NIFTY", keywords = listOf("implied vs realised", "straddle price", "history", "rich", "cheap")),
        Visual("block:table", "Straddle, break-evens and history by expiry", Family.DERIVATIVES,
            whenToUse = "Read each expiry's straddle cost, break-even levels and how often history moved further",
            decision = "Which expiry's priced-in move looks out of line", arg = "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage, OptionsLab::spread)
        return b.error?.let(Card::error) ?: build(b.chains, f.today, OptionsLab.closes(b.symbol, f))
    }

    fun build(chains: List<DerivChain>, today: LocalDate, closes: List<Double>): String {
        val tenors = chains.mapNotNull { OptionsLab.tenor(it, today) }
        val t = tenors.firstOrNull() ?: return Card.error("No at-the-money ${chains.first().symbol} call and put have both traded yet, so there is no straddle to read. Try during market hours.")
        val c = t.chain; val s = c.symbol; val digits = if (c.spot >= 5000) 0 else 2
        fun level(v: Double) = N.num(v, digits)
        fun implied(x: Tenor) = x.straddle / c.spot * 100
        fun horizon(x: Tenor) = OptionsLab.sessions(today, x.chain.expiry)
        /** Share (%) of history's same-length windows that moved further than the straddle prices in. */
        fun beaten(x: Tenor): Double? = OptionsLab.moves(closes, horizon(x)).takeIf { it.size >= 60 }?.let { m -> m.count { it > implied(x) } * 100.0 / m.size }
        val longest = tenors.maxOf(::horizon)
        val history = (1..longest).mapNotNull { h -> OptionsLab.moves(closes, h).takeIf { it.size >= 60 }?.let { listOf(h, it.average()) } }
        val beat = beaten(t)
        val card = Card("$s · expected move by expiry · ${tenors.size} ${if (tenors.size == 1) "expiry" else "expiries"}", "blue")
            .headline("±" + c.points(t.straddle, digits) + " by ${t.label}", "±${apart(implied(t), 2)} of spot ${N.num(c.spot)} · break-evens ${level(t.low)}–${level(t.high)}" +
                (beat?.let { " · history moved further in ${apart(it, 0)} of ${horizon(t)}-session windows" } ?: ""))
            .viz("termcurve", 290, mapOf("unit" to "", "digits" to digits, "name" to "Forward", "band" to "Straddle break-evens", "band2" to "1σ by ATM IV", "yLabel" to "$s level", "xLabel" to "Expiry (√-time scale)",
                "start" to mapOf("value" to c.spot, "label" to "Spot ${N.num(c.spot)}"),
                "points" to tenors.map { mapOf("days" to it.days, "label" to it.label, "value" to it.forward, "low" to it.low, "high" to it.high, "low2" to it.sigmaLow, "high2" to it.sigmaHigh,
                    "note" to "${strike(it.atm.strike)} straddle ${N.num(it.straddle)} (±${apart(implied(it), 2)}) · ATM IV ${vol(it.iv)}") }),
                "Model estimate. Blue band: each expiry's straddle break-evens (strike ± call + put), printed at each expiry. Violet dashes: one standard deviation at that expiry's ATM IV. Dotted: the forward. Tap an expiry.")
        if (history.size >= 2) card.viz("curve", 220, mapOf("xLabel" to "Sessions ahead", "yLabel" to "Move, either way (% of spot)", "yFmt" to "pct",
            "series" to listOf(mapOf("name" to "Options price in", "color" to "blue", "points" to tenors.map { listOf(horizon(it), implied(it)) }), mapOf("name" to "History averaged", "color" to "saffron", "points" to history))),
            "Blue: the straddle of each expiry as % of spot, placed at the weekdays left to it. Saffron: the average size of $s's own moves over that many sessions, from ${closes.size} daily closes on the phone. Tap the chart.")
        return card
            .table("By expiry", listOf("Expiry", "Straddle", "Move", "Break-evens", "Hist. beat it"), tenors.map {
                Card.TableRow(listOf("${it.label} · ${it.days}d", N.num(it.straddle), "±${apart(implied(it), 2)}", "${level(it.low)}–${level(it.high)}", beaten(it)?.let { b -> apart(b, 0) } ?: "—"), highlight = it === t) })
            .note("The straddle is what option buyers pay for a move in either direction, so it reads as the size of move priced in — not a forecast, and not a direction. It comes from last traded prices. \"Hist. beat it\" is how often the underlying's own past moves over the same number of sessions were larger. NSE ${c.asOf}; not live.")
            .sources(*listOfNotNull("NSE", if (history.isNotEmpty()) "NSE history on the phone" else null).toTypedArray())
            .pills("/straddle $s", "/ivterm $s", "/ivsmirk $s", "/oiwall $s", "/vix")
            .put("symbol", s).put("expiry", c.expiry.toString())
            .json("$s expected move (model estimate from at-the-money straddles), spot ${N.num(c.spot)}: " + tenors.joinToString("; ") { "${it.label} ±${N.num(it.straddle)} (±${apart(implied(it), 2)}, ${level(it.low)}–${level(it.high)})" } +
                (beat?.let { ". Over ${horizon(t)} sessions the underlying's own history moved further than the nearest expiry prices in ${apart(it, 0)} of the time" } ?: "") + ". Source: NSE, ${c.asOf}.")
    }
}

/** /gex [symbol] — a gamma model of the two nearest expiries: where option gamma is concentrated and where its net sign flips. */
object OptionsLabGexFeature : Feature {
    override val id = "gex"
    override val usage = "/gex NIFTY"
    override val help = "Gamma exposure by strike (model): where option gamma concentrates and where its net sign flips"
    override val group = Group.DERIVATIVES
    override val method = "Model estimate from NSE's option chain for the two nearest expiries. Gamma per option is Black-76: φ(d1) ÷ (F·σ·√T), with F the forward from put-call parity, σ the strike's NSE implied volatility (the ATM IV where a strike has none) and T in calendar days. Exposure per strike = gamma × open interest × lot size × F² × 1% — the change in delta, in rupees of the underlying, for a 1% move (in contracts of delta when the lot size is unavailable). Net gamma counts calls as positive and puts as negative, the usual convention; it assumes how positions are hedged and is not an observed book. Lot sizes: NSE fo_mktlots.csv."
    override val triggers = listOf(Regex("""(?i)\bgamma exposure\b"""), Regex("""(?i)\bgex\b"""))
    override val visuals = listOf(
        Visual("ladder", "Gamma by strike: puts vs calls (model)", Family.DERIVATIVES,
            whenToUse = "See at which strikes option gamma is concentrated, split into put and call gamma",
            decision = "Which strikes could pin or accelerate price near expiry", arg = "NIFTY", keywords = listOf("gamma", "gex", "exposure", "pin", "dealer", "strike")),
        Visual("curve", "Net gamma profile across price levels", Family.DERIVATIVES,
            whenToUse = "See how modelled net gamma (calls minus puts) changes if the underlying moves, and where it crosses zero",
            decision = "Whether spot sits above or below the gamma flip level", arg = "NIFTY", keywords = listOf("gamma flip", "zero gamma", "net gamma", "profile")),
        Visual("block:verdict", "Gamma read with flip level", Family.DERIVATIVES,
            whenToUse = "Get the model's net gamma at spot, the flip level and the peak strike in one box",
            decision = "Whether the gamma backdrop is calming or amplifying", arg = "NIFTY"),
    )
    const val RUNGS = 19

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage) { it.take(2) }
        if (b.error != null) return Card.error(b.error)
        val lot = OptionsLab.lots(runCatching { f.get(OptionsLab.LOTS_URL) }.getOrDefault(""))[b.symbol]?.now
        return build(b.chains, f.today, lot)
    }

    fun build(chains: List<DerivChain>, today: LocalDate, lot: Int?): String {
        val tenors = chains.mapNotNull { OptionsLab.tenor(it, today) }
        val c = tenors.firstOrNull()?.chain ?: return OptionsLab.noChain(chains.first(), "traded at-the-money options to model gamma from")
        val s = c.symbol; val spot = c.spot
        /** One option leg's exposure to a 1% move with the underlying at [level]: ₹ crore of delta when the lot is known, contracts of delta otherwise. */
        fun exposure(t: Tenor, strike: Double, leg: DerivMath.Leg, level: Double): Double {
            if (leg.oi <= 0) return 0.0
            val fwd = level * t.forward / spot
            val perContract = OptionsLab.gamma(fwd, strike, if (leg.iv > 0) leg.iv else t.iv, t.years) * fwd * 0.01
            return perContract * leg.oi * (if (lot != null) lot * fwd / 1e7 else 1.0)
        }
        fun net(level: Double) = tenors.sumOf { t -> t.chain.all.sumOf { exposure(t, it.strike, it.ce, level) - exposure(t, it.strike, it.pe, level) } }
        class Rung(val strike: Double, val call: Double, val put: Double)
        val rungs = tenors.flatMap { t -> t.chain.near.map { Triple(it.strike, exposure(t, it.strike, it.ce, spot), exposure(t, it.strike, it.pe, spot)) } }
            .groupBy { it.first }.map { (k, v) -> Rung(k, v.sumOf { it.second }, v.sumOf { it.third }) }
        val shown = rungs.sortedByDescending { it.call + it.put }.take(RUNGS).filter { it.call + it.put > 0 }.sortedBy { it.strike }
        val peak = shown.maxByOrNull { it.call + it.put } ?: return OptionsLab.noChain(c, "open interest to model gamma from")
        val callTotal = rungs.sumOf { it.call }; val putTotal = rungs.sumOf { it.put }
        val profile = (c.near.map { it.strike } + spot).distinct().sorted().map { it to net(it) }
        val atSpot = profile.first { it.first == spot }.second
        val flip = profile.zipWithNext().filter { (a, b) -> a.second * b.second < 0 }.map { (a, b) -> a.first + (b.first - a.first) * (0 - a.second) / (b.second - a.second) }.minByOrNull { abs(it - spot) }
        val unit = if (lot != null) "₹ Cr per 1% move" else "contracts of delta per 1% move"
        fun amount(v: Double) = if (lot != null) N.cr(v) else N.num(v, 0) + " contracts"
        val expiries = tenors.joinToString(" + ") { it.label }
        val flipText = flip?.let { "${strike(Math.round(it).toDouble())} (${apart((it / spot - 1) * 100, 2)} ${if (it > spot) "above" else "below"} spot)" }
        val sign = if (atSpot >= 0) "positive" else "negative"
        return Card("$s · gamma exposure (model) · $expiries", "violet")
            .headline("Net gamma ${amount(atSpot)}", "Model estimate per 1% move at spot ${N.num(spot)}" + (flipText?.let { " · sign flips near $it" } ?: " · no sign flip within 6% of spot") + " · most gamma at ${strike(peak.strike)}")
            .viz("ladder", 80 + shown.size * 14, mapOf("left" to "Put gamma", "right" to "Call gamma", "unit" to unit, "spot" to spot, "yLabel" to "Strike", "xLabel" to "Gamma exposure ($unit)",
                "rows" to shown.map { mapOf("strike" to it.strike, "left" to it.put, "right" to it.call) },
                "tags" to listOf(mapOf("strike" to peak.strike, "side" to (if (peak.call >= peak.put) "right" else "left"), "text" to "Peak"))),
                "Model estimate. Rungs: the ${shown.size} strikes with the most gamma within 6% of spot, in price order (not evenly spaced). Bars: gamma × open interest${if (lot != null) " × lot" else ""}, $expiries combined — puts left, calls right. Tap a rung.")
            .viz("curve", 230, mapOf("xLabel" to "$s level", "yLabel" to "Net gamma, calls − puts ($unit)", "yFmt" to "num", "zero" to true,
                "series" to listOf(mapOf("name" to "Net gamma", "color" to "violet", "points" to profile.map { listOf(it.first, it.second) })),
                "markers" to listOfNotNull(mapOf("x" to spot, "label" to "Spot"), flip?.let { mapOf("x" to Math.round(it), "label" to "Flip", "color" to "saffron") })),
                "Model estimate. Across: where $s could trade. Up: net gamma there, counting calls as positive and puts as negative, open interest and IV held as they are now. The curve crossing zero is the flip level. Tap the curve.")
            .verdict("Gamma read · model estimate", "Net $sign at spot", "blue",
                "Counting call gamma as positive and put gamma as negative, net gamma at spot is ${amount(atSpot)} per 1% move" + (flipText?.let { " and changes sign near $it" } ?: "") +
                    ". Textbook reading: positive net gamma goes with hedging that damps moves, negative with hedging that amplifies them. It is a model of open interest, not anyone's actual book.",
                listOfNotNull(Card.VerdictItem("Net at spot", amount(atSpot), if (atSpot >= 0) "blue" else "warn"), flip?.let { Card.VerdictItem("Flip level", strike(Math.round(it).toDouble()), "") },
                    Card.VerdictItem("Peak strike", "${strike(peak.strike)} · ${amount(peak.call + peak.put)}", ""), Card.VerdictItem("Call gamma", amount(callTotal), "blue"), Card.VerdictItem("Put gamma", amount(putTotal), "warn"),
                    Card.VerdictItem("Lot size", lot?.let { N.num(it.toDouble(), 0) } ?: "not available", "")))
            .note("Gamma is how fast an option's delta changes as the underlying moves; it peaks at the money and close to expiry, so this picture shifts quickly on expiry days. Who is long and who is short each option is not public — the sign convention is an assumption. NSE ${c.asOf}; not live.")
            .sources("NSE").pills("/oiwall $s", "/expmove $s", "/ivsmirk $s", "/maxpain $s", "/oiladder $s")
            .put("symbol", s).put("net_gamma", atSpot).put("flip", flip)
            .json("$s gamma exposure, a model estimate from open interest in the $expiries expiries: net gamma (calls minus puts) at spot ${N.num(spot)} is ${amount(atSpot)} per 1% move" +
                (flipText?.let { ", changing sign near $it" } ?: "") + "; the most gamma sits at ${strike(peak.strike)}. The sign convention assumes how positions are hedged. Source: NSE, ${c.asOf}.")
    }
}

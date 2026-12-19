package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.DerivChain
import com.quantonedge.app.ai.term.DerivChain.Companion.contracts
import com.quantonedge.app.ai.term.DerivChain.Companion.date
import com.quantonedge.app.ai.term.DerivChain.Companion.signed
import com.quantonedge.app.ai.term.DerivChain.Companion.strike
import com.quantonedge.app.ai.term.DerivMath
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.a
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.OptionsLab.apart
import com.quantonedge.app.ai.term.packs.OptionsLab.ratio
import com.quantonedge.app.ai.term.packs.OptionsLab.short
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.floor

private const val OI_CAVEAT = "Open interest shows where contracts are outstanding, not who holds them and not where the price will go."

/** /oiwall [symbol] — the put and call strikes holding the most open interest either side of spot, with today's change. */
object OptionsLabOiWallFeature : Feature {
    override val id = "oiwall"
    override val usage = "/oiwall NIFTY"
    override val help = "Open-interest walls: the put and call strikes that box in spot, and how each changed today"
    override val group = Group.DERIVATIVES
    override val method = "NSE option chain for the three nearest expiries. The call wall is the strike at or above spot with the most call open interest and the put wall the strike at or below spot with the most put open interest, both within 6% of spot. Today's change is NSE's change in open interest against the previous close. Max pain is the strike at which all open options would be worth least at expiry. Figures are contracts."
    override val triggers = listOf(Regex("""(?i)\b(oi|open interest) walls?\b"""), Regex("""(?i)\b(call|put) walls?\b"""))
    override val visuals = listOf(
        Visual("ladder", "Open-interest wall ladder", Family.DERIVATIVES,
            whenToUse = "See which strikes hold the most calls and puts around spot, and whether each wall grew or shrank today",
            decision = "Which strikes mark the range into this expiry", arg = "NIFTY", keywords = listOf("wall", "open interest", "support", "resistance", "strikes", "oi")),
        Visual("termcurve", "Put-wall to call-wall corridor by expiry", Family.DERIVATIVES,
            whenToUse = "Compare the range boxed in by the biggest put and call strikes across the next expiries",
            decision = "Whether the corridor widens or shifts in later expiries", arg = "NIFTY", keywords = listOf("corridor", "range", "expiry", "wall", "max pain")),
        Visual("block:table", "Biggest walls with today's change", Family.DERIVATIVES,
            whenToUse = "Read the three largest call and put strikes with their size, today's change and distance from spot",
            decision = "Which wall is being built and which is being abandoned", arg = "NIFTY"),
    )
    const val RUNGS = 19

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage) { it.take(3) }
        return b.error?.let(Card::error) ?: build(b.chains, f.today)
    }

    fun build(chains: List<DerivChain>, today: LocalDate): String {
        val c = chains.first()
        val call = OptionsLab.wall(c.all, c.spot, call = true); val put = OptionsLab.wall(c.all, c.spot, call = false)
        if (call == null || put == null) return Card.error("The ${c.symbol} option chain for ${date(c.expiry)} has no open interest on both sides of spot yet. Try /expiries ${c.symbol}.")
        val rungs = c.near.sortedByDescending { it.ce.oi + it.pe.oi }.take(RUNGS).sortedBy { it.strike }
        val mp = DerivMath.maxPain(c.all)
        val above = (call.strike / c.spot - 1) * 100; val below = (1 - put.strike / c.spot) * 100
        class Box(val chain: DerivChain, val put: DerivMath.Strike, val call: DerivMath.Strike, val pain: Double)
        val boxes = chains.mapNotNull { ch ->
            val cw = OptionsLab.wall(ch.all, ch.spot, call = true); val pw = OptionsLab.wall(ch.all, ch.spot, call = false); val pain = DerivMath.maxPain(ch.all)
            if (cw == null || pw == null || pain == null) null else Box(ch, pw, cw, pain)
        }
        val whole = boxes.all { it.put.strike % 1.0 == 0.0 && it.call.strike % 1.0 == 0.0 && it.pain % 1.0 == 0.0 }
        val calls = c.near.filter { it.strike >= c.spot && it.ce.oi > 0 }.sortedByDescending { it.ce.oi }.take(3)
        val puts = c.near.filter { it.strike <= c.spot && it.pe.oi > 0 }.sortedByDescending { it.pe.oi }.take(3)
        fun row(k: DerivMath.Strike, isCall: Boolean): Card.TableRow {
            val leg = if (isCall) k.ce else k.pe
            return Card.TableRow(listOf(strike(k.strike), if (isCall) "Call" else "Put", contracts(leg.oi), signed(leg.dOi), N.pct((k.strike / c.spot - 1) * 100)),
                tones = listOf("", if (isCall) "blue" else "warn", "", "", ""), highlight = k === (if (isCall) call else put))
        }
        val s = c.symbol
        return Card("$s · open-interest walls · ${c.expiryText}", "blue")
            .headline("${strike(put.strike)} ↔ ${strike(call.strike)}", "Put wall ↔ call wall · spot ${N.num(c.spot)} sits ${apart(below)} above one and ${apart(above)} below the other")
            .viz("ladder", 94 + rungs.size * 14, mapOf("left" to "Puts", "right" to "Calls", "unit" to "contracts", "spot" to c.spot, "yLabel" to "Strike", "xLabel" to "Open interest (contracts)",
                "rows" to rungs.map { mapOf("strike" to it.strike, "left" to it.pe.oi, "right" to it.ce.oi, "dLeft" to it.pe.dOi, "dRight" to it.ce.dOi) },
                "tags" to listOf(mapOf("strike" to put.strike, "side" to "left", "text" to "Wall"), mapOf("strike" to call.strike, "side" to "right", "text" to "Wall"))),
                "Rungs: the ${rungs.size} strikes holding the most open interest within 6% of spot, in price order (not evenly spaced). Bars: contracts open now — puts left, calls right; bright end = added today, dashed outline = closed today. The two walls are tagged. Tap a rung.")
            .viz("termcurve", 230, mapOf("unit" to "", "digits" to (if (whole) 0 else 2), "shape" to "range", "name" to "Max pain", "band" to "Put wall to call wall", "yLabel" to "$s level", "xLabel" to "Expiry",
                "start" to mapOf("value" to c.spot, "label" to "Spot ${N.num(c.spot)}"),
                "points" to boxes.map { mapOf("days" to DerivMath.days(today, it.chain.expiry).coerceAtLeast(0), "label" to short(it.chain.expiry), "value" to it.pain, "low" to it.put.strike, "high" to it.call.strike,
                    "note" to "Put wall ${contracts(it.put.pe.oi)} · call wall ${contracts(it.call.ce.oi)} contracts") }),
                "One bar per expiry, from its put wall up to its call wall; the dot is that expiry's max-pain strike and the dashed line is spot. Tap an expiry.")
            .table("Biggest walls · ${short(c.expiry)}", listOf("Strike", "Side", "Open now", "Today", "From spot"), calls.sortedByDescending { it.strike }.map { row(it, true) } + puts.sortedByDescending { it.strike }.map { row(it, false) })
            .note("$OI_CAVEAT A wall is simply the largest strike on its side. NSE ${c.asOf}; not live.")
            .sources("NSE").pills("/oiladder $s", "/oishift $s", "/strikeheat $s", "/gex $s", "/maxpain $s")
            .put("symbol", s).put("expiry", c.expiry.toString()).put("put_wall", put.strike).put("call_wall", call.strike)
            .json("$s open-interest walls, ${c.expiryText}, spot ${N.num(c.spot)}: put wall ${strike(put.strike)} (${contracts(put.pe.oi)} contracts, ${signed(put.pe.dOi)} today), ${apart(below)} below spot; " +
                "call wall ${strike(call.strike)} (${contracts(call.ce.oi)} contracts, ${signed(call.ce.dOi)} today), ${apart(above)} above spot" + (mp?.let { "; max pain ${strike(it)}" } ?: "") + ". Source: NSE, ${c.asOf}.")
    }
}

/** /oiladder [symbol] — today's change in open interest on every busy strike, and what each option's price did alongside. */
object OptionsLabOiLadderFeature : Feature {
    override val id = "oiladder"
    override val usage = "/oiladder NIFTY"
    override val help = "Today's change in open interest strike by strike, with each option's price move alongside"
    override val group = Group.DERIVATIVES
    override val method = "NSE option chain, nearest expiry, strikes within 6% of spot. Change in open interest and change in last price are NSE's figures against the previous close. The reading pairs the two the way the market usually does: price up with open interest up = long build-up, price down with open interest up = short build-up, price up with open interest down = short covering, price down with open interest down = long unwinding. It is a convention, not a record of who traded."
    override val triggers = listOf(Regex("""(?i)\b(oi|open interest) ladder\b"""))
    override val visuals = listOf(
        Visual("ladder", "Change-in-OI ladder by strike", Family.DERIVATIVES,
            whenToUse = "See strike by strike where put and call contracts were added and where they were closed today",
            decision = "Which strikes traders moved to and which they left", arg = "NIFTY", keywords = listOf("oi change", "ladder", "strike", "added", "unwinding", "open interest")),
        Visual("quadrant", "Build-up map: price change vs OI change", Family.DERIVATIVES,
            whenToUse = "Sort today's busiest options into long build-up, short build-up, short covering and long unwinding",
            decision = "Whether the big changes look like fresh positions or exits", arg = "NIFTY", keywords = listOf("build-up", "short covering", "long unwinding", "writing", "premium")),
        Visual("block:table", "Largest OI changes with the usual reading", Family.DERIVATIVES,
            whenToUse = "Read the options whose open interest changed most today with their price move and the usual label",
            decision = "Which single option deserves a closer look", arg = "NIFTY"),
    )
    const val RUNGS = 19
    const val MAPPED = 12

    private class Move(val strike: Double, val call: Boolean, val leg: DerivMath.Leg, val premiumChange: Double?) {
        val label get() = "${strike(strike)} ${if (call) "CE" else "PE"}"
        val premiumPct get() = premiumChange?.let { ch -> (leg.ltp - ch).takeIf { it > 0 }?.let { ch / it * 100 } }
        val reading get() = when {
            premiumChange == null || premiumChange == 0.0 || leg.dOi == 0.0 -> ""
            leg.dOi > 0 -> if (premiumChange > 0) "Long build-up" else "Short build-up"
            else -> if (premiumChange > 0) "Short covering" else "Long unwinding"
        }
    }

    /** Today's change in each option's last price by strike — (call, put) — which the shared chain parser does not keep. */
    fun premiumChanges(json: String): Map<Double, Pair<Double?, Double?>> =
        J.obj(json)?.o("records")?.a("data").orEmpty().mapNotNull { r -> r.d("strikePrice")?.let { it to (r.o("CE")?.d("change") to r.o("PE")?.d("change")) } }.toMap()

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage) { it.take(1) }
        return b.error?.let(Card::error) ?: build(b.chains.first(), premiumChanges(b.raw.first()))
    }

    fun build(c: DerivChain, premium: Map<Double, Pair<Double?, Double?>>): String {
        val moves = c.near.flatMap { listOf(Move(it.strike, true, it.ce, premium[it.strike]?.first), Move(it.strike, false, it.pe, premium[it.strike]?.second)) }
            .filter { it.leg.dOi != 0.0 }.sortedByDescending { abs(it.leg.dOi) }
        if (moves.isEmpty()) return Card.error("NSE shows no change in ${c.symbol} open interest for ${date(c.expiry)} yet. The figures fill in once trading starts.")
        val rungs = c.near.sortedByDescending { maxOf(abs(it.ce.dOi), abs(it.pe.dOi)) }.take(RUNGS).filter { it.ce.dOi != 0.0 || it.pe.dOi != 0.0 }.sortedBy { it.strike }
        val callNet = c.near.sumOf { it.ce.dOi }; val putNet = c.near.sumOf { it.pe.dOi }
        val top = moves.first()
        val mapped = moves.filter { it.premiumPct != null }.take(MAPPED)
        fun premium(m: Move) = "₹" + N.num(m.leg.ltp) + (m.premiumPct?.let { " (${N.pct(it, 0)})" } ?: "")
        val s = c.symbol
        val card = Card("$s · change in OI by strike · ${c.expiryText}", "saffron")
            .headline("Calls ${signed(callNet)} · Puts ${signed(putNet)}", "Net contracts added or closed today within 6% of spot ${N.num(c.spot)} · biggest: ${top.label} ${signed(top.leg.dOi)}" + (top.reading.takeIf { it.isNotEmpty() }?.let { " ($it by the usual reading)" } ?: ""))
            .viz("ladder", 94 + rungs.size * 14, mapOf("left" to "Puts", "right" to "Calls", "unit" to "contracts", "mode" to "change", "spot" to c.spot, "yLabel" to "Strike", "xLabel" to "Change in open interest (contracts)",
                "rows" to rungs.map { mapOf("strike" to it.strike, "left" to it.pe.dOi, "right" to it.ce.dOi) }),
                "Rungs: the ${rungs.size} strikes whose open interest changed most today, in price order (not evenly spaced). Solid bar = contracts added, dashed outline = contracts closed — puts left, calls right. Tap a rung.")
        if (mapped.isNotEmpty()) card.viz("quadrant", 270, mapOf("xLabel" to "Option price change (%)", "yLabel" to "OI change (contracts)", "xUnit" to "%", "yUnit" to "K", "xMid" to 0, "yMid" to 0,
            "quads" to listOf("SHORT BUILD-UP", "LONG BUILD-UP", "LONG UNWINDING", "SHORT COVERING"),
            "points" to mapped.map { mapOf("label" to it.label, "x" to it.premiumPct, "y" to it.leg.dOi / 1000, "size" to it.leg.oi, "color" to (if (it.call) "blue" else "saffron"),
                "note" to "${it.reading} · OI ${signed(it.leg.dOi)} to ${contracts(it.leg.oi)} · ${premium(it)}") }),
            "The ${mapped.size} options with the biggest change in open interest. Across: today's change in the option's price. Up: its change in open interest. Blue = calls, saffron = puts; bubble = contracts open now. Tap a bubble.")
        return card
            .table("Largest changes · ${short(c.expiry)}", listOf("Option", "OI change", "Price", "Usual reading"), moves.take(8).map {
                Card.TableRow(listOf(it.label, signed(it.leg.dOi), premium(it), it.reading.ifEmpty { "—" }), tones = listOf(if (it.call) "blue" else "warn", "", it.premiumChange?.let(N::tone) ?: "", "")) })
            .note("$OI_CAVEAT The reading pairs price and open-interest direction by convention; it does not show who took the initiative. Change is against the previous close. NSE ${c.asOf}; not live.")
            .sources("NSE").pills("/oiwall $s", "/oishift $s", "/strikeheat $s", "/oichange $s", "/gex $s")
            .put("symbol", s).put("expiry", c.expiry.toString())
            .json("$s change in open interest by strike, ${c.expiryText}, within 6% of spot ${N.num(c.spot)}: calls net ${signed(callNet)} and puts net ${signed(putNet)} contracts. " +
                "Largest: " + moves.take(3).joinToString("; ") { "${it.label} ${signed(it.leg.dOi)}" + (it.reading.takeIf { r -> r.isNotEmpty() }?.let { r -> " ($r)" } ?: "") } + ". Source: NSE, ${c.asOf}.")
    }
}

/** /oishift [symbol] — where positions stood at the previous close against now: walls, centres of open interest, max pain, and which expiry took the contracts. */
object OptionsLabOiShiftFeature : Feature {
    override val id = "oishift"
    override val usage = "/oishift NIFTY"
    override val help = "Where open interest moved today: walls, OI centres and max pain before vs now, expiry by expiry"
    override val group = Group.DERIVATIVES
    override val method = "NSE option chain for the four nearest expiries. Yesterday's open interest at each strike is today's less NSE's change in open interest. Walls and OI-weighted average strikes use strikes within 6% of spot; max pain and the put-call ratio use every strike. Percent change per expiry is today's net change over the previous close's total."
    override val triggers = listOf(Regex("""(?i)\b(oi|open interest) shift(ed|s)?\b"""))
    override val visuals = listOf(
        Visual("netbars", "Shift in walls, OI centres and max pain today", Family.DERIVATIVES,
            whenToUse = "See whether today's trading pushed the call wall, put wall, OI centres or max pain up or down",
            decision = "Whether the options crowd repositioned higher or lower", arg = "NIFTY", keywords = listOf("shift", "wall moved", "max pain", "positioning", "before after")),
        Visual("divbars", "Change in open interest by expiry and side", Family.DERIVATIVES,
            whenToUse = "See which expiry gained or lost call and put contracts today, as a share of what was open",
            decision = "Whether positions are rolling to a later expiry", arg = "NIFTY", keywords = listOf("rollover", "expiry", "oi change", "calls", "puts")),
        Visual("block:table", "Open-interest shift by expiry", Family.DERIVATIVES,
            whenToUse = "Read call and put contracts added per expiry and how the put-call ratio moved",
            decision = "Which expiry's positioning changed the most", arg = "NIFTY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage) { it.take(4) }
        return b.error?.let(Card::error) ?: build(b.chains)
    }

    private fun centre(rows: List<DerivMath.Strike>, spot: Double, oi: (DerivMath.Strike) -> Double): Double? {
        val near = DerivMath.near(rows, spot); val total = near.sumOf(oi)
        return if (total > 0) near.sumOf { it.strike * oi(it) } / total else null
    }

    fun build(chains: List<DerivChain>): String {
        val c = chains.first()
        if (chains.all { ch -> ch.all.all { it.ce.dOi == 0.0 && it.pe.dOi == 0.0 } }) return Card.error("NSE shows no change in ${c.symbol} open interest yet today. The figures fill in once trading starts.")
        val was = OptionsLab.before(c.all)
        fun level(label: String, a: Double?, b: Double?) = if (a == null || b == null) null else
            mapOf("label" to "$label ${N.num(b, 0)}", "value" to b - a, "note" to "${N.num(a, 0)} at the previous close, ${N.num(b, 0)} now")
        val callWas = OptionsLab.wall(was, c.spot, true); val callNow = OptionsLab.wall(c.all, c.spot, true)
        val putWas = OptionsLab.wall(was, c.spot, false); val putNow = OptionsLab.wall(c.all, c.spot, false)
        val levels = listOfNotNull(
            level("Call wall", callWas?.strike, callNow?.strike),
            level("Calls avg", centre(was, c.spot) { it.ce.oi }, centre(c.all, c.spot) { it.ce.oi }),
            level("Max pain", DerivMath.maxPain(was), DerivMath.maxPain(c.all)),
            level("Puts avg", centre(was, c.spot) { it.pe.oi }, centre(c.all, c.spot) { it.pe.oi }),
            level("Put wall", putWas?.strike, putNow?.strike))
        if (levels.isEmpty()) return Card.error("The ${c.symbol} option chain for ${date(c.expiry)} has no open interest near spot yet. Try /expiries ${c.symbol}.")

        class Side(val chain: DerivChain, val call: Boolean) {
            val now = chain.all.sumOf { if (call) it.ce.oi else it.pe.oi }
            val change = chain.all.sumOf { if (call) it.ce.dOi else it.pe.dOi }
            val pct get() = (now - change).takeIf { it > 0 }?.let { change / it * 100 }
        }
        val sides = chains.flatMap { listOf(Side(it, true), Side(it, false)) }
        val pcrWas = DerivMath.pcrOi(was); val pcrNow = DerivMath.pcrOi(c.all)
        fun wallText(name: String, a: DerivMath.Strike?, b: DerivMath.Strike?) = if (a == null || b == null) null else if (a.strike == b.strike) "$name stays ${strike(b.strike)}" else "$name ${strike(a.strike)} → ${strike(b.strike)}"
        val walls = listOfNotNull(wallText("call wall", callWas, callNow), wallText("put wall", putWas, putNow)).joinToString(", ")
        val s = c.symbol; val callSide = sides[0]; val putSide = sides[1]
        return Card("$s · where OI moved today · ${c.expiryText}", "saffron")
            .headline("PCR ${ratio(pcrWas)} → ${ratio(pcrNow)}", "Put-call ratio by open interest, previous close → now · puts ${signed(putSide.change)}, calls ${signed(callSide.change)} contracts" + (if (walls.isNotEmpty()) " · $walls" else ""))
            .viz("netbars", 62 + levels.size * 28, mapOf("unit" to "", "horizontal" to true, "signed" to true, "color" to "saffron", "yLabel" to "Level now", "xLabel" to "Shift since previous close (points)", "items" to levels),
                "How far each level moved against the previous close's open interest; the number beside each name is the level now. Walls = biggest strike each side of spot; avg = OI-weighted average strike within 6% of spot. Tap a bar.")
            .viz("divbars", 44 + sides.count { it.pct != null } * 22, mapOf("unit" to "%", "digits" to 1, "xLabel" to "Change in open interest today (%)", "yLabel" to "Expiry · side", "legend" to listOf("Contracts added", "Contracts closed"),
                "items" to sides.mapNotNull { sd -> sd.pct?.let { mapOf("label" to "${short(sd.chain.expiry)} ${if (sd.call) "calls" else "puts"}", "value" to it, "note" to "${signed(sd.change)} contracts, now ${contracts(sd.now)}") } }),
                "Today's net change in open interest for each expiry's calls and puts, as a share of what was open at the previous close (all strikes). Tap a bar for contracts.")
            .table("Shift by expiry", listOf("Expiry", "Calls", "Puts", "PCR was → now"), chains.map { ch ->
                Card.TableRow(listOf(short(ch.expiry), signed(ch.all.sumOf { it.ce.dOi }), signed(ch.all.sumOf { it.pe.dOi }), "${ratio(DerivMath.pcrOi(OptionsLab.before(ch.all)))} → ${ratio(DerivMath.pcrOi(ch.all))}"), highlight = ch === c) })
            .note("$OI_CAVEAT A rising put-call ratio means puts were added faster than calls; it does not say whether they were bought or written. NSE ${c.asOf}; not live.")
            .sources("NSE").pills("/oiladder $s", "/oiwall $s", "/strikeheat $s", "/pcr $s", "/oispurts")
            .put("symbol", s).put("expiry", c.expiry.toString())
            .json("$s open-interest shift, ${c.expiryText}: put-call ratio ${ratio(pcrWas)} at the previous close, ${ratio(pcrNow)} now; puts ${signed(putSide.change)} and calls ${signed(callSide.change)} contracts today" +
                (if (walls.isNotEmpty()) "; $walls" else "") + ". Source: NSE, ${c.asOf}.")
    }
}

/** /strikeheat [symbol] — the whole board: open interest by strike band and expiry, and where it changed today. */
object OptionsLabStrikeHeatFeature : Feature {
    override val id = "strikeheat"
    override val usage = "/strikeheat NIFTY"
    override val help = "Strike × expiry heat board: where put and call open interest sits across expiries, and today's change"
    override val group = Group.DERIVATIVES
    override val method = "NSE option chains for up to six expiries (the nearest four, then the next two month-end contracts), strikes within 6% of spot. Strikes are gathered into equal bands so the board fits a phone: a row covers its label up to the next row. Shading is relative within each expiry, so thin far expiries still show their own peaks; shares are of contracts open across the expiries shown, all strikes."
    override val triggers = listOf(Regex("""(?i)\b(oi|open interest|strike) heat ?(map|board)\b"""))
    override val visuals = listOf(
        Visual("surface", "Strike × expiry open-interest board", Family.DERIVATIVES,
            whenToUse = "See at a glance where puts and calls are stacked across strikes for every near expiry, and where they changed today",
            decision = "Which strikes matter beyond this week's expiry", arg = "NIFTY", keywords = listOf("heatmap", "strike", "expiry", "board", "open interest", "surface")),
        Visual("block:table", "Open interest by expiry with heaviest bands", Family.DERIVATIVES,
            whenToUse = "Read how much open interest each expiry holds and its heaviest call and put strike bands",
            decision = "Which expiry carries the positions that matter", arg = "NIFTY"),
    )
    const val MAX_ROWS = 18

    override suspend fun run(arg: String, f: Fetch): String {
        val b = OptionsLab.load(arg, f, usage, OptionsLab::spread)
        return b.error?.let(Card::error) ?: build(b.chains, f.today)
    }

    private class Cell(var put: Double = 0.0, var call: Double = 0.0, var dPut: Double = 0.0, var dCall: Double = 0.0)

    fun build(chains: List<DerivChain>, today: LocalDate): String {
        val c = chains.first()
        val keys = c.near.map { it.strike }
        val gap = keys.zipWithNext { a, b -> b - a }.filter { it > 0 }.minOrNull()
        if (gap == null || c.near.none { it.ce.oi > 0 || it.pe.oi > 0 }) return Card.error("The ${c.symbol} option chain for ${date(c.expiry)} has no open interest near spot yet. Try /expiries ${c.symbol}.")
        val step = listOf(1, 2, 4, 5, 10, 20, 40, 50, 100).map { it * gap }.first { m -> (keys.last() - keys.first()) / m < MAX_ROWS || m == gap * 100 }
        fun band(k: Double) = floor(k / step) * step
        val boards = chains.map { ch -> HashMap<Double, Cell>().also { m -> ch.near.forEach { k -> m.getOrPut(band(k.strike)) { Cell() }.apply { put += k.pe.oi; call += k.ce.oi; dPut += k.pe.dOi; dCall += k.ce.dOi } } } }
        val bands = boards.flatMap { it.keys }.distinct().sortedDescending()
        fun span(b: Double) = if (step > gap) "${strike(b)}–${strike(b + step - gap)}" else strike(b)
        fun rows(pick: (Cell) -> List<Double>) = bands.map { b -> mapOf("label" to strike(b), "key" to b, "tip" to span(b), "values" to boards.map { it[b]?.let(pick) }) }
        val cols = chains.map { short(it.expiry) }; val notes = chains.map { "${DerivMath.days(today, it.expiry).coerceAtLeast(0)}d" }
        val shape = mapOf("cols" to cols, "colNotes" to notes, "split" to listOf("Puts", "Calls"), "norm" to "col", "unit" to "contracts", "yLabel" to "Strike", "xLabel" to "Expiry",
            "step" to step, "mark" to mapOf("value" to c.spot, "label" to "Spot ${N.num(c.spot)}"))
        val total = chains.sumOf { it.callOi + it.putOi }
        fun share(ch: DerivChain) = (ch.callOi + ch.putOi) / total * 100
        val heavy = boards.map { b -> b.maxByOrNull { it.value.call }?.key to b.maxByOrNull { it.value.put }?.key }
        val h = 78 + bands.size * 13
        val changed = boards.any { b -> b.values.any { it.dPut != 0.0 || it.dCall != 0.0 } }
        val s = c.symbol
        val card = Card("$s · strike × expiry board · ${chains.size} ${if (chains.size == 1) "expiry" else "expiries"}", "violet")
            .headline("${short(c.expiry)} holds ${apart(share(c), 0)}", "of the ${contracts(total)} contracts open across ${cols.joinToString(", ")} · heaviest near spot: calls ${heavy[0].first?.let(::span) ?: "—"}, puts ${heavy[0].second?.let(::span) ?: "—"}")
            .viz("surface", h, shape + mapOf("rows" to rows { listOf(it.put, it.call) }),
                "Rows: strike bands within 6% of spot ${N.num(c.spot)} (a row runs from its label up to the next). Columns: expiries. In each cell the left half is put open interest and the right half call open interest; darker = more, judged within that expiry. Tap a cell.")
        if (changed) card.viz("surface", h, shape + mapOf("mode" to "change", "rows" to rows { listOf(it.dPut, it.dCall) }),
            "The same board for today's change in open interest: green = contracts added, red = contracts closed, left half puts and right half calls; stronger colour = bigger change within that expiry. Tap a cell.")
        return card
            .table("By expiry", listOf("Expiry", "Open contracts", "Share", "Top call band", "Top put band"), chains.mapIndexed { i, ch ->
                Card.TableRow(listOf(short(ch.expiry), contracts(ch.callOi + ch.putOi), apart(share(ch), if (share(ch) < 10) 1 else 0), heavy[i].first?.let(::strike) ?: "—", heavy[i].second?.let(::strike) ?: "—"),
                    tones = listOf("", "", "", "blue", "warn"), highlight = i == 0) })
            .note("$OI_CAVEAT Far expiries hold few contracts, so their peaks carry less weight than the shading alone suggests — check the share column. NSE ${c.asOf}; not live.")
            .sources("NSE").pills("/oiwall $s", "/oishift $s", "/ivterm $s", "/pcr $s", "/expiries $s")
            .put("symbol", s).put("expiries", chains.size)
            .json("$s open interest by strike and expiry (${cols.joinToString(", ")}), strikes within 6% of spot ${N.num(c.spot)}: ${short(c.expiry)} holds ${apart(share(c), 0)} of ${contracts(total)} open contracts; " +
                "its heaviest call band is ${heavy[0].first?.let(::span) ?: "—"} and its heaviest put band ${heavy[0].second?.let(::span) ?: "—"}. Source: NSE, ${c.asOf}.")
    }
}

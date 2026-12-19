package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.DerivChain
import com.quantonedge.app.ai.term.DerivMath
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.N
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Options lab: views of NSE's option chain that the /optionchain family does not draw — walls and how they moved,
 * the whole strike × expiry board, volatility across strikes and expiries, the move options price in for every
 * expiry, a gamma model and what one lot is worth. Everything is read-only arithmetic on NSE's published chain;
 * the two model cards (/gex, /expmove) say so and state their formula.
 */
object OptionsLabPack : Pack {
    override val name = "Options lab"
    override val features: List<Feature> = listOf(
        OptionsLabOiWallFeature, OptionsLabOiLadderFeature, OptionsLabOiShiftFeature, OptionsLabStrikeHeatFeature,
        OptionsLabIvSmirkFeature, OptionsLabIvTermFeature, OptionsLabExpMoveFeature, OptionsLabGexFeature, OptionsLabLotValueFeature,
    )
}

/** What the lab's cards share: loading several expiries, at-the-money reads, Black-76 gamma, lot sizes and local price history. */
object OptionsLab {
    private val SHORT = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    fun short(d: LocalDate): String = SHORT.format(d)
    fun vol(v: Double, digits: Int = 1): String = String.format(Locale.US, "%.${digits}f", v) + "%"
    fun ratio(v: Double?): String = v?.let { String.format(Locale.US, "%.2f", it) } ?: "n/a"
    /** A distance as an unsigned percentage: 3.56 → "3.6%". */
    fun apart(pct: Double, digits: Int = 1): String = N.pct(abs(pct), digits).removePrefix("+")

    /** The chains [load] could read, nearest expiry first, each with the reply it came from — or why there are none. */
    class Board(val symbol: String, val chains: List<DerivChain>, val raw: List<String>, val error: String?)

    /** Expiries for a term view: the nearest four, then the next two month-end contracts (weeklies further out barely trade). */
    fun spread(dates: List<LocalDate>): List<LocalDate> =
        dates.take(4) + dates.drop(4).filter { d -> dates.none { it.year == d.year && it.month == d.month && it.isAfter(d) } }.take(2)

    /** Contract list, then one chain per expiry that [pick] chooses; expiries NSE answers with nothing are skipped. Never throws for "no data". */
    suspend fun load(arg: String, f: Fetch, usage: String, pick: (List<LocalDate>) -> List<LocalDate>): Board {
        val sym = DerivChain.symbol(arg, f) ?: return Board("", emptyList(), emptyList(), "Which index or stock? Try $usage.")
        val info = f.nse(DerivChain.infoPath(sym))
        if (info.isBlank()) return Board(sym, emptyList(), emptyList(), "Couldn't reach NSE for $sym option contracts. Try again in a moment.")
        val dates = DerivChain.expiries(info, f.today)
        if (dates.isEmpty()) return Board(sym, emptyList(), emptyList(), "NSE lists no option contracts for $sym. Options exist for NIFTY, BANKNIFTY, FINNIFTY and F&O stocks — try $usage.")
        val chains = mutableListOf<DerivChain>(); val raw = mutableListOf<String>(); var last = ""
        for (d in pick(dates)) { last = f.nse(DerivChain.chainPath(sym, d)); DerivChain.parse(sym, last)?.let { chains += it; raw += last } }
        return Board(sym, chains, raw, if (chains.isEmpty()) DerivChain.problem(sym, last) else null)
    }

    /**
     * One expiry read at the money. [forward] comes from put-call parity at the strike where the call and the put cost
     * most nearly the same (strike + call − put); [atm] is the traded strike nearest that forward with both IVs published.
     */
    class Tenor(val chain: DerivChain, val days: Int, val forward: Double, val atm: DerivMath.Strike) {
        val years get() = max(days.toDouble(), 0.5) / 365.0
        val iv get() = (atm.ce.iv + atm.pe.iv) / 2
        val straddle get() = atm.ce.ltp + atm.pe.ltp
        val low get() = atm.strike - straddle
        val high get() = atm.strike + straddle
        /** One standard deviation by expiry for a lognormal walk at the ATM IV: forward × e^(±σ√T). */
        val sigmaLow get() = forward * exp(-iv / 100 * sqrt(years))
        val sigmaHigh get() = forward * exp(iv / 100 * sqrt(years))
        val label get() = short(chain.expiry)
    }

    fun tenor(c: DerivChain, today: LocalDate): Tenor? {
        val live = c.near.filter { it.ce.ltp > 0 && it.pe.ltp > 0 && it.ce.vol > 0 && it.pe.vol > 0 }
        val pivot = live.minByOrNull { abs(it.ce.ltp - it.pe.ltp) } ?: return null
        val forward = pivot.strike + pivot.ce.ltp - pivot.pe.ltp
        val atm = live.filter { it.ce.iv > 0 && it.pe.iv > 0 }.minByOrNull { abs(it.strike - forward) } ?: return null
        return Tenor(c, DerivMath.days(today, c.expiry).coerceAtLeast(0), forward, atm)
    }

    /** Black-76 gamma of one option per unit of the underlying at [level]: φ(d1) ÷ (level × σ√T). [ivPct] is % a year. */
    fun gamma(level: Double, strike: Double, ivPct: Double, years: Double): Double {
        val s = ivPct / 100 * sqrt(years)
        if (s <= 0 || level <= 0 || strike <= 0) return 0.0
        val d1 = ln(level / strike) / s + s / 2
        return exp(-d1 * d1 / 2) / sqrt(2 * PI) / (level * s)
    }

    /** The strike at or above spot with the most call open interest ([call]) or at or below spot with the most put open interest, within 6% of spot. */
    fun wall(rows: List<DerivMath.Strike>, spot: Double, call: Boolean): DerivMath.Strike? =
        if (call) DerivMath.near(rows, spot).filter { it.strike >= spot && it.ce.oi > 0 }.maxByOrNull { it.ce.oi }
        else DerivMath.near(rows, spot).filter { it.strike <= spot && it.pe.oi > 0 }.maxByOrNull { it.pe.oi }

    /** The chain as it stood at the previous close: every open interest less today's change in it. */
    fun before(rows: List<DerivMath.Strike>): List<DerivMath.Strike> =
        rows.map { DerivMath.Strike(it.strike, it.ce.copy(oi = (it.ce.oi - it.ce.dOi).coerceAtLeast(0.0)), it.pe.copy(oi = (it.pe.oi - it.pe.dOi).coerceAtLeast(0.0))) }

    // ---- lot sizes: NSE's fo_mktlots.csv (underlying, symbol, one column per contract month) ----
    val LOTS_URL get() = "https://${Bhavcopy.HOST}/content/fo/fo_mktlots.csv"
    class Lot(val symbol: String, val name: String, val months: List<Pair<String, Int>>, val index: Boolean) {
        val now get() = months.first().second
        /** The first later contract month whose lot differs from the current one, if NSE has revised it. */
        val next get() = months.firstOrNull { it.second != now }
    }

    fun lots(csv: String): Map<String, Lot> {
        val out = LinkedHashMap<String, Lot>(); var months = emptyList<String>(); var headers = 0
        for (line in csv.lineSequence()) {
            val c = line.split(',').map { it.trim() }
            if (c.size < 3 || c[1].isEmpty()) continue
            if (c[1].equals("SYMBOL", ignoreCase = true)) { months = c.drop(2); headers++; continue }
            val sizes = c.drop(2).mapIndexedNotNull { i, v -> v.toIntOrNull()?.takeIf { it > 0 }?.let { months.getOrElse(i) { "" } to it } }
            if (sizes.isNotEmpty()) out[c[1].uppercase()] = Lot(c[1].uppercase(), c[0], sizes, index = headers < 2)
        }
        return out
    }

    // ---- the underlying's own history, from the phone's store ----
    private val INDEX_HISTORY = mapOf("NIFTY" to "Nifty 50", "BANKNIFTY" to "Nifty Bank", "FINNIFTY" to "Nifty Financial Services", "MIDCPNIFTY" to "Nifty Midcap Select")

    /** Daily closes of [symbol] from the phone's own store (dividend- and split-adjusted for stocks), oldest first; empty when it is not there. */
    suspend fun closes(symbol: String, f: Fetch): List<Double> {
        INDEX_HISTORY[symbol]?.let { n -> return f.indexHistory(listOf(n))[n].orEmpty().map { it.close } }
        val p = f.market(520) ?: return emptyList()
        val i = p.of(symbol) ?: return emptyList()
        return p.adj[i].filter { !it.isNaN() }.map { it.toDouble() }
    }

    /** Annualised volatility (%) of the last [n] daily log returns, or null with too little history. */
    fun realised(closes: List<Double>, n: Int = 20): Double? {
        if (closes.size <= n) return null
        val r = closes.takeLast(n + 1).zipWithNext { a, b -> ln(b / a) }
        val m = r.average()
        return sqrt(r.sumOf { (it - m) * (it - m) } / (r.size - 1)) * sqrt(252.0) * 100
    }

    /** The size (%) of the move over every [h]-session window in [closes]. */
    fun moves(closes: List<Double>, h: Int): List<Double> =
        if (h < 1 || closes.size <= h) emptyList() else (h until closes.size).map { abs(closes[it] / closes[it - h] - 1) * 100 }

    /** Sessions left to [to], counted as weekdays after [from] (exchange holidays are not known here); at least 1. */
    fun sessions(from: LocalDate, to: LocalDate): Int =
        generateSequence(from.plusDays(1)) { it.plusDays(1) }.takeWhile { !it.isAfter(to) }.count { it.dayOfWeek.value <= 5 }.coerceAtLeast(1)

    fun noChain(c: DerivChain, what: String): String = Card.error("NSE shows no $what for ${c.symbol} options expiring ${DerivChain.date(c.expiry)} right now. The chain fills in during market hours — try again then, or /expiries ${c.symbol}.")
}

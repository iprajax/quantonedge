package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.J.o
import com.quantonedge.app.ai.term.TechMath.r2
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * 30 single-stock valuation, quant-risk and technical models, each drawn from the stock's own quote-feed history:
 *  wacc, ddm, peband, eyield, kelly, var, sortino, ulcer, rs, squeeze, breakout, supertrend,
 *  fib, pivots, mtf, avwap, gapcheck, stockbeta, skew, hurst, zscore, atr, adx, stoch, cci, obv,
 *  mfi, roc, winrate, cagrbench.
 */
object BloombergQuantFeatures {

    private const val CASH_INDEX = "Nifty 1D Rate Index"
    private const val CASH_NOTE = "Cash rate = yearly return of NSE's Nifty 1D Rate Index (overnight money) over the same dates."
    private val MONTH = DateTimeFormatter.ofPattern("MMM yy", Locale.ENGLISH)

    private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)
    private fun f2(v: Double) = String.format(Locale.US, "%.2f", v)
    private fun sg2(v: Double) = String.format(Locale.US, "%+.2f", v).replace("-", "−")
    private fun iso(d: List<LocalDate>) = d.map { it.toString() }
    private fun r1(v: Double) = Math.round(v * 10) / 10.0

    /** What every command here gets: the stock, its bars cut to the command's window, the raw feed reply and any numbers typed after the symbol. */
    private class Ctx(val sym: TechFeed.Sym, val bars: TechFeed.Bars, val f: Fetch, val json: String, val nums: List<Double>) {
        val s get() = bars.s
        val label get() = sym.label
    }

    private fun months(range: String) = when (range) { "1mo" -> 1L; "6mo" -> 6L; "1y" -> 12L; "2y" -> 24L; "3y" -> 36L; "5y" -> 60L; else -> 12L }

    /** The bars of the last [months] months, as the feed returns for that range. */
    private fun trim(s: Series, months: Long): Series {
        val from = s.dates.last().minusMonths(months)
        val i = s.dates.indexOfFirst { it.isAfter(from) }
        if (i <= 0) return s
        return Series(s.symbol, s.name, s.dates.drop(i), s.open.drop(i), s.high.drop(i), s.low.drop(i), s.close.drop(i), s.volume.drop(i))
    }

    private class Aligned(val dates: List<LocalDate>, val a: List<Double>, val m: List<Double>)

    /** Daily returns of two series on the dates both traded. */
    private fun aligned(a: Series, b: Series): Aligned {
        val mB = b.dates.indices.associate { b.dates[it] to b.close[it] }
        val common = a.dates.indices.filter { a.dates[it] in mB }
        val d = mutableListOf<LocalDate>(); val rA = mutableListOf<Double>(); val rB = mutableListOf<Double>()
        for (k in 1 until common.size) {
            val i0 = common[k - 1]; val i1 = common[k]
            val pa0 = a.close[i0]; val pb0 = mB[a.dates[i0]]!!
            if (pa0 > 0 && pb0 > 0) { d += a.dates[i1]; rA += a.close[i1] / pa0 - 1.0; rB += mB[a.dates[i1]]!! / pb0 - 1.0 }
        }
        return Aligned(d, rA, rB)
    }

    /** Yearly return (%) of the overnight-money index between [from] and [to]; null when the phone has no history that far back. */
    private suspend fun cashRate(f: Fetch, from: LocalDate, to: LocalDate): Double? {
        val h = f.indexHistory(listOf(CASH_INDEX))[CASH_INDEX].orEmpty().filter { it.close > 0 }
        fun at(d: LocalDate) = h.minByOrNull { abs(ChronoUnit.DAYS.between(it.date, d)) }?.takeIf { abs(ChronoUnit.DAYS.between(it.date, d)) <= 10 }
        val a = at(from) ?: return null; val b = at(to) ?: return null
        val days = ChronoUnit.DAYS.between(a.date, b.date)
        if (days < 180) return null
        return ((b.close / a.close).pow(365.25 / days) - 1) * 100
    }

    private fun years(s: Series) = ChronoUnit.DAYS.between(s.dates.first(), s.dates.last()) / 365.25

    private fun trueRange(s: Series, i: Int) = maxOf(s.high[i] - s.low[i], abs(s.high[i] - s.close[i - 1]), abs(s.low[i] - s.close[i - 1]))

    /** Simple average of the last [n] true ranges ending at bar [end]. */
    private fun atrAt(s: Series, n: Int, end: Int = s.size - 1): Double {
        val from = (end - n + 1).coerceAtLeast(1)
        if (end < from) return 0.0
        return (from..end).sumOf { trueRange(s, it) } / (end - from + 1)
    }

    private fun level(label: String, v: Double, color: String, short: String = label, fit: Boolean = true) =
        mapOf("label" to label, "short" to short, "value" to r2(v), "color" to color, "fit" to fit)

    /** Wilder's ADX with +DI and −DI; null until there is enough history. */
    private fun adxSeries(s: Series, n: Int): Triple<List<Double?>, List<Double?>, List<Double?>> {
        val adx = MutableList<Double?>(s.size) { null }; val pdi = MutableList<Double?>(s.size) { null }; val mdi = MutableList<Double?>(s.size) { null }
        if (s.size < 2 * n + 1) return Triple(adx, pdi, mdi)
        var tr = 0.0; var p = 0.0; var m = 0.0; var a = 0.0; val seed = mutableListOf<Double>()
        for (i in 1 until s.size) {
            val up = s.high[i] - s.high[i - 1]; val dn = s.low[i - 1] - s.low[i]
            val pdm = if (up > dn && up > 0) up else 0.0; val mdm = if (dn > up && dn > 0) dn else 0.0
            if (i <= n) { tr += trueRange(s, i); p += pdm; m += mdm } else { tr = tr - tr / n + trueRange(s, i); p = p - p / n + pdm; m = m - m / n + mdm }
            if (i < n) continue
            val pd = if (tr > 0) 100 * p / tr else 0.0; val md = if (tr > 0) 100 * m / tr else 0.0
            pdi[i] = pd; mdi[i] = md
            val dx = if (pd + md > 0) 100 * abs(pd - md) / (pd + md) else 0.0
            when {
                i < 2 * n - 1 -> seed += dx
                i == 2 * n - 1 -> { seed += dx; a = seed.average(); adx[i] = a }
                else -> { a = (a * (n - 1) + dx) / n; adx[i] = a }
            }
        }
        return Triple(adx, pdi, mdi)
    }

    /** Supertrend([n], [mult]) with Wilder's ATR: the trailing line and whether the trend is up, per bar. */
    private fun supertrend(s: Series, n: Int, mult: Double): Pair<List<Double?>, List<Boolean?>> {
        val st = MutableList<Double?>(s.size) { null }; val up = MutableList<Boolean?>(s.size) { null }
        if (s.size <= n + 1) return st to up
        var atr = 0.0; var fu = 0.0; var fl = 0.0; var bull = true
        for (i in 1 until s.size) {
            if (i <= n) atr += trueRange(s, i) / n else atr = (atr * (n - 1) + trueRange(s, i)) / n
            if (i < n) continue
            val hl2 = (s.high[i] + s.low[i]) / 2; val bu = hl2 + mult * atr; val bl = hl2 - mult * atr
            if (i == n) { fu = bu; fl = bl; bull = s.close[i] >= hl2 } else {
                fu = if (bu < fu || s.close[i - 1] > fu) bu else fu
                fl = if (bl > fl || s.close[i - 1] < fl) bl else fl
                bull = if (bull) s.close[i] >= fl else s.close[i] > fu
            }
            st[i] = if (bull) fl else fu; up[i] = bull
        }
        return st to up
    }

    private fun percentile(x: List<Double>, p: Double): Double { val s = x.sorted(); return s[((s.size - 1) * p).toInt().coerceIn(0, s.size - 1)] }

    /** Histogram bins of [vals] in [lo, hi] with [n] bins; values outside are counted in the end bins. */
    private fun bins(vals: List<Double>, lo: Double, hi: Double, n: Int, tail: (Double, Double) -> Boolean): List<Map<String, Any>> {
        val bw = (hi - lo) / n
        val counts = IntArray(n); vals.forEach { counts[((it - lo) / bw).toInt().coerceIn(0, n - 1)]++ }
        return (0 until n).map { i -> val x0 = lo + i * bw; val x1 = x0 + bw; mapOf("x0" to r2(x0), "x1" to r2(x1), "count" to counts[i], "tail" to tail(x0, x1)) }
    }

    private fun stockVisual(renderer: String, name: String, family: Family, whenToUse: String, decision: String, vararg keywords: String) =
        Visual(renderer, name, family, whenToUse, decision, "INFY", keywords.toList())

    val ALL: List<Feature> = listOf(
        // 1. /wacc — CAPM beta and cost of equity
        stockFeature("wacc", "CAPM beta vs Nifty 50, how it drifted, and cost of equity at the rates you give", "3y",
            "Daily returns of the stock and the Nifty 50 (quote feed, 3 years) on common dates. Beta = covariance ÷ market variance; the line is beta over each trailing 252 sessions. " +
                "Cost of equity = risk-free rate + beta × equity premium, computed only from the two rates typed after the symbol (e.g. /wacc INFY 6.6 5.5); the overnight cash rate is NSE's Nifty 1D Rate Index.",
            listOf(stockVisual("oscillator", "Rolling 1-year beta vs Nifty 50", Family.VALUATION,
                "Before putting a beta into a cost of equity, see whether it has been stable", "Whether one beta number is reliable enough for valuation",
                "beta", "cost of equity", "capm", "wacc", "discount rate")), numbers = true) {
            val nifty = TechFeed.bars(f.chart(TechFeed.NIFTY.feed, "3y", "1d"))?.let { trim(it.s, 36) }
                ?: return@stockFeature Card.error("Could not load the Nifty 50 history to measure ${label}'s beta. Try again in a moment.")
            val al = aligned(s, nifty)
            if (al.a.size < 260) return@stockFeature Card.error("${label} and the Nifty 50 share only ${al.a.size} sessions — a beta and its 1-year drift need at least 260.")
            val beta = Quant.beta(al.a, al.m); val corr = Quant.correlation(al.a, al.m)
            val roll = (252..al.a.size).map { Quant.beta(al.a.subList(it - 252, it), al.m.subList(it - 252, it)) }
            val rollDates = al.dates.subList(251, al.dates.size)
            val now = roll.last(); val lo = roll.min(); val hi = roll.max()
            val cash = cashRate(f, s.dates.last().minusYears(1), s.dates.last())
            val ke = if (nums.size >= 2) nums[0] + beta * nums[1] else null
            val card = Card("${label} · CAPM beta & cost of equity", "blue")
                .headline("Beta ${f2(beta)} vs Nifty 50",
                    if (ke != null) "Cost of equity ${f1(ke)}% = ${f1(nums[0])}% + ${f2(beta)} × ${f1(nums[1])}% · 1-yr beta ${f2(now)}"
                    else "Each 1 pt of equity premium adds ${f2(beta)} pt to cost of equity · 1-yr beta ranged ${f2(lo)}–${f2(hi)}")
                .viz("oscillator", 220, mapOf("t" to iso(rollDates), "line" to r2(roll), "name" to "1-yr beta", "digits" to 2,
                    "thresholds" to listOf(mapOf("value" to 1.0, "label" to "Market = 1"), mapOf("value" to r2(beta), "label" to "3-yr ${f2(beta)}")),
                    "yLabel" to "Beta vs Nifty 50", "xLabel" to "Date"),
                    "Beta of ${label}'s daily returns against the Nifty 50 over each trailing year (252 sessions). Dashed: market beta 1 and the 3-year beta. Drag to read a date.")
                .stats(*listOfNotNull("3-yr beta" to f2(beta), "1-yr beta now" to f2(now), "1-yr beta range" to "${f2(lo)} – ${f2(hi)}", "Correlation (3 yr)" to f2(corr),
                    cash?.let { "Overnight cash, last 12 mo" to "${f2(it)}%" }, ke?.let { "Cost of equity (your rates)" to "${f1(it)}%" }).toTypedArray())
            if (ke == null) card.note("Type your risk-free rate and equity premium after the symbol to get the cost of equity, e.g. /wacc $label 6.6 5.5. WACC also needs the company's debt and its cost, which this card does not have.")
            card.sources(TechFeed.SOURCE, "NSE indices").pills("/stockbeta $label", "/dcf $label", "/eyield $label", "/rs $label")
                .json("$label's 3-year beta vs the Nifty 50 is ${f2(beta)} (correlation ${f2(corr)}); its 1-year beta is ${f2(now)} and ranged ${f2(lo)}–${f2(hi)} over the period." +
                    (ke?.let { " At the given ${f1(nums[0])}% risk-free rate and ${f1(nums[1])}% equity premium, CAPM cost of equity is ${f1(it)}%." } ?: ""))
        },

        // 2. /ddm — Dividend history and the Gordon-growth reading of today's price
        stockFeature("ddm", "Dividend history and the return today's price implies if dividends keep their pace (Gordon)", "5y",
            "Dividends per share from the quote feed's dividend events over 5 years, summed by calendar year. Growth = yearly compound growth between the first and last full calendar years. " +
                "Gordon model: implied return = trailing-12-month yield × (1 + growth) + growth. No discount rate is assumed.",
            listOf(stockVisual("yearbars", "Dividend per share by year", Family.ACTIONS,
                "Check whether a company's dividend has grown, held or been cut over five years", "Whether the dividend record supports a dividend-growth valuation",
                "dividend", "ddm", "gordon", "dividend growth", "payout"))) {
            val divs = J.obj(json)?.o("chart")?.getAsJsonArray("result")?.firstOrNull()?.asJsonObject?.o("events")?.o("dividends")?.entrySet()?.mapNotNull { (_, v) ->
                val o = v.asJsonObject
                val d = o.get("date")?.asLong ?: return@mapNotNull null; val amt = o.get("amount")?.asDouble ?: return@mapNotNull null
                java.time.Instant.ofEpochSecond(d).atZone(java.time.ZoneId.of("Asia/Kolkata")).toLocalDate() to amt
            }.orEmpty().filter { !it.first.isBefore(s.dates.first()) }.sortedBy { it.first }
            val last = s.dates.last()
            val ttm = divs.filter { it.first.isAfter(last.minusYears(1)) }.sumOf { it.second }
            if (ttm <= 0.0) return@stockFeature Card.error("${label} paid no dividend in the last 12 months on the quote feed — a dividend model needs a regular payer. Try /dcf $label.")
            val byYear = divs.groupBy { it.first.year }.mapValues { e -> e.value.sumOf { it.second } }.toSortedMap()
            val full = byYear.filterKeys { (it > s.dates.first().year || s.dates.first().dayOfYear <= 7) && it < last.year }.toSortedMap()
            val g = if (full.size >= 2 && full.values.first() > 0) ((full.values.last() / full.values.first()).pow(1.0 / (full.lastKey() - full.firstKey())) - 1) * 100 else null
            val dy = ttm / s.last * 100
            val implied = g?.let { dy * (1 + it / 100) + it }
            val items = byYear.map { (y, v) -> mapOf("label" to if (y == last.year) "$y YTD" else "$y", "value" to r2(v)) }
            Card("${label} · Dividend discount model", "green")
                .headline("Yield ${f2(dy)}% · ₹${N.num(ttm)} in 12 months",
                    if (implied != null) "Dividend grew ${N.pct(g!!)}/yr ${full.firstKey()}–${full.lastKey()} · at that pace today's price implies ${f1(implied)}%/yr" else "Not enough full years of dividends to measure growth")
                .viz("yearbars", 210, mapOf("unit" to "", "yLabel" to "Dividend (₹ per share)", "xLabel" to "Year", "items" to items),
                    "Dividends per share paid in each calendar year (₹), from the feed's dividend events. The latest year runs to ${TechFeed.day(last)}.")
                .stats(*listOfNotNull("Dividends, last 12 mo" to "₹${N.num(ttm)}", "Dividend yield" to "${f2(dy)}%", "Price" to "₹${N.num(s.last)}",
                    g?.let { "Dividend growth ${full.firstKey()}–${full.lastKey()}" to "${N.pct(it)}/yr" }, implied?.let { "Implied return (Gordon)" to "${f1(it)}%/yr" },
                    "Payments in 5 yrs" to "${divs.size}").toTypedArray())
                .note("Gordon model: price = next dividend ÷ (return − growth), so return = yield × (1 + growth) + growth. It assumes the past growth rate continues forever — a strong assumption; specials and cuts change it.")
                .sources(TechFeed.SOURCE).pills("/divladder", "/dcf $label", "/peband $label", "/eyield $label")
                .json("$label paid ₹${N.num(ttm)} per share in dividends over the last 12 months, a ${f2(dy)}% yield on ₹${N.num(s.last)}." +
                    (implied?.let { " Dividends grew ${N.pct(g!!)}/yr from ${full.firstKey()} to ${full.lastKey()}; if that pace continued, today's price implies a ${f1(it)}% yearly return (Gordon model)." } ?: ""))
        },

        // 3. /peband — P/E against the sector's and the Nifty 50's own 3-year P/E history
        stockFeature("peband", "Stock P/E against its sector index and Nifty 50 P/E history, and the prices those multiples imply", "1y",
            "Stock P/E and its sector index from NSE's quote. Sector and Nifty 50 P/E history (3 years, daily) from NSE's index files on the phone. Implied EPS = price ÷ P/E; " +
                "price at a multiple = implied EPS × that multiple (low, median, high of each index's 3-year P/E).",
            listOf(stockVisual("overlay", "Sector & Nifty 50 P/E band, 3 years", Family.VALUATION,
                "Compare a stock's P/E with where its sector and the market have traded for three years", "Whether the stock is priced richer or cheaper than its sector's usual range",
                "pe band", "valuation", "p/e", "multiple", "sector pe"),
                stockVisual("football", "Price at sector & market P/E ranges", Family.VALUATION,
                    "See what price the stock's earnings would fetch at its sector's or the market's past multiples", "How far price sits from multiple-based value ranges",
                    "fair value", "pe range", "football field", "valuation"))) {
            val q = runCatching { StockFeeds.quote(f.nse(StockFeeds.quotePath(label, "EQ"))) }.getOrNull()
            val pe = q?.symbolPe ?: return@stockFeature Card.error("NSE did not report a P/E for ${label} right now (loss-making, or the quote was unavailable).")
            val eps = s.last / pe
            val all = f.indexHistory()
            val secKey = all.keys.firstOrNull { it.equals(q.sectorIndex.trim(), true) }?.takeIf { it != "Nifty 50" }
            fun hist(k: String?) = k?.let { all[it] }.orEmpty().filter { (it.pe ?: 0.0) > 0 }.let { h -> if (h.isEmpty()) h else h.filter { it.date.isAfter(h.last().date.minusYears(3)) } }
            val sec = hist(secKey); val nifty = hist("Nifty 50")
            val main = sec.ifEmpty { nifty }; val mainName = if (sec.isNotEmpty()) secKey!! else "Nifty 50"
            val card = Card("${label} · P/E band", "blue")
            if (main.size < 20) {
                return@stockFeature card.headline("${f1(pe)}× P/E", "Implied EPS ₹${N.num(eps)} · earnings yield ${f2(100 / pe)}%")
                    .stats("Stock P/E" to "${f1(pe)}×", "NSE sector P/E" to (q.sectorPe?.let { "${f1(it)}×" } ?: "—"), "Implied EPS" to "₹${N.num(eps)}")
                    .note("Index P/E history is not on this phone yet — download market data for the 3-year band.")
                    .sources("NSE").pills("/data 1y", "/eyield $label", "/dcf $label")
                    .json("$label trades at ${f1(pe)}× trailing earnings (implied EPS ₹${N.num(eps)}).")
            }
            fun stats(h: List<Sectors.IndexDay>) = h.map { it.pe!! }.let { Triple(it.min(), TechMath.median(it), it.max()) }
            val (mLo, mMed, mHi) = stats(main); val mNow = main.last().pe!!
            val niftyPe = nifty.associate { it.date to it.pe!! }
            val prem = (pe / mNow - 1) * 100
            val rows = listOfNotNull(
                mapOf("label" to "$mainName P/E", "low" to r2(eps * mLo), "mid" to r2(eps * mMed), "high" to r2(eps * mHi), "color" to "blue",
                    "note" to "${f1(mLo)}× – ${f1(mHi)}× (median ${f1(mMed)}×)"),
                if (sec.isNotEmpty() && nifty.isNotEmpty()) stats(nifty).let { (lo, med, hi) ->
                    mapOf("label" to "Nifty 50 P/E", "low" to r2(eps * lo), "mid" to r2(eps * med), "high" to r2(eps * hi), "color" to "violet", "note" to "${f1(lo)}× – ${f1(hi)}× (median ${f1(med)}×)") } else null,
            )
            card.headline("${f1(pe)}× P/E vs $mainName ${f1(mNow)}×", "${if (prem >= 0) "${f1(prem)}% above" else "${f1(-prem)}% below"} the index · its 3-yr range ${f1(mLo)}–${f1(mHi)}×", "")
                .viz("overlay", 250, mapOf("t" to iso(main.map { it.date }), "price" to main.map { r2(it.pe!!) }, "name" to "$mainName P/E", "unit" to "",
                    "lines" to if (sec.isNotEmpty() && nifty.isNotEmpty()) listOf(mapOf("name" to "Nifty 50 P/E", "color" to "violet", "v" to main.map { niftyPe[it.date]?.let(::r2) })) else emptyList(),
                    "levels" to listOf(level("$label P/E now", pe, "saffron", label), level("3-yr median", mMed, "muted", "Med")),
                    "yLabel" to "P/E (×)", "xLabel" to "Date"),
                    "Daily trailing P/E of $mainName${if (sec.isNotEmpty() && nifty.isNotEmpty()) " and the Nifty 50" else ""} over 3 years (NSE). Dashed: $label's P/E now and the index's 3-year median.")
                .viz("football", 170, mapOf("unit" to "₹", "current" to r2(s.last), "currentLabel" to "Price ₹${N.num(s.last)}", "rows" to rows),
                    "Price of $label's trailing earnings (₹${N.num(eps)} a share) at each index's lowest, median and highest P/E of the last 3 years.")
                .stats("Stock P/E" to "${f1(pe)}×", "$mainName P/E now" to "${f1(mNow)}×", "NSE sector P/E" to (q.sectorPe?.let { "${f1(it)}×" } ?: "—"),
                    "Implied EPS" to "₹${N.num(eps)}", "Earnings yield" to "${f2(100 / pe)}%")
                .sources("NSE", TechFeed.SOURCE).pills("/eyield $label", "/dcf $label", "/fscore $label", "/ddm $label")
                .json("$label trades at ${f1(pe)}× trailing earnings vs $mainName at ${f1(mNow)}× (${if (prem >= 0) "${f1(prem)}% above" else "${f1(-prem)}% below"}); the index's 3-year P/E ranged ${f1(mLo)}–${f1(mHi)}× with median ${f1(mMed)}×, " +
                    "which on implied EPS ₹${N.num(eps)} is ₹${N.num(eps * mLo)}–₹${N.num(eps * mHi)}.")
        },

        // 4. /eyield — earnings yield against the market's, the sector's and cash
        stockFeature("eyield", "Earnings yield vs Nifty 50, its sector index and the overnight cash rate, with 3-year history", "1y",
            "Earnings yield = 100 ÷ P/E. Stock P/E from NSE's quote; Nifty 50 and sector index P/E history from NSE's index files on the phone; " +
                "cash = last 12 months' return of NSE's Nifty 1D Rate Index (overnight money).",
            listOf(stockVisual("overlay", "Earnings yield vs market & cash", Family.VALUATION,
                "Compare what a stock earns per rupee of price with the market's earnings yield and the cash rate", "Whether the stock's earnings yield is high or low against the market and cash",
                "earnings yield", "equity risk premium", "fed model", "bond yield"))) {
            val q = runCatching { StockFeeds.quote(f.nse(StockFeeds.quotePath(label, "EQ"))) }.getOrNull()
            val pe = q?.symbolPe ?: return@stockFeature Card.error("NSE did not report a P/E for ${label} right now, so there is no earnings yield to compare.")
            val ey = 100 / pe
            val all = f.indexHistory()
            val secKey = all.keys.firstOrNull { it.equals(q.sectorIndex.trim(), true) }?.takeIf { it != "Nifty 50" }
            fun hist(k: String?) = k?.let { all[it] }.orEmpty().filter { (it.pe ?: 0.0) > 0 }.let { h -> if (h.isEmpty()) h else h.filter { it.date.isAfter(h.last().date.minusYears(3)) } }
            val nifty = hist("Nifty 50"); val sec = hist(secKey)
            val cash = cashRate(f, (nifty.lastOrNull()?.date ?: s.dates.last()).minusYears(1), nifty.lastOrNull()?.date ?: s.dates.last())
            val nEy = nifty.lastOrNull()?.let { 100 / it.pe!! }; val sEy = sec.lastOrNull()?.let { 100 / it.pe!! }
            val secEy = sec.associate { it.date to 100 / it.pe!! }
            val card = Card("${label} · Earnings yield", "blue")
                .headline("${f2(ey)}% earnings yield (${f1(pe)}× P/E)", listOfNotNull(nEy?.let { "Nifty 50 ${f2(it)}%" }, sEy?.let { "$secKey ${f2(it)}%" }, cash?.let { "cash ${f2(it)}%" }).joinToString(" · "),
                    if (nEy != null) N.tone(ey - nEy) else "")
            if (nifty.size >= 20) card.viz("overlay", 240, mapOf("t" to iso(nifty.map { it.date }), "price" to nifty.map { r2(100 / it.pe!!) }, "name" to "Nifty 50 EY", "unit" to "",
                "lines" to if (sec.isNotEmpty()) listOf(mapOf("name" to "$secKey EY", "color" to "blue", "v" to nifty.map { secEy[it.date]?.let(::r2) })) else emptyList(),
                "levels" to listOfNotNull(level("$label now", ey, "saffron", label), cash?.let { level("Cash (12 mo)", it, "green", "Cash") }),
                "yLabel" to "Earnings yield (%)", "xLabel" to "Date"),
                "Earnings yield (100 ÷ P/E, %) of the Nifty 50${if (sec.isNotEmpty()) " and $secKey" else ""} each day for 3 years. Dashed: $label's yield now${if (cash != null) " and the overnight cash rate earned over the last 12 months" else ""}.")
            else card.note("Index P/E history is not on this phone yet — download market data to compare with the market.")
            card.stats(*listOfNotNull("$label earnings yield" to "${f2(ey)}%", nEy?.let { "Nifty 50 earnings yield" to "${f2(it)}%" }, sEy?.let { "$secKey earnings yield" to "${f2(it)}%" },
                cash?.let { "Overnight cash, 12 mo" to "${f2(it)}%" }, cash?.let { "Yield minus cash" to "${sg2(ey - it)} pt" }, "P/E" to "${f1(pe)}×").toTypedArray())
                .sources("NSE", "NSE indices").pills("/peband $label", "/dcf $label", "/wacc $label", "/ddm $label")
                .json("$label's earnings yield is ${f2(ey)}% (${f1(pe)}× P/E)" + (nEy?.let { " vs the Nifty 50's ${f2(it)}%" } ?: "") + (sEy?.let { " and $secKey's ${f2(it)}%" } ?: "") +
                    (cash?.let { "; overnight cash earned ${f2(it)}% over the last 12 months." } ?: "."))
        },

        // 5. /kelly — Kelly fraction from daily win/loss, and an ATR stop-based size
        stockFeature("kelly", "Kelly fraction from a year of daily wins and losses, its growth curve, and ATR-stop sizing", "1y",
            "One year of daily closes (quote feed). p = share of up days, b = average up day ÷ average down day; Kelly f* = p − (1 − p) ÷ b. " +
                "The curve is expected log growth per day, p·ln(1 + f·b) + (1 − p)·ln(1 − f), for each fraction f. ATR = simple 14-day average true range.",
            listOf(stockVisual("curve", "Kelly growth curve by fraction risked", Family.QUANT_RISK,
                "Learn how much of capital a past win/loss record would justify risking, and how over-betting hurts", "How large a position the stock's own record supports",
                "kelly", "position size", "sizing", "risk per trade"))) {
            val rets = s.returns(); val wins = rets.filter { it > 0 }; val losses = rets.filter { it < 0 }
            if (wins.isEmpty() || losses.isEmpty() || s.size < 60) return@stockFeature Card.error("${label} needs a year of up and down days to size a position — the feed returned ${s.size} sessions.")
            val p = wins.size.toDouble() / rets.size; val avgW = wins.average(); val avgL = -losses.average(); val payoff = avgW / avgL
            val kelly = p - (1 - p) / payoff
            fun growth(fr: Double) = (p * ln(1 + fr * payoff) + (1 - p) * ln(1 - fr)) * 100
            val top = if (kelly > 0) min(0.95, max(0.1, kelly * 2.2)) else 0.2
            val pts = (0..40).map { val fr = top * it / 40; listOf(r2(fr * 100), Math.round(growth(fr) * 10000) / 10000.0) }
            val atr = atrAt(s, 14); val stop = 2 * atr; val sizePct = 1.0 / (stop / s.last)
            val capital = f.holdings.sumOf { it.current }
            Card("${label} · Kelly & position sizing", "blue")
                .headline(if (kelly > 0) "Kelly ${f1(kelly * 100)}% · half-Kelly ${f1(kelly * 50)}%" else "No edge: Kelly ${f1(kelly * 100)}%",
                    "Up on ${f1(p * 100)}% of days · avg up ${f2(avgW * 100)}% vs down ${f2(avgL * 100)}% (${f2(payoff)}×)", if (kelly > 0) "" else "warn")
                .viz("curve", 220, mapOf("xLabel" to "Capital risked per bet (%)", "yLabel" to "Log growth per bet (%)", "yFmt" to "num", "zero" to true,
                    "series" to listOf(mapOf("name" to "Expected growth", "color" to "blue", "points" to pts)),
                    "markers" to if (kelly > 0) listOf(mapOf("x" to r2(kelly * 100), "label" to "Kelly", "color" to "green"), mapOf("x" to r2(kelly * 50), "label" to "Half", "color" to "saffron")) else emptyList()),
                    "Expected log growth per daily bet (%, y) for each share of capital risked (x), from ${label}'s last ${rets.size} sessions. The peak is the Kelly fraction; past it, more risk means less growth.")
                .stats(*listOfNotNull("Win rate (days)" to "${f1(p * 100)}%", "Payoff (avg up ÷ down)" to "${f2(payoff)}×", "Kelly fraction" to "${f1(kelly * 100)}%",
                    "14-day ATR" to "₹${N.num(atr)} (${f2(atr / s.last * 100)}%)", "Size for 1% risk, 2×ATR stop" to "${f1(sizePct)}% of capital",
                    if (capital > 0) "On your portfolio" to "${(capital * 0.01 / stop).toInt()} shares" else null).toTypedArray())
                .note("Sizing arithmetic from past prices only, not a recommendation. Kelly assumes the past win rate and payoff hold; most practitioners treat full Kelly as an upper bound.")
                .sources(TechFeed.SOURCE).pills("/atr $label", "/var $label", "/winrate $label", "/supertrend $label")
                .json("$label rose on ${f1(p * 100)}% of the last ${rets.size} sessions with a ${f2(payoff)}× average up/down payoff, giving a Kelly fraction of ${f1(kelly * 100)}%. " +
                    "14-day ATR is ₹${N.num(atr)}; risking 1% of capital with a 2×ATR stop allows a position of ${f1(sizePct)}% of capital.")
        },

        // 6. /var — Historical VaR and expected shortfall
        stockFeature("var", "95% & 99% Historical Value-at-Risk and Conditional Tail Loss (CVaR)", "2y",
            "Two years of daily returns (quote feed), sorted. VaR 95%/99% = the 5th/1st percentile day; CVaR = the average of the worst 5% of days; 10-day VaR scales the 1-day figure by √10.",
            listOf(stockVisual("histogram", "Daily return distribution with VaR tail", Family.QUANT_RISK,
                "See how often and how badly a stock has fallen in a single day over two years", "How big a one-day loss to plan for",
                "var", "value at risk", "tail risk", "cvar", "expected shortfall"),
                stockVisual("block:table", "VaR thresholds on a ₹1 lakh position", Family.QUANT_RISK,
                    "Turn the stock's past tail days into rupee losses on a ₹1 lakh position", "How much a bad day or fortnight could cost"),
                stockVisual("block:verdict", "Tail-risk budget verdict", Family.QUANT_RISK,
                    "Read in one line how often the stock has lost more than its VaR", "Whether the tail risk fits your loss budget"))) {
            val rets = s.returns().sorted()
            if (rets.size < 40) return@stockFeature Card.error("Need at least 40 sessions to calculate VaR for ${label}.")
            val i95 = (rets.size * 0.05).toInt().coerceAtLeast(1)
            val i99 = (rets.size * 0.01).toInt().coerceAtLeast(1)
            val var95 = rets[i95] * 100.0; val var99 = rets[i99] * 100.0
            val cvar95 = rets.take(i95).average() * 100.0
            val var10d = var95 * sqrt(10.0)
            val pcts = rets.map { it * 100.0 }
            val edge = max(abs(pcts.first()), abs(pcts.last())).let { if (it <= 5) 5.0 else if (it <= 10) 10.0 else 20.0 }
            Card("${label} · Value at Risk (VaR & CVaR)", "red")
                .headline("1-day 95% VaR ${N.pct(var95)}", "99% tail day ${N.pct(var99)} · average worst-5% day (CVaR) ${N.pct(cvar95)}", "down")
                .verdict(title = "Tail-risk budget (${label})", badge = "VaR ${N.pct(var95)}", tone = if (var95 < -3.0) "down" else "warn",
                    summary = "In 1 of 20 sessions over two years, ${label} lost at least ${N.pct(var95)}; its worst 5% of days averaged ${N.pct(cvar95)}.")
                .viz("histogram", 210, mapOf("xLabel" to "Daily return (%)", "yLabel" to "Sessions", "xUnit" to "%",
                    "bins" to bins(pcts, -edge, edge, 20) { _, x1 -> x1 <= var95 },
                    "markers" to listOf(mapOf("x" to r1(var95), "label" to "VaR 95%", "color" to "red"), mapOf("x" to r1(cvar95), "label" to "CVaR", "color" to "saffron"))),
                    "Daily returns over ${rets.size} sessions (x, %) and how many sessions fell in each bin (y). Red: the worst 5% of days. Days beyond the axis ends are counted in the end bars.")
                .table("Historical risk thresholds", listOf("Risk metric", "Move", "On ₹1L position"), listOf(
                    Card.TableRow(listOf("95% 1-day VaR", N.pct(var95), "₹${N.num(abs(var95) * 1000)}"), listOf("", "warn", "")),
                    Card.TableRow(listOf("99% 1-day VaR", N.pct(var99), "₹${N.num(abs(var99) * 1000)}"), listOf("", "down", "")),
                    Card.TableRow(listOf("Expected shortfall (CVaR)", N.pct(cvar95), "₹${N.num(abs(cvar95) * 1000)}"), listOf("", "down", ""), highlight = true),
                    Card.TableRow(listOf("10-day 95% VaR (√10)", N.pct(var10d), "₹${N.num(abs(var10d) * 1000)}"), listOf("", "down", "")),
                ))
                .sources(TechFeed.SOURCE).pills("/skew $label", "/drawdown $label", "/cmvolt $label", "/kelly $label")
                .json("$label's 2-year historical 1-day 95% VaR is ${N.pct(var95)} (99% VaR ${N.pct(var99)}, expected shortfall ${N.pct(cvar95)}) over ${rets.size} sessions.")
        },

        // 7. /sortino — Sortino, Sharpe and Calmar, with each year's return against its downside volatility
        stockFeature("sortino", "Sortino, Calmar & Sharpe ratios over 3 years, and each year's return vs its downside risk", "3y",
            "Three years of daily closes (quote feed). CAGR over the actual dates; volatility = annualised standard deviation of daily returns; downside volatility uses only negative days. " +
                "Excess return is over the overnight cash rate earned on the same dates (NSE Nifty 1D Rate Index), or over 0% when the phone does not have it.",
            listOf(stockVisual("groupbars", "Return vs downside volatility by year", Family.QUANT_RISK,
                "Check whether a stock's yearly returns have paid for the falls it put holders through", "Whether the return has been worth the downside risk",
                "sortino", "sharpe", "calmar", "risk adjusted return", "downside risk"))) {
            val rets = s.returns(); if (rets.size < 120) return@stockFeature Card.error("Need at least 6 months of sessions for ${label}'s risk ratios.")
            val yrs = years(s); val cagr = Quant.cagr(s.close.first(), s.last, yrs)
            val cash = cashRate(f, s.dates.first(), s.dates.last()); val rf = cash ?: 0.0
            fun downVol(r: List<Double>) = sqrt(r.sumOf { min(it, 0.0).pow(2) } / r.size) * sqrt(252.0) * 100.0
            val vol = Quant.volatility(rets); val dv = downVol(rets)
            val sharpe = (cagr - rf) / vol; val sortino = (cagr - rf) / dv
            val dd = TechMath.worstDrawdown(s.close)?.depth
            val calmar = dd?.let { cagr / abs(it) }
            val byYear = s.dates.indices.groupBy { s.dates[it].year }.filterValues { it.size >= 60 }
            val items = byYear.map { (y, idx) ->
                val start = if (idx.first() > 0) s.close[idx.first() - 1] else s.close[idx.first()]
                val yr = idx.drop(1).map { s.close[it] / s.close[it - 1] - 1 }
                mapOf("label" to if (y == s.dates.last().year) "$y YTD" else "$y", "values" to listOf(r1((s.close[idx.last()] / start - 1) * 100), r1(downVol(yr))))
            }
            val hurdle = cash?.let { "cash ${f1(it)}%" } ?: "0%"
            Card("${label} · Sortino & Calmar", if (sortino >= 1.0) "green" else "blue")
                .headline("Sortino ${f2(sortino)} · Sharpe ${f2(sharpe)}", "${f1(yrs)}-yr CAGR ${N.pct(cagr)}/yr over $hurdle · downside vol ${f1(dv)}%", N.tone(cagr - rf))
                .viz("groupbars", 220, mapOf("unit" to "%", "series" to listOf("Return", "Downside vol"), "items" to items),
                    "Each calendar year: price return (%) beside its annualised downside volatility (%) — the volatility of the falling days only.")
                .stats(*listOfNotNull("Sortino ratio" to f2(sortino), "Sharpe ratio" to f2(sharpe), calmar?.let { "Calmar ratio" to f2(it) }, "CAGR" to "${N.pct(cagr)}/yr",
                    "Volatility" to "${f1(vol)}%", "Downside volatility" to "${f1(dv)}%", "Hurdle (cash)" to (cash?.let { "${f2(it)}%/yr" } ?: "0% (cash index not on phone)"),
                    dd?.let { "Worst drawdown" to N.pct(it) }).toTypedArray())
                .note(CASH_NOTE)
                .sources(TechFeed.SOURCE, "NSE indices").pills("/ulcer $label", "/var $label", "/drawdown $label", "/cagrbench $label")
                .json("Over ${f1(yrs)} years $label compounded at ${N.pct(cagr)}/yr; over a $hurdle hurdle its Sortino ratio is ${f2(sortino)} and Sharpe ${f2(sharpe)}" +
                    (calmar?.let { ", Calmar ${f2(it)}" } ?: "") + " (downside volatility ${f1(dv)}%).")
        },

        // 8. /ulcer — Ulcer Index and the underwater curve
        stockFeature("ulcer", "Ulcer Index of drawdown depth and length over 3 years, with the underwater curve", "3y",
            "Three years of daily closes (quote feed). Drawdown = % below the running peak; Ulcer Index = root-mean-square drawdown. " +
                "Ulcer Performance Index = (CAGR − overnight cash rate on the same dates, NSE Nifty 1D Rate Index) ÷ Ulcer Index.",
            listOf(stockVisual("underwater", "Drawdown from peak, 3 years", Family.QUANT_RISK,
                "See how deep and how long a stock's falls from its high have been", "Whether you could sit through this stock's drawdowns",
                "ulcer", "drawdown", "underwater", "pain", "recovery"))) {
            val dd = Quant.drawdown(s.close)
            val ui = sqrt(dd.sumOf { it * it } / dd.size)
            val yrs = years(s); val cagr = Quant.cagr(s.close.first(), s.last, yrs)
            val cash = cashRate(f, s.dates.first(), s.dates.last())
            val upi = if (ui > 0) (cagr - (cash ?: 0.0)) / ui else null
            val ep = TechMath.worstDrawdown(s.close)
            val under = dd.count { it < -1.0 } * 100 / dd.size
            val grade = when { ui < 6.0 -> "Shallow, short drawdowns"; ui < 14.0 -> "Typical equity drawdowns"; else -> "Deep or prolonged drawdowns" }
            Card("${label} · Ulcer Index", if (ui < 10.0) "green" else "saffron")
                .headline("Ulcer ${f1(ui)} · now ${N.pct(dd.last())} from peak", "$grade · below peak by >1% on $under% of days", if (dd.last() < -10) "down" else "")
                .viz("underwater", 220, mapOf("t" to iso(s.dates), "dd" to dd.map(::r2),
                    "marks" to (ep?.let { mapOf("peak" to s.dates[it.peak].toString(), "trough" to s.dates[it.trough].toString(), "recovered" to it.recovered?.let { r -> s.dates[r].toString() }) } ?: emptyMap<String, String>()),
                    "yLabel" to "Below running peak (%)", "xLabel" to "Date"),
                    "How far ${label}'s close sat below its highest close so far (%), every day for ${f1(yrs)} years. Shaded: the deepest fall, from its peak to its recovery.")
                .stats(*listOfNotNull("Ulcer Index" to f1(ui), upi?.let { "Ulcer performance" to f2(it) }, "CAGR" to "${N.pct(cagr)}/yr",
                    ep?.let { "Deepest fall" to "${N.pct(it.depth)} (${TechFeed.day(s.dates[it.trough])})" }, "Days >1% below peak" to "$under%",
                    "Hurdle (cash)" to (cash?.let { "${f2(it)}%/yr" } ?: "0% (cash index not on phone)")).toTypedArray())
                .sources(TechFeed.SOURCE, "NSE indices").pills("/drawdown $label", "/sortino $label", "/var $label")
                .json("$label's ${f1(yrs)}-year Ulcer Index is ${f1(ui)} ($grade); it is ${N.pct(dd.last())} below its peak now" +
                    (ep?.let { ", and its deepest fall was ${N.pct(it.depth)}" } ?: "") + (upi?.let { "; Ulcer performance index ${f2(it)}." } ?: "."))
        },

        // 9. /rs — Mansfield relative strength vs the Nifty 50
        stockFeature("rs", "Mansfield Relative Strength vs Nifty 50, drawn over time (outperformance stage check)", "2y",
            "Ratio of the stock's close to the Nifty 50's on common dates (quote feed, 2 years). Mansfield RS = ratio ÷ its 200-day average − 1, in %.",
            listOf(stockVisual("oscillator", "Mansfield relative strength vs Nifty 50", Family.TECHNICAL,
                "See whether a stock has been leading or lagging the Nifty 50, and since when", "Whether the stock is a market leader or laggard right now",
                "relative strength", "mansfield", "outperformance", "rs line"))) {
            val nifty = TechFeed.bars(f.chart(TechFeed.NIFTY.feed, "2y", "1d"))?.let { trim(it.s, 24) }
                ?: return@stockFeature Card.error("Could not load the Nifty 50 benchmark for relative strength.")
            val mN = nifty.dates.indices.associate { nifty.dates[it] to nifty.close[it] }
            val common = s.dates.indices.filter { s.dates[it] in mN }
            if (common.size < 120) return@stockFeature Card.error("Not enough overlapping history for ${label} vs the Nifty 50.")
            val ratio = common.map { s.close[it] / mN[s.dates[it]]!! }
            val win = min(200, ratio.size / 2)
            val mrs = (win - 1 until ratio.size).map { (ratio[it] / ratio.subList(it - win + 1, it + 1).average() - 1) * 100 }
            val now = mrs.last()
            val r3m = if (ratio.size >= 63) (ratio.last() / ratio[ratio.size - 63] - 1) * 100 else null
            val since = mrs.indices.reversed().firstOrNull { (mrs[it] >= 0) != (now >= 0) }?.let { s.dates[common[it + win]] }
            val stage = when { now > 3.0 && (r3m ?: 0.0) > 0 -> "Leading the Nifty 50"; now < -3.0 && (r3m ?: 0.0) < 0 -> "Lagging the Nifty 50"; else -> "Moving roughly with the Nifty 50" }
            Card("${label} · Mansfield relative strength", if (now >= 0) "green" else "red")
                .headline("RS ${N.pct(now)}", "$stage" + (since?.let { " · ${if (now >= 0) "above" else "below"} zero since ${TechFeed.day(it)}" } ?: "") + (r3m?.let { " · 3-mo relative ${N.pct(it)}" } ?: ""), N.tone(now))
                .viz("oscillator", 220, mapOf("t" to iso(common.drop(win - 1).map { s.dates[it] }), "line" to r2(mrs), "name" to "Mansfield RS", "suffix" to "%", "digits" to 1,
                    "zones" to listOf(mapOf("from" to 0, "to" to 1000, "color" to "green", "label" to "Leading"), mapOf("from" to -1000, "to" to 0, "color" to "red")),
                    "yLabel" to "RS vs ${win}-day average (%)", "xLabel" to "Date"),
                    "$label ÷ Nifty 50, compared with that ratio's own ${win}-day average (%). Green, above zero: outperforming its recent norm; red, below: lagging it.")
                .stats(*listOfNotNull("Mansfield RS" to N.pct(now), r3m?.let { "3-mo relative change" to N.pct(it) }, "Highest in view" to N.pct(mrs.max()), "Lowest in view" to N.pct(mrs.min()),
                    "Benchmark" to "Nifty 50").toTypedArray())
                .sources(TechFeed.SOURCE).pills("/rsleaders", "/stockbeta $label", "/mtf $label", "/ta $label")
                .json("$label's Mansfield relative strength vs the Nifty 50 is ${N.pct(now)}" + (r3m?.let { " (3-month relative change ${N.pct(it)})" } ?: "") + ": ${stage.lowercase()}.")
        },

        // 10. /squeeze — Bollinger bandwidth over a year
        stockFeature("squeeze", "Bollinger Band bandwidth squeeze and expansion over a year, with its percentile lines", "1y",
            "One year of daily closes (quote feed). Bandwidth = 4 × 20-day standard deviation ÷ 20-day average, in %; its rank is against every day of the year.",
            listOf(stockVisual("oscillator", "Bollinger bandwidth & squeeze line", Family.TECHNICAL,
                "Spot when a stock's price range has narrowed to one of its tightest of the year", "Whether a volatility squeeze is in place",
                "squeeze", "bollinger", "bandwidth", "volatility contraction"))) {
            val cl = s.close
            if (cl.size < 60) return@stockFeature Card.error("Need 60 sessions for a Bollinger squeeze on ${label}.")
            fun bwAt(end: Int): Double { val w = cl.subList(end - 20, end); val m = w.average(); return if (m > 0) 4.0 * Quant.stdev(w) / m * 100.0 else 0.0 }
            val bws = (20..cl.size).map { bwAt(it) }
            val cur = bws.last(); val pctile = bws.count { it <= cur } * 100.0 / bws.size
            val p15 = percentile(bws, 0.15); val p85 = percentile(bws, 0.85)
            val sma20 = cl.takeLast(20).average(); val sd20 = Quant.stdev(cl.takeLast(20))
            val state = when { pctile <= 15.0 -> "Squeeze: among the tightest 15% of the year"; pctile >= 85.0 -> "Wide: among the widest 15% of the year"; else -> "Normal band width" }
            Card("${label} · Bollinger squeeze", if (pctile <= 20.0) "saffron" else "blue")
                .headline("Bandwidth ${f1(cur)}% · ${f1(pctile)}th percentile", state, if (pctile <= 20.0) "warn" else "")
                .viz("oscillator", 220, mapOf("t" to iso(s.dates.subList(19, s.size)), "line" to r2(bws), "name" to "Bandwidth", "suffix" to "%", "digits" to 1, "color" to "violet",
                    "thresholds" to listOf(mapOf("value" to r2(p15), "label" to "Tightest 15%"), mapOf("value" to r2(p85), "label" to "Widest 15%")),
                    "yLabel" to "Band width (% of price)", "xLabel" to "Date"),
                    "Width of the Bollinger band (20-day ± 2σ) as % of the 20-day average, each day for a year. Below the lower dashed line is a squeeze.")
                .stats("Upper band (+2σ)" to "₹${N.num(sma20 + 2 * sd20)}", "20-day average" to "₹${N.num(sma20)}", "Lower band (−2σ)" to "₹${N.num(sma20 - 2 * sd20)}",
                    "1-yr rank" to "${f1(pctile)}th pct", "Year's range" to "${f1(bws.min())}% – ${f1(bws.max())}%")
                .sources(TechFeed.SOURCE).pills("/breakout $label", "/atr $label", "/vcp", "/ta $label")
                .json("$label's Bollinger bandwidth is ${f1(cur)}%, the ${f1(pctile)}th percentile of the last year (range ${f1(bws.min())}–${f1(bws.max())}%). $state.")
        },

        // 11. /breakout — Donchian channels
        stockFeature("breakout", "20-day and 55-day Donchian channel breakouts drawn on the price", "1y",
            "Daily highs, lows and closes (quote feed, 1 year). Channel at each day = the highest high and lowest low of the previous 20 or 55 sessions (today excluded).",
            listOf(stockVisual("overlay", "Price in 20 & 55-day Donchian channels", Family.TECHNICAL,
                "See whether a stock has closed above or below its 20 or 55-day range", "Whether a channel breakout or breakdown is under way",
                "breakout", "donchian", "turtle", "channel", "range"))) {
            if (s.size < 60) return@stockFeature Card.error("Need 60 sessions for Donchian channels on ${label}.")
            fun hiAt(i: Int, n: Int) = s.high.subList(i - n, i).max()
            fun loAt(i: Int, n: Int) = s.low.subList(i - n, i).min()
            val n = s.size; val from = max(55, n - 130)
            val hi20 = hiAt(n - 1, 20); val lo20 = loAt(n - 1, 20); val hi55 = hiAt(n - 1, 55); val lo55 = loAt(n - 1, 55)
            val status = when {
                s.last > hi55 -> "55-day breakout above ₹${N.num(hi55)}"; s.last > hi20 -> "20-day breakout above ₹${N.num(hi20)}"
                s.last < lo55 -> "55-day breakdown below ₹${N.num(lo55)}"; s.last < lo20 -> "20-day breakdown below ₹${N.num(lo20)}"
                else -> "Inside the 20-day range ₹${N.num(lo20)} – ₹${N.num(hi20)}"
            }
            val lastBreak = (from until n).lastOrNull { s.close[it] > hiAt(it, 20) || s.close[it] < loAt(it, 20) }
            Card("${label} · Donchian breakout", if (s.last > hi20) "green" else if (s.last < lo20) "red" else "blue")
                .headline("₹${N.num(s.last)}", status, if (s.last > hi20) "up" else if (s.last < lo20) "down" else "")
                .viz("overlay", 250, mapOf("t" to iso(s.dates.subList(from, n)), "price" to r2(s.close.subList(from, n)), "name" to "Close", "unit" to "₹",
                    "lines" to listOf(mapOf("name" to "20-day high", "color" to "green", "v" to (from until n).map { r2(hiAt(it, 20)) }),
                        mapOf("name" to "20-day low", "color" to "red", "v" to (from until n).map { r2(loAt(it, 20)) })),
                    "band" to mapOf("name" to "55-day channel", "upper" to (from until n).map { r2(hiAt(it, 55)) }, "lower" to (from until n).map { r2(loAt(it, 55)) }),
                    "yLabel" to "Price (₹)", "xLabel" to "Date"),
                    "Daily close (₹) with the prior 20-day high and low (lines) and the prior 55-day channel (shaded), last ${n - from} sessions. A close outside a line is a breakout or breakdown.")
                .stats(*listOfNotNull("20-day high / low" to "₹${N.num(hi20)} / ₹${N.num(lo20)}", "55-day high / low" to "₹${N.num(hi55)} / ₹${N.num(lo55)}",
                    "To 20-day high" to N.pct((hi20 / s.last - 1) * 100), "To 55-day high" to N.pct((hi55 / s.last - 1) * 100),
                    lastBreak?.let { "Last 20-day break" to TechFeed.day(s.dates[it]) }).toTypedArray())
                .sources(TechFeed.SOURCE).pills("/squeeze $label", "/supertrend $label", "/turtle20", "/turtle55")
                .json("$label at ₹${N.num(s.last)}: ${status.replaceFirstChar { it.lowercase() }} (20-day channel ₹${N.num(lo20)}–₹${N.num(hi20)}, 55-day ₹${N.num(lo55)}–₹${N.num(hi55)}).")
        },

        // 12. /supertrend — Supertrend (10, 3)
        stockFeature("supertrend", "ATR Supertrend (10, 3) line on the price, its direction and the date it last flipped", "1y",
            "Daily bars (quote feed, 1 year). Wilder ATR over 10 sessions; bands = (high + low) ÷ 2 ± 3 × ATR, trailed so they only tighten; the trend flips when a close crosses the active band.",
            listOf(stockVisual("overlay", "Price with Supertrend (10, 3) line", Family.TECHNICAL,
                "Follow a trend with a trailing line that sits below price in up-trends and above in down-trends", "Whether the trend is up or down and where it would flip",
                "supertrend", "trailing stop", "trend", "atr"))) {
            val (st, up) = supertrend(s, 10, 3.0)
            val level = st.last() ?: return@stockFeature Card.error("Need more than 11 sessions for a Supertrend on ${label}.")
            val bull = up.last()!!
            val flip = (s.size - 1 downTo 1).firstOrNull { up[it] != null && up[it - 1] != null && up[it] != up[it - 1] }
            val from = max(11, s.size - 130); val dist = (s.last / level - 1) * 100
            Card("${label} · Supertrend (10, 3)", if (bull) "green" else "red")
                .headline(if (bull) "Up-trend · line ₹${N.num(level)}" else "Down-trend · line ₹${N.num(level)}",
                    "Close ₹${N.num(s.last)} is ${N.pct(dist)} from the line" + (flip?.let { " · flipped ${TechFeed.day(s.dates[it])}" } ?: ""), if (bull) "up" else "down")
                .viz("overlay", 240, mapOf("t" to iso(s.dates.subList(from, s.size)), "price" to r2(s.close.subList(from, s.size)), "name" to "Close", "unit" to "₹",
                    "lines" to listOf(mapOf("name" to "Supertrend (10, 3)", "color" to "saffron", "v" to r2(st.subList(from, s.size)))),
                    "yLabel" to "Price (₹)", "xLabel" to "Date"),
                    "Daily close (₹) and the Supertrend line, last ${s.size - from} sessions. The line runs below price in an up-trend and above it in a down-trend; it jumps sides when the trend flips.")
                .stats(*listOfNotNull("Supertrend line" to "₹${N.num(level)}", "Distance to flip" to N.pct(-dist), "10-day ATR (Wilder)" to "₹${N.num(atrAt(s, 10))}",
                    flip?.let { "Last flip" to TechFeed.day(s.dates[it]) }, "Flips in view" to "${(from + 1 until s.size).count { up[it] != up[it - 1] }}").toTypedArray())
                .sources(TechFeed.SOURCE).pills("/atr $label", "/breakout $label", "/adx $label", "/ta $label")
                .json("$label's Supertrend (10, 3) is in an ${if (bull) "up" else "down"}-trend with the line at ₹${N.num(level)} (${N.pct(dist)} from the ₹${N.num(s.last)} close)" +
                    (flip?.let { "; it last flipped on ${TechFeed.day(s.dates[it])}." } ?: "."))
        },

        // 13. /fib — 52-week Fibonacci levels
        stockFeature("fib", "Auto-anchored 52-week Fibonacci retracement & extension levels on the price", "1y",
            "52-week high and low from daily bars (quote feed). Retracements = high − k × (high − low) for k = 23.6%, 38.2%, 50%, 61.8%; the 127.2% extension = high + 0.272 × range.",
            listOf(stockVisual("overlay", "Price with 52-week Fibonacci levels", Family.TECHNICAL,
                "See where a stock sits between its 52-week high and low and which Fibonacci level is nearest", "Which retracement level the price is testing",
                "fibonacci", "retracement", "fib levels", "52 week"),
                stockVisual("block:table", "Fibonacci level ladder", Family.TECHNICAL, "Read every Fibonacci level and its distance from the price", "Which levels are closest above and below"))) {
            val hi = s.high.max(); val lo = s.low.min(); val diff = hi - lo
            if (diff <= 0) return@stockFeature Card.error("${label} has no 52-week range to measure.")
            val lv = listOf("0%" to hi, "23.6%" to hi - 0.236 * diff, "38.2%" to hi - 0.382 * diff, "50%" to hi - 0.5 * diff, "61.8%" to hi - 0.618 * diff, "100%" to lo)
            val ext = hi + 0.272 * diff
            val pos = (s.last - lo) / diff * 100.0
            val near = lv.minByOrNull { abs(it.second - s.last) }!!
            val colors = listOf("green", "muted", "blue", "saffron", "violet", "red")
            val shorts = listOf("Hi", "23.6", "38.2", "50", "61.8", "Lo")
            Card("${label} · 52-week Fibonacci map", "blue")
                .headline("₹${N.num(s.last)} · ${f1(pos)}% up the 52-week range", "Nearest: ${near.first} level ₹${N.num(near.second)} · range ₹${N.num(lo)} – ₹${N.num(hi)}")
                .viz("overlay", 260, mapOf("t" to iso(s.dates), "price" to r2(s.close), "name" to "Close", "unit" to "₹",
                    "levels" to lv.mapIndexed { i, (k, v) -> level("$k retracement", v, colors[i], shorts[i]) },
                    "yLabel" to "Price (₹)", "xLabel" to "Date"),
                    "Daily close (₹) for a year with Fibonacci retracements of the 52-week swing: 0% = the high, 100% = the low. Right labels: retracement % (Hi = high, Lo = low) and price; the 127.2% extension is in the table.")
                .table("Fibonacci level ladder", listOf("Level", "Price", "vs price"), (listOf("127.2% ext" to ext) + lv.map { (k, v) -> (if (k == "0%") "High (0%)" else if (k == "100%") "Low (100%)" else k) to v }).map { (k, v) ->
                    Card.TableRow(listOf(k, "₹${N.num(v)}", N.pct((v / s.last - 1) * 100)), listOf("", "", N.tone(v - s.last)), highlight = v == near.second)
                })
                .sources(TechFeed.SOURCE).pills("/pivots $label", "/levels $label", "/wk52 $label", "/breakout $label")
                .json("$label at ₹${N.num(s.last)} sits ${f1(pos)}% up its 52-week range (₹${N.num(lo)}–₹${N.num(hi)}); Fibonacci levels 38.2% ₹${N.num(lv[2].second)}, 50% ₹${N.num(lv[3].second)}, 61.8% ₹${N.num(lv[4].second)}.")
        },

        // 14. /pivots — Floor and Camarilla pivots for the next session
        stockFeature("pivots", "Classical floor pivots (PP, R1–R2, S1–S2) & Camarilla zone for the next session, on the price", "1mo",
            "The last completed session's high, low and close (quote feed). PP = (H + L + C) ÷ 3; R1 = 2PP − L; S1 = 2PP − H; R2/S2 = PP ± (H − L); Camarilla R3/S3 = C ± 1.1 × (H − L) ÷ 4.",
            listOf(stockVisual("overlay", "Price with floor pivots & Camarilla zone", Family.TECHNICAL,
                "Before the next session, see the pivot levels drawn against the last month of prices", "Which levels the next session may test",
                "pivots", "pivot points", "camarilla", "intraday levels"),
                stockVisual("block:table", "Pivot level ladder", Family.TECHNICAL, "Read the classical and Camarilla levels with their distance from the close", "Which pivot is nearest above and below"))) {
            val i = if (bars.live && s.size > 2) s.size - 2 else s.size - 1
            val h = s.high[i]; val l = s.low[i]; val c = s.close[i]; val r = h - l
            val pp = (h + l + c) / 3.0; val r1 = 2 * pp - l; val s1 = 2 * pp - h; val r2v = pp + r; val s2 = pp - r
            val camR3 = c + r * 1.1 / 4.0; val camS3 = c - r * 1.1 / 4.0
            val day = TechFeed.day(s.dates[i])
            Card("${label} · Floor & Camarilla pivots", "blue")
                .headline("Pivot ₹${N.num(pp)}", "From $day: H ₹${N.num(h)} · L ₹${N.num(l)} · C ₹${N.num(c)}")
                .viz("overlay", 240, mapOf("t" to iso(s.dates.subList(0, i + 1)), "price" to r2(s.close.subList(0, i + 1)), "name" to "Close", "unit" to "₹",
                    "zones" to listOf(mapOf("lo" to r2(camS3), "hi" to r2(camR3), "color" to "violet", "label" to "Camarilla S3–R3")),
                    "levels" to listOf(level("R2", r2v, "red"), level("R1", r1, "red"), level("Pivot", pp, "saffron", "PP"), level("S1", s1, "green"), level("S2", s2, "green")),
                    "yLabel" to "Price (₹)", "xLabel" to "Date"),
                    "Daily close (₹) for the last month with next-session pivots from $day (dashed) and the Camarilla S3–R3 range (shaded).")
                .table("Pivot levels for the next session", listOf("Level", "Price", "vs close"), listOf("R2" to r2v, "R1" to r1, "Camarilla R3" to camR3, "Pivot (PP)" to pp, "Camarilla S3" to camS3, "S1" to s1, "S2" to s2).map { (k, v) ->
                    Card.TableRow(listOf(k, "₹${N.num(v)}", N.pct((v / c - 1) * 100)), listOf("", "", N.tone(v - c)), highlight = k == "Pivot (PP)")
                })
                .sources(TechFeed.SOURCE).pills("/fib $label", "/levels $label", "/atr $label")
                .json("$label floor pivots from $day: PP ₹${N.num(pp)}, R1 ₹${N.num(r1)}, R2 ₹${N.num(r2v)}, S1 ₹${N.num(s1)}, S2 ₹${N.num(s2)}; Camarilla R3/S3 ₹${N.num(camR3)}/₹${N.num(camS3)}.")
        },

        // 15. /mtf — Multi-timeframe trend alignment
        stockFeature("mtf", "Multi-timeframe trend alignment: price against its 20, 50 and 200-day averages", "5y",
            "Daily closes (quote feed). Simple moving averages over 20, 50 and 200 sessions; each gate passes when the price (or the 50-day average) is above the longer one. Bars show the gap in %.",
            listOf(stockVisual("divbars", "Gap from 20, 50 & 200-day averages", Family.TECHNICAL,
                "See at a glance whether short, swing and long-term trends agree", "Whether all horizons point the same way",
                "multi timeframe", "trend alignment", "moving average", "200 dma"),
                stockVisual("block:verdict", "Trend alignment verdict", Family.TECHNICAL, "Read how many of the four moving-average gates the stock passes", "Whether the trend is aligned, mixed or broken"),
                stockVisual("block:table", "Timeframe matrix", Family.TECHNICAL, "Compare the price with each moving average side by side", "Which horizon is out of line"))) {
            val cl = s.close; val last = s.last
            if (cl.size < 200) return@stockFeature Card.error("${label} has ${cl.size} sessions — a 200-day average needs 200.")
            fun sma(n: Int) = cl.takeLast(n).average()
            val s20 = sma(20); val s50 = sma(50); val s200 = sma(200)
            val rows = listOf(
                Triple("vs 20-day", last / s20 - 1, "₹${N.num(last)} vs ₹${N.num(s20)}"),
                Triple("vs 50-day", last / s50 - 1, "₹${N.num(last)} vs ₹${N.num(s50)}"),
                Triple("vs 200-day", last / s200 - 1, "₹${N.num(last)} vs ₹${N.num(s200)}"),
                Triple("50 vs 200", s50 / s200 - 1, "₹${N.num(s50)} vs ₹${N.num(s200)}"),
            )
            val score = rows.count { it.second >= 0 }
            val tTone = if (score >= 3) "up" else if (score <= 1) "down" else "warn"
            Card("${label} · Multi-timeframe alignment", if (score >= 3) "green" else if (score <= 1) "red" else "saffron")
                .headline("$score of 4 trend gates up", when (score) { 4 -> "Every horizon above its average"; 0 -> "Every horizon below its average"; else -> "Mixed: horizons disagree" }, tTone)
                .verdict("Trend alignment", "$score / 4", tTone, "${label} at ₹${N.num(last)} is above its average on $score of 4 moving-average gates.")
                .viz("divbars", 190, mapOf("unit" to "%", "digits" to 1, "legend" to listOf("Above", "Below"), "xLabel" to "Gap (%)", "yLabel" to "Gate",
                    "items" to rows.map { (k, v, d) -> mapOf("label" to k, "value" to r2(v * 100), "note" to d) }),
                    "How far the price sits above (green) or below (red) each moving average, and the 50-day average against the 200-day, in %.")
                .table("Timeframe matrix", listOf("Horizon", "Comparison", "Trend"), rows.map { (k, v, d) ->
                    Card.TableRow(listOf(k, d, if (v >= 0) "Up" else "Down"), listOf("", "", if (v >= 0) "up" else "down"))
                })
                .sources(TechFeed.SOURCE).pills("/ta $label", "/adx $label", "/rs $label", "/supertrend $label")
                .json("$label multi-timeframe alignment: $score of 4 gates up (price ₹${N.num(last)}; 20-day ₹${N.num(s20)}, 50-day ₹${N.num(s50)}, 200-day ₹${N.num(s200)}).")
        },

        // 16. /avwap — Anchored VWAPs
        stockFeature("avwap", "Anchored VWAP lines from the 52-week high, 52-week low and the year's start, on the price", "1y",
            "Daily bars and volume (quote feed, 1 year). Each AVWAP = Σ(typical price × volume) ÷ Σ volume from its anchor day to each later day; typical price = (H + L + C) ÷ 3.",
            listOf(stockVisual("overlay", "Price with anchored VWAP lines", Family.TECHNICAL,
                "See the average price paid by everyone who bought since the high, the low or the year's start", "Which group of buyers is in profit or loss now",
                "avwap", "anchored vwap", "vwap", "cost basis"))) {
            fun avwap(from: Int): List<Double?> {
                var pv = 0.0; var v = 0.0
                return s.close.indices.map { i -> if (i < from) null else { pv += (s.high[i] + s.low[i] + s.close[i]) / 3.0 * s.volume[i]; v += s.volume[i]; if (v > 0) pv / v else null } }
            }
            val iHi = s.high.indices.maxByOrNull { s.high[it] }!!; val iLo = s.low.indices.minByOrNull { s.low[it] }!!
            val iYtd = s.dates.indexOfFirst { it.year == s.dates.last().year }.coerceAtLeast(0)
            val aHi = avwap(iHi); val aLo = avwap(iLo); val aYtd = avwap(iYtd)
            val now = listOf("52-wk high" to aHi.last(), "52-wk low" to aLo.last(), "Year start" to aYtd.last())
            val ytd = aYtd.last() ?: return@stockFeature Card.error("The quote feed reported no volume for ${label}, so no VWAP can be anchored.")
            Card("${label} · Anchored VWAP", "blue")
                .headline("YTD AVWAP ₹${N.num(ytd)}", "Price ₹${N.num(s.last)} is ${N.pct((s.last / ytd - 1) * 100)} vs the average price paid since ${TechFeed.day(s.dates[iYtd])}")
                .viz("overlay", 250, mapOf("t" to iso(s.dates), "price" to r2(s.close), "name" to "Close", "unit" to "₹",
                    "lines" to listOf(mapOf("name" to "From high", "color" to "red", "v" to r2(aHi)), mapOf("name" to "From low", "color" to "green", "v" to r2(aLo)), mapOf("name" to "From year start", "color" to "blue", "v" to r2(aYtd))),
                    "yLabel" to "Price (₹)", "xLabel" to "Date"),
                    "Daily close (₹) and three volume-weighted average prices, each starting on its anchor: the 52-week high (${TechFeed.day(s.dates[iHi])}), the 52-week low (${TechFeed.day(s.dates[iLo])}) and the year's first session.")
                .stats(*now.mapNotNull { (k, v) -> v?.let { "AVWAP from $k" to "₹${N.num(it)} (${N.pct((s.last / it - 1) * 100)})" } }.toTypedArray())
                .sources(TechFeed.SOURCE).pills("/obv $label", "/delivery $label", "/mfi $label")
                .json("$label anchored VWAPs: from the year's start ₹${N.num(ytd)}" + now.take(2).mapNotNull { (k, v) -> v?.let { ", from the $k ₹${N.num(it)}" } }.joinToString("") + " vs price ₹${N.num(s.last)}.")
        },

        // 17. /gapcheck — overnight vs intraday
        stockFeature("gapcheck", "Overnight gap return vs intraday session return over a year, as two growth lines", "1y",
            "Daily open and close (quote feed, 1 year). Overnight = open ÷ previous close; intraday = close ÷ open; each compounded from 100.",
            listOf(stockVisual("multiline", "Overnight vs intraday growth of 100", Family.MICRO,
                "Find out whether a stock's moves happen between sessions or during trading hours", "Whether gaps or the trading day drive the return",
                "gap", "overnight", "intraday", "opening gap"))) {
            val ov = mutableListOf(100.0); val intra = mutableListOf(100.0); val px = mutableListOf(100.0); var gaps = 0
            for (i in 1 until s.size) {
                val g = if (s.close[i - 1] > 0 && s.open[i] > 0) s.open[i] / s.close[i - 1] else 1.0
                val d = if (s.open[i] > 0) s.close[i] / s.open[i] else 1.0
                ov += ov.last() * g; intra += intra.last() * d; px += s.close[i] / s.close[0] * 100
                if (abs(g - 1) >= 0.02) gaps++
            }
            val ovPct = ov.last() - 100; val inPct = intra.last() - 100
            val idx = TechFeed.thin(s.size, 260)
            Card("${label} · Overnight vs intraday", "blue")
                .headline("Overnight ${N.pct(ovPct)} · intraday ${N.pct(inPct)}", "$gaps opening gaps of 2% or more · price ${N.pct(s.change())} over the year")
                .viz("multiline", 230, mapOf("t" to idx.map { s.dates[it].toString() }, "base" to 100,
                    "series" to listOf(mapOf("name" to "Overnight only", "v" to idx.map { r2(ov[it]) }, "color" to "saffron"), mapOf("name" to "Intraday only", "v" to idx.map { r2(intra[it]) }, "color" to "pink"),
                        mapOf("name" to "Price", "v" to idx.map { r2(px[it]) }, "color" to "text")), "yLabel" to "Growth of 100", "xLabel" to "Date"),
                    "100 grown by only the overnight moves (previous close → open), only the session moves (open → close), and the actual price, over a year.")
                .stats("Overnight, compounded" to N.pct(ovPct), "Intraday, compounded" to N.pct(inPct), "Gaps ≥ 2%" to "$gaps days", "Price change" to N.pct(s.change()))
                .sources(TechFeed.SOURCE).pills("/winrate $label", "/atr $label", "/preopen")
                .json("Over a year, $label's overnight moves compounded to ${N.pct(ovPct)} and its intraday sessions to ${N.pct(inPct)}, with $gaps opening gaps of 2% or more.")
        },

        // 18. /stockbeta — beta, alpha and R² against the Nifty 50
        stockFeature("stockbeta", "Stock Beta, Jensen's Alpha & R-Squared vs Nifty 50, with a monthly return scatter", "3y",
            "Daily returns on common dates with the Nifty 50 (quote feed, 3 years): beta, correlation, R². Alpha = CAGR − [cash + beta × (Nifty CAGR − cash)], cash = NSE Nifty 1D Rate Index over the same dates. " +
                "The scatter plots month-end returns.",
            listOf(stockVisual("scatter", "Monthly returns: stock vs Nifty 50", Family.QUANT_RISK,
                "See how a stock's monthly moves line up with the market's", "How much of the stock's movement is just the market",
                "beta", "alpha", "r squared", "market sensitivity", "correlation"))) {
            val nifty = TechFeed.bars(f.chart(TechFeed.NIFTY.feed, "3y", "1d"))?.let { trim(it.s, 36) }
                ?: return@stockFeature Card.error("Could not load the Nifty 50 benchmark for beta.")
            val al = aligned(s, nifty)
            if (al.a.size < 60) return@stockFeature Card.error("${label} and the Nifty 50 share only ${al.a.size} sessions — beta needs at least 60.")
            val beta = Quant.beta(al.a, al.m); val corr = Quant.correlation(al.a, al.m); val r2Val = corr * corr * 100.0
            val yrs = years(s); val annS = Quant.cagr(s.close.first(), s.last, yrs)
            val annM = Quant.cagr(nifty.close.first(), nifty.last, years(nifty))
            val cash = cashRate(f, s.dates.first(), s.dates.last()); val rf = cash ?: 0.0
            val alpha = annS - (rf + beta * (annM - rf))
            val mS = TechMath.monthlyReturns(s.dates, s.close); val mM = TechMath.monthlyReturns(nifty.dates, nifty.close)
            val months = mS.keys.filter { it in mM }.sorted()
            val mBeta = if (months.size >= 6) Quant.beta(months.map { mS[it]!! }, months.map { mM[it]!! }) else null
            val odd = months.sortedByDescending { abs(mS[it]!! - (mBeta ?: beta) * mM[it]!!) }.take(3).toSet()
            Card("${label} · Beta, alpha & R²", if (alpha >= 0) "green" else "red")
                .headline("Beta ${f2(beta)} · alpha ${N.pct(alpha)}/yr", "${f1(r2Val)}% of daily moves explained by the Nifty 50 · correlation ${f2(corr)}", N.tone(alpha))
                .viz("scatter", 250, mapOf("xLabel" to "Nifty 50 month (%)", "yLabel" to "$label month (%)", "xUnit" to "%", "yUnit" to "%", "xShort" to "Nifty", "yShort" to label,
                    "points" to months.map { m -> mapOf("label" to if (m in odd) m.format(MONTH) else "", "x" to r2(mM[m]!!), "y" to r2(mS[m]!!), "color" to if (mS[m]!! >= 0) "green" else "red", "note" to m.format(MONTH)) }),
                    "Each dot is one month: the Nifty 50's return (x) against ${label}'s (y), ${months.size} months. A steep, tight cloud means high beta and high R²; labelled: the 3 months furthest from the market's line.")
                .stats(*listOfNotNull("3-yr beta (daily)" to f2(beta), mBeta?.let { "Beta (monthly)" to f2(it) }, "Jensen's alpha" to "${N.pct(alpha)}/yr", "Correlation" to f2(corr), "R²" to "${f1(r2Val)}%",
                    "$label CAGR" to "${N.pct(annS)}/yr", "Nifty 50 CAGR" to "${N.pct(annM)}/yr", "Cash rate used" to (cash?.let { "${f2(it)}%/yr" } ?: "0% (not on phone)")).toTypedArray())
                .note(CASH_NOTE)
                .sources(TechFeed.SOURCE, "NSE indices").pills("/wacc $label", "/rs $label", "/sortino $label", "/cagrbench $label")
                .json("$label's 3-year beta vs the Nifty 50 is ${f2(beta)} (correlation ${f2(corr)}, R² ${f1(r2Val)}%), with Jensen's alpha of ${N.pct(alpha)}/yr over a ${f2(rf)}% cash rate.")
        },

        // 19. /skew — skewness, kurtosis and fat tails
        stockFeature("skew", "Return distribution skewness, excess kurtosis & fat-tail days, drawn as a histogram", "3y",
            "Three years of daily returns (quote feed). Skewness and excess kurtosis are the standardised third and fourth moments; a shock day is more than 3 standard deviations from the mean.",
            listOf(stockVisual("histogram", "Daily returns with ±2σ and ±3σ tails", Family.QUANT_RISK,
                "See whether a stock's big days come more often than a bell curve would allow", "Whether to expect jump risk beyond normal volatility",
                "skew", "kurtosis", "fat tails", "distribution"))) {
            val r = s.returns(); val n = r.size
            if (n < 60) return@stockFeature Card.error("Need at least 60 sessions to measure ${label}'s return distribution.")
            val m = Quant.mean(r); val sd = Quant.stdev(r)
            val skew = r.sumOf { ((it - m) / sd).pow(3) } / n
            val kurt = r.sumOf { ((it - m) / sd).pow(4) } / n - 3.0
            val tail3 = r.count { abs(it - m) > 3 * sd }
            val normal3 = n * 0.0027
            val profile = when { kurt > 4.0 -> "Heavy fat tails (jump or event risk)"; skew > 0.3 -> "Positively skewed (bigger up days)"; skew < -0.3 -> "Negatively skewed (bigger down days)"; else -> "Near-symmetric returns" }
            val pc = r.map { it * 100 }; val mp = m * 100; val sp = sd * 100
            Card("${label} · Tail risk & skewness", if (kurt > 5.0 || skew < -0.5) "saffron" else "blue")
                .headline("Skew ${f2(skew)} · excess kurtosis ${f1(kurt)}", "$profile · $tail3 days beyond 3σ (a bell curve expects ${f1(normal3)})")
                .viz("histogram", 210, mapOf("xLabel" to "Daily return (%)", "yLabel" to "Sessions", "xUnit" to "%",
                    "bins" to bins(pc, mp - 5 * sp, mp + 5 * sp, 20) { x0, x1 -> x1 <= mp - 2 * sp || x0 >= mp + 2 * sp },
                    "markers" to listOf(mapOf("x" to r2(mp - 3 * sp), "label" to "−3σ", "color" to "red"), mapOf("x" to r2(mp + 3 * sp), "label" to "+3σ", "color" to "red"))),
                    "Daily returns over $n sessions (x, %) by count (y). Red: days more than 2 standard deviations from the mean; dashed: ±3σ. Days beyond ±5σ are in the end bars.")
                .stats("Skewness" to f2(skew), "Excess kurtosis" to f1(kurt), "Days beyond 3σ" to "$tail3 (normal: ${f1(normal3)})", "Daily σ" to "${f2(sp)}%",
                    "Worst / best day" to "${N.pct(r.min() * 100)} / ${N.pct(r.max() * 100)}")
                .sources(TechFeed.SOURCE).pills("/var $label", "/hurst $label", "/kelly $label")
                .json("$label's ${n}-day return distribution: skewness ${f2(skew)}, excess kurtosis ${f1(kurt)}, $tail3 days beyond 3σ where a normal curve expects ${f1(normal3)}. $profile.")
        },

        // 20. /hurst — Hurst exponent from how volatility scales with the horizon
        stockFeature("hurst", "Hurst Exponent: does volatility grow faster or slower than a random walk? (trend vs mean-reversion)", "3y",
            "Three years of daily closes (quote feed). For lags of 2–40 sessions, the standard deviation of log price changes over that lag; H = slope of log σ against log lag. " +
                "The chart divides each σ by σ(1 day) × √lag: 1.0 is a random walk.",
            listOf(stockVisual("curve", "Volatility scaling vs a random walk", Family.QUANT_RISK,
                "Check whether a stock's moves have tended to persist or reverse over days and weeks", "Whether trend-following or mean-reversion fits its history",
                "hurst", "mean reversion", "trend persistence", "random walk"))) {
            val cl = s.close
            fun sdLag(lag: Int) = Quant.stdev((lag until cl.size).map { ln(cl[it] / cl[it - lag]) })
            val lags = listOf(2, 5, 10, 20, 40).filter { it < cl.size / 4 }
            if (lags.size < 3) return@stockFeature Card.error("Need about 160 sessions to estimate ${label}'s Hurst exponent.")
            val logL = lags.map { ln(it.toDouble()) }; val logT = lags.map { ln(sdLag(it)) }
            val ml = Quant.mean(logL); val mt = Quant.mean(logT)
            val h = logL.indices.sumOf { (logL[it] - ml) * (logT[it] - mt) } / logL.sumOf { (it - ml) * (it - ml) }
            val sd1 = sdLag(1)
            val ratio = (listOf(1) + lags).map { listOf(it, r2((sdLag(it) / (sd1 * sqrt(it.toDouble())) - 1) * 100)) }
            val regime = when { h > 0.56 -> "Trending (moves have persisted)"; h < 0.44 -> "Mean-reverting (moves have reversed)"; else -> "Close to a random walk" }
            Card("${label} · Hurst exponent", "violet")
                .headline("H = ${f2(h)} · $regime", "H above 0.5 means multi-day moves grew more than chance; below 0.5, they faded")
                .viz("curve", 210, mapOf("xLabel" to "Horizon (sessions)", "yLabel" to "Volatility vs random walk (%)", "yFmt" to "pct", "zero" to true,
                    "series" to listOf(mapOf("name" to label, "color" to "violet", "points" to ratio), mapOf("name" to "Random walk", "color" to "muted", "points" to ratio.map { listOf(it[0], 0.0) }))),
                    "For each horizon (x, sessions), how much more (+) or less (−) ${label}'s price changes varied than a random walk with the same daily volatility (y, %). Above zero: moves persisted; below: they reversed.")
                .stats("Hurst exponent (H)" to f2(h), "Regime" to regime, "40-day vs random walk" to N.pct(ratio.last()[1] as Double), "Sessions" to "${cl.size}")
                .sources(TechFeed.SOURCE).pills("/zscore $label", "/adx $label", "/skew $label")
                .json("$label's Hurst exponent over ${cl.size} sessions is ${f2(h)} — ${regime.lowercase()}.")
        },

        // 21. /zscore — price stretch from the averages
        stockFeature("zscore", "Price stretch z-score vs 20-day, 50-day & 200-day averages, with the 20-day z over a year", "1y",
            "Daily closes (quote feed, 1 year). z = (price − n-day average) ÷ n-day standard deviation, for n = 20, 50 and 200 (or all available sessions when fewer).",
            listOf(stockVisual("oscillator", "20-day price z-score over a year", Family.TECHNICAL,
                "See how stretched a stock is from its recent average, in standard deviations", "Whether the price is unusually extended or washed out",
                "z score", "mean reversion", "overextended", "stretch"))) {
            val cl = s.close; val last = s.last
            if (cl.size < 40) return@stockFeature Card.error("Need at least 40 sessions for ${label}'s z-scores.")
            fun zAt(i: Int, n: Int): Double? { val w = cl.subList(i - n + 1, i + 1); val sd = Quant.stdev(w); return if (sd > 0) (cl[i] - w.average()) / sd else null }
            val z20 = zAt(cl.size - 1, 20); val z50 = zAt(cl.size - 1, min(50, cl.size)); val z200 = zAt(cl.size - 1, min(200, cl.size))
            val series = (19 until cl.size).map { zAt(it, 20) }
            val now = z20 ?: return@stockFeature Card.error("${label}'s price did not move over 20 sessions, so there is no z-score.")
            val note = when { now >= 2.0 -> "More than 2σ above the 20-day average"; now <= -2.0 -> "More than 2σ below the 20-day average"; else -> "Within 2σ of the 20-day average" }
            val beyond = series.count { it != null && abs(it) >= 2 }
            Card("${label} · Mean-reversion z-scores", if (abs(now) >= 2.0) "saffron" else "blue")
                .headline("20-day z ${sg2(now)}σ", "$note · beyond ±2σ on $beyond of ${series.size} days", if (abs(now) >= 2) "warn" else "")
                .viz("oscillator", 220, mapOf("t" to iso(s.dates.subList(19, s.size)), "line" to series.map { it?.let(::r2) }, "name" to "20-day z", "suffix" to "σ", "digits" to 1,
                    "zones" to listOf(mapOf("from" to 2, "to" to 100, "color" to "saffron", "label" to "> +2σ"), mapOf("from" to -100, "to" to -2, "color" to "blue", "label" to "< −2σ")),
                    "yLabel" to "Std devs from 20-day avg", "xLabel" to "Date"),
                    "How many standard deviations the close sat from its 20-day average each day for a year. Shaded: beyond ±2σ.")
                .stats(*listOfNotNull("20-day z" to "${sg2(now)}σ", z50?.let { "50-day z" to "${sg2(it)}σ" }, z200?.let { "200-day z" to "${sg2(it)}σ" }, "Last close" to "₹${N.num(last)}").toTypedArray())
                .sources(TechFeed.SOURCE).pills("/rsi $label", "/squeeze $label", "/hurst $label")
                .json("$label price z-scores: 20-day ${sg2(now)}σ" + (z50?.let { ", 50-day ${sg2(it)}σ" } ?: "") + (z200?.let { ", ${min(200, cl.size)}-day ${sg2(it)}σ" } ?: "") + ". $note.")
        },

        // 22. /atr — ATR and stop envelopes
        stockFeature("atr", "14-day Average True Range, its % of price over 6 months, and ATR stop distances", "6mo",
            "Daily highs, lows and closes (quote feed, 6 months). True range = max(H − L, |H − prior C|, |L − prior C|); ATR = simple 14-day average; shown as % of the close.",
            listOf(stockVisual("oscillator", "ATR as % of price, 6 months", Family.QUANT_RISK,
                "See how wide a stock's normal daily swing is and whether it is widening", "How far a stop needs to sit to survive normal noise",
                "atr", "average true range", "stop loss", "daily range"))) {
            if (s.size < 20) return@stockFeature Card.error("Need at least 20 sessions for ${label}'s ATR.")
            val atr = atrAt(s, 14); val atrPct = atr / s.last * 100.0
            val series = (14 until s.size).map { atrAt(s, 14, it) / s.close[it] * 100 }
            val med = TechMath.median(series)
            Card("${label} · Average True Range", "blue")
                .headline("ATR ₹${N.num(atr)} · ${f2(atrPct)}% a day", "${if (atrPct > med) "Wider" else "Narrower"} than its 6-month median of ${f2(med)}%", "")
                .viz("oscillator", 210, mapOf("t" to iso(s.dates.subList(14, s.size)), "line" to r2(series), "name" to "ATR (14) % of price", "suffix" to "%", "digits" to 1, "color" to "saffron",
                    "thresholds" to listOf(mapOf("value" to r2(med), "label" to "6-mo median")), "yLabel" to "ATR (% of close)", "xLabel" to "Date"),
                    "14-day average true range as % of each day's close, for 6 months. Dashed: the median — above it, daily swings are wider than usual.")
                .stats("1×ATR below close" to "₹${N.num(s.last - atr)}", "2×ATR below close" to "₹${N.num(s.last - 2 * atr)}", "3×ATR below close" to "₹${N.num(s.last - 3 * atr)}",
                    "ATR % now" to "${f2(atrPct)}%", "6-mo range" to "${f2(series.min())}% – ${f2(series.max())}%")
                .sources(TechFeed.SOURCE).pills("/kelly $label", "/supertrend $label", "/volatility $label")
                .json("$label's 14-day ATR is ₹${N.num(atr)} (${f2(atrPct)}% of ₹${N.num(s.last)}; 6-month median ${f2(med)}%). A 2×ATR distance below the close is ₹${N.num(s.last - 2 * atr)}.")
        },

        // 23. /adx — Wilder ADX with +DI / −DI
        stockFeature("adx", "Wilder ADX-14 trend strength with +DI / −DI dominance, over a year", "1y",
            "Daily bars (quote feed, 1 year). Wilder's method: smoothed true range and directional movement over 14 sessions give +DI and −DI; ADX = Wilder average of |+DI − −DI| ÷ (+DI + −DI) × 100.",
            listOf(stockVisual("oscillator", "ADX with +DI minus −DI bars", Family.TECHNICAL,
                "Check whether a stock is trending strongly and which side is in control", "Whether to treat the move as a trend or as chop",
                "adx", "directional movement", "trend strength", "dmi"))) {
            val (adx, pdi, mdi) = adxSeries(s, 14)
            val start = adx.indexOfFirst { it != null }
            if (start < 0) return@stockFeature Card.error("Need at least 29 sessions for ${label}'s ADX.")
            val a = adx.last()!!; val p = pdi.last()!!; val m = mdi.last()!!
            val strength = when { a >= 25 -> "Strong trend"; a >= 20 -> "Developing trend"; else -> "Weak trend / sideways" }
            val dir = if (p >= m) "+DI leads (buyers' side)" else "−DI leads (sellers' side)"
            Card("${label} · ADX directional strength", if (p >= m) "green" else "red")
                .headline("ADX ${f1(a)} · $strength", "$dir · +DI ${f1(p)} vs −DI ${f1(m)}", if (p >= m) "up" else "down")
                .viz("oscillator", 230, mapOf("t" to iso(s.dates.subList(start, s.size)), "line" to r2(adx.subList(start, s.size)), "name" to "ADX (14)", "digits" to 0, "color" to "violet",
                    "hist" to (start until s.size).map { r2(pdi[it]!! - mdi[it]!!) }, "histName" to "+DI − −DI",
                    "thresholds" to listOf(mapOf("value" to 25, "label" to "Strong ≥ 25")), "yLabel" to "ADX · DI spread", "xLabel" to "Date"),
                    "ADX (line, trend strength 0–100) and +DI minus −DI (bars: green when up-moves dominate, red when down-moves do), daily for the last year.")
                .stats("ADX (14)" to f1(a), "+DI" to f1(p), "−DI" to f1(m), "Days ADX ≥ 25" to "${adx.count { it != null && it >= 25 }} of ${s.size - start}")
                .sources(TechFeed.SOURCE).pills("/mtf $label", "/supertrend $label", "/hurst $label")
                .json("$label's ADX-14 is ${f1(a)} (${strength.lowercase()}) with +DI ${f1(p)} vs −DI ${f1(m)} — ${dir.lowercase()}.")
        },

        // 24. /stoch — Stochastic oscillator
        stockFeature("stoch", "14-day Stochastic Oscillator (%K / %D) over 6 months with overbought & oversold zones", "6mo",
            "Daily bars (quote feed, 6 months). %K = (close − 14-day low) ÷ (14-day high − 14-day low) × 100; %D = 3-day average of %K.",
            listOf(stockVisual("oscillator", "Stochastic %K and %D", Family.TECHNICAL,
                "See where the close sits in its recent 14-day range and how that has swung", "Whether momentum is near a range extreme",
                "stochastic", "%k", "overbought", "oversold"))) {
            if (s.size < 20) return@stockFeature Card.error("Need at least 20 sessions for ${label}'s stochastic.")
            fun kAt(i: Int): Double? { val hi = s.high.subList(i - 13, i + 1).max(); val lo = s.low.subList(i - 13, i + 1).min(); return if (hi > lo) (s.close[i] - lo) / (hi - lo) * 100 else null }
            val k = (13 until s.size).map { kAt(it) }
            val d = k.indices.map { i -> if (i < 2) null else k.subList(i - 2, i + 1).takeIf { w -> w.all { it != null } }?.map { it!! }?.average() }
            val kv = k.last() ?: return@stockFeature Card.error("${label} had no price range over 14 sessions.")
            val dv = d.last()
            val zone = when { kv >= 80 -> "In the top fifth of its 14-day range"; kv <= 20 -> "In the bottom fifth of its 14-day range"; else -> "Mid-range" }
            Card("${label} · Stochastic (14, 3)", if (kv <= 20) "green" else if (kv >= 80) "saffron" else "blue")
                .headline("%K ${f1(kv)}" + (dv?.let { " · %D ${f1(it)}" } ?: ""), zone)
                .viz("oscillator", 220, mapOf("t" to iso(s.dates.subList(13, s.size)), "line" to k.map { it?.let(::r2) }, "name" to "%K", "signal" to d.map { it?.let(::r2) }, "signalName" to "%D",
                    "min" to 0, "max" to 100, "digits" to 0,
                    "zones" to listOf(mapOf("from" to 80, "to" to 100, "color" to "saffron", "label" to "Above 80"), mapOf("from" to 0, "to" to 20, "color" to "blue", "label" to "Below 20")),
                    "yLabel" to "Stochastic (0–100)", "xLabel" to "Date"),
                    "Where each close sat in its 14-day high–low range (%K, 0–100) and its 3-day average (%D), for 6 months. Shaded: above 80 and below 20.")
                .stats(*listOfNotNull("%K" to f1(kv), dv?.let { "%D" to f1(it) }, dv?.let { "%K vs %D" to if (kv >= it) "%K above" else "%K below" },
                    "Days above 80" to "${k.count { it != null && it >= 80 }}", "Days below 20" to "${k.count { it != null && it <= 20 }}").toTypedArray())
                .sources(TechFeed.SOURCE).pills("/rsi $label", "/cci $label", "/mfi $label")
                .json("$label's stochastic (14, 3): %K ${f1(kv)}" + (dv?.let { ", %D ${f1(it)}" } ?: "") + " — ${zone.lowercase()}.")
        },

        // 25. /cci — Commodity Channel Index
        stockFeature("cci", "20-day Commodity Channel Index (CCI) over 6 months with ±100 bands", "6mo",
            "Daily bars (quote feed, 6 months). Typical price = (H + L + C) ÷ 3; CCI = (typical − 20-day average) ÷ (0.015 × 20-day mean absolute deviation).",
            listOf(stockVisual("oscillator", "CCI-20 with ±100 bands", Family.TECHNICAL,
                "See how far the typical price has strayed from its 20-day norm", "Whether the move is an unusual impulse or normal noise",
                "cci", "commodity channel index", "momentum", "oscillator"))) {
            if (s.size < 25) return@stockFeature Card.error("Need at least 25 sessions for ${label}'s CCI.")
            val tp = s.close.indices.map { (s.high[it] + s.low[it] + s.close[it]) / 3.0 }
            fun cciAt(i: Int): Double? { val w = tp.subList(i - 19, i + 1); val m = w.average(); val md = w.map { abs(it - m) }.average(); return if (md > 0) (tp[i] - m) / (0.015 * md) else null }
            val series = (19 until s.size).map { cciAt(it) }
            val cci = series.last() ?: return@stockFeature Card.error("${label}'s price did not move over 20 sessions.")
            val state = when { cci >= 100 -> "Above +100: strong upward impulse"; cci <= -100 -> "Below −100: strong downward impulse"; else -> "Inside ±100: normal range" }
            Card("${label} · CCI-20", if (cci >= 100) "green" else if (cci <= -100) "red" else "blue")
                .headline("CCI ${f1(cci)}", state, if (cci >= 100) "up" else if (cci <= -100) "down" else "")
                .viz("oscillator", 220, mapOf("t" to iso(s.dates.subList(19, s.size)), "line" to series.map { it?.let(::r2) }, "name" to "CCI (20)", "digits" to 0, "color" to "blue",
                    "zones" to listOf(mapOf("from" to 100, "to" to 1000, "color" to "green", "label" to "> +100"), mapOf("from" to -1000, "to" to -100, "color" to "red", "label" to "< −100")),
                    "yLabel" to "CCI", "xLabel" to "Date"),
                    "Commodity Channel Index (20) each day for 6 months. Shaded: beyond ±100, where about a quarter of readings usually fall.")
                .stats("CCI-20" to f1(cci), "Typical price" to "₹${N.num(tp.last())}", "20-day typical average" to "₹${N.num(tp.takeLast(20).average())}",
                    "Days beyond ±100" to "${series.count { it != null && abs(it) >= 100 }} of ${series.size}")
                .sources(TechFeed.SOURCE).pills("/rsi $label", "/mfi $label", "/stoch $label")
                .json("$label's CCI-20 is ${f1(cci)} — ${state.lowercase()}.")
        },

        // 26. /obv — On-balance volume against price
        stockFeature("obv", "On-Balance Volume vs price over a year, each scaled to its own range (divergence check)", "1y",
            "Daily closes and volume (quote feed, 1 year). OBV adds the day's volume on up closes and subtracts it on down closes. The chart scales price and OBV each to 0–100 of its own yearly range.",
            listOf(stockVisual("multiline", "Price vs on-balance volume", Family.TECHNICAL,
                "Check whether volume has confirmed a stock's price trend or quietly diverged", "Whether buying volume supports the move",
                "obv", "on balance volume", "accumulation", "divergence"))) {
            var obv = 0.0; val series = mutableListOf(0.0)
            for (i in 1 until s.size) { obv += when { s.close[i] > s.close[i - 1] -> s.volume[i]; s.close[i] < s.close[i - 1] -> -s.volume[i]; else -> 0.0 }; series += obv }
            if (s.volume.all { it <= 0 }) return@stockFeature Card.error("The quote feed reported no volume for ${label}.")
            val obv20 = series.takeLast(20).average()
            val priceUp = s.last >= s.close.takeLast(20).average(); val obvUp = series.last() >= obv20
            val verdict = when {
                priceUp && obvUp -> "Volume confirms the rise"; !priceUp && obvUp -> "OBV rising while price lags (accumulation)"
                priceUp -> "Price rising on thinning volume (divergence)"; else -> "Price and volume both falling (distribution)"
            }
            fun scale(x: List<Double>): List<Double> { val lo = x.min(); val hi = x.max(); return x.map { if (hi > lo) r1((it - lo) / (hi - lo) * 100) else 50.0 } }
            val idx = TechFeed.thin(s.size, 260)
            val ps = scale(s.close); val os = scale(series)
            Card("${label} · On-balance volume", if (obvUp) "green" else "red")
                .headline(if (obvUp) "OBV above its 20-day average" else "OBV below its 20-day average", verdict, if (obvUp) "up" else "down")
                .viz("multiline", 220, mapOf("t" to idx.map { s.dates[it].toString() }, "series" to listOf(mapOf("name" to "Price", "v" to idx.map { ps[it] }, "color" to "blue"),
                    mapOf("name" to "OBV", "v" to idx.map { os[it] }, "color" to "saffron")), "yLabel" to "Place in 1-yr range (0–100)", "xLabel" to "Date"),
                    "Price and on-balance volume, each placed in its own 1-year range (0 = low, 100 = high). Lines moving apart signal a divergence.")
                .stats("Price in 1-yr range" to "${f1(ps.last())}", "OBV in 1-yr range" to "${f1(os.last())}", "Price vs 20-day avg" to if (priceUp) "Above" else "Below",
                    "Latest volume" to Flows.count(s.volume.last()))
                .sources(TechFeed.SOURCE).pills("/mfi $label", "/delivery $label", "/avwap $label")
                .json("$label on-balance volume check: ${verdict.lowercase()}; price is at ${f1(ps.last())} and OBV at ${f1(os.last())} of their 1-year ranges.")
        },

        // 27. /mfi — Money Flow Index
        stockFeature("mfi", "14-day Money Flow Index (volume-weighted RSI) over 6 months with 80/20 zones", "6mo",
            "Daily bars and volume (quote feed, 6 months). Money flow = typical price × volume; MFI = 100 − 100 ÷ (1 + 14-day up-flow ÷ down-flow).",
            listOf(stockVisual("oscillator", "Money Flow Index over 6 months", Family.TECHNICAL,
                "See whether money has been flowing into or out of a stock on up versus down days", "Whether volume-weighted momentum is stretched",
                "mfi", "money flow", "volume rsi", "inflow"))) {
            if (s.size < 20) return@stockFeature Card.error("Need at least 20 sessions for ${label}'s money flow index.")
            val tp = s.close.indices.map { (s.high[it] + s.low[it] + s.close[it]) / 3.0 }
            fun flows(i: Int): Pair<Double, Double> { var pos = 0.0; var neg = 0.0; for (j in i - 13..i) { val mf = tp[j] * s.volume[j]; if (tp[j] > tp[j - 1]) pos += mf else if (tp[j] < tp[j - 1]) neg += mf }; return pos to neg }
            fun mfiAt(i: Int): Double? { val (p, n) = flows(i); return if (p + n <= 0) null else if (n == 0.0) 100.0 else 100 - 100 / (1 + p / n) }
            val series = (14 until s.size).map { mfiAt(it) }
            val mfi = series.last() ?: return@stockFeature Card.error("The quote feed reported no volume for ${label} over 14 sessions.")
            val (pos, neg) = flows(s.size - 1)
            val zone = when { mfi >= 80 -> "Above 80: heavy inflow"; mfi <= 20 -> "Below 20: heavy outflow"; else -> "Balanced money flow" }
            Card("${label} · Money Flow Index", if (mfi >= 55) "green" else if (mfi <= 35) "red" else "blue")
                .headline("MFI ${f1(mfi)}", zone)
                .viz("oscillator", 220, mapOf("t" to iso(s.dates.subList(14, s.size)), "line" to series.map { it?.let(::r2) }, "name" to "MFI (14)", "min" to 0, "max" to 100, "digits" to 0, "color" to "green",
                    "zones" to listOf(mapOf("from" to 80, "to" to 100, "color" to "saffron", "label" to "Above 80"), mapOf("from" to 0, "to" to 20, "color" to "blue", "label" to "Below 20")),
                    "yLabel" to "MFI (0–100)", "xLabel" to "Date"),
                    "14-day Money Flow Index each day for 6 months: share of money flow on up days, 0–100. Shaded: above 80 and below 20.")
                .stats("MFI (14)" to f1(mfi), "Up-day flow ÷ down-day flow" to (if (neg > 0) "${f2(pos / neg)}×" else "No down-day flow"),
                    "Days above 80" to "${series.count { it != null && it >= 80 }}", "Days below 20" to "${series.count { it != null && it <= 20 }}")
                .sources(TechFeed.SOURCE).pills("/obv $label", "/delivery $label", "/rsi $label")
                .json("$label's 14-day Money Flow Index is ${f1(mfi)} (${zone.lowercase()}).")
        },

        // 28. /roc — rate of change
        stockFeature("roc", "Multi-horizon Rate-of-Change momentum (1W–1Y) and the 3-month ROC over 2 years", "2y",
            "Daily closes (quote feed, 2 years). ROC(n) = close ÷ close n sessions earlier − 1, for 5, 21, 63, 126 and 252 sessions; the chart tracks the 63-session ROC.",
            listOf(stockVisual("oscillator", "3-month rate of change over 2 years", Family.TECHNICAL,
                "See how a stock's 3-month momentum has swung and where it is now", "Whether momentum is building or fading",
                "roc", "rate of change", "momentum", "3 month return"),
                stockVisual("block:bars", "Rate of change by horizon", Family.TECHNICAL, "Compare momentum from one week to one year in one glance", "Which horizons are positive and which negative"))) {
            val cl = s.close; val last = s.last
            fun roc(n: Int) = if (cl.size > n) (last / cl[cl.size - 1 - n] - 1.0) * 100.0 else null
            val list = listOf("1W" to 5, "1M" to 21, "3M" to 63, "6M" to 126, "1Y" to 252).mapNotNull { (k, n) -> roc(n)?.let { k to it } }
            if (cl.size < 70) return@stockFeature Card.error("Need at least 70 sessions for ${label}'s rate of change.")
            val r63 = (63 until cl.size).map { (cl[it] / cl[it - 63] - 1) * 100 }
            val accel = (roc(21) ?: 0.0) > (roc(63) ?: 0.0) / 3.0
            Card("${label} · Momentum (rate of change)", if (r63.last() >= 0) "green" else "red")
                .headline("3-mo ROC ${N.pct(r63.last())}", "${if (accel) "Last month ran ahead of the 3-month pace" else "Last month lagged the 3-month pace"}" + (roc(252)?.let { " · 1-yr ${N.pct(it)}" } ?: ""), N.tone(r63.last()))
                .viz("oscillator", 220, mapOf("t" to iso(s.dates.subList(63, s.size)), "line" to r2(r63), "name" to "63-day ROC", "suffix" to "%", "digits" to 0, "color" to "blue",
                    "yLabel" to "3-month change (%)", "xLabel" to "Date"),
                    "Price change over the previous 63 sessions (about 3 months), each day for 2 years. Above zero: up over 3 months.")
                .bars("Rate of change (%)", list.map { (k, v) -> Card.Bar(k, v, N.pct(v)) }, "%")
                .sources(TechFeed.SOURCE).pills("/mom121", "/rs $label", "/ta $label")
                .json("$label rate of change: " + list.joinToString(", ") { "${it.first} ${N.pct(it.second)}" } + ".")
        },

        // 29. /winrate — positive months and days
        stockFeature("winrate", "Daily & monthly win rate and payoff over 3 years, with the monthly return histogram", "3y",
            "Daily closes (quote feed, 3 years). Win rate = share of up days and up calendar months (month-end to month-end); payoff = average up ÷ average down.",
            listOf(stockVisual("histogram", "Monthly returns: wins vs losses", Family.QUANT_RISK,
                "See how often a stock's months were positive and how big the wins and losses were", "Whether the stock's wins outweigh its losses",
                "win rate", "monthly returns", "payoff", "hit rate"))) {
            val r = s.returns(); val up = r.filter { it > 0 }; val dn = r.filter { it < 0 }
            val monthly = TechMath.monthlyReturns(s.dates, s.close).values.toList()
            if (monthly.size < 6 || up.isEmpty() || dn.isEmpty()) return@stockFeature Card.error("Need at least 6 months of history for ${label}'s win rate.")
            val winPct = up.size * 100.0 / r.size; val avgUp = up.average() * 100; val avgDn = -dn.average() * 100
            val mUp = monthly.filter { it > 0 }; val mDn = monthly.filter { it <= 0 }
            val moWin = mUp.size * 100.0 / monthly.size
            val lo = floor(monthly.min() / 2) * 2; val hi = ceil(monthly.max() / 2) * 2
            Card("${label} · Win rate & payoff", "blue")
                .headline("${mUp.size} of ${monthly.size} months up (${f1(moWin)}%)", "Up days ${f1(winPct)}% · avg up day +${f2(avgUp)}% vs down −${f2(avgDn)}%")
                .viz("histogram", 210, mapOf("xLabel" to "Monthly return (%)", "yLabel" to "Months", "xUnit" to "%",
                    "bins" to bins(monthly, lo, hi, ((hi - lo) / 2).toInt().coerceAtLeast(1)) { _, x1 -> x1 <= 0 },
                    "markers" to listOfNotNull(mUp.takeIf { it.isNotEmpty() }?.let { mapOf("x" to r2(it.average()), "label" to "Avg up", "color" to "green") },
                        mDn.takeIf { it.isNotEmpty() }?.let { mapOf("x" to r2(it.average()), "label" to "Avg down", "color" to "red") })),
                    "Calendar-month returns (x, %, in 2-point bins) by number of months (y). Red: losing months; dashed: the average up and down month.")
                .stats("Monthly win rate" to "${f1(moWin)}%", "Daily win rate" to "${f1(winPct)}%", "Day payoff (up ÷ down)" to "${f2(avgUp / avgDn)}×",
                    "Avg up / down month" to "${mUp.takeIf { it.isNotEmpty() }?.let { N.pct(it.average()) } ?: "—"} / ${mDn.takeIf { it.isNotEmpty() }?.let { N.pct(it.average()) } ?: "—"}", "Sessions" to "${r.size}")
                .sources(TechFeed.SOURCE).pills("/kelly $label", "/seasonality $label", "/gapcheck $label")
                .json("$label closed higher in ${mUp.size} of ${monthly.size} months (${f1(moWin)}%) and on ${f1(winPct)}% of days; the average up day was +${f2(avgUp)}% vs −${f2(avgDn)}% for a down day.")
        },

        // 30. /cagrbench — CAGR against the Nifty 50 and gold in rupees
        stockFeature("cagrbench", "5-year CAGR against Nifty 50 and gold in rupees, with the growth of ₹100 in each", "5y",
            "Daily closes over 5 years (quote feed): the stock, the Nifty 50 (^NSEI), and gold in rupees = COMEX gold futures (GC=F, US$/oz) × USD/INR. CAGR uses the actual first and last dates.",
            listOf(stockVisual("multiline", "Growth of ₹100: stock vs Nifty 50 vs gold", Family.COMPARISON,
                "Compare what ₹100 in a stock, the Nifty 50 or gold became over five years", "Whether the stock beat the market and gold",
                "cagr", "benchmark", "vs nifty", "vs gold", "compounding"),
                stockVisual("block:bars", "CAGR: stock, Nifty 50 & gold", Family.COMPARISON, "Rank the stock's yearly compounding against the market and gold", "Which asset compounded fastest"))) {
            val start = s.dates.first()
            val nifty = TechFeed.bars(f.chart(TechFeed.NIFTY.feed, "5y", "1d"))?.s?.let { trim(it, 60) }
            val gold = Series.parse(f.chart("GC=F", "5y", "1d")); val fx = Series.parse(f.chart("USDINR=X", "5y", "1d"))
            val goldInr = if (gold != null && fx != null) gold.dates.indices.mapNotNull { i ->
                if (gold.dates[i].isBefore(start.minusDays(7))) return@mapNotNull null
                TechMath.closeAt(fx.dates, fx.close, gold.dates[i], 0)?.let { gold.dates[i] to gold.close[i] * it }
            } else emptyList()
            val yrs = years(s); val stockCagr = Quant.cagr(s.close.first(), s.last, yrs)
            val niftyCagr = nifty?.takeIf { it.size > 1 }?.let { Quant.cagr(it.close.first(), it.last, years(it)) }
            val goldCagr = goldInr.takeIf { it.size > 1 }?.let { Quant.cagr(it.first().second, it.last().second, ChronoUnit.DAYS.between(it.first().first, it.last().first) / 365.25) }
            val idx = TechFeed.thin(s.size, 260)
            fun rebased(dates: List<LocalDate>, close: List<Double>): List<Double?> {
                val base = TechMath.closeAt(dates, close, start, 7) ?: return idx.map { null }
                return idx.map { i -> TechMath.closeAt(dates, close, s.dates[i], 0)?.let { r2(it / base * 100) } }
            }
            val series = listOfNotNull(mapOf("name" to label, "v" to idx.map { r2(s.close[it] / s.close.first() * 100) }, "color" to "blue"),
                nifty?.let { mapOf("name" to "Nifty 50", "v" to rebased(it.dates, it.close), "color" to "saffron") },
                goldInr.takeIf { it.size > 1 }?.let { g -> mapOf("name" to "Gold (₹)", "v" to rebased(g.map { it.first }, g.map { it.second }), "color" to "green") })
            val alpha = niftyCagr?.let { stockCagr - it }
            Card("${label} · CAGR vs Nifty 50 & gold", if ((alpha ?: 0.0) >= 0) "green" else "saffron")
                .headline("${N.pct(stockCagr)}/yr over ${f1(yrs)} yrs", listOfNotNull(niftyCagr?.let { "Nifty 50 ${N.pct(it)}/yr" }, goldCagr?.let { "gold ${N.pct(it)}/yr" }).joinToString(" · ").ifEmpty { "Benchmarks unavailable right now" },
                    alpha?.let { N.tone(it) } ?: "")
                .viz("multiline", 240, mapOf("t" to idx.map { s.dates[it].toString() }, "series" to series, "base" to 100, "yLabel" to "Value of ₹100", "xLabel" to "Date"),
                    "What ₹100 put into each on ${TechFeed.day(start)} was worth on each date (price only, dividends not included). Gold is COMEX gold converted to rupees.")
                .bars("Yearly compounding (CAGR, %)", listOfNotNull(Card.Bar(label, stockCagr, N.pct(stockCagr)), niftyCagr?.let { Card.Bar("Nifty 50", it, N.pct(it)) },
                    goldCagr?.let { Card.Bar("Gold (₹)", it, N.pct(it)) }), "%")
                .sources(TechFeed.SOURCE).pills("/deepcompare $label NIFTY", "/sortino $label", "/stockbeta $label", "/gold")
                .json("$label compounded at ${N.pct(stockCagr)}/yr over ${f1(yrs)} years" + (niftyCagr?.let { " vs the Nifty 50's ${N.pct(it)}/yr" } ?: "") +
                    (goldCagr?.let { " and gold's ${N.pct(it)}/yr in rupees" } ?: "") + " (price only).")
        },
    )

    private fun stockFeature(id: String, help: String, range: String, method: String, visuals: List<Visual>, numbers: Boolean = false, build: suspend Ctx.() -> String): Feature = object : Feature {
        override val id = id; override val usage = "/$id INFY"; override val help = help; override val group = Group.STOCK
        override val method = method; override val visuals = visuals
        override suspend fun run(arg: String, f: Fetch): String {
            val parts = arg.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }
            val nums = if (numbers) parts.reversed().takeWhile { it.toDoubleOrNull() != null }.reversed().map { it.toDouble() } else emptyList()
            val sym = TechFeed.resolve(parts.dropLast(nums.size).joinToString(" "), f) ?: return TechFeed.which(usage)
            val json = TechFeed.chart(f, sym, range, "1d")
            val b = TechFeed.bars(json) ?: return TechFeed.noData(sym, usage)
            return Ctx(sym, TechFeed.Bars(trim(b.s, months(range)), b.live), f, json, nums).build()
        }
    }
}

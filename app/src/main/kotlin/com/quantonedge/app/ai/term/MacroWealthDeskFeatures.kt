package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * Cross-asset macro reads, relative-strength ratios, Indian tax and wealth calculators, portfolio guardrails and
 * the command directory (`/deskindex`). Market cards use quote-feed or on-phone NSE history only; calculators use
 * what the user typed, and print every assumption they add.
 */
object MacroWealthDeskFeatures {
    private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)
    private fun f2(v: Double) = String.format(Locale.US, "%.2f", v)
    private fun fmtCr(v: Double) = when { abs(v) >= 1e7 -> "₹${f2(v / 1e7)} Cr"; abs(v) >= 1e5 -> "₹${f1(v / 1e5)} L"; else -> N.inr(v) }
    private fun nums(s: String) = Regex("""\d+(?:\.\d+)?""").findAll(s.replace(",", "")).mapNotNull { it.value.toDoubleOrNull() }.toList()
    private fun example(given: Boolean, usage: String) = if (given) "" else "No figures were typed, so this is an example ($usage). "
    private fun pctOrDash(v: Double?) = v?.let { N.pct(it) } ?: "—"
    private const val FEED_DOWN = "from the quote feed right now. Try again in a minute."

    private suspend fun load(f: Fetch, symbols: List<String>): List<TechFeed.Bars?> =
        coroutineScope { symbols.map { s -> async { TechFeed.bars(f.chart(s, "1y", "1d")) } }.awaitAll() }

    /** Two series on the days both have a close. */
    private class Both(val dates: List<LocalDate>, val a: List<Double>, val b: List<Double>)
    private fun both(x: Series, y: Series): Both {
        val other = y.dates.zip(y.close).toMap()
        val keep = x.dates.indices.filter { x.dates[it] in other }
        return Both(keep.map { x.dates[it] }, keep.map { x.close[it] }, keep.map { other.getValue(x.dates[it]) })
    }
    private fun ago(dates: List<LocalDate>, v: List<Double>, months: Long) = TechMath.closeAt(dates, v, dates.last().minusMonths(months), 10)
    /** Change (%) from the close [months] before the last bar; null when the series does not reach back that far. */
    private fun since(dates: List<LocalDate>, v: List<Double>, months: Long) = ago(dates, v, months)?.takeIf { it != 0.0 }?.let { (v.last() / it - 1) * 100 }
    private fun rebase(v: List<Double>, keep: List<Int>) = keep.map { TechMath.r2(v[it] / v.first() * 100) }

    // ---- income-tax rules used by /regime80c and /cashpark (Finance Act 2025 slabs, individuals under 60) ----
    private const val CESS = 0.04
    private const val NEW_STD = 75_000.0
    private const val OLD_STD = 50_000.0
    private const val NEW_REBATE_UPTO = 12_00_000.0
    private const val OLD_REBATE_UPTO = 5_00_000.0
    private val NEW_SLABS = listOf(4_00_000.0 to 0.0, 8_00_000.0 to 0.05, 12_00_000.0 to 0.10, 16_00_000.0 to 0.15, 20_00_000.0 to 0.20, 24_00_000.0 to 0.25, Double.MAX_VALUE to 0.30)
    private val OLD_SLABS = listOf(2_50_000.0 to 0.0, 5_00_000.0 to 0.05, 10_00_000.0 to 0.20, Double.MAX_VALUE to 0.30)
    private fun slabTax(taxable: Double, slabs: List<Pair<Double, Double>>): Double {
        var prev = 0.0; var tax = 0.0
        for ((cap, rate) in slabs) { if (taxable > prev) tax += (minOf(taxable, cap) - prev) * rate; prev = cap }
        return tax
    }
    private fun surcharge(taxable: Double, new: Boolean) = when { taxable > 5e7 -> if (new) 0.25 else 0.37; taxable > 2e7 -> 0.25; taxable > 1e7 -> 0.15; taxable > 5e6 -> 0.10; else -> 0.0 }
    /** New-regime tax on a salary: standard deduction, slabs, the Section 87A rebate with its marginal relief, surcharge and cess. */
    private fun taxNew(salary: Double): Double {
        val t = (salary - NEW_STD).coerceAtLeast(0.0)
        if (t <= NEW_REBATE_UPTO) return 0.0
        return minOf(slabTax(t, NEW_SLABS), t - NEW_REBATE_UPTO) * (1 + surcharge(t, true)) * (1 + CESS)
    }
    private fun taxOld(salary: Double, deductions: Double): Double {
        val t = (salary - OLD_STD - deductions).coerceAtLeast(0.0)
        if (t <= OLD_REBATE_UPTO) return 0.0
        return slabTax(t, OLD_SLABS) * (1 + surcharge(t, false)) * (1 + CESS)
    }

    /** Yearly money-weighted return (%) of dated cash flows (money in negative, value out positive); null if it cannot be bracketed. */
    private fun xirr(flows: List<Pair<LocalDate, Double>>): Double? {
        val t0 = flows.first().first
        fun npv(r: Double) = flows.sumOf { (d, cf) -> cf / (1 + r).pow(ChronoUnit.DAYS.between(t0, d) / 365.0) }
        var lo = -0.95; var hi = 5.0
        if (npv(lo) * npv(hi) > 0) return null
        repeat(80) { val mid = (lo + hi) / 2; if (npv(lo) * npv(mid) <= 0) hi = mid else lo = mid }
        return (lo + hi) / 2 * 100
    }

    private val yieldCurve: Feature = object : Feature {
        override val id = "yieldcurve"; override val usage = "/yieldcurve"; override val group = Group.MACRO
        override val help = "US Treasury yield curve (3M, 5Y, 10Y, 30Y) now vs a year ago, and the 10Y–3M spread"
        override val method = "Quote-feed daily yields for the 13-week bill (^IRX) and the 5-, 10- and 30-year Treasuries (^FVX, ^TNX, ^TYX) over one year. The curve is each maturity's latest close against its close six and twelve months earlier; the spread is the 10-year minus the 13-week yield on every day both were quoted."
        override val visuals = listOf(
            Visual("curve", "US Treasury yield curve, now vs a year ago", Family.MACRO, "See whether short or long US rates are higher and how the whole curve moved in a year", "Is the curve inverted, flat or steepening",
                keywords = listOf("yield curve", "treasury", "inversion", "bond yields", "us rates")),
            Visual("oscillator", "US 10-year minus 3-month spread, 1 year", Family.MACRO, "Track day by day how the gap between long and short US yields has changed", "Is an inversion deepening or healing",
                keywords = listOf("term spread", "10y 3m", "inversion", "recession signal")),
            Visual("block:table", "US yields by maturity with 6- and 12-month change", Family.MACRO, "Read each maturity's yield and how many basis points it moved", "Which end of the curve moved most"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val tenors = listOf(Triple("^IRX", 0.25, "3-month bill"), Triple("^FVX", 5.0, "5-year note"), Triple("^TNX", 10.0, "10-year note"), Triple("^TYX", 30.0, "30-year bond"))
            val got = tenors.zip(load(f, tenors.map { it.first })).mapNotNull { (t, b) -> b?.let { t to it.s } }
            val ten = got.firstOrNull { it.first.first == "^TNX" }?.second
            if (ten == null || got.size < 2) return Card.error("Could not load US Treasury yields $FEED_DOWN")
            val bill = got.firstOrNull { it.first.first == "^IRX" }?.second
            val gap = bill?.let { both(ten, it) }?.takeIf { it.dates.size >= 20 }
            val spreads = gap?.let { g -> g.a.indices.map { g.a[it] - g.b[it] } }
            val spread = spreads?.last(); val spreadThen = spreads?.first()
            val signed = { v: Double -> String.format(Locale.US, "%+.2f", v) }
            val shape = when { spread == null -> "Curve"; spread < 0 -> "Inverted"; spread < 0.5 -> "Flat"; else -> "Upward-sloping" }
            val read = when { spread == null -> "The 3-month bill is not on the feed just now, so the spread cannot be measured."
                spread < 0 -> "Short rates are above long rates."; spread < 0.5 -> "Less than half a point separates 3 months and 10 years."; else -> "Long rates are above short rates." }
            fun series(name: String, color: String, months: Long?) = mapOf("name" to name, "color" to color,
                "points" to got.mapNotNull { (t, s) -> (if (months == null) s.last else ago(s.dates, s.close, months))?.let { listOf(t.second, TechMath.r2(it)) } })
            val asOf = TechFeed.day(ten.dates.last())
            val c = Card("US Treasury yield curve · $asOf", if (spread != null && spread < 0) "saffron" else "blue")
                .headline("US 10-year ${f2(ten.last)}%" + (spread?.let { " · 10Y–3M ${signed(it)} pts" } ?: ""), "$shape. $read", if (spread != null && spread < 0) "warn" else "")
                .viz("curve", 215, mapOf("xLabel" to "Maturity (years)", "yLabel" to "Yield (%)", "yFmt" to "pct",
                    "series" to listOf(series("Now", "blue", null), series("6 months ago", "saffron", 6), series("1 year ago", "violet", 12))),
                    "Yield (%) at each maturity from 3 months to 30 years: today's curve against the same curve six and twelve months ago. Tap a maturity to read it.")
            if (gap != null && spreads != null) {
                val keep = TechFeed.thin(gap.dates.size, 130)
                c.viz("oscillator", 190, mapOf("t" to keep.map { gap.dates[it].toString() }, "line" to keep.map { TechMath.r2(spreads[it]) }, "name" to "10-year minus 3-month", "color" to "blue",
                    "digits" to 2, "yLabel" to "Spread (% points)", "xLabel" to "Date", "thresholds" to listOf(mapOf("value" to 0, "label" to "Below 0 = inverted"))),
                    "The 10-year yield minus the 3-month yield, in percentage points, on each day of the past year. Under zero the curve is inverted.")
            }
            return c.table("Yields by maturity", listOf("Maturity", "Yield", "6 months", "1 year"), got.map { (t, s) ->
                val six = ago(s.dates, s.close, 6); val year = ago(s.dates, s.close, 12)
                Card.TableRow(listOf(t.third, "${f2(s.last)}%", six?.let { GlobalYieldsFeature.bp(it, s.last) } ?: "—", year?.let { GlobalYieldsFeature.bp(it, s.last) } ?: "—"),
                    listOf("", "blue", six?.let { N.tone(s.last - it) } ?: "", year?.let { N.tone(s.last - it) } ?: ""), highlight = t.first == "^TNX")
            }).note("Yields are quote-feed closes and can be delayed. 100 basis points (bp) = 1 percentage point. The short end is the 13-week bill, the only bill the feed carries.")
                .sources(TechFeed.SOURCE).pills("/yields", "/dollarpulse", "/riskon", "/fx")
                .json("US Treasury yields at the close of $asOf: " + got.joinToString(", ") { (t, s) -> "${t.third} ${f2(s.last)}%" } + "." +
                    (if (spread != null && spreadThen != null) " The 10-year minus 3-month spread is ${signed(spread)} percentage points (${signed(spreadThen)} a year ago): $shape. $read" else "") + " Source: ${TechFeed.SOURCE}.")
        }
    }

    private val crudeInr: Feature = object : Feature {
        override val id = "crudeinr"; override val usage = "/crudeinr"; override val group = Group.MACRO
        override val help = "Brent crude priced in rupees per barrel, and whether oil or the rupee moved it"
        override val method = "Quote-feed daily closes of Brent crude futures (BZ=F, dollars a barrel) and USD/INR for one year. Brent in rupees is the two multiplied on each day both were quoted. It is the benchmark in rupees, not the Indian crude basket or a landed price with freight and duties."
        override val visuals = listOf(
            Visual("history", "Brent crude in rupees per barrel, 1 year", Family.CROSS_ASSET, "See what a barrel of Brent costs in rupees and how that changed over a year", "Is India's oil cost rising or easing",
                keywords = listOf("crude", "brent", "oil price", "rupee", "barrel")),
            Visual("multiline", "Brent in dollars, the rupee and Brent in rupees", Family.CROSS_ASSET, "Separate the oil move from the currency move behind the rupee price of crude", "Did oil or the rupee drive the change",
                keywords = listOf("crude", "usdinr", "oil import", "currency effect")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val (brent, fx) = load(f, listOf("BZ=F", "USDINR=X"))
            if (brent == null || fx == null) return Card.error("Could not load Brent crude or USD/INR $FEED_DOWN")
            val p = both(brent.s, fx.s)
            if (p.dates.size < 30) return Card.error("Brent and USD/INR have too few common days on the feed right now.")
            val inr = p.a.indices.map { p.a[it] * p.b[it] }
            fun chg(v: List<Double>) = (v.last() / v.first() - 1) * 100
            val cInr = chg(inr); val cOil = chg(p.a); val cFx = chg(p.b)
            val driver = if (abs(cOil) >= abs(cFx)) "mostly the oil price" else "mostly the rupee"
            val keep = TechFeed.thin(p.dates.size, 130); val asOf = TechFeed.day(p.dates.last())
            return Card("Brent crude in rupees · 1 year to $asOf", "blue")
                .headline("₹${N.num(inr.last(), 0)} a barrel", "Brent $${f2(p.a.last())} × ₹${f2(p.b.last())} per dollar · 1 year ${N.pct(cInr)}, $driver", N.tone(cInr))
                .viz("history", 200, mapOf("yLabel" to "Brent (₹ per barrel)", "points" to keep.map { mapOf("t" to p.dates[it].toString(), "c" to TechMath.r2(inr[it])) }),
                    "Brent crude in rupees per barrel (dollar price × USD/INR), daily for one year, with its high and low marked.")
                .viz("multiline", 210, mapOf("t" to keep.map { p.dates[it].toString() }, "base" to 100, "yLabel" to "First day = 100", "xLabel" to "Date", "series" to listOf(
                    mapOf("name" to "Brent ($)", "v" to rebase(p.a, keep), "color" to "saffron"), mapOf("name" to "USD/INR", "v" to rebase(p.b, keep), "color" to "pink"), mapOf("name" to "Brent (₹)", "v" to rebase(inr, keep), "color" to "blue"))),
                    "All three rebased to 100 a year ago: the rupee price of Brent is the dollar price moved by the exchange rate.")
                .table("What moved it · 1 year", listOf("", "A year ago", "Now", "Change"), listOf(
                    Card.TableRow(listOf("Brent ($/bbl)", "$${f2(p.a.first())}", "$${f2(p.a.last())}", N.pct(cOil)), listOf("", "", "", N.tone(cOil))),
                    Card.TableRow(listOf("USD/INR", "₹${f2(p.b.first())}", "₹${f2(p.b.last())}", N.pct(cFx)), listOf("", "", "", N.tone(cFx))),
                    Card.TableRow(listOf("Brent (₹/bbl)", "₹${N.num(inr.first(), 0)}", "₹${N.num(inr.last(), 0)}", N.pct(cInr)), listOf("", "", "", N.tone(cInr)), highlight = true)))
                .note("Costlier crude in rupees raises input costs for oil marketers, paints, tyres and airlines and widens the import bill; cheaper crude does the reverse. This is Brent, not the Indian basket.")
                .sources(TechFeed.SOURCE).pills("/commodities", "/fx", "/dollarpulse", "/riskon")
                .json("Brent crude is ₹${N.num(inr.last(), 0)} a barrel at the close of $asOf ($${f2(p.a.last())} × ₹${f2(p.b.last())} per dollar). Over one year it moved ${N.pct(cInr)} in rupees: Brent ${N.pct(cOil)} in dollars and USD/INR ${N.pct(cFx)}. Source: ${TechFeed.SOURCE}.")
        }
    }

    private val dollarPulse: Feature = object : Feature {
        override val id = "dollarpulse"; override val usage = "/dollarpulse"; override val group = Group.MACRO
        override val help = "US dollar index (DXY) against USD/INR: is the rupee's move the dollar's or India's own"
        override val method = "Quote-feed daily closes of the US dollar index (DX-Y.NYB) and USD/INR for one year, on the days both were quoted, rebased to 100. Changes over 1, 3, 6 and 12 months are measured from the close that many months before the latest one."
        override val visuals = listOf(
            Visual("multiline", "Dollar index vs USD/INR, rebased, 1 year", Family.CROSS_ASSET, "See whether the rupee is weakening with a strong dollar or on its own", "Is rupee pressure global or India-specific",
                keywords = listOf("dxy", "dollar index", "usdinr", "rupee", "currency")),
            Visual("block:table", "Dollar and rupee moves over 1 to 12 months", Family.CROSS_ASSET, "Compare the dollar's move with the rupee's over four horizons", "Over which horizon the rupee diverged from the dollar"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val (dxy, inr) = load(f, listOf("DX-Y.NYB", "USDINR=X"))
            if (dxy == null || inr == null) return Card.error("Could not load the dollar index or USD/INR $FEED_DOWN")
            val p = both(dxy.s, inr.s)
            if (p.dates.size < 30) return Card.error("The dollar index and USD/INR have too few common days on the feed right now.")
            val horizons = listOf(1L to "1 month", 3L to "3 months", 6L to "6 months", 12L to "1 year")
            val moves = horizons.map { (m, name) -> Triple(name, since(p.dates, p.a, m), since(p.dates, p.b, m)) }
            val d6 = moves[2].second; val i6 = moves[2].third
            val read = when {
                d6 == null || i6 == null -> "Six months of history are not on the feed yet."
                i6 > 0 && i6 > d6 + 1 -> "The rupee has fallen more than the dollar has risen: the pressure is India's own."
                i6 > 0 && d6 > 0 -> "The rupee has weakened broadly in step with a stronger dollar."
                i6 <= 0 && d6 < 0 -> "The dollar has softened and the rupee has gained with it."
                i6 <= 0 -> "The rupee has held firm even though the dollar rose."
                else -> "The rupee has weakened although the dollar itself fell."
            }
            val keep = TechFeed.thin(p.dates.size, 130); val asOf = TechFeed.day(p.dates.last())
            return Card("Dollar and rupee · 1 year to $asOf", "blue")
                .headline("DXY ${f2(p.a.last())} · USD/INR ₹${f2(p.b.last())}", "6 months: dollar index ${pctOrDash(d6)}, USD/INR ${pctOrDash(i6)}. $read")
                .viz("multiline", 215, mapOf("t" to keep.map { p.dates[it].toString() }, "base" to 100, "yLabel" to "First day = 100", "xLabel" to "Date", "series" to listOf(
                    mapOf("name" to "Dollar index (DXY)", "v" to rebase(p.a, keep), "color" to "saffron"), mapOf("name" to "USD/INR", "v" to rebase(p.b, keep), "color" to "blue"))),
                    "Both rebased to 100 a year ago. A rising USD/INR line is a weaker rupee; when it climbs faster than the dollar index, the weakness is the rupee's own.")
                .table("Change by horizon", listOf("Over", "Dollar index", "USD/INR", "Rupee vs dollar index"), moves.map { (name, d, i) ->
                    val diff = if (d != null && i != null) i - d else null
                    Card.TableRow(listOf(name, pctOrDash(d), pctOrDash(i), diff?.let { (if (it > 0) "weaker by " else "stronger by ") + f1(abs(it)) + " pts" } ?: "—"),
                        listOf("", d?.let { N.tone(it) } ?: "", i?.let { N.tone(it) } ?: "", diff?.let { if (it > 0) "warn" else "blue" } ?: ""))
                })
                .note("The dollar index measures the dollar against six major currencies; the rupee is not one of them. A stronger dollar usually goes with tighter foreign flows into emerging markets.")
                .sources(TechFeed.SOURCE).pills("/fiidii", "/itfx", "/yieldcurve", "/fx")
                .json("At the close of $asOf the dollar index is ${f2(p.a.last())} and USD/INR is ₹${f2(p.b.last())}. " +
                    moves.joinToString("; ") { (name, d, i) -> "$name: DXY ${pctOrDash(d)}, USD/INR ${pctOrDash(i)}" } + ". $read Source: ${TechFeed.SOURCE}.")
        }
    }

    private val riskOn: Feature = object : Feature {
        override val id = "riskon"; override val usage = "/riskon"; override val group = Group.MACRO
        override val help = "Risk-on or risk-off: 1-month moves of Nifty, S&P 500, gold, US VIX and Bitcoin"
        override val method = "Quote-feed daily closes for one year of Nifty 50, S&P 500, gold futures, the US VIX and Bitcoin; each move is from the close one (or three) months before the latest. Score: +1 for Nifty, S&P 500 or Bitcoin up more than 1% in a month, −1 if down more than 1%; +1 if the VIX fell more than 2%, −1 if it rose more than 5%. Risk-on at +2 or more, risk-off at −2 or less. Gold is shown but not scored."
        override val visuals = listOf(
            Visual("divbars", "1-month moves across risk assets", Family.CROSS_ASSET, "See in one glance which of equities, gold, volatility and crypto rose or fell this month", "Is money moving toward risk or away from it",
                keywords = listOf("risk on", "risk off", "cross asset", "vix", "bitcoin", "gold")),
            Visual("block:verdict", "Risk-on or risk-off verdict with its score", Family.CROSS_ASSET, "Read the one-line regime call and the assets behind it", "Whether the month's tape is risk-seeking or defensive"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val syms = listOf("^NSEI" to "Nifty 50", "^GSPC" to "S&P 500", "GC=F" to "Gold", "^VIX" to "US VIX", "BTC-USD" to "Bitcoin")
            class Move(val name: String, val m1: Double, val m3: Double?, val asOf: LocalDate)
            val moves = syms.zip(load(f, syms.map { it.first })).mapNotNull { (s, b) ->
                val x = b?.s ?: return@mapNotNull null
                Move(s.second, since(x.dates, x.close, 1) ?: return@mapNotNull null, since(x.dates, x.close, 3), x.dates.last())
            }
            if (moves.size < 3) return Card.error("Could not load enough cross-asset prices $FEED_DOWN")
            fun vote(m: Move) = when (m.name) {
                "Nifty 50", "S&P 500", "Bitcoin" -> if (m.m1 > 1.0) 1 else if (m.m1 < -1.0) -1 else 0
                "US VIX" -> if (m.m1 < -2.0) 1 else if (m.m1 > 5.0) -1 else 0
                else -> 0
            }
            val score = moves.sumOf { vote(it) }
            val regime = when { score >= 2 -> "Risk-on"; score <= -2 -> "Risk-off"; else -> "Mixed" }
            val tone = if (score >= 2) "up" else if (score <= -2) "down" else "warn"
            fun read(m: Move) = when { m.name == "Gold" -> "Not scored"; vote(m) > 0 -> "Risk-on"; vote(m) < 0 -> "Risk-off"; else -> "Neutral" }
            val asOf = TechFeed.day(moves.maxOf { it.asOf })
            return Card("Cross-asset risk barometer · 1 month to $asOf", if (score >= 2) "green" else if (score <= -2) "red" else "blue")
                .headline("$regime · score ${if (score > 0) "+" else ""}$score", moves.joinToString(" · ") { "${it.name} ${N.pct(it.m1)}" }, tone)
                .viz("divbars", 60 + moves.size * 30, mapOf("unit" to "%", "digits" to 1, "xLabel" to "1-month change (%)", "yLabel" to "Asset", "legend" to listOf("Rose", "Fell"),
                    "items" to moves.map { mapOf("label" to it.name, "value" to TechMath.r2(it.m1), "note" to (it.m3?.let { v -> "3 months ${N.pct(v)}" } ?: "")) }),
                    "Price change over the past month, in percent. A falling VIX and rising equities and Bitcoin point to risk appetite; the reverse to caution.")
                .verdict("Risk regime", regime, tone, "Score ${if (score > 0) "+" else ""}$score from ${moves.count { it.name != "Gold" }} scored assets (risk-on at +2 or more, risk-off at −2 or less).",
                    moves.map { Card.VerdictItem(it.name, "${N.pct(it.m1)} · ${read(it)}", if (vote(it) > 0) "up" else if (vote(it) < 0) "down" else "") })
                .table("Scorecard", listOf("Asset", "1 month", "3 months", "Read"), moves.map {
                    Card.TableRow(listOf(it.name, N.pct(it.m1), pctOrDash(it.m3), read(it)), listOf("", N.tone(it.m1), it.m3?.let { v -> N.tone(v) } ?: "", if (vote(it) > 0) "up" else if (vote(it) < 0) "down" else ""))
                })
                .sources(TechFeed.SOURCE).pills("/global", "/vix", "/yieldcurve", "/dollarpulse", "/globalcorr")
                .json("Cross-asset regime over one month to $asOf: $regime (score $score). " + moves.joinToString(", ") { "${it.name} ${N.pct(it.m1)}" } + ". Source: ${TechFeed.SOURCE}.")
        }
    }

    private val globalCorr: Feature = object : Feature {
        override val id = "globalcorr"; override val usage = "/globalcorr"; override val group = Group.MACRO
        override val help = "Nifty 50 1-year return correlation against S&P 500, Nasdaq, Nikkei, Gold & Brent"
        override val method = "Quote-feed daily closes for one year of Nifty 50 and each market, on the days both traded. Correlation (r) is Pearson's, of daily returns: same day, and of Nifty's return with the other market's return on its previous session (US markets close after India). The rolling line is the same-day r over each trailing 60 common sessions."
        override val visuals = listOf(
            Visual("divbars", "Nifty 50 correlation with global markets", Family.CROSS_ASSET, "See which overseas markets and commodities Nifty's daily moves have followed this year", "Which global market to watch for Nifty's next move",
                keywords = listOf("correlation", "global", "s&p 500", "nasdaq", "nikkei", "diversification")),
            Visual("oscillator", "Rolling 60-day correlation with the closest market", Family.CROSS_ASSET, "Check whether Nifty's link with its closest overseas market is tightening or loosening", "Is the link strong enough right now to rely on",
                keywords = listOf("rolling correlation", "decoupling", "linkage")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val peers = listOf("^GSPC" to "S&P 500", "^IXIC" to "Nasdaq", "^N225" to "Nikkei 225", "GC=F" to "Gold", "BZ=F" to "Brent crude")
            val got = load(f, listOf("^NSEI") + peers.map { it.first })
            val nifty = got.first()?.s ?: return Card.error("Could not load Nifty 50 $FEED_DOWN")
            class Link(val name: String, val same: Double, val lead: Double, val days: Int, val dates: List<LocalDate>, val rn: List<Double>, val rp: List<Double>)
            val links = peers.zip(got.drop(1)).mapNotNull { (peer, b) ->
                val p = both(nifty, b?.s ?: return@mapNotNull null)
                if (p.dates.size < 60) return@mapNotNull null
                val rn = p.a.zipWithNext { x, y -> y / x - 1 }; val rp = p.b.zipWithNext { x, y -> y / x - 1 }
                Link(peer.second, Quant.correlation(rn, rp), Quant.correlation(rn.drop(1), rp.dropLast(1)), p.dates.size, p.dates.drop(1), rn, rp)
            }.sortedByDescending { abs(it.same) }
            if (links.isEmpty()) return Card.error("Could not load the overseas markets $FEED_DOWN")
            val top = links.first()
            val roll = (60..top.rn.size).map { top.dates[it - 1] to Quant.correlation(top.rn.subList(it - 60, it), top.rp.subList(it - 60, it)) }
            val c = Card("Nifty 50 and the world · 1 year to ${TechFeed.day(nifty.dates.last())}", "blue")
                .headline("Closest link: ${top.name}, r = ${f2(top.same)}", "Correlation of daily returns over ${top.days} common sessions; 1 = moves together, 0 = unrelated, −1 = opposite")
                .viz("divbars", 62 + links.size * 30, mapOf("unit" to "", "digits" to 2, "xLabel" to "Correlation with Nifty 50 (r)", "yLabel" to "Market", "legend" to listOf("Moves with Nifty", "Moves against"),
                    "items" to links.map { mapOf("label" to it.name, "value" to TechMath.r2(it.same), "note" to "previous session r ${f2(it.lead)}") }),
                    "Pearson correlation of same-day daily returns with Nifty 50 over one year. Longer bars mean the market and Nifty have moved together more often.")
            if (roll.size >= 20) {
                val keep = TechFeed.thin(roll.size, 130)
                c.viz("oscillator", 190, mapOf("t" to keep.map { roll[it].first.toString() }, "line" to keep.map { TechMath.r2(roll[it].second) }, "name" to "Nifty 50 vs ${top.name}", "color" to "blue",
                    "min" to -1, "max" to 1, "digits" to 2, "yLabel" to "60-day correlation (r)", "xLabel" to "Date", "thresholds" to listOf(mapOf("value" to 0, "label" to "0 = unrelated"))),
                    "Same-day correlation of Nifty 50 with ${top.name} over each trailing 60 common sessions: how the link has tightened or loosened through the year.")
            }
            return c.table("Correlation with Nifty 50", listOf("Market", "Same day", "Its previous session", "Days"), links.map {
                Card.TableRow(listOf(it.name, f2(it.same), f2(it.lead), "${it.days}"), listOf("", N.tone(it.same), N.tone(it.lead), ""), highlight = it === top)
            }).note("Same-day figures understate the pull of US markets, which close after India; the previous-session column pairs Nifty's day with the US session before it. Correlation describes the past year and can change.")
                .sources(TechFeed.SOURCE).pills("/usindia", "/emvsindia", "/riskon", "/global")
                .json("Nifty 50 one-year correlation of daily returns: " + links.joinToString(", ") { "${it.name} r=${f2(it.same)} (previous session ${f2(it.lead)})" } + ". Closest link ${top.name}. Source: ${TechFeed.SOURCE}.")
        }
    }

    private val fire: Feature = object : Feature {
        override val id = "fire"; override val usage = "/fire 100000"; override val group = Group.TOOLS; override val needsWeb = false
        override val help = "FIRE corpus for your monthly spend at 25×, 30× and 40×, growing with inflation (monthly ₹ [inflation%])"
        override val method = "Arithmetic on the monthly spend typed: yearly spend × 25, 30 and 40 (withdrawal rates of 4%, 3.3% and 2.5%), each raised every year by the inflation rate typed, or an assumed 6% when none is given. The portfolio line, when Kite is connected, is the current value of your holdings and stays on the phone."
        override val visuals = listOf(
            Visual("balance", "FIRE corpus needed by year, three withdrawal rules", Family.WEALTH, "See how large a retirement corpus your spending needs today and how inflation raises it each year you wait", "How much to build before stopping work",
                arg = "100000", keywords = listOf("fire", "retire early", "financial independence", "corpus", "4% rule")),
            Visual("block:table", "FIRE corpus by withdrawal rule, now and later", Family.WEALTH, "Compare the 25×, 30× and 40× targets today, in 10 and in 20 years", "Which withdrawal rule to plan around", arg = "100000"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val monthly = ns.firstOrNull() ?: 1_00_000.0
            if (monthly < 1_000 || monthly > 1e8) return Card.error("Type your monthly spending in rupees, e.g. $usage (and, if you like, an inflation rate: /fire 100000 7).")
            val infl = ns.getOrNull(1)?.takeIf { it in 0.0..15.0 }
            val g = (infl ?: 6.0) / 100; val annual = monthly * 12
            val rules = listOf(Triple(25, "25× · 4% a year", "violet"), Triple(30, "30× · 3.3% a year", "blue"), Triple(40, "40× · 2.5% a year", "saffron"))
            fun need(mult: Int, year: Int) = annual * mult * (1 + g).pow(year)
            val mine = f.holdings.sumOf { it.current }
            val data = mutableMapOf<String, Any>("x" to "year", "unit" to "inr", "xLabel" to "Years from now", "yLabel" to "Corpus needed (₹)",
                "series" to rules.map { (m, name, col) -> mapOf("name" to name, "color" to col, "dashed" to (m != 30), "points" to (0..30).map { listOf(it, need(m, it).roundToLong()) }) })
            if (mine > 0) data["marker"] = mapOf("value" to mine.roundToLong(), "label" to "Your holdings ${fmtCr(mine)}")
            return Card("FIRE corpus · ₹${N.num(monthly, 0)} a month", "blue")
                .headline("${fmtCr(need(30, 0))} at 30× today", "₹${N.num(annual, 0)} a year of spending · ${fmtCr(need(30, 10))} if you stop in 10 years at ${f1(g * 100)}% inflation" +
                    (if (mine > 0) " · your holdings cover ${f1(mine * 100 / need(30, 0))}%" else ""))
                .viz("balance", 250, data, "Corpus needed (₹) if you stop work in that many years: yearly spending × 25, 30 or 40, raised by ${f1(g * 100)}% inflation a year. Tap a year to read all three.")
                .table("Corpus by withdrawal rule", listOf("Rule", "Today", "In 10 years", "In 20 years"), rules.map { (m, name, _) ->
                    Card.TableRow(listOf(name, fmtCr(need(m, 0)), fmtCr(need(m, 10)), fmtCr(need(m, 20))), listOf("", "blue", "", ""), highlight = m == 30)
                })
                .note(example(given, usage) + (if (infl == null) "Inflation is an assumed 6% a year; type your own as a second number. " else "") +
                    "25× is the classic 4% rule; 30× and 40× leave more room for long retirements and bad market years. This is arithmetic on your inputs, not a forecast.")
                .sources("Calculation on your inputs").pills("/montecarlo 15 50000", "/retire", "/glidepath 35", "/swp")
                .json("For spending of ₹${N.num(monthly, 0)} a month (₹${N.num(annual, 0)} a year), the corpus needed today is ${fmtCr(need(25, 0))} at 25×, ${fmtCr(need(30, 0))} at 30× and ${fmtCr(need(40, 0))} at 40×. " +
                    "At ${f1(g * 100)}% inflation${if (infl == null) " (assumed)" else ""} the 30× figure becomes ${fmtCr(need(30, 10))} in 10 years and ${fmtCr(need(30, 20))} in 20.")
        }
    }

    private val terGap: Feature = object : Feature {
        override val id = "tergap"; override val usage = "/tergap 25000 15"; override val group = Group.FUNDS; override val needsWeb = false
        override val help = "Direct vs regular plan: what a yearly cost gap takes from a SIP (sip years [return%] [gap%])"
        override val method = "Arithmetic on what is typed: a monthly SIP paid at the start of each month, grown at the yearly return typed (12% assumed if none) for the direct plan and at that return minus the cost gap typed (1 point assumed if none) for the regular plan. Both plans hold the same portfolio; only the cost differs."
        override val visuals = listOf(
            Visual("balance", "Direct vs regular plan corpus by year", Family.FUNDS, "See how a small yearly cost difference between two plans of one fund widens over a long SIP", "Whether the regular plan's extra cost is worth paying",
                arg = "25000 15", keywords = listOf("direct plan", "regular plan", "expense ratio", "commission", "ter")),
            Visual("block:table", "Cost of the regular plan at each milestone", Family.FUNDS, "Read both corpus figures and the gap every five years", "How much the cost gap takes by your horizon", arg = "25000 15"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val sip = ns.getOrNull(0) ?: 25_000.0
            val yrs = ns.getOrNull(1)?.roundToInt() ?: 15
            val gross = ns.getOrNull(2); val gap = ns.getOrNull(3)
            val r = gross ?: 12.0; val cost = gap ?: 1.0
            if (sip < 100 || sip > 1e8 || yrs !in 1..40 || r !in 1.0..30.0 || cost <= 0 || cost >= r) return Card.error("Type a monthly SIP and years, and if you like a yearly return and the cost gap in points — e.g. /tergap 25000 15 12 1.")
            fun fv(rate: Double, months: Int): Double { val m = rate / 1200; return sip * ((1 + m).pow(months) - 1) / m * (1 + m) }
            val direct = fv(r, yrs * 12); val regular = fv(r - cost, yrs * 12); val lost = direct - regular
            val marks = ((5..yrs step 5).toList() + yrs).distinct()
            return Card("Direct vs regular plan · ₹${N.num(sip, 0)} a month · $yrs years", "saffron")
                .headline("${fmtCr(lost)} less in the regular plan", "Direct ${fmtCr(direct)} at ${f1(r)}% vs regular ${fmtCr(regular)} at ${f1(r - cost)}% · ${f1(lost * 100 / direct)}% of the corpus", "warn")
                .viz("balance", 230, mapOf("x" to "year", "unit" to "inr", "xLabel" to "Years of SIP", "yLabel" to "Corpus (₹)", "series" to listOf(
                    mapOf("name" to "Direct plan", "color" to "blue", "points" to (0..yrs).map { listOf(it, fv(r, it * 12).roundToLong()) }),
                    mapOf("name" to "Regular plan", "color" to "saffron", "points" to (0..yrs).map { listOf(it, fv(r - cost, it * 12).roundToLong()) }))),
                    "Corpus (₹) by year for the same SIP in the two plans. The gap between the lines is the cost of the regular plan; it compounds, so it widens every year.")
                .table("Corpus at each milestone", listOf("After", "Direct", "Regular", "Gap"), marks.map { y ->
                    val d = fv(r, y * 12); val g = fv(r - cost, y * 12)
                    Card.TableRow(listOf("$y years", fmtCr(d), fmtCr(g), fmtCr(d - g)), listOf("", "blue", "", "warn"), highlight = y == yrs)
                })
                .note(example(given, usage) + (if (gross == null) "The ${f1(r)}% yearly return is an assumption. " else "") + (if (gap == null) "The 1-point cost gap is an assumption; a fund's two plans publish their own expense ratios. " else "") +
                    "A constant return is arithmetic, not a forecast.")
                .sources("Calculation on your inputs").pills("/amfi", "/sip ${sip.roundToLong()} ${f1(r)}% ${yrs}y", "/fundcompare", "/stepup")
                .json("A SIP of ₹${N.num(sip, 0)} a month for $yrs years grows to ${fmtCr(direct)} at ${f1(r)}% a year in the direct plan and ${fmtCr(regular)} at ${f1(r - cost)}% in the regular plan: " +
                    "a ${f1(cost)}-point yearly cost gap takes ${fmtCr(lost)} (${f1(lost * 100 / direct)}% of the corpus). Return and gap are ${if (gross == null || gap == null) "assumed" else "as typed"}.")
        }
    }

    private val cashPark: Feature = object : Feature {
        override val id = "cashpark"; override val usage = "/cashpark 1000000"; override val group = Group.FUNDS; override val needsWeb = false
        override val help = "Parking cash: what arbitrage, liquid funds and FDs keep after tax (amount [yield%] [slab%])"
        override val method = "Arithmetic on the amount typed. Every option is given the same pre-tax yield (typed, or an assumed 7%), so the only difference is tax: arbitrage funds are taxed as equity (12.5% after one year, 20% before), liquid funds and fixed deposits at your slab (typed, or 30%), each plus 4% cess. Surcharge and the ₹1.25 lakh yearly exemption on long-term equity gains are left out of the bars."
        override val visuals = listOf(
            Visual("bars", "Income kept after tax, by where the cash is parked", Family.WEALTH, "Compare what a year of parking the same cash earns after tax in arbitrage funds, liquid funds and FDs", "Where idle cash keeps the most after tax",
                arg = "1000000", keywords = listOf("cash parking", "arbitrage fund", "liquid fund", "fixed deposit", "post tax")),
            Visual("block:table", "Tax rule and post-tax yield for each option", Family.WEALTH, "Read the tax rate applied to each parking option and the yield left", "Which tax treatment fits your holding period", arg = "1000000"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val amt = ns.getOrNull(0) ?: 10_00_000.0
            val typedYield = ns.getOrNull(1); val typedSlab = ns.getOrNull(2)
            val y = typedYield ?: 7.0; val slab = typedSlab ?: 30.0
            if (amt < 1_000 || amt > 1e11 || y !in 0.5..20.0 || slab !in 0.0..40.0) return Card.error("Type the amount, and if you like the pre-tax yield and your tax slab — e.g. /cashpark 1000000 7 30.")
            val gain = amt * y / 100
            class Option(val name: String, val rule: String, val rate: Double) { val kept get() = gain * (1 - rate); val net get() = y * (1 - rate) }
            val options = listOf(
                Option("Arbitrage >1 yr", "Equity LTCG 12.5% + cess", 0.125 * (1 + CESS)),
                Option("Arbitrage <1 yr", "Equity STCG 20% + cess", 0.20 * (1 + CESS)),
                Option("Liquid fund", "Slab ${f1(slab)}% + cess", slab / 100 * (1 + CESS)),
                Option("Bank FD", "Slab ${f1(slab)}% + cess", slab / 100 * (1 + CESS)),
            ).sortedByDescending { it.kept }
            val best = options.first(); val fd = options.first { it.name == "Bank FD" }
            val exemptTax = (gain - 1_25_000).coerceAtLeast(0.0) * 0.125 * (1 + CESS)
            return Card("Parking ${fmtCr(amt)} for a year · ${f1(y)}% before tax", "blue")
                .headline("${best.name} keeps ${N.inr(best.kept)}", "${f2(best.net)}% after tax vs ${f2(fd.net)}% in a bank FD at the ${f1(slab)}% slab · ${N.inr(best.kept - fd.kept)} more a year")
                .viz("bars", 44 + options.size * 34, mapOf("items" to options.map { mapOf("label" to it.name, "value" to it.kept.roundToLong(), "highlight" to (it === best)) }),
                    "Rupees kept after tax from one year at ${f1(y)}% on ${fmtCr(amt)}. The pre-tax yield is the same for every bar, so the difference is tax alone.")
                .table("Tax on each option", listOf("Option", "Tax rule", "Tax", "After tax"), options.map {
                    Card.TableRow(listOf(it.name, it.rule, "${f1(it.rate * 100)}%", "${f2(it.net)}%"), listOf("", "", "warn", "blue"), highlight = it === best)
                })
                .note(example(given, usage) + (if (typedYield == null) "The ${f1(y)}% pre-tax yield is an assumption applied to every option; real yields differ a little between them. " else "") +
                    (if (typedSlab == null) "A 30% slab is assumed. " else "") +
                    "If you have no other long-term equity gains this year, the first ₹1.25 lakh is exempt, and tax on the arbitrage >1 yr row falls from ${N.inr(gain * 0.125 * (1 + CESS))} to ${N.inr(exemptTax)}. Surcharge is not included.")
                .sources("Calculation on your inputs", "Income-tax rates in force since July 2024").pills("/debtladder", "/regime80c", "/tax", "/fd")
                .json("Parking ${fmtCr(amt)} for a year at an ${if (typedYield == null) "assumed " else ""}${f1(y)}% pre-tax yield: " + options.joinToString("; ") { "${it.name} keeps ${N.inr(it.kept)} (${f2(it.net)}% after ${f1(it.rate * 100)}% tax)" } +
                    ". The same yield is used for all, so the gap is tax alone, at a ${f1(slab)}% slab.")
        }
    }

    private val regime80c: Feature = object : Feature {
        override val id = "regime80c"; override val usage = "/regime80c 2000000"; override val group = Group.TOOLS; override val needsWeb = false
        override val help = "Old vs new income-tax regime: the deductions at which the old one starts to win (yearly salary ₹)"
        override val method = "Arithmetic on the yearly salary typed, for a resident under 60: new regime with a ₹75,000 standard deduction, slabs of 0/5/10/15/20/25/30% at ₹4/8/12/16/20/24 lakh and no tax up to ₹12 lakh of taxable income (with marginal relief); old regime with a ₹50,000 standard deduction, slabs of 0/5/20/30% at ₹2.5/5/10 lakh, no tax up to ₹5 lakh, and the deductions on the x-axis. Surcharge above ₹50 lakh and 4% cess are added; marginal relief on surcharge is not."
        override val visuals = listOf(
            Visual("curve", "Old vs new regime tax as deductions rise", Family.WEALTH, "See the tax under each regime for your salary and the deductions at which they cross", "Which tax regime to choose for your deductions",
                arg = "2000000", keywords = listOf("tax regime", "old vs new", "80c", "deductions", "income tax")),
            Visual("ladderbars", "New-regime slabs your salary passes through", Family.WEALTH, "See how your new-regime tax builds up slab by slab and where your income stops", "Which slab your next rupee of income falls in",
                arg = "2000000", keywords = listOf("tax slabs", "new regime", "marginal rate", "slab")),
            Visual("block:table", "Tax under each regime at common deduction levels", Family.WEALTH, "Compare both regimes at the deductions you can actually claim", "Whether your deductions clear the break-even", arg = "2000000"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val income = ns.firstOrNull() ?: 20_00_000.0
            if (income < 3_00_000 || income > 1e10) return Card.error("Type your yearly salary in rupees, e.g. $usage.")
            val newT = taxNew(income); val oldZero = taxOld(income, 0.0)
            var lo = 0.0; var hi = income
            repeat(60) { val mid = (lo + hi) / 2; if (taxOld(income, mid) <= newT) hi = mid else lo = mid }
            val even = if (oldZero <= newT) 0.0 else hi
            val span = maxOf(even * 2, 5_00_000.0).coerceAtMost(income)
            val steps = (0..48).map { span * it / 48 }
            val taxable = (income - NEW_STD).coerceAtLeast(0.0)
            val names = listOf("Up to ₹4 L · nil", "₹4–8 L · 5%", "₹8–12 L · 10%", "₹12–16 L · 15%", "₹16–20 L · 20%", "₹20–24 L · 25%", "Above ₹24 L · 30%")
            var from = 0.0
            val rungs = NEW_SLABS.mapIndexedNotNull { i, (cap, rate) ->
                val start = from; val end = if (cap == Double.MAX_VALUE) maxOf(taxable, start) + 4_00_000 else cap; from = cap
                if (start >= taxable && i > 0 && start > NEW_REBATE_UPTO) return@mapIndexedNotNull null
                val inSlab = (minOf(taxable, cap) - start).coerceAtLeast(0.0) * rate
                mapOf("label" to names[i], "from" to start, "to" to end, "text" to N.inr(inSlab), "color" to (if (taxable > start && taxable <= cap) "blue" else "violet"), "note" to "Tax from this slab before rebate, surcharge and cess")
            }
            val levels = (listOf(0.0, 1_50_000.0, 2_00_000.0, 3_75_000.0, 4_75_000.0).filter { it <= income } + even).distinct().sorted()
            return Card("Old vs new tax regime · salary ${fmtCr(income)}", "blue")
                .headline(if (even > 0) "Old regime wins above ${fmtCr(even)} of deductions" else "Old regime is already lower", "New regime tax ${N.inr(newT)} · old regime with no deductions ${N.inr(oldZero)}")
                .viz("curve", 230, mapOf("xLabel" to "Deductions (₹ lakh)", "yLabel" to "Tax for the year (₹)", "yFmt" to "price", "zero" to true,
                    "series" to listOf(mapOf("name" to "Old regime", "color" to "saffron", "points" to steps.map { listOf(TechMath.r2(it / 1e5), taxOld(income, it).roundToLong()) }),
                        mapOf("name" to "New regime", "color" to "blue", "points" to steps.map { listOf(TechMath.r2(it / 1e5), newT.roundToLong()) })),
                    "markers" to (if (even > 0) listOf(mapOf("x" to TechMath.r2(even / 1e5), "label" to "Break-even")) else emptyList())),
                    "Tax for the year (₹) against the deductions you can claim in the old regime (80C, 80D, HRA, home-loan interest…), in ₹ lakh. The new regime ignores them, so its line is flat.")
                .viz("ladderbars", 44 + rungs.size * 32, mapOf("unit" to "inr", "xLabel" to "Taxable income in the new regime (₹)", "rungs" to rungs,
                    "marker" to mapOf("value" to taxable.roundToLong(), "label" to "You")),
                    "Each bar is one new-regime slab on the income axis; the figure at the right is the tax your income adds in that slab. Up to ₹12 lakh of taxable income a rebate cancels it all.")
                .table("Tax at common deduction levels", listOf("Deductions", "Old regime", "New regime", "Lower"), levels.map { d ->
                    val o = taxOld(income, d)
                    Card.TableRow(listOf(if (d == 0.0) "None" else fmtCr(d), N.inr(o), N.inr(newT), if (o < newT) "Old" else if (o > newT) "New" else "Same"),
                        listOf("", if (o < newT) "blue" else "", if (newT < o) "blue" else "", ""), highlight = d == even && even > 0)
                })
                .note(example(given, usage) + "Slabs are those of the Finance Act 2025 (in force from FY 2025–26), for a salaried resident under 60; check whether a later Budget changed them. " +
                    "₹1.5 lakh is the 80C limit; ₹2 lakh adds NPS 80CCD(1B); ₹3.75 lakh adds ₹25,000 of health cover and ₹1.5 lakh of home-loan interest; ₹4.75 lakh uses the full ₹2 lakh of interest and ₹75,000 of health cover. HRA is extra.")
                .sources("Calculation on your inputs", "Income-tax slabs (Finance Act 2025)").pills("/cashpark", "/harvest", "/tax", "/fire")
                .json("On a salary of ${fmtCr(income)} the new regime tax is ${N.inr(newT)} and the old regime with no deductions is ${N.inr(oldZero)}. " +
                    (if (even > 0) "The old regime becomes cheaper once deductions beyond the standard deduction exceed ${fmtCr(even)}." else "The old regime is already no higher.") + " Finance Act 2025 slabs, 4% cess included.")
        }
    }

    private val debtLadder: Feature = object : Feature {
        override val id = "debtladder"; override val usage = "/debtladder 100000"; override val group = Group.TOOLS; override val needsWeb = false
        override val help = "Emergency fund as a ladder: instant cash, next-day and slower money (monthly ₹ expenses [months])"
        override val method = "Arithmetic on the monthly expenses typed and the months of cover (12 if none is typed). The split is a fixed rule shown on the card: the first sixth is kept instantly available, the next third within a day, the last half within a few days. No yields are assumed."
        override val visuals = listOf(
            Visual("ladderbars", "Emergency fund ladder by how fast the money comes", Family.WEALTH, "See how many months of expenses each tier of an emergency fund covers and how much sits in it", "How much to keep instant and how much can wait a day or more",
                arg = "100000", keywords = listOf("emergency fund", "liquidity ladder", "safety buffer", "liquid fund")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val mo = ns.firstOrNull() ?: 1_00_000.0
            val months = ns.getOrNull(1)?.roundToInt() ?: 12
            if (mo < 1_000 || mo > 1e8 || months !in 3..36) return Card.error("Type your monthly expenses in rupees and, if you like, the months to cover (3 to 36) — e.g. /debtladder 100000 12.")
            val a = months / 6.0; val b = months / 2.0
            class Tier(val name: String, val where: String, val from: Double, val to: Double, val color: String) { val months get() = to - from }
            val tiers = listOf(Tier("Instant", "Savings or sweep FD", 0.0, a, "blue"), Tier("Next day", "Liquid or overnight", a, b, "violet"), Tier("2–3 days", "Arbitrage or short debt", b, months.toDouble(), "saffron"))
            val total = mo * months
            return Card("Emergency fund ladder · ₹${N.num(mo, 0)} a month", "blue")
                .headline("${fmtCr(total)} for $months months", tiers.joinToString(" · ") { "${it.name} ${fmtCr(mo * it.months)}" })
                .viz("ladderbars", 44 + tiers.size * 40, mapOf("unit" to "", "xLabel" to "Months of expenses covered", "rungs" to tiers.map {
                    mapOf("label" to "${it.name} · ${it.where}", "from" to it.from, "to" to it.to, "text" to fmtCr(mo * it.months), "color" to it.color, "note" to "${f1(it.months)} months of expenses") }),
                    "Each bar is one tier, placed on the months of expenses it covers, in the order the money would be used; the figure at the right is the rupees kept there.")
                .table("The three tiers", listOf("Tier", "Where", "Months", "Amount"), tiers.map {
                    Card.TableRow(listOf(it.name, it.where, f1(it.months), fmtCr(mo * it.months)), listOf("", "", "", "blue"))
                })
                .note(example(given, usage) + "The 1/6 · 1/3 · 1/2 split is a planning rule, not a return forecast; shift it toward the instant tier if your income is irregular. " +
                    "Compare what each place keeps after tax with /cashpark.")
                .sources("Calculation on your inputs").pills("/cashpark ${total.roundToLong()}", "/fire ${mo.roundToLong()}", "/glidepath 35", "/fd")
                .json("An emergency fund of ${fmtCr(total)} covers $months months of ₹${N.num(mo, 0)} expenses: " + tiers.joinToString(", ") { "${fmtCr(mo * it.months)} ${it.name.lowercase()} (${it.where.lowercase()})" } + ". The split is a fixed 1/6, 1/3, 1/2 rule.")
        }
    }

    private val glidePath: Feature = object : Feature {
        override val id = "glidepath"; override val usage = "/glidepath 35"; override val group = Group.PORTFOLIO; override val needsWeb = false
        override val help = "Equity, debt and gold mix by age under an age-based rule (your age [rule base, e.g. 100])"
        override val method = "A stated rule, not a forecast: equity % = rule base minus age (base 105 unless another between 90 and 125 is typed), kept between 25% and 80%; gold a fixed 10%; debt the remainder. The chart applies the same rule at every age from 20 to 75."
        override val visuals = listOf(
            Visual("glide", "Equity, debt and gold mix from age 20 to 75", Family.PORTFOLIO, "See how an age-based rule shifts a portfolio from equity to debt over a working life, and where you are on it", "How much equity suits your age under the rule",
                arg = "35", keywords = listOf("asset allocation", "glide path", "age rule", "equity debt gold")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val age = ns.firstOrNull()?.roundToInt() ?: 35
            val base = ns.getOrNull(1)?.roundToInt() ?: 105
            if (age !in 18..80 || base !in 90..125) return Card.error("Type your age (18 to 80) and, if you like, the rule base (90 to 125) — e.g. /glidepath 35 100.")
            val gold = 10
            fun mix(a: Int): List<Int> { val eq = (base - a).coerceIn(25, 80); return listOf(eq, 100 - eq - gold, gold) }
            val (eq, debt, _) = mix(age)
            val ages = listOf(age, 40, 50, 60, 70).filter { it >= age }.distinct()
            return Card("Asset mix by age · rule: equity = $base − age", "blue")
                .headline("$eq% equity · $debt% debt · $gold% gold at $age", "Under the rule equity falls a point a year until it reaches 25%; gold stays at 10%")
                .viz("glide", 240, mapOf("xLabel" to "Age", "yLabel" to "Share of portfolio (%)", "series" to listOf("Equity", "Debt", "Gold"), "colors" to listOf("blue", "violet", "saffron"),
                    "points" to (20..75).map { mapOf("x" to it, "values" to mix(it)) }, "marker" to mapOf("x" to age.coerceIn(20, 75), "label" to "Age $age")),
                    "Share of the portfolio (%) in equity, debt and gold at each age under the rule. The dashed line is your age; tap any age to read its mix.")
                .table("Mix at later ages", listOf("Age", "Equity", "Debt", "Gold"), ages.map { a ->
                    val m = mix(a); Card.TableRow(listOf("$a", "${m[0]}%", "${m[1]}%", "${m[2]}%"), listOf("", "blue", "", ""), highlight = a == age)
                })
                .note(example(given, usage) + "Rule used: equity % = $base − age, kept between 25% and 80%; gold 10%; the rest debt. " +
                    "\"100 minus age\" is the textbook version; a higher base holds more equity. It is a starting point, not advice for your situation.")
                .sources("Stated rule on your age").pills("/rebalplan", "/fire", "/sgb", "/xray")
                .json("At age $age the rule (equity = $base − age, between 25% and 80%; gold 10%) gives $eq% equity, $debt% debt and $gold% gold. " +
                    ages.drop(1).joinToString("; ") { a -> "at $a: ${mix(a)[0]}% equity" } + ".")
        }
    }

    private val xirrFeature: Feature = object : Feature {
        override val id = "xirr"; override val usage = "/xirr 500000 950000 4"; override val group = Group.TOOLS; override val needsWeb = false
        override val help = "Yearly return (CAGR) and the return after inflation from: invested, value now, years held"
        override val method = "Arithmetic on the three figures typed: CAGR = (value now ÷ invested)^(1 ÷ years) − 1. The real return divides it by inflation (an assumed 6% a year unless a fourth number is typed). With only the years typed and Kite connected, invested and current value come from your holdings on the phone. For a lump sum, CAGR and XIRR are the same number."
        override val visuals = listOf(
            Visual("balance", "Your money at its yearly return vs inflation", Family.WEALTH, "See the steady yearly path from what you invested to what it is worth, against simply keeping pace with inflation", "Did the investment beat inflation, and by how much",
                arg = "500000 950000 4", keywords = listOf("xirr", "cagr", "annualised return", "real return", "inflation")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg)
            val held = f.holdings.sumOf { it.invested } to f.holdings.sumOf { it.current }
            val fromKite = ns.size == 1 && held.first > 0 && held.second > 0
            val inv = if (fromKite) held.first else ns.getOrNull(0)
            val cur = if (fromKite) held.second else ns.getOrNull(1)
            val yrs = if (fromKite) ns[0] else ns.getOrNull(2)
            val typedInfl = if (fromKite) null else ns.getOrNull(3)?.takeIf { it in 0.0..20.0 }
            if (inv == null || cur == null || yrs == null || inv <= 0 || cur <= 0 || yrs < 0.1 || yrs > 60) return Card.error(
                "Type what you invested, what it is worth now and the years held — e.g. $usage." + (if (held.first > 0) " With Kite connected, the years alone work too: /xirr 4." else ""))
            val infl = typedInfl ?: 6.0
            val cagr = ((cur / inv).pow(1 / yrs) - 1) * 100
            val real = ((1 + cagr / 100) / (1 + infl / 100) - 1) * 100
            val steps = ((0..yrs.toInt()).map { it.toDouble() } + yrs).distinct()
            return Card("Yearly return · ${fmtCr(inv)} to ${fmtCr(cur)} in ${f1(yrs)} years", if (cagr >= 0) "green" else "red")
                .headline("${N.pct(cagr)} a year", "${f2(cur / inv)}× in ${f1(yrs)} years · ${N.pct(real)} a year after ${f1(infl)}% inflation", N.tone(cagr))
                .viz("balance", 220, mapOf("x" to "year", "unit" to "inr", "xLabel" to "Years held", "yLabel" to "Value (₹)", "series" to listOf(
                    mapOf("name" to "At ${N.pct(cagr)} a year", "color" to "blue", "points" to steps.map { listOf(it, (inv * (1 + cagr / 100).pow(it)).roundToLong()) }),
                    mapOf("name" to "Inflation ${f1(infl)}%", "color" to "saffron", "dashed" to true, "points" to steps.map { listOf(it, (inv * (1 + infl / 100).pow(it)).roundToLong()) }))),
                    "Value (₹) by year on the steady path from ${fmtCr(inv)} to ${fmtCr(cur)}, against the same money only keeping pace with ${f1(infl)}% inflation. The gap at the end is the real gain.")
                .stats("Invested" to fmtCr(inv), "Value now" to fmtCr(cur), "Gain" to fmtCr(cur - inv), "CAGR" to "${N.pct(cagr)} a year", "After inflation" to "${N.pct(real)} a year", "Inflation used" to "${f1(infl)}%" + if (typedInfl == null) " (assumed)" else "")
                .note((if (fromKite) "Invested and current value are your Kite holdings; the ${f1(yrs)} years are as you typed. " else "") +
                    "This treats the money as one lump sum on day one. Money added in instalments needs each date for a true XIRR — /sipreal does that for a fund.")
                .sources(if (fromKite) "Kite holdings · calculation" else "Calculation on your inputs").pills("/grow", "/fd", "/sipreal", "/montecarlo 10 25000")
                .json("${fmtCr(inv)} growing to ${fmtCr(cur)} over ${f1(yrs)} years is ${N.pct(cagr)} a year (CAGR), or ${N.pct(real)} a year after ${f1(infl)}% inflation${if (typedInfl == null) " (assumed)" else ""}.")
        }
    }

    private val marginCheck: Feature = object : Feature {
        override val id = "margincheck"; override val usage = "/margincheck 2"; override val group = Group.TOOLS; override val needsWeb = false
        override val help = "Leverage maths: the fall that wipes out your own money, or triggers a margin call (leverage [maintenance%])"
        override val method = "Arithmetic on the leverage typed (position ÷ your own money): your equity changes by leverage × the price move, and is gone at a fall of 100 ÷ leverage percent. If a maintenance margin % is typed, the call level is the fall at which equity ÷ position value drops to it. Interest and charges are left out."
        override val visuals = listOf(
            Visual("curve", "Your equity vs the price move, with and without leverage", Family.QUANT_RISK, "See how borrowed money multiplies both gains and losses and where your own capital runs out", "How much leverage a normal fall would let you survive",
                arg = "2", keywords = listOf("leverage", "margin call", "mtf", "wipeout", "borrowed")),
            Visual("block:table", "What a fall does to leveraged capital", Family.QUANT_RISK, "Read the hit to your own money for falls of 5% to 50%", "Whether the position survives a fall you consider likely", arg = "2"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val lev = ns.firstOrNull() ?: 2.0
            val maint = ns.getOrNull(1)?.takeIf { it in 1.0..90.0 }
            if (lev < 1.1 || lev > 20) return Card.error("Type the leverage as position ÷ your own money (1.1 to 20) and, if you like, the maintenance margin % — e.g. /margincheck 2 25.")
            val wipe = 100 / lev
            val call = maint?.let { m -> (1 - m / 100 * lev) / (lev * (1 - m / 100)) * 100 }?.takeIf { it > 0 }
            val xs = (-60..30 step 2).toList()
            val markers = listOfNotNull(mapOf("x" to -TechMath.r2(wipe), "label" to "Equity gone at", "color" to "red"), call?.let { mapOf("x" to -TechMath.r2(it), "label" to "Margin call at", "color" to "saffron") })
            return Card("Leverage ${f1(lev)}× · what a fall does", "red")
                .headline("A ${f1(wipe)}% fall wipes out your money", (call?.let { "Margin call at a ${f1(it)}% fall with ${f1(maint!!)}% maintenance · " } ?: "") + "every 1% move in the stock moves your equity ${f1(lev)}%", "down")
                .viz("curve", 220, mapOf("xLabel" to "Price move of the stock (%)", "yLabel" to "Change in your own money (%)", "yFmt" to "pct", "zero" to true, "markers" to markers,
                    "series" to listOf(mapOf("name" to "${f1(lev)}× leverage", "color" to "saffron", "points" to xs.map { listOf(it, (it * lev).coerceAtLeast(-100.0)) }),
                        mapOf("name" to "No leverage", "color" to "blue", "points" to xs.map { listOf(it, it) }))),
                    "Change in your own money (%) for each price move of the stock (%). With leverage the line is steeper and stops at −100%: the position is closed with nothing left.")
                .table("Falls and what is left of ₹1,00,000", listOf("Stock falls", "Your equity", "Left"), listOf(5, 10, 20, 30, 50).map { d ->
                    val hit = (d * lev).coerceAtMost(100.0); val left = 1_00_000 * (1 - hit / 100)
                    Card.TableRow(listOf("−$d%", "−${f1(hit)}%", if (left <= 0) "Nothing" else N.inr(left)), listOf("", "down", if (left <= 0) "down" else "warn"), highlight = call != null && d >= call && d - call < 10)
                })
                .note(example(given, usage) + (if (maint == null) "Brokers set their own maintenance margin; type it as a second number to see the call level. " else "") + "Interest on the borrowed money and charges make the real outcome worse than this.")
                .sources("Calculation on your inputs").pills("/breakeven ${wipe.roundToInt().coerceIn(1, 99)}", "/stress", "/risk", "/margins")
                .json("At ${f1(lev)}× leverage a ${f1(wipe)}% fall in the stock wipes out your own money" + (call?.let { ", and a ${f1(it)}% fall triggers a margin call at a ${f1(maint!!)}% maintenance margin" } ?: "") +
                    ". A 10% fall costs ${f1((10 * lev).coerceAtMost(100.0))}% of your equity.")
        }
    }

    private val breakEven: Feature = object : Feature {
        override val id = "breakeven"; override val usage = "/breakeven"; override val group = Group.TOOLS; override val needsWeb = false
        override val help = "Gain needed to recover from a fall — type a fall % or a stock to use its fall from the 1-year high"
        override val method = "Arithmetic: after a fall of d%, the gain needed to get back is d ÷ (100 − d). With a stock typed, d is its fall from the highest adjusted close of the last 250 sessions in your downloaded NSE history."
        override val visuals = listOf(
            Visual("curve", "Gain needed to recover from a fall", Family.QUANT_RISK, "See how the gain needed to get back to even grows faster than the fall itself", "How costly a deeper drawdown is to recover from",
                arg = "INFY", keywords = listOf("drawdown", "recovery", "break even", "loss asymmetry")),
            Visual("block:table", "Recovery table for falls of 10% to 80%", Family.QUANT_RISK, "Look up the capital left and the gain needed after a fall", "Where to cap a loss before recovery gets hard", arg = "INFY"),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val a = arg.trim().removePrefix("@")
            var fall = nums(a).firstOrNull()?.takeIf { a.firstOrNull()?.isDigit() == true }
            var who = ""
            if (fall == null && a.isNotBlank()) {
                val p = f.market(260); val sym = if (p?.of(a) != null) a.uppercase() else f.resolve(a)
                val i = sym?.let { p?.of(it) }
                if (p != null && i != null) {
                    val closes = p.adj[i].filter { !it.isNaN() }.takeLast(250).map { it.toDouble() }
                    if (closes.size >= 20 && closes.max() > 0) { fall = (1 - closes.last() / closes.max()) * 100; who = sym }
                }
            }
            if (fall != null && (fall <= 0.0 || fall >= 99.5)) fall = null.also { if (who.isNotEmpty()) who = "$who is at its 1-year high" }
            fun gain(d: Double) = d * 100 / (100 - d)
            val xs = (2..32).map { it * 2.5 }
            val drops = listOf(10, 20, 30, 40, 50, 60, 75, 80)
            return Card(if (who.isNotEmpty() && fall != null) "$who · fall from its 1-year high" else "Recovering from a fall", "blue")
                .headline(fall?.let { "A ${f1(it)}% fall needs ${N.pct(gain(it))} to recover" } ?: "A 50% fall needs +100% to recover",
                    if (who.isNotEmpty() && fall != null) "$who is ${f1(fall)}% below its highest close of the last 250 sessions" else if (who.isNotEmpty()) "$who, so there is no fall to recover" else "The deeper the fall, the faster the gain needed grows")
                .viz("curve", 215, mapOf("xLabel" to "Fall from the peak (%)", "yLabel" to "Gain needed to recover (%)", "yFmt" to "pct", "zero" to true,
                    "series" to listOf(mapOf("name" to "Gain needed", "color" to "saffron", "points" to xs.map { listOf(it, TechMath.r2(gain(it))) })),
                    "markers" to listOfNotNull(fall?.let { mapOf("x" to Math.round(it * 10) / 10.0, "label" to if (who.isNotEmpty()) "$who fall" else "Your fall") })),
                    "Gain needed to get back to the old peak (%) for each fall (%). The curve bends upward: a 20% fall needs 25%, a 50% fall needs 100%.")
                .table("Recovery table", listOf("Fall", "Capital left", "Gain to recover"), (listOfNotNull(fall) + drops.map { it.toDouble() }).map { d ->
                    Card.TableRow(listOf("−${if (d % 1 == 0.0) d.toInt().toString() else f1(d)}%", "${f1(100 - d)}%", N.pct(gain(d))), listOf("down", "", if (d >= 50) "down" else "warn"), highlight = d == fall)
                })
                .sources(if (who.isNotEmpty() && fall != null) "NSE history on your phone · calculation" else "Calculation").pills("/drawdown ${who.takeIf { fall != null && it.isNotEmpty() } ?: "INFY"}", "/stress", "/margincheck 2", "/risk")
                .json((fall?.let { "${if (who.isNotEmpty()) "$who is ${f1(it)}% below its 1-year high: a" else "A"} ${f1(it)}% fall needs ${N.pct(gain(it))} to recover. " } ?: "") +
                    "Recovery maths: −20% needs +25%, −30% needs +42.9%, −50% needs +100%, −75% needs +300%.")
        }
    }

    private val rupeeCost: Feature = object : Feature {
        override val id = "rupeecost"; override val usage = "/rupeecost 10000"; override val group = Group.FUNDS; override val needsWeb = false
        override val requires = "market"
        override val help = "Rupee-cost averaging on the real Nifty 50: a monthly SIP's average cost vs the index (₹ [months])"
        override val method = "NSE's daily Nifty 50 closes from your downloaded history. The SIP buys the index at the close of the first trading day of each of the last months asked for (up to 36); units = amount ÷ close. Average cost = money put in ÷ units. The lump-sum line puts the same total in on the first date. XIRR is the yearly money-weighted return of those dated instalments. The index excludes dividends and fund costs."
        override val visuals = listOf(
            Visual("overlay", "Nifty 50 vs the average cost of a monthly SIP", Family.FUNDS, "See how buying every month at whatever the price is pulls the average cost below the highs", "Whether averaging has worked over the real recent market",
                arg = "10000", keywords = listOf("rupee cost averaging", "sip", "average cost", "nifty 50")),
            Visual("balance", "SIP value vs money put in, month by month", Family.FUNDS, "Follow the value of a real Nifty 50 SIP against what was paid in", "Is the SIP ahead of the money invested, and by how much",
                arg = "10000", keywords = listOf("sip value", "invested", "nifty sip")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val sip = ns.firstOrNull() ?: 10_000.0
            val want = ns.getOrNull(1)?.roundToInt() ?: 36
            if (sip < 100 || sip > 1e8 || want !in 6..36) return Card.error("Type a monthly amount and, if you like, the months (6 to 36) — e.g. /rupeecost 10000 24.")
            val hist = f.indexHistory(listOf("Nifty 50"))["Nifty 50"].orEmpty().filter { it.close > 0 }.sortedBy { it.date }
            val buys = hist.groupBy { YearMonth.from(it.date) }.toSortedMap().values.map { it.first() }.drop(1).takeLast(want)
            if (buys.size < 6) return Card.error("This needs NSE's index history on the phone (at least six months). Download it once and try again.", "/data 1y", "/data 3y")
            val last = hist.last()
            var units = 0.0; var paid = 0.0
            val steps = buys.map { b -> units += sip / b.close; paid += sip; Triple(b, paid / units, units * b.close) }
            val value = units * last.close; val avg = paid / units
            val gain = (value / paid - 1) * 100
            val lump = paid / buys.first().close * last.close
            val rate = xirr(buys.map { it.date to -sip } + (last.date to value))
            val dates = steps.map { it.first.date.toString() } + if (last.date != buys.last().date) listOf(last.date.toString()) else emptyList()
            val tail = if (last.date != buys.last().date) 1 else 0
            return Card("Nifty 50 SIP · ₹${N.num(sip, 0)} a month · ${buys.size} months to ${TechFeed.day(last.date)}", if (gain >= 0) "green" else "red")
                .headline("${fmtCr(value)} from ${fmtCr(paid)} · ${N.pct(gain)}", "Average cost ${N.num(avg, 0)} vs Nifty 50 at ${N.num(last.close, 0)}" + (rate?.let { " · ${N.pct(it)} a year (XIRR)" } ?: ""), N.tone(gain))
                .viz("overlay", 220, mapOf("t" to dates, "price" to steps.map { TechMath.r2(it.first.close) } + List(tail) { TechMath.r2(last.close) }, "name" to "Nifty 50", "unit" to "", "yLabel" to "Index level", "xLabel" to "Date",
                    "lines" to listOf(mapOf("name" to "Average cost of the SIP", "color" to "saffron", "v" to steps.map { TechMath.r2(it.second) } + List(tail) { TechMath.r2(avg) }))),
                    "Nifty 50 at each monthly purchase and the running average cost of all units bought so far. Months bought below the average pull it down.")
                .viz("balance", 215, mapOf("x" to "date", "unit" to "inr", "xLabel" to "Date", "yLabel" to "₹", "series" to listOf(
                    mapOf("name" to "Value", "color" to "blue", "points" to steps.map { listOf(it.first.date.toString(), it.third.roundToLong()) } + List(tail) { listOf(last.date.toString(), value.roundToLong()) }),
                    mapOf("name" to "Money put in", "color" to "saffron", "dashed" to true, "points" to steps.mapIndexed { i, s -> listOf(s.first.date.toString(), (sip * (i + 1)).roundToLong()) } + List(tail) { listOf(last.date.toString(), paid.roundToLong()) }))),
                    "Value of the units held (₹) against the money put in (₹) after each monthly purchase.")
                .table("SIP against one lump sum", listOf("", "Put in", "Worth now", "Gain"), listOf(
                    Card.TableRow(listOf("Monthly SIP", fmtCr(paid), fmtCr(value), N.pct(gain)), listOf("", "", "blue", N.tone(gain)), highlight = true),
                    Card.TableRow(listOf("All on ${TechFeed.day(buys.first().date)}", fmtCr(paid), fmtCr(lump), N.pct((lump / paid - 1) * 100)), listOf("", "", "", N.tone(lump - paid)))))
                .note(example(given, usage) + "Units are bought at the close of the first trading day of each month. The index has no dividends or fund costs, so a real index fund differs a little. " +
                    "A lump sum is ahead when the market rose from the first date; a SIP is ahead when prices dipped along the way.")
                .sources("NSE index history on your phone").pills("/sipreal", "/sip ${sip.roundToLong()} 12% 15y", "/montecarlo 10 ${sip.roundToLong()}", "/returns NIFTY")
                .json("A ₹${N.num(sip, 0)} monthly SIP into Nifty 50 for ${buys.size} months (${TechFeed.day(buys.first().date)} to ${TechFeed.day(last.date)}) put in ${fmtCr(paid)} and is worth ${fmtCr(value)} (${N.pct(gain)}" +
                    (rate?.let { ", XIRR ${N.pct(it)} a year" } ?: "") + "). Average cost ${N.num(avg, 0)} against the index at ${N.num(last.close, 0)}. The same money as one lump sum on the first date would be ${fmtCr(lump)}. Source: NSE index history.")
        }
    }

    private val divLadder: Feature = object : Feature {
        override val id = "divladder"; override val usage = "/divladder 50000"; override val group = Group.TOOLS; override val needsWeb = false
        override val requires = "market"
        override val help = "Corpus needed for a monthly dividend income at today's real NSE index yields (monthly ₹ [your yield%])"
        override val method = "NSE publishes a dividend yield for each of its indices every day; this uses the latest one in your downloaded index history. Corpus = yearly income wanted ÷ yield. A yield you type is added as its own row. Dividends are taxed at your slab, and yields move with prices and payouts."
        override val visuals = listOf(
            Visual("bars", "Corpus needed at each NSE index's dividend yield", Family.WEALTH, "See how much capital a monthly dividend income needs at the yields Indian indices really pay today", "Whether living off dividends is within reach",
                arg = "50000", keywords = listOf("dividend income", "passive income", "dividend yield", "corpus")),
            Visual("block:table", "NSE indices by dividend yield and corpus needed", Family.WEALTH, "Rank indices by current dividend yield with the corpus each implies", "Which part of the market pays enough yield", arg = "50000"),
        )
        private val indices = listOf("Nifty 50" to "Nifty 50", "Nifty Next 50" to "Next 50", "Nifty 500" to "Nifty 500", "Nifty Midcap 150" to "Mid 150", "Nifty Dividend Opportunities 50" to "Div Opps",
            "Nifty PSE" to "PSE", "Nifty CPSE" to "CPSE", "Nifty Bank" to "Bank", "Nifty PSU Bank" to "PSU Bank", "Nifty IT" to "IT", "Nifty FMCG" to "FMCG", "Nifty Energy" to "Energy", "Nifty Oil & Gas" to "Oil & Gas", "Nifty Metal" to "Metal")
        override suspend fun run(arg: String, f: Fetch): String {
            val ns = nums(arg); val given = ns.isNotEmpty()
            val monthly = ns.firstOrNull() ?: 50_000.0
            val own = ns.getOrNull(1)?.takeIf { it in 0.1..20.0 }
            if (monthly < 100 || monthly > 1e8) return Card.error("Type the monthly income you want in rupees and, if you like, a yield of your own — e.g. /divladder 50000 3.")
            val annual = monthly * 12
            val hist = f.indexHistory(indices.map { it.first })
            class Rung(val name: String, val short: String, val dy: Double, val on: LocalDate?) { val corpus get() = annual / (dy / 100) }
            val real = indices.mapNotNull { (name, short) -> hist[name]?.lastOrNull { (it.dy ?: 0.0) > 0 }?.let { Rung(name, short, it.dy!!, it.date) } }
            if (real.isEmpty() && own == null) return Card.error("This needs NSE's index history on the phone for today's dividend yields. Download it once, or type a yield yourself.", "/data 1y", "/divladder ${monthly.roundToLong()} 3")
            val base = real.firstOrNull { it.name == "Nifty 50" }
            val picked = (real.sortedByDescending { it.dy }.take(6) + listOfNotNull(base)).distinct()
            val rungs = (picked + listOfNotNull(own?.let { Rung("Your yield", "Your yield", it, null) })).sortedBy { it.corpus }
            val lead = base ?: rungs.first(); val asOf = real.mapNotNull { it.on }.maxOrNull()
            return Card("Dividend income · ₹${N.num(monthly, 0)} a month" + (asOf?.let { " · yields of ${TechFeed.day(it)}" } ?: ""), "blue")
                .headline("${fmtCr(lead.corpus)} at ${lead.name}'s ${f2(lead.dy)}%", "₹${N.num(annual, 0)} a year before tax · from ${fmtCr(rungs.first().corpus)} (${rungs.first().short} ${f2(rungs.first().dy)}%) to ${fmtCr(rungs.last().corpus)} (${rungs.last().short} ${f2(rungs.last().dy)}%)")
                .viz("bars", 40 + rungs.size * 30, mapOf("items" to rungs.map { mapOf("label" to "${it.short} ${f1(it.dy)}%", "value" to it.corpus.roundToLong(), "highlight" to (it === lead)) }),
                    "Corpus (₹) needed for ₹${N.num(monthly, 0)} a month at each index's current dividend yield (shown beside its name). Half the yield needs twice the corpus.")
                .table("Yield and corpus", listOf("Index", "Dividend yield", "Corpus needed"), rungs.map {
                    Card.TableRow(listOf(it.name, "${f2(it.dy)}%", fmtCr(it.corpus)), listOf("", "blue", ""), highlight = it === lead)
                })
                .note(example(given, usage) + "Yields are what NSE published for each index" + (asOf?.let { " on ${TechFeed.day(it)}" } ?: "") + "; they change with prices and payouts, and dividends are taxed at your slab. " +
                    "An index yield is an average: single stocks pay more or less.")
                .sources(if (real.isNotEmpty()) "NSE index history on your phone" else "Calculation on your inputs").pills("/divleaders", "/income", "/fire ${monthly.roundToLong()}", "/swp")
                .json("A dividend income of ₹${N.num(monthly, 0)} a month (₹${N.num(annual, 0)} a year, before tax) needs " + rungs.joinToString("; ") { "${fmtCr(it.corpus)} at ${it.name}'s ${f2(it.dy)}% yield" } +
                    (asOf?.let { ". Yields as published by NSE on ${TechFeed.day(it)}." } ?: "."))
        }
    }

    private val sectorCaps: Feature = object : Feature {
        override val id = "sectorcaps"; override val usage = "/sectorcaps"; override val group = Group.PORTFOLIO; override val needsWeb = false
        override val help = "Audits your Kite portfolio against a single-stock weight cap (10% unless you type another)"
        override val method = "Your Kite holdings at their latest prices, on the phone only: each stock's weight is its value ÷ the portfolio's value, compared with the cap (10%, a common fund-house limit for one stock, unless another is typed)."
        override val visuals = listOf(
            Visual("bullet", "Each holding's weight against the single-stock cap", Family.PORTFOLIO, "See which of your holdings have grown past a single-stock weight limit", "Which positions to stop adding to or trim",
                keywords = listOf("concentration", "position size", "weight cap", "diversification")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            if (f.holdings.isEmpty()) return Card.error("Connect Kite to check your holdings against a single-stock cap.", "/holdings")
            val cap = nums(arg).firstOrNull()?.takeIf { arg.trim().firstOrNull()?.isDigit() == true && it in 2.0..50.0 } ?: 10.0
            val total = f.holdings.sumOf { it.current }
            if (total <= 0) return Card.error("Your holdings have no current value yet. Open /holdings once the market has priced them.", "/holdings")
            val ranked = f.holdings.map { it to it.current * 100 / total }.sortedByDescending { it.second }
            val over = ranked.filter { it.second > cap }
            val top5 = ranked.take(5).sumOf { it.second }; val shown = ranked.take(10)
            val scale = maxOf(shown.first().second, cap) * 1.15
            return Card("Single-stock cap · ${f1(cap)}% · ${f.holdings.size} holdings", if (over.isEmpty()) "blue" else "saffron")
                .headline(if (over.isEmpty()) "Every holding is within ${f1(cap)}%" else "${over.size} of ${f.holdings.size} above ${f1(cap)}%",
                    "Largest ${ranked.first().first.name} ${f1(ranked.first().second)}% · top 5 hold ${f1(top5)}% of ${fmtCr(total)}", if (over.isEmpty()) "" else "warn")
                .viz("bullet", 20 + shown.size * 26, mapOf("max" to TechMath.r2(scale), "items" to shown.map { (h, w) ->
                    mapOf("label" to h.name, "value" to TechMath.r2(w), "target" to cap, "status" to (if (w > cap) "warn" else ""), "text" to "${f1(w)}%", "note" to "${fmtCr(h.current)} · cap ${f1(cap)}%") }),
                    "Each bar is a holding's share of the portfolio (%); the tick is the ${f1(cap)}% cap. Bars past the tick are above it.")
                .table("Largest weights", listOf("Holding", "Value", "Weight", "vs cap"), shown.map { (h, w) ->
                    Card.TableRow(listOf(h.name, fmtCr(h.current), "${f1(w)}%", if (w > cap) "+${f1(w - cap)} pts" else "within"), listOf("", "", if (w > cap) "warn" else "blue", if (w > cap) "warn" else ""), action = "/health ${h.name}", highlight = w > cap)
                })
                .sources("Kite holdings (on this phone)").pills("/xray", "/rebalplan", "/stress", "/risk")
                .json("Of ${f.holdings.size} holdings worth ${fmtCr(total)}, ${over.size} are above a ${f1(cap)}% single-stock cap" + (if (over.isNotEmpty()) " (${over.take(5).joinToString(", ") { "${it.first.name} ${f1(it.second)}%" }})" else "") +
                    ". The five largest hold ${f1(top5)}%.")
        }
    }

    private val rebalPlan: Feature = object : Feature {
        override val id = "rebalplan"; override val usage = "/rebalplan"; override val group = Group.PORTFOLIO; override val needsWeb = false
        override val help = "Fresh money each holding needs to match your largest position without selling anything"
        override val method = "Your Kite holdings at their latest prices, on the phone only. Equal weight is reached by topping every holding up to the value of the largest one; nothing is sold, so no capital-gains tax arises. The amount for a holding is the largest position's value minus its own."
        override val visuals = listOf(
            Visual("bars", "Fresh money needed per holding to equalise", Family.PORTFOLIO, "See how much new money each smaller holding would need to reach the size of your largest", "Where the next instalments would go to even out the portfolio",
                keywords = listOf("rebalance", "equal weight", "top up", "no selling")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            if (f.holdings.size < 2) return Card.error("This needs at least two Kite holdings to even out.", "/holdings")
            val big = f.holdings.maxByOrNull { it.current }!!
            if (big.current <= 0) return Card.error("Your holdings have no current value yet. Open /holdings once the market has priced them.", "/holdings")
            val gaps = f.holdings.map { it to big.current - it.current }.filter { it.second > 0 }.sortedByDescending { it.second }
            if (gaps.isEmpty()) return Card.error("Your holdings are already the same size, so there is nothing to top up.", "/xray")
            val fresh = gaps.sumOf { it.second }; val total = f.holdings.sumOf { it.current }; val shown = gaps.take(8)
            return Card("Evening out ${f.holdings.size} holdings without selling", "blue")
                .headline("${fmtCr(fresh)} of fresh money", "To bring every holding up to ${big.name} at ${fmtCr(big.current)} · ${f1(fresh * 100 / total)}% of today's ${fmtCr(total)}")
                .viz("bars", 40 + shown.size * 30, mapOf("items" to shown.map { (h, add) -> mapOf("label" to h.name, "value" to add.roundToLong()) }),
                    "Fresh money (₹) each holding needs to reach the value of the largest one, biggest gap first.")
                .table("Top-ups", listOf("Holding", "Now", "Add", "Share of fresh money"), shown.map { (h, add) ->
                    Card.TableRow(listOf(h.name, fmtCr(h.current), fmtCr(add), "${f1(add * 100 / fresh)}%"), listOf("", "", "blue", ""), action = "/health ${h.name}")
                })
                .note("Matching the largest position is one simple rule; it ignores what each company is worth. Spread the amount over months if it is large against your income.")
                .sources("Kite holdings (on this phone)").pills("/sectorcaps", "/harvest", "/rebalance", "/xray")
                .json("Bringing all ${f.holdings.size} holdings up to the largest (${big.name}, ${fmtCr(big.current)}) without selling takes ${fmtCr(fresh)} of fresh money; the biggest gaps are ${shown.take(3).joinToString(", ") { "${it.first.name} ${fmtCr(it.second)}" }}.")
        }
    }

    private val deskIndex: Feature = object : Feature {
        override val id = "deskindex"; override val usage = "/deskindex"; override val group = Group.TOOLS; override val needsWeb = false
        override val help = "Directory of every command on the desk, grouped by what it is for"
        override suspend fun run(arg: String, f: Fetch): String {
            val all = Terminal.FEATURES
            val byGroup = Group.entries.mapNotNull { g -> all.filter { it.group == g }.takeIf { it.isNotEmpty() }?.let { g to it } }
            return Card("QuantOnEdge · ${all.size} commands", "blue")
                .headline("${all.size} commands in ${byGroup.size} desks", "Each draws its card on the phone from public NSE, BSE, AMFI, index and quote feeds, or from your Kite data")
                .rows("Desks", byGroup.map { (g, list) ->
                    Card.Row(g.title, list.take(10).joinToString(" · ") { "/${it.id}" } + if (list.size > 10) " +${list.size - 10} more" else "",
                        "${list.size}", "blue", action = "/${list.first().id}")
                })
                .sources("On-device command list").pills("/artifacts", "/tape", "/yieldcurve", "/sync")
                .json("${all.size} commands across ${byGroup.size} desks: " + byGroup.joinToString(", ") { "${it.first.title} (${it.second.size})" } + ".")
        }
    }

    private fun ratioFeature(id: String, help: String, symA: String, nameA: String, symB: String, nameB: String, reading: String, family: Family, keywords: List<String>, pills: List<String>, absolute: Boolean = false): Feature = object : Feature {
        override val id = id; override val usage = "/$id"; override val help = help; override val group = Group.MACRO
        override val method = "Quote-feed daily closes of $nameA and $nameB for one year, on the days both were quoted. The line is $nameA ÷ $nameB" +
            (if (absolute) "" else ", rebased so the first day is 100") + ", with its own 50-day and 1-year simple averages; the second chart rebases each side to 100."
        override val visuals = listOf(
            Visual("overlay", "$nameA ÷ $nameB against its own averages", family, "See whether $nameA is gaining or losing ground against $nameB over a year", "Is the ratio stretched from its 1-year average", keywords = keywords),
            Visual("multiline", "$nameA and $nameB rebased to 100", family, "Compare the two sides directly to see which one moved the ratio", "Which side drove the relative move", keywords = keywords),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val (a, b) = load(f, listOf(symA, symB))
            if (a == null || b == null) return Card.error("Could not load $nameA or $nameB $FEED_DOWN")
            val p = both(a.s, b.s)
            if (p.dates.size < 60) return Card.error("$nameA and $nameB have too few common days on the feed right now.")
            val raw = p.a.indices.map { p.a[it] / p.b[it] }
            val line = if (absolute) raw else raw.map { it / raw.first() * 100 }
            val cur = line.last(); val avg = line.average(); val sma = Quant.sma(line, 50)
            val rel = (raw.last() / raw.first() - 1) * 100
            val legA = (p.a.last() / p.a.first() - 1) * 100; val legB = (p.b.last() / p.b.first() - 1) * 100
            val pos = TechMath.position(cur, line.min(), line.max()).roundToInt()
            val fromAvg = (cur / avg - 1) * 100
            val keep = TechFeed.thin(p.dates.size, 130); val asOf = TechFeed.day(p.dates.last())
            val label = "$nameA ÷ $nameB"
            return Card("$nameA vs $nameB · 1 year to $asOf", if (rel >= 0) "green" else "red")
                .headline(if (absolute) "${f2(cur)} · ${N.pct(rel)} in a year" else "$nameA ${N.pct(rel)} against $nameB", "$nameA ${N.pct(legA)} · $nameB ${N.pct(legB)} · ratio ${N.pct(fromAvg)} from its 1-year average", N.tone(rel))
                .viz("overlay", 225, mapOf("t" to keep.map { p.dates[it].toString() }, "price" to keep.map { TechMath.r2(line[it]) }, "name" to label, "unit" to "",
                    "yLabel" to if (absolute) "Ratio" else "Ratio (first day = 100)", "xLabel" to "Date",
                    "lines" to listOf(mapOf("name" to "50-day average", "color" to "blue", "v" to keep.map { sma[it]?.let { v -> TechMath.r2(v) } }), mapOf("name" to "1-year average", "color" to "saffron", "v" to keep.map { TechMath.r2(avg) }))),
                    "$label, daily for one year" + (if (absolute) "" else ", rebased to 100") + ", with its 50-day and 1-year averages. $reading.")
                .viz("multiline", 205, mapOf("t" to keep.map { p.dates[it].toString() }, "base" to 100, "yLabel" to "First day = 100", "xLabel" to "Date",
                    "series" to listOf(mapOf("name" to nameA, "v" to rebase(p.a, keep), "color" to "blue"), mapOf("name" to nameB, "v" to rebase(p.b, keep), "color" to "saffron"))),
                    "$nameA and $nameB each rebased to 100 a year ago: the gap between the lines is the relative move.")
                .stats("1 month" to pctOrDash(since(p.dates, raw, 1)), "3 months" to pctOrDash(since(p.dates, raw, 3)), "1 year" to N.pct(rel), "Ratio now" to f2(raw.last()), "1-year range position" to "$pos of 100", "vs 1-year average" to N.pct(fromAvg))
                .sources(TechFeed.SOURCE).pills(*pills.toTypedArray())
                .json("$label moved ${N.pct(rel)} over the year to $asOf ($nameA ${N.pct(legA)}, $nameB ${N.pct(legB)}). The ratio is ${f2(raw.last())}, ${N.pct(fromAvg)} from its 1-year average and at $pos of 100 in its 1-year range. $reading. Source: ${TechFeed.SOURCE}.")
        }
    }

    val ALL: List<Feature> = listOf(
        yieldCurve,
        ratioFeature("goldsilver", "Gold-to-silver ratio over a year: how many ounces of silver one ounce of gold buys", "GC=F", "Gold", "SI=F", "Silver",
            "A rising ratio means gold is outpacing silver", Family.CROSS_ASSET, listOf("gold silver ratio", "precious metals", "silver", "gold"), listOf("/gold", "/commodities", "/riskon", "/sgb"), absolute = true),
        crudeInr, dollarPulse, riskOn, globalCorr,
        ratioFeature("usindia", "India (Nifty 50) vs US (S&P 500) 1-year relative leadership ratio", "^NSEI", "Nifty 50", "^GSPC", "S&P 500",
            "A rising ratio means India is outperforming US equities, in local-currency index terms", Family.CROSS_ASSET, listOf("india vs us", "nifty vs s&p", "relative strength", "global allocation"), listOf("/globalcorr", "/emvsindia", "/global", "/dollarpulse")),
        ratioFeature("emvsindia", "India (Nifty 50) vs Emerging Markets ETF (EEM) relative strength", "^NSEI", "Nifty 50", "EEM", "MSCI EM ETF",
            "A rising ratio means India is leading the wider emerging-market basket (EEM is priced in dollars)", Family.CROSS_ASSET, listOf("emerging markets", "india vs em", "eem", "relative strength"), listOf("/usindia", "/globalcorr", "/fiidii", "/dollarpulse")),
        ratioFeature("sectorcycles", "Cyclicals (Bank Nifty) vs Defensives (Nifty FMCG) risk appetite ratio", "^NSEBANK", "Bank Nifty", "^CNXFMCG", "Nifty FMCG",
            "A rising ratio means banks are leading staples: appetite for cyclical risk at home", Family.SECTORS, listOf("cyclicals vs defensives", "bank vs fmcg", "sector rotation", "risk appetite"), listOf("/sectors", "/bankniftyratio", "/riskon", "/sectorboard")),
        ratioFeature("bankniftyratio", "Bank Nifty vs Nifty 50 relative leadership & financial weight check", "^NSEBANK", "Bank Nifty", "^NSEI", "Nifty 50",
            "A rising ratio means banks are leading the index", Family.SECTORS, listOf("bank nifty", "nifty", "relative strength", "banks leading"), listOf("/sectorcycles", "/sectors", "/heatmap NIFTY BANK", "/riskon")),
        ratioFeature("itfx", "Nifty IT vs USD/INR currency tailwind & tech relative trend", "^CNXIT", "Nifty IT", "USDINR=X", "USD/INR",
            "A weaker rupee lifts exporters' rupee revenue; a falling ratio means IT shares are lagging the currency move", Family.SECTORS, listOf("nifty it", "rupee", "exporters", "currency tailwind"), listOf("/dollarpulse", "/fx", "/sector IT", "/heatmap NIFTY IT")),
        fire, terGap, cashPark, regime80c, debtLadder, glidePath, xirrFeature, marginCheck, breakEven, rupeeCost, divLadder, sectorCaps, rebalPlan, deskIndex,
    )
}

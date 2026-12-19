package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Panel
import kotlin.math.sqrt

/**
 * Market internals from the phone's own NSE history: daily counts over the liquid universe and the classic
 * indicators built on them. Pure Kotlin, no I/O — a [Panel] in, plain arrays (indexed by panel day) out.
 */
internal object BreadthMath {
    const val YEAR = 252

    /** Liquid stocks, re-checked at every month-end and on the latest day. Days before the first month-end have no universe. */
    class Universe(val p: Panel) {
        private val anchor = IntArray(p.days) { -1 }
        val first: Int
        init {
            val ends = Market.monthEnds(p)
            first = ends.first()
            var k = 0
            for (d in first until p.days) { while (k + 1 < ends.size && ends[k + 1] <= d) k++; anchor[d] = ends[k] }
        }
        fun at(d: Int): List<Int> = if (d < first) emptyList() else Market.liquid(p, anchor[d])
    }

    /** Per day: stocks up / down / unchanged, rupees traded in each camp, and the mean and spread of the day's returns. */
    class Daily(val adv: IntArray, val dec: IntArray, val flat: IntArray, val upValue: DoubleArray, val downValue: DoubleArray, val mean: DoubleArray, val spread: DoubleArray)

    fun daily(u: Universe): Daily {
        val p = u.p; val n = p.days
        val out = Daily(IntArray(n), IntArray(n), IntArray(n), DoubleArray(n), DoubleArray(n), DoubleArray(n) { Double.NaN }, DoubleArray(n) { Double.NaN })
        for (d in u.first until n) {
            var a = 0; var b = 0; var z = 0; var up = 0.0; var down = 0.0; var sum = 0.0; var sq = 0.0
            for (s in u.at(d)) {
                val r = p.ret[s][d]; if (r.isNaN()) continue
                val v = p.value[s][d].let { if (it.isNaN()) 0.0 else it.toDouble() }
                if (r > 0f) { a++; up += v } else if (r < 0f) { b++; down += v } else z++
                sum += r; sq += r.toDouble() * r
            }
            val k = a + b + z
            out.adv[d] = a; out.dec[d] = b; out.flat[d] = z; out.upValue[d] = up; out.downValue[d] = down
            if (k > 0) out.mean[d] = sum / k
            if (k > 1) out.spread[d] = sqrt(((sq - sum * sum / k) / (k - 1)).coerceAtLeast(0.0))
        }
        return out
    }

    /** Exponential average with the usual 2/(n+1) weight, seeded with the first value from [from]; a missing day keeps the last average. */
    fun ema(x: DoubleArray, from: Int, n: Int): DoubleArray {
        val out = DoubleArray(x.size) { Double.NaN }; val k = 2.0 / (n + 1); var e = Double.NaN
        for (d in from until x.size) { val v = x[d]; if (!v.isNaN()) e = if (e.isNaN()) v else e + k * (v - e); out[d] = e }
        return out
    }

    /** Simple average of the last [n] days from [from] on (missing days are left out); NaN until [n] days have passed. */
    fun sma(x: DoubleArray, from: Int, n: Int): DoubleArray {
        val out = DoubleArray(x.size) { Double.NaN }
        var sum = 0.0; var cnt = 0
        for (d in from until x.size) {
            if (!x[d].isNaN()) { sum += x[d]; cnt++ }
            val old = d - n
            if (old >= from && !x[old].isNaN()) { sum -= x[old]; cnt-- }
            if (d - from + 1 >= n && cnt > 0) out[d] = sum / cnt
        }
        return out
    }

    /** Percent of the day's universe trading above its own [n]-day simple average, from day [from]. */
    fun aboveAvg(u: Universe, n: Int, from: Int = u.first): DoubleArray {
        val p = u.p; val out = DoubleArray(p.days) { Double.NaN }
        for (d in maxOf(from, u.first, n - 1) until p.days) {
            var hit = 0; var tot = 0
            for (s in u.at(d)) { val px = p.adj[s][d]; if (px.isNaN()) continue; val m = Market.sma(p, s, d, n) ?: continue; tot++; if (px > m) hit++ }
            if (tot > 0) out[d] = hit * 100.0 / tot
        }
        return out
    }

    class HiLo(val highs: IntArray, val lows: IntArray, val total: IntArray)

    /**
     * New 52-week closing highs and lows per day: today's adjusted close is the highest (lowest) of the last 252 sessions
     * and today, for stocks that traded on more than half of them — the count /regime shows. Valid from day 252.
     */
    fun hiLo(u: Universe): HiLo {
        val p = u.p; val n = p.days
        val flags = arrayOfNulls<ByteArray>(p.symbols.size)
        val out = HiLo(IntArray(n), IntArray(n), IntArray(n))
        for (d in maxOf(YEAR, u.first) until n) for (s in u.at(d)) {
            val f = (flags[s] ?: extremes(p.adj[s]).also { flags[s] = it })[d].toInt()
            if (f and 4 != 0) out.total[d]++
            if (f and 1 != 0) out.highs[d]++
            if (f and 2 != 0) out.lows[d]++
        }
        return out
    }

    /** Per day for one stock: bit 1 = at its 52-week closing high, bit 2 = at its low, bit 4 = enough history to say. */
    private fun extremes(a: FloatArray): ByteArray {
        val n = a.size; val out = ByteArray(n)
        val hi = IntArray(n); var h0 = 0; var h1 = 0      // indices whose prices fall from front to back: the front is the window's high
        val lo = IntArray(n); var l0 = 0; var l1 = 0
        var seen = 0
        for (d in 0 until n) {
            val start = d - YEAR
            if (start > 0 && !a[start - 1].isNaN()) seen--
            val v = a[d]
            if (!v.isNaN()) {
                seen++
                while (h1 > h0 && a[hi[h1 - 1]] <= v) h1--
                hi[h1++] = d
                while (l1 > l0 && a[lo[l1 - 1]] >= v) l1--
                lo[l1++] = d
            }
            while (h1 > h0 && hi[h0] < start) h0++
            while (l1 > l0 && lo[l0] < start) l0++
            if (d >= YEAR && !v.isNaN() && seen > YEAR / 2) out[d] = (4 + (if (hi[h0] == d) 1 else 0) + (if (lo[l0] == d) 2 else 0)).toByte()
        }
        return out
    }

    /** A stock's highest and lowest adjusted close over the 252 sessions to [d] and that day, or null with too little history. */
    fun range52(p: Panel, s: Int, d: Int): Pair<Float, Float>? {
        var hi = Float.NEGATIVE_INFINITY; var lo = Float.POSITIVE_INFINITY; var cnt = 0
        for (t in maxOf(0, d - YEAR)..d) { val x = p.adj[s][t]; if (!x.isNaN()) { if (x > hi) hi = x; if (x < lo) lo = x; cnt++ } }
        return if (d < YEAR || cnt <= YEAR / 2) null else hi to lo
    }

    private fun asOf(a: FloatArray, d: Int): Float { var i = d; while (i >= 0) { if (!a[i].isNaN()) return a[i]; i-- }; return Float.NaN }

    /** Returns in percent, sorted, from day [a] to day [b] for every stock that was in the universe on day [a] (a stock that stops trading keeps its last price). */
    fun returns(u: Universe, a: Int, b: Int): DoubleArray {
        val p = u.p; val out = ArrayList<Double>()
        for (s in u.at(a)) { val x = asOf(p.adj[s], a); val y = asOf(p.adj[s], b); if (!x.isNaN() && !y.isNaN() && x > 0f) out += (y / x - 1.0) * 100 }
        return out.toDoubleArray().also { it.sort() }
    }

    /** [q] in 0..1 of an ascending array, interpolating between neighbours. */
    fun quantile(sorted: DoubleArray, q: Double): Double {
        val i = q * (sorted.size - 1); val lo = i.toInt(); val hi = minOf(lo + 1, sorted.size - 1)
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)
    }

    /** How many values fall in each [step]-wide bin from [lo] up to [hi]; values outside are not counted. */
    fun bins(xs: DoubleArray, lo: Double, hi: Double, step: Double): IntArray {
        val out = IntArray(Math.round((hi - lo) / step).toInt())
        for (x in xs) { if (x < lo || x >= hi) continue; out[minOf(out.size - 1, ((x - lo) / step).toInt())]++ }
        return out
    }

    /** The /regime labels, from the share of stocks above their 50- and 200-day averages. */
    fun regime(above50: Double, above200: Double) = when {
        above200 >= 60 && above50 >= 55 -> "Broad uptrend"
        above200 <= 40 && above50 <= 45 -> "Broad downtrend"
        above50 > above200 + 10 -> "Recovering"
        above50 < above200 - 10 -> "Weakening"
        else -> "Mixed"
    }
}

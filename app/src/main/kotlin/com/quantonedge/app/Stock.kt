package com.quantonedge.app

import java.util.Locale
import kotlin.math.abs

/** A holding, watchlist quote, or whole-portfolio summary for what-if projections. */
sealed class Stock {
    abstract val name: String
    abstract val ltp: Double

    /** Portfolio holding row. */
    data class Holding(
        override val name: String,
        val qty: Double,
        val avg: Double,
        val invested: Double,
        override val ltp: Double,
    ) : Stock() {
        val current get() = qty * ltp
        val pnl get() = current - invested
        val pnlPct get() = if (invested != 0.0) pnl / invested * 100 else 0.0
    }

    /** Watchlist quote (no quantity owned). */
    data class Quote(
        override val name: String,
        val exchange: String,
        override val ltp: Double,
    ) : Stock()

    /** Whole-portfolio summary (Invested / Current). */
    data class Portfolio(val invested: Double, val current: Double) : Stock() {
        override val name get() = "My portfolio"
        override val ltp get() = current
        val pnl get() = current - invested
        val pnlPct get() = if (invested != 0.0) pnl / invested * 100 else 0.0
    }

    /** Same instrument (ignoring price changes)? */
    fun sameAs(other: Stock?) = other != null && other::class == this::class && other.name == name &&
        (this !is Quote || (other as Quote).exchange == exchange)     // the same symbol on NSE and BSE are two rows
}

/** Indian-style number formatting (1,23,45,678) — done by hand so it's identical on every device. */
object Fmt {
    private fun group(intPart: String): String {
        if (intPart.length <= 3) return intPart
        val last3 = intPart.takeLast(3)
        val rest = intPart.dropLast(3).reversed().chunked(2).joinToString(",").reversed()
        return "$rest,$last3"
    }

    private fun format(v: Double, decimals: Int): String {
        val s = String.format(Locale.US, "%.${decimals}f", abs(v))
        val int = s.substringBefore('.')
        val frac = if (decimals > 0) "." + s.substringAfter('.') else ""
        return (if (v < 0 && s.any { it in '1'..'9' }) "-" else "") + group(int) + frac
    }

    /** "−" only when the rounded figure is not zero, so a tiny loss never prints as "−0". */
    private fun sign(v: Double, body: String) = if (v < 0 && body.any { it in '1'..'9' }) "−" else "+"

    /** Reads a number the way this app prints it: "50,000", "₹1,23,456.5". */
    fun parse(text: String?): Double? = text?.replace(",", "")?.replace("₹", "")?.trim()?.toDoubleOrNull()

    fun price(v: Double): String = format(v, 2)
    fun amount(v: Double): String = format(v, 0)
    fun signed(v: Double): String = format(abs(v), 0).let { sign(v, it) + it }
    fun signedPrice(v: Double): String = format(abs(v), 2).let { sign(v, it) + it }

    /** Full (1,23,45,678) or short (1.23 Cr / 5.12 L) rupee amount. */
    fun money(v: Double, compact: Boolean): String {
        val a = abs(v)
        if (!compact || a < 1e5) return format(v, 0)
        // 99.995 L and up would print as "100 L": that is a crore.
        val s = (if (a >= 1e7 || a / 1e5 >= 99.995) String.format(Locale.US, "%.2f Cr", a / 1e7)
        else String.format(Locale.US, "%.2f L", a / 1e5)).replace(".00 ", " ")  // "5 L", not "5.00 L"
        return (if (v < 0) "-" else "") + s
    }

    fun signedMoney(v: Double, compact: Boolean) = money(abs(v), compact).let { sign(v, it) + it }

    /** "+10%", "−2.5%", "0%". */
    fun pct(p: Double): String {
        val a = abs(p)
        val body = if (a % 1.0 == 0.0) a.toLong().toString() else String.format(Locale.US, "%.1f", a)
        return (if (p < 0) "−" else if (p > 0) "+" else "") + body + "%"
    }

    /** Always one decimal: "+16.2%". */
    fun pct1(p: Double) = String.format(Locale.US, "%.1f", abs(p)).let { sign(p, it) + it + "%" }

    fun qty(v: Double): String =
        if (v % 1.0 == 0.0) format(v, 0)
        else String.format(Locale.US, "%.4f", v).trimEnd('0').trimEnd('.')
}

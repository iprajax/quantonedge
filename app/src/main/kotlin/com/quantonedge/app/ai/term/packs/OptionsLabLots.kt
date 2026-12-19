package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.Fmt
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.DerivChain
import com.quantonedge.app.ai.term.ExchangeFeeds
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.OptionsLab.short
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor

/** /lotvalue [symbol] — what one F&O lot is worth (lot size × last close) across every F&O stock, and how much it typically swings in a day. */
object OptionsLabLotValueFeature : Feature {
    override val id = "lotvalue"
    override val usage = "/lotvalue RELIANCE"
    override val help = "What one F&O lot is worth: lot size × last close for every F&O stock, with its typical daily swing"
    override val group = Group.DERIVATIVES
    override val method = "Lot sizes are NSE's fo_mktlots.csv (current contract month; later months show revisions). Price is the official close in NSE's latest full bhavcopy, so one lot = lot size × close. The typical day is the average size of the stock's daily move over the last 20 sessions in the history on the phone, applied to one lot. The scatter shows the F&O stocks with the highest traded value that day. Index lots use the index's last close on the phone. Contract value is not the margin a broker asks for."
    override val triggers = listOf(Regex("""(?i)\blot (size|value)s?\b"""), Regex("""(?i)\b(f&o|futures?|options?) contract (value|size)s?\b"""))
    override val visuals = listOf(
        Visual("netbars", "F&O stocks by value of one lot", Family.DERIVATIVES,
            whenToUse = "See how many F&O stocks fall in each band of contract value, from the smallest lots to the largest",
            decision = "What size of position one lot commits you to", arg = "RELIANCE", keywords = listOf("lot size", "contract value", "f&o", "futures", "one lot", "notional")),
        Visual("scatter", "Lot value vs typical daily swing", Family.DERIVATIVES,
            whenToUse = "Compare the most traded F&O stocks by what a lot is worth and how much it usually moves in a day",
            decision = "Which contracts swing more rupees per lot than you are comfortable with", arg = "RELIANCE", keywords = listOf("lot", "daily swing", "risk per lot", "volatility", "f&o stocks")),
        Visual("block:table", "Most traded F&O lots: size, value, typical day", Family.DERIVATIVES,
            whenToUse = "Read lot size, contract value and typical one-day swing for the most traded F&O stocks",
            decision = "Whether a contract fits your capital before you look at margin", arg = "RELIANCE"),
    )
    const val PLOTTED = 16
    const val SWING_DAYS = 20

    private class Contract(val lot: OptionsLab.Lot, val price: Double, val turnoverCr: Double, val swingPct: Double?) {
        val value get() = lot.now * price
        val swing get() = swingPct?.let { value * it / 100 }
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val lots = OptionsLab.lots(runCatching { f.get(OptionsLab.LOTS_URL) }.getOrDefault(""))
        if (lots.isEmpty()) return Card.error("Couldn't load NSE's F&O lot-size file just now. Try again in a moment.")
        val (day, closes) = ExchangeFeeds.latestDelivery(f) ?: return Card.error("Couldn't load NSE's latest closing prices just now. Try again in a moment.")
        val want = arg.trim().takeIf { it.isNotEmpty() }?.let { DerivChain.index(it) ?: f.resolve(it) ?: it.uppercase() }
        return build(lots, day, closes, f.market(60), f.indexHistory(), want)
    }

    private fun lakh(v: Double) = "₹" + Fmt.money(v, true)
    private fun swingPct(p: Panel?, symbol: String): Double? {
        val i = p?.of(symbol) ?: return null
        val r = p.ret[i].filter { !it.isNaN() }.takeLast(SWING_DAYS)
        return if (r.size < SWING_DAYS) null else r.sumOf { abs(it.toDouble()) } / r.size * 100
    }

    fun build(lots: Map<String, OptionsLab.Lot>, day: LocalDate, closes: List<ExchangeFeeds.DeliveryRow>, panel: Panel?, indices: Map<String, List<Sectors.IndexDay>>, want: String?): String {
        val bySymbol = closes.associateBy { it.symbol }
        val stocks = lots.values.filter { !it.index }.mapNotNull { l -> bySymbol[l.symbol]?.let { Contract(l, it.close, it.turnoverCr, swingPct(panel, l.symbol)) } }.sortedBy { it.value }
        if (stocks.size < 10) return Card.error("NSE's lot-size file and closing prices for ${short(day)} don't line up right now. Try again in a moment.")
        val indexLots = lots.values.filter { it.index }.mapNotNull { l -> indices.entries.firstOrNull { it.key.equals(l.name, ignoreCase = true) }?.value?.lastOrNull()?.let { l to it } }
        val median = stocks[stocks.size / 2]; val small = stocks.first(); val large = stocks.last()
        val mine = want?.let { w -> stocks.firstOrNull { it.lot.symbol == w } }
        val mineIndex = want?.let { w -> indexLots.firstOrNull { it.first.symbol == w } }
        if (want != null && mine == null && mineIndex == null) return Card.error("$want has no F&O lot in NSE's list for ${stocks.first().lot.months.first().first}. Try /lotvalue RELIANCE, or /lotvalue for every F&O stock.", "/lotvalue")

        // equal bands of contract value, in ₹ lakh, sized so the whole range fits in about seven bars
        val lo = small.value / 1e5; val hi = large.value / 1e5
        val width = listOf(0.5, 1.0, 2.0, 2.5, 5.0, 10.0, 25.0, 50.0).first { (hi - lo) / it <= 7 || it == 50.0 }
        val from = floor(lo / width) * width
        val bands = (0 until ceil((hi - from) / width + 1e-9).toInt().coerceAtLeast(1)).map { i -> from + i * width }
        fun trim(v: Double) = if (v % 1.0 == 0.0) v.toInt().toString() else v.toString()
        fun inBand(c: Contract, b: Double) = c.value / 1e5 >= b && c.value / 1e5 < b + width
        val revised = stocks.filter { it.lot.next != null }
        val busiest = stocks.filter { it.swingPct != null }.sortedByDescending { it.turnoverCr }.take(PLOTTED)
        val plotted = (busiest + listOfNotNull(mine?.takeIf { it.swingPct != null && it !in busiest }))
        val listed = (listOfNotNull(mine) + stocks.sortedByDescending { it.turnoverCr }.filter { it !== mine }).take(8)
        val month = small.lot.months.first().first

        val headline = when {
            mine != null -> "${mine.lot.symbol} · ${lakh(mine.value)} a lot"
            mineIndex != null -> "${mineIndex.first.symbol} · ${lakh(mineIndex.first.now * mineIndex.second.close)} a lot"
            else -> "${lakh(median.value)} · the median F&O lot"
        }
        val sub = when {
            mine != null -> "${N.num(mine.lot.now.toDouble(), 0)} shares × ₹${N.num(mine.price)} · larger than ${stocks.count { it.value < mine.value }} of ${stocks.size} F&O stocks" +
                (mine.swing?.let { " · a typical day moves it ${N.inr(it)}" } ?: "") + (mine.lot.next?.let { " · lot becomes ${N.num(it.second.toDouble(), 0)} from ${it.first}" } ?: "")
            mineIndex != null -> "${N.num(mineIndex.first.now.toDouble(), 0)} units × ${N.num(mineIndex.second.close)} (${short(mineIndex.second.date)} close) · the median stock lot is ${lakh(median.value)}"
            else -> "${stocks.size} F&O stocks, ${short(day)} close · from ${lakh(small.value)} (${small.lot.symbol}) to ${lakh(large.value)} (${large.lot.symbol})"
        }
        val card = Card("F&O lot value · $month contracts · ${short(day)} close", "blue")
            .headline(headline, sub)
            .viz("netbars", 62 + bands.size * 26, mapOf("unit" to "", "horizontal" to true, "color" to "blue", "yLabel" to "Value of one lot", "xLabel" to "F&O stocks",
                "items" to bands.map { b -> val inside = stocks.filter { inBand(it, b) }
                    mapOf("label" to "₹${trim(b)}–${trim(b + width)} L", "value" to inside.size, "note" to (if (mine != null && inBand(mine, b)) "${mine.lot.symbol} is here · " else "") + inside.sortedByDescending { it.turnoverCr }.take(3).joinToString(", ") { it.lot.symbol }) }),
                "How many F&O stocks have one lot worth that much (lot size × ${short(day)} close), in ₹ lakh bands. Tap a bar for its most traded names" + (mine?.let { " and where ${it.lot.symbol} sits" } ?: "") + ".")
        if (plotted.size >= 3) card.viz("scatter", 280, mapOf("xLabel" to "One lot (₹ lakh)", "yLabel" to "Typical daily move (%)", "xUnit" to "", "yUnit" to "%", "xZero" to false, "sizeLabel" to "Bubble = ₹ swing",
            "xShort" to "Lot ₹ lakh", "yShort" to "day",
            "points" to plotted.map { mapOf("label" to it.lot.symbol, "x" to it.value / 1e5, "y" to it.swingPct, "size" to it.swing, "color" to (if (it === mine) "saffron" else "blue"),
                "note" to "Lot ${N.num(it.lot.now.toDouble(), 0)} × ₹${N.num(it.price)} = ${lakh(it.value)} · typical day ${N.inr(it.swing ?: 0.0)} a lot") }),
            "The ${busiest.size} most traded F&O stocks on ${short(day)}. Across: what one lot is worth. Up: the stock's average daily move over its last $SWING_DAYS sessions. Bubble: that move in rupees for one lot. Tap a bubble.")
        card.table(if (mine != null) "${mine.lot.symbol} and the most traded F&O stocks" else "Most traded F&O stocks · ${short(day)}", listOf("Stock", "Lot", "Close", "One lot", "Typical day"), listed.map {
            Card.TableRow(listOf(it.lot.symbol, N.num(it.lot.now.toDouble(), 0), "₹" + N.num(it.price), lakh(it.value), it.swing?.let { v -> "±" + N.inr(v) } ?: "—"), tones = listOf("", "", "", "blue", ""), action = "/optionchain ${it.lot.symbol}", highlight = it === mine) })
        if (indexLots.isNotEmpty()) card.rows("Index contracts", indexLots.map { (l, d) -> Card.Row(l.symbol, "${N.num(l.now.toDouble(), 0)} units × ${N.num(d.close)} · ${short(d.date)} close", lakh(l.now * d.close), action = "/optionchain ${l.symbol}") })
        val revisedText = if (revised.isEmpty()) "" else " NSE has set a different lot from a later contract month for ${revised.size} of these stocks" +
            revised.maxByOrNull { it.turnoverCr }?.let { " (for example ${it.lot.symbol}: ${N.num(it.lot.now.toDouble(), 0)} now, ${N.num(it.lot.next!!.second.toDouble(), 0)} from ${it.lot.next!!.first})" }.orEmpty() + "."
        val focus = mine?.lot?.symbol ?: mineIndex?.first?.symbol ?: listed.first().lot.symbol
        return card
            .note("Contract value is the size of the position one lot controls, not the money needed: brokers ask for a margin that is a fraction of it for futures, and option buyers pay only the premium.$revisedText")
            .sources("NSE").pills("/optionchain $focus", "/expmove $focus", "/oiwall $focus", "/foban", "/oispurts")
            .put("stocks", stocks.size).put("median_lot_value", median.value)
            .json((mine?.let { "One ${it.lot.symbol} F&O lot is ${N.num(it.lot.now.toDouble(), 0)} shares × ₹${N.num(it.price)} = ${lakh(it.value)} on the ${short(day)} close" + (it.swing?.let { v -> ", and a typical day moves it about ${N.inr(v)}" } ?: "") + ". " }
                ?: mineIndex?.let { "One ${it.first.symbol} lot is ${N.num(it.first.now.toDouble(), 0)} units × ${N.num(it.second.close)} = ${lakh(it.first.now * it.second.close)}. " } ?: "") +
                "Across ${stocks.size} F&O stocks the median lot is worth ${lakh(median.value)} (${median.lot.symbol}), from ${lakh(small.value)} (${small.lot.symbol}) to ${lakh(large.value)} (${large.lot.symbol}), $month contracts.$revisedText Source: NSE.")
    }
}

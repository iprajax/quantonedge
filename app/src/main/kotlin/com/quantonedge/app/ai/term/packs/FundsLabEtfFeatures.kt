package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.FundsData
import com.quantonedge.app.ai.term.GlobalGoldFeature
import com.quantonedge.app.ai.term.GlobalKit
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Series
import com.quantonedge.app.ai.term.Visual
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit

/** Shared loading for the ETF cards: NSE's live ETF board joined to NSE's ETF list. */
internal object FundsLabEtfKit {
    class Etf(val q: FundsLabEtfs.Quote, val l: FundsLabEtfs.Listed) { val key get() = FundsLabEtfs.keyName(l.key) }
    class Loaded(val board: FundsLabEtfs.Board?, val list: Map<String, FundsLabEtfs.Listed>) {
        val etfs get() = board?.quotes.orEmpty().mapNotNull { q -> list[q.symbol]?.let { Etf(q, it) } }
    }

    suspend fun load(f: Fetch): Loaded = coroutineScope {
        val b = async { FundsLabEtfs.board(f.nse("etf")) }
        val l = async { FundsLabEtfs.list(runCatching { f.get(FundsLabEtfs.LIST_URL) }.getOrDefault("")) }
        Loaded(b.await(), l.await())
    }

    fun error(l: Loaded) = when {
        l.board == null -> Card.error("No ETF prices from NSE right now. Try again in a minute.", "/etfs")
        l.list.isEmpty() -> Card.error("Couldn't read NSE's ETF list (underlying and ISIN of each ETF) just now. Try again in a minute.", "/etfs")
        else -> Card.error("None of NSE's ETF prices matched its ETF list. Try again in a minute.", "/etfs")
    }

    fun cr(v: Double) = Flows.round(v / 1e7, 2)
}

/** The exchange cards: /etfmap, /etfpremium, /etftrack, /sgbmap. */
object FundsLabEtfCards {
    /** /etfmap [class] — value traded in ETFs by asset class and underlying, and what each underlying did over a year. */
    object EtfMap : Feature {
        override val id = "etfmap"
        override val usage = "/etfmap [equity|commodity|debt|global]"
        override val help = "Where ETF money trades on NSE: value traded by asset class and underlying, and each underlying's 1-year move"
        override val group = Group.FUNDS
        override val method = "NSE's live ETF board (price, value traded, 1-year change) joined to NSE's ETF list (asset class and underlying of each ETF). " +
            "An underlying's 1-year move is that of its most traded ETF, so it includes that ETF's costs and tracking."
        override val visuals = listOf(
            Visual("treemap", "ETF value traded by underlying, coloured by the day's move", Family.FUNDS, "See where ETF trading on NSE goes — Nifty 50, gold, silver, liquid, banks — and how each moved today",
                "Which ETF underlyings are liquid enough to look at", "", listOf("etf map", "etf trading", "gold etf", "etf categories")),
            Visual("rankbars", "Each underlying's 1-year move", Family.FUNDS, "Compare what the most traded ETF of each underlying did over the past year",
                "Which asset or index ETFs moved most over a year", "", listOf("etf returns", "1 year", "gold vs nifty")),
            Visual("block:table", "Underlyings with ETF count and traded value", Family.FUNDS, "Read each underlying's number of ETFs, value traded and its most traded ETF", "Which underlying to open in /etfpremium"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(FundsLabEtfKit.load(f), arg)

        internal fun build(l: FundsLabEtfKit.Loaded, arg: String = ""): String {
            val all = l.etfs.ifEmpty { return FundsLabEtfKit.error(l) }
            val want = arg.trim().lowercase()
            val etfs = if (want.isEmpty()) all else all.filter { it.l.assetClass.lowercase().startsWith(want) || it.key.lowercase().contains(want) }
            if (etfs.isEmpty()) return Card.error("No ETF class or underlying matches \"${arg.trim()}\". Try /etfmap equity, /etfmap commodity, /etfmap debt or /etfmap gold.")
            val total = etfs.sumOf { it.q.traded }
            if (total <= 0) return Card.error("No ETF value traded on NSE yet in this session. Try again after the market opens.")
            class Und(val key: String, val cls: String, val members: List<FundsLabEtfKit.Etf>) { val traded = members.sumOf { it.q.traded }; val lead = members.maxBy { it.q.traded } }
            val unds = etfs.groupBy { it.l.assetClass to it.key.lowercase() }.map { (k, v) -> Und(v.first().key, k.first, v) }.sortedByDescending { it.traded }
            val classes = unds.groupBy { it.cls }.toList().sortedByDescending { e -> e.second.sumOf { it.traded } }
            val tiles = unds.take(10)
            val moved = unds.filter { it.lead.q.year != null }.take(12).sortedByDescending { it.lead.q.year }
            val asOf = l.board!!.asOf
            val lead = unds.first(); val cls0 = classes.first()
            val card = Card("ETFs on NSE · value traded" + (if (asOf.isNotEmpty()) " · $asOf" else ""), "blue")
                .headline("${Flows.rupees(total)} traded in ${etfs.size} ETFs", "${cls0.first} ${N.num(cls0.second.sumOf { it.traded } * 100 / total, 0)}% · top underlying ${lead.key} ${N.num(lead.traded * 100 / total, 0)}% (${lead.members.size} ETFs)")
                .viz("treemap", 280, mapOf("items" to tiles.map { u -> mapOf("label" to FundsLabEtfs.tileName(u.key), "value" to FundsLabEtfKit.cr(u.traded), "change" to Flows.round(u.lead.q.change, 2)) }),
                    "The ${tiles.size} most traded underlyings: tile size = value traded in this session (square-root scaled), colour = the day's price change of each one's most traded ETF. Tap a tile.")
            if (moved.isNotEmpty()) card.viz("rankbars", 44 + moved.size * 21, mapOf("unit" to "%", "digits" to 1, "yLabel" to "Underlying", "xLabel" to "1-year change (%)",
                    "items" to moved.map { u -> mapOf("label" to u.key, "value" to Flows.round(u.lead.q.year!!, 1), "note" to "via ${u.lead.q.symbol} · ${Flows.rupees(u.traded)} traded today") }),
                    "1-year price change of the most traded ETF on each of the ${moved.size} most traded underlyings, in %. Tap a bar for the ETF.")
            card.table("Underlyings by value traded", listOf("Underlying", "ETFs", "Traded", "Most traded"), unds.take(12).map { u ->
                Card.TableRow(listOf(u.key, u.members.size.toString(), Flows.rupees(u.traded), u.lead.q.symbol), emptyList(), "/etfpremium ${u.key.lowercase()}") })
                .note("Value traded is for the session shown and changes through the day. 1-year changes are exchange prices from NSE's board, not NAV returns. ${l.list.size} ETFs on NSE's list; ${all.size} have a price on the board.")
                .sources("NSE")
                .pills("/etfpremium ${lead.key.lowercase()}", "/etftrack ${lead.lead.q.symbol}", "/etfs", "/sgbmap", "/mfcat etf")
                .put("traded", Math.round(total)).put("as_of", asOf)
            return card.json("ETFs on NSE${if (asOf.isNotEmpty()) " as of $asOf" else ""}: ${Flows.rupees(total)} traded across ${etfs.size} ETFs; ${cls0.first} ETFs took ${N.num(cls0.second.sumOf { it.traded } * 100 / total, 0)}% and the top underlying was ${lead.key} " +
                "(${Flows.rupees(lead.traded)}, most traded ${lead.lead.q.symbol}). Source: NSE.")
        }
    }

    /** /etfpremium [underlying] — how far each ETF's price sits from its NAV, for ETFs on one underlying or the most traded overall. */
    object EtfPremium : Feature {
        override val id = "etfpremium"
        override val usage = "/etfpremium [nifty 50|gold|silver|bank]"
        override val help = "Premium or discount of ETF prices to their NAV, for one underlying or the most traded ETFs"
        override val group = Group.FUNDS
        const val LIMIT = 25.0
        override val method = "NSE's ETF board gives each ETF's previous close and its NAV for the same day (the board's NAV date); the gap is close ÷ NAV − 1. " +
            "ETFs whose price and NAV are over ${LIMIT.toInt()}% apart are left out as not comparable (a unit split or a stale NAV). Up to 12 ETFs, most traded first."
        override val visuals = listOf(
            Visual("rankbars", "ETF price against NAV, ranked", Family.FUNDS, "See which ETFs on the same index or metal closed above or below what they hold",
                "Which ETF's price sits closest to its NAV", "nifty 50", listOf("etf premium", "etf discount", "nav vs price", "inav")),
            Visual("rankbars", "Value traded in the same ETFs", Family.FUNDS, "Compare how much each of these ETFs trades, since thin trading widens the gap to NAV",
                "Which ETF has the liquidity to trade near NAV", "nifty 50", listOf("etf liquidity", "etf volume", "traded value")),
            Visual("block:table", "Price, NAV, gap and value traded", Family.FUNDS, "Read each ETF's close, NAV, gap and value traded side by side", "Which ETF to check with /etftrack", "nifty 50"),
        )

        override suspend fun run(arg: String, f: Fetch): String = build(FundsLabEtfKit.load(f), arg)

        internal fun build(l: FundsLabEtfKit.Loaded, arg: String = ""): String {
            val all = l.etfs.ifEmpty { return FundsLabEtfKit.error(l) }
            val want = arg.trim().lowercase()
            val pool = if (want.isEmpty()) all else all.filter { it.key.lowercase() == want }.ifEmpty { all.filter { it.key.lowercase().contains(want) || it.l.underlying.lowercase().contains(want) } }
            if (pool.isEmpty()) return Card.error("No ETF underlying matches \"${arg.trim()}\". Try /etfpremium nifty 50, /etfpremium gold or /etfpremium silver.", "/etfmap")
            val priced = pool.filter { it.q.premium != null }
            val ok = priced.filter { kotlin.math.abs(it.q.premium!!) <= LIMIT }
            val set = ok.sortedByDescending { it.q.traded }.take(12)
            if (set.isEmpty()) return Card.error("NSE's board has no NAV for these ETFs right now. Try again later in the day.", "/etfmap")
            val navDate = l.board!!.navDate
            val name = if (want.isEmpty()) "most traded" else set.first().key
            val first = set.first(); val wide = set.maxBy { kotlin.math.abs(it.q.premium!!) }
            val lo = set.minOf { it.q.premium!! }; val hi = set.maxOf { it.q.premium!! }; val med = FundsLabAmfi.median(set.map { it.q.premium!! })!!
            val card = Card("ETF price vs NAV · $name" + (navDate?.let { " · NAV of ${FundsLabText.day(it)}" } ?: ""), "saffron")
                .headline("${first.q.symbol} ${N.pct(first.q.premium!!, 2)} vs NAV", "most traded of ${pool.size} $name ETFs · gaps from ${N.pct(lo, 2)} to ${N.pct(hi, 2)} · widest ${wide.q.symbol}", "")
                .viz("rankbars", 44 + set.size * 21, mapOf("unit" to "%", "digits" to 2, "yLabel" to "ETF", "xLabel" to "Close vs NAV (%)",
                    "ref" to mapOf("value" to Flows.round(med, 2), "label" to "Median ${N.pct(med, 2)}"),
                    "items" to set.sortedByDescending { it.q.premium }.map { e -> mapOf("label" to e.q.symbol, "value" to Flows.round(e.q.premium!!, 2), "color" to if (e.q.premium!! >= 0) "saffron" else "blue",
                        "note" to "close ₹${N.num(e.q.prevClose)} · NAV ₹${N.num(e.q.nav!!)} · ${Flows.rupees(e.q.traded)} traded") }),
                    "Previous close against the NAV for the same day, in %: saffron = closed above the value of what it holds, blue = below; dashed line = median. Tap a bar.")
                .viz("rankbars", 40 + set.size * 21, mapOf("unit" to "₹ Cr", "digits" to 2, "yLabel" to "ETF", "xLabel" to "Value traded (₹ Cr)",
                    "items" to set.mapIndexed { i, e -> mapOf("rank" to i + 1, "label" to e.q.symbol, "value" to FundsLabEtfKit.cr(e.q.traded), "note" to "gap to NAV ${N.pct(e.q.premium!!, 2)}") }),
                    "Value traded in this session for the same ETFs, ₹ crore. Thinly traded ETFs tend to sit further from their NAV.")
                .table("Price and NAV", listOf("ETF", "Close", "NAV", "Gap", "Traded"), set.map { e ->
                    Card.TableRow(listOf(e.q.symbol, N.num(e.q.prevClose), N.num(e.q.nav!!), N.pct(e.q.premium!!, 2), Flows.rupees(e.q.traded)), listOf("", "", "", N.tone(e.q.premium!!), ""), "/etftrack ${e.q.symbol}") })
                .note((if (priced.size > ok.size) "${priced.size - ok.size} ETFs left out: price and NAV over ${LIMIT.toInt()}% apart. " else "") +
                    (if (pool.size > set.size) "Showing ${set.size} of ${pool.size} ETFs, most traded first. " else "") +
                    "The NAV is the fund's end-of-day value; during the session an ETF trades against its live indicative NAV, which this feed does not give.")
                .sources("NSE")
                .pills("/etftrack ${first.q.symbol}", "/etfmap", if (want.isEmpty()) "/etfpremium nifty 50" else "/etfpremium", "/etfs ${want.ifEmpty { "gold" }}")
                .put("as_of", l.board.asOf)
            return card.json("${name.replaceFirstChar { it.uppercase() }} ETFs on NSE" + (navDate?.let { ", NAV of ${FundsLabText.day(it)}" } ?: "") + ": the most traded, ${first.q.symbol}, closed ${N.pct(first.q.premium!!, 2)} from its NAV; " +
                "across ${set.size} ETFs gaps ran from ${N.pct(lo, 2)} to ${N.pct(hi, 2)}, widest at ${wide.q.symbol}. Source: NSE.")
        }
    }

    /** /etftrack SYMBOL — an ETF's closing price against its NAV for a year: how often and how far it traded away from what it holds. */
    object EtfTrack : Feature {
        override val id = "etftrack"
        override val usage = "/etftrack NIFTYBEES"
        override val help = "An ETF's daily closing price against its NAV over a year: premium, discount and how far they drifted"
        override val group = Group.FUNDS
        override val method = "NSE's ETF list gives the ETF's ISIN; AMFI's NAV file maps the ISIN to the scheme; a year of daily NAVs comes from mfapi.in (AMFI's NAVs) and daily closes from the quote feed. Days with both are compared: gap = close ÷ NAV − 1."
        override val visuals = listOf(
            Visual("balance", "ETF closing price and NAV", Family.FUNDS, "See an ETF's price and NAV move together over a year", "Whether the ETF's price follows what it holds", "NIFTYBEES",
                listOf("etf nav", "price vs nav", "tracking")),
            Visual("premium", "Daily premium or discount to NAV", Family.FUNDS, "See on which days an ETF closed above or below its NAV, and by how much",
                "How wide the gap to NAV usually is before trading this ETF", "NIFTYBEES", listOf("etf premium", "etf discount", "tracking error")),
            Visual("block:table", "Gap to NAV in numbers", Family.FUNDS, "Read the median, widest premium and discount, and price against NAV change", "How closely the ETF tracked its NAV", "NIFTYBEES"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val sym = arg.trim().removePrefix("@").uppercase()
            if (sym.isEmpty()) return Card.error("Which ETF? Try /etftrack NIFTYBEES or /etftrack GOLDBEES.", "/etfs")
            val list = FundsLabEtfs.list(runCatching { f.get(FundsLabEtfs.LIST_URL) }.getOrDefault(""))
            if (list.isEmpty()) return Card.error("Couldn't read NSE's ETF list just now. Try again in a minute.")
            val etf = list[sym] ?: return Card.error("$sym is not on NSE's ETF list. Try /etftrack NIFTYBEES, or /etfs to find one.", "/etfs")
            val book = FundsLabAmfi.book(f) ?: return Card.error("Couldn't read AMFI's NAV file to find $sym's scheme just now. Try again in a minute.")
            val row = book.rows.firstOrNull { etf.isin in it.isins } ?: return Card.error("AMFI's NAV file has no scheme with $sym's ISIN (${etf.isin}).")
            val (navJson, chartJson) = coroutineScope {
                val n = async { runCatching { f.get(FundsData.navUrl(row.code, f.today.minusYears(1).minusDays(10), f.today)) }.getOrDefault("") }
                val c = async { f.chart("$sym.NS", "1y", "1d") }
                n.await() to c.await()
            }
            val nav = FundsData.parse(navJson) ?: return Card.error("Couldn't read $sym's NAV history from mfapi.in just now. Try again in a minute.")
            val px = Series.parse(chartJson) ?: return Card.error("Couldn't read $sym's daily prices from the quote feed just now. Try again in a minute.")
            return build(sym, etf, nav, px)
        }

        internal fun build(sym: String, etf: FundsLabEtfs.Listed, nav: FundsData.Scheme, px: Series): String {
            val navAt = nav.dates.zip(nav.navs).toMap()
            val days = px.dates.indices.mapNotNull { i -> navAt[px.dates[i]]?.let { n -> Triple(px.dates[i], px.close[i], n) } }
            if (days.size < 20) return Card.error("Too few days with both a closing price and a NAV for $sym (${days.size}).")
            val gap = days.map { (it.second / it.third - 1) * 100 }
            val med = FundsLabMath.pctile(gap.sorted(), 0.5)
            val hiI = gap.indices.maxBy { gap[it] }; val loI = gap.indices.minBy { gap[it] }
            val above = gap.count { it > 0 }; val below = gap.count { it < 0 }
            val pxChg = (days.last().second / days.first().second - 1) * 100; val navChg = (days.last().third / days.first().third - 1) * 100
            val first = days.first().first; val last = days.last().first
            val wide = gap.count { kotlin.math.abs(it) > 0.5 }
            return Card("$sym · ${etf.underlying} · price vs NAV · ${FundsLabText.day(first)} to ${FundsLabText.day(last)}", "saffron")
                .headline("Median gap ${N.pct(med, 2)} to NAV", "$above days above, $below below · latest ${N.pct(gap.last(), 2)} on ${FundsLabText.day(last)} · range ${N.pct(gap[loI], 2)} to ${N.pct(gap[hiI], 2)}")
                .viz("balance", 220, mapOf("x" to "date", "unit" to "nav", "xLabel" to "Date", "yLabel" to "₹ per unit",
                    "series" to listOf(mapOf("name" to "NAV", "color" to "blue", "points" to days.map { listOf(it.first.toString(), it.third) }),
                        mapOf("name" to "Closing price", "color" to "saffron", "points" to days.map { listOf(it.first.toString(), it.second) }))),
                    "NAV per unit (blue) and NSE closing price (saffron) in ₹, on the ${days.size} days that have both. Tap or drag to read a day.")
                .viz("premium", 200, mapOf("t" to days.map { it.first.toString() }, "v" to gap.map { Flows.round(it, 3) }, "median" to Flows.round(med, 3),
                    "yLabel" to "Close vs NAV (%)", "xLabel" to "Date", "above" to "above NAV", "below" to "below"),
                    "Closing price against that day's NAV, in %: saffron when the ETF closed above its NAV, blue below; dashed line = median. Tap a day.")
                .table("Gap to NAV", listOf("Measure", "Value"), listOf(
                    Card.TableRow(listOf("Median gap", N.pct(med, 2))),
                    Card.TableRow(listOf("Widest above NAV", "${N.pct(gap[hiI], 2)} · ${FundsLabText.day(days[hiI].first)}"), listOf("", "up")),
                    Card.TableRow(listOf("Widest below NAV", "${N.pct(gap[loI], 2)} · ${FundsLabText.day(days[loI].first)}"), listOf("", "down")),
                    Card.TableRow(listOf("Days over 0.5% away", "$wide of ${days.size}")),
                    Card.TableRow(listOf("Price change", N.pct(pxChg, 2)), listOf("", N.tone(pxChg))),
                    Card.TableRow(listOf("NAV change", N.pct(navChg, 2)), listOf("", N.tone(navChg)))))
                .note("${nav.name} (scheme ${nav.code}, ISIN ${etf.isin}). Closing prices are the exchange's last trades; the NAV is struck after the close, so small gaps are normal. Dividend payouts lower both on the record date.")
                .sources("NSE", FundsData.SOURCE, GlobalKit.SOURCE)
                .pills("/etfpremium ${FundsLabEtfs.keyName(etf.key).lowercase()}", "/etfmap", "/quote $sym", "/etfs ${etf.underlying.split(' ').first().lowercase()}")
                .put("median_gap_pct", Flows.round(med, 3))
                .json("$sym (${etf.underlying}) from ${FundsLabText.day(first)} to ${FundsLabText.day(last)}: on ${days.size} days with both, the close was a median ${N.pct(med, 2)} from NAV, above on $above days and below on $below; " +
                    "widest ${N.pct(gap[hiI], 2)} (${FundsLabText.day(days[hiI].first)}) and ${N.pct(gap[loI], 2)} (${FundsLabText.day(days[loI].first)}). Price ${N.pct(pxChg, 2)} against NAV ${N.pct(navChg, 2)}. Sources: NSE, AMFI via mfapi.in, Yahoo Finance.")
        }
    }

    /** /sgbmap — sovereign gold bond series by price against gold, time to maturity and interest yield on today's price. */
    object SgbMap : Feature {
        override val id = "sgbmap"
        override val usage = "/sgbmap"
        override val help = "Sovereign gold bonds by price against gold, years to maturity and interest yield on today's price"
        override val group = Group.FUNDS
        /** RBI's terms for every SGB series still listed: 2.5% a year on the issue price, paid half-yearly. */
        const val COUPON = 2.5
        override val method = "NSE's sovereign gold bond board (last price, issue price, value traded). Gold per gram is derived from the gold future (US$ per troy ounce) × USD/INR ÷ 31.1035 — an international price before India's import duty and GST. " +
            "Maturity month is read from the NSE symbol (SGBFEB32IV = February 2032). Interest yield on price = $COUPON% of the issue price ÷ today's price (RBI's terms for the series still listed)."
        override val visuals = listOf(
            Visual("scatter", "Gold bonds: price vs gold against time to maturity", Family.FUNDS, "See how each SGB series is priced against gold and how far it is from maturity",
                "Which series trade richest or cheapest to gold", "", listOf("sgb", "sovereign gold bond", "gold bond price", "discount to gold")),
            Visual("rankbars", "Interest yield on today's price by series", Family.FUNDS, "Compare the interest each series pays as a share of what it costs today",
                "Which series pays most interest for the price", "", listOf("sgb interest", "sgb yield", "gold bond coupon")),
            Visual("block:table", "Gold bond series compared", Family.FUNDS, "Read each traded series' price, gap to gold, maturity and value traded", "Which series to look at"),
        )

        private val MON = mapOf("JAN" to 1, "J" to 1, "FEB" to 2, "FE" to 2, "MAR" to 3, "MR" to 3, "APR" to 4, "AP" to 4, "MAY" to 5, "JUN" to 6, "JU" to 6, "JUL" to 7,
            "AUG" to 8, "AU" to 8, "SEP" to 9, "SE" to 9, "OCT" to 10, "OC" to 10, "NOV" to 11, "NV" to 11, "N" to 11, "DEC" to 12, "DE" to 12, "DC" to 12, "D" to 12)

        /** "SGBFEB32IV" → 2032-02; null when the symbol does not follow NSE's pattern. */
        fun maturity(symbol: String): YearMonth? {
            val m = Regex("""^SGB([A-Z]{1,3}?)(\d{2})""").find(symbol) ?: return null
            val mon = MON[m.groupValues[1]] ?: return null
            return YearMonth.of(2000 + m.groupValues[2].toInt(), mon)
        }

        override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
            val b = async { f.nse("sovereign-gold-bonds") }
            val c = GlobalKit.charts(f, listOf(GlobalGoldFeature.GOLD, GlobalGoldFeature.USDINR), "5d")
            build(b.await(), c[GlobalGoldFeature.GOLD].orEmpty(), c[GlobalGoldFeature.USDINR].orEmpty(), f.today)
        }

        fun build(json: String, goldJson: String, fxJson: String, today: LocalDate): String {
            class Bond(val symbol: String, val price: Double, val issue: Double, val units: Double, val traded: Double, val due: YearMonth) {
                val years get() = ChronoUnit.MONTHS.between(YearMonth.from(today), due) / 12.0
                val yld get() = COUPON * issue / price
            }
            val bonds = J0.bonds(json).mapNotNull { (sym, p, i, q, v) -> maturity(sym)?.let { Bond(sym, p, i, q, v, it) } }.filter { it.years > 0 }
            if (bonds.isEmpty()) return Card.error("No sovereign gold bond prices from NSE right now. Try again in a minute.", "/sgb")
            val gold = Series.parse(goldJson); val fx = Series.parse(fxJson)
            if (gold == null || fx == null) return Card.error("Couldn't load ${if (gold == null) "the gold price" else "the USD/INR rate"} to compare the bonds with. Try again in a minute.", "/sgb")
            val gram = GlobalGoldFeature.per10g(gold.last, fx.last) / 10
            fun vs(b: Bond) = (b.price / gram - 1) * 100
            val traded = bonds.filter { it.units > 0 }.sortedByDescending { it.traded }
            val med = FundsLabAmfi.median(traded.ifEmpty { bonds }.map { vs(it) })!!
            val top = traded.ifEmpty { bonds }.take(12)
            val cheap = traded.minByOrNull { vs(it) }; val rich = traded.maxByOrNull { vs(it) }
            fun short(b: Bond) = b.symbol.removePrefix("SGB")
            fun due(b: Bond) = Flows.month(b.due.atDay(1))
            return Card("Sovereign gold bonds · ${bonds.size} series · gold ₹${N.num(gram, 0)}/g (international, before duty)", "saffron")
                .headline("Median traded SGB ${N.pct(med)} vs gold", "${traded.size} series traded · " + (cheap?.let { "lowest ${short(it)} ${N.pct(vs(it))}" } ?: "") + (rich?.let { " · highest ${short(it)} ${N.pct(vs(it))}" } ?: ""))
                .viz("scatter", 260, mapOf("xLabel" to "Years to maturity", "yLabel" to "Price vs gold (%)", "xShort" to "Years left", "yShort" to "vs gold", "xUnit" to "", "yUnit" to "%", "xZero" to false,
                    "sizeLabel" to "Bubble = value traded", "legend" to listOf(listOf("Traded today", "saffron"), listOf("No trade", "muted")),
                    "refs" to listOf(mapOf("axis" to "y", "value" to Flows.round(med, 1), "label" to "Median")),
                    "points" to bonds.map { b -> mapOf("label" to short(b), "x" to Flows.round(b.years, 2), "y" to Flows.round(vs(b), 2), "size" to b.traded.coerceAtLeast(1.0),
                        "color" to if (b.units > 0) "saffron" else "muted", "note" to "₹${N.num(b.price)} · matures ${due(b)} · ${Flows.rupees(b.traded)} traded") }),
                    "Each bubble is one series: across = years until its maturity month, up = last price against one gram of gold at the international price (before import duty). Tap a bubble.")
                .viz("rankbars", 40 + top.size * 21, mapOf("unit" to "%", "digits" to 2, "plain" to true, "yLabel" to "Series", "xLabel" to "Interest a year on today's price (%)",
                    "items" to top.sortedByDescending { it.yld }.map { b -> mapOf("label" to short(b), "value" to Flows.round(b.yld, 2), "note" to "issue ₹${N.num(b.issue, 0)} · price ₹${N.num(b.price)}") }),
                    "Interest of $COUPON% a year on each series' issue price, as a share of today's price, for the ${top.size} most traded series. Series issued cheaper pay less on today's price.")
                .table("Most traded series", listOf("Series", "Price", "vs gold", "Matures", "Traded"), top.map { b ->
                    Card.TableRow(listOf(short(b), N.num(b.price, 0), N.pct(vs(b)), due(b), Flows.rupees(b.traded)), listOf("", "", N.tone(vs(b)), "", "")) })
                .note("Gold reference: ${GlobalKit.usd(gold.last)} per troy ounce at USD/INR ₹${GlobalKit.num(fx.last)} (${GlobalKit.date(gold.dates.last())}). Indian gold prices include import duty, so SGBs usually sit above this reference; at maturity RBI repays the then market price of gold. " +
                    "Few units trade in most series, so last prices can be stale. Bonds can be redeemed early with RBI from the fifth year on interest dates.")
                .sources("NSE", GlobalKit.SOURCE)
                .pills("/sgb", "/gold", "/etfpremium gold", "/etfmap commodity")
                .put("gold_per_gram", Math.round(gram)).put("median_vs_gold", Flows.round(med, 2))
                .json("${bonds.size} sovereign gold bond series on NSE; the median traded series is ${N.pct(med, 2)} against international gold of ₹${N.num(gram, 0)} a gram (before import duty)" +
                    (cheap?.let { "; lowest ${it.symbol} at ${N.pct(vs(it), 2)}" } ?: "") + (rich?.let { ", highest ${it.symbol} at ${N.pct(vs(it), 2)}" } ?: "") + ". Sources: NSE, Yahoo Finance.")
        }

        private object J0 {
            data class Row(val symbol: String, val price: Double, val issue: Double, val units: Double, val traded: Double)
            fun bonds(json: String) = com.quantonedge.app.ai.term.J.arr(json, "data").mapNotNull { o ->
                with(com.quantonedge.app.ai.term.J) {
                    val p = o.d("ltP")?.takeIf { it > 0 } ?: return@mapNotNull null; val i = o.d("issue_price")?.takeIf { it > 0 } ?: return@mapNotNull null
                    Row(o.s("symbol").ifEmpty { return@mapNotNull null }, p, i, o.d("qty") ?: 0.0, o.d("trdVal") ?: 0.0)
                }
            }
        }
    }
}

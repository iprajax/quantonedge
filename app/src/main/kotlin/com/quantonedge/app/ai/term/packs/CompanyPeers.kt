package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.StockFeeds
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.CompanyProfileData.fix
import com.quantonedge.app.ai.term.packs.CompanyProfileData.median
import com.quantonedge.app.ai.term.packs.CompanyProfileData.percentile
import com.quantonedge.app.ai.term.packs.CompanyProfileData.r1
import com.quantonedge.app.ai.term.packs.CompanyProfileData.r2
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** A company among its peers, from the phone's own price history: /peersmap, /vintage and /corpdna. Peers = its closest official NSE sector index. */
object CompanyProfilePeers {
    private val FAMILY = ArtifactCatalog.Family.COMPANY
    private const val NEED = "This needs the market history on your phone (about three years of daily prices)."

    private class Ctx(val sym: String, val panel: Panel, val s: Int, val index: String, val members: List<String>)

    private suspend fun ctx(arg: String, f: Fetch, usage: String): Pair<Ctx?, String?> {
        val sym = arg.trim().takeIf { it.isNotEmpty() }?.let { f.resolve(it) } ?: return null to Card.error("Which company? Try $usage.")
        val panel = f.market(740) ?: return null to Card.error(NEED, "/data 3y")
        val s = panel.of(sym) ?: return null to Card.error("$sym is not in the price history on your phone (it keeps NSE's traded stocks). Check the symbol, or try /data update.", "/data update")
        val (index, members) = CompanyProfileData.peerGroup(f, sym, panel) ?: return null to Card.error("$sym is not in any of NSE's sector indices on your phone, so it has no official peer group here. Try /profile $sym.", "/profile $sym")
        return Ctx(sym, panel, s, index, members) to null
    }

    // ---------------------------------------------------------------- /peersmap

    object Peersmap : Feature {
        override val id = "peersmap"
        override val usage = "/peersmap INFY"
        override val help = "A stock among its sector-index peers: 1-year return against volatility, from your price history"
        override val group = Group.STOCK
        override val needsWeb = false
        override val requires = "market"
        override val method = "Peers are the members of the smallest official NSE sector index the stock belongs to (from the phone's sector lists). For each: 1-year price change, " +
            "annualised volatility of daily returns over the year, deepest fall from a running high in the year, and median daily traded value over 60 sessions — all from " +
            "the phone's adjusted price history. The cross-hairs are the group's medians."
        override val visuals = listOf(
            Visual("quadrant", "Peers: 1-year return vs volatility", FAMILY, "See where a stock sits among its sector peers on return and risk",
                "Whether its return came with more or less risk than peers", "INFY", listOf("peers", "risk return", "sector", "volatility")),
            Visual("percentbars", "Peers ranked by 1-year return", FAMILY, "Rank a stock's sector peers by their 1-year price change",
                "How far ahead or behind its peers the stock is", "INFY", listOf("peer ranking", "1 year", "leaders", "laggards")),
            Visual("block:table", "Peer return, risk and depth of fall", FAMILY, "Read each peer's 1-year return, volatility and worst fall",
                "Which peer to compare with next", "INFY", listOf("peer table", "drawdown", "compare")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val (c, err) = ctx(arg, f, usage); if (c == null) return err!!
            return build(c.sym, c.panel, c.index, c.members)
        }

        fun build(sym: String, p: Panel, index: String, members: List<String>): String {
            val d = p.days - 1
            val rows = members.mapNotNull { m -> val t = CompanyProfileData.traits(p, p.of(m)!!, d, emptyMap()); if (t.ret1y == null || t.vol == null) null else m to t }
            val me = rows.firstOrNull { it.first == sym } ?: return Card.error("$sym has less than a year of prices on your phone, so it cannot be placed among peers yet.", "/data 3y")
            if (rows.size < 4) return Card.error("Fewer than four $index members have a year of prices on your phone.", "/data 3y")
            val ranked = rows.sortedByDescending { it.second.ret1y }
            val rank = ranked.indexOfFirst { it.first == sym } + 1
            val mr = median(rows.map { it.second.ret1y!! })!!; val mv = median(rows.map { it.second.vol!! })!!
            val t = me.second
            val name = Sectors.ALL.firstOrNull { it.index == index }?.short ?: index
            val card = Card("$sym · peers in $index · ${Flows.show(p.dates[d])}", "blue")
                .headline("$sym 1Y ${N.pct(t.ret1y!!)} · rank $rank of ${rows.size}", "Volatility ${fix(t.vol!!)}% vs peer median ${fix(mv)}% · peer median return ${N.pct(mr)}", N.tone(t.ret1y))
                .viz("quadrant", 290, mapOf("xLabel" to "Volatility (1Y, %)", "yLabel" to "1Y return (%)", "xUnit" to "%", "yUnit" to "%", "xMid" to r1(mv), "yMid" to r1(mr),
                    "quads" to listOf("STEADY, AHEAD", "VOLATILE, AHEAD", "STEADY, BEHIND", "VOLATILE, BEHIND"),
                    "points" to rows.map { (m, x) -> mapOf("label" to m, "x" to r1(x.vol!!), "y" to r1(x.ret1y!!), "color" to (if (m == sym) "violet" else null),
                        "note" to listOfNotNull(x.maxDd?.let { "Worst fall ${N.pct(it)}" }, x.liquidity?.let { "₹${fix(it, 0)} Cr/day" }).joinToString(" · ")) }),
                    "Each dot is one $index member. Across: volatility of daily returns over the year (annualised %). Up: 1-year price change (%). Dashed lines: the group's medians. $sym in violet. Tap a dot.")
                .viz("percentbars", 30 + 22 * ranked.size, mapOf("label" to "1-year change (%)", "items" to ranked.map { (m, x) -> mapOf("label" to (if (m == sym) "▸ " else "") + m, "value" to r1(x.ret1y!!)) }),
                    "1-year price change (%) of each $index member, best first.")
                .table("$name peers", listOf("Stock", "1Y", "Vol", "Worst fall"), ranked.map { (m, x) ->
                    Card.TableRow(listOf(m, N.pct(x.ret1y!!), fix(x.vol!!) + "%", x.maxDd?.let { N.pct(it) } ?: "—"), listOf("", N.tone(x.ret1y), "", "down"), "/profile $m", m == sym) })
            return card.note("Peers are the official members of $index, not a hand-picked list; businesses inside one index can still differ a lot. Past return and volatility describe the year, not the next one.")
                .sources("NSE price history (on this phone)", "NSE sector lists")
                .pills("/corpdna $sym", "/vintage $sym", "/snapshot $sym", "/peers ${name.uppercase()}")
                .put("symbol", sym).put("index", index)
                .json("$sym: ${N.pct(t.ret1y)} over one year to ${Flows.show(p.dates[d])}, rank $rank of ${rows.size} $index members (median ${N.pct(mr)}); volatility ${fix(t.vol)}% against a median ${fix(mv)}%. " +
                    "Best ${ranked.first().first} ${N.pct(ranked.first().second.ret1y!!)}, weakest ${ranked.last().first} ${N.pct(ranked.last().second.ret1y!!)}. Source: NSE price history on the phone.")
        }
    }

    // ---------------------------------------------------------------- /vintage

    object Vintage : Feature {
        override val id = "vintage"
        override val usage = "/vintage INFY"
        override val help = "How long a company and its sector peers have been listed on NSE, and what each returned since"
        override val group = Group.STOCK
        override val requires = "market"
        override val method = "Listing dates come from NSE's list of listed equities (EQUITY_L.csv); peers are the members of the smallest official NSE sector index the stock is in. " +
            "Returns are adjusted price changes from the first day of the phone's price history (or a peer's first traded day, if later) to the last. " +
            "The peer line is the median of the peers' prices rebased to 100 on that first day."
        override val visuals = listOf(
            Visual("scatter", "Listing year vs return, peers", FAMILY, "See whether the sector's older or newer listings have done better",
                "Where this company sits among older and newer peers", "INFY", listOf("listing", "age", "vintage", "since listing")),
            Visual("multiline", "Stock vs peer median since start", FAMILY, "Follow the stock against the median of its peers over the whole history",
                "Whether it has kept pace with its peers over years", "INFY", listOf("rebased", "vs peers", "long term", "growth")),
            Visual("block:table", "Peers by years listed", FAMILY, "Read each peer's NSE listing date, years listed and return", "Which peer has the longest record",
                "INFY", listOf("listed since", "years", "peer list")),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val (c, err) = ctx(arg, f, usage); if (c == null) return err!!
            val csv = runCatching { f.get(Sectors.equityListUrl()) }.getOrDefault("")
            val listed = listings(csv)
            if (listed.isEmpty()) return Card.error("Couldn't read NSE's list of listed companies just now (${Bhavcopy.HOST}). Try again in a minute.", usage)
            return build(c.sym, c.panel, c.index, c.members, listed, CompanyProfileData.closes(f.indexHistory(listOf(c.index)), c.index), f.today)
        }

        /** NSE's EQUITY_L.csv → symbol to listing date. */
        fun listings(csv: String): Map<String, LocalDate> {
            val lines = csv.lineSequence().map { it.trimEnd('\r') }.filter { it.isNotBlank() }.toList()
            val h = lines.firstOrNull()?.split(',')?.map { it.trim().uppercase() } ?: return emptyMap()
            val cs = h.indexOf("SYMBOL"); val cd = h.indexOf("DATE OF LISTING")
            if (cs < 0 || cd < 0) return emptyMap()
            return lines.drop(1).mapNotNull { l -> val c = l.split(','); if (c.size != h.size) return@mapNotNull null
                StockFeeds.date(c[cd])?.let { c[cs].trim() to it } }.toMap()
        }

        fun build(sym: String, p: Panel, index: String, members: List<String>, listed: Map<String, LocalDate>, sector: Map<LocalDate, Double>, today: LocalDate): String {
            val d = p.days - 1
            class Row(val sym: String, val listed: LocalDate, val years: Double, val ret: Double, val from: Int, val liq: Double?)
            val rows = members.mapNotNull { m ->
                val s = p.of(m)!!; val date = listed[m] ?: return@mapNotNull null
                val a = p.adj[s]; val first = a.indexOfFirst { !it.isNaN() }; if (first < 0 || a[d].isNaN() || first > d - 20) return@mapNotNull null
                Row(m, date, ChronoUnit.DAYS.between(date, today) / 365.25, (a[d] / a[first] - 1.0) * 100, first, CompanyProfileData.traits(p, s, d, emptyMap()).liquidity)
            }
            val me = rows.firstOrNull { it.sym == sym } ?: return Card.error("NSE's list of listed companies has no listing date for $sym.", "/profile $sym")
            val byAge = rows.sortedBy { it.listed }
            val ageRank = byAge.indexOfFirst { it.sym == sym } + 1
            val medRet = median(rows.filter { it.from == 0 && it.sym != sym }.map { it.ret })
            val start = p.dates[0]
            val card = Card("$sym · listing vintage · $index", "violet")
                .headline("Listed ${CompanyProfileData.years(me.years)} years ago", "${ordinal(ageRank)} longest-listed of ${rows.size} $index members on NSE · " +
                    "${N.pct(me.ret)} since ${Flows.show(p.dates[me.from])}" + (medRet?.let { " (peer median ${N.pct(it)})" } ?: ""), N.tone(me.ret))
                .viz("scatter", 260, mapOf("xLabel" to "Year listed on NSE", "yLabel" to "Return since start (%)", "xUnit" to "", "yUnit" to "%", "xZero" to false, "sizeLabel" to "Bubble = traded value",
                    "points" to rows.map { r -> mapOf("label" to r.sym, "x" to r2(r.listed.year + (r.listed.dayOfYear - 1) / 365.25), "y" to r1(r.ret), "size" to r.liq?.let(::r1),
                        "color" to if (r.sym == sym) "violet" else "blue", "note" to "Listed ${Flows.show(r.listed)}" + if (r.from > 0) " · return since ${Flows.show(p.dates[r.from])}" else "") }),
                    "Each bubble is one $index member. Across: the year it listed on NSE. Up: adjusted price change (%) since ${Flows.show(start)}. Bubble size: median daily traded value. $sym in violet.")
            val base = rows.filter { it.from == 0 && it.sym != sym }
            if (base.size >= 2 && me.from == 0) {
                val step = maxOf(1, p.days / 150)
                val idx = (0..d step step).toList().let { if (it.last() != d) it + d else it }
                fun rebased(m: String, i: Int): Double? { val a = p.adj[p.of(m)!!]; var k = i; while (k >= 0 && a[k].isNaN()) k--; return if (k < 0) null else a[k] / a[0] * 100.0 }
                val sectorBase = java.util.TreeMap(sector).floorEntry(start)?.value
                val sectorLine = if (sectorBase != null && sector.keys.min() <= start) idx.map { i -> java.util.TreeMap(sector).floorEntry(p.dates[i])?.value?.let { r1(it / sectorBase * 100) } } else null
                card.viz("multiline", 240, mapOf("t" to idx.map { p.dates[it].toString() }, "base" to 100, "yLabel" to "Rebased (start = 100)", "xLabel" to "Date",
                    "series" to listOfNotNull(mapOf("name" to sym, "v" to idx.map { i -> rebased(sym, i)?.let(::r1) }, "color" to "blue"),
                        mapOf("name" to "Peer median", "v" to idx.map { i -> median(base.mapNotNull { rebased(it.sym, i) })?.let(::r1) }, "color" to "saffron"),
                        sectorLine?.let { mapOf("name" to CompanyProfileData.indexName(index), "v" to it, "color" to "green") })),
                    "Adjusted price rebased to 100 on ${Flows.show(start)}: $sym, the median of the ${base.size} other members with prices that day" + (if (sectorLine != null) ", and the $index index." else "."))
            }
            card.table("By years listed", listOf("Stock", "Listed", "Years", "Return"), byAge.map { r ->
                Card.TableRow(listOf(r.sym, Flows.show(r.listed), CompanyProfileData.years(r.years), N.pct(r.ret) + if (r.from > 0) "*" else ""), listOf("", "", "", N.tone(r.ret)), "/profile ${r.sym}", r.sym == sym) })
            return card.note("NSE opened in 1994, so a company listed before that shows its NSE listing date, not its first listing anywhere. " +
                    (if (rows.any { it.from > 0 }) "* return since its first traded day in your history. " else "") + "Listing age describes track record, not quality.")
                .sources("NSE (EQUITY_L)", "NSE price history (on this phone)")
                .pills("/peersmap $sym", "/profile $sym", "/corpdna $sym", "/storyline $sym")
                .put("symbol", sym)
                .json("$sym listed on NSE ${Flows.show(me.listed)}, ${CompanyProfileData.years(me.years)} years ago — the ${ordinal(ageRank)} longest-listed of ${rows.size} $index members (oldest ${byAge.first().sym}, ${Flows.show(byAge.first().listed)}; newest ${byAge.last().sym}, ${Flows.show(byAge.last().listed)}). " +
                    "Since ${Flows.show(p.dates[me.from])} it returned ${N.pct(me.ret)}" + (medRet?.let { " against a peer median ${N.pct(it)}" } ?: "") + ". Source: NSE.")
        }

        private fun ordinal(n: Int) = "$n" + if (n % 100 in 11..13) "th" else when (n % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
    }

    // ---------------------------------------------------------------- /corpdna

    object Corpdna : Feature {
        override val id = "corpdna"
        override val usage = "/corpdna INFY"
        override val help = "A stock's measurable traits as percentiles within its sector peers, now and a year ago"
        override val group = Group.STOCK
        override val needsWeb = false
        override val requires = "market"
        override val method = "Six traits measured from the phone's adjusted price history for the stock and each member of its smallest official NSE sector index: " +
            "1-year and 3-month price change, annualised volatility, depth of the worst fall from a running high in the year, median daily traded value (60 sessions) " +
            "and beta to the Nifty 50 (one year of daily returns). Each is turned into a percentile within the group (50 = the median peer). The same is done for the year before."
        override val visuals = listOf(
            Visual("radar", "Company traits vs sector peers", FAMILY, "See in one shape how a stock differs from its sector peers on six measured traits",
                "Which trait sets this stock apart from its peers", "INFY", listOf("dna", "traits", "percentile", "profile")),
            Visual("groupbars", "Trait percentiles: a year ago vs now", FAMILY, "See how a stock's standing among peers changed over the year, trait by trait",
                "Which traits are drifting and which are stable", "INFY", listOf("change", "drift", "year ago", "percentile")),
            Visual("block:table", "Traits vs peer median", FAMILY, "Read each trait's value for the stock, the peer median and its percentile",
                "Which trait to check against a peer next", "INFY", listOf("traits table", "median", "peer")),
        )
        private class Trait(val label: String, val short: String, val unit: String, val get: (CompanyProfileData.Traits) -> Double?)
        private val TRAITS = listOf(
            Trait("1Y return", "1Y", "±%") { it.ret1y }, Trait("3M return", "3M", "±%") { it.ret3m }, Trait("Volatility", "Vol", "%") { it.vol },
            Trait("Fall from high", "Fall", "%") { t -> t.maxDd?.let { -it } }, Trait("Traded value", "Liquid", "₹ Cr") { it.liquidity }, Trait("Beta", "Beta", "") { it.beta })

        override suspend fun run(arg: String, f: Fetch): String {
            val (c, err) = ctx(arg, f, usage); if (c == null) return err!!
            return build(c.sym, c.panel, c.index, c.members, CompanyProfileData.closes(f.indexHistory(listOf("Nifty 50")), "Nifty 50"))
        }

        private fun show(t: Trait, v: Double) = when (t.unit) { "±%" -> N.pct(v); "%" -> fix(v) + "%"; "₹ Cr" -> "₹" + N.num(v, 0) + " Cr"; else -> fix(v, 2) }
        /** What fits beside a radar spoke on a phone: whole percents; traded value is left to the tap tip and the table. */
        private fun brief(t: Trait, v: Double) = when (t.unit) { "±%" -> N.pct(v, 0); "%" -> fix(v, 0) + "%"; "₹ Cr" -> null; else -> fix(v, 2) }

        fun build(sym: String, p: Panel, index: String, members: List<String>, nifty: Map<LocalDate, Double>): String {
            val d = p.days - 1; val back = d - 252
            fun at(day: Int) = members.associateWith { m -> CompanyProfileData.traits(p, p.of(m)!!, day, nifty) }
            val now = at(d); val then = if (back >= 251) at(back) else emptyMap()
            class Score(val t: Trait, val value: Double, val median: Double, val pct: Double, val before: Double?)
            val scores = TRAITS.mapNotNull { t ->
                val v = now[sym]?.let(t.get) ?: return@mapNotNull null
                val all = now.values.mapNotNull(t.get).takeIf { it.size >= 4 } ?: return@mapNotNull null
                val before = then[sym]?.let(t.get)?.let { b -> then.values.mapNotNull(t.get).takeIf { it.size >= 4 }?.let { percentile(b, it) } }
                Score(t, v, median(all)!!, percentile(v, all), before)
            }
            if (scores.size < 3) return Card.error("Not enough price history on your phone to measure $sym against $index peers.", "/data 3y")
            val peers = now.count { (_, x) -> x.ret1y != null }
            val sharp = scores.maxBy { kotlin.math.abs(it.pct - 50) }
            val card = Card("$sym · corporate DNA · vs $index", "violet")
                .headline("${sharp.t.label}: ${fix(sharp.pct, 0)}th percentile", "Among $peers $index members · " +
                    scores.filter { it !== sharp }.take(3).joinToString(" · ") { "${it.t.label.lowercase()} ${fix(it.pct, 0)}" })
                .viz("radar", 280, mapOf("max" to 100, "ringLabel" to "percentile",
                    "axes" to scores.map { mapOf("label" to it.t.label, "score" to r1(it.pct), "value" to brief(it.t, it.value), "band" to "$sym ${show(it.t, it.value)}, peer median ${show(it.t, it.median)}") }),
                    "Each spoke is one trait, scored as $sym's percentile among $index members (0 = lowest, 50 = the median peer, 100 = highest). Fall from high: depth of the worst fall in the year.")
            val moved = scores.filter { it.before != null }
            if (moved.size >= 3) card.viz("groupbars", 210, mapOf("unit" to "", "xLabel" to "Trait", "series" to listOf(StockFeeds.monthYear(p.dates[back]), StockFeeds.monthYear(p.dates[d])),
                "items" to moved.map { mapOf("label" to it.t.short, "values" to listOf(r1(it.before!!), r1(it.pct))) }),
                "$sym's percentile among $index members (0–100) on each trait a year ago and now: 1Y and 3M return, volatility, fall from high, liquidity (traded value), beta.")
            card.table("Traits", listOf("Trait", sym, "Median", "Pctl"), scores.map { Card.TableRow(listOf(it.t.label, show(it.t, it.value), show(it.t, it.median), fix(it.pct, 0))) })
            return card.note("Percentiles describe how this stock behaved next to its peers, from prices alone. High or low is not good or bad by itself: a high beta means larger swings both ways.")
                .sources("NSE price history (on this phone)", "NSE sector lists")
                .pills("/peersmap $sym", "/vintage $sym", "/snapshot $sym", "/profile $sym")
                .put("symbol", sym).put("index", index)
                .json("$sym against $peers $index members to ${Flows.show(p.dates[d])}: " + scores.joinToString("; ") { "${it.t.label.lowercase()} ${show(it.t, it.value)} (median ${show(it.t, it.median)}, percentile ${fix(it.pct, 0)})" } +
                    ". Source: NSE price history on the phone.")
        }
    }
}

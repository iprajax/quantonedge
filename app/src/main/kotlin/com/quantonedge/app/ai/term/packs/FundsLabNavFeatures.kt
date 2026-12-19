package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Flows
import com.quantonedge.app.ai.term.FundsCompareFeature
import com.quantonedge.app.ai.term.FundsData
import com.quantonedge.app.ai.term.FundsMath
import com.quantonedge.app.ai.term.FundsSipRealFeature
import com.quantonedge.app.ai.term.FundsText
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Visual
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlin.math.ceil
import kotlin.math.floor

/** The one-fund NAV-history cards: /mfroll, /mfdd, /mfvs, /mfsipx. */
object FundsLabNavCards {
    /** /mfroll FUND — every 1-year and 3-year return the fund has delivered, day by day, and how they spread. */
    object MfRoll : Feature {
        override val id = "mfroll"
        override val usage = "/mfroll parag flexi"
        override val help = "A fund's rolling 1-year and 3-year returns over its history, how often a year lost money, and the spread"
        override val group = Group.FUNDS
        override val method = "Up to ten years of daily NAVs from mfapi.in (AMFI's NAVs). For each day, the 1-year return is the change from the NAV a year earlier and the 3-year figure is the compound yearly rate from three years earlier; " +
            "start days falling in a NAV gap of over 10 days are skipped. Windows overlap (one per day), so counts describe the history, not independent years."
        override val visuals = listOf(
            Visual("rolling", "Rolling 1-year and 3-year returns", Family.FUNDS, "See every 1-year and 3-year return a fund delivered, with its usual range shaded",
                "Whether today's return is typical for this fund", "parag flexi", listOf("rolling returns", "1 year returns", "3 year returns", "consistency")),
            Visual("histogram", "How often each 1-year return happened", Family.FUNDS, "See how 1-year returns were spread and how many windows lost money",
                "How likely a losing year has been for this fund", "parag flexi", listOf("return distribution", "losing year", "probability")),
            Visual("block:table", "Rolling return summary", Family.FUNDS, "Read the median, worst, best and share of losing windows for 1 and 3 years", "What range of outcomes to expect from the history", "parag flexi"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val l = FundsData.load(f, arg, 10)
            return l.scheme?.let { build(it, arg.trim()) } ?: Card.error(l.error ?: "No fund data.")
        }

        fun build(s: FundsData.Scheme, query: String = ""): String {
            val r1 = FundsLabMath.rolling(s.dates, s.navs, 12); val r3 = FundsLabMath.rolling(s.dates, s.navs, 36)
            if (r1.size < 60) return Card.error("${s.short} has too little NAV history on this feed (${s.dates.size} days) for rolling 1-year returns.", "/fund ${query.ifBlank { s.short.lowercase() }}")
            val q = query.ifBlank { s.short.lowercase() }
            val v1 = r1.map { it.second }.sorted(); val m1 = FundsLabMath.pctile(v1, 0.5)
            val p25 = FundsLabMath.pctile(v1, 0.25); val p75 = FundsLabMath.pctile(v1, 0.75)
            val neg1 = r1.count { it.second < 0 } * 100.0 / r1.size
            val worst1 = r1.minBy { it.second }; val best1 = r1.maxBy { it.second }; val now1 = r1.last()
            val idx = FundsLabMath.sample(r1.size, 160, keep = listOf(r1.indexOf(worst1), r1.indexOf(best1)))
            val at3 = r3.toMap()
            val t = idx.map { r1[it].first.toString() }
            val series = listOfNotNull(mapOf("name" to "1-year return", "color" to "blue", "v" to idx.map { Math.round(r1[it].second * 10) / 10.0 }),
                if (r3.isNotEmpty()) mapOf("name" to "3-year, % a year", "color" to "saffron", "v" to idx.map { at3[r1[it].first]?.let { v -> Math.round(v * 10) / 10.0 } }) else null)
            val width = listOf(2.0, 5.0, 10.0, 20.0).first { (v1.last() - v1.first()) / it <= 16 }
            val lo = floor(v1.first() / width) * width; val hi = ceil(v1.last() / width) * width
            val bins = generateSequence(lo) { it + width }.takeWhile { it < hi - 1e-9 }.map { a -> mapOf("x0" to a, "x1" to a + width, "count" to v1.count { it >= a && (it < a + width || (a + width >= hi && it <= hi)) }, "tail" to (a + width <= 0)) }.toList()
            val tab = mutableListOf(row("1 year", r1))
            if (r3.size >= 20) tab += row("3 years (a yr)", r3)
            val v3 = r3.map { it.second }.sorted()
            return Card("${s.short} · rolling returns · ${FundsLabText.day(s.dates.first())} to ${FundsLabText.day(s.lastDate)}", "blue")
                .headline("${N.num(100 - neg1, 0)}% of 1-year windows gained", "median 1 year ${N.pct(m1)} · worst ${N.pct(worst1.second)} (year to ${FundsLabText.day(worst1.first)}) · latest ${N.pct(now1.second)}", N.tone(now1.second))
                .viz("rolling", 250, mapOf("t" to t, "series" to series, "unit" to "%", "yLabel" to "Return (%)", "xLabel" to "Window ending",
                    "band" to mapOf("lo" to Math.round(p25 * 10) / 10.0, "hi" to Math.round(p75 * 10) / 10.0, "label" to "Middle half of 1-year returns")),
                    "Return over the year (blue) and three years, % a year (saffron) ending on each date; the shaded band holds the middle half of all 1-year returns. Tap or drag to read a date.")
                .viz("histogram", 200, mapOf("xLabel" to "1-year return (%)", "yLabel" to "Windows", "xUnit" to "", "bins" to bins,
                    "markers" to listOf(mapOf("x" to Math.round(m1 * 10) / 10.0, "label" to "Median ${N.pct(m1)}", "color" to "violet"), mapOf("x" to Math.round(now1.second * 10) / 10.0, "label" to "Latest ${N.pct(now1.second)}", "color" to "saffron"))),
                    "How many daily 1-year windows ended in each ${N.num(width, 0)}-point band of return; red bars are losing years. Tap a bar.")
                .table("Rolling windows", listOf("Window", "Median", "Worst", "Best", "Lost money"), tab)
                .note("${r1.size} overlapping 1-year windows" + (if (r3.isNotEmpty()) " and ${r3.size} 3-year windows" else "") + " from the NAVs on this feed. ${FundsLabText.PAST}")
                .sources(FundsData.SOURCE)
                .pills("/mfdd $q", "/mfsipx $q", "/mfvs $q vs nifty 50 index", "/fund $q")
                .put("scheme", s.name).put("windows_1y", r1.size).put("median_1y", Math.round(m1 * 100) / 100.0)
                .json("${s.name}: of ${r1.size} daily 1-year windows from ${FundsLabText.day(r1.first().first)} to ${FundsLabText.day(now1.first)}, ${N.num(neg1, 1)}% lost money; the median was ${N.pct(m1, 2)}, the worst ${N.pct(worst1.second, 2)} (to ${FundsLabText.day(worst1.first)}) and the best ${N.pct(best1.second, 2)}" +
                    (if (v3.isNotEmpty()) "; 3-year returns ran from ${N.pct(v3.first(), 2)} to ${N.pct(v3.last(), 2)} a year" else "") + ". Past returns only. Source: ${FundsData.SOURCE}.")
        }

        private fun row(label: String, r: List<Pair<LocalDate, Double>>): Card.TableRow {
            val v = r.map { it.second }.sorted(); val neg = r.count { it.second < 0 } * 100.0 / r.size
            return Card.TableRow(listOf(label, N.pct(FundsLabMath.pctile(v, 0.5)), N.pct(v.first()), N.pct(v.last()), N.num(neg, 0) + "%"), listOf("", N.tone(v.first()), N.tone(v.last()), "", if (neg > 0) "down" else ""))
        }
    }

    /** /mfdd FUND — the fund's falls from its highs: the underwater line and its deepest episodes with recovery times. */
    object MfDd : Feature {
        override val id = "mfdd"
        override val usage = "/mfdd parag flexi"
        override val help = "A fund's falls from its highs over up to ten years: how deep, when, and how long it took to get back"
        override val group = Group.FUNDS
        override val method = "Daily NAVs for up to ten years from mfapi.in (AMFI's NAVs). The fall is the NAV's distance below its running high; an episode runs from a high to the next new high (or to today), and episodes deeper than 5% are listed."
        override val visuals = listOf(
            Visual("underwater", "NAV below its running high", Family.FUNDS, "See every fall of a fund's NAV from its previous high and how long it stayed under water",
                "How deep and long a fund's falls have been", "parag flexi", listOf("drawdown", "fall from peak", "recovery", "fund risk")),
            Visual("rankbars", "Deepest falls ranked", Family.FUNDS, "Rank a fund's worst episodes by depth with their dates and recovery",
                "Which past fall to compare today's with", "parag flexi", listOf("worst falls", "crash", "drawdown history")),
            Visual("block:table", "Falls with recovery time", Family.FUNDS, "Read each deep fall's high, low and the date the NAV regained its high", "How long a recovery has taken", "parag flexi"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val l = FundsData.load(f, arg, 10)
            return l.scheme?.let { build(it, arg.trim()) } ?: Card.error(l.error ?: "No fund data.")
        }

        fun build(s: FundsData.Scheme, query: String = ""): String {
            if (s.dates.size < 60) return Card.error("${s.short} has too little NAV history on this feed for a drawdown history.")
            val q = query.ifBlank { s.short.lowercase() }
            val dd = Quant.drawdown(s.navs)
            val eps = FundsLabMath.episodes(s.dates, s.navs, -5.0).sortedBy { it.depth }
            val deep = eps.firstOrNull()
            val idx = FundsLabMath.sample(s.dates.size, 220, keep = eps.take(6).map { e -> s.dates.indexOf(e.trough) })
            val now = dd.last(); val hiI = s.navs.indices.maxBy { s.navs[it] }
            fun days(a: LocalDate, b: LocalDate) = ChronoUnit.DAYS.between(a, b)
            fun mon(d: LocalDate) = Flows.month(d)
            val card = Card("${s.short} · falls from a high · ${FundsLabText.day(s.dates.first())} to ${FundsLabText.day(s.lastDate)}", "red")
            if (deep == null) card.headline("No fall deeper than 5%", "${s.short} · now ${N.pct(now)} from its high of ₹${N.num(s.navs[hiI])} (${FundsLabText.day(s.dates[hiI])})")
            else card.headline("Deepest fall ${N.pct(deep.depth)}", "${FundsLabText.day(deep.peak)} to ${FundsLabText.day(deep.trough)} · " +
                (deep.recovered?.let { "regained the high ${days(deep.trough, it)} days after the low" } ?: "not regained yet") + " · now ${N.pct(now)} from the high", "down")
            card.viz("underwater", 230, mapOf("t" to idx.map { s.dates[it].toString() }, "dd" to idx.map { Math.round(dd[it] * 100) / 100.0 }, "yLabel" to "Below running high (%)", "xLabel" to "Date",
                    "marks" to (deep?.let { mapOf("peak" to it.peak.toString(), "trough" to it.trough.toString(), "recovered" to it.recovered?.toString()) } ?: emptyMap<String, String>())),
                    "How far the NAV sat below its highest level so far, by date; the shaded span is the deepest episode from its high to recovery. Tap or drag to read a date.")
            if (eps.isNotEmpty()) card.viz("rankbars", 40 + eps.take(6).size * 24, mapOf("unit" to "%", "digits" to 1, "yLabel" to "Low reached", "xLabel" to "Fall from the high (%)",
                    "items" to eps.take(6).mapIndexed { i, e -> mapOf("rank" to i + 1, "label" to mon(e.trough), "value" to Math.round(e.depth * 10) / 10.0, "hl" to (e.recovered == null),
                        "note" to "High ${FundsLabText.day(e.peak)} → low ${FundsLabText.day(e.trough)} · " + (e.recovered?.let { "back at the high ${FundsLabText.day(it)}" } ?: "not regained yet")) }),
                    "The deepest falls of over 5%, labelled by the month of the low; bold = still under water. Tap a bar for the dates.")
                .table("Falls of over 5%", listOf("Fall", "High", "Low", "Back to high"), eps.take(6).map { e ->
                    Card.TableRow(listOf(N.pct(e.depth), FundsLabText.day(e.peak), FundsLabText.day(e.trough), e.recovered?.let { "${days(e.trough, it)} days" } ?: "not yet"),
                        listOf("down", "", "", if (e.recovered == null) "warn" else "")) })
            return card.note("${eps.size} falls of over 5% in this history. Recovery counts calendar days from the low to the first NAV at or above the old high. ${FundsLabText.PAST}")
                .sources(FundsData.SOURCE)
                .pills("/mfroll $q", "/mfsipx $q", "/fund $q", "/drawdown")
                .put("scheme", s.name).put("max_drawdown", deep?.let { Math.round(it.depth * 100) / 100.0 })
                .json("${s.name} from ${FundsLabText.day(s.dates.first())} to ${FundsLabText.day(s.lastDate)}: " + (deep?.let { "deepest fall ${N.pct(it.depth, 2)} from ${FundsLabText.day(it.peak)} to ${FundsLabText.day(it.trough)}, " +
                    (it.recovered?.let { r -> "high regained ${FundsLabText.day(r)}" } ?: "not regained yet") + "; ${eps.size} falls of over 5%" } ?: "no fall deeper than 5%") +
                    "; now ${N.pct(now, 2)} from its high. Past returns only. Source: ${FundsData.SOURCE}.")
        }
    }

    /** /mfvs A vs B — two funds over their whole common history: which led in each rolling year and each calendar year. */
    object MfVs : Feature {
        override val id = "mfvs"
        override val usage = "/mfvs parag flexi vs hdfc flexi cap"
        override val help = "Two funds over their shared history: who led in each rolling year and each calendar year, and by how much"
        override val group = Group.FUNDS
        override val method = "Up to ten years of daily NAVs for each fund from mfapi.in (AMFI's NAVs), kept to the days both have a NAV. The gap is fund A's 1-year return minus fund B's, for every day; calendar years run from the last NAV of one year to the last NAV of the next."
        override val visuals = listOf(
            Visual("rolling", "Rolling 1-year lead of one fund over another", Family.FUNDS, "See, day by day, which of two funds had the better past year and by how many points",
                "Whether one fund led steadily or only now and then", "parag flexi vs hdfc flexi cap", listOf("compare funds", "fund vs fund", "which fund is better", "rolling")),
            Visual("yearbars", "Calendar-year gap between two funds", Family.FUNDS, "Compare two funds year by year: how many points one beat the other by",
                "In which years the lead came from", "parag flexi vs hdfc flexi cap", listOf("calendar year returns", "yearly comparison")),
            Visual("block:table", "Calendar-year returns of both funds", Family.FUNDS, "Read both funds' return in each calendar year side by side", "Which years to look into", "parag flexi vs hdfc flexi cap"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val (qa, qb) = FundsCompareFeature.split(arg) ?: return Card.error("Name two funds, e.g. /mfvs parag flexi vs hdfc flexi.")
            val a = FundsData.load(f, qa, 10); val sa = a.scheme ?: return Card.error(a.error ?: "No fund data.")
            val b = FundsData.load(f, qb, 10); val sb = b.scheme ?: return Card.error(b.error ?: "No fund data.")
            return build(sa, sb, qa.trim(), qb.trim())
        }

        fun build(a: FundsData.Scheme, b: FundsData.Scheme, qa: String = "", qb: String = ""): String {
            if (a.code == b.code) return Card.error("Both names matched the same scheme (${a.name}). Try more specific names.")
            val bm = b.dates.zip(b.navs).toMap()
            val common = a.dates.indices.filter { a.dates[it] in bm }
            val d = common.map { a.dates[it] }; val na = common.map { a.navs[it] }; val nb = d.map { bm[it]!! }
            val ra = FundsLabMath.rolling(d, na, 12); val rb = FundsLabMath.rolling(d, nb, 12).toMap()
            val gap = ra.mapNotNull { (day, v) -> rb[day]?.let { day to v - it } }
            if (gap.size < 60) return Card.error("${a.short} and ${b.short} share too little NAV history (${d.size} common days) for rolling 1-year comparisons.")
            val nameA = FundsLabAmfi.fundShort(a.short, a.category); val nameB = FundsLabAmfi.fundShort(b.short, b.category).let { if (it == nameA) b.name else it }
            val win = gap.count { it.second > 0 } * 100.0 / gap.size; val med = FundsLabMath.pctile(gap.map { it.second }.sorted(), 0.5)
            val idx = FundsLabMath.sample(gap.size, 170)
            val ends = d.groupBy { it.year }.mapValues { e -> e.value.max() }
            val years = ends.keys.sorted().drop(1).mapNotNull { y -> val p = ends[y - 1] ?: return@mapNotNull null; val e = ends[y]!!
                val ia = d.indexOf(p); val ie = d.indexOf(e); Triple(y, (na[ie] / na[ia] - 1) * 100, (nb[ie] / nb[ia] - 1) * 100) }.takeLast(8)
            val partial = d.last().year == years.lastOrNull()?.first && d.last().monthValue < 12
            val la = gap.last()
            val qA = qa.ifBlank { nameA.lowercase() }; val qB = qb.ifBlank { nameB.lowercase() }
            val card = Card("$nameA vs $nameB · ${FundsLabText.day(d.first())} to ${FundsLabText.day(d.last())}", "violet")
                .headline("$nameA ahead in ${N.num(win, 0)}% of 1-year windows", "median gap ${N.pct(med)} pts · latest year: $nameA ${N.pct(ra.last().second)}, $nameB ${N.pct(rb[la.first]!!)}", N.tone(la.second))
                .viz("rolling", 230, mapOf("t" to idx.map { gap[it].first.toString() }, "unit" to " pts", "yLabel" to "1-year return gap (pts)", "xLabel" to "Year ending",
                    "series" to listOf(mapOf("name" to "$nameA minus $nameB", "v" to idx.map { Math.round(gap[it].second * 10) / 10.0 })),
                    "fill" to mapOf("pos" to "blue", "neg" to "saffron", "posLabel" to "$nameA ahead", "negLabel" to "$nameB ahead")),
                    "For each date, $nameA's return over the past year minus $nameB's, in percentage points: blue above zero when $nameA led, saffron below when $nameB did. Tap or drag to read a date.")
            if (years.isNotEmpty()) card.viz("yearbars", 200, mapOf("unit" to " pts", "yLabel" to "Gap ($nameA − $nameB)", "xLabel" to "Calendar year",
                    "items" to years.map { mapOf("label" to it.first.toString(), "value" to Math.round((it.second - it.third) * 10) / 10.0) }),
                    "Calendar-year return of $nameA minus that of $nameB, in percentage points" + (if (partial) "; ${years.last().first} is the year to date." else "."))
                .table("Calendar years", listOf("Year", nameA.take(16), nameB.take(16), "Gap"), years.reversed().map { (y, x, z) ->
                    Card.TableRow(listOf(if (partial && y == years.last().first) "$y YTD" else "$y", N.pct(x), N.pct(z), N.pct(x - z)), listOf("", N.tone(x), N.tone(z), N.tone(x - z))) })
            return card.note("Uses ${d.size} days on which both funds have a NAV. ${a.name} against ${b.name}; different categories carry different risks. ${FundsLabText.PAST}")
                .sources(FundsData.SOURCE)
                .pills("/fundcompare $qA vs $qB", "/mfroll $qA", "/mfroll $qB", "/mfdd $qA")
                .put("lead_pct", Math.round(win * 10) / 10.0)
                .json("Over ${gap.size} daily 1-year windows from ${FundsLabText.day(gap.first().first)} to ${FundsLabText.day(la.first)}, ${a.name} beat ${b.name} in ${N.num(win, 1)}% with a median gap of ${N.pct(med, 2)} points; " +
                    "in the latest year it was ${N.pct(ra.last().second, 2)} against ${N.pct(rb[la.first]!!, 2)}. Past returns only. Source: ${FundsData.SOURCE}.")
        }
    }

    /** /mfsipx FUND [amount] [N y] — a lump sum against a monthly SIP of the same total, for every start month in the fund's history. */
    object MfSipx : Feature {
        override val id = "mfsipx"
        override val usage = "/mfsipx parag flexi 10000 3y"
        override val help = "Lump sum vs SIP of the same total on a fund's real NAVs, for every start month in its history"
        override val group = Group.FUNDS
        override val method = "Up to fifteen years of daily NAVs from mfapi.in (AMFI's NAVs). For every month the history allows, a SIP of the amount for N years (each instalment at the first NAV on or after the same day of each month) " +
            "is set against the same total invested on the first day; both are valued at the last NAV on or before the end of the N years. Costs, stamp duty and tax are left out."
        override val visuals = listOf(
            Visual("rolling", "Lump sum lead over SIP by start month", Family.FUNDS, "See, for every start month in a fund's history, whether investing at once or monthly ended ahead",
                "How often spreading money out has paid off for this fund", "parag flexi", listOf("lump sum vs sip", "sip or lumpsum", "timing", "rupee cost averaging")),
            Visual("balance", "Latest window: lump sum against SIP", Family.FUNDS, "Follow the most recent window: what the lump sum and the SIP were worth along the way",
                "What each route would have given over the last N years", "parag flexi", listOf("sip value", "lump sum value", "invested")),
            Visual("block:verdict", "Lump sum or SIP: the record", Family.FUNDS, "Read how many start months favoured each route and by how much", "Whether the fund's history favours either route", "parag flexi"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val a = FundsSipRealFeature.ask(arg.replace(Regex("""(?i)\b(\d{1,2})\s*(y|yr|yrs|year|years)\b"""), "$1y"))
            if (a.fund.isBlank()) return Card.error("Which fund? Try /mfsipx parag flexi 10000 3y.")
            if (a.amount > 1e9) return Card.error("That monthly amount is too large for this calculator. Try /mfsipx parag flexi 10000 3y.")
            val years = if (arg.contains(Regex("""(?i)\d\s*(y|yr|yrs|year|years)\b"""))) a.years.coerceIn(1, 10) else 3
            val l = FundsData.load(f, a.fund, 15)
            return l.scheme?.let { build(it, a.amount, years, a.fund) } ?: Card.error(l.error ?: "No fund data.")
        }

        fun build(s: FundsData.Scheme, amount: Double, years: Int, query: String = ""): String {
            val q = query.ifBlank { s.short.lowercase() }
            val n = years * 12; val total = amount * n
            fun on(day: LocalDate) = FundsLabMath.from(s.dates, day).takeIf { it < s.dates.size }
            class Win(val start: LocalDate, val lump: Double, val sip: Double) { val gap get() = (lump / sip - 1) * 100 }
            val wins = mutableListOf<Win>(); var k = 0L
            while (true) {
                val start = s.dates.first().plusMonths(k++); val end = start.plusYears(years.toLong()); if (end.isAfter(s.lastDate)) break
                val e = FundsMath.atOrBefore(s.dates, end) ?: break; val i0 = on(start) ?: break
                var units = 0.0
                for (m in 0 until n) { val i = on(start.plusMonths(m.toLong())) ?: break; if (i > e) break; units += amount / s.navs[i] }
                wins += Win(s.dates[i0], total / s.navs[i0] * s.navs[e], units * s.navs[e])
            }
            if (wins.size < 6) return Card.error("${s.short} has too little NAV history on this feed for $years-year windows (needs at least $years years and six months).", "/mfsipx $q 10000 1y")
            val sip = FundsMath.sipReal(s.dates, s.navs, amount, years) ?: return Card.error("${s.short} has too little NAV history on this feed to run a SIP.")
            val units0 = total / s.navs[on(sip.first)!!]
            val path = sip.path.map { (d, inv, v) -> listOf(d.toString(), Math.round(v), Math.round(units0 * s.navs[FundsMath.atOrBefore(s.dates, d)!!]), Math.round(inv)) }
            val lumpAhead = wins.count { it.gap > 0 }; val med = FundsLabMath.pctile(wins.map { it.gap }.sorted(), 0.5)
            val bestL = wins.maxBy { it.gap }; val bestS = wins.minBy { it.gap }; val last = wins.last()
            val lumpNow = units0 * s.navs.last()
            fun mo(d: LocalDate) = Flows.month(d)
            return Card("${s.short} · lump sum vs SIP · ${N.inr(amount)} a month for $years years", "blue")
                .headline("Lump sum ahead in $lumpAhead of ${wins.size} start months", "median lead ${N.pct(med)} · latest window: lump ${FundsText.money(lumpNow)} vs SIP ${FundsText.money(sip.value)}", N.tone(med))
                .viz("rolling", 230, mapOf("t" to wins.map { it.start.toString() }, "unit" to "%", "yLabel" to "Lump sum vs SIP (%)", "xLabel" to "Window start",
                    "series" to listOf(mapOf("name" to "Lump sum vs SIP", "v" to wins.map { Math.round(it.gap * 10) / 10.0 })),
                    "fill" to mapOf("pos" to "blue", "neg" to "saffron", "posLabel" to "Lump sum ahead", "negLabel" to "SIP ahead")),
                    "For each start month: how much more (blue) or less (saffron) ${FundsText.money(total)} invested at once was worth after $years years than ${N.inr(amount)} a month, in %. Tap or drag to read a month.")
                .viz("balance", 230, mapOf("x" to "date", "unit" to "inr", "xLabel" to "Date", "yLabel" to "Value (₹)",
                    "series" to listOf(mapOf("name" to "Lump sum", "color" to "blue", "points" to path.map { listOf(it[0], it[2]) }),
                        mapOf("name" to "SIP", "color" to "green", "points" to path.map { listOf(it[0], it[1]) }),
                        mapOf("name" to "Put in by the SIP", "color" to "muted", "dashed" to true, "points" to path.map { listOf(it[0], it[3]) }))),
                    "The latest $years-year window from ${FundsLabText.day(sip.first)}: value of ${FundsText.money(total)} invested at once (blue) and of the SIP (green), with the SIP's money put in so far (dashed), in ₹.")
                .verdict("Lump sum or SIP · $years-year windows", "Lump ahead $lumpAhead/${wins.size}", if (lumpAhead * 2 >= wins.size) "blue" else "warn",
                    "Over ${wins.size} start months from ${mo(wins.first().start)} to ${mo(last.start)}, the lump sum ended ahead ${N.num(lumpAhead * 100.0 / wins.size, 0)}% of the time; the lump sum also carries the whole amount's risk from day one.",
                    listOf(Card.VerdictItem("Median lead", N.pct(med) + " for the lump sum", N.tone(med)),
                        Card.VerdictItem("Best for lump sum", "${mo(bestL.start)} start: ${N.pct(bestL.gap)}", "up"),
                        Card.VerdictItem("Best for SIP", "${mo(bestS.start)} start: ${N.pct(bestS.gap)}", "down"),
                        Card.VerdictItem("SIP XIRR, latest window", sip.xirr?.let { N.pct(it) + " a year" } ?: "n/a", "")))
                .note("Each window puts in ${FundsText.money(total)} either way; the SIP's money waits outside the fund (earning nothing here) until each instalment. Windows overlap, so they are not independent tries. ${FundsLabText.PAST}")
                .sources(FundsData.SOURCE)
                .pills("/sipreal $q ${N.num(amount, 0).replace(",", "")} ${years}y", "/mfroll $q", "/mfdd $q", "/lumpsum ${N.num(total, 0).replace(",", "")} 12% ${years}y")
                .put("windows", wins.size).put("lump_ahead", lumpAhead)
                .json("For ${s.name}, investing ${N.inr(total)} at once beat a SIP of ${N.inr(amount)} a month over $years years in $lumpAhead of ${wins.size} start months (median lead ${N.pct(med, 2)}); " +
                    "in the latest window from ${FundsLabText.day(sip.first)} the lump sum is worth ${N.inr(lumpNow)} and the SIP ${N.inr(sip.value)}. Past NAVs only. Source: ${FundsData.SOURCE}.")
        }
    }
}

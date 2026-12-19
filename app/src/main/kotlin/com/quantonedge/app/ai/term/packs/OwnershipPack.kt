package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family.OWNERSHIP
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.Hosts
import com.quantonedge.app.ai.term.StockFeeds
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.OwnershipData.Cat
import com.quantonedge.app.ai.term.packs.OwnershipData.Pattern
import com.quantonedge.app.ai.term.packs.OwnershipData.pct
import com.quantonedge.app.ai.term.packs.OwnershipData.people
import com.quantonedge.app.ai.term.packs.OwnershipData.pts
import com.quantonedge.app.ai.term.packs.OwnershipData.quarter
import com.quantonedge.app.ai.term.packs.OwnershipData.round
import kotlin.math.abs

/** Who owns a company and who is buying or selling it: the quarterly shareholding pattern, insider (PIT) trades and promoter disclosures. */
object OwnershipPack : Pack {
    override val name = "Ownership & insiders"
    override val features: List<Feature> = listOf(
        OwnershipHoldTrend, OwnershipHoldMix, OwnershipFiiShift, OwnershipPromoterShift, OwnershipPublicFloat, OwnershipHoldVs,
        OwnershipInsiderLanes, OwnershipInsiderMap, OwnershipInsiderNet, OwnershipPromoterBuys, OwnershipPitMix,
    )

    const val SOURCE = "NSE shareholding pattern"
    const val QUARTERS = 5
    val COLORS = listOf("violet", "blue", "saffron", "green", "pink", "muted")
    const val NOTE = "Percentages are of the company's voting shares as the company filed them with NSE for each quarter-end; they can be weeks old. A pattern shows who held the shares on that date, not why."

    suspend fun symbolOr(arg: String, f: Fetch): String? = arg.trim().takeIf { it.isNotEmpty() }?.let { f.resolve(it) }

    /** The latest [QUARTERS] quarter patterns, or the error card that explains what is missing. */
    suspend fun quarters(cmd: String, symbol: String, f: Fetch, need: Int = 2): Pair<List<Pattern>, String?> {
        val (all, ps) = OwnershipData.patterns(f, symbol, QUARTERS)
        if (all.isEmpty()) return ps to Card.error("NSE has no shareholding pattern on file for $symbol. Check the symbol, e.g. /$cmd INFY.", "/shareholding $symbol")
        if (ps.size < need) return ps to Card.error("Couldn't read $symbol's shareholding filings from NSE right now (${ps.size} of $QUARTERS quarters). Try again in a minute.", "/shareholding $symbol")
        return ps to null
    }

    fun shortName(part: String) = part.substringBefore(" <").substringBefore(" >")
}

/** /holdtrend SYMBOL — the owner mix over the last five quarters as 100% bands, and each group's shift over the span. */
object OwnershipHoldTrend : Feature {
    override val id = "holdtrend"
    override val usage = "/holdtrend INFY"
    override val help = "Who owns the company quarter by quarter: promoters, foreign and domestic institutions, retail, HNI"
    override val group = Group.STOCK
    override val method = "NSE's shareholding-pattern master list, then the XBRL of each of the last five quarter-end filings, read on the phone. " +
        "Shares are % of the company's voting shares as filed; 'Others' is NRIs, companies, government, trusts and the rest."
    override val triggers = listOf(Regex("""(?i)\b(shareholding|ownership) (trend|over (the )?quarters|history)\b"""))
    override val visuals = listOf(
        Visual("areashare", "Owner mix over five quarters", OWNERSHIP, "See how a company's owner mix moved over the last year, quarter by quarter",
            "Which holder group is gaining or losing weight", "INFY", listOf("shareholding", "ownership", "fii", "dii", "retail", "promoter")),
        Visual("dumbbell", "Each holder group: then vs now", OWNERSHIP, "Read exactly how many points each holder group gained or lost over the span",
            "Whether a shift is big enough to look into", "INFY", listOf("ownership change", "fii", "dii", "promoter", "shift")),
        Visual("block:table", "Holder groups by quarter", OWNERSHIP, "Read the exact share of each holder group in every recent quarter",
            "Which quarter the change happened in", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = OwnershipPack.symbolOr(arg, f) ?: return Card.error("Which company? Try /holdtrend INFY.")
        val (ps, err) = OwnershipPack.quarters(id, sym, f)
        if (err != null) return err
        val first = ps.first(); val last = ps.last()
        val names = last.parts().map { it.first }
        val moves = names.indices.map { k -> Triple(names[k], first.parts()[k].second, last.parts()[k].second) }
        val big = moves.maxByOrNull { abs(it.third - it.second) }!!
        val gainer = moves.maxByOrNull { it.third - it.second }!!; val loser = moves.minByOrNull { it.third - it.second }!!
        val span = "${quarter(first.date)} → ${quarter(last.date)}"
        return Card("$sym · ownership · ${ps.size} quarters", "violet")
            .headline("${big.first} ${pts(big.third - big.second)}", "$span · now ${pct(big.third)} of the company", OwnershipInsiders.tone(big.third - big.second))
            .viz("areashare", 270, mapOf("series" to names, "colors" to OwnershipPack.COLORS, "yLabel" to "Share of the company", "xLabel" to "Quarter end",
                "points" to ps.map { p -> mapOf("t" to p.date.toString(), "label" to quarter(p.date), "values" to p.parts().map { round(it.second) }) }),
                "Each band is one holder group's share of the company (all bands = 100%) at each quarter-end filing. Tap for the figures.")
            .viz("dumbbell", 230, mapOf("aLabel" to quarter(first.date), "bLabel" to quarter(last.date), "unit" to "%", "mode" to "change", "xLabel" to "Share of the company (%)",
                "items" to moves.map { (n, a, b) -> mapOf("label" to n, "a" to round(a), "b" to round(b)) }),
                "Hollow dot: ${quarter(first.date)}; filled dot: ${quarter(last.date)}; right column: change in percentage points.")
            .table("Share of the company by quarter (%)", listOf("Quarter", "Prom.", "FII", "DII", "Retail", "HNI"), ps.reversed().map { p ->
                Card.TableRow(listOf(OwnershipData.shortQuarter(p.date), fix(p.promoter), fix(p.fii), fix(p.dii), fix(p.retail), fix(p.hni))) })
            .note(OwnershipPack.NOTE)
            .pills("/fiishift $sym", "/holdmix $sym", "/publicfloat $sym", "/promotershift $sym", "/insiderlanes $sym")
            .sources(OwnershipPack.SOURCE).put("symbol", sym)
            .json("$sym ownership $span: ${gainer.first} gained most (${pct(gainer.second)} → ${pct(gainer.third)}), ${loser.first} lost most (${pct(loser.second)} → ${pct(loser.third)}). " +
                "Latest: " + last.parts().joinToString(", ") { "${it.first} ${pct(it.second)}" } + ". Source: NSE shareholding pattern filings.")
    }

    fun fix(v: Double) = String.format(java.util.Locale.US, "%.2f", v)
}

/** /holdmix SYMBOL — the latest pattern as 100 squares, and the institutions and individuals inside it. */
object OwnershipHoldMix : Feature {
    override val id = "holdmix"
    override val usage = "/holdmix HDFCBANK"
    override val help = "The latest shareholding pattern as 100 squares, with the funds, insurers and people behind it"
    override val group = Group.STOCK
    override val method = "The XBRL of the company's latest quarter-end shareholding pattern on NSE, read on the phone: every holder category " +
        "with its % of voting shares and number of holders, as filed. Squares are shared out by largest remainder so they total 100."
    override val triggers = listOf(Regex("""(?i)\b(shareholding|ownership) (mix|split|breakup|break-up|pattern now)\b"""))
    override val visuals = listOf(
        Visual("waffle", "Who owns it now, in 100 squares", OWNERSHIP, "See at a glance who owns a company today: promoters, FIIs, DIIs, retail",
            "Whether promoters, institutions or the public control the shares", "HDFCBANK", listOf("shareholding", "ownership", "who owns", "waffle", "fii")),
        Visual("netbars", "Holder categories ranked by share", OWNERSHIP, "See which kinds of institution or individual hold the most of a company",
            "Whether funds, insurers, FPIs or individuals carry the weight", "HDFCBANK", listOf("mutual funds", "insurance", "fpi", "retail", "hni")),
        Visual("block:table", "Holder categories with share and headcount", OWNERSHIP, "Read each holder category's exact share and how many holders it has",
            "Which category to watch in the next filing", "HDFCBANK"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = OwnershipPack.symbolOr(arg, f) ?: return Card.error("Which company? Try /holdmix HDFCBANK.")
        val all = OwnershipData.filings(f.nse(StockFeeds.holdingPath(sym)))
        val latest = OwnershipData.quarterly(all).lastOrNull { Hosts.allowed(it.xbrl) }
            ?: return Card.error("NSE has no shareholding pattern on file for $sym. Check the symbol, e.g. /holdmix INFY.", "/shareholding $sym")
        val p = runCatching { OwnershipData.pattern(latest.date, f.get(latest.xbrl)) }.getOrNull()
            ?: return Card.error("Couldn't read $sym's latest shareholding filing from NSE right now. Try again in a minute.", "/shareholding $sym")
        val parts = p.parts()
        val top = parts.maxByOrNull { it.second }!!
        val fpiOther = (p.fii - p.pct(Cat.FPI1) - p.pct(Cat.FPI2)).coerceAtLeast(0.0)
        val inside = (listOf("FPI cat. I" to p.pct(Cat.FPI1), "FPI cat. II" to p.pct(Cat.FPI2), "Other foreign" to fpiOther, "Mutual funds" to p.pct(Cat.MF),
            "Insurers" to p.pct(Cat.INSURANCE), "Pension/PF" to p.pct(Cat.PF), "Banks" to p.pct(Cat.BANKS), "AIFs" to p.pct(Cat.AIF), "Retail <₹2L" to p.retail,
            "HNI >₹2L" to p.hni, "NRIs" to p.pct(Cat.NRI), "Companies" to p.pct(Cat.CORPORATES), "Emp. trusts" to p.trusts))
            .filter { it.second >= 0.01 }.sortedByDescending { it.second }.take(10)
        val rows = listOf("Promoter group" to Cat.PROMOTER, "Foreign institutions" to Cat.FII, "Mutual funds" to Cat.MF, "Insurers" to Cat.INSURANCE,
            "Retail <₹2 lakh" to Cat.RETAIL, "HNI >₹2 lakh" to Cat.HNI, "NRIs" to Cat.NRI, "Companies" to Cat.CORPORATES)
            .filter { p.pct(it.second) > 0 || (p.holders(it.second) ?: 0.0) > 0 }
        val retailHolders = p.holders(Cat.RETAIL)
        return Card("$sym · who owns it · ${quarter(p.date)}", "violet")
            .headline("${top.first} ${pct(top.second)}", "Promoters ${pct(p.promoter)} · institutions ${pct(p.fii + p.dii)} · individuals ${pct(p.retail + p.hni)} · as of ${quarter(p.date)}")
            .viz("waffle", 170, mapOf("unit" to "%", "total" to "100 squares = the whole company", "items" to parts.mapIndexed { k, (n, v) -> mapOf("label" to n, "value" to round(v), "color" to OwnershipPack.COLORS[k]) }),
                "One square ≈ 1% of the company's voting shares; the legend gives the exact share. Tap a square or a row.")
            .viz("netbars", 40 + inside.size * 22, mapOf("unit" to "%", "horizontal" to true, "color" to "blue", "yLabel" to "Category", "xLabel" to "Share of the company (%)",
                "items" to inside.map { (n, v) -> mapOf("label" to n, "value" to round(v)) }),
                "The ${inside.size} largest holder categories filed inside the groups above (promoters excluded), % of the company.")
            .table("Holder categories · ${quarter(p.date)}", listOf("Category", "% of co.", "Holders"), rows.map { (n, c) ->
                Card.TableRow(listOf(n, pct(p.pct(c)), p.holders(c)?.let { people(it) } ?: "—")) })
            .note(OwnershipPack.NOTE + " Retail means resident individuals holding up to ₹2 lakh of nominal share capital; HNI, more than that.")
            .pills("/holdtrend $sym", "/publicfloat $sym", "/fiishift $sym", "/promotershift $sym")
            .sources(OwnershipPack.SOURCE).put("symbol", sym)
            .json("$sym shareholding as of ${quarter(p.date)}: " + parts.joinToString(", ") { "${it.first} ${pct(it.second)}" } +
                "; mutual funds ${pct(p.pct(Cat.MF))}, insurers ${pct(p.pct(Cat.INSURANCE))}" + (retailHolders?.let { ", ${people(it)} retail shareholders" } ?: "") + ". Source: NSE shareholding pattern (XBRL).")
    }
}

/** /fiishift SYMBOL — foreign vs domestic institutions over five quarters, and which kind of institution moved. */
object OwnershipFiiShift : Feature {
    override val id = "fiishift"
    override val usage = "/fiishift INFY"
    override val help = "Foreign vs domestic institutions in one stock over five quarters, and which funds moved"
    override val group = Group.STOCK
    override val method = "NSE shareholding-pattern XBRL for the last five quarter-ends: foreign institutions (FPI category I and II, others) and domestic " +
        "institutions (mutual funds, insurers, pension funds, banks, AIFs) as % of voting shares, as filed. Changes are in percentage points."
    override val triggers = listOf(Regex("""(?i)\b(fii|fpi|dii|institutional) (holding|stake|shift|ownership)s?\b"""))
    override val visuals = listOf(
        Visual("netbars", "Foreign institutions: change each quarter", OWNERSHIP, "See in which quarters foreign institutions added to or cut their stake",
            "Whether foreign selling is steady or a one-quarter event", "INFY", listOf("fii", "fpi", "foreign selling", "institutional holding", "quarterly")),
        Visual("dumbbell", "Institution types: then vs now", OWNERSHIP, "Read which kind of institution added or cut its stake over the year",
            "Whether funds, insurers or FPIs drove the shift", "INFY", listOf("fpi", "insurance", "mutual fund", "pension", "shift")),
        Visual("block:table", "Institutional change quarter by quarter", OWNERSHIP, "Read FII, DII and mutual fund change in each quarter",
            "Which quarter the institutions turned", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = OwnershipPack.symbolOr(arg, f) ?: return Card.error("Which company? Try /fiishift INFY.")
        val (ps, err) = OwnershipPack.quarters(id, sym, f)
        if (err != null) return err
        val first = ps.first(); val last = ps.last()
        val dF = last.fii - first.fii; val dD = last.dii - first.dii; val dM = last.pct(Cat.MF) - first.pct(Cat.MF)
        val kinds = listOf("FPI cat. I" to Cat.FPI1, "FPI cat. II" to Cat.FPI2, "Mutual funds" to Cat.MF, "Insurers" to Cat.INSURANCE, "Pension/PF" to Cat.PF, "Banks" to Cat.BANKS, "AIFs" to Cat.AIF)
            .filter { (_, c) -> first.pct(c) > 0 || last.pct(c) > 0 }
        val lead = if (abs(dF) >= abs(dD)) "Foreign institutions ${pts(dF)}" else "Domestic institutions ${pts(dD)}"
        val span = "${quarter(first.date)} → ${quarter(last.date)}"
        val card = Card("$sym · institutions · ${ps.size} quarters", "blue")
            .headline(lead, "$span · FII ${pct(last.fii)} · DII ${pct(last.dii)} · mutual funds ${pct(last.pct(Cat.MF))}", OwnershipInsiders.tone(if (abs(dF) >= abs(dD)) dF else dD))
        val steps = ps.zipWithNext()
        card.viz("netbars", 190, mapOf("unit" to "pts", "signed" to true, "yLabel" to "FII change (pts)", "xLabel" to "Quarter end",
            "items" to steps.map { (a, b) -> mapOf("label" to OwnershipData.shortQuarter(b.date), "value" to round(b.fii - a.fii), "note" to "${pct(a.fii)} → ${pct(b.fii)}") }),
            "Change in foreign institutions' share of the company against the quarter before, in percentage points.")
        if (kinds.isNotEmpty()) card.viz("dumbbell", 60 + kinds.size * 26, mapOf("aLabel" to quarter(first.date), "bLabel" to quarter(last.date), "unit" to "%", "mode" to "change",
            "xLabel" to "Share of the company (%)", "items" to kinds.map { (n, c) -> mapOf("label" to n, "a" to round(first.pct(c)), "b" to round(last.pct(c))) }),
            "Hollow dot: ${quarter(first.date)}; filled dot: ${quarter(last.date)}; right column: change in percentage points.")
        return card.table("Change vs the quarter before (pts)", listOf("Quarter", "FII", "DII", "MFs"), steps.reversed().map { (a, b) ->
                val v = listOf(b.fii - a.fii, b.dii - a.dii, b.pct(Cat.MF) - a.pct(Cat.MF))
                Card.TableRow(listOf(OwnershipData.shortQuarter(b.date)) + v.map { pts(it).removeSuffix(" pts") }, listOf("") + v.map { OwnershipInsiders.tone(it) }) })
            .note(OwnershipPack.NOTE + " FPI category I is mostly large regulated funds (sovereign, pension, mutual funds abroad); category II the rest.")
            .pills("/holdtrend $sym", "/holdmix $sym", "/fiidii", "/flow $sym", "/insiderlanes $sym")
            .sources(OwnershipPack.SOURCE).put("symbol", sym)
            .json("$sym institutions $span: foreign ${pct(first.fii)} → ${pct(last.fii)} (${pts(dF)}), domestic ${pct(first.dii)} → ${pct(last.dii)} (${pts(dD)}), " +
                "mutual funds ${pct(first.pct(Cat.MF))} → ${pct(last.pct(Cat.MF))} (${pts(dM)}). Source: NSE shareholding pattern filings.")
    }
}

/** /promotershift SYMBOL — the promoter group's stake over every filing on record, and each change. */
object OwnershipPromoterShift : Feature {
    override val id = "promotershift"
    override val usage = "/promotershift INFY"
    override val help = "The promoter stake over every filing since 2015, and each rise or cut quarter to quarter"
    override val group = Group.STOCK
    override val method = "NSE's shareholding-pattern master list for the company: the promoter and promoter-group share filed for every quarter-end " +
        "and every mid-quarter filing (after buybacks, allotments). Changes are in percentage points between consecutive filings."
    override val triggers = listOf(Regex("""(?i)\bpromoter (stake|holding)s? (change|shift|trend|cut|rise|history)\b"""))
    override val visuals = listOf(
        Visual("multiline", "Promoter stake since 2015", OWNERSHIP, "See the long path of the promoter group's stake across every filing on record",
            "Whether promoters are steadily adding, holding or exiting", "INFY", listOf("promoter holding", "promoter stake", "history", "trend")),
        Visual("netbars", "Promoter change per filing", OWNERSHIP, "See each rise or cut in the promoter stake between consecutive filings",
            "Which filing to read for the reason behind a cut", "INFY", listOf("promoter selling", "promoter buying", "stake change")),
        Visual("block:table", "Biggest promoter stake moves", OWNERSHIP, "List the largest promoter stake changes with their filing dates",
            "Which move to check against insider and deal filings", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = OwnershipPack.symbolOr(arg, f) ?: return Card.error("Which company? Try /promotershift INFY.")
        val all = OwnershipData.filings(f.nse(StockFeeds.holdingPath(sym)))
        if (all.size < 2) return Card.error("NSE has no shareholding history on file for $sym. Check the symbol, e.g. /promotershift INFY.", "/shareholding $sym")
        if (all.all { it.promoter <= 0.0 }) return Card.error("$sym has no promoter group on NSE's filings — it is a professionally run company with only public shareholders. Try /holdmix $sym.", "/holdmix $sym", "/fiishift $sym")
        val now = all.last(); val prev = all[all.size - 2]
        val steps = all.zipWithNext().map { (a, b) -> b to b.promoter - a.promoter }
        val recent = steps.takeLast(10)
        val yearAgo = all.lastOrNull { !it.date.isAfter(now.date.minusYears(1)) }
        val hi = all.maxByOrNull { it.promoter }!!; val lo = all.minByOrNull { it.promoter }!!
        val d = now.promoter - prev.promoter
        val biggest = steps.sortedByDescending { abs(it.second) }.take(5)
        return Card("$sym · promoter stake · ${all.size} filings", "violet")
            .headline("Promoters ${pct(now.promoter)}", "${pts(d)} vs ${quarter(prev.date)}" + (yearAgo?.let { " · ${pts(now.promoter - it.promoter)} in a year" } ?: "") + " · as of ${OwnershipInsiders.day(now.date)}", OwnershipInsiders.tone(d))
            .viz("multiline", 220, mapOf("t" to all.map { it.date.toString() }, "yLabel" to "Promoter share (%)", "xLabel" to "Filing date",
                "series" to listOf(mapOf("name" to "Promoter group", "v" to all.map { round(it.promoter) }, "color" to "violet"))),
                "The promoter and promoter-group share of the company at every filing, ${all.first().date.year}–${now.date.year}. High ${pct(hi.promoter)} (${quarter(hi.date)}), low ${pct(lo.promoter)} (${quarter(lo.date)}).")
            .viz("netbars", 40 + recent.size * 22, mapOf("unit" to "pts", "signed" to true, "horizontal" to true, "yLabel" to "Filing", "xLabel" to "Change (pts)",
                "items" to recent.reversed().map { (b, v) -> mapOf("label" to OwnershipInsiders.day(b.date), "value" to round(v), "note" to "${OwnershipInsiders.day(b.date)}: ${pct(b.promoter)}") }),
                "Change in the promoter share against the filing before, in percentage points, for the last ${recent.size} filings (newest on top).")
            .table("Biggest moves on record", listOf("Filing", "Change", "After"), biggest.map { (b, v) ->
                Card.TableRow(listOf(OwnershipInsiders.day(b.date), pts(v), pct(b.promoter)), listOf("", OwnershipInsiders.tone(v), "")) })
            .note("A promoter stake can fall without a sale — a buyback, a share issue or an ESOP allotment changes the total share count. Check the insider and deal filings around a move before reading it as selling.")
            .pills("/insiderlanes $sym", "/promoterbuys", "/holdtrend $sym", "/deals $sym", "/shareholding $sym")
            .sources(OwnershipPack.SOURCE).put("symbol", sym)
            .json("$sym promoter group ${pct(now.promoter)} as of ${OwnershipInsiders.day(now.date)} (${pts(d)} vs ${OwnershipInsiders.day(prev.date)}" +
                (yearAgo?.let { "; ${pts(now.promoter - it.promoter)} since ${OwnershipInsiders.day(it.date)}" } ?: "") + "). Record high ${pct(hi.promoter)} (${quarter(hi.date)}), low ${pct(lo.promoter)} (${quarter(lo.date)}). Source: NSE.")
    }
}

/** /publicfloat SYMBOL — the shares in public hands: who holds them, how many people, and the trend in shareholder numbers. */
object OwnershipPublicFloat : Feature {
    override val id = "publicfloat"
    override val usage = "/publicfloat INFY"
    override val help = "The public float: who holds it, how many shareholders there are, and how that count is moving"
    override val group = Group.STOCK
    override val method = "NSE shareholding-pattern XBRL for the last five quarter-ends: the public category's % of voting shares and number of holders, " +
        "split into foreign and domestic institutions, retail (≤ ₹2 lakh), HNIs, NRIs, companies and others, as filed."
    override val triggers = listOf(Regex("""(?i)\b(public float|free float|number of shareholders|shareholder count)\b"""))
    override val visuals = listOf(
        Visual("donut", "Public shareholders by headcount", OWNERSHIP, "See who the company's public shareholders are by number of people",
            "Whether the float is widely held by individuals or concentrated", "INFY", listOf("public float", "shareholders", "retail", "headcount")),
        Visual("netbars", "Public shareholders over five quarters", OWNERSHIP, "See whether the number of shareholders is growing or shrinking",
            "Whether retail interest in the stock is rising", "INFY", listOf("shareholder count", "retail interest", "holders")),
        Visual("block:table", "Float by holder group: share and holders", OWNERSHIP, "Compare each group's share of the float with its number of holders",
            "Who really holds the float that trades", "INFY"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val sym = OwnershipPack.symbolOr(arg, f) ?: return Card.error("Which company? Try /publicfloat INFY.")
        val (ps, err) = OwnershipPack.quarters(id, sym, f, need = 1)
        if (err != null) return err
        val p = ps.last()
        val total = p.holders(Cat.PUBLIC) ?: return Card.error("$sym's latest filing does not give the number of public shareholders. Try /holdmix $sym.", "/holdmix $sym")
        val groups = listOf("Retail <₹2L" to Cat.RETAIL, "HNI >₹2L" to Cat.HNI, "NRIs" to Cat.NRI, "Companies" to Cat.CORPORATES, "Foreign inst." to Cat.FII, "Domestic inst." to Cat.DII)
            .map { (n, c) -> Triple(n, p.pct(c), p.holders(c) ?: 0.0) }
        val otherHolders = (total - groups.sumOf { it.third }).coerceAtLeast(0.0)
        val otherPct = (p.public - groups.sumOf { it.second }).coerceAtLeast(0.0)
        val rows = groups + Triple("Others", otherPct, otherHolders)
        val counted = ps.filter { it.holders(Cat.PUBLIC) != null }
        val firstCount = counted.first()
        val dCount = total - firstCount.holders(Cat.PUBLIC)!!
        val retail = rows.first()
        val card = Card("$sym · public float · ${quarter(p.date)}", "green")
            .headline("Float ${pct(p.public)} · ${people(total)} holders", (if (counted.size > 1) "${if (dCount >= 0) "+" else "−"}${people(abs(dCount))} holders since ${quarter(firstCount.date)} · " else "") +
                "retail are ${pct(retail.third / total * 100)} of holders but hold ${pct(retail.second)} of the company", OwnershipInsiders.tone(dCount))
            .viz("donut", 190, mapOf("centre" to people(total).replace(" lakh", "L"), "centreLabel" to "public holders", "nameLabel" to "Group", "valueLabel" to "Holders",
                "items" to rows.filter { it.third > 0 }.mapIndexed { k, r -> mapOf("label" to OwnershipPack.shortName(r.first), "value" to r.third, "color" to listOf("green", "pink", "violet", "muted", "blue", "saffron", "red")[k % 7]) }),
                "Slices: number of public shareholders in each group at ${quarter(p.date)}, with each group's share of all public holders.")
        if (counted.size > 1) card.viz("netbars", 190, mapOf("unit" to "lakh", "color" to "green", "yLabel" to "Public holders (lakh)", "xLabel" to "Quarter end",
            "items" to counted.map { q -> mapOf("label" to OwnershipData.shortQuarter(q.date), "value" to round(q.holders(Cat.PUBLIC)!! / 1e5), "note" to "${people(q.holders(Cat.PUBLIC)!!)} public shareholders") }),
            "Number of public shareholders (lakh) at each quarter-end filing.")
        return card.table("The float by holder group · ${quarter(p.date)}", listOf("Group", "% of co.", "% of float", "Holders"), rows.map { (n, v, h) ->
                Card.TableRow(listOf(n, pct(v), pct(if (p.public > 0) v / p.public * 100 else 0.0), if (h > 0) people(h) else "—")) })
            .note("The public float is every share not held by the promoter group or employee trusts. SEBI's minimum public shareholding rule asks listed companies to keep at least 25% public. " + OwnershipPack.NOTE)
            .pills("/holdmix $sym", "/holdtrend $sym", "/delivery $sym", "/fiishift $sym")
            .sources(OwnershipPack.SOURCE).put("symbol", sym)
            .json("$sym public float ${pct(p.public)} of the company as of ${quarter(p.date)}, held by ${people(total)} public shareholders" +
                (if (counted.size > 1) " (${people(firstCount.holders(Cat.PUBLIC)!!)} at ${quarter(firstCount.date)})" else "") +
                "; retail investors (≤ ₹2 lakh) are ${people(retail.third)} holders with ${pct(retail.second)} of the company. Source: NSE shareholding pattern (XBRL).")
    }
}

/** /holdvs A B — two companies' owner mix side by side, and their promoter stakes over time. */
object OwnershipHoldVs : Feature {
    override val id = "holdvs"
    override val usage = "/holdvs INFY TCS"
    override val help = "Two companies' shareholding side by side: promoters, FIIs, DIIs, funds and retail"
    override val group = Group.STOCK
    override val method = "The latest quarter-end shareholding-pattern XBRL of each company on NSE (% of voting shares by holder group, as filed), " +
        "and both companies' promoter share across their last twelve filings from NSE's master list."
    override val visuals = listOf(
        Visual("dumbbell", "Owner mix: one company against another", OWNERSHIP, "Compare who owns two companies, group by group, in one view",
            "Which company is more promoter-held, foreign-held or retail-held", "INFY TCS", listOf("compare shareholding", "versus", "ownership", "fii", "promoter")),
        Visual("multiline", "Promoter stake of both, filing by filing", OWNERSHIP, "See how the two promoter stakes moved over the last three years",
            "Whether either promoter group is cutting or adding", "INFY TCS", listOf("promoter holding", "compare", "trend")),
        Visual("block:table", "Holder groups side by side", OWNERSHIP, "Read both companies' exact holder shares and holder counts",
            "Where the two ownership structures differ most", "INFY TCS"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val words = arg.trim().split(Regex("""[\s,]+|\bvs\b""", RegexOption.IGNORE_CASE)).filter { it.isNotBlank() }
        if (words.size < 2) return Card.error("Give two companies, e.g. /holdvs INFY TCS.")
        val a = f.resolve(words[0]) ?: return Card.error("Couldn't find ${words[0]}. Try /holdvs INFY TCS.")
        val b = f.resolve(words[1]) ?: return Card.error("Couldn't find ${words[1]}. Try /holdvs INFY TCS.")
        if (a == b) return Card.error("Those are the same company. Try /holdvs INFY TCS.")
        suspend fun side(s: String): Pair<List<OwnershipData.Filing>, Pattern?> {
            val all = OwnershipData.filings(f.nse(StockFeeds.holdingPath(s)))
            val q = OwnershipData.quarterly(all).lastOrNull { Hosts.allowed(it.xbrl) } ?: return all to null
            return all to runCatching { OwnershipData.pattern(q.date, f.get(q.xbrl)) }.getOrNull()
        }
        val (fa, pa) = side(a); val (fb, pb) = side(b)
        if (pa == null || pb == null) return Card.error("Couldn't read the latest shareholding filing of ${if (pa == null) a else b} from NSE right now. Try again in a minute.", "/holdmix ${if (pa == null) a else b}")
        val groups = listOf("Promoters" to Cat.PROMOTER, "Foreign inst." to Cat.FII, "Domestic inst." to Cat.DII, "Mutual funds" to Cat.MF, "Insurers" to Cat.INSURANCE,
            "Retail <₹2L" to Cat.RETAIL, "HNI >₹2L" to Cat.HNI)
        val widest = groups.maxByOrNull { (_, c) -> abs(pb.pct(c) - pa.pct(c)) }!!
        val dates = (fa.map { it.date } + fb.map { it.date }).filter { d -> fa.any { it.date == d } && fb.any { it.date == d } }.distinct().sorted().takeLast(12)
        val card = Card("$a vs $b · ownership", "violet")
            .headline("${widest.first}: ${pct(pa.pct(widest.second))} vs ${pct(pb.pct(widest.second))}", "Widest gap of the holder groups · $a as of ${quarter(pa.date)}, $b as of ${quarter(pb.date)}")
            .viz("dumbbell", 60 + groups.size * 26, mapOf("aLabel" to a, "bLabel" to b, "unit" to "%", "mode" to "compare", "xLabel" to "Share of the company (%)",
                "items" to groups.map { (n, c) -> mapOf("label" to n, "a" to round(pa.pct(c)), "b" to round(pb.pct(c))) }),
                "Blue dot: $a; saffron dot: $b; right column: $b minus $a, in percentage points.")
        if (dates.size >= 2) card.viz("multiline", 210, mapOf("t" to dates.map { it.toString() }, "yLabel" to "Promoter share (%)", "xLabel" to "Filing date", "series" to listOf(
            mapOf("name" to a, "v" to dates.map { d -> fa.first { it.date == d }.promoter }, "color" to "blue"),
            mapOf("name" to b, "v" to dates.map { d -> fb.first { it.date == d }.promoter }, "color" to "saffron"))),
            "Promoter and promoter-group share of each company at the filing dates both have on record.")
        return card.table("Holder groups (% of company)", listOf("Group", a, b), groups.map { (n, c) ->
                Card.TableRow(listOf(n, pct(pa.pct(c)), pct(pb.pct(c)))) } +
                Card.TableRow(listOf("Public holders", pa.holders(Cat.PUBLIC)?.let { people(it) } ?: "—", pb.holders(Cat.PUBLIC)?.let { people(it) } ?: "—")))
            .note(OwnershipPack.NOTE)
            .pills("/holdtrend $a", "/holdtrend $b", "/compare $a $b", "/fiishift $a", "/fiishift $b")
            .sources(OwnershipPack.SOURCE).put("symbols", "$a,$b")
            .json("Ownership $a (${quarter(pa.date)}) vs $b (${quarter(pb.date)}): " + groups.joinToString(", ") { (n, c) -> "$n ${pct(pa.pct(c))} vs ${pct(pb.pct(c))}" } + ". Source: NSE shareholding pattern (XBRL).")
    }
}

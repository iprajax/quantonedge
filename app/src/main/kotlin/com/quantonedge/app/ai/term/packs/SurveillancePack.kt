package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.EventActs
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.SurveillanceFeeds.Listing
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Exchange surveillance and regulation: which stocks carry which flags, what margins and bands they trade under, what NSE and SEBI published. */
object SurveillancePack : Pack {
    override val name = "Surveillance & regulation"
    override val features: List<Feature> = listOf(RiskFlags, AsmMap, GsmList, SurvMix, Shorts, VarMargin, BandChanges, BanStreak, CircMix, RegMap, SebiLanes, Penalties)
}

private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
private fun day(d: LocalDate) = d.format(DAY)
private fun iso(d: LocalDate) = d.toString()
private fun calHeight(dates: List<LocalDate>): Int {
    val weeks = java.time.temporal.ChronoUnit.WEEKS.between(dates.min().with(java.time.DayOfWeek.MONDAY), dates.max().with(java.time.DayOfWeek.MONDAY)) + 1
    return (56 + weeks * 70).toInt().coerceIn(180, 320)
}
private fun pc(v: Double) = String.format(Locale.US, if (v == Math.rint(v)) "%.0f%%" else "%.1f%%", v)
private fun plural(n: Int, one: String, many: String = one + "s") = "$n " + if (n == 1) one else many
private fun cut(s: String, n: Int) = if (s.length <= n) s else s.take(n - 1).trimEnd() + "…"
private fun company(s: String) = s.replace(Regex("""(?i)\s+(limited|ltd\.?)$"""), "")
private fun median(xs: List<Double>): Double? = xs.sorted().let { if (it.isEmpty()) null else if (it.size % 2 == 1) it[it.size / 2] else (it[it.size / 2 - 1] + it[it.size / 2]) / 2 }
private fun stageTone(frame: String, stage: String) = if (SurveillanceFeeds.rank(stage) >= 2 || frame == "GSM" && SurveillanceFeeds.rank(stage) >= 1) "red" else "saffron"
private fun frameLabel(l: Listing) = "${l.frame} ${if (l.stage == "0") "stage 0" else "stage ${l.stage}"}"
private fun marginTone(v: Double) = if (v >= 50) "red" else if (v >= 25) "saffron" else "muted"
private fun bandTone(b: String) = when (b) { "2" -> "red"; "5" -> "saffron"; "10" -> "blue"; else -> "muted" }
private fun bandText(b: String) = if (b.equals("No Band", true)) "none" else "$b%"
private fun symbols(arg: String) = arg.split(Regex("""[\s,]+""")).map { it.trim().removePrefix("@") }.filter { it.isNotBlank() }

private const val NSE = "NSE"
private const val ARCHIVES = "NSE Archives"

/** /riskflags — a stock × flag matrix for the most-flagged stocks, an index's members, or the symbols asked about. */
private object RiskFlags : Feature {
    override val id = "riskflags"
    override val usage = "/riskflags [symbols | index]"
    override val help = "Which exchange flags a stock carries: ASM, GSM, ESM, F&O ban, price band and margin, side by side"
    override val group = Group.MARKET
    override val method = "NSE's three surveillance lists (ASM long and short term, GSM, ESM), the F&O ban list for the next session, NSE's price-band list " +
        "(sec_list) and NSE Clearing's end-of-day VaR margin file, read on the phone and joined by symbol. With no argument it shows the stocks on the most lists; " +
        "an index name shows that index's members from the phone's sector store; symbols show those stocks."
    override val visuals = listOf(
        Visual("flagmatrix", "Stock × surveillance flag matrix", Family.SURVEILLANCE, "See at a glance which exchange restrictions a stock or an index's members trade under",
            "Which names carry tighter rules before reading further", arg = "", keywords = listOf("asm", "gsm", "esm", "surveillance", "flags", "risk")),
        Visual("block:verdict", "What the flags add up to", Family.SURVEILLANCE, "Read in one box how many stocks are flagged and how strict it gets",
            "Whether the flags matter for the names in view", arg = ""),
    )

    override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
        val lists = async { SurveillanceFeeds.lists(f) }
        val ban = async { runCatching { SurveillanceFeeds.parseBan(f.get(SurveillanceFeeds.BAN_NEXT_URL)) }.getOrNull() }
        val margins = async { SurveillanceFeeds.margins(f) }
        val bands = async { SurveillanceFeeds.bands(f) }
        val listed = lists.await()
        if (listed.isEmpty()) return@coroutineScope Card.error("Couldn't read NSE's surveillance lists (ASM, GSM, ESM) just now. Try again in a minute.", "/riskflags")
        val banned = ban.await()?.symbols.orEmpty().toSet()
        val margin = margins.await()?.second.orEmpty()
        val band = bands.await()?.second.orEmpty()
        val bySym = listed.groupBy { it.symbol }
        fun flags(s: String) = bySym[s].orEmpty().size + (if (s in banned) 1 else 0)
        fun sev(s: String) = bySym[s].orEmpty().maxOfOrNull { SurveillanceFeeds.rank(it.stage) } ?: 0

        val q = arg.trim()
        val members = if (q.isBlank()) null else f.sectors()?.members?.entries?.firstOrNull { it.key.equals(q, true) || it.key.equals("Nifty $q", true) }
        val asked = when {
            q.isBlank() -> null
            members != null -> members.value
            else -> symbols(q).take(12).map { f.resolve(it) ?: it.uppercase() }.distinct()
        }
        val universe = asked ?: (bySym.keys + banned)
        val rows = universe.distinct().sortedWith(compareByDescending<String> { flags(it) }.thenByDescending { sev(it) }.thenByDescending { margin[it]?.applicable ?: 0.0 }).take(14)
        if (asked != null && members == null && rows.none { it in bySym || it in banned || it in margin || it in band })
            return@coroutineScope Card.error("Couldn't find ${rows.joinToString(", ")} in NSE's surveillance, ban, band or margin lists. Check the symbol.", "/riskflags")
        val cols = listOf("LT-ASM", "ST-ASM", "GSM", "ESM", "F&O ban", "Band", "Margin")
        val matrix = rows.map { s ->
            val on = bySym[s].orEmpty().associateBy { it.frame }
            val cells = SurveillanceFeeds.FRAMES.map { fr -> on[fr]?.let { mapOf("t" to it.stage, "tone" to stageTone(fr, it.stage), "tip" to "${frameLabel(it)} · ${it.code}") } } +
                listOf(if (s in banned) mapOf("t" to "BAN", "tone" to "red", "tip" to "In NSE's F&O ban list for the next session") else null,
                    band[s]?.let { b -> mapOf("t" to bandText(b.band), "tone" to bandTone(b.band), "tip" to "Price band ${bandText(b.band)} · ${b.series} series" + (if (b.remarks.isNotBlank()) " · ${b.remarks}" else "")) },
                    margin[s]?.let { m -> mapOf("t" to String.format(Locale.US, "%.0f", m.applicable), "tone" to marginTone(m.applicable),
                        "tip" to "Applicable margin ${pc(m.applicable)} = VaR ${pc(m.varMargin)} + ELM ${pc(m.elm)} + adhoc ${pc(m.adhoc)}") })
            mapOf("label" to s, "cells" to cells)
        }
        val flagged = rows.filter { flags(it) > 0 }
        val multi = (bySym.keys + banned).count { flags(it) >= 2 }
        val total = (bySym.keys + banned).size
        val scope = when { asked == null -> "most-flagged stocks"; members != null -> members.key; else -> rows.joinToString(" ") }
        val (head, sub) = when {
            asked == null -> "$multi stocks sit on two or more lists" to "$total stocks carry at least one NSE surveillance flag or an F&O ban"
            members != null -> "${flagged.size} of ${members.value.size} ${members.key} stocks flagged" to "Showing ${rows.size} members, most flags first"
            rows.size == 1 -> (if (flagged.isEmpty()) "${rows[0]}: no surveillance flag" else "${rows[0]}: ${plural(flags(rows[0]), "flag")}") to
                (margin[rows[0]]?.let { "Margin ${pc(it.applicable)}" } ?: "Margin not in NSE's file") + (band[rows[0]]?.let { " · price band ${bandText(it.band)}" } ?: "")
            else -> "${flagged.size} of ${rows.size} stocks flagged" to rows.joinToString(" · ") { if (flags(it) == 0) "$it clean" else "$it ${plural(flags(it), "flag")}" }
        }
        val pool = if (asked == null) (bySym.keys + banned).toList() else rows
        val frameCounts = SurveillanceFeeds.FRAMES.map { fr -> fr to pool.count { s -> bySym[s].orEmpty().any { it.frame == fr } } } + ("F&O ban" to pool.count { it in banned })
        val hiMargin = rows.mapNotNull { s -> margin[s]?.let { s to it.applicable } }.maxByOrNull { it.second }
        val strictest = rows.flatMap { bySym[it].orEmpty() }.maxByOrNull { SurveillanceFeeds.rank(it.stage) }
        val full = pool.count { (margin[it]?.applicable ?: 0.0) >= 99.99 }
        Card("Risk flags · $scope", if (flagged.isEmpty()) "green" else "saffron")
            .headline(head, sub, if (flagged.isEmpty()) "" else "warn")
            .viz("flagmatrix", (88 + rows.size * 22).coerceIn(180, 320), mapOf("cols" to cols, "rows" to matrix, "rowLabel" to "Stock", "colLabel" to "Flag",
                "legend" to listOf(listOf("Strict", "red"), listOf("Early stage", "saffron"), listOf("10% band", "blue")), "empty" to "No stock matched"),
                "Rows are stocks, columns NSE's flags: ASM/GSM/ESM stage, F&O ban, price band and applicable margin (% of value); a dot means no flag. Tap a cell for the detail.")
            .verdict("What the flags add up to", if (flagged.isEmpty()) "Clean" else "${flagged.size} flagged", if (flagged.isEmpty()) "green" else "saffron",
                when {
                    asked == null -> "$total stocks carry a flag and $multi sit on two or more lists; $full of them must be bought with 100% margin upfront."
                    flagged.isEmpty() -> "None of these stocks is on ASM, GSM, ESM or the F&O ban list today."
                    else -> "${flagged.size} of ${rows.size} shown carry a flag" + (strictest?.let { "; the strictest is ${it.symbol} on ${frameLabel(it)}" } ?: "") +
                        (hiMargin?.let { "; highest margin ${it.first} at ${pc(it.second)}" } ?: "") + "."
                },
                frameCounts.map { (k, n) -> Card.VerdictItem(k, if (n == 0) "none" else plural(n, "stock"), if (n == 0) "" else "warn") })
            .pills(*listOfNotNull(flagged.firstOrNull()?.let { "/why $it" }, "/asmmap", "/gsmlist", "/banstreak", "/varmargin").take(5).toTypedArray())
            .sources(NSE, ARCHIVES)
            .json("Risk flags for $scope: ${flagged.size} of ${rows.size} shown carry an NSE flag; market-wide $total stocks are flagged and $multi are on two or more lists. " +
                rows.take(6).joinToString("; ") { s -> "$s: " + (bySym[s].orEmpty().map { frameLabel(it) } + listOfNotNull(if (s in banned) "F&O ban" else null)).ifEmpty { listOf("no flag") }.joinToString(", ") +
                    (margin[s]?.let { ", margin ${pc(it.applicable)}" } ?: "") } + ". Source: NSE.")
    }
}

/** /asmmap — every stock on ASM as a tile in its stage, and what each stage costs in margin. */
private object AsmMap : Feature {
    override val id = "asmmap"
    override val usage = "/asmmap"
    override val help = "Every stock on NSE's ASM list as tiles by stage, with the margin each stage carries"
    override val group = Group.MARKET
    override val method = "NSE's Additional Surveillance Measure lists (long-term stages I–IV, short-term stages I–II) from reportASM, joined on the phone with " +
        "NSE Clearing's end-of-day VaR margin file (C_VAR1, equity series EQ, BE, BZ, SM, ST). Margin by stage is the median applicable margin rate of the stocks in that stage; " +
        "'Unlisted' is the median of equity stocks on none of ASM, GSM or ESM."
    override val visuals = listOf(
        Visual("tiles", "ASM stocks as tiles by stage", Family.SURVEILLANCE, "See how many stocks are in each ASM stage and which names reached the strict stages",
            "Which names are under the tightest ASM stage", keywords = listOf("asm", "additional surveillance", "stage", "list")),
        Visual("netbars", "Median margin by ASM stage", Family.SURVEILLANCE, "See how much upfront margin each ASM stage brings compared with an unlisted stock",
            "How much more capital a trade in a flagged stock ties up", keywords = listOf("asm", "margin", "stage")),
        Visual("block:table", "Stocks in the strict ASM stages", Family.SURVEILLANCE, "Read the names in ASM stage II and above with their margin", "Which stock to look at first"),
    )
    private val ORDER = listOf("LT-ASM" to "IV", "LT-ASM" to "III", "LT-ASM" to "II", "LT-ASM" to "I", "ST-ASM" to "II", "ST-ASM" to "I")

    override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
        val lists = async { SurveillanceFeeds.lists(f) }
        val margins = async { SurveillanceFeeds.margins(f) }
        val all = lists.await()
        val asm = all.filter { it.frame.endsWith("ASM") }
        if (asm.isEmpty()) return@coroutineScope Card.error("Couldn't read NSE's ASM list just now. Try again in a minute.", "/asmmap")
        val (mDay, margin) = margins.await() ?: (null to emptyMap())
        val groups = ORDER.mapNotNull { (fr, st) ->
            val xs = asm.filter { it.frame == fr && it.stage == st }.sortedByDescending { margin[it.symbol]?.applicable ?: 0.0 }
            if (xs.isEmpty()) null else Triple(fr, st, xs)
        }
        val tiles = groups.map { (fr, st, xs) ->
            mapOf("label" to "$fr stage $st", "tone" to if (SurveillanceFeeds.rank(st) >= 2) "red" else if (fr == "ST-ASM") "violet" else "saffron",
                "items" to xs.map { l -> mapOf("label" to l.symbol, "tip" to company(l.company) + (margin[l.symbol]?.let { " · margin ${pc(it.applicable)}" } ?: "")) })
        }
        val listedSyms = all.map { it.symbol }.toSet()
        val stageMedians = groups.mapNotNull { (fr, st, xs) -> median(xs.mapNotNull { margin[it.symbol]?.applicable })?.let { "${fr.take(2)} $st" to it } }
        val free = median(margin.values.filter { it.symbol !in listedSyms }.map { it.applicable })
        val bars = stageMedians + listOfNotNull(free?.let { "Unlisted" to it })
        val strict = groups.filter { SurveillanceFeeds.rank(it.second) >= 2 }.flatMap { g -> g.third.map { g.first to it } }
        val lt = asm.count { it.frame == "LT-ASM" }; val st = asm.size - lt
        val c = Card("ASM map · ${asm.size} stocks", "saffron")
            .headline("${asm.size} stocks on ASM", "$lt long-term · $st short-term · ${strict.size} in stage II or higher", "warn")
            .viz("tiles", 320, mapOf("groups" to tiles, "unit" to "stocks", "one" to "stock"),
                "One tile per stock, grouped by ASM stage (LT = long-term, ST = short-term). Small stages show names; tap any tile for the company and margin.")
        if (bars.isNotEmpty()) c.viz("netbars", (40 + bars.size * 26).coerceIn(180, 260), mapOf("unit" to "%", "color" to "saffron", "horizontal" to true, "yLabel" to "ASM stage", "xLabel" to "Median margin (%)",
            "items" to bars.map { (k, v) -> mapOf("label" to k, "value" to Math.round(v * 10) / 10.0) }),
            "Median applicable margin (% of trade value) of the stocks in each stage" + (mDay?.let { ", NSE Clearing file of ${day(it)}" } ?: "") + "; 'Unlisted' = equity stocks on no surveillance list.")
        c.table("Stage II and above", listOf("Stock", "Stage", "Margin"), strict.take(12).map { (fr, l) ->
            Card.TableRow(listOf(l.symbol, "$fr ${l.stage}", margin[l.symbol]?.let { pc(it.applicable) } ?: "—"), listOf("", "down", margin[l.symbol]?.let { if (it.applicable >= 50) "down" else "warn" } ?: ""), action = "/riskflags ${l.symbol}")
        })
        return@coroutineScope c.pills("/riskflags", "/survmix", "/varmargin", "/regmap", "/gsmlist").sources(NSE, ARCHIVES)
            .json("${asm.size} stocks are on NSE's ASM lists ($lt long-term, $st short-term); ${strict.size} are in stage II or higher. " +
                stageMedians.joinToString("; ") { "${it.first} median margin ${pc(it.second)}" } + (free?.let { "; unlisted stocks ${pc(it)}" } ?: "") + ". Source: NSE.")
    }
}

/** /gsmlist — the Graded Surveillance list as tiles by stage, and why each stock is on it. */
private object GsmList : Feature {
    override val id = "gsmlist"
    override val usage = "/gsmlist"
    override val help = "NSE's Graded Surveillance (GSM) list as tiles by stage, and why each stock is on it"
    override val group = Group.MARKET
    override val method = "NSE's GSM list (reportGSM). The stage is read from NSE's surveillance code; the reason is read from the same code: GSM alone, or GSM stage 0 " +
        "together with an insolvency (IBC) disclosure, an ESM stage or a long-term ASM stage."
    override val visuals = listOf(
        Visual("tiles", "GSM stocks as tiles by stage", Family.SURVEILLANCE, "See which stocks are in each GSM stage, from shortlisted (0) to the strictest",
            "Which names face the heaviest trading curbs", keywords = listOf("gsm", "graded surveillance", "stage", "list")),
        Visual("donut", "Why stocks are on GSM", Family.SURVEILLANCE, "See whether GSM names are there alone or alongside insolvency, ESM or ASM",
            "How much of the list is linked to insolvency", keywords = listOf("gsm", "ibc", "insolvency")),
        Visual("block:table", "GSM stage I and above", Family.SURVEILLANCE, "Read the names past stage 0 with their stage and reason", "Which GSM name to read about first"),
    )

    private fun reason(code: String) = when {
        code.contains("IBC", true) -> "Insolvency (IBC)"
        code.contains("ESM", true) -> "With ESM"
        code.contains("LTASM", true) -> "With LT-ASM"
        else -> "GSM only"
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val gsm = SurveillanceFeeds.lists(f).filter { it.frame == "GSM" }
        if (gsm.isEmpty()) return Card.error("Couldn't read NSE's GSM list just now. Try again in a minute.", "/gsmlist")
        val byStage = gsm.groupBy { it.stage }.entries.sortedByDescending { SurveillanceFeeds.rank(it.key) }
        val tiles = byStage.map { (st, xs) ->
            mapOf("label" to "GSM stage $st", "tone" to if (SurveillanceFeeds.rank(st) >= 2) "red" else if (st == "0") "muted" else "saffron",
                "items" to xs.sortedBy { it.symbol }.map { mapOf("label" to it.symbol, "tip" to company(it.company) + " · " + reason(it.code)) })
        }
        val reasons = gsm.groupingBy { reason(it.code) }.eachCount().entries.sortedByDescending { it.value }
        val colour = mapOf("GSM only" to "red", "Insolvency (IBC)" to "violet", "With ESM" to "saffron", "With LT-ASM" to "blue")
        val past0 = gsm.filter { it.stage != "0" }.sortedByDescending { SurveillanceFeeds.rank(it.stage) }
        val stage0 = gsm.size - past0.size
        return Card("GSM list · ${gsm.size} stocks", "red")
            .headline("${gsm.size} stocks on GSM", "${past0.size} past stage 0 · $stage0 shortlisted at stage 0 · ${reasons.firstOrNull { it.key.contains("IBC") }?.value ?: 0} with an insolvency disclosure", "warn")
            .viz("tiles", 280, mapOf("groups" to tiles, "unit" to "stocks", "one" to "stock"),
                "One tile per stock, grouped by GSM stage (0 = shortlisted, higher = stricter curbs). Tap a tile for the company and reason.")
            .viz("donut", 200, mapOf("centre" to gsm.size.toString(), "centreLabel" to "stocks", "nameLabel" to "Reason", "valueLabel" to "Count",
                "items" to reasons.map { mapOf("label" to it.key, "value" to it.value, "color" to (colour[it.key] ?: "muted")) }),
                "Stocks on GSM by the reason in NSE's surveillance code.")
            .table("Past stage 0", listOf("Stock", "Stage", "Reason"), past0.take(12).map { l ->
                Card.TableRow(listOf(l.symbol, l.stage, reason(l.code)), listOf("", if (SurveillanceFeeds.rank(l.stage) >= 2) "down" else "warn", ""), action = "/riskflags ${l.symbol}")
            })
            .pills(*listOfNotNull(past0.firstOrNull()?.let { "/riskflags ${it.symbol}" }, "/survmix", "/penalties", "/regmap", "/asmmap").toTypedArray())
            .sources(NSE)
            .json("${gsm.size} stocks are on NSE's GSM list: " + byStage.joinToString(", ") { "${it.value.size} in stage ${it.key}" } + ". By reason: " +
                reasons.joinToString(", ") { "${it.key} ${it.value}" } + ". Source: NSE.")
    }
}

/** /survmix — how the flagged universe splits by framework and stage, and how many stocks sit on more than one list. */
private object SurvMix : Feature {
    override val id = "survmix"
    override val usage = "/survmix"
    override val help = "How many stocks are on each NSE surveillance list and stage, and how many sit on several"
    override val group = Group.MARKET
    override val method = "NSE's ASM (long and short term), GSM and ESM lists and the F&O ban list for the next session, counted on the phone by list and stage; " +
        "a stock on several lists is counted once in each. Margins are the median applicable rate in NSE Clearing's end-of-day VaR file (equity series) of the stocks on each list."
    override val visuals = listOf(
        Visual("sunburst", "Surveillance lists by framework and stage", Family.SURVEILLANCE, "See the whole surveillance universe split by list and stage in one picture",
            "Which framework holds most flagged stocks", keywords = listOf("surveillance", "asm", "gsm", "esm", "mix")),
        Visual("netbars", "Median margin by surveillance list", Family.SURVEILLANCE, "See what being on each list costs in upfront margin against an unlisted stock",
            "How much more capital a trade in a listed stock ties up", keywords = listOf("surveillance", "margin", "asm", "esm")),
        Visual("block:table", "Surveillance frameworks", Family.SURVEILLANCE, "Read each framework's size and its strictest stage", "Which list to open next"),
    )
    private val COLOUR = mapOf("LT-ASM" to "saffron", "ST-ASM" to "violet", "GSM" to "red", "ESM" to "blue", "F&O ban" to "pink")

    override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
        val lists = async { SurveillanceFeeds.lists(f) }
        val ban = async { runCatching { SurveillanceFeeds.parseBan(f.get(SurveillanceFeeds.BAN_NEXT_URL)) }.getOrNull() }
        val margins = async { SurveillanceFeeds.margins(f) }
        val all = lists.await()
        if (all.isEmpty()) return@coroutineScope Card.error("Couldn't read NSE's surveillance lists just now. Try again in a minute.", "/survmix")
        val margin = margins.await()?.second.orEmpty()
        val banned = ban.await()
        val frames = SurveillanceFeeds.FRAMES.map { fr -> fr to all.filter { it.frame == fr }.groupBy { it.stage }.entries.sortedBy { SurveillanceFeeds.rank(it.key) } }.filter { it.second.isNotEmpty() }
        val root = frames.map { (fr, stages) -> mapOf("name" to fr, "color" to COLOUR[fr], "children" to stages.map { mapOf("name" to "Stage ${it.key}", "value" to it.value.size) }) } +
            listOfNotNull(banned?.takeIf { it.symbols.isNotEmpty() }?.let { mapOf("name" to "F&O ban", "color" to COLOUR["F&O ban"], "children" to listOf(mapOf("name" to "Ban ${day(it.date)}", "value" to it.symbols.size))) })
        val per = (all.map { it.symbol to it.frame } + banned?.symbols.orEmpty().map { it to "F&O ban" }).groupBy({ it.first }, { it.second }).mapValues { it.value.distinct().size }
        val costs = (frames.map { (fr, _) -> fr to all.filter { it.frame == fr }.map { it.symbol } } + listOfNotNull(banned?.let { "F&O ban" to it.symbols }))
            .mapNotNull { (k, syms) -> median(syms.mapNotNull { margin[it]?.applicable })?.let { k to it } } +
            listOfNotNull(median(margin.values.filter { it.symbol !in per }.map { it.applicable })?.let { "Unlisted" to it })
        val total = per.size
        val multi = per.count { it.value >= 2 }
        val c = Card("Surveillance mix · $total stocks", "saffron")
            .headline("$total stocks under exchange surveillance", frames.joinToString(" · ") { "${it.second.sumOf { s -> s.value.size }} ${it.first}" } +
                (banned?.let { " · ${it.symbols.size} in F&O ban" } ?: ""), "warn")
            .viz("sunburst", 300, mapOf("centre" to "Flags", "unit" to "", "inner" to "list", "outer" to "stage", "measure" to "stocks", "root" to mapOf("name" to "Surveillance", "children" to root)),
                "Inner ring: NSE list; outer ring: stage within it; size = number of stocks. A stock on two lists is counted in both. Tap a segment for its count.")
        if (costs.size > 1) c.viz("netbars", (40 + costs.size * 26).coerceIn(180, 260), mapOf("unit" to "%", "color" to "saffron", "horizontal" to true, "yLabel" to "List", "xLabel" to "Median margin (%)",
            "items" to costs.map { (k, v) -> mapOf("label" to k, "value" to Math.round(v * 10) / 10.0) }),
            "Median applicable margin (% of trade value) of the stocks on each list, from NSE Clearing's VaR file; 'Unlisted' = equity stocks on none of them.")
        c.table("By framework", listOf("List", "Stocks", "Strictest stage"), frames.map { (fr, stages) ->
                val top = stages.last()
                Card.TableRow(listOf(fr, stages.sumOf { it.value.size }.toString(), "${top.key} (${plural(top.value.size, "stock")})"), listOf("", "", if (SurveillanceFeeds.rank(top.key) >= 2) "down" else "warn"),
                    action = if (fr == "GSM") "/gsmlist" else if (fr.endsWith("ASM")) "/asmmap" else "/riskflags")
            } + listOfNotNull(banned?.let { Card.TableRow(listOf("F&O ban", it.symbols.size.toString(), "for ${day(it.date)}"), action = "/banstreak") }))
        return@coroutineScope c.pills("/asmmap", "/gsmlist", "/riskflags", "/banstreak", "/regmap").sources(NSE, ARCHIVES)
            .json("$total distinct stocks are under NSE surveillance: " + frames.joinToString(", ") { (fr, st) -> "$fr ${st.sumOf { it.value.size }}" } +
                (banned?.let { ", F&O ban ${it.symbols.size}" } ?: "") + ". $multi stocks are on two or more lists. " +
                (if (costs.isNotEmpty()) "Median margin: " + costs.joinToString(", ") { "${it.first} ${pc(it.second)}" } + ". " else "") + "Source: NSE.")
    }
}

/** /shorts — short sales reported to NSE over the last sessions, valued at the last close. */
private object Shorts : Feature {
    override val id = "shorts"
    override val usage = "/shorts [symbol]"
    override val help = "Short sales reported to NSE over the last two weeks, by stock and by day, valued at last close"
    override val group = Group.MARKET
    override val method = "NSE's daily short-selling disclosure files (archives/equities/shortSelling, one per session: stock, trade date, quantity), last 10 sessions. " +
        "Values are quantity × the stock's last close from the phone's own market history; stocks not in that history are counted in shares only."
    override val requires = "market"
    override val visuals = listOf(
        Visual("bars", "Most shorted stocks by value", Family.SURVEILLANCE, "See which stocks drew the largest reported short sales over the last sessions",
            "Which names had real short interest, not token lots", keywords = listOf("short selling", "short sales", "shorts")),
        Visual("stackcal", "Short sales by day", Family.SURVEILLANCE, "See on which days short selling was heavy and which stocks made it up",
            "Whether shorting is building up or was a one-day event", keywords = listOf("short selling", "calendar", "daily")),
        Visual("block:table", "Short sales by stock", Family.SURVEILLANCE, "Read each stock's shares sold short, sessions and value", "Which stock to check next"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val panel = f.market(30) ?: return Card.error("Valuing short sales needs the market history on this phone.", "/data 1y")
        val files = SurveillanceFeeds.daily(f, 14) { d -> SurveillanceFeeds.parseShorts(f.get(SurveillanceFeeds.shortUrl(d))).takeIf { it.isNotEmpty() } }
        val all = files.flatten()
        if (all.isEmpty()) return Card.error("Couldn't read NSE's short-selling files for the last two weeks.", "/shorts")
        val sessions = all.map { it.date }.distinct().sorted().takeLast(10)
        val want = symbols(arg).firstOrNull()?.let { f.resolve(it) ?: it.uppercase() }
        val rows = all.filter { it.date in sessions && (want == null || it.symbol == want) }
        if (rows.isEmpty()) return Card.error("No short sales of $want were reported to NSE in the last ${sessions.size} sessions.", "/shorts")
        val price = rows.map { it.symbol }.distinct().associateWith { SurveillanceFeeds.lastClose(panel, it) }
        fun value(s: SurveillanceFeeds.Short) = price[s.symbol]?.let { it * s.qty }
        val byStock = rows.groupBy { it.symbol }.map { (s, xs) -> Triple(s, xs, xs.mapNotNull(::value).takeIf { it.size == xs.size }?.sum()) }
        val valued = byStock.filter { it.third != null }.sortedByDescending { it.third }
        val totalValue = valued.sumOf { it.third!! }
        val top = valued.take(4).map { it.first }
        val keys = top.mapIndexed { i, s -> mapOf("label" to s, "color" to listOf("blue", "saffron", "violet", "pink")[i]) } + mapOf("label" to "Others", "color" to "muted")
        val days = sessions.map { d ->
            val xs = rows.filter { it.date == d }
            mapOf("date" to iso(d), "values" to top.map { s -> xs.filter { it.symbol == s }.sumOf { value(it) ?: 0.0 } } + xs.filter { it.symbol !in top }.sumOf { value(it) ?: 0.0 })
        }
        val unpriced = byStock.count { it.third == null }
        val lead = valued.firstOrNull()
        val scope = want ?: "all stocks"
        val c = Card("Short sales · $scope · ${sessions.size} sessions", "violet")
            .headline(if (lead != null) crore(totalValue) + " sold short" else com.quantonedge.app.Fmt.amount(rows.sumOf { it.qty }.toDouble()) + " shares sold short",
                "${day(sessions.first())} – ${day(sessions.last())} · ${plural(byStock.size, "stock")}" + (lead?.let { " · largest ${it.first} ${crore(it.third!!)}" } ?: ""))
        if (valued.isNotEmpty()) c.viz("bars", (30 + valued.take(8).size * 26).coerceIn(180, 260), mapOf("items" to valued.take(8).map { (s, _, v) -> mapOf("label" to s, "value" to v) }),
            "Reported short sales over the window, ₹ = shares × last close. Bar length is the value.")
        if (valued.isNotEmpty()) c.viz("stackcal", calHeight(sessions), mapOf("days" to days, "keys" to keys, "unit" to "₹", "noun" to "sold short"),
            "Each box is a session (Mon–Fri): the figure is the day's short sales in ₹, the strip its size against the busiest day, split by stock. Dashed = no file.")
        c.table("By stock", listOf("Stock", "Sessions", "Shares", "Value"), (valued + byStock.filter { it.third == null }).take(12).map { (s, xs, v) ->
            Card.TableRow(listOf(s, xs.map { it.date }.distinct().size.toString(), com.quantonedge.app.Fmt.amount(xs.sumOf { it.qty }.toDouble()), v?.let(::crore) ?: "—"), action = "/riskflags $s")
        })
        return c.pills(*listOfNotNull(lead?.let { "/why ${it.first}" }, "/banstreak", "/varmargin", "/foban", "/deals").toTypedArray()).sources(ARCHIVES)
            .json("Short sales reported to NSE for $scope over ${sessions.size} sessions (${day(sessions.first())}–${day(sessions.last())}): ${plural(byStock.size, "stock")}" +
                (if (valued.isNotEmpty()) ", ${crore(totalValue)} at last close; largest " + valued.take(3).joinToString(", ") { "${it.first} ${crore(it.third!!)}" } else "") +
                (if (unpriced > 0) "; $unpriced not valued (not in the phone's history)" else "") + ". Source: NSE Archives.")
    }
}

private fun crore(rupees: Double) = if (rupees >= 1e7) String.format(Locale.US, "₹%.1f Cr", rupees / 1e7) else if (rupees >= 1e5) String.format(Locale.US, "₹%.1f L", rupees / 1e5) else "₹" + com.quantonedge.app.Fmt.amount(rupees)

/** /varmargin — the VaR margin rates NSE Clearing sets: their spread, and the highest among the stocks people actually trade. */
private object VarMargin : Feature {
    override val id = "varmargin"
    override val usage = "/varmargin [symbol]"
    override val help = "NSE Clearing's VaR margin rates: their spread across stocks and the highest among liquid names"
    override val group = Group.MARKET
    override val method = "NSE Clearing's end-of-day VaR margin file (C_VAR1_DDMMYYYY_6, equity series EQ, BE, BZ, SM, ST): security VaR, extreme-loss margin (ELM) and adhoc margin add up to the " +
        "applicable margin rate. Liquid stocks are those with a median ₹5 crore traded a day over 60 sessions in the phone's market history."
    override val visuals = listOf(
        Visual("histogram", "Spread of margin rates across stocks", Family.SURVEILLANCE, "See where most stocks' margin rates sit and how many need 50–100% upfront",
            "Whether a stock's margin is normal or a surveillance-level outlier", keywords = listOf("var margin", "margin", "elm", "histogram")),
        Visual("netbars", "Highest margins among liquid stocks", Family.SURVEILLANCE, "See which actively traded stocks demand the most margin today",
            "Which liquid names tie up the most capital per trade", keywords = listOf("var margin", "liquid", "highest")),
        Visual("block:table", "Margin build-up by stock", Family.SURVEILLANCE, "Read VaR, ELM and adhoc parts of each margin", "What is driving a high margin"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val (mDay, margin) = SurveillanceFeeds.margins(f) ?: return Card.error("Couldn't read NSE Clearing's VaR margin file for the last week.", "/varmargin")
        val want = symbols(arg).firstOrNull()?.let { f.resolve(it) ?: it.uppercase() }
        val mine = want?.let { margin[it] ?: return Card.error("$want isn't in NSE Clearing's equity margin file of ${day(mDay)}.", "/varmargin") }
        val rates = margin.values.map { it.applicable }
        val bins = (0 until 10).map { i -> mapOf("x0" to i * 10, "x1" to (i + 1) * 10, "count" to rates.count { r -> if (i == 9) r >= 90 else r >= i * 10 && r < (i + 1) * 10 }, "tail" to (i >= 5)) }
        val med = median(rates) ?: 0.0
        val full = rates.count { it >= 99.99 }
        val panel = f.market(80)
        val liquid = panel?.let { p -> Market.liquid(p, p.days - 1).map { p.symbols[it] }.mapNotNull { margin[it] } }.orEmpty().sortedByDescending { it.applicable }
        val shown = if (mine != null) listOf(mine) + liquid.filter { it.symbol != mine.symbol }.take(7) else liquid.take(10)
        val c = Card("VaR margins · ${day(mDay)}", "saffron")
            .headline(if (mine != null) "${mine.symbol} margin ${pc(mine.applicable)}" else "Median margin ${pc(med)}",
                if (mine != null) "VaR ${pc(mine.varMargin)} + ELM ${pc(mine.elm)} + adhoc ${pc(mine.adhoc)} · market median ${pc(med)}"
                else "${margin.size} equity stocks · $full at 100% · ${rates.count { it >= 50 }} at 50% or more", if (mine != null && mine.applicable >= 50 || mine == null) "warn" else "")
            .viz("histogram", 220, mapOf("xLabel" to "Applicable margin (%)", "yLabel" to "Stocks", "xUnit" to "", "bins" to bins,
                "markers" to listOfNotNull(mapOf("x" to med, "label" to "median ${pc(med)}"), mine?.let { mapOf("x" to it.applicable.coerceAtMost(99.0), "label" to it.symbol, "color" to "blue") })),
                "Number of equity stocks by applicable margin rate (% of trade value), 10-point bins; 50% and above shaded — mostly surveillance and illiquid stocks.")
        if (liquid.isNotEmpty()) c.viz("netbars", (40 + liquid.take(10).size * 24).coerceIn(180, 300), mapOf("unit" to "%", "color" to "saffron", "horizontal" to true, "yLabel" to "Stock", "xLabel" to "Applicable margin (%)",
            "items" to liquid.take(10).map { mapOf("label" to it.symbol, "value" to it.applicable, "note" to "VaR ${pc(it.varMargin)} · ELM ${pc(it.elm)} · adhoc ${pc(it.adhoc)}") }),
            "Highest applicable margin among the ${liquid.size} liquid stocks in the phone's history (median ₹5 Cr+ traded a day).")
        c.table(if (mine != null) "${mine.symbol} and the highest liquid margins" else "Highest liquid margins", listOf("Stock", "VaR", "ELM", "Adhoc", "Total"), shown.map { m ->
            Card.TableRow(listOf(m.symbol, pc(m.varMargin), pc(m.elm), pc(m.adhoc), pc(m.applicable)), listOf("", "", "", if (m.adhoc > 0) "warn" else "", if (m.applicable >= 50) "down" else ""),
                action = "/riskflags ${m.symbol}", highlight = m.symbol == mine?.symbol)
        })
        return c.pills(*listOfNotNull(mine?.let { "/riskflags ${it.symbol}" } ?: "/riskflags", "/asmmap", "/shorts", "/bandchanges", "/cmvolt").toTypedArray()).sources(ARCHIVES)
            .json((mine?.let { "${it.symbol}'s applicable margin is ${pc(it.applicable)} (VaR ${pc(it.varMargin)}, ELM ${pc(it.elm)}, adhoc ${pc(it.adhoc)}). " } ?: "") +
                "NSE Clearing's margin file of ${day(mDay)}: ${margin.size} equity stocks, median ${pc(med)}, $full at 100%." +
                (liquid.firstOrNull()?.let { " Highest among liquid stocks: " + liquid.take(3).joinToString(", ") { m -> "${m.symbol} ${pc(m.applicable)}" } + "." } ?: "") + " Source: NSE Archives.")
    }
}

/** /bandchanges — price-band revisions NSE posted each day, and how the band list stands now. */
private object BandChanges : Feature {
    override val id = "bandchanges"
    override val usage = "/bandchanges"
    override val help = "Price-band (circuit limit) revisions NSE posted each day, and how many stocks sit in each band"
    override val group = Group.MARKET
    override val method = "NSE's daily price-band change files (eq_band_changes_DDMMYYYY, from and to band in %) for the last two weeks, and NSE's full band list " +
        "(sec_list) for the census. Narrowed = new band below old; widened = above. 'No band' stocks are the ones in F&O."
    override val visuals = listOf(
        Visual("stackcal", "Band revisions by day", Family.SURVEILLANCE, "See on which days NSE narrowed or widened price bands and how many",
            "Whether band tightening is a routine trickle or a review day", keywords = listOf("price band", "circuit", "band change")),
        Visual("donut", "Stocks by price band", Family.SURVEILLANCE, "See how many stocks trade with a 2, 5, 10, 20% or no band",
            "How common the tight bands are", keywords = listOf("price band", "circuit limit", "census")),
        Visual("block:table", "Latest band revisions", Family.SURVEILLANCE, "Read the latest file's revisions with old and new band", "Which revision affects a stock you follow"),
    )

    override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
        val census = async { SurveillanceFeeds.bands(f) }
        val files = SurveillanceFeeds.daily(f, 14) { d -> SurveillanceFeeds.parseBandChanges(d, f.get(SurveillanceFeeds.bandChangeUrl(d)))?.let { d to it } }.sortedBy { it.first }.takeLast(10)
        if (files.isEmpty()) return@coroutineScope Card.error("Couldn't read NSE's price-band change files for the last two weeks.", "/bandchanges")
        val all = files.flatMap { it.second }
        val narrowed = all.count { it.to < it.from }; val widened = all.count { it.to > it.from }
        val days = files.map { (d, xs) -> mapOf("date" to iso(d), "values" to listOf(xs.count { it.to < it.from }, xs.count { it.to > it.from })) }
        val (lastDay, last) = files.lastOrNull { it.second.isNotEmpty() } ?: files.last()
        val busiest = files.maxByOrNull { it.second.size }!!
        val c = Card("Price-band changes · ${files.size} sessions", "saffron")
            .headline("${all.size} band revisions", "$narrowed narrowed · $widened widened · busiest ${day(busiest.first)} (${busiest.second.size})")
            .viz("stackcal", calHeight(files.map { it.first }), mapOf("days" to days, "keys" to listOf(mapOf("label" to "Narrowed", "color" to "saffron"), mapOf("label" to "Widened", "color" to "blue")), "noun" to "revisions"),
                "Each box is the day of NSE's change file: the figure is how many bands changed, the strip splits narrowed (saffron) from widened (blue). Dashed = no file.")
        val bands = census.await()
        if (bands != null) {
            val main = bands.second.values.filter { it.series in setOf("EQ", "BE", "BZ", "SM", "ST") }
            val order = listOf("2", "5", "10", "20", "No Band")
            val counts = order.map { b -> b to main.count { it.band.equals(b, true) } }.filter { it.second > 0 }
            c.viz("donut", 200, mapOf("centre" to main.size.toString(), "centreLabel" to "stocks", "nameLabel" to "Band", "valueLabel" to "Count",
                "items" to counts.map { (b, n) -> mapOf("label" to if (b == "No Band") "No band (F&O)" else "$b% band", "value" to n, "color" to mapOf("2" to "red", "5" to "saffron", "10" to "blue", "20" to "muted", "No Band" to "violet")[b]) }),
                "Equity, SME and trade-for-trade stocks by today's price band in NSE's list of ${day(bands.first)}.")
        }
        c.table("Revisions on ${day(lastDay)}", listOf("Stock", "Series", "From → to"), last.sortedBy { it.to - it.from }.take(12).map { x ->
            Card.TableRow(listOf(x.symbol, x.series, "${x.from}% → ${x.to}%"), listOf("", "", if (x.to < x.from) "warn" else "blue"), action = "/riskflags ${x.symbol}")
        })
        return@coroutineScope c.pills("/riskflags", "/bands", "/regmap", "/asmmap", "/varmargin").sources(ARCHIVES)
            .json("NSE revised ${all.size} price bands over ${files.size} sessions (${day(files.first().first)}–${day(files.last().first)}): $narrowed narrowed, $widened widened; " +
                "the busiest file was ${day(busiest.first)} with ${busiest.second.size}." + (bands?.let { b -> " Band list of ${day(b.first)}: " +
                    listOf("2", "5", "10", "20", "No Band").joinToString(", ") { k -> "${b.second.values.count { it.band.equals(k, true) && it.series in setOf("EQ", "BE", "BZ", "SM", "ST") }} at ${bandText(k)}" } + "." } ?: "") + " Source: NSE Archives.")
    }
}

/** /banstreak — which F&O stocks were in the ban each session, and how long each has stayed in. */
private object BanStreak : Feature {
    override val id = "banstreak"
    override val usage = "/banstreak"
    override val help = "F&O ban history: which stocks were in the ban each session and how long each has stayed in"
    override val group = Group.DERIVATIVES
    override val method = "NSE's daily F&O ban files (archives/fo/sec_ban/fo_secban_DDMMYYYY.csv) for the last four weeks plus the list NSE has posted for the next session. " +
        "A stock enters the ban when open interest crosses 95% of its market-wide position limit; the streak counts consecutive sessions up to the latest list."
    override val visuals = listOf(
        Visual("flagmatrix", "F&O ban days by stock", Family.SURVEILLANCE, "See which stocks were in the F&O ban on which sessions",
            "Whether a ban is a one-day spike or a long stay", keywords = listOf("f&o ban", "mwpl", "ban streak")),
        Visual("stackcal", "F&O ban list size by session", Family.SURVEILLANCE, "See how crowded the F&O ban list was on each session and who filled it",
            "Whether position-limit pressure is building or easing", keywords = listOf("f&o ban", "calendar", "position limit")),
        Visual("block:table", "Ban streaks", Family.SURVEILLANCE, "Read who is in the ban now and for how many sessions in a row", "Which ban may lift soon and which is sticky"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val hist = SurveillanceFeeds.banHistory(f, 22).takeLast(16)
        if (hist.isEmpty()) return Card.error("Couldn't read NSE's F&O ban files for the last four weeks.", "/foban")
        val latest = hist.last()
        val names = hist.flatMap { it.symbols }.distinct()
        fun streak(s: String) = hist.reversed().takeWhile { s in it.symbols }.size
        fun count(s: String) = hist.count { s in it.symbols }
        val order = names.sortedWith(compareByDescending<String> { streak(it) }.thenByDescending { count(it) }).take(12)
        val c = Card("F&O ban · ${hist.size} sessions to ${day(latest.date)}", "red")
            .headline(if (latest.symbols.isEmpty()) "No stock in the ban for ${day(latest.date)}" else "${plural(latest.symbols.size, "stock")} in the ban for ${day(latest.date)}",
                if (names.isEmpty()) "No ban in the last ${hist.size} sessions" else order.firstOrNull()?.let { "Longest run: $it, ${plural(streak(it), "session")} in a row · ${plural(names.size, "stock")} banned at some point" }, if (latest.symbols.isEmpty()) "" else "down")
        if (names.isNotEmpty()) {
            c.viz("flagmatrix", (60 + order.size * 24).coerceIn(180, 320), mapOf("dates" to true, "cols" to hist.map { iso(it.date) }, "rowLabel" to "Stock", "colLabel" to "Session",
                "rows" to order.map { s -> mapOf("label" to s, "cells" to hist.map { b -> if (s in b.symbols) mapOf("tone" to "red", "tip" to "In the F&O ban") else null }) }),
                "Rows are stocks, columns sessions (the last is the list NSE posted for the next session); a red cell = in the ban that day.")
            val top = order.take(4)
            c.viz("stackcal", calHeight(hist.map { it.date }), mapOf("noun" to "in ban",
                "keys" to top.mapIndexed { i, s -> mapOf("label" to s, "color" to listOf("red", "saffron", "violet", "pink")[i]) } + mapOf("label" to "Others", "color" to "muted"),
                "days" to hist.map { b -> mapOf("date" to iso(b.date), "values" to top.map { if (it in b.symbols) 1 else 0 } + b.symbols.count { it !in top }) }),
                "Each box is a session: the figure is how many stocks were in the F&O ban, the strip shows which. The last box is the list NSE posted for the next session.")
            c.table("Streaks", listOf("Stock", "Now", "Streak", "Sessions"), order.map { s ->
                Card.TableRow(listOf(s, if (s in latest.symbols) "In ban" else "Out", streak(s).toString(), "${count(s)} of ${hist.size}"), listOf("", if (s in latest.symbols) "down" else "", "", ""), action = "/riskflags $s")
            })
        }
        return c.pills(*listOfNotNull(latest.symbols.firstOrNull()?.let { "/why $it" }, "/foban", "/shorts", "/riskflags", "/oispurts").toTypedArray()).sources(ARCHIVES)
            .json("F&O ban list for ${day(latest.date)}: " + (latest.symbols.joinToString(", ").ifEmpty { "none" }) + ". Over ${hist.size} sessions from ${day(hist.first().date)}, " +
                (if (names.isEmpty()) "no stock was banned" else order.take(5).joinToString("; ") { "$it ${count(it)} sessions (streak ${streak(it)})" }) + ". Source: NSE Archives.")
    }
}

private val CATEGORY_COLOURS = listOf("blue", "saffron", "violet", "green", "pink", "muted")

/** /circmix — what NSE's circulars were about, day by day. */
private object CircMix : Feature {
    override val id = "circmix"
    override val usage = "/circmix"
    override val help = "NSE circulars of the last two weeks by category per day, and which departments issued them"
    override val group = Group.MARKET
    override val method = "NSE's circulars list (the exchange's own circulars API, last 14 days): date, category, issuing department, subject and link, counted on the phone."
    override val visuals = listOf(
        Visual("stackcal", "NSE circulars by category per day", Family.SURVEILLANCE, "See how many circulars NSE issued each day and what kind",
            "Whether a day brought unusual rule or trading changes", keywords = listOf("nse circulars", "circulars", "exchange notices")),
        Visual("donut", "NSE circulars by department", Family.SURVEILLANCE, "See which NSE departments issued most circulars",
            "Where the exchange's activity is concentrated", keywords = listOf("nse circulars", "department", "surveillance")),
        Visual("block:table", "Latest circulars beyond listings", Family.SURVEILLANCE, "Read the newest non-listing circulars with links", "Which circular to open"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val all = SurveillanceFeeds.circulars(f, 14)
        if (all.isEmpty()) return Card.error("Couldn't read NSE's circulars list just now. Try again in a minute.", "/circmix")
        fun cat(c: SurveillanceFeeds.Circular) = c.category.ifBlank { "Others" }.let { if (it.startsWith("Trading,")) "Settlement" else it }
        val cats = all.groupingBy(::cat).eachCount().entries.sortedByDescending { it.value }.map { it.key }
        val keys = cats.mapIndexed { i, k -> mapOf("label" to k, "color" to CATEGORY_COLOURS[i.coerceAtMost(CATEGORY_COLOURS.size - 1)]) }
        val dates = all.map { it.date }.distinct().sorted()
        val days = dates.map { d -> mapOf("date" to iso(d), "values" to cats.map { k -> all.count { it.date == d && cat(it) == k } }) }
        val depts = all.groupingBy { it.department.ifBlank { "Other" } }.eachCount().entries.sortedByDescending { it.value }
        val donut = depts.take(5).map { it.key to it.value } + listOfNotNull(depts.drop(5).sumOf { it.value }.takeIf { it > 0 }?.let { "Other departments" to it })
        val busiest = dates.maxByOrNull { d -> all.count { it.date == d } }!!
        val notable = all.filter { cat(it) != "Listing" }.sortedByDescending { it.date }.take(10)
        return Card("NSE circulars · ${day(dates.first())} – ${day(dates.last())}", "blue")
            .headline("${all.size} circulars in ${plural(dates.size, "session")}", cats.take(3).joinToString(" · ") { k -> "${all.count { cat(it) == k }} ${k.lowercase()}" } +
                " · busiest ${day(busiest)} (${all.count { it.date == busiest }})")
            .viz("stackcal", calHeight(dates), mapOf("days" to days, "keys" to keys, "noun" to "circulars"),
                "Each box is a weekday: the figure is NSE's circulars that day, the strip their number against the busiest day, split by NSE's category. Dashed = none issued.")
            .viz("donut", 210, mapOf("centre" to all.size.toString(), "centreLabel" to "circulars", "nameLabel" to "Dept", "valueLabel" to "Count",
                "items" to donut.mapIndexed { i, (k, n) -> mapOf("label" to k.replace("Surveillance & Investigation", "Surveillance").replace("NSE Clearing - ", "Clearing · "), "value" to n,
                    "color" to listOf("blue", "red", "violet", "saffron", "green", "muted")[i.coerceAtMost(5)]) }),
                "Circulars by the NSE department that issued them, last ${plural(dates.size, "session")}.")
            .table("Latest beyond listings", listOf("Date", "Dept", "Subject"), notable.map { x ->
                Card.TableRow(listOf(day(x.date), x.dept, cut(x.subject, 56)), action = x.link.takeIf { it.startsWith("https://") }.orEmpty())
            })
            .pills("/regmap", "/sebilanes", "/penalties", "/bandchanges")
            .sources(NSE)
            .json("NSE issued ${all.size} circulars from ${day(dates.first())} to ${day(dates.last())}: " + cats.joinToString(", ") { k -> "${all.count { cat(it) == k }} ${k.lowercase()}" } +
                ". Top departments: " + depts.take(3).joinToString(", ") { "${it.key} ${it.value}" } + ". Source: NSE.")
    }
}

/** /regmap — NSE's surveillance circulars as a measure × day map. */
private object RegMap : Feature {
    override val id = "regmap"
    override val usage = "/regmap"
    override val help = "NSE's surveillance circulars as a map of measure by day: ASM, ESM, GSM, pledge, trade-for-trade"
    override val group = Group.MARKET
    override val method = "NSE's circulars of the last 14 days from its Surveillance & Investigation department, sorted on the phone into the measure each subject names " +
        "(short-term ASM, ASM, ASM under IBC, ESM, GSM, high-encumbrance, trade-for-trade, price bands, other)."
    override val visuals = listOf(
        Visual("flagmatrix", "Surveillance circulars: measure by day", Family.SURVEILLANCE, "See which surveillance measures NSE updated on which days",
            "Which list changed recently and is worth re-checking", keywords = listOf("surveillance circulars", "asm", "esm", "gsm")),
        Visual("block:table", "Latest surveillance circulars", Family.SURVEILLANCE, "Read the newest surveillance circulars with links", "Which circular to open for the stock list"),
    )
    private val MEASURES = listOf(
        "ST-ASM" to Regex("(?i)short[- ]term additional surveillance|st-asm"), "IBC-ASM" to Regex("(?i)additional surveillance measure under ibc"),
        "ASM" to Regex("(?i)additional surveillance"), "ESM" to Regex("(?i)enhanced surveillance"), "GSM" to Regex("(?i)graded surveillance"),
        "Pledge" to Regex("(?i)encumbrance"), "T2T" to Regex("(?i)trade for trade"), "Bands" to Regex("(?i)price band"),
    )

    private fun measure(sub: String) = MEASURES.firstOrNull { it.second.containsMatchIn(sub) }?.first ?: "Other"

    override suspend fun run(arg: String, f: Fetch): String {
        val all = SurveillanceFeeds.circulars(f, 14)
        if (all.isEmpty()) return Card.error("Couldn't read NSE's circulars list just now. Try again in a minute.", "/regmap")
        val surv = all.filter { it.dept.equals("SURV", true) || it.department.contains("Surveillance", true) }
        if (surv.isEmpty()) return Card.error("NSE issued no surveillance circulars in the last two weeks.", "/circmix")
        val dates = all.map { it.date }.distinct().sorted()
        val names = (MEASURES.map { it.first } + "Other").filter { m -> surv.any { measure(it.subject) == m } }
        val rows = names.map { m ->
            mapOf("label" to m, "cells" to dates.map { d ->
                val xs = surv.filter { it.date == d && measure(it.subject) == m }
                if (xs.isEmpty()) null else mapOf("t" to xs.size.toString(), "tone" to if (m in setOf("GSM", "IBC-ASM", "Pledge")) "red" else if (m == "Other") "muted" else "saffron",
                    "tip" to xs.joinToString("<br>") { cut(it.subject, 60) })
            })
        }
        val counts = names.map { m -> m to surv.count { measure(it.subject) == m } }
        val daily = counts.filter { (m, n) -> n >= dates.size * 0.8 }.map { it.first }
        val rare = counts.filter { (m, n) -> n <= 2 }.map { it.first }
        return Card("Surveillance circulars · ${day(dates.first())} – ${day(dates.last())}", "saffron")
            .headline("${surv.size} surveillance circulars", "${plural(names.size, "measure")} updated over ${plural(dates.size, "session")}" +
                (if (rare.isNotEmpty()) " · rare this window: ${rare.joinToString(", ")}" else ""))
            .viz("flagmatrix", (70 + names.size * 26).coerceIn(180, 320), mapOf("dates" to true, "cols" to dates.map(::iso), "rows" to rows, "rowLabel" to "Measure", "colLabel" to "Session"),
                "Rows are the measure a circular names, columns NSE's sessions; the number is how many circulars that day. Tap a cell for the subjects.")
            .table("Latest", listOf("Date", "Measure", "Subject"), surv.sortedByDescending { it.date }.take(10).map { x ->
                Card.TableRow(listOf(day(x.date), measure(x.subject), cut(x.subject, 54)), action = x.link.takeIf { it.startsWith("https://") }.orEmpty())
            })
            .pills("/asmmap", "/gsmlist", "/survmix", "/circmix", "/bandchanges")
            .sources(NSE)
            .json("NSE's surveillance department issued ${surv.size} circulars from ${day(dates.first())} to ${day(dates.last())}: " + counts.joinToString(", ") { "${it.first} ${it.second}" } +
                (if (daily.isNotEmpty()) ". Updated almost every session: ${daily.joinToString(", ")}" else "") + ". Source: NSE.")
    }
}

/** /sebilanes — SEBI's consultation papers, circulars and orders as lanes in time. */
private object SebiLanes : Feature {
    override val id = "sebilanes"
    override val usage = "/sebilanes"
    override val help = "SEBI's consultation papers, circulars and orders as lanes in time: proposed, ruled, enforced"
    override val group = Group.MARKET
    override val method = "SEBI's own listing pages on sebi.gov.in — consultation papers, circulars and enforcement orders, the 25 newest of each — read by this phone. " +
        "Each lane shows only that list's 25 newest items, so a busy lane covers fewer days."
    override val visuals = listOf(
        Visual("timeline", "SEBI publications as lanes", Family.SURVEILLANCE, "See the pace of SEBI's proposals, new rules and orders side by side",
            "Whether the regulator is busy proposing, ruling or enforcing right now", keywords = listOf("sebi", "circulars", "consultation paper", "orders")),
        Visual("block:table", "Newest from each SEBI lane", Family.SURVEILLANCE, "Read the newest proposal, circular and order with links", "Which SEBI document to open"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val items = SurveillanceFeeds.sebi(f)
        if (items.isEmpty()) return Card.error("Couldn't read SEBI's listing pages just now.", "/sebi")
        val lanes = SurveillanceFeeds.SEBI_LANES.map { it.first }.filter { l -> items.any { it.lane == l } }
        val from = f.today.minusDays(120)
        val pts = items.filter { it.date >= from }
        fun recent(l: String) = items.count { it.lane == l && it.date >= f.today.minusDays(30) }
        fun span(l: String) = items.filter { it.lane == l }.map { it.date }.let { ds -> ds.minOrNull() to ds.maxOrNull() }
        val newest = lanes.flatMap { l -> items.filter { it.lane == l }.sortedByDescending { it.date }.take(3) }
        return Card("SEBI · proposals, rules, orders", "violet")
            .headline("${recent("Circulars")} circulars and ${recent("Consultation")} consultation papers in 30 days",
                lanes.joinToString(" · ") { l -> span(l).let { (a, b) -> "$l: ${items.count { it.lane == l }} since ${a?.let(::day) ?: "—"}" } })
            .viz("timeline", 200, mapOf("lanes" to lanes, "yLabel" to "SEBI list", "xLabel" to "Date published",
                "points" to pts.map { mapOf("t" to iso(it.date), "label" to cut(it.title, 60), "lane" to it.lane) }),
                "One dot per document on the day SEBI published it, last 120 days; each lane holds that list's 25 newest items. Tap a dot for its title.")
            .table("Newest in each lane", listOf("List", "Date", "Title"), newest.map { x ->
                Card.TableRow(listOf(x.lane, day(x.date), cut(x.title, 58)), action = x.link.takeIf { it.startsWith("https://") }.orEmpty())
            })
            .pills("/sebi", "/circmix", "/penalties", "/regmap")
            .sources("SEBI")
            .json("SEBI's lists: " + lanes.joinToString("; ") { l -> "${recent(l)} ${l.lowercase()} in the last 30 days, newest ${span(l).second?.let(::day) ?: "—"}" } +
                ". Newest circular: " + (items.filter { it.lane == "Circulars" }.maxByOrNull { it.date }?.title?.trimEnd('.') ?: "none") + ". Source: sebi.gov.in.")
    }
}

/** /penalties — regulatory actions, disputes and insolvency filings companies made to NSE in the last two weeks. */
private object Penalties : Feature {
    override val id = "penalties"
    override val usage = "/penalties [symbol]"
    override val help = "Regulatory actions, disputes and insolvency filings companies made to NSE in the last two weeks"
    override val group = Group.MARKET
    override val method = "NSE corporate announcements for the last 14 days (optionally one company), sorted on the phone by the shared act classifier into regulatory " +
        "action (orders, penalties, notices), legal dispute and default/insolvency, read from each filing's subject and summary line."
    override val visuals = listOf(
        Visual("stackcal", "Regulatory filings by day", Family.EVENTS, "See how many regulatory, legal and insolvency filings landed each day",
            "Whether a day brought an unusual cluster of actions", keywords = listOf("penalty", "regulatory action", "litigation", "insolvency")),
        Visual("netbars", "Companies with most regulatory filings", Family.EVENTS, "See which companies filed the most regulatory, legal or insolvency disclosures",
            "Which company's filings to read first", keywords = listOf("penalty", "order passed", "dispute")),
        Visual("block:table", "Latest regulatory filings", Family.EVENTS, "Read the newest action, dispute and insolvency filings with links", "Which filing to open"),
    )
    private val ACTS = listOf(EventActs.Act.REGULATORY, EventActs.Act.LITIGATION, EventActs.Act.INSOLVENCY)
    private val COLOURS = mapOf(EventActs.Act.REGULATORY to "red", EventActs.Act.LITIGATION to "saffron", EventActs.Act.INSOLVENCY to "violet")

    override suspend fun run(arg: String, f: Fetch): String {
        val want = symbols(arg).firstOrNull()?.let { f.resolve(it) ?: it.uppercase() }
        val all = SurveillanceFeeds.filings(f, 14, want).filter { want == null || it.symbol == want }
        if (all.isEmpty()) return Card.error("Couldn't read NSE's corporate announcements for the last two weeks.", "/penalties")
        val hits = all.mapNotNull { x -> EventActs.classifyAll("${x.subject}. ${x.text}").firstOrNull { it in ACTS }?.let { x to it } }
        if (hits.isEmpty()) return Card.error("No regulatory action, dispute or insolvency filing" + (want?.let { " by $it" } ?: "") + " in NSE's announcements of the last two weeks.", "/radar")
        val dates = hits.map { it.first.at.toLocalDate() }.distinct().sorted()
        val days = dates.map { d -> mapOf("date" to iso(d), "values" to ACTS.map { a -> hits.count { it.first.at.toLocalDate() == d && it.second == a } }) }
        val byCo = hits.groupBy { it.first.symbol }.entries.sortedWith(compareByDescending<Map.Entry<String, List<Pair<SurveillanceFeeds.Filing, EventActs.Act>>>> { it.value.size }.thenBy { it.key })
        val counts = ACTS.map { a -> a to hits.count { it.second == a } }
        val scope = want ?: "all companies"
        val c = Card("Regulatory filings · $scope · 14 days", "red")
            .headline("${hits.size} regulatory, legal or insolvency filings", counts.joinToString(" · ") { "${it.second} ${it.first.label.lowercase()}" } + " · ${plural(byCo.size, "company", "companies")}", "warn")
            .viz("stackcal", calHeight(dates), mapOf("days" to days, "keys" to ACTS.map { mapOf("label" to it.label, "color" to COLOURS[it]) }, "noun" to "filings"),
                "Each box is a day of NSE announcements: the figure is the number of such filings, the strip splits regulatory action, legal dispute and insolvency. Dashed = none.")
        if (want == null) c.viz("netbars", (40 + byCo.take(8).size * 24).coerceIn(180, 260), mapOf("unit" to "", "color" to "blue", "horizontal" to true, "yLabel" to "Company", "xLabel" to "Filings",
            "items" to byCo.take(8).map { (s, xs) -> mapOf("label" to s, "value" to xs.size, "note" to xs.map { it.second.label }.distinct().joinToString(", ")) }),
            "Companies with the most regulatory, legal or insolvency filings in the window.")
        c.table("Latest", listOf("Date", "Stock", "Kind", "What"), hits.sortedByDescending { it.first.at }.take(10).map { (x, a) ->
            Card.TableRow(listOf(day(x.at.toLocalDate()), x.symbol, a.label, cut(x.text.substringAfter("about ", x.text).ifBlank { x.subject }, 48)),
                listOf("", "", if (a == EventActs.Act.LITIGATION) "warn" else "down", ""), action = x.link.takeIf { it.startsWith("https://") }.orEmpty())
        })
        val top = byCo.first()
        return c.pills(*listOfNotNull("/riskflags ${top.key}", "/why ${top.key}", "/sebilanes", "/radar", "/gsmlist").toTypedArray()).sources(NSE)
            .json("${scope.replaceFirstChar { it.uppercase() }}: ${hits.size} regulatory, legal or insolvency filings on NSE between ${day(dates.first())} and ${day(dates.last())} (" +
                counts.joinToString(", ") { "${it.second} ${it.first.label.lowercase()}" } + "). Most: " + byCo.take(3).joinToString(", ") { "${it.key} ${it.value.size}" } + ". Source: NSE.")
    }
}

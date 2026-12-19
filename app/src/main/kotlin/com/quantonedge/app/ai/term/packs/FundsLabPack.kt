package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.FundsData
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Quant
import com.quantonedge.app.ai.term.Visual
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** Mutual funds, ETFs and gold bonds beyond /fund: the whole AMFI universe by category and AMC, category rankings, rolling returns, drawdowns, ETF premiums and SGBs. */
object FundsLabPack : Pack {
    override val name = "Funds lab"
    override val features: List<Feature> = listOf(
        FundsLabAmfiCards.MfCat, FundsLabAmfiCards.AmcMap, FundsLabAmfiCards.MfRank, FundsLabAmfiCards.MfRisk,
        FundsLabNavCards.MfRoll, FundsLabNavCards.MfDd, FundsLabNavCards.MfVs, FundsLabNavCards.MfSipx,
        FundsLabEtfCards.EtfMap, FundsLabEtfCards.EtfPremium, FundsLabEtfCards.EtfTrack, FundsLabEtfCards.SgbMap,
    )
}

/** Wording and lookups the AMFI-based cards share. */
internal object FundsLabText {
    val TYPES = listOf("Equity", "Debt", "Hybrid", "Index funds", "ETFs", "Fund of funds", "Solution", "Close-ended", "Other")
    val COLORS = mapOf("Equity" to "blue", "Debt" to "green", "Hybrid" to "violet", "Index funds" to "saffron", "ETFs" to "pink", "Fund of funds" to "muted")
    const val PAST = "Past NAV changes only: they leave out exit loads and tax and say nothing about what a fund will do next."

    /** "etf" → "ETFs", "index" → "Index funds", "fof" → "Fund of funds"; null for anything else. */
    fun type(q: String): String? {
        val t = q.trim().lowercase().removeSuffix("s").ifEmpty { return null }
        if (t == "fof") return "Fund of funds"
        return TYPES.firstOrNull { it.lowercase().startsWith(t) || it.lowercase().removeSuffix("s") == t }
    }

    /** One plan per scheme: the direct growth plan where there is one. */
    fun plans(rows: List<FundsLabAmfi.Row>) = rows.filter { it.growth }.sortedByDescending { it.direct }.distinctBy { it.amc + "|" + it.name }

    fun schemes(rows: List<FundsLabAmfi.Row>) = rows.map { it.amc + "|" + it.name }.distinct().size

    /** Names short enough for a treemap tile: "Large & mid cap" → "L&M cap", "Domestic FoF" → "FoF India". */
    fun tile(category: String) = when (category) {
        "Large & mid cap" -> "L&M cap"; "Domestic FoF" -> "FoF India"; "Overseas FoF" -> "FoF abroad"; "Sectoral/thematic" -> "Sector/theme"
        else -> category.replace(" duration", "").replace("Balanced advantage", "Bal. adv.")
    }

    fun pct(v: Double?, digits: Int = 1) = v?.let { N.pct(it, digits) } ?: "n/a"
    fun day(d: LocalDate) = FundsData.day(d)
}

/** The AMFI-file cards: /mfcat, /amcmap, /mfrank, /mfrisk. */
object FundsLabAmfiCards {
    /** /mfcat [type] — every live scheme in AMFI's NAV file by type and SEBI category, with how each category did over a year. */
    object MfCat : Feature {
        override val id = "mfcat"
        override val usage = "/mfcat [equity|debt|hybrid|etf|index]"
        override val help = "Every live mutual fund scheme by type and SEBI category, with each category's median 1-year return"
        override val group = Group.FUNDS
        override val method = "AMFI's daily NAV file (every scheme with its AMC, category heading, plan and NAV) read on the phone; a scheme counts as live when its last NAV is within 30 days of the file's date. " +
            "Category medians use one plan per scheme (the direct growth plan, or the only plan) and AMFI's NAV history report for the same date a year earlier. Both of AMFI's category naming schemes are merged into one label."
        override val visuals = listOf(
            Visual("donut", "Live schemes by fund type", Family.FUNDS, "See how India's mutual fund schemes split into equity, debt, hybrid, index funds, ETFs and the rest",
                "Which type of fund to look into, and how crowded it is", "", listOf("mutual fund types", "schemes", "amfi", "sebi category")),
            Visual("treemap", "Categories sized by schemes, coloured by 1-year return", Family.FUNDS, "Compare how big each category is with how its typical fund did over the last year",
                "Which categories had a strong or weak year", "", listOf("category returns", "median return", "fund categories")),
            Visual("block:table", "Largest categories with AMCs and median return", Family.FUNDS, "Read the biggest categories with how many AMCs run one and the median 1-year return",
                "Which category to rank next with /mfrank"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val type = arg.trim().takeIf { it.isNotEmpty() }?.let { FundsLabText.type(it) ?: return Card.error("No fund type called \"${arg.trim()}\". Try /mfcat equity, /mfcat debt, /mfcat hybrid, /mfcat etf or /mfcat index.") }
            val book = FundsLabAmfi.book(f) ?: return Card.error("Couldn't read AMFI's daily NAV file just now. Check that web access is on and try again in a minute.")
            return build(book, FundsLabAmfi.snapshot(f, book.asOf.minusYears(1)), type)
        }

        internal fun build(book: FundsLabAmfi.Book, snap: FundsLabAmfi.Snap?, type: String?): String {
            val rows = book.live.filter { type == null || it.type == type }
            if (rows.isEmpty()) return Card.error("AMFI's file has no live ${type ?: ""} schemes.")
            class Cat(val type: String, val name: String, val schemes: Int, val amcs: Int, val median: Double?, val rated: Int, val top: List<Pair<String, Int>>)
            val cats = rows.groupBy { it.type to it.category }.map { (k, r) ->
                val ret = FundsLabText.plans(r).mapNotNull { FundsLabAmfi.change(it, snap) }
                val byAmc = r.groupBy { it.amc }.map { (a, x) -> FundsLabAmfi.amcShort(a) to FundsLabText.schemes(x) }.sortedByDescending { it.second }
                Cat(k.first, k.second, FundsLabText.schemes(r), byAmc.size, FundsLabAmfi.median(ret), ret.size, byAmc)
            }.sortedByDescending { it.schemes }
            val total = FundsLabText.schemes(rows); val amcs = rows.map { it.amc }.distinct().size
            val types = cats.map { it.type }.distinct().sortedBy { FundsLabText.TYPES.indexOf(it) }
            val slices = if (type == null) types.filter { it in FundsLabText.COLORS }.map { t -> Triple(t, cats.filter { it.type == t }.sumOf { it.schemes }, FundsLabText.COLORS[t]) } +
                    listOfNotNull(cats.filter { it.type !in FundsLabText.COLORS }.sumOf { it.schemes }.takeIf { it > 0 }?.let { Triple("Other types", it, "dim") })
                else cats.take(7).mapIndexed { i, c -> Triple(c.name, c.schemes, listOf("blue", "saffron", "violet", "green", "pink", "blue", "saffron")[i]) } +
                    listOfNotNull(cats.drop(7).sumOf { it.schemes }.takeIf { it > 0 }?.let { Triple("Other categories", it, "muted") })
            val tiles = cats.filter { it.median != null }.take(10)
            val big = cats.first(); val rankable = cats.firstOrNull { it.type == "Equity" && it.median != null } ?: cats.firstOrNull { it.median != null }
            val card = Card("Mutual fund schemes · AMFI · ${type ?: "all types"} · NAVs of ${FundsLabText.day(book.asOf)}", "blue")
                .headline("${N.num(total.toDouble(), 0)} live schemes", "from $amcs AMCs in ${cats.size} categories · largest: ${big.name} (${big.schemes})")
                .viz("donut", (40 + slices.size * 24).coerceIn(180, 300), mapOf("centre" to N.num(total.toDouble(), 0), "centreLabel" to "schemes", "nameLabel" to if (type == null) "Type" else "Category", "valueLabel" to "Schemes",
                    "items" to slices.map { mapOf("label" to it.first, "value" to it.second, "color" to it.third) }),
                    if (type == null) "Live schemes by fund type: a scheme counts once whatever its plans; retirement/children's solution funds, close-ended and unclassified schemes share the last slice. Tap a slice." else "Live $type schemes by SEBI category (the 7 largest). Tap a slice.")
            if (tiles.isNotEmpty()) card.viz("treemap", 280, mapOf("items" to tiles.map { mapOf("label" to FundsLabText.tile(it.name), "value" to it.schemes, "change" to Math.round(it.median!! * 10) / 10.0) }),
                "The ${tiles.size} largest categories with a year of NAVs. Tile size = number of schemes (square-root scaled); colour = median 1-year return of its direct growth plans, ${FundsLabText.day(snap!!.date)} to ${FundsLabText.day(book.asOf)}. Tap a tile.")
            card.table("Largest categories", listOf("Category", "Schemes", "AMCs", "Median 1Y"), cats.take(12).map { c ->
                Card.TableRow(listOf(c.name, c.schemes.toString(), c.amcs.toString(), FundsLabText.pct(c.median)), listOf("", "", "", c.median?.let { N.tone(it) } ?: ""),
                    if (c.median != null) "/mfrank ${c.name.lowercase()}" else "") })
                .note((if (snap == null) "AMFI's NAV history for a year ago could not be read, so category returns are left out. " else "Median 1-year return uses ${tiles.sumOf { it.rated }} direct growth plans that have a NAV on both dates. ") +
                    "Counts are schemes, not plans: a scheme's direct, regular and income plans count once. ${FundsLabText.PAST}")
                .sources(FundsLabAmfi.SOURCE)
                .pills(*listOfNotNull(rankable?.let { "/mfrank ${it.name.lowercase()}" }, "/amcmap" + (type?.let { " ${it.lowercase()}" } ?: ""), if (type == null) "/mfcat equity" else "/mfcat", "/etfmap").toTypedArray())
                .put("schemes", total).put("amcs", amcs).put("as_of", book.asOf.toString())
            return card.json("AMFI's NAV file of ${FundsLabText.day(book.asOf)} lists $total live ${type?.lowercase()?.plus(" ") ?: ""}schemes from $amcs AMCs in ${cats.size} categories; the largest is ${big.name} with ${big.schemes} schemes" +
                (big.median?.let { " (median 1-year return ${N.pct(it)})" } ?: "") + ". Source: AMFI India.")
        }
    }

    /** /amcmap [type] — fund houses by number of live schemes, and how often their equity funds beat their category median. */
    object AmcMap : Feature {
        override val id = "amcmap"
        override val usage = "/amcmap [equity|debt|etf|index]"
        override val help = "Fund houses (AMCs) by number of live schemes, and how often their equity funds beat the category median"
        override val group = Group.FUNDS
        override val method = "AMFI's daily NAV file grouped by AMC heading; a scheme counts once whatever its plans and only when its last NAV is within 30 days of the file's date. " +
            "\"Above median\" compares each equity scheme's direct growth plan over one year (AMFI NAV history a year earlier) with the median of its own SEBI category, so AMCs are not judged on their category mix."
        override val visuals = listOf(
            Visual("rankbars", "Fund houses ranked by live schemes", Family.FUNDS, "See which AMCs run the most schemes, overall or of one type",
                "Which fund houses dominate a type of fund", "", listOf("amc", "fund house", "asset management company", "mutual fund companies")),
            Visual("scatter", "AMC equity funds above their category median", Family.FUNDS, "Compare fund houses on how many of their equity funds beat their own category over a year",
                "Which AMCs' equity funds did better than their peers", "", listOf("amc performance", "fund house returns", "beat category")),
            Visual("block:table", "AMCs with schemes, equity count and hit rate", Family.FUNDS, "Read each large AMC's scheme count, equity schemes and share above the category median",
                "Which fund house to look at closer"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val type = arg.trim().takeIf { it.isNotEmpty() }?.let { FundsLabText.type(it) ?: return Card.error("No fund type called \"${arg.trim()}\". Try /amcmap, /amcmap equity, /amcmap debt or /amcmap etf.") }
            val book = FundsLabAmfi.book(f) ?: return Card.error("Couldn't read AMFI's daily NAV file just now. Check that web access is on and try again in a minute.")
            return build(book, FundsLabAmfi.snapshot(f, book.asOf.minusYears(1)), type)
        }

        internal fun build(book: FundsLabAmfi.Book, snap: FundsLabAmfi.Snap?, type: String?): String {
            val rows = book.live.filter { type == null || it.type == type }
            if (rows.isEmpty()) return Card.error("AMFI's file has no live ${type ?: ""} schemes.")
            val eq = FundsLabText.plans(book.live.filter { it.type == "Equity" }).mapNotNull { r -> FundsLabAmfi.change(r, snap)?.let { r to it } }
            val catMed = eq.groupBy { it.first.category }.mapValues { e -> FundsLabAmfi.median(e.value.map { it.second })!! }
            class Amc(val name: String, val schemes: Int, val byType: List<Pair<String, Int>>, val equity: Int, val rated: Int, val above: Int) { val hit get() = if (rated > 0) above * 100.0 / rated else null }
            val amcs = rows.groupBy { it.amc }.map { (a, r) ->
                val mine = eq.filter { it.first.amc == a }
                Amc(FundsLabAmfi.amcShort(a), FundsLabText.schemes(r), r.groupBy { it.type }.map { it.key to FundsLabText.schemes(it.value) }.sortedByDescending { it.second },
                    FundsLabText.schemes(book.live.filter { it.amc == a && it.type == "Equity" }), mine.size, mine.count { it.second > catMed[it.first.category]!! })
            }.sortedWith(compareByDescending<Amc> { it.schemes }.thenBy { it.name })
            val total = FundsLabText.schemes(rows); val top = amcs.take(14); val top5 = amcs.take(5).sumOf { it.schemes } * 100.0 / total
            val dots = amcs.filter { it.rated >= 5 }
            val card = Card("Fund houses · AMFI · ${type ?: "all schemes"} · ${FundsLabText.day(book.asOf)}", "blue")
                .headline("${amcs.size} AMCs · ${N.num(total.toDouble(), 0)} live schemes", "most: ${amcs.first().name} (${amcs.first().schemes}) · the top 5 run ${N.num(top5, 0)}% of all schemes")
                .viz("rankbars", 40 + top.size * 21, mapOf("unit" to "", "digits" to 0, "yLabel" to "Fund house", "xLabel" to "Live schemes",
                    "items" to top.mapIndexed { i, a -> mapOf("rank" to i + 1, "label" to a.name, "value" to a.schemes, "note" to a.byType.take(4).joinToString(" · ") { "${it.first} ${it.second}" }) }),
                    "The ${top.size} fund houses with the most live ${type?.lowercase()?.plus(" ") ?: ""}schemes (a scheme counts once whatever its plans). Tap a bar for the split by type.")
            if (dots.size >= 3) card.viz("scatter", 260, mapOf("xLabel" to "Equity schemes rated", "yLabel" to "Above category median (%)", "xShort" to "Rated", "yShort" to "Above median", "xUnit" to "", "yUnit" to "%",
                "refs" to listOf(mapOf("axis" to "y", "value" to 50, "label" to "Half")),
                "points" to dots.map { a -> mapOf("label" to a.name, "x" to a.rated, "y" to Math.round(a.hit!! * 10) / 10.0, "size" to a.schemes, "color" to if (a.hit!! >= 50) "green" else "red",
                    "note" to "${a.above} of ${a.rated} equity schemes beat their category median over 1 year") }),
                "Each bubble (sized by all its live schemes) is a fund house with at least 5 equity schemes that have a year of NAVs: across = how many, up = share whose 1-year return beat the median of their own category.")
            card.table("Fund houses", listOf("AMC", "Schemes", "Equity", "Above median"), top.take(12).map { a ->
                Card.TableRow(listOf(a.name, a.schemes.toString(), a.equity.toString(), a.hit?.let { "${a.above}/${a.rated}" } ?: "–"), listOf("", "", "", a.hit?.let { if (it >= 50) "up" else "down" } ?: "")) })
                .note((if (snap == null) "AMFI's NAV history for a year ago could not be read, so the category comparison is left out. " else "\"Above median\" is over ${FundsLabText.day(snap.date)} to ${FundsLabText.day(book.asOf)}, direct growth plans, each against its own category's median. ") +
                    "One year is a short window; scheme counts say nothing about money managed. ${FundsLabText.PAST}")
                .sources(FundsLabAmfi.SOURCE)
                .pills("/mfcat" + (type?.let { " ${it.lowercase()}" } ?: ""), "/mfrank flexi cap", "/mfrank small cap", "/etfmap")
                .put("amcs", amcs.size).put("schemes", total)
            val best = dots.maxByOrNull { it.hit!! }
            return card.json("${amcs.size} fund houses run $total live ${type?.lowercase()?.plus(" ") ?: ""}schemes in AMFI's file of ${FundsLabText.day(book.asOf)}; ${amcs.first().name} runs the most (${amcs.first().schemes}) and the top five run ${N.num(top5, 0)}%" +
                (best?.let { ". Among houses with at least 5 rated equity schemes, ${it.name} had the highest share above the category median over a year (${it.above} of ${it.rated})" } ?: "") + ". Source: AMFI India.")
        }
    }

    /** /mfrank CATEGORY [3y] — every direct plan of one category ranked by its return over one (or three) years. */
    object MfRank : Feature {
        override val id = "mfrank"
        override val usage = "/mfrank flexi cap [3y]"
        override val help = "All direct plans of one fund category ranked by 1-year (or 3-year) return, from AMFI's own NAVs"
        override val group = Group.FUNDS
        override val method = "AMFI's daily NAV file for today's NAVs and AMFI's NAV history report for the same date one and three years earlier (or the nearest earlier business day). " +
            "One plan per scheme: the direct growth plan (or the only plan). 1-year figures are total changes; 3-year figures are compound yearly rates. Every live scheme of the category with a NAV on both dates is ranked."
        override val visuals = listOf(
            Visual("rankbars", "Category ladder by period return", Family.FUNDS, "Rank every direct plan of a category (flexi cap, small cap, ELSS…) by return and see the median",
                "Which funds led and lagged their category", "flexi cap", listOf("best funds", "fund ranking", "top mutual funds", "category ranking")),
            Visual("scatter", "1-year against 3-year return", Family.FUNDS, "See which funds did well both lately and over three years, against the category medians",
                "Whether a fund's lead is recent or lasting", "flexi cap", listOf("consistency", "1 year vs 3 year", "fund returns")),
            Visual("block:table", "Top of the category", Family.FUNDS, "Read the leaders of a category with 1-year and 3-year returns", "Which fund to open with /mfroll", "flexi cap"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val three = Regex("""(?i)\b3\s*y(ears?|rs?)?\b""").containsMatchIn(arg)
            val q = arg.replace(Regex("""(?i)\b[13]\s*y(ears?|rs?)?\b"""), " ").trim()
            if (q.isEmpty()) return Card.error("Which category? Try /mfrank flexi cap, /mfrank small cap, /mfrank elss or /mfrank liquid.", "/mfcat")
            val book = FundsLabAmfi.book(f) ?: return Card.error("Couldn't read AMFI's daily NAV file just now. Check that web access is on and try again in a minute.")
            val cat = FundsLabAmfi.category(book, q) ?: return Card.error("No AMFI category matches \"$q\". Try flexi cap, large cap, mid cap, small cap, elss, liquid or gold etfs — /mfcat lists them all.", "/mfcat")
            val (s1, s3) = coroutineScope { listOf(async { FundsLabAmfi.snapshot(f, book.asOf.minusYears(1)) }, async { FundsLabAmfi.snapshot(f, book.asOf.minusYears(3)) }).awaitAll() }
            return build(book, s1, s3, cat, three)
        }

        internal fun build(book: FundsLabAmfi.Book, s1: FundsLabAmfi.Snap?, s3: FundsLabAmfi.Snap?, cat: String, three: Boolean): String {
            class Fund(val r: FundsLabAmfi.Row, val y1: Double?, val y3: Double?) { val short = FundsLabAmfi.fundShort(r.name, cat) }
            val all = FundsLabText.plans(book.live.filter { it.category == cat }).map { Fund(it, FundsLabAmfi.change(it, s1), FundsLabAmfi.change(it, s3)) }
            fun key(x: Fund) = if (three) x.y3 else x.y1
            val ranked = all.filter { key(it) != null }.sortedByDescending { key(it) }
            val period = if (three) "3 years" else "1 year"; val snap = if (three) s3 else s1
            if (ranked.size < 3 || snap == null) return Card.error("Too few $cat plans have AMFI NAVs a $period apart to rank (${ranked.size} found). Try /mfrank $cat ${if (three) "1y" else "3y"} or another category.", "/mfcat")
            val med = FundsLabAmfi.median(ranked.map { key(it)!! })!!
            val show = if (ranked.size <= 12) ranked.indices.toList() else (0 until 7).toList() + (ranked.size - 5 until ranked.size).toList()
            val both = all.filter { it.y1 != null && it.y3 != null }
            val m1 = FundsLabAmfi.median(both.map { it.y1!! }); val m3 = FundsLabAmfi.median(both.map { it.y3!! })
            val first = ranked.first(); val last = ranked.last()
            val unit = if (three) "% a year" else "%"
            val card = Card("$cat · ${ranked.size} direct plans · $period to ${FundsLabText.day(book.asOf)}", "blue")
                .headline("${first.short} ${N.pct(key(first)!!)}${if (three) " a year" else ""}", "#1 of ${ranked.size} over $period · median ${N.pct(med)} · last ${last.short} ${N.pct(key(last)!!)}", N.tone(key(first)!!))
                .viz("rankbars", 44 + (show.size + if (show.size < ranked.size) 1 else 0) * 21, mapOf("unit" to "%", "digits" to 1, "yLabel" to "Rank · fund", "xLabel" to if (three) "Return, % a year" else "1-year return (%)",
                    "ref" to mapOf("value" to Math.round(med * 10) / 10.0, "label" to "Median ${N.pct(med)}"),
                    "items" to show.map { i -> val x = ranked[i]; mapOf("rank" to i + 1, "label" to x.short, "value" to Math.round(key(x)!! * 10) / 10.0, "hl" to (i == 0),
                        "note" to "${x.r.name} · NAV ₹${N.num(x.r.nav)} · 1Y ${FundsLabText.pct(x.y1)} · 3Y ${FundsLabText.pct(x.y3)} a year") }),
                    (if (show.size < ranked.size) "The top 7 and bottom 5 of ${ranked.size} plans" else "All ${ranked.size} plans") + " by return over $period ($unit), ${FundsLabText.day(snap.date)} to ${FundsLabText.day(book.asOf)}; the dashed line is the category median. Tap a bar.")
            if (both.size >= 3) card.viz("scatter", 270, mapOf("xLabel" to "3-year return, % a year", "yLabel" to "1-year return (%)", "xShort" to "3Y", "yShort" to "1Y", "xUnit" to "%", "yUnit" to "%", "xZero" to false,
                "refs" to listOf(mapOf("axis" to "x", "value" to Math.round(m3!! * 10) / 10.0, "label" to "3Y median"), mapOf("axis" to "y", "value" to Math.round(m1!! * 10) / 10.0, "label" to "1Y median")),
                "points" to both.map { x -> mapOf("label" to x.short, "x" to Math.round(x.y3!! * 10) / 10.0, "y" to Math.round(x.y1!! * 10) / 10.0,
                    "color" to if (x.y1 >= m1 && x.y3 >= m3) "green" else if (x.y1 < m1 && x.y3 < m3) "red" else "blue", "note" to x.r.name) }),
                "Each dot is a plan with NAVs three years apart: across = 3-year return a year, up = 1-year return; dashed lines are the category medians. Green = above both, red = below both.")
            card.table("Top of $cat", listOf("#", "Fund", "1Y", "3Y a yr"), ranked.take(10).mapIndexed { i, x ->
                Card.TableRow(listOf("${i + 1}", x.short, FundsLabText.pct(x.y1), FundsLabText.pct(x.y3)), listOf("", "", x.y1?.let { N.tone(it) } ?: "", x.y3?.let { N.tone(it) } ?: ""), "/mfroll ${x.r.name.lowercase()}") })
                .note("Ranks ${ranked.size} of ${all.size} live $cat schemes (the rest have no NAV ${if (three) "three years" else "a year"} ago). Direct plans carry lower costs than regular plans, so a regular plan's return is lower. ${FundsLabText.PAST}")
                .sources(FundsLabAmfi.SOURCE)
                .pills("/mfrisk ${cat.lowercase()}", "/mfroll ${first.r.name.lowercase()}", "/mfvs ${first.r.name.lowercase()} vs ${ranked[1].r.name.lowercase()}", "/mfrank ${cat.lowercase()} ${if (three) "1y" else "3y"}", "/mfcat ${first.r.type.lowercase()}")
                .put("category", cat).put("ranked", ranked.size).put("median", Math.round(med * 100) / 100.0)
            return card.json("Over $period to ${FundsLabText.day(book.asOf)}, ${first.r.name} led ${ranked.size} $cat direct plans at ${N.pct(key(first)!!, 2)}${if (three) " a year" else ""}; " +
                "the median was ${N.pct(med, 2)} and ${last.r.name} was last at ${N.pct(key(last)!!, 2)}. Past returns only. Source: AMFI India.")
        }
    }

    /** /mfrisk CATEGORY — the category's 3-year leaders by return against volatility and their worst fall, from daily NAVs. */
    object MfRisk : Feature {
        override val id = "mfrisk"
        override val usage = "/mfrisk flexi cap"
        override val help = "A category's six best 3-year funds by return against volatility and their deepest fall, from daily NAVs"
        override val group = Group.FUNDS
        const val CAP = 6
        override val method = "AMFI's NAV file and its history report three years back pick the $CAP direct plans of the category with the highest 3-year return (only these are fetched, to keep downloads small). " +
            "Each plan's daily NAVs for the last three years come from mfapi.in (a mirror of AMFI's NAVs): return is compound a year, volatility is the standard deviation of daily NAV changes × √252, worst fall is the deepest drop from a running high."
        override val visuals = listOf(
            Visual("scatter", "Return against volatility for category leaders", Family.FUNDS, "See which of a category's best 3-year funds got there with smaller or bigger swings",
                "Which leader took less risk for its return", "flexi cap", listOf("risk return", "volatility", "fund risk", "sharpe")),
            Visual("rankbars", "Deepest fall of each leader", Family.FUNDS, "Compare how far each leading fund fell from a high in the last three years",
                "How much of a fall a person would have had to sit through", "flexi cap", listOf("drawdown", "worst fall", "fund risk")),
            Visual("block:table", "Return, volatility and worst fall", Family.FUNDS, "Read each leader's 3-year return, volatility, worst fall and return per unit of volatility",
                "Which fund to compare closer with /mfvs", "flexi cap"),
        )

        override suspend fun run(arg: String, f: Fetch): String {
            val q = arg.trim().ifEmpty { return Card.error("Which category? Try /mfrisk flexi cap, /mfrisk small cap or /mfrisk elss.", "/mfcat") }
            val book = FundsLabAmfi.book(f) ?: return Card.error("Couldn't read AMFI's daily NAV file just now. Check that web access is on and try again in a minute.")
            val cat = FundsLabAmfi.category(book, q) ?: return Card.error("No AMFI category matches \"$q\". Try flexi cap, large cap, mid cap, small cap or elss — /mfcat lists them all.", "/mfcat")
            val s3 = FundsLabAmfi.snapshot(f, book.asOf.minusYears(3)) ?: return Card.error("Couldn't read AMFI's NAV history for three years ago just now. Try again in a minute.")
            val picks = FundsLabText.plans(book.live.filter { it.category == cat }).mapNotNull { r -> FundsLabAmfi.change(r, s3)?.let { r to it } }.sortedByDescending { it.second }.take(CAP)
            if (picks.size < 3) return Card.error("Fewer than three $cat plans have NAVs three years apart, too few to compare.", "/mfrank ${cat.lowercase()}")
            val from = f.today.minusYears(3).minusDays(15)
            val navs = coroutineScope { picks.map { (r, _) -> async { FundsData.parse(runCatching { f.get(FundsData.navUrl(r.code, from, f.today)) }.getOrDefault("")) } }.awaitAll() }
            return build(cat, picks.map { it.first }.zip(navs), book.live.count { it.category == cat && it.growth })
        }

        internal fun build(cat: String, funds: List<Pair<FundsLabAmfi.Row, FundsData.Scheme?>>, plans: Int): String {
            class Risk(val r: FundsLabAmfi.Row, val cagr: Double, val vol: Double, val dd: Double, val peak: LocalDate, val low: LocalDate, val from: LocalDate, val to: LocalDate) {
                val short = FundsLabAmfi.fundShort(r.name, cat); val ratio = if (vol > 0) cagr / vol else 0.0
            }
            val rs = funds.mapNotNull { (r, s) ->
                s ?: return@mapNotNull null
                val i0 = FundsLabMath.from(s.dates, s.lastDate.minusYears(3)); if (s.dates.size - i0 < 200) return@mapNotNull null
                val d = s.dates.subList(i0, s.dates.size); val v = s.navs.subList(i0, s.navs.size)
                val dd = Quant.drawdown(v); val lowI = dd.indices.minBy { dd[it] }; val peakI = (0..lowI).maxBy { v[it] }
                Risk(r, Quant.cagr(v.first(), v.last(), ChronoUnit.DAYS.between(d.first(), d.last()) / 365.25), Quant.volatility(v.zipWithNext { a, b -> b / a - 1 }), dd[lowI], d[peakI], d[lowI], d.first(), d.last())
            }
            if (rs.size < 3) return Card.error("Couldn't read three years of daily NAVs for enough $cat leaders from mfapi.in just now. Try again in a minute.")
            val mv = FundsLabAmfi.median(rs.map { it.vol })!!; val mc = FundsLabAmfi.median(rs.map { it.cagr })!!
            val best = rs.maxBy { it.ratio }; val calm = rs.minBy { it.vol }; val shallow = rs.maxBy { it.dd }
            val end = rs.maxOf { it.to }
            return Card("$cat · ${rs.size} leaders by 3-year return · daily NAVs to ${FundsLabText.day(end)}", "violet")
                .headline("${best.short}: ${N.pct(best.cagr)} a year at ${N.num(best.vol, 1)}% volatility", "most return per unit of volatility of the ${rs.size} · calmest ${calm.short} (${N.num(calm.vol, 1)}%) · shallowest fall ${shallow.short} (${N.pct(shallow.dd)})")
                .viz("scatter", 260, mapOf("xLabel" to "Volatility, % a year", "yLabel" to "Return, % a year", "xShort" to "Volatility", "yShort" to "Return", "xUnit" to "%", "yUnit" to "%", "xZero" to false,
                    "refs" to listOf(mapOf("axis" to "x", "value" to Math.round(mv * 10) / 10.0, "label" to "Median"), mapOf("axis" to "y", "value" to Math.round(mc * 10) / 10.0)),
                    "points" to rs.map { x -> mapOf("label" to x.short, "x" to Math.round(x.vol * 10) / 10.0, "y" to Math.round(x.cagr * 10) / 10.0, "color" to if (x === best) "green" else "blue",
                        "note" to "${x.r.name} · worst fall ${N.pct(x.dd)}") }),
                    "Each dot is one of the ${rs.size} plans with the highest 3-year return: across = volatility of daily NAV changes (yearly), up = compound return a year. Left and high is more return for less swing.")
                .viz("rankbars", 40 + rs.size * 24, mapOf("unit" to "%", "digits" to 1, "yLabel" to "Fund", "xLabel" to "Deepest fall from a high (%)",
                    "items" to rs.sortedByDescending { it.dd }.map { x -> mapOf("label" to x.short, "value" to Math.round(x.dd * 10) / 10.0, "hl" to (x === shallow),
                        "note" to "High ${FundsLabText.day(x.peak)} → low ${FundsLabText.day(x.low)}") }),
                    "The deepest drop of each plan's NAV from a running high in the last three years, shallowest first. Tap a bar for the dates.")
                .table("Leaders of $cat", listOf("Fund", "3Y a yr", "Vol", "Worst", "Ret/vol"), rs.sortedByDescending { it.ratio }.map { x ->
                    Card.TableRow(listOf(x.short, N.pct(x.cagr), N.num(x.vol, 1) + "%", N.pct(x.dd), N.num(x.ratio, 2)), listOf(N.tone(x.cagr), "", "down", "", ""), "/mfdd ${x.r.name.lowercase()}") })
                .note("Only the ${rs.size} plans with the highest 3-year return in AMFI's file are fetched (of $plans growth plans in the category), so this compares leaders with each other, not with the whole category. " +
                    "Volatility and falls come from daily NAVs over ${FundsLabText.day(rs.minOf { it.from })} to ${FundsLabText.day(end)}. ${FundsLabText.PAST}")
                .sources(FundsLabAmfi.SOURCE, FundsData.SOURCE)
                .pills("/mfrank ${cat.lowercase()} 3y", "/mfvs ${best.r.name.lowercase()} vs ${calm.takeIf { it !== best }?.r?.name?.lowercase() ?: rs.first { it !== best }.r.name.lowercase()}", "/mfdd ${best.r.name.lowercase()}", "/mfroll ${best.r.name.lowercase()}")
                .put("category", cat).put("funds", rs.size)
                .json("Of the ${rs.size} $cat direct plans with the highest 3-year return, ${best.r.name} had the most return per unit of volatility (${N.pct(best.cagr, 2)} a year at ${N.num(best.vol, 1)}% volatility); " +
                    "${calm.r.name} was the calmest (${N.num(calm.vol, 1)}%) and ${shallow.r.name} fell least (${N.pct(shallow.dd)}). Past returns only. Sources: AMFI India, mfapi.in.")
        }
    }
}

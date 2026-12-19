package com.quantonedge.app.ai.term

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * The visual artifact catalog. It is not a hand-written list: every entry is a [Visual] that a command declares
 * next to the code that draws it ([Feature.visuals], plus [CoreVisuals] for the built-in Kite / web / calculator
 * commands). An entry exists only if its command really draws that visual from real data — [VisualCheck] is the
 * single definition of "really draws", used by the unit tests and by the on-phone audit.
 */
object ArtifactCatalog {

    enum class Family(val label: String, val short: String, val whenSummary: String) {
        COMPARISON("Head-to-Head & Peer Comparison", "Compare", "2+ stocks, peer relative value, spreads, pairs"),
        VALUATION("Valuation & Intrinsic Value", "Valuation", "DCF, P/E bands, earnings yield, fair value ranges"),
        TECHNICAL("Technical & Price Action", "Technical", "Trend, entries, support/resistance, breakouts, patterns"),
        QUANT_RISK("Quant Risk & Volatility", "Risk", "VaR tails, drawdowns, vol cones, Monte Carlo, sizing"),
        FLOWS("Institutional Flows & Deals", "Flows", "FII/DII, participant OI, bulk/block deals, who is trading"),
        DERIVATIVES("Derivatives, Options & Payoffs", "Derivatives", "Option chain, OI walls, IV, expiry moves, payoffs"),
        PORTFOLIO("Portfolio, Allocation & Stress", "Portfolio", "Holdings X-ray, contribution, concentration, stress"),
        SCREENER("Screeners, Factors & Ranking", "Screeners", "Ranked stock lists, factor quadrants, momentum"),
        MACRO("Macro & Economy", "Macro", "Growth, inflation, rates, India vs the world"),
        DECISION("Decision Verdicts & Plans", "Decisions", "Verdict cards, scorecards, plan summaries"),
        EVENTS("Corporate Events & Company Acts", "Events", "Acquisitions, mergers, stake sales, fund raises, exits, orders"),
        NEWS("News Flow & Sentiment", "News", "What the news is about, who is in it, tone by act"),
        ACTIONS("Corporate Actions & Dividends", "Actions", "Dividends, bonuses, splits, buybacks, ex-dates"),
        EARNINGS("Earnings & Results", "Earnings", "Quarterly trends, margins, results calendar, bridges"),
        OWNERSHIP("Ownership, Insiders & Pledges", "Ownership", "Promoter/FII/DII/public shifts, insider trades"),
        PRIMARY("IPOs & Primary Market", "IPOs", "Pipeline, subscription by category, listing performance"),
        FUNDS("Mutual Funds, ETFs & Gold Bonds", "Funds", "Fund ranking, rolling returns, ETF premiums, SGBs"),
        BREADTH("Market Breadth & Internals", "Breadth", "Advance/decline, new highs/lows, participation"),
        INDICES("Indices & Constituents", "Indices", "Index P/E-P/B-yield, constituents, index ladders"),
        SECTORS("Sector & Industry Rotation", "Sectors", "Rotation graph, sector heat, rank changes"),
        MICRO("Liquidity, Delivery & Microstructure", "Liquidity", "Delivery %, turnover, trade size, circuits"),
        SURVEILLANCE("Surveillance, Risk Flags & Regulation", "Flags", "ASM/GSM, bans, short selling, SEBI and exchange actions"),
        CROSS_ASSET("Cross-Asset, FX & Commodities", "Cross-asset", "Gold, crude, currencies, global indices, correlations"),
        CALENDAR("Calendars & Seasonality", "Seasonality", "Month/day effects, streaks, event calendars"),
        COMPANY("Company Profile & Story", "Company", "What a company is and does, its timeline and peers"),
        WEALTH("Wealth, Tax & Goals", "Wealth", "SIP paths, goals, FIRE, tax, cash parking"),
        ;
        companion object {
            fun find(q: String): Family? = entries.firstOrNull { f -> q.equals(f.short, true) || q.equals(f.name, true) || f.label.lowercase().contains(q.lowercase()) }
        }
    }

    data class Spec(
        val num: Int,
        val id: String,
        val name: String,
        val family: Family,
        val renderer: String,
        val whenToUse: String,
        val decision: String,
        val command: String,
        val keywords: List<String>,
    ) {
        /** Drawn by D3 (true) or by a native Android block (false). */
        val d3 get() = !renderer.startsWith(BLOCK)
        /** The command's name without the slash. */
        val cmd get() = command.removePrefix("/").substringBefore(' ')
        /** What the visual is about, read from its example argument: one stock, two, an index, the whole market, or something typed (a fund, an amount). */
        val scope: Scope get() {
            val a = command.substringAfter(' ', "").trim()
            return when {
                a.isEmpty() -> Scope.MARKET
                a.startsWith("NIFTY", true) || a.startsWith("^") || a.equals("BANKNIFTY", true) || a.equals("SENSEX", true) -> Scope.INDEX
                PAIR.matches(a) -> Scope.PAIR
                SYMBOL.matches(a.substringBefore(' ')) -> Scope.STOCK
                else -> Scope.OTHER
            }
        }
    }

    enum class Scope { MARKET, STOCK, PAIR, INDEX, OTHER }
    private val SYMBOL = Regex("""[A-Z][A-Z0-9&-]{1,14}""")
    private val PAIR = Regex("""[A-Z][A-Z0-9&-]{1,14} [A-Z][A-Z0-9&-]{1,14}""")

    /**
     * Charts worth opening next for what is on screen: for a stock ([subject] = its symbol) the stock-level visuals,
     * otherwise the market-wide ones. One per family, skipping commands already run in this chat ([seen]); [turn]
     * rotates which families come first, so successive pages surface different desks instead of the same two.
     */
    fun explore(scope: Scope, subject: String, seen: Set<String>, turn: Int, limit: Int = 2, allow: (Spec) -> Boolean = { true }): List<String> {
        val families = ALL.filter { it.d3 && it.scope == scope && it.cmd !in seen && allow(it) }.distinctBy { it.cmd }.groupBy { it.family }.values.toList()
        if (families.isEmpty()) return emptyList()
        val at = turn.coerceAtLeast(0)
        return families.indices.map { families[(it + at) % families.size] }.take(limit).map { specs ->
            val spec = specs[at % specs.size]
            val rest = spec.command.substringAfter(' ', "").trim().substringAfter(' ', "")
            if (scope == Scope.STOCK && subject.isNotBlank()) "/${spec.cmd} $subject $rest".trim() else spec.command
        }
    }

    /** Prefix for native blocks in [Visual.renderer]: "block:table", "block:verdict"… Everything else is a D3 type. */
    const val BLOCK = "block:"
    val NATIVE_BLOCKS = setOf("table", "verdict", "kpis", "movers", "rows", "stats", "gauge", "bars", "breadth", "tape")

    /** Every declared visual, numbered in a stable order (families in enum order, then command name). */
    val ALL: List<Spec> by lazy {
        val declared = Terminal.FEATURES.flatMap { f -> f.visuals.map { f.id to it } } + CoreVisuals.ALL
        val seen = HashMap<String, Int>()
        declared.sortedWith(compareBy({ it.second.family.ordinal }, { it.first }, { it.second.renderer }))
            .mapIndexed { i, (cmd, v) ->
                val base = "${cmd}_${v.renderer.removePrefix(BLOCK)}"
                val n = seen.merge(base, 1, Int::plus)!!
                Spec(i + 1, if (n == 1) base else "$base$n", v.name, v.family, v.renderer, v.whenToUse, v.decision, "/$cmd ${v.arg}".trim(), v.keywords)
            }
    }

    fun recommend(query: String, limit: Int = 8): List<Spec> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return ALL.groupBy { it.family }.values.mapNotNull { fam -> fam.firstOrNull { it.d3 } ?: fam.firstOrNull() }.take(limit)
        Family.find(q)?.let { fam -> return ALL.filter { it.family == fam }.sortedByDescending { it.d3 }.take(limit) }

        val tokens = Regex("""[a-z0-9]+""").findAll(q).map { it.value }.filter { it.length >= 2 }.toList()
        return ALL.map { spec ->
            var score = 0
            if (spec.id.contains(q) || spec.name.lowercase().contains(q)) score += 20
            if (spec.renderer.removePrefix(BLOCK).equals(q, true)) score += 18
            for (kw in spec.keywords) {
                if (q.contains(kw.lowercase())) score += 10
                else if (tokens.any { t -> kw.lowercase().contains(t) || t.contains(kw.lowercase()) }) score += 5
            }
            for (t in tokens) {
                if (spec.name.lowercase().contains(t)) score += 4
                if (spec.whenToUse.lowercase().contains(t)) score += 3
                if (spec.decision.lowercase().contains(t)) score += 2
                if (spec.family.label.lowercase().contains(t)) score += 2
            }
            if (score > 0 && spec.d3) score += 1          // a chart before a table when otherwise equal
            spec to score
        }.filter { it.second > 0 }
            .sortedWith(compareByDescending<Pair<Spec, Int>> { it.second }.thenBy { it.first.num })
            .take(limit)
            .map { it.first }
    }

    /** Recommends the top 1–2 visual artifact specs for a given intent phrase (used by Planner & Decision Cards). */
    fun pickForIntent(intent: String): List<Spec> = recommend(intent, 2)
}

/** The one definition of "this card really draws that visual with data in it". Used by tests and the on-phone audit. */
object VisualCheck {
    /** null when [cardJson] contains [renderer] with data; otherwise the reason it does not. */
    fun missing(cardJson: String, renderer: String): String? {
        val o = runCatching { JsonParser.parseString(cardJson).asJsonObject }.getOrNull() ?: return "not a card"
        o.get("error")?.takeIf { !it.isJsonNull }?.let { return "error: ${it.asString.take(120)}" }
        val blocks = o.getAsJsonObject("card")?.getAsJsonArray("blocks")?.map { it.asJsonObject } ?: return "no card"
        if (renderer.startsWith(ArtifactCatalog.BLOCK)) {
            val type = renderer.removePrefix(ArtifactCatalog.BLOCK)
            val b = blocks.filter { it.str("type") == type }.ifEmpty { return "no $type block (card has ${kinds(blocks)})" }
            return if (b.any { nativeHasData(type, it) }) null else "$type block is empty"
        }
        val v = blocks.filter { it.str("type") == "viz" && it.str("viz") == renderer }.ifEmpty { return "no $renderer chart (card has ${kinds(blocks)})" }
        return if (v.any { it.get("data")?.let(::hasData) == true }) null else "$renderer chart has no data"
    }

    private fun kinds(blocks: List<JsonObject>) = blocks.map { if (it.str("type") == "viz") it.str("viz") else ArtifactCatalog.BLOCK + it.str("type") }.distinct().joinToString(",")
    private fun JsonObject.str(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
    private fun JsonObject.arr(k: String): JsonArray? = get(k)?.takeIf { it.isJsonArray }?.asJsonArray

    private fun nativeHasData(type: String, b: JsonObject): Boolean = when (type) {
        "table", "rows", "movers", "bars" -> (b.arr("rows")?.size() ?: 0) > 0
        "kpis", "stats", "tape" -> (b.arr("items")?.size() ?: 0) > 0
        "verdict" -> b.str("summary").isNotBlank() || (b.arr("items")?.size() ?: 0) > 0
        "gauge" -> b.get("value")?.isJsonPrimitive == true
        "breadth" -> listOf("up", "down", "flat").sumOf { b.get(it)?.takeIf { e -> e.isJsonPrimitive }?.asInt ?: 0 } > 0
        else -> false
    }

    /** A chart's data counts as data when it holds a non-empty array (points, rows, nodes…) or, for single-figure charts, a real number. */
    fun hasData(e: JsonElement): Boolean = when {
        e.isJsonArray -> e.asJsonArray.size() > 0
        e.isJsonObject -> e.asJsonObject.entrySet().any { hasData(it.value) }
        e.isJsonPrimitive && e.asJsonPrimitive.isNumber -> e.asDouble.let { it.isFinite() && it != 0.0 }
        else -> false
    }
}

/** /artifacts [topic or family] — browse every real visual the app can draw and launch any of them in one tap. */
object ArtifactCatalogFeature : Feature {
    override val id = "artifacts"
    override val usage = "/artifacts compare"
    override val help = "Browse every real-data visual the app can draw, by topic, and when to use each"
    override val group = Group.TOOLS
    override val needsWeb = false
    override val triggers = listOf(
        Regex("""(?i)^(?:show |list )?(?:all )?(?:\d+ )?(?:visual )?artifacts?(?: catalog| list| guide)?$"""),
        Regex("""(?i)^which (?:visual|chart|artifact|d3) (?:should i use|for) .+$"""),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.trim()
        val all = ArtifactCatalog.ALL
        val total = all.size
        val d3 = all.count { it.d3 }
        val chartTypes = all.filter { it.d3 }.map { it.renderer }.distinct().size
        val commands = all.map { it.command.substringBefore(' ') }.distinct().size
        if (q.isBlank()) {
            val fams = ArtifactCatalog.Family.entries.map { fam -> fam to all.filter { it.family == fam } }.filter { it.second.isNotEmpty() }
            val most = fams.maxOfOrNull { it.second.size } ?: 1
            val famCounts = fams.map { (fam, specs) ->
                mapOf("label" to fam.short, "value" to specs.size, "max" to most, "status" to "up", "text" to "${specs.size}", "note" to fam.whenSummary)
            }
            val guideRows = fams.map { (fam, specs) ->
                Card.TableRow(
                    cells = listOf(fam.short, fam.whenSummary, "${specs.count { it.d3 }} charts · ${specs.count { !it.d3 }} tables"),
                    tones = listOf("", "", "blue"),
                    action = "/artifacts ${fam.short.lowercase()}",
                )
            }
            return Card("Visual catalog", "blue")
                .headline("$total visuals from real data", "$d3 D3 charts ($chartTypes chart types) · ${total - d3} native tables & verdicts · $commands commands · ${fams.size} topics", "up")
                .viz("bullet", (fams.size * 22 + 20).coerceIn(120, 620), mapOf("max" to most, "items" to famCounts), "How many visuals each topic has. Every one is drawn by a command from live or downloaded data.")
                .table("Topics (tap to browse)", listOf("Topic", "Use it for", "Visuals"), guideRows)
                .sources("On-device catalog")
                .pills(*fams.sortedByDescending { it.second.size }.take(6).map { "/artifacts ${it.first.short.lowercase()}" }.toTypedArray())
                .json("$total real-data visuals: $d3 D3 charts across $chartTypes chart types and ${total - d3} native tables and verdicts, in ${fams.size} topics, drawn by $commands commands.")
        }

        // "/artifacts flows 2": a topic can hold more visuals than one card should list, so it pages
        val page = PAGE.find(q)?.groupValues?.get(1)?.toIntOrNull()?.coerceAtLeast(1) ?: 1
        val topic = PAGE.replace(q, "").trim().ifEmpty { q }
        val fam = ArtifactCatalog.Family.find(topic)
        val found = ArtifactCatalog.recommend(topic, if (fam != null) total else 3 * PER_PAGE)
        if (found.isEmpty()) return Card.error("No visual matched \"$topic\". Try a topic: " + ArtifactCatalog.Family.entries.take(12).joinToString(", ") { it.short.lowercase() } + "…")
        val pages = (found.size + PER_PAGE - 1) / PER_PAGE
        val at = page.coerceAtMost(pages)
        val matches = found.drop((at - 1) * PER_PAGE).take(PER_PAGE)
        val rows = matches.map { sp ->
            Card.TableRow(
                cells = listOf(sp.name, sp.whenToUse),
                tones = listOf(if (sp.d3) "blue" else "", ""),
                action = sp.command,
            )
        }
        val top = matches.first()
        val where = if (pages > 1) " · page $at of $pages" else ""
        val next = listOfNotNull("/artifacts $topic ${at + 1}".takeIf { at < pages }, "/artifacts $topic ${at - 1}".takeIf { at > 1 })
        val card = Card("Visuals · ${topic.take(28)}", "blue")
        if (fam != null) card.headline("${fam.short} · ${found.size} visuals", "${found.count { it.d3 }} D3 charts · ${found.count { !it.d3 }} tables & verdicts · ${fam.whenSummary}", "up")
        else card.headline(top.name, "${top.renderer.removePrefix(ArtifactCatalog.BLOCK)} · ${top.decision}", "up")
        return card
            .table("${matches.size} of ${found.size}$where (tap to draw it live)", listOf("Visual", "Use it when"), rows)
            .sources("On-device catalog")
            .pills(*(next + matches.map { it.command }.distinct().take(4) + listOf("/artifacts")).distinct().toTypedArray())
            .json("Best visual for \"$topic\": ${top.name} (${top.renderer.removePrefix(ArtifactCatalog.BLOCK)}) — ${top.whenToUse}. Command: ${top.command}.")
    }

    private const val PER_PAGE = 12
    private val PAGE = Regex("""\s+(\d{1,2})$""")
}

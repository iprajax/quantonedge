package com.quantonedge.app.ai

import com.google.gson.JsonParser

/**
 * Navigation-first contextual pills curated from what is on screen right now — the active resolved
 * entities (from [StockOntology]), the last tool result, and the user's holdings & goal.
 * Zero dead-end pills (e.g., unlisted IPO companies like Atomberg get news, GMP, web valuation, and
 * listed peer comparisons instead of broken NSE chart/filing commands). Pure & unit-tested.
 */
object ContextPills {
    data class Ctx(
        val kiteConnected: Boolean,
        val symbols: List<String>,
        val lastTool: String?,
        val lastJson: String?,
        val lastQuestion: String?,
        val webOn: Boolean = false,
        /** The user's own goal, from memory — pills connect results back to it. */
        val goal: String? = null,
        /** Entities actively discussed in the current turn (query + reply + tool output). */
        val entities: List<StockOntology.Entity> = emptyList(),
        /** Assistant's latest rendered text, used to surface mentioned entities for 1-tap drilldown. */
        val lastAnswer: String? = null,
    )

    fun build(c: Ctx): List<String> {
        val o = c.lastJson?.let { runCatching { JsonParser.parseString(it).asJsonObject }.getOrNull() }
        val err = o?.get("error")?.asString
        val top = c.symbols.firstOrNull()
        val lastCmd = c.lastQuestion?.trim()?.lowercase().orEmpty()
        val out = mutableListOf<String>()

        // Collect focused entities from explicit context + last question + last answer + tool summary
        val summary = o?.get("summary")?.takeIf { !it.isJsonNull }?.asString.orEmpty()
        val detected = buildList {
            addAll(c.entities)
            if (c.entities.isEmpty() && (!c.lastAnswer.isNullOrBlank() || c.lastTool == "web_search" || c.lastTool == "term_news" || c.lastTool == null)) {
                c.lastQuestion?.let { q -> StockOntology.findInText(q).forEach { add(it.entity) } }
                c.lastAnswer?.let { a -> StockOntology.findInText(a).forEach { add(it.entity) } }
                if (summary.isNotBlank()) StockOntology.findInText(summary).forEach { add(it.entity) }
            }
        }.distinctBy { it.id }

        if (err != null) {
            if (!c.kiteConnected && c.lastTool?.startsWith("kite") == true) {
                out += "Connect Kite to chat about your real portfolio"
                return out
            }
            // If an entity caused an error (e.g. unlisted stock or missing NSE feed), offer working entity pivots first!
            val primary = detected.firstOrNull()
            if (primary != null) {
                out += entityPills(primary, c.webOn, lastCmd)
            }
            out += "Try again"
            return out.distinct().take(6)
        }

        // Terminal cards provide their own pills; enrich with entity drilldowns when sparse or generic
        if (c.lastTool?.startsWith("term_") == true) {
            o?.getAsJsonArray("pills")?.mapNotNull { runCatching { it.asString }.getOrNull() }
                ?.filter { it.isNotBlank() && it.trim().lowercase() != lastCmd }?.let { out += it }
            if (out.size < 4) {
                detected.take(2).forEach { e -> out += entityPills(e, c.webOn, lastCmd).take(2) }
            }
            return out.filter { it.trim().lowercase() != lastCmd }.distinct().take(6)
        }

        when (c.lastTool) {
            "kite_account" -> when {
                o?.has("holdings") == true -> {
                    val rows = o.getAsJsonArray("holdings").map { it.asJsonObject }
                    fun isUnlisted(sym: String): Boolean = sym.equals("NSE", true) ||
                        StockOntology.resolve(sym)?.type in setOf(StockOntology.EntityType.IPO, StockOntology.EntityType.COMPANY)
                    val listedRows = rows.filterNot { isUnlisted(it["symbol"].asString) }
                    val topRow = (listedRows.maxByOrNull { it["pnl_percent"].asDouble } ?: rows.maxByOrNull { it["pnl_percent"].asDouble })
                    topRow?.let {
                        val s = it["symbol"].asString
                        if (isUnlisted(s)) out += "/news $s IPO" else out += "/chart $s 1y"
                    }
                    if (c.webOn) {
                        val evRow = listedRows.firstOrNull() ?: rows.firstOrNull()
                        evRow?.let {
                            val s = it["symbol"].asString
                            if (isUnlisted(s)) out += "/gmp $s" else out += "/events $s"
                        }
                    }
                    rows.firstOrNull { isUnlisted(it["symbol"].asString) }?.let {
                        if (c.webOn) out += "/news ${it["symbol"].asString} IPO"
                    }
                    rows.minByOrNull { it["pnl_percent"].asDouble }?.takeIf { rows.size > 1 }?.let { out += "Why is @${it["symbol"].asString} lagging?" }
                    top?.let { if (!isUnlisted(it)) out += "What if @$it moves +20%?" }
                    if ((o.get("largest_weight_percent")?.asDouble ?: 0.0) >= 40) out += "How risky is having one big holding?"
                    out += "/fd 3"; out += "/tax"
                }
                o?.has("positions") == true -> { out += "/holdings"; out += "/margins" }
                o?.has("net") == true -> { out += "/positions"; out += "/orders" }
                else -> out += "/holdings"
            }
            "kite_chart", "web_quote" -> {
                val sym = o?.get("symbol")?.asString ?: top
                val per = o?.get("period")?.asString ?: "6m"
                listOf("1m", "6m", "1y", "5y").filter { it != per }.take(if (c.webOn) 2 else 3).forEach { out += "/chart $sym $it" }
                sym?.let { if (it in c.symbols) out += "What if @$it moves +20%?" }
                if (c.webOn && sym != null && !sym.startsWith("^")) { out += "/events $sym"; out += "/news $sym" }
            }
            "web_events" -> o?.get("company")?.asString?.let { out += "/price $it"; out += "/results $it"; out += "/news $it" }
            "web_calendar" -> {
                val rows = o?.getAsJsonArray("events")?.map { it.asJsonObject }.orEmpty()
                val one = o?.get("title")?.asString?.takeIf { it != "Market calendar" }
                if (one != null) { out += "/price $one"; out += "/news $one"; out += "/calendar" }
                else {
                    rows.filter { it["mine"]?.asBoolean == true }.map { it["symbol"].asString }.distinct().take(2).forEach { out += "/events $it" }
                    if (o?.get("from")?.asString == o?.get("to")?.asString) out += "/calendar week" else out += "/results tomorrow"
                    out += "/ipo"
                    if (rows.size >= 20) out += "/calendar today" else out += "/calendar month"
                }
            }
            "web_ipo" -> {
                o?.getAsJsonArray("ipos")?.map { it.asJsonObject }?.filter { it["stage"]?.asString != "Listed" }?.take(3)
                    ?.forEach { out += "/gmp ${it["name"].asString.removeSuffix(" Limited").split(' ').take(2).joinToString(" ")}" }
                out += "/calendar"
            }
            "web_gmp" -> {
                val name = o?.get("name")?.asString
                if (name != null) {
                    val short = name.removeSuffix(" Limited").split(' ').take(2).joinToString(" ")
                    out += "/news $short"
                    StockOntology.resolve(name)?.let { e ->
                        val peers = StockOntology.peersOf(e, 3)
                        if (peers.size >= 2) out += "/compare ${peers.take(3).joinToString(" ")}"
                    }
                    out += "/ipo"; out += "/gmp"
                } else { out += "/ipo"; out += "/calendar" }
            }
            "web_search" -> {
                // Entity-first pills (e.g. Atomberg -> news, GMP, peer compare, sector!) instead of unrelated holdings
                detected.firstOrNull()?.let { e -> out += entityPills(e, true, lastCmd) }
                detected.drop(1).take(2).forEach { e ->
                    out += if (e.symbol != null) "/news ${e.symbol}" else "/news ${e.shortName}"
                }
                if (out.isEmpty()) {
                    val q = o?.get("query")?.takeIf { !it.isJsonNull }?.asString?.trim().orEmpty()
                    val cand = StockOntology.extractCandidateCompany(q.ifBlank { c.lastQuestion.orEmpty() })
                    if (cand != null) {
                        out += "/news $cand"
                        out += "/gmp $cand"
                    } else if (c.kiteConnected && top != null) {
                        out += "/news $top"
                    }
                    out += "/news"
                }
            }
            "grow_for_years", "goal_plan" -> if (c.kiteConnected) out += "Do this with my real portfolio"
            "compare_with_fd" -> out += "/tax"
            "in_hand_after_tax" -> out += "/goal 1 crore"
            null -> {
                // Pure model reply or plan wrap-up: surface pills for the exact entities discussed!
                detected.firstOrNull()?.let { e -> out += entityPills(e, c.webOn, lastCmd) }
                detected.drop(1).take(2).forEach { e ->
                    out += if (e.symbol != null) "/chart ${e.symbol} 1y" else "/news ${e.shortName}"
                }
            }
        }

        if (c.goal != null && c.lastTool in setOf("grow_for_years", "project_move", "compare_with_fd", "kite_account", "get_current_stock") && Money.parse(c.goal.substringBefore(" by ").trim()) != null)
            out.add(minOf(1, out.size), "/goal ${c.goal.substringBefore(" by ").trim()}")
        // Only add "/holdings" as fallback when no entity-specific pills filled the strip (keeps unrelated holdings off Atomberg/news turns!)
        if (c.kiteConnected && out.size < 4 && detected.isEmpty() && out.none { it.startsWith("/holdings") } && c.lastTool != "kite_account") out += "/holdings"
        if (!c.kiteConnected && out.size < 3 && detected.isEmpty()) out += "Connect Kite to chat about your real portfolio"
        return out.filter { it.isNotBlank() && it.trim().lowercase() != lastCmd }.distinct().take(6)
    }

    /** Type-aware navigation pills for a single resolved entity (guaranteed to work when tapped). */
    fun entityPills(e: StockOntology.Entity, webOn: Boolean, lastCmd: String = ""): List<String> {
        val raw = when (e.type) {
            StockOntology.EntityType.STOCK -> {
                val sym = e.symbol ?: e.id
                listOfNotNull(
                    "/chart $sym 1y",
                    "/health $sym",
                    if (webOn) "/news $sym" else null,
                    if (webOn) "/events $sym" else null,
                    if (webOn) "/peers $sym" else "/why $sym",
                )
            }
            StockOntology.EntityType.IPO, StockOntology.EntityType.COMPANY -> {
                val q = e.shortName
                val peers = StockOntology.peersOf(e, 3)
                listOfNotNull(
                    "/news $q",
                    "/gmp $q",
                    if (peers.size >= 2) "/compare ${peers.take(3).joinToString(" ")}" else null,
                    "/web $q India IPO valuation financials latest",
                    e.sector?.let { "/sector $it" },
                )
            }
            StockOntology.EntityType.SECTOR -> listOf(
                "/sector ${e.name}",
                "/peers ${e.name}",
                "/sectorboard",
                "/news ${e.name}",
            )
            StockOntology.EntityType.INDEX -> listOf(
                "/pulse",
                "/sectorboard 1d",
                "/mood",
                "/news",
            )
        }
        return raw.filter { it.trim().lowercase() != lastCmd }
    }

    data class H(val symbol: String, val current: Double, val pnlPercent: Double)

    /** "my biggest holding", "my worst stock"… → which holding the user means, or null. */
    fun pick(text: String, holdings: List<com.quantonedge.app.Stock.Holding>): Pair<String, com.quantonedge.app.Stock.Holding>? {
        if (holdings.isEmpty() || !Regex("""(?i)\b(holding|stock|share|position|performer)s?\b""").containsMatchIn(text)) return null
        return when {
            Regex("""(?i)\b(biggest|largest|top|main)\b""").containsMatchIn(text) -> "biggest" to holdings.maxBy { it.current }
            Regex("""(?i)\b(smallest)\b""").containsMatchIn(text) -> "smallest" to holdings.minBy { it.current }
            Regex("""(?i)\b(best|winner|most profitable)\b""").containsMatchIn(text) -> "best-performing" to holdings.maxBy { it.pnlPct }
            Regex("""(?i)\b(worst|loser|lagging|laggard)\b""").containsMatchIn(text) -> "worst-performing" to holdings.minBy { it.pnlPct }
            else -> null
        }
    }

    /** Opening pills built from the user's live holdings and persona — never a fixed list. */
    fun starters(holdings: List<H>, persona: Persona, kiteConnected: Boolean, webOn: Boolean = false): List<String> {
        if (!kiteConnected) return listOf("Connect Kite to chat about your real portfolio") +
            (if (webOn) listOf("/calendar", "/ipo", "/price NIFTY") else emptyList()) +
            listOf("/grow 1 lakh 12% 10y", "How long to turn ₹10 lakh into ₹1 crore?")
        if (holdings.isEmpty()) return listOf("/holdings", "/margins", "/positions")
        val total = holdings.sumOf { it.current }
        val big = holdings.maxBy { it.current }
        val best = holdings.maxBy { it.pnlPercent }
        val worst = holdings.minBy { it.pnlPercent }
        val out = mutableListOf<String>()
        when (persona) {
            Persona.PLANNER -> {
                out += "How long until my portfolio reaches ₹${com.quantonedge.app.Fmt.money(com.quantonedge.app.Dreams.niceCeil(total * 2), true)}?"
                out += "Did my portfolio beat an FD over 3 years?"
                out += "Tax if I sold everything today?"
            }
            Persona.ADVISOR -> {
                if (total > 0 && big.current / total >= 0.4) out += "How risky is ${(big.current / total * 100).toInt()}% in @${big.symbol}?"
                out += "/chart ${big.symbol} 1y"
                out += "What if @${big.symbol} falls 20%?"
            }
            Persona.ANALYST -> {
                out += "How is my portfolio doing?"
                out += "What if @${big.symbol} moves +15%?"
                out += "/chart ${best.symbol} 6m"
            }
        }
        if (webOn) { out += "/calendar"; out += "/events ${big.symbol}" }
        if (holdings.size > 1 && worst.symbol != best.symbol) out += if (webOn) "/news ${worst.symbol}" else "Why is @${worst.symbol} lagging?"
        out += "/holdings"
        return out.distinct().take(7)
    }

    /** Parses the model's "one suggestion per line" reply into clean, short pills. */
    fun parseModel(text: String, max: Int = 3): List<String> =
        text.lines().map { it.trim().replace(Regex("""^(?:[-*•]|\d+[.)])\s+"""), "").trim().trim('"') }
            .filter { it.length in 4..60 && !it.contains("suggest", true) && !it.contains(":") || it.startsWith("/") }
            .filter { it.length in 4..60 }
            .distinct().take(max)
}

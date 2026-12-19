package com.quantonedge.app.ai

import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * The harness's ontology-aware planner: turns broad questions (about listed stocks, multi-word companies,
 * IPOs/unlisted brands like Atomberg, sectors, indices, comparisons, or portfolios) into a clean multi-step
 * workflow adapted to each entity's [StockOntology.EntityType].
 * Pure and unit-tested.
 */
object Planner {
    /** [needs]: "market", "knowledge", "kite" or "web". [optional]: if true, an empty result is skipped quietly without warning clutter. */
    data class Step(val title: String, val command: String, val needs: String? = null, val optional: Boolean = false)
    data class Plan(val goal: String, val steps: List<Step>, val caution: String? = null)

    private const val NO_CALLS = "I can't tell you to buy or sell — here is what to weigh."

    private fun r(p: String) = Regex("""(?i)^\s*(please |can you |could you |hey |ok )?(?:$p)\s*[?.!]*\s*$""")
    private val DAY = r("""what should i (do|look at|focus on)( today| now| this week)?|plan my (day|week)|how (can|do) i make (money|profit|more money)( today| now)?|what to do (today|now)|give me (a |my |the )?(daily |morning )?(plan|brief|briefing)|daily plan""")
    private val PORTFOLIO = r("""(review|check|analy[sz]e|audit) my (portfolio|holdings|stocks)|how (is|are) my (portfolio|holdings|stocks)( doing)?|is my portfolio (ok|okay|safe|risky)|portfolio (review|check|health)""")
    private val MARKET = r("""why (is|did|has) the (market|nifty|sensex) (fall(en|ing)?|fell|drop(ped|ping)?|down|ris(e|en|ing)|rose|up|crash(ed|ing)?|rall(y|ied|ying))( today)?|why (is|are) (the )?(market|nifty|sensex|stocks) moving( today)?|what('s| is) happening (in|with) the (market|nifty|sensex|nse)( today)?|how (is|was|did) the (market|nifty|sensex)( doing| do)?( today)?|market (update|today)""")
    private val STRATEGY = r("""(which|what) strategy should i (use|follow|pick)|find (me )?a (good )?strategy|best strategy( for me)?|how (should|can|do) i (invest|grow my money|build wealth)|what('s| is) working in the market( now)?""")
    // Institutional Bloomberg Terminal Desk Workflows
    private val MACRO_DESK = r("""(?:morning |pre-?market |global |macro )?(?:desk (?:brief|note|check|update)|macro (?:check|brief|outlook|pulse|dashboard)|global cues|morning note)""")
    private val RISK_DESK = r("""(?:institutional |full )?(?:portfolio risk|risk check on my portfolio|portfolio risk (?:desk|audit|check)|institutional portfolio audit)""")
    private val TEARSHEET = Regex("""(?i)^\s*(?:DES|tearsheet|tear[- ]sheet|desk note(?: on| for)?|full (?:analysis|report|brief|research)(?: on| of| for)?|fundamental (?:deep dive|check|analysis)(?: on| of| for)?|equity research(?: on| for)?)\s+@?([A-Za-z][A-Za-z0-9&\-]*(?:\s+[A-Za-z0-9&\-]+){0,2})\s*[?.!]*\s*$""")
    private val DERIV_DESK = Regex("""(?i)^\s*(?:derivatives (?:check|setup|desk|picture)|f&o (?:setup|check|picture|desk)|options (?:setup|picture|desk|check))(?: (?:on|for|of))?(?:\s+@?([A-Za-z][A-Za-z0-9&\-]*(?:\s+[A-Za-z0-9&\-]+)?))?\s*[?.!]*\s*$""")
    private val TECH_DESK = Regex("""(?i)^\s*(?:technical (?:setup|desk|check|analysis)|technicals|chart setup)(?: (?:on|for|of))?\s+@?([A-Za-z][A-Za-z0-9&\-]*(?:\s+[A-Za-z0-9&\-]+){0,2})\s*[?.!]*\s*$""")
    private val ENTITY = Regex(
        """(?i)^\s*(?:should i (?:buy|sell|hold|exit|add(?: more)?|average|worry about|keep|invest in)(?: more)?|what(?:'s| is) (?:happening|going on|new) (?:with|in|about)|analy[sz]e|deep dive(?: into| on)?|research|tell me about|overview(?: of| on)?|how is|what about|outlook (?:for|on)|is)\s+@?(?<sym>[A-Za-z][A-Za-z0-9&\-]*(?:\s+[A-Za-z][A-Za-z0-9&\-]*){0,2})(?:\s+(?:shares?|stock|stocks|sector|company|now|today|a good (?:buy|stock|investment)|worth (?:it|buying)|doing|going to (?:rise|fall)|safe))*\s*[?.!]*\s*$"""
    )
    private val IPO = Regex("""(?i)^\s*(?:should i (?:apply|subscribe|bid)(?: (?:for|to|in))?(?: the)?\s+(.+?)\s+ipo|is (?:the )?(.+?)\s+ipo (?:good|worth it|worth applying)|(?:tell me about|analyze|analyse|review|check|what about|how is)\s+(?:the\s+)?(.+?)\s+ipo)\s*[?.!]*\s*$""")
    private val COMPARE = Regex("""(?i)^\s*(?:(?:please\s+|can you\s+)?(?:compare|contrast|which is better(?: between)?|difference between|head[- ]to[- ]head)\s+)?@?([A-Za-z][A-Za-z0-9&\-]*(?:\s+[A-Za-z0-9&\-]+)?)\s+(?:vs\.?|versus|and|or)\s+@?([A-Za-z][A-Za-z0-9&\-]*(?:\s+[A-Za-z0-9&\-]+)?)(?:\s+(?:stock|stocks|shares?|briefly|in detail|for\b.*|over\b.*|valuation\b.*|long[- ]?term\b.*|short[- ]?term\b.*|investment\b.*))?\s*[?.!]*\s*$""")
    private val NOT_A_SYMBOL = setOf("THE", "MARKET", "IT", "THIS", "THAT", "IPO", "MY", "IN", "A", "GOLD", "PORTFOLIO", "SAFE", "INDIA", "INDIAN", "NEWS", "STOCK", "STOCKS", "MUTUAL", "FUND", "FUNDS", "SIP", "FD", "TAX")

    fun plan(text: String, haveHoldings: Boolean = false): Plan? {
        val t = text.trim().replace(Regex("""\s+"""), " ")
        if (t.startsWith("/") || t.split(Regex("""\s+""")).size > 16) return null
        if (DAY.matches(t)) return Plan("Your plan for today", listOfNotNull(
            Step("Read the market and your holdings", "/brief", "market"),
            Step("Find out why the most unusual stock moved", "/why {top}", "market"),
            Step("See what's coming up this week", "/calendar", "web"),
            Step("See today's picks of the best-tested strategy", "/screen {best}", "market")))
        if (PORTFOLIO.matches(t)) return Plan("A review of your portfolio", listOf(
            Step("Read your holdings", "/holdings", "kite"),
            Step("Check each holding's trend", "/health", "market"),
            Step("See how concentrated you are", "/xray", "kite"),
            Step("Stress-test a market fall", "/stress", "kite"),
            Step("Check events for your stocks this week", "/calendar", "web")))
        if (MARKET.matches(t)) return marketPlan()
        if (MACRO_DESK.matches(t)) return macroDeskPlan()
        if (RISK_DESK.matches(t)) return riskDeskPlan()
        TEARSHEET.find(t)?.let { m ->
            val raw = m.groupValues[1].trim()
            val resolved = StockOntology.resolve(raw)
            return when {
                resolved?.type == StockOntology.EntityType.INDEX -> macroDeskPlan()
                resolved?.type == StockOntology.EntityType.IPO || resolved?.type == StockOntology.EntityType.COMPANY -> companyPlan(resolved, null)
                resolved?.type == StockOntology.EntityType.SECTOR -> Plan("Sector Desk: ${resolved.name}", listOf(
                    Step("Check ${resolved.name} sector performance", "/sector ${resolved.name}", "market", optional = true),
                    Step("Compare ${resolved.name} constituents & leaders", "/peers ${resolved.name}", "web", optional = true),
                    Step("Read latest ${resolved.name} sector news", "/news ${resolved.name}", "web"),
                ))
                else -> tearSheetPlan(resolved?.symbol ?: raw.substringBefore(' ').uppercase())
            }
        }
        DERIV_DESK.find(t)?.let { m ->
            val raw = m.groupValues[1].trim()
            val sym = if (raw.isBlank()) "NIFTY" else StockOntology.resolve(raw)?.let { e ->
                when (e.type) {
                    StockOntology.EntityType.INDEX -> if (e.id.contains("BANK")) "BANKNIFTY" else "NIFTY"
                    StockOntology.EntityType.STOCK -> e.symbol
                    else -> null
                }
            } ?: raw.uppercase()
            return derivativesDeskPlan(sym)
        }
        TECH_DESK.find(t)?.let { m ->
            val raw = m.groupValues[1].trim()
            val sym = StockOntology.resolve(raw)?.symbol ?: raw.substringBefore(' ').uppercase()
            return technicalDeskPlan(sym)
        }
        if (STRATEGY.matches(t)) return Plan("Finding a strategy that works now", listOf(
            Step("Backtest every strategy on your data", "/strategies", "market"),
            Step("See today's picks of the best one", "/screen {best}", "market"),
            Step("Learn how it works and when it fails", "/learn {best}"),
            Step("Compare with what fundamental screens look for", "/screens quality low debt", "knowledge")), NO_CALLS)
        IPO.find(t)?.let { m ->
            val name = (m.groupValues[1].ifBlank { m.groupValues[2] }.ifBlank { m.groupValues[3] }).trim()
            val ent = StockOntology.resolve(name)
            val label = if (ent != null && StockOntology.compact(name).equals(ent.id, true)) ent.shortName else name
            val peers = ent?.let { StockOntology.peersOf(it, 3) }.orEmpty()
            return Plan("Weighing the $label IPO", listOfNotNull(
                Step("Read latest $label news & reviews", "/news $label", "web"),
                Step("Check $label's grey-market premium", "/gmp $label", "web", optional = true),
                Step("Search DRHP, financials & subscription status", "/web $label IPO review valuation subscription status", "web"),
                if (peers.size >= 2) Step("Compare listed ${ent?.sector ?: "sector"} peers", "/compare ${peers.take(3).joinToString(" ")}", "market", optional = true) else null,
                Step("See all open and upcoming IPOs", "/ipo", "web", optional = true),
            ), NO_CALLS)
        }
        // "compare INFY and TCS" / "Compare Infosys vs TCS for a long-term investor" / "Havells vs Crompton"
        COMPARE.find(t)?.let { m ->
            val a = StockOntology.resolve(m.groupValues[1].trim())
            val b = StockOntology.resolve(m.groupValues[2].trim())
            if (a != null && b != null && a.id != b.id) {
                val sa = a.symbol; val sb = b.symbol
                if (sa != null && sb != null) {
                    val longTerm = t.contains("long", true) || t.contains("investor", true) || t.contains("5y", true) || t.contains("valuation", true)
                    return Plan(
                        "Institutional Comparison: ${a.shortName} ($sa) vs ${b.shortName} ($sb)",
                        listOf(
                            Step("Deep head-to-head: valuation, 5Y CAGR, risk & dividends", "/deepcompare $sa $sb", "web"),
                            Step("Check statistical spread & pairs z-score", "/pairs $sa $sb", "web", optional = true),
                            Step("Latest news on $sa", "/news $sa", "web", optional = true),
                            Step("Latest news on $sb", "/news $sb", "web", optional = true),
                        ),
                        caution = if (longTerm) NO_CALLS else null,
                    )
                }
            }
        }
        ENTITY.find(t)?.let { m ->
            val raw = m.groups["sym"]!!.value.trim()
            val up = raw.uppercase()
            val wantsAdvice = Regex("""(?i)\b(buy|sell|hold|exit|add|keep|average|invest)\b""").containsMatchIn(t)
            val caution = if (wantsAdvice) NO_CALLS else null
            // Special case: "NSE" or market index name -> Market Plan, NEVER a broken single-stock plan!
            if (up == "NSE" || up == "NIFTY" || up == "NIFTY 50" || up == "SENSEX" || up == "BANK NIFTY" || up == "BANKNIFTY") {
                return marketPlan()
            }
            val resolved = StockOntology.resolve(raw)
            if (resolved != null) {
                return when (resolved.type) {
                    StockOntology.EntityType.INDEX -> marketPlan()
                    StockOntology.EntityType.SECTOR -> Plan("A closer look at the ${resolved.name} sector", listOf(
                        Step("Check ${resolved.name} sector performance", "/sector ${resolved.name}", "market", optional = true),
                        Step("Compare ${resolved.name} sector peers", "/peers ${resolved.name}", "web", optional = true),
                        Step("Read latest ${resolved.name} sector news", "/news ${resolved.name}", "web"),
                    ), caution)
                    StockOntology.EntityType.IPO, StockOntology.EntityType.COMPANY -> companyPlan(resolved, caution)
                    StockOntology.EntityType.STOCK -> stockPlan(resolved.symbol ?: up, caution)
                }
            }
            // Bare single-word ticker (e.g. an unlisted symbol in unit tests like TCS / INFY / ZEEL)
            if (!raw.contains(' ') && up !in NOT_A_SYMBOL && up.length >= 2) {
                return stockPlan(up, caution)
            }
            // Multi-word unknown company (e.g. "tell me about Acme Solar") -> smart web/news/IPO plan!
            if (raw.contains(' ') && raw.split(' ').none { it.uppercase() in NOT_A_SYMBOL } && raw.length >= 5) {
                val cand = StockOntology.realize(raw, StockOntology.EntityType.COMPANY, status = "UNLISTED")
                if (cand != null) return companyPlan(cand, caution)
            }
        }
        return null
    }

    private fun marketPlan() = Plan("What's moving the market", listOf(
        Step("Take the market's pulse", "/pulse", "market"),
        Step("Compare every sector today", "/sectorboard 1d", "market"),
        Step("Read the day's headlines", "/news", "web"),
        Step("Check foreign and domestic fund flows", "/fiidii", "web"),
        Step("See the latest filings and SEBI notices", "/radar", "web")))

    private fun stockPlan(sym: String, caution: String?) = Plan("A closer look at $sym", listOf(
        Step("Explain today's move", "/why $sym", "market"),
        Step("Read the latest news", "/news $sym", "web"),
        Step("Check its trend and risk", "/health $sym", "market"),
        Step("See upcoming results and dividends", "/events $sym", "web"),
        Step("Follow the money in its results", "/flow $sym", "web", optional = true)), caution)

    private fun companyPlan(e: StockOntology.Entity, caution: String?): Plan {
        val q = e.shortName
        val peers = StockOntology.peersOf(e, 3)
        return Plan("A closer look at ${e.name}", listOfNotNull(
            Step("Read the latest news on $q", "/news $q", "web"),
            Step("Check IPO & grey-market premium", "/gmp $q", "web", optional = true),
            Step("Search latest valuation, financials & updates", "/web $q India latest news IPO valuation revenue", "web"),
            if (peers.size >= 2) Step("Compare listed ${e.sector ?: "sector"} peers (${peers.take(3).joinToString(", ")})", "/compare ${peers.take(3).joinToString(" ")}", "market", optional = true) else null,
        ), caution)
    }

    private fun tearSheetPlan(sym: String) = Plan("Desk Tear-Sheet · $sym", listOf(
        Step("Live quote, range & VWAP", "/quote $sym", "web"),
        Step("Price attribution & move catalyst", "/why $sym", "market", optional = true),
        Step("Quarterly revenue, profit & margin flow", "/flow $sym", "web", optional = true),
        Step("Risk-return scorecard & drawdown", "/scorecard $sym", "web", optional = true),
        Step("Promoter & institutional shareholding", "/shareholding $sym", "web", optional = true),
        Step("Latest institutional & market news", "/news $sym", "web"),
    ))

    private fun macroDeskPlan() = Plan("Morning Macro & Desk Brief", listOf(
        Step("Global equity cues (US, Europe, Asia)", "/global", "web"),
        Step("USD/INR & major FX rates", "/fx", "web"),
        Step("Gold, crude & commodities", "/commodities", "web"),
        Step("India VIX volatility regime", "/vix", "web"),
        Step("Nifty pulse & breadth", "/pulse", "market", optional = true),
        Step("FII/DII cash flows & positioning", "/fiidii", "web"),
        Step("Key events on the market calendar", "/calendar", "web"),
    ))

    private fun derivativesDeskPlan(sym: String) = Plan("Derivatives Desk · $sym", listOf(
        Step("Option chain OI concentration", "/optionchain $sym", "web"),
        Step("Put-Call Ratio sentiment", "/pcr $sym", "web"),
        Step("Max Pain pin level", "/maxpain $sym", "web"),
        Step("ATM straddle implied move", "/straddle $sym", "web"),
        Step("Intraday OI buildup & unwinding", "/oichange $sym", "web"),
        Step("India VIX volatility backdrop", "/vix", "web", optional = true),
    ))

    private fun technicalDeskPlan(sym: String) = Plan("Technical Desk · $sym", listOf(
        Step("Moving averages & Bollinger regime", "/ta $sym", "web"),
        Step("14-day RSI momentum", "/rsi $sym", "web"),
        Step("MACD trend crossover", "/macd $sym", "web"),
        Step("Classic pivot support & resistance", "/levels $sym", "web"),
        Step("30-day realized volatility", "/volatility $sym", "web"),
        Step("5-year drawdown profile", "/drawdown $sym", "web"),
    ))

    private fun riskDeskPlan() = Plan("Institutional Portfolio Risk Desk", listOf(
        Step("Live holdings & P&L snapshot", "/holdings", "kite"),
        Step("Concentration & Herfindahl X-ray", "/xray", "kite"),
        Step("Composite portfolio health score", "/healthscore", "market", optional = true),
        Step("Beta, annualized volatility & VaR", "/risk", "kite"),
        Step("Market drawdown stress scenarios", "/stress", "kite"),
        Step("Correlation structure", "/correlation", "kite"),
        Step("Exchange surveillance red-flag check", "/redflags", "web", optional = true),
    ))

    private fun obj(json: String): JsonObject? = runCatching { JsonParser.parseString(json).asJsonObject }.getOrNull()

    /** The most unusual stock in earlier results: the first stock in a "hidden patterns" or movers list. */
    fun top(results: List<String>): String? = results.firstNotNullOfOrNull { j ->
        obj(j)?.getAsJsonObject("card")?.getAsJsonArray("blocks")?.map { it.asJsonObject }
            ?.filter { it["type"]?.asString == "movers" }
            ?.sortedByDescending { if (it["title"]?.takeIf { t -> !t.isJsonNull }?.asString.orEmpty().contains("pattern", true)) 1 else 0 }
            ?.firstNotNullOfOrNull { b -> b.getAsJsonArray("rows")?.firstOrNull()?.asJsonObject?.get("symbol")?.asString }
    }

    /** The best-tested strategy in earlier results, from a "/screen <id>" suggestion. */
    fun best(results: List<String>): String? = results.firstNotNullOfOrNull { j ->
        obj(j)?.getAsJsonArray("pills")?.map { it.asString }?.firstOrNull { it.startsWith("/screen ") }?.removePrefix("/screen ")?.trim()
    }

    /** Fills {top} and {best} from what earlier steps found; null when there's nothing to fill them with. */
    fun resolve(command: String, results: List<String>): String? {
        var c = command
        if ("{top}" in c) c = c.replace("{top}", top(results) ?: return null)
        if ("{best}" in c) c = c.replace("{best}", best(results) ?: "sharpe")
        return c
    }

    data class Done(val step: Step, val command: String?, val summary: String?, val skipped: String?)

    /**
     * Visual-first Executive Decision Card for any completed multi-step plan (replaces text-heavy wrap-up prose).
     * Combines a crisp Decision Verdict box, a step-by-step Decision Matrix Table, and a visual bullet completion bar.
     */
    fun wrapUpCard(plan: Plan, done: List<Done>, results: List<String>, next: List<String>): String {
        val ran = done.filter { it.summary != null }
        val skipped = done.filter { it.skipped != null && !it.step.optional }
        val total = done.count { !it.step.optional || it.summary != null }.coerceAtLeast(ran.size)
        val tally = results.firstNotNullOfOrNull { j -> obj(j)?.get("tally")?.takeIf { !it.isJsonNull }?.asString }
        val badge = tally ?: "${ran.size} / $total live"
        val tone = when {
            skipped.isNotEmpty() -> "warn"
            ran.isEmpty() -> "down"
            else -> "up"
        }
        // The decision lives in the step that actually scored it: lift that verdict (its real factors) instead of
        // re-describing the steps. Step titles and "Done" are bookkeeping, not findings.
        val scored = results.firstNotNullOfOrNull { j ->
            obj(j)?.getAsJsonObject("card")?.getAsJsonArray("blocks")?.map { it.asJsonObject }
                ?.firstOrNull { it["type"]?.asString == "verdict" && (it.getAsJsonArray("items")?.size() ?: 0) > 0 }
        }
        fun finding(d: Done): String {
            val f = firstSentence(d.summary!!)
            // "Latest news on Infosys (INFY) (2026-12-12): headline • headline" → the headline
            val body = if (f.startsWith(d.step.title.substringBefore(':').take(12), true) && ": " in f) f.substringAfter(": ") else f
            return body.substringBefore(" • ").trim()
        }
        fun stepLabel(d: Done) = d.command?.let { Labels.clean(it) } ?: d.step.title.substringBefore(':').trim()
        val leadTake = scored?.get("summary")?.takeIf { !it.isJsonNull }?.asString?.takeIf { it.isNotBlank() }
            ?: ran.firstOrNull()?.let { finding(it) }
            ?: "Completed ${ran.size} of $total research steps."
        val chips = scored?.getAsJsonArray("items")?.map { it.asJsonObject }?.take(4)?.map {
            com.quantonedge.app.ai.term.Card.VerdictItem(it["label"]?.asString.orEmpty(), it["detail"]?.asString.orEmpty(), it["tone"]?.asString ?: "blue")
        } ?: ran.take(4).map { d -> com.quantonedge.app.ai.term.Card.VerdictItem(stepLabel(d).take(24), finding(d), "blue") }
        val tableRows = buildList {
            // the scored step is already the verdict above; the table carries what the other steps added
            for (d in ran.drop(if (scored != null && ran.size > 1) 1 else 0)) {
                add(com.quantonedge.app.ai.term.Card.TableRow(
                    cells = listOf(stepLabel(d), finding(d).take(110)),
                    tones = listOf("", ""),
                    action = d.command.orEmpty(),
                ))
            }
            for (d in skipped) {
                val fx = fix(d.skipped!!)
                add(com.quantonedge.app.ai.term.Card.TableRow(
                    cells = listOf(d.step.title.substringBefore(':').trim(), (fx?.first?.replace(Regex("""^[^\p{L}\p{N}]+\s*"""), "")?.let { "$it — " } ?: "Skipped — ") + d.skipped!!.take(72)),
                    tones = listOf("", "warn"),
                    action = fx?.second.orEmpty(),
                ))
            }
        }
        val card = com.quantonedge.app.ai.term.Card("Decision summary", if (skipped.isEmpty()) "blue" else "saffron")
            .headline(plan.goal.substringAfter(": "), plan.caution ?: "From ${ran.size} live checks · tap a row to open it")
            .verdict(
                title = scored?.get("title")?.takeIf { !it.isJsonNull }?.asString?.takeIf { it.isNotBlank() } ?: "Decision Takeaway",
                badge = badge,
                tone = scored?.get("tone")?.takeIf { !it.isJsonNull }?.asString ?: tone,
                summary = leadTake,
                items = chips,
            )
        if (tableRows.isNotEmpty()) {
            card.table("Also checked", listOf("Check", "What it showed"), tableRows)
        }
        val recViz = com.quantonedge.app.ai.term.ArtifactCatalog.pickForIntent(plan.goal)
        val pillSet = (next + recViz.map { it.command }).filter { it.startsWith("/") }.distinct().take(5)
        if (pillSet.isNotEmpty()) card.pills(*pillSet.toTypedArray())
        return card.sources("QuantOnEdge Desk").json(wrapUp(plan, done, next))
    }

    /** The wrap-up: what was done, what it shows, and what to do next — structured with clean readability sections. */
    fun wrapUp(plan: Plan, done: List<Done>, next: List<String>): String = buildString {
        val ran = done.filter { it.summary != null }
        val nonOptionalTotal = done.count { !it.step.optional || it.summary != null }.coerceAtLeast(ran.size)
        append("### Quick Take\n")
        append("**${plan.goal}** — ${ran.size} of $nonOptionalTotal steps done.\n\n")
        plan.caution?.let { append("> ${it}\n\n") }
        if (ran.isNotEmpty()) {
            append("### What It Shows\n")
            ran.forEach { d -> append("- **${d.step.title}:** ${firstSentence(d.summary!!)}\n") }
        }
        val skipped = done.filter { it.skipped != null && !it.step.optional }
        if (skipped.isNotEmpty()) {
            append("\n### Skipped\n")
            skipped.forEach { d -> append("- ${d.step.title} — ${d.skipped}" + (fix(d.skipped!!)?.let { (label, cmd) -> " · [$label](cmd:$cmd)" } ?: "") + "\n") }
        }
        if (next.isNotEmpty()) { append("\n### What to Do Next\n"); next.take(5).forEach { append("- [${Labels.of(it)}](cmd:$it)\n") } }
    }.trim()

    /** The tap that fixes a skipped step. */
    fun fix(reason: String): Pair<String, String>? = when {
        "Kite" in reason -> "🔌 Connect Kite" to "Connect Kite"
        "web" in reason -> "🌐 Allow web access" to "Allow web access"
        "market history" in reason -> "⬇ Get market history" to "/data 3y"
        "knowledge bank" in reason -> "⬇ Get the knowledge bank" to "/data knowledge"
        else -> null
    }

    private fun firstSentence(s: String): String {
        val cleanedLines = s.lines()
            .map { it.trim() }
            .filter { it.isNotBlank() && !it.startsWith("#") && !it.startsWith("|") && !it.startsWith("---") }
        val t = (if (cleanedLines.isNotEmpty()) cleanedLines.joinToString(" ") else s.trim())
            .replace(Regex("""\s+"""), " ")
        val cut = Regex("""(?<=[.!?])\s+(?=[A-Z0-9])""").find(t)?.range?.first ?: t.length
        return t.substring(0, cut).let { if (it.length > 260) it.take(257).substringBeforeLast(' ') + "…" else it }
    }

    /** Next steps across all results: their own suggestions, most useful kinds first, without repeating what ran. */
    fun next(results: List<String>, ran: Set<String>): List<String> {
        val ranLow = ran.map { it.trim().lowercase() }.toSet()
        val all = results.flatMap { j -> obj(j)?.getAsJsonArray("pills")?.map { it.asString }.orEmpty() }
            .filter { it.startsWith("/") && it.trim().lowercase() !in ranLow }.distinct()
        val order = listOf("/why", "/health", "/compare", "/peers", "/screen", "/news", "/gmp", "/stress", "/events", "/sector", "/learn", "/chart", "/web")
        return all.sortedBy { p -> order.indexOfFirst { p.startsWith(it) }.let { if (it < 0) order.size else it } }.take(5)
    }
}

/** Plain-language labels for command pills: the user sees the action, the app runs the exact command. */
object Labels {
    fun of(cmd: String): String {
        if (!cmd.startsWith("/")) return cmd
        val name = cmd.removePrefix("/").substringBefore(' ').lowercase(); val arg = cmd.substringAfter(' ', "").trim()
        return when (name) {
            "brief" -> "🧭 What to do today"
            "strategies" -> "📊 Compare strategies"
            "screen" -> "🎯 Today's ${if (arg.isBlank()) "" else (com.quantonedge.app.ai.term.Playbook.get(arg)?.name?.lowercase() ?: arg) + " "}picks"
            "learn" -> if (arg.isBlank()) "📘 Strategy playbook" else "📘 Learn ${com.quantonedge.app.ai.term.Playbook.get(arg)?.name?.lowercase() ?: arg}"
            "health" -> if (arg.isBlank()) "🩺 Check my holdings" else "🩺 Check $arg's trend"
            "news" -> if (arg.isBlank()) "📰 Market news" else "📰 News on $arg"
            "why" -> "❓ Why $arg moved"
            "pulse" -> "💓 Market pulse"
            "mood" -> "🌡 Market mood"
            "redflags" -> "🚩 Red flags"
            "positioning" -> "📊 FII positioning"
            "find" -> "🔎 Find: ${arg.take(24)}"
            "healthscore" -> "🩺 Portfolio health"
            "harvest" -> "🧾 Tax-loss harvesting"
            "concall" -> "🎙 $arg earnings calls"
            "alert" -> if (arg.isBlank()) "🔔 My alerts" else "🔔 Alert: $arg"
            "sebi" -> if (arg.isBlank()) "⚖ SEBI updates" else "⚖ SEBI $arg"
            "radar" -> if (arg == "mine") "📡 Filings on my stocks" else "📡 Filings radar"
            "events" -> if (arg.isBlank()) "📅 This week's events" else "📅 $arg's events"
            "chart" -> "📈 Chart ${arg.substringBefore(' ')}"
            "quote" -> "💹 $arg quote"
            "price" -> "💹 $arg price"
            "compare" -> "⚖ Compare ${arg.take(22)}"
            "peers" -> "⚖ ${arg.ifBlank { "Sector" }} peers"
            "scorecard" -> "📋 $arg scorecard"
            "shareholding" -> "🏛 $arg shareholding"
            "announcements" -> "📣 $arg announcements"
            "filings" -> "📑 $arg filings"
            "anomalies" -> "🔍 Hidden patterns"
            "regime" -> "🌡 Market trend"
            "stress" -> "🧯 Stress-test my portfolio"
            "xray" -> "🧩 Portfolio X-ray"
            "holdings" -> "💼 My holdings"
            "calendar" -> "📅 What's coming up"
            "report" -> "📰 Market report"
            "screens" -> if (arg.isBlank()) "🔎 Community screens" else "🔎 Screens: $arg"
            "data" -> when {
                arg.matches(Regex("""\d+y""")) -> "⬇ Get ${arg.dropLast(1)} years of data"
                arg.isBlank() -> "📦 Models & data"
                arg == "update" -> "🔄 Update market history"
                arg == "stop" -> "⏹ Stop the download"
                arg == "knowledge" -> "📚 Get the knowledge bank"
                arg.contains("delete") -> if (arg.startsWith("knowledge")) "🗑 Delete the knowledge bank" else "🗑 Delete market history"
                else -> cmd
            }
            "flow" -> "💸 $arg's results flow"
            "results" -> if (arg.isBlank()) "📅 Results today" else if (arg.lowercase() in setOf("today", "tomorrow", "week", "month")) "📅 Results $arg" else "🧾 $arg results"
            "web" -> "🌐 ${arg.take(28)}"
            "ipo" -> "🆕 Open IPOs"
            "gmp" -> if (arg.isBlank()) "📈 IPO GMPs" else "📈 $arg IPO & GMP"
            "setup" -> "⚡ Set up everything"
            "sector" -> "🏷 ${arg.ifBlank { "Sector" }} sector".replace(Regex("""\s+(1d|1w|1m|3m|6m|ytd|1y|3y|5y) sector$"""), " sector · $1")
            "sectorboard" -> "🧭 All sectors${if (arg.isBlank()) "" else " · $arg"}"
            "sectormovers" -> "🧭 Sector movers"
            "tape" -> when (arg.lowercase()) {
                "deals" -> "Bulk & block deals wire"
                "filings" -> "NSE & BSE filings wire"
                "folio" -> "My portfolio wire"
                "" -> "Live market tape"
                else -> "$arg live wire"
            }
            "delivery" -> if (arg.isBlank()) "NSE delivery scanner" else "$arg delivery %"
            "bse" -> if (arg.isBlank()) "NSE & BSE filings" else "$arg exchange filings"
            "amfi" -> if (arg.isBlank()) "AMFI mutual fund NAVs" else "AMFI NAV · $arg"
            "sync" -> "Sync all data"
            "deepcompare" -> "Compare ${arg.replace(Regex("""\s+"""), " vs ")}"
            "dcf" -> "DCF valuation · ${arg.substringBefore(' ')}"
            "fscore" -> "Quality F-Score · ${arg.substringBefore(' ')}"
            "montecarlo" -> "Monte Carlo simulation"
            "pairs" -> "Pairs spread · ${arg.replace(Regex("""\s+"""), " / ")}"
            "partoi" -> "FII / DII / Pro F&O OI"
            "partvol" -> "Institutional F&O volume"
            "foban" -> "NSE F&O ban list"
            "cmvolt" -> if (arg.isBlank()) "NSE stock volatility" else "$arg NSE volatility"
            "wk52" -> if (arg.isBlank()) "NSE 52-week highs & lows" else "$arg 52-week range"
            "deskindex" -> "All 210+ desk tools"
            "artifacts" -> if (arg.isBlank()) "All visuals" else "Visuals · $arg"
            else -> {
                val f = com.quantonedge.app.ai.term.Terminal.find(name)
                    // a built-in command (/mf, /holdings…) goes by its own help line
                    ?: return Commands.ALL.firstOrNull { it.name == name }?.help?.substringBefore(':')?.substringBefore(" (")?.trim()?.let { h ->
                        (if (h.length > 30) h.take(28).substringBeforeLast(' ') + "…" else h) + if (arg.isBlank()) "" else " · ${arg.substringBefore(' ')}" } ?: cmd
                // a data pack's command is named after the chart it draws ("M&A lanes by company"), which says more than a cut-off help line
                if (f !in com.quantonedge.app.ai.term.Terminal.CORE) f.visuals.firstOrNull { !it.renderer.startsWith(com.quantonedge.app.ai.term.ArtifactCatalog.BLOCK) }?.name?.let { v ->
                    return if (arg.isBlank()) v else "$v · ${arg.substringBefore(' ')}"
                }
                val short = f.help.substringBefore(':').substringBefore(" — ").substringBefore(" (").trim().let { if (it.length > 30) it.take(28).substringBeforeLast(' ') + "…" else it }
                if (arg.isBlank()) short else "$short · $arg"
            }
        }
    }

    /** Clean emoji-free human display text for user chat bubbles & status lines (never exposes raw `/slash` commands). */
    fun clean(cmd: String): String {
        val raw = of(cmd)
        return raw.replace(Regex("""^[^\p{L}\p{N}₹$€£@#/+(\[]+\s*"""), "").ifBlank { raw }.trim()
    }
}

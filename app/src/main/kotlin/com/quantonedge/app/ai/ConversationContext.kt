package com.quantonedge.app.ai

import com.google.gson.Gson
import com.google.gson.JsonParser
import java.io.File

/**
 * Human-like Working & Episodic Conversation Memory + Mid-Flow Resumption:
 *
 * Humans don't chat in stateless isolated turns — they:
 *  1. Use pronouns & references ("its GMP?", "chart it 1y", "why did it move?", "what about its peers?",
 *     "compare them", "what if it drops 20%?", "any news on that company?").
 *  2. Jump into random tangents mid-flow (e.g. diving into Atomberg -> "wait what's Nifty at?" ->
 *     "what's gold price?" -> "okay back to Atomberg" / "continue" / "where were we?").
 *  3. Pause or interrupt a multi-step plan and resume right from the next unfinished step without
 *     repeating what already ran.
 *  4. Recall recently discussed topics across app restarts and across chats via [StockOntology].
 *
 * Pure, deterministic, persisted per-chat in private app storage (zero cloud upload).
 */
class ConversationContext {

    data class SuspendedPlan(
        val goal: String,
        val originalQuestion: String,
        val entityId: String?,
        val remainingSteps: List<Planner.Step>,
        val completedSummaries: List<Pair<String, String>>,
        val ranCommands: Set<String>,
        val createdAt: Long = System.currentTimeMillis(),
    )

    data class TopicFrame(
        val entityId: String,
        val label: String,
        val type: StockOntology.EntityType,
        val lastQuestion: String,
        val lastCommand: String?,
        val touchedAt: Long = System.currentTimeMillis(),
    )

    data class Resolution(
        /** Rewritten text with pronouns ("it", "its", "them", "that stock") resolved to concrete entities. */
        val resolvedText: String,
        /** True if the user explicitly asked to resume/continue/return to an interrupted flow. */
        val resumeAction: ResumeAction? = null,
        /** Entities referenced by this message (both direct mentions and resolved pronouns). */
        val referencedEntities: List<StockOntology.Entity> = emptyList(),
        /** Human-readable note if a pronoun was resolved ("it -> Atomberg"). */
        val note: String? = null,
        /** True when an elliptical follow-up ("and its peers?") should keep the active subject pinned at top of stack. */
        val keepFocus: Boolean = false,
    )

    sealed class ResumeAction {
        /** Resume remaining steps of an interrupted multi-step plan. */
        data class ContinuePlan(val plan: SuspendedPlan) : ResumeAction()
        /** Return focus to a previously active topic/entity after a tangent. */
        data class ReturnToTopic(val frame: TopicFrame, val entity: StockOntology.Entity) : ResumeAction()
        /** Summarize "where were we?" across working stack + suspended flow + ontology memory. */
        data class Recap(val markdown: String, val pills: List<String>) : ResumeAction()
    }

    /** Most-recent-first topic stack (top = current focus; index 1+ = interrupted/previous topics). */
    private val stack = ArrayDeque<TopicFrame>()
    /** Interrupted multi-step plan waiting to resume, if any. */
    var suspendedPlan: SuspendedPlan? = null
        private set
    /** Last user entity before a random detour (for automatic "↩ Back to X" navigation pill). */
    var detourReturnTo: TopicFrame? = null
        private set

    val activeTopic: TopicFrame? get() = stack.firstOrNull()
    val activeEntity: StockOntology.Entity? get() = activeTopic?.let { StockOntology.resolve(it.entityId) ?: StockOntology.resolve(it.label) }
    val recentEntities: List<StockOntology.Entity>
        get() = stack.mapNotNull { StockOntology.resolve(it.entityId) ?: StockOntology.resolve(it.label) }.distinctBy { it.id }

    fun snapshotStack(): List<TopicFrame> = stack.toList()

    /** Records a completed turn's entities into the working memory stack, detecting detours automatically. */
    fun recordTurn(
        question: String,
        entities: List<StockOntology.Entity>,
        command: String? = null,
        pinPrimary: StockOntology.Entity? = null,
    ) {
        val clean = (listOfNotNull(pinPrimary) + entities).distinctBy { it.id }
        if (clean.isEmpty()) return
        val prev = stack.firstOrNull()
        val primary = clean.first()

        // Detect a tangent/detour: e.g. user was exploring Atomberg (IPO/COMPANY/STOCK) and suddenly asked
        // a quick market/index/gold/macro question ("what's Nifty at?", "/gold", "/pulse") — keep Atomberg one tap away!
        if (prev != null && prev.entityId != primary.id) {
            val prevWasDeep = prev.type in setOf(StockOntology.EntityType.STOCK, StockOntology.EntityType.IPO, StockOntology.EntityType.COMPANY)
            val detourIsQuick = primary.type in setOf(StockOntology.EntityType.INDEX, StockOntology.EntityType.SECTOR) ||
                question.trim().startsWith("/gold") || question.trim().startsWith("/pulse") || question.trim().startsWith("/fx")
            if (prevWasDeep && detourIsQuick) {
                detourReturnTo = prev
            } else if (detourReturnTo?.entityId == primary.id) {
                detourReturnTo = null // returned to the previous focus!
            } else {
                // Moved on to a different company on purpose: that is a new topic, not a detour to come back from.
                detourReturnTo = null
            }
        }

        // Push mentioned entities (primary ends up on top of stack)
        for (e in clean.reversed()) {
            stack.removeAll { it.entityId == e.id }
            stack.addFirst(TopicFrame(e.id, e.shortName, e.type, question.take(120), command))
        }
        while (stack.size > MAX_STACK) stack.removeLast()
    }

    /** Saves an interrupted or partially completed multi-step plan so the user can resume it later. */
    fun suspendPlan(
        plan: Planner.Plan,
        originalQuestion: String,
        entityId: String?,
        remaining: List<Planner.Step>,
        completed: List<Pair<String, String>>,
        ran: Set<String>,
    ) {
        if (remaining.isEmpty()) {
            suspendedPlan = null
            return
        }
        suspendedPlan = SuspendedPlan(plan.goal, originalQuestion, entityId, remaining, completed, ran)
    }

    fun clearSuspendedPlan() { suspendedPlan = null }

    fun reset() {
        stack.clear()
        suspendedPlan = null
        detourReturnTo = null
    }

    // --------------------------------------------------------- pronoun & mid-flow resolution

    private val RESUME_RE = Regex(
        """(?i)^\s*(?:please\s+)?(?:continue|resume|keep going|go on|carry on|finish (?:that|the plan|it)|next step|resume (?:the )?plan|pick up where we left off)\s*[.!?]*\s*$"""
    )
    private val BACK_TO_RE = Regex(
        """(?i)^\s*(?:ok(?:ay)?\s+|now\s+)?(?:back to|return to|go back to|switch back to|resume|continue with)\s+@?([A-Za-z][A-Za-z0-9&\- ]{1,32}?)\s*[.!?]*\s*$"""
    )
    private val GO_BACK_RE = Regex(
        """(?i)^\s*(?:go back|back|previous topic|back to previous|back to what we were (?:doing|talking about))\s*[.!?]*\s*$"""
    )
    private val WHERE_WERE_WE_RE = Regex(
        """(?i)^\s*(?:where were we|what were we (?:talking about|looking at|doing|discussing)|recap|summarize (?:our )?context|my context|what do you remember from this chat)\s*[?!.]*\s*$"""
    )

    // Singular pronoun patterns pointing to the active entity ("its news", "chart it 1y", "why did it fall", "what about its peers")
    private val SINGULAR_PRONOUN = Regex("""(?i)\b(it|its|this stock|that stock|this company|that company|this ipo|that ipo|the company|the stock)\b""")
    // Plural pronoun patterns pointing to the top 2 entities ("compare them", "compare both", "their news")
    private val PLURAL_COMPARE = Regex("""(?i)^\s*(?:now\s+|please\s+)?compare\s+(?:them|both|the two|these two|those two)\s*[.!?]*\s*$""")
    private val PLURAL_PRONOUN = Regex("""(?i)\b(them|both of them|their)\b""")
    // Elliptical follow-ups with no entity named ("and its peers?", "what about peers?", "and GMP?", "and its RSI?", "what about shareholding?")
    private val ELLIPTICAL_FOLLOWUP = Regex(
        """(?i)^\s*(?:and\s+|now\s+|what about\s+|how about\s+|check\s+|show\s+|get\s+|any\s+)?(?:its\s+|the\s+)?(news|latest news|gmp|ipo|peers|sector peers|events|dividends?|results|filings|announcements|concall|chart(?:\s+(?:1w|1m|3m|6m|1y|5y))?|price|quote|health|trend|why|valuation|financials|flow|rsi|macd|ta|technicals|levels|scorecard|drawdown|volatility|shareholding|pcr|maxpain|straddle|optionchain|options)\s*[?!.]*\s*$"""
    )

    /**
     * Interprets a raw user message in light of the working memory stack & suspended flow:
     *  - Detects explicit resume / back-to-topic / "where were we?" commands.
     *  - Resolves singular/plural pronouns ("its GMP?", "chart it 1y", "compare them") and elliptical
     *    follow-ups ("and peers?", "what about GMP?") against the active topic stack cleanly.
     */
    fun resolveInput(raw: String): Resolution {
        val text = raw.trim().replace('’', '\'').replace('‘', '\'')
            .removePrefix("↩ ").removePrefix("▶ ").trim()
        if (text.isEmpty() || text.startsWith("/")) {
            val direct = StockOntology.findInText(text).map { it.entity }
            return Resolution(text, referencedEntities = direct)
        }
        // Direct pill taps like "Resume Atomberg" or "Resume A closer look at..."
        if (text.startsWith("Resume ", ignoreCase = true) && suspendedPlan != null) {
            val sp = suspendedPlan!!
            return Resolution(text, resumeAction = ResumeAction.ContinuePlan(sp), note = "Resuming “${sp.goal}” (${sp.remainingSteps.size} steps left)")
        }

        // 1. "where were we?" / "what were we looking at?" -> human-style working + episodic recap
        if (WHERE_WERE_WE_RE.matches(text)) {
            return Resolution(text, resumeAction = buildRecap())
        }

        // 2. "continue" / "resume" -> resume suspended multi-step plan, or return to interrupted topic
        if (RESUME_RE.matches(text)) {
            suspendedPlan?.let { sp ->
                return Resolution(text, resumeAction = ResumeAction.ContinuePlan(sp), note = "Resuming “${sp.goal}” (${sp.remainingSteps.size} steps left)")
            }
            val target = detourReturnTo ?: stack.firstOrNull()
            if (target != null) {
                val ent = StockOntology.resolve(target.entityId) ?: StockOntology.resolve(target.label)
                if (ent != null) {
                    return Resolution(text, resumeAction = ResumeAction.ReturnToTopic(target, ent), referencedEntities = listOf(ent), note = "Returning to ${ent.name}")
                }
            }
        }

        // 3. "back to Atomberg" / "resume Tata Motors"
        BACK_TO_RE.find(text)?.let { m ->
            val targetName = m.groupValues[1].trim()
            val ent = StockOntology.resolve(targetName)
            if (ent != null) {
                // Check if our suspended plan matches this entity!
                suspendedPlan?.takeIf { it.entityId == ent.id }?.let { sp ->
                    return Resolution(text, resumeAction = ResumeAction.ContinuePlan(sp), referencedEntities = listOf(ent), note = "Resuming ${ent.shortName} plan")
                }
                val frame = stack.firstOrNull { it.entityId == ent.id }
                    ?: TopicFrame(ent.id, ent.shortName, ent.type, text, null)
                return Resolution(text, resumeAction = ResumeAction.ReturnToTopic(frame, ent), referencedEntities = listOf(ent), note = "Back to ${ent.name}")
            }
        }

        // 4. "go back" / "previous topic" -> pop back to detourReturnTo or second item on stack
        if (GO_BACK_RE.matches(text)) {
            val prev = detourReturnTo ?: stack.getOrNull(1) ?: stack.firstOrNull()
            if (prev != null) {
                val ent = StockOntology.resolve(prev.entityId) ?: StockOntology.resolve(prev.label)
                if (ent != null) {
                    return Resolution(text, resumeAction = ResumeAction.ReturnToTopic(prev, ent), referencedEntities = listOf(ent), note = "Back to ${ent.name}")
                }
            }
        }

        // If user already named an explicit entity, don't rewrite pronouns unless comparing with previous
        val directMentions = StockOntology.findInText(text).map { it.entity }.distinctBy { it.id }

        // 5. "compare them" / "compare both" -> compare top 2 listed stocks (or active entity's top 2 listed peers!)
        if (PLURAL_COMPARE.matches(text) && directMentions.isEmpty()) {
            val stocks = recentEntities.filter { it.symbol != null }.take(2)
            if (stocks.size == 2) {
                val cmd = "/compare ${stocks[0].symbol} ${stocks[1].symbol}"
                return Resolution(cmd, referencedEntities = stocks, note = "Comparing ${stocks[0].shortName} vs ${stocks[1].shortName}")
            }
            activeEntity?.let { act ->
                val peers = StockOntology.peersOf(act, 3)
                if (peers.size >= 2) {
                    val cmd = "/compare ${peers.take(3).joinToString(" ")}"
                    return Resolution(cmd, referencedEntities = listOf(act), note = "Comparing ${act.shortName}'s listed peers (${peers.take(3).joinToString(", ")})")
                }
            }
        }

        // 6. Elliptical short follow-up ("and its GMP?", "what about peers?", "and news?", "chart 1y?")
        val focus = activeEntity
        if (focus != null && directMentions.isEmpty()) {
            ELLIPTICAL_FOLLOWUP.find(text)?.let { m ->
                val topic = m.groupValues[1].lowercase().trim()
                val q = focus.symbol ?: focus.shortName
                val rewritten = when {
                    topic == "news" || topic == "latest news" -> "/news $q"
                    topic == "gmp" || topic == "ipo" -> if (focus.type == StockOntology.EntityType.STOCK) "/news $q" else "/gmp ${focus.shortName}"
                    topic == "peers" || topic == "sector peers" -> {
                        val peers = StockOntology.peersOf(focus, 3)
                        when {
                            focus.type == StockOntology.EntityType.STOCK -> "/peers $q"
                            peers.size >= 2 -> "/compare ${peers.take(3).joinToString(" ")}"
                            focus.sector != null -> "/peers ${focus.sector}"
                            else -> "/web ${focus.shortName} competitors listed peers India"
                        }
                    }
                    topic == "events" || topic.startsWith("dividend") -> if (focus.symbol != null) "/events ${focus.symbol}" else "/news ${focus.shortName}"
                    topic == "results" -> if (focus.symbol != null) "/flow ${focus.symbol}" else "/web ${focus.shortName} revenue profit financial results latest"
                    topic == "filings" || topic == "announcements" || topic == "concall" || topic == "shareholding" -> if (focus.symbol != null) "/$topic ${focus.symbol}" else "/news ${focus.shortName}"
                    topic.startsWith("chart") -> {
                        val per = topic.substringAfter("chart", "").trim().ifBlank { "1y" }
                        if (focus.symbol != null) "/chart ${focus.symbol} $per" else "/gmp ${focus.shortName}"
                    }
                    topic == "price" || topic == "quote" -> if (focus.symbol != null) "/price ${focus.symbol}" else "/gmp ${focus.shortName}"
                    topic == "health" || topic == "trend" -> if (focus.symbol != null) "/health ${focus.symbol}" else "/news ${focus.shortName}"
                    topic == "why" -> if (focus.symbol != null) "/why ${focus.symbol}" else "/news ${focus.shortName}"
                    topic == "flow" -> if (focus.symbol != null) "/flow ${focus.symbol}" else "/web ${focus.shortName} revenue profit cash flow"
                    topic == "rsi" || topic == "macd" || topic == "levels" || topic == "scorecard" || topic == "drawdown" || topic == "volatility" ->
                        if (focus.symbol != null) "/$topic ${focus.symbol}" else "/news ${focus.shortName}"
                    topic == "ta" || topic == "technicals" -> if (focus.symbol != null) "/ta ${focus.symbol}" else "/news ${focus.shortName}"
                    topic == "pcr" || topic == "maxpain" || topic == "straddle" || topic == "optionchain" ->
                        if (focus.symbol != null) "/$topic ${focus.symbol}" else "/$topic NIFTY"
                    topic == "options" -> if (focus.symbol != null) "/optionchain ${focus.symbol}" else "/optionchain NIFTY"
                    topic == "valuation" || topic == "financials" -> if (focus.symbol != null) "/flow ${focus.symbol}" else "/web ${focus.shortName} India valuation revenue profit latest"
                    else -> null
                }
                if (rewritten != null) {
                    return Resolution(rewritten, referencedEntities = listOf(focus), note = "Continuing on ${focus.shortName}", keepFocus = true)
                }
            }
        }

        // 7. Singular pronoun substitution ("what if it drops 20%?", "why did it move?", "how is its trend?", "latest news on it")
        if (focus != null && directMentions.isEmpty() && SINGULAR_PRONOUN.containsMatchIn(text)) {
            // Avoid rewriting generic English phrases like "worth it", "is it safe" only when no financial verb/context exists;
            // here we have an active entity in working memory so replacing "it/its/that stock" cleanly grounds the question!
            val target = focus.symbol?.let { "@$it" } ?: focus.shortName
            val targetPlain = focus.symbol ?: focus.shortName
            val rewritten = text
                .replace(Regex("""(?i)\b(?:this|that|the)\s+(?:stock|company|ipo|share)\b"""), targetPlain)
                .replace(Regex("""(?i)\bits\b"""), "${focus.shortName}'s")
                .replace(Regex("""(?i)\bit\b"""), if (text.contains("what if", true) && focus.symbol != null) target else targetPlain)
            if (rewritten != text) {
                return Resolution(rewritten, referencedEntities = listOf(focus), note = "Resolved to ${focus.name}")
            }
        }

        // 8. Plural pronoun ("compare their returns", "what about both of them")
        if (directMentions.isEmpty() && PLURAL_PRONOUN.containsMatchIn(text)) {
            val pair = recentEntities.take(2)
            if (pair.size == 2) {
                val names = "${pair[0].shortName} and ${pair[1].shortName}"
                val rewritten = text
                    .replace(Regex("""(?i)\bboth of them\b|\bthem\b"""), names)
                    .replace(Regex("""(?i)\btheir\b"""), "$names'")
                return Resolution(rewritten, referencedEntities = pair, note = "Resolved to $names")
            }
        }

        return Resolution(text, referencedEntities = directMentions)
    }

    /** Builds a human-friendly "Where were we?" recap + clickable resume pills with readability sections. */
    private fun buildRecap(): ResumeAction.Recap {
        val pills = mutableListOf<String>()
        val md = buildString {
            append("### Where We Left Off\n")
            suspendedPlan?.let { sp ->
                append("- **Paused plan:** ${sp.goal} (${sp.remainingSteps.size} step${if (sp.remainingSteps.size > 1) "s" else ""} remaining: ${sp.remainingSteps.joinToString(", ") { it.title.lowercase() }})\n")
                pills += "continue"
            }
            if (stack.isNotEmpty()) {
                append("\n### Active Context\n")
                append("- **Topics in this chat:** ${stack.take(4).joinToString(" → ") { it.label }}\n")
                stack.take(2).forEach { f ->
                    val ent = StockOntology.resolve(f.entityId)
                    if (ent != null) pills += if (ent.symbol != null) "/news ${ent.symbol}" else "/news ${ent.shortName}"
                }
            }
            val episodic = StockOntology.realized().filter { r -> stack.none { it.entityId == r.id } }.take(4)
            if (episodic.isNotEmpty()) {
                append("\n### Recently Researched on This Phone\n")
                append("- ${episodic.joinToString(", ") { it.shortName }}\n")
                episodic.firstOrNull()?.let { pills += "tell me about ${it.shortName}" }
            }
            if (stack.isEmpty() && suspendedPlan == null && episodic.isEmpty()) {
                append("This is a fresh conversation — ask about any stock, IPO, sector, or your portfolio to start.")
                pills += listOf("/pulse", "/news", "/ipo")
            }
        }.trim()
        return ResumeAction.Recap(md, pills.distinct().take(5))
    }

    /** Optional navigation pill to return to an interrupted topic or resume a paused plan (shown right in the pill strip!). */
    fun resumePills(currentEntityId: String? = null): List<String> {
        val out = mutableListOf<String>()
        suspendedPlan?.let { sp ->
            out += "▶ Resume ${sp.goal.removePrefix("A closer look at ").take(22)}"
        }
        detourReturnTo?.takeIf { it.entityId != currentEntityId }?.let { prev ->
            // long company names ("Knowledge Marine & Engineering Works") go by their ticker so the pill stays a pill
            val short = if (prev.label.length <= 18) prev.label else StockOntology.resolve(prev.entityId)?.symbol ?: prev.label
            out += "↩ Back to $short"
        }
        return out.distinct().take(2)
    }

    /** Compact working-memory note injected into Gemma 4 so the LLM shares the exact same human topic stack. */
    fun promptNote(): String {
        if (stack.isEmpty() && suspendedPlan == null) return ""
        return buildString {
            append("(Working memory in this conversation:")
            if (stack.isNotEmpty()) {
                append(" current focus = ").append(stack.first().label).append(" [").append(stack.first().type.label).append("]")
                if (stack.size > 1) append("; earlier topics = ").append(stack.drop(1).take(3).joinToString(", ") { it.label })
            }
            suspendedPlan?.let { sp ->
                append("; paused plan = ").append(sp.goal).append(" (").append(sp.remainingSteps.size).append(" steps left)")
            }
            append(")")
        }
    }

    // --------------------------------------------------------- lightweight JSON serialization (persisted per chat)

    fun toJson(): String = gson.toJson(mapOf(
        "stack" to stack.take(MAX_STACK).map { mapOf("id" to it.entityId, "label" to it.label, "type" to it.type.name, "q" to it.lastQuestion, "cmd" to it.lastCommand, "at" to it.touchedAt) },
        "detour" to detourReturnTo?.let { mapOf("id" to it.entityId, "label" to it.label, "type" to it.type.name, "q" to it.lastQuestion, "cmd" to it.lastCommand, "at" to it.touchedAt) },
        "plan" to suspendedPlan?.let { sp ->
            mapOf(
                "goal" to sp.goal, "orig" to sp.originalQuestion, "eid" to sp.entityId,
                "rem" to sp.remainingSteps.map { mapOf("t" to it.title, "c" to it.command, "n" to it.needs, "o" to it.optional) },
                "done" to sp.completedSummaries.map { mapOf("t" to it.first, "s" to it.second) },
                "ran" to sp.ranCommands.toList(),
                "at" to sp.createdAt,
            )
        },
    ))

    fun loadJson(raw: String?) {
        reset()
        if (raw.isNullOrBlank()) return
        runCatching {
            val o = JsonParser.parseString(raw).asJsonObject
            fun parseFrame(obj: com.google.gson.JsonObject): TopicFrame? {
                val id = obj["id"]?.takeIf { !it.isJsonNull }?.asString ?: return null
                val label = obj["label"]?.takeIf { !it.isJsonNull }?.asString ?: id
                val type = runCatching { StockOntology.EntityType.valueOf(obj["type"].asString) }.getOrDefault(StockOntology.EntityType.COMPANY)
                val q = obj["q"]?.takeIf { !it.isJsonNull }?.asString.orEmpty()
                val cmd = obj["cmd"]?.takeIf { !it.isJsonNull }?.asString
                val at = obj["at"]?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                return TopicFrame(id, label, type, q, cmd, at)
            }
            o.getAsJsonArray("stack")?.forEach { el -> parseFrame(el.asJsonObject)?.let { stack.addLast(it) } }
            o.get("detour")?.takeIf { it.isJsonObject }?.asJsonObject?.let { detourReturnTo = parseFrame(it) }
            o.get("plan")?.takeIf { it.isJsonObject }?.asJsonObject?.let { p ->
                val rem = p.getAsJsonArray("rem")?.map { it.asJsonObject }?.map { s ->
                    Planner.Step(s["t"].asString, s["c"].asString, s["n"]?.takeIf { !it.isJsonNull }?.asString, s["o"]?.takeIf { !it.isJsonNull }?.asBoolean == true)
                }.orEmpty()
                if (rem.isNotEmpty()) {
                    val done = p.getAsJsonArray("done")?.map { it.asJsonObject }?.map { it["t"].asString to it["s"].asString }.orEmpty()
                    val ran = p.getAsJsonArray("ran")?.map { it.asString }?.toSet().orEmpty()
                    suspendedPlan = SuspendedPlan(
                        p["goal"].asString, p["orig"].asString, p["eid"]?.takeIf { !it.isJsonNull }?.asString,
                        rem, done, ran, p["at"]?.takeIf { !it.isJsonNull }?.asLong ?: System.currentTimeMillis(),
                    )
                }
            }
        }
    }

    fun saveTo(file: File) {
        runCatching {
            file.parentFile?.mkdirs()
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(toJson())
            if (!tmp.renameTo(file)) { file.writeText(tmp.readText()); tmp.delete() }
        }
    }

    fun loadFrom(file: File) {
        if (file.exists()) loadJson(runCatching { file.readText() }.getOrNull()) else reset()
    }

    companion object {
        private val gson = Gson()
        private const val MAX_STACK = 8
    }
}

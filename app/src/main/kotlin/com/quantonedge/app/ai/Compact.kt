package com.quantonedge.app.ai

/**
 * Chat compaction. The on-device model has a small context, so a long thread is folded into a
 * summary the model can carry: each exchange becomes one line — the question and the first
 * sentence of the answer. Calculator answers start with the tool's exact summary, so the figures
 * that survive are the checked ones. Pure and unit-tested.
 */
object Compact {
    /** Exchanges kept in memory between compactions. */
    const val KEEP = 12
    const val SUMMARY_PROMPT = "Summarise our chat so far."
    private const val MAX_CHARS = 900
    const val SEED_MAX_CHARS = 2200

    fun summary(turns: List<ChatSession.Turn>, maxChars: Int = MAX_CHARS): String? {
        val real = realTurns(turns)
        if (real.size < 2) return null
        val lines = toLines(real)
        if (lines.isEmpty()) return null
        return formatLines(lines, maxChars)
    }

    /**
     * Emergency compaction used when the model actually overflows mid-turn: always shrinks history
     * even when only 1 turn (or a single prior summary) remains, so the retry has room to run.
     */
    fun forceCompact(turns: List<ChatSession.Turn>, maxChars: Int = 480): Pair<String?, List<ChatSession.Turn>> {
        val real = realTurns(turns)
        if (real.isEmpty()) return null to emptyList()
        val lines = toLines(real)
        if (lines.isEmpty()) return null to emptyList()
        if (real.size == 1 && real[0].user == SUMMARY_PROMPT) {
            if (lines.size <= 1) return null to emptyList()
            val shrunk = formatLines(lines.takeLast(maxOf(1, lines.size / 2)), maxChars)
            return shrunk to listOf(ChatSession.Turn(SUMMARY_PROMPT, shrunk))
        }
        val text = formatLines(lines, maxChars)
        return text to listOf(ChatSession.Turn(SUMMARY_PROMPT, text))
    }

    /**
     * Builds the seed history for a new or rebuilt conversation (engine reload, invalidate, restored
     * thread): keeps the latest [recent] exchanges verbatim and folds any older ones into a single
     * leading summary turn, strictly bounded within [maxChars] so re-seeding never blows the 4096-token window.
     */
    fun seed(turns: List<ChatSession.Turn>, recent: Int = ChatSession.SEED_TURNS, maxChars: Int = SEED_MAX_CHARS): List<ChatSession.Turn> {
        val real = realTurns(turns)
        if (real.isEmpty()) return emptyList()
        val keepCount = recent.coerceAtLeast(1)
        var older = real.dropLast(keepCount)
        var tail = real.takeLast(keepCount)

        // Ensure tail fits comfortably inside the budget, leaving space for older summary when needed.
        val tailBudget = if (older.isEmpty()) maxChars else (maxChars * 7) / 10
        val fittedTail = ArrayDeque<ChatSession.Turn>()
        var used = 0
        for (i in tail.lastIndex downTo 0) {
            val t = tail[i]
            val c = t.user.length + t.answer.length
            if (fittedTail.isEmpty() && c > tailBudget) {
                val ansCap = (tailBudget - t.user.length).coerceAtLeast(120)
                val slim = if (t.answer.length > ansCap) firstSentence(t.answer).take(ansCap) else t.answer
                fittedTail.addFirst(t.copy(answer = slim))
                used += t.user.length + slim.length
            } else if (used + c <= tailBudget) {
                fittedTail.addFirst(t)
                used += c
            } else {
                older = older + tail.subList(0, i + 1)
                break
            }
        }

        if (older.isEmpty()) return fittedTail.toList()
        val rem = maxChars - used
        if (rem < 140) return fittedTail.toList()
        val olderLines = toLines(older)
        if (olderLines.isEmpty()) return fittedTail.toList()
        val olderSummary = formatLines(olderLines, rem.coerceAtMost(MAX_CHARS))
        return listOf(ChatSession.Turn(SUMMARY_PROMPT, olderSummary)) + fittedTail
    }

    /** Rough token estimate (~4 chars/token + per-turn framing) used as fallback when token count is unavailable. */
    fun estimateTokens(turns: List<ChatSession.Turn>): Int =
        turns.sumOf { (it.user.length + it.answer.length + 3) / 4 + 12 }

    private fun realTurns(turns: List<ChatSession.Turn>) =
        turns.filter { it.answer.isNotBlank() && !it.answer.startsWith("⚠️") }

    private fun toLines(turns: List<ChatSession.Turn>): List<String> = buildList {
        for (t in turns) {
            if (t.user == SUMMARY_PROMPT) {
                t.answer.lines().map { it.trim() }
                    .filter { it.startsWith("- Asked:") }
                    .forEach { add(it) }
            } else {
                add("- Asked: ${t.user.take(90).trim()} → ${firstSentence(t.answer)}")
            }
        }
    }

    private fun formatLines(lines: List<String>, maxChars: Int): String {
        val cap = maxChars.coerceAtLeast(100)
        var keep = lines
        while (keep.size > 1 && keep.sumOf { it.length + 1 } > cap) keep = keep.drop(1)
        if (keep.size == 1 && keep[0].length > cap) keep = listOf(keep[0].take(cap - 1).trimEnd() + "…")
        val dropped = lines.size - keep.size
        return (if (dropped > 0) "($dropped earlier exchanges left out.)\n" else "") + keep.joinToString("\n")
    }

    private fun firstSentence(answer: String): String {
        val clean = answer.replace(Regex("""\s+"""), " ").replace(Regex("""[*_`>#]"""), "").trim()
        // split on sentence ends, but not inside figures like ₹1,450.00 or 12.5%
        val end = Regex("""(?<!\d)[.!?](?=\s|$)|(?<=\d)[.!?](?=\s+[A-Z]|$)""").find(clean)?.range?.last ?: (clean.length - 1)
        return clean.substring(0, minOf(end + 1, clean.length)).take(220)
    }
}

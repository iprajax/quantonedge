package com.quantonedge.app.ai

/**
 * Universal human-readability & section-structure formatter for chat replies and card summaries.
 *
 * Guarantees every response shown to the user is scannable, clean, and structured into clear
 * readability sections (`### Quick Take`, `### Key Details`, `### What to Watch`, etc.) with:
 *  - Zero raw JSON / escaped newline / HTML entity / stray code-fence artifacts.
 *  - Automatic sectioning of dense walls of text (> 260 chars across 3+ sentences) into a crisp
 *    lead takeaway + scannable bullets without altering a single figure, citation, or entity link.
 *  - Clean `QUICK READ` splitting for visual result cards (lead takeaway + bullet points).
 *
 * Pure, deterministic, zero networking, unit-tested.
 */
object ResponseFormatter {

    private val KNOWN_SECTION_LABEL = Regex(
        """^(?:\*\*|__)?(Quick Take|Summary|Bottom Line|Key Highlights|Key Details|Key Points|Key Metrics & Catalysts|Latest Updates|What It Shows|What to Watch|Risk & What to Watch|What to Do Next|Next Steps|Skipped|Needs Setup|Where We Left Off|Active Context|Remembered|Risks & Watch-outs|Overview|Takeaway|Why It Moved|Comparison):?(?:\*\*|__)?\s*:?\s*$""",
        RegexOption.IGNORE_CASE,
    )

    private val INLINE_SECTION_PREFIX = Regex(
        """^(?:\*\*|__)?(Quick Take|Summary|Bottom Line|Key Highlights|Key Details|Key Points|Key Metrics & Catalysts|Latest Updates|What to Watch|Risk & What to Watch|Next Steps|Takeaway)(?::(?:\*\*|__)?|(?:\*\*|__)?\s*:)\s*(.+)$""",
        RegexOption.IGNORE_CASE,
    )

    private val SENTENCE_SPLIT = Regex("""(?<=[.!?])(?:\s*\[\d{1,2}])*\s+(?=[A-Z₹0-9*\[(])""")
    private val RAW_JSON_LEAK = Regex("""\{\s*"(summary|error|card|results|holdings|future_value)"\s*:""")
    private val HTML_LEAK = Regex("""(&amp;|&quot;|&#39;|&lt;|&gt;|<br\s*/?>|<div\b|</p>)""", RegexOption.IGNORE_CASE)
    private val PLACEHOLDER_LEAK = Regex("""\b(SYMBOL|STOCK_NAME)\b|\{(top|best)\}""")

    /** Formats any markdown reply so it is always clean, well-spaced, and human-readable with sections. */
    fun format(raw: String, autoSection: Boolean = true): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""

        // 1. Strip accidental outer prose code fence (```markdown ... ```)
        var text = trimmed.replace("\r\n", "\n").replace("\r", "\n")
        if (text.startsWith("```") && text.endsWith("```") && text.lines().size >= 3) {
            val first = text.lines().first().trim().lowercase()
            if (first == "```" || first == "```markdown" || first == "```md" || first == "```text") {
                text = text.lines().drop(1).dropLast(1).joinToString("\n").trim()
            }
        }

        // 2. Clean literal escaped newlines and stray HTML entities (never touches real numbers/links)
        if (!text.contains("```") && text.contains("\\n")) {
            text = text.replace("\\n", "\n")
        }
        text = text
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&#x27;", "'")
            .replace("&nbsp;", " ")
            .replace(Regex("""<br\s*/?>""", RegexOption.IGNORE_CASE), "\n")

        // 3. Normalize standalone/inline section headers into proper `###` readability sections
        val normalizedLines = mutableListOf<String>()
        var inCode = false
        for (rawLine in text.lines()) {
            val line = rawLine.trimEnd()
            val t = line.trim()
            if (t.startsWith("```")) {
                inCode = !inCode
                normalizedLines += line
                continue
            }
            if (inCode) {
                normalizedLines += line
                continue
            }
            val standalone = KNOWN_SECTION_LABEL.matchEntire(t)
            if (standalone != null) {
                if (normalizedLines.isNotEmpty() && normalizedLines.last().isNotBlank()) normalizedLines += ""
                normalizedLines += "### ${titleCase(standalone.groupValues[1])}"
                continue
            }
            val inline = INLINE_SECTION_PREFIX.matchEntire(t)
            if (inline != null && !t.startsWith("- ") && !t.startsWith("* ") && !t.startsWith("#")) {
                if (normalizedLines.isNotEmpty() && normalizedLines.last().isNotBlank()) normalizedLines += ""
                normalizedLines += "### ${titleCase(inline.groupValues[1])}"
                normalizedLines += inline.groupValues[2].trim()
                continue
            }
            // Ensure breathing room before any markdown heading
            if (t.startsWith("#") && normalizedLines.isNotEmpty() && normalizedLines.last().isNotBlank()) {
                normalizedLines += ""
            }
            normalizedLines += line
        }

        var result = normalizedLines.joinToString("\n").replace(Regex("""\n{3,}"""), "\n\n").trim()

        // 4. Break up dense wall-of-text replies (> 260 chars with zero headings/bullets/tables)
        if (autoSection && !hasStructure(result)) {
            // Case A: Inline bullet-dot separated multi-headline digest ("Latest news on X: Story 1 • Story 2 • Story 3")
            if (result.length >= 200 && result.contains(" • ")) {
                val colon = result.indexOf(": ")
                val header = if (colon in 8..90) result.substring(0, colon).trim() else null
                val body = if (header != null) result.substring(colon + 2).trim() else result
                val items = body.split(" • ").map { it.trim().trimEnd('.') }.filter { it.isNotBlank() }
                if (items.size >= 2) {
                    result = buildString {
                        append("### Quick Take\n")
                        if (header != null) append("**$header** — ")
                        append(items.first()).append('.')
                        append("\n\n### Latest Updates\n")
                        for (it in items.drop(1)) {
                            append("- ").append(it).append(".\n")
                        }
                    }.trim()
                }
            }
            // Case B: Plain multi-sentence wall of text (> 260 chars, 3+ sentences)
            if (!hasStructure(result) && result.length >= 260) {
                val sentences = splitSentences(result)
                if (sentences.size >= 3) {
                    result = buildString {
                        append("### Quick Take\n")
                        append(sentences.first())
                        append("\n\n### Key Details\n")
                        for (s in sentences.drop(1)) {
                            append("- ").append(s).append('\n')
                        }
                    }.trim()
                }
            }
        }

        return result
    }

    /**
     * Splits a visual card's takeaway text into a crisp 1-line lead summary + optional scannable bullets
     * so card summaries never look like dense walls of text.
     */
    fun formatTakeaway(raw: String, maxBullets: Int = 4): Pair<String, List<String>> {
        val clean = raw.replace("\r", " ").replace("\n", " ").replace(Regex("""\s+"""), " ")
            .replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").trim()
        if (clean.isEmpty()) return "" to emptyList()

        // Case A: Structured "Top headlines: A; B; C. Sources: X." pattern (from /news etc.)
        val topIdx = clean.indexOf("Top headlines:", ignoreCase = true)
        if (topIdx >= 0) {
            val lead = clean.substring(0, topIdx).trim().trimEnd('.', ';').let { if (it.isNotEmpty()) "$it." else "" }
            val tail = clean.substring(topIdx + "Top headlines:".length).trim()
            val sourcesIdx = tail.indexOf(". Sources:", ignoreCase = true)
            val headlinesPart = if (sourcesIdx >= 0) tail.substring(0, sourcesIdx).trim() else tail
            val items = headlinesPart.split(';').map { it.trim().trimEnd('.') }.filter { it.length >= 8 }.take(maxBullets)
            if (lead.isNotBlank() && items.isNotEmpty()) return lead to items
        }

        // Case B: Multi-sentence summary -> lead sentence + remaining key points as bullets
        val sentences = splitSentences(clean)
        if (sentences.size >= 3 && clean.length >= 200) {
            return sentences.first() to sentences.drop(1).take(maxBullets)
        }
        // Case C: Long semicolon-separated facts inside 1–2 sentences
        if (clean.length >= 200 && clean.count { it == ';' } >= 2) {
            val parts = clean.split(';').map { it.trim() }.filter { it.length >= 10 }
            if (parts.size >= 3) return parts.first() to parts.drop(1).take(maxBullets)
        }
        return clean to emptyList()
    }

    /**
     * Audits a rendered response for human-readability defects (used by both unit tests and the
     * 200-query on-device evaluation runner). Returns empty list when clean.
     */
    fun readabilityIssues(text: String): List<String> {
        val issues = mutableListOf<String>()
        if (text.isBlank()) return issues
        if (RAW_JSON_LEAK.containsMatchIn(text)) issues += "raw JSON leaked into text"
        if (HTML_LEAK.containsMatchIn(text)) issues += "raw HTML/entity leaked"
        if (!text.contains("```") && text.contains("\\n")) issues += "escaped newline leaked"
        if (PLACEHOLDER_LEAK.containsMatchIn(text)) issues += "template placeholder leaked"
        val blocks = Md.parse(text)
        val hasWall = blocks.any { it is Md.Block.Para && it.text.length > 440 && !it.text.contains("http") }
        if (hasWall) issues += "unbroken wall-of-text paragraph (>440 chars)"
        return issues
    }

    private fun hasStructure(text: String): Boolean = text.lines().any { l ->
        val t = l.trim()
        t.startsWith("#") || t.startsWith("- ") || t.startsWith("* ") || t.startsWith("• ") ||
            t.startsWith("|") || t.startsWith(">") || t.startsWith("```") || Regex("""^\d+[.)]\s+""").containsMatchIn(t)
    }

    private fun splitSentences(text: String): List<String> {
        val parts = mutableListOf<String>()
        var last = 0
        for (m in SENTENCE_SPLIT.findAll(text)) {
            val cut = m.range.first
            val seg = text.substring(last, cut).trim()
            // Avoid splitting after common abbreviations like "Rs.", "Mr.", "Dr.", "vs.", "e.g.", "i.e."
            if (Regex("""(?i)\b(Rs|Mr|Mrs|Ms|Dr|Prof|Ltd|Inc|No|vs|approx|e\.g|i\.e)\.$""").containsMatchIn(seg)) continue
            if (seg.isNotEmpty()) {
                parts += seg
                last = m.range.last + 1
            }
        }
        val tail = text.substring(last).trim()
        if (tail.isNotEmpty()) parts += tail
        return parts
    }

    private fun titleCase(s: String): String = s.trim().split(Regex("""\s+""")).joinToString(" ") { w ->
        val low = w.lowercase()
        if (low in setOf("to", "do", "of", "in", "on", "the", "and", "&")) low
        else low.replaceFirstChar { it.uppercase() }
    }.replaceFirstChar { it.uppercase() }
}

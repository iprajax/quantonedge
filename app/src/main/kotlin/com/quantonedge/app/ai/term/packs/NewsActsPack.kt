package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.StockOntology
import com.quantonedge.app.ai.Tickers
import com.quantonedge.app.ai.data.EventActs
import com.quantonedge.app.ai.data.EventActs.Act
import com.quantonedge.app.ai.data.EventActs.Group as Kind
import com.quantonedge.app.ai.data.News
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Feeds
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.NewsRead
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The live business news read as what companies are doing: every headline sorted into an act by [EventActs] and linked to the companies it names. */
object NewsActsPack : Pack {
    override val name = "News as company acts"
    override val features: List<Feature> = listOf(
        NewsActsActs, NewsActsMap, NewsActsDeals, NewsActsBuzz, NewsActsTone, NewsActsRiver, NewsActsWhat, NewsActsPulse, NewsActsWho,
    )
}

/** Shared by the pack: the feeds → headlines with an act, a tone, the outlets that carried them and the listed companies they name. */
internal object NewsActsRead {
    val IST: ZoneId = ZoneId.of("Asia/Kolkata")
    private val STAMP = DateTimeFormatter.ofPattern("EEE d MMM HH:mm", Locale.ENGLISH)
    private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    const val NO_FEEDS = "Couldn't reach the news feeds just now (Economic Times, Mint, Business Standard, BusinessLine, CNBC-TV18). Check that web access is on and try again."
    const val LINKING = "Headlines come from the public RSS feeds of Economic Times, Mint, Business Standard, BusinessLine and CNBC-TV18; the same story from several outlets is folded into one. " +
        "Each headline is sorted into an act (acquisition, stake sale, QIP, resignation, order win…) by the app's fixed keyword rules, with no model. Companies are linked from the headline " +
        "alone: a full NSE company name, a two-word name unique to one company, a common short form (RIL, SBI, L&T) or the NSE symbol in capitals. Tone is a finance word count on the headline, not a judgement."

    data class Head(
        val title: String, val link: String, val source: String, val outlets: List<String>, val at: ZonedDateTime?, val tone: Int,
        val acts: List<Act>, val symbols: List<String>, val others: List<String>,
    ) {
        val act get() = acts.first()
        /** A company act: the rules found an act and the headline names a company. */
        val isAct get() = act != Act.OTHER && act != Act.ROUTINE && (symbols.isNotEmpty() || others.isNotEmpty())
        val who get() = symbols.firstOrNull() ?: others.firstOrNull() ?: "—"
    }

    class Wire(val heads: List<Head>, val names: Map<String, String>, val linker: Linker) {
        val acts get() = heads.filter { it.isAct }
        val outlets get() = heads.flatMap { it.outlets }.distinct()
        fun span(): String {
            val at = heads.mapNotNull { it.at }
            return if (at.isEmpty()) "" else "${stamp(at.min())} → ${stamp(at.max())}"
        }
    }

    suspend fun wire(f: Fetch): Wire? {
        val names = f.names()
        val stories = NewsRead.stories(f, 400)
        if (stories.isEmpty()) return null
        val linker = Linker(names)
        return Wire(stories.map { head(it, linker) }, names, linker)
    }

    fun head(s: News.Story, linker: Linker): Head {
        val t = s.item.title.replace("\u200b", "").trim()
        val others = StockOntology.findInText(t).map { it.entity }.filter { it.type == StockOntology.EntityType.IPO || it.type == StockOntology.EntityType.COMPANY }.map { it.shortName }.distinct()
        return Head(t, s.item.link, s.item.source, (listOf(s.item.source) + s.also).distinct(), s.item.published?.atZone(IST), s.tone,
            EventActs.classifyAll(t), linker.link(t), others)
    }

    fun stamp(t: ZonedDateTime) = t.format(STAMP)
    fun day(t: ZonedDateTime) = t.format(DAY)

    /** Short lane / column names for the act groups (the full names are in the legends and tips). */
    fun short(k: Kind) = when (k) {
        Kind.DEALS -> "Deals"; Kind.CAPITAL -> "Capital"; Kind.PAYOUT -> "Payouts"; Kind.PEOPLE -> "People"
        Kind.BUSINESS -> "Business"; Kind.NUMBERS -> "Numbers"; Kind.COMPLIANCE -> "Legal"; Kind.ROUTINE -> "Routine"
    }
    /** One short word per act, to print inside a small bubble (the full name is in the tip and the table). */
    fun word(a: Act) = when (a) {
        Act.ACQUISITION -> "Acquire"; Act.MERGER -> "Merger"; Act.STAKE_SALE -> "Sell-down"; Act.STAKE_BUY -> "Stake buy"; Act.BLOCK_DEAL -> "Block"
        Act.OPEN_OFFER -> "Offer"; Act.QIP -> "QIP"; Act.PREFERENTIAL -> "Pref"; Act.RIGHTS_ISSUE -> "Rights"; Act.DEBT_RAISE -> "Debt"; Act.FUND_RAISE -> "Funds"
        Act.IPO -> "IPO"; Act.DIVIDEND -> "Dividend"; Act.BUYBACK -> "Buyback"; Act.BONUS_SPLIT -> "Split"; Act.RESIGNATION -> "Exit"; Act.APPOINTMENT -> "Hire"
        Act.AUDITOR -> "Auditor"; Act.ORDER_WIN -> "Orders"; Act.PARTNERSHIP -> "Pact"; Act.EXPANSION -> "Capex"; Act.PRODUCT -> "Launch"; Act.CLOSURE -> "Halt"
        Act.RESULTS -> "Results"; Act.GUIDANCE -> "Outlook"; Act.RATING -> "Rating"; Act.ANALYST_MEET -> "Meet"; Act.REGULATORY -> "Regulator"
        Act.LITIGATION -> "Legal"; Act.PLEDGE -> "Pledge"; Act.INSOLVENCY -> "Default"; Act.INSIDER -> "Insider"; Act.BOARD_MEETING -> "Board"
        Act.SHAREHOLDER_MEET -> "AGM"; Act.ROUTINE -> "Routine"; Act.OTHER -> "Other"
    }
    /** Six letters at most, for matrix columns. */
    fun tiny(k: Kind) = when (k) {
        Kind.DEALS -> "Deals"; Kind.CAPITAL -> "Raise"; Kind.PAYOUT -> "Payout"; Kind.PEOPLE -> "People"
        Kind.BUSINESS -> "Ops"; Kind.NUMBERS -> "Nums"; Kind.COMPLIANCE -> "Legal"; Kind.ROUTINE -> "Filing"
    }
    fun colour(k: Kind) = when (k) {
        Kind.DEALS -> "violet"; Kind.CAPITAL -> "blue"; Kind.PAYOUT -> "pink"; Kind.PEOPLE -> "muted"
        Kind.BUSINESS -> "green"; Kind.NUMBERS -> "dim"; Kind.COMPLIANCE -> "saffron"; Kind.ROUTINE -> "dim"
    }
    /** "ET", "Mint", "BS", "BL", "TV18" — four letters at most, for narrow columns. */
    fun code(outlet: String) = when {
        ' ' in outlet -> outlet.split(' ').joinToString("") { it.take(1) }.uppercase()
        '-' in outlet -> outlet.substringAfter('-')
        outlet.count { it.isUpperCase() } >= 2 -> outlet.filter { it.isUpperCase() }
        else -> outlet
    }
    fun cut(s: String, n: Int) = if (s.length <= n) s else s.take(n - 1).trimEnd() + "…"
    fun sign(v: Int) = if (v > 0) "+$v" else if (v < 0) "−${-v}" else "0"
    fun toneWord(t: Int) = when { t > 0 -> "upbeat"; t < 0 -> "downbeat"; else -> "neutral" }
    val SOURCES = Feeds.NEWS.map { it.name }.toTypedArray()

    /** symbol → the NSE sector index it belongs to (the first in NSE's own sector list), from the phone's sector members. */
    suspend fun sectors(f: Fetch): Map<String, Sectors.Sector> {
        val members = f.sectors()?.members ?: return emptyMap()
        val out = HashMap<String, Sectors.Sector>()
        for (s in Sectors.ALL) members[s.index]?.forEach { out.putIfAbsent(it, s) }
        return out
    }

    /**
     * Links a headline to the NSE companies it names, from the headline's words only. A phrase is a company's full name,
     * its name without the legal words (News.key), its first two words when no other company starts the same way, a
     * newsroom short form ([News.ALIASES]) or its symbol written in capitals. A one-word name must be capitalised and must
     * not run into another capitalised word ("Adani Green" is not Adani Enterprises), and the longest phrase wins.
     */
    class Linker(names: Map<String, String>) {
        private class Phrase(val words: List<String>, val sym: String, val weak: Boolean)
        private val first = HashMap<String, MutableList<Phrase>>()
        private val words = HashMap<String, Set<String>>()
        private val symbols = names.keys

        init {
            val bySym = HashMap<List<String>, MutableSet<String>>()
            val strong = HashSet<List<String>>()
            val full = names.mapValues { (_, n) -> toks(n).filter { it !in LEGAL } }
            fun add(p: List<String>, s: String, sure: Boolean) {
                if (p.isEmpty() || p.last() in JOIN || p.joinToString(" ").length < 3) return
                bySym.getOrPut(p) { HashSet() } += s
                if (sure && p.size > 1) strong += p
            }
            for ((s, n) in names) {
                words[s] = toks(n).toSet()
                add(full.getValue(s), s, true); add(toks(News.key(n)), s, true)
                full.getValue(s).takeIf { it.size >= 3 && it[0].length >= 3 && it[1].length >= 3 && it[0] !in JOIN && it[1] !in JOIN }?.let { add(it.take(2), s, false) }
            }
            val phrases = bySym.filterValues { it.size == 1 }.mapValues { Phrase(it.key, it.value.first(), it.key !in strong) }.toMutableMap()
            News.ALIASES.forEach { (a, s) -> if (s in names) toks(a).let { phrases[it] = Phrase(it, s, it.size == 1) } }
            for (p in phrases.values) if (p.sym !in Tickers.STOP) first.getOrPut(p.words[0]) { mutableListOf() } += p
        }

        fun link(text: String): List<String> {
            val t = TOKEN.findAll(text).toList()
            val low = t.map { it.value.lowercase() }
            data class Hit(val a: Int, val b: Int, val sym: String)
            val hits = mutableListOf<Hit>()
            fun gap(i: Int) = text.substring(t[i - 1].range.last + 1, t[i].range.first)
            fun cap(i: Int) = t[i].value[0].isUpperCase()
            for (i in t.indices) {
                if (t[i].value in symbols && t[i].value.length >= 3 && t[i].value.all { it.isUpperCase() || it.isDigit() || it == '&' } &&
                    t[i].value !in Tickers.STOP && t[i].value !in Tickers.EVERYDAY) hits += Hit(i, i + 1, t[i].value)
                for (p in first[low[i]].orEmpty()) {
                    val end = i + p.words.size
                    if (end > t.size || p.words.indices.any { low[i + it] != p.words[it] }) continue
                    if (p.weak) {
                        // a name, not a word: capitalised, not hyphenated into another word, not run into a different capitalised name
                        if (!cap(i) || p.sym in Tickers.EVERYDAY) continue
                        if ((i > 0 && gap(i).endsWith("-")) || (end < t.size && gap(end).startsWith("-"))) continue
                        val ok = words[p.sym].orEmpty() + NEXT_OK
                        if (end < t.size && gap(end).isBlank() && cap(end) && low[end] !in ok) continue
                        if (i > 1 && gap(i).isBlank() && cap(i - 1) && low[i - 1] !in ok) continue
                    }
                    hits += Hit(i, end, p.sym)
                }
            }
            val kept = mutableListOf<Hit>()
            for (h in hits.sortedWith(compareByDescending<Hit> { it.b - it.a }.thenBy { it.a })) if (kept.none { h.a < it.b && it.a < h.b }) kept += h
            return kept.sortedBy { it.a }.map { it.sym }.distinct()
        }

        private companion object {
            val TOKEN = Regex("""[A-Za-z0-9&]+""")
            val LEGAL = setOf("limited", "ltd", "the", "pvt", "private")
            val JOIN = setOf("of", "and", "&", "the", "for", "in", "on", "a", "an")
            val NEXT_OK = setOf("group", "shares", "share", "stock", "stocks", "s", "ltd", "limited")
            fun toks(s: String) = TOKEN.findAll(s.lowercase()).map { it.value }.toList()
        }
    }

    /** A deal a headline names both sides of: [from] acts on [to] (buys a stake in, acquires, invests in, signs with). */
    data class Deal(val from: String, val to: String, val fromSym: String?, val toSym: String?, val act: Act, val head: Head) {
        val amount get() = EventActs.amountCr(head.title)
        val stake get() = EventActs.stakePct(head.title)
    }

    private const val NAME = """([A-Z0-9][\w&.'’-]*(?:\s+(?:[A-Z0-9&][\w&.'’-]*|of|and))*)"""
    private const val QUAL = """(?:\s+(?:subsidiary|arm|unit|parent|promoters?))?"""
    /** (pattern, whether the first name is the actor) — wording that names both sides of a deal. */
    private val DEAL_WORDS: List<Pair<Regex, Boolean>> = listOf(
        """$NAME$QUAL\s+(?i:raises|hikes|increases|ups|picks up|buys|acquires|pares|trims|cuts|sells|offloads|divests|reduces)\s+(?:[^,;:]{0,30}?\s)?(?i:stake|shareholding|holding)\s+in\s+$NAME""" to true,
        """$NAME$QUAL\s+(?i:to acquire|acquires|acquired|completes acquisition of|completes the acquisition of|to buy|buys|takes over|to take over)\s+$NAME""" to true,
        """$NAME$QUAL\s+(?i:to invest|invests|invested|to infuse|infuses)\s+[^,;:]{0,40}?\s(?i:in|into)\s+$NAME""" to true,
        """$NAME$QUAL\s+(?i:to raise|raises|raised)\s+[^,;:]{0,40}?\s(?i:from)\s+$NAME""" to false,
        """$NAME\s+(?i:gets|receives|secures)\s+[^,;:]{0,30}?(?i:nod|approval)\s+for\s+$NAME\s+(?i:to acquire|to buy|to pick up|to invest)""" to false,
        """$NAME$QUAL\s+(?i:signs|inks|enters into|forms)\s+(?:[^,;:]{0,45}?\s)?(?i:mou|pact|deal|agreement|ppa|partnership|joint venture|jv|alliance)\s+(?i:with)\s+$NAME""" to true,
        """$NAME$QUAL\s+(?i:partners|ties up|teams up|joins hands|collaborates)\s+(?i:with)\s+$NAME""" to true,
        """$NAME$QUAL\s+(?i:to merge with|merges with|to amalgamate with)\s+$NAME""" to true,
        """$NAME$QUAL\s+(?i:to sell|sells|sold)\s+[^,;:]{0,40}?\s(?i:to)\s+$NAME""" to true,
    ).map { (p, actor) -> Regex(p) to actor }
    private val DEAL_ACTS = setOf(Act.ACQUISITION, Act.MERGER, Act.STAKE_SALE, Act.STAKE_BUY, Act.OPEN_OFFER, Act.BLOCK_DEAL, Act.PREFERENTIAL, Act.FUND_RAISE, Act.QIP, Act.PARTNERSHIP)

    fun deal(h: Head, linker: Linker): Deal? {
        val act = h.acts.firstOrNull { it in DEAL_ACTS } ?: return null
        for ((re, actor) in DEAL_WORDS) {
            val m = re.find(h.title) ?: continue
            val a = party(m.groupValues[1]); val b = party(m.groupValues[2])
            if (a.isEmpty() || b.isEmpty() || a.equals(b, true)) continue
            val (from, to) = if (actor) a to b else b to a
            return Deal(from, to, linker.link(from).firstOrNull(), linker.link(to).firstOrNull(), act, h)
        }
        return null
    }

    private fun party(s: String) = s.trim().replace(Regex("""(\s+(of|and))+$"""), "").trim(' ', '.', '’', '\'')
}

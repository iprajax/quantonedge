package com.quantonedge.app.ai

import android.content.Context
import com.google.gson.Gson
import com.google.gson.JsonParser
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Persistent on-device Stock & Market Ontology ("entity graph as memory"):
 *  - Knows listed NSE equities (synced from MarketPack + Kite), corporate renames/aliases
 *    (Tata Motors ↔ TMPV/TATAMOTORS, Zomato ↔ ETERNAL, RIL ↔ RELIANCE, etc.), NSE sectors,
 *    indices, and major Indian IPO / unlisted companies (Atomberg, Zepto, NSDL, Lenskart, etc.)
 *    together with their sector and listed NSE peers.
 *  - Automatically realizes & persists newly discovered stocks, IPOs, GMPs, prices, and queried
 *    companies from tool results into private on-device storage (`filesDir/ontology.json`).
 *  - Powers fuzzy/space-insensitive entity resolution ("atom berg" → Atomberg Technologies),
 *    clickable typed entity hyperlinks across every reply/card, ontology-aware planning,
 *    hyper-relevant follow-up pills, and compact entity context injection for Gemma 4.
 *
 * Pure on-device memory — zero networking, never leaves the phone.
 */
object StockOntology {

    enum class EntityType(val label: String) {
        STOCK("Stock"),
        IPO("IPO"),
        COMPANY("Company"),
        SECTOR("Sector"),
        INDEX("Index"),
    }

    data class Entity(
        val id: String,
        val type: EntityType,
        val name: String,
        val symbol: String? = null,
        val aliases: List<String> = emptyList(),
        val sector: String? = null,
        val peers: List<String> = emptyList(),
        val status: String = "",
        val note: String = "",
        val holding: Boolean = false,
        val updatedAt: Long = 0L,
        val seenCount: Int = 0,
        /** True when the entity was learned/updated dynamically during use and should be persisted. */
        val realized: Boolean = false,
    ) {
        /** Best query label to display or pass to tools (NSE symbol for listed stocks, canonical name otherwise). */
        val queryTerm: String get() = symbol ?: name
        /** Short readable name without corporate boilerplate ("Limited", "Technologies", "India"). */
        val shortName: String get() = name
            .replace(Regex("""\b(Limited|Ltd\.?|Private|Pvt\.?|Technologies|Industries|Enterprises|Corporation|Corp\.?)\b""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""\s+"""), " ").trim().ifBlank { name }
    }

    data class Mention(val range: IntRange, val entity: Entity)

    private val gson = Gson()
    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "quantonedge-ontology").apply { isDaemon = true } }

    /** Master entity map: canonical ID -> Entity. */
    private val entities = ConcurrentHashMap<String, Entity>()
    val size: Int get() = entities.size
    /** Normalized phrase ("tata motors", "atom berg") -> canonical ID. */
    private val byNorm = ConcurrentHashMap<String, String>()
    /** Spaceless compact key ("tatamotors", "atomberg") -> canonical ID. */
    private val byCompact = ConcurrentHashMap<String, String>()
    /** Exact uppercase NSE symbol -> canonical ID. */
    private val bySymbol = ConcurrentHashMap<String, String>()
    /** Multi-word / case-aware phrase table for fast inline linkification (longest phrases first). */
    @Volatile private var phraseIndex: List<Pair<String, String>> = emptyList()
    @Volatile private var phraseDirty = true
    @Volatile private var storeFile: File? = null
    @Volatile private var seeded = false

    /** Lowercase words that are common English / finance words and must NEVER linkify in free prose on their own. */
    private val AMBIGUOUS_SINGLE = setOf(
        "it", "auto", "bank", "banks", "metal", "metals", "media", "energy", "oil", "gas", "realty", "infra",
        "pharma", "power", "steel", "gold", "silver", "credit", "cred", "boat", "grow", "watch", "alert",
        "idea", "page", "star", "sun", "titan", "delta", "metro", "prime", "first", "hero", "force", "blue",
        "green", "red", "white", "black", "india", "indian", "global", "national", "united", "state", "central",
        "general", "modern", "smart", "royal", "supreme", "advance", "premier", "standard", "vision", "world",
        "future", "capital", "finance", "markets", "market", "stock", "stocks", "share", "shares", "price",
        "news", "today", "latest", "chart", "report", "plan", "brief", "health", "trend", "score", "risk",
        "nse", "bse", "ipo", "gmp", "sip", "fd", "pe", "pb", "roe", "fii", "dii", "etf", "rbi", "sebi",
        "nifty", "sensex", "vix", "fmcg", "psu", "itc", "bel", "hal", "sbi", "tcs", "ril", "hul", "lt",
        "ongc", "ntpc", "bhel", "coal", "rail", "solar", "cement", "paints", "motors", "hotel", "hotels",
    )

    /** Generic terms that should NOT be auto-realized as ad-hoc companies when queried. */
    private val NON_ENTITY_WORDS = setOf(
        "market", "markets", "stock", "stocks", "share", "shares", "today", "tomorrow", "week", "month",
        "year", "latest", "news", "headlines", "india", "indian", "portfolio", "holdings", "mutual", "fund",
        "funds", "sip", "tax", "fd", "gold", "silver", "crypto", "bitcoin", "nifty", "sensex", "ipo", "ipos",
        "gmp", "calendar", "results", "earnings", "dividend", "dividends", "split", "bonus", "sebi", "rbi",
        "fii", "dii", "sector", "sectors", "strategy", "strategies", "screen", "screens", "help", "setup",
        "memory", "alert", "alerts", "price", "quote", "chart", "economy", "inflation", "gdp", "budget",
        "what", "why", "how", "when", "where", "which", "who", "best", "top", "good", "bad", "buy", "sell",
    )

    init {
        ensureSeeded()
    }

    fun ensureSeeded() {
        if (seeded) return
        synchronized(this) {
            if (seeded) return
            seedBuiltIn()
            rebuildPhraseIndex()
            seeded = true
        }
    }

    /** Attaches local file persistence and loads previously realized entities from `filesDir/ontology.json`. */
    fun init(ctx: Context) {
        ensureSeeded()
        val f = File(ctx.applicationContext.filesDir, "ontology.json")
        if (storeFile?.absolutePath == f.absolutePath) return
        storeFile = f
        loadFromDisk(f)
    }

    /** Clears dynamic/realized state and re-seeds defaults (primarily for deterministic unit tests). */
    fun resetForTest() {
        synchronized(this) {
            entities.clear(); byNorm.clear(); byCompact.clear(); bySymbol.clear()
            storeFile = null; seeded = false
            seedBuiltIn()
            rebuildPhraseIndex()
            seeded = true
        }
    }

    // --------------------------------------------------------- normalization

    fun norm(s: String): String = s.lowercase()
        .replace('’', '\'').replace('‘', '\'')
        .replace("'s", "")
        .replace(Regex("""[^a-z0-9&+\- ]"""), " ")
        .replace(Regex("""\s+"""), " ").trim()

    fun compact(s: String): String = norm(s).replace(" ", "").replace("-", "")

    private fun stripCorp(s: String): String = norm(s)
        .replace(Regex("""\b(limited|ltd|private|pvt|corporation|corp|company|co|india|ind|industries|inds|enterprises|technologies|tech|holdings|the)\b"""), " ")
        .replace(Regex("""\s+"""), " ").trim()

    // --------------------------------------------------------- registration

    private fun register(e: Entity, overwrite: Boolean = false) {
        val existing = entities[e.id]
        val merged = if (existing == null || overwrite) e else existing.copy(
            type = if (existing.type == EntityType.STOCK) EntityType.STOCK else if (e.type == EntityType.IPO) EntityType.IPO else existing.type,
            name = if (e.name.length > existing.name.length && existing.name == existing.id) e.name else existing.name,
            symbol = existing.symbol ?: e.symbol,
            aliases = (existing.aliases + e.aliases).map(::norm).filter { it.isNotBlank() }.distinct(),
            sector = existing.sector ?: e.sector,
            peers = (existing.peers + e.peers).distinct().take(8),
            status = e.status.ifBlank { existing.status },
            note = e.note.ifBlank { existing.note },
            holding = existing.holding || e.holding,
            updatedAt = maxOf(existing.updatedAt, e.updatedAt),
            seenCount = maxOf(existing.seenCount, e.seenCount),
            realized = existing.realized || e.realized,
        )
        entities[merged.id] = merged
        val isStub = merged.name.equals(merged.id, true) && merged.sector == null && merged.peers.isEmpty()
        fun bind(map: ConcurrentHashMap<String, String>, key: String) {
            if (!isStub) {
                map[key] = merged.id
            } else {
                map.putIfAbsent(key, merged.id)
            }
        }
        merged.symbol?.uppercase()?.let { sym ->
            bind(bySymbol, sym)
            byNorm.putIfAbsent(norm(sym), merged.id)
            byCompact.putIfAbsent(compact(sym), merged.id)
        }
        val keys = buildList {
            add(merged.name)
            add(merged.shortName)
            addAll(merged.aliases)
        }
        for (raw in keys) {
            val n = norm(raw)
            if (n.length >= 2) bind(byNorm, n)
            val c = compact(raw)
            if (c.length >= 3) bind(byCompact, c)
        }
        phraseDirty = true
    }

    /**
     * Merges the phone's full NSE equity list, official sector memberships, Kite holdings, and watched
     * symbols into the ontology. Resolves corporate renames (e.g. Tata Motors -> TMPV or TATAMOTORS,
     * Zomato -> ETERNAL) to whichever symbol actually exists in the live NSE list.
     */
    fun syncMarket(
        names: Map<String, String>,
        sectors: Map<String, List<String>> = emptyMap(),
        holdings: Collection<String> = emptyList(),
        watched: Collection<String> = emptyList(),
    ) {
        ensureSeeded()
        val holdSet = holdings.map { it.trim().uppercase() }.filter { it.isNotBlank() }.toSet()
        // Map each symbol to its primary sector from NSE's official sector index list.
        val symSector = HashMap<String, String>()
        for ((secName, members) in sectors) {
            val cleanSec = secName.removePrefix("Nifty ").trim()
            if (cleanSec.equals("50", true) || cleanSec.equals("Next 50", true)) continue
            for (m in members) symSector.putIfAbsent(m.uppercase(), cleanSec)
            // Also register sector members on our SECTOR node
            val secId = resolve(cleanSec)?.takeIf { it.type == EntityType.SECTOR }?.id
                ?: "SECTOR:${compact(cleanSec).uppercase()}"
            if (members.isNotEmpty()) {
                val existing = entities[secId]
                if (existing != null) {
                    register(existing.copy(peers = (existing.peers + members.map { it.uppercase() }).distinct().take(12)), overwrite = true)
                } else {
                    register(Entity(secId, EntityType.SECTOR, cleanSec, aliases = listOf(norm(cleanSec), norm("$cleanSec sector"), norm("$cleanSec stocks")), peers = members.take(12), status = "SECTOR"))
                }
            }
        }

        // Reconcile known corporate symbol renames/demergers against the live NSE universe on this phone
        if (names.isNotEmpty()) {
            if ("TMPV" in names && "TATAMOTORS" !in names) {
                register(Entity("TMPV", EntityType.STOCK, names["TMPV"] ?: "Tata Motors Passenger Vehicles", symbol = "TMPV", sector = "Auto", peers = listOf("M&M", "MARUTI", "EICHERMOT", "BAJAJ-AUTO"), aliases = listOf("tata motors", "tatamotors", "tmpv", "tata motors pv"), status = "LISTED"), overwrite = true)
                rebindAlias("tata motors", "TMPV"); rebindAlias("tatamotors", "TMPV"); bySymbol["TATAMOTORS"] = "TMPV"
            } else if ("TATAMOTORS" in names && "TMPV" !in names) {
                rebindAlias("tata motors", "TATAMOTORS"); rebindAlias("tmpv", "TATAMOTORS")
            }
            if ("ETERNAL" in names && "ZOMATO" !in names) {
                rebindAlias("zomato", "ETERNAL")
            }
        }

        // Register all NSE equities from MarketPack (fast, ~2,000 entries take <15 ms)
        val firstCounts = names.values.map { stripCorp(it).substringBefore(' ') }.groupingBy { it }.eachCount()
        for ((rawSym, rawName) in names) {
            val sym = rawSym.trim().uppercase(); if (sym.isBlank()) continue
            val cleanName = rawName.trim().ifBlank { sym }
            val existing = entities[sym]
            val sec = symSector[sym] ?: existing?.sector
            val stripped = stripCorp(cleanName)
            val first = stripped.substringBefore(' ')
            val extraAliases = buildList {
                if (stripped.length >= 4) add(stripped)
                if (first.length >= 6 && firstCounts[first] == 1 && first !in AMBIGUOUS_SINGLE) add(first)
            }
            if (existing != null) {
                register(existing.copy(
                    name = if (existing.name == sym) cleanName else existing.name,
                    symbol = sym,
                    sector = sec,
                    holding = sym in holdSet || existing.holding,
                    aliases = (existing.aliases + extraAliases).distinct(),
                ), overwrite = true)
            } else {
                register(Entity(
                    id = sym, type = EntityType.STOCK, name = cleanName, symbol = sym,
                    aliases = extraAliases, sector = sec, status = "LISTED", holding = sym in holdSet,
                ))
            }
        }
        for (h in holdSet) {
            val cur = entities[h]
            if (cur != null) register(cur.copy(holding = true), overwrite = true)
            else register(Entity(h, EntityType.STOCK, h, symbol = h, status = "LISTED", holding = true))
        }
        for (w in watched) {
            val sym = w.trim().uppercase()
            if (sym.length in 2..16 && sym !in Tickers.STOP && Regex("""^[A-Z][A-Z0-9&\-]+$""").matches(sym)) {
                // Never create a duplicate stub when the token already resolves to a known alias (e.g. INFOSYS -> INFY)
                // or when the official NSE list is loaded and does not contain that symbol.
                if (resolve(sym) == null && (names.isEmpty() || sym in names)) {
                    register(Entity(sym, EntityType.STOCK, sym, symbol = sym, status = "LISTED"))
                }
            }
        }
        rebuildPhraseIndex()
    }

    private fun rebindAlias(alias: String, targetSym: String) {
        val id = bySymbol[targetSym] ?: targetSym
        byNorm[norm(alias)] = id
        byCompact[compact(alias)] = id
    }

    // --------------------------------------------------------- resolution

    /**
     * Resolves a user string ("atom berg", "Tata Motors", "@INFY", "PSU Banks", "Nifty 50", "zomato")
     * to a typed [Entity], or null if unrecognized.
     */
    fun resolve(raw: String?): Entity? {
        ensureSeeded()
        val q = raw?.trim()?.removePrefix("@")?.removePrefix("★")?.trim()?.trimEnd('?', '!', '.', ',')?.trim()
        if (q.isNullOrBlank()) return null
        val up = q.uppercase()
        bySymbol[up]?.let { entities[it] }?.let { return it }
        val n = norm(q)
        if (n.isEmpty()) return null
        byNorm[n]?.let { entities[it] }?.let { return it }
        val c = compact(q)
        if (c.length >= 3) byCompact[c]?.let { entities[it] }?.let { return it }
        val stripped = stripCorp(q)
        if (stripped.length >= 3) {
            byNorm[stripped]?.let { entities[it] }?.let { return it }
            byCompact[compact(stripped)]?.let { entities[it] }?.let { return it }
        }
        // Strip trailing category qualifiers like "ipo", "stock", "shares", "share", "sector", "news"
        val base = n.replace(Regex("""\b(ipo|gmp|stock|stocks|share|shares|sector|index|news|price|chart|ltd|limited)\b"""), " ")
            .replace(Regex("""\s+"""), " ").trim()
        if (base.length >= 3 && base != n) {
            byNorm[base]?.let { entities[it] }?.let { return it }
            byCompact[compact(base)]?.let { entities[it] }?.let { return it }
        }
        // Prefix fallback for longer company names ("bajaj fin" -> BAJFINANCE, "dr reddy" -> DRREDDY)
        if (base.length >= 5) {
            val hit = byNorm.entries
                .filter { (k, _) -> k.startsWith("$base ") || (base.length >= 6 && k.startsWith(base)) }
                .minByOrNull { it.key.length }
            if (hit != null) return entities[hit.value]
        }
        return null
    }

    /** Returns an entity's listed NSE peers (from explicit peers or from its sector constituents). */
    fun peersOf(e: Entity, limit: Int = 5): List<String> {
        ensureSeeded()
        val out = LinkedHashSet<String>()
        e.peers.forEach { if (it != e.symbol) out += it }
        if (out.size < limit && !e.sector.isNullOrBlank()) {
            val sec = resolve(e.sector)
            sec?.peers?.forEach { if (it != e.symbol) out += it }
            if (out.size < limit) {
                entities.values.asSequence()
                    .filter { it.type == EntityType.STOCK && it.symbol != null && it.symbol != e.symbol && it.sector.equals(e.sector, true) }
                    .take(limit).forEach { out += it.symbol!! }
            }
        }
        return out.take(limit)
    }

    /** All currently known entities (for inspection, memory screen, tests). */
    fun all(): List<Entity> { ensureSeeded(); return entities.values.toList() }

    /** All realized (learned/remembered) entities, newest first. */
    fun realized(): List<Entity> {
        ensureSeeded()
        return entities.values.filter { it.realized }.sortedByDescending { it.updatedAt }
    }

    // --------------------------------------------------------- entity realization (learning)

    /**
     * Realizes (learns or updates) a company/IPO/stock in the on-device ontology and persists it.
     * For example, when the user asks about "Atomberg" or an IPO appears in /ipo or /gmp, it becomes
     * a first-class tappable entity remembered across conversations.
     */
    fun realize(
        name: String,
        type: EntityType,
        symbol: String? = null,
        sector: String? = null,
        peers: List<String> = emptyList(),
        status: String = "",
        note: String = "",
        extraAliases: List<String> = emptyList(),
    ): Entity? {
        ensureSeeded()
        val clean = name.trim().replace(Regex("""\s+"""), " ")
        if (clean.length < 2 || norm(clean) in NON_ENTITY_WORDS) return null
        val existing = resolve(symbol ?: clean) ?: resolve(clean)
        val now = System.currentTimeMillis()
        val id = existing?.id ?: symbol?.uppercase() ?: compact(clean).uppercase().take(24)
        if (id.length < 2) return null
        val short = clean.replace(Regex("""\b(Limited|Ltd\.?|Private|Pvt\.?|IPO|India)\b""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""\s+"""), " ").trim()
        val aliases = buildList {
            add(norm(clean))
            if (short.length >= 3) add(norm(short))
            val words = short.split(' ').filter { it.isNotBlank() }
            if (words.size >= 2) add(norm(words.take(2).joinToString(" ")))
            addAll(extraAliases.map(::norm))
        }.filter { it.length >= 3 && it !in NON_ENTITY_WORDS }.distinct()

        val next = if (existing != null) {
            existing.copy(
                type = when {
                    existing.type == EntityType.STOCK -> EntityType.STOCK
                    type == EntityType.IPO -> EntityType.IPO
                    else -> existing.type
                },
                symbol = existing.symbol ?: symbol?.uppercase(),
                aliases = (existing.aliases + aliases).distinct(),
                sector = existing.sector ?: sector,
                peers = (existing.peers + peers).distinct().take(8),
                status = status.ifBlank { existing.status },
                note = note.ifBlank { existing.note },
                updatedAt = now,
                seenCount = existing.seenCount + 1,
                realized = true,
            )
        } else {
            Entity(
                id = id,
                type = type,
                name = clean,
                symbol = symbol?.uppercase(),
                aliases = aliases,
                sector = sector,
                peers = peers,
                status = status.ifBlank { type.name },
                note = note,
                updatedAt = now,
                seenCount = 1,
                realized = true,
            )
        }
        register(next, overwrite = true)
        persistAsync()
        return entities[next.id]
    }

    /**
     * Automatically learns entities and fresh facts from any tool result JSON
     * (/ipo, /gmp, /quote, /price, /holdings, /news, /web, /announcements).
     */
    fun realizeFromTool(tool: String, json: String, queryHint: String = ""): List<Entity> {
        ensureSeeded()
        val out = mutableListOf<Entity>()
        val o = runCatching { JsonParser.parseString(json).asJsonObject }.getOrNull() ?: return out
        if (o.has("error")) return out
        fun str(obj: com.google.gson.JsonObject, k: String) = obj.get(k)?.takeIf { !it.isJsonNull && it.isJsonPrimitive }?.asString?.trim().orEmpty()
        fun num(obj: com.google.gson.JsonObject, k: String) = obj.get(k)?.takeIf { !it.isJsonNull && it.isJsonPrimitive }?.let { runCatching { it.asDouble }.getOrNull() }

        when (tool) {
            "web_ipo", "web_gmp" -> {
                if (o.has("ipos")) {
                    o.getAsJsonArray("ipos")?.forEach { el ->
                        val row = el.asJsonObject
                        val nm = str(row, "name")
                        if (nm.length >= 3) {
                            val stage = str(row, "stage").ifBlank { str(row, "status") }
                            val gmp = num(row, "gmp")?.let { "GMP ₹${it.toInt()}" }
                            val note = listOfNotNull(stage.takeIf { it.isNotBlank() }, gmp).joinToString(" · ")
                            realize(nm, EntityType.IPO, status = stage.ifBlank { "IPO" }, note = note)?.let { out += it }
                        }
                    }
                } else {
                    val nm = str(o, "name")
                    if (nm.length >= 3) {
                        val stage = str(o, "stage")
                        val gmp = num(o, "gmp")?.let { "GMP ₹${it.toInt()}" }
                        realize(nm, EntityType.IPO, status = stage.ifBlank { "IPO" }, note = listOfNotNull(stage.takeIf { it.isNotBlank() }, gmp).joinToString(" · "))?.let { out += it }
                    }
                }
                if (o.has("listings")) {
                    o.getAsJsonArray("listings")?.forEach { el ->
                        val row = el.asJsonObject
                        val sym = str(row, "symbol"); val comp = str(row, "company").ifBlank { sym }
                        if (sym.length >= 2) realize(comp, EntityType.STOCK, symbol = sym, status = "RECENTLY_LISTED")?.let { out += it }
                    }
                }
            }
            "web_quote", "kite_chart" -> {
                val sym = str(o, "symbol")
                val nm = str(o, "name").ifBlank { sym }
                val price = num(o, "price") ?: num(o, "last")
                if (sym.isNotBlank() && !sym.startsWith("^")) {
                    val note = price?.let { "Last ₹${com.quantonedge.app.Fmt.price(it)}" }.orEmpty()
                    realize(nm, EntityType.STOCK, symbol = sym, status = "LISTED", note = note)?.let { out += it }
                }
            }
            "kite_account" -> {
                if (o.has("holdings")) {
                    o.getAsJsonArray("holdings")?.forEach { el ->
                        val row = el.asJsonObject
                        val sym = str(row, "symbol").uppercase()
                        if (sym.isNotBlank() && sym !in Tickers.STOP) {
                            val existing = resolve(sym)
                            val updated = (existing ?: Entity(sym, EntityType.STOCK, sym, symbol = sym, status = "LISTED")).copy(holding = true, updatedAt = System.currentTimeMillis(), realized = true)
                            register(updated, overwrite = true)
                            out += updated
                        }
                    }
                    persistAsync()
                }
            }
            "web_search", "term_news" -> {
                val q = str(o, "query").ifBlank { queryHint }
                val summary = str(o, "summary")
                // First, touch any known entity mentioned in query or summary
                (findInText(q).map { it.entity } + findInText(summary).map { it.entity }).distinctBy { it.id }.forEach { e ->
                    val freshNote = summary.take(180).takeIf { it.isNotBlank() } ?: e.note
                    realize(e.name, e.type, symbol = e.symbol, sector = e.sector, peers = e.peers, note = freshNote)?.let { out += it }
                }
                // If user searched for a brand/company not yet in ontology (e.g. "/news Acme Solar" or "Atomberg"), learn it!
                if (out.isEmpty() && queryHint.isNotBlank()) {
                    extractCandidateCompany(queryHint)?.let { cand ->
                        val isIpo = summary.contains("IPO", true) || summary.contains("DRHP", true) || queryHint.contains("ipo", true)
                        realize(cand, if (isIpo) EntityType.IPO else EntityType.COMPANY, status = if (isIpo) "IPO" else "UNLISTED", note = summary.take(180))?.let { out += it }
                    }
                }
            }
            else -> {
                val sym = str(o, "symbol")
                if (sym.length in 2..16 && !sym.startsWith("^")) {
                    resolve(sym)?.let { out += it }
                }
            }
        }
        return out.distinctBy { it.id }
    }

    /** Extracts a likely company/brand name from a clean topic query ("latest news on Atom Berg" -> "Atom Berg"). */
    fun extractCandidateCompany(text: String): String? {
        val cleaned = text.trim()
            .replace(Regex("""(?i)^/(?:news|web|gmp|ipo|price|events|results|announcements|quote)\s+"""), "")
            .replace(Regex("""(?i)\b(latest|today'?s?|recent|breaking|news|headlines|update|updates|about|on|for|of|in|the|tell|me|what'?s|happening|with|analyze|analyse|deep|dive|into|research|review|share|shares|stock|stocks|price|quote|ipo|gmp|valuation|revenue|profit|results|india|2024|2025|2026|2027|should|i|buy|sell|hold|apply|is|how|good|worth|it)\b"""), " ")
            .replace(Regex("""[^A-Za-z0-9&\- ]"""), " ")
            .replace(Regex("""\s+"""), " ").trim()
        if (cleaned.length !in 3..36) return null
        val words = cleaned.split(' ').filter { it.isNotBlank() }
        if (words.isEmpty() || words.size > 3) return null
        if (words.all { it.lowercase() in NON_ENTITY_WORDS }) return null
        return words.joinToString(" ") { w -> if (w.all { it.isUpperCase() } && w.length <= 5) w else w.replaceFirstChar { it.uppercase() } }
    }

    // --------------------------------------------------------- inline entity detection (web href)

    private fun rebuildPhraseIndex() {
        val pairs = ArrayList<Pair<String, String>>(byNorm.size)
        for ((phrase, id) in byNorm) {
            val e = entities[id] ?: continue
            // Keep multi-word phrases, distinct company/brand names, and realized entities;
            // skip ambiguous single words (handled separately only when ALL-CAPS ticker or paired with "sector"/"stocks").
            val single = !phrase.contains(' ')
            if (single) {
                if (phrase.length < 4) continue
                if (phrase in AMBIGUOUS_SINGLE) continue
                // Skip pure uppercase ticker strings here — Tickers regex handles exact ALL-CAPS tickers cleanly;
                // keep proper brand names / aliases / companies / IPOs ("atomberg", "infosys", "zomato", "zepto", "lenskart", "havells", "crompton").
                if (e.type == EntityType.STOCK && phrase == e.symbol?.lowercase() && phrase !in e.aliases && !e.realized && !e.holding) continue
            } else {
                if (phrase.length < 5) continue
            }
            pairs += phrase to id
        }
        // Longest phrases first so "HDFC Bank" beats "HDFC" and "Tata Motors" beats "Tata".
        pairs.sortByDescending { it.first.length }
        phraseIndex = pairs
        phraseDirty = false
    }

    private fun isWordChar(c: Char) = c.isLetterOrDigit() || c == '&'

    /**
     * Finds all typed entity mentions in free text (markdown paragraphs, headlines, takeaways, queries),
     * longest non-overlapping match first. Combines:
     *  1. Exact uppercase tickers (`INFY`, `TMPV`, `CROMPTON`) known to the ontology or `Tickers.known`
     *  2. Multi-word & proper entity phrases (`Atomberg`, `Atom Berg`, `Tata Motors`, `HDFC Bank`, `Nifty 50`, `PSU Banks`, `Consumer Durables`)
     */
    private val OTHER_BUSINESS = Regex("""\s+(?:Neo|Securities|Institutional|Group|Mutual Fund|MF|AMC|Asset Management|Broking|Research|Wealth|Ventures|Foundation|Cement Group)\b""")

    fun findInText(text: CharSequence, knownSymbols: Set<String> = emptySet()): List<Mention> {
        ensureSeeded()
        if (text.isBlank()) return emptyList()
        if (phraseDirty) synchronized(this) { if (phraseDirty) rebuildPhraseIndex() }
        val s = text.toString()
        val low = s.lowercase()
        val hits = ArrayList<Mention>()
        val used = BooleanArray(s.length)

        fun claim(start: Int, endExclusive: Int, e: Entity) {
            if (start < 0 || endExclusive > s.length || start >= endExclusive) return
            for (i in start until endExclusive) if (used[i]) return
            for (i in start until endExclusive) used[i] = true
            hits += Mention(start until endExclusive, e)
        }

        // 1. Phrase matching (case-insensitive with strict word boundaries; handles "Atomberg", "atom berg", "Tata Motors", "Nifty 50", "PSU Banks")
        val phrases = phraseIndex
        for ((phrase, id) in phrases) {
            val len = phrase.length
            if (len > low.length) continue
            var from = 0
            while (from <= low.length - len) {
                val idx = low.indexOf(phrase, from)
                if (idx < 0) break
                val end = idx + len
                val leftOk = idx == 0 || !isWordChar(s[idx - 1])
                val rightOk = end == s.length || !isWordChar(s[end])
                if (leftOk && rightOk) {
                    val e = entities[id]
                    if (e != null) {
                        // Single-word company/stock aliases require either >5 chars or capitalization or realized status
                        val single = !phrase.contains(' ')
                        val ok = !single || phrase.length >= 6 || e.realized || s[idx].isUpperCase() || e.type == EntityType.IPO || e.type == EntityType.COMPANY
                        // A symbol that is also an English word is the word unless the user holds it (or it is written as a name).
                        val up = phrase.uppercase()
                        val word = single && !e.holding && e.type == EntityType.STOCK &&
                            (up in Tickers.EVERYDAY || (up in Tickers.WORDLIKE && !s[idx].isUpperCase()))
                        // "Kotak Neo", "HDFC Securities", "TITAN Group": a one-word name followed by one of these is another business
                        // (a broker, a fund house, a namesake group), not the listed company.
                        val other = single && e.type == EntityType.STOCK && OTHER_BUSINESS.find(s, end)?.range?.first == end
                        if (ok && !word && !other) claim(idx, end, e)
                    }
                }
                from = idx + 1
            }
        }

        // 2. Exact ALL-CAPS stock symbols (handles short tickers like TCS, SBI, BEL, HAL, ITC, M&M, LT, INFY, TMPV)
        val caps = Regex("""(?<![A-Za-z0-9@&\-])@?([A-Z][A-Z0-9&\-]{1,14})(?![A-Za-z0-9&\-])""")
        for (m in caps.findAll(s)) {
            val sym = m.groupValues[1]
            if (sym in Tickers.STOP) continue
            val everyday = sym in Tickers.EVERYDAY && !m.value.startsWith("@")
            if (everyday && bySymbol[sym]?.let { entities[it] }?.holding != true) continue
            if (!m.value.startsWith("@") && OTHER_BUSINESS.find(s, m.range.last + 1)?.range?.first == m.range.last + 1) continue
            val e = bySymbol[sym]?.let { entities[it] }
                ?: if (sym in knownSymbols) Entity(sym, EntityType.STOCK, sym, symbol = sym, status = "LISTED") else null
            if (e != null) claim(m.range.first, m.range.last + 1, e)
        }

        return hits.sortedBy { it.range.first }
    }

    /** Compact ontology memory lines to inject into Gemma 4's prompt when the user mentions known entities. */
    fun contextPrompt(query: String, maxEntities: Int = 3): String {
        val found = findInText(query).map { it.entity }.distinctBy { it.id }.take(maxEntities)
        if (found.isEmpty()) return ""
        return buildString {
            append("(Entity ontology memory on this phone:\n")
            for (e in found) {
                append("- ").append(e.name).append(" [").append(e.type.label)
                e.symbol?.let { append(", NSE:").append(it) }
                if (e.status.isNotBlank()) append(", ").append(e.status)
                if (e.holding) append(", USER HOLDING")
                e.sector?.let { append(", sector: ").append(it) }
                val peers = peersOf(e, 4)
                if (peers.isNotEmpty()) append(", listed peers: ").append(peers.joinToString(", "))
                append("]")
                if (e.note.isNotBlank()) append(" — ").append(e.note.take(140))
                append('\n')
            }
            append(")")
        }
    }

    // --------------------------------------------------------- disk persistence (local only)

    private fun loadFromDisk(file: File) {
        if (!file.exists()) return
        runCatching {
            val arr = JsonParser.parseString(file.readText()).asJsonArray
            var healed = false
            for (el in arr) {
                val o = el.asJsonObject
                val id = o["id"]?.asString ?: continue
                val type = runCatching { EntityType.valueOf(o["type"].asString) }.getOrDefault(EntityType.COMPANY)
                val name = o["name"]?.asString ?: continue
                val sym = o["symbol"]?.takeIf { !it.isJsonNull }?.asString
                val aliases = o.getAsJsonArray("aliases")?.map { it.asString }.orEmpty()
                val sec = o["sector"]?.takeIf { !it.isJsonNull }?.asString
                val peers = o.getAsJsonArray("peers")?.map { it.asString }.orEmpty()
                val status = o["status"]?.takeIf { !it.isJsonNull }?.asString.orEmpty()
                val note = o["note"]?.takeIf { !it.isJsonNull }?.asString.orEmpty()
                val holding = o["holding"]?.takeIf { !it.isJsonNull }?.asBoolean == true
                val updated = o["updatedAt"]?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                val seen = o["seenCount"]?.takeIf { !it.isJsonNull }?.asInt ?: 1
                // Auto-heal poisoned stubs (e.g. a saved "INFOSYS" stub that collides with seeded "INFY", or exchange name "NSE").
                if (type == EntityType.STOCK && id in Tickers.STOP && !entities.containsKey(id)) {
                    healed = true
                    continue
                }
                if (type == EntityType.STOCK && !entities.containsKey(id) && name.equals(id, true) && sec == null && peers.isEmpty()) {
                    val canon = resolve(id)?.takeIf { it.type == EntityType.STOCK && it.id != id }
                    if (canon != null) {
                        register(canon.copy(
                            note = note.ifBlank { canon.note },
                            holding = canon.holding || holding,
                            updatedAt = maxOf(canon.updatedAt, updated),
                            seenCount = canon.seenCount + seen,
                            realized = true,
                        ), overwrite = true)
                        healed = true
                        continue
                    }
                }
                register(Entity(id, type, name, sym, aliases, sec, peers, status, note, holding, updated, seen, realized = true))
            }
            rebuildPhraseIndex()
            if (healed) persistAsync()
        }
    }

    private fun persistAsync() {
        val f = storeFile ?: return
        val snap = entities.values.filter { it.realized }.sortedByDescending { it.updatedAt }.take(MAX_PERSISTED)
        io.execute {
            runCatching {
                f.parentFile?.mkdirs()
                val tmp = File(f.parentFile, "${f.name}.tmp")
                tmp.writeText(gson.toJson(snap.map { e ->
                    mapOf(
                        "id" to e.id, "type" to e.type.name, "name" to e.name, "symbol" to e.symbol,
                        "aliases" to e.aliases, "sector" to e.sector, "peers" to e.peers,
                        "status" to e.status, "note" to e.note, "holding" to e.holding,
                        "updatedAt" to e.updatedAt, "seenCount" to e.seenCount,
                    )
                }))
                if (!tmp.renameTo(f)) { f.writeText(tmp.readText()); tmp.delete() }
            }
        }
    }

    private const val MAX_PERSISTED = 400

    // --------------------------------------------------------- built-in seed knowledge graph

    private fun seedBuiltIn() {
        fun idx(id: String, name: String, vararg aliases: String) =
            register(Entity("INDEX:$id", EntityType.INDEX, name, aliases = aliases.toList(), status = "INDEX"))

        fun sec(id: String, name: String, peers: List<String>, vararg aliases: String) =
            register(Entity("SECTOR:$id", EntityType.SECTOR, name, aliases = (listOf(norm(name), norm("$name sector"), norm("$name stocks")) + aliases.map(::norm)).distinct(), peers = peers, status = "SECTOR"))

        fun stk(sym: String, name: String, sector: String, peers: List<String>, vararg aliases: String) =
            register(Entity(sym, EntityType.STOCK, name, symbol = sym, aliases = (listOf(norm(name)) + aliases.map(::norm)).distinct(), sector = sector, peers = peers, status = "LISTED"))

        fun co(id: String, name: String, type: EntityType, sector: String, peers: List<String>, status: String, vararg aliases: String) =
            register(Entity(id, type, name, symbol = null, aliases = (listOf(norm(name)) + aliases.map(::norm)).distinct(), sector = sector, peers = peers, status = status))

        // ---- 1. Indian Market Indices ----
        idx("NIFTY50", "Nifty 50", "nifty 50", "nifty50", "nifty", "nse nifty", "indian market")
        idx("BANKNIFTY", "Bank Nifty", "bank nifty", "banknifty", "nifty bank")
        idx("SENSEX", "Sensex", "sensex", "bse sensex", "bse 30")
        idx("INDIAVIX", "India VIX", "india vix", "vix")
        idx("NIFTYNEXT50", "Nifty Next 50", "nifty next 50", "next 50", "junior nifty")
        idx("NIFTYMIDCAP", "Nifty Midcap 150", "nifty midcap", "midcap 150", "midcap index")
        idx("NIFTYSMALLCAP", "Nifty Smallcap 250", "nifty smallcap", "smallcap 250", "smallcap index")
        idx("FINNIFTY", "Nifty Financial Services", "finnifty", "fin nifty", "nifty financial services")

        // ---- 2. NSE Sectors & Peer Groups ----
        sec("IT", "IT", listOf("TCS", "INFY", "HCLTECH", "WIPRO", "TECHM", "LTIM", "PERSISTENT", "COFORGE"), "nifty it", "it sector", "it stocks", "software sector", "tech stocks")
        sec("BANK", "Banking", listOf("HDFCBANK", "ICICIBANK", "SBIN", "KOTAKBANK", "AXISBANK", "INDUSINDBK"), "nifty bank", "banking sector", "bank stocks", "banks")
        sec("PSUBANK", "PSU Banks", listOf("SBIN", "BANKBARODA", "PNB", "CANBK", "UNIONBANK", "INDIANB"), "psu bank", "psu banks", "nifty psu bank", "public sector banks")
        sec("PVTBANK", "Private Banks", listOf("HDFCBANK", "ICICIBANK", "KOTAKBANK", "AXISBANK", "INDUSINDBK", "FEDERALBNK"), "private bank", "private banks", "nifty private bank")
        sec("AUTO", "Auto", listOf("TMPV", "M&M", "MARUTI", "BAJAJ-AUTO", "EICHERMOT", "TVSMOTOR", "HEROMOTOCO"), "nifty auto", "auto sector", "auto stocks", "automobiles")
        sec("PHARMA", "Pharma", listOf("SUNPHARMA", "CIPLA", "DRREDDY", "DIVISLAB", "LUPIN", "TORNTPHARM"), "nifty pharma", "pharma sector", "pharma stocks", "healthcare")
        sec("FMCG", "FMCG", listOf("HINDUNILVR", "ITC", "NESTLEIND", "BRITANNIA", "TATACONSUM", "DABUR", "MARICO"), "nifty fmcg", "fmcg sector", "fmcg stocks", "consumer staples")
        sec("CONSDUR", "Consumer Durables", listOf("HAVELLS", "CROMPTON", "VOLTAS", "BLUESTARCO", "DIXON", "VGUARD", "ORIENTELEC", "BAJAJELEC", "WHIRLPOOL", "TITAN"), "consumer durables", "nifty consumer durables", "home appliances", "appliances sector", "electricals", "fans sector")
        sec("METAL", "Metals", listOf("TATASTEEL", "JSWSTEEL", "HINDALCO", "VEDL", "JINDALSTEL", "NMDC"), "nifty metal", "metal sector", "metals sector", "metal stocks")
        sec("ENERGY", "Energy", listOf("RELIANCE", "NTPC", "ONGC", "POWERGRID", "TATAPOWER", "BPCL", "COALINDIA"), "nifty energy", "energy sector", "power sector", "oil and gas", "oil & gas")
        sec("REALTY", "Realty", listOf("DLF", "GODREJPROP", "OBEROIRLTY", "LODHA", "PRESTIGE", "PHOENIXLTD"), "nifty realty", "realty sector", "real estate", "real estate stocks")
        sec("DEFENCE", "Defence", listOf("HAL", "BEL", "MAZDOCK", "BDL", "COCHINSHIP", "SOLARINDS", "DATAPATTNS"), "defence sector", "defense sector", "defence stocks", "defense stocks")
        sec("INFRA", "Infrastructure", listOf("LT", "ADANIPORTS", "ULTRACEMCO", "GRASIM", "SIEMENS", "ABB", "CUMMINSIND"), "nifty infra", "infra sector", "infrastructure sector", "capital goods")
        sec("TELECOM", "Telecom", listOf("BHARTIARTL", "INDUSTOWER", "IDEA", "TATACOMM"), "telecom sector", "telecom stocks")
        sec("MEDIA", "Media", listOf("ZEEL", "SUNTV", "PVRINOX", "NETWORK18", "NAZARA"), "nifty media", "media sector", "media stocks")
        sec("FINTECH", "New-Age Tech & FinTech", listOf("ETERNAL", "SWIGGY", "PAYTM", "POLICYBZR", "NYKAA", "DELHIVERY", "JIOFIN"), "fintech", "fintech stocks", "new age tech", "internet stocks", "quick commerce")
        sec("CHEM", "Chemicals", listOf("PIDILITIND", "SRF", "PIIND", "DEEPAKNTR", "NAVINFLUOR", "AARTIIND"), "chemicals sector", "specialty chemicals", "chemical stocks")

        // ---- 3. Major Listed NSE Stocks (with aliases, renames & peer links) ----
        stk("RELIANCE", "Reliance Industries", "Energy", listOf("ONGC", "BPCL", "NTPC", "BHARTIARTL"), "ril", "reliance", "reliance ind")
        stk("TCS", "Tata Consultancy Services", "IT", listOf("INFY", "HCLTECH", "WIPRO", "TECHM"), "tcs", "tata consultancy")
        stk("INFY", "Infosys", "IT", listOf("TCS", "HCLTECH", "WIPRO", "TECHM"), "infosys", "infy")
        stk("HCLTECH", "HCL Technologies", "IT", listOf("TCS", "INFY", "WIPRO", "TECHM"), "hcl tech", "hcltech", "hcl")
        stk("WIPRO", "Wipro", "IT", listOf("TCS", "INFY", "HCLTECH", "TECHM"), "wipro")
        stk("TECHM", "Tech Mahindra", "IT", listOf("INFY", "HCLTECH", "WIPRO", "LTIM"), "tech mahindra", "techm")
        stk("LTIM", "LTIMindtree", "IT", listOf("PERSISTENT", "COFORGE", "INFY", "TECHM"), "ltimindtree", "mindtree")
        stk("PERSISTENT", "Persistent Systems", "IT", listOf("COFORGE", "KPITTECH", "LTIM", "MPHASIS"), "persistent")
        stk("COFORGE", "Coforge", "IT", listOf("PERSISTENT", "LTIM", "MPHASIS"), "coforge")

        stk("HDFCBANK", "HDFC Bank", "Banking", listOf("ICICIBANK", "KOTAKBANK", "AXISBANK", "SBIN"), "hdfc bank", "hdfcbank", "hdfc")
        stk("ICICIBANK", "ICICI Bank", "Banking", listOf("HDFCBANK", "AXISBANK", "KOTAKBANK", "SBIN"), "icici bank", "icicibank", "icici")
        stk("SBIN", "State Bank of India", "PSU Banks", listOf("BANKBARODA", "PNB", "CANBK", "HDFCBANK"), "sbi", "state bank", "state bank of india")
        stk("KOTAKBANK", "Kotak Mahindra Bank", "Banking", listOf("HDFCBANK", "ICICIBANK", "AXISBANK"), "kotak bank", "kotak mahindra", "kotak")
        stk("AXISBANK", "Axis Bank", "Banking", listOf("ICICIBANK", "HDFCBANK", "KOTAKBANK", "INDUSINDBK"), "axis bank", "axisbank")
        stk("BANKBARODA", "Bank of Baroda", "PSU Banks", listOf("SBIN", "PNB", "CANBK"), "bank of baroda", "bob")
        stk("PNB", "Punjab National Bank", "PSU Banks", listOf("SBIN", "BANKBARODA", "CANBK"), "punjab national bank")
        stk("BAJFINANCE", "Bajaj Finance", "Banking", listOf("BAJAJFINSV", "JIOFIN", "CHOLAFIN", "SHRIRAMFIN"), "bajaj finance", "bajaj fin", "bajajfinance")
        stk("BAJAJFINSV", "Bajaj Finserv", "Banking", listOf("BAJFINANCE", "JIOFIN", "HDFCLIFE"), "bajaj finserv")
        stk("JIOFIN", "Jio Financial Services", "New-Age Tech & FinTech", listOf("BAJFINANCE", "BAJAJFINSV", "CHOLAFIN"), "jio financial", "jio fin", "jiofin")
        stk("LICI", "Life Insurance Corporation of India", "Banking", listOf("SBILIFE", "HDFCLIFE", "ICICIPRULI"), "lic", "lic india")

        stk("TATAMOTORS", "Tata Motors", "Auto", listOf("M&M", "MARUTI", "EICHERMOT", "BAJAJ-AUTO"), "tata motors", "tatamotors", "tmpv", "tata motors pv")
        stk("M&M", "Mahindra & Mahindra", "Auto", listOf("TMPV", "MARUTI", "EICHERMOT"), "mahindra & mahindra", "mahindra and mahindra", "mahindra", "m&m")
        stk("MARUTI", "Maruti Suzuki India", "Auto", listOf("TMPV", "M&M", "HYUNDAI"), "maruti suzuki", "maruti")
        stk("HYUNDAI", "Hyundai Motor India", "Auto", listOf("MARUTI", "TMPV", "M&M"), "hyundai india", "hyundai motor")
        stk("BAJAJ-AUTO", "Bajaj Auto", "Auto", listOf("TVSMOTOR", "EICHERMOT", "HEROMOTOCO"), "bajaj auto")
        stk("TVSMOTOR", "TVS Motor Company", "Auto", listOf("BAJAJ-AUTO", "HEROMOTOCO", "EICHERMOT", "OLAELEC"), "tvs motor", "tvs motors")
        stk("EICHERMOT", "Eicher Motors", "Auto", listOf("BAJAJ-AUTO", "TVSMOTOR", "HEROMOTOCO"), "eicher motors", "royal enfield")
        stk("HEROMOTOCO", "Hero MotoCorp", "Auto", listOf("BAJAJ-AUTO", "TVSMOTOR", "EICHERMOT"), "hero motocorp")
        stk("OLAELEC", "Ola Electric Mobility", "Auto", listOf("TVSMOTOR", "BAJAJ-AUTO", "HEROMOTOCO"), "ola electric", "olaelec")

        stk("HAVELLS", "Havells India", "Consumer Durables", listOf("CROMPTON", "VGUARD", "VOLTAS", "ORIENTELEC", "BAJAJELEC"), "havells", "havells india")
        stk("CROMPTON", "Crompton Greaves Consumer Electricals", "Consumer Durables", listOf("HAVELLS", "ORIENTELEC", "VGUARD", "BAJAJELEC"), "crompton", "crompton greaves")
        stk("ORIENTELEC", "Orient Electric", "Consumer Durables", listOf("CROMPTON", "HAVELLS", "VGUARD", "BAJAJELEC"), "orient electric")
        stk("VGUARD", "V-Guard Industries", "Consumer Durables", listOf("HAVELLS", "CROMPTON", "ORIENTELEC", "BAJAJELEC"), "v-guard", "vguard", "v guard")
        stk("BAJAJELEC", "Bajaj Electricals", "Consumer Durables", listOf("CROMPTON", "HAVELLS", "ORIENTELEC", "VGUARD"), "bajaj electricals")
        stk("VOLTAS", "Voltas", "Consumer Durables", listOf("BLUESTARCO", "HAVELLS", "WHIRLPOOL", "AMBER"), "voltas")
        stk("BLUESTARCO", "Blue Star", "Consumer Durables", listOf("VOLTAS", "HAVELLS", "AMBER", "WHIRLPOOL"), "blue star", "bluestar")
        stk("DIXON", "Dixon Technologies", "Consumer Durables", listOf("AMBER", "KAYNES", "SYRMA", "PGEL"), "dixon", "dixon tech", "dixon technologies")
        stk("AMBER", "Amber Enterprises India", "Consumer Durables", listOf("DIXON", "VOLTAS", "BLUESTARCO", "PGEL"), "amber enterprises")
        stk("WHIRLPOOL", "Whirlpool of India", "Consumer Durables", listOf("VOLTAS", "BLUESTARCO", "HAVELLS"), "whirlpool", "whirlpool india")
        stk("TITAN", "Titan Company", "Consumer Durables", listOf("KALYANKJIL", "TRENT", "DMART"), "titan company")
        stk("TRENT", "Trent", "Consumer Durables", listOf("DMART", "TITAN", "ABFRL"), "trent", "zudio", "westside")
        stk("DMART", "Avenue Supermarts", "FMCG", listOf("TRENT", "TITAN", "ETERNAL"), "dmart", "d-mart", "avenue supermarts")

        stk("ETERNAL", "Eternal (Zomato)", "New-Age Tech & FinTech", listOf("SWIGGY", "NYKAA", "PAYTM", "DELHIVERY"), "zomato", "eternal", "blinkit")
        stk("SWIGGY", "Swiggy", "New-Age Tech & FinTech", listOf("ETERNAL", "NYKAA", "DELHIVERY"), "swiggy", "instamart")
        stk("PAYTM", "One 97 Communications (Paytm)", "New-Age Tech & FinTech", listOf("POLICYBZR", "JIOFIN", "ETERNAL"), "paytm", "one97")
        stk("NYKAA", "FSN E-Commerce Ventures (Nykaa)", "New-Age Tech & FinTech", listOf("ETERNAL", "SWIGGY", "FIRSTCRY"), "nykaa", "fsn ecommerce")
        stk("POLICYBZR", "PB Fintech (Policybazaar)", "New-Age Tech & FinTech", listOf("PAYTM", "JIOFIN", "ETERNAL"), "policybazaar", "pb fintech", "policybzr")
        stk("FIRSTCRY", "Brainbees Solutions (FirstCry)", "New-Age Tech & FinTech", listOf("NYKAA", "TRENT", "DMART"), "firstcry", "brainbees")
        stk("DELHIVERY", "Delhivery", "Infrastructure", listOf("BLUEDART", "CONCOR", "ETERNAL"), "delhivery")
        stk("IXIGO", "Le Travenues Technology (ixigo)", "New-Age Tech & FinTech", listOf("EASEMYTRIP", "INDIGO", "IRCTC"), "ixigo", "le travenues")

        stk("BHARTIARTL", "Bharti Airtel", "Telecom", listOf("INDUSTOWER", "IDEA", "RELIANCE"), "airtel", "bharti airtel")
        stk("LT", "Larsen & Toubro", "Infrastructure", listOf("SIEMENS", "ABB", "BHEL", "ADANIPORTS"), "l&t", "larsen", "larsen & toubro", "larsen and toubro")
        stk("HINDUNILVR", "Hindustan Unilever", "FMCG", listOf("ITC", "NESTLEIND", "BRITANNIA", "DABUR"), "hul", "hindustan unilever")
        stk("ITC", "ITC", "FMCG", listOf("HINDUNILVR", "NESTLEIND", "BRITANNIA", "TATACONSUM"), "itc")
        stk("NESTLEIND", "Nestle India", "FMCG", listOf("HINDUNILVR", "BRITANNIA", "ITC", "TATACONSUM"), "nestle", "nestle india")
        stk("ASIANPAINT", "Asian Paints", "Consumer Durables", listOf("BERGEPAINT", "PIDILITIND", "GRASIM"), "asian paints", "asianpaint")
        stk("SUNPHARMA", "Sun Pharmaceutical", "Pharma", listOf("CIPLA", "DRREDDY", "DIVISLAB", "LUPIN"), "sun pharma", "sunpharma")
        stk("DRREDDY", "Dr. Reddy's Laboratories", "Pharma", listOf("SUNPHARMA", "CIPLA", "LUPIN"), "dr reddy", "dr reddys", "dr reddy's")
        stk("CIPLA", "Cipla", "Pharma", listOf("SUNPHARMA", "DRREDDY", "LUPIN"), "cipla")
        stk("TATASTEEL", "Tata Steel", "Metals", listOf("JSWSTEEL", "HINDALCO", "JINDALSTEL", "VEDL"), "tata steel", "tatasteel")
        stk("JSWSTEEL", "JSW Steel", "Metals", listOf("TATASTEEL", "JINDALSTEL", "HINDALCO"), "jsw steel")
        stk("HINDALCO", "Hindalco Industries", "Metals", listOf("VEDL", "TATASTEEL", "NALCO"), "hindalco")
        stk("VEDL", "Vedanta", "Metals", listOf("HINDALCO", "TATASTEEL", "HINDCOPPER"), "vedanta")
        stk("TATAPOWER", "Tata Power", "Energy", listOf("NTPC", "POWERGRID", "ADANIPOWER", "JSWENERGY"), "tata power", "tatapower")
        stk("NTPC", "NTPC", "Energy", listOf("POWERGRID", "TATAPOWER", "COALINDIA"), "ntpc")
        stk("POWERGRID", "Power Grid Corporation", "Energy", listOf("NTPC", "TATAPOWER"), "power grid", "powergrid")
        stk("ONGC", "Oil & Natural Gas Corporation", "Energy", listOf("RELIANCE", "OIL", "BPCL", "GAIL"), "ongc")
        stk("COALINDIA", "Coal India", "Energy", listOf("NTPC", "ONGC", "NMDC"), "coal india")
        stk("ADANIENT", "Adani Enterprises", "Infrastructure", listOf("ADANIPORTS", "ADANIPOWER", "ADANIGREEN"), "adani enterprises", "adani ent")
        stk("ADANIPORTS", "Adani Ports & SEZ", "Infrastructure", listOf("ADANIENT", "CONCOR", "JSWINFRA"), "adani ports")
        stk("ULTRACEMCO", "UltraTech Cement", "Infrastructure", listOf("AMBUJACEM", "SHREECEM", "GRASIM"), "ultratech", "ultratech cement")
        stk("INDIGO", "InterGlobe Aviation (IndiGo)", "Infrastructure", listOf("IRCTC", "ADANIPORTS"), "indigo", "interglobe", "interglobe aviation")
        stk("IRCTC", "Indian Railway Catering & Tourism", "Infrastructure", listOf("RVNL", "IRFC", "INDIGO"), "irctc")
        stk("HAL", "Hindustan Aeronautics", "Defence", listOf("BEL", "MAZDOCK", "BDL", "DATAPATTNS"), "hal", "hindustan aeronautics")
        stk("BEL", "Bharat Electronics", "Defence", listOf("HAL", "BDL", "MAZDOCK", "DATAPATTNS"), "bel", "bharat electronics")
        stk("MAZDOCK", "Mazagon Dock Shipbuilders", "Defence", listOf("COCHINSHIP", "GRSE", "HAL", "BEL"), "mazagon dock", "mazdock")
        stk("IREDA", "Indian Renewable Energy Dev Agency", "Energy", listOf("PFC", "RECLTD", "SUZLON", "TATAPOWER"), "ireda")
        stk("IRFC", "Indian Railway Finance Corp", "Infrastructure", listOf("RVNL", "IRCON", "RAILTEL", "PFC"), "irfc")
        stk("RVNL", "Rail Vikas Nigam", "Infrastructure", listOf("IRFC", "IRCON", "RAILTEL"), "rvnl", "rail vikas")
        stk("SUZLON", "Suzlon Energy", "Energy", listOf("INOXWIND", "TATAPOWER", "IREDA"), "suzlon", "suzlon energy")
        stk("DLF", "DLF", "Realty", listOf("GODREJPROP", "OBEROIRLTY", "LODHA", "PRESTIGE"), "dlf")
        stk("GODREJPROP", "Godrej Properties", "Realty", listOf("DLF", "OBEROIRLTY", "LODHA"), "godrej properties", "godrejprop")
        stk("BAJAJHFL", "Bajaj Housing Finance", "Banking", listOf("LICHSGFIN", "PNBHOUSING", "BAJFINANCE"), "bajaj housing", "bajaj housing finance")

        // ---- 4. Major Indian Unlisted / IPO-Bound / Startup Brands (with exact sector & listed NSE peers!) ----
        co("ATOMBERG", "Atomberg Technologies", EntityType.IPO, "Consumer Durables", listOf("HAVELLS", "CROMPTON", "ORIENTELEC", "VGUARD", "BAJAJELEC"), "IPO / UNLISTED", "atomberg", "atom berg", "atomberg technologies", "atomberg fans")
        co("ZEPTO", "Zepto", EntityType.IPO, "New-Age Tech & FinTech", listOf("ETERNAL", "SWIGGY", "DMART"), "IPO / UNLISTED", "zepto", "kiranakart")
        co("PHONEPE", "PhonePe", EntityType.IPO, "New-Age Tech & FinTech", listOf("PAYTM", "JIOFIN", "POLICYBZR"), "IPO / UNLISTED", "phonepe", "phone pe")
        co("FLIPKART", "Flipkart", EntityType.IPO, "New-Age Tech & FinTech", listOf("ETERNAL", "NYKAA", "TRENT", "DMART"), "IPO / UNLISTED", "flipkart")
        co("RAZORPAY", "Razorpay", EntityType.IPO, "New-Age Tech & FinTech", listOf("PAYTM", "POLICYBZR", "INFIBEAM"), "IPO / UNLISTED", "razorpay", "razor pay")
        co("NSDL", "NSDL (National Securities Depository)", EntityType.IPO, "Banking", listOf("CDSL", "BSE", "MCX", "CAMS"), "IPO / UNLISTED", "nsdl")
        co("HDBFIN", "HDB Financial Services", EntityType.IPO, "Banking", listOf("BAJFINANCE", "CHOLAFIN", "SHRIRAMFIN", "HDFCBANK"), "IPO / UNLISTED", "hdb financial", "hdb financial services", "hdbfin")
        co("TATACAPITAL", "Tata Capital", EntityType.IPO, "Banking", listOf("BAJFINANCE", "JIOFIN", "CHOLAFIN", "SHRIRAMFIN"), "IPO / UNLISTED", "tata capital", "tatacapital")
        co("LENSKART", "Lenskart", EntityType.IPO, "Consumer Durables", listOf("TITAN", "TRENT", "NYKAA"), "IPO / UNLISTED", "lenskart", "lens kart")
        co("BOAT", "boAt (Imagine Marketing)", EntityType.IPO, "Consumer Durables", listOf("DIXON", "HAVELLS", "CROMPTON"), "IPO / UNLISTED", "boat lifestyle", "imagine marketing", "boat ipo")
        co("MEESHO", "Meesho", EntityType.IPO, "New-Age Tech & FinTech", listOf("NYKAA", "TRENT", "ETERNAL", "FIRSTCRY"), "IPO / UNLISTED", "meesho")
        co("OYO", "OYO (Oravel Stays)", EntityType.IPO, "Infrastructure", listOf("INDHOTEL", "EIHOTEL", "LEMONTREE", "IXIGO"), "IPO / UNLISTED", "oyo", "oyo rooms", "oravel stays")
        co("ATHER", "Ather Energy", EntityType.IPO, "Auto", listOf("OLAELEC", "TVSMOTOR", "BAJAJ-AUTO", "HEROMOTOCO"), "IPO / UNLISTED", "ather", "ather energy")
        co("PHYSICSWALLAH", "PhysicsWallah", EntityType.IPO, "New-Age Tech & FinTech", listOf("NAUKRI", "NIITMTS", "SJS"), "IPO / UNLISTED", "physicswallah", "physics wallah")
        co("PINELABS", "Pine Labs", EntityType.IPO, "New-Age Tech & FinTech", listOf("PAYTM", "CMSINFO", "JIOFIN"), "IPO / UNLISTED", "pine labs", "pinelabs")
        co("HEROFINCORP", "Hero FinCorp", EntityType.IPO, "Banking", listOf("BAJFINANCE", "CHOLAFIN", "SHRIRAMFIN"), "IPO / UNLISTED", "hero fincorp", "herofincorp")
        co("BLUESTONE", "BlueStone Jewellery", EntityType.IPO, "Consumer Durables", listOf("TITAN", "KALYANKJIL", "SENCO", "PNGJL"), "IPO / UNLISTED", "bluestone", "blue stone", "bluestone jewellery")
        co("URBANCOMPANY", "Urban Company", EntityType.IPO, "New-Age Tech & FinTech", listOf("ETERNAL", "SWIGGY", "NAUKRI", "JUSTDIAL"), "IPO / UNLISTED", "urban company", "urbancompany", "urbanclap")
        co("GROWW", "Groww", EntityType.IPO, "New-Age Tech & FinTech", listOf("ANGELONE", "BSE", "CDSL", "MOTILALOFS"), "IPO / UNLISTED", "groww")
        co("ZERODHA", "Zerodha", EntityType.COMPANY, "New-Age Tech & FinTech", listOf("ANGELONE", "BSE", "CDSL", "MOTILALOFS"), "UNLISTED", "zerodha")
        co("CRED", "CRED", EntityType.COMPANY, "New-Age Tech & FinTech", listOf("PAYTM", "POLICYBZR", "SBICARD"), "UNLISTED", "cred app", "cred fintech")
        co("LGEINDIA", "LG Electronics India", EntityType.IPO, "Consumer Durables", listOf("VOLTAS", "BLUESTARCO", "WHIRLPOOL", "HAVELLS", "DIXON"), "IPO / UNLISTED", "lg electronics india", "lg india", "lg electronics")
        co("JSWCEMENT", "JSW Cement", EntityType.IPO, "Infrastructure", listOf("ULTRACEMCO", "AMBUJACEM", "SHREECEM", "DALBHARAT"), "IPO / UNLISTED", "jsw cement", "jswcement")
        co("VIKRAMSOLAR", "Vikram Solar", EntityType.IPO, "Energy", listOf("WAAREEENER", "PREMIERENE", "TATAPOWER", "SUZLON"), "IPO / UNLISTED", "vikram solar", "vikramsolar")
        co("RELIANCEJIO", "Reliance Jio", EntityType.IPO, "Telecom", listOf("BHARTIARTL", "RELIANCE", "IDEA", "INDUSTOWER"), "IPO / UNLISTED", "reliance jio", "jio ipo")
        co("RELIANCERETAIL", "Reliance Retail", EntityType.IPO, "FMCG", listOf("DMART", "TRENT", "RELIANCE", "TITAN"), "IPO / UNLISTED", "reliance retail")
        co("NSEIPO", "NSE (National Stock Exchange)", EntityType.IPO, "Banking", listOf("BSE", "MCX", "CDSL", "CAMS"), "IPO / UNLISTED", "nse ipo", "national stock exchange")
        co("WAKEFIT", "Wakefit Innovations", EntityType.IPO, "Consumer Durables", listOf("SHEELAFOAM", "TITAN", "TRENT"), "IPO / UNLISTED", "wakefit")
        co("OFBUSINESS", "OfBusiness", EntityType.IPO, "Infrastructure", listOf("INDIAMART", "LT", "TATASTEEL"), "IPO / UNLISTED", "ofbusiness", "of business")
        co("SHADOWFAX", "Shadowfax Technologies", EntityType.IPO, "Infrastructure", listOf("DELHIVERY", "BLUEDART"), "IPO / UNLISTED", "shadowfax")
        co("PAYUINDIA", "PayU India", EntityType.IPO, "New-Age Tech & FinTech", listOf("PAYTM", "JIOFIN", "POLICYBZR"), "IPO / UNLISTED", "payu", "payu india")
    }
}

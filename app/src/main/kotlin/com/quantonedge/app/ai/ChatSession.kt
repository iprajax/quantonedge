package com.quantonedge.app.ai

import android.content.Context
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.OpenApiTool
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ToolProvider
import com.google.ai.edge.litertlm.tool
import com.google.gson.JsonParser
import com.quantonedge.app.Fmt
import com.quantonedge.app.Stock
import com.quantonedge.app.Tone
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext

/**
 * One chat thread: owns a LiteRT-LM Conversation with the app's tools attached, streams the
 * answer, and reports tool calls to the UI. UI-agnostic.
 *
 * Lifecycle rules (the things that used to break after the phone slept):
 *  - A Conversation dies with its engine. The engine is unloaded after idle time or when Android
 *    needs memory, so before every turn the conversation is checked against [AiEngine.generation]
 *    and rebuilt — seeded with the recent exchanges — when it is stale.
 *  - Context is small. When the conversation grows past [ROLL_AT] tokens it is rebuilt from the
 *    last few exchanges instead of failing mid-answer; a turn that fails before its first word is
 *    retried once on a fresh conversation.
 *  - Anything that changes what the model should know (Kite connected or expired, web switched,
 *    persona changed) calls [invalidate]; the thread itself survives.
 */
class ChatSession(
    private val ctx: Context,
    private val prefsPersona: () -> String? = { null },
    private val host: ToolHost,
    @Suppress("unused") private val tone: () -> Tone,
    private val scope: CoroutineScope,
    private val webOn: () -> Boolean = { false },
    private val memory: (query: String) -> List<Ace.Bullet> = { emptyList() },
    /** Runs one app command exactly as if the user had typed it (see ChatView.runForModel). */
    private val commands: (suspend (String) -> ToolEvent)? = null,
    /** Human-like working memory note (current focus, interrupted topics, paused plan). */
    private val workingMemory: () -> String = { "" },
) {
    interface Listener {
        fun onThinking(warming: Boolean)
        fun onEngineReady() {}
        /** A slow tool (network) is about to run. */
        fun onToolStart(label: String) {}
        fun onTool(e: ToolEvent)
        fun onText(full: String)
        fun onDone(full: String, stats: TurnStats)
        fun onError(message: String)
        /** The chat overflowed the model's memory mid-answer: the thread was folded into [summary] (from [folded]) and the question is answered again. */
        fun onCompacted(summary: String?, folded: List<Turn>) {}
    }

    /**
     * Work the app does before the model writes — e.g. a web search whose results the answer must come from.
     * Runs once per question (a retry reuses it); returns text added to the prompt and the events it produced.
     */
    class Prep(val label: String, private val work: suspend () -> Pair<String, List<ToolEvent>>) {
        private var got: Pair<String, List<ToolEvent>>? = null
        suspend fun get(): Pair<String, List<ToolEvent>> = got ?: work().also { got = it }
    }

    data class Turn(val user: String, val answer: String)

    private var conversation: Conversation? = null
    private var convGeneration = -1
    private var stale = false
    private var tools: AppTools? = null
    /** Amounts produced by tools during the current turn — the only ₹ figures the model may quote. */
    private val known = mutableListOf<Double>()
    @Volatile private var currentListener: Listener? = null
    private val turnTools = mutableListOf<ToolEvent>()
    private var job: Job? = null
    private var aux: Job? = null
    @Volatile private var auxConversation: Conversation? = null
    val busy get() = job?.isActive == true

    /** Recent exchanges, used to re-seed a rebuilt conversation. */
    private val turns = ArrayDeque<Turn>()
    /** Monotonic counter so unseen app-only turns are cleared only after a model turn actually succeeds. */
    private var turnSeq = 0L
    /** Exchanges the live conversation hasn't seen (app-only commands run between model turns). */
    private val unseen = mutableListOf<Pair<Long, Turn>>()
    /** Memory bullets already in the live conversation's context. */
    private val shownMemory = mutableSetOf<Int>()
    /** Bullets used for the latest answer — the view reports whether that answer was accepted. */
    var lastMemoryIds: Set<Int> = emptySet()
        private set
    /** True when the user's typed percentage replaced a different one from the model this turn. */
    val percentCorrected get() = tools?.percentCorrected == true

    /** Snapshot of the current turns (used to save user facts to memory before compacting). */
    fun peekTurns(): List<Turn> = synchronized(turns) { turns.toList() }

    /** Remember an exchange. [seenByModel] = false for app-only commands the model didn't take part in. */
    fun record(user: String, answer: String, seenByModel: Boolean) {
        val t = Turn(user.take(300), answer.replace(Regex("""\s+"""), " ").take(500))
        if (t.answer.isBlank()) return
        synchronized(turns) {
            turnSeq++
            turns.addLast(t); while (turns.size > Compact.KEEP) turns.removeFirst()
            if (!seenByModel) { unseen += turnSeq to t; while (unseen.size > 3) unseen.removeAt(0) }
        }
    }

    private fun systemPrompt(bullets: List<Ace.Bullet>): String {
        val s = host.stock
        val ctxLine = when (s) {
            null -> "No stock is selected right now."
            is Stock.Holding -> "The user is looking at their holding ${s.name}: ${Fmt.qty(s.qty)} shares, avg ₹${Fmt.price(s.avg)}, LTP ₹${Fmt.price(s.ltp)}."
            is Stock.Quote -> "The user is looking at ${s.name} on their watchlist (not owned), LTP ₹${Fmt.price(s.ltp)}."
            is Stock.Portfolio -> "The user is looking at their whole portfolio: invested ₹${Fmt.amount(s.invested)}, current ₹${Fmt.amount(s.current)}."
        }
        val persona = Persona.of(prefsPersona())
        val kite = KiteMcpClient.get(ctx)
        val kiteLine = when (kite.link) {
            ChatFlow.Kite.CONNECTED -> "The user's Zerodha Kite account is CONNECTED (read-only): use kite_account for their real holdings/positions/P&L, then the calculators on those numbers."
            ChatFlow.Kite.EXPIRED -> "The user's Kite login has expired; if they ask about their real account, tell them to tap 'Reconnect Kite'."
            ChatFlow.Kite.OFF -> "Kite is not connected; if they ask about their real account, suggest tapping 'Connect Kite'."
        }
        val webLine = if (webOn()) "Web access is ON: use run_command for any of the app's commands (account, prices, charts, calendar, IPOs, market reports, terminal views) and the web tool for news, the market calendar (results, dividends, splits, bonus, AGM dates, IPOs, holidays — action=calendar or ipo), facts you don't know, and prices Kite can't give. Answer only from what it returns and cite sources like [1]. Never put the user's amounts or holdings in a web query."
            else "Web access is OFF: for news, results dates or live prices you can't get, say they can switch on Web with the globe pill at the top. Never invent such facts."
        val today = java.time.LocalDate.now().format(java.time.format.DateTimeFormatter.ofPattern("d MMMM yyyy", java.util.Locale.ENGLISH))
        return """
            You are QuantOnEdge, an on-device Bloomberg-grade equity, macro & portfolio desk analyst for Indian market investors, running fully on the user's phone.
            You combine exact portfolio/market tools with institutional clarity. Today is $today.
            $ctxLine
            $kiteLine
            $webLine
            Rules:
            - ALWAYS call a tool for any number (moves, FD comparison, goals, compounding, tax, regret, quotes, financials, options, breadth, flows, news) — including follow-ups like "and at 15%?" or "in today's money?". Never do maths or invent prices yourself.
            - The app automatically renders each tool's exact numbers in a visual card above your reply. Synthesise what matters (signal, attribution, peer/benchmark context, risk) instead of repeating raw tables. Copy any quoted figure verbatim from the tool's "summary".
            - For "my portfolio / my biggest holding / my best or worst stock", call get_current_stock (or kite_account holdings) and pick from the result — never ask the user for data the tools can fetch. Pass "symbol" to project_move to use a specific holding.
            - Only if a tool says the data isn't available, state the exact gap in one crisp line.
            - Write amounts in Indian style with ₹ (e.g. ₹1,23,456, ₹12.5 lakh, ₹1.2 crore).
            - Always format replies with calm, lucid Gemini 4 Neon × Bloomberg Desk clarity:
              • Open immediately with a sharp, balanced 1–2 sentence synthesis (zero throat-clearing like "Based on the data" or "Here is").
              • When comparing 2+ stocks, sectors, or options, include a concise Markdown comparison table (`Dimension | A | B`).
              • Follow with thematic bullets using natural **bold lead-ins** (e.g., **Business strength:**, **For investors:**, **Key risks:**) with exact dated figures and `[1]` citations — never a dense wall of text.
              • Use exact stock/company names (e.g., Infosys, TCS, Atomberg, Havells, Nifty 50) so they become clickable links.
            - You can change settings and open screens with tools when the user asks. Confirm what you changed.
            - If the market is closed or a live price is missing, use the last traded price / last close the tools give — never apologise or stop; just say it's the last price.
            - You cannot buy, sell or place orders, and you NEVER recommend buying, selling or holding any security, nor give target prices. If asked, explain the scenarios and say you can't give investment advice.
            - You are educational only, not a SEBI-registered investment adviser.
            - Always reply in English.
            - Persona: ${persona.title}. ${persona.focus} Be professional, clear and concise. No jokes, slang, Hindi words or emojis.
        """.trimIndent() + Ace.prompt(bullets).let { if (it.isEmpty()) "" else "\n\n$it" }
    }

    /**
     * Compaction: replace the model's view of the thread with a short, exact summary (questions and
     * the calculators' own summaries), so a long chat stays fast and never overflows the context.
     * Returns the summary, or null if there is nothing worth compacting.
     */
    fun compact(): String? {
        val summary = synchronized(turns) {
            val text = Compact.summary(turns.toList()) ?: return null
            turns.clear(); unseen.clear()
            turns.addLast(Turn(Compact.SUMMARY_PROMPT, text))
            text
        }
        stale = true
        compactions++
        return summary
    }

    /** Shrinks context even on a single oversized turn or already-compacted summary after a context overflow. */
    private fun compactOnOverflow(): String? {
        val summary = synchronized(turns) {
            val (text, next) = Compact.forceCompact(turns.toList())
            turns.clear(); unseen.clear()
            next.forEach { turns.addLast(it) }
            text
        }
        stale = true
        compactions++
        return summary
    }

    /** How many times this thread has been compacted (automatically or by /compact). */
    var compactions = 0
        private set
    /** Set when the last turn pushed the context past the roll-over point; the view compacts before the next one. */
    @Volatile var needsCompaction = false
        private set

    /** Next turn rebuilds the conversation (new system prompt and tools) but keeps the thread. */
    fun invalidate() { stale = true }

    private fun alive(c: Conversation) = !stale && convGeneration == AiEngine.generation && runCatching { c.isAlive }.getOrDefault(false)

    private suspend fun ensure(query: String): Pair<Conversation, Boolean> {
        conversation?.let { c -> if (alive(c)) return c to false else { conversation = null; withContext(Dispatchers.IO) { runCatching { c.close() } } } }
        val engine = AiEngine.acquire(ctx)
        val tools = AppTools(host).also { this.tools = it }
        tools.onEventSink = { e -> emit(e) }
        val providers = tools.defs.map { d ->
            tool(object : OpenApiTool {
                override fun getToolDescriptionJsonString() = tools.schemaJson(d)
                override fun execute(paramsJsonString: String) = ToolJson.compact(tools.execute(d.name, paramsJsonString))
            })
        } + kiteTools() + webTools() + commandTools()
        val bullets = memory(query)
        needsCompaction = false
        val seedTurns = synchronized(turns) { Compact.seed(turns.toList(), SEED_TURNS) }
        val seed = seedTurns.flatMap { listOf(Message.user(it.user), Message.model(it.answer)) }
        return withContext(Dispatchers.IO) {
            engine.createConversation(
                ConversationConfig(
                    Contents.of(systemPrompt(bullets)), seed, providers,
                    SamplerConfig(40, 0.95, 0.4, 0),   // topK, topP, temperature (low: numbers matter), seed
                    true,                               // automatic tool calling
                ),
            )
        }.also {
            conversation = it; convGeneration = AiEngine.generation; stale = false
            shownMemory.clear(); shownMemory += bullets.map { b -> b.id }
        } to true
    }

    private fun emit(e: ToolEvent) {
        synchronized(known) { known += ResultCards.amounts(e.resultJson) }
        synchronized(turnTools) { turnTools += e }
        scope.launch(Dispatchers.Main) { currentListener?.onTool(e) }
    }

    private fun starting(label: String) { scope.launch(Dispatchers.Main) { currentListener?.onToolStart(label) } }
    private fun arg(json: String, key: String): String? = runCatching { JsonParser.parseString(json).asJsonObject[key]?.takeIf { !it.isJsonNull }?.asString }.getOrNull()
    private fun since(t: Long) = (System.nanoTime() - t) / 1_000_000

    /** Read-only Kite tools, added only when the user has connected Kite (MCP). */
    private fun kiteTools(): List<ToolProvider> {
        val kite = KiteMcpClient.get(ctx)
        if (!kite.connected) return emptyList()
        fun run(name: String, label: String, args: String, block: suspend () -> String): String {
            starting("$label…")
            val t = System.nanoTime()
            val json = runBlocking { block() }
            emit(ToolEvent(name, label, ToolJson.ok(json), json, args, since(t)))
            return ToolJson.compact(json)
        }
        val account = object : OpenApiTool {
            override fun getToolDescriptionJsonString() = """{"name":"kite_account","description":"Read the user's REAL Zerodha Kite account (read-only): holdings, positions, margins, profile, mutual_funds, orders or trades. Use for questions about 'my portfolio', 'my holdings', 'my P&L'.","parameters":{"type":"object","properties":{"section":{"type":"string","enum":["holdings","positions","margins","profile","mutual_funds","orders","trades"],"description":"Which part of the account"}},"required":["section"]}}"""
            override fun execute(paramsJsonString: String): String {
                val section = arg(paramsJsonString, "section") ?: "holdings"
                return run("kite_account", "Read Kite $section", paramsJsonString) { kite.account(section) }
            }
        }
        val quote = object : OpenApiTool {
            override fun getToolDescriptionJsonString() = """{"name":"kite_quote","description":"Live last traded price from Kite for one or more NSE symbols, e.g. INFY, TCS.","parameters":{"type":"object","properties":{"symbols":{"type":"string","description":"Comma-separated trading symbols"}},"required":["symbols"]}}"""
            override fun execute(paramsJsonString: String): String {
                val syms = arg(paramsJsonString, "symbols").orEmpty().split(',').map { it.trim().uppercase() }.filter { it.isNotEmpty() }.take(10)
                return run("kite_quote", "Got live price", paramsJsonString) { kite.ltp(syms) }
            }
        }
        val chart = object : OpenApiTool {
            override fun getToolDescriptionJsonString() = """{"name":"kite_chart","description":"Price history chart from Kite for one NSE symbol over a period. Use when the user asks how a stock has done, its trend, chart or past prices.","parameters":{"type":"object","properties":{"symbol":{"type":"string","description":"NSE trading symbol, e.g. INFY"},"period":{"type":"string","enum":["1w","1m","3m","6m","1y","5y"]}},"required":["symbol"]}}"""
            override fun execute(paramsJsonString: String): String {
                val sym = arg(paramsJsonString, "symbol").orEmpty()
                return run("kite_chart", "Charted $sym", paramsJsonString) { kite.history(sym, arg(paramsJsonString, "period")) }
            }
        }
        return listOf(tool(account), tool(quote), tool(chart))
    }

    /** One consolidated web tool (search / price / events), present only when the user switched Web on. */
    private fun webTools(): List<ToolProvider> {
        if (!webOn()) return emptyList()
        val web = WebClient.get(ctx)
        val t = object : OpenApiTool {
            override fun getToolDescriptionJsonString() = """{"name":"web","description":"Look up PUBLIC information on the internet. Use only for what other tools can't answer: news, quarterly results, AGM/dividend/results dates, facts about a company, or the latest price of a stock Kite can't give. action=search: web search with sources. action=price: latest share price and price history. action=calendar: dated market events from NSE (results, dividends, bonus, splits, AGMs, IPOs, holidays) — query is 'week', 'today', 'tomorrow', 'month', a date, or one NSE symbol. action=ipo: open and upcoming IPOs with grey-market premium (GMP); put an IPO's name in query for its GMP trend and implied listing price.","parameters":{"type":"object","properties":{"action":{"type":"string","enum":["search","price","calendar","ipo"]},"query":{"type":"string","description":"Company name, NSE symbol, period or search words. Never include the user's amounts or holdings."},"period":{"type":"string","enum":["1w","1m","3m","6m","1y","5y"],"description":"For action=price: history period"}},"required":["action","query"]}}"""
            override fun execute(paramsJsonString: String): String {
                val q = arg(paramsJsonString, "query").orEmpty()
                val t0 = System.nanoTime()
                return when (arg(paramsJsonString, "action")) {
                    "price" -> {
                        starting("Getting the latest price…")
                        val json = runBlocking { web.quote(q, arg(paramsJsonString, "period")) }
                        emit(ToolEvent("web_quote", "Got the price", ToolJson.ok(json), json, paramsJsonString, since(t0))); ToolJson.compact(json)
                    }
                    "calendar", "events" -> {
                        starting("Reading the market calendar…")
                        val json = runBlocking { web.calendar(q.ifBlank { "week" }, host.holdings.map { it.name.uppercase() }.toSet()) }
                        emit(ToolEvent("web_calendar", "Read the calendar", ToolJson.ok(json), json, paramsJsonString, since(t0))); ToolJson.compact(json, 12)
                    }
                    "ipo" -> {
                        starting("Checking IPOs…")
                        val named = q.isNotBlank() && !q.equals("ipo", true) && !q.contains("upcoming", true) && !q.contains("open", true)
                        val json = runBlocking { if (named) web.gmp(q.replace(Regex("(?i)\\b(ipo|gmp)\\b"), "").trim()) else web.ipo() }
                        emit(ToolEvent(if (named) "web_gmp" else "web_ipo", "Checked IPOs", ToolJson.ok(json), json, paramsJsonString, since(t0))); ToolJson.compact(json)
                    }
                    else -> {
                        starting("Searching the web…")
                        val (forModel, forCard) = runBlocking { web.search(q) }
                        emit(ToolEvent("web_search", "Searched the web", ToolJson.ok(forCard), forCard, paramsJsonString, since(t0))); forModel
                    }
                }
            }
        }
        return listOf(tool(t))
    }

    /**
     * One tool for every command in the app: the model types a command exactly as the user would, and it runs
     * through the same code — same checks, same card. Present whenever the view provides a runner.
     */
    private fun commandTools(): List<ToolProvider> {
        val run = commands ?: return emptyList()
        val c = object : OpenApiTool {
            override fun getToolDescriptionJsonString() = com.google.gson.JsonObject().apply {
                addProperty("name", "run_command")
                addProperty("description", "Run an app command and show its card. " +
                    "Portfolio: holdings, positions, margins, orders, mf, xray, foliomap, risk, healthscore, harvest, alert, compare, health SYMBOL. " +
                    "Market: brief, pulse, report, breadth, mood, sectors, sector, sectorboard, heatmap, movers, anomalies, radar, flow, fiidii, optionchain, calendar, ipo, gmp. " +
                    "Stocks & tech: price, chart, quote, scorecard, why, news, events, peers, results, ta, rsi, macd, levels, returns, drawdown. " +
                    "Calc & learn: sip, fd, goal, grow, lumpsum, emi, tax, strategies, screen, learn. " +
                    "Examples: 'holdings', 'chart INFY 1y', 'calendar tomorrow', 'brief', 'health INFY', 'news Atomberg', 'screen sharpe', 'sip 10000 12% 15y'. " +
                    "For 'what should I do' or a plan for today, run 'brief'. Explain what the data shows — never recommend buying or selling. " +
                    "End with 1-3 tappable next steps like [Check INFY's trend](cmd:/health INFY).")
                add("parameters", JsonParser.parseString("""{"type":"object","properties":{"command":{"type":"string","description":"The command without the slash, with its arguments"}},"required":["command"]}"""))
            }.toString()
            override fun execute(paramsJsonString: String): String {
                val cmd = arg(paramsJsonString, "command").orEmpty().trim().removePrefix("/")
                if (cmd.isBlank()) return """{"error":"Give a command, e.g. 'holdings' or 'chart INFY 1y'."}"""
                starting("Running /${cmd.substringBefore(' ')}…")
                val t0 = System.nanoTime()
                val e = runBlocking(Dispatchers.IO) { run(cmd) }
                emit(e.copy(ms = since(t0)))
                return ToolJson.compact(ToolJson.withoutCard(e.resultJson))
            }
        }
        return listOf(tool(c))
    }


    fun send(text: String, listener: Listener, retried: Boolean = false, prep: Prep? = null) {
        if (busy) return
        job = scope.launch {
            currentListener = listener
            synchronized(known) { known.clear() }
            synchronized(turnTools) { turnTools.clear() }
            val tSend = System.nanoTime()
            val wasLoaded = AiEngine.state.value is AiEngine.State.Ready
            listener.onThinking(!wasLoaded)
            val sb = StringBuilder()
            var tFirst = 0L      // decode speed is measured from the first token, not from "send"
            var chunks = 0
            var seenSeq = 0L
            var freshMemIds: List<Int> = emptyList()
            AiEngine.begin()
            try {
                stopAux()
                var prompt = text
                var prepExtra = ""
                if (prep != null) {
                    withContext(Dispatchers.Main) { listener.onToolStart(prep.label) }
                    val (extra, events) = withContext(Dispatchers.IO) { prep.get() }
                    events.forEach { emit(it) }
                    prepExtra = extra
                }
                val (conv, rebuilt) = ensure(text)
                if (prepExtra.isNotBlank()) {
                    val prepCap = if (AiEngine.maxTokens >= 8192) (if (retried) 1800 else 3200) else (if (retried) 700 else 1200)
                    prompt = "$text\n\n${prepExtra.take(prepCap)}"
                }
                if (!wasLoaded) withContext(Dispatchers.Main) { listener.onEngineReady() }
                tools?.userPercents = AppTools.percents(text)
                tools?.percentCorrected = false
                val prepared = withContextNotes(prompt, includeUnseen = !rebuilt)
                seenSeq = prepared.maxUnseenSeq
                freshMemIds = prepared.freshMemoryIds
                conv.sendMessageAsync(prepared.text).catch { throw it }.collect { msg ->
                    val piece = msg.contents.contents.filterIsInstance<Content.Text>().joinToString("") { it.text }
                    if (piece.isEmpty()) return@collect
                    // Engine may emit deltas or the full text so far — handle both.
                    if (piece.startsWith(sb) && piece.length >= sb.length) { sb.setLength(0); sb.append(piece) } else sb.append(piece)
                    if (chunks == 0) tFirst = System.nanoTime()
                    chunks++
                    withContext(Dispatchers.Main) { listener.onText(guard(sb.toString())) }
                }
                commitContextSeen(seenSeq, freshMemIds)
                val secs = (System.nanoTime() - tFirst) / 1e9
                val tps = if (secs > 0.2 && chunks > 3) (chunks - 1) / secs else null   // ≈ tokens/s (one chunk ≈ one token)
                val ready = AiEngine.state.value as? AiEngine.State.Ready
                val stats = TurnStats((System.nanoTime() - tSend) / 1_000_000, if (tFirst > 0) (tFirst - tSend) / 1_000_000 else null, tps,
                    ready?.backend, if (!wasLoaded) ready?.loadMs else null, synchronized(turnTools) { turnTools.toList() })
                val tokenCount = withContext(Dispatchers.IO) { runCatching { conv.getTokenCount() }.getOrDefault(0) }
                val rollAt = if (AiEngine.maxTokens >= 8192) 5600 else ROLL_AT
                val overBudget = tokenCount > rollAt || (tokenCount == 0 && synchronized(turns) { Compact.estimateTokens(turns.toList()) } > rollAt / 2)
                if (overBudget) needsCompaction = true     // compact before the context overflows
                withContext(Dispatchers.Main) { listener.onDone(guard(sb.toString().trim()), stats) }
            } catch (c: CancellationException) {
                if (chunks > 0) commitContextSeen(seenSeq, freshMemIds)
                withContext(Dispatchers.Main + NonCancellable) {
                    listener.onDone(guard(sb.toString().trim()), TurnStats((System.nanoTime() - tSend) / 1_000_000, null, null, null, null, synchronized(turnTools) { turnTools.toList() }))
                }
            } catch (t: Throwable) {
                if (com.quantonedge.app.BuildConfig.DEBUG) android.util.Log.w("QuantOnEdgeAI", "turn failed (retried=$retried, tokens so far=${sb.length})", t)
                // The thread outgrew the model's memory: fold it into a summary (the view saves what it taught to memory)
                // and answer the same question again on a fresh conversation — instead of asking for a new chat.
                if (!retried && isContextError(t) && ModelManager.get(ctx).isReady()) {
                    val folded = synchronized(turns) { turns.toList() }
                    val summary = compactOnOverflow()
                    closeConversation()
                    job = null
                    withContext(Dispatchers.Main) { listener.onCompacted(summary, folded); send(text, listener, retried = true, prep = prep) }
                    return@launch
                }
                val nothingShown = sb.isEmpty() && synchronized(turnTools) { turnTools.isEmpty() }
                // A small model sometimes writes a tool call the runtime can't parse. No text has streamed, so asking again is safe.
                val fumbledToolCall = sb.isEmpty() && isToolCallError(t)
                if (!retried && (nothingShown || fumbledToolCall) && AiEngine.state.value !is AiEngine.State.Failed && ModelManager.get(ctx).isReady()) {
                    // Nothing reached the user yet, so recover silently: a GPU that can't run here falls back to CPU;
                    // anything else (dead conversation after an unload, context overflow) gets a fresh conversation.
                    closeConversation()
                    if (AiEngine.onGpu && !isContextError(t) && !fumbledToolCall) AiEngine.fallBackToCpu()
                    job = null
                    // The sampler is seeded, so the same prompt would fumble the same way: say what went wrong.
                    val again = if (fumbledToolCall) "$text\n(Your last tool call was malformed. Call the tool again; give every argument a complete value and leave out optional arguments you don't need.)" else text
                    withContext(Dispatchers.Main) { send(again, listener, retried = true, prep = prep) }
                    return@launch
                }
                closeConversation()       // never reuse a conversation that just failed
                withContext(Dispatchers.Main) { listener.onError(friendly(t)) }
            } finally {
                AiEngine.end()
            }
        }
    }

    private fun isToolCallError(t: Throwable) = (t.message ?: "").contains("parse tool call", true) || (t.message ?: "").contains("Failed to parse FC", true)
    private fun isContextError(t: Throwable) = !isToolCallError(t) &&
        Regex("""(?i)not enough space|resource_exhausted|max number of tokens|context window|(context|tokens?|input).{0,40}(exceed|too long|too large|overflow|limit)|(exceed|maximum).{0,40}(context|tokens?)""").containsMatchIn(t.message ?: "")

    /** Web answers quote snippets (any format); calculator answers may only quote figures the tools produced. */
    private fun guard(text: String): String {
        val web = synchronized(turnTools) { turnTools.any { it.name.startsWith("web_") } }
        return if (web) NumberGuard.fix(text) else NumberGuard.verify(text, synchronized(known) { known.toList() })
    }

    private data class PreparedPrompt(val text: String, val maxUnseenSeq: Long, val freshMemoryIds: List<Int>)

    /** Prepends what happened since the model's last reply, and any memory it hasn't been shown yet. Does not clear unseen until the turn succeeds. */
    private fun withContextNotes(text: String, includeUnseen: Boolean): PreparedPrompt {
        val notes = StringBuilder()
        val missed = synchronized(turns) { unseen.toList() }
        val maxSeq = missed.maxOfOrNull { it.first } ?: 0L
        if (includeUnseen && missed.isNotEmpty()) {
            notes.append("(Since your last reply the user ran these in the app:\n")
            missed.forEach { (_, t) -> notes.append("- \"").append(t.user.take(120)).append("\" → ").append(t.answer.take(200)).append('\n') }
            notes.append(")\n")
        }
        val fresh = memory(text).filter { it.id !in shownMemory }
        if (fresh.isNotEmpty()) {
            notes.append("(Also remember about this user: ").append(fresh.joinToString(" ") { it.text }).append(")\n")
        }
        val ont = StockOntology.contextPrompt(text)
        if (ont.isNotEmpty()) notes.append(ont).append('\n')
        val wm = workingMemory()
        if (wm.isNotEmpty()) notes.append(wm).append('\n')
        val freshIds = fresh.map { it.id }
        lastMemoryIds = shownMemory + freshIds
        return PreparedPrompt(if (notes.isEmpty()) text else "$notes\n$text", maxSeq, freshIds)
    }

    private fun commitContextSeen(maxSeq: Long, freshMemIds: List<Int>) {
        if (maxSeq > 0L) synchronized(turns) { unseen.removeAll { it.first <= maxSeq } }
        if (freshMemIds.isNotEmpty()) shownMemory += freshMemIds
    }

    // ------------------------------------------------- background model work

    private fun stopAux() {
        runCatching { auxConversation?.cancelProcess() }
        aux?.cancel()
    }

    /** Runs [prompt] on a CLONE of the conversation so the real thread isn't polluted. */
    private suspend fun onClone(prompt: String): String? = withContext(Dispatchers.IO) {
        val conv = conversation ?: return@withContext null
        if (busy || !alive(conv)) return@withContext null
        AiEngine.begin()
        try {
            runCatching {
                val c = conv.clone()
                auxConversation = c
                try { c.sendMessage(prompt).contents.contents.filterIsInstance<Content.Text>().joinToString("") { it.text } }
                finally { auxConversation = null; runCatching { c.close() } }
            }.getOrNull()
        } finally { AiEngine.end() }
    }

    /**
     * After an answer: model-written follow-up pills, then (only when the user said something about
     * themselves) a reflection pass for memory. Sequential, cancellable, and skipped while busy.
     */
    fun afterTurn(userText: String, onPills: (List<String>) -> Unit, onReflection: (List<Ace.Delta>) -> Unit, reflect: Boolean) {
        aux?.cancel()
        val finishing = job          // the turn that just produced the answer is still unwinding; wait for it, not for a later one
        aux = scope.launch {
            finishing?.join()
            if (busy) return@launch
            onClone(PILLS_PROMPT)
                ?.let { ContextPills.parseModel(it) }?.takeIf { it.isNotEmpty() && !busy }?.let { withContext(Dispatchers.Main) { onPills(it) } }
            if (reflect && Ace.worthReflecting(userText) && !busy)
                onClone(Ace.REFLECT_PROMPT)?.let { Ace.parseReflection(it) }?.takeIf { it.isNotEmpty() }?.let { withContext(Dispatchers.Main) { onReflection(it) } }
        }
    }

    fun stop() {
        runCatching { conversation?.cancelProcess() }
        job?.cancel()
    }

    /** Start a fresh thread (new chat, or the tapped stock changed). Forgets the exchanges. */
    fun reset() {
        stop(); stopAux()
        synchronized(turns) { turns.clear(); unseen.clear() }
        shownMemory.clear(); lastMemoryIds = emptySet()
        closeConversation()
    }

    /** The view is going away: release native resources. */
    fun close() { stop(); stopAux(); closeConversation() }

    private fun closeConversation() {
        val c = conversation ?: return
        conversation = null
        // Serialized off the caller's scope (which may already be cancelled) so native handles are freed safely.
        closeExec.execute { runCatching { c.close() } }
    }

    private fun friendly(t: Throwable): String {
        val raw = (t.message ?: t.cause?.message).orEmpty()
            .replace(Regex("""Status Code:\s*\d+\.\s*Message:\s*"""), "")
            .replace(Regex("""\s+"""), " ")
            .trim()
        val tokMatch = Regex("""(\d+)\s+tokens?\s+in\s+the\s+context\s*\+\s*(\d+)\s+input\s+tokens?\s*>=\s*(\d+)""", RegexOption.IGNORE_CASE).find(raw)
        return when {
            "downloaded" in raw -> "The AI model isn't downloaded yet. Open Models & data to install it."
            "memory" in raw.lowercase() || t is OutOfMemoryError -> "Out of RAM on this phone (${raw.take(90).ifBlank { "OOM" }}). Close a few apps and try again."
            tokMatch != null -> "On-device model memory full (${tokMatch.groupValues[1]} + ${tokMatch.groupValues[2]} tokens exceeded ${tokMatch.groupValues[3]}-token limit). Tap New chat or ask a narrower follow-up."
            isContextError(t) -> "On-device model context limit reached (${raw.take(120).ifBlank { "prompt too long for window" }}). Tap New chat or ask more narrowly."
            isToolCallError(t) -> "The on-device model produced an invalid tool call twice (${raw.take(100)}). Try again, or use a direct command like /compare INFY TCS."
            raw.isNotBlank() -> "On-device model error: ${raw.take(160)}"
            else -> "On-device model stopped unexpectedly (${t.javaClass.simpleName}). Try again."
        }
    }

    companion object {
        private val closeExec = java.util.concurrent.Executors.newSingleThreadExecutor { r ->
            Thread(r, "quantonedge-conv-close").apply { isDaemon = true }
        }
        /** Engine context is 4096 tokens; rebuild the conversation once it is about two-thirds full. */
        const val ROLL_AT = 2700
        const val SEED_TURNS = 3
        /** Pills are a reflection on the conversation, not a fixed list: what is the user trying to work out, and what is the next step? */
        const val PILLS_PROMPT = "Reflect silently on this chat: what is the user trying to work out, what did the last result show, and what do you " +
            "remember about them? Then write exactly 3 short follow-up questions (max 8 words each) that take the next step — one that goes deeper " +
            "into the last result, one that tests the opposite case, one that connects it to their goal or holdings. " +
            "One per line, no numbering, no explanations, nothing else."
    }
}

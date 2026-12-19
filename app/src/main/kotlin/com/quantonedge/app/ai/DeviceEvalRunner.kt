package com.quantonedge.app.ai

import android.content.Context
import android.util.Log
import com.google.gson.Gson
import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Terminal
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

/**
 * Debug-only On-Device Live Bloomberg Evaluation Runner (200 or 1,000 rigorous live queries via ADB):
 *   adb shell am start -n com.quantonedge.app/.MainActivity --ei eval_count 1000 --ez eval_web true
 *
 * Exercises the phone's REAL live WebClient (hidden browser DuckDuckGo, Google News India RSS, Yahoo Finance,
 * NSE cookies, InvestorGain GMP, World Bank, MFAPI), MarketPack, KnowledgePack, KiteMcpClient,
 * StockOntology, ConversationContext (pronouns + elliptical focus-pin + mid-flow tangent/resume + restart),
 * Bloomberg mnemonics & desk plans, Planner, Tickers, ContextPills, and ResponseFormatter readability checks.
 *
 * Zero networking code here (delegates strictly through ChatView); writes only to private filesDir + Logcat.
 */
object DeviceEvalRunner {
    private const val TAG = "QuantOnEdgeEval"
    private val gson = Gson()

    data class EvalRow(
        val idx: Int,
        val suite: String,
        val query: String,
        val route: String,
        val status: String,          // PASS | NEEDS_SETUP | WEAK | FAIL
        val ms: Long,
        val chars: Int,
        val entities: Int,
        val pills: List<String>,
        val detail: String,
    )

    suspend fun run(
        ctx: Context,
        envProvider: () -> ChatFlow.Env,
        runner: suspend (String) -> ToolEvent,
        targetCount: Int = 200,
        onProgress: (String) -> Unit = {},
    ): String {
        val tStart = System.currentTimeMillis()
        val rows = mutableListOf<EvalRow>()
        val env = envProvider()
        val totalGoal = targetCount.coerceIn(50, 1200)
        Log.i(TAG, "=== START $totalGoal-QUERY ON-DEVICE LIVE EVAL | env=$env ===")
        onProgress("Running $totalGoal-query live Bloomberg evaluation…")

        var idx = 0
        suspend fun evalOne(
            suite: String,
            q: String,
            convo: ConversationContext? = null,
            expectErrorOk: Boolean = false,
            assertCheck: ((effective: String, output: String) -> String?)? = null,
        ) {
            if (rows.size >= totalGoal) return
            idx++
            val t0 = System.nanoTime()
            val curEnv = envProvider()
            val resolved = convo?.resolveInput(q)
            val effective = resolved?.resolvedText ?: q
            val pinFocus = if (resolved?.keepFocus == true) resolved.referencedEntities.firstOrNull() else null
            var routeDesc = ""
            var status = "PASS"
            var detail = ""
            var chars = 0
            var entityCount = 0
            var pills = emptyList<String>()

            try {
                when (val ra = resolved?.resumeAction) {
                    is ConversationContext.ResumeAction.ContinuePlan -> {
                        routeDesc = "ResumePlan(${ra.plan.remainingSteps.size})"
                        ra.plan.entityId?.let { StockOntology.resolve(it) }?.let { ent ->
                            convo.recordTurn(ra.plan.originalQuestion, listOf(ent))
                        }
                        val firstCmd = ra.plan.remainingSteps.firstOrNull()?.command
                        if (firstCmd != null) {
                            val ev = withTimeoutOrNull(20_000L) { runner(firstCmd) }
                            val sum = ResponseFormatter.format(ev?.let { ToolJson.summary(it.resultJson) }.orEmpty())
                            chars = sum.length
                            entityCount = Tickers.findEntities(sum, Tickers.known).size
                            status = if (ev?.ok == true) "PASS" else if (ra.plan.remainingSteps.first().optional) "PASS" else "FAIL"
                            detail = "resumed $firstCmd -> ${sum.replace('\n', ' ').take(120).ifBlank { ToolJson.error(ev?.resultJson.orEmpty()).orEmpty() }}"
                        }
                        convo.clearSuspendedPlan()
                    }
                    is ConversationContext.ResumeAction.ReturnToTopic -> {
                        routeDesc = "ReturnTo(${ra.entity.id})"
                        convo.recordTurn(q, listOf(ra.entity))
                        pills = ContextPills.entityPills(ra.entity, curEnv.webOn)
                        chars = ra.entity.name.length + ra.entity.note.length
                        entityCount = 1
                        detail = "returned to ${ra.entity.name} | pills=${pills.take(3)}"
                    }
                    is ConversationContext.ResumeAction.Recap -> {
                        routeDesc = "Recap"
                        val formatted = ResponseFormatter.format(ra.markdown)
                        chars = formatted.length
                        entityCount = Tickers.findEntities(formatted, Tickers.known).size
                        pills = ra.pills
                        detail = formatted.replace('\n', ' ').take(140)
                    }
                    null -> {
                        val action = ChatFlow.route(effective, curEnv)
                        routeDesc = action::class.simpleName ?: "Action"
                        when (action) {
                            is ChatFlow.Action.Term, is ChatFlow.Action.Web, is ChatFlow.Action.Chart,
                            is ChatFlow.Action.KiteRead, is ChatFlow.Action.Tool -> {
                                val cmd = when (action) {
                                    is ChatFlow.Action.Term -> "/${action.id} ${action.arg}".trim()
                                    is ChatFlow.Action.Web -> if (effective.startsWith("/")) effective else when (action.kind) {
                                        ChatFlow.WebKind.SEARCH -> "/web ${action.query}"
                                        ChatFlow.WebKind.PRICE -> "/price ${action.query}"
                                        ChatFlow.WebKind.EVENTS -> "/events ${action.query}"
                                        ChatFlow.WebKind.CALENDAR -> "/calendar ${action.query}"
                                        ChatFlow.WebKind.IPO -> "/ipo"
                                        ChatFlow.WebKind.GMP -> "/gmp ${action.query}".trim()
                                    }
                                    is ChatFlow.Action.Chart -> "/chart ${action.symbol} ${action.period ?: "6m"}".trim()
                                    is ChatFlow.Action.KiteRead -> if (action.section == "mutual_funds") "/mf" else "/${action.section}"
                                    is ChatFlow.Action.Tool -> effective
                                }
                                val ev = withTimeoutOrNull(22_000L) { runner(cmd) }
                                if (ev == null) {
                                    status = "FAIL"; detail = "TIMEOUT >22s for $cmd"
                                } else if (ev.ok) {
                                    val learned = StockOntology.realizeFromTool(ev.name, ev.resultJson, q)
                                    val sum = ToolJson.summary(ev.resultJson).orEmpty()
                                    val ext = ResponseFormatter.format(if (ev.name == "web_search") WebData.extractBriefing(WebData.resultsOf(ev.resultJson)) else sum)
                                    val readIssues = ResponseFormatter.readabilityIssues(ext)
                                    chars = ext.length
                                    val foundEnts = (listOfNotNull(pinFocus) + StockOntology.findInText(q, Tickers.known).map { it.entity } + learned + StockOntology.findInText(ext, Tickers.known).map { it.entity }).distinctBy { it.id }
                                    entityCount = foundEnts.size
                                    convo?.recordTurn(q, foundEnts, ev.name, pinPrimary = pinFocus)
                                    pills = ContextPills.build(ContextPills.Ctx(curEnv.kite == ChatFlow.Kite.CONNECTED, emptyList(), ev.name, ev.resultJson, q, curEnv.webOn, entities = foundEnts, lastAnswer = ext))
                                    val hasCard = runCatching { JsonParser.parseString(ev.resultJson).asJsonObject }.getOrNull()?.let { it.has("card") || it.has("results") || it.has("price") || it.has("ipos") || it.has("events") || it.has("holdings") || it.has("orders") || it.has("positions") || it.has("future_value") || it.has("in_hand") || it.has("value_after") } == true
                                    val customErr = assertCheck?.invoke(effective, ext)
                                    status = when {
                                        customErr != null -> "FAIL"
                                        chars < 12 && !hasCard -> "WEAK"
                                        readIssues.isNotEmpty() -> "WEAK"
                                        ev.name == "term_news" && ext.contains("Bids Offers", true) -> "WEAK"
                                        else -> "PASS"
                                    }
                                    val noteTag = if (effective != q) "[resolved: $effective] " else ""
                                    val errTag = if (customErr != null) "[ASSERT: $customErr] " else ""
                                    val readTag = if (readIssues.isNotEmpty()) "[READABILITY: ${readIssues.joinToString()}] " else ""
                                    detail = noteTag + errTag + readTag + ext.replace('\n', ' ').take(150)
                                } else {
                                    val err = ToolJson.error(ev.resultJson) ?: "failed"
                                    status = when {
                                        expectErrorOk -> "PASS"
                                        err.contains("Kite", true) || err.contains("market history", true) || err.contains("knowledge", true) || err.contains("portfolio", true) || err.contains("No holdings", true) -> "NEEDS_SETUP"
                                        err.contains("No IPO matching", true) && q.contains("gmp", true) -> "PASS"
                                        err.contains("No recent news", true) && q.contains("NOSUCH", true) -> "PASS"
                                        else -> "FAIL"
                                    }
                                    val noteTag = if (effective != q) "[resolved: $effective] " else ""
                                    detail = "${noteTag}ERR: ${err.take(140)}"
                                }
                            }
                            is ChatFlow.Action.Plan -> {
                                val steps = action.plan.steps
                                routeDesc = "Plan(${steps.size})"
                                var ranOk = 0
                                val sums = mutableListOf<String>()
                                val planEnts = mutableListOf<StockOntology.Entity>()
                                val toRun = steps.take(2)
                                for (st in toRun) {
                                    val ev = withTimeoutOrNull(20_000L) { runner(st.command) }
                                    if (ev?.ok == true) {
                                        ranOk++
                                        planEnts += StockOntology.realizeFromTool(ev.name, ev.resultJson, q)
                                        sums += ToolJson.summary(ev.resultJson).orEmpty()
                                    }
                                }
                                val directEnts = StockOntology.findInText(q, Tickers.known).map { it.entity }
                                val orderedEnts = (directEnts + planEnts).distinctBy { it.id }
                                if (convo != null && steps.size > toRun.size) {
                                    val prim = orderedEnts.firstOrNull()
                                    convo.suspendPlan(action.plan, q, prim?.id, steps.drop(toRun.size), toRun.mapIndexed { i, s -> s.title to sums.getOrElse(i) { "" } }, toRun.map { it.command }.toSet())
                                    prim?.let { convo.recordTurn(q, listOf(it)) }
                                }
                                val joined = sums.joinToString(" | ")
                                chars = joined.length
                                entityCount = Tickers.findEntities(joined, Tickers.known).size
                                pills = (convo?.resumePills().orEmpty() + orderedEnts.take(1).flatMap { ContextPills.entityPills(it, curEnv.webOn) }).distinct()
                                status = if (ranOk > 0) "PASS" else if (steps.all { it.optional }) "PASS" else "FAIL"
                                detail = "${action.plan.goal} ($ranOk/${toRun.size} live): ${joined.take(120)}"
                            }
                            is ChatFlow.Action.ConnectKite, is ChatFlow.Action.EnableWeb, is ChatFlow.Action.NeedArtifact -> {
                                status = "NEEDS_SETUP"; detail = action.toString().take(120)
                            }
                            is ChatFlow.Action.Model -> {
                                val ont = StockOntology.contextPrompt(effective)
                                val wm = convo?.promptNote().orEmpty()
                                chars = effective.length + ont.length + wm.length
                                entityCount = StockOntology.findInText(effective).size
                                status = "PASS"
                                detail = "Model prompt ready: '${effective.take(80)}' ${if (ont.isNotBlank()) "[+ontology]" else ""} ${if (wm.isNotBlank()) "[+workingMem]" else ""}"
                            }
                            ChatFlow.Action.Help, ChatFlow.Action.ShowMemory, ChatFlow.Action.Setup, ChatFlow.Action.Clear,
                            is ChatFlow.Action.Remember, ChatFlow.Action.Compact, ChatFlow.Action.ForgetAll, ChatFlow.Action.Ignore -> {
                                status = "PASS"; detail = "App action: $routeDesc"
                            }
                            is ChatFlow.Action.Unknown -> {
                                status = if (expectErrorOk) "PASS" else "FAIL"; detail = "Unknown: ${action.name}"
                            }
                            ChatFlow.Action.NeedModel -> {
                                status = "NEEDS_SETUP"; detail = "Model not downloaded"
                            }
                        }
                    }
                }
            } catch (t: Throwable) {
                status = "FAIL"
                detail = "EXCEPTION ${t.javaClass.simpleName}: ${t.message?.take(120)}"
            }

            val ms = (System.nanoTime() - t0) / 1_000_000
            val row = EvalRow(idx, suite, q, routeDesc, status, ms, chars, entityCount, pills.take(4), detail)
            rows += row
            if (totalGoal <= 250 || status != "PASS" || idx % 25 == 0 || idx <= 20) {
                Log.i(TAG, "[%04d/%d] %-11s %-12s %5dms ent=%d | %-34s -> %s".format(idx, totalGoal, status, suite, ms, entityCount, q.take(34), detail.take(100)))
            }
            val step = if (totalGoal >= 500) 50 else 20
            if (idx % step == 0) onProgress("Evaluated $idx / $totalGoal live Bloomberg queries…")
        }

        // =========================================================================
        // Suite 1: Core Commands, Index Charts, Real Results & Shorthand Aliases (42)
        // =========================================================================
        val s1 = listOf(
            "/setup", "/holdings", "/pnl", "/positions", "/margins", "/orders", "/mf", "/mutual_funds",
            "/chart INFY 1y", "/chart Tata Motors 6m", "/chart HDFC Bank 1m", "/chart SENSEX 1y", "/chart BANKNIFTY 1y",
            "/price INFY", "/price Tata Motors", "/price Zomato", "/price NIFTY", "/price SENSEX", "/price BANKNIFTY",
            "/calendar", "/calendar today", "/calendar week", "/calendar month", "/ipo", "/gmp", "/gmp Atomberg",
            "/events INFY", "/events RELIANCE", "/results today", "/results Atomberg", "/web Atomberg IPO valuation 2026",
            "/fd 3", "/goal 1 crore", "/grow 1 lakh 12% 10y", "/move 15", "/tax",
            "/memory", "/help", "/chain NIFTY", "/stock INFY", "/alerts", "/leaders",
        )
        for (q in s1) evalOne("CoreCmd", q)
        // Strict domain assertions learned from 200-query phone run:
        evalOne("CoreCmd", "/chart NIFTY 1y", assertCheck = { _, out ->
            if (!Regex("""2\d,\d{3}""").containsMatchIn(out)) "NIFTY chart must be index level (~25k), got: ${out.take(80)}" else null
        })
        evalOne("CoreCmd", "/results INFY", assertCheck = { _, out ->
            if (!out.contains("INFY", true) && !out.contains("Infosys", true)) "Expected INFY quarterly results, got: ${out.take(80)}" else null
        })

        // =========================================================================
        // Suite 2: Bloomberg Terminal Function-Key Mnemonics (bare + slash) (52)
        // =========================================================================
        val s2Bloomberg = listOf(
            "WEI", "ECO", "TOP", "MOST", "PORT", "BETA",
            "GP INFY 1y", "GP NIFTY 1y", "GP Tata Motors 6m", "GP RELIANCE 1m", "GP HDFCBANK 1y",
            "CN Atomberg", "CN RELIANCE", "CN Zepto", "CN Tata Motors", "CN PSU Banks",
            "FA INFY", "FA TCS", "FA RELIANCE", "FA HDFCBANK",
            "RV IT", "RV INFY", "RV Auto", "RV PSU Banks",
            "OMON NIFTY", "OMON BANKNIFTY", "OVME NIFTY", "OVME BANKNIFTY",
            "ANR INFY", "ANR TCS", "DVD INFY", "DVD RELIANCE", "HDS INFY", "HDS RELIANCE", "GIP INFY", "GIP TCS",
            "DES INFY", "DES RELIANCE", "DES Tata Motors", "DES Atomberg", "DES PSU Banks",
            "/wei", "/eco", "/top", "/most", "/port", "/beta", "/gp INFY 6m", "/cn INFY", "/fa INFY", "/rv IT", "/omon NIFTY",
        )
        for (q in s2Bloomberg) evalOne("Bloomberg", q)

        // =========================================================================
        // Suite 3: ALL 95+ Terminal Features Live on Device
        // =========================================================================
        val termArgFor = mapOf(
            "screen" to "sharpe", "health" to "INFY", "learn" to "momentum", "screens" to "quality",
            "sector" to "IT", "why" to "INFY", "find" to "above 200 day", "concall" to "INFY",
            "heatmap" to "NIFTY BANK", "flow" to "INFY", "announcements" to "INFY", "filings" to "INFY",
            "insider" to "RELIANCE", "quote" to "INFY", "shareholding" to "INFY", "mindmap" to "INFY",
            "scorecard" to "INFY", "peers" to "IT", "history" to "INFY", "ta" to "INFY", "rsi" to "INFY",
            "macd" to "INFY", "drawdown" to "INFY", "returns" to "INFY", "seasonality" to "INFY",
            "compare" to "INFY TCS", "levels" to "INFY", "volatility" to "INFY", "optionchain" to "NIFTY",
            "pcr" to "NIFTY", "maxpain" to "NIFTY", "ivsmile" to "NIFTY", "straddle" to "NIFTY",
            "oichange" to "NIFTY", "expiries" to "NIFTY", "fund" to "parag parikh",
            "fundcompare" to "parag flexi vs nifty 50 index",
            "sipreal" to "parag flexi 10000 5y",
            "sip" to "10000 12% 15y", "stepup" to "10000 10 12 15", "swp" to "50l 40000 10",
            "emi" to "50l 8.5 20", "retire" to "1l 20", "lumpsum" to "5l 12 10", "news" to "INFY",
        )
        for (f in Terminal.FEATURES) {
            if (f.id == "data") continue
            val arg = termArgFor[f.id].orEmpty()
            evalOne("Terminal", "/${f.id} $arg".trim())
        }

        // =========================================================================
        // Suite 4: Human-Like Context Memory, Focus-Pin, Detours, Resume & Restarts
        // =========================================================================
        run {
            val flow = ConversationContext()
            evalOne("MidFlow", "tell me about atom berg", flow)
            evalOne("MidFlow", "/price NIFTY", flow)
            evalOne("MidFlow", "/gold", flow)
            evalOne("MidFlow", "where were we?", flow)
            evalOne("MidFlow", "continue", flow)
            evalOne("MidFlow", "and its peers?", flow, assertCheck = { eff, _ ->
                if (!eff.startsWith("/compare")) "Expected /compare peers, got $eff" else null
            })
            // Critical regression test from 200-query run: Atomberg MUST stay pinned after "and its peers?"!
            evalOne("MidFlow", "and its GMP?", flow, assertCheck = { eff, _ ->
                if (!eff.contains("Atomberg", true)) "Focus hijacked! Expected /gmp Atomberg, got $eff" else null
            })
            evalOne("MidFlow", "what about valuation?", flow, assertCheck = { eff, _ ->
                if (!eff.contains("Atomberg", true)) "Focus hijacked! Expected Atomberg valuation, got $eff" else null
            })
            val savedJson = flow.toJson()
            val reloaded = ConversationContext().apply { loadJson(savedJson) }
            evalOne("MidFlow", "and news?", reloaded, assertCheck = { eff, _ ->
                if (!eff.contains("Atomberg", true)) "Restart lost Atomberg focus: $eff" else null
            })
            evalOne("MidFlow", "/news Tata Motors", reloaded)
            evalOne("MidFlow", "chart it 1y", reloaded)
            evalOne("MidFlow", "/fx", reloaded)
            evalOne("MidFlow", "back to Tata Motors", reloaded)
            evalOne("MidFlow", "/news INFY", reloaded)
            evalOne("MidFlow", "compare them", reloaded)
            evalOne("MidFlow", "why did it move?", reloaded)
            evalOne("MidFlow", "what if it drops 20%?", reloaded)
            evalOne("MidFlow", "go back", reloaded)
            evalOne("MidFlow", "its events?", reloaded)
            evalOne("MidFlow", "back to Atomberg", reloaded)
            evalOne("MidFlow", "its latest news", reloaded)
            evalOne("MidFlow", "where were we?", reloaded)

            // Extra institutional mid-flow sequences when running 1000-query stress suite
            if (totalGoal > 250) {
                val flow2 = ConversationContext()
                evalOne("MidFlow", "DES RELIANCE", flow2)
                evalOne("MidFlow", "/vix", flow2)
                evalOne("MidFlow", "/fiidii", flow2)
                evalOne("MidFlow", "where were we?", flow2)
                evalOne("MidFlow", "continue", flow2)
                evalOne("MidFlow", "and its events?", flow2, assertCheck = { eff, _ -> if (!eff.contains("RELIANCE", true)) "Expected RELIANCE events, got $eff" else null })
                evalOne("MidFlow", "and its chart 6m?", flow2, assertCheck = { eff, _ -> if (!eff.contains("RELIANCE", true)) "Expected RELIANCE chart, got $eff" else null })
                evalOne("MidFlow", "and its financials?", flow2, assertCheck = { eff, _ -> if (!eff.contains("RELIANCE", true)) "Expected RELIANCE financials, got $eff" else null })
                val rel2 = ConversationContext().apply { loadJson(flow2.toJson()) }
                evalOne("MidFlow", "why did it move?", rel2)
                evalOne("MidFlow", "/news TCS", rel2)
                evalOne("MidFlow", "compare them", rel2)
                evalOne("MidFlow", "back to Reliance", rel2)
                evalOne("MidFlow", "its filings?", rel2)
                evalOne("MidFlow", "and its news?", rel2)

                val flow3 = ConversationContext()
                evalOne("MidFlow", "tell me about Zepto", flow3)
                evalOne("MidFlow", "/global", flow3)
                evalOne("MidFlow", "where were we?", flow3)
                evalOne("MidFlow", "continue", flow3)
                evalOne("MidFlow", "and its peers?", flow3)
                evalOne("MidFlow", "and its GMP?", flow3, assertCheck = { eff, _ -> if (!eff.contains("Zepto", true)) "Focus hijacked from Zepto: $eff" else null })
                evalOne("MidFlow", "what about valuation?", flow3, assertCheck = { eff, _ -> if (!eff.contains("Zepto", true)) "Focus hijacked from Zepto: $eff" else null })
                evalOne("MidFlow", "/news HDFC Bank", flow3)
                evalOne("MidFlow", "chart it 6m", flow3)
                evalOne("MidFlow", "/news ICICI Bank", flow3)
                evalOne("MidFlow", "compare them", flow3)
                evalOne("MidFlow", "go back", flow3)
                evalOne("MidFlow", "its trend?", flow3)
                evalOne("MidFlow", "back to Zepto", flow3)
                evalOne("MidFlow", "where were we?", flow3)

                val flow4 = ConversationContext()
                evalOne("MidFlow", "morning desk note", flow4)
                evalOne("MidFlow", "/price INFY", flow4)
                evalOne("MidFlow", "where were we?", flow4)
                evalOne("MidFlow", "resume", flow4)
                evalOne("MidFlow", "derivatives check on NIFTY", flow4)
                evalOne("MidFlow", "/gold", flow4)
                evalOne("MidFlow", "continue", flow4)
                evalOne("MidFlow", "technical setup for TCS", flow4)
                evalOne("MidFlow", "/fx", flow4)
                evalOne("MidFlow", "continue", flow4)
                evalOne("MidFlow", "and its rsi?", flow4)
                evalOne("MidFlow", "its news?", flow4)
                evalOne("MidFlow", "where were we?", flow4)
            }
        }

        // =========================================================================
        // Suite 5: Unlisted / IPO / Aliases & Live News Ontology (60)
        // =========================================================================
        val s5Ontology = listOf(
            "/news", "/news atom berg", "/news Tata Motors", "/news Zomato", "/news HDFC Bank",
            "/news Reliance", "/news PSU Banks", "/news Consumer Durables", "/news IT", "/news Zepto",
            "/news NSDL", "/news Lenskart", "/news Swiggy", "/news HAL", "/news BEL",
            "/news PhonePe", "/news Razorpay", "/news Tata Capital", "/news Groww", "/news boAt",
            "/news Meesho", "/news Flipkart", "/news Ather Energy", "/news Urban Company", "/news OYO",
            "/news NSE IPO", "/news Reliance Jio", "/news PhysicsWallah", "/news BlueStone", "/news JSW Cement",
            "tell me about atom berg", "tell me about Tata Motors", "what's happening with NSE",
            "analyze PSU Banks", "Havells vs Crompton", "compare INFY and TCS", "tell me about Zepto",
            "tell me about Lenskart", "tell me about HDB Financial", "tell me about PhonePe",
            "is Atomberg IPO worth applying", "latest news on atomberg", "Tata Motors price",
            "chart of Tata Motors for 1 year", "which IPOs are open", "what's in the news today",
            "/web Atomberg FY26 revenue profit IPO", "/web Infosys latest results 2026", "/web Nifty 50 outlook 2026",
            "/web Tata Motors demerger passenger vehicles 2026", "/web Reliance Jio IPO valuation timeline",
            "/web RBI monetary policy repo rate India 2026", "/web SEBI F&O regulations latest 2026",
            "/web India GDP growth forecast FY27", "/web gold price outlook India 2026",
        )
        for (q in s5Ontology) evalOne("OntologyWeb", q)

        // =========================================================================
        // Extended Suites for 1,000-Query Rigorous Institutional Stress-Test
        // =========================================================================
        if (totalGoal > 250) {
            // Suite 6: 30 Liquid NSE Equities Cross-Section × 9 Institutional Metrics (270 queries)
            val universe30 = listOf(
                "RELIANCE", "TCS", "HDFCBANK", "ICICIBANK", "INFY", "SBIN", "BHARTIARTL", "ITC", "LT", "BAJFINANCE",
                "M&M", "TMPV", "SUNPHARMA", "MARUTI", "AXISBANK", "KOTAKBANK", "TITAN", "HCLTECH", "WIPRO", "HAL",
                "BEL", "TRENT", "ETERNAL", "SWIGGY", "DIXON", "HAVELLS", "CROMPTON", "BSE", "CDSL", "JIOFIN",
            )
            for (sym in universe30) {
                evalOne("EquityDesk", "/price $sym")
                evalOne("EquityDesk", "/why $sym")
                evalOne("EquityDesk", "/health $sym")
                evalOne("EquityDesk", "/ta $sym")
                evalOne("EquityDesk", "/rsi $sym")
                evalOne("EquityDesk", "/macd $sym")
                evalOne("EquityDesk", "/levels $sym")
                evalOne("EquityDesk", "/scorecard $sym")
                evalOne("EquityDesk", "/drawdown $sym")
            }

            // Deep fundamentals & filings on 10 institutional bellwethers (80 queries)
            val bellwethers = listOf("RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "ITC", "TMPV", "BSE")
            for (sym in bellwethers) {
                evalOne("Fundamentals", "/quote $sym")
                evalOne("Fundamentals", "/flow $sym")
                evalOne("Fundamentals", "/shareholding $sym")
                evalOne("Fundamentals", "/announcements $sym")
                evalOne("Fundamentals", "/filings $sym")
                evalOne("Fundamentals", "/concall $sym")
                evalOne("Fundamentals", "/events $sym")
                evalOne("Fundamentals", "/returns $sym")
            }

            // Suite 7: All Sectors, Heatmaps, Peers & Pairwise Comparisons (100 queries)
            val sectors = listOf("IT", "Auto", "Bank", "PSU Bank", "Pharma", "FMCG", "Metal", "Realty", "Energy", "Media", "Financial Services", "Consumer Durables")
            for (sec in sectors) {
                evalOne("Sectors", "/sector $sec 1d")
                evalOne("Sectors", "/sector $sec 1m")
                evalOne("Sectors", "/sector $sec 1y")
                evalOne("Sectors", "/peers $sec")
            }
            for (tf in listOf("1d", "1w", "1m", "3m", "1y")) evalOne("Sectors", "/sectorboard $tf")
            for (hm in listOf("NIFTY BANK", "NIFTY IT", "NIFTY AUTO", "NIFTY PHARMA", "NIFTY FMCG", "NIFTY METAL", "NIFTY REALTY", "NIFTY ENERGY")) {
                evalOne("Sectors", "/heatmap $hm")
            }
            val pairs = listOf(
                "INFY TCS", "HDFCBANK ICICIBANK", "HAVELLS CROMPTON", "HAL BEL", "ETERNAL SWIGGY",
                "TMPV M&M", "SBIN AXISBANK", "TCS HCLTECH WIPRO", "BSE CDSL", "RELIANCE BHARTIARTL",
                "MARUTI M&M", "TITAN TRENT", "SUNPHARMA DRREDDY", "KOTAKBANK HDFCBANK", "DIXON HAVELLS",
                "ITC HINDUNILVR", "BAJFINANCE JIOFIN", "LT BEL", "INFY NIFTY", "RELIANCE NIFTY",
            )
            for (p in pairs) evalOne("Pairs", "/compare $p")
            for (scr in listOf("momentum", "lowvol", "value", "trend", "quality", "sharpe", "meanrev", "breakout")) {
                evalOne("Screens", "/screen $scr")
                evalOne("Screens", "/learn $scr")
            }
            for (fnd in listOf("above 200 day", "below 200 day", "near 52 week high", "near 52 week low", "high volume", "oversold")) {
                evalOne("Screens", "/find $fnd")
            }

            // Suite 8: Derivatives, Options & F&O Desk (55 queries)
            val fnoSyms = listOf("NIFTY", "BANKNIFTY", "FINNIFTY", "RELIANCE", "INFY", "HDFCBANK", "TCS", "SBIN")
            for (s in fnoSyms) {
                evalOne("DerivDesk", "/optionchain $s")
                evalOne("DerivDesk", "/pcr $s")
                evalOne("DerivDesk", "/maxpain $s")
                evalOne("DerivDesk", "/straddle $s")
                evalOne("DerivDesk", "/ivsmile $s")
                evalOne("DerivDesk", "/oichange $s")
            }
            for (q in listOf("/expiries NIFTY", "/expiries BANKNIFTY", "/oispurts", "/vix", "/positioning", "/fiidii", "/deals")) {
                evalOne("DerivDesk", q)
            }

            // Suite 9: Macro, Market Internals, Mutual Funds & Wealth Calculators (75 queries)
            val macroCmds = listOf(
                "/global", "/fx", "/commodities", "/gold", "/crypto", "/inflation", "/gdp", "/yields",
                "/etfs", "/etfs gold", "/etfs nifty", "/sgb", "/preopen", "/breadth", "/highs", "/bands",
                "/volume", "/status", "/indices", "/indices sectoral", "/indices thematic", "/sectors",
                "/sectors 30d", "/sectors 1y", "/movers", "/movers bank", "/movers fno", "/active",
                "/report", "/sectormovers", "/brief", "/regime", "/anomalies", "/strategies", "/mood",
                "/pulse", "/sebi", "/sebi orders", "/sebi mutual", "/radar", "/radar mine", "/redflags",
                "/xray", "/pnlflow", "/risk", "/correlation", "/riskreturn", "/stress", "/income", "/rebalance", "/foliomap", "/healthscore", "/harvest",
            )
            for (q in macroCmds) evalOne("MacroDesk", q)

            val mfQueries = listOf(
                "/fund parag parikh flexi cap", "/fund hdfc mid cap", "/fund sbi nifty 50", "/fund nippon small cap",
                "/fund quant small cap", "/fund mirae asset large cap", "/fund axis bluechip", "/fund icici prudential bluechip",
                "/fund kotak emerging equity", "/fund uti nifty 50",
                "/fundcompare parag flexi vs nifty 50 index", "/fundcompare hdfc mid cap vs nippon small cap",
                "/fundcompare sbi nifty 50 vs uti nifty 50", "/fundcompare parag flexi vs mirae large cap",
                "/sipreal parag flexi 10000 5y", "/sipreal nifty 50 index 15000 5y", "/sipreal hdfc mid cap 25000 5y",
            )
            for (q in mfQueries) evalOne("MutualFunds", q)

            // Suite 10: Bloomberg Desk Plans & Natural Institutional Prompts (45 queries)
            val deskPrompts = listOf(
                "morning desk note", "macro check", "pre-market brief", "global cues",
                "derivatives check on NIFTY", "F&O setup for BANKNIFTY", "options picture NIFTY",
                "technical setup for INFY", "technicals on TCS", "chart setup RELIANCE",
                "risk check on my portfolio", "institutional portfolio audit", "review my portfolio",
                "what should I do today?", "which strategy should I follow?", "why is the market falling",
                "should I buy INFY", "should I sell TCS", "analyze Auto sector", "analyze Pharma sector",
                "HDFC Bank vs ICICI Bank", "Swiggy vs Zomato", "HAL vs BEL", "Tata Motors vs Mahindra",
                "DES HDFCBANK", "DES TCS", "DES BSE", "DES Zepto", "DES Lenskart",
                "What’s happening with ‘Atom Berg’?", "Can you tell me about Tata Motors??",
                "What if @BSE goes up 20%?", "How long to turn ₹10 lakh into ₹1 crore at 12%?",
                "Explain LTCG vs STCG tax in India", "How should I hedge Nifty beta risk using puts?",
                "What does rising India VIX with PCR below 0.7 indicate?",
                "Compare EV/EBITDA vs P/E for Indian capital goods companies",
                "How do FII index futures long percentages correlate with Nifty reversals?",
                "Summarize SEBI ASM and GSM surveillance triggers",
                "What is max pain theory in weekly Nifty expiry?",
                "How does RBI repo rate affect PSU Bank NIMs?",
                "Explain promoter pledge risk in Indian midcaps",
                "What is the tax treatment of SGB held till maturity vs sold on NSE?",
                "How to interpret Herfindahl concentration index in an equity portfolio?",
                "What drives USD/INR impact on Indian IT margins?",
            )
            for (q in deskPrompts) evalOne("DeskPlans", q)
        }

        // =========================================================================
        // Suite 11/12: Calculators, Boundary Cases & Adversarial Robustness (pads to exact targetCount)
        // =========================================================================
        val edgeAndCalc = listOf(
            "/grow 5 lakh 14% 15y", "/sip 25000 12% 20y", "/emi 75l 8.75 20", "/swp 1cr 50000 15",
            "/retire 1.5l 18", "/stepup 15000 10 12 15", "/lumpsum 10l 12 10", "/goal 5 crore",
            "/fd 5", "/move -25", "/move +40", "/move -50", "/move +100", "/fd 10", "/goal 10 crore",
            "/grow 50 lakh 15% 20y", "/sip 100000 11% 15y", "/emi 1.5cr 9.0 25", "/swp 2cr 100000 12",
            "/retire 2l 15", "/stepup 50000 15 12 10", "/lumpsum 25l 14 15",
            "price of infosys", "chart of TCS for 1 year", "grey market premium",
            "who reports results tomorrow", "what's happening in the market this week",
            "what do you remember about me", "list all commands",
            "what if @INFY goes up 25%?", "explain LTCG vs STCG tax in India",
            "how should I diversify across Nifty 50 and gold?", "what is a good PE ratio for IT stocks?",
            "/unknowncmd test", "", "   ", "???", "!!!",
            "/why NOSUCHSTOCKXYZ", "/quote NOSUCHSTOCKXYZ", "/gmp NOSUCHIPOXYZ",
            "/sector NOSUCHSECTORXYZ", "/peers NOSUCHSECTORXYZ", "/optionchain NOSUCHXYZ",
            "/ta NOSUCHXYZ", "/rsi NOSUCHXYZ", "/macd NOSUCHXYZ", "/flow NOSUCHXYZ",
            "/shareholding NOSUCHXYZ", "/concall NOSUCHXYZ", "/insider NOSUCHXYZ", "/events NOSUCHXYZ",
            "/fund NOSUCHFUNDXYZ123", "/fundcompare foo vs bar", "/sipreal NOSUCHFUNDXYZ 10000 5y",
            "/chart NOSUCHXYZ 1y", "/price NOSUCHXYZ", "/news NOSUCHXYZ999",
            "<script>alert(1)</script>", """{"summary":"injected"}""", "SELECT * FROM holdings; --",
            "/screens debt free compounders", "/screens high roce", "/screens magic formula", "/screens piotroski",
            "/seasonality RELIANCE", "/seasonality TCS", "/seasonality HDFCBANK", "/seasonality NIFTY",
            "/volatility RELIANCE", "/volatility TCS", "/volatility HDFCBANK", "/volatility SBIN",
            "/history RELIANCE", "/history TCS", "/history HDFCBANK", "/history TMPV",
            "/mindmap RELIANCE", "/mindmap TCS", "/mindmap HDFCBANK", "/mindmap TMPV",
            "/insider TCS", "/insider HDFCBANK", "/insider INFY", "/insider ICICIBANK",
            "/calendar INFY", "/calendar RELIANCE", "/calendar TCS", "/calendar HDFCBANK",
            "/results tomorrow", "/results week", "/results RELIANCE", "/results TCS", "/results HDFCBANK",
            "/chart RELIANCE 5y", "/chart TCS 5y", "/chart HDFCBANK 5y", "/chart TMPV 1y", "/chart ETERNAL 1y",
            "/chart BSE 1y", "/chart HAL 1y", "/chart BEL 1y", "/chart TITAN 1y", "/chart BAJFINANCE 1y",
        )
        for (q in edgeAndCalc) {
            if (rows.size >= totalGoal) break
            val errOk = q.contains("NOSUCH") || q.startsWith("/unknowncmd") || q.isBlank() ||
                q == "???" || q == "!!!" || q.contains("foo vs bar") || q.startsWith("<script>") || q.startsWith("{")
            evalOne("EdgeCalc", q, expectErrorOk = errOk)
        }

        val totalMs = System.currentTimeMillis() - tStart
        val pass = rows.count { it.status == "PASS" }
        val setup = rows.count { it.status == "NEEDS_SETUP" }
        val weak = rows.count { it.status == "WEAK" }
        val fail = rows.count { it.status == "FAIL" }
        val avgMs = if (rows.isNotEmpty()) rows.map { it.ms }.average().toLong() else 0L
        val linkedTotal = rows.sumOf { it.entities }

        val summary = buildString {
            appendLine("### Quick Take")
            appendLine("**${rows.size}-Query Live Bloomberg Phone Evaluation Complete** — **${rows.size} queries** in ${totalMs / 1000}s (avg ${avgMs}ms/query).")
            appendLine("- **PASS:** $pass (${"%.1f".format(pass * 100.0 / rows.size.coerceAtLeast(1))}%) · **NEEDS_SETUP:** $setup · **WEAK:** $weak · **FAIL:** $fail · **Clickable entities:** $linkedTotal")
            appendLine()
            appendLine("### Suite Breakdown")
            rows.groupBy { it.suite }.forEach { (s, list) ->
                appendLine("- **$s (${list.size}):** PASS=${list.count { it.status == "PASS" }}, SETUP=${list.count { it.status == "NEEDS_SETUP" }}, WEAK=${list.count { it.status == "WEAK" }}, FAIL=${list.count { it.status == "FAIL" }}")
            }
            val issues = rows.filter { it.status == "FAIL" || it.status == "WEAK" }
            if (issues.isNotEmpty()) {
                appendLine()
                appendLine("### Issues Found (${issues.size})")
                issues.take(40).forEach { r -> appendLine("- **[#${r.idx} ${r.status}]** `${r.query}` — ${r.detail}") }
                if (issues.size > 40) appendLine("- …and ${issues.size - 40} more in `eval_${totalGoal}_report.txt`.")
            }
        }

        val reportName = "eval_${totalGoal}_report"
        runCatching {
            val fullText = summary + "\n\nALL ROWS:\n" +
                rows.joinToString("\n") { r ->
                    "[%04d] %-11s %-12s %5dms ch=%-4d ent=%-2d | %-34s | pills=%s | %s".format(
                        r.idx, r.status, r.suite, r.ms, r.chars, r.entities, r.query.take(34), r.pills.take(3), r.detail
                    )
                }
            File(ctx.filesDir, "$reportName.txt").writeText(fullText)
            File(ctx.filesDir, "eval_latest_report.txt").writeText(fullText)
            File(ctx.filesDir, "$reportName.json").writeText(gson.toJson(mapOf(
                "total" to rows.size, "pass" to pass, "needs_setup" to setup, "weak" to weak, "fail" to fail,
                "total_ms" to totalMs, "avg_ms" to avgMs, "entities_linked" to linkedTotal, "rows" to rows,
            )))
        }
        Log.i(TAG, "=== LIVE EVALUATION COMPLETE ($totalGoal) ===\n$summary")
        return summary
    }
}

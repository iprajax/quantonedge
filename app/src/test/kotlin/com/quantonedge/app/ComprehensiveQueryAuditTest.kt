package com.quantonedge.app

import com.google.gson.JsonParser
import com.quantonedge.app.ai.ChatFlow
import com.quantonedge.app.ai.Commands
import com.quantonedge.app.ai.ContextPills
import com.quantonedge.app.ai.ConversationContext
import com.quantonedge.app.ai.Intents
import com.quantonedge.app.ai.Labels
import com.quantonedge.app.ai.Md
import com.quantonedge.app.ai.NumberGuard
import com.quantonedge.app.ai.Planner
import com.quantonedge.app.ai.ResponseFormatter
import com.quantonedge.app.ai.StockOntology
import com.quantonedge.app.ai.Tickers
import com.quantonedge.app.ai.ToolJson
import com.quantonedge.app.ai.WatchStore
import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.data.News
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.NewsFeature
import com.quantonedge.app.ai.term.Terminal
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.time.LocalDate

/**
 * End-to-end consistency & quality audit across:
 *  - Persistent Stock & Market Ontology (resolution, fuzzy spacing, renames, realization, prose detection)
 *  - Typed clickable entity links & menus (STOCK, IPO, COMPANY, SECTOR, INDEX)
 *  - Freshness-ranked web search, Yahoo Finance live news & multi-source /news fusion
 *  - Ontology-aware Planner & hyper-relevant ContextPills
 *  - 220+ real-world queries across every category & environment state
 *  - Every single one of the 70+ terminal features across 4 scenarios (~280 executions)
 */
class ComprehensiveQueryAuditTest {

    @Before fun setup() {
        StockOntology.resetForTest()
    }

    @After fun tearDown() {
        StockOntology.resetForTest()
    }

    // --------------------------------------------------------- 1. Stock Ontology & Memory

    @Test fun ontologyResolvesSpacesAliasesRenamesAndPeers() {
        val ab1 = StockOntology.resolve("atom berg")
        val ab2 = StockOntology.resolve("Atomberg")
        val ab3 = StockOntology.resolve("Atomberg Technologies")
        assertNotNull("atom berg must resolve", ab1)
        assertEquals("ATOMBERG", ab1!!.id)
        assertEquals(ab1.id, ab2?.id)
        assertEquals(ab1.id, ab3?.id)
        assertEquals(StockOntology.EntityType.IPO, ab1.type)
        assertEquals("Consumer Durables", ab1.sector)
        assertTrue("Atomberg must link to listed NSE peers", StockOntology.peersOf(ab1).containsAll(listOf("HAVELLS", "CROMPTON")))

        // Corporate renames & aliases
        assertEquals("TATAMOTORS", StockOntology.resolve("Tata Motors")?.symbol)
        assertEquals("ETERNAL", StockOntology.resolve("Zomato")?.symbol)
        assertEquals("HDFCBANK", StockOntology.resolve("hdfc bank")?.symbol)
        assertEquals("RELIANCE", StockOntology.resolve("RIL")?.symbol)
        assertEquals("BAJFINANCE", StockOntology.resolve("bajaj fin")?.symbol)
        assertEquals(StockOntology.EntityType.SECTOR, StockOntology.resolve("PSU Banks")?.type)
        assertEquals(StockOntology.EntityType.INDEX, StockOntology.resolve("Nifty 50")?.type)

        // Dynamic sync with NSE names rebinds Tata Motors cleanly to TMPV when TMPV is the live NSE key
        StockOntology.syncMarket(mapOf("TMPV" to "Tata Motors Passenger Vehicles Limited", "INFY" to "Infosys Limited"), holdings = listOf("INFY"))
        assertEquals("TMPV", StockOntology.resolve("Tata Motors")?.symbol)
        assertTrue(StockOntology.resolve("INFY")!!.holding)
    }

    @Test fun ontologyRealizesFromToolsAndFindsEntitiesWithoutFalsePositives() {
        val ipoJson = """{"ipos":[{"name":"Crystal Crop Protection Limited","status":"Open","stage":"Open for bids","gmp":45.0}],"listings":[{"symbol":"NEWCO","company":"NewCo India Ltd"}]}"""
        val learned = StockOntology.realizeFromTool("web_ipo", ipoJson)
        assertTrue(learned.any { it.name.contains("Crystal Crop") && it.type == StockOntology.EntityType.IPO })
        assertNotNull(StockOntology.resolve("Crystal Crop"))
        assertNotNull(StockOntology.resolve("NEWCO"))

        // Prose detection: finds typed entities cleanly, NEVER false-triggers on ordinary English words
        val prose = "Atomberg competes with Havells and Crompton in Consumer Durables while Nifty 50 rises. It is auto updated when you bank on good growth."
        val mentions = StockOntology.findInText(prose, setOf("HAVELLS", "CROMPTON", "INFY"))
        val ids = mentions.map { it.entity.id }
        assertTrue("Expected ATOMBERG in $ids", "ATOMBERG" in ids)
        assertTrue("Expected HAVELLS in $ids", "HAVELLS" in ids)
        assertTrue("Expected CROMPTON in $ids", "CROMPTON" in ids)
        assertTrue("Expected SECTOR:CONSDUR in $ids", "SECTOR:CONSDUR" in ids)
        assertTrue("Expected INDEX:NIFTY50 in $ids", "INDEX:NIFTY50" in ids)
        // Guard: "It", "auto", "bank" in ordinary English MUST NOT linkify
        assertFalse("Must not false-match 'It' as IT sector: $mentions", mentions.any { prose.substring(it.range).equals("It", true) })
        assertFalse("Must not false-match 'auto' as Auto sector: $mentions", mentions.any { prose.substring(it.range).equals("auto", true) })
        assertFalse("Must not false-match 'bank' as Banking: $mentions", mentions.any { prose.substring(it.range).equals("bank", true) })

        // Context prompt for Gemma 4
        val ctx = StockOntology.contextPrompt("Tell me about atom berg vs Havells")
        assertTrue(ctx.contains("Atomberg Technologies") && ctx.contains("Consumer Durables") && ctx.contains("HAVELLS"))
    }

    // --------------------------------------------------------- 2. Typed Clickable Entity Menus

    @Test fun typedEntityMenusHaveZeroDeadEnds() {
        val atomberg = StockOntology.resolve("atom berg")!!
        val abMenu = Tickers.entityMenu(atomberg, web = true, market = true).map { it.second }
        assertTrue("Atomberg menu must include /news: $abMenu", abMenu.any { it.startsWith("/news Atomberg") })
        assertTrue("Atomberg menu must include /gmp: $abMenu", abMenu.any { it.startsWith("/gmp Atomberg") })
        assertTrue("Atomberg menu must include peer compare: $abMenu", abMenu.any { it.startsWith("/compare ") && it.contains("HAVELLS") })
        assertTrue("Atomberg menu must NOT include broken /why: $abMenu", abMenu.none { it.startsWith("/why ") })

        val sector = StockOntology.resolve("PSU Banks")!!
        val secMenu = Tickers.entityMenu(sector, web = true, market = true).map { it.second }
        assertTrue(secMenu.any { it.startsWith("/sector ") } && secMenu.any { it.startsWith("/peers ") })

        val index = StockOntology.resolve("Nifty 50")!!
        val idxMenu = Tickers.entityMenu(index, web = true, market = true).map { it.second }
        assertTrue(idxMenu.any { it == "/pulse" } && idxMenu.any { it.startsWith("/chart NIFTY") })

        val stock = StockOntology.resolve("INFY")!!
        val stkMenu = Tickers.entityMenu(stock, web = true, market = true).map { it.second }
        assertTrue(stkMenu.any { it == "/why INFY" } && stkMenu.any { it == "/health INFY" } && stkMenu.any { it == "/news INFY" })
    }

    // --------------------------------------------------------- 3. Fresh Web Search & Multi-Source News

    @Test fun webSearchFreshnessRankingAndYahooNewsParsing() {
        assertTrue(WebData.wantsFresh("Atomberg latest news"))
        assertTrue(WebData.wantsFresh("Tata Motors Q3 results 2026"))
        assertFalse(WebData.wantsFresh("what is magic formula investing"))
        assertTrue(WebData.freshSearchUrl("Atomberg IPO", "m").contains("df=m"))

        val yahooJson = """{"news":[
            {"title":"Atomberg prepares for Rs 2,000 crore India IPO","publisher":"Economic Times","link":"https://economictimes.indiatimes.com/a1","providerPublishTime":1797000000,"relatedTickers":["HAVELLS.NS","CROMPTON.NS"]},
            {"title":"Consumer durables demand jumps in festive quarter","publisher":"Mint","link":"https://www.livemint.com/a2","providerPublishTime":1796990000}
        ]}"""
        val items = WebData.parseYahooNewsItems(yahooJson)
        assertEquals(2, items.size)
        assertEquals("Economic Times", items.first().source)
        val asResults = WebData.parseYahooNewsResults(yahooJson, now = Instant.ofEpochSecond(1797007200L))
        assertEquals(2, asResults.size)
        assertTrue("Yahoo result must include fresh date/age: ${asResults.first().date}", asResults.first().date.contains("2 h ago"))

        // SEO boilerplate filtered below authoritative dated news
        val ddgHtml = """
            <a class="result__a" href="https://example-seo.com/quote">Atomberg Share Price Today</a>
            <a class="result__snippet">Get latest share price, NSE/BSE live quote, market cap and chart.</a>
            <a class="result__a" href="https://economictimes.indiatimes.com/atomberg-ipo">Atomberg Technologies FY26 revenue crosses Rs 1,200 crore ahead of IPO</a>
            <a class="result__snippet">10 Dec 2026 — Atomberg reported strong BLDC fan growth and appointed bankers for its upcoming IPO.</a>
            <a class="result__a" href="https://www.livemint.com/atomberg-update">Atomberg expands mixer grinder line in tier-2 cities</a>
            <a class="result__snippet">2 days ago — Atomberg sees rapid adoption across kitchen appliances competing with Havells and Crompton.</a>
            <a class="result__a" href="https://entrackr.com/atomberg-fy26">Atomberg narrows losses in FY26</a>
            <a class="result__snippet">8 Dec 2026 — Strong operating leverage improved EBITDA margin for Atomberg Technologies.</a>
        """.trimIndent()
        val parsed = WebData.parseSearch(ddgHtml, max = 5)
        assertEquals(3, parsed.size) // boilerplate dropped because >= 3 non-boilerplate results exist
        assertTrue("Top result must be authoritative dated story: ${parsed.first()}", parsed.first().site.contains("economictimes") || parsed.first().site.contains("livemint"))
        assertTrue("Date extracted cleanly", parsed.any { it.date.contains("Dec 2026") || it.date.contains("days ago") })

        // SEO quote-page filter drops junk landing pages while keeping genuine journalism
        assertTrue(News.isSeoQuotePage("TMPV Share Price, TMPV Stock Price, Live BSE/NSE, Bids Offers"))
        assertTrue(News.isSeoQuotePage("Infosys Limited (INFY) Stock Price, News, Quote & History"))
        assertTrue(News.isSeoQuotePage("Zomato Share Price - Live NSE: ETERNAL Stock Price & Chart"))
        assertFalse(News.isSeoQuotePage("India's Atomberg IPO fully subscribed on day one, led by retail investors"))
        assertFalse(News.isSeoQuotePage("Can Atomberg earn money beyond its fans?"))

        // Rich extract fallback
        val ext = WebData.extract(parsed)
        assertTrue(ext.contains("Atomberg") && ext.contains("[1]") && ext.contains("Dec 2026"))

        // NumberGuard keeps 2026 and rounded numbers while rejecting fabricated ones
        val (kept, dropped) = NumberGuard.grounded("In 2026 revenue grew 12.4% [1]. Fake profit was 9999 crore.", "FY26 revenue grew 12.42% in 2026.")
        assertTrue("Valid grounded sentence kept: $kept", kept.contains("12.4%"))
        assertFalse("Fabricated number sentence dropped: $kept", kept.contains("9999"))
        assertTrue(dropped)
    }

    @Test fun multiSourceNewsForUnlistedCompanyAtomberg() = runBlocking {
        val fake = object : Fetch by TermTesting.Fake() {
            override val webOn = true
            override suspend fun newsItems(query: String): List<News.Item> = listOf(
                News.Item("Atomberg files draft papers for Rs 1,800 crore IPO", "https://economictimes.indiatimes.com/ab", "Economic Times", Instant.now().minusSeconds(3600), "BLDC fan leader eyes listing")
            )
            override suspend fun search(query: String): List<WebData.Result> = listOf(
                WebData.Result(1, "Atomberg FY26 revenue surges 38% to Rs 1,150 Cr", "https://entrackr.com/ab", "entrackr.com", "Atomberg Technologies posted strong revenue growth in appliances.", "10 Dec 2026"),
                WebData.Result(2, "Atomberg vs Havells and Crompton in smart fans", "https://www.livemint.com/ab2", "livemint.com", "BLDC market share now tops 22% across India.", "8 Dec 2026"),
            )
        }
        val json = NewsFeature.run("atom berg", fake)
        assertTrue("NewsFeature must succeed for atom berg: $json", ToolJson.ok(json))
        val o = JsonParser.parseString(json).asJsonObject
        val summary = o["summary"].asString
        assertTrue("Summary must mention Atomberg and fresh stories: $summary", summary.contains("Atomberg") && summary.contains("1,800") && summary.contains("HAVELLS"))
        val pills = o.getAsJsonArray("pills").map { it.asString }
        assertTrue("Pills must offer GMP & peer compare, NOT /announcements: $pills", pills.any { it.startsWith("/gmp ") } && pills.any { it.startsWith("/compare ") })
        assertTrue("Must NOT suggest broken /announcements ATOMBERG: $pills", pills.none { it.startsWith("/announcements ") })
    }

    // --------------------------------------------------------- 4. Planner & Contextual Pills

    @Test fun plannerAdaptsToEveryEntityTypeAndPillsStayRelevant() {
        // Unlisted / IPO company with space: "tell me about atom berg"
        val pAb = Planner.plan("tell me about atom berg")
        assertNotNull("Planner must plan 'tell me about atom berg'", pAb)
        assertTrue(pAb!!.steps.any { it.command.startsWith("/news Atomberg") })
        assertTrue(pAb.steps.any { it.command.startsWith("/gmp Atomberg") && it.optional })
        assertTrue(pAb.steps.any { it.command.startsWith("/web Atomberg") })
        assertTrue(pAb.steps.any { it.command.startsWith("/compare ") && it.optional })
        assertTrue("Must NOT run /why ATOMBERG", pAb.steps.none { it.command.startsWith("/why ") })

        // "what's happening with NSE" -> Market Plan, NOT broken /why NSE!
        val pNse = Planner.plan("what's happening with NSE")
        assertNotNull(pNse)
        assertEquals("What's moving the market", pNse!!.goal)
        assertTrue(pNse.steps.none { it.command.contains("NSE", ignoreCase = true) })

        // Multi-word listed stock alias: "tell me about Tata Motors"
        val pTm = Planner.plan("tell me about Tata Motors")
        assertNotNull(pTm)
        assertTrue(pTm!!.steps.any { it.command == "/why TATAMOTORS" } && pTm.steps.any { it.command == "/news TATAMOTORS" })

        // Sector plan: "analyze PSU Banks"
        val pSec = Planner.plan("analyze PSU Banks")
        assertNotNull(pSec)
        assertTrue(pSec!!.steps.any { it.command.startsWith("/sector ") } && pSec.steps.any { it.command.startsWith("/peers ") })

        // Comparison plan: "Havells vs Crompton"
        val pCmp = Planner.plan("Havells vs Crompton")
        assertNotNull(pCmp)
        assertTrue(pCmp!!.steps.first().command == "/deepcompare HAVELLS CROMPTON")

        // WatchStore must never store "NSE" or "IPO" as a stock symbol
        assertTrue(WatchStore.symbolsIn("/chart NSE 1y").isEmpty())
        assertTrue(WatchStore.symbolsIn("/news IPO").isEmpty())

        // Contextual pills after Atomberg web search MUST stay on Atomberg, NOT generic /holdings!
        val abPills = ContextPills.build(ContextPills.Ctx(
            kiteConnected = true, symbols = listOf("INFY", "TCS"),
            lastTool = "web_search",
            lastJson = """{"summary":"Latest web results for Atomberg","query":"Atomberg latest news"}""",
            lastQuestion = "latest news on atom berg",
            webOn = true,
            entities = listOf(StockOntology.resolve("atom berg")!!),
        ))
        assertTrue("Atomberg pills must include /gmp or /compare: $abPills", abPills.any { it.startsWith("/gmp Atomberg") } && abPills.any { it.startsWith("/compare ") })
        assertFalse("Must NOT dump unrelated /holdings when entity pills exist: $abPills", "/holdings" in abPills)
    }

    // --------------------------------------------------------- 5. 220+ Query Routing Audit

    @Test fun audit220DiverseQueriesRoutingAndConsistency() {
        val fullEnv = ChatFlow.Env(modelReady = true, kite = ChatFlow.Kite.CONNECTED, webOn = true, ready = setOf("market", "knowledge"))
        val minimalEnv = ChatFlow.Env(modelReady = false, kite = ChatFlow.Kite.OFF, webOn = false, ready = emptySet())

        val queries = listOf(
            // A. All 26 core commands (valid + bare)
            "/setup", "/holdings", "/pnl", "/positions", "/margins", "/orders", "/mf",
            "/chart INFY 1y", "/chart Tata Motors 6m", "/chart HDFC Bank 1m", "/chart NIFTY 1y", "/chart",
            "/price INFY", "/price Tata Motors", "/price Zomato", "/price NIFTY", "/price",
            "/calendar", "/calendar today", "/calendar tomorrow", "/calendar week", "/calendar month", "/calendar INFY",
            "/ipo", "/ipo Atomberg", "/gmp", "/gmp Atomberg", "/gmp Crystal Crop",
            "/events", "/events INFY", "/events Tata Motors",
            "/results", "/results today", "/results tomorrow", "/results INFY", "/results Atomberg",
            "/web Atomberg IPO valuation 2026", "/web Nifty 50 outlook", "/web",
            "/fd", "/fd 3", "/fd 5", "/goal", "/goal 1 crore", "/goal 50 lakh",
            "/grow", "/grow 1 lakh 12% 10y", "/grow 5 lakh at 15% for 20 years",
            "/move", "/move 15", "/move -20", "/tax",
            "/remember I invest for 10+ years", "/remember", "/memory", "/forget", "/compact", "/clear", "/help",

            // B. Unlisted / IPO / startup brands (spaces, variants, natural phrasing)
            "atom berg", "atom berg news", "atomberg news", "latest news on atom berg", "latest news on atomberg",
            "tell me about atom berg", "what's happening with atomberg", "analyze atomberg", "should I buy atomberg",
            "atomberg ipo", "tell me about atomberg ipo", "is atomberg ipo worth applying", "atomberg gmp",
            "zepto news", "tell me about zepto", "nsdl ipo", "should I apply for nsdl ipo", "hdb financial ipo",
            "tata capital news", "tell me about lenskart", "boat ipo", "meesho news", "tell me about phonepe",
            "razorpay valuation news", "tell me about urban company", "bluestone ipo", "groww news",
            "lg electronics india ipo", "jsw cement ipo", "vikram solar ipo", "ather energy news",
            "physicswallah ipo", "tell me about oyo", "reliance jio ipo", "nse ipo news",

            // C. Multi-word & renamed listed stocks
            "tell me about Tata Motors", "latest news on Tata Motors", "Tata Motors price", "chart of Tata Motors for 1 year",
            "tell me about Zomato", "Zomato share price", "latest news on Zomato", "chart of Zomato for 6 months",
            "tell me about HDFC Bank", "HDFC Bank price", "latest news on HDFC Bank", "events of HDFC Bank",
            "tell me about Bajaj Finance", "Bajaj Finance share price", "latest news on Reliance", "RIL price",
            "tell me about Infosys", "Infosys results", "SBI news", "L&T share price", "Airtel news",
            "Sun Pharma news", "Dr Reddy's news", "Asian Paints chart for 1 year", "DMart price", "IndiGo news",
            "should I buy INFY", "should I sell TCS", "what's happening with TMPV", "outlook for HAL",
            "analyze BEL", "deep dive on DIXON", "research HAVELLS", "how is CROMPTON doing", "is VGUARD safe",

            // D. Comparisons
            "compare INFY and TCS", "Havells vs Crompton", "Tata Motors vs Mahindra", "HDFC Bank vs ICICI Bank",
            "Swiggy vs Zomato", "compare VOLTAS and BLUESTARCO", "HAL vs BEL", "SBI vs Bank of Baroda",

            // E. Sectors & Indices
            "what's happening with NSE", "how is Nifty 50 doing", "what's happening in the market today",
            "why is the market falling", "why is nifty down today", "why did sensex rally", "market update",
            "analyze PSU Banks", "tell me about IT sector", "how is Consumer Durables doing", "analyze Auto sector",
            "tell me about Pharma sector", "analyze Defence sector", "how is Realty sector doing",
            "Nifty 50 price", "Bank Nifty chart for 1 year", "India VIX", "Sensex price",

            // F. News, Filings & Market Intelligence
            "latest news", "today's headlines", "market news today", "what's in the news", "business news",
            "what IPOs are open", "upcoming IPOs", "grey market premium", "who reports results tomorrow",
            "market calendar this week", "calendar today", "results this week",
            "/news", "/news INFY", "/news Atomberg", "/news Tata Motors", "/news PSU Banks",
            "/sebi", "/radar", "/radar mine", "/redflags", "/announcements INFY", "/filings TCS",
            "/concall INFY", "/insider RELIANCE", "/deals", "/fiidii", "/positioning",

            // G. Portfolio, Strategy & Daily Planning
            "what should I do today?", "plan my day", "daily plan", "morning brief",
            "review my portfolio", "how is my portfolio doing", "audit my holdings", "portfolio health",
            "which strategy should I follow?", "best strategy for me", "what's working in the market now",
            "show my holdings", "my P&L", "my open positions", "available margin", "today's orders", "my mutual funds",
            "what do you remember about me", "remember that my horizon is 15 years", "list all commands",

            // H. Every Terminal Category Spot-Check (Market, Stock, Folio, Tech, Deriv, Global, Funds)
            "/brief", "/regime", "/anomalies", "/strategies", "/screen sharpe", "/screen momentum", "/health", "/health INFY",
            "/learn", "/learn momentum", "/data", "/screens quality", "/sectorboard", "/sectorboard 1m", "/sector IT", "/sector PSU Banks",
            "/mood", "/pulse", "/why INFY", "/find above 200 day", "/healthscore", "/harvest", "/alert", "/alert INFY above 1800",
            "/report", "/sectormovers", "/preopen", "/watch", "/heatmap", "/heatmap NIFTY BANK", "/flow INFY",
            "/indices", "/sectors", "/movers", "/breadth", "/active", "/status", "/highs", "/bands", "/volume",
            "/oispurts", "/etfs", "/sgb", "/xray", "/pnlflow", "/risk", "/correlation", "/riskreturn", "/stress", "/income", "/rebalance", "/foliomap",
            "/quote INFY", "/shareholding INFY", "/mindmap INFY", "/scorecard INFY", "/peers IT", "/peers INFY", "/history INFY",
            "/ta INFY", "/rsi INFY", "/macd INFY", "/drawdown INFY", "/returns INFY", "/seasonality INFY", "/compare INFY TCS", "/levels INFY", "/volatility INFY",
            "/optionchain NIFTY", "/chain NIFTY", "/pcr NIFTY", "/maxpain NIFTY", "/ivsmile NIFTY", "/straddle NIFTY", "/oichange NIFTY", "/expiries NIFTY",
            "/global", "/fx", "/commodities", "/gold", "/crypto", "/vix", "/inflation", "/gdp", "/yields",
            "/fund parag parikh", "/sipreal 10000 12 15", "/sip 10000 12% 15y", "/stepup 10000 10 12 15", "/swp 50l 40000 10", "/emi 50l 8.5 20", "/retire 1l 20", "/lumpsum 5l 12 10",

            // I. Edge / Messy / Conversational inputs
            "   ", "???", "What’s happening with ‘Atom Berg’?", "Can you tell me about Tata Motors??",
            "What if @INFY goes up 20%?", "How long to turn ₹10 lakh into ₹1 crore at 12%?",
            "Why did my worst stock lag Nifty?", "Explain LTCG vs STCG tax in India", "Connect Kite", "/unknowncmd foo",
        )

        assertTrue("Audit must cover >= 220 queries (got ${queries.size})", queries.size >= 220)

        for (q in queries) {
            val aFull = ChatFlow.route(q, fullEnv)
            val aMin = ChatFlow.route(q, minimalEnv)
            assertNotNull("Null route for fullEnv: $q", aFull)
            assertNotNull("Null route for minimalEnv: $q", aMin)

            // Every valid known slash command must NEVER fall through to Unknown!
            if (q.startsWith("/") && !q.startsWith("/unknowncmd")) {
                assertFalse("Known command routed as Unknown: $q -> $aFull", aFull is ChatFlow.Action.Unknown)
            }
            // "NSE" must NEVER produce a broken single-stock plan targeting /why NSE
            if (aFull is ChatFlow.Action.Plan) {
                assertTrue("Plan for '$q' has empty steps!", aFull.plan.steps.isNotEmpty())
                assertTrue("Plan for '$q' must never run /why NSE", aFull.plan.steps.none { it.command.equals("/why NSE", true) })
                assertTrue("Plan for '$q' must never run /why ATOMBERG", aFull.plan.steps.none { it.command.equals("/why ATOMBERG", true) })
            }
            // Labels.of must never throw on any command
            if (q.startsWith("/")) {
                assertTrue(Labels.of(q).isNotBlank())
            }
        }
    }

    // --------------------------------------------------------- 6. All 70+ Terminal Features Consistency Audit

    @Test fun auditAllTerminalFeaturesNeverCrashAndReturnValidJson() = runBlocking {
        // Synthetic 80-day Panel with 4 liquid stocks so local-market features run real maths
        val days = 80
        val start = LocalDate.of(2026, 8, 1)
        val dates = List(days) { start.plusDays(it.toLong()) }
        val syms = listOf("INFY", "TCS", "HAVELLS", "CROMPTON")
        val close = Array(syms.size) { s -> FloatArray(days) { d -> (1000f + s * 300f + d * (2.5f + s * 0.4f)) } }
        val ret = Array(syms.size) { s -> FloatArray(days) { d -> if (d == 0) Float.NaN else (close[s][d] / close[s][d - 1] - 1f) } }
        val vol = Array(syms.size) { FloatArray(days) { 500_000f } }
        val valCr = Array(syms.size) { FloatArray(days) { 80f } }
        val panel = Panel(dates, syms, close, ret, valCr, vol)
        val holdings = listOf(Stock.Holding("INFY", 100.0, 1400.0, 140_000.0, 1600.0), Stock.Holding("HAVELLS", 50.0, 1500.0, 75_000.0, 1750.0))

        val richFake = object : Fetch by TermTesting.Fake(holdings = holdings, panel = panel) {
            override val webOn = true
            override suspend fun names() = mapOf("INFY" to "Infosys Limited", "TCS" to "Tata Consultancy Services Limited", "HAVELLS" to "Havells India Limited", "CROMPTON" to "Crompton Greaves Consumer Electricals Limited")
            override suspend fun search(query: String) = listOf(WebData.Result(1, "Latest update on $query", "https://www.livemint.com/x", "livemint.com", "Recent business developments and financial performance for $query.", "11 Dec 2026"))
            override suspend fun newsItems(query: String) = listOf(News.Item("Latest $query market update", "https://economictimes.indiatimes.com/x", "Economic Times", Instant.now().minusSeconds(1800), "Coverage of $query"))
        }
        val emptyFake = TermTesting.Fake()

        val testArgs = listOf("", "INFY", "atom berg", "Tata Motors")
        var executions = 0
        for (f in Terminal.FEATURES) {
            for (arg in testArgs) {
                for (fetch in listOf(richFake, emptyFake)) {
                    val out = f.run(arg, fetch)
                    executions++
                    val parsed = runCatching { JsonParser.parseString(out).asJsonObject }.getOrNull()
                    assertNotNull("Feature /${f.id}('$arg') returned invalid JSON: $out", parsed)
                    val hasErr = parsed!!.has("error") && !parsed["error"].asString.isNullOrBlank()
                    val hasSummary = parsed.has("summary") && !parsed["summary"].asString.isNullOrBlank()
                    assertTrue("Feature /${f.id}('$arg') must return either non-empty error or summary: $out", hasErr || hasSummary)
                    if (hasSummary) {
                        assertTrue("Feature /${f.id}('$arg') with summary must have a card object: $out", parsed.has("card"))
                        val pills = parsed.getAsJsonArray("pills")?.map { it.asString }.orEmpty()
                        assertFalse("Feature /${f.id}('$arg') leaked placeholder pill: $pills", pills.any { it.contains("SYMBOL") || it.contains("{") })
                    }
                }
            }
        }
        assertTrue("Expected > 500 terminal feature scenario executions (ran $executions)", executions >= 500)
    }

    @Test fun everyCommandAdvertisedToGemmaExists() {
        val valid = (Commands.ALL.map { it.name } + Terminal.FEATURES.map { it.id }).toSet()
        val advertised = listOf(
            "holdings", "positions", "margins", "orders", "mf", "xray", "foliomap", "risk", "healthscore", "harvest", "alert", "compare", "health",
            "brief", "pulse", "report", "breadth", "mood", "sectors", "sector", "sectorboard", "heatmap", "movers", "anomalies", "radar", "flow", "fiidii", "optionchain", "calendar", "ipo", "gmp",
            "price", "chart", "quote", "scorecard", "why", "news", "events", "peers", "results", "ta", "rsi", "macd", "levels", "returns", "drawdown",
            "sip", "fd", "goal", "grow", "lumpsum", "emi", "tax", "strategies", "screen", "learn",
        )
        val missing = advertised.filter { it !in valid }
        assertTrue("Advertised commands missing from registry: $missing", missing.isEmpty())
        // Shorthand aliases also parse cleanly to real commands
        for (alias in listOf("/chain NIFTY", "/alerts", "/stock INFY", "/flows INFY", "/score", "/folio", "/leaders", "/compound 1 lakh 12% 10y", "/sma INFY", "/backtest", "/map")) {
            assertFalse("Alias $alias failed to parse", Commands.parse(alias) is Commands.Parsed.Unknown)
        }
    }

    // --------------------------------------------------------- 7. Human Context Memory & Mid-Flow Resume

    @Test fun humanContextMemoryPronounsDetoursAndMidFlowResume() {
        val convo = ConversationContext()
        val atomberg = StockOntology.resolve("atom berg")!!
        val nifty = StockOntology.resolve("Nifty 50")!!
        val tata = StockOntology.resolve("Tata Motors")!!
        val infy = StockOntology.resolve("INFY")!!

        // 1. User starts a multi-step Atomberg plan and pauses mid-way after 2 steps
        val plan = Planner.plan("tell me about atom berg")!!
        convo.recordTurn("tell me about atom berg", listOf(atomberg), "term_news")
        convo.suspendPlan(plan, "tell me about atom berg", atomberg.id, plan.steps.drop(2), listOf("News" to "Atomberg IPO news"), setOf("/news Atomberg", "/gmp Atomberg"))

        // 2. Random mid-flow detours ("/price NIFTY", "/gold")
        convo.recordTurn("/price NIFTY", listOf(nifty), "web_quote")
        assertEquals("Detour must keep Atomberg as instant return target", atomberg.id, convo.detourReturnTo?.entityId)
        val pills = convo.resumePills(nifty.id)
        assertTrue("Must surface Resume pill: $pills", pills.any { it.startsWith("▶ Resume") })
        assertTrue("Must surface Back-to pill: $pills", pills.any { it == "↩ Back to Atomberg" })

        // 3. "where were we?" gives a human recap with both paused plan and topic stack
        val recap = convo.resolveInput("where were we?")
        assertTrue(recap.resumeAction is ConversationContext.ResumeAction.Recap)
        val recapMd = (recap.resumeAction as ConversationContext.ResumeAction.Recap).markdown
        assertTrue("Recap must mention paused plan & Atomberg: $recapMd", recapMd.contains("Paused plan") && recapMd.contains("Atomberg"))

        // 4. "continue" resumes the exact remaining steps of Atomberg's plan!
        val cont = convo.resolveInput("continue")
        assertTrue(cont.resumeAction is ConversationContext.ResumeAction.ContinuePlan)
        val sp = (cont.resumeAction as ConversationContext.ResumeAction.ContinuePlan).plan
        assertEquals(plan.steps.size - 2, sp.remainingSteps.size)
        convo.clearSuspendedPlan()
        convo.recordTurn(sp.originalQuestion, listOf(atomberg))

        // 5. Elliptical & pronoun follow-ups resolve cleanly to Atomberg
        assertTrue(convo.resolveInput("and its peers?").resolvedText.startsWith("/compare HAVELLS"))
        assertEquals("/gmp Atomberg", convo.resolveInput("and its GMP?").resolvedText)
        assertTrue(convo.resolveInput("what about valuation?").resolvedText.startsWith("/web Atomberg"))

        // 6. Full restart persistence (serialize JSON -> new instance) keeps memory intact!
        val saved = convo.toJson()
        val restored = ConversationContext().apply { loadJson(saved) }
        assertEquals("/news Atomberg", restored.resolveInput("and news?").resolvedText)
        assertTrue("Prompt note injects working memory into Gemma 4", restored.promptNote().contains("Atomberg"))

        // 7. Listed stock pronouns, detour, "back to", and plural "compare them"
        restored.recordTurn("/news Tata Motors", listOf(tata), "term_news")
        val chartRes = restored.resolveInput("chart it 1y")
        assertEquals("/chart TATAMOTORS 1y", Intents.match(chartRes.resolvedText))
        restored.recordTurn("/price NIFTY", listOf(nifty), "web_quote")
        val back = restored.resolveInput("back to Tata Motors")
        assertTrue(back.resumeAction is ConversationContext.ResumeAction.ReturnToTopic)
        assertEquals(tata.id, (back.resumeAction as ConversationContext.ResumeAction.ReturnToTopic).entity.id)
        restored.recordTurn("back to Tata Motors", listOf(tata))

        val fullEnv = ChatFlow.Env(true, ChatFlow.Kite.CONNECTED, true, setOf("market", "knowledge"))
        restored.recordTurn("/news INFY", listOf(infy), "term_news")
        assertEquals("/compare INFY TATAMOTORS", restored.resolveInput("compare them").resolvedText)
        assertEquals(ChatFlow.Action.Term("why", "INFY"), ChatFlow.route(restored.resolveInput("why did it move?").resolvedText, fullEnv))
        assertTrue(restored.resolveInput("what if it drops 20%?").resolvedText.contains("@INFY"))
        val prev = restored.resolveInput("go back")
        assertTrue(prev.resumeAction is ConversationContext.ResumeAction.ReturnToTopic)
        assertEquals(tata.id, (prev.resumeAction as ConversationContext.ResumeAction.ReturnToTopic).entity.id)
    }

    // --------------------------------------------------------- 8. Human-Readable Section Formatting

    @Test fun responseFormatterGuaranteesReadableSectionsAndZeroArtifacts() {
        // Dense wall of text -> automatically structured into ### Quick Take + ### Key Details bullets
        val wall = "Atomberg Technologies saw strong demand for its BLDC fans in FY26 across tier-2 Indian cities [1]. " +
            "Revenue rose sharply as the company expanded into mixer grinders and smart locks while competing directly with Havells and Crompton [2]. " +
            "Bankers are preparing for its upcoming IPO with retail participation expected to stay buoyant given consumer durables tailwinds [3]. " +
            "Watch EBITDA margins and working-capital turnover in the red herring prospectus before drawing conclusions."
        val formatted = ResponseFormatter.format(wall)
        assertTrue("Must add Quick Take heading: $formatted", formatted.contains("### Quick Take"))
        assertTrue("Must add Key Details bullets: $formatted", formatted.contains("### Key Details") && formatted.contains("\n- "))
        assertTrue("Must preserve all citations and names", formatted.contains("[1]") && formatted.contains("Havells") && formatted.contains("Crompton"))
        assertTrue("Must pass readability audit: ${ResponseFormatter.readabilityIssues(formatted)}", ResponseFormatter.readabilityIssues(formatted).isEmpty())

        // Inline section labels & HTML entities & code fences cleaned up cleanly
        val messy = "```markdown\n**Quick Take:** Infosys &amp; TCS led IT gains today.\n**Key Highlights:**\\n- Strong deal wins &quot;above guidance&quot;\n- Margin steady at 21.4%\n```"
        val clean = ResponseFormatter.format(messy)
        assertTrue("Normalized to ### Quick Take: $clean", clean.contains("### Quick Take") && clean.contains("### Key Highlights"))
        assertFalse("No stray code fences or entities: $clean", clean.contains("```") || clean.contains("&amp;") || clean.contains("&quot;") || clean.contains("\\n"))
        assertTrue(ResponseFormatter.readabilityIssues(clean).isEmpty())

        // Card Quick Read takeaway splits multi-headline / multi-sentence summaries cleanly
        val (lead, pts) = ResponseFormatter.formatTakeaway(
            "18 stories today (7 positive, 3 negative). Top headlines: Atomberg IPO fully subscribed on day one; Infosys wins large US deal; Nifty Bank hits record high. Sources: ET, Mint."
        )
        assertEquals("18 stories today (7 positive, 3 negative).", lead)
        assertEquals(3, pts.size)

        // Markdown parser recognizes ### readability sections and --- dividers
        val blocks = Md.parse("### Quick Take\nClean lead.\n\n---\n\n### Key Points\n- Item 1")
        assertTrue(blocks.any { it is Md.Block.Heading && it.level == 3 && it.text == "Quick Take" })
        assertTrue(blocks.any { it is Md.Block.Divider })

        // Readability validator catches raw JSON and unbroken walls
        assertTrue(ResponseFormatter.readabilityIssues("""{"summary":"raw json leak"}""").isNotEmpty())
        assertTrue(ResponseFormatter.readabilityIssues("A".repeat(460)).isNotEmpty())

        // Bullet-dot news digests >200 chars split cleanly into ### Quick Take + ### Latest Updates
        val newsDigest = "Latest news on Tata Motors Passenger Vehicles (TMPV) (2026-12-12): " +
            "Tata Motors Passenger Vehicles (TMPV IN): Synthetic Expert Call Transcript (11 Dec) [AlphaSense] • " +
            "Tata Motors PV hikes passenger vehicle prices by up to 2% from January (1 day ago) [Economic Times] • " +
            "EV market share holds above 60% in festive quarter (2 days ago) [Mint]"
        val formattedNews = ResponseFormatter.format(newsDigest)
        assertTrue("News digest must split into Quick Take + Latest Updates: $formattedNews",
            formattedNews.contains("### Quick Take") && formattedNews.contains("### Latest Updates") && formattedNews.contains("\n- "))
        assertTrue("Formatted news digest must have zero readability issues: ${ResponseFormatter.readabilityIssues(formattedNews)}",
            ResponseFormatter.readabilityIssues(formattedNews).isEmpty())
    }

    // --------------------------------------------------------- 9. Bloomberg Terminal Analyst & Phone-Eval Regressions

    @Test fun bloombergTerminalMnemonicsDeskPlansAndPhoneRegressions() {
        val fullEnv = ChatFlow.Env(true, ChatFlow.Kite.CONNECTED, true, setOf("market", "knowledge"))

        // Bloomberg Terminal function-key mnemonics (bare and slash)
        assertEquals(ChatFlow.Action.Term("global", ""), ChatFlow.route("WEI", fullEnv))
        assertEquals(ChatFlow.Action.Web(ChatFlow.WebKind.CALENDAR, "week"), ChatFlow.route("ECO", fullEnv))
        assertEquals(ChatFlow.Action.Term("news", ""), ChatFlow.route("TOP", fullEnv))
        assertEquals(ChatFlow.Action.Term("active", ""), ChatFlow.route("MOST", fullEnv))
        assertEquals(ChatFlow.Action.Term("xray", ""), ChatFlow.route("PORT", fullEnv))
        assertEquals(ChatFlow.Action.Term("risk", ""), ChatFlow.route("BETA", fullEnv))
        assertEquals(ChatFlow.Action.Term("optionchain", "NIFTY"), ChatFlow.route("OMON NIFTY", fullEnv))
        assertEquals(ChatFlow.Action.Term("flow", "INFY"), ChatFlow.route("FA INFY", fullEnv))
        assertEquals(ChatFlow.Action.Term("shareholding", "RELIANCE"), ChatFlow.route("HDS RELIANCE", fullEnv))
        assertEquals(ChatFlow.Action.Term("ta", "TCS"), ChatFlow.route("GIP TCS", fullEnv))
        assertTrue(ChatFlow.route("DES INFY", fullEnv) is ChatFlow.Action.Plan)
        assertTrue(ChatFlow.route("morning desk note", fullEnv) is ChatFlow.Action.Plan)
        assertTrue(ChatFlow.route("derivatives check on NIFTY", fullEnv) is ChatFlow.Action.Plan)
        assertTrue(ChatFlow.route("technical setup for INFY", fullEnv) is ChatFlow.Action.Plan)
        assertTrue(ChatFlow.route("risk check on my portfolio", fullEnv) is ChatFlow.Action.Plan)

        // Phone-run regression #1: /chart NIFTY 1y MUST use WEB index (^NSEI), never Kite ETF
        val niftyChart = ChatFlow.route("/chart NIFTY 1y", fullEnv) as ChatFlow.Action.Chart
        assertEquals(ChatFlow.Source.WEB, niftyChart.source)

        // Phone-run regression #2: /results INFY MUST route to official NSE /flow INFY, never noisy web search
        assertEquals(ChatFlow.Action.Term("flow", "INFY"), ChatFlow.route("/results INFY", fullEnv))

        // Phone-run regression #3: /mf and /mutual_funds both route cleanly
        assertEquals(ChatFlow.Action.KiteRead("mutual_funds"), ChatFlow.route("/mf", fullEnv))
        assertEquals(ChatFlow.Action.KiteRead("mutual_funds"), ChatFlow.route("/mutual_funds", fullEnv))

        // Phone-run regression #4: "and its peers?" on Atomberg MUST keep Atomberg pinned for "and its GMP?"
        val convo = ConversationContext()
        val atomberg = StockOntology.resolve("atom berg")!!
        val havells = StockOntology.resolve("HAVELLS")!!
        val orient = StockOntology.resolve("ORIENTELEC") ?: StockOntology.Entity("ORIENTELEC", StockOntology.EntityType.STOCK, "Orient Electric", symbol = "ORIENTELEC")
        convo.recordTurn("tell me about atom berg", listOf(atomberg))
        val peersRes = convo.resolveInput("and its peers?")
        assertTrue(peersRes.keepFocus)
        convo.recordTurn("and its peers?", listOf(havells, orient), "term_compare", pinPrimary = peersRes.referencedEntities.firstOrNull())
        assertEquals("Focus must stay pinned on Atomberg after peers!", "/gmp Atomberg", convo.resolveInput("and its GMP?").resolvedText)

        // 1000-query phone-run regressions:
        // 1) Banking XBRL & snapshot quarters support for HDFCBANK/ICICIBANK/SBIN
        val bankQuarters = listOf(
            com.quantonedge.app.ai.term.ResultsFlowFeature.Quarter(LocalDate.of(2026, 9, 30), 85500.0, 17800.0, true, ""),
            com.quantonedge.app.ai.term.ResultsFlowFeature.Quarter(LocalDate.of(2026, 6, 30), 82100.0, 16900.0, true, ""),
        )
        val bankJson = com.quantonedge.app.ai.term.ResultsFlowFeature.fromQuarters("HDFCBANK", bankQuarters)
        assertTrue("Banking flow must succeed: $bankJson", ToolJson.ok(bankJson))
        assertTrue(ToolJson.summary(bankJson)!!.contains("HDFCBANK") && ToolJson.summary(bankJson)!!.contains("17,800"))

        // 2) Strategy playbook aliases (meanrev -> reversal, compounders -> sharpe)
        assertEquals("reversal", com.quantonedge.app.ai.term.Playbook.get("meanrev")?.id)
        assertEquals("lowvol", com.quantonedge.app.ai.term.Playbook.get("defensive")?.id)

        // 3) Weekend empty calendar returns clean OK message instead of error
        val sun = LocalDate.of(2026, 12, 13) // Sunday
        val weekendCal = com.quantonedge.app.ai.MarketData.calendarJson("Market calendar", emptyList(), sun, sun, LocalDate.of(2026, 12, 12))
        assertTrue("Weekend calendar must be OK: $weekendCal", ToolJson.ok(weekendCal))
        assertTrue(ToolJson.summary(weekendCal)!!.contains("weekend"))
    }
}

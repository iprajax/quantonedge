package com.quantonedge.app.ai.term

import com.quantonedge.app.Pal
import com.quantonedge.app.Stock
import com.quantonedge.app.ai.Planner
import com.quantonedge.app.ai.StockOntology
import com.quantonedge.app.ai.WebData
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class ExchangeAndModelsTest {

    @Test fun parsesNseDeliveryCsvAndRanksAccumulation() {
        val csv = """
            SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER
            INFY, EQ, 11-Dec-2026, 1200.00, 1202.00, 1215.00, 1198.00, 1212.00, 1212.00, 1208.00, 5000000, 60400.00, 90000, 3450000, 69.00
            TCS, EQ, 11-Dec-2026, 2650.00, 2655.00, 2665.00, 2640.00, 2647.00, 2647.00, 2651.00, 1800000, 47718.00, 54000, 1170000, 65.00
            PENNY, BE, 11-Dec-2026, 10.00, 10.00, 10.50, 9.80, 10.00, 10.00, 10.00, 1000, 0.10, 10, -, -
        """.trimIndent()
        val rows = ExchangeFeeds.parseDeliveryCsv(csv)
        assertEquals(2, rows.size)
        assertEquals("INFY", rows[0].symbol)
        assertEquals(69.0, rows[0].deliveryPct, 0.01)
        assertEquals(604.0, rows[0].turnoverCr, 0.01)
        assertTrue(rows[0].changePct > 0.9)
    }

    @Test fun parsesNseBulkAndBlockCsvWithQuotedClients() {
        val csv = """
            Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price
            11-DEC-2026,SHADOWFAX,Shadowfax Technologies L,"SMALLCAP WORLD FUND, INC",BUY,2124526,300.40
            11-DEC-2026,SHADOWFAX,Shadowfax Technologies L,QUALCOMM VENTURES LLC,SELL,2180331,300.40
        """.trimIndent()
        val deals = ExchangeFeeds.parseDealsCsv(csv, "Block")
        assertEquals(2, deals.size)
        assertEquals("SHADOWFAX", deals[0].symbol)
        assertEquals("SMALLCAP WORLD FUND, INC", deals[0].client)
        assertTrue(deals[0].buy)
        assertFalse(deals[1].buy)
        assertTrue(deals[0].valueCr > 60.0)
    }

    @Test fun parsesOfficialExchangeRss() {
        val xml = """
            <rss version="2.0"><channel>
            <item><title>INFY - Acquisition Update</title><description>Infosys announces AI platform acquisition</description><pubDate>Fri, 11 Dec 2026 18:00:00 IST</pubDate><link>https://nsearchives.nseindia.com/doc.pdf</link></item>
            </channel></rss>
        """.trimIndent()
        val items = ExchangeFeeds.parseExchangeRss(xml, "NSE", "Announcement")
        assertEquals(1, items.size)
        assertEquals("INFY", items[0].symbol)
        assertEquals("NSE", items[0].exchange)
    }

    @Test fun parsesAmfiOfficialNavDump() {
        val dump = """
            Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date
            PPFAS Mutual Fund
            122639;INF879O01027;-;Parag Parikh Flexi Cap Fund - Direct Plan - Growth;86.42;11-Dec-2026
            122640;INF879O01019;-;Parag Parikh Flexi Cap Fund - Regular Plan - Growth;79.10;11-Dec-2026
        """.trimIndent()
        val hits = ExchangeFeeds.parseAmfiNav(dump, "Parag Parikh Flexi")
        assertEquals(2, hits.size)
        assertTrue(hits[0].direct)
        assertEquals("122639", hits[0].code)
        assertEquals(86.42, hits[0].nav, 0.01)
    }

    @Test fun dcfAndReverseDcfRoundTripExactly() {
        val fcf = 60.0
        val wacc = 0.115
        val fair = DcfModelFeature.dcfValue(fcf, 0.14, wacc)
        assertTrue(fair > 1000.0)
        val implied = DcfModelFeature.impliedGrowth(fcf, fair, wacc)
        assertEquals(14.0, implied, 0.05)
    }

    @Test fun monteCarloPercentilesAreOrderedAndPositive() {
        val finals = MonteCarloFeature.simulate(5_00_000.0, 25_000.0, 10, 0.12, 0.16, 1000)
        assertEquals(1000, finals.size)
        assertTrue(finals[100] > 0.0)
        assertTrue(finals[100] < finals[500])
        assertTrue(finals[500] < finals[900])
    }

    @Test fun plannerRoutesLongTermCompareToDeepCompare() {
        val plan = Planner.plan("Compare Infosys vs TCS for a long-term investor")
        assertNotNull(plan)
        assertTrue(plan!!.steps.any { it.command == "/deepcompare INFY TCS" })
    }

    @Test fun palSwitchesBetweenDarkAndLightWithDistinctContrast() {
        Pal.setLight(false)
        val darkBg = Pal.BG; val darkText = Pal.TEXT
        assertFalse(Pal.isLight)
        Pal.setLight(true)
        assertTrue(Pal.isLight)
        assertNotEquals(darkBg, Pal.BG)
        assertNotEquals(darkText, Pal.TEXT)
        Pal.setLight(false) // restore default for other tests
    }

    @Test fun webSearchDemotesSeoBlogspamBelowFinancialJournalism() {
        val html = """
            <a class="result__a" href="https://investwithmithun.com/tcs-vs-infosys">TCS vs Infosys blog</a>
            <a class="result__snippet">Short blog comparison of TCS and Infosys shares.</a>
            <a class="result__a" href="https://economictimes.indiatimes.com/markets/stocks/news/infosys-tcs-q3">Infosys vs TCS Q3 margins beat estimates</a>
            <a class="result__snippet">11 Dec 2026 — Infosys and TCS reported resilient deal wins and EBIT margins above 21% in Q3 FY27 according to NSE filings.</a>
        """.trimIndent()
        val parsed = WebData.parseSearch(html)
        assertEquals(2, parsed.size)
        assertEquals("economictimes.indiatimes.com", parsed[0].site)
    }

    @Test fun tapeFeedBubblesPortfolioAndBlockDealsToTop() = runBlocking {
        val fake = object : Fetch {
            override val today = LocalDate.of(2026, 12, 11)
            override val holdings = listOf(Stock.Holding("INFY", 100.0, 1100.0, 110_000.0, 1212.0))
            override val webOn = true
            override suspend fun nse(path: String) = ""
            override suspend fun chart(symbol: String, range: String, interval: String) = ""
            override suspend fun search(query: String) = emptyList<WebData.Result>()
            override suspend fun symbol(query: String) = query.uppercase()
            override suspend fun get(url: String) = when {
                url.contains("block.csv") -> "Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price\n11-DEC-2026,INFY,Infosys Ltd,GLOBAL INSTITUTIONAL FUND,BUY,1500000,1212.00"
                url.contains("notices.xml") -> "<rss><channel><item><title>TCS - Board Meeting</title><description>Interim dividend consideration</description><pubDate>11 Dec 2026</pubDate><link>https://www.bseindia.com/notice</link></item></channel></rss>"
                else -> ""
            }
        }
        val json = TapeFeedFeature.run("", fake)
        assertTrue(json.contains("INFY"))
        assertTrue(json.contains("Block Buy"))
        assertTrue(json.contains("Your holdings"))
    }

    @Test fun parsesParticipantOiBanCmVoltWk52AndIndexConstituents() {
        val oiCsv = """
            "Participant wise Open Interest (no. of contracts) as on Dec 11, 2026"
            Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts,Total Short Contracts
            FII,48515,131265,3483753,2666282,631601,1018460,677439,758970,259381,329230,362297,246817,5770940,4843071
            Client,156871,82239,3301787,265353,3462861,3725320,3623328,4146920,2441944,847646,1234817,993021,13936429,10345678
            TOTAL,205386,213504,6785540,2931635,4094462,4743780,4300767,4905890,2701325,1176876,1597114,1239838,19707369,15188749
        """.trimIndent()
        val oi = ExchangeFeeds.parseParticipantCsv(oiCsv)
        assertEquals(2, oi.size)
        assertEquals("FII", oi[0].type)
        assertTrue(oi[0].futIdxLongPct < 30.0)

        val (banDate, banned) = ExchangeFeeds.parseFoBanCsv("Securities in Ban For Trade Date 14-DEC-2026:\n1,AMBUJACEM\n2,SAIL\n")
        assertEquals("14-DEC-2026", banDate)
        assertEquals(listOf("AMBUJACEM", "SAIL"), banned)

        val volt = ExchangeFeeds.parseCmVoltCsv("Date,Symbol,A,B,C,D,E,F\n11-DEC-2026,360ONE,1260.00,1264.00,-0.0032,0.0201,0.0201,0.3840\n")
        assertEquals(1, volt.size)
        assertEquals(38.4, volt[0].annualVolPct, 0.1)

        val wk52 = ExchangeFeeds.parseWk52Csv("\"SYMBOL\",\"SERIES\",\"Adjusted_52_Week_High\",\"52_Week_High_Date\",\"Adjusted_52_Week_Low\",\"52_Week_Low_DT\"\n\"INFY\",\"EQ\",\"1950.00\",\"12-JAN-2026\",\"1180.00\",\"05-NOV-2026\"\n")
        assertEquals(1, wk52.size)
        assertEquals(1950.0, wk52[0].high52, 0.01)

        val idx = ExchangeFeeds.parseIndexConstituents("Company Name,Industry,Symbol,Series,ISIN Code\nInfosys Ltd.,Information Technology,INFY,EQ,INE009A01021\n")
        assertEquals(1, idx.size)
        assertEquals("INFY", idx[0].symbol)

        assertTrue("Expected 200+ live terminal features, got ${Terminal.FEATURES.size}", Terminal.FEATURES.size >= 200)
    }

    @Test fun watchedAliasNeverHijacksSeededStock() {
        com.quantonedge.app.ai.StockOntology.resetForTest()
        com.quantonedge.app.ai.StockOntology.syncMarket(
            names = mapOf("INFY" to "Infosys Limited", "TCS" to "Tata Consultancy Services Limited"),
            watched = listOf("INFOSYS", "NSE"),
        )
        assertEquals("INFY", com.quantonedge.app.ai.StockOntology.resolve("Infosys")?.symbol)
        val p = com.quantonedge.app.ai.Planner.plan("Compare Infosys vs TCS for a long-term investor")
        assertNotNull(p)
        assertEquals("/deepcompare INFY TCS", p!!.steps.first().command)
    }
}

package com.quantonedge.app

import com.quantonedge.app.ai.ContextPills
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pills come from context, not a fixed list. Fictional holdings. */
class ContextPillsTest {
    private val holdingsJson = """{"summary":"x","largest_weight_percent":70.0,"holdings":[
        {"symbol":"INFRA","pnl_percent":20.8},{"symbol":"CHAICO","pnl_percent":-6.0}]}"""

    @Test fun afterHoldingsPillsNameRealStocks() {
        val p = ContextPills.build(ContextPills.Ctx(true, listOf("INFRA", "CHAICO"), "kite_account", holdingsJson, "/holdings"))
        assertTrue(p.toString(), p.contains("/chart INFRA 1y"))
        assertTrue(p.contains("Why is @CHAICO lagging?"))
        assertTrue(p.contains("How risky is having one big holding?"))
    }

    @Test fun afterChartOffersOtherPeriods() {
        val p = ContextPills.build(ContextPills.Ctx(true, listOf("INFRA"), "kite_chart", """{"symbol":"INFRA","period":"6m"}""", "/chart INFRA"))
        assertTrue(p.containsAll(listOf("/chart INFRA 1m", "/chart INFRA 1y", "/chart INFRA 5y")))
        assertTrue(p.none { it == "/chart INFRA 6m" })
    }

    @Test fun errorsOfferRecovery() {
        assertEquals(listOf("Connect Kite to chat about your real portfolio"),
            ContextPills.build(ContextPills.Ctx(false, emptyList(), "kite_account", """{"error":"expired"}""", "/holdings")))
        assertEquals(listOf("Try again"), ContextPills.build(ContextPills.Ctx(true, emptyList(), "kite_chart", """{"error":"x"}""", "/chart X")))
        // a web failure with Kite off is not a Kite problem
        assertEquals(listOf("Try again"), ContextPills.build(ContextPills.Ctx(false, emptyList(), "web_calendar", """{"error":"timeout"}""", "/calendar")))
    }

    @Test fun parsesModelSuggestions() {
        val p = ContextPills.parseModel("1. What if INFRA doubles?\n- Compare with FD\n• Here are some suggestions:\nShow my tax")
        assertEquals(listOf("What if INFRA doubles?", "Compare with FD", "Show my tax"), p)
        // a suggestion that starts with a number keeps it (only list markers are stripped)
        assertEquals(listOf("12% for 10 years?", "3 year FD vs Nifty?"), ContextPills.parseModel("12% for 10 years?\n2) 3 year FD vs Nifty?"))
    }

    @Test fun everydayWordsAreNotStocks() {
        val O = com.quantonedge.app.ai.StockOntology
        O.resetForTest()
        // what the phone had saved: a stub for the real NSE symbol TAKE, learnt from a headline
        O.realize("TAKE Limited", com.quantonedge.app.ai.StockOntology.EntityType.STOCK, symbol = "TAKE", status = "LISTED")
        O.realize("Persistent Systems", com.quantonedge.app.ai.StockOntology.EntityType.STOCK, symbol = "PERSISTENT", status = "LISTED")
        val known = setOf("TAKE", "PERSISTENT", "INFY")
        fun ids(t: String) = O.findInText(t, known).map { it.entity.id }
        assertEquals(emptyList<String>(), ids("The changes to Nasdaq 100 will take effect before the market opens"))
        assertEquals(emptyList<String>(), ids("QUICK TAKE | NSE becomes world's third most valuable exchange"))
        assertEquals(emptyList<String>(), ids("Take a look: persistent selling drags midcaps"))
        assertEquals(listOf("TAKE"), ids("What is @TAKE doing today?"))
        assertEquals(listOf("PERSISTENT"), ids("PERSISTENT hits a record high"))
        assertEquals(emptyList<String>(), com.quantonedge.app.ai.Tickers.find("QUICK TAKE on INFY".substringBefore(" on"), known).map { it.second })
        assertEquals(emptyList<String>(), com.quantonedge.app.ai.data.News.tickers("QUICK TAKE | NSE becomes third most valuable", emptyMap(), known))
        O.resetForTest()
    }
}

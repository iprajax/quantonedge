package com.quantonedge.app.term

import com.quantonedge.app.Stock
import com.quantonedge.app.ai.term.Terminal
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The privacy rule, checked across every command: what the user holds or watches never goes into a request.
 * Each feature runs with no argument (its "my stocks" form) against a fake that records every request; the held and
 * watched names are unusual on purpose, so any request that contains one can only have come from the user's lists.
 */
class NoHoldingInRequestsTest {
    private val held = "QZHELDCO"
    private val watched = "QZWATCHCO"
    // both names have a real year of daily closes on "the phone", so features get past their "no data" checks
    private val panel = TermTesting.panelFrom(mapOf(held to TermTesting.fixture("folio_chart_itc.json"), watched to TermTesting.fixture("folio_chart_infy.json")))

    @Test fun noFeatureSendsAHeldOrWatchedSymbol() = runBlocking {
        val leaks = mutableListOf<String>()
        for (f in Terminal.FEATURES) {
            val fake = TermTesting.Fake(holdings = listOf(Stock.Holding(held, 10.0, 100.0, 1000.0, 110.0)), watched = listOf(watched), webOn = true, panel = panel)
            withTimeoutOrNull(20_000) { runCatching { f.run("", fake) } }
            fake.asked.filter { it.contains(held) || it.contains(watched) }.forEach { leaks += "/${f.id}: $it" }
        }
        assertTrue("requests carrying the user's stocks:\n" + leaks.joinToString("\n"), leaks.isEmpty())
    }
}

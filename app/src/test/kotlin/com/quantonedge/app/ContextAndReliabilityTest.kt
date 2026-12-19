package com.quantonedge.app

import com.google.gson.JsonParser
import com.quantonedge.app.ai.ChatSession
import com.quantonedge.app.ai.Compact
import com.quantonedge.app.ai.ToolJson
import com.quantonedge.app.ai.VoiceFlow
import com.quantonedge.app.ai.data.Bhavcopy
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.MarketPack
import com.quantonedge.app.ai.data.Mood
import com.quantonedge.app.ai.data.News
import com.quantonedge.app.ai.data.Panel
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.HarvestFeature
import com.quantonedge.app.ai.term.PulseFeature
import com.quantonedge.app.ai.term.Sec
import com.quantonedge.app.ai.term.SectorFeature
import com.quantonedge.app.term.TermTesting
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.util.concurrent.Callable
import java.util.concurrent.Executors

/**
 * End-to-end regression tests for context management, bounded tool payloads, voice stream alignment,
 * thread-safe news matching, numerical edge cases, and lifecycle cleanup invariants.
 */
class ContextAndReliabilityTest {

    // --------------------------------------------------- rolling context management

    @Test fun rollingCompactionUnpacksPriorSummaryWithoutNesting() {
        val first = listOf(
            ChatSession.Turn("/fd 3", "₹3,00,000 grew to ₹3,62,500 in 3 years."),
            ChatSession.Turn("What if INFY drops 20%?", "INFY would move to ₹1,160.00 a share."),
        )
        val s1 = Compact.summary(first)!!
        val next = listOf(
            ChatSession.Turn(Compact.SUMMARY_PROMPT, s1),
            ChatSession.Turn("Compare with 15% CAGR", "At 15% CAGR, ₹3,00,000 becomes ₹4,56,263 in 3 years."),
        )
        val s2 = Compact.summary(next)!!
        assertFalse("must not double-wrap prior summary", s2.contains(Compact.SUMMARY_PROMPT))
        assertTrue(s2, s2.contains("/fd 3") && s2.contains("What if INFY drops 20%?") && s2.contains("Compare with 15% CAGR"))
    }

    @Test fun forceCompactAlwaysShrinksOnOverflow() {
        // Even a single oversized turn shrinks cleanly
        val single = listOf(ChatSession.Turn("Analyse my entire portfolio and tax impact", "A".repeat(800) + ". Extra detail."))
        val (text1, next1) = Compact.forceCompact(single, maxChars = 240)
        assertNotNull(text1)
        assertEquals(1, next1.size)
        assertTrue("shrunk <= 240 chars, was ${text1!!.length}", text1.length <= 240)

        // An already-compacted multi-line summary shrinks by dropping older lines
        val multiSummary = listOf(
            ChatSession.Turn(
                Compact.SUMMARY_PROMPT,
                (1..6).joinToString("\n") { "- Asked: Question $it → Answer $it with figures." },
            ),
        )
        val (text2, next2) = Compact.forceCompact(multiSummary, maxChars = 480)
        assertNotNull(text2)
        assertEquals(1, next2.size)
        assertTrue(text2!!, text2.contains("Question 6") && !text2.contains("Question 1"))

        // A single-line summary that still overflows drops history cleanly so retry can succeed
        val oneLine = listOf(ChatSession.Turn(Compact.SUMMARY_PROMPT, "- Asked: Q1 → A1."))
        val (text3, next3) = Compact.forceCompact(oneLine)
        assertNull(text3)
        assertTrue(next3.isEmpty())
    }

    @Test fun seedPreservesOlderTurnsAsSummaryWithinBudget() {
        val turns = (1..15).map { i ->
            if (i == 5) ChatSession.Turn("/price BAD", "⚠️ No internet connection.")
            else ChatSession.Turn("Question $i about stock S$i", "Summary answer $i is ₹${i * 1000} over $i years. More notes here.")
        }
        val seeded = Compact.seed(turns, recent = 3, maxChars = 1200)
        assertEquals("1 rolling summary + 3 recent turns", 4, seeded.size)
        assertEquals(Compact.SUMMARY_PROMPT, seeded.first().user)
        assertFalse("error turns are skipped", seeded.any { it.answer.startsWith("⚠️") })
        assertEquals("Question 15 about stock S15", seeded.last().user)
        val totalChars = seeded.sumOf { it.user.length + it.answer.length }
        assertTrue("seed fits char budget ($totalChars)", totalChars <= 1300)
        assertTrue(Compact.estimateTokens(seeded) > 0)
    }

    // --------------------------------------------------- bounded tool JSON

    @Test fun toolJsonEnforcesTotalBudgetWhileKeepingSummaryAndValidJson() {
        val rows = (1..20).joinToString(",") { i ->
            """{"symbol":"STOCK$i","name":"Very Long Company Name Number $i Limited","note":"${"detail ".repeat(45)}","price":${1000 + i}}"""
        }
        val huge = """{"summary":"Portfolio has 20 stocks worth ₹12,50,000.","title":"Holdings","count":20,"holdings":[$rows],"extra":"${"x".repeat(800)}"}"""
        assertTrue("input is oversized", huge.length > 6000)

        val compact = ToolJson.compact(huge, maxRows = 10, maxChars = ToolJson.MAX_CHARS)
        assertTrue("output strictly bounded (${compact.length})", compact.length <= ToolJson.MAX_CHARS)
        val parsed = JsonParser.parseString(compact).asJsonObject
        assertEquals("Portfolio has 20 stocks worth ₹12,50,000.", parsed["summary"].asString)
        assertEquals("Holdings", parsed["title"].asString)
    }

    // --------------------------------------------------- voice stream alignment

    @Test fun voiceRemainderDetectsRewrittenPrefix() {
        val (rest1, ok1) = VoiceFlow.remainder("The market rose today. ", "The market rose today. Nifty gained 1%.")
        assertTrue(ok1)
        assertEquals("Nifty gained 1%.", rest1)

        // When NumberGuard / composeAnswer rewrites the streamed prefix, speak the full checked answer instead of slicing mid-word
        val (rest2, ok2) = VoiceFlow.remainder("The market rose today. ", "Nifty 50 closed at 25,000 (+0.5%).")
        assertFalse(ok2)
        assertEquals("Nifty 50 closed at 25,000 (+0.5%).", rest2)

        val (rest3, ok3) = VoiceFlow.remainder("", "Hello investor.")
        assertTrue(ok3)
        assertEquals("Hello investor.", rest3)
    }

    // --------------------------------------------------- thread-safe news matcher

    @Test fun newsMatcherIsIsolatedAndThreadSafe() {
        val namesA = mapOf("WORTH" to "Worth Peripherals Limited", "INFY" to "Infosys Limited")
        val namesB = mapOf("BLISS" to "Bliss GVS Pharma Limited", "TCS" to "Tata Consultancy Services Limited")
        val mA = News.matcher(namesA)
        val mB = News.matcher(namesB)

        // Ordinary lowercase word does not trigger proper-noun company match, capitalized name does
        assertTrue(News.tickers("IPO worth ₹600 crore opens today", mA, namesA.keys).isEmpty())
        assertEquals(listOf("WORTH"), News.tickers("Worth shares climb 5% after order win", mA, namesA.keys))
        assertTrue(News.tickers("Market bliss continues today", mB, namesB.keys).isEmpty())
        assertEquals(listOf("BLISS"), News.tickers("Bliss posts 12% profit jump", mB, namesB.keys))

        // Concurrent matching across threads never throws or corrupts results
        val pool = Executors.newFixedThreadPool(4)
        try {
            val tasks = (1..40).map { i ->
                Callable {
                    val m = News.matcher(if (i % 2 == 0) namesA else namesB)
                    if (i % 2 == 0) News.tickers("Infosys and Worth gain", m, namesA.keys)
                    else News.tickers("Bliss and TCS rally", m, namesB.keys)
                }
            }
            val results = pool.invokeAll(tasks).map { it.get() }
            results.forEachIndexed { idx, list ->
                assertEquals(if ((idx + 1) % 2 == 0) listOf("INFY", "WORTH") else listOf("BLISS", "TCS"), list)
            }
        } finally {
            pool.shutdownNow()
        }
    }

    // --------------------------------------------------- math & null safety

    @Test fun harvestHandlesZeroInvestedBonusSharesWithoutInfinity() = runBlocking {
        val holdings = listOf(
            Stock.Holding("BONUSCO", qty = 100.0, avg = 0.0, invested = 0.0, ltp = 500.0),
            Stock.Holding("LOSSCO", qty = 100.0, avg = 200.0, invested = 20_000.0, ltp = 150.0),
        )
        val json = HarvestFeature.run("10000", TermTesting.Fake(holdings = holdings, today = LocalDate.of(2026, 11, 18)))
        assertNull(TermTesting.error(json))
        assertFalse("no Infinity in card JSON", json.contains("Infinity"))
        assertFalse("no NaN in card JSON", json.contains("NaN"))
        assertTrue(json.contains("BONUSCO") && json.contains("LOSSCO"))
    }

    @Test fun emptySectorAndPulseSeriesDoNotCrash() = runBlocking {
        val emptyBook = MarketPack.SectorBook(
            series = mapOf(Sectors.ALL.first().index to Sectors.Series(emptyList()), Sectors.BENCHMARK to Sectors.Series(emptyList())),
            meta = emptyMap(),
            members = emptyMap(),
        )
        val secErr = SectorFeature.build(emptyBook, null, Sectors.ALL.first(), Sec.window("1m", Sectors.Period.M1))
        assertNotNull("empty sector series returns clean error", TermTesting.error(secErr))

        val days = Bhavcopy.tradingDayCandidates(LocalDate.of(2025, 6, 2), LocalDate.of(2026, 11, 13)).take(280)
        val syms = (1..22).map { "STK$it" }
        val px = DoubleArray(syms.size) { 100.0 }
        val panel = Panel.build(days.mapIndexed { i, d ->
            d to syms.mapIndexed { s, sym ->
                val prev = px[s]
                val next = prev * (1.0 + if ((i + s) % 3 == 0) 0.004 else -0.001)
                px[s] = next
                Bhavcopy.Bar(sym, "EQ", prev, maxOf(prev, next), minOf(prev, next), next, prev, 1_000_000L, next * 1_000_000.0, 500, "")
            }
        })
        val mood = Mood.compute(panel, history = 10)
        assertEquals(10, mood.size)
        assertTrue(mood.all { it.score in 0.0..100.0 && !it.score.isNaN() })

        val pulseJson = PulseFeature.run("", object : com.quantonedge.app.ai.term.Fetch by TermTesting.Fake() {
            override suspend fun market(days: Int) = panel
            override suspend fun sectors() = emptyBook
        })
        assertNull("pulse handles empty benchmark series cleanly", TermTesting.error(pulseJson))
    }

    @Test fun marketHealthMatchesAnomaliesForSingleStock() {
        val days = Bhavcopy.tradingDayCandidates(LocalDate.of(2025, 8, 4), LocalDate.of(2026, 11, 13)).take(320)
        val price = mutableMapOf("RISER" to 100.0, "FADER" to 100.0, "STEADY" to 100.0)
        val p = Panel.build(days.mapIndexed { i, d ->
            d to price.keys.map { sym ->
                val prev = price[sym]!!
                val close = when (sym) { "RISER" -> prev * 1.003; "FADER" -> prev * 0.998; else -> prev * (1 + if (i % 2 == 0) 0.0013 else -0.001) }
                val vol = if (sym == "STEADY" && i == days.size - 1) 5_000_000L else 1_000_000L
                price[sym] = close
                Bhavcopy.Bar(sym, "EQ", prev, maxOf(prev, close), minOf(prev, close), close, prev, vol, close * vol, 1000, "")
            }
        })
        val steady = Market.health(p, "STEADY")!!
        assertTrue(steady.flags.toString(), steady.flags.contains("volume spike today"))
        val fader = Market.health(p, "FADER")!!
        assertTrue(fader.flags.toString(), fader.flags.contains("losing streak today"))
    }

    // --------------------------------------------------- lifecycle & safety guards

    @Test fun lifecycleAndCancellationInvariantsHoldInSource() {
        val main = File("src/main/kotlin/com/quantonedge/app")
        val web = File(main, "ai/WebClient.kt").readText()
        assertTrue("WebClient cleans up cookies on coroutine cancellation", web.contains("cont.invokeOnCancellation { finished = true; cleanup() }"))

        val marketPack = File(main, "ai/data/MarketPack.kt").readText()
        assertTrue("MarketPack rethrows CancellationException", marketPack.contains("catch (c: kotlinx.coroutines.CancellationException)"))

        val chatView = File(main, "ai/ChatView.kt").readText()
        assertTrue("ChatView clears static ticker tap callback", chatView.contains("if (Tickers.onTap === onTickerTap) Tickers.onTap = null"))
        assertTrue("ChatView destroys chart views on release", chatView.contains("VizView.destroyIn(list)"))
        assertTrue("ChatView cancels dictation on pause", chatView.contains("dictation?.cancel()"))

        val demo = File(main, "DemoActivity.kt").readText()
        assertTrue("DemoActivity releases DreamSheet in onDestroy", demo.contains("override fun onDestroy()") && demo.contains("sheet?.release()"))

        val session = File(main, "ai/ChatSession.kt").readText()
        assertTrue("ChatSession guards cancelled replies", session.contains("listener.onDone(guard(sb.toString().trim())"))
        assertTrue("ChatSession uses Compact.seed for rolling history", session.contains("Compact.seed("))
        assertTrue("ChatSession shrinks on single-turn overflow", session.contains("compactOnOverflow()"))
    }
}

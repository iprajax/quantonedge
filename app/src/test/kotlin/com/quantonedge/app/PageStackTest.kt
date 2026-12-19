package com.quantonedge.app

import com.quantonedge.app.ai.PageStack
import com.quantonedge.app.ai.PageStack.Item
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PageStackTest {
    private fun stack(vararg titles: String) = PageStack<String>().apply {
        titles.forEach { t -> push(t, "/$t", t).pills = listOf("$t a", "$t b") }
    }

    @Test fun latestPageShowsBackThenItsOwnSuggestions() {
        val one = stack("Quote · INFY")
        assertEquals(listOf(Item.Pill("Quote · INFY a"), Item.Pill("Quote · INFY b")), one.strip())
        val s = stack("Quote · INFY", "DCF valuation · INFY", "Sector heat")
        assertFalse(s.navigating)
        assertEquals(listOf(Item.Back("DCF valuation · INFY"), Item.Pill("Sector heat a"), Item.Pill("Sector heat b"), Item.History(3, null)), s.strip())
    }

    @Test fun backShowsThatPageWithForwardAndLatest() {
        val s = stack("One", "Two", "Three", "Four")
        assertEquals("Three", s.back()!!.title)
        assertTrue(s.navigating)
        assertEquals(listOf(Item.Back("Two"), Item.Forward("Four"), Item.Pill("Three a"), Item.Pill("Three b"), Item.History(4, 3)), s.strip())
        assertEquals("Two", s.back()!!.title)
        assertEquals(listOf(Item.Back("One"), Item.Forward("Three"), Item.Latest, Item.Pill("Two a"), Item.Pill("Two b"), Item.History(4, 2)), s.strip())
        assertEquals("One", s.back()!!.title)
        assertNull(s.back())
        assertEquals("One", s.current!!.title)
        assertEquals(Item.Forward("Two"), s.strip().first())
        assertEquals("Four", s.toLatest()!!.title)
        assertFalse(s.navigating)
        assertNull(s.forward())
    }

    @Test fun askingSomethingNewLeavesNavigation() {
        val s = stack("One", "Two", "Three")
        s.back(); s.back()
        assertTrue(s.navigating)
        s.push("Four", "/four", "Four").pills = listOf("x")
        assertFalse(s.navigating)
        assertEquals(listOf(Item.Back("Three"), Item.Pill("x"), Item.History(4, null)), s.strip())
        assertEquals(listOf("One", "Two", "Three", "Four"), s.pages.map { it.title })
    }

    @Test fun jumpGoesStraightToAPageAndOldPagesDropOff() {
        val s = stack("One", "Two", "Three")
        assertEquals("One", s.jump(s.pages.first().id)!!.title)
        assertNull(s.jump(999))
        assertEquals("One", s.current!!.title)
        val small = PageStack<String>(max = 3)
        (1..5).forEach { small.push("P$it", "/p$it", null) }
        assertEquals(listOf("P3", "P4", "P5"), small.pages.map { it.title })
        assertEquals("P5", small.current!!.title)
        small.clear(); assertTrue(small.strip().isEmpty())
    }

    @Test fun titlesAreCutToFitAPill() {
        assertEquals("DCF valuation · INFY", PageStack.short("DCF valuation · INFY"))
        assertEquals("Compare Infosys vs…", PageStack.short("Compare Infosys vs TCS for a long-term investor"))
        assertTrue(PageStack.short("Supercalifragilisticexpialidocious").length <= 20)
        assertEquals(6, stack("A").apply { current!!.pills = (1..9).map { "p$it" } }.strip().size)
    }
}

class OtherBusinessNamesTest {
    private val known = setOf("TITAN", "INFY", "KOTAKBANK")
    private fun linked(text: String) = com.quantonedge.app.ai.StockOntology.findInText(text, known).map { it.entity.symbol ?: it.entity.id }

    @Test fun aBrokerOrNamesakeGroupIsNotTheListedCompany() {
        val deal = linked("INFY partners with TITAN Group to tap €100 million AI transformation")
        assertTrue("$deal", "TITAN" !in deal && "INFY" in deal)
        assertTrue("TITAN" in linked("TITAN reports strong festive demand"))
        assertTrue("TITAN" in linked("@TITAN Group"))
    }

    @Test fun aSecondWordOrAnEverydayWordIsNotAStock() {
        // real NSE names; the headlines are the kind the news unit found mis-tagged
        val names = com.quantonedge.app.ai.data.News.matcher(mapOf("PRUDMOULI" to "Prudential Sugar Corporation Limited", "KHAITANLTD" to "Khaitan (India) Limited",
            "DOLLAR" to "Dollar Industries Limited", "RADICO" to "Radico Khaitan Limited"))
        fun tags(t: String) = com.quantonedge.app.ai.data.News.tickers(t, names, setOf("PRUDMOULI", "KHAITANLTD", "DOLLAR", "RADICO"))
        assertTrue("${tags("ICICI Prudential Mutual Fund launches a new fund offer")}", "PRUDMOULI" !in tags("ICICI Prudential Mutual Fund launches a new fund offer"))
        assertTrue("${tags("Radico Khaitan posts record volumes")}", tags("Radico Khaitan posts record volumes").let { "KHAITANLTD" !in it && "RADICO" in it })
        assertTrue("${tags("Rupee slips as the dollar strengthens")}", "DOLLAR" !in tags("Rupee slips as the dollar strengthens"))
        assertTrue("${tags("Prudential Sugar to expand crushing capacity")}", "PRUDMOULI" in tags("Prudential Sugar to expand crushing capacity"))
    }

    @Test fun newsTagsFollowTheSameRule() {
        val names = com.quantonedge.app.ai.data.News.matcher(mapOf("TITAN" to "Titan Company Limited", "INFY" to "Infosys Limited", "KOTAKBANK" to "Kotak Mahindra Bank Limited"))
        fun tags(t: String) = com.quantonedge.app.ai.data.News.tickers(t, names, known)
        assertTrue("${tags("Infosys Partners with TITAN Group to Tap AI Transformation")}", "TITAN" !in tags("Infosys Partners with TITAN Group to Tap AI Transformation"))
        assertTrue("INFY" in tags("Infosys Partners with TITAN Group to Tap AI Transformation"))
        assertTrue("TITAN" in tags("TITAN shares rise after festive update"))
        assertTrue("${tags("Kotak Securities initiates coverage on Infosys")}", "KOTAKBANK" !in tags("Kotak Securities initiates coverage on Infosys"))
    }
}

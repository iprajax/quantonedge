package com.quantonedge.app.term

import com.google.gson.JsonParser
import com.quantonedge.app.ai.term.Terminal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SeeAlsoTest {
    @Test fun everyLinkedViewExistsAndIsLinkedOnce() {
        val ids = (Terminal.SAME_SUBJECT + Terminal.SAME_MARKET).flatten()
        ids.forEach { assertTrue("/$it is linked but isn't a command", Terminal.find(it) != null) }
        assertEquals("a command sits in one sibling group only", ids.size, ids.toSet().size)
    }

    @Test fun siblingsAreAddedAfterTheCardsOwnPills() {
        val card = """{"summary":"x","pills":["/a","/b","/c","/d","/e"],"blocks":[]}"""
        val out = JsonParser.parseString(Terminal.withSeeAlso("volcone", "INFY", card)).asJsonObject.getAsJsonArray("pills").map { it.asString }
        assertEquals(listOf("/a", "/b", "/c", "/d", "/e", "/volatility INFY"), out)
        val market = JsonParser.parseString(Terminal.withSeeAlso("fx", "", card)).asJsonObject.getAsJsonArray("pills").map { it.asString }
        assertEquals(listOf("/a", "/b", "/c", "/d", "/dollarpulse", "/fxboard"), market)
    }

    @Test fun aSiblingAlreadyOfferedOrAnErrorIsLeftAlone() {
        val card = """{"summary":"x","pills":["/volatility TCS"]}"""
        assertEquals(card, Terminal.withSeeAlso("volcone", "INFY", card))
        val err = """{"error":"nope"}"""
        assertEquals(err, Terminal.withSeeAlso("volcone", "INFY", err))
    }
}

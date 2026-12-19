package com.quantonedge.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Stock identity + Indian number formatting tests. */
class KiteParserTest {

    @Test fun sameInstrumentIgnoresPrice() {
        val a = Stock.Quote("JHUMRI POWER", "NSE", 205.29)
        assertTrue(a.sameAs(a.copy(ltp = 206.0)))
        assertFalse(a.sameAs(a.copy(name = "JHUMRI GREEN")))
        assertFalse(a.sameAs(Stock.Holding("JHUMRI POWER", 1.0, 1.0, 1.0, 1.0)))
        assertFalse(a.sameAs(null))
    }

    @Test fun indianFormatting() {
        assertEquals("1,23,45,678", Fmt.amount(12345678.0))
        assertEquals("999", Fmt.amount(999.0))
        assertEquals("1,000", Fmt.amount(1000.0))
        assertEquals("+6,54,321", Fmt.signed(654321.4))
        assertEquals("−5,000", Fmt.signed(-5000.0))
        assertEquals("1,450.50", Fmt.price(1450.5))
        assertEquals("-1,23,456", Fmt.amount(-123456.0))
    }

    @Test fun compactMoney() {
        assertEquals("99,999", Fmt.money(99999.0, compact = true))
        assertEquals("5.12 L", Fmt.money(512000.0, compact = true))
        assertEquals("5 L", Fmt.money(500000.0, compact = true))
        assertEquals("2 Cr", Fmt.money(2e7, compact = true))
        assertEquals("1.23 Cr", Fmt.money(12345678.0, compact = true))
        assertEquals("1,23,45,678", Fmt.money(12345678.0, compact = false))
        assertEquals("−1.23 Cr", Fmt.signedMoney(-12345678.0, compact = true))
    }

    @Test fun pctLabels() {
        assertEquals("+10%", Fmt.pct(10.0))
        assertEquals("−2.5%", Fmt.pct(-2.5))
        assertEquals("0%", Fmt.pct(0.0))
        assertEquals("+16.2%", Fmt.pct1(16.16))
        assertEquals("12.5", Fmt.qty(12.5))
        assertEquals("1,250", Fmt.qty(1250.0))
    }
}

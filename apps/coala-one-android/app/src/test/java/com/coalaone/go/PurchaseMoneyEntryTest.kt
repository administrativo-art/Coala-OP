package com.coalaone.go

import com.coalaone.go.ui.parseMoneyEntry
import com.coalaone.go.ui.moneyEntryAfterInput
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PurchaseMoneyEntryTest {
    @Test fun naturalTypingPasteAndClearKeepCanonicalCents() {
        assertEquals(10_000L, parseMoneyEntry("100"))
        assertEquals(100_000L, parseMoneyEntry("1000"))
        assertEquals(100_000L, parseMoneyEntry("1.000"))
        assertEquals(123_456L, parseMoneyEntry("1.234,56"))
        assertEquals(100_000L, parseMoneyEntry("R$ 1.000,00"))
        assertNull(parseMoneyEntry(""))
        val first = moneyEntryAfterInput("100")!!
        assertEquals("R$ 100,00".replace(' ', ' '), first.second.replace(' ', ' '))
        val next = moneyEntryAfterInput(first.second.replace(",00", "0,00"))!!
        assertEquals(100_000L, next.first)
        assertEquals("R$ 1.000,00".replace(' ', ' '), next.second.replace(' ', ' '))
        assertEquals(123_456L, moneyEntryAfterInput("1.234,56")!!.first)
        assertEquals(null to "", moneyEntryAfterInput(""))
    }
}

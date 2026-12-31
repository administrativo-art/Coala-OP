package com.coalaone.go

import com.coalaone.go.push.PushPolicy
import com.coalaone.go.ui.pepperPercentageBasisPoints
import com.coalaone.go.ui.pepperMoneyInput
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PepperReviewPresentationTest {
    @Test fun editsComponentMoneyInBrazilianFormat() {
        val hundred = pepperMoneyInput("100", 3)!!
        assertEquals(10_000L, hundred.first)
        val next = hundred.second.text.replace(",", "0,")
        val thousand = pepperMoneyInput(next, next.indexOf(','))!!
        assertEquals(100_000L, thousand.first)
        assertEquals(thousand.second.text.indexOf(','), thousand.second.selection.start)
        assertEquals(100_000L, pepperMoneyInput("1.000", 5)!!.first)
        assertEquals(123_456L, pepperMoneyInput("1.234,56", 8)!!.first)
        assertEquals(55_075L, pepperMoneyInput("R$ 550,75", 10)!!.first)
        assertEquals("", pepperMoneyInput("", 0)!!.second.text)
        assertNull(pepperMoneyInput("", 0)!!.first)
    }

    @Test fun parsesPercentagesInBasisPoints() {
        assertEquals(3035, pepperPercentageBasisPoints("30,35"))
        assertEquals(7000, pepperPercentageBasisPoints("70"))
        assertNull(pepperPercentageBasisPoints("30,351"))
        assertNull(pepperPercentageBasisPoints("101"))
        assertNull(pepperPercentageBasisPoints("0"))
        assertNull(pepperPercentageBasisPoints(""))
    }

    @Test fun opensOnlyTrustedFinancialNotificationRoutes() {
        val path = PushPolicy.safePath("https://op.coalashakes.com/dashboard/financial/inbox/pepper/message_1")!!
        assertEquals("message_1", PushPolicy.pepperReviewId(path))
        assertTrue(PushPolicy.opensFinanceInApp(PushPolicy.INTER_PAYMENT_PATH))
        assertNull(PushPolicy.safePath("https://op.coalashakes.com/dashboard/financial/inbox/pepper/../message"))
        assertNull(PushPolicy.safePath("https://example.com/dashboard/financial/inbox/pepper/message_1"))
    }
}

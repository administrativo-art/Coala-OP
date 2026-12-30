package com.coalaone.go

import com.coalaone.go.push.PushPolicy
import com.coalaone.go.ui.pepperPercentageBasisPoints
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PepperReviewPresentationTest {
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

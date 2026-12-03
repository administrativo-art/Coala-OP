package com.coalaone.go

import com.coalaone.go.data.Adjustment
import com.coalaone.go.data.PendingDayItem
import com.coalaone.go.domain.TimeRules
import org.junit.Assert.assertEquals
import org.junit.Test

class PendingDaysTest {
    @Test fun labelsNameTheThreeErrorsAndTheReturnedDay() {
        assertEquals(listOf("Batidas ímpares", "Escalado e sem batidas", "Tipo de batida errado", "Devolvido pelo RH"),
            PendingDayItem("2026-11-30", listOf("odd", "missing", "misclassified"), returned = true).labels())
    }

    @Test fun refusedRequestStaysOnlyWhileNoNewerRequestExists() {
        fun request(id: String, date: String, status: String, at: String, scope: String = "official") =
            Adjustment(id, date, "include", status, 1, reason = "motivo", createdAt = at, scope = scope)
        val list = TimeRules.rejectedWithoutNewer(listOf(
            request("a", "2026-11-07", "rejected", "2026-11-08T10:00:00Z"),
            request("b", "2026-11-06", "rejected", "2026-11-07T10:00:00Z"),
            request("c", "2026-11-06", "in_review", "2026-11-09T10:00:00Z"),
            request("d", "2026-11-05", "rejected", "2026-11-06T10:00:00Z", scope = "pilot")))
        assertEquals(listOf("a"), list.map { it.id })
    }
}

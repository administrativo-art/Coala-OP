package com.coalaone.go

import com.coalaone.go.data.PendingDayItem
import org.junit.Assert.assertEquals
import org.junit.Test

class PendingDaysTest {
    @Test fun labelsNameTheThreeErrorsAndTheReturnedDay() {
        assertEquals(listOf("Batidas ímpares", "Escalado e sem batidas", "Tipo de batida errado", "Devolvido pelo RH"),
            PendingDayItem("2026-11-30", listOf("odd", "missing", "misclassified"), returned = true).labels())
    }
}

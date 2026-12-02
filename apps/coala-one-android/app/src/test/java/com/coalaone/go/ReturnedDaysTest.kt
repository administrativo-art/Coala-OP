package com.coalaone.go

import com.coalaone.go.data.DayCorrection
import com.coalaone.go.ui.pendingReturnedDays
import org.junit.Assert.assertEquals
import org.junit.Test

class ReturnedDaysTest {
    private fun item(date: String, status: String) = DayCorrection(id = "id-$date", workDate = date, status = status, version = 1, reason = "r")

    @Test fun onlyRequestedDaysKeepTheNoticeAndTheyComeInOrder() {
        val items = listOf(item("2026-11-30", "requested"), item("2026-11-10", "responded"), item("2026-11-05", "requested"), item("2026-11-20", "resolved"))
        assertEquals(listOf("2026-11-05", "2026-11-30"), pendingReturnedDays(items))
    }

    @Test fun noNoticeWhenEverythingWasAnswered() {
        assertEquals(emptyList<String>(), pendingReturnedDays(listOf(item("2026-11-30", "responded"))))
    }
}

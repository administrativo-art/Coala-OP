package com.coalaone.go

import com.coalaone.go.ui.HomeToday
import com.coalaone.go.ui.punchShortcut
import com.coalaone.go.data.Modules
import com.coalaone.go.data.PaymentItem
import com.coalaone.go.data.Profile
import com.coalaone.go.data.ProfileResponse
import com.coalaone.go.offline.QueueRow
import com.coalaone.go.offline.awaitsUpload
import com.coalaone.go.ui.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeDashboardTest {
    private val all = Modules(localPurchase = true, stockCount = true, repositionReceipt = true, goals = true,
        schedule = true, signage = true, timeRecording = true, requests = true)
    private val answered = HomeToday(loaded = true, pendingDaysAvailable = true, countsAvailable = true, repositionsAvailable = true)

    @Test fun homeWaitsForTheCurrentProfileUntilSuccessOrFailure() {
        val awaiting = HomeProfile(contextKey = "owner")
        val loaded = awaiting.copy(response = ProfileResponse(Profile("Ana"), all))
        val unavailable = awaiting.copy(unavailable = true)
        assertTrue(HomeProfile().isPreparingHome("owner"))
        assertTrue(awaiting.isPreparingHome("owner"))
        assertTrue(loaded.isPreparingHome("other"))
        assertTrue(unavailable.isPreparingHome("other"))
        assertFalse(loaded.isPreparingHome("owner"))
        assertFalse(unavailable.isPreparingHome("owner"))
    }

    @Test fun onlyNotesThatStillNeedUploadAreCounted() {
        val received = QueueRow(owner = "owner", id = "receipt", createdAt = 0, state = "RECEIVED")
        val uploaded = received.copy(id = "uploaded", state = "UPLOADED")
        val pending = received.copy(id = "pending", state = "READY")
        val blocked = received.copy(id = "blocked", state = "BLOCKED")
        val acknowledged = listOf(received, uploaded)

        assertEquals(0, acknowledged.count { it.awaitsUpload() })
        assertEquals(listOf("pending", "blocked"), (acknowledged + pending + blocked).filter { it.awaitsUpload() }.map { it.id })
    }

    private fun state(today: HomeToday, modules: Modules? = all, unavailable: Boolean = false, payroll: Boolean = true,
        payrollLoaded: Boolean = true, payrollFailed: Boolean = false) =
        homeTodoState(modules, unavailable, today, payroll, payrollLoaded, payrollFailed)

    @Test fun upToDateNeedsEveryPermittedSource() {
        assertEquals(HomeTodoState.COMPLETE, state(answered))
        assertEquals(HomeTodoState.CHECKING, state(HomeToday()))
        assertEquals(HomeTodoState.CHECKING, state(answered.copy(repositionsAvailable = null)))
        assertEquals(HomeTodoState.CHECKING, state(answered, payrollLoaded = false))
        assertEquals(HomeTodoState.INCOMPLETE, state(answered.copy(pendingDaysAvailable = false)))
        assertEquals(HomeTodoState.INCOMPLETE, state(answered.copy(countsAvailable = false)))
        assertEquals(HomeTodoState.INCOMPLETE, state(answered, payrollFailed = true))
        assertEquals(HomeTodoState.INCOMPLETE, state(answered, unavailable = true))
    }

    @Test fun modulesThatAreOffAreNotWaitedFor() {
        assertEquals(HomeTodoState.COMPLETE, state(HomeToday(loaded = true), Modules(), payroll = false, payrollLoaded = false))
    }

    @Test fun todosComeOnlyFromPermittedModulesInUrgencyOrder() {
        val today = answered.copy(pendingDays = listOf("2026-12-27"), repositions = 1, openCounts = listOf("Turno da tarde"))
        val payroll = listOf(HomeTodo("payroll", "Contracheque", "Revisar", "payroll"))
        assertEquals(listOf("time/pending", "receive", "count", "purchase", "payroll"),
            homeTodos(all, today, payroll, 2, readOnly = false).map { it.route })
        assertEquals("27/12 · toque para resolver", homeTodos(all, today, payroll, 0, readOnly = false).first().support)
        assertEquals("27/12 · somente consulta", homeTodos(all, today, payroll, 0, readOnly = true).first().support)
        assertEquals(emptyList<HomeTodo>(), homeTodos(Modules(), today, emptyList(), 2, readOnly = false))
    }

    @Test fun paymentsNeedTheFinancialModuleAndTheirOwnAnswer() {
        val today = answered.copy(paymentsToSend = 2, paymentsToSendTotal = 1600.5, paymentsAvailable = true)
        assertEquals(emptyList<HomeTodo>(), homeTodos(all, today, emptyList(), 0, readOnly = false))
        assertEquals("2 pagamentos a enviar", homeTodos(all.copy(payments = true), today, emptyList(), 0, readOnly = false).single().title)
        assertEquals(HomeTodoState.INCOMPLETE, state(today.copy(paymentsAvailable = false), all.copy(payments = true)))
        assertEquals("payments/attention", homeTodos(all.copy(payments = true), today.copy(paymentsToSend = 0, paymentsInAttention = 1),
            emptyList(), 0, readOnly = false).single().route)
    }

    @Test fun paymentsSearchAndOrderByDate() {
        fun item(id: String, due: String?, group: String = "send") = PaymentItem(id, group, "", "pix", 1.0, "Conta $id", due)
        val items = listOf(item("a", null), item("b", "2026-12-30"), item("c", "2026-12-29"), item("d", "2026-12-01", "paid"))
        val december = java.time.YearMonth.of(2026, 12)
        assertEquals(listOf("c", "b", "a"), paymentsShown(items, setOf("ready"), december, "").map { it.id })
        assertEquals(listOf("b"), paymentsShown(items, setOf("ready"), december, " conta B ").map { it.id })
    }

    @Test fun menuGroupsOnlyWhatThePersonMayOpen() {
        assertEquals(listOf("Pessoal", "Operacional", "Financeiro", "Comercial", "Marketing"), menuAreas(all.copy(payments = true), true).map { it.name })
        assertEquals(listOf("payroll"), menuAreas(Modules(), true).flatMap { it.entries }.map { it.route })
        assertEquals(emptyList<MenuArea>(), menuAreas(null, false))
    }

    @Test fun `atalho do ponto nao mostra zero com batida no aparelho nem chama jornada de ontem de hoje`() {
        val loaded = HomeToday(loaded = true, timeWorkDate = "2026-12-29")
        assertEquals("Carregando", punchShortcut(HomeToday(), "2026-12-29"))
        assertEquals("0 batidas hoje", punchShortcut(loaded, "2026-12-29"))
        assertEquals("1 aguardando envio", punchShortcut(loaded.copy(timeOfflinePending = 1), "2026-12-29"))
        assertEquals("0 batidas na jornada", punchShortcut(loaded, "2026-12-30"))
        assertEquals("Indisponível", punchShortcut(loaded.copy(timeMarkingsAvailable = false), "2026-12-29"))
    }
}

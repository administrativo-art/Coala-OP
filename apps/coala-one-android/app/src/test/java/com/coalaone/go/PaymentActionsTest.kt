package com.coalaone.go

import com.coalaone.go.data.PaymentItem
import com.coalaone.go.ui.paymentActionLabel
import com.coalaone.go.ui.paymentBody
import com.coalaone.go.ui.paymentBucket
import com.coalaone.go.ui.paymentFilters
import com.coalaone.go.ui.paymentMatches
import com.coalaone.go.ui.paymentNeedsCheck
import com.coalaone.go.ui.paymentsElsewhere
import com.coalaone.go.ui.paymentsFilteredOut
import com.coalaone.go.ui.paymentsShown
import com.coalaone.go.ui.paymentCompetence
import com.coalaone.go.ui.paymentDueLine
import com.coalaone.go.ui.paymentRelative
import com.coalaone.go.ui.paymentSubject
import com.coalaone.go.ui.paymentTitle
import com.coalaone.go.ui.paymentsOutstanding
import java.time.LocalDate
import java.time.YearMonth
import com.coalaone.go.ui.paymentConfirmation
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PaymentActionsTest {
    private val item = PaymentItem("p", "send", "Pronto para enviar", "barcode", 1250.0, "Boleto de gelo", "2026-12-30", payeeName = "Empresa sintética")

    @Test fun bodyCarriesTheSeenVersionAndIsSentOnce() {
        val body = paymentBody("abc")
        assertEquals("{\"version\":\"abc\"}", Buffer().also { body.writeTo(it) }.readUtf8())
        assertTrue(body.isOneShot())
    }

    @Test fun confirmationSaysWhatEachStepDoes() {
        val authorize = paymentConfirmation("authorize", item)
        assertTrue(authorize.contains("Empresa sintética") && authorize.contains("30/12/2026") && authorize.contains("passo seguinte"))
        assertTrue(paymentConfirmation("submit", item).contains("Pode efetuar ou agendar"))
        assertTrue(paymentConfirmation("authorize_and_submit", item).contains("Pode efetuar ou agendar"))
        assertEquals("Autorizar e enviar", paymentActionLabel("authorize_and_submit"))
    }

    @Test fun listSaysWhatThePaymentIsAndWhere() {
        val rent = item.copy(payeeName = null, supplier = "Imobiliária sintética", category = "Aluguel", units = listOf("Quiosque A"))
        assertEquals("Imobiliária sintética", paymentTitle(rent))
        assertEquals("Aluguel · Quiosque A", paymentSubject(rent))
        assertEquals("Aluguel · 2 unidades", paymentSubject(rent.copy(units = listOf("A", "B"))))
        assertEquals("Boleto de gelo", paymentSubject(item))
    }

    @Test fun datesReadAsPeopleSayThem() {
        val today = LocalDate.of(2026, 12, 29)
        assertEquals("amanhã", paymentRelative("2026-12-30", today))
        assertEquals("há 2 dias", paymentRelative("2026-12-27T00:00:00Z", today))
        assertEquals("Dezembro de 2026", paymentCompetence("2026-12"))
        assertEquals("Vence amanhã · 30/12/2026", paymentDueLine(item, today))
        assertEquals("Venceu há 9 dias, 20/12/2026", paymentDueLine(item.copy(dueDate = "2026-12-20"), today, ", "))
        assertEquals("Pago em 28/12/2026", paymentDueLine(item.copy(paidAt = "2026-12-28T12:00:00Z"), today))
    }

    @Test fun paidPaymentsStayOutOfTheTotal() {
        assertEquals(1250.0, paymentsOutstanding(listOf(item, item.copy(status = "paid", group = "attention"))), 0.001)
    }

    @Test fun everyPaymentFallsInOneFilter() {
        val ids = paymentFilters.map { it.first }.toSet()
        val cases = listOf("send" to "draft", "send" to "ready_to_submit", "bank" to "submitting", "bank" to "awaiting_bank_approval",
            "bank" to "scheduled", "bank" to "processing", "bank" to "awaiting_statement", "paid" to "paid", "attention" to "paid",
            "attention" to "failed", "attention" to "rejected", "attention" to "approval_expired", "closed" to "cancelled")
        cases.forEach { (group, status) -> assertTrue("$group/$status", paymentBucket(item.copy(group = group, status = status)) in ids) }
        assertEquals("attention", paymentBucket(item.copy(group = "attention", status = "paid")))
        assertEquals("rejected", paymentBucket(item.copy(group = "attention", status = "rejected")))
    }

    @Test fun monthNeverHidesWhatHasNoDateOrStillNeedsThePerson() {
        val december = YearMonth.of(2026, 12)
        val later = item.copy(id = "later", dueDate = "2027-01-11")
        val undated = item.copy(id = "undated", dueDate = null)
        assertEquals(listOf("p", "undated"), paymentsShown(listOf(undated, later, item), setOf("ready"), december, "").map { it.id })
        assertEquals(listOf(YearMonth.of(2027, 1) to 1), paymentsElsewhere(listOf(item, later), setOf("ready"), december))
    }

    @Test fun searchReadsAmountAndName() {
        assertTrue(paymentMatches(item, "1.250") && paymentMatches(item, "R$ 1250,00") && paymentMatches(item, "sintetica"))
        assertTrue(!paymentMatches(item, "999"))
    }

    @Test fun onlyBoletoSendingAsksTheBankFirst() {
        assertTrue(paymentNeedsCheck(item, "submit") && paymentNeedsCheck(item, "authorize_and_submit"))
        assertTrue(!paymentNeedsCheck(item, "authorize") && !paymentNeedsCheck(item.copy(rail = "pix"), "submit"))
    }

    @Test fun confirmationNeverShowsTheExpenseSupplierAsThePayee() {
        val text = paymentConfirmation("submit", item.copy(payeeName = null, supplier = "Fornecedor sintético", payeeDocument = "22.222.222/0001-22"))
        assertTrue(text.contains("favorecido sem nome no boleto · 22.222.222/0001-22"))
        assertTrue(text.contains("Na despesa: Fornecedor sintético"))
    }

    @Test fun filtersNeverHideWhatStillNeedsThePerson() {
        val items = listOf(item, item.copy(group = "attention", status = "rejected"), item.copy(group = "attention", status = "failed"))
        assertEquals(listOf("ready" to 1, "rejected" to 1), paymentsFilteredOut(items, setOf("attention")))
        assertEquals(listOf("ready" to 1, "attention" to 1, "rejected" to 1), paymentsFilteredOut(items, setOf("paid")))
    }
}

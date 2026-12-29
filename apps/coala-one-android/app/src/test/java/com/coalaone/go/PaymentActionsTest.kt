package com.coalaone.go

import com.coalaone.go.data.PaymentItem
import com.coalaone.go.ui.paymentActionLabel
import com.coalaone.go.ui.paymentBody
import com.coalaone.go.ui.paymentCompetence
import com.coalaone.go.ui.paymentDueLine
import com.coalaone.go.ui.paymentRelative
import com.coalaone.go.ui.paymentSubject
import com.coalaone.go.ui.paymentTitle
import com.coalaone.go.ui.paymentsOutstanding
import java.time.LocalDate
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
}

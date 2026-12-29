package com.coalaone.go

import com.coalaone.go.data.PaymentItem
import com.coalaone.go.ui.paymentActionLabel
import com.coalaone.go.ui.paymentBody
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
}

package com.coalaone.go

import com.coalaone.go.data.PayrollAmount
import com.coalaone.go.data.PayrollConversationList
import com.coalaone.go.data.PayrollConversationSummary
import com.coalaone.go.data.PayrollMonth
import com.coalaone.go.data.PayrollNotice
import com.coalaone.go.data.PayrollPaymentStatus
import com.coalaone.go.ui.PayrollFooterState
import com.coalaone.go.ui.PayrollMonthCell
import com.coalaone.go.ui.PayrollPaymentTone
import com.coalaone.go.ui.PayrollTotalKind
import com.coalaone.go.ui.PAYROLL_MESSAGE_NOTICE
import com.coalaone.go.ui.payrollCanOpenConversation
import com.coalaone.go.ui.payrollChatTarget
import com.coalaone.go.ui.payrollDate
import com.coalaone.go.ui.payrollDateTime
import com.coalaone.go.ui.payrollNoticeOnFinishing
import com.coalaone.go.ui.payrollFooterState
import com.coalaone.go.ui.payrollMonthCell
import com.coalaone.go.ui.payrollNoticeBarTitle
import com.coalaone.go.ui.payrollNoticeRows
import com.coalaone.go.ui.payrollOtherTotals
import com.coalaone.go.ui.payrollPaymentView
import com.coalaone.go.ui.payrollPrintedTotal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.YearMonth
import java.util.TimeZone

class PayrollPresentationTest {
    private val hash = "a".repeat(64)
    private val none = PayrollConversationList()
    private val open = PayrollConversationList("b".repeat(64),
        listOf(PayrollConversationSummary("b".repeat(64), "open", "hr", revision = 1)))

    @Test fun printedTotalsUseOnlyRecognizedUniqueLabels() {
        val totals = listOf(PayrollAmount("Total de proventos", 300_00), PayrollAmount("Líquido", 250_00),
            PayrollAmount("Total de descontos", 50_00), PayrollAmount("Outro total", 1_00))
        assertEquals(300_00L, payrollPrintedTotal(totals, PayrollTotalKind.Gross))
        assertEquals(50_00L, payrollPrintedTotal(totals, PayrollTotalKind.Deductions))
        assertEquals(250_00L, payrollPrintedTotal(totals, PayrollTotalKind.Net))
        assertEquals(listOf("Outro total"), payrollOtherTotals(totals).map { it.label })
        val ambiguous = listOf(PayrollAmount("Líquido", 1_00), PayrollAmount("Valor líquido", 2_00))
        assertNull(payrollPrintedTotal(ambiguous, PayrollTotalKind.Net))
        assertEquals(2, payrollOtherTotals(ambiguous).size)
        // Sem rótulo de bruto o app não soma nada para preencher o campo.
        assertNull(payrollPrintedTotal(listOf(PayrollAmount("Líquido", 1_00)), PayrollTotalKind.Gross))
    }

    @Test fun refusalDoesNotRequireAPreviousConversationButAnOpenOneBlocksTheDecision() {
        assertEquals(PayrollFooterState.Decide, payrollFooterState("not_started", none))
        assertEquals(PayrollFooterState.ConversationOpen, payrollFooterState("not_started", open))
        assertEquals(PayrollFooterState.ContinueSignature, payrollFooterState("sent", none))
        listOf("preparing", "creating", "uncertain", "storage_uncertain", "unexpected").forEach {
            assertEquals(PayrollFooterState.InProgress, payrollFooterState(it, none))
        }
        assertEquals(PayrollFooterState.Signed, payrollFooterState("signed", none))
        assertEquals(PayrollFooterState.Refused, payrollFooterState("refused", none))
        assertEquals(PayrollFooterState.Loading, payrollFooterState(null, none))
        assertEquals(PayrollFooterState.Loading, payrollFooterState("not_started", null))
    }

    @Test fun finalSignatureKeepsConversationReadOnly() {
        val history = PayrollConversationList(items = listOf(
            PayrollConversationSummary("old", "closed", openedAt = "2026-11-01T10:00:00Z", revision = 2),
            PayrollConversationSummary("new", "closed", openedAt = "2026-11-03T10:00:00Z", revision = 2)))
        assertTrue(payrollCanOpenConversation("not_started", history))
        assertFalse(payrollCanOpenConversation("signed", history))
        assertFalse(payrollCanOpenConversation("refused", history))
        assertFalse(payrollCanOpenConversation("not_started", open))
        assertNull(payrollChatTarget(null, history, canOpen = true))
        assertEquals("new", payrollChatTarget(null, history, canOpen = false))
        assertEquals(open.activeConversationId, payrollChatTarget(null, open, canOpen = false))
        assertEquals("old", payrollChatTarget("old", open, canOpen = false))
    }

    @Test fun pastMonthsStayReachableAndOnlyTheFutureIsDisabled() {
        val today = YearMonth.of(2026, 6)
        assertEquals(PayrollMonthCell.Consult, payrollMonthCell("2026-05", null, today))
        assertEquals(PayrollMonthCell.Consult, payrollMonthCell("2026-06", null, today))
        assertEquals(PayrollMonthCell.Future, payrollMonthCell("2026-07", null, today))
        assertEquals(PayrollMonthCell.Released, payrollMonthCell("2026-05", PayrollMonth("2026-05", "available", hash), today))
        assertEquals(PayrollMonthCell.Signed, payrollMonthCell("2026-05", PayrollMonth("2026-05", "available", hash, "signed"), today))
        assertEquals(PayrollMonthCell.Refused, payrollMonthCell("2026-05", PayrollMonth("2026-05", "available", hash, "refused"), today))
    }

    @Test fun noticesKeepHrRepliesApartAndDoNotAskToSignDuringAConversation() {
        val rows = payrollNoticeRows(listOf(
            PayrollNotice("2026-05", hash, "not_started", "awaiting_employee"),
            PayrollNotice("2026-04", hash, "not_started", "none"),
            PayrollNotice("2025-12", hash, "sent", "none"),
            PayrollNotice("2026-03", hash, "signed", "awaiting_employee")), 2026)
        assertEquals(5, rows.size)
        assertTrue(rows[0].opensChat)
        assertEquals("Finalize a conversa para decidir", rows[1].support)
        assertEquals("Contracheque de abril disponível", rows[2].title)
        assertEquals("Revisar e assinar", rows[2].support)
        assertEquals("Contracheque de dezembro de 2025 disponível", rows[3].title)
        assertEquals("Continuar assinatura", rows[3].support)
        assertTrue(rows[4].opensChat)
        assertEquals("1 aviso", payrollNoticeBarTitle(1, false))
        assertEquals("5+ avisos", payrollNoticeBarTitle(5, true))
        assertEquals("Avisos de outros meses", payrollNoticeBarTitle(0, true))
    }

    @Test fun payrollInstantsUseBelemWithTheFullYearOnAnyDevice() {
        val original = TimeZone.getDefault()
        try {
            listOf("UTC", "Pacific/Kiritimati", "America/Los_Angeles").forEach { zone ->
                TimeZone.setDefault(TimeZone.getTimeZone(zone))
                // Já é dia 10 em UTC e ainda é dia 9 em Belém.
                assertEquals("09/12/2026, 23:30", payrollDateTime("2026-12-10T02:30:00Z"))
                assertEquals("31/12/2026, 23:00", payrollDateTime("2027-01-01T02:00:00.123Z"))
                assertEquals("09/12/2026, 20:00", payrollDateTime("2026-12-09T20:00:00-03:00"))
                // Data civil não muda de dia.
                assertEquals("11/12/2026", payrollDateTime("2026-12-11"))
            }
        } finally { TimeZone.setDefault(original) }
    }

    @Test fun payrollDayFollowsBelemForInstantsAndKeepsCivilDates() {
        val original = TimeZone.getDefault()
        try {
            listOf("UTC", "Pacific/Kiritimati", "America/Los_Angeles").forEach { zone ->
                TimeZone.setDefault(TimeZone.getTimeZone(zone))
                assertEquals("09/12/2026", payrollDate("2026-12-10T02:59:59Z"))
                assertEquals("10/12/2026", payrollDate("2026-12-10T03:00:00Z"))
                assertEquals("31/12/2026", payrollDate("2027-01-01T02:00:00Z"))
                // Deslocamento diferente do de Belém também é convertido.
                assertEquals("31/12/2026", payrollDate("2027-01-01T01:00:00+01:00"))
                assertEquals("01/01/2027", payrollDate("2027-01-01"))
            }
        } finally { TimeZone.setDefault(original) }
    }

    @Test fun payrollDatesThatCannotBeTrustedStayEmpty() {
        listOf(null, "", "abc", "2026-13-40", "2026-02-30", "2026-12-09T12:00:00", "2026-12-09 qualquer").forEach {
            assertNull(it, payrollDateTime(it))
            assertNull(it, payrollDate(it))
        }
    }

    @Test fun finishingTheConversationDropsOnlyTheSentMessageNotice() {
        assertNull(payrollNoticeOnFinishing(PAYROLL_MESSAGE_NOTICE))
        assertEquals("Conversa encerrada com seu resultado.", payrollNoticeOnFinishing("Conversa encerrada com seu resultado."))
        assertNull(payrollNoticeOnFinishing(null))
    }

    @Test fun failedPaymentIsNeverShownAsProcessing() {
        assertEquals("✓ Pago", payrollPaymentView(PayrollPaymentStatus("paid", proofAvailable = true)).title)
        assertEquals("Em processamento", payrollPaymentView(PayrollPaymentStatus("scheduled")).title)
        listOf("rejected", "approval_expired", "failed", "cancelled").forEach {
            assertEquals(PayrollPaymentTone.Problem, payrollPaymentView(PayrollPaymentStatus(it)).tone)
        }
    }
}

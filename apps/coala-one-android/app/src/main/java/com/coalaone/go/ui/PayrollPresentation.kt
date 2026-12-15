package com.coalaone.go.ui

import com.coalaone.go.data.PayrollAmount
import com.coalaone.go.data.PayrollConversationList
import com.coalaone.go.data.PayrollConversationSummary
import com.coalaone.go.data.PayrollDecision
import com.coalaone.go.data.PayrollMessage
import com.coalaone.go.data.PayrollSignature
import com.coalaone.go.data.PayrollMonth
import com.coalaone.go.data.PayrollNotice
import com.coalaone.go.data.PayrollPaymentStatus
import java.text.Normalizer
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Regras de apresentação do contracheque, sem Compose: o que cada estado do servidor mostra e permite. */

private val payrollZone = ZoneId.of("America/Belem")
private val payrollDateFormat = DateTimeFormatter.ofPattern("dd/MM/yyyy", Locale.ROOT)
private val payrollDateTimeFormat = DateTimeFormatter.ofPattern("dd/MM/yyyy, HH:mm", Locale.ROOT)
private val civilDatePattern = Regex("^\\d{4}-\\d{2}-\\d{2}$")

/**
 * Instante no horário de Belém, o mesmo da web da folha, qualquer que seja o fuso do aparelho.
 * Data civil não é convertida. Valor ausente, inválido ou sem fuso fica nulo.
 * `OffsetDateTime` porque `Instant.parse` de Android antigo não aceita deslocamento como `-03:00`.
 */
internal fun payrollDateTime(value: String?): String? = value?.let {
    runCatching {
        if (civilDatePattern.matches(it)) LocalDate.parse(it).format(payrollDateFormat)
        else OffsetDateTime.parse(it).atZoneSameInstant(payrollZone).format(payrollDateTimeFormat)
    }.getOrNull()
}

/** Só o dia, pela mesma regra: instante vira o dia civil de Belém e data civil continua a mesma. */
internal fun payrollDate(value: String?): String? = payrollDateTime(value)?.substringBefore(',')

/** O aviso de mensagem enviada não acompanha a pessoa até a tela de finalizar; outros avisos ficam. */
internal const val PAYROLL_MESSAGE_NOTICE = "Mensagem registrada na conversa."
internal fun payrollNoticeOnFinishing(notice: String?): String? = notice.takeIf { it != PAYROLL_MESSAGE_NOTICE }

private val monthNames = listOf("janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro")
private val competencePattern = Regex("^20\\d{2}-(0[1-9]|1[0-2])$")

internal fun payrollMonthName(competence: String): String =
    if (competencePattern.matches(competence)) monthNames[competence.substring(5, 7).toInt() - 1] else "um mês"

/** "novembro" no ano corrente; "dezembro de 2025" fora dele. */
internal fun payrollPeriodName(competence: String, currentYear: Int): String {
    val name = payrollMonthName(competence)
    return if (!competencePattern.matches(competence) || competence.take(4) == currentYear.toString()) name
    else "$name de ${competence.take(4)}"
}

internal enum class PayrollTotalKind { Gross, Deductions, Net }

/** Mesma regra de rótulos do servidor e da web: rótulo não reconhecido não vira bruto, desconto nem líquido. */
internal fun payrollTotalKind(label: String): PayrollTotalKind? {
    val value = Normalizer.normalize(label, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
        .lowercase(Locale.ROOT).replace(Regex("\\s+"), " ").trim()
    return when {
        Regex("^(total de )?(proventos|vencimentos|rendimentos|bruto)$").matches(value) -> PayrollTotalKind.Gross
        Regex("^(total de )?(descontos|deducoes)$").matches(value) -> PayrollTotalKind.Deductions
        Regex("^(total )?(liquido|a receber|valor liquido)$").matches(value) -> PayrollTotalKind.Net
        else -> null
    }
}

/** Só o valor impresso: ausente, ilegível ou repetido fica nulo. O app nunca soma linhas. */
internal fun payrollPrintedTotal(totals: List<PayrollAmount>, kind: PayrollTotalKind): Long? =
    totals.filter { payrollTotalKind(it.label) == kind }.singleOrNull()?.amountCents

/** Totais sem lugar próprio na tela continuam visíveis com o rótulo do documento. */
internal fun payrollOtherTotals(totals: List<PayrollAmount>): List<PayrollAmount> = totals.filter { total ->
    val kind = payrollTotalKind(total.label)
    kind == null || totals.count { payrollTotalKind(it.label) == kind } > 1
}

internal enum class PayrollMonthCell { Signed, Refused, Released, Consult, Future }

/** Mês passado sem contracheque continua tocável, porque o pagamento pode existir antes da liberação. */
internal fun payrollMonthCell(competence: String, item: PayrollMonth?, today: YearMonth): PayrollMonthCell = when {
    item?.signatureStatus == "signed" -> PayrollMonthCell.Signed
    item?.signatureStatus == "refused" -> PayrollMonthCell.Refused
    item != null -> PayrollMonthCell.Released
    YearMonth.parse(competence).isAfter(today) -> PayrollMonthCell.Future
    else -> PayrollMonthCell.Consult
}

internal data class PayrollNoticeRow(val competence: String, val title: String, val support: String, val opensChat: Boolean)

/** Uma linha por resposta do RH e uma por contracheque sem decisão final; uma não substitui a outra. */
internal fun payrollNoticeRows(items: List<PayrollNotice>, currentYear: Int): List<PayrollNoticeRow> = items.flatMap { item ->
    val period = payrollPeriodName(item.competence, currentYear)
    listOfNotNull(
        PayrollNoticeRow(item.competence, "O RH respondeu sua dúvida", "Ver a conversa de $period", true)
            .takeIf { item.conversationStatus == "awaiting_employee" },
        PayrollNoticeRow(item.competence, "Contracheque de $period disponível", when {
            item.conversationStatus in setOf("open", "awaiting_hr", "awaiting_employee") -> "Finalize a conversa para decidir"
            item.signatureStatus == "not_started" -> "Revisar e assinar"
            item.signatureStatus == "sent" -> "Continuar assinatura"
            else -> "Assinatura em acompanhamento"
        }, false).takeIf { payrollNoticePending(item.signatureStatus) },
    )
}

internal fun payrollNoticeBarTitle(count: Int, hasMore: Boolean): String = when {
    count == 0 -> "Avisos de outros meses"
    hasMore -> "$count+ avisos"
    count == 1 -> "1 aviso"
    else -> "$count avisos"
}

internal enum class PayrollFooterState { Loading, Decide, ConversationOpen, RectificationPending, ContinueSignature, InProgress, Signed, Refused }

/**
 * Ações do rodapé do mês. A recusa não exige conversa anterior: o servidor só a bloqueia enquanto
 * houver conversa aberta. Sem a situação e as conversas carregadas, nenhuma decisão é oferecida.
 */
internal fun payrollFooterState(signatureStatus: String?, conversations: PayrollConversationList?,
    rectificationPending: Boolean = false): PayrollFooterState = when {
    signatureStatus == null || conversations == null -> PayrollFooterState.Loading
    signatureStatus == "signed" -> PayrollFooterState.Signed
    signatureStatus == "refused" -> PayrollFooterState.Refused
    signatureStatus == "sent" -> PayrollFooterState.ContinueSignature
    signatureStatus != "not_started" -> PayrollFooterState.InProgress
    conversations.activeConversationId != null -> PayrollFooterState.ConversationOpen
    // Rubrica reconhecida como errada: nem assinar nem recusar até chegar o recibo corrigido (o servidor também bloqueia).
    rectificationPending -> PayrollFooterState.RectificationPending
    else -> PayrollFooterState.Decide
}

internal fun payrollSignatureSeal(signatureStatus: String): String = when (signatureStatus) {
    "not_started", "sent" -> "Aguardando sua assinatura"
    "signed" -> "✓ Assinado"
    "refused" -> "Você escolheu não assinar"
    else -> readableStatus(signatureStatus)
}

/** Nova conversa só antes de qualquer decisão de assinatura e sem outra aberta. */
internal fun payrollCanOpenConversation(signatureStatus: String?, conversations: PayrollConversationList?): Boolean =
    signatureStatus == "not_started" && conversations != null && conversations.activeConversationId == null

/** Conversa exibida: a escolhida, senão a aberta; sem poder abrir outra, a mais recente para consulta. */
internal fun payrollChatTarget(selected: String?, conversations: PayrollConversationList?, canOpen: Boolean): String? =
    selected ?: conversations?.activeConversationId
        ?: if (canOpen) null else conversations?.items?.maxByOrNull { it.openedAt.orEmpty() }?.id

internal fun payrollConversationResultLabel(result: String?): String? = when (result) {
    "resolved" -> "Resolvida"
    "unresolved" -> "Não resolvida"
    else -> null
}

internal enum class PayrollPaymentTone { Paid, Waiting, Problem }
internal data class PayrollPaymentView(val title: String, val support: String?, val tone: PayrollPaymentTone)

/** Falha ou cancelamento nunca aparece como "Em processamento". */
internal fun payrollPaymentView(payment: PayrollPaymentStatus): PayrollPaymentView = when (payment.status) {
    "paid" -> PayrollPaymentView("✓ Pago",
        if (payment.proofAvailable) null else "O comprovante ainda não está disponível.", PayrollPaymentTone.Paid)
    "rejected", "approval_expired", "failed", "cancelled" ->
        PayrollPaymentView("Pagamento não concluído", "Procure o RH sobre este pagamento.", PayrollPaymentTone.Problem)
    "not_available" -> PayrollPaymentView("Andamento indisponível", null, PayrollPaymentTone.Waiting)
    else -> PayrollPaymentView("Em processamento", "O comprovante aparece aqui após o pagamento.", PayrollPaymentTone.Waiting)
}

/** Resumo do RH que ainda espera a resposta: só o apontado pela conversa e ainda pendente, numa conversa aberta. */
internal fun payrollPendingSummary(conversation: PayrollConversationSummary, messages: List<PayrollMessage>): PayrollMessage? =
    messages.firstOrNull { it.kind == "summary" && it.state == "pending" && it.id == conversation.pendingSummaryId }
        ?.takeIf { conversation.status == "open" }

internal fun payrollRubricStatusLabel(status: String): String = when (status) {
    "clarified" -> "Esclarecida"
    "rectify" -> "Será corrigida"
    else -> "Em análise"
}

internal fun payrollSummaryStateLabel(state: String?): String? = when (state) {
    "confirmed" -> "Você confirmou este resumo"
    "review_requested" -> "Você pediu revisão"
    "superseded" -> "Substituído por uma versão mais nova"
    else -> null
}

/** Prazo de 12 horas corridas, contadas da resposta do RH; encerramento explica quem ou o que encerrou. */
internal fun payrollConversationHint(conversation: PayrollConversationSummary): String = when {
    conversation.status != "open" -> listOfNotNull("Conversa encerrada", payrollConversationResultLabel(conversation.result),
        when (conversation.closeKind) {
            "summary_confirmed" -> "ao confirmar o resumo"
            "inactivity" -> "sem resposta em 12 horas"
            else -> null
        }).joinToString(" · ")
    conversation.waitingFor == "hr" -> "O prazo de 12 horas está pausado enquanto o RH responde."
    else -> "Aguardando sua resposta.${payrollDateTime(conversation.deadlineAt)?.let { " Prazo: $it." } ?: " Confira o prazo com o RH."}"
}

/** Rubricas com código ainda fora da conversa, para incluir depois de aberta. */
internal fun payrollRubricsAvailable(lines: List<com.coalaone.go.data.PayrollLine>, raised: List<String>): List<com.coalaone.go.data.PayrollLine> =
    lines.filter { !it.code.isNullOrBlank() && it.code !in raised }

/** Texto fixo da trava: o mesmo no rodapé e no cartão do mês. */
internal const val PAYROLL_RECTIFICATION_LOCK_TEXT =
    "Assinar e recusar ficam bloqueados até chegar o recibo corrigido ou o RH decidir manter o recibo como está."

/** Quais rubricas travam a decisão, com a data em que o RH pediu a correção (dia e mês no fuso de São Paulo). */
internal fun payrollRectificationText(signature: PayrollSignature?): String {
    val rubrics = signature?.rectification?.rubrics.orEmpty()
    val zone = ZoneId.of("America/Sao_Paulo")
    val detail = rubrics.mapNotNull { rubric ->
        val day = runCatching { OffsetDateTime.parse(rubric.since).atZoneSameInstant(zone).format(DateTimeFormatter.ofPattern("dd/MM")) }.getOrNull()
        rubric.name.takeIf { it.isNotBlank() }?.let { name -> if (day != null) "$name, desde $day" else name }
    }
    return "O RH reconheceu uma correção neste recibo${if (detail.isNotEmpty()) " (${detail.joinToString("; ")})" else ""}. $PAYROLL_RECTIFICATION_LOCK_TEXT"
}

/** Decisão do RH de manter a rubrica como foi paga, com o motivo que ele escreveu. */
internal fun payrollDecisionText(decision: PayrollDecision): String =
    "${decision.name}: o RH conferiu e decidiu manter o recibo como foi pago." + decision.reason.trim().takeIf { it.isNotEmpty() }?.let { " Motivo: $it" }.orEmpty()

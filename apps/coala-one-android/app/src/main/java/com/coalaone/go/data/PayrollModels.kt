package com.coalaone.go.data

import kotlinx.serialization.Serializable

@Serializable data class PayrollMonth(val competence: String, val status: String, val previewHash: String,
    val signatureStatus: String = "not_started", val conversationStatus: String = "none")
@Serializable data class PayrollMonths(val items: List<PayrollMonth> = emptyList(), val nextCursor: String? = null)
@Serializable data class PayrollNotice(val competence: String, val previewHash: String,
    val signatureStatus: String, val conversationStatus: String)
@Serializable data class PayrollNotices(val items: List<PayrollNotice> = emptyList(),
    val hasMore: Boolean = false, val nextCursor: String? = null)
@Serializable data class PayrollLine(val code: String? = null, val description: String, val side: String,
    val reference: String? = null, val amountCents: Long? = null, val publicExplanation: String? = null)
@Serializable data class PayrollAmount(val label: String, val amountCents: Long? = null)
@Serializable data class PayrollPrinted(val lines: List<PayrollLine> = emptyList(), val bases: List<PayrollAmount> = emptyList(),
    val totals: List<PayrollAmount> = emptyList())
@Serializable data class PayrollPunch(val time: String, val at: String? = null, val nsr: Long? = null, val mark: String)
@Serializable data class PayrollDay(val date: String, val shift: String? = null, val punches: List<PayrollPunch> = emptyList(),
    val pairedMinutes: Int? = null, val absences: List<String> = emptyList())
@Serializable data class PayrollEmployer(val legalName: String? = null, val cnpj: String? = null)
@Serializable data class PayrollPoint(val days: List<PayrollDay> = emptyList(), val employer: PayrollEmployer? = null,
    val truncated: Boolean = false)
@Serializable data class PayrollDetail(val status: String, val previewHash: String? = null, val competence: String? = null,
    val employerCnpj: String? = null, val receiptVersionId: String? = null, val printed: PayrollPrinted? = null, val point: PayrollPoint? = null,
    val conversationStatus: String = "none", val signatureStatus: String = "not_started")
@Serializable data class PayrollSignature(val status: String, val previewHash: String? = null,
    val providerState: String? = null, val signedAvailable: Boolean = false, val link: String? = null,
    /** O RH reconheceu rubrica a corrigir: assinar e recusar ficam travados até o recibo corrigido ou a decisão do RH de manter como está. */
    val rectificationPending: Boolean = false,
    /** Quais rubricas travam a decisão e desde quando (só código, nome e data). */
    val rectification: PayrollRectification? = null,
    /** Rubricas que o RH conferiu e decidiu manter como estão, com o motivo que escreveu. */
    val decisions: List<PayrollDecision> = emptyList())
@Serializable data class PayrollRectificationRubric(val code: String, val name: String, val since: String)
@Serializable data class PayrollRectification(val rubrics: List<PayrollRectificationRubric> = emptyList())
@Serializable data class PayrollDecision(val code: String, val name: String, val reason: String = "", val at: String = "")
@Serializable data class PayrollSignatureAction(val action: String, val competence: String, val expectedPreviewHash: String,
    val operationId: String, val reason: String? = null)
@Serializable data class PayrollSignatureResult(val status: String, val link: String? = null, val replayed: Boolean = false)
@Serializable data class PayrollRubric(val key: String, val code: String, val name: String, val side: String = "earning",
    val amountCents: Long? = null)
@Serializable data class PayrollConversationSummary(val id: String, val status: String, val waitingFor: String? = null,
    val deadlineAt: String? = null, val result: String? = null, val openedAt: String? = null,
    val closedAt: String? = null, val revision: Int, val closeKind: String? = null, val rubricCount: Int = 0,
    val rubrics: List<PayrollRubric> = emptyList(), val pendingSummaryId: String? = null)
@Serializable data class PayrollConversationList(val activeConversationId: String? = null,
    val items: List<PayrollConversationSummary> = emptyList(), val nextCursor: String? = null)
@Serializable data class PayrollSummaryItem(val key: String, val code: String, val name: String, val status: String,
    val conclusion: String? = null)
@Serializable data class PayrollSummary(val items: List<PayrollSummaryItem> = emptyList())
@Serializable data class PayrollMessage(val id: String, val sequence: Int, val authorRole: String,
    val authorName: String? = null, val text: String, val at: String, val kind: String = "text",
    val authorPhotoUrl: String? = null, val state: String? = null, val summary: PayrollSummary? = null)
@Serializable data class PayrollMessagePage(val items: List<PayrollMessage> = emptyList(), val nextCursor: String? = null)
@Serializable data class PayrollConversationDetail(val conversation: PayrollConversationSummary,
    val messages: PayrollMessagePage)
@Serializable data class PayrollConversationAction(val action: String, val competence: String,
    val operationId: String, val expectedPreviewHash: String? = null, val conversationId: String? = null,
    val expectedRevision: Int? = null, val message: String? = null, val result: String? = null, val reason: String? = null)
@Serializable data class PayrollConversationResult(val conversationId: String, val revision: Int, val replayed: Boolean = false)
@Serializable data class PayrollPaymentItem(val cycleId: String, val receiptStatus: String,
    val paymentAvailable: Boolean, val previousPaymentAvailable: Boolean)
@Serializable data class PayrollPaymentList(val items: List<PayrollPaymentItem> = emptyList(), val nextCursor: String? = null)
@Serializable data class PayrollPaymentStatus(val status: String, val amount: Double? = null,
    val scheduledFor: String? = null, val paidAt: String? = null, val proofAvailable: Boolean = false)

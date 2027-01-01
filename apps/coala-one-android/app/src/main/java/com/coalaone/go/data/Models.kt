package com.coalaone.go.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi

@Serializable data class UnitRef(
    val id: String,
    val name: String,
    val groupId: String? = null,
    val groupName: String? = null,
    val organizationId: String? = null,
    val organizationName: String? = null,
)
@Serializable data class Profile(val name: String, val email: String? = null, val role: String? = null, val avatarUrl: String? = null)
@Serializable data class Modules(val localPurchase: Boolean = false, val stockCount: Boolean = false, val repositionReceipt: Boolean = false, val goals: Boolean = false, val schedule: Boolean = false, val signage: Boolean = false, val timeRecording: Boolean = false, val requests: Boolean = false, val payments: Boolean = false, val pepperReviews: Boolean = false)
/** A payment as the app may see it; the server never sends the barcode line or bank identifiers. */
@Serializable data class PaymentItem(val id: String, val group: String, val statusLabel: String, val rail: String, val amount: Double, val description: String = "",
    val dueDate: String? = null, val scheduledFor: String? = null, val payeeName: String? = null, val payeeDocument: String? = null,
    val payerName: String? = null, val payerDocument: String? = null, val createdAt: String = "", val paidAt: String? = null, val errorMessage: String? = null,
    val status: String = "", val origin: String? = null, val attentionReason: String? = null, val payeeNote: String? = null,
    val units: List<String> = emptyList(), val category: String? = null, val competence: String? = null, val supplier: String? = null,
    val statementMatched: Boolean = false, val supplierCnpjMismatch: Boolean = false, val registeredPayeeName: String? = null)
@Serializable data class PepperCenter(val id: String, val name: String)
@Serializable data class PepperReview(val id: String, val version: Int, val description: String, val competence: String, val centers: List<PepperCenter>, val amount: PepperAmountReview? = null)
@Serializable data class PepperAmountReview(val billedCents: Long, val dueDate: String, val fixedLabel: String, val variableLabel: String, val current: PepperForecastAmounts, val future: List<PepperForecastAmounts> = emptyList(), val documentAvailable: Boolean = false, val expectedIdentityKind: String? = null, val expectedIdentityText: String? = null, val registeredAdjustment: PepperRegisteredAdjustment? = null, val documentComponents: List<PepperDocumentComponent> = emptyList())
@Serializable data class PepperDocumentComponent(val label: String, val cents: Long)
@Serializable data class PepperRegisteredAdjustment(val reference: String, val competence: String, val fixedCents: Long)
@Serializable data class PepperForecastAmounts(val competence: String, val fixedCents: Long, val variableCents: Long)
@Serializable data class PepperReviews(val reviews: List<PepperReview> = emptyList())
@Serializable data class PepperAllocation(val resultCenterId: String, val percentageBasisPoints: Int)
@Serializable data class PepperReviewAnswer(val version: Int, val apportionments: List<PepperAllocation>)
@Serializable data class PepperReviewReply(val id: String, val answer: PepperReviewAnswer)
@Serializable data class PepperAmountReply(val id: String, val answer: PepperAmountAnswer)
@Serializable data class PepperAmountAnswer(val version: Int, val fixedCents: Long, val variableCents: Long, val futureFrom: String? = null, val futureEvidence: String? = null, val identityEvidence: String? = null, val futureEvidenceReference: String? = null, val documentComponentsConfirmed: Boolean? = null)
@Serializable data class PepperReviewResult(val status: String, val paymentRequestId: String? = null)
@Serializable data class PaymentList(val payments: List<PaymentItem> = emptyList(), val truncated: Boolean = false)
/** What the server allows on this payment right now: "authorize", "authorize_and_submit" or "submit". */
@Serializable data class PaymentDetailResponse(val payment: PaymentItem, val actions: List<String> = emptyList(),
    val version: String = "", val hasDocument: Boolean = false, val requestedOn: String? = null, val expense: LinkedPaymentExpense? = null,
    val canAuthorizeAndSubmitBoleto: Boolean = false, val documentUnavailableReason: String? = null)
@Serializable data class LinkedPaymentExpense(val reference: String, val category: String? = null, val unitName: String? = null,
    val referenceCenter: String? = null, val totalValue: Double? = null, val installment: PaymentExpenseInstallment? = null,
    val allocations: List<PaymentExpenseAllocation> = emptyList())
@Serializable data class PaymentExpenseInstallment(val number: Int, val count: Int)
@Serializable data class PaymentExpenseAllocation(val name: String, val percentage: Double, val amount: Double? = null)
/** What Inter says about the boleto line: "clear", "found" or "unavailable". */
@Serializable data class PaymentBankCheck(val result: String, val checkedAt: String? = null, val message: String? = null,
    val status: String? = null, val date: String? = null, val amount: Double? = null)
@Serializable data class ProfileResponse(val profile: Profile, val modules: Modules)
@Serializable data class AvatarResponse(val avatarUrl: String)
@Serializable data class DeveloperViewAsUser(val id: String, val username: String, val email: String, val avatarUrl: String? = null, val jobRoleName: String? = null, val profileId: String = "")
@Serializable data class DeveloperViewAsDirectory(val enabled: Boolean, val targetUserId: String? = null, val targetUser: DeveloperViewAsUser? = null, val users: List<DeveloperViewAsUser> = emptyList())
@Serializable data class DeveloperViewAsSelection(val targetUserId: String)
@Serializable data class DeveloperViewAsSelectionResponse(val targetUser: DeveloperViewAsUser)
@Serializable data class DeveloperViewAsStopped(val stopped: Boolean)
@Serializable data class Release(val versionCode: Int, val versionName: String, val minVersionCode: Int, val packagePath: String?)
@Serializable data class AttestationRequest(val integrityToken: String, val nonce: String, val packageName: String = "coalaone.go")
@Serializable data class AttestationToken(val token: String, val expiresAt: Long)
@Serializable data class AttestationResponse(val attestation: AttestationToken? = null)
@Serializable data class ResetRequest(val email: String)
@Serializable data class PushDeviceRegistration(val installationId: String, val token: String, val packageName: String, val permissionGranted: Boolean = true, val appVersion: String? = null)
@Serializable data class PushDeviceRemoval(val installationId: String)
@Serializable data class PushDeviceRegistered(val registered: Boolean)
@Serializable data class PushDeviceRemoved(val removed: Boolean)

@Serializable data class ExitReason(val value: String, val label: String)
@Serializable data class OpenSession(val id: String, val kioskId: String, val kioskName: String, val startedAt: String, val itemCount: Int)
@Serializable data class CountContext(val units: List<UnitRef>, val openSessions: List<OpenSession>, val exitReasons: List<ExitReason>)
@Serializable data class CountItem(val lotId: String, val productName: String, val lotNumber: String, val expiryDate: String? = null, val systemQuantity: Double, val displayUnit: String, val exitQuantity: Double = 0.0, val exitReason: String = "SAIDA_CONSUMO", val exitNotes: String = "", val entryQuantity: Double = 0.0, val entryNotes: String = "", val imageUrl: String? = null, val countingInstruction: String? = null)
@Serializable data class CountSession(val id: String, val kioskId: String, val kioskName: String, val status: String, val startedAt: String, val updatedAt: String? = null, val items: List<CountItem>, val quantityContractVersion: Int? = null, val editable: Boolean = quantityContractVersion == 2, val reviewMessage: String? = null)
@OptIn(ExperimentalSerializationApi::class)
@Serializable data class StartCountRequest(val kioskId: String, @EncodeDefault(EncodeDefault.Mode.NEVER) val restartSessionId: String? = null)
@Serializable data class StartedCount(val session: CountSession, val resumed: Boolean)
@Serializable data class SessionRequest(val sessionId: String)
@Serializable data class CountEntry(val lotId: String, val exitQuantity: Double, val exitReason: String, val exitNotes: String, val entryQuantity: Double, val entryNotes: String)
@Serializable data class SaveCountRequest(val sessionId: String, val entries: List<CountEntry>, val complete: Boolean)
@Serializable data class SavedCount(val status: String, val alreadyCompleted: Boolean, val adjustedLots: Int)
@Serializable data class CancelledCount(val cancelled: Boolean, val alreadyCancelled: Boolean)
@Serializable data class CountDraft(val exit: String = "", val reason: String = "SAIDA_CONSUMO", val exitNotes: String = "", val entry: String = "", val entryNotes: String = "")
@Serializable data class StoredCountDraft(val savedAt: Long, val drafts: Map<String, CountDraft>, val quantityContractVersion: Int? = null)

@Serializable data class RepositionRow(val baseProductId: String, val lotId: String, val productName: String, val lotNumber: String, val sentQuantity: Double, val imageUrl: String? = null)
@Serializable data class Reposition(val id: String, val originName: String, val destinationId: String, val destinationName: String, val createdAt: String, val dispatchedBy: String? = null, val dispatchedAt: String? = null, val rows: List<RepositionRow>)
@Serializable data class Repositions(val activities: List<Reposition>, val truncated: Boolean)
@Serializable data class ReceiptRow(val baseProductId: String, val lotId: String, val receivedQuantity: Double, val notes: String)
@Serializable data class ReceiveRequest(val activityId: String, val rows: List<ReceiptRow>)
@Serializable data class Received(val status: String, val hasDivergence: Boolean, val alreadyReceived: Boolean)

@Serializable data class Withdrawal(val sourceId: String, val unitId: String, val unitName: String, val date: String, val time: String? = null, val amountCents: Long, val operatorName: String? = null, val reason: String? = null)
@Serializable data class AwaitingPurchase(val id: String, val unitId: String, val supplierName: String, val purchaseDate: String, val totalCents: Long)
@Serializable data class DateWindow(val from: String, val to: String)
@Serializable data class CashWithdrawalCapture(val version: Int = 1, val mode: String = "photo_evidence", val requiresPurchaseConfirmation: Boolean = false, val automaticAuditConfigured: Boolean = false, val manualFinancialTreatment: Boolean = true)
@Serializable data class WithdrawalHistoryCoverage(val unitId: String, val unitName: String, val from: String, val to: String)
@Serializable data class HistoricalWithdrawals(val withdrawals: List<Withdrawal>, val nextCursor: String? = null, val window: DateWindow, val partial: Boolean)
@Serializable data class Withdrawals(val withdrawals: List<Withdrawal>, val awaitingPurchases: List<AwaitingPurchase> = emptyList(), val window: DateWindow, val partial: Boolean, val cashWithdrawalCapture: CashWithdrawalCapture? = null, val history: List<WithdrawalHistoryCoverage> = emptyList())
@Serializable data class ResultCenter(val id: String, val name: String, val unitId: String)
@Serializable data class StockProduct(val id: String, val name: String, val packageLabel: String)
@Serializable data class PurchaseContext(val units: List<UnitRef>, val accounts: List<UnitRef>, val resultCenters: List<ResultCenter>, val products: List<StockProduct> = emptyList())
@Serializable data class AnalysisItem(val description: String, val quantity: Double? = null, val unit: String? = null, val unitPriceCents: Long? = null, val totalCents: Long? = null, val productId: String? = null, val packages: Double? = null, val aiTreatment: String = "needs_review", val aiConfidence: String = "low", val aiReason: String? = null)
@Serializable data class PaymentAnalysis(val method: String, val amountCents: Long? = null, val paidAt: String? = null, val payeeName: String? = null, val transactionId: String? = null, val confidence: String, val amountMatchesReceipt: Boolean? = null, val payeeMatchesSupplier: Boolean? = null)
@Serializable data class ReceiptAnalysis(val supplierName: String? = null, val supplierTaxId: String? = null, val purchaseDate: String? = null, val amountCents: Long? = null, val items: List<AnalysisItem> = emptyList(), val confidence: String = "low", val suggestedAccountId: String? = null, val payment: PaymentAnalysis? = null, val warnings: List<String> = emptyList())
@Serializable data class AnalysisResult(val version: Int = 1, val status: String = "empty", val missingFields: List<String> = emptyList(), val reason: String? = null)
@Serializable data class CashWithdrawalEvidence(val sourceId: String, val unitId: String, val businessDate: String, val ocrStatus: String, val archiveDocumentId: String, val financialStatus: String = "awaiting_audit", val auditConfigured: Boolean = false)
@Serializable data class Submission(val id: String = "", val duplicate: Boolean = false, val status: String, val analysis: ReceiptAnalysis? = null, val analysisResult: AnalysisResult? = null, val kind: String = "purchase_review", val evidence: CashWithdrawalEvidence? = null, val submissionId: String? = null, val cancellation: String? = null)
@Serializable data class UploadResponse(val submission: Submission)
@Serializable data class UploadStatusResponse(val submission: Submission)
@Serializable data class SupplierMatch(val id: String, val name: String? = null, val document: String = "", val supplierGroupId: String? = null, val establishmentLabel: String? = null)
@Serializable data class SupplierLookup(val status: String, val entities: List<SupplierMatch> = emptyList())
@Serializable data class StockEntry(val productId: String, val quantity: Double, val expiryDate: String? = null)
@Serializable data class PurchaseItem(val description: String, val quantity: Double, val unit: String, val unitPriceCents: Long, val totalCents: Long, val baseItemId: String? = null, val stock: StockEntry? = null, val aiTreatment: String = "needs_review", val aiConfidence: String = "low", val aiReason: String? = null, @kotlinx.serialization.Transient val localId: String = java.util.UUID.randomUUID().toString())
@Serializable data class WithdrawalLink(val sourceId: String, val date: String)
@Serializable data class ConfirmPurchase(val submissionId: String, val unitId: String, val supplierName: String, val supplierTaxId: String? = null, val purchaseDate: String, val totalCents: Long, val fundingSource: String, val companyPaymentMethod: String? = null, val accountPlanId: String, val resultCenterId: String, val note: String = "", val items: List<PurchaseItem>, val withdrawal: WithdrawalLink? = null, val supplierEntityId: String? = null)
@Serializable data class PurchaseResult(val id: String, val status: String, val duplicate: Boolean = false, val stockEntry: String? = null, val stockItemCount: Int? = null, val changeCents: Long? = null, val operationalStatus: String? = null, val resolvedItemCount: Int? = null, val itemCount: Int? = null)
@Serializable data class PurchaseResponse(val purchase: PurchaseResult)
@Serializable data class LinkWithdrawal(val purchaseId: String, val withdrawal: WithdrawalLink)
@Serializable data class CancelUpload(val submissionId: String)
@Serializable data class CancelUploadResponse(val submission: Submission)
@Serializable data class Document(val name: String, val mimeType: String, @Serializable(with = Base64Bytes::class) val bytes: ByteArray)
/** Non-null snapshot also records that OCR was attempted but unavailable. */
@Serializable data class UploadOcr(val text: String? = null, val engine: String? = null)
@Serializable data class PendingUpload(val submissionId: String, val capturedAt: String, val note: String, val fundingSource: String, val receipts: List<Document>, val paymentProofs: List<Document>, val withdrawal: Withdrawal? = null, val ocr: UploadOcr? = null)

@Serializable data class SchedulePerson(val name: String, val role: String, val isMe: Boolean, val avatarUrl: String? = null, val color: String? = null)
@Serializable data class ScheduleShift(val person: Int, val date: String, val startTime: String, val endTime: String, val type: String, val shiftName: String)
@Serializable data class ScheduleUnit(val id: String, val name: String, val people: List<SchedulePerson>, val shifts: List<ScheduleShift>)
@Serializable data class MonthSchedule(val today: String, val year: Int, val month: Int, val published: Boolean, val units: List<ScheduleUnit>)
@Serializable data class GoalLevel(val id: String, val label: String, val amount: Double, val reached: Boolean)
@Serializable data class NextLevel(val label: String, val remaining: Double)
@Serializable data class GoalSummary(val currentValue: Double, val levels: List<GoalLevel>, val percentOfTarget: Double, val nextLevel: NextLevel? = null, val totalDays: Int, val elapsedDays: Int, val remainingDays: Int, val cumulative: Boolean, val projection: Double? = null, val neededDaily: Double? = null, val dailyTarget: Double? = null)
@Serializable data class GoalDay(val date: String, val value: Double, val reachedDailyTarget: Boolean? = null)
@Serializable data class GoalMember(val name: String, val avatarUrl: String? = null, val isMe: Boolean, val role: String, val currentValue: Double, val targetValue: Double, val percent: Double, val prize: Double? = null, val color: String? = null)
@Serializable data class PrizeTier(val label: String, val fromAmount: Double, val fixedBonusAmount: Double, val excessPercent: Double, val reached: Boolean)
@Serializable data class Prize(val methodName: String, val tiers: List<PrizeTier>, val highestTierLabel: String? = null, val nextTier: NextLevel? = null, val totalTeamBonus: Double, val leadershipBonus: Double, val message: String? = null)
@Serializable data class Goal(val id: String, val typeLabel: String, val startDate: String, val endDate: String, val summary: GoalSummary, val days: List<GoalDay>, val team: List<GoalMember>, val prize: Prize? = null, val distributedBySchedule: Boolean = false)
@Serializable data class GoalUnits(val units: List<UnitRef>)
@Serializable data class OverviewGoal(val id: String, val typeLabel: String, val startDate: String, val endDate: String, val cumulative: Boolean, val currentValue: Double, val targetValue: Double, val percentOfTarget: Double)
@Serializable data class OverviewUnit(val id: String, val name: String, val goals: List<OverviewGoal>)
@Serializable data class OverviewTotal(val currentValue: Double, val targetValue: Double, val percentOfTarget: Double, val unitCount: Int)
@Serializable data class GoalsOverview(val today: String, val total: OverviewTotal? = null, val units: List<OverviewUnit>)
@Serializable data class UnitGoals(val kioskId: String, val today: String, val goals: List<Goal>)

@Serializable data class SignageScreen(val id: String, val name: String, val orientation: String? = null, val connected: Boolean)
@Serializable data class SignageUnit(val id: String, val name: String, val screens: List<SignageScreen>, val nextScreenName: String, val full: Boolean)
@Serializable data class SignageUnits(val units: List<SignageUnit>)
@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
@Serializable data class PairScreen(val kioskId: String, @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER) val screenId: String? = null, val orientation: String, val code: String)
@Serializable data class PairedScreen(val id: String, val name: String, val kioskName: String, val orientation: String)
@Serializable data class PairResponse(val screen: PairedScreen, val created: Boolean)

@Serializable data class DayCorrectionEvent(val action: String, val reason: String, val at: String, val adjustmentId: String? = null)
@Serializable data class DayCorrection(
    val id: String, val workDate: String, val status: String, val version: Int,
    val reason: String, val response: String? = null, val history: List<DayCorrectionEvent> = emptyList()
)
@Serializable data class DayCorrections(val items: List<DayCorrection> = emptyList())
/** Dia com pendência de ponto: erros (`odd`, `missing`, `misclassified`) ou devolvido pelo RH. */
@Serializable data class PendingMarking(val markedAt: String)
@Serializable data class PendingDayView(val markings: List<PendingMarking> = emptyList())
@Serializable data class PendingDayItem(val date: String, val reasons: List<String> = emptyList(), val returned: Boolean = false, val day: PendingDayView? = null) {
    fun labels() = reasons.map { when (it) { "odd" -> "Batidas ímpares"; "missing" -> "Escalado e sem batidas"; "misclassified" -> "Tipo de batida errado"; else -> "A conferir" } } +
        if (returned) listOf("Devolvido pelo RH") else emptyList()
}
@Serializable data class PendingDaysResponse(val items: List<PendingDayItem> = emptyList())
@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
@Serializable data class DayCorrectionResponse(
    val action: String = "respond", val id: String, val expectedVersion: Int,
    val reason: String, @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER) val adjustmentId: String? = null
)

package com.coalaone.go.data

import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import kotlinx.serialization.json.JsonObject
import retrofit2.http.*

interface ApiService {
    @GET("api/app/version?packageName=coalaone.go") suspend fun release(): Release
    @POST("api/auth/forgot-password") suspend fun reset(@Body request: ResetRequest)
    @GET("api/mobile/profile") suspend fun profile(): ProfileResponse
    @Headers("X-Coala-Pepper-Review: amount-v1", "X-Coala-Pepper-Documents: 1") @GET("api/mobile/pepper/reviews") suspend fun pepperReviews(): PepperReviews
    @Streaming @GET("api/mobile/pepper/reviews") suspend fun pepperReviewDocument(@Query("documentId") id: String, @Query("version") version: Int): ResponseBody
    @POST("api/mobile/pepper/reviews") suspend fun answerPepperReview(@Body answer: PepperReviewReply): PepperReviewResult
    @POST("api/mobile/pepper/reviews") suspend fun answerPepperAmount(@Body answer: PepperAmountReply): PepperReviewResult
    @GET("api/mobile/payments") suspend fun payments(@Query("scope") scope: String? = null): PaymentList
    @GET("api/mobile/auth/google-migration") suspend fun googleMigrationStatus(): GoogleMigrationStatus
    @POST("api/mobile/auth/google-migration") suspend fun migrateGoogle(@Body request: GoogleMigrationRequest): GoogleMigrationResult
    @GET("api/mobile/corporate-device") suspend fun corporateDevice(@Query("installationId") installationId: String): CorporateDeviceStatus
    @POST("api/mobile/corporate-device") suspend fun requestCorporateDevice(@Body request: CorporateDeviceRequest): CorporateDeviceRequested
    @GET("api/auth/view-as") suspend fun developerViewAs(): DeveloperViewAsDirectory
    @POST("api/auth/view-as") suspend fun startDeveloperViewAs(@Body request: DeveloperViewAsSelection): DeveloperViewAsSelectionResponse
    @HTTP(method = "DELETE", path = "api/auth/view-as") suspend fun stopDeveloperViewAs(): DeveloperViewAsStopped
    @POST("api/mobile/push/devices") suspend fun registerPush(@Body request: PushDeviceRegistration, @Header("X-Coala-Local-Owner") expectedOwner: String): PushDeviceRegistered
    @HTTP(method = "DELETE", path = "api/mobile/push/devices", hasBody = true) suspend fun removePush(@Body request: PushDeviceRemoval, @Header("X-Coala-Local-Owner") expectedOwner: String): PushDeviceRemoved
    @Multipart @POST("api/mobile/profile/photo") suspend fun avatar(@Part photo: MultipartBody.Part): AvatarResponse
    @GET("api/stock/mobile-count") suspend fun countContext(): CountContext
    @POST("api/stock/mobile-count/start") suspend fun startCount(@Body request: StartCountRequest): StartedCount
    @POST("api/stock/mobile-count/save") suspend fun saveCount(@Body request: SaveCountRequest): SavedCount
    @POST("api/stock/mobile-count/cancel") suspend fun cancelCount(@Body request: SessionRequest): CancelledCount
    @GET("api/stock/mobile-reposition") suspend fun repositions(): Repositions
    @POST("api/stock/mobile-reposition/receive") suspend fun receive(@Body request: ReceiveRequest): Received
    @GET("api/purchasing/local-purchases/withdrawals") suspend fun withdrawals(): Withdrawals
    @GET("api/purchasing/local-purchases/withdrawals") suspend fun historicalWithdrawals(@Query("unitId") unitId: String, @Query("date") date: String, @Query("cursor") cursor: String? = null): HistoricalWithdrawals
    @GET("api/purchasing/local-purchases/context") suspend fun purchaseContext(): PurchaseContext
    @Multipart @POST("api/financial/inbox/mobile-upload") suspend fun upload(@PartMap fields: Map<String, @JvmSuppressWildcards RequestBody>, @Part documents: List<MultipartBody.Part>, @Header("X-Coala-Local-Owner") expectedOwner: String? = null): UploadResponse
    @GET("api/financial/inbox/mobile-upload/status") suspend fun uploadStatus(@Query("submissionId") submissionId: String): UploadStatusResponse
    @GET("api/registry/supplier-groups") suspend fun supplierByCnpj(@Query("cnpj") cnpj: String): SupplierLookup
    @POST("api/purchasing/local-purchases/confirm") suspend fun confirm(@Body request: ConfirmPurchase): PurchaseResponse
    @POST("api/purchasing/local-purchases/link-withdrawal") suspend fun link(@Body request: LinkWithdrawal): PurchaseResponse
    @POST("api/financial/inbox/mobile-upload/cancel") suspend fun cancelUpload(@Body request: CancelUpload): CancelUploadResponse
    @GET("api/dp/mobile-schedule") suspend fun schedule(@Query("year") year: Int, @Query("month") month: Int): MonthSchedule
    @GET("api/goals/mobile") suspend fun goalUnits(): GoalUnits
    @GET("api/goals/mobile") suspend fun goals(@Query("kioskId") kioskId: String): UnitGoals
    @GET("api/goals/mobile?scope=all") suspend fun goalsOverview(): GoalsOverview
    @GET("api/signage/mobile") suspend fun signage(): SignageUnits
    @POST("api/signage/mobile/screens") suspend fun pair(@Body request: PairScreen): PairResponse
    // Ponto and Solicitações reuse the web routes; the punch goes out as channel "mobile" (AFD collector 01).
    @GET("api/dp/time-recording/options") suspend fun timeOptions(@Query("workDate") workDate: String): TimeOptions
    @POST("api/dp/time-recording/offline-permits") suspend fun offlinePermit(@Body request: OfflinePermitRequest, @Header("X-Coala-Local-Owner") expectedOwner: String? = null): OfflinePermitResponse
    @POST("api/dp/time-recording/offline-cycles") suspend fun offlineCycle(@Body request: OfflineCycleAction, @Header("X-Coala-Local-Owner") expectedOwner: String? = null): OfflineCycleResponse
    @POST("api/dp/time-recording/markings") suspend fun mark(@Body request: MarkingRequest, @Header("X-Coala-Local-Owner") expectedOwner: String? = null): MarkingResponse
    @PATCH("api/dp/time-recording/markings/{receiptId}/classification") suspend fun classifyMarking(@Path("receiptId") receiptId: String, @Body request: ClassificationUpdate): ClassificationResult
    @GET("api/dp/time-recording/markings") suspend fun markings(@Query("startDate") startDate: String, @Query("endDate") endDate: String): OwnMarkings
    @GET("api/dp/time-recording/month") suspend fun timeMonth(@Query("month") month: String): OwnMonth
    /** Contrato central do dia: dias calculados no servidor e pedidos de revisão do mês. */
    @GET("api/dp/time-recording/month-view") suspend fun monthView(@Query("month") month: String): OwnMonthView
    @POST("api/dp/time-recording/review-requests/{requestId}") suspend fun markReviewed(@Path("requestId") requestId: String, @Body request: ReviewAction): ReviewResult
    @POST("api/dp/time-recording/journey-location") suspend fun journeyLocation(@Body request: JourneyLocationBatch): JourneyLocationAccepted
    @POST("api/dp/time-recording/journey-location/lease") suspend fun journeyLocationLease(@Body request: JourneyLocationLeaseRequest): JourneyLocationLease
    @Streaming @GET("api/dp/time-recording/receipts/{receiptId}") suspend fun receipt(@Path("receiptId") receiptId: String): ResponseBody
    @Streaming @GET("api/dp/time-recording/receipts/export") suspend fun receiptArchive(@Query("startDate") startDate: String, @Query("endDate") endDate: String): ResponseBody
    @GET("api/dp/time-recording/pending-days") suspend fun pendingDays(): PendingDaysResponse
    @GET("api/dp/time-recording/day-corrections") suspend fun dayCorrections(@Query("month") month: String): DayCorrections
    @POST("api/dp/time-recording/day-corrections") suspend fun respondToDayCorrection(@Body request: DayCorrectionResponse): DayCorrection
    @GET("api/dp/time-recording/adjustments") suspend fun adjustments(@Query("month") month: String): OwnAdjustments
    @POST("api/dp/time-recording/adjustments") suspend fun requestAdjustment(@Body request: AdjustmentRequest): AdjustmentCreated
    @GET("api/dp/time-recording/time-bank") suspend fun timeBank(@Query("date") date: String): TimeBankResponse
    @GET("api/dp/time-recording/mirrors") suspend fun mirror(@Query("competence") competence: String): MirrorStatus
    @POST("api/dp/time-recording/mirrors") suspend fun generateMirror(@Body request: MirrorGenerateRequest): MirrorGenerated
    @Streaming @GET("api/dp/time-recording/mirrors/pdf") suspend fun mirrorPdf(@Query("competence") competence: String): ResponseBody
    @GET("api/collaborator/absence-requests/options") suspend fun absenceOptions(): AbsenceOptions
    @POST("api/collaborator/absence-requests/preview") suspend fun absencePreview(@Body request: AbsencePeriod): AbsencePreviewResponse
    @Multipart @POST("api/collaborator/absence-requests/preparations") suspend fun prepareAbsence(@Part("proposedRequestId") proposedRequestId: RequestBody, @Part files: List<MultipartBody.Part>): AbsencePreparation
    @POST("api/collaborator/absence-requests") suspend fun createAbsence(@Body request: AbsenceDraftRequest): AbsenceRequestEnvelope
    @PATCH("api/collaborator/absence-requests/{requestId}") suspend fun submitAbsence(@Path("requestId") requestId: String, @Body request: AbsenceSubmit): AbsenceRequestEnvelope
    @GET("api/collaborator/absence-requests?scope=mine&limit=25") suspend fun absences(): AbsenceRequests
    @GET("api/collaborator/requests?scope=own") suspend fun vouchers(): VoucherRequests
    @POST("api/collaborator/requests") suspend fun requestVoucher(@Body request: VoucherRequestCreate): VoucherCreated
    @GET("api/collaborator/requests/shift-swaps/options") suspend fun shiftSwapOptions(): ShiftSwapOptions
    @GET("api/collaborator/requests/shift-swaps") suspend fun shiftSwaps(): ShiftSwapRequests
    @POST("api/collaborator/requests/shift-swaps") suspend fun requestShiftSwap(@Body request: ShiftSwapCreate): ShiftSwapCreated
    @PATCH("api/collaborator/requests/shift-swaps/{requestId}") suspend fun decideShiftSwap(@Path("requestId") requestId: String, @Body request: ShiftSwapDecision): ShiftSwapCreated
    @GET("api/collaborator/payroll/previews") suspend fun payrollMonths(@Query("view") view: String = "list", @Query("year") year: Int,
        @Query("limit") limit: Int = 20, @Query("cursor") cursor: String? = null,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollMonths
    @GET("api/collaborator/payroll/previews") suspend fun payrollNotices(@Query("view") view: String = "notices",
        @Query("limit") limit: Int = 20, @Query("cursor") cursor: String? = null,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollNotices
    @GET("api/collaborator/payroll/previews") suspend fun payrollDetail(@Query("view") view: String = "detail", @Query("competence") competence: String,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollDetail
    @GET("api/collaborator/payroll/signature") suspend fun payrollSignature(@Query("competence") competence: String, @Query("view") view: String = "status",
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollSignature
    @POST("api/collaborator/payroll/signature") suspend fun payrollSignatureAction(@Body request: JsonObject,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollSignatureResult
    @Streaming @GET("api/collaborator/payroll/signature") suspend fun payrollSignedPdf(@Query("competence") competence: String,
        @Query("view") view: String = "signed", @Header("X-Coala-Local-Owner") expectedOwner: String): ResponseBody
    @GET("api/collaborator/payroll/conversations") suspend fun payrollConversations(@Query("competence") competence: String,
        @Query("limit") limit: Int = 30, @Query("cursor") cursor: String? = null,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollConversationList
    @GET("api/collaborator/payroll/conversations") suspend fun payrollConversation(@Query("competence") competence: String,
        @Query("conversationId") conversationId: String, @Query("limit") limit: Int = 30, @Query("cursor") cursor: String? = null,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollConversationDetail
    @POST("api/collaborator/payroll/conversations") suspend fun payrollConversationAction(@Body request: JsonObject,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollConversationResult
    @GET("api/collaborator/payroll/payments") suspend fun payrollPayments(@Query("competence") competence: String,
        @Query("view") view: String = "list", @Query("cursor") cursor: String? = null,
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollPaymentList
    @GET("api/collaborator/payroll/payments") suspend fun payrollPayment(@Query("competence") competence: String,
        @Query("view") view: String = "status", @Query("cycleId") cycleId: String, @Query("source") source: String = "current",
        @Header("X-Coala-Local-Owner") expectedOwner: String): PayrollPaymentStatus
    @Streaming @GET("api/collaborator/payroll/payments") suspend fun payrollPaymentProof(@Query("competence") competence: String,
        @Query("view") view: String = "proof", @Query("cycleId") cycleId: String, @Query("source") source: String = "current",
        @Header("X-Coala-Local-Owner") expectedOwner: String): ResponseBody
    @GET("api/mobile/payments/{id}") suspend fun payment(@Path("id") id: String): PaymentDetailResponse
    @GET("api/mobile/payments/{id}/bank-check") suspend fun paymentBankCheck(@Path("id") id: String): PaymentBankCheck
    @Streaming @GET("api/mobile/payments/{id}/document") suspend fun paymentDocument(@Path("id") id: String): ResponseBody
    @POST("api/mobile/payments/{id}/authorize") suspend fun authorizePayment(@Path("id") id: String, @Body body: okhttp3.RequestBody): PaymentDetailResponse
    @POST("api/mobile/payments/{id}/submit") suspend fun submitPayment(@Path("id") id: String, @Body body: okhttp3.RequestBody): PaymentDetailResponse
}

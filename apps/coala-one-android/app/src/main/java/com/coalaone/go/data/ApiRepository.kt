package com.coalaone.go.data

import com.coalaone.go.domain.Rules
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.delay

interface MobileRepository {
    suspend fun profile(): ProfileResponse
    suspend fun countContext(): CountContext
    suspend fun startCount(kioskId: String): CountSession
    suspend fun restartCount(kioskId: String, sessionId: String): CountSession = error("Reinício de contagem indisponível neste cliente.")
    suspend fun saveCount(input: SaveCountRequest): SavedCount
    suspend fun cancelCount(sessionId: String): CancelledCount
    suspend fun repositions(): Repositions
    suspend fun receive(input: ReceiveRequest): Received
    suspend fun upload(input: PendingUpload, expectedUid: String? = null): UploadResponse
    suspend fun cancelUpload(submissionId: String)
}
@Singleton class ApiRepository @Inject constructor(private val liveApi: ApiService, private val demo: DemoApi, private val mode: com.coalaone.go.auth.RuntimeMode, private val ocr: ReceiptOcr = ReceiptOcr()) : MobileRepository {
    val api: ApiService get() = if (mode.simulation) demo else liveApi
    override suspend fun profile() = api.profile()
    override suspend fun countContext() = api.countContext()
    override suspend fun startCount(kioskId: String) = api.startCount(StartCountRequest(kioskId)).session
    override suspend fun restartCount(kioskId: String, sessionId: String) = api.startCount(StartCountRequest(kioskId, sessionId)).session
    override suspend fun saveCount(input: SaveCountRequest) = api.saveCount(input)
    override suspend fun cancelCount(sessionId: String) = api.cancelCount(SessionRequest(sessionId))
    override suspend fun repositions() = api.repositions()
    override suspend fun receive(input: ReceiveRequest) = api.receive(input)
    override suspend fun upload(input: PendingUpload, expectedUid: String?): UploadResponse {
        Rules.validateUpload(input)
        val fields = mutableMapOf("submissionId" to input.submissionId, "capturedAt" to input.capturedAt, "fundingSource" to input.fundingSource)
        if (input.note.isNotBlank()) fields["note"] = input.note.trim()
        if (!mode.simulation) ocr.read(input.receipts).text?.let {
            fields["ocrText"] = it
            fields["ocrEngine"] = "mlkit-text-recognition-v2"
        }
        fun parts(role: String, documents: List<Document>) = documents.map { MultipartBody.Part.createFormData(role, it.name, it.bytes.toRequestBody(it.mimeType.toMediaType())) }
        val result = api.upload(fields.mapValues { it.value.toRequestBody("text/plain".toMediaType()) }, parts("receipt", input.receipts) + parts("paymentProof", input.paymentProofs), if (mode.simulation) null else expectedUid ?: mode.identity().uid)
        require(result.submission.id.isNotBlank() && result.submission.status.isNotBlank()) { "Confirmação inválida: o envio permanece na fila." }
        if (result.submission.status != "processing") return result
        // Query this submission only. The worker retries the same UUID and documents on expiry/timeouts.
        for (wait in listOf(2_000L, 4_000L, 8_000L, 16_000L, 30_000L)) {
            delay(wait)
            val status = api.uploadStatus(input.submissionId).submission
            when (status.status) {
                "processing" -> continue
                "expired" -> throw java.io.IOException("Análise expirada; mesmo envio será retomado")
                "not_found", "cancelled" -> throw AppFailure(ErrorCategory.CONFLICT, false, "Esta nota não está disponível para revisão.")
                else -> return UploadResponse(status)
            }
        }
        throw java.io.IOException("Análise ainda em andamento")
    }
    override suspend fun cancelUpload(submissionId: String) {
        val status = api.cancelUpload(CancelUpload(submissionId)).submission.status
        require(status == "cancelled" || status == "not_found") { "Cancelamento não confirmado: a nota continua guardada." }
    }
    suspend fun avatar(document: Document) = api.avatar(MultipartBody.Part.createFormData("photo", document.name, document.bytes.toRequestBody(document.mimeType.toMediaType()))).avatarUrl
    suspend fun confirm(input: ConfirmPurchase): PurchaseResponse { Rules.validatePurchase(input); return api.confirm(input) }
}

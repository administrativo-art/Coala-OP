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
    suspend fun prepareUpload(input: PendingUpload): PendingUpload = input
    suspend fun upload(input: PendingUpload, expectedUid: String? = null): UploadResponse
    suspend fun cancelUpload(submissionId: String): CancelUploadResponse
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
    override suspend fun prepareUpload(input: PendingUpload): PendingUpload {
        if (input.fundingSource != "cash_withdrawal" || input.ocr != null) return input
        val reading = if (mode.simulation) null else try { ocr.read(input.receipts) }
            catch (cancel: kotlinx.coroutines.CancellationException) { throw cancel }
            catch (_: Exception) { null }
        return input.copy(ocr = UploadOcr(reading?.text, reading?.text?.let { "mlkit-text-recognition-v2" }))
    }
    override suspend fun upload(input: PendingUpload, expectedUid: String?): UploadResponse {
        Rules.validateUpload(input)
        require(input.fundingSource != "cash_withdrawal" || input.ocr != null || mode.simulation) { "Prepare a leitura antes de enviar esta foto." }
        val fields = mutableMapOf("submissionId" to input.submissionId, "capturedAt" to input.capturedAt, "fundingSource" to input.fundingSource)
        input.withdrawal?.takeIf { input.fundingSource == "cash_withdrawal" }?.let {
            fields["unitId"] = it.unitId
            fields["withdrawalSourceId"] = it.sourceId
            fields["withdrawalDate"] = it.date
        }
        if (input.note.isNotBlank()) fields["note"] = input.note.trim()
        val reading = if (input.fundingSource == "cash_withdrawal") input.ocr?.text else if (mode.simulation) null else try { ocr.read(input.receipts).text }
            catch (cancel: kotlinx.coroutines.CancellationException) { throw cancel }
            catch (_: Exception) { null }
        reading?.let {
            fields["ocrText"] = it
            fields["ocrEngine"] = input.ocr?.engine ?: "mlkit-text-recognition-v2"
        }
        fun parts(role: String, documents: List<Document>) = documents.map { MultipartBody.Part.createFormData(role, it.name, it.bytes.toRequestBody(it.mimeType.toMediaType())) }
        val result = api.upload(fields.mapValues { it.value.toRequestBody("text/plain".toMediaType()) }, parts("receipt", input.receipts) + parts("paymentProof", input.paymentProofs), if (mode.simulation) null else expectedUid ?: mode.identity().uid)
        require(result.submission.id.isNotBlank() && result.submission.status.isNotBlank()) { "Confirmação inválida: o envio permanece na fila." }
        if (input.fundingSource == "cash_withdrawal") {
            Rules.validateEvidenceAcknowledgement(input, result)
            return result
        }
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
    override suspend fun cancelUpload(submissionId: String): CancelUploadResponse {
        val response = api.cancelUpload(CancelUpload(submissionId))
        val result = response.submission
        if (result.kind == "cash_withdrawal_evidence") require(result.submissionId == submissionId && (
            result.cancellation == "already_received" && result.status == "awaiting_audit" && result.evidence != null
                || result.cancellation == "preserved" && result.status in listOf("processing", "expired") && result.evidence == null
            )) { "Não foi possível conferir o recebimento. A foto continua guardada." }
        else require(result.status == "cancelled" || result.status == "not_found") { "Cancelamento não confirmado: a nota continua guardada." }
        return response
    }
    suspend fun avatar(document: Document) = api.avatar(MultipartBody.Part.createFormData("photo", document.name, document.bytes.toRequestBody(document.mimeType.toMediaType()))).avatarUrl
    suspend fun confirm(input: ConfirmPurchase): PurchaseResponse { Rules.validatePurchase(input); return api.confirm(input) }
}

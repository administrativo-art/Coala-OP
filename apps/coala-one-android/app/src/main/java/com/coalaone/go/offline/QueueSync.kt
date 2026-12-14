package com.coalaone.go.offline

import com.coalaone.go.auth.AuthGateway
import com.coalaone.go.data.*
import com.coalaone.go.domain.Rules
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import javax.inject.Inject
import javax.inject.Singleton

sealed interface UploadDiscardResult {
    data class Received(val response: UploadResponse) : UploadDiscardResult
    data class Preserved(val status: String) : UploadDiscardResult
    data object Cancelled : UploadDiscardResult
}
@Singleton class QueueSync @Inject constructor(private val auth: AuthGateway, private val queue: UploadQueue, private val repository: MobileRepository) {
    private val mutex = Mutex()
    suspend fun sync(uid: String): Boolean = mutex.withLock {
        if (auth.current?.uid != uid) return@withLock false
        var retry = false
        for (row in queue.list(uid).filter { it.state == "READY" }) {
            if (auth.current?.uid != uid) return@withLock false
            try {
                var payload = queue.payload(uid, row.id)
                if (payload.fundingSource == "cash_withdrawal" && payload.ocr == null) {
                    val prepared = repository.prepareUpload(payload)
                    if (auth.current?.uid != uid) return@withLock false
                    payload = queue.checkpointOcr(uid, row.id, requireNotNull(prepared.ocr) { "Leitura ainda não preparada." })
                }
                if (auth.current?.uid != uid) return@withLock false
                val response = repository.upload(payload, uid)
                if (auth.current?.uid != uid) return@withLock false
                // Never attach an acknowledgement to a different logged-in owner.
                queue.markUploaded(uid, row.id, response)
            } catch (cause: kotlinx.coroutines.CancellationException) {
                throw cause
            } catch (cause: Exception) {
                val failure = Errors.classify(cause)
                queue.markFailed(uid, row.id, failure)
                retry = retry || failure.retryable
            }
        }
        !retry
    }
    /** A lost upload response must be reconciled, never treated as proof that the server is empty. */
    suspend fun discard(uid: String, id: String): UploadDiscardResult = mutex.withLock {
        check(auth.current?.uid == uid) { "Entre novamente." }
        val input = queue.payload(uid, id)
        suspend fun received(): UploadDiscardResult.Received? {
            val response = queue.acknowledged(uid, id)?.takeIf { it.submission.kind == "cash_withdrawal_evidence" } ?: return null
            Rules.validateEvidenceAcknowledgement(input, response)
            return UploadDiscardResult.Received(response)
        }
        received()?.let { return@withLock it }
        val response = repository.cancelUpload(id)
        check(auth.current?.uid == uid) { "Entre novamente." }
        received()?.let { return@withLock it }
        val submission = response.submission
        if (submission.kind == "cash_withdrawal_evidence") {
            require(submission.submissionId == id) { "Resposta de outro envio. A foto continua guardada." }
            if (submission.cancellation == "already_received") {
                val receipt = UploadResponse(submission)
                Rules.validateEvidenceAcknowledgement(input, receipt)
                queue.markUploaded(uid, id, receipt)
                return@withLock received() ?: UploadDiscardResult.Received(receipt)
            }
            require(submission.cancellation == "preserved" && submission.status in listOf("processing", "expired")
                && submission.evidence == null && submission.analysis == null && submission.analysisResult == null) { "Recebimento não confirmado. A foto continua guardada." }
            return@withLock UploadDiscardResult.Preserved(submission.status)
        }
        // Even a not_found response can precede an upload already dispatched by another worker.
        if (input.fundingSource == "cash_withdrawal" && queue.acknowledged(uid, id) == null && queue.payload(uid, id).ocr != null)
            return@withLock UploadDiscardResult.Preserved("pending")
        queue.discard(uid, id)
        received() ?: UploadDiscardResult.Cancelled
    }
}

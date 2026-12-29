package com.coalaone.go.offline

import android.content.Context
import android.util.AtomicFile
import com.coalaone.go.data.*
import com.coalaone.go.domain.Rules
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

internal fun QueueRow.awaitsUpload(): Boolean = state == "READY" || state == "BLOCKED"

interface UploadQueue {
    fun observe(uid: String): Flow<List<QueueRow>>
    suspend fun enqueue(uid: String, upload: PendingUpload)
    suspend fun payload(uid: String, id: String): PendingUpload
    suspend fun checkpointOcr(uid: String, id: String, reading: UploadOcr): PendingUpload
    suspend fun acknowledged(uid: String, id: String): UploadResponse?
    suspend fun list(uid: String): List<QueueRow>
    suspend fun markUploaded(uid: String, id: String, response: UploadResponse)
    suspend fun markFailed(uid: String, id: String, failure: AppFailure)
    suspend fun retry(uid: String, id: String)
    suspend fun confirmed(uid: String, id: String, response: PurchaseResponse)
    suspend fun discard(uid: String, id: String)
    suspend fun saveDraft(uid: String, id: String, draft: ReviewDraft) {}
    suspend fun draft(uid: String, id: String): ReviewDraft? = null
}
@kotlinx.serialization.Serializable data class ReviewDraft(val review: ConfirmPurchase, val edited: Set<String> = emptySet(), val amountMissing: Boolean = false, val moneyMissing: Set<String> = emptySet(), val itemIds: List<String> = review.items.map { it.localId })
@Singleton class QueueStore @Inject constructor(@ApplicationContext context: Context, private val db: QueueDatabase, private val vault: Vault, private val json: Json) : UploadQueue {
    private val directory = File(context.noBackupFilesDir, "coala-go-queue").apply { mkdirs() }
    private val mutex = Mutex()
    private fun file(uid: String, id: String): File {
        java.util.UUID.fromString(id)
        return File(directory, "${vault.owner(uid)}-$id.enc")
    }
    private val environment = java.security.MessageDigest.getInstance("SHA-256").digest(com.coalaone.go.BuildConfig.API_BASE_URL.toByteArray()).take(8).joinToString("") { "%02x".format(it) }
    private fun draftFile(uid: String, id: String) = File(directory, "${vault.owner(uid)}-$environment-$id.draft")
    private fun draftKey(id: String) = "$id:draft:${com.coalaone.go.BuildConfig.API_BASE_URL}"
    override suspend fun saveDraft(uid: String, id: String, draft: ReviewDraft) = withContext(Dispatchers.IO) { mutex.withLock {
        require(db.queue().get(vault.owner(uid), id) != null) { "Envio indisponível para esta conta." }
        val atomic = AtomicFile(draftFile(uid, id))
        val stream = atomic.startWrite()
        try { stream.write(vault.seal(uid, draftKey(id), json.encodeToString(draft).toByteArray())); atomic.finishWrite(stream) }
        catch (cause: Exception) { atomic.failWrite(stream); throw cause }
    } }
    override suspend fun draft(uid: String, id: String): ReviewDraft? = withContext(Dispatchers.IO) {
        require(db.queue().get(vault.owner(uid), id) != null) { "Envio indisponível para esta conta." }
        draftFile(uid, id).takeIf(File::exists)?.let { json.decodeFromString<ReviewDraft>(vault.open(uid, draftKey(id), it.readBytes()).decodeToString()) }
    }
    override fun observe(uid: String) = db.queue().observe(vault.owner(uid))
    override suspend fun enqueue(uid: String, upload: PendingUpload) = withContext(Dispatchers.IO) { mutex.withLock {
        Rules.validateUpload(upload)
        val owner = vault.owner(uid)
        val existing = db.queue().get(owner, upload.submissionId)
        if (existing != null && existing.acknowledgement == null) {
            val current = payload(uid, upload.submissionId)
            if (current.fundingSource == "cash_withdrawal" && current.ocr != null) {
                require(json.encodeToString(current.copy(ocr = null)) == json.encodeToString(upload.copy(ocr = null))) { "Esta foto já foi preparada para envio. Preserve o documento e a sangria originais." }
                if (existing.state == "BLOCKED") db.queue().retry(owner, upload.submissionId)
                return@withLock
            }
        }
        if (existing != null && (existing.state != "BLOCKED" || existing.acknowledgement != null)) return@withLock
        if (existing == null) require(db.queue().total() < 20) { "O aparelho já tem 20 notas pendentes. Sincronize antes de guardar outra." }
        val destination = file(uid, upload.submissionId)
        val atomic = AtomicFile(destination)
        val stream = atomic.startWrite()
        try {
            val sealed = vault.seal(uid, upload.submissionId, json.encodeToString(upload).toByteArray())
            stream.write(sealed); atomic.finishWrite(stream)
            if (existing == null) db.queue().insert(QueueRow(owner, upload.submissionId, System.currentTimeMillis()))
            else db.queue().retry(owner, upload.submissionId)
        } catch (cause: Exception) { atomic.failWrite(stream); throw cause }
    } }
    override suspend fun payload(uid: String, id: String) = withContext(Dispatchers.IO) {
        require(db.queue().get(vault.owner(uid), id) != null) { "Envio indisponível para esta conta." }
        json.decodeFromString<PendingUpload>(vault.open(uid, id, file(uid, id).readBytes()).decodeToString())
    }
    override suspend fun checkpointOcr(uid: String, id: String, reading: UploadOcr): PendingUpload = withContext(Dispatchers.IO) { mutex.withLock {
        val row = db.queue().get(vault.owner(uid), id)
        require(row != null && row.state in listOf("READY", "BLOCKED")) { "Este envio não está pendente." }
        val current = payload(uid, id)
        if (current.ocr != null) return@withLock current
        val prepared = current.copy(ocr = reading)
        val atomic = AtomicFile(file(uid, id))
        val stream = atomic.startWrite()
        try {
            stream.write(vault.seal(uid, id, json.encodeToString(prepared).toByteArray())); atomic.finishWrite(stream)
        } catch (cause: Exception) { atomic.failWrite(stream); throw cause }
        prepared
    } }
    override suspend fun acknowledged(uid: String, id: String): UploadResponse? {
        val row = db.queue().get(vault.owner(uid), id) ?: return null
        return row.acknowledgement?.let { json.decodeFromString<UploadResponse>(vault.open(uid, "$id:ack", it).decodeToString()) }
    }
    override suspend fun list(uid: String): List<QueueRow> = withContext(Dispatchers.IO) { mutex.withLock {
        val owner = vault.owner(uid)
        // Recover the atomic file if the process stopped before the Room insert.
        // A durable CONFIRMED tombstone prevents resurrecting a completed item
        // if the process stopped between the acknowledgement and file deletion.
        directory.listFiles()?.filter { it.isFile && it.name.startsWith("$owner-") && it.name.endsWith(".enc") }?.forEach { stored ->
            val id = stored.name.removePrefix("$owner-").removeSuffix(".enc")
            val row = db.queue().get(owner, id)
            if (row?.state == "CONFIRMED") stored.delete()
            else if (row?.state == "RECEIVED") runCatching { keepEvidenceMetadata(uid, id) }
            else if (row == null) {
                val upload = json.decodeFromString<PendingUpload>(vault.open(uid, id, stored.readBytes()).decodeToString())
                require(upload.submissionId == id); Rules.validateUpload(upload)
                db.queue().insert(QueueRow(owner, id, stored.lastModified()))
            }
        }
        db.queue().list(owner)
    } }
    /** After a durable receipt only metadata/ack remain on the phone; a crash can retry this cleanup. */
    private fun keepEvidenceMetadata(uid: String, id: String) {
        val destination = file(uid, id)
        if (!destination.exists()) return
        val input = json.decodeFromString<PendingUpload>(vault.open(uid, id, destination.readBytes()).decodeToString())
        if (input.receipts.isEmpty() && input.paymentProofs.isEmpty()) return
        val atomic = AtomicFile(destination)
        val stream = atomic.startWrite()
        try {
            stream.write(vault.seal(uid, id, json.encodeToString(input.copy(receipts = emptyList(), paymentProofs = emptyList())).toByteArray()))
            atomic.finishWrite(stream)
        } catch (cause: Exception) { atomic.failWrite(stream); throw cause }
    }
    override suspend fun markUploaded(uid: String, id: String, response: UploadResponse) = withContext(Dispatchers.IO) { mutex.withLock {
        require(response.submission.id.isNotBlank() && response.submission.status.isNotBlank())
        val row = db.queue().get(vault.owner(uid), id)
        val evidence = response.submission.kind == "cash_withdrawal_evidence"
        if (evidence) Rules.validateEvidenceAcknowledgement(payload(uid, id), response)
        if (row?.state == "RECEIVED") return@withLock
        db.queue().acknowledge(vault.owner(uid), id, vault.seal(uid, "$id:ack", json.encodeToString(response).toByteArray()), if (evidence) "RECEIVED" else "UPLOADED")
        // A cleanup failure cannot undo the already durable server acknowledgement.
        if (evidence) runCatching { keepEvidenceMetadata(uid, id) }
        Unit
    } }
    override suspend fun markFailed(uid: String, id: String, failure: AppFailure) = db.queue().failed(vault.owner(uid), id, failure.message!!.take(300), if (failure.retryable) "READY" else "BLOCKED")
    override suspend fun retry(uid: String, id: String) = db.queue().retry(vault.owner(uid), id)
    override suspend fun confirmed(uid: String, id: String, response: PurchaseResponse) = withContext(Dispatchers.IO) { mutex.withLock {
        require(response.purchase.id.isNotBlank() && response.purchase.status.isNotBlank()) { "Compra não confirmada; a fila foi preservada." }
        if (db.queue().removeConfirmed(vault.owner(uid), id) == 1) { file(uid, id).delete(); draftFile(uid, id).delete() }
    } }
    override suspend fun discard(uid: String, id: String) = withContext(Dispatchers.IO) { mutex.withLock {
        if (db.queue().discard(vault.owner(uid), id) == 1) { file(uid, id).delete(); draftFile(uid, id).delete() }
        Unit
    } }
}

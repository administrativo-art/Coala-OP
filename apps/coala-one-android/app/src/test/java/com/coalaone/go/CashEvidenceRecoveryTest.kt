package com.coalaone.go

import com.coalaone.go.auth.RuntimeMode
import com.coalaone.go.data.*
import com.coalaone.go.offline.*
import com.coalaone.go.ui.PurchaseViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.*
import okhttp3.MultipartBody
import okhttp3.RequestBody
import org.junit.*
import org.junit.Assert.*
import java.io.IOException
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.decodeFromString

@OptIn(ExperimentalCoroutinesApi::class)
class CashEvidenceRecoveryTest {
    @Before fun setup() { Dispatchers.setMain(StandardTestDispatcher()) }
    @After fun teardown() { Dispatchers.resetMain() }
    private fun receipt(input: PendingUpload) = Submission("server", status = "awaiting_audit", kind = "cash_withdrawal_evidence",
        submissionId = input.submissionId, evidence = input.withdrawal!!.let { CashWithdrawalEvidence(it.sourceId, it.unitId, it.date, "unavailable", "archive") })

    @Test fun cancellationEnvelopeDecodesPartialReceiptAndLegacyWithoutInventingEvidence() {
        val json = Json { ignoreUnknownKeys = true }
        val partial = json.decodeFromString<CancelUploadResponse>("""{"submission":{"id":"server","submissionId":"${pending().submissionId}","kind":"cash_withdrawal_evidence","workflow":"deferred_cash_audit_v1","status":"processing","analysis":null,"analysisResult":null,"cancellation":"preserved"}}""")
        assertEquals(pending().submissionId, partial.submission.submissionId)
        assertEquals("preserved", partial.submission.cancellation); assertNull(partial.submission.evidence)
        val legacy = json.decodeFromString<CancelUploadResponse>("""{"submission":{"status":"cancelled"}}""")
        assertEquals("cancelled", legacy.submission.status); assertEquals("purchase_review", legacy.submission.kind)
    }

    @Test fun retriesKeepTheFirstOcrIncludingUnavailableAndTheOriginalCaptureDate() = runTest {
        for (text in listOf("OCR original", null)) {
            val auth = TestAuth(); val queue = MemoryQueue(); val input = pending()
            var reads = 0; var posts = 0
            val sent = mutableListOf<Map<String, String>>()
            val api = object : ApiService by DemoApi() {
                override suspend fun upload(fields: Map<String, RequestBody>, documents: List<MultipartBody.Part>, expectedOwner: String?): UploadResponse {
                    sent += fields.mapValues { (_, body) -> okio.Buffer().also(body::writeTo).readUtf8() }
                    if (++posts == 1) throw IOException("response lost")
                    return UploadResponse(receipt(input))
                }
            }
            val repo = ApiRepository(api, DemoApi(), RuntimeMode(auth), object : ReceiptOcr() {
                override suspend fun read(documents: List<Document>): OcrReading { reads++; return OcrReading(if (reads == 1) text else "OCR changed", text != null) }
            })
            val sync = QueueSync(auth, queue, repo); val uid = auth.current!!.uid
            queue.enqueue(uid, input)
            assertFalse(sync.sync(uid))
            assertNotNull(queue.payload(uid, input.submissionId).ocr)
            queue.enqueue(uid, input) // Reopening/retrying cannot replace the checkpoint with the initial UI copy.
            assertTrue(sync.sync(uid))
            assertEquals(1, reads); assertEquals(2, posts)
            assertEquals(sent.first(), sent.last())
            assertEquals(input.capturedAt, sent.last()["capturedAt"])
            assertEquals(text, sent.last()["ocrText"])
            assertEquals("RECEIVED", queue.rows.value.single().state)
        }
    }
    @Test fun anotherUuidOfTheSameWithdrawalNeverAcknowledgesOrDropsThePhoto() = runTest {
        val auth = TestAuth(); val queue = MemoryQueue(); val input = pending()
        val api = object : ApiService by DemoApi() {
            override suspend fun upload(fields: Map<String, RequestBody>, documents: List<MultipartBody.Part>, expectedOwner: String?) =
                UploadResponse(receipt(input).copy(submissionId = UUID.randomUUID().toString()))
        }
        val sync = QueueSync(auth, queue, repository(auth, api)); val uid = auth.current!!.uid
        queue.enqueue(uid, input); sync.sync(uid)
        assertNull(queue.acknowledged(uid, input.submissionId))
        assertTrue(queue.payload(uid, input.submissionId).receipts.single().bytes.contentEquals(input.receipts.single().bytes))
        assertEquals(input.withdrawal, queue.payload(uid, input.submissionId).withdrawal)
    }
    @Test fun cancelledLostResponseIsReconciledAsReceivedWithoutOpeningPurchaseReview() = runTest {
        val auth = TestAuth(); val queue = MemoryQueue(); val input = pending().copy(ocr = UploadOcr())
        val api = object : ApiService by DemoApi() {
            override suspend fun cancelUpload(request: CancelUpload) = CancelUploadResponse(receipt(input).copy(cancellation = "already_received"))
        }
        val repo = repository(auth, api); val uid = auth.current!!.uid
        queue.enqueue(uid, input)
        val vm = PurchaseViewModel(repo, RuntimeMode(auth), queue, QueueSync(auth, queue, repo), WorkScheduler {})
        runCurrent(); vm.discard(input.submissionId); advanceUntilIdle()
        assertEquals("RECEIVED", queue.rows.value.single().state)
        assertTrue(queue.payload(uid, input.submissionId).receipts.isEmpty())
        assertNotNull(vm.state.value.evidence); assertNull(vm.state.value.review)
        assertTrue(vm.feedback.value.notice!!.contains("já foi recebida"))
    }
    @Test fun pendingCancellationPreservesDocumentsAndAllowsTheSameSubmissionToRetry() = runTest {
        for (status in listOf("processing", "expired")) {
            val auth = TestAuth(); val queue = MemoryQueue(); val input = pending().copy(ocr = UploadOcr())
            val api = object : ApiService by DemoApi() {
                override suspend fun cancelUpload(request: CancelUpload) = CancelUploadResponse(Submission("server", status = status,
                    kind = "cash_withdrawal_evidence", submissionId = input.submissionId, cancellation = "preserved"))
                override suspend fun upload(fields: Map<String, RequestBody>, documents: List<MultipartBody.Part>, expectedOwner: String?) = UploadResponse(receipt(input))
            }
            val uid = auth.current!!.uid; val sync = QueueSync(auth, queue, repository(auth, api))
            queue.enqueue(uid, input)
            assertEquals(UploadDiscardResult.Preserved(status), sync.discard(uid, input.submissionId))
            assertTrue(queue.payload(uid, input.submissionId).receipts.isNotEmpty())
            assertNull(queue.acknowledged(uid, input.submissionId))
            assertTrue(sync.sync(uid))
            assertEquals("RECEIVED", queue.rows.value.single().state)
        }
    }
    @Test fun aLateCancellationCannotDowngradeAReceiptPersistedByAnotherWorker() = runTest {
        val auth = TestAuth(); val queue = MemoryQueue(); val input = pending().copy(ocr = UploadOcr()); val uid = auth.current!!.uid
        val ack = UploadResponse(receipt(input))
        val api = object : ApiService by DemoApi() {
            override suspend fun cancelUpload(request: CancelUpload): CancelUploadResponse {
                queue.markUploaded(uid, input.submissionId, ack)
                return CancelUploadResponse(Submission("server", status = "processing", kind = "cash_withdrawal_evidence",
                    submissionId = input.submissionId, cancellation = "preserved"))
            }
        }
        queue.enqueue(uid, input)
        val result = QueueSync(auth, queue, repository(auth, api)).discard(uid, input.submissionId)
        assertEquals(UploadDiscardResult.Received(ack), result)
        assertEquals(ack, queue.acknowledged(uid, input.submissionId))
        assertEquals("RECEIVED", queue.rows.value.single().state)
    }
    @Test fun aNotFoundCancellationAfterAnAttemptDoesNotProveThatTheServerIsEmpty() = runTest {
        val auth = TestAuth(); val queue = MemoryQueue(); val input = pending().copy(ocr = UploadOcr()); val uid = auth.current!!.uid
        val api = object : ApiService by DemoApi() {
            override suspend fun cancelUpload(request: CancelUpload) = CancelUploadResponse(Submission(status = "not_found"))
        }
        queue.enqueue(uid, input)
        assertEquals(UploadDiscardResult.Preserved("pending"), QueueSync(auth, queue, repository(auth, api)).discard(uid, input.submissionId))
        assertTrue(queue.payload(uid, input.submissionId).receipts.isNotEmpty())
    }
    @Test fun cancellationReceiptFromAnotherUuidCannotReleaseTheOriginalPhoto() = runTest {
        val auth = TestAuth(); val queue = MemoryQueue(); val input = pending().copy(ocr = UploadOcr()); val uid = auth.current!!.uid
        val api = object : ApiService by DemoApi() {
            override suspend fun cancelUpload(request: CancelUpload) = CancelUploadResponse(receipt(input).copy(
                submissionId = UUID.randomUUID().toString(), cancellation = "already_received"))
        }
        queue.enqueue(uid, input)
        assertNotNull(runCatching { QueueSync(auth, queue, repository(auth, api)).discard(uid, input.submissionId) }.exceptionOrNull())
        assertNull(queue.acknowledged(uid, input.submissionId))
        assertTrue(queue.payload(uid, input.submissionId).receipts.isNotEmpty())
    }
}

package com.coalaone.go.ui

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.coalaone.go.data.*
import com.coalaone.go.auth.RuntimeMode
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.net.URI
import java.time.YearMonth
import java.util.UUID
import javax.inject.Inject

/** Strict server action shapes: optional keys are omitted instead of serialized as null. */
internal fun payrollActionPayload(kind: String, competence: String, hash: String, conversation: PayrollConversationSummary?,
    text: String, result: String, operationId: String, rubricCodes: List<String> = emptyList(), summaryId: String? = null): JsonObject {
    require(kind in setOf("sign", "refuse", "open", "message", "close", "confirmSummary", "requestReview", "addRubric"))
    val fields = mutableMapOf<String, kotlinx.serialization.json.JsonElement>(
        "action" to JsonPrimitive(kind), "competence" to JsonPrimitive(competence), "operationId" to JsonPrimitive(operationId))
    if (kind in setOf("sign", "refuse", "open")) fields["expectedPreviewHash"] = JsonPrimitive(hash)
    if (kind == "refuse" || kind == "close") fields["reason"] = JsonPrimitive(text.trim())
    if (kind == "open" || kind == "message" || kind == "requestReview") fields["message"] = JsonPrimitive(text.trim())
    if (kind == "open" && rubricCodes.isNotEmpty()) fields["rubricCodes"] = kotlinx.serialization.json.JsonArray(rubricCodes.distinct().map { JsonPrimitive(it) })
    if (kind == "addRubric") fields["rubricCode"] = JsonPrimitive(requireNotNull(rubricCodes.firstOrNull()))
    if (kind == "confirmSummary" || kind == "requestReview") fields["summaryId"] = JsonPrimitive(requireNotNull(summaryId))
    if (kind in setOf("message", "close", "confirmSummary", "requestReview", "addRubric")) {
        requireNotNull(conversation)
        fields["conversationId"] = JsonPrimitive(conversation.id)
        fields["expectedRevision"] = JsonPrimitive(conversation.revision)
    }
    if (kind == "close") fields["result"] = JsonPrimitive(result)
    return JsonObject(fields)
}
internal fun payrollAllowedLink(link: String): Boolean = runCatching {
    val uri = URI(link)
    uri.scheme == "https" && uri.host in setOf("assina.ae", "painel.autentique.com.br")
        && uri.userInfo == null && uri.fragment == null
}.getOrDefault(false)
internal fun payrollContextActive(owner: String, realUid: String?, viewAs: String?, epochMatches: Boolean, stateOwner: String?) =
    realUid == owner && viewAs == null && epochMatches && stateOwner == owner
internal fun payrollNoticePending(status: String) = status !in setOf("signed", "refused")
internal data class PayrollNoticeSummary(val unsigned: List<String>, val replies: List<String>)
internal fun payrollNoticeSummary(items: List<PayrollNotice>) = PayrollNoticeSummary(
    items.filter { payrollNoticePending(it.signatureStatus) }.map { it.competence },
    items.filter { it.conversationStatus == "awaiting_employee" }.map { it.competence })
internal fun <T> payrollDeliverIfActive(active: () -> Boolean, value: T, onReady: (T) -> Unit): Boolean {
    if (!active()) return false
    onReady(value)
    return true
}
internal fun payrollPdfRelativePath(owner: String, hash: String?, kind: String, cycleId: String?, source: String,
    bytesHash: String): String {
    require(Regex("^[A-Za-z0-9_-]{1,180}$").matches(owner))
    require(Regex("^[a-f0-9]{64}$").matches(bytesHash))
    if (kind == "signed") {
        require(hash != null && Regex("^[a-f0-9]{64}$").matches(hash))
        return "$owner/signed-$hash-$bytesHash.pdf"
    }
    require(cycleId != null && Regex("^[A-Za-z0-9_-]{1,180}$").matches(cycleId))
    require(source in setOf("current", "previous"))
    return "$owner/payment-$cycleId-$source-$bytesHash.pdf"
}

data class PayrollState(val owner: String? = null, val year: Int = YearMonth.now().year,
    val months: List<PayrollMonth> = emptyList(), val nextMonthCursor: String? = null,
    val competence: String? = null, val detail: PayrollDetail? = null,
    val signature: PayrollSignature? = null, val signatureLink: String? = null,
    val conversations: PayrollConversationList? = null,
    val conversation: PayrollConversationDetail? = null, val nextMessageCursor: String? = null,
    val payments: List<PayrollPaymentItem> = emptyList(), val nextPaymentCursor: String? = null,
    val paymentStates: Map<String, PayrollPaymentStatus> = emptyMap(),
    val busy: Boolean = false, val error: String? = null, val notice: String? = null,
    /** Um aviso de resposta do RH pede a conversa já aberta; a tela consome o pedido uma vez. */
    val chatRequested: Boolean = false)
fun PayrollState.visibleFor(owner: String, viewingAs: Boolean): PayrollState =
    takeIf { !viewingAs && it.owner == owner } ?: PayrollState(owner = owner)
data class PayrollHomeNotices(val owner: String? = null, val items: List<PayrollNotice> = emptyList(),
    val hasMore: Boolean = false, val nextCursor: String? = null, val busy: Boolean = false, val error: String? = null, val loaded: Boolean = false)
fun PayrollHomeNotices.visibleFor(owner: String, viewingAs: Boolean): PayrollHomeNotices =
    takeIf { !viewingAs && it.owner == owner } ?: PayrollHomeNotices(owner = owner)

/** Every response is tied to the real UID and the selected month; a late response cannot replace another person's screen. */
@HiltViewModel class PayrollViewModel @Inject constructor(private val repository: ApiRepository,
    private val mode: RuntimeMode, private val viewAsStore: DeveloperViewAsSelectionStore,
    @ApplicationContext private val context: Context) : ViewModel() {
    private val mutable = MutableStateFlow(PayrollState())
    val state = mutable.asStateFlow()
    private val noticeMutable = MutableStateFlow(PayrollHomeNotices())
    val homeNotices = noticeMutable.asStateFlow()
    private var epoch = 0L
    private var noticeGeneration = 0L
    private var viewingAs = false
    private val attempts = mutableMapOf<String, Pair<String, JsonObject>>()
    private val sessionDir get() = File(context.cacheDir, "payroll-session")
    private fun api() = repository.api
    private fun active(owner: String, version: Long, competence: String? = null): Boolean =
        !viewingAs && payrollContextActive(owner, runCatching { mode.identity().uid }.getOrNull(), viewAsStore.current(),
            epoch == version, mutable.value.owner) && (competence == null || mutable.value.competence == competence)
    private fun activeHomeNotices(owner: String, version: Long): Boolean = !viewingAs &&
        payrollContextActive(owner, runCatching { mode.identity().uid }.getOrNull(), viewAsStore.current(),
            noticeGeneration == version, noticeMutable.value.owner)
    fun canOpenPersonalResource(): Boolean = mutable.value.owner?.let { active(it, epoch, mutable.value.competence) } == true
    fun openLink(link: String, onReady: (String) -> Unit) {
        if (payrollAllowedLink(link)) payrollDeliverIfActive(::canOpenPersonalResource, link, onReady)
    }
    fun bind(owner: String, viewAs: Boolean) {
        if (mutable.value.owner == owner && viewingAs == viewAs) return
        epoch++
        noticeGeneration++
        viewingAs = viewAs
        attempts.clear()
        sessionDir.deleteRecursively()
        mutable.value = PayrollState(owner = owner)
        noticeMutable.value = PayrollHomeNotices(owner = owner)
        if (!viewAs) loadYear(YearMonth.now().year)
    }
    fun refreshHomeNotices(more: Boolean = false) {
        val owner = noticeMutable.value.owner ?: return
        if (viewingAs || !payrollContextActive(owner, runCatching { mode.identity().uid }.getOrNull(),
                viewAsStore.current(), true, mutable.value.owner)) return
        val cursor = if (more && noticeMutable.value.hasMore) noticeMutable.value.nextCursor else null
        if (more && cursor == null) return
        val version = ++noticeGeneration
        noticeMutable.value = noticeMutable.value.copy(busy = true, error = null)
        viewModelScope.launch {
            try {
                val page = api().payrollNotices(cursor = cursor, expectedOwner = owner)
                if (activeHomeNotices(owner, version)) noticeMutable.value = noticeMutable.value.copy(
                    items = if (more) (noticeMutable.value.items + page.items).distinctBy { it.competence } else page.items,
                    hasMore = page.hasMore, nextCursor = page.nextCursor, loaded = true)
            } catch (cause: CancellationException) { throw cause }
            catch (cause: Exception) { if (activeHomeNotices(owner, version)) noticeMutable.value = noticeMutable.value.copy(
                error = Errors.classify(Errors.withServerMessage(cause)).message) }
            finally { if (activeHomeNotices(owner, version)) noticeMutable.value = noticeMutable.value.copy(busy = false) }
        }
    }
    fun leaveScreen() {
        val owner = mutable.value.owner
        val year = mutable.value.year
        epoch++
        sessionDir.deleteRecursively()
        if (owner != null && runCatching { mode.identity().uid }.getOrNull() == owner && viewAsStore.current() == null)
            loadYear(year)
    }
    private fun launch(owner: String, competence: String? = null, work: suspend (Long) -> Unit) {
        if (viewingAs || mutable.value.owner != owner) return
        val version = epoch
        mutable.value = mutable.value.copy(busy = true, error = null)
        viewModelScope.launch {
            try { work(version) }
            catch (cause: CancellationException) { throw cause }
            catch (cause: Exception) { if (active(owner, version, competence))
                mutable.value = mutable.value.copy(error = Errors.classify(Errors.withServerMessage(cause)).message) }
            finally { if (active(owner, version, competence)) mutable.value = mutable.value.copy(busy = false) }
        }
    }
    fun loadYear(year: Int, more: Boolean = false) {
        val owner = mutable.value.owner ?: return
        if (viewingAs) return
        if (!more) { epoch++; mutable.value = mutable.value.copy(year = year, months = emptyList(), nextMonthCursor = null,
            competence = null, detail = null, signature = null, conversations = null, conversation = null,
            payments = emptyList(), paymentStates = emptyMap(), notice = null, chatRequested = false) }
        val cursor = if (more) mutable.value.nextMonthCursor else null
        launch(owner) { version ->
            val result = api().payrollMonths(year = year, cursor = cursor, expectedOwner = owner)
            if (active(owner, version) && mutable.value.year == year) mutable.value = mutable.value.copy(
                months = if (more) (mutable.value.months + result.items).distinctBy { it.competence } else result.items,
                nextMonthCursor = result.nextCursor)
        }
    }
    fun chatShown() { mutable.value = mutable.value.copy(chatRequested = false) }
    fun finishingConversation() { mutable.value = mutable.value.copy(notice = payrollNoticeOnFinishing(mutable.value.notice)) }
    fun openMonth(competence: String, chat: Boolean = false) {
        val owner = mutable.value.owner ?: return
        if (viewingAs || !Regex("^20\\d{2}-(0[1-9]|1[0-2])$").matches(competence)) return
        epoch++
        attempts.clear()
        mutable.value = mutable.value.copy(competence = competence, detail = null, signature = null, signatureLink = null,
            conversations = null, conversation = null, payments = emptyList(), nextPaymentCursor = null,
            paymentStates = emptyMap(), error = null, notice = null, chatRequested = chat)
        refreshMonth()
    }
    fun refreshMonth() {
        val owner = mutable.value.owner ?: return
        val competence = mutable.value.competence ?: return
        launch(owner, competence) { version ->
            val detail = api().payrollDetail(competence = competence, expectedOwner = owner)
            if (!active(owner, version, competence)) return@launch
            if (detail.status == "not_available") {
                val payments = api().payrollPayments(competence, expectedOwner = owner)
                if (active(owner, version, competence)) mutable.value = mutable.value.copy(detail = detail,
                    payments = payments.items, nextPaymentCursor = payments.nextCursor,
                    paymentStates = mutable.value.paymentStates.filterKeys { !it.endsWith(":current") })
                return@launch
            }
            val signature = api().payrollSignature(competence, expectedOwner = owner)
            val conversations = api().payrollConversations(competence, expectedOwner = owner)
            val payments = api().payrollPayments(competence, expectedOwner = owner)
            if (active(owner, version, competence)) mutable.value = mutable.value.copy(detail = detail, signature = signature,
                conversations = conversations, payments = payments.items, nextPaymentCursor = payments.nextCursor,
                // A situação da ordem atual é relida depois de cada atualização; a anterior não muda.
                paymentStates = mutable.value.paymentStates.filterKeys { !it.endsWith(":current") })
        }
    }
    fun loadMorePayments() {
        val owner = mutable.value.owner ?: return
        val competence = mutable.value.competence ?: return
        val cursor = mutable.value.nextPaymentCursor ?: return
        launch(owner, competence) { version ->
            val result = api().payrollPayments(competence, cursor = cursor, expectedOwner = owner)
            if (active(owner, version, competence)) mutable.value = mutable.value.copy(
                payments = (mutable.value.payments + result.items).distinctBy { it.cycleId }, nextPaymentCursor = result.nextCursor)
        }
    }
    fun payment(cycleId: String, source: String) {
        val owner = mutable.value.owner ?: return
        val competence = mutable.value.competence ?: return
        launch(owner, competence) { version ->
            val result = api().payrollPayment(competence, cycleId = cycleId, source = source, expectedOwner = owner)
            if (active(owner, version, competence)) mutable.value = mutable.value.copy(paymentStates = mutable.value.paymentStates + ("$cycleId:$source" to result))
        }
    }
    /** Pede o link pessoal e entrega ao navegador somente se for permitido e a tela ainda for da mesma pessoa e mês. */
    fun requestLink(onReady: (String) -> Unit) {
        val owner = mutable.value.owner ?: return
        val competence = mutable.value.competence ?: return
        launch(owner, competence) { version ->
            val result = api().payrollSignature(competence, "link", owner)
            if (!active(owner, version, competence)) return@launch
            val link = result.link?.takeIf(::payrollAllowedLink)
            mutable.value = mutable.value.copy(signatureLink = link,
                notice = if (link == null) "O link pessoal ainda não está disponível. Atualize e tente de novo." else null)
            if (link != null) payrollDeliverIfActive({ active(owner, version, competence) }, link, onReady)
        }
    }
    fun loadMoreConversations() {
        val owner = mutable.value.owner ?: return
        val competence = mutable.value.competence ?: return
        val cursor = mutable.value.conversations?.nextCursor ?: return
        launch(owner, competence) { version ->
            val page = api().payrollConversations(competence, cursor = cursor, expectedOwner = owner)
            if (active(owner, version, competence)) mutable.value = mutable.value.copy(conversations = page.copy(
                items = (mutable.value.conversations?.items.orEmpty() + page.items).distinctBy { it.id }))
        }
    }
    fun conversation(id: String, more: Boolean = false) {
        val owner = mutable.value.owner ?: return
        val competence = mutable.value.competence ?: return
        val cursor = if (more) mutable.value.nextMessageCursor else null
        if (more && cursor == null) return
        launch(owner, competence) { version ->
            val result = api().payrollConversation(competence, id, cursor = cursor, expectedOwner = owner)
            if (active(owner, version, competence)) mutable.value = mutable.value.copy(conversation = result.copy(messages = result.messages.copy(
                items = if (more) (mutable.value.conversation?.messages?.items.orEmpty() + result.messages.items).distinctBy { it.id } else result.messages.items)),
                nextMessageCursor = result.messages.nextCursor)
        }
    }
    fun action(kind: String, text: String = "", result: String = "", onLink: ((String) -> Unit)? = null,
        rubricCodes: List<String> = emptyList(), summaryId: String? = null) {
        val current = mutable.value
        val owner = current.owner ?: return
        val competence = current.competence ?: return
        val hash = current.detail?.previewHash ?: return
        val convo = current.conversation?.conversation
        val key = "$owner:$competence:$hash:$kind:${convo?.id}:${convo?.revision}:$text:$result:$rubricCodes:$summaryId"
        if (kind in setOf("message", "close", "confirmSummary", "requestReview", "addRubric") && convo == null) return
        val body = attempts.getOrPut(key) {
            hash to payrollActionPayload(kind, competence, hash, convo, text, result, UUID.randomUUID().toString(), rubricCodes, summaryId)
        }.second
        launch(owner, competence) { version ->
            val signatureResult = if (kind == "sign" || kind == "refuse") api().payrollSignatureAction(body, owner) else null
            if (signatureResult == null) api().payrollConversationAction(body, owner)
            if (active(owner, version, competence)) {
                val link = signatureResult?.link?.takeIf(::payrollAllowedLink)
                if (kind == "sign" && link != null) {
                    mutable.value = mutable.value.copy(signatureLink = link)
                    if (onLink != null) payrollDeliverIfActive({ active(owner, version, competence) }, link, onLink)
                }
                mutable.value = mutable.value.copy(notice = when (kind) {
                    "sign" -> "Link pessoal solicitado. Assine no provedor para concluir."
                    "refuse" -> "Recusa definitiva registrada."
                    "close" -> "Conversa encerrada com seu resultado."
                    "confirmSummary" -> "Resumo confirmado. A conversa foi encerrada."
                    "addRubric" -> "Rubrica incluída na conversa."
                    else -> PAYROLL_MESSAGE_NOTICE
                })
                // A fresh read verifies the server result; the stable attempt remains for a retry after an uncertain response.
                refreshMonth()
                refreshHomeNotices()
                // Ao abrir uma conversa nova a tela carrega a ativa; reler a anterior traria o histórico errado.
                convo?.id?.takeIf { kind != "open" }?.let { conversation(it) }
            }
        }
    }
    fun download(kind: String, cycleId: String? = null, source: String = "current", onReady: (File) -> Unit) {
        val current = mutable.value
        val owner = current.owner ?: return
        val competence = current.competence ?: return
        val hash = current.detail?.previewHash
        if (kind == "signed" && hash == null) return
        launch(owner, competence) { version ->
            val body = if (kind == "signed") api().payrollSignedPdf(competence, expectedOwner = owner)
                else api().payrollPaymentProof(competence, cycleId = cycleId ?: return@launch, source = source, expectedOwner = owner)
            val bytes = withContext(Dispatchers.IO) { body.bytes() }
            require(bytes.size in 5..(if (kind == "signed") 30 * 1024 * 1024 else 20 * 1024 * 1024)
                && bytes.copyOfRange(0, 5).toString(Charsets.US_ASCII) == "%PDF-") { "Documento PDF inválido." }
            if (!active(owner, version, competence) || kind == "signed" && mutable.value.detail?.previewHash != hash) return@launch
            val digest = java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            val file = withContext(Dispatchers.IO) {
                File(sessionDir, payrollPdfRelativePath(owner, hash, kind, cycleId, source, digest))
                    .apply { parentFile?.mkdirs(); writeBytes(bytes) }
            }
            if (!payrollDeliverIfActive({ active(owner, version, competence) }, file, onReady)) file.delete()
        }
    }
    override fun onCleared() { sessionDir.deleteRecursively(); super.onCleared() }
}

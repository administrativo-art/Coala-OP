package com.coalaone.go.ui

import androidx.lifecycle.viewModelScope
import com.coalaone.go.auth.RuntimeMode
import com.coalaone.go.data.*
import com.coalaone.go.domain.Rules
import com.coalaone.go.offline.*
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.util.UUID
import javax.inject.Inject

data class PendingWithdrawalLink(val purchase: AwaitingPurchase, val withdrawal: Withdrawal)
data class PurchaseState(
    val context: PurchaseContext? = null,
    val withdrawals: Withdrawals? = null,
    val selected: PendingUpload? = null,
    val analysis: ReceiptAnalysis? = null,
    val review: ConfirmPurchase? = null,
    val analysisResult: AnalysisResult? = null,
    val amountMissing: Boolean = false,
    val moneyMissing: Set<String> = emptySet(),
    val edited: Set<String> = emptySet(),
    val supplierLookup: SupplierLookup? = null,
    val reading: Boolean = false,
    val queue: List<QueueRow> = emptyList(),
    val result: PurchaseResult? = null,
    val pendingLink: PendingWithdrawalLink? = null,
    val linkFocusRequest: Int = 0,
    val organizationFilter: String = Rules.ALL_UNITS,
    val groupFilter: String = Rules.ALL_UNITS,
    /** Unit whose withdrawals are open (second step); null on the unit cards. */
    val unitView: String? = null,
    /** Note kept on the phone → the withdrawal it was attached to, so the card can show it. */
    val queueWithdrawals: Map<String, String> = emptyMap(),
)
@HiltViewModel class PurchaseViewModel @Inject constructor(private val repository: ApiRepository, private val mode: RuntimeMode, private val queue: UploadQueue, private val sync: QueueSync, private val scheduler: WorkScheduler) : FeedbackViewModel() {
    private val mutable = MutableStateFlow(PurchaseState())
    val state = mutable.asStateFlow()
    private val ownerUid = mode.identity().uid
    init {
        refresh()
        if (!mode.simulation) viewModelScope.launch { mode.identities.collect { identity ->
            if (identity?.uid != ownerUid) mutable.value = PurchaseState()
        } }
        if (!mode.simulation) viewModelScope.launch {
            val uid = ownerUid
            queue.observe(uid).collect { rows ->
                if (!mode.owns(uid)) return@collect
                val links = rows.mapNotNull { row -> runCatching { queue.payload(uid, row.id).withdrawal?.sourceId }.getOrNull()?.let { row.id to it } }.toMap()
                mutable.update { it.copy(queue = rows, queueWithdrawals = links) }
            }
        }
    }
    fun refresh() = run { mutable.update { it.copy(context = repository.api.purchaseContext(), withdrawals = repository.api.withdrawals()) } }
    fun select(source: String, withdrawal: Withdrawal? = null) {
        val active = mutable.value.pendingLink
        if (active != null) {
            mutable.update { it.copy(linkFocusRequest = it.linkFocusRequest + 1) }
            if (withdrawal?.sourceId != active.withdrawal.sourceId) feedbackMutable.value = Feedback(notice = "Conclua ou cancele a vinculação em andamento antes de iniciar outra compra.")
            return
        }
        mutable.update { it.copy(selected = PendingUpload(UUID.randomUUID().toString(), Instant.now().toString(), "", source, emptyList(), emptyList(), withdrawal), analysis = null, review = null, result = null, pendingLink = null) }
    }
    fun note(value: String) { mutable.update { it.copy(selected = it.selected?.copy(note = value.take(240))) } }
    fun attach(document: Document, proof: Boolean) {
        val selected = mutable.value.selected ?: return
        val documents = if (proof) selected.paymentProofs else selected.receipts
        if (documents.size >= 2) { feedbackMutable.value = Feedback(error = "Escolha até dois arquivos por documento."); return }
        mutable.update { it.copy(selected = if (proof) selected.copy(paymentProofs = documents + document) else selected.copy(receipts = documents + document)) }
    }
    fun remove(index: Int, proof: Boolean) { mutable.update { current -> current.copy(selected = current.selected?.let { upload -> if (proof) upload.copy(paymentProofs = upload.paymentProofs.filterIndexed { i, _ -> i != index }) else upload.copy(receipts = upload.receipts.filterIndexed { i, _ -> i != index }) }) } }
    fun upload() = run {
        val input = mutable.value.selected ?: return@run
        Rules.validateUpload(input)
        mutable.update { it.copy(reading = true) }
        try {
            if (mode.simulation) { showReview(input, repository.upload(input)); return@run }
            val uid = mode.identity().uid
            queue.enqueue(uid, input)
            queue.retry(uid, input.submissionId)
            scheduler.schedule(uid)
            sync.sync(uid)
            if (!mode.owns(uid)) return@run
            val response = queue.acknowledged(uid, input.submissionId)
            if (response == null) {
                val blocked = queue.list(uid).any { it.id == input.submissionId && it.state == "BLOCKED" }
                mutable.update { it.copy(selected = null) }
                feedbackMutable.value = Feedback(notice = if (blocked) "Envio protegido na fila. Abra os documentos pendentes para revisar o erro e corrigir o envio." else "Nota protegida na fila. Volte quando houver conexão para revisar os dados.")
            } else showReview(input, response)
        } finally { mutable.update { it.copy(reading = false) } }
    }
    fun sync() = run("Sincronização concluída; abra os envios recebidos para revisar.") { if (!mode.simulation) { scheduler.schedule(mode.identity().uid); sync.sync(mode.identity().uid) } }
    fun resume(row: QueueRow) = run {
        val uid = ownerUid
        if (!mode.owns(uid)) return@run
        val payload = queue.payload(uid, row.id)
        val response = queue.acknowledged(uid, row.id)
        if (response != null) showReview(payload, response) else mutable.update { it.copy(selected = payload, review = null) }
    }
    private suspend fun showReview(input: PendingUpload, response: UploadResponse) {
        if (!mode.owns(ownerUid)) return
        val analysis = response.submission.analysis ?: ReceiptAnalysis()
        val context = mutable.value.context ?: error("Contexto indisponível")
        val unit = input.withdrawal?.unitId ?: context.units.singleOrNull()?.id.orEmpty()
        val center = context.resultCenters.firstOrNull { it.unitId == unit }?.id.orEmpty()
        val extracted = ConfirmPurchase(input.submissionId, unit, analysis.supplierName.orEmpty(), analysis.supplierTaxId, analysis.purchaseDate.orEmpty(), analysis.amountCents ?: 0, input.fundingSource, analysis.payment?.method?.takeIf { it != "unknown" && input.fundingSource == "company_payment" }, analysis.suggestedAccountId.orEmpty(), center, input.note, analysis.items.map { item -> PurchaseItem(item.description, item.quantity ?: 0.0, item.unit ?: "un", item.unitPriceCents ?: 0, item.totalCents ?: 0, stock = item.productId?.let { StockEntry(it, item.packages ?: 0.0) }, aiTreatment = item.aiTreatment, aiConfidence = item.aiConfidence, aiReason = item.aiReason) }, input.withdrawal?.let { WithdrawalLink(it.sourceId, it.date) })
        val saved = if (mode.simulation) null else queue.draft(ownerUid, input.submissionId)
        if (!mode.owns(ownerUid)) return
        val prior = saved?.review?.let { draft -> draft.copy(items = draft.items.mapIndexed { index, item -> item.copy(localId = saved.itemIds.getOrNull(index) ?: item.localId) }) }
        val review = if (prior == null) extracted else prior.copy(
            supplierName = prior.supplierName.takeIf { "supplierName" in saved?.edited.orEmpty() || it.isNotBlank() } ?: extracted.supplierName,
            supplierTaxId = prior.supplierTaxId.takeIf { "supplierTaxId" in saved?.edited.orEmpty() || !it.isNullOrBlank() } ?: extracted.supplierTaxId,
            purchaseDate = prior.purchaseDate.takeIf { "purchaseDate" in saved?.edited.orEmpty() || it.isNotBlank() } ?: extracted.purchaseDate,
            totalCents = prior.totalCents.takeIf { "totalCents" in saved?.edited.orEmpty() || saved?.amountMissing == false } ?: extracted.totalCents,
            accountPlanId = prior.accountPlanId.takeIf { "accountPlanId" in saved?.edited.orEmpty() || it.isNotBlank() } ?: extracted.accountPlanId,
            items = prior.items.takeIf { "items" in saved?.edited.orEmpty() || it.isNotEmpty() } ?: extracted.items,
        )
        val amountMissing = if ("totalCents" in saved?.edited.orEmpty()) false else analysis.amountCents == null && saved?.amountMissing != false
        val moneyMissing = saved?.moneyMissing ?: extracted.items.flatMapIndexed { index, item -> listOfNotNull(
            "${item.localId}:price".takeIf { analysis.items.getOrNull(index)?.unitPriceCents == null },
            "${item.localId}:total".takeIf { analysis.items.getOrNull(index)?.totalCents == null },
        ) }.toSet()
        mutable.update { it.copy(selected = input, analysis = analysis, analysisResult = response.submission.analysisResult, review = review, amountMissing = amountMissing, moneyMissing = moneyMissing, edited = saved?.edited.orEmpty(), supplierLookup = null) }
        if (!mode.simulation) queue.saveDraft(ownerUid, input.submissionId, ReviewDraft(review, saved?.edited.orEmpty(), amountMissing, moneyMissing))
        lookup(review.supplierTaxId)
    }
    fun review(value: ConfirmPurchase) {
        val old = mutable.value.review ?: return
        val changed = buildSet {
            if (old.supplierName != value.supplierName) add("supplierName")
            if (old.supplierTaxId != value.supplierTaxId) add("supplierTaxId")
            if (old.purchaseDate != value.purchaseDate) add("purchaseDate")
            if (old.totalCents != value.totalCents) add("totalCents")
            if (old.accountPlanId != value.accountPlanId) add("accountPlanId")
            if (old.items != value.items) add("items")
        }
        val corrected = if (old.supplierTaxId != value.supplierTaxId) value.copy(supplierEntityId = null) else value
        val itemIds = corrected.items.map { it.localId }.toSet()
        val newIds = itemIds - old.items.map { it.localId }.toSet()
        mutable.update { it.copy(review = corrected, edited = it.edited + changed, amountMissing = if ("totalCents" in changed) false else it.amountMissing,
            moneyMissing = it.moneyMissing.filter { key -> itemIds.any { id -> key.startsWith("$id:") } }.toSet() + newIds.flatMap { id -> listOf("$id:price", "$id:total") },
            supplierLookup = if ("supplierTaxId" in changed) null else it.supplierLookup) }
        viewModelScope.launch { if (!mode.simulation && mode.owns(ownerUid)) queue.saveDraft(ownerUid, corrected.submissionId, ReviewDraft(corrected, mutable.value.edited, mutable.value.amountMissing, mutable.value.moneyMissing)) }
        if ("supplierTaxId" in changed) lookup(corrected.supplierTaxId)
    }
    private fun lookup(cnpj: String?) {
        val digits = cnpj?.filter(Char::isDigit) ?: return
        if (digits.length != 14) return
        viewModelScope.launch {
            kotlinx.coroutines.delay(400)
            val result = try { repository.api.supplierByCnpj(digits) }
                catch (failure: retrofit2.HttpException) { SupplierLookup(if (failure.code() == 403) "denied" else "unavailable") }
                catch (_: Exception) { SupplierLookup("unavailable") }
            mutable.update { current -> if (mode.owns(ownerUid) && current.review?.supplierTaxId == digits) current.copy(supplierLookup = result) else current }
        }
    }
    fun chooseSupplier(entity: SupplierMatch) { mutable.value.review?.let { current ->
        if (entity.document.filter(Char::isDigit) == current.supplierTaxId) review(current.copy(supplierEntityId = entity.id))
    } }
    fun setTotal(cents: Long?) {
        val current = mutable.value.review ?: return
        review(current.copy(totalCents = cents ?: 0))
        mutable.update { it.copy(amountMissing = cents == null, edited = it.edited + "totalCents") }
        viewModelScope.launch { if (!mode.simulation && mode.owns(ownerUid)) queue.saveDraft(ownerUid, current.submissionId, ReviewDraft(mutable.value.review ?: return@launch, mutable.value.edited, cents == null, mutable.value.moneyMissing)) }
    }
    fun setItemMoneyMissing(key: String, missing: Boolean) {
        mutable.update { it.copy(moneyMissing = if (missing) it.moneyMissing + key else it.moneyMissing - key) }
        val current = mutable.value.review ?: return
        viewModelScope.launch { if (!mode.simulation && mode.owns(ownerUid)) queue.saveDraft(ownerUid, current.submissionId, ReviewDraft(current, mutable.value.edited, mutable.value.amountMissing, mutable.value.moneyMissing)) }
    }
    fun leaveReview() { mutable.update { it.copy(selected = null, review = null, analysis = null) } }
    fun confirm() = run("Compra confirmada.") {
        val current = mutable.value; val input = current.review ?: return@run
        require(!current.amountMissing && current.moneyMissing.isEmpty()) { "Preencha os valores da nota e dos itens." }
        val withdrawal = current.selected?.withdrawal
        require(withdrawal == null || input.unitId == withdrawal.unitId && input.totalCents <= withdrawal.amountCents) { "A unidade e o valor devem corresponder à sangria escolhida." }
        var result = repository.confirm(input)
        if (result.purchase.stockEntry == "pending") result = repository.confirm(input)
        if (!mode.simulation) queue.confirmed(mode.identity().uid, input.submissionId, result)
        mutable.update { it.copy(selected = null, review = null, analysis = null, result = result.purchase) }
    }
    fun prepareLink(purchase: AwaitingPurchase, withdrawal: Withdrawal) {
        val active = mutable.value.pendingLink
        if (active != null && (active.purchase.id != purchase.id || active.withdrawal.sourceId != withdrawal.sourceId)) {
            mutable.update { it.copy(linkFocusRequest = it.linkFocusRequest + 1) }
            feedbackMutable.value = Feedback(notice = "Já existe uma vinculação em andamento. Retome ou cancele antes de escolher outra.")
            return
        }
        mutable.update { it.copy(pendingLink = PendingWithdrawalLink(purchase, withdrawal), linkFocusRequest = it.linkFocusRequest + 1, unitView = withdrawal.unitId) }
    }
    fun resumeLink() { if (mutable.value.pendingLink != null) mutable.update { it.copy(linkFocusRequest = it.linkFocusRequest + 1) } }
    fun cancelLink() { mutable.update { it.copy(pendingLink = null) } }
    fun filterOrganization(id: String) { mutable.update { it.copy(organizationFilter = id, groupFilter = Rules.ALL_UNITS) } }
    fun filterGroup(id: String) { mutable.update { it.copy(groupFilter = id) } }
    fun openUnit(unitId: String) { mutable.update { it.copy(unitView = unitId, result = null) } }
    fun closeUnit() { mutable.update { it.copy(unitView = null) } }
    /** Gives up a note that was sent or kept but never confirmed: the server discards it, then the phone. */
    fun discard(submissionId: String) = run("Nota cancelada. A sangria está livre para outra nota.") {
        if (mode.simulation) repository.cancelUpload(submissionId) else sync.discard(mode.identity().uid, submissionId)
        mutable.update { current ->
            if (current.selected?.submissionId == submissionId) current.copy(selected = null, review = null, analysis = null) else current
        }
    }
    /** The choice saved on this phone, applied once the units are known; a stale one opens on everything. */
    fun restoreFilter(organizationId: String, groupId: String) {
        val units = mutable.value.context?.units ?: return
        val (organization, group) = Rules.restorePurchaseScope(units, organizationId, groupId)
        mutable.update { it.copy(organizationFilter = organization, groupFilter = group) }
    }
    fun link() = run("Compra conciliada com a sangria.") {
        val selection = mutable.value.pendingLink ?: return@run
        require(selection.purchase.unitId == selection.withdrawal.unitId) { "A sangria deve ser da mesma unidade." }
        repository.api.link(LinkWithdrawal(selection.purchase.id, WithdrawalLink(selection.withdrawal.sourceId, selection.withdrawal.date)))
        mutable.update { it.copy(withdrawals = repository.api.withdrawals(), pendingLink = null) }
    }
}

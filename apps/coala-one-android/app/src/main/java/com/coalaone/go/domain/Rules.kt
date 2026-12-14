package com.coalaone.go.domain

import com.coalaone.go.data.*
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.DayOfWeek
import java.time.temporal.TemporalAdjusters
import java.util.UUID

object Rules {
    /** Choice of the unit switcher that stands for every unit; no real unit id can be this value. */
    const val ALL_UNITS = "*"
    /** "Todas as unidades" is offered only when there is more than one unit to put side by side. */
    fun unitChoices(units: List<Pair<String, String>>) = if (units.size > 1) listOf(ALL_UNITS to "Todas as unidades") + units else units
    const val NO_ORGANIZATION = "__no_organization__"
    const val NO_GROUP = "__no_group__"
    private fun organizationKey(unit: UnitRef) = unit.organizationId ?: NO_ORGANIZATION
    private fun groupKey(unit: UnitRef) = unit.groupId ?: NO_GROUP
    private fun sortedScope(values: Map<String, String>, fallback: String) = values.entries.sortedWith(compareBy<Map.Entry<String, String>> { it.key == fallback }.thenBy { it.value }).map { it.key to it.value }
    /** Organization and group of the unit a withdrawal belongs to; null for a unit missing from the context. */
    fun purchaseScope(units: List<UnitRef>, unitId: String) = units.firstOrNull { it.id == unitId }?.let { organizationKey(it) to groupKey(it) }
    private fun inScope(unit: UnitRef, organizationId: String, groupId: String) =
        (organizationId == ALL_UNITS || organizationKey(unit) == organizationId) && (groupId == ALL_UNITS || groupKey(unit) == groupId)
    /** Every organization or group of the accessible units; the counts live on the unit cards, not here. */
    private fun scopeChoices(units: List<UnitRef>, all: String, fallbackName: String, fallback: String, key: (UnitRef) -> String, name: (UnitRef) -> String?) =
        listOf(ALL_UNITS to all) + sortedScope(units.associate { key(it) to (name(it) ?: fallbackName) }, fallback)
    fun purchaseOrganizationChoices(units: List<UnitRef>) =
        scopeChoices(units, "Todas as organizações", "Sem organização", NO_ORGANIZATION, ::organizationKey) { it.organizationName }
    fun purchaseGroupChoices(units: List<UnitRef>, organizationId: String) =
        scopeChoices(units.filter { inScope(it, organizationId, ALL_UNITS) }, "Todos", "Sem grupo", NO_GROUP, ::groupKey) { it.groupName }
    /** First step of Compra local: one card per unit that has withdrawals waiting, with how many, by name. */
    fun purchaseUnitCards(withdrawals: List<Withdrawal>): List<Triple<String, String, Int>> =
        withdrawals.groupBy { it.unitId }.map { (id, rows) -> Triple(id, rows.first().unitName, rows.size) }.sortedBy { it.second }
    /** A unit the context does not know only shows with no filter, so a withdrawal is never hidden for good. */
    fun inPurchaseScope(units: List<UnitRef>, unitId: String, organizationId: String, groupId: String): Boolean {
        val unit = units.firstOrNull { it.id == unitId } ?: return organizationId == ALL_UNITS && groupId == ALL_UNITS
        return inScope(unit, organizationId, groupId)
    }
    fun filterWithdrawals(withdrawals: List<Withdrawal>, units: List<UnitRef>, organizationId: String, groupId: String) =
        withdrawals.filter { inPurchaseScope(units, it.unitId, organizationId, groupId) }
    /** A saved choice whose organization or group no longer exists falls back to everything. */
    fun restorePurchaseScope(units: List<UnitRef>, organizationId: String, groupId: String): Pair<String, String> {
        val organization = organizationId.takeIf { it == ALL_UNITS || units.any { unit -> organizationKey(unit) == it } } ?: return ALL_UNITS to ALL_UNITS
        val group = groupId.takeIf { it == ALL_UNITS || units.any { unit -> inScope(unit, organization, ALL_UNITS) && groupKey(unit) == it } } ?: ALL_UNITS
        return organization to group
    }
    fun quantity(value: String): Double = value.trim().replace(".", "").replace(',', '.').toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0 } ?: 0.0
    fun quantityText(value: Double): String = BigDecimal.valueOf(value).setScale(3, java.math.RoundingMode.HALF_UP).stripTrailingZeros().toPlainString().replace('.', ',')
    fun cents(value: String): Long? = runCatching { BigDecimal(value.trim().replace(".", "").replace(',', '.')).movePointRight(2).longValueExact() }.getOrNull()
    fun changed(draft: CountDraft) = quantity(draft.exit) > 0 || quantity(draft.entry) > 0
    fun countQuantityText(value: Double): String = BigDecimal.valueOf(value).setScale(9, java.math.RoundingMode.HALF_UP).stripTrailingZeros().toPlainString().replace('.', ',')
    fun draft(item: CountItem) = CountDraft(if (item.exitQuantity > 0) countQuantityText(item.exitQuantity) else "", item.exitReason, item.exitNotes, if (item.entryQuantity > 0) countQuantityText(item.entryQuantity) else "", item.entryNotes)
    fun merge(session: CountSession, local: StoredCountDraft?): Map<String, CountDraft> {
        val server = session.items.associate { it.lotId to draft(it) }
        if (!session.editable) return server
        if (local?.quantityContractVersion != null && local.quantityContractVersion != session.quantityContractVersion) return server
        val known = local?.drafts?.filterKeys { it in server } ?: emptyMap()
        val time = runCatching { Instant.parse(session.updatedAt).toEpochMilli() }.getOrNull()
        return if (known.isNotEmpty() && (time == null || local!!.savedAt > time)) server + known else server
    }
    fun countRequest(session: CountSession, drafts: Map<String, CountDraft>, complete: Boolean): SaveCountRequest {
        require(session.editable && session.quantityContractVersion == 2) { session.reviewMessage ?: "Atualize ou revise esta contagem antes de salvar; a medida anterior não é segura." }
        val entries = session.items.mapNotNull { item ->
            val draft = drafts[item.lotId] ?: return@mapNotNull null
            if (!changed(draft)) return@mapNotNull null
            require(item.systemQuantity - quantity(draft.exit) + quantity(draft.entry) >= -0.000001) { "${item.productName}: a quantidade final não pode ser negativa." }
            require(draft.reason != "SAIDA_DESCARTE_OUTROS" || draft.exitNotes.trim().length >= 3) { "Explique o motivo Outros." }
            require(draft.exitNotes.length <= 240 && draft.entryNotes.length <= 240) { "Observação muito longa." }
            CountEntry(item.lotId, quantity(draft.exit), draft.reason, draft.exitNotes.trim(), quantity(draft.entry), draft.entryNotes.trim())
        }
        return SaveCountRequest(session.id, entries, complete)
    }
    fun receiptKey(row: RepositionRow) = "${row.baseProductId}:${row.lotId}"
    fun receipt(activity: Reposition, drafts: Map<String, Pair<String, String>>): ReceiveRequest {
        require(drafts.keys == activity.rows.map(::receiptKey).toSet()) { "Confira todos os lotes enviados." }
        return ReceiveRequest(activity.id, activity.rows.map { row ->
            val (text, notes) = drafts.getValue(receiptKey(row))
            require(text.isNotBlank()) { "Informe a quantidade recebida (0 se não chegou)." }
            val received = quantity(text)
            require(received == row.sentQuantity || notes.trim().length >= 3) { "Explique a divergência no lote ${row.lotNumber}." }
            require(notes.length <= 240) { "Observação muito longa." }
            ReceiptRow(row.baseProductId, row.lotId, received, notes.trim())
        })
    }
    fun validateUpload(upload: PendingUpload) {
        UUID.fromString(upload.submissionId)
        Instant.parse(upload.capturedAt)
        require(upload.receipts.size in 1..2 && upload.paymentProofs.size <= 2) { "Escolha até duas imagens por documento." }
        require(upload.fundingSource in listOf("cash_withdrawal", "company_payment"))
        require(upload.fundingSource != "cash_withdrawal" || upload.paymentProofs.isEmpty()) { "Compra por sangria não usa comprovante." }
        if (upload.fundingSource == "cash_withdrawal") {
            val withdrawal = requireNotNull(upload.withdrawal) { "Selecione a sangria antes de anexar a nota." }
            require(withdrawal.sourceId.matches(Regex("[a-f0-9]{64}")) && withdrawal.unitId.isNotBlank()
                && runCatching { LocalDate.parse(withdrawal.date) }.isSuccess) { "Atualize a lista e selecione uma sangria válida." }
            require(upload.receipts.size == 1 && upload.receipts.single().mimeType in listOf("image/jpeg", "image/png", "image/webp")) { "Envie uma foto JPG, PNG ou WEBP para esta sangria." }
        }
        require(upload.note.length <= 240) { "Observação: máximo de 240 caracteres." }
        val documents = upload.receipts + upload.paymentProofs
        require(documents.all { it.bytes.isNotEmpty() && it.bytes.size <= 15 * 1024 * 1024 && it.mimeType in listOf("image/jpeg", "image/png", "image/webp", "application/pdf") }) { "Documento inválido ou maior que 15 MB." }
        require(documents.sumOf { it.bytes.size.toLong() } <= 25 * 1024 * 1024) { "Os documentos ultrapassam 25 MB." }
        require(documents.map { java.security.MessageDigest.getInstance("SHA-256").digest(it.bytes).toList() }.distinct().size == documents.size) { "Não repita o mesmo documento." }
    }
    /** Receipt-only acknowledgement must prove that the original belongs to this exact withdrawal. */
    fun validateEvidenceAcknowledgement(upload: PendingUpload, response: UploadResponse) {
        val submission = response.submission
        val evidence = submission.evidence
        val withdrawal = upload.withdrawal
        require(upload.fundingSource == "cash_withdrawal" && withdrawal != null
            && submission.submissionId == upload.submissionId
            && submission.kind == "cash_withdrawal_evidence" && submission.status == "awaiting_audit"
            && evidence != null && evidence.sourceId == withdrawal.sourceId && evidence.unitId == withdrawal.unitId
            && evidence.businessDate == withdrawal.date && evidence.archiveDocumentId.isNotBlank()
            && submission.analysis == null && submission.analysisResult == null) { "Recebimento não confirmado para esta sangria. A foto permanece na fila." }
    }
    fun validatePurchase(input: ConfirmPurchase) {
        UUID.fromString(input.submissionId)
        require(runCatching { LocalDate.parse(input.purchaseDate) }.isSuccess) { "Informe uma data de compra válida." }
        require(input.unitId.isNotBlank() && input.accountPlanId.isNotBlank() && input.resultCenterId.isNotBlank()) { "Escolha unidade, categoria e centro de resultado." }
        require(input.supplierName.trim().length in 2..240) { "Informe o fornecedor." }
        require(input.supplierTaxId == null || input.supplierTaxId.matches(Regex("\\d{14}"))) { "CNPJ deve conter 14 dígitos." }
        require(input.totalCents > 0 && input.items.isNotEmpty() && input.items.sumOf { it.totalCents } == input.totalCents) { "A soma dos itens deve ser igual ao total da compra." }
        require(input.items.all { it.description.trim().length in 1..180 && it.quantity > 0 && it.unit.isNotBlank() && it.unitPriceCents >= 0 && it.totalCents > 0 }) { "Revise os itens da compra." }
        require(input.items.all { it.stock == null || it.stock.quantity > 0 && it.stock.productId.isNotBlank() && (it.stock.expiryDate == null || runCatching { LocalDate.parse(it.stock.expiryDate) }.isSuccess) }) { "Revise os itens de estoque." }
        require(input.fundingSource in listOf("cash_withdrawal", "company_payment"))
        require(if (input.fundingSource == "company_payment") input.companyPaymentMethod in listOf("pix", "card_credit", "card_debit", "cash", "boleto", "term") && input.withdrawal == null else input.companyPaymentMethod == null) { "Revise a origem e o método de pagamento." }
    }
    fun pairingCode(text: String): String? {
        val code = Regex("^COALA-SIGNAGE:([A-Za-z0-9]{8})$", RegexOption.IGNORE_CASE).matchEntire(text.trim())?.groupValues?.get(1)?.uppercase() ?: text.trim().uppercase()
        return code.takeIf { it.matches(Regex("[A-HJ-NP-Z2-9]{8}")) }
    }
    fun week(date: LocalDate) = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).let { monday -> (0..6).map { monday.plusDays(it.toLong()) } }
    fun updateRequired(release: Release?, installed: Int) = release != null && installed > 0 && installed < release.minVersionCode
}

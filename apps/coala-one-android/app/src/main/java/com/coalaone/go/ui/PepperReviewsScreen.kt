package com.coalaone.go.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.coalaone.go.data.ApiRepository
import com.coalaone.go.data.PepperAllocation
import com.coalaone.go.data.PepperAmountAnswer
import com.coalaone.go.data.PepperAmountReply
import com.coalaone.go.data.PepperReview
import com.coalaone.go.data.PepperReviewAnswer
import com.coalaone.go.data.PepperReviewReply
import com.coalaone.go.data.PepperReviewResult
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

@HiltViewModel
class PepperReviewsViewModel @Inject constructor(
    private val repository: ApiRepository, private val saved: SavedStateHandle,
) : FeedbackViewModel() {
    private val reviewsMutable = MutableStateFlow<List<PepperReview>>(emptyList())
    val reviews = reviewsMutable.asStateFlow()
    private val noticeMutable = MutableStateFlow<String?>(null)
    val notice = noticeMutable.asStateFlow()
    val preparedPayment = saved.getStateFlow<String?>("preparedPayment", null)
    private val documentMutable = MutableStateFlow<ByteArray?>(null)
    val document = documentMutable.asStateFlow()

    fun refresh() = run { reviewsMutable.value = repository.api.pepperReviews().reviews }
    fun openDocument(review: PepperReview) = run {
        documentMutable.value = repository.api.pepperReviewDocument(review.id, review.version).use { it.bytes() }
    }

    fun closeDocument() { documentMutable.value = null }

    fun answer(review: PepperReview, allocation: List<PepperAllocation>) = run {
        val result = repository.api.answerPepperReview(PepperReviewReply(review.id, PepperReviewAnswer(review.version, allocation)))
        finishReview(review, result, "Rateio salvo.")
    }

    fun answerAmount(review: PepperReview, answer: PepperAmountAnswer) = run {
        val result = repository.api.answerPepperAmount(PepperAmountReply(review.id, answer))
        finishReview(review, result, "Boleto confirmado.")
    }

    private fun finishReview(review: PepperReview, result: PepperReviewResult, confirmation: String) {
        reviewsMutable.value = reviewsMutable.value.filterNot { it.id == review.id }
        if (result.status == "prepared") {
            saved["preparedPayment"] = result.paymentRequestId
            noticeMutable.value = "$confirmation Pagamento pronto para autorização."
        } else {
            noticeMutable.value = "$confirmation A Pepper ainda está preparando o pagamento."
        }
    }

    fun closePreparedPayment() {
        saved["preparedPayment"] = null
        noticeMutable.value = null
    }
}

internal fun pepperPercentageBasisPoints(value: String): Int? {
    val input = value.trim()
    if (!Regex("^\\d{1,3}([,.]\\d{1,2})?$").matches(input)) return null
    return input.replace(',', '.').toBigDecimal().movePointRight(2).toInt().takeIf { it in 1..10_000 }
}

@Composable
internal fun PepperReviewsScreen(
    vm: PepperReviewsViewModel, paymentsVm: PaymentsViewModel, focus: String?,
    onBack: () -> Unit, onOpenPayments: () -> Unit,
) {
    val reviews by vm.reviews.collectAsStateWithLifecycle()
    val feedback by vm.feedback.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    val pdf by vm.document.collectAsStateWithLifecycle()
    val prepared by vm.preparedPayment.collectAsStateWithLifecycle()
    val order = prepared
    if (order != null) {
        PaymentsScreen(paymentsVm, {
            vm.closePreparedPayment()
            if (reviews.isEmpty()) onBack()
        }, initialPaymentId = order)
        return
    }
    LaunchedEffect(vm) { vm.refresh() }
    Page("Pendências da Caixa", feedback, onBack = onBack, onRefresh = { vm.refresh() }) {
        notice?.let {
            CardBlock {
                Text(it, style = MaterialTheme.typography.bodyMedium)
                Action("Ver pagamentos", secondary = true, onClick = onOpenPayments)
            }
        }
        if (reviews.isEmpty() && notice == null && !feedback.busy && feedback.error == null) {
            Text("Nenhuma cobrança aguarda sua resposta.", style = MaterialTheme.typography.bodyMedium)
        }
        reviews.sortedBy { it.id != focus }.forEach { review ->
            key(review.id, review.version) {
            val fields = remember(review.id, review.version) { mutableStateMapOf<String, String>() }
            val allocation = review.centers.mapNotNull { center ->
                pepperPercentageBasisPoints(fields[center.id].orEmpty())?.let { PepperAllocation(center.id, it) }
            }
            val valid = allocation.size >= 2 && allocation.sumOf { it.percentageBasisPoints } == 10_000
                && fields.values.none { it.isNotBlank() && pepperPercentageBasisPoints(it) == null }
            CardBlock {
                Text(review.description, style = MaterialTheme.typography.titleMedium)
                paymentCompetence(review.competence)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                if (review.amount != null) {
                    if (review.amount.documentAvailable) {
                        Action("Ver boleto arquivado", busy = feedback.busy) { vm.openDocument(review) }
                    }
                    PepperAmountFields(review, feedback.busy) { vm.answerAmount(review, it) }
                } else {
                    Text("Quais centros e percentuais compõem o rateio?", style = MaterialTheme.typography.bodyMedium)
                    review.centers.forEach { center ->
                        OutlinedTextField(
                            value = fields[center.id].orEmpty(),
                            onValueChange = { fields[center.id] = it.take(6) },
                            label = { Text(center.name) },
                            suffix = { Text("%") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                            enabled = !feedback.busy,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        )
                    }
                    Action("Confirmar rateio", busy = feedback.busy, enabled = valid) { vm.answer(review, allocation) }
                }
            }
            }
        }
    }
    pdf?.let { bytes ->
        androidx.compose.ui.window.Dialog(onDismissRequest = vm::closeDocument,
            properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false)) {
            Page("Boleto arquivado", feedback, onBack = vm::closeDocument) { PaymentPdf(bytes) }
        }
    }
}

@Composable
private fun PepperAmountFields(review: PepperReview, busy: Boolean, onConfirm: (PepperAmountAnswer) -> Unit) {
    val amount = review.amount ?: return
    var fixed by remember(review.id, review.version) { mutableStateOf<Long?>(null) }
    var variable by remember(review.id, review.version) { mutableStateOf<Long?>(null) }
    var futureFrom by remember(review.id, review.version) { mutableStateOf("") }
    var futureEvidence by remember(review.id, review.version) { mutableStateOf("") }
    var identityEvidence by remember(review.id, review.version) { mutableStateOf("") }
    val before = amount.current.fixedCents + amount.current.variableCents
    Text("Boleto ${money(amount.billedCents)} · vence ${fullDate(amount.dueDate)}")
    Text("Provisão ${money(before)} · diferença ${money(amount.billedCents - before)}")
    val expectedIdentity = amount.expectedIdentityKind
    if (expectedIdentity != null) {
        amount.expectedIdentityText?.let { Text("Referência esperada no boleto · $it") }
        Choices("O que confirma que o boleto é desta despesa?", listOf(
            "unit_on_document" to "Unidade ou imóvel no boleto",
            "contract_on_document" to "Contrato no boleto",
            "payer_on_document" to "Pagador no boleto",
        ).filter { it.first == expectedIdentity }, identityEvidence, !busy) { identityEvidence = it }
    }
    Text("Confirme os componentes deste boleto", style = MaterialTheme.typography.titleSmall)
    if (amount.documentComponents.isNotEmpty()) {
        amount.documentComponents.forEach { component -> Text("${component.label} · ${money(component.cents)}") }
        val complete = amount.documentComponents.size >= 2 && amount.documentComponents.all { it.cents > 0 }
            && amount.documentComponents.sumOf { it.cents } == amount.billedCents
        Action("Confirmar este boleto", busy = busy, enabled = complete && (expectedIdentity == null || identityEvidence == expectedIdentity)) {
            onConfirm(PepperAmountAnswer(
                review.version, amount.documentComponents[0].cents, amount.documentComponents[1].cents,
                identityEvidence = identityEvidence.takeIf { it.isNotBlank() }, documentComponentsConfirmed = true,
            ))
        }
        return
    }
    PepperMoneyField(review.version, "${amount.fixedLabel} · previsto ${money(amount.current.fixedCents)}", busy) {
        fixed = it
        if (it == amount.current.fixedCents || it == null) futureFrom = ""
    }
    PepperMoneyField(review.version, "${amount.variableLabel} · previsto ${money(amount.current.variableCents)}", busy) { variable = it }
    val fixedCents = fixed
    val variableCents = variable
    val registered = amount.registeredAdjustment?.takeIf { it.competence == futureFrom && it.fixedCents == fixedCents }
    val canExtend = fixedCents != null && fixedCents != amount.current.fixedCents && amount.future.isNotEmpty()
    if (canExtend) {
        val choices = listOf("" to "Apenas este boleto") + amount.future.map { row ->
            row.competence to "A partir de ${paymentCompetence(row.competence) ?: row.competence}"
        }
        Choices("Aplicar o reajuste de ${amount.fixedLabel}", choices, futureFrom, !busy) {
            futureFrom = it
            futureEvidence = ""
        }
        if (futureFrom.isNotBlank()) {
            val sources = listOf("itemized_bill" to "Boleto discriminado") + listOfNotNull(
                registered?.let { "contract_or_notice" to "Documento aprovado ${it.reference}" },
            )
            Choices("Em qual documento você confirmou o reajuste?", sources, futureEvidence, !busy) { futureEvidence = it }
            Text("Confira as provisões em aberto que serão ajustadas")
            amount.future.filter { it.competence >= futureFrom }.forEach { row ->
                val month = paymentCompetence(row.competence) ?: row.competence
                Text("$month · ${money(row.fixedCents + row.variableCents)} → ${money(fixedCents + row.variableCents)}")
            }
        }
    }
    val matches = fixedCents != null && fixedCents > 0 && variableCents != null && variableCents > 0
        && fixedCents + variableCents == amount.billedCents
    if (fixedCents != null && variableCents != null && !matches) Text("A soma dos componentes deve coincidir com o boleto.")
    val label = if (futureFrom.isBlank()) "Confirmar este boleto" else "Confirmar boleto e provisões"
    val evidenceReady = futureFrom.isBlank() || futureEvidence == "itemized_bill" || (futureEvidence == "contract_or_notice" && registered != null)
    Action(label, busy = busy, enabled = matches && evidenceReady && (expectedIdentity == null || identityEvidence == expectedIdentity)) {
        if (fixedCents != null && variableCents != null) {
            val from = futureFrom.takeIf { canExtend && it.isNotBlank() }
            onConfirm(PepperAmountAnswer(review.version, fixedCents, variableCents, from,
                futureEvidence.takeIf { from != null }, identityEvidence.takeIf { it.isNotBlank() },
                registered?.reference.takeIf { from != null && futureEvidence == "contract_or_notice" }))
        }
    }
}

internal fun pepperMoneyInput(text: String, cursor: Int): Pair<Long?, TextFieldValue>? {
    val (cents, rendered) = moneyEntryAfterInput(text) ?: return null
    if (cents == null) return null to TextFieldValue("")
    if (cents > 100_000_000) return null
    val before = text.take(cursor)
    val decimal = rendered.indexOf(',').let { if (it < 0) rendered.length else it }
    val position = if (',' in before) {
        (decimal + 1 + before.substringAfter(',').count(Char::isDigit)).coerceAtMost(rendered.length)
    } else {
        val rightDigits = text.takeWhile { it != ',' }.drop(cursor).count(Char::isDigit)
        val digits = rendered.take(decimal).indices.filter { rendered[it].isDigit() }
        digits.getOrNull(digits.lastIndex - rightDigits)?.plus(1) ?: digits.firstOrNull() ?: decimal
    }
    return cents to TextFieldValue(rendered, TextRange(position))
}

@Composable
private fun PepperMoneyField(version: Int, label: String, busy: Boolean, onChange: (Long?) -> Unit) {
    var entry by remember(version) { mutableStateOf(TextFieldValue()) }
    OutlinedTextField(entry, onValueChange = { value ->
        if (entry.text == value.text) {
            entry = value
        } else {
            pepperMoneyInput(value.text, value.selection.start)?.let { (cents, formatted) ->
                entry = formatted
                onChange(cents)
            }
        }
    }, label = { Text(label) }, modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
}

package com.coalaone.go.ui

import com.coalaone.go.data.ApiRepository
import com.coalaone.go.data.AppFailure
import com.coalaone.go.data.ErrorCategory
import com.coalaone.go.data.PaymentBankCheck
import com.coalaone.go.data.Errors
import com.coalaone.go.data.PaymentItem
import com.coalaone.go.data.LinkedPaymentExpense
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlin.coroutines.cancellation.CancellationException
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okio.BufferedSink
import kotlinx.coroutines.flow.asStateFlow
import java.text.NumberFormat
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import javax.inject.Inject

fun paymentMoney(value: Double): String = NumberFormat.getCurrencyInstance(Locale.forLanguageTag("pt-BR")).format(value)

private fun paymentDate(value: String?): String? = value?.takeIf { it.length >= 10 }?.let { "${it.substring(8, 10)}/${it.substring(5, 7)}/${it.substring(0, 4)}" }

fun paymentTitle(item: PaymentItem): String = item.payeeName?.takeIf { it.isNotBlank() }
    ?: if (item.rail == "barcode") "Nome não consta no boleto" else item.description.ifBlank { "Pagamento" }

fun paymentSupplierReference(item: PaymentItem): String? = item.supplier?.takeIf { it.isNotBlank() }?.let { "Fornecedor na despesa: $it" }

fun paymentSupplierWarning(item: PaymentItem): String? =
    "O CNPJ do fornecedor na despesa é diferente do CNPJ do boleto.".takeIf { item.supplierCnpjMismatch }

fun paymentRegisteredPayee(item: PaymentItem): String? =
    item.registeredPayeeName?.takeIf { it.isNotBlank() }?.let { "Nome no cadastro pelo CNPJ: $it" }

/** What it is for and where: "Aluguel · Quiosque Shopping do Automóvel". */
fun paymentSubject(item: PaymentItem): String {
    val where = when (item.units.size) { 0 -> null; 1 -> item.units.first(); else -> "${item.units.size} unidades" }
    return listOfNotNull(item.category, where).joinToString(" · ").ifBlank { item.description }
}

fun paymentRelative(value: String?, today: LocalDate): String? {
    val date = value?.takeIf { it.length >= 10 }?.let { runCatching { LocalDate.parse(it.substring(0, 10)) }.getOrNull() } ?: return null
    return when (val days = ChronoUnit.DAYS.between(today, date)) {
        0L -> "hoje"; 1L -> "amanhã"; -1L -> "ontem"
        else -> if (days > 0) "em $days dias" else "há ${-days} dias"
    }
}

/** "Vence amanhã", "Venceu há 9 dias" or, once paid, the payment date. */
fun paymentDueLine(item: PaymentItem, today: LocalDate, separator: String = " · "): String? {
    paymentDate(item.paidAt)?.let { return "Pago em $it" }
    val date = paymentDate(item.dueDate) ?: return null
    val relative = paymentRelative(item.dueDate, today) ?: return "Vence $date"
    val verb = if (relative == "ontem" || relative.startsWith("há")) "Venceu" else "Vence"
    return "$verb $relative$separator$date"
}

fun paymentCompetence(value: String?): String? {
    val month = value?.let { runCatching { YearMonth.parse(it) }.getOrNull() } ?: return value
    return month.format(DateTimeFormatter.ofPattern("MMMM 'de' yyyy", Locale.forLanguageTag("pt-BR"))).replaceFirstChar { it.uppercase() }
}

/** What still has to leave the account: a payment already made never enters the total. */
fun paymentsOutstanding(items: List<PaymentItem>): Double = items.filter { it.status != "paid" }.sumOf { it.amount }

private fun paymentDay(): LocalDate = LocalDate.now(ZoneId.of("America/Fortaleza"))

fun paymentDocumentLabel(document: String) = if ('/' in document) "CNPJ $document" else "CPF $document"

/** null payments = not loaded yet or the read failed; an empty list is only shown after an answer. */
data class PaymentsState(val owner: String? = null, val payments: List<PaymentItem>? = null, val truncated: Boolean = false,
    val checks: Map<String, PaymentBankCheck> = emptyMap())
/** The open payment as last read by id. [confirming] is the action awaiting the second tap. */
data class PaymentOpen(val id: String, val item: PaymentItem? = null, val actions: List<String> = emptyList(), val confirming: String? = null,
    val version: String = "", val hasDocument: Boolean = false, val requestedOn: String? = null, val expense: LinkedPaymentExpense? = null,
    val canAuthorizeAndSubmitBoleto: Boolean = false, val documentUnavailableReason: String? = null,
) {
    val availableActions get() = if (canAuthorizeAndSubmitBoleto && actions == listOf("authorize")) {
        listOf(BOLETO_AUTHORIZE_AND_SEND)
    } else actions
}

internal const val BOLETO_AUTHORIZE_AND_SEND = "authorize_and_send_boleto"
private const val UNKNOWN_RESULT = "Não sabemos se o pedido foi concluído. Confira a situação antes de tentar de novo."

/** One-shot: OkHttp never sends the same authorization or submission twice. */
fun paymentBody(version: String): RequestBody {
    val bytes = "{\"version\":\"$version\"}".toByteArray()
    return object : RequestBody() {
        override fun contentType() = "application/json".toMediaType()
        override fun contentLength() = bytes.size.toLong()
        override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
        override fun isOneShot() = true
    }
}

fun paymentActionLabel(action: String) = when (action) { "authorize" -> "Autorizar"; "submit" -> "Enviar ao Inter"; else -> "Autorizar e enviar" }

/** What the person reads before the second tap: amount, payee, due date and what it really does. */
fun paymentConfirmation(action: String, item: PaymentItem): String {
    val payee = item.payeeName?.takeIf { it.isNotBlank() }
        ?: if (item.rail == "barcode") paymentTitle(item) else "Favorecido sem nome na solicitação"
    val who = listOfNotNull(paymentMoney(item.amount), payee, item.payeeDocument?.let(::paymentDocumentLabel),
        paymentDate(item.dueDate)?.let { "vence $it" }).joinToString(" · ")
    val effect = when (action) {
        "authorize" -> "Registra a autorização financeira no Coala. O envio ao banco é o passo seguinte."
        BOLETO_AUTHORIZE_AND_SEND -> "Autoriza no Coala e envia ao Inter para pagamento ou agendamento."
        else -> "Pode efetuar ou agendar o pagamento. Só há aprovação no Inter se a conta exigir dupla aprovação."
    }
    return listOfNotNull(who, paymentRegisteredPayee(item), paymentSupplierReference(item), paymentSupplierWarning(item), effect).joinToString("\n")
}

/** The situations the list can be narrowed to, in the order a payment goes through them. */
val paymentFilters = listOf("ready" to "Para enviar", "attention" to "Em atenção", "approval" to "Aguardando aprovação no Inter",
    "scheduled" to "Agendado no Inter", "processing" to "Processando", "statement" to "Aguardando extrato", "paid" to "Pago",
    "rejected" to "Recusado pelo Inter", "closed" to "Encerrados")

/** Every payment falls in exactly one filter. */
fun paymentBucket(item: PaymentItem): String = when {
    item.group == "closed" -> "closed"
    item.status == "rejected" || item.status == "approval_expired" -> "rejected"
    item.group == "attention" -> "attention"
    item.group == "send" -> "ready"
    item.status == "scheduled" -> "scheduled"
    item.status == "processing" -> "processing"
    item.status == "awaiting_statement" -> "statement"
    item.group == "paid" -> "paid"
    else -> "approval"
}

/** The day a payment sits on: when it was paid, else when it is asked for, else when it is due. */
fun paymentListDate(item: PaymentItem): LocalDate? = (item.paidAt ?: item.scheduledFor ?: item.dueDate)
    ?.takeIf { it.length >= 10 }?.let { runCatching { LocalDate.parse(it.substring(0, 10)) }.getOrNull() }

private fun plain(value: String) = java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase()

/** "Valor ou favorecido": numbers look at the amount, words at who and what. */
fun paymentMatches(item: PaymentItem, query: String): Boolean {
    val who = plain((listOfNotNull(paymentTitle(item), item.payeeName, item.registeredPayeeName, item.supplier, item.description, item.category, item.payeeDocument) + item.units).joinToString(" "))
    val amount = String.format(Locale.US, "%.2f", item.amount).filter { it.isDigit() }
    return plain(query).replace("r$", "").split(' ').filter { it.isNotBlank() }.all { term ->
        val digits = term.filter { it.isDigit() }
        if (digits.isNotEmpty() && term.all { it.isDigit() || it == '.' || it == ',' }) amount.contains(digits) else who.contains(term)
    }
}

/** One month of the chosen situations; a payment without any date is never hidden by the month. */
fun paymentsShown(items: List<PaymentItem>, filters: Set<String>, month: YearMonth, query: String): List<PaymentItem> =
    items.filter { item -> paymentBucket(item) in filters && paymentMatches(item, query) && paymentListDate(item).let { it == null || YearMonth.from(it) == month } }
        .sortedWith(compareBy({ paymentListDate(it) ?: LocalDate.MAX }, { paymentTitle(it) }))

/** Compare with the final list, after applying the situation, month and search. */
fun hiddenActionablePayments(items: List<PaymentItem>, shown: List<PaymentItem>): List<PaymentItem> {
    val visibleIds = shown.mapTo(hashSetOf()) { it.id }
    return items.filter { item ->
        item.id !in visibleIds && (paymentBucket(item) in setOf("ready", "attention", "rejected")
            || (paymentBucket(item) == "approval" && item.status == "awaiting_bank_approval"))
    }
}

/** A boleto is only sent after Inter answered that it has nothing for that line. */
fun paymentNeedsCheck(item: PaymentItem, action: String) = item.rail == "barcode" && action != "authorize"

@HiltViewModel class PaymentsViewModel @Inject constructor(private val repository: ApiRepository) : FeedbackViewModel() {
    private val mutable = MutableStateFlow(PaymentsState())
    val state = mutable.asStateFlow()
    private val checkedVersions = mutableMapOf<String, String>()
    private val opened = MutableStateFlow<PaymentOpen?>(null)
    val open = opened.asStateFlow()
    private val pdf = MutableStateFlow<ByteArray?>(null)
    val document = pdf.asStateFlow()

    fun close() { if (!feedback.value.busy) opened.value = null }
    fun closeDocument() { pdf.value = null }
    fun show(id: String) {
        // Opening during a refresh would skip the read and leave the detail without actions.
        if (feedback.value.busy) return
        opened.value = PaymentOpen(id, mutable.value.payments?.firstOrNull { it.id == id })
        run { read(id) }
    }
    fun openPrepared(owner: String, id: String) = run {
        if (mutable.value.owner != owner) {
            mutable.value = PaymentsState(owner)
            checkedVersions.clear()
        }
        pdf.value = null
        opened.value = PaymentOpen(id)
        read(id)
    }
    private suspend fun read(id: String) {
        val answer = repository.api.payment(id)
        if (opened.value?.id == id) opened.value = PaymentOpen(id, answer.payment, answer.actions,
            version = answer.version, hasDocument = answer.hasDocument, requestedOn = answer.requestedOn, expense = answer.expense,
            canAuthorizeAndSubmitBoleto = answer.canAuthorizeAndSubmitBoleto, documentUnavailableReason = answer.documentUnavailableReason)
        // A payment that changed has to be asked about again.
        val checks = if (checkedVersions[id]?.let { it != answer.version } == true) mutable.value.checks - id else mutable.value.checks
        mutable.value = mutable.value.copy(payments = mutable.value.payments?.map { if (it.id == id) answer.payment else it }, checks = checks)
    }
    private fun checked(id: String, check: PaymentBankCheck) { mutable.value = mutable.value.copy(checks = mutable.value.checks + (id to check)) }
    fun openDocument() {
        val id = opened.value?.id ?: return
        run { pdf.value = repository.api.paymentDocument(id).use { it.bytes() } }
    }
    /** Reads again before asking: the confirmation never shows a stale amount. */
    fun ask(action: String) {
        val id = opened.value?.id ?: return
        run {
            read(id)
            val current = opened.value ?: return@run
            val item = current.item ?: return@run
            if (action !in current.availableActions) return@run
            if (paymentNeedsCheck(item, action)) {
                checkedVersions[id] = current.version
                checked(id, PaymentBankCheck("loading"))
                val bank = try { repository.api.paymentBankCheck(id) } catch (cause: Exception) {
                    if (cause is CancellationException) throw cause
                    PaymentBankCheck("unavailable")
                }
                checked(id, bank)
                if (bank.result != "clear") return@run
            }
            opened.value = current.copy(confirming = action)
        }
    }
    fun cancel() { opened.value = opened.value?.copy(confirming = null) }
    fun confirm(keepDetail: Boolean = false) {
        val current = opened.value ?: return
        val action = current.confirming ?: return
        val item = current.item ?: return
        if (feedback.value.busy || action !in current.availableActions) return
        if (paymentNeedsCheck(item, action) && (mutable.value.checks[current.id]?.result != "clear"
                || checkedVersions[current.id] != current.version)) return
        // The buttons leave before the request does: a second tap finds nothing to repeat.
        opened.value = current.copy(actions = emptyList(), confirming = null)
        run(when (action) { "authorize" -> "Autorização registrada."; "submit" -> "Pedido enviado. Confira a situação."
            else -> "Autorizado e enviado ao banco. Confira a situação." }) {
            try {
                val body = paymentBody(current.version)
                when (action) {
                    BOLETO_AUTHORIZE_AND_SEND -> {
                        val authorized = repository.api.authorizePayment(current.id, body)
                        if ("submit" !in authorized.actions || authorized.payment.id != current.id || authorized.version.isBlank()) {
                            throw AppFailure(ErrorCategory.CONFLICT, false, "Confira a solicitação autorizada antes de enviar ao Inter.")
                        }
                        repository.api.submitPayment(current.id, paymentBody(authorized.version))
                    }
                    "submit" -> repository.api.submitPayment(current.id, body)
                    else -> repository.api.authorizePayment(current.id, body)
                }
                read(current.id)
                if (action != "authorize" && !keepDetail) opened.value = null
            } catch (cause: Exception) {
                if (cause is CancellationException) throw cause
                // Anything but success is unknown until the server says otherwise: read, never resend.
                val server = (Errors.withServerMessage(cause) as? AppFailure)?.message
                mutable.value = mutable.value.copy(checks = mutable.value.checks - current.id)
                try { read(current.id) } catch (again: Exception) { if (again is CancellationException) throw again }
                throw AppFailure(ErrorCategory.CONFLICT, false, server ?: UNKNOWN_RESULT)
            }
        }
    }
    fun load(owner: String) {
        if (mutable.value.owner != owner) { mutable.value = PaymentsState(owner); opened.value = null; pdf.value = null }
        run {
            try {
                val answer = repository.api.payments()
                if (mutable.value.owner == owner) mutable.value = PaymentsState(owner, answer.payments, answer.truncated)
            } catch (cause: Exception) {
                // Access lost: what was already on screen leaves with it.
                if (Errors.classify(cause).category in setOf(ErrorCategory.PERMISSION, ErrorCategory.AUTHENTICATION)) mutable.value = PaymentsState(owner)
                throw cause
            }
        }
    }
}

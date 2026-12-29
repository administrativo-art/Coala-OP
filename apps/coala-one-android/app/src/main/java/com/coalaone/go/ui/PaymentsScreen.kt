package com.coalaone.go.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.coalaone.go.data.ApiRepository
import com.coalaone.go.data.AppFailure
import com.coalaone.go.data.ErrorCategory
import com.coalaone.go.data.Errors
import com.coalaone.go.data.PaymentItem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlin.coroutines.cancellation.CancellationException
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okio.BufferedSink
import kotlinx.coroutines.flow.asStateFlow
import java.text.NumberFormat
import java.util.Locale
import javax.inject.Inject

fun paymentMoney(value: Double): String = NumberFormat.getCurrencyInstance(Locale.forLanguageTag("pt-BR")).format(value)

private fun paymentDate(value: String?): String? = value?.takeIf { it.length >= 10 }?.let { "${it.substring(8, 10)}/${it.substring(5, 7)}/${it.substring(0, 4)}" }

/** null payments = not loaded yet or the read failed; an empty list is only shown after an answer. */
data class PaymentsState(val owner: String? = null, val payments: List<PaymentItem>? = null, val truncated: Boolean = false)
/** The open payment as last read by id. [confirming] is the action awaiting the second tap. */
data class PaymentOpen(val id: String, val item: PaymentItem? = null, val actions: List<String> = emptyList(), val confirming: String? = null, val version: String = "")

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
    val who = listOfNotNull(paymentMoney(item.amount), item.payeeName ?: item.description, paymentDate(item.dueDate)?.let { "vence $it" }).joinToString(" · ")
    val effect = if (action == "authorize") "Registra a autorização financeira no Coala. O envio ao banco é o passo seguinte."
        else "Pode efetuar ou agendar o pagamento. Só há aprovação no Inter se a conta exigir dupla aprovação."
    return "$who\n$effect"
}

@HiltViewModel class PaymentsViewModel @Inject constructor(private val repository: ApiRepository) : FeedbackViewModel() {
    private val mutable = MutableStateFlow(PaymentsState())
    val state = mutable.asStateFlow()
    private val opened = MutableStateFlow<PaymentOpen?>(null)
    val open = opened.asStateFlow()

    fun close() { if (!feedback.value.busy) opened.value = null }
    fun show(id: String) {
        // Opening during a refresh would skip the read and leave the detail without actions.
        if (feedback.value.busy) return
        opened.value = PaymentOpen(id, mutable.value.payments?.firstOrNull { it.id == id })
        run { read(id) }
    }
    private suspend fun read(id: String) {
        val answer = repository.api.payment(id)
        if (opened.value?.id == id) opened.value = PaymentOpen(id, answer.payment, answer.actions, version = answer.version)
        mutable.value = mutable.value.copy(payments = mutable.value.payments?.map { if (it.id == id) answer.payment else it })
    }
    /** Reads again before asking: the confirmation never shows a stale amount. */
    fun ask(action: String) {
        val id = opened.value?.id ?: return
        run {
            read(id)
            val current = opened.value ?: return@run
            if (action in current.actions) opened.value = current.copy(confirming = action)
        }
    }
    fun cancel() { opened.value = opened.value?.copy(confirming = null) }
    fun confirm() {
        val current = opened.value ?: return
        val action = current.confirming ?: return
        if (feedback.value.busy) return
        // The buttons leave before the request does: a second tap finds nothing to repeat.
        opened.value = current.copy(actions = emptyList(), confirming = null)
        run(when (action) { "authorize" -> "Autorização registrada."; "submit" -> "Pedido enviado. Confira a situação."
            else -> "Autorizado e enviado ao banco. Confira a situação." }) {
            try {
                val body = paymentBody(current.version)
                if (action == "submit") repository.api.submitPayment(current.id, body) else repository.api.authorizePayment(current.id, body)
                read(current.id)
            } catch (cause: Exception) {
                if (cause is CancellationException) throw cause
                // Anything but success is unknown until the server says otherwise: read, never resend.
                val server = (Errors.withServerMessage(cause) as? AppFailure)?.message
                try { read(current.id) } catch (again: Exception) { if (again is CancellationException) throw again }
                throw AppFailure(ErrorCategory.CONFLICT, false, server ?: UNKNOWN_RESULT)
            }
        }
    }
    fun load(owner: String) {
        if (mutable.value.owner != owner) { mutable.value = PaymentsState(owner); opened.value = null }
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

private val filters = listOf("send" to "A enviar", "attention" to "Atenção", "bank" to "No banco", "paid" to "Pagos", "closed" to "Encerrados")

/** One filter, narrowed by the search; what is still to send goes by due date, undated last. */
fun paymentsShown(items: List<PaymentItem>, filter: String, query: String): List<PaymentItem> {
    val term = query.trim()
    val shown = items.filter { it.group == filter && (term.isEmpty() ||
        listOfNotNull(it.description, it.payeeName, it.payeeDocument).any { text -> text.contains(term, ignoreCase = true) }) }
    return if (filter == "send") shown.sortedBy { it.dueDate ?: "9999" } else shown
}

/** Authorize and send follow what the server allows; resending, batches and overdue boletos stay on the web. */
@Composable fun PaymentsScreen(vm: PaymentsViewModel, onBack: () -> Unit, initialFilter: String = "send") {
    val state by vm.state.collectAsStateWithLifecycle(); val feedback by vm.feedback.collectAsStateWithLifecycle()
    val owner = LocalOwner.current
    val dataOwner = if (LocalDeveloperViewAsActive.current) "view-as:${LocalDeveloperViewAsName.current}" else owner
    LaunchedEffect(dataOwner) { vm.load(dataOwner) }
    var filter by rememberSaveable { mutableStateOf(initialFilter) }
    var query by rememberSaveable { mutableStateOf("") }
    val opened by vm.open.collectAsStateWithLifecycle()
    val payments = state.payments?.takeIf { state.owner == dataOwner }
    val current = opened?.takeIf { payments != null }
    val open = current?.item
    val readOnly = LocalDeveloperViewAsActive.current
    BackHandler(enabled = current != null) { vm.close() }
    if (current != null && open != null) Page("Pagamento", feedback, { vm.close() },
        footer = if (readOnly || current.actions.isEmpty()) null else ({
            val asking = current.confirming
            if (asking != null) InlineConfirmation(paymentConfirmation(asking, open), feedback.busy, { vm.cancel() }, "Confirmar: ${paymentActionLabel(asking).replaceFirstChar { it.lowercase() }}") { vm.confirm() }
            else current.actions.forEach { action -> Action(paymentActionLabel(action), feedback.busy) { vm.ask(action) } }
        })) { PaymentDetail(open) }
    else Page("Pagamentos", feedback, onBack, onRefresh = { vm.load(dataOwner) }) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            filters.forEach { (id, label) ->
                FilterChip(selected = filter == id, onClick = { filter = id }, label = { Text("$label (${payments?.count { it.group == id } ?: 0})") },
                    modifier = Modifier.heightIn(min = 44.dp),
                    colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Tokens.accentSoft, selectedLabelColor = Tokens.wine))
            }
        }
        when {
            payments == null -> if (feedback.error != null) Action("Tentar novamente", feedback.busy, secondary = true) { vm.load(dataOwner) }
            else -> {
                if (state.truncated) Text("A lista pode estar incompleta, e o total também. Confira no Coala One.", color = Tokens.danger, style = MaterialTheme.typography.bodyMedium)
                Field("Buscar", query) { query = it }
                val shown = paymentsShown(payments, filter, query)
                if (shown.isNotEmpty()) Text("Total: ${paymentMoney(shown.sumOf { it.amount })}", style = MaterialTheme.typography.titleMedium)
                if (shown.isEmpty()) EmptyState("Nada nesta lista", "Puxe a tela para atualizar.")
                shown.forEach { item ->
                    ListRow(item.description.ifBlank { "Pagamento" },
                        listOfNotNull(paymentMoney(item.amount), paymentDate(item.dueDate)?.let { "vence $it" }, item.statusLabel).joinToString(" · ")) { vm.show(item.id) }
                }
                if (payments.size >= 100 && filter in setOf("bank", "paid", "closed")) Text("A lista mostra os pagamentos mais recentes. Os antigos estão no Coala One.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable private fun PaymentDetail(item: PaymentItem) {
    CardBlock {
        Text(paymentMoney(item.amount), style = MaterialTheme.typography.titleLarge.copy(fontSize = 30.sp, lineHeight = 36.sp))
        Text(item.description.ifBlank { "Pagamento" }, style = MaterialTheme.typography.titleMedium)
        StatusChip(item.statusLabel, Tokens.info, Tokens.infoBg)
    }
    CardBlock {
        PaymentField("Forma", when (item.rail) { "barcode" -> "Boleto"; "pix_copy_paste" -> "Pix copia e cola"; else -> "Pix" })
        PaymentField("Favorecido", listOfNotNull(item.payeeName, item.payeeDocument).joinToString("\n").ifBlank { "Não informado" })
        PaymentField("Pagador", listOfNotNull(item.payerName, item.payerDocument).joinToString("\n").ifBlank { "Não informado" })
        paymentDate(item.dueDate)?.let { PaymentField("Vencimento", it) }
        paymentDate(item.scheduledFor)?.let { PaymentField("Agendado para", it) }
        paymentDate(item.paidAt)?.let { PaymentField("Pago em", it) }
    }
    item.errorMessage?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodyMedium) }
}

@Composable private fun PaymentField(label: String, value: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        Text(value, style = MaterialTheme.typography.bodyLarge)
    }
}

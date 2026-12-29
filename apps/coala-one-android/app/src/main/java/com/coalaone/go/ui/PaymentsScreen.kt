package com.coalaone.go.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import javax.inject.Inject

fun paymentMoney(value: Double): String = NumberFormat.getCurrencyInstance(Locale.forLanguageTag("pt-BR")).format(value)

private fun paymentDate(value: String?): String? = value?.takeIf { it.length >= 10 }?.let { "${it.substring(8, 10)}/${it.substring(5, 7)}/${it.substring(0, 4)}" }

fun paymentTitle(item: PaymentItem): String = item.payeeName ?: item.supplier ?: item.description.ifBlank { "Pagamento" }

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

private fun paymentDocumentLabel(document: String) = if ('/' in document) "CNPJ $document" else "CPF $document"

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
    val who = listOfNotNull(paymentMoney(item.amount), paymentTitle(item), item.payeeDocument, paymentDate(item.dueDate)?.let { "vence $it" }).joinToString(" · ")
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
        (listOfNotNull(it.description, it.payeeName, it.payeeDocument, it.supplier, it.category) + it.units).any { text -> text.contains(term, ignoreCase = true) }) }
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
                val today = paymentDay()
                if (shown.isNotEmpty() && filter in setOf("send", "attention", "bank")) PaymentsSummary(filters.first { it.first == filter }.second, shown)
                if (shown.isEmpty()) EmptyState("Nada nesta lista", "Puxe a tela para atualizar.")
                var day: String? = null
                shown.forEach { item ->
                    val due = item.dueDate?.take(10)
                    if (filter == "send" && due != day) {
                        day = due
                        SectionLabel(listOfNotNull(paymentRelative(due, today), paymentDate(due)).joinToString(" · ").ifBlank { "Sem vencimento" })
                    }
                    PaymentRow(item, today) { vm.show(item.id) }
                }
                if (payments.size >= 100 && filter in setOf("bank", "paid", "closed")) Text("A lista mostra os pagamentos mais recentes. Os antigos estão no Coala One.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable private fun PaymentsSummary(label: String, items: List<PaymentItem>) {
    Row(Modifier.fillMaxWidth().background(Tokens.dark, RoundedCornerShape(18.dp)).padding(16.dp), verticalAlignment = Alignment.Bottom) {
        Column(Modifier.weight(1f)) {
            Text(label.uppercase(Locale.forLanguageTag("pt-BR")), color = Tokens.pink, style = MaterialTheme.typography.labelSmall)
            Text(paymentMoney(paymentsOutstanding(items)), color = Tokens.onDark, style = MaterialTheme.typography.titleLarge.copy(fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.Black))
        }
        Text(if (items.size == 1) "1 pagamento" else "${items.size} pagamentos", color = Tokens.onDark3, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable private fun PaymentTag(item: PaymentItem) {
    val (ink, background) = when {
        item.group == "attention" -> Tokens.danger to Tokens.dangerBg
        item.group == "paid" -> Tokens.ok to Tokens.okBg
        item.group == "closed" -> Tokens.muted to Tokens.greyBg
        item.status == "awaiting_bank_approval" || item.status == "awaiting_statement" -> Tokens.warning to Tokens.warningBg
        item.group == "bank" -> Tokens.info to Tokens.infoBg
        else -> Tokens.wine to Tokens.accentSoft
    }
    Row(Modifier.background(background, RoundedCornerShape(50)).padding(horizontal = 9.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(6.dp).background(ink, CircleShape))
        Text(item.statusLabel, color = ink, style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.sp, fontWeight = FontWeight.ExtraBold))
    }
}

@Composable private fun PaymentRow(item: PaymentItem, today: LocalDate, onClick: () -> Unit) {
    val title = paymentTitle(item)
    Card(onClick = onClick, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp), border = BorderStroke(1.dp, Tokens.border), colors = CardDefaults.cardColors(containerColor = Tokens.surface)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(44.dp).background(Tokens.soft, RoundedCornerShape(14.dp)), contentAlignment = Alignment.Center) {
                Text(unitInitials(title), color = Tokens.ink, style = MaterialTheme.typography.titleMedium)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(paymentMoney(item.amount), style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.ExtraBold))
                }
                Text(paymentSubject(item), color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                paymentDueLine(item, today)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                PaymentTag(item)
            }
        }
    }
}

@Composable private fun PaymentDetail(item: PaymentItem) {
    val today = paymentDay()
    CardBlock {
        Text(paymentSubject(item).ifBlank { "Pagamento" }.uppercase(Locale.forLanguageTag("pt-BR")), color = Tokens.muted, style = MaterialTheme.typography.labelSmall)
        Text(paymentMoney(item.amount), style = MaterialTheme.typography.titleLarge.copy(fontSize = 34.sp, lineHeight = 40.sp, fontWeight = FontWeight.Black))
        paymentDueLine(item, today, ", ")?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        PaymentTag(item)
    }
    item.attentionReason?.let {
        CardBlock {
            Text("Por que está em atenção", style = MaterialTheme.typography.titleMedium)
            Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodyMedium)
        }
    }
    CardBlock {
        PaymentParty("Favorecido", item.payeeName, item.payeeDocument, item.payeeNote)
        HorizontalDivider(color = Tokens.border)
        PaymentParty("Pagador", item.payerName, item.payerDocument)
    }
    CardBlock {
        val facts = listOfNotNull(
            paymentCompetence(item.competence)?.let { "Competência" to it },
            item.origin?.let { "Origem" to it },
            paymentDate(item.dueDate)?.let { "Vencimento" to it },
            paymentDate(item.paidAt)?.let { "Pago em" to it }
                ?: paymentDate(item.scheduledFor)?.let { (if (item.status == "scheduled") "Agendado para" else "Data solicitada") to it },
            "Forma" to when (item.rail) { "barcode" -> "Boleto"; "pix_copy_paste" -> "Pix copia e cola"; else -> "Pix" },
            item.supplier?.takeIf { it != item.payeeName }?.let { "Fornecedor na despesa" to it },
        )
        facts.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                pair.forEach { (label, value) -> PaymentField(label, value, Modifier.weight(1f)) }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        if (item.units.size > 1) PaymentField("Unidades", item.units.joinToString("\n"))
        if (item.description.isNotBlank()) PaymentField("Descrição", item.description)
    }
    item.errorMessage?.takeIf { item.attentionReason == null }?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodyMedium) }
}

@Composable private fun PaymentParty(role: String, name: String?, document: String?, note: String? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(role.uppercase(Locale.forLanguageTag("pt-BR")), color = Tokens.muted, style = MaterialTheme.typography.labelSmall)
        Text(name ?: "Nome não informado", style = MaterialTheme.typography.titleMedium)
        document?.let { Text(paymentDocumentLabel(it), color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontFamily = CodeFont, fontSize = 13.sp)) }
        note?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable private fun PaymentField(label: String, value: String, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        Text(value, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold))
    }
}

package com.coalaone.go.ui

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.coalaone.go.data.PaymentBankCheck
import com.coalaone.go.data.PaymentItem
import com.coalaone.go.data.LinkedPaymentExpense
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.text.NumberFormat
import java.util.Locale

private val brazil: Locale = Locale.forLanguageTag("pt-BR")
private fun today(): LocalDate = LocalDate.now(ZoneId.of("America/Fortaleza"))
private fun upper(value: String) = value.uppercase(brazil)
private fun date(value: LocalDate) = value.format(DateTimeFormatter.ofPattern("dd/MM/yyyy"))
private fun date(value: String?) = value?.takeIf { it.length >= 10 }?.let { runCatching { date(LocalDate.parse(it.substring(0, 10))) }.getOrNull() }
private fun monthName(month: YearMonth) = month.format(DateTimeFormatter.ofPattern("MMMM", brazil))
private fun monthTitle(month: YearMonth) = "${monthName(month).replaceFirstChar { it.uppercase() }} de ${month.year}"
/** An overdue boleto is not sent from the app, so it is never "waiting for the check". */
private fun paymentOverdue(item: PaymentItem) = item.dueDate?.take(10)?.let { it < today().toString() } == true
private fun count(size: Int) = if (size == 1) "1 pagamento" else "$size pagamentos"

/** "Amanhã · qua, 30 dez" */
private fun dayTitle(day: LocalDate, today: LocalDate): String {
    val near = paymentRelative(day.toString(), today)?.takeIf { it in setOf("hoje", "amanhã", "ontem") }
    val text = day.format(DateTimeFormatter.ofPattern("EEE, d MMM", brazil)).replace(".", "")
    return listOfNotNull(near, text).joinToString(" · ")
}

/** Authorize and send follow what the server allows; resending, batches and overdue boletos stay on the web. */
@Composable fun PaymentsScreen(
    vm: PaymentsViewModel, onBack: () -> Unit, initialFilter: String = "send", initialPaymentId: String? = null,
) {
    val state by vm.state.collectAsStateWithLifecycle(); val feedback by vm.feedback.collectAsStateWithLifecycle()
    val owner = LocalOwner.current
    val dataOwner = if (LocalDeveloperViewAsActive.current) "view-as:${LocalDeveloperViewAsName.current}" else owner
    val reload: () -> Unit = {
        if (initialPaymentId == null) vm.load(dataOwner) else vm.openPrepared(dataOwner, initialPaymentId)
    }
    val close: () -> Unit = if (initialPaymentId == null) ({ vm.close() }) else onBack
    LaunchedEffect(dataOwner, initialPaymentId) { reload() }
    var chosen by rememberSaveable { mutableStateOf(if (initialFilter == "attention") "attention,rejected" else "ready") }
    var shownMonth by rememberSaveable { mutableStateOf(YearMonth.from(today()).toString()) }
    var query by rememberSaveable { mutableStateOf("") }
    var choosingMonth by rememberSaveable { mutableStateOf(false) }
    var choosingFilters by rememberSaveable { mutableStateOf(false) }
    val filters = chosen.split(',').toSet(); val month = YearMonth.parse(shownMonth)
    val opened by vm.open.collectAsStateWithLifecycle()
    val document by vm.document.collectAsStateWithLifecycle()
    val payments = state.payments?.takeIf { state.owner == dataOwner }
    val current = opened?.takeIf {
        if (initialPaymentId == null) payments != null
        else state.owner == dataOwner && it.id == initialPaymentId
    }
    val open = current?.item
    val readOnly = LocalDeveloperViewAsActive.current
    BackHandler(enabled = current != null) { close() }
    val pdf = document
    if (pdf != null && open != null) {
        BackHandler { vm.closeDocument() }
        Page("PDF arquivado", feedback, { vm.closeDocument() }) { PaymentPdf(pdf) }
    } else if (current != null && open != null) {
        val tracking = paymentBucket(open) in setOf("approval", "scheduled", "processing", "statement", "paid", "rejected")
        val subtitle = if (tracking) "Acompanhamento do pagamento" else if (open.rail == "barcode") "Revisar boleto" else "Revisar pagamento"
        val check = state.checks[open.id]
        val actions = current.availableActions
        var seeing by rememberSaveable(open.id) { mutableStateOf(false) }
        Page(paymentTitle(open), feedback, close,
            header = { TopBar(paymentTitle(open), subtitle, feedback.busy, close) },
            footer = if (readOnly || actions.isEmpty()) null else ({
                val asking = current.confirming
                if (asking != null) {
                    val label = if (paymentNeedsCheck(open, asking)) "Confirmar envio ao Inter"
                        else "Confirmar: ${paymentActionLabel(asking).replaceFirstChar { it.lowercase() }}"
                    InlineConfirmation(paymentConfirmation(asking, open), feedback.busy, { vm.cancel() }, label) {
                        vm.confirm(keepDetail = initialPaymentId != null)
                    }
                } else actions.forEach { action ->
                    when {
                        !paymentNeedsCheck(open, action) -> Action(paymentActionLabel(action), feedback.busy) { vm.ask(action) }
                        check?.result == "loading" -> Action("Consultando no Inter…", enabled = false) {}
                        check?.result == "found" -> Action("Ver agendamento", feedback.busy, secondary = true) { seeing = true }
                        else -> Action("Enviar boleto", feedback.busy) { vm.ask(action) }
                    }
                }
            })) {
            if (tracking) PaymentTracking(open, current.requestedOn)
            else PaymentReview(open, check.takeIf { actions.any { paymentNeedsCheck(open, it) } },
                asksBank = actions.any { paymentNeedsCheck(open, it) }, requestedOn = current.requestedOn)
            current.expense?.let { LinkedExpenseCard(it) }
            if (current.hasDocument) Action("Abrir PDF arquivado", feedback.busy, secondary = true) { vm.openDocument() }
            else current.documentUnavailableReason?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
        }
        if (seeing && check?.result == "found") PaymentSheet("Pagamento encontrado no Inter", { seeing = false }) {
            PaymentFacts(listOfNotNull("Favorecido" to paymentTitle(open), open.payeeDocument?.let { "Documento" to paymentDocumentLabel(it) },
                check.amount?.let { "Valor" to paymentMoney(it) },
                check.status?.let { "Situação" to it }, date(check.date)?.let { "Data" to it }))
            check.message?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            Text("Com um pagamento no banco, o app não cria outra ordem para este boleto.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            Action("Voltar", secondary = true) { seeing = false }
        }
    } else if (initialPaymentId != null) {
        Page("Pagamento do boleto", feedback, onBack, onRefresh = reload) {
            if (!feedback.busy && feedback.error != null) Action("Tentar carregar o pagamento") { reload() }
        }
    } else Page("Pagamentos", feedback, onBack, header = { TopBar("Pagamentos", "Revisão e acompanhamento", feedback.busy, onBack) }, onRefresh = { vm.load(dataOwner) }) {
        if (payments == null) {
            if (feedback.error != null) Action("Tentar novamente", feedback.busy, secondary = true) { vm.load(dataOwner) }
        } else {
            if (state.truncated) Text("A lista pode estar incompleta, e o total também. Confira no Coala One.", color = Tokens.danger, style = MaterialTheme.typography.bodyMedium)
            MonthBar(month, { shownMonth = month.minusMonths(1).toString() }, { shownMonth = month.plusMonths(1).toString() }) { choosingMonth = true }
            val shown = paymentsShown(payments, filters, month, query)
            MonthSummary(month, paymentsShown(payments, setOf("ready"), month, ""))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { Field("Valor ou favorecido", query) { query = it } }
                OutlinedButton({ choosingFilters = true }, shape = RoundedCornerShape(12.dp), modifier = Modifier.heightIn(min = 52.dp)) { Text("Filtros") }
            }
            ActiveFilters(filters) { chosen = (filters - it).joinToString(",") }
            Text(upper(count(shown.size)), color = Tokens.muted, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(start = 4.dp))
            val hidden = hiddenActionablePayments(payments, shown)
            if (hidden.isNotEmpty()) {
                SectionLabel("Pagamentos que exigem ação fora desta seleção")
                hidden.forEach { item -> PaymentRow(item, state.checks[item.id]) { vm.show(item.id) } }
            }
            if (shown.isEmpty()) EmptyState("Nenhum pagamento encontrado", "Troque o mês, a busca ou os filtros.")
            val now = today()
            shown.groupBy { paymentListDate(it) }.forEach { (day, items) ->
                SectionLabel(day?.let { dayTitle(it, now) } ?: "Sem data")
                items.forEach { item -> PaymentRow(item, state.checks[item.id]) { vm.show(item.id) } }
            }
        }
    }
    if (choosingMonth) MonthSheet(month, { choosingMonth = false }) { shownMonth = it.toString(); choosingMonth = false }
    if (choosingFilters) FilterSheet(filters, { choosingFilters = false }) { chosen = it.joinToString(","); choosingFilters = false }
}

@Composable private fun Arrow(left: Boolean, label: String, onClick: () -> Unit) {
    OutlinedIconButton(onClick, shape = RoundedCornerShape(12.dp), border = BorderStroke(1.dp, Tokens.border), modifier = Modifier.size(44.dp).semantics { contentDescription = label }) {
        Canvas(Modifier.size(14.dp)) {
            val stroke = 2.dp.toPx()
            val tip = Offset(size.width * if (left) .3f else .7f, size.height / 2)
            val base = size.width * if (left) .65f else .35f
            drawLine(Tokens.ink, Offset(base, size.height * .12f), tip, stroke, StrokeCap.Round)
            drawLine(Tokens.ink, Offset(base, size.height * .88f), tip, stroke, StrokeCap.Round)
        }
    }
}

@Composable private fun MonthBar(month: YearMonth, previous: () -> Unit, next: () -> Unit, choose: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Arrow(true, "Mês anterior", previous)
        TextButton(choose, Modifier.weight(1f).heightIn(min = 44.dp)) {
            Text(monthTitle(month), color = Tokens.ink, style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.width(8.dp)); DropdownChevron(false, Tokens.muted)
        }
        Arrow(false, "Próximo mês", next)
    }
}

@Composable private fun MonthSummary(month: YearMonth, ready: List<PaymentItem>) {
    // Undated payments appear in every month, so they stay out of the month total.
    val dated = ready.filter { paymentListDate(it) != null }
    Row(Modifier.fillMaxWidth().background(Tokens.dark, RoundedCornerShape(18.dp)).padding(16.dp), verticalAlignment = Alignment.Bottom) {
        Column(Modifier.weight(1f)) {
            Text(upper("Para enviar em ${monthName(month)}"), color = Tokens.pink, style = MaterialTheme.typography.labelSmall)
            Text(paymentMoney(paymentsOutstanding(dated)), color = Tokens.onDark, style = MaterialTheme.typography.titleLarge.copy(fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.Black))
        }
        Text(count(dated.size), color = Tokens.onDark3, style = MaterialTheme.typography.bodySmall)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable private fun ActiveFilters(filters: Set<String>, remove: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        paymentFilters.filter { it.first in filters }.forEach { (id, label) ->
            // The last filter stays: an empty selection would show nothing without saying why.
            InputChip(selected = true, onClick = { if (filters.size > 1) remove(id) }, label = { Text(if (filters.size > 1) "$label  ✕" else label) },
                colors = InputChipDefaults.inputChipColors(selectedContainerColor = Tokens.accentSoft, selectedLabelColor = Tokens.wine))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun PaymentSheet(title: String, onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Tokens.surface, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge)
            content()
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable private fun MonthSheet(current: YearMonth, onDismiss: () -> Unit, onChoose: (YearMonth) -> Unit) {
    var year by rememberSaveable { mutableIntStateOf(current.year) }
    PaymentSheet("Mês e ano", onDismiss) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Arrow(true, "Ano anterior") { year-- }
            Text("$year", Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
            Arrow(false, "Próximo ano") { year++ }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), maxItemsInEachRow = 3) {
            (1..12).forEach { number ->
                val month = YearMonth.of(year, number)
                FilterChip(selected = month == current, onClick = { onChoose(month) }, modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                    label = { Text(monthName(month).replaceFirstChar { it.uppercase() }, Modifier.fillMaxWidth(), textAlign = TextAlign.Center) },
                    colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Tokens.accentSoft, selectedLabelColor = Tokens.wine))
            }
        }
        Action("Cancelar", secondary = true, onClick = onDismiss)
    }
}

@Composable private fun FilterSheet(current: Set<String>, onDismiss: () -> Unit, onApply: (Set<String>) -> Unit) {
    var selected by rememberSaveable { mutableStateOf(current.joinToString(",")) }
    val set = selected.split(',').filter { it.isNotEmpty() }.toSet()
    PaymentSheet("Filtrar pagamentos", onDismiss) {
        paymentFilters.forEach { (id, label) ->
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).toggleable(id in set, role = Role.Checkbox) { selected = (if (it) set + id else set - id).joinToString(",") },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Checkbox(id in set, onCheckedChange = null)
                Text(label, style = MaterialTheme.typography.bodyMedium)
            }
        }
        if (set.isEmpty()) Text("Selecione pelo menos uma situação.", color = Tokens.danger, style = MaterialTheme.typography.bodySmall)
        Action("Aplicar filtros", enabled = set.isNotEmpty()) { onApply(set) }
        Action("Cancelar", secondary = true, onClick = onDismiss)
    }
}

private enum class Tone { ROSE, INFO, WARNING, OK, DANGER, GREY }

@Composable private fun Tag(label: String, tone: Tone) {
    val (ink, background) = when (tone) {
        Tone.ROSE -> Tokens.wine to Tokens.accentSoft; Tone.INFO -> Tokens.info to Tokens.infoBg
        Tone.WARNING -> Tokens.warning to Tokens.warningBg; Tone.OK -> Tokens.ok to Tokens.okBg
        Tone.DANGER -> Tokens.danger to Tokens.dangerBg; Tone.GREY -> Tokens.muted to Tokens.greyBg
    }
    Row(Modifier.background(background, RoundedCornerShape(50)).padding(horizontal = 9.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(6.dp).background(ink, CircleShape))
        Text(label, color = ink, style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.sp, fontWeight = FontWeight.ExtraBold))
    }
}

/** The situation in words; a boleto ready to send also says what Inter answered about it. */
@Composable private fun PaymentTag(item: PaymentItem, check: PaymentBankCheck? = null, canAsk: Boolean = !paymentOverdue(item)) {
    val bucket = paymentBucket(item)
    if (canAsk && bucket == "ready" && item.rail == "barcode" && item.status == "ready_to_submit" && check?.result != "clear") {
        Tag(when (check?.result) { "found" -> "Já está no Inter"; "unavailable" -> "Consulta inconclusiva"; else -> "Consulta ao Inter pendente" }, Tone.WARNING)
        return
    }
    val label = if (bucket == "paid" && item.statementMatched) "Pago e conciliado" else item.statusLabel
    Tag(label, when (bucket) {
        "ready" -> Tone.ROSE; "attention", "rejected" -> Tone.DANGER; "paid" -> Tone.OK; "closed" -> Tone.GREY
        "approval", "statement" -> Tone.WARNING; else -> Tone.INFO
    })
}

@Composable private fun PaymentRow(item: PaymentItem, check: PaymentBankCheck?, onClick: () -> Unit) {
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
                if (item.rail == "barcode" && item.payeeName.isNullOrBlank()) item.payeeDocument?.let {
                    Text(paymentDocumentLabel(it), color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                }
                paymentRegisteredPayee(item)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                paymentSupplierWarning(item)?.let { Text(it, color = Tokens.warning, style = MaterialTheme.typography.bodySmall) }
                PaymentTag(item, check)
            }
        }
    }
}

@Composable private fun Hero(item: PaymentItem, line: String?, check: PaymentBankCheck? = null, canAsk: Boolean = false) {
    CardBlock {
        Text(upper(paymentSubject(item).ifBlank { "Pagamento" }), color = Tokens.muted, style = MaterialTheme.typography.labelSmall)
        Text(paymentMoney(item.amount), style = MaterialTheme.typography.titleLarge.copy(fontSize = 34.sp, lineHeight = 40.sp, fontWeight = FontWeight.Black))
        line?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        PaymentTag(item, check, canAsk)
    }
}

@Composable private fun PaymentReview(item: PaymentItem, check: PaymentBankCheck?, asksBank: Boolean, requestedOn: String?) {
    val asked = date(item.scheduledFor)?.takeIf { it != date(item.dueDate) }?.let { " · envio pedido para ${it.take(5)}" }.orEmpty()
    Hero(item, paymentDueLine(item, today(), ", ")?.plus(if (item.paidAt == null) asked else ""), check, asksBank)
    item.attentionReason?.let {
        CardBlock {
            Text("Por que está em atenção", style = MaterialTheme.typography.titleMedium)
            Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodyMedium)
        }
    }
    CardBlock {
        Party("Favorecido", item.payeeName, item.payeeDocument,
            if (item.rail == "barcode") "Nome não consta no boleto" else "Nome não informado na solicitação",
            listOfNotNull(paymentRegisteredPayee(item), item.payeeNote))
        ExpenseSupplier(item)
        HorizontalDivider(color = Tokens.border)
        Party("Pagador", item.payerName, item.payerDocument,
            if (item.rail == "barcode") "Não informado nesta cobrança" else "Não informado na solicitação")
    }
    if (asksBank) BankCheckCard(check)
    CardBlock {
        PaymentFacts(listOfNotNull(
            "Competência" to (paymentCompetence(item.competence) ?: "Não informada"),
            "Origem" to (item.origin ?: "Não informada"),
            "Vencimento" to (date(item.dueDate) ?: "Sem vencimento"),
            date(requestedOn)?.let { "Data solicitada" to it }
                ?: date(item.paidAt)?.let { "Pago em" to it }
                ?: ("Data solicitada" to (date(item.scheduledFor) ?: "Sem data")),
        ))
        if (item.units.size > 1) Fact("Unidades", item.units.joinToString("\n"))
    }
}

@Composable private fun LinkedExpenseCard(expense: LinkedPaymentExpense) {
    CardBlock {
        Text("Despesa vinculada", style = MaterialTheme.typography.titleMedium)
        PaymentFacts(listOfNotNull(
            expense.category?.let { "Plano de contas" to it },
            expense.unitName?.let { "Unidade de origem" to it },
            expense.referenceCenter?.let { "Centro de referência" to it },
            expense.totalValue?.let { "Total da despesa" to paymentMoney(it) },
            expense.installment?.let { "Parcela" to "${it.number} de ${it.count}" },
        ))
        if (expense.allocations.isNotEmpty()) {
            HorizontalDivider(color = Tokens.border)
            Text("Rateio", style = MaterialTheme.typography.titleSmall)
            val percent = remember { NumberFormat.getPercentInstance(brazil).apply { maximumFractionDigits = 2 } }
            expense.allocations.forEach { row ->
                val values = listOfNotNull(percent.format(row.percentage / 100), row.amount?.let(::paymentMoney))
                Fact(row.name, values.joinToString(" · "))
            }
        }
        Fact("Referência da despesa", expense.reference)
    }
}

@Composable private fun BankCheckCard(check: PaymentBankCheck?) {
    val (label, tone, text) = when (check?.result) {
        "loading" -> Triple("Consultando…", Tone.GREY, "Buscando pagamentos com a mesma linha digitável.")
        "clear" -> Triple("Sem duplicidade", Tone.OK, "Nenhum pagamento encontrado para este boleto. A checagem será repetida no envio.")
        "found" -> Triple("Já está no Inter", Tone.WARNING, check.message ?: "O Inter já tem um pagamento para este boleto.")
        "unavailable" -> Triple("Inconclusiva", Tone.DANGER, "Não foi possível confirmar a situação no Inter. Tente novamente.")
        else -> Triple("Pendente", Tone.INFO, "Ao tocar em Enviar boleto, o app consulta se ele já está no Inter.")
    }
    CardBlock {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Consulta ao Inter", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Tag(label, tone)
        }
        Text(text, style = MaterialTheme.typography.bodyMedium)
        check?.checkedAt?.let { at -> runCatching { Instant.parse(at).atZone(ZoneId.of("America/Fortaleza")).format(DateTimeFormatter.ofPattern("HH:mm")) }.getOrNull() }
            ?.let { Text("Consulta feita às $it", color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
    }
}

private data class Step(val title: String, val text: String = "", val done: Boolean = true, val failed: Boolean = false)

/** The path of an order sent to Inter, told from where it is now. */
private fun paymentSteps(item: PaymentItem): List<Pair<String, String>> = listOf(
    if (item.status == "submitting") "Enviando ao banco" to "O envio está em andamento."
    else "Aguardando aprovação no Inter" to "O banco recebeu a ordem.",
    "Agendado no Inter" to "O banco confirmou a data.",
    "Processando" to "O banco está processando.",
    "Aguardando extrato" to "Aguardando o débito no extrato.",
    (if (item.statementMatched) "Pago e conciliado" else "Pago") to
        (if (item.statementMatched) "O débito correspondente foi conciliado." else "Pagamento informado pelo banco."),
)

@Composable private fun PaymentTracking(item: PaymentItem, requestedOn: String?) {
    val bucket = paymentBucket(item)
    val (label, day) = when (bucket) {
        "scheduled" -> "Data agendada" to date(item.scheduledFor)
        "processing" -> "Data do processamento" to date(item.scheduledFor)
        "statement", "paid" -> "Data do pagamento" to date(item.paidAt ?: item.scheduledFor)
        else -> "Data solicitada" to date(requestedOn ?: item.scheduledFor)
    }
    Hero(item, day?.let { "$label: $it" })
    if (item.rail == "barcode") CardBlock {
        Party("Favorecido", item.payeeName, item.payeeDocument, "Nome não consta no boleto", listOfNotNull(paymentRegisteredPayee(item)))
        ExpenseSupplier(item)
    }
    if (label != "Data solicitada") {
        date(requestedOn)?.let { CardBlock { Fact("Data solicitada", it) } }
    }
    item.payeeNote?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
    val steps = if (bucket == "rejected") listOf(Step("Enviado ao Inter", "A ordem chegou ao banco."),
        Step(item.statusLabel, item.attentionReason ?: "O banco recusou a ordem. A solicitação fica para revisão.", failed = true))
    else {
        val index = listOf("approval", "scheduled", "processing", "statement", "paid").indexOf(bucket)
        paymentSteps(item).mapIndexed { i, (title, text) -> Step(title, if (i <= index) text else "", done = i <= index) }
    }
    SectionLabel("Linha do tempo")
    CardBlock {
        Column {
            steps.forEachIndexed { i, step ->
                Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(14.dp).fillMaxHeight()) {
                        Box(Modifier.padding(top = 4.dp).size(12.dp).background(if (step.failed) Tokens.danger else if (step.done) Tokens.accent else Tokens.border, CircleShape))
                        if (i < steps.lastIndex) Box(Modifier.width(2.dp).weight(1f).background(Tokens.border))
                    }
                    Column(Modifier.weight(1f).padding(bottom = 14.dp)) {
                        Text(step.title, color = if (step.done) Tokens.ink else Tokens.muted, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp))
                        if (step.text.isNotBlank()) Text(step.text, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
}

@Composable private fun ExpenseSupplier(item: PaymentItem) {
    paymentSupplierReference(item)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
    paymentSupplierWarning(item)?.let { Text(it, color = Tokens.warning, style = MaterialTheme.typography.bodySmall) }
}

@Composable private fun Party(role: String, name: String?, document: String?, missing: String, notes: List<String> = emptyList()) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(upper(role), color = Tokens.muted, style = MaterialTheme.typography.labelSmall)
        Text(name ?: missing, style = MaterialTheme.typography.titleMedium, color = if (name == null) Tokens.muted else Tokens.ink)
        document?.let { Text((if ('/' in it) "CNPJ " else "CPF ") + it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontFamily = CodeFont, fontSize = 13.sp)) }
        notes.forEach { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable private fun Fact(label: String, value: String, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        Text(value, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold))
    }
}

@Composable private fun PaymentFacts(facts: List<Pair<String, String>>) {
    facts.chunked(2).forEach { pair ->
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            pair.forEach { (label, value) -> Fact(label, value, Modifier.weight(1f)) }
            if (pair.size == 1) Spacer(Modifier.weight(1f))
        }
    }
}

/** The archived PDF, drawn inside the app; the temporary copy is deleted as soon as it is read. */
@Composable internal fun PaymentPdf(bytes: ByteArray) {
    val context = LocalContext.current
    val pages by produceState<List<Bitmap>?>(initialValue = null, bytes) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                val temporary = java.io.File.createTempFile("boleto-", ".pdf", context.cacheDir)
                try {
                    temporary.writeBytes(bytes)
                    ParcelFileDescriptor.open(temporary, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
                        PdfRenderer(descriptor).use { renderer ->
                            (0 until minOf(renderer.pageCount, 4)).map { index ->
                                renderer.openPage(index).use { page ->
                                    val ratio = (2000f / maxOf(page.width, page.height)).coerceAtMost(3f)
                                    val bitmap = Bitmap.createBitmap((page.width * ratio).toInt().coerceAtLeast(1), (page.height * ratio).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
                                    bitmap.eraseColor(android.graphics.Color.WHITE)
                                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                    bitmap
                                }
                            }
                        }
                    }
                } finally { temporary.delete() }
            }.getOrElse { emptyList() }
        }
    }
    val rendered = pages
    if (rendered == null) Text("Abrindo o PDF…", color = Tokens.muted)
    else if (rendered.isEmpty()) Text("Não foi possível mostrar este PDF. Abra pelo Coala One.", color = Tokens.danger)
    else rendered.forEachIndexed { index, bitmap ->
        Image(bitmap.asImageBitmap(), contentDescription = "Página ${index + 1} do boleto", contentScale = ContentScale.FillWidth, modifier = Modifier.fillMaxWidth())
    }
}

package com.coalaone.go.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.coalaone.go.data.*
import java.text.NumberFormat
import java.time.YearMonth
import java.util.Locale

private val br = Locale.forLanguageTag("pt-BR")
private const val SECTION_MONTH = "month"
private const val SECTION_CHAT = "chat"
private const val SECTION_CLOSE = "close"
private fun dayLabel(value: String?) = payrollDate(value) ?: "—"
private fun moneyCents(value: Long?) = value?.let { NumberFormat.getCurrencyInstance(br).format(it / 100.0) } ?: "Sem valor legível"
private fun money(value: Double?) = value?.let { NumberFormat.getCurrencyInstance(br).format(it) } ?: "Valor indisponível"
private fun capitalized(value: String) = value.replaceFirstChar { it.uppercase(br) }
private fun periodTitle(competence: String) = "${capitalized(payrollMonthName(competence))} de ${competence.take(4)}"
internal fun readableStatus(status: String?) = when (status) {
    "available" -> "Disponível"; "not_available" -> "Ainda indisponível"; "not_started" -> "Aguardando escolha"
    "preparing" -> "Preparando assinatura"; "creating" -> "Preparando link de assinatura"
    "uncertain" -> "Assinatura em acompanhamento"; "storage_uncertain" -> "Documento em acompanhamento"
    "sent" -> "Link de assinatura enviado"; "signed" -> "Assinado"; "refused" -> "Recusado definitivamente"
    "open" -> "Aberta"; "closed" -> "Encerrada"; "paid" -> "Pago"; "awaiting_financial_authorization" -> "Aguardando autorização financeira"
    "awaiting_payment" -> "Aguardando pagamento"; "awaiting_hr" -> "Aguardando RH"
    "awaiting_employee" -> "Aguardando sua resposta"; "none" -> "Sem conversa"
    else -> "Em acompanhamento"
}

@Composable fun PayrollScreen(vm: PayrollViewModel, onBack: () -> Unit) {
    val owner = LocalOwner.current
    val viewing = LocalDeveloperViewAsActive.current
    LaunchedEffect(owner, viewing) { vm.bind(owner, viewing) }
    DisposableEffect(vm) { onDispose { vm.leaveScreen() } }
    val raw by vm.state.collectAsStateWithLifecycle()
    val state = raw.visibleFor(owner, viewing)
    val context = LocalContext.current
    val competence = state.competence
    var section by rememberSaveable(competence) { mutableStateOf(SECTION_MONTH) }
    var selectedConversation by remember(competence) { mutableStateOf<String?>(null) }
    // Cada texto tem a sua variável: o motivo da recusa nunca é reaproveitado no encerramento da conversa.
    var draft by remember(competence) { mutableStateOf("") }
    var refusalReason by remember(competence) { mutableStateOf("") }
    var closeReason by remember(competence) { mutableStateOf("") }
    var closeResult by remember(competence) { mutableStateOf<String?>(null) }
    var confirmation by remember(competence) { mutableStateOf<String?>(null) }
    var sentRevision by remember(competence) { mutableStateOf<Int?>(null) }
    var openSent by remember(competence) { mutableStateOf(false) }
    var closeSent by remember(competence) { mutableStateOf(false) }
    var chosenRubrics by remember(competence) { mutableStateOf(setOf<String>()) }

    val signatureStatus = state.signature?.status
    val conversations = state.conversations
    val activeId = conversations?.activeConversationId
    val canOpen = payrollCanOpenConversation(signatureStatus, conversations)
    val target = payrollChatTarget(selectedConversation, conversations, canOpen)
    val thread = state.conversation?.takeIf { it.conversation.id == target }
    val activeThread = thread?.takeIf { it.conversation.id == activeId && it.conversation.status == "open" }

    LaunchedEffect(competence, state.chatRequested) {
        if (competence != null && state.chatRequested) { section = SECTION_CHAT; vm.chatShown() }
    }
    LaunchedEffect(section, target, state.conversation?.conversation?.id) {
        if (section != SECTION_MONTH && target != null && state.conversation?.conversation?.id != target) vm.conversation(target)
    }
    // O texto só é limpo quando o servidor confirma; numa falha ele continua na tela para nova tentativa.
    LaunchedEffect(activeThread?.conversation?.revision) {
        val sent = sentRevision
        val revision = activeThread?.conversation?.revision
        if (sent != null && revision != null && revision > sent) { draft = ""; sentRevision = null }
    }
    LaunchedEffect(activeId) { if (openSent && activeId != null) { draft = ""; openSent = false; selectedConversation = null; chosenRubrics = emptySet() } }
    LaunchedEffect(activeId, conversations) {
        if (closeSent && conversations != null && activeId == null) {
            closeSent = false; closeReason = ""; closeResult = null; section = SECTION_MONTH
        }
    }
    // Uma leitura a mais por mês aberto: a situação da ordem atual. A ordem anterior continua sob toque.
    val currentOrder = state.payments.firstOrNull { it.paymentAvailable }?.cycleId
    val currentOrderLoaded = currentOrder != null && state.paymentStates.containsKey("$currentOrder:current")
    LaunchedEffect(competence, currentOrder, currentOrderLoaded) {
        if (competence != null && currentOrder != null && !currentOrderLoaded) vm.payment(currentOrder, "current")
    }

    val back: () -> Unit = {
        when {
            competence == null || viewing -> onBack()
            section == SECTION_CLOSE -> section = SECTION_CHAT
            section == SECTION_CHAT -> section = SECTION_MONTH
            else -> vm.loadYear(competence?.take(4)?.toIntOrNull() ?: state.year)
        }
        Unit
    }
    BackHandler(enabled = competence != null && !viewing) { back() }
    val openPdf: (java.io.File) -> Unit = { file -> if (vm.canOpenPersonalResource()) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    } }
    val openPersonalLink: (String) -> Unit = { link -> vm.openLink(link) { checked ->
        val uri = Uri.parse(checked)
        context.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
    } }
    val feedback = Feedback(state.busy, state.error, state.notice)

    if (viewing) {
        Page("Meu contracheque", feedback, onBack, showConnectivityNotice = false) {
            EmptyState("Consulta pessoal indisponível", "Saia de Visualizar como para abrir os seus contracheques.")
        }
        return
    }
    if (competence == null) {
        PayrollYear(vm, state, feedback, onBack)
        return
    }
    val detail = state.detail
    val released = detail != null && detail.status != "not_available"
    val decisionFooter: @Composable ColumnScope.() -> Unit = {
        PayrollDecisionFooter(
            footer = payrollFooterState(signatureStatus, conversations, state.signature?.rectificationPending == true),
            signatureStatus = signatureStatus,
            signedAvailable = state.signature?.signedAvailable == true,
            busy = state.busy,
            confirmation = confirmation,
            refusalReason = refusalReason,
            onRefusalReason = { refusalReason = it },
            onConfirmation = { confirmation = it },
            onSign = { confirmation = null; vm.action("sign", onLink = openPersonalLink) },
            onRefuse = { confirmation = null; vm.action("refuse", refusalReason) },
            onChat = { selectedConversation = null; section = SECTION_CHAT },
            onContinue = { vm.requestLink(openPersonalLink) },
            onSignedPdf = { vm.download("signed", onReady = openPdf) },
        )
    }
    when {
        section == SECTION_CHAT && released -> Page("payroll-chat-$competence", feedback, back,
            header = { TopBar("Conversa com o RH", busy = state.busy, onBack = back, kicker = periodTitle(competence)) },
            footer = {
                when {
                    activeThread != null -> {
                        Field("Mensagem", draft, !state.busy) { draft = it }
                        Action("Enviar", state.busy, enabled = draft.isNotBlank()) {
                            sentRevision = activeThread.conversation.revision
                            vm.action("message", draft)
                        }
                        Action("Finalizar conversa", state.busy, secondary = true) { vm.finishingConversation(); section = SECTION_CLOSE }
                    }
                    canOpen && selectedConversation == null -> {
                        Field("Sua dúvida (mínimo 10 caracteres)", draft, !state.busy) { draft = it }
                        Action("Enviar", state.busy, enabled = draft.trim().length >= 10) {
                            openSent = true
                            vm.action("open", draft, rubricCodes = chosenRubrics.toList())
                        }
                    }
                    signatureStatus == "signed" || signatureStatus == "refused" ->
                        Text("Somente leitura: a assinatura deste mês já foi encerrada.", color = Tokens.muted)
                    selectedConversation != null -> Action(if (activeId != null) "Voltar à conversa aberta" else "Nova dúvida",
                        state.busy, secondary = true) { selectedConversation = null }
                    else -> Text("Conversa disponível somente para consulta.", color = Tokens.muted)
                }
            },
            onRefresh = { vm.refreshMonth(); target?.let { vm.conversation(it) } },
            showConnectivityNotice = false) {
            PayrollChat(vm, state, thread, target, state.detail?.printed?.lines.orEmpty(), chosenRubrics,
                { code -> chosenRubrics = if (code in chosenRubrics) chosenRubrics - code else chosenRubrics + code }) { selectedConversation = it }
        }
        section == SECTION_CLOSE && released -> Page("payroll-close-$competence", feedback, back,
            header = { TopBar("Finalizar conversa", busy = state.busy, onBack = back, kicker = periodTitle(competence)) },
            footer = {
                Action("Finalizar conversa", state.busy,
                    enabled = activeThread != null && closeResult != null && closeReason.trim().length >= 10) {
                    val chosen = closeResult ?: return@Action
                    closeSent = true
                    vm.action("close", closeReason, chosen)
                }
            },
            showConnectivityNotice = false) {
            Text("Sua dúvida foi resolvida?", style = MaterialTheme.typography.titleMedium)
            CloseChoice("Resolvida", "O RH esclareceu o que eu precisava.", closeResult == "resolved", !state.busy) { closeResult = "resolved" }
            CloseChoice("Não resolvida", "Ainda não concordo ou não entendi.", closeResult == "unresolved", !state.busy) { closeResult = "unresolved" }
            Field("Explique (mínimo 10 caracteres)", closeReason, !state.busy) { closeReason = it }
            Text("Finalizar libera a decisão de assinatura. O histórico continua para consulta.", color = Tokens.muted,
                style = MaterialTheme.typography.bodySmall)
        }
        else -> Page("payroll-month-$competence", feedback, back,
            header = { TopBar("Meu contracheque", busy = state.busy, onBack = back, kicker = periodTitle(competence)) },
            footer = decisionFooter.takeIf { released },
            onRefresh = { vm.refreshMonth() },
            showConnectivityNotice = false) {
            if (detail == null) Text("Carregando a folha selecionada…", color = Tokens.muted)
            else if (!released) {
                EmptyState("Folha ainda indisponível", "O contracheque ainda não foi liberado. O andamento do pagamento aparece abaixo quando existir.")
                PayrollPayments(vm, state, openPdf)
            } else PayrollMonthContent(vm, state, detail, openPdf) { selectedConversation = null; section = SECTION_CHAT }
        }
    }
}

@Composable private fun YearArrow(glyph: String, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).border(1.dp, Tokens.onDark.copy(alpha = .14f), RoundedCornerShape(12.dp))
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center) {
        Text(glyph, color = if (enabled) Tokens.onDark else Tokens.onDark.copy(alpha = .35f), style = MaterialTheme.typography.titleLarge)
    }
}

@Composable private fun PayrollYear(vm: PayrollViewModel, state: PayrollState, feedback: Feedback, onBack: () -> Unit) {
    val today = YearMonth.now()
    Page("payroll-year-${state.year}", feedback, onBack,
        header = {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { TopBar(state.year.toString(), busy = state.busy, onBack = onBack, kicker = "Contracheques") }
                YearArrow("‹", "Ano anterior", !state.busy) { vm.loadYear(state.year - 1) }
                YearArrow("›", "Próximo ano", !state.busy && state.year < today.year) { vm.loadYear(state.year + 1) }
            }
        },
        onRefresh = { vm.loadYear(state.year) },
        showConnectivityNotice = false) {
        (1..12).chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                pair.forEach { month ->
                    val competence = "%04d-%02d".format(Locale.ROOT, state.year, month)
                    val item = state.months.firstOrNull { it.competence == competence }
                    MonthCell(competence, payrollMonthCell(competence, item, today), !state.busy, Modifier.weight(1f).fillMaxHeight()) {
                        vm.openMonth(competence)
                    }
                }
            }
        }
        if (!state.busy && state.error == null && state.months.isEmpty())
            Text("Nenhum contracheque liberado neste ano.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        state.nextMonthCursor?.let { Action("Carregar mais meses", state.busy, secondary = true) { vm.loadYear(state.year, true) } }
    }
}

@Composable private fun MonthCell(competence: String, cell: PayrollMonthCell, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    val fill = when (cell) { PayrollMonthCell.Signed -> Tokens.okBg; PayrollMonthCell.Consult, PayrollMonthCell.Future -> Tokens.soft; else -> Tokens.surface }
    val line = when (cell) { PayrollMonthCell.Signed -> Tokens.okBorder; PayrollMonthCell.Released -> Tokens.accent; else -> Tokens.border }
    val label = when (cell) {
        PayrollMonthCell.Signed -> "✓ Assinado"
        PayrollMonthCell.Refused -> "Não assinado"
        PayrollMonthCell.Released -> "Disponível"
        PayrollMonthCell.Consult -> "Consultar pagamento"
        PayrollMonthCell.Future -> "Ainda não"
    }
    val ink = when (cell) { PayrollMonthCell.Signed -> Tokens.ok; PayrollMonthCell.Refused -> Tokens.warning; PayrollMonthCell.Released -> Tokens.wine; else -> Tokens.muted }
    val dimmed = cell == PayrollMonthCell.Consult || cell == PayrollMonthCell.Future
    Column(modifier.heightIn(min = 68.dp).clip(shape).background(fill).border(1.dp, line, shape)
        .clickable(enabled = enabled && cell != PayrollMonthCell.Future, role = Role.Button, onClick = onClick)
        .padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(capitalized(payrollMonthName(competence)), color = if (dimmed) Tokens.muted else Tokens.ink, style = MaterialTheme.typography.titleMedium)
        Text(label, color = ink, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold))
    }
}

@Composable private fun PayrollMonthContent(vm: PayrollViewModel, state: PayrollState, detail: PayrollDetail,
    openPdf: (java.io.File) -> Unit, onChat: () -> Unit) {
    val printed = detail.printed
    val totals = printed?.totals.orEmpty()
    val gross = payrollPrintedTotal(totals, PayrollTotalKind.Gross)
    val deductions = payrollPrintedTotal(totals, PayrollTotalKind.Deductions)
    val net = payrollPrintedTotal(totals, PayrollTotalKind.Net)
    val signatureStatus = state.signature?.status ?: detail.signatureStatus
    CardBlock(selected = true) {
        Text("Líquido", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold))
        Text(net?.let { moneyCents(it) } ?: "Não identificado no documento",
            style = if (net != null) MaterialTheme.typography.headlineLarge.copy(fontSize = 32.sp, lineHeight = 40.sp) else MaterialTheme.typography.titleMedium)
        when (signatureStatus) {
            "signed" -> StatusChip(payrollSignatureSeal(signatureStatus), Tokens.ok, Tokens.okBg)
            "refused" -> StatusChip(payrollSignatureSeal(signatureStatus), Tokens.warning, Tokens.warningBg)
            else -> StatusChip(payrollSignatureSeal(signatureStatus), Tokens.info, Tokens.infoBg)
        }
        Text("Empregador: ${detail.point?.employer?.legalName ?: "conforme documento"}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
    }
    if (state.signature?.rectificationPending == true && signatureStatus == "not_started") CardBlock {
        Text("Correção em andamento", style = MaterialTheme.typography.titleMedium)
        Text(payrollRectificationText(state.signature), color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
    }
    state.signature?.decisions.orEmpty().takeIf { it.isNotEmpty() && signatureStatus == "not_started" }?.let { decisions ->
        CardBlock {
            Text("Decisões do RH sobre o recibo", style = MaterialTheme.typography.titleMedium)
            decisions.forEach { Text(payrollDecisionText(it), color = Tokens.ink, style = MaterialTheme.typography.bodySmall) }
        }
    }
    PayrollPayments(vm, state, openPdf)
    val others = payrollOtherTotals(totals)
    if (gross != null || net != null || others.isNotEmpty()) CardBlock {
        Text("Resumo", style = MaterialTheme.typography.titleMedium)
        gross?.let { ExplainedRow("summary-gross", "Bruto", null, moneyCents(it), "Total do que entra, como está impresso no documento.") }
        net?.let { ExplainedRow("summary-net", "Líquido", null, moneyCents(it), "Valor a receber, como está impresso no documento.") }
        others.forEach { AmountRow(it.label, moneyCents(it.amountCents)) }
    }
    val lines = printed?.lines.orEmpty()
    val canAsk = payrollCanOpenConversation(state.signature?.status, state.conversations) || state.conversations?.activeConversationId != null
    PayrollLines("O que entra", lines.filter { it.side == "earning" }, "Total que entra", gross, canAsk)
    PayrollLines("O que sai", lines.filter { it.side == "deduction" }, "Total que sai", deductions, canAsk)
    PayrollLines("Outras linhas", lines.filter { it.side != "earning" && it.side != "deduction" }, "", null, canAsk)
    printed?.bases.orEmpty().takeIf { it.isNotEmpty() }?.let { bases -> CardBlock {
        Text("Bases de cálculo", style = MaterialTheme.typography.titleMedium)
        bases.forEach { AmountRow(it.label, moneyCents(it.amountCents)) }
    } }
    Text("Valores exibidos como aparecem no documento conferido. O aplicativo não recalcula a folha.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
    PayrollPointCard(detail.point, state.competence.orEmpty())
    val list = state.conversations
    CardBlock {
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(enabled = !state.busy && list != null, role = Role.Button, onClick = onChat),
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Conversa deste mês", style = MaterialTheme.typography.titleMedium)
                Text(when {
                    list == null -> "Carregando conversas…"
                    list.activeConversationId != null -> "Conversa aberta"
                    list.items.isEmpty() -> "Nenhuma conversa nesta competência"
                    else -> "Ver o histórico"
                }, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
            Text("›", color = Tokens.muted, style = MaterialTheme.typography.titleLarge)
        }
    }
    list?.items?.filter { it.result != null }?.maxByOrNull { it.closedAt.orEmpty() }?.let { closed ->
        payrollConversationResultLabel(closed.result)?.let { result -> CardBlock {
            Text("Resultado da conversa", style = MaterialTheme.typography.titleMedium)
            Text("$result${closed.closedAt?.let { " · ${dayLabel(it)}" } ?: ""}", color = Tokens.muted)
        } }
    }
}

@Composable private fun AmountRow(label: String, value: String, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(label, modifier = Modifier.weight(1f), fontWeight = if (strong) FontWeight.Bold else FontWeight.Normal)
        Text(value, fontWeight = if (strong) FontWeight.Bold else FontWeight.SemiBold)
    }
}

/** Nome sublinhado: o toque abre a explicação, sem ocupar a tela antes disso. */
@Composable private fun ExplainedRow(key: String, name: String, reference: String?, value: String, explanation: String) {
    var open by rememberSaveable(key) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (open) "Ocultar explicação" else "Ver explicação") { open = !open }
        .heightIn(min = 44.dp).padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) {
                Text(name, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline)
                reference?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
            }
            Text(value, fontWeight = FontWeight.SemiBold)
        }
        if (open) Text(explanation, color = Tokens.muted, style = MaterialTheme.typography.bodySmall,
            modifier = Modifier.fillMaxWidth().background(Tokens.soft, RoundedCornerShape(10.dp)).padding(10.dp))
    }
}

@Composable private fun PayrollLines(title: String, lines: List<PayrollLine>, totalLabel: String, total: Long?, canAsk: Boolean) {
    if (lines.isEmpty() && total == null) return
    CardBlock {
        Text(title, style = MaterialTheme.typography.titleMedium)
        lines.forEachIndexed { index, line ->
            val reference = listOfNotNull(line.code, line.reference).joinToString(" · ").ifBlank { null }
            ExplainedRow("$title-$index-${line.code}-${line.description}", line.description, reference, moneyCents(line.amountCents),
                line.publicExplanation?.takeIf(String::isNotBlank)
                    ?: "Ainda não há explicação cadastrada para “${line.description}”. " +
                    if (canAsk) "Pergunte ao RH em “Conversa deste mês”." else "Procure o RH.")
        }
        total?.let {
            HorizontalDivider(color = Tokens.border)
            AmountRow(totalLabel, moneyCents(it), strong = true)
        }
    }
}

@Composable private fun PayrollPointCard(point: PayrollPoint?, competence: String) {
    var open by rememberSaveable(competence) { mutableStateOf(false) }
    val days = point?.days.orEmpty()
    CardBlock {
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button, onClickLabel = if (open) "Recolher folha de ponto" else "Abrir folha de ponto") { open = !open },
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Folha de ponto", style = MaterialTheme.typography.titleMedium)
                Text("Registros do ponto do mês · ${days.size} dia(s)", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
            DropdownChevron(open, Tokens.muted)
        }
        // O aviso de espelho incompleto aparece mesmo com a seção recolhida.
        if (point?.truncated == true) Text("Espelho incompleto. Procure o RH para conferência.", color = Tokens.warning)
        if (open) days.forEach { day -> Column(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
            Text("${dayLabel(day.date)} · ${day.shift ?: "Sem escala"}", fontWeight = FontWeight.SemiBold)
            Text("Batidas: ${day.punches.joinToString(" · ") { "${it.time} (${when (it.mark) { "included" -> "incluída"; "discarded" -> "desconsiderada"; else -> "original" }})${it.nsr?.let { nsr -> " · NSR $nsr" } ?: ""}" }.ifBlank { "nenhuma" }}", color = Tokens.muted)
            Text("Horas em pares: ${day.pairedMinutes?.let { "%02d:%02d".format(it / 60, it % 60) } ?: "sem soma disponível"}", color = Tokens.muted)
            if (day.absences.isNotEmpty()) Text("Ausências: ${day.absences.joinToString()}", color = Tokens.muted)
        } }
    }
}

@Composable private fun PayrollPayments(vm: PayrollViewModel, state: PayrollState, openPdf: (java.io.File) -> Unit) {
    CardBlock {
        Text("Pagamento", style = MaterialTheme.typography.titleMedium)
        if (state.payments.isEmpty()) Text("Nenhum andamento financeiro disponível nesta competência.", color = Tokens.muted)
        else if (state.payments.none { it.paymentAvailable || it.previousPaymentAvailable })
            Text("Ordem de pagamento ainda não registrada.", color = Tokens.muted)
        state.payments.forEach { item ->
            if (item.paymentAvailable) PaymentRow(vm, state, item.cycleId, "current", openPdf)
            if (item.previousPaymentAvailable) PaymentRow(vm, state, item.cycleId, "previous", openPdf)
        }
        state.nextPaymentCursor?.let { Action("Carregar mais pagamentos", state.busy, secondary = true) { vm.loadMorePayments() } }
    }
}

@Composable private fun PaymentRow(vm: PayrollViewModel, state: PayrollState, cycleId: String, source: String,
    openPdf: (java.io.File) -> Unit) {
    val previous = source == "previous"
    val status = state.paymentStates["$cycleId:$source"]
    if (status == null) {
        Action(if (previous) "Ver ordem anterior" else "Ver pagamento", state.busy, secondary = true) { vm.payment(cycleId, source) }
        return
    }
    val view = payrollPaymentView(status)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (previous) Text("Ordem anterior", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold))
        Text(view.title, fontWeight = FontWeight.Bold, color = when (view.tone) {
            PayrollPaymentTone.Paid -> Tokens.ok; PayrollPaymentTone.Problem -> Tokens.danger; PayrollPaymentTone.Waiting -> Tokens.ink })
        Text(money(status.amount), color = Tokens.muted)
        status.paidAt?.let { Text("Pago em ${dayLabel(it)}", color = Tokens.muted) }
            ?: status.scheduledFor?.let { Text("Previsto para ${dayLabel(it)}", color = Tokens.muted) }
        view.support?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
        if (status.proofAvailable) Action(if (previous) "Baixar comprovante da ordem anterior" else "Baixar comprovante de pagamento",
            state.busy, secondary = true) { vm.download("proof", cycleId, source, openPdf) }
    }
}

@Composable private fun PayrollDecisionFooter(footer: PayrollFooterState, signatureStatus: String?, signedAvailable: Boolean,
    busy: Boolean, confirmation: String?, refusalReason: String, onRefusalReason: (String) -> Unit,
    onConfirmation: (String?) -> Unit, onSign: () -> Unit, onRefuse: () -> Unit, onChat: () -> Unit,
    onContinue: () -> Unit, onSignedPdf: () -> Unit) {
    when (footer) {
        PayrollFooterState.Loading -> Text("Carregando a situação da assinatura…", color = Tokens.muted)
        PayrollFooterState.Decide -> when (confirmation) {
            "sign" -> InlineConfirmation("Tem certeza que quer assinar? Você vai receber o seu link pessoal para assinar no provedor.", busy, { onConfirmation(null) }, "Sim, assinar", onSign)
            "refuse" -> CardBlock {
                Text("Depois de confirmar, não será possível assinar. O pagamento não muda.")
                Field("Motivo (opcional)", refusalReason, !busy, onChange = onRefusalReason)
                Action("Voltar", busy, secondary = true) { onConfirmation(null) }
                Action("Confirmar: não assinar", busy, onClick = onRefuse)
            }
            else -> {
                Action("Assinar contracheque", busy) { onConfirmation("sign") }
                Action("Conversar com o RH", busy, secondary = true, onClick = onChat)
                TextButton(onClick = { onConfirmation("refuse") }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                    Text("Não assinar", color = Tokens.muted)
                }
            }
        }
        PayrollFooterState.ConversationOpen -> {
            Action("Assinar contracheque", busy, enabled = false) {}
            Text("Finalize a conversa para assinar ou não.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
            Action("Conversar com o RH", busy, secondary = true, onClick = onChat)
        }
        PayrollFooterState.RectificationPending -> {
            Action("Assinar contracheque", busy, enabled = false) {}
            Text("O RH reconheceu uma correção neste recibo. $PAYROLL_RECTIFICATION_LOCK_TEXT",
                color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
            Action("Conversar com o RH", busy, secondary = true, onClick = onChat)
        }
        PayrollFooterState.ContinueSignature -> Action("Continuar assinatura", busy, onClick = onContinue)
        PayrollFooterState.InProgress -> Text("${readableStatus(signatureStatus)}. Puxe a tela para atualizar.", color = Tokens.muted)
        PayrollFooterState.Signed -> if (signedAvailable) Action("Baixar PDF assinado", busy, onClick = onSignedPdf)
            else Text("Contracheque assinado. O PDF assinado ainda não está disponível.", color = Tokens.muted)
        PayrollFooterState.Refused -> Text("Assinatura encerrada. O pagamento não muda.", color = Tokens.muted)
    }
}

@Composable private fun PayrollChat(vm: PayrollViewModel, state: PayrollState, thread: PayrollConversationDetail?,
    target: String?, lines: List<PayrollLine>, chosen: Set<String>, onToggleRubric: (String) -> Unit, onSelect: (String) -> Unit) {
    val list = state.conversations
    if (list == null) { Text("Carregando conversas…", color = Tokens.muted); return }
    if (target == null) {
        EmptyState("Escreva sua dúvida sobre este mês", "O RH responde por aqui.")
        val choices = lines.filter { !it.code.isNullOrBlank() }
        if (choices.isNotEmpty()) CardBlock {
            Text("Sobre quais rubricas? (opcional)", style = MaterialTheme.typography.titleMedium)
            choices.forEach { line -> RubricChoice(line, line.code in chosen, !state.busy) { onToggleRubric(line.code.orEmpty()) } }
        }
    } else if (thread == null) Text("Carregando a conversa…", color = Tokens.muted)
    else {
        val conversation = thread.conversation
        Text(payrollConversationHint(conversation), color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        if (conversation.rubrics.isNotEmpty()) CardBlock {
            Text("Rubricas em conversa", style = MaterialTheme.typography.titleMedium)
            conversation.rubrics.forEach { rubric -> Text("${rubric.name}${rubric.code.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""}", color = Tokens.ink) }
        }
        val pending = payrollPendingSummary(conversation, thread.messages.items)
        state.nextMessageCursor?.let { Action("Mensagens anteriores", state.busy, secondary = true) { vm.conversation(conversation.id, true) } }
        thread.messages.items.sortedBy { it.sequence }.forEachIndexed { index, message ->
            if (message.kind == "summary") SummaryCard(message, pending?.id == message.id, state.busy,
                onConfirm = { vm.action("confirmSummary", summaryId = message.id) },
                onDoubt = { text -> vm.action("requestReview", text, summaryId = message.id) })
            else MessageBubble(message, index)
        }
        if (conversation.status == "open" && state.conversations?.activeConversationId == conversation.id) {
            val addable = payrollRubricsAvailable(lines, conversation.rubrics.map { it.code })
            if (addable.isNotEmpty()) {
                SectionLabel("Incluir outra rubrica na conversa")
                addable.forEach { line -> Action("Incluir: ${line.description}", state.busy, secondary = true) {
                    vm.action("addRubric", rubricCodes = listOf(line.code.orEmpty())) } }
            }
        }
    }
    val otherConversations = list.items.filter { it.id != target }
    if (otherConversations.isNotEmpty()) SectionLabel("Outras conversas deste mês")
    otherConversations.forEach { item ->
        Action("${readableStatus(item.status)} · ${dayLabel(item.openedAt)}", state.busy, secondary = true) { onSelect(item.id) }
    }
    list.nextCursor?.let { Action("Conversas anteriores", state.busy, secondary = true) { vm.loadMoreConversations() } }
}

@Composable private fun RubricChoice(line: PayrollLine, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(if (selected) Tokens.accentSoft else Tokens.surface)
        .border(if (selected) 2.dp else 1.dp, if (selected) Tokens.accent else Tokens.border, shape)
        .selectable(selected, enabled, Role.Checkbox, onClick).padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(if (selected) "✓" else "○", color = if (selected) Tokens.accent else Tokens.muted)
        Column(Modifier.weight(1f)) {
            Text(line.description, fontWeight = FontWeight.SemiBold)
            Text(listOfNotNull(line.code, line.reference).joinToString(" · "), color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        }
        Text(moneyCents(line.amountCents), fontWeight = FontWeight.SemiBold)
    }
}

/** Resumo do RH: a colaboradora confirma ("Está esclarecido") ou pede revisão ("Ainda tenho dúvida"), com texto obrigatório. */
@Composable private fun SummaryCard(message: PayrollMessage, pending: Boolean, busy: Boolean, onConfirm: () -> Unit, onDoubt: (String) -> Unit) {
    var doubting by rememberSaveable(message.id) { mutableStateOf(false) }
    var doubt by rememberSaveable(message.id) { mutableStateOf("") }
    CardBlock(selected = pending) {
        Text("Resumo do RH", style = MaterialTheme.typography.titleMedium)
        message.authorName?.let { Text("Enviado por $it · ${payrollDateTime(message.at) ?: ""}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
        message.summary?.items.orEmpty().forEach { item ->
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(item.name, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    StatusChip(payrollRubricStatusLabel(item.status), if (item.status == "rectify") Tokens.warning else Tokens.ok,
                        if (item.status == "rectify") Tokens.warningBg else Tokens.okBg)
                }
                item.conclusion?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
            }
        }
        if (pending) {
            if (!doubting) {
                Action("Está esclarecido", busy, onClick = onConfirm)
                Action("Ainda tenho dúvida", busy, secondary = true) { doubting = true }
            } else {
                Field("Qual é a sua dúvida?", doubt, !busy) { doubt = it }
                Action("Pedir revisão ao RH", busy, enabled = doubt.isNotBlank()) { onDoubt(doubt) }
                Action("Voltar", busy, secondary = true) { doubting = false }
            }
        } else payrollSummaryStateLabel(message.state)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable private fun MessageBubble(message: PayrollMessage, index: Int) {
    val mine = message.authorRole != "hr"
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Bottom) {
        if (!mine) { PersonBadge(message.authorName ?: "RH", message.authorPhotoUrl, index, size = 32); Spacer(Modifier.width(6.dp)) }
        Column(Modifier.fillMaxWidth(.8f).background(if (mine) Tokens.accentSoft else Tokens.surface, RoundedCornerShape(16.dp))
            .border(1.dp, if (mine) Tokens.accentSoft else Tokens.border, RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(if (mine) "Você" else message.authorName ?: "RH", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold))
            Text(message.text)
            payrollDateTime(message.at)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
        }
        if (mine) { Spacer(Modifier.width(6.dp)); PersonBadge(message.authorName ?: "Você", message.authorPhotoUrl, index + 1, size = 32) }
    }
}

@Composable private fun CloseChoice(title: String, hint: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(if (selected) Tokens.accentSoft else Tokens.surface)
        .border(if (selected) 2.dp else 1.dp, if (selected) Tokens.accent else Tokens.border, shape)
        .selectable(selected, enabled, Role.RadioButton, onClick).padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Text(hint, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
    }
}

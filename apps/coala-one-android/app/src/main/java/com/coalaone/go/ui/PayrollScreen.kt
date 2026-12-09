package com.coalaone.go.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.coalaone.go.data.*
import java.text.NumberFormat
import java.time.LocalDate
import java.util.Locale

private val br = Locale.forLanguageTag("pt-BR")
private fun monthLabel(value: String) = runCatching {
    val parts = value.split("-"); "${parts[1]}/${parts[0]}"
}.getOrDefault(value)
private fun dayLabel(value: String?) = value?.takeIf { it.length >= 10 }?.let { "${it.substring(8, 10)}/${it.substring(5, 7)}/${it.substring(0, 4)}" } ?: "—"
private fun moneyCents(value: Long?) = value?.let { NumberFormat.getCurrencyInstance(br).format(it / 100.0) } ?: "Sem valor legível"
private fun money(value: Double?) = value?.let { NumberFormat.getCurrencyInstance(br).format(it) } ?: "Valor indisponível"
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
    var draft by remember(state.competence, state.conversation?.conversation?.id) { mutableStateOf("") }
    var reason by remember(state.competence) { mutableStateOf("") }
    var result by remember(state.competence) { mutableStateOf("resolved") }
    var confirmation by remember(state.competence) { mutableStateOf<String?>(null) }
    var selectedMonth by remember(state.year) { mutableIntStateOf(LocalDate.now().monthValue) }
    val back = { if (state.competence != null) vm.loadYear(state.year) else onBack() }
    val openPdf: (java.io.File) -> Unit = { file -> if (vm.canOpenPersonalResource()) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    } }
    val openPersonalLink: (String) -> Unit = { link -> vm.openLink(link) { checked ->
        val uri = Uri.parse(checked)
        context.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
    } }
    Page(if (state.competence == null) "Meu contracheque" else "Folha de ${monthLabel(state.competence)}",
        Feedback(state.busy, state.error, state.notice), back,
        onRefresh = { if (state.competence == null) vm.loadYear(state.year) else vm.refreshMonth() },
        showConnectivityNotice = false) {
        if (viewing) {
            EmptyState("Consulta pessoal indisponível", "Saia de Visualizar como para abrir os seus contracheques.")
            return@Page
        }
        if (state.competence == null) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton(onClick = { vm.loadYear(state.year - 1) }, enabled = !state.busy) { Text("← Ano") }
                Text(state.year.toString(), style = MaterialTheme.typography.titleLarge)
                TextButton(onClick = { vm.loadYear(state.year + 1) }, enabled = !state.busy && state.year < LocalDate.now().year) { Text("Ano →") }
            }
            if (!state.busy && state.months.isEmpty()) EmptyState("Nenhuma folha disponível", "As folhas liberadas para você aparecerão aqui.")
            state.months.sortedByDescending { it.competence }.forEach { item -> CardBlock {
                Text(monthLabel(item.competence), style = MaterialTheme.typography.titleMedium)
                val status = when (item.signatureStatus) {
                    "signed" -> "Assinado"
                    "refused" -> "Não assinado · recusa final"
                    else -> readableStatus(item.status)
                }
                Text(status, color = when (item.signatureStatus) { "signed" -> Tokens.ok; "refused" -> Tokens.warning; else -> Tokens.muted })
                Action("Abrir ${monthLabel(item.competence)}", state.busy) { vm.openMonth(item.competence) }
            } }
            CardBlock {
                Text("Consultar outra competência", style = MaterialTheme.typography.titleMedium)
                Text("Escolha mês e ano para consultar também o andamento do pagamento, mesmo antes da liberação do contracheque.", color = Tokens.muted)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(onClick = { selectedMonth-- }, enabled = !state.busy && selectedMonth > 1) { Text("← Mês") }
                    Text("%02d/%d".format(selectedMonth, state.year), style = MaterialTheme.typography.titleMedium)
                    TextButton(onClick = { selectedMonth++ }, enabled = !state.busy && selectedMonth < 12) { Text("Mês →") }
                }
                Action("Consultar competência", state.busy) { vm.openMonth("%04d-%02d".format(state.year, selectedMonth)) }
            }
            state.nextMonthCursor?.let { Action("Carregar mais meses", state.busy, secondary = true) { vm.loadYear(state.year, true) } }
            return@Page
        }
        val detail = state.detail
        if (detail == null) { Text("Carregando a folha selecionada…", color = Tokens.muted); return@Page }
        if (detail.status == "not_available") EmptyState("Folha ainda indisponível", "O contracheque ainda não foi liberado. O andamento do pagamento pode aparecer abaixo.")
        else {
        CardBlock(selected = true) {
            Text("Contracheque de ${monthLabel(state.competence)}", style = MaterialTheme.typography.titleLarge)
            Text("Empregador: ${detail.point?.employer?.legalName ?: "conforme documento"}", color = Tokens.muted)
            listOf("earning" to "O que entra", "deduction" to "O que sai", "unknown" to "Outras linhas").forEach { (side, title) ->
                val lines = detail.printed?.lines.orEmpty().filter { it.side == side }
                if (lines.isNotEmpty()) Text(title, style = MaterialTheme.typography.titleMedium)
                lines.forEach { line -> Column(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
                Text("${line.code?.let { "$it · " } ?: ""}${line.description}", fontWeight = FontWeight.SemiBold)
                Text("${line.reference ?: "Sem referência impressa"} · ${moneyCents(line.amountCents)}", color = Tokens.muted)
                line.publicExplanation?.takeIf(String::isNotBlank)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
            } } }
            detail.printed?.bases.orEmpty().forEach { Text("Base: ${it.label} · ${moneyCents(it.amountCents)}") }
            detail.printed?.totals.orEmpty().forEach { Text("${it.label}: ${moneyCents(it.amountCents)}", fontWeight = FontWeight.Bold) }
            Text("Valores exibidos como aparecem no documento conferido. O aplicativo não recalcula a folha.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        }
        CardBlock {
            Text("Ponto da competência", style = MaterialTheme.typography.titleMedium)
            Text("Registros do ponto do mês · ${detail.point?.days?.size ?: 0} dia(s)", color = Tokens.muted)
            if (detail.point?.truncated == true) Text("Espelho incompleto. Procure o RH para conferência.", color = Tokens.warning)
            detail.point?.days.orEmpty().forEach { day -> Column(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                Text("${dayLabel(day.date)} · ${day.shift ?: "Sem escala"}", fontWeight = FontWeight.SemiBold)
                Text("Batidas: ${day.punches.joinToString(" · ") { "${it.time} (${when (it.mark) { "included" -> "incluída"; "discarded" -> "desconsiderada"; else -> "original" }})${it.nsr?.let { nsr -> " · NSR $nsr" } ?: ""}" }.ifBlank { "nenhuma" }}", color = Tokens.muted)
                Text("Horas em pares: ${day.pairedMinutes?.let { "%02d:%02d".format(it / 60, it % 60) } ?: "sem soma disponível"}", color = Tokens.muted)
                if (day.absences.isNotEmpty()) Text("Ausências: ${day.absences.joinToString()}", color = Tokens.muted)
            } }
        }
        CardBlock {
            Text("Conversa com o RH", style = MaterialTheme.typography.titleMedium)
            val list = state.conversations
            if (list == null) Text("Carregando conversas…", color = Tokens.muted)
            else if (list.items.isEmpty()) Text("Nenhuma conversa nesta competência.", color = Tokens.muted)
            list?.items?.forEach { item -> Action("${readableStatus(item.status)} · ${dayLabel(item.openedAt)}", state.busy, secondary = true) { vm.conversation(item.id) } }
            list?.nextCursor?.let { Action("Conversas anteriores", state.busy, secondary = true) { vm.loadMoreConversations() } }
            if (list?.activeConversationId == null && detail.signatureStatus == "not_started") {
                OutlinedTextField(draft, { draft = it }, label = { Text("Sua dúvida para o RH") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                Action("Revisar abertura", state.busy, enabled = draft.trim().length >= 10) { confirmation = "open" }
            }
            state.conversation?.let { thread ->
                Text("Conversa ${readableStatus(thread.conversation.status)}", fontWeight = FontWeight.SemiBold)
                Text(if (thread.conversation.waitingFor == "hr") "O prazo de 48 horas está pausado enquanto o RH responde."
                    else "Aguardando sua resposta; confira o prazo na conversa.", color = Tokens.muted)
                thread.messages.items.forEach { message -> Text("${if (message.authorRole == "hr") message.authorName ?: "RH" else "Você"}: ${message.text}") }
                state.nextMessageCursor?.let { Action("Mensagens anteriores", state.busy, secondary = true) { vm.conversation(thread.conversation.id, true) } }
                if (thread.conversation.status == "open") {
                    OutlinedTextField(draft, { draft = it }, label = { Text("Mensagem") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                    Action("Revisar mensagem", state.busy, enabled = draft.trim().length >= 10) { confirmation = "message" }
                    Text("Ao encerrar, informe o resultado e um motivo. O histórico continua para consulta.", color = Tokens.muted)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(result == "resolved", { result = "resolved" }, label = { Text("Resolvida") })
                        FilterChip(result == "unresolved", { result = "unresolved" }, label = { Text("Não resolvida") })
                    }
                    OutlinedTextField(reason, { reason = it }, label = { Text("Motivo do encerramento") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                    Action("Revisar encerramento", state.busy, secondary = true, enabled = reason.trim().length >= 10) { confirmation = "close" }
                }
            }
        }
        CardBlock {
            Text("Assinatura pessoal", style = MaterialTheme.typography.titleMedium)
            Text(readableStatus(state.signature?.status ?: detail.signatureStatus), color = Tokens.muted)
            Text("A assinatura é feita no link pessoal do provedor. A recusa é definitiva.", color = Tokens.muted)
            if (state.conversations?.activeConversationId != null) Text("Encerre a conversa aberta antes de decidir a assinatura.", color = Tokens.warning)
            if (state.signature?.status == "not_started" && state.conversations?.activeConversationId == null) {
                Action("Revisar pedido de assinatura", state.busy) { confirmation = "sign" }
                OutlinedTextField(reason, { reason = it }, label = { Text("Motivo da recusa") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                Action("Revisar recusa definitiva", state.busy, secondary = true, enabled = reason.trim().length >= 10) { confirmation = "refuse" }
            }
            if (state.signature?.status == "sent") {
                Action("Obter link pessoal", state.busy, secondary = true) { vm.requestLink() }
                state.signatureLink?.let { link -> Action("Abrir assinatura", false, enabled = payrollAllowedLink(link)) { openPersonalLink(link) } }
            }
            if (state.signature?.signedAvailable == true) Action("Abrir PDF assinado", state.busy, secondary = true) { vm.download("signed", onReady = openPdf) }
        }
        }
        CardBlock {
            Text("Pagamento", style = MaterialTheme.typography.titleMedium)
            if (state.payments.isEmpty()) Text("Nenhum andamento financeiro disponível nesta competência.", color = Tokens.muted)
            state.payments.forEach { item -> Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                if (item.paymentAvailable) PaymentRow(vm, state, item.cycleId, "current", "Ordem atual", openPdf)
                if (item.previousPaymentAvailable) PaymentRow(vm, state, item.cycleId, "previous", "Ordem anterior", openPdf)
            } }
            state.nextPaymentCursor?.let { Action("Carregar mais pagamentos", state.busy, secondary = true) { vm.loadMorePayments() } }
        }
        confirmation?.let { action -> AlertDialog(onDismissRequest = { confirmation = null },
            title = { Text(when (action) { "refuse" -> "Confirmar recusa definitiva"; "close" -> "Encerrar conversa"; "sign" -> "Solicitar link pessoal"; else -> "Enviar ao RH" }) },
            text = { Text(when (action) { "sign" -> "Competência ${monthLabel(state.competence)}. Confirme que deseja solicitar o link para assinar no provedor."
                "refuse", "close" -> "Competência ${monthLabel(state.competence)}. Motivo: ${reason.trim()}"
                else -> "Competência ${monthLabel(state.competence)}. Mensagem: ${draft.trim()}" }) },
            confirmButton = { TextButton(onClick = { vm.action(action, if (action == "close" || action == "refuse") reason else draft, result, openPersonalLink); confirmation = null }) { Text("Confirmar") } },
            dismissButton = { TextButton(onClick = { confirmation = null }) { Text("Voltar") } }) }
    }
}

@Composable private fun PaymentRow(vm: PayrollViewModel, state: PayrollState, cycleId: String, source: String,
    label: String, openPdf: (java.io.File) -> Unit) {
    val status = state.paymentStates["$cycleId:$source"]
    Text(label, fontWeight = FontWeight.SemiBold)
    if (status == null) Action("Ver $label", state.busy, secondary = true) { vm.payment(cycleId, source) }
    else {
        Text("${readableStatus(status.status)} · ${money(status.amount)}", color = Tokens.muted)
        status.scheduledFor?.let { Text("Previsto para ${dayLabel(it)}", color = Tokens.muted) }
        status.paidAt?.let { Text("Pago em ${dayLabel(it)}", color = Tokens.muted) }
        if (status.proofAvailable) Action("Abrir comprovante de $label", state.busy, secondary = true) {
            vm.download("proof", cycleId, source, openPdf)
        }
    }
}

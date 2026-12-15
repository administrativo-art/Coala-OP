package com.coalaone.go.ui

import androidx.activity.compose.BackHandler
import androidx.compose.material3.*
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import com.coalaone.go.data.*
import com.coalaone.go.domain.Rules

private fun centsText(value: Long) = java.math.BigDecimal.valueOf(value, 2).toPlainString().replace('.', ',')
internal fun parseMoneyEntry(value: String): Long? {
    val number = value.removePrefix("R$").trim()
    if (number.isEmpty()) return null
    if (!number.matches(Regex("[0-9.,]+"))) return null
    return Rules.cents(number)
}
internal fun moneyEntryAfterInput(value: String): Pair<Long?, String>? {
    if (value.isBlank()) return null to ""
    val cents = parseMoneyEntry(value) ?: return null
    return cents to money(cents)
}
@Composable private fun ReviewMoney(label: String, cents: Long?, enabled: Boolean, onChange: (Long?) -> Unit) {
    val rendered = cents?.let(::money).orEmpty()
    var entry by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue(rendered, TextRange((rendered.indexOf(',').takeIf { it >= 0 } ?: rendered.length)))) }
    LaunchedEffect(rendered) { if (entry.text != rendered) entry = TextFieldValue(rendered, TextRange((rendered.indexOf(',').takeIf { it >= 0 } ?: rendered.length))) }
    OutlinedTextField(entry, onValueChange = { next ->
        val resolved = moneyEntryAfterInput(next.text)
        if (resolved != null) {
            val (parsed, shown) = resolved
            val integerEnd = shown.indexOf(',').takeIf { it >= 0 } ?: shown.length
            entry = TextFieldValue(shown, TextRange(integerEnd))
            onChange(parsed)
        }
    }, label = { Text(label) }, enabled = enabled, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), colors = OutlinedTextFieldDefaults.colors(unfocusedContainerColor = Tokens.soft, focusedContainerColor = Tokens.soft))
}
// Keep incomplete decimal input ("12,") separate from the numeric DTO. Formatting
// on every keystroke moves the cursor and prevents entering fractional values.
@Composable private fun ReviewDecimal(label: String, initial: String, enabled: Boolean, onChange: (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf(initial) }
    Field(label, text, enabled, decimal = true) { next ->
        if (next.matches(Regex("[0-9.,]*"))) { text = next; onChange(next) }
    }
}
/** One document of the purchase (note or payment proof): what is attached and the two ways to add more. */
@Composable private fun DocumentCard(title: String, subtitle: String, docs: List<Document>, enabled: Boolean, maxDocuments: Int = 2, imagesOnly: Boolean = false, onAdd: (Document) -> Unit, onRemove: (Int) -> Unit) {
    val actions = rememberCaptureActions(imagesOnly = imagesOnly, onDocument = onAdd)
    var preview by remember { mutableStateOf<Document?>(null) }
    val empty = docs.isEmpty(); val full = docs.size >= maxDocuments
    Column(Modifier.fillMaxWidth().background(Tokens.surface, RoundedCornerShape(16.dp)).border(if (empty) 1.5.dp else 1.dp, if (empty) Tokens.fieldBorder else Tokens.border, RoundedCornerShape(16.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp))
                Text(subtitle, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
            if (!empty) StatusChip("${docs.size} DE $maxDocuments", Tokens.ok, Tokens.okBg)
        }
        docs.forEachIndexed { index, doc ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(40.dp, 50.dp).background(Tokens.soft, RoundedCornerShape(8.dp)).border(1.dp, Tokens.fieldBorder, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) { Text(if (doc.mimeType == "application/pdf") "PDF" else "IMG", color = Tokens.faint, style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, letterSpacing = 0.sp)) }
                Column(Modifier.weight(1f)) {
                    Text(doc.name, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 13.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${doc.bytes.size / 1024} KB", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                }
                Text("Ver", color = Tokens.wine, modifier = Modifier.clickable(role = Role.Button, onClickLabel = "Ver ${doc.name}") { preview = doc }.padding(8.dp))
                Text("Remover", color = Tokens.danger, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp), modifier = Modifier.clickable(enabled = enabled, role = Role.Button, onClickLabel = "Remover ${doc.name}") { onRemove(index) }.padding(8.dp))
            }
        }
        if (!full) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { Action(if (empty) "Fotografar" else "+ Outra imagem", enabled = enabled, secondary = !empty, onClick = actions.photograph) }
            Box(Modifier.weight(1f)) { Action(if (empty) "Arquivo" else "+ Outro arquivo", enabled = enabled, secondary = true, onClick = actions.pickFile) }
        }
        if (!empty && !full && maxDocuments > 1) Text("Não coube em uma foto? Adicione a segunda imagem do mesmo documento.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp))
        actions.error?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
    }
    preview?.let { doc -> ReceiptPreview(doc) { preview = null } }
}
@Composable private fun ReceiptPreview(document: Document, onClose: () -> Unit) {
    val context = LocalContext.current
    var page by remember(document) { mutableIntStateOf(0) }
    val rendered by produceState<Pair<Bitmap, Int>?>(initialValue = null, document, page) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                if (document.mimeType == "application/pdf") {
                    val temporary = java.io.File.createTempFile("receipt-preview-", ".pdf", context.cacheDir)
                    try {
                        temporary.writeBytes(document.bytes)
                        ParcelFileDescriptor.open(temporary, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
                            PdfRenderer(descriptor).use { renderer ->
                                renderer.openPage(page.coerceIn(0, renderer.pageCount - 1)).use { pdfPage ->
                                    val ratio = (2000f / maxOf(pdfPage.width, pdfPage.height)).coerceAtMost(2f)
                                    val bitmap = Bitmap.createBitmap((pdfPage.width * ratio).toInt().coerceAtLeast(1), (pdfPage.height * ratio).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
                                    pdfPage.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                    bitmap to renderer.pageCount
                                }
                            }
                        }
                    } finally { temporary.delete() }
                } else {
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(document.bytes, 0, document.bytes.size, bounds)
                    val sample = BitmapFactory.Options().apply { inSampleSize = generateSequence(1) { it * 2 }.first { maxOf(bounds.outWidth / it, bounds.outHeight / it) <= 2200 } }
                    (BitmapFactory.decodeByteArray(document.bytes, 0, document.bytes.size, sample) ?: error("Imagem inválida")) to 1
                }
            }.getOrNull()
        }
    }
    AlertDialog(onDismissRequest = onClose, title = { Text(document.name, maxLines = 1, overflow = TextOverflow.Ellipsis) }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (rendered == null) Text("Não foi possível mostrar a prévia. O arquivo permanece anexado.")
            else {
                Image(rendered!!.first.asImageBitmap(), contentDescription = "Prévia da nota", modifier = Modifier.fillMaxWidth().heightIn(max = 480.dp))
                if (rendered!!.second > 1) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { page-- }, enabled = page > 0) { Text("Anterior") }
                    Text("${page + 1} de ${rendered!!.second}")
                    TextButton(onClick = { page++ }, enabled = page + 1 < rendered!!.second) { Text("Próxima") }
                }
            }
        }
    }, confirmButton = { TextButton(onClick = onClose) { Text("Fechar") } })
}
@Composable private fun ChoiceCard(kicker: String, title: String, text: String, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Card(onClick = onClick, enabled = enabled, modifier = modifier, shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, Tokens.border), colors = CardDefaults.cardColors(containerColor = Tokens.surface, disabledContainerColor = Tokens.surface)) {
        Column(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(kicker, color = Tokens.wine, style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, letterSpacing = 1.2.sp, fontWeight = FontWeight.ExtraBold))
            Text(title, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.5.sp))
            Text(text, color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp))
        }
    }
}
@OptIn(ExperimentalFoundationApi::class)
@Composable fun PurchaseScreen(vm: PurchaseViewModel, onBack: () -> Unit) {
    val state by vm.state.collectAsState(); val feedback by vm.feedback.collectAsState()
    val review = state.review; val selected = state.selected; val evidence = state.evidence
    var confirmation by rememberSaveable { mutableStateOf(false) }
    val back = { if (state.pendingLink != null) vm.cancelLink() else if (selected != null || review != null) vm.leaveReview() else if (state.unitView != null) vm.closeUnit() else onBack() }
    BackHandler { if (!feedback.busy) back() }
    val needsProof = selected?.fundingSource == "company_payment"
    val cashCapture = selected?.fundingSource == "cash_withdrawal" && review == null
    val canAnalyze = selected != null && selected.receipts.isNotEmpty()
    val unitName = review?.let { input -> selected?.withdrawal?.unitName ?: state.context?.units?.firstOrNull { it.id == input.unitId }?.name }
    // The list filter is organization and group only; the cards are already split by unit. The last choice
    // is kept per account on this phone; a filter shows whenever there is more than one option to pick.
    val units = state.context?.units.orEmpty(); val pending = state.withdrawals?.withdrawals.orEmpty()
    val historyChoices = state.withdrawals?.history.orEmpty().filter { Rules.inPurchaseScope(units, it.unitId, state.organizationFilter, state.groupFilter) }
    var historyInput by rememberSaveable(state.unitView) { mutableStateOf("") }
    val preferences = androidx.compose.ui.platform.LocalContext.current.getSharedPreferences("purchase", android.content.Context.MODE_PRIVATE)
    val owner = LocalOwner.current
    var restored by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.context) {
        if (!restored && state.context != null) { restored = true; vm.restoreFilter(preferences.getString("organization:$owner", null) ?: Rules.ALL_UNITS, preferences.getString("group:$owner", null) ?: Rules.ALL_UNITS) }
    }
    fun saveFilter() { preferences.edit().putString("organization:$owner", vm.state.value.organizationFilter).putString("group:$owner", vm.state.value.groupFilter).apply() }
    val filtersEnabled = !feedback.busy && state.pendingLink == null
    val organizations = Rules.purchaseOrganizationChoices(units)
    val groups = Rules.purchaseGroupChoices(units, state.organizationFilter)
    // A note kept on the phone for a withdrawal lives on that withdrawal's card, not in a list of its own.
    val noteFor = state.queueWithdrawals.entries.associate { (rowId, sourceId) -> sourceId to rowId }
    var discarding by rememberSaveable { mutableStateOf<String?>(null) }
    Page(if (evidence != null) "Nota recebida" else if (review != null) "Revisão obrigatória" else "Compra local", feedback, back, footer = when {
        evidence != null -> ({ Action("Voltar às sangrias", feedback.busy) { vm.leaveReview() } })
        review != null -> ({
            if (confirmation) InlineConfirmation("Confirmar esta compra e os dados revisados?", feedback.busy, { confirmation = false }, "Confirmar compra") { vm.confirm(); confirmation = false }
            else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val items = review.items.sumOf { it.totalCents }; val matches = !state.amountMissing && items == review.totalCents
                Column(Modifier.weight(1f)) {
                    Text("Itens × total", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 11.sp))
                    Text("${money(items)} · ${if (matches) "confere" else "não confere"}", color = if (matches) Tokens.ok else Tokens.warning, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp))
                }
                Box(Modifier.width(190.dp)) { Action("Confirmar compra", feedback.busy, enabled = !state.amountMissing && state.moneyMissing.isEmpty() && review.purchaseDate.isNotBlank()) { confirmation = true } }
            }
        })
        selected != null -> ({
            if (state.reading) Text(if (cashCapture) "Preparando e enviando a foto…" else "Lendo nota e completando os dados para revisão…", color = Tokens.muted, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
            Action(if (cashCapture) "Enviar nota" else "Analisar e continuar", feedback.busy, enabled = canAnalyze && (!cashCapture || selected?.withdrawal != null)) { vm.upload() }
            if (needsProof && selected.receipts.isNotEmpty() && selected.paymentProofs.isEmpty()) Text("Sem comprovante, somente documento fiscal autorizado pode prosseguir.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        })
        else -> null
    }, header = {
        if (evidence != null) {
            TopBar("Nota recebida", "", feedback.busy, back, kicker = "Sangria")
        } else if (review != null) {
            TopBar(review.supplierName.ifBlank { "Fornecedor a conferir" }, "", feedback.busy, back, kicker = "Revisão obrigatória")
            Spacer(Modifier.height(10.dp))
            Text("Total da nota", color = Tokens.onDark4, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 11.sp))
            Text(if (state.amountMissing) "A informar" else money(review.totalCents), color = Tokens.onDark, style = MaterialTheme.typography.headlineLarge.copy(fontSize = 30.sp))
            Text(listOfNotNull(fullDate(review.purchaseDate).takeIf(String::isNotBlank), unitName).joinToString(" · "), color = Tokens.onDark2, style = MaterialTheme.typography.bodySmall)
        } else {
            if (cashCapture) TopBar("Nota da sangria", "", feedback.busy, back, kicker = "Enviar documento")
            else StepHeader("Compra local", "", if (selected != null) 1 else 0, 3, feedback.busy, back, listOf("Tipo", "Anexos", "Finalizar"))
            if (selected == null && state.unitView == null && organizations.size > 2) UnitPickerHeader(organizations, state.organizationFilter, !filtersEnabled, "Organização", "Trocar") { vm.filterOrganization(it); saveFilter() }
        }
    }) {
        if (evidence != null) {
            CardBlock {
                StatusChip("Foto recebida", Tokens.ok, Tokens.okBg)
                Text("A nota foi guardada e vinculada à sangria.", style = MaterialTheme.typography.titleMedium)
                selected?.withdrawal?.let { withdrawal ->
                    Text("${withdrawal.unitName} · ${fullDate(evidence.businessDate)} · ${money(withdrawal.amountCents)}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                    withdrawal.reason?.takeIf(String::isNotBlank)?.let { Text("Motivo no PDV: $it", style = MaterialTheme.typography.bodySmall) }
                }
                Text(when (evidence.ocrStatus) { "complete" -> "Leitura rápida concluída."; "partial" -> "Leitura rápida parcial. A foto permanece disponível para conferência."; else -> "A leitura rápida não ficou disponível. A foto foi guardada." }, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                Text("Aguardando tratamento pelo financeiro.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold))
                if (!evidence.auditConfigured) Text("A auditoria automática ainda não está configurada.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
        } else if (review != null) {
            val result = state.analysisResult
            Text(when (result?.status) { "success" -> "Leitura concluída"; "partial" -> "Leitura parcial"; "empty" -> "Não encontramos os dados da nota"; "failed" -> "Não foi possível analisar agora"; else -> "Leitura ainda não classificada" }, style = MaterialTheme.typography.titleMedium)
            if (!result?.missingFields.isNullOrEmpty()) Text("Confira: " + result!!.missingFields.joinToString(", "), color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
            Text("Confira os dados e a categoria sugerida antes de confirmar.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp))
            selected?.receipts?.let { DocumentCard("Nota anexada", "Documento para conferência", it, false, onAdd = {}, onRemove = {}) }
            state.analysis?.warnings?.forEach { Text(it, color = Tokens.amberInk, style = MaterialTheme.typography.bodySmall, modifier = Modifier.fillMaxWidth().background(Tokens.amberBg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp)) }
            state.analysis?.payment?.let { payment ->
                Text("Comprovante: " + listOfNotNull(payment.payeeName?.takeIf(String::isNotBlank), payment.amountCents?.let(::money), payment.paidAt?.takeIf(String::isNotBlank)?.let(::fullDate)).joinToString(" · "), style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp))
                if (payment.amountMatchesReceipt == false || payment.payeeMatchesSupplier == false) Text("O comprovante diverge da nota. Confira antes de confirmar.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp), modifier = Modifier.fillMaxWidth().background(Tokens.warningBg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp))
            }
            when (state.supplierLookup?.status) {
                "found" -> state.supplierLookup?.entities?.singleOrNull()?.let { entity ->
                    Text("Cadastro encontrado: ${entity.name} · ${entity.document}" + (entity.establishmentLabel?.let { " · $it" } ?: ""), style = MaterialTheme.typography.bodySmall)
                    Action(if (review.supplierEntityId == entity.id) "Estabelecimento selecionado" else "Selecionar estabelecimento", enabled = !feedback.busy && review.supplierEntityId != entity.id, secondary = true) { vm.chooseSupplier(entity) }
                }
                "absent" -> Text("CNPJ não encontrado no cadastro", color = Tokens.warning)
                "ambiguous", "inconclusive" -> Text("Confira o CNPJ no cadastro antes de associar.", color = Tokens.warning)
                "denied" -> Text("Não foi possível consultar o cadastro: acesso negado. A compra pode continuar.", color = Tokens.muted)
                "unavailable" -> Text("Não foi possível consultar o cadastro agora.", color = Tokens.muted)
            }
            key(review.submissionId) { ReviewFields(review, state.context, selected?.withdrawal, !feedback.busy, state.amountMissing, state.moneyMissing, vm::review, vm::setTotal, vm::setItemMoneyMissing) }
            if (discarding == review.submissionId) InlineConfirmation("Cancelar esta nota? Ela sai do aparelho e do financeiro, e a sangria fica livre para outra nota.", feedback.busy, { discarding = null }, "Voltar", "Cancelar nota") { vm.discard(review.submissionId); discarding = null }
            else Action("Cancelar esta nota", feedback.busy, secondary = true) { discarding = review.submissionId }
        } else if (selected != null) {
            Row(Modifier.fillMaxWidth().background(Tokens.soft, RoundedCornerShape(16.dp)).border(1.dp, Tokens.border, RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("TIPO DA COMPRA", color = Tokens.muted, style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, letterSpacing = 1.2.sp))
                    Text(when { needsProof -> "Compra normal"; selected.withdrawal != null -> "Sangria · ${money(selected.withdrawal.amountCents)}"; else -> "Sangria fora da lista" }, style = MaterialTheme.typography.titleMedium)
                    selected.withdrawal?.let { Text("${it.unitName} · ${fullDate(it.date)}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                    selected.withdrawal?.reason?.takeIf(String::isNotBlank)?.let { Text("Motivo no PDV: $it", color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                }
                Text("Alterar", color = Tokens.wine, style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp), modifier = Modifier.clickable(enabled = !feedback.busy, role = Role.Button, onClick = back).padding(8.dp))
            }
            if (selected.withdrawal != null) Action("Cancelar seleção da sangria", feedback.busy, secondary = true) { vm.leaveReview() }
            Text(if (needsProof) "Anexe a nota da compra. NF-e, DANFE ou NFC-e autorizada pode seguir sem comprovante; cupom comum, recibo ou contingência pendente exige comprovante." else "Fotografe ou anexe a nota desta sangria. Os dados serão tratados pelo financeiro.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp))
            if (cashCapture && selected.withdrawal == null) Text("Nota antiga sem sangria selecionada. Preserve este envio e confira o tratamento no financeiro.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
            DocumentCard("Nota da compra", if (cashCapture) "Uma foto legível da nota" else "Cupom, nota fiscal ou recibo", selected.receipts, !feedback.busy, maxDocuments = if (cashCapture) 1 else 2, imagesOnly = cashCapture, onAdd = { vm.attach(it, false) }, onRemove = { vm.remove(it, false) })
            if (needsProof) DocumentCard("Comprovante de pagamento", "Obrigatório sem documento fiscal autorizado", selected.paymentProofs, !feedback.busy, onAdd = { vm.attach(it, true) }, onRemove = { vm.remove(it, true) })
            if (!cashCapture) LabeledInput("", selected.note, !feedback.busy, placeholder = "Observação (opcional, até 240 caracteres)", onChange = vm::note)
            Text(if (cashCapture) "Uma imagem JPG, PNG ou WEBP; até 15 MB." else "Até 2 arquivos por documento; 15 MB por arquivo e 25 MB no total.", color = Tokens.faint, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp))
        } else {
            state.result?.let { result -> Column(Modifier.fillMaxWidth().background(Tokens.okBg, RoundedCornerShape(14.dp)).border(1.dp, Tokens.okBorder, RoundedCornerShape(14.dp)).padding(horizontal = 16.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(when (result.status) { "confirmed" -> "Compra registrada"; "linked" -> "Compra conciliada com a sangria"; else -> "Compra registrada" }, color = Tokens.okInk, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp))
                when (result.stockEntry) { "done" -> "Entrada no estoque: ${result.stockItemCount ?: 0} itens."; "pending" -> "Entrada no estoque pendente."; "reversed" -> "Entrada no estoque estornada."; else -> null }?.let { Text(it, color = Tokens.okInk, style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp)) }
                if (result.itemCount != null && result.resolvedItemCount != null) Text(if (result.operationalStatus == "resolved") "Todos os itens foram tratados." else "${result.resolvedItemCount} de ${result.itemCount} itens tratados; os demais seguiram para Compras.", color = Tokens.okInk, style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp))
                result.changeCents?.takeIf { it > 0 }?.let { Text("Troco de ${money(it)}: devolva esse valor ao caixa.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 13.sp)) }
            } }
            val list = state.withdrawals
            val unitView = state.unitView
            val shownWithdrawals = Rules.filterWithdrawals(pending, units, state.organizationFilter, state.groupFilter)
            if (unitView == null) {
                // Step 1: one card per unit with withdrawals waiting; a unit with nothing open does not show.
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text("Sangrias aguardando nota", style = MaterialTheme.typography.titleMedium.copy(fontSize = 17.sp))
                        Text(list?.let { "Registradas no PDV desde ${shortDate(it.window.from) ?: it.window.from}" } ?: "Registradas no PDV", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                    }
                    Text("Atualizar", style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp), modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(Tokens.surface).border(1.dp, Tokens.fieldBorder, RoundedCornerShape(10.dp)).clickable(enabled = !feedback.busy, role = Role.Button) { vm.refresh() }.padding(horizontal = 12.dp, vertical = 9.dp))
                }
                if (groups.size > 2) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    groups.forEach { (id, name) -> FilterChip(state.groupFilter == id, onClick = { vm.filterGroup(id); saveFilter() }, enabled = filtersEnabled, label = { Text(name, maxLines = 1) }) }
                }
                if (list?.partial == true) Text("Lista parcial. Confira o período de ${fullDate(list.window.from)} a ${fullDate(list.window.to)}.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
                if (list != null && shownWithdrawals.isEmpty()) Text(if (pending.isEmpty()) "Nenhuma sangria aguardando nota." else "Nenhuma sangria aguardando nota neste filtro.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp), modifier = Modifier.fillMaxWidth().background(Tokens.greyBg, RoundedCornerShape(12.dp)).padding(14.dp))
                Rules.purchaseUnitCards(shownWithdrawals).forEach { (unitId, name, count) ->
                    val notes = shownWithdrawals.count { it.unitId == unitId && it.sourceId in noteFor }
                    Card(onClick = { vm.openUnit(unitId) }, enabled = !feedback.busy, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, Tokens.border), colors = CardDefaults.cardColors(containerColor = Tokens.surface, disabledContainerColor = Tokens.surface)) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(name, style = MaterialTheme.typography.titleMedium)
                                Text(if (count == 1) "1 sangria aguardando nota" else "$count sangrias aguardando nota", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp))
                                if (notes > 0) Text(if (notes == 1) "1 nota anexada" else "$notes notas anexadas", color = Tokens.warning, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp))
                            }
                            Box(Modifier.size(32.dp).background(Tokens.accentSoft, CircleShape), contentAlignment = Alignment.Center) { Text("$count", color = Tokens.wine, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.ExtraBold)) }
                        }
                    }
                }
                if (historyChoices.isNotEmpty()) {
                    Text("Buscar sangria anterior", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                    Text("Escolha a unidade e a data original do movimento no PDV. A foto será vinculada àquele dia.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                    historyChoices.forEach { coverage ->
                        Card(onClick = { vm.openUnit(coverage.unitId) }, enabled = filtersEnabled, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, Tokens.border), colors = CardDefaults.cardColors(containerColor = Tokens.surface)) {
                            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(coverage.unitName, style = MaterialTheme.typography.titleMedium)
                                    Text("De ${fullDate(coverage.from)} a ${fullDate(coverage.to)}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                                }
                                DropdownChevron(false, Tokens.wine)
                            }
                        }
                    }
                }
                Text("Outra compra", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                Text("Para nota de sangria, selecione o movimento na lista. Se ele ainda não apareceu, atualize a lista. Compras pagas pela empresa seguem abaixo.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp))
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    ChoiceCard("COMPRA NORMAL", "Recurso da empresa", "Documento fiscal autorizado pode seguir sem comprovante.", !feedback.busy, Modifier.weight(1f).fillMaxHeight()) { vm.select("company_payment") }
                }
                // Notes not tied to a withdrawal on the list (other purchases, or a withdrawal that left it).
                val loose = state.queue.filter { row -> state.queueWithdrawals[row.id]?.let { source -> pending.none { it.sourceId == source } } ?: true }
                if (loose.isNotEmpty()) {
                    Text("Notas guardadas no aparelho", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                    if (state.queue.any { it.state != "UPLOADED" }) Action("Sincronizar pendências", feedback.busy, secondary = true) { vm.sync() }
                    loose.forEach { row -> CardBlock { QueuedNote(row, discarding == row.id, feedback.busy, state.queueWithdrawals[row.id] != null && row.state != "UPLOADED", { vm.resume(row) }, { discarding = row.id }, { discarding = null }) { vm.discard(row.id); discarding = null } } }
                }
            } else {
                // Step 2: the withdrawals of one unit, each card carrying its note in review when there is one.
                val coverage = state.withdrawals?.history?.firstOrNull { it.unitId == unitView }
                val unitWithdrawals = if (state.historyDate != null) state.historyPage?.withdrawals.orEmpty() else pending.filter { it.unitId == unitView }
                val unitTitle = unitWithdrawals.firstOrNull()?.unitName ?: units.firstOrNull { it.id == unitView }?.name ?: coverage?.unitName ?: "Unidade"
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text(unitTitle, style = MaterialTheme.typography.titleMedium.copy(fontSize = 17.sp))
                        Text(if (state.historyDate != null) "Busca de ${fullDate(state.historyDate)}" else if (unitWithdrawals.size == 1) "1 sangria aguardando nota" else "${unitWithdrawals.size} sangrias aguardando nota", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                    }
                    Text("Unidades", color = Tokens.wine, style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp), modifier = Modifier.clickable(enabled = !feedback.busy && state.pendingLink == null, role = Role.Button, onClick = vm::closeUnit).padding(8.dp))
                }
                if (coverage != null) {
                    Text("Buscar pela data original · ${fullDate(coverage.from)} a ${fullDate(coverage.to)}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(historyInput, onValueChange = { historyInput = it.take(10).filter { ch -> ch.isDigit() || ch == '/' }; vm.editHistoryDate() }, label = { Text("Data da sangria (DD/MM/AAAA)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), colors = OutlinedTextFieldDefaults.colors(unfocusedContainerColor = Tokens.soft, focusedContainerColor = Tokens.soft))
                    val requested = Regex("^(\\d{2})/(\\d{2})/(\\d{4})$").matchEntire(historyInput)?.let { "${it.groupValues[3]}-${it.groupValues[2]}-${it.groupValues[1]}" }
                    Action("Buscar nessa data", feedback.busy, enabled = requested != null && !state.historyLoading) { requested?.let(vm::searchHistory) }
                    if (state.historyDate != null) Action("Ver sangrias recentes", feedback.busy, secondary = true) { vm.openUnit(unitView) }
                }
                if (state.historyLoading) Text("Carregando sangrias dessa data…", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                state.historyError?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
                if (!state.historyLoading && state.historyPage != null && unitWithdrawals.isEmpty()) Text("Nenhuma sangria livre nesta página. Continue se houver mais resultados.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                else if (state.historyDate == null && unitWithdrawals.isEmpty()) Text("Nenhuma sangria recente aguardando nota nesta unidade.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp), modifier = Modifier.fillMaxWidth().background(Tokens.greyBg, RoundedCornerShape(12.dp)).padding(14.dp))
                unitWithdrawals.forEach { withdrawal ->
                    val activeLink = state.pendingLink?.takeIf { it.withdrawal.sourceId == withdrawal.sourceId }
                    val note = noteFor[withdrawal.sourceId]?.let { id -> state.queue.firstOrNull { it.id == id } }
                    val requester = remember(withdrawal.sourceId) { BringIntoViewRequester() }
                    if (activeLink != null) LaunchedEffect(state.linkFocusRequest) { requester.bringIntoView() }
                    val highlighted = activeLink != null || note != null
                    Card(onClick = { when { activeLink != null -> vm.resumeLink(); note != null -> vm.resume(note); else -> vm.select("cash_withdrawal", withdrawal) } }, enabled = !feedback.busy, modifier = Modifier.fillMaxWidth().bringIntoViewRequester(requester), shape = RoundedCornerShape(16.dp), border = BorderStroke(if (highlighted) 2.dp else 1.dp, if (highlighted) Tokens.accent else Tokens.border), colors = CardDefaults.cardColors(containerColor = if (highlighted) Tokens.accentSoft else Tokens.surface, disabledContainerColor = Tokens.surface)) {
                        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(money(withdrawal.amountCents), style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp))
                                    Text((shortDate(withdrawal.date) ?: withdrawal.date) + (withdrawal.time?.takeIf(String::isNotBlank)?.let { " às ${it.take(5)}" } ?: ""), color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp))
                                    withdrawal.operatorName?.takeIf(String::isNotBlank)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp)) }
                                    // Only when the PDV sends it: what the operator typed there when taking the money out.
                                    withdrawal.reason?.takeIf(String::isNotBlank)?.let { Text("Motivo: $it", color = Tokens.ink, style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp), maxLines = 3, overflow = TextOverflow.Ellipsis) }
                                }
                                Text(when { activeLink != null -> "Retomar vinculação"; note?.state == "RECEIVED" -> "Ver recebimento"; note != null -> "Retomar nota"; else -> "Anexar nota" }, color = Tokens.wine, style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp))
                            }
                            activeLink?.let { link ->
                                Text("${link.purchase.supplierName} · ${money(link.purchase.totalCents)}", style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold))
                                InlineConfirmation("Vincular esta compra a esta sangria?", feedback.busy, vm::cancelLink, "Cancelar vinculação", "Confirmar vínculo", vm::link)
                            }
                            if (activeLink == null && note != null) QueuedNote(note, discarding == note.id, feedback.busy, note.state != "UPLOADED", { vm.resume(note) }, { discarding = note.id }, { discarding = null }) { vm.discard(note.id); discarding = null }
                        }
                    }
                }
                if (state.historyPage?.nextCursor != null) Action("Carregar mais sangrias", feedback.busy, enabled = !state.historyLoading, secondary = true) { vm.moreHistory() }
                val unitPurchases = list?.awaitingPurchases.orEmpty().filter { state.historyDate == null && it.unitId == unitView }
                if (unitPurchases.isNotEmpty() && unitWithdrawals.isNotEmpty()) Text("Compras aguardando conciliação", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                if (unitWithdrawals.isNotEmpty()) unitPurchases.forEach { purchase -> CardBlock {
                    Text("${purchase.supplierName} · ${money(purchase.totalCents)}", style = MaterialTheme.typography.titleMedium)
                    Text("Compra de ${fullDate(purchase.purchaseDate)} sem sangria vinculada", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
                    unitWithdrawals.filter { it.sourceId !in noteFor }.forEach { withdrawal ->
                        val selectedLink = state.pendingLink?.takeIf { it.purchase.id == purchase.id && it.withdrawal.sourceId == withdrawal.sourceId }
                        if (selectedLink != null) Action("Retomar vinculação", feedback.busy, secondary = true, onClick = vm::resumeLink)
                        else Action("Selecionar sangria de ${money(withdrawal.amountCents)}", feedback.busy, secondary = true) { vm.prepareLink(purchase, withdrawal) }
                    }
                } }
            }
        }
    }
}
/** A note kept on the phone: where it stands, how to pick it up again, and how to give it up. */
@Composable private fun QueuedNote(row: com.coalaone.go.offline.QueueRow, confirming: Boolean, busy: Boolean, captureOnly: Boolean, onResume: () -> Unit, onAskDiscard: () -> Unit, onKeep: () -> Unit, onDiscard: () -> Unit) {
    Text(when (row.state) { "RECEIVED" -> "Nota recebida · aguardando tratamento"; "UPLOADED" -> "Nota enviada · revisão pendente"; "BLOCKED" -> "Revise o envio antes de tentar novamente"; else -> "Nota aguardando envio" }, color = Tokens.warning, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp))
    row.error?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
    if (row.state == "RECEIVED") Action("Ver recebimento", busy, secondary = true, onClick = onResume)
    else if (confirming) InlineConfirmation(if (captureOnly) "Conferir se a foto já foi recebida? O envio pendente permanece protegido." else "Cancelar esta nota? Ela sai do aparelho e do financeiro, e a sangria fica livre para outra nota.", busy, onKeep, "Voltar", if (captureOnly) "Conferir recebimento" else "Cancelar nota", onDiscard)
    else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.weight(1f)) { Action(if (row.state == "UPLOADED") "Retomar revisão" else "Abrir documentos", busy, onClick = onResume) }
        if (captureOnly) {
            if (row.retryCount > 0) Box(Modifier.weight(1f)) { Action("Conferir recebimento", busy, secondary = true, onClick = onAskDiscard) }
        } else Box(Modifier.weight(1f)) { Action("Cancelar nota", busy, secondary = true, onClick = onAskDiscard) }
    }
}
/** Numbered section header of the review: a tick when collapsed, the number while open. */
@Composable private fun ReviewSection(number: Int, title: String, subtitle: String, open: Boolean, onToggle: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().background(Tokens.surface, RoundedCornerShape(16.dp)).border(if (open) 2.dp else 1.dp, if (open) Tokens.accent else Tokens.border, RoundedCornerShape(16.dp)).padding(horizontal = 16.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onToggle), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.size(22.dp).background(if (open) Tokens.accentSoft else Tokens.soft, CircleShape), contentAlignment = Alignment.Center) { Text("$number", color = if (open) Tokens.wine else Tokens.muted, style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp, letterSpacing = 0.sp, fontWeight = FontWeight.Black)) }
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp))
                if (!open && subtitle.isNotBlank()) Text(subtitle, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
            DropdownChevron(open, if (open) Tokens.wine else Tokens.faint)
        }
        if (open) content()
    }
}
@Composable private fun ReviewFields(input: ConfirmPurchase, context: PurchaseContext?, withdrawal: Withdrawal?, enabled: Boolean, amountMissing: Boolean, moneyMissing: Set<String>, onChange: (ConfirmPurchase) -> Unit, onTotal: (Long?) -> Unit, onItemMoneyMissing: (String, Boolean) -> Unit) {
    var open by rememberSaveable(input.submissionId) { mutableStateOf(0) }
    ReviewSection(1, "Compra", "${withdrawal?.let { "${it.unitName} (fixada pela sangria)" } ?: context?.units?.firstOrNull { it.id == input.unitId }?.name ?: "Unidade a escolher"} · ${money(input.totalCents)}", open == 0, { open = if (open == 0) -1 else 0 }) {
        run {
            if (withdrawal != null) Text("Unidade: ${withdrawal.unitName} (fixada pela sangria)")
            else Choices("Unidade", context?.units.orEmpty().map { it.id to it.name }, input.unitId, enabled) { unit -> onChange(input.copy(unitId = unit, resultCenterId = "")) }
            Field("Fornecedor", input.supplierName, enabled) { onChange(input.copy(supplierName = it)) }
            Field("CNPJ (14 dígitos, opcional)", input.supplierTaxId.orEmpty(), enabled) { onChange(input.copy(supplierTaxId = it.filter(Char::isDigit).take(14).ifBlank { null })) }
            DateField("Data da compra", input.purchaseDate, enabled) { onChange(input.copy(purchaseDate = it)) }
            ReviewMoney("Total (R$)", if (amountMissing) null else input.totalCents, enabled, onTotal)
        }
    }
    ReviewSection(2, "Pagamento", context?.accounts?.firstOrNull { it.id == input.accountPlanId }?.name ?: "Categoria a escolher", open == 1, { open = if (open == 1) -1 else 1 }) {
        run {
            withdrawal?.let { Column(Modifier.fillMaxWidth().background(Tokens.soft, RoundedCornerShape(12.dp)).border(1.dp, Tokens.border, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 12.dp)) {
                Text("Sangria de ${money(it.amountCents)}", style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp))
                it.reason?.takeIf(String::isNotBlank)?.let { reason -> Text("Motivo no PDV: $reason", color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                Text("${it.unitName} · ${fullDate(it.date)}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            } }
            Choices("Categoria", context?.accounts.orEmpty().map { it.id to it.name }, input.accountPlanId, enabled) { onChange(input.copy(accountPlanId = it)) }
            Choices("Centro de resultado", context?.resultCenters.orEmpty().filter { it.unitId == input.unitId }.map { it.id to it.name }, input.resultCenterId, enabled) { onChange(input.copy(resultCenterId = it)) }
            if (input.fundingSource == "company_payment") Choices("Método de pagamento", listOf("pix" to "PIX", "card_credit" to "Crédito", "card_debit" to "Débito", "cash" to "Dinheiro", "boleto" to "Boleto", "term" to "A prazo"), input.companyPaymentMethod.orEmpty(), enabled) { onChange(input.copy(companyPaymentMethod = it)) }
            else withdrawal?.let { (it.amountCents - input.totalCents).takeIf { change -> change > 0 }?.let { change -> Text("Troco de ${money(change)}: devolva esse valor ao caixa.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp), modifier = Modifier.fillMaxWidth().background(Tokens.warningBg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp)) } }
        }
    }
    ReviewSection(3, "Itens", "${input.items.size} ${if (input.items.size == 1) "item" else "itens"} · soma ${money(input.items.sumOf { it.totalCents })}", open == 2, { open = if (open == 2) -1 else 2 }) {
        run {
            input.items.forEachIndexed { index, item ->
                key(item.localId) {
                fun edit(next: PurchaseItem) { onChange(input.copy(items = input.items.mapIndexed { i, current -> if (i == index) next else current })) }
                Text("Item ${index + 1}", style = MaterialTheme.typography.titleMedium)
                Field("Descrição", item.description, enabled) { edit(item.copy(description = it)) }
                ReviewDecimal("Quantidade", Rules.quantityText(item.quantity), enabled) { edit(item.copy(quantity = Rules.quantity(it))) }
                Field("Unidade", item.unit, enabled) { edit(item.copy(unit = it)) }
                ReviewMoney("Preço unitário (R$)", item.unitPriceCents.takeUnless { "${item.localId}:price" in moneyMissing }, enabled) { cents ->
                    edit(item.copy(unitPriceCents = cents ?: 0)); onItemMoneyMissing("${item.localId}:price", cents == null)
                }
                ReviewMoney("Total do item (R$)", item.totalCents.takeUnless { "${item.localId}:total" in moneyMissing }, enabled) { cents ->
                    edit(item.copy(totalCents = cents ?: 0)); onItemMoneyMissing("${item.localId}:total", cents == null)
                }
                Text("IA · " + when (item.aiTreatment) { "existing_item" -> "item existente encontrado"; "item_not_found" -> "item não encontrado"; "asset_candidate" -> "possível patrimônio"; "immediate_use" -> "uso imediato, sem estoque"; else -> "destinação precisa de revisão" }, color = if (item.aiTreatment == "existing_item" || item.aiTreatment == "immediate_use") Tokens.okInk else Tokens.warning, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp))
                item.aiReason?.takeIf(String::isNotBlank)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                if (context?.products?.isNotEmpty() == true) Choices("Entrada no estoque", listOf("" to "Sem entrada") + context.products.map { it.id to "${it.name} (${it.packageLabel})" }, item.stock?.productId.orEmpty(), enabled) { productId -> edit(item.copy(stock = productId.takeIf(String::isNotEmpty)?.let { StockEntry(it, item.quantity) })) }
                item.stock?.let { stock ->
                    ReviewDecimal("Quantidade no estoque", Rules.quantityText(stock.quantity), enabled) { edit(item.copy(stock = stock.copy(quantity = Rules.quantity(it)))) }
                    DateField("Validade", stock.expiryDate.orEmpty(), enabled, optional = true) { edit(item.copy(stock = stock.copy(expiryDate = it.ifBlank { null }))) }
                }
                TextButton({ onChange(input.copy(items = input.items.filterIndexed { i, _ -> i != index })) }, enabled = enabled) { Text("Remover item", color = Tokens.danger) }
                }
            }
            Action("Adicionar item", enabled = enabled, secondary = true) { onChange(input.copy(items = input.items + PurchaseItem("", 1.0, "un", 0, 0))) }
        }
    }
}

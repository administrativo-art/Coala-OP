package com.coalaone.go.ui

import com.coalaone.go.domain.TimeRules
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.Canvas
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.coalaone.go.data.Modules

@Composable internal fun HomeLoadingScreen() {
    Aurora {
        Column(
            Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        ) {
            Brand(compact = true)
            Text(
                "Preparando seu Início…",
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = Tokens.onDark,
                style = MaterialTheme.typography.bodyLarge,
                textAlign = TextAlign.Center,
            )
            if (LocalMotionEnabled.current) {
                LinearProgressIndicator(
                    modifier = Modifier.width(96.dp),
                    color = Tokens.pink,
                    trackColor = Tokens.onDark.copy(alpha = .20f),
                )
            }
        }
    }
}

/** One line of "Para fazer". [key] tells the screen what to open; [warm] marks what is overdue. */
data class HomeTodo(val key: String, val title: String, val support: String, val route: String, val warm: Boolean = false)

private fun shortDate(date: String) = date.substring(8, 10) + "/" + date.substring(5, 7)

/**
 * What is waiting for the person, most urgent first. Only data of permitted modules enters: a module
 * that is off leaves no line, and contracheque rows arrive already filtered for "Visualizar como".
 */
fun homeTodos(modules: Modules?, today: HomeToday, payroll: List<HomeTodo>, pendingUploads: Int, readOnly: Boolean): List<HomeTodo> = buildList {
    if (modules?.timeRecording == true && today.pendingDays.isNotEmpty()) {
        val days = today.pendingDays
        add(HomeTodo("point", if (days.size == 1) "1 dia com pendência no ponto" else "${days.size} dias com pendência no ponto",
            days.joinToString(", ", transform = ::shortDate) + if (readOnly) " · somente consulta" else " · toque para resolver",
            "time/pending", warm = true))
    }
    if (modules?.payments == true && today.paymentsInAttention > 0)
        add(HomeTodo("payments-attention", if (today.paymentsInAttention == 1) "1 pagamento com problema" else "${today.paymentsInAttention} pagamentos com problema",
            "Conferir em Pagamentos", "payments/attention", warm = true))
    if (modules?.payments == true && today.paymentsToSend > 0)
        add(HomeTodo("payments", if (today.paymentsToSend == 1) "1 pagamento a enviar" else "${today.paymentsToSend} pagamentos a enviar",
            paymentMoney(today.paymentsToSendTotal), "payments"))
    if (modules?.pepperReviews == true && today.pepperReviewCount > 0)
        add(HomeTodo("pepper", if (today.pepperReviewCount == 1) "1 cobrança precisa de resposta" else "${today.pepperReviewCount} cobranças precisam de resposta",
            "Conferir na Caixa de cobranças", "pepper/reviews", warm = true))
    val receipts = today.repositions ?: 0
    if (modules?.repositionReceipt == true && receipts > 0)
        add(HomeTodo("receive", if (receipts == 1) "1 entrega a receber" else "$receipts entregas a receber", "Reposição", "receive"))
    if (modules?.stockCount == true && today.openCounts.isNotEmpty())
        add(HomeTodo("count", "Contagem em curso", today.openCounts.distinct().joinToString(", "), "count"))
    if (modules?.localPurchase == true && pendingUploads > 0)
        add(HomeTodo("purchase", if (pendingUploads == 1) "1 nota aguardando envio" else "$pendingUploads notas aguardando envio", "Compra local", "purchase"))
    // Contracheques close the list: they are this week's task, the others are today's.
    addAll(payroll)
}

/**
 * The Ponto shortcut counts what the clock card counts (discarded marks out), says "hoje" only for
 * today's journey, and never reads as zero while a mark still waits on the phone.
 */
fun punchShortcut(today: HomeToday, currentDate: String): String {
    if (!today.loaded) return "Carregando"
    if (today.timeOfflinePending > 0) return "${today.timeOfflinePending} aguardando envio"
    val workDate = today.timeWorkDate ?: currentDate
    val count = TimeRules.journeyDay(workDate, today.timeShift, today.timePunches, today.timeTreatments).count { !it.discarded }
    if (today.timeMarkingsAvailable == false && count == 0) return "Indisponível"
    val label = if (count == 1) "1 batida" else "$count batidas"
    return label + if (workDate == currentDate) " hoje" else " na jornada"
}

enum class HomeTodoState { CHECKING, COMPLETE, INCOMPLETE }

/**
 * "Você está em dia" is only said when every permitted source answered. A source still loading is
 * CHECKING; one that failed is INCOMPLETE, never an empty success.
 */
fun homeTodoState(modules: Modules?, profileUnavailable: Boolean, today: HomeToday, payrollApplies: Boolean,
    payrollLoaded: Boolean, payrollFailed: Boolean): HomeTodoState {
    if (profileUnavailable || payrollApplies && payrollFailed) return HomeTodoState.INCOMPLETE
    if (modules == null) return HomeTodoState.CHECKING
    val sources = listOfNotNull(
        modules.timeRecording to today.pendingDaysAvailable,
        modules.repositionReceipt to today.repositionsAvailable,
        modules.stockCount to today.countsAvailable,
        modules.payments to today.paymentsAvailable,
        modules.pepperReviews to today.pepperReviewsAvailable,
        payrollApplies to payrollLoaded.takeIf { it },
    ).filter { it.first }.map { it.second }
    return when {
        false in sources -> HomeTodoState.INCOMPLETE
        !today.loaded || null in sources -> HomeTodoState.CHECKING
        else -> HomeTodoState.COMPLETE
    }
}

private const val VISIBLE_TODOS = 3

/** The list shows three lines; "Ver todas" opens the rest in place. */
@Composable fun TodoCard(todos: List<HomeTodo>, state: HomeTodoState, hasMore: Boolean, loadingMore: Boolean,
    onLoadMore: () -> Unit, onOpen: (HomeTodo) -> Unit) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    CardBlock {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("PARA FAZER", color = Tokens.muted, style = MaterialTheme.typography.labelSmall, modifier = Modifier.weight(1f))
            // The toggle lives in the header so the list never pushes the shortcuts further down.
            if (todos.size > VISIBLE_TODOS) TextButton({ expanded = !expanded }, Modifier.heightIn(min = 44.dp)) {
                Text(if (expanded) "Ver menos" else "Ver todas (${todos.size}${if (hasMore) "+" else ""})", color = Tokens.wine)
            } else if (todos.isNotEmpty()) StatusChip(if (hasMore) "${todos.size}+" else "${todos.size}", Tokens.wine, Tokens.accentSoft)
        }
        (if (expanded) todos else todos.take(VISIBLE_TODOS)).forEach { todo ->
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (todo.warm) Tokens.warningBg else Tokens.soft)
                .clickable(role = Role.Button) { onOpen(todo) }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ModuleIcon(todo.route.substringBefore('/'), Modifier.size(30.dp))
                Column(Modifier.weight(1f)) {
                    Text(todo.title, maxLines = if (expanded) 3 else 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp, lineHeight = 19.sp), color = if (todo.warm) Tokens.warning else Tokens.ink)
                    Text(todo.support, color = if (todo.warm) Tokens.ink else Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp))
                }
                Text("›", color = Tokens.muted, style = MaterialTheme.typography.titleLarge)
            }
        }
        when {
            state == HomeTodoState.INCOMPLETE -> Text("Não foi possível conferir tudo. Puxe a tela para tentar de novo.", color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
            todos.isNotEmpty() -> Unit
            state == HomeTodoState.CHECKING -> Text("Conferindo pendências…", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            hasMore -> Text("Há avisos de outros meses para consultar.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            else -> Text("Você está em dia.", color = Tokens.ok, style = MaterialTheme.typography.bodyMedium)
        }
        if (hasMore && (expanded || todos.size <= VISIBLE_TODOS)) Action("Carregar mais avisos", loadingMore, secondary = true, onClick = onLoadMore)
    }
}

/** Third-width card with the state of the day; used only for Ponto, Escala and Metas. */
@Composable fun ShortcutTile(title: String, route: String, info: String, modifier: Modifier = Modifier, progress: Float? = null, onClick: () -> Unit) {
    Card(onClick = onClick, modifier = modifier, shape = RoundedCornerShape(20.dp), border = BorderStroke(1.dp, Tokens.border),
        colors = CardDefaults.cardColors(containerColor = Tokens.surface)) {
        Column(Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Box(Modifier.size(32.dp).background(Tokens.soft, RoundedCornerShape(11.dp)), contentAlignment = Alignment.Center) { ModuleIcon(route, Modifier.size(25.dp)) }
            Text(title, style = MaterialTheme.typography.titleMedium.copy(fontSize = 14.sp))
            Text(info, color = Tokens.muted, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp))
            progress?.let { LinearProgressIndicator(progress = { it.coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth(), color = Tokens.accent, trackColor = Tokens.greyBg, gapSize = 0.dp, drawStopIndicator = {}) }
        }
    }
}

data class MenuEntry(val title: String, val route: String)
data class MenuArea(val name: String, val entries: List<MenuEntry>)

/** Everything the person may open, grouped as the areas of Coala One. Contracheques is personal and not a profile module. */
fun menuAreas(modules: Modules?, showPayroll: Boolean): List<MenuArea> = listOf(
    "Pessoal" to listOf(
        Triple(modules?.timeRecording == true, "Ponto", "time"), Triple(modules?.schedule == true, "Escala", "schedule"),
        Triple(modules?.requests == true, "Solicitações", "requests"), Triple(showPayroll, "Contracheques", "payroll")),
    "Operacional" to listOf(
        Triple(modules?.localPurchase == true, "Compra local", "purchase"), Triple(modules?.repositionReceipt == true, "Recebimento", "receive"),
        Triple(modules?.stockCount == true, "Contagem de estoque", "count")),
    "Financeiro" to listOf(Triple(modules?.payments == true, "Pagamentos", "payments"),
        Triple(modules?.pepperReviews == true, "Pendências da Caixa", "pepper/reviews")),
    "Comercial" to listOf(Triple(modules?.goals == true, "Metas", "goals")),
    "Marketing" to listOf(Triple(modules?.signage == true, "Signage", "signage")),
).mapNotNull { (name, all) ->
    all.filter { it.first }.map { MenuEntry(it.second, it.third) }.takeIf { it.isNotEmpty() }?.let { MenuArea(name, it) }
}

/** The floating "Início | Menu". [Page] places it only on screens without a footer action. */
val LocalFloatingDock = staticCompositionLocalOf<(@Composable () -> Unit)?> { null }

@Composable fun FloatingDock(atHome: Boolean, onHome: () -> Unit, onMenu: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(50)
    Row(modifier.shadow(8.dp, shape).background(Tokens.raised, shape).border(1.dp, Tokens.border, shape).padding(5.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        DockButton("Início", selected = atHome, home = true, onClick = onHome)
        DockButton("Menu", selected = false, home = false, onClick = onMenu)
    }
}

@Composable private fun DockButton(label: String, selected: Boolean, home: Boolean, onClick: () -> Unit) {
    val ink = if (selected) Tokens.pillInk else Tokens.ink
    Row(Modifier.clip(RoundedCornerShape(50)).background(if (selected) Tokens.pillFill else Color.Transparent)
        .selectable(selected = selected, role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Canvas(Modifier.size(18.dp)) {
            val width = 1.8.dp.toPx()
            val line = Stroke(width)
            if (home) {
                fun stroke(x: Float, y: Float, x2: Float, y2: Float) = drawLine(ink, Offset(size.width * x, size.height * y), Offset(size.width * x2, size.height * y2), width)
                stroke(.08f, .48f, .5f, .1f); stroke(.5f, .1f, .92f, .48f)
                stroke(.2f, .42f, .2f, .9f); stroke(.2f, .9f, .8f, .9f); stroke(.8f, .9f, .8f, .42f)
            } else {
                val cell = Size(size.width * .34f, size.height * .34f)
                listOf(.08f to .08f, .58f to .08f, .08f to .58f, .58f to .58f).forEach { (x, y) ->
                    drawRoundRect(ink, Offset(size.width * x, size.height * y), cell, CornerRadius(2.dp.toPx()), style = line)
                }
            }
        }
        Text(label, color = ink, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun MenuSheet(areas: List<MenuArea>, onDismiss: () -> Unit, onOpen: (String) -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Tokens.surface) {
        CompositionLocalProvider(LocalContentColor provides Tokens.ink) {
            MenuContent(areas, onOpen)
        }
    }
}

/** Four columns; two areas with a single module share a row so the sheet stays short. */
@Composable fun MenuContent(areas: List<MenuArea>, onOpen: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("Menu", style = MaterialTheme.typography.titleLarge)
        if (areas.isEmpty()) Text("Nenhum módulo liberado.", color = Tokens.muted)
        val (single, several) = areas.partition { it.entries.size == 1 }
        several.forEach { area ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AreaTitle(area.name)
                area.entries.chunked(4).forEach { row -> MenuRow(row, 4, onOpen) }
            }
        }
        single.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { area ->
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        AreaTitle(area.name); MenuRow(area.entries, 2, onOpen)
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable private fun AreaTitle(name: String) {
    Text(name.uppercase(), color = Tokens.wine, style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, letterSpacing = 1.2.sp))
}

@Composable private fun MenuRow(entries: List<MenuEntry>, columns: Int, onOpen: (String) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        entries.forEach { entry ->
            Column(Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).clickable(role = Role.Button) { onOpen(entry.route) }.padding(vertical = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(Modifier.size(48.dp).background(Tokens.soft, CircleShape), contentAlignment = Alignment.Center) { ModuleIcon(entry.route, Modifier.size(32.dp)) }
                Text(entry.title, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp))
            }
        }
        repeat(columns - entries.size) { Spacer(Modifier.weight(1f)) }
    }
}

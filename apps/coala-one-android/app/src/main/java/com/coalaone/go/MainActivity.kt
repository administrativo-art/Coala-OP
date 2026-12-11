package com.coalaone.go

import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.semantics.Role
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.sp
import androidx.compose.ui.Alignment
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.core.tween
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.fragment.app.FragmentActivity
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.*
import androidx.navigation.NavType
import androidx.navigation.navArgument
import coil3.ImageLoader
import com.coalaone.go.domain.Rules
import com.coalaone.go.domain.TimeRules
import com.coalaone.go.data.Modules
import com.coalaone.go.auth.GoogleCredentialResult
import com.coalaone.go.auth.requestGoogleWorkspaceCredential
import com.coalaone.go.ui.*
import android.Manifest
import android.os.Build
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import javax.inject.Inject

private val SCREEN_CAPTURE_ACCOUNTS = setOf(
    "administrativo@coalashakes.com",
    "tiagobrasill@yahoo.com",
)
@AndroidEntryPoint class MainActivity : FragmentActivity() {
    private val session: SessionViewModel by viewModels()
    @Inject lateinit var images: ImageLoader
    @Inject lateinit var timeOfflineScheduler: com.coalaone.go.offline.TimeOfflineScheduler
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        setContent { CoalaTheme {
            val identity by session.state.collectAsStateWithLifecycle()
            val online = rememberOnline()
            val viewAs by session.developerViewAs.collectAsStateWithLifecycle()
            LaunchedEffect(identity.identity?.uid, identity.loading, identity.locked, viewAs.targetUserId, online) {
                val uid = identity.identity?.uid
                if (uid != null && !identity.loading && !identity.locked && viewAs.targetUserId == null && !session.mode.simulation)
                    timeOfflineScheduler.prepare(uid)
            }
            // Screens stay out of screenshots and recents, except for the accounts that send captures for app review.
            val captureAllowed = !identity.locked && identity.identity?.email?.lowercase() in SCREEN_CAPTURE_ACCOUNTS
            LaunchedEffect(captureAllowed) {
                if (captureAllowed) window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
            // Local unlock is part of the first successful sign-in flow, so offline access is
            // offered without requiring the person to discover a setup card in Profile.
            LaunchedEffect(identity.identity?.uid, identity.loading, identity.locked, identity.localUnlockEnabled) {
                if (!identity.loading && identity.identity != null && !identity.locked
                    && !identity.localUnlockEnabled && !session.mode.simulation) {
                    biometric(enroll = true)
                }
            }
            SideEffect {
                val lightSurface = !identity.loading && identity.identity != null && !identity.locked
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = false // every screen now has a dark surface under the status bar
                    isAppearanceLightNavigationBars = lightSurface && !Tokens.isDark
                }
            }
            val update: UpdateViewModel = hiltViewModel()
            DisposableEffect(update) {
                val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
                    if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME && (!BuildConfig.DEBUG || BuildConfig.LOCAL_TEST)) update.check()
                }
                lifecycle.addObserver(observer)
                onDispose { lifecycle.removeObserver(observer) }
            }
            val release by update.release.collectAsStateWithLifecycle()
            val feedback by update.feedback.collectAsStateWithLifecycle()
            val progress by update.progress.collectAsStateWithLifecycle()
            val googleMigration by session.googleMigration.collectAsStateWithLifecycle()
            var migrationPoint by rememberSaveable { mutableStateOf(false) }
            CompositionLocalProvider(LocalImages provides images, LocalOwner provides (identity.identity?.uid ?: "anonymous")) {
                when {
                    Rules.updateRequired(release, BuildConfig.VERSION_CODE) -> Page("Atualização necessária", feedback, footer = { Action("Baixar atualização", feedback.busy) { update.download(::install) } }) { Text("Atualize o Coala Go para continuar."); LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth()) }
                    identity.loading || identity.identity == null || identity.locked -> AuthScreen(session, ::biometric)
                    migrationPoint -> TimeScreen(hiltViewModel(), { migrationPoint = false }, startConfirming = true,
                        onInformAbsence = { migrationPoint = false })
                    !session.mode.simulation && googleMigration.required && !googleMigration.completed ->
                        GoogleMigrationRequiredScreen(session, googleMigration) { migrationPoint = true }
                    else -> AppNavigation(session, update, { biometric(enroll = true) }) { confirmDisableBiometric() }
                }
            }
        } }
    }
    override fun onStop() { session.stopped(); super.onStop() }
    override fun onStart() { super.onStart(); session.resumed() }
    private fun biometric(enroll: Boolean = false) {
        if (BiometricManager.from(this).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_SUCCESS) return
        val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { if (enroll) session.enableBiometricUnlock() else session.unlockBiometric() }
        })
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(if (enroll) "Ativar acesso offline" else "Desbloquear Coala Go")
            .setSubtitle(if (enroll) "Use a biometria para abrir o app sem conexão" else null)
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setNegativeButtonText("Usar senha")
            .build()
        prompt.authenticate(info)
    }
    /** Turning the local unlock off asks for the biometric once, so nobody removes it from an unlocked phone. */
    private fun confirmDisableBiometric() {
        if (BiometricManager.from(this).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_SUCCESS) { session.disableBiometricUnlock(); return }
        val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { session.disableBiometricUnlock() }
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder()
            .setTitle("Desligar a biometria")
            .setSubtitle("Confirme para desligar o acesso sem internet")
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setNegativeButtonText("Cancelar")
            .build())
    }
    private fun install(file: File) {
        runOnUiThread {
            if (!packageManager.canRequestPackageInstalls()) { startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, android.net.Uri.parse("package:$packageName"))); return@runOnUiThread }
            val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
            startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        }
    }
}

@Composable private fun GoogleMigrationRequiredScreen(session: SessionViewModel, state: GoogleMigrationState,
    onRecordPoint: (() -> Unit)? = null) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    Page("Atualização do acesso", Feedback(busy = state.loading || state.busy, error = state.error), showConnectivityNotice = false) {
        CardBlock(selected = true) {
            Text("Vincule sua conta empresarial", style = MaterialTheme.typography.titleLarge)
            Text(when {
                state.busy -> state.step ?: "Concluindo a vinculação…"
                else -> "Seu cadastro e todo o histórico serão mantidos. Toque em prosseguir e escolha ${state.targetEmail ?: "sua conta Google"}."
            }, color = Tokens.muted)
            if (state.busy) {
                LinearProgressIndicator(progress = { state.progress.coerceIn(.08f, .95f) }, modifier = Modifier.fillMaxWidth())
                Text("Etapa ${when { state.progress < .3f -> "1 de 3"; state.progress < .7f -> "2 de 3"; else -> "3 de 3" }}", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            } else {
                Text("1. Toque em Prosseguir.\n2. Escolha a conta indicada.\n3. Aguarde a confirmação na tela.", color = Tokens.muted, style = MaterialTheme.typography.bodyMedium)
                Action("Prosseguir", false, enabled = BuildConfig.GOOGLE_WEB_CLIENT_ID.isNotBlank()) {
                    scope.launch {
                        try {
                            when (val result = requestGoogleWorkspaceCredential(context, BuildConfig.GOOGLE_WEB_CLIENT_ID, authorizedOnly = false)) {
                                is GoogleCredentialResult.Token -> session.migrateGoogle(result.value, result.email)
                                GoogleCredentialResult.Cancelled -> Unit
                            }
                        } catch (cause: Exception) { session.googleCredentialError(cause.message ?: "Não foi possível abrir o acesso Google.") }
                    }
                }
                onRecordPoint?.let { Action("Registrar ponto agora", false, secondary = true, onClick = it) }
            }
            state.error?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
        }
    }
}
@Composable private fun AppNavigation(session: SessionViewModel, update: UpdateViewModel, onPrepareBiometric: () -> Unit, onDisableBiometric: () -> Unit) {
    val nav = rememberNavController()
    val corporateDevice: CorporateDeviceViewModel = hiltViewModel()
    LaunchedEffect(corporateDevice) { corporateDevice.load() }
    val developerViewAs by session.developerViewAs.collectAsStateWithLifecycle()
    val back: () -> Unit = { nav.popBackStack(); Unit }
    val motion = LocalMotionEnabled.current
    CompositionLocalProvider(LocalDeveloperViewAsName provides developerViewAs.targetName,
        LocalDeveloperViewAsActive provides (developerViewAs.targetUserId != null)) { NavHost(nav, startDestination = "home",
        enterTransition = { fadeIn(tween(if (motion) 280 else 0)) + slideInVertically(tween(if (motion) 280 else 0)) { if (motion) 6 else 0 } },
        exitTransition = { fadeOut(tween(if (motion) 160 else 0)) },
        popEnterTransition = { fadeIn(tween(if (motion) 280 else 0)) },
        popExitTransition = { fadeOut(tween(if (motion) 160 else 0)) + slideOutVertically(tween(if (motion) 160 else 0)) { if (motion) 6 else 0 } }) {
        // Ponto's view model lives with the home entry: the home sheet and the Ponto screen share one pending attempt.
        val homeEntry: (androidx.navigation.NavBackStackEntry) -> androidx.navigation.NavBackStackEntry = { nav.getBackStackEntry("home") }
        composable("home") { entry -> HomeScreen(hiltViewModel(), hiltViewModel(entry), hiltViewModel(entry), session, update) { nav.navigate(it) } }
        // Same HomeViewModel as the home entry, so a new photo shows up when the user goes back.
        composable("profile") { entry -> ProfileScreen(hiltViewModel(remember(entry) { nav.getBackStackEntry("home") }), session, update, corporateDevice, back, onPrepareBiometric, onDisableBiometric) }
        composable("count") { CountScreen(hiltViewModel(), back) }
        composable("receive") { ReceiveScreen(hiltViewModel(), back) }
        composable("purchase") { PurchaseScreen(hiltViewModel(), back) }
        composable("schedule") { ScheduleScreen(hiltViewModel(), back,
            onRequestAbsence = { date -> nav.navigate("requests/absence/$date") },
            onRequestSwap = { date -> nav.navigate("requests/swap/$date") }) }
        composable("goals") { GoalsScreen(hiltViewModel(), back) }
        composable("signage") { SignageScreen(hiltViewModel(), back) }
        composable("time") { entry -> TimeScreen(hiltViewModel(remember(entry) { homeEntry(entry) }), back,
            onInformAbsence = { date -> nav.navigate("requests/absence/$date") }) }
        composable("time/register") { entry -> TimeScreen(hiltViewModel(remember(entry) { homeEntry(entry) }), back, startConfirming = true,
            onInformAbsence = { date -> nav.navigate("requests/absence/$date") }) }
        composable("time/pending") { entry -> TimeScreen(hiltViewModel(remember(entry) { homeEntry(entry) }), back, startPending = true,
            onInformAbsence = { date -> nav.navigate("requests/absence/$date") }) }
        composable("time/day/{date}", arguments = listOf(navArgument("date") { type = NavType.StringType })) { entry ->
            TimeScreen(hiltViewModel(remember(entry) { homeEntry(entry) }), back, startDayDetail = entry.arguments?.getString("date"),
                onInformAbsence = { date -> nav.navigate("requests/absence/$date") })
        }
        composable("payroll") { entry -> PayrollScreen(hiltViewModel(remember(entry) { homeEntry(entry) }), back) }
        composable("requests") { RequestsScreen(hiltViewModel(), back) }
        composable("requests/{tab}/{date}", arguments = listOf(
            navArgument("tab") { type = NavType.StringType }, navArgument("date") { type = NavType.StringType }
        )) { entry -> RequestsScreen(hiltViewModel(), back, entry.arguments?.getString("tab") ?: "absence", entry.arguments?.getString("date")) }
    } }
}
private fun installUpdate(context: android.content.Context, file: File) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    if (context.packageManager.canRequestPackageInstalls()) context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    else context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, android.net.Uri.parse("package:${context.packageName}")))
}
@Composable private fun HomeTimeSummary(today: HomeToday, onRecord: (() -> Unit)?, onDetails: (String) -> Unit) {
    val options = today.timeOptions
    val unitId = TimeRules.punchUnitId(options, today.timeShift) ?: today.timeShift?.unitId
    val zone = TimeRules.unitZone(options, unitId)
    var official by remember { mutableLongStateOf(android.os.SystemClock.elapsedRealtime() + (today.timeClockOffset ?: 0)) }
    LaunchedEffect(today.timeClockOffset) {
        while (true) {
            official = android.os.SystemClock.elapsedRealtime() + (today.timeClockOffset ?: 0)
            delay(1000 - official % 1000)
        }
    }
    // The permit anchor is never presented as a Hora Legal confirmed now.
    val local = today.timeClockSource == com.coalaone.go.domain.ClockSource.LOCAL_PERMIT
    val showTime = today.timeClockSource != com.coalaone.go.domain.ClockSource.NONE && today.timeClockOffset != null
    val pilot = options?.mode == "pilot"
    val workDate = today.timeWorkDate ?: options?.workDate ?: java.time.LocalDate.now().toString()
    val summary = TimeRules.homeDaySummary(workDate, today.timePunches, today.timeShift, today.timeTreatments,
        today.timeTreatmentsAvailable, today.timeOfflinePending)
    val punches = TimeRules.journeyDay(workDate, today.timeShift, today.timePunches, today.timeTreatments).filter { !it.discarded }
    val planned = TimeRules.plannedPunchTimes(today.timeShift)
    val classified = today.timePunches.all { it.classification?.purpose != null }
    val nextPurpose = if (classified) TimeRules.suggestedPurpose(today.timePunches.sortedBy { it.markedAt }, today.timeShift) else null
    val breakStatus = if (showTime) TimeRules.breakStatus(today.timeShift, today.timePunches, official, zone) else null
    var summaryExpanded by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().background(Tokens.dark, RoundedCornerShape(20.dp)).padding(horizontal = 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(if (local) "HORÁRIO DO REGISTRO" else "HORA LEGAL BRASILEIRA", color = Tokens.onDark4, style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, letterSpacing = 1.2.sp), modifier = Modifier.weight(1f))
            if (pilot) Text("ENSAIO · SEM VALIDADE REP-P", color = Tokens.accentSoft, style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, letterSpacing = .5.sp))
            if (showTime) Text(TimeRules.utcOffsetLabel(zone, official), color = Tokens.onDark4, style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.sp))
        }
        if (showTime) {
            Text(TimeRules.clockText(official, zone), color = Tokens.onDark,
                style = MaterialTheme.typography.displaySmall.copy(fontFamily = CodeFont, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold))
            val unitName = (options?.executionUnits?.firstOrNull { it.id == unitId }?.name ?: today.shiftUnit)
                ?.let { if (TimeRules.unitPickable(options, today.timeShift)) "Unidade prevista: $it" else it }
            val hours = TimeRules.shiftHours(today.timeShift)
            if (!unitName.isNullOrBlank() || hours != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                unitName?.takeIf { it.isNotBlank() }?.let { StatusChip(it, Tokens.onDark2, Tokens.onDark.copy(alpha = .10f), Modifier.weight(1f, fill = false)) }
                hours?.let { StatusChip(it, Tokens.onDark2, Tokens.onDark.copy(alpha = .10f)) }
            }
            if (TimeRules.scheduledUnitOutside(options, today.timeShift)) Text("Escala em ${today.timeShift?.unitName ?: "outra unidade"}, fora das unidades do seu vínculo. Confira a unidade ao bater.",
                color = Tokens.pink, style = MaterialTheme.typography.bodySmall)
            if (local) Text(if (options?.officialClock?.available == false) "Hora Legal indisponível. Sua batida será preservada neste aparelho."
                else "Sem internet. Sua batida será preservada neste aparelho.", color = Tokens.pink, style = MaterialTheme.typography.bodySmall)
        } else {
            Text(if (!today.loaded) "Carregando…" else "Indisponível", color = Tokens.onDark2, style = MaterialTheme.typography.titleLarge)
            Text("Puxe para atualizar ou abra Ponto para consultar a situação.", color = Tokens.onDark3, style = MaterialTheme.typography.bodySmall)
        }
        breakStatus?.takeIf { it.inPause }?.let { BreakTimerPill(it, dark = true, modifier = Modifier.padding(top = 5.dp)) }
        HorizontalDivider(color = Tokens.onDark4.copy(alpha = .45f), modifier = Modifier.padding(vertical = 7.dp))
        Row(Modifier.fillMaxWidth().heightIn(min = 40.dp)
            .clickable(role = androidx.compose.ui.semantics.Role.Button,
                onClickLabel = if (summaryExpanded) "Recolher resumo da jornada" else "Expandir resumo da jornada") { summaryExpanded = !summaryExpanded },
            verticalAlignment = Alignment.CenterVertically) {
            Text("RESUMO DA JORNADA", color = Tokens.onDark4,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, letterSpacing = 1.2.sp), modifier = Modifier.weight(1f))
            DropdownChevron(summaryExpanded, Tokens.onDark3)
        }
        if (summaryExpanded) {
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = androidx.compose.ui.semantics.Role.Button, onClickLabel = "Ver o dia") { onDetails(workDate) },
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                val state = summary?.state
                Text(when {
                    punches.isEmpty() && today.timeMarkingsAvailable == false -> "Batidas ainda não consultadas"
                    punches.isEmpty() -> "Nenhuma batida hoje"
                    state == com.coalaone.go.domain.DaySummaryState.COMPLETE -> "Jornada encerrada às ${punches.last().time}"
                    state == com.coalaone.go.domain.DaySummaryState.IN_PROGRESS && punches.last().purpose == "break_start" -> "Em intervalo desde ${punches.last().time}"
                    state == com.coalaone.go.domain.DaySummaryState.IN_PROGRESS -> "Em jornada desde ${punches.first().time}"
                    else -> "${punches.size} ${if (punches.size == 1) "batida" else "batidas"} hoje"
                }, color = Tokens.onDark, style = MaterialTheme.typography.titleMedium)
                when {
                    state == com.coalaone.go.domain.DaySummaryState.IN_PROGRESS && showTime -> TimeRules.workedSoFarMinutes(punches, official)?.let {
                        Text("${TimeRules.durationText(it)} trabalhadas até agora · ${if (local) "prévia aproximada" else "prévia"}", color = Tokens.onDark3, style = MaterialTheme.typography.bodySmall)
                    }
                    state == com.coalaone.go.domain.DaySummaryState.PENDING -> Text(summary.message.orEmpty(), color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
                    else -> Unit
                }
            }
            Text("Ver dia ›", color = Tokens.onDark2, style = MaterialTheme.typography.labelMedium)
        }
        // The day's sequence: done punches, the next one and the planned rest.
        val slots = maxOf(planned.size, punches.size + if (planned.isEmpty() && punches.isNotEmpty() && summary?.state != com.coalaone.go.domain.DaySummaryState.COMPLETE) 1 else 0)
        if (today.timeMarkingsAvailable != false && slots > 0) Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            (0 until slots).forEach { index ->
                val done = punches.getOrNull(index)
                val next = done == null && index == punches.size
                val label = TimeRules.slotLabel(index, slots, planned.isNotEmpty(), done?.purpose ?: nextPurpose.takeIf { next && planned.isEmpty() })
                Column(Modifier.weight(1f).background(if (next) Tokens.pink.copy(alpha = .12f) else Tokens.onDark.copy(alpha = .06f), RoundedCornerShape(12.dp)).padding(vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(done?.time ?: planned.getOrNull(index) ?: "—", color = when { done != null -> Tokens.onDark; next -> Tokens.pink; else -> Tokens.onDark4 },
                        style = MaterialTheme.typography.bodyMedium.copy(fontFamily = CodeFont, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold))
                    Text(label, color = if (next) Tokens.pink else Tokens.onDark4, style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.sp), maxLines = 1)
                }
            }
        }
        summary?.takeIf { it.state == com.coalaone.go.domain.DaySummaryState.COMPLETE }?.let { day ->
            Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HomeTimeMetric("Trabalhado", TimeRules.durationText(day.workedMinutes ?: 0), Modifier.weight(1f))
                HomeTimeMetric("Intervalo", TimeRules.durationText(day.breakMinutes ?: 0), Modifier.weight(1f))
                HomeTimeMetric("Dif. da escala", day.shiftDifferenceMinutes?.let { TimeRules.durationText(it, true) } ?: "—", Modifier.weight(1f))
            }
            day.plannedBreakMinutes?.takeIf { it > 0 }?.let {
                Text("Intervalo previsto: ${TimeRules.durationText(it)}", color = Tokens.onDark3, style = MaterialTheme.typography.labelSmall)
            }
            Text("Prévia; banco e folha são apurados no fechamento.", color = Tokens.onDark3, style = MaterialTheme.typography.labelSmall)
        }
        }
        Spacer(Modifier.height(5.dp))
        // Keep the shortcut available: the Ponto screen can recover cached offline options or explain a server block.
        onRecord?.let { Action("Registrar ponto", dark = true, onClick = it) }
    }
}
@Composable private fun HomeTimeMetric(label: String, value: String, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(value, color = Tokens.onDark, style = MaterialTheme.typography.titleMedium)
        Text(label, color = Tokens.onDark3, style = MaterialTheme.typography.labelSmall, maxLines = 1)
    }
}
@Composable private fun HomeScreen(vm: HomeViewModel, timeVm: TimeViewModel, payrollVm: PayrollViewModel, session: SessionViewModel, update: UpdateViewModel, navigate: (String) -> Unit) {
    val profileState by vm.profile.collectAsStateWithLifecycle(); val feedback by vm.feedback.collectAsStateWithLifecycle()
    val pending by vm.pending.collectAsStateWithLifecycle(); val release by update.release.collectAsStateWithLifecycle()
    val updateFeedback by update.feedback.collectAsStateWithLifecycle()
    val context = androidx.compose.ui.platform.LocalContext.current
    val today by vm.today.collectAsStateWithLifecycle()
    val developerViewAs by session.developerViewAs.collectAsStateWithLifecycle()
    val owner = LocalOwner.current
    val dataOwner = developerViewAs.targetUserId ?: owner
    val online = rememberOnline()
    LaunchedEffect(owner, developerViewAs.targetUserId, online) {
        payrollVm.bind(owner, developerViewAs.targetUserId != null)
        payrollVm.refreshHomeNotices()
    }
    val noticeRaw by payrollVm.homeNotices.collectAsStateWithLifecycle()
    val notices = noticeRaw.visibleFor(owner, developerViewAs.targetUserId != null)
    var alertsExpanded by rememberSaveable(dataOwner) { mutableStateOf(false) }
    // A recomposição ocorre antes do LaunchedEffect: filtre perfil e resumo antigos de forma síncrona.
    val state = profileState.visibleFor(dataOwner)
    val visibleToday = today.visibleFor(dataOwner)
    // When the profile cannot be refreshed offline, keep only the Point entry. Opening it
    // never grants access by itself: TimeViewModel still requires a valid local permit.
    val visibleModules = profileState.modulesForHome(dataOwner, developerViewAs.targetUserId != null)
    val visiblePendingCount = if (developerViewAs.targetUserId == null) pending.size else 0
    val goalUnit = remember(owner) { context.getSharedPreferences("goals", android.content.Context.MODE_PRIVATE).getString("unit:$owner", null) }
    // A entrada e o retorno de qualquer módulo refazem o resumo; o contexto impede vazamento entre alvo DEV e ator real.
    LaunchedEffect(state?.modules, dataOwner) { state?.modules?.let { vm.loadToday(it, goalUnit, dataOwner, force = true) } }
    LaunchedEffect(dataOwner, online) {
        vm.refresh(dataOwner)
        state?.modules?.let { vm.loadToday(it, goalUnit, dataOwner, force = true) }
    }
    val currentModules by rememberUpdatedState(state?.modules)
    val currentDataOwner by rememberUpdatedState(dataOwner)
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, vm) {
        var paused = false
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_STOP) paused = true
            if (event == androidx.lifecycle.Lifecycle.Event.ON_START && paused) {
                paused = false
                vm.refresh(currentDataOwner)
                currentModules?.let { vm.loadToday(it, goalUnit, currentDataOwner, force = true) }
                payrollVm.refreshHomeNotices()
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    var punching by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    val greeting = when (java.time.LocalTime.now().hour) { in 5..11 -> "Bom dia"; in 12..17 -> "Boa tarde"; else -> "Boa noite" }
    Page("Início", feedback.copy(error = feedback.error?.takeUnless { it.startsWith("Sem conexão.") }), onRefresh = {
        vm.refresh(dataOwner)
        state?.modules?.let { vm.loadToday(it, goalUnit, dataOwner, force = true) }
        payrollVm.refreshHomeNotices()
    }, showConnectivityNotice = false, header = {
        // The greeting is the title; the small brand sits above it and the avatar, on the right, opens the profile.
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Brand(compact = true, small = true)
                val greetingName = state?.profile?.name?.let(::personFirstName)?.takeIf(String::isNotBlank)
                Text("$greeting, ${greetingName ?: "humano"}", color = Tokens.onDark, style = MaterialTheme.typography.titleLarge.copy(fontSize = 24.sp, lineHeight = 30.sp), maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                Text(homeRoleSubtitle(state?.profile?.role), color = Tokens.onDark3, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            }
            ProfileAvatar(state?.profile?.name.orEmpty(), state?.profile?.avatarUrl) { navigate("profile") }
        }
    }) {
        if (session.mode.simulation) Text("Simulação · nenhum dado é enviado", color = Tokens.warning, style = MaterialTheme.typography.bodySmall, modifier = Modifier.fillMaxWidth().background(Tokens.warningBg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp))
        release?.takeIf { it.versionCode > BuildConfig.VERSION_CODE }?.let { target -> CardBlock(selected = true) {
            Text("Atualização ${target.versionName} disponível", style = MaterialTheme.typography.titleMedium)
            Action("Baixar atualização", updateFeedback.busy) { update.download { file -> installUpdate(context, file) } }
            updateFeedback.error?.let { Text(it, color = Tokens.danger) }
        } }
        val noticeRows = payrollNoticeRows(notices.items, java.time.LocalDate.now().year)
        val pointDays = if (visibleModules?.timeRecording == true) visibleToday.pendingDays else emptyList()
        val alertCount = pointDays.size + noticeRows.size
        if (alertCount > 0 || notices.hasMore) NoticeBar(payrollNoticeBarTitle(alertCount, notices.hasMore), alertsExpanded,
            { alertsExpanded = !alertsExpanded }) {
            if (pointDays.isNotEmpty()) PendingDaysNotice(pointDays, developerViewAs.targetUserId != null) { navigate("time/pending") }
            noticeRows.forEach { row ->
                NoticeRow(row.title, row.support) {
                    payrollVm.openMonth(row.competence, chat = row.opensChat)
                    navigate("payroll")
                }
            }
            if (notices.hasMore) {
                Text("Há mais avisos de outros meses para consultar.", color = Tokens.muted)
                Action("Carregar mais avisos", notices.busy, secondary = true) { payrollVm.refreshHomeNotices(more = true) }
            }
        }
        if (notices.error != null) CardBlock { Text("Não foi possível atualizar avisos.", color = Tokens.danger)
            Action("Tentar novamente", notices.busy, secondary = true) { payrollVm.refreshHomeNotices() } }
        HomeModuleContent(visibleModules, visibleToday, visiblePendingCount, navigate,
            readOnly = developerViewAs.targetUserId != null,
            showPayroll = developerViewAs.targetUserId == null) { punching = true }
        state?.modules?.let { modules ->
            if (punching) PunchSheet(timeVm, onOpenTime = { navigate("time") }) {
                punching = false
                vm.loadToday(modules, goalUnit, dataOwner, force = true)
            }
        }
    }
}
/** Uma barra só para todos os avisos: a linha inteira abre e recolhe. */
@Composable private fun NoticeBar(title: String, open: Boolean, onToggle: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(Tokens.surface).border(1.dp, if (open) Tokens.accent else Tokens.border, shape)) {
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (open) "Recolher avisos" else "Ver avisos", onClick = onToggle)
            .heightIn(min = 52.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            DropdownChevron(open, Tokens.muted)
        }
        if (open) Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}
@Composable private fun NoticeRow(title: String, support: String, onOpen: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Tokens.soft)
        .clickable(role = Role.Button, onClick = onOpen).heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(support, color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
        }
        Text("›", color = Tokens.muted, style = MaterialTheme.typography.titleLarge)
    }
}
/** Aviso fixo na tela inicial: fica enquanto houver dia com pendência de ponto, e os dias se acumulam. */
@Composable private fun PendingDaysNotice(dates: List<String>, readOnly: Boolean, onOpen: () -> Unit) {
    val label = dates.joinToString(", ") { it.substring(8, 10) + "/" + it.substring(5, 7) }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Tokens.warningBg)
        .clickable(role = Role.Button, onClickLabel = "Ver pendências do ponto") { onOpen() }
        .padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(if (dates.size == 1) "1 dia com pendência no ponto" else "${dates.size} dias com pendência no ponto", color = Tokens.warning, style = MaterialTheme.typography.titleMedium)
        Text(label, color = Tokens.ink, style = MaterialTheme.typography.bodyLarge)
        // Em "Visualizar como" a tela abre para consulta; o servidor recusa qualquer envio.
        Text(if (readOnly) "Toque para ver · somente consulta" else "Toque para resolver", color = Tokens.warning, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold))
    }
}
@Composable internal fun HomeModuleContent(modules: Modules?, visibleToday: HomeToday, visiblePendingCount: Int,
    navigate: (String) -> Unit, readOnly: Boolean = false, showPayroll: Boolean = false,
    onRecord: () -> Unit = { navigate("time/register") }) {
    // Contracheques é consulta pessoal e não depende dos módulos do perfil.
    if (modules == null && !showPayroll) return
    if (modules?.timeRecording == true) HomeTimeSummary(visibleToday, if (readOnly) null else onRecord) { date -> navigate("time/day/$date") }
    val journey = listOf(Triple(modules?.timeRecording == true, "Ponto", "time"), Triple(modules?.schedule == true, "Escala", "schedule")).filter { it.first }
    if (journey.isNotEmpty()) {
        Text("JORNADA DE TRABALHO", color = Tokens.wine, style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, letterSpacing = 1.2.sp), modifier = Modifier.padding(top = 4.dp))
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            journey.forEach { (_, title, route) ->
                val badge = if (route == "time") visibleToday.timePunches.takeIf { it.isNotEmpty() }?.size?.let { "$it batida${if (it == 1) "" else "s"}" } else visibleToday.shiftShort
                val subtitle = if (route == "schedule") when {
                    !visibleToday.loaded -> "Carregando turno de hoje"
                    visibleToday.scheduleAvailable == false -> "Turno de hoje indisponível · atualizar"
                    visibleToday.shift != null -> "Hoje · ${visibleToday.shift}"
                    else -> "Sem turno hoje · ver escala"
                } else null
                HomeTile(title, route, Modifier.weight(1f).fillMaxHeight(), badge = badge, subtitle = subtitle) { navigate(route) }
            }
            if (journey.size == 1) Spacer(Modifier.weight(1f))
        }
    }
    val tiles = listOf(Triple(showPayroll, "Contracheques", "payroll"), Triple(modules?.requests == true, "Solicitações", "requests"), Triple(modules?.localPurchase == true, "Compra local", "purchase"), Triple(modules?.stockCount == true, "Contagem de estoque", "count"), Triple(modules?.repositionReceipt == true, "Recebimento", "receive"), Triple(modules?.goals == true, "Metas", "goals"), Triple(modules?.signage == true, "Signage", "signage")).filter { it.first }
    if (tiles.isNotEmpty()) Text("OUTROS SERVIÇOS", color = Tokens.wine, style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, letterSpacing = 1.2.sp), modifier = Modifier.padding(top = 4.dp))
    tiles.chunked(2).forEach { row ->
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            row.forEach { (_, title, route) ->
                val badge = when (route) { "count" -> "Em curso".takeIf { visibleToday.openCounts.isNotEmpty() }; "receive" -> visibleToday.repositions?.takeIf { it > 0 }?.toString(); "goals" -> visibleToday.goalPercent?.let { "${Math.round(it)}%" }; else -> null }
                HomeTile(title, route, Modifier.weight(1f).fillMaxHeight(), pending = if (route == "purchase") visiblePendingCount else 0, badge = badge, badgeWarm = route == "count") { navigate(route) }
            }
            if (row.size == 1) Spacer(Modifier.weight(1f))
        }
    }
    if (modules != null && !showPayroll && !(modules.localPurchase || modules.stockCount || modules.repositionReceipt || modules.schedule || modules.goals || modules.signage || modules.timeRecording || modules.requests)) EmptyState("Nenhum módulo liberado", "Seu perfil não tem módulos liberados para o aplicativo.")
}
/** Account chores live here, off the home screen: photo, refresh, update check and sign-out. */
@Composable private fun ProfileScreen(vm: HomeViewModel, session: SessionViewModel, update: UpdateViewModel, corporateDevice: CorporateDeviceViewModel, onBack: () -> Unit, onPrepareBiometric: () -> Unit, onDisableBiometric: () -> Unit) {
    val profileState by vm.profile.collectAsStateWithLifecycle(); val feedback by vm.feedback.collectAsStateWithLifecycle()
    val release by update.release.collectAsStateWithLifecycle(); val updateFeedback by update.feedback.collectAsStateWithLifecycle()
    var signOut by remember { mutableStateOf(false) }
    var framing by remember { mutableStateOf<com.coalaone.go.data.Document?>(null) }
    val context = androidx.compose.ui.platform.LocalContext.current
    val push by session.push.state.collectAsStateWithLifecycle()
    val sessionState by session.state.collectAsStateWithLifecycle()
    val googleMigration by session.googleMigration.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val developerViewAs by session.developerViewAs.collectAsStateWithLifecycle()
    val corporateDeviceState by corporateDevice.state.collectAsStateWithLifecycle()
    val canDeveloperViewAs = sessionState.identity?.email?.trim()?.lowercase() == com.coalaone.go.data.DEVELOPER_VIEW_AS_EMAIL
    LaunchedEffect(canDeveloperViewAs) { if (canDeveloperViewAs) session.loadDeveloperViewAs() }
    val owner = LocalOwner.current
    val dataOwner = developerViewAs.targetUserId ?: owner
    val state = profileState.visibleFor(dataOwner)
    LaunchedEffect(dataOwner) { vm.refresh(dataOwner) }
    LaunchedEffect(dataOwner, developerViewAs.targetUserId) { if (developerViewAs.targetUserId == null) session.loadGoogleMigration() }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) session.push.enable(owner)
        else session.push.reflect(owner)
    }
    var photoSheet by remember { mutableStateOf(false) }
    var biometricOff by remember { mutableStateOf(false) }
    val capture = rememberCaptureActions(imagesOnly = true) { photo -> photoSheet = false; framing = photo }
    val viewing = developerViewAs.targetUserId != null
    val settingsRequired = com.coalaone.go.push.PushPolicy.requiresSystemSettings(Build.VERSION.SDK_INT, push.permitted, session.push.permissionRequested)
    val openAndroidSettings = { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:${context.packageName}"))) }
    val profileName = state?.profile?.name.orEmpty()
    Page("Perfil", feedback, onBack, onRefresh = { vm.refresh(dataOwner) }, header = {
        TopBar("Perfil", busy = feedback.busy, onBack = onBack)
        ProfileHero(profileName, state?.profile?.role, state?.profile?.email, state?.profile?.avatarUrl, onEditPhoto = if (viewing || feedback.busy) null else ({ photoSheet = true }))
    }) {
        if (!viewing && corporateDeviceState.enrollmentExpected && (corporateDeviceState.reviewRequired || corporateDeviceState.error != null))
            Text("A classificação deste aparelho precisa de revisão administrativa. O registro de ponto continua disponível conforme a sua escala.",
                color = Tokens.warning, style = MaterialTheme.typography.bodySmall)
        if (canDeveloperViewAs) CardBlock(selected = viewing) {
            Text("Visualizar como usuário", style = MaterialTheme.typography.titleMedium)
            Text("A navegação usa o perfil escolhido, mas alterações ficam bloqueadas. Seu login real continua registrado para auditoria.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            if (viewing) {
                Text("Visualizando como ${developerViewAs.targetName ?: "usuário selecionado"}", color = Tokens.warning, style = MaterialTheme.typography.bodyMedium)
                Action("Voltar ao meu perfil", developerViewAs.busy, onClick = session::stopDeveloperViewAs)
            } else if (developerViewAs.users.isNotEmpty()) {
                Picker("Usuário", developerViewAs.users.map { user -> user.id to "${user.username} · ${user.jobRoleName ?: user.email}" }, "", !developerViewAs.busy && !feedback.busy, session::selectDeveloperViewAs)
            } else if (!developerViewAs.busy) {
                Text("Nenhum usuário ativo disponível.", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
            developerViewAs.error?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
        }
        // The chosen photo is framed by the person before it is sent; only the framed square leaves the phone.
        framing?.let { photo -> PhotoCropDialog(photo, { framing = null }) { framed -> framing = null; vm.avatar(framed) } }
        if (photoSheet && !viewing) PhotoSheet(profileName, state?.profile?.avatarUrl, capture.error, { photoSheet = false }, capture.photograph, capture.pickFile)
        if (!viewing) {
            // The app checks for a release every time it comes to the foreground; the banner only exists when there is one.
            val target = release?.takeIf { it.versionCode > BuildConfig.VERSION_CODE }
            if (target != null) UpdateBanner(target.versionName, updateFeedback.busy) { update.download { file -> installUpdate(context, file) } }
            updateFeedback.error?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
            SettingsGroup("Segurança") {
                SettingsRow(ProfileIcon.Shield, "Biometria", if (sessionState.localUnlockEnabled) "Abrir o app sem internet" else "Desligada · ative para abrir sem internet", divider = false) {
                    SettingsSwitch(sessionState.localUnlockEnabled, !sessionState.busy, "Biometria") { on -> if (on) onPrepareBiometric() else biometricOff = true }
                }
                if (googleMigration.available || googleMigration.completed) SettingsRow(ProfileIcon.Person, "Conta Google",
                    if (googleMigration.completed) googleMigration.targetEmail ?: "Vinculada" else "Vincular sem perder o histórico",
                    onClick = if (googleMigration.completed || googleMigration.busy || googleMigration.loading) null else ({
                        scope.launch {
                            try {
                                when (val result = requestGoogleWorkspaceCredential(context, BuildConfig.GOOGLE_WEB_CLIENT_ID, authorizedOnly = false)) {
                                    is GoogleCredentialResult.Token -> session.migrateGoogle(result.value, result.email)
                                    GoogleCredentialResult.Cancelled -> Unit
                                }
                            } catch (cause: Exception) { session.googleCredentialError(cause.message ?: "Não foi possível abrir o acesso Google.") }
                        }
                    })) { if (googleMigration.completed) SettingsTag("Vinculada") else Text("›", color = Tokens.muted, style = MaterialTheme.typography.titleLarge) }
            }
            if (googleMigration.busy) {
                LinearProgressIndicator(progress = { googleMigration.progress.coerceIn(.08f, .95f) }, modifier = Modifier.fillMaxWidth())
                Text(googleMigration.step ?: "Concluindo…", color = Tokens.muted, style = MaterialTheme.typography.bodySmall)
            }
            googleMigration.error?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
            if (biometricOff) InlineConfirmation("Desligar a biometria? Sem ela, se o quiosque ficar sem internet você não consegue abrir o app nem registrar o ponto. Você confirma com a sua biometria.",
                false, { biometricOff = false }, "Cancelar", "Desligar biometria") { biometricOff = false; onDisableBiometric() }
            SettingsGroup("Avisos") {
                val blocked = settingsRequired || (push.enabled && !push.permitted)
                SettingsRow(ProfileIcon.Bell, "Notificações",
                    when { blocked -> "Bloqueadas no Android"; push.enabled -> "Ativadas neste aparelho"; else -> "Desligadas neste aparelho" }, divider = false) {
                    SettingsSwitch(push.enabled && !blocked, !push.busy && !session.mode.simulation && !blocked, "Notificações") { on ->
                        if (!on) session.push.disable(owner)
                        else if (Build.VERSION.SDK_INT >= 33 && !session.push.permissionGranted()) { session.push.markPermissionRequested(); permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) }
                        else session.push.enable(owner)
                    }
                }
                if (blocked) SettingsRow(ProfileIcon.Settings, "Abrir configurações do Android", "Permita as notificações do Coala Go", onClick = { openAndroidSettings() }) {
                    Text("›", color = Tokens.muted, style = MaterialTheme.typography.titleLarge)
                }
            }
            push.error?.let { Text(it, color = Tokens.danger, style = MaterialTheme.typography.bodySmall) }
            SettingsGroup("Aplicativo") {
                SettingsRow(ProfileIcon.Phone, "Coala Go ${BuildConfig.VERSION_NAME}", if (target == null) "Você está na versão mais recente" else "Build ${BuildConfig.VERSION_CODE}", divider = false) {
                    if (target == null) SettingsTag("Atualizado")
                }
            }
        }
        if (signOut) InlineConfirmation("Sair da conta? Os documentos pendentes permanecem protegidos e vinculados a ela.", feedback.busy, { signOut = false }, "Sair da conta") {
            listOf("receipts", "time-documents").forEach { File(context.cacheDir, it).deleteRecursively() }
            session.signOut()
        }
        else Box(Modifier.fillMaxWidth().padding(top = 4.dp).clip(RoundedCornerShape(14.dp)).background(Tokens.dangerBg).clickable(role = androidx.compose.ui.semantics.Role.Button) { signOut = true }.padding(vertical = 13.dp), contentAlignment = Alignment.Center) {
            Text("Sair da conta", color = Tokens.danger, style = MaterialTheme.typography.titleMedium)
        }
    }
}

package com.coalaone.go.data

import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.MediaType.Companion.toMediaType
import java.time.LocalDate
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import javax.inject.Inject
import javax.inject.Singleton

@Singleton class DemoApi @Inject constructor() : ApiService {
    private val simulatedUserName = "Tiago Brasil"
    private var simulatedSwapStatus = "pending"
    private var simulatedSwapVersion = 1
    private val simulatedViewAsUsers = listOf(
        DeveloperViewAsUser("simulation-heucilene", "Heucilene Oliveira Ribeiro", "heucilene@coalashakes.com", jobRoleName = "Atendente", profileId = "profile-attendant"),
        DeveloperViewAsUser("simulation-edna", "Maria Edna Gois Ribeiro", "edna@coalashakes.com", jobRoleName = "Administrativo", profileId = "profile-administrative"),
        DeveloperViewAsUser("simulation-edwilson", "Edwilson Lobato", "edwilson@coalashakes.com", jobRoleName = "Líder", profileId = "profile-leader"),
        DeveloperViewAsUser("simulation-samila", "Samila Santos", "samila@coalashakes.com", jobRoleName = "Atendente", profileId = "profile-attendant"),
    )
    private var simulatedViewAsTargetId: String? = null
    // Eight units, so lists, pickers and the goals header can be judged with a realistic amount of data.
    private val units = listOf(
        UnitRef("simulation-unit", "Unidade de simulação", "group-kiosks", "Quiosques", "org-coala", "Coala Shakes"),
        UnitRef("sim-tirirical", "Quiosque Tirirical", "group-kiosks", "Quiosques", "org-coala", "Coala Shakes"),
        UnitRef("sim-joao-paulo", "Quiosque João Paulo", "group-kiosks", "Quiosques", "org-coala", "Coala Shakes"),
        UnitRef("sim-matriz", "Matriz", "group-admin", "Administrativo", "org-coala", "Coala Shakes"),
        UnitRef("sim-centro", "Quiosque Centro", "group-kiosks", "Quiosques", "org-coala", "Coala Shakes"),
        UnitRef("sim-orla", "Quiosque Orla", "group-kiosks", "Quiosques", "org-coala", "Coala Shakes"),
        UnitRef("sim-shopping", "Quiosque Shopping", "group-kiosks", "Quiosques", "org-coala", "Coala Shakes"),
        UnitRef("sim-cd", "Centro de distribuição", "group-supply", "Abastecimento", "org-logistics", "Operação logística"),
    )
    private val unit = units.first()
    private fun unitOf(id: String) = units.firstOrNull { it.id == id } ?: unit
    override suspend fun release() = Release(4, "0.2.0", 0, "/app/CoalaGo.apk")
    override suspend fun reset(request: ResetRequest) = Unit
    override suspend fun googleMigrationStatus() = GoogleMigrationStatus()
    override suspend fun migrateGoogle(request: GoogleMigrationRequest): GoogleMigrationResult =
        error("A migração Google não fica disponível na simulação.")
    override suspend fun corporateDevice(installationId: String) = CorporateDeviceStatus()
    override suspend fun requestCorporateDevice(request: CorporateDeviceRequest) = CorporateDeviceRequested("simulation-device", "pending")
    override suspend fun profile(): ProfileResponse {
        val target = simulatedViewAsUsers.firstOrNull { it.id == simulatedViewAsTargetId }
        return ProfileResponse(
            if (target == null) Profile(simulatedUserName, "administrativo@coalashakes.com", "Diretor geral")
            else Profile(target.username, target.email, target.jobRoleName.orEmpty()),
            Modules(true, true, true, true, true, true, true, true, true, pepperReviews = true),
        )
    }
    override suspend fun developerViewAs(): DeveloperViewAsDirectory {
        val target = simulatedViewAsUsers.firstOrNull { it.id == simulatedViewAsTargetId }
        return DeveloperViewAsDirectory(true, target?.id, target, simulatedViewAsUsers)
    }
    override suspend fun startDeveloperViewAs(request: DeveloperViewAsSelection): DeveloperViewAsSelectionResponse {
        val target = simulatedViewAsUsers.firstOrNull { it.id == request.targetUserId } ?: error("Usuário de demonstração não encontrado.")
        simulatedViewAsTargetId = target.id
        return DeveloperViewAsSelectionResponse(target)
    }
    override suspend fun stopDeveloperViewAs(): DeveloperViewAsStopped {
        simulatedViewAsTargetId = null
        return DeveloperViewAsStopped(true)
    }
    override suspend fun registerPush(request: PushDeviceRegistration, expectedOwner: String) = PushDeviceRegistered(false)
    override suspend fun removePush(request: PushDeviceRemoval, expectedOwner: String) = PushDeviceRemoved(false)
    override suspend fun avatar(photo: MultipartBody.Part) = AvatarResponse("")
    override suspend fun countContext() = CountContext(units, emptyList(), listOf(ExitReason("SAIDA_CONSUMO", "Venda/Consumo"), ExitReason("SAIDA_DESCARTE_VENCIMENTO", "Vencimento"), ExitReason("SAIDA_DESCARTE_AVARIA", "Avaria"), ExitReason("SAIDA_DESCARTE_OUTROS", "Outros")))
    override suspend fun startCount(request: StartCountRequest) = StartedCount(CountSession("simulation-count", unitOf(request.kioskId).id, unitOf(request.kioskId).name, "pending_review", "2026-10-01T12:00:00Z", items = listOf(CountItem("l1", "Leite integral (1 L)", "SIM-001", "2026-12-01", 12.0, "caixa"), CountItem("l2", "Açúcar refinado (1 kg)", "SIM-002", null, 5.0, "pacote"), CountItem("l3", "Copo descartável", "SIM-003", null, 8.0, "pacote"), CountItem("l4", "Canudo", "SIM-004", null, 2.0, "pacote")), quantityContractVersion = 2), false)
    override suspend fun saveCount(request: SaveCountRequest) = SavedCount(if (request.complete) "completed" else "pending_review", false, request.entries.size)
    override suspend fun cancelCount(request: SessionRequest) = CancelledCount(true, false)
    override suspend fun repositions() = Repositions(listOf(Reposition("simulation-reposition", "Centro de distribuição", unit.id, unit.name, "2026-10-01T12:00:00Z", rows = listOf(RepositionRow("b1", "l1", "Leite integral", "SIM-001", 12.0), RepositionRow("b2", "l2", "Açúcar", "SIM-002", 5.0))),
        Reposition("simulation-reposition-2", "Centro de distribuição", units[1].id, units[1].name, "2026-10-02T12:00:00Z", dispatchedAt = "2026-10-02T11:40:00Z", rows = listOf(RepositionRow("b3", "l5", "Morango congelado", "SIM-005", 8.0))),
        Reposition("simulation-reposition-3", "Centro de distribuição", units[4].id, units[4].name, "2026-10-03T12:00:00Z", dispatchedAt = "2026-10-03T09:15:00Z", rows = listOf(RepositionRow("b4", "l6", "Copo 500 ml", "SIM-006", 20.0), RepositionRow("b5", "l7", "Granola", "SIM-007", 6.0)))), false)
    override suspend fun receive(request: ReceiveRequest) = Received("received", request.rows.any { it.notes.isNotBlank() }, false)
    override suspend fun withdrawals() = Withdrawals(listOf(Withdrawal("a".repeat(64), unit.id, unit.name, "2026-10-01", amountCents = 5000, reason = "Compra de gelo"),
        Withdrawal("b".repeat(64), units[1].id, units[1].name, "2026-10-07", "14:20", 20000, "Caio Martins"), Withdrawal("c".repeat(64), units[4].id, units[4].name, "2026-10-06", "10:05", 8000, simulatedUserName)),
        listOf(AwaitingPurchase("simulation-awaiting", unit.id, "Mercado de simulação", "2026-10-01", 5000)), DateWindow("2026-10-01", "2026-10-31"), false,
        history = listOf(WithdrawalHistoryCoverage(unit.id, unit.name, "2026-12-01", "2026-12-20")))
    override suspend fun historicalWithdrawals(unitId: String, date: String, cursor: String?) = HistoricalWithdrawals(
        if (unitId == unit.id && date == "2026-12-05" && cursor != null) listOf(Withdrawal("d".repeat(64), unit.id, unit.name, date, amountCents = 7500, reason = "Compra em 05/12")) else emptyList(),
        nextCursor = if (unitId == unit.id && date == "2026-12-05" && cursor == null) "e".repeat(64) else null,
        window = DateWindow(date, date), partial = false)
    override suspend fun purchaseContext() = PurchaseContext(units, listOf(UnitRef("account", "Insumos")), units.mapIndexed { index, row -> ResultCenter(if (index == 0) "center" else "center-${row.id}", row.name, row.id) }, listOf(StockProduct("milk", "Leite integral", "1 L")))
    override suspend fun upload(fields: Map<String, RequestBody>, documents: List<MultipartBody.Part>, expectedOwner: String?): UploadResponse {
        fun field(name: String) = fields[name]?.let { body -> okio.Buffer().also(body::writeTo).readUtf8() }.orEmpty()
        if (field("fundingSource") == "cash_withdrawal") return UploadResponse(Submission("simulation-submission", status = "awaiting_audit", kind = "cash_withdrawal_evidence",
            evidence = CashWithdrawalEvidence(field("withdrawalSourceId"), field("unitId"), field("withdrawalDate"), "unavailable", "simulation-evidence"), submissionId = field("submissionId")))
        return UploadResponse(Submission("simulation-submission", false, "pending_review", ReceiptAnalysis("Fornecedor de simulação", null, "2026-10-01", 5000, listOf(AnalysisItem("Leite integral", 10.0, "un", 500, 5000)), "high")))
    }
    override suspend fun uploadStatus(submissionId: String) = UploadStatusResponse(Submission(submissionId, status = "pending_review"))
    override suspend fun supplierByCnpj(cnpj: String) = SupplierLookup("inconclusive")
    override suspend fun confirm(request: ConfirmPurchase) = PurchaseResponse(PurchaseResult("simulation-purchase", "confirmed", stockEntry = "done", stockItemCount = request.items.count { it.stock != null }))
    override suspend fun link(request: LinkWithdrawal) = PurchaseResponse(PurchaseResult(request.purchaseId, "linked", changeCents = 0))
    override suspend fun cancelUpload(request: CancelUpload) = CancelUploadResponse(Submission(status = "cancelled"))
    override suspend fun schedule(year: Int, month: Int): MonthSchedule {
        val first = LocalDate.of(year, month, 1)
        val colleagues = listOf("Bia" to null, "Caio" to "#FFADAD", "Lia" to "#9BF6FF", "Rafa" to "#FDFFB6", "Duda" to "#FBCFE8", "Edna" to null, "Joana" to "#BDB2FF", "Samila" to null)
        return MonthSchedule(LocalDate.now().toString(), year, month, true, units.mapIndexed { unitIndex, row ->
            // The simulated user works in the first unit and covers weekends in the second.
            val mine = unitIndex <= 1
            val people = listOfNotNull(SchedulePerson(simulatedUserName, "Atendente", true, color = "#BDB2FF").takeIf { mine }) + (0..1).map { offset -> colleagues[(unitIndex + offset) % colleagues.size].let { (name, color) -> SchedulePerson(name, if (offset == 0) "Atendente" else "Líder", false, color = color) } }
            val shifts = (1..first.lengthOfMonth()).flatMap { day ->
                val date = first.withDayOfMonth(day); val weekend = date.dayOfWeek.value >= 6
                people.indices.mapNotNull { index ->
                    val isMe = mine && index == 0
                    when {
                        isMe && unitIndex == 0 && weekend -> null
                        isMe && unitIndex == 1 && !weekend -> null
                        else -> ScheduleShift(index, date.toString(), if (index % 2 == 0) "08:00" else "14:00", if (index % 2 == 0) "16:00" else "22:00", if ((day + index + unitIndex) % 7 == 0) "day_off" else "work", if (index % 2 == 0) "Manhã" else "Tarde")
                    }
                }
            }
            ScheduleUnit(row.id, row.name, people, shifts)
        })
    }
    private val demoPayments = mutableListOf(
        PaymentItem("demo-1", "send", "Pronto para enviar", "barcode", 1250.0, "Boleto de simulação · gelo", "2026-12-30", "2026-12-30", null, "22.222.222/0001-22", "Empresa de simulação", "11.111.111/0004-91", "2026-12-20T12:00:00Z", status = "ready_to_submit", origin = "Caixa de cobranças", units = listOf("Quiosque de simulação"), category = "Insumos", competence = "2026-12", supplier = "Fornecedor de gelo de simulação"),
        PaymentItem("demo-2", "send", "Aguarda autorização", "pix", 350.5, "Pix de simulação · manutenção", null, null, "Fornecedor de simulação", "33.333.333/0001-33", "Empresa de simulação", "11.111.111/0004-91", "2026-12-21T12:00:00Z", status = "awaiting_financial_authorization", origin = "Despesa", units = listOf("Quiosque A", "Quiosque B"), category = "Manutenção", competence = "2026-12"),
        PaymentItem("demo-3", "bank", "Aguarda aprovação no banco", "pix", 980.0, "Pix de simulação · embalagens", null, "2026-12-29", "Fornecedor de simulação", "33.333.333/0001-33", createdAt = "2026-12-18T12:00:00Z", status = "awaiting_bank_approval", origin = "Despesa", units = listOf("Quiosque de simulação"), category = "Embalagens", competence = "2026-12"),
        PaymentItem("demo-4", "paid", "Pago", "barcode", 410.0, "Boleto de simulação · internet", "2026-12-15", createdAt = "2026-12-10T12:00:00Z", paidAt = "2026-12-15T12:00:00Z", status = "paid", origin = "Despesa", units = listOf("Quiosque A"), category = "Internet", competence = "2026-11"),
        PaymentItem("demo-5", "attention", "Falha / revisão", "barcode", 270.45, "Plano de simulação", "2026-12-20", createdAt = "2026-12-12T12:00:00Z", status = "failed", origin = "Despesa", units = listOf("Quiosque A"), category = "Plano odontológico", competence = "2026-12", supplier = "Operadora de simulação", attentionReason = "O banco recusou: pagamento já efetuado para este título."),
    )
    private val demoActions = mutableMapOf("demo-1" to listOf("submit"), "demo-2" to listOf("authorize"))
    private val pepperDemoDue = LocalDate.now().plusDays(2).toString()
    private val pepperDemo = PepperReview("demo-pepper", 1, "Condomínio de simulação", pepperDemoDue.take(7), emptyList(),
        amount = PepperAmountReview(152110, pepperDemoDue, "Condomínio", "Energia",
            PepperForecastAmounts(pepperDemoDue.take(7), 55000, 89527),
            documentComponents = listOf(PepperDocumentComponent("Condomínio", 50000),
                PepperDocumentComponent("Energia", 97110), PepperDocumentComponent("Fundo de Propaganda", 5000))))
    override suspend fun pepperReviews() = PepperReviews(listOf(pepperDemo).filterNot {
        demoPayments.any { payment -> payment.id == "demo-pepper-payment" }
    })
    override suspend fun pepperReviewDocument(id: String, version: Int): ResponseBody = error("Boleto indisponível na demonstração.")
    override suspend fun answerPepperReview(answer: PepperReviewReply) = PepperReviewResult("pending")
    override suspend fun answerPepperAmount(answer: PepperAmountReply): PepperReviewResult {
        if (answer.id != pepperDemo.id) return PepperReviewResult("pending")
        val id = "demo-pepper-payment"
        if (demoPayments.none { it.id == id }) {
            demoPayments += PaymentItem(id, "send", "Aguarda autorização", "barcode", 1521.10,
                "Condomínio de simulação", dueDate = pepperDemoDue, scheduledFor = pepperDemoDue,
                payeeName = "Administradora de simulação", status = "awaiting_financial_authorization")
            demoActions[id] = listOf("authorize")
        }
        return PepperReviewResult("prepared", id)
    }
    override suspend fun payments(scope: String?) = PaymentList(demoPayments.filter { scope != "open" || it.group == "send" })
    override suspend fun payment(id: String): PaymentDetailResponse {
        val item = demoPayments.first { it.id == id }
        return PaymentDetailResponse(item, demoActions[id].orEmpty(), version = item.status,
            hasDocument = id == "demo-1", canAuthorizeAndSubmitBoleto = id == "demo-pepper-payment" && item.status == "awaiting_financial_authorization")
    }
    override suspend fun paymentBankCheck(id: String) = PaymentBankCheck("clear", java.time.Instant.now().toString())
    override suspend fun paymentDocument(id: String) = demoBoletoPdf().toResponseBody("application/pdf".toMediaType())
    override suspend fun authorizePayment(id: String, body: okhttp3.RequestBody) = demoMove(id, "send", "Pronto para enviar", listOf("submit"))
    override suspend fun submitPayment(id: String, body: okhttp3.RequestBody) = demoMove(id, "bank", "Aprovação no Inter", emptyList())
    private suspend fun demoMove(id: String, group: String, label: String, actions: List<String>): PaymentDetailResponse {
        val index = demoPayments.indexOfFirst { it.id == id }
        val item = demoPayments[index]
        val status = if (id != "demo-pepper-payment") item.status
            else if (actions.contains("submit")) "ready_to_submit" else "awaiting_bank_approval"
        demoPayments[index] = item.copy(group = group, statusLabel = label, status = status)
        demoActions[id] = actions
        return payment(id)
    }

    override suspend fun goalUnits() = GoalUnits(units)
    override suspend fun goalsOverview(): GoalsOverview {
        val rows = units.map { unit -> OverviewUnit(unit.id, unit.name, goals(unit.id).goals.map { OverviewGoal(it.id, it.typeLabel, it.startDate, it.endDate, it.summary.cumulative, it.summary.currentValue, it.summary.levels.first().amount, it.summary.percentOfTarget) }) }
        val all = rows.flatMap { it.goals }; val current = all.sumOf { it.currentValue }; val target = all.sumOf { it.targetValue }
        return GoalsOverview(LocalDate.now().toString(), OverviewTotal(current, target, Math.round(current / target * 1000) / 10.0, rows.count { it.goals.isNotEmpty() }), rows)
    }
    override suspend fun goals(kioskId: String): UnitGoals {
        val index = units.indexOfFirst { it.id == kioskId }.coerceAtLeast(0)
        // One unit without a goal under way, to show the empty state.
        if (units[index].id == "sim-shopping") return UnitGoals(units[index].id, LocalDate.now().toString(), emptyList())
        val factor = 1 + index * .35; val target = 60000.0; val current = (15000.0 * factor).coerceAtMost(target * 1.3)
        val daily = target / 31; val projection = current / 8 * 31
        val next = listOf("Meta" to target, "UP" to target * 1.2).firstOrNull { current < it.second }
        val mine = index <= 1
        return UnitGoals(units[index].id, LocalDate.now().toString(), listOf(Goal("goal-$index", "Faturamento", "2026-10-01", "2026-10-31",
            GoalSummary(current, listOf(GoalLevel("target", "Meta", target, current >= target), GoalLevel("up", "UP", target * 1.2, current >= target * 1.2)), Math.round(current / target * 1000) / 10.0, next?.let { NextLevel(it.first, it.second - current) }, 31, 8, 23, true, projection, next?.let { (it.second - current) / 23 }, daily),
            listOf(2100.0, 1800.0, 2400.0, 1500.0, 2050.0, 1950.0, 2300.0, 900.0).mapIndexed { day, value -> GoalDay(LocalDate.now().minusDays((7 - day).toLong()).toString(), value * factor, value * factor >= daily) },
            listOfNotNull(GoalMember(simulatedUserName, isMe = true, role = "fixed", currentValue = current / 2, targetValue = target / 2, percent = Math.round(current / target * 1000) / 10.0, prize = 120.0, color = "#BDB2FF").takeIf { mine },
                GoalMember("Bia", isMe = false, role = "relief", currentValue = current / 2, targetValue = target / 2, percent = Math.round(current / target * 1000) / 10.0, prize = 0.0), GoalMember("Caio", isMe = false, role = "leader", currentValue = current * .6, targetValue = target / 2, percent = Math.round(current * .6 / (target / 2) * 1000) / 10.0, prize = 150.0, color = "#FFADAD").takeIf { !mine }),
            Prize("Simulação", listOf(PrizeTier("Meta", target, 300.0, 2.0, current >= target), PrizeTier("UP", target * 1.2, 600.0, 2.5, current >= target * 1.2)), highestTierLabel = if (current >= target * 1.2) "UP" else if (current >= target) "Meta" else null, totalTeamBonus = if (current >= target) 300.0 + (current - target) * .02 else 0.0, leadershipBonus = 0.0))))
    }
    override suspend fun signage() = SignageUnits(units.mapIndexed { index, row -> SignageUnit(row.id, row.name, if (index % 3 == 2) emptyList() else listOf(SignageScreen(row.id, "Tela 1", if (index % 2 == 0) "landscape" else "portrait", index % 2 == 0)), if (index % 3 == 2) "Tela 1" else "Tela 2", false) })
    // Ponto in simulation: a fixed clock reading, two punches today and nothing reaches the server.
    private val simulatedMarkings = mutableListOf<OwnMarking>()
    private fun zoned(date: LocalDate, time: String) = "${date}T$time:00-03:00"
    private fun seedMarkings() { if (simulatedMarkings.isEmpty()) {
        val today = LocalDate.now()
        val purposes = listOf("journey_start", "break_start", "break_end", "journey_end")
        (1L..3L).forEach { back -> val day = today.minusDays(back); listOf("08:01", "12:02", "13:00", "16:04").forEachIndexed { index, time -> simulatedMarkings += OwnMarking("sim-$day-$index", day.toString(), 100L + back * 10 + index, zoned(day, time), unit.id, "01", "available", classification = MarkingClassification(purposes[index])) } }
        listOf("08:03", "12:00").forEachIndexed { index, time -> simulatedMarkings += OwnMarking("sim-$today-$index", today.toString(), 200L + index, zoned(today, time), unit.id, "01", if (index == 1) "pending" else "available", classification = MarkingClassification(purposes[index])) }
    } }
    override suspend fun timeOptions(workDate: String) = TimeOptions(workDate, true, true, listOf(ExecutionUnit(unit.id, unit.name, true), ExecutionUnit(units[1].id, units[1].name)), OfficialClock(true, java.time.Instant.now().toString(), "America/Fortaleza"), journeyLocationEnabled = true)
    override suspend fun offlinePermit(request: OfflinePermitRequest, expectedOwner: String?) = OfflinePermitResponse(OfflinePermit(
        "simulation-offline-permit", request.installationId, request.deviceKeyId, request.keySecurity, request.bootCount,
        request.anchorElapsedRealtimeMs, java.time.Instant.now().toString(), java.time.Instant.now().toString(),
        java.time.Instant.now().plusSeconds(12 * 60 * 60).toString(), listOf(OfflinePermitUnit(unit.id, unit.name, "America/Fortaleza"))))
    override suspend fun offlineCycle(request: OfflineCycleAction, expectedOwner: String?): OfflineCycleResponse =
        throw UnsupportedOperationException("O modo demonstrativo não utiliza autorização de ciclo v2.")
    override suspend fun mark(request: MarkingRequest, expectedOwner: String?): MarkingResponse {
        seedMarkings()
        val nsr = 300L + simulatedMarkings.size
        val at = java.time.OffsetDateTime.now(java.time.ZoneOffset.ofHours(-3)).withNano(0).toString()
        simulatedMarkings += OwnMarking("sim-new-$nsr", request.workDate, nsr, at, request.executionUnitId, "01", "available",
            classification = request.declaredPurpose?.let(::MarkingClassification))
        return MarkingResponse("recorded", "sim-new-$nsr", "available", null, RecordedMarking(nsr, at, request.executionUnitId))
    }
    override suspend fun classifyMarking(receiptId: String, request: ClassificationUpdate): ClassificationResult {
        val index = simulatedMarkings.indexOfFirst { it.receiptId == receiptId }
        require(index >= 0) { "Batida não encontrada." }
        val classification = MarkingClassification(request.purpose)
        simulatedMarkings[index] = simulatedMarkings[index].copy(classification = classification)
        return ClassificationResult(classification)
    }
    override suspend fun markings(startDate: String, endDate: String): OwnMarkings { seedMarkings(); return OwnMarkings(startDate, endDate, simulatedMarkings.filter { it.workDate in startDate..endDate }) }
    override suspend fun timeMonth(month: String): OwnMonth {
        val first = java.time.YearMonth.parse(month).atDay(1)
        return OwnMonth(month, (0 until first.lengthOfMonth()).map { first.plusDays(it.toLong()) }.map { date ->
            if (date.dayOfWeek.value == 7) OwnShift(date.toString(), "day_off") else OwnShift(date.toString(), "work", "08:00", "16:00", unitId = unit.id, unitName = unit.name, shiftName = "Manhã", breakType = "staggered", breakDurationMinutes = 60, breakWindowStart = "11:30", breakWindowEnd = "13:45",
                executionUnitPolicy = if (date == LocalDate.now()) "free" else "scheduled",
                locationTrackingPolicy = if (date == LocalDate.now()) "workday" else "punch_only")
        })
    }
    override suspend fun journeyLocation(request: JourneyLocationBatch) = JourneyLocationAccepted(request.events.map { it.eventId }, false)
    override suspend fun journeyLocationLease(request: JourneyLocationLeaseRequest) = JourneyLocationLease(
        "simulation-lease-token-that-is-long-enough-for-the-contract", java.time.Instant.now().plusSeconds(1200).toString(), JourneyLocationLeaseConfig())
    override suspend fun receipt(receiptId: String): ResponseBody = demoPdf(listOf(
        "COMPROVANTE DE REGISTRO DE PONTO",
        "Documento demonstrativo - dados locais",
        "Colaborador: Tiago Brasil",
        "Funcao: Diretor geral",
        "Registro oficial: ${receiptId.substringAfterLast('-')}",
        "Unidade: ${unit.name}",
        "Data e hora: ${LocalDate.now()} 19:56:25 UTC-03:00",
        "Coletor: Coala Go",
        "",
        "Este comprovante demonstra a visualizacao no aplicativo.",
    )).toResponseBody("application/pdf".toMediaType())
    override suspend fun receiptArchive(startDate: String, endDate: String): ResponseBody =
        "PK\u0003\u0004demo".toResponseBody("application/zip".toMediaType())
    override suspend fun pendingDays() = PendingDaysResponse()
    override suspend fun dayCorrections(month: String) = DayCorrections()
    override suspend fun respondToDayCorrection(request: DayCorrectionResponse): DayCorrection = error("Nenhuma devolução disponível na demonstração.")
    override suspend fun monthView(month: String) = OwnMonthView()
    override suspend fun markReviewed(requestId: String, request: ReviewAction) =
        ReviewResult(requestId, "reviewed", java.time.Instant.now().toString())
    override suspend fun adjustments(month: String): OwnAdjustments {
        seedMarkings()
        val current = java.time.YearMonth.now()
        if (month != current.toString()) return OwnAdjustments(emptyList())
        val approvedDay = LocalDate.now().minusDays(1)
        val pendingDay = LocalDate.now().minusDays(2)
        val original = simulatedMarkings.first { it.workDate == approvedDay.toString() && it.markedAt.contains("12:02") }
        val target = AdjustmentTarget(receiptId = original.receiptId, nsr = original.nsr,
            markedAt = original.markedAt, executionUnitId = original.executionUnitId)
        val corrected = AdjustmentInclusion(zoned(approvedDay, "12:00"), original.executionUnitId)
        val approved = Adjustment(
            id = "simulation-adjustment-approved", workDate = approvedDay.toString(), kind = "correct", status = "approved", version = 2,
            operations = listOf(AdjustmentOperation("correct", target, corrected)), reason = "O horário do intervalo foi registrado dois minutos depois.",
            acts = listOf(AdjustmentAct("requested", "employee", zoned(approvedDay, "16:20")), AdjustmentAct("approved", "reviewer", zoned(LocalDate.now(), "09:15"), "Conferido com a escala.")),
            createdAt = zoned(approvedDay, "16:20"), decidedAt = zoned(LocalDate.now(), "09:15"),
        )
        val approvedClassification = Adjustment(
            id = "simulation-adjustment-classification", workDate = approvedDay.toString(), kind = "correct", status = "approved", version = 1,
            operations = listOf(AdjustmentOperation("correct", target, AdjustmentInclusion(zoned(approvedDay, "12:02"), original.executionUnitId))),
            reason = "Classificação do registro conferida com a jornada.",
            acts = listOf(AdjustmentAct("requested", "employee", zoned(approvedDay, "16:25")), AdjustmentAct("approved", "reviewer", zoned(LocalDate.now(), "09:20"), "Conferido.")),
            createdAt = zoned(approvedDay, "16:25"), decidedAt = zoned(LocalDate.now(), "09:20"),
        )
        val pending = Adjustment(
            id = "simulation-adjustment-review", workDate = pendingDay.toString(), kind = "include", status = "in_review", version = 1,
            operations = listOf(
                AdjustmentOperation("include", inclusion = AdjustmentInclusion(zoned(pendingDay, "12:00"), unit.id)),
                AdjustmentOperation("include", inclusion = AdjustmentInclusion(zoned(pendingDay, "13:00"), unit.id)),
            ), reason = "Esqueci de registrar a saída e a volta do intervalo.",
            acts = listOf(AdjustmentAct("requested", "employee", zoned(pendingDay, "17:10"))), createdAt = zoned(pendingDay, "17:10"),
        )
        return OwnAdjustments(listOf(pending, approvedClassification, approved), listOf(
            Treatment("simulation-treatment-discard", approved.id, approved.workDate, "discard", originalReceiptId = original.receiptId),
            Treatment("simulation-treatment-include", approved.id, approved.workDate, "include", markedAt = corrected.markedAt, executionUnitId = corrected.executionUnitId),
        ))
    }
    override suspend fun requestAdjustment(request: AdjustmentRequest) = AdjustmentCreated(Adjustment("simulation-adjustment", request.workDate, request.operations.first().kind, "in_review", 1,
        operations = request.operations.map { AdjustmentOperation(it.kind) }, reason = request.reason, createdAt = java.time.Instant.now().toString()))
    override suspend fun timeBank(date: String): TimeBankResponse {
        // O dia completo do mock precisa fechar com a própria jornada: 7h05 realizadas para
        // 7h00 previstas. Nos demais recortes mantemos crédito e débito para demonstrar o extrato.
        val completeDemoDay = LocalDate.now().minusDays(2).toString()
        val lines = if (date == completeDemoDay) {
            listOf(TimeBankStatementLine(date, date.take(7), 0, TimeBankLineValue("bank_credit", 5, "worked_more")))
        } else {
            listOf(
                TimeBankStatementLine(date, date.take(7), 0, TimeBankLineValue("bank_credit", 60, "worked_more")),
                TimeBankStatementLine(date, date.take(7), 0, TimeBankLineValue("bank_debit", 25, "worked_less")),
            )
        }
        return TimeBankResponse(TimeBankPolicy("simulation-policy", 1, "Banco de simulação", true),
            TimeBankStatement(TimeBankCycle(date.take(7) + "-01", date, 0),
                balanceMinutes = if (date == completeDemoDay) 5 else 95,
                credit = if (date == completeDemoDay) 5 else 180,
                debit = if (date == completeDemoDay) 0 else 85,
                nightMinutes = if (date == completeDemoDay) 0 else 60,
                lines = lines), listOf(date.take(7)))
    }
    override suspend fun mirror(competence: String): MirrorStatus {
        val month = java.time.YearMonth.parse(competence)
        val closedDemo = java.time.YearMonth.of(2026, 9)
        return if (month != closedDemo) MirrorStatus(competence)
        else MirrorStatus(competence, ClosureStatus("closed", 1),
            MirrorFileStatus("simulation-$competence", "2026-10-05T14:18:00Z"), ClosingPackageStatus("signed", signedAt = "2026-10-05T14:20:00Z"))
    }
    override suspend fun generateMirror(request: MirrorGenerateRequest) = MirrorGenerated(MirrorFileStatus("simulation-${request.competence}", java.time.Instant.now().toString()))
    override suspend fun mirrorPdf(competence: String): ResponseBody = demoMirrorPdf(competence).toResponseBody("application/pdf".toMediaType())

    private fun demoMirrorPdf(competence: String): ByteArray {
        val title = if (competence == "2026-09") "ESPELHO DE PONTO - SETEMBRO 2026" else "ESPELHO DE PONTO - $competence"
        val lines = listOf(
            title,
            "Documento demonstrativo - dados locais",
            "Colaborador: Tiago Brasil",
            "Funcao: Diretor geral",
            "Empresa: Coala Shakes",
            "Competencia: 01/09/2026 a 30/09/2026",
            "Status: Fechado em 05/10/2026 - versao 1",
            "",
            "DIA       REGISTROS                     TRABALHADO   SITUACAO",
            "01/09     08:01  12:02  13:00  16:04    07h05        Regular",
            "02/09     08:03  12:00  13:01  16:02    06h58        Regular",
            "03/09     07:58  12:01  13:00  16:06    07h09        Regular",
            "04/09     08:02  12:00  13:02  16:01    06h57        Regular",
            "05/09     Folga",
            "06/09     Folga",
            "07/09     08:00  12:00  13:00  16:00    07h00        Regular",
            "...",
            "30/09     08:00  12:03  13:01  16:02    07h04        Regular",
            "",
            "Resumo da competencia",
            "Horas previstas: 176h00     Horas trabalhadas: 177h35",
            "Banco de horas: +01h35      Adicional noturno: 00h00",
            "Faltas: 0                   Ajustes aprovados: 1",
            "",
            "Fechamento preservado pelo Coala One.",
        )
        return demoPdf(lines)
    }

    private fun demoPdf(lines: List<String>): ByteArray {
        val stream = buildString {
            append("BT\n/F1 16 Tf\n50 790 Td\n")
            lines.forEachIndexed { index, line ->
                if (index == 1) append("/F1 9 Tf\n")
                if (index == 2) append("/F1 11 Tf\n")
                val escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
                append("($escaped) Tj\n0 -24 Td\n")
            }
            append("ET")
        }
        val objects = listOf(
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            "<< /Length ${stream.toByteArray(Charsets.ISO_8859_1).size} >>\nstream\n$stream\nendstream",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        )
        val pdf = StringBuilder("%PDF-1.4\n")
        val offsets = mutableListOf<Int>()
        objects.forEachIndexed { index, value ->
            offsets += pdf.toString().toByteArray(Charsets.ISO_8859_1).size
            pdf.append("${index + 1} 0 obj\n$value\nendobj\n")
        }
        val xref = pdf.toString().toByteArray(Charsets.ISO_8859_1).size
        pdf.append("xref\n0 ${objects.size + 1}\n0000000000 65535 f \n")
        offsets.forEach { pdf.append(String.format("%010d 00000 n \n", it)) }
        pdf.append("trailer\n<< /Size ${objects.size + 1} /Root 1 0 R >>\nstartxref\n$xref\n%%EOF")
        return pdf.toString().toByteArray(Charsets.ISO_8859_1)
    }
    override suspend fun absenceOptions() = AbsenceOptions(listOf(AbsenceOption("sim-medical", "Atestado médico", listOf("day", "hour"), attachmentRequired = true), AbsenceOption("sim-personal", "Assunto particular", listOf("day"))), AbsenceCapabilities(true))
    override suspend fun absencePreview(request: AbsencePeriod) = AbsencePreviewResponse(AbsencePreview(PreviewType(request.absenceTypeId, if (request.absenceTypeId == "sim-medical") "Atestado médico" else "Assunto particular"),
        PreviewPeriod(request.startDate, request.endDate, request.startTime, request.endTime), PreviewQuantity((java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(request.startDate), LocalDate.parse(request.endDate)) + 1).toDouble(), request.unit), 3, request.absenceTypeId == "sim-medical"))
    override suspend fun prepareAbsence(proposedRequestId: RequestBody, files: List<MultipartBody.Part>) = AbsencePreparation("simulation", files.indices.map { "simulation-file-$it" })
    override suspend fun createAbsence(request: AbsenceDraftRequest) = AbsenceRequestEnvelope(AbsenceRequestRow("simulation-absence", "draft", 1, "Atestado médico", AbsenceInput(request.request.startDate, request.request.endDate, request.request.startTime, request.request.endTime), 1.0, request.request.unit, request.reason, createdAt = java.time.Instant.now().toString()))
    override suspend fun submitAbsence(requestId: String, request: AbsenceSubmit) = AbsenceRequestEnvelope(AbsenceRequestRow(requestId, "in_review", 2, "Atestado médico", AbsenceInput(LocalDate.now().toString(), LocalDate.now().toString()), 1.0, "day", createdAt = java.time.Instant.now().toString()))
    override suspend fun absences() = AbsenceRequests(listOf(AbsenceRequestRow("sim-a1", "approved", 3, "Atestado médico", AbsenceInput(LocalDate.now().minusDays(9).toString(), LocalDate.now().minusDays(9).toString()), 1.0, "day", approvedByInaction = true, createdAt = "2026-10-01T12:00:00Z")))
    override suspend fun vouchers() = VoucherRequests(listOf(VoucherRequest("sim-v1", "activate", "approved", "Linha 401", "2026-09-02", "2026-10-01", createdAt = "2026-09-02T12:00:00Z")))
    override suspend fun requestVoucher(request: VoucherRequestCreate) = VoucherCreated(VoucherRequest("simulation-voucher", request.action, "pending", request.details, LocalDate.now().toString(), LocalDate.now().plusMonths(1).withDayOfMonth(1).toString(), createdAt = java.time.Instant.now().toString()))
    private fun simulatedSwapOptions(): ShiftSwapOptions {
        val today = LocalDate.now()
        val dates = listOf(1L, 3L, 5L, 7L).map { today.plusDays(it) }.filter { it.month == today.month }
        return ShiftSwapOptions(
            dates.mapIndexed { index, date -> ShiftSwapOption("simulation-schedule-$date", "simulation-own-$index", unit.id, unit.name, date.toString(), "08:00", "16:00", "simulation-morning", "Manhã", "simulation-user", simulatedUserName) },
            dates.mapIndexed { index, date -> ShiftSwapOption("simulation-schedule-$date", "simulation-target-$index", unit.id, unit.name, date.toString(), "14:00", "22:00", "simulation-afternoon", "Tarde", "simulation-bia", "Bia") },
            today.plusDays(62).toString())
    }
    private fun simulatedSwap(status: String = "pending", version: Int = 1): ShiftSwapRequest {
        val options = simulatedSwapOptions(); val offered = options.ownShifts.first(); val requested = options.candidateShifts.first(); val now = java.time.Instant.now().toString()
        return ShiftSwapRequest("simulation-swap", status, version, offered.occupantUid, offered.occupantName, requested.occupantUid, requested.occupantName,
            ShiftSwapShift(offered.scheduleId, offered.shiftId, offered.unitId, offered.unitName, offered.date, offered.startTime, offered.endTime, offered.shiftDefinitionId, offered.shiftName, offered.occupantUid, offered.occupantName),
            ShiftSwapShift(requested.scheduleId, requested.shiftId, requested.unitId, requested.unitName, requested.date, requested.startTime, requested.endTime, requested.shiftDefinitionId, requested.shiftName, requested.occupantUid, requested.occupantName),
            events = emptyList(), createdAt = now, updatedAt = now, viewerActions = ShiftSwapViewerActions(cancel = status == "pending"))
    }
    override suspend fun shiftSwapOptions() = simulatedSwapOptions()
    override suspend fun shiftSwaps() = ShiftSwapRequests(listOf(simulatedSwap(simulatedSwapStatus, simulatedSwapVersion)))
    override suspend fun requestShiftSwap(request: ShiftSwapCreate): ShiftSwapCreated {
        simulatedSwapStatus = "pending"; simulatedSwapVersion = 1
        return ShiftSwapCreated(simulatedSwap(simulatedSwapStatus, simulatedSwapVersion))
    }
    override suspend fun decideShiftSwap(requestId: String, request: ShiftSwapDecision): ShiftSwapCreated {
        simulatedSwapStatus = if (request.action == "accept") "awaiting_dp" else if (request.action == "reject") "rejected" else "cancelled"
        simulatedSwapVersion += 1
        return ShiftSwapCreated(simulatedSwap(simulatedSwapStatus, simulatedSwapVersion))
    }
    private val payrollMonth = java.time.YearMonth.now().minusMonths(1).toString()
    private val payrollPaidBeforePreviewMonth = java.time.YearMonth.parse(payrollMonth).minusMonths(1).toString()
    private val payrollSignedMonth = java.time.YearMonth.parse(payrollMonth).minusMonths(2).toString()
    private val payrollOlderNoticeMonth = "2025-12"
    private val payrollHash = "a".repeat(64)
    private var payrollSignatureState = "not_started"
    private var payrollOlderNoticeStatus = "sent"
    private var payrollConversationState = "none"
    private var payrollWaitingFor = "hr"
    private var payrollRevision = 1
    private var payrollConversationResult: String? = null
    private var payrollClosedAt: String? = null
    private val payrollConversationId = "c".repeat(64)
    private val payrollMessages = mutableListOf<PayrollMessage>()
    override suspend fun payrollMonths(view: String, year: Int, limit: Int, cursor: String?, expectedOwner: String) =
        PayrollMonths(buildList {
            if (year == java.time.YearMonth.parse(payrollMonth).year) add(PayrollMonth(payrollMonth, "available", payrollHash, payrollSignatureState,
                if (payrollConversationState == "open") if (payrollWaitingFor == "employee") "awaiting_employee" else "awaiting_hr" else payrollConversationState))
            if (year == java.time.YearMonth.parse(payrollSignedMonth).year) add(PayrollMonth(payrollSignedMonth, "available", payrollHash, "signed"))
            if (year == 2025 && payrollOlderNoticeMonth != payrollSignedMonth)
                add(PayrollMonth(payrollOlderNoticeMonth, "available", payrollHash, payrollOlderNoticeStatus))
        })
    override suspend fun payrollNotices(view: String, limit: Int, cursor: String?, expectedOwner: String) =
        PayrollNotices(buildList {
            if (payrollSignatureState !in setOf("signed", "refused") || payrollConversationState == "open" && payrollWaitingFor == "employee")
                add(PayrollNotice(payrollMonth, payrollHash, payrollSignatureState,
                    if (payrollConversationState == "open") if (payrollWaitingFor == "employee") "awaiting_employee" else "awaiting_hr" else "none"))
            if (payrollOlderNoticeStatus !in setOf("signed", "refused"))
                add(PayrollNotice(payrollOlderNoticeMonth, payrollHash, payrollOlderNoticeStatus, "none"))
        })
    override suspend fun payrollDetail(view: String, competence: String, expectedOwner: String) =
        if (competence != payrollMonth && competence != payrollSignedMonth && competence != payrollOlderNoticeMonth) PayrollDetail("not_available") else PayrollDetail("available", payrollHash, competence,
            "12345678000190", "recibo-demo", PayrollPrinted(
                listOf(PayrollLine("100", "Salário base", "earning", "30 dias", 240000, "Valor demonstrativo do salário base."),
                    PayrollLine("200", "Desconto demonstrativo", "deduction", null, 20000)),
                listOf(PayrollAmount("Base INSS", 240000)), listOf(PayrollAmount("Total de proventos", 240000),
                    PayrollAmount("Total de descontos", 20000), PayrollAmount("Líquido", 220000))),
            PayrollPoint(listOf(PayrollDay("$competence-01", "08:00–17:00",
                listOf(PayrollPunch("08:01", "$competence-01T08:01:00-03:00", 101, "original"),
                    PayrollPunch("17:02", "$competence-01T17:02:00-03:00", 102, "original")), 541)),
                PayrollEmployer("Empresa demonstração", "12345678000190")),
            if (competence == payrollSignedMonth) "none" else payrollConversationState,
            when (competence) { payrollSignedMonth -> "signed"; payrollOlderNoticeMonth -> payrollOlderNoticeStatus; else -> payrollSignatureState })
    override suspend fun payrollSignature(competence: String, view: String, expectedOwner: String) =
        PayrollSignature(when (competence) { payrollSignedMonth -> "signed"; payrollOlderNoticeMonth -> payrollOlderNoticeStatus; else -> payrollSignatureState }, payrollHash,
            signedAvailable = competence == payrollSignedMonth || competence == payrollMonth && payrollSignatureState == "signed"
                || competence == payrollOlderNoticeMonth && payrollOlderNoticeStatus == "signed",
            link = if (view == "link" && competence != payrollSignedMonth
                && (if (competence == payrollOlderNoticeMonth) payrollOlderNoticeStatus else payrollSignatureState) == "sent")
                "https://assina.ae/assinatura-demo-invalida" else null)
    override suspend fun payrollSignatureAction(request: JsonObject, expectedOwner: String): PayrollSignatureResult {
        require(request["expectedPreviewHash"]?.jsonPrimitive?.content == payrollHash)
        val next = if (request["action"]?.jsonPrimitive?.content == "refuse") "refused" else "sent"
        val competence = request["competence"]?.jsonPrimitive?.content
        if (competence == payrollOlderNoticeMonth) payrollOlderNoticeStatus = next else payrollSignatureState = next
        return PayrollSignatureResult(next, if (next == "sent") "https://assina.ae/assinatura-demo-invalida" else null)
    }
    override suspend fun payrollSignedPdf(competence: String, view: String, expectedOwner: String): ResponseBody =
        "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF".toResponseBody("application/pdf".toMediaType())
    override suspend fun payrollConversations(competence: String, limit: Int, cursor: String?, expectedOwner: String) =
        PayrollConversationList(if (payrollConversationState == "open") payrollConversationId else null,
            if (payrollConversationState == "none") emptyList() else listOf(PayrollConversationSummary(payrollConversationId,
                payrollConversationState, payrollWaitingFor.takeIf { payrollConversationState == "open" },
                deadlineAt = if (payrollWaitingFor == "employee") "2026-12-11T12:00:00Z" else null,
                result = payrollConversationResult, openedAt = "2026-12-09T12:00:00Z", closedAt = payrollClosedAt,
                revision = payrollRevision)))
    override suspend fun payrollConversation(competence: String, conversationId: String, limit: Int, cursor: String?, expectedOwner: String) =
        PayrollConversationDetail(payrollConversations(competence, limit, null, expectedOwner).items.first(),
            PayrollMessagePage(payrollMessages.toList()))
    override suspend fun payrollConversationAction(request: JsonObject, expectedOwner: String): PayrollConversationResult {
        val action = request["action"]?.jsonPrimitive?.content
        val text = request["message"]?.jsonPrimitive?.content
        when (action) {
            "open" -> { payrollConversationState = "open"; payrollWaitingFor = "hr"; payrollRevision = 1
                payrollConversationResult = null; payrollClosedAt = null }
            "message" -> { payrollWaitingFor = "hr"; payrollRevision++ }
            "close" -> { payrollConversationState = "closed"; payrollRevision++
                payrollConversationResult = request["result"]?.jsonPrimitive?.content
                payrollClosedAt = java.time.Instant.now().toString() }
        }
        if (text != null) payrollMessages += PayrollMessage("demo-${payrollMessages.size}", payrollMessages.size + 1,
            "employee", null, text, java.time.Instant.now().toString())
        return PayrollConversationResult(payrollConversationId, payrollRevision)
    }
    override suspend fun payrollPayments(competence: String, view: String, cursor: String?, expectedOwner: String) =
        PayrollPaymentList(when (competence) {
            payrollMonth -> listOf(PayrollPaymentItem("demo-cycle", "approved", true, true))
            payrollPaidBeforePreviewMonth -> listOf(PayrollPaymentItem("demo-early-cycle", "approved", true, false))
            else -> emptyList()
        })
    override suspend fun payrollPayment(competence: String, view: String, cycleId: String, source: String, expectedOwner: String) =
        PayrollPaymentStatus(if (competence == payrollPaidBeforePreviewMonth || source == "previous") "paid" else "awaiting_financial_authorization", 2200.0,
            "$competence-05", if (competence == payrollPaidBeforePreviewMonth || source == "previous") "$competence-05T15:00:00Z" else null,
            competence == payrollPaidBeforePreviewMonth || source == "previous")
    override suspend fun payrollPaymentProof(competence: String, view: String, cycleId: String, source: String, expectedOwner: String): ResponseBody =
        "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF".toResponseBody("application/pdf".toMediaType())
    override suspend fun pair(request: PairScreen) = PairResponse(PairedScreen(request.screenId ?: "simulation-screen", if (request.screenId == null) "Tela 2" else "Tela 1", unitOf(request.kioskId).name, request.orientation), request.screenId == null)
}

/** A one-page sample, drawn here so the simulation needs no file. */
private fun demoBoletoPdf(): ByteArray {
    val document = android.graphics.pdf.PdfDocument()
    val page = document.startPage(android.graphics.pdf.PdfDocument.PageInfo.Builder(420, 260, 1).create())
    val paint = android.graphics.Paint().apply { color = android.graphics.Color.BLACK; textSize = 16f; isAntiAlias = true }
    listOf("Boleto de simulação", "Beneficiário: Fornecedor de gelo de simulação", "Vencimento: 30/12/2026", "Valor: R$ 1.250,00")
        .forEachIndexed { index, line -> page.canvas.drawText(line, 24f, 48f + index * 32f, paint) }
    document.finishPage(page)
    return java.io.ByteArrayOutputStream().also { document.writeTo(it); document.close() }.toByteArray()
}

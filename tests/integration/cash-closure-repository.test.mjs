import assert from "node:assert/strict";
import test from "node:test";

import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

const PROJECT_ID = "demo-coala-repository";
const DATABASE_ID = "coala-financeiro";

assertFirestoreEmulatorSafety({ projectId: PROJECT_ID, databaseId: DATABASE_ID });
assert.equal(process.env.FIREBASE_PROJECT_ID, PROJECT_ID);
assert.equal(process.env.GOOGLE_CLOUD_PROJECT, PROJECT_ID);

const {
  classifyCashSupply,
  finalizeCashClosure,
  finalizeCashClosureOperator,
  getCashClosure,
  listCashClosureAuditLogs,
  listCashClosures,
  saveCashClosureDraft,
  upsertClosureFromPdv,
} = await import("../../src/features/financial/cash-closures/repository.server.ts");
const {
  getCashDepositBatch,
  listCashDepositBatches,
  listCashCoinBalances,
  prepareCashDepositCoinHold,
  processCashDepositQueue,
  registerCashCoinExchange,
  reopenCashClosureWithDepositHandling,
} = await import("../../src/features/financial/cash-deposits/repository.server.ts");
const {
  cancelCashCountingSession,
  confirmCashCountingSessionDenominations,
  createCashCountingSession,
  finishCashCountingSession,
  getCashCountingSession,
  getOpenCashCountingSessionForScope,
  saveCashCountingSessionDraftPosition,
} = await import("../../src/features/financial/cash-counting-sessions/repository.server.ts");
const { cashClosureId, recalculateCountedLine } = await import("../../src/features/financial/cash-closures/persistence.ts");
const { financialDbAdmin } = await import("../../src/lib/firebase-financial-admin.ts");

const actor = { userId: "integration-user", userName: "Teste de integração" };
const authorizedContext = workspaceId => ({ workspace_id: workspaceId, decoded: { uid: actor.userId }, userDoc: {}, permissions: {}, isDefaultAdmin: true });
const collections = [
  "cashClosures",
  "cashClosureAuditLogs",
  "cashClosureMonthlySummaries",
  "cashClosureUnitSummaries",
  "cashDepositPeriodPolicies",
  "cashDepositAdjustments",
  "cashDepositBatches",
  "cashDepositQueues",
  "cashCoinBalances",
  "cashCoinEvents",
  "cashCountingSessions",
  "cashCountingSessionLocks",
  "cashCountingSessionAuditLogs",
];

function builtClosure({ workspaceId, kioskId, date }) {
  const [year, month, day] = date.split("-").map(Number);
  return {
    workspaceId,
    kioskId,
    kioskName: `Quiosque ${kioskId}`,
    pdvFilialId: `pdv-${kioskId}`,
    date,
    year,
    month,
    day,
    status: "draft",
    expectedTotalCents: 15_000,
    expectedByChannelCents: { cash: 10_000, pix: 5_000 },
    operatorCount: 1,
    lines: [
      {
        operatorId: "operator-1",
        operatorName: "Operadora 1",
        channel: "cash",
        channelLabel: "Dinheiro",
        expectedAmountCents: 10_000,
        reportedAmountCents: null,
        reportedDifferenceAmountCents: null,
        countedAmountCents: null,
        differenceAmountCents: null,
        status: "pending",
        rawPaymentNames: ["DINHEIRO"],
        metadata: { paymentRowCount: 1 },
        note: null,
      },
      {
        operatorId: "operator-1",
        operatorName: "Operadora 1",
        channel: "pix",
        channelLabel: "Pix",
        expectedAmountCents: 5_000,
        reportedAmountCents: 5_000,
        reportedDifferenceAmountCents: 0,
        countedAmountCents: 5_000,
        differenceAmountCents: 0,
        status: "matched",
        rawPaymentNames: ["PIX"],
        metadata: { paymentRowCount: 1 },
        note: null,
      },
    ],
    source: {
      provider: "pdvlegal",
      endpoint: "cupom/get",
      couponCount: 2,
      validCouponCount: 2,
      ignoredCancelledCouponCount: 0,
      estornadoCouponCount: 0,
      itemCount: 2,
      paymentRowCount: 2,
      rawPaymentNames: ["DINHEIRO", "PIX"],
      unknownPaymentNames: [],
      integrityWarnings: [],
    },
  };
}

async function clearTestDatabase() {
  for (const collectionName of collections) {
    await financialDbAdmin.recursiveDelete(financialDbAdmin.collection(collectionName));
  }
}

async function finalizeSingleOperatorInSession({
  workspaceId,
  kioskId,
  date,
  countedCents = 10_000,
}) {
  const session = await createCashCountingSession({
    workspaceId,
    units: [{ id: kioskId, name: `Quiosque ${kioskId}` }],
    actor,
  });
  const closureId = cashClosureId(kioskId, date);
  await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  const closure = await getCashClosure(closureId);
  const cashLine = closure?.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{
      id: cashLine.id,
      reportedCents: countedCents,
      countedCents,
      ...(countedCents < cashLine.expectedCents
        ? { reportedNote: "Falta informada no teste", note: "Falta confirmada no teste" }
        : {}),
    }],
    actor,
    {
      editReported: true,
      editCounted: true,
      requireCountingSessionForCountedChanges: true,
      countingSessionId: session.id,
    },
  );
  await finalizeCashClosureOperator(closureId, "operator-1", actor, { countingSessionId: session.id, authorizationContext: authorizedContext(workspaceId) });
  return { session, closureId };
}

test.before(clearTestDatabase);
test.after(clearTestDatabase);

test("repository persiste fechamento, linhas, totais, transições e auditoria atomicamente", async () => {
  const workspaceId = "workspace-integration-a";
  const kioskId = "kiosk-integration-a";
  const date = "2035-07-07";
  const closureId = cashClosureId(kioskId, date);

  const created = await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  assert.equal(created.created, true);

  const initial = await getCashClosure(closureId);
  assert.ok(initial);
  assert.equal(initial.lines.length, 2);
  assert.equal(initial.closure.expectedTotalCents, 15_000);
  assert.equal(initial.lines.reduce((sum, line) => sum + line.expectedCents, 0), 15_000);

  const cashLine = initial.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  const drafted = await saveCashClosureDraft(
    closureId,
    [{
      id: cashLine.id,
      reportedCents: 9_800,
      reportedNote: "Diferença informada pelo Caixa",
      countedCents: 9_900,
      note: "Diferença conferida pelo Financeiro",
    }],
    actor,
    { editReported: true, editCounted: true },
  );
  assert.equal(drafted.closure.reportedTotalCents, 14_800);
  assert.equal(drafted.closure.reportedDifferenceTotalCents, -200);
  assert.equal(drafted.closure.countedTotalCents, 14_900);

  const finalized = await finalizeCashClosure(closureId, actor);
  assert.equal(finalized.status, "approved");
  assert.equal(finalized.countedTotalCents, 14_900);
  assert.equal(finalized.differenceTotalCents, -100);
  assert.equal(finalized.cashDepositEligibleCents, 9_900);
  await processCashDepositQueue(workspaceId, kioskId, actor);
  await assert.rejects(
    () => finalizeCashClosure(closureId, actor),
    /approved não pode avançar para approved/,
  );
  await assert.rejects(
    () => saveCashClosureDraft(closureId, [{ id: cashLine.id, reportedCents: 10_000 }], actor),
    /Somente fechamentos ainda não finalizados/,
  );

  const afterFinalization = await getCashClosure(closureId);
  assert.ok(afterFinalization);
  const finalizedCashLine = afterFinalization.lines.find((line) => line.channel === "cash");
  assert.ok(finalizedCashLine);
  assert.equal(finalizedCashLine.reportedCents, 9_800);
  assert.equal(finalizedCashLine.countedCents, 9_900);
  assert.equal(finalizedCashLine.reportedNote, "Diferença informada pelo Caixa");
  assert.equal(finalizedCashLine.note, "Diferença conferida pelo Financeiro");
  assert.equal(finalizedCashLine.countedBy, actor.userId);
  assert.equal(afterFinalization.closure.cashDeposit.status, "allocated");
  assert.ok(afterFinalization.closure.cashDeposit.batchId);

  const reopened = await reopenCashClosureWithDepositHandling({
    authorizationContext: authorizedContext(workspaceId),
    workspaceId,
    closureId,
    reason: "Ajuste solicitado",
    actor,
  });
  assert.equal(reopened.closure.status, "reopened");

  const persisted = await getCashClosure(closureId);
  assert.ok(persisted);
  assert.equal(persisted.closure.status, "reopened");
  assert.equal(persisted.closure.expectedTotalCents, persisted.lines.reduce((sum, line) => sum + line.expectedCents, 0));
  assert.equal(persisted.closure.countedTotalCents, persisted.lines.reduce((sum, line) => sum + (line.countedCents ?? 0), 0));

  const audit = await listCashClosureAuditLogs(workspaceId, closureId);
  const actions = new Set(audit.map((entry) => entry.action));
  for (const action of [
    "created_from_pdv",
    "reported_amount_updated",
    "reported_note_updated",
    "counted_amount_updated",
    "note_updated",
    "approved",
    "deposit_allocated",
    "reopened",
  ]) {
    assert.equal(actions.has(action), true, `auditoria ausente: ${action}`);
  }

  await upsertClosureFromPdv(builtClosure({
    workspaceId: "workspace-integration-b",
    kioskId: "kiosk-integration-b",
    date,
  }), actor);
  const workspaceAClosures = await listCashClosures({ workspaceId, limit: 10 });
  assert.deepEqual(workspaceAClosures.map((closure) => closure.id), [closureId]);
});

test("classifica somente fundo de caixa fora do esperado do malote desde agosto de 2026", async () => {
  const workspaceId = "workspace-integration-cash-fund";
  const kioskId = "kiosk-integration-cash-fund";
  const date = "2026-08-02";
  const closureId = cashClosureId(kioskId, date);
  const built = builtClosure({ workspaceId, kioskId, date });
  const cashBuiltLine = built.lines.find((line) => line.channel === "cash");
  assert.ok(cashBuiltLine);
  cashBuiltLine.metadata = {
    ...cashBuiltLine.metadata,
    supplyCents: 4_000,
    cashMovements: [{
      id: "supply-fund-1",
      identitySource: "provider",
      kind: "supply",
      pdvDescription: "Supr. no.1491",
      amountCents: 4_000,
      occurredAt: `${date}T09:00:00`,
      date,
      operatorId: "operator-1",
      terminalId: "terminal-1",
      paymentMethodId: "0",
      paymentMethodName: null,
      isCash: false,
      cancelled: false,
    }],
  };

  await upsertClosureFromPdv(built, actor);
  const initial = await getCashClosure(closureId);
  const cashLine = initial?.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{
      id: cashLine.id,
      reportedCents: 10_000,
      countedCents: 6_000,
      note: "Diferença aguardando classificação do suprimento",
    }],
    actor,
    { editReported: true, editCounted: true },
  );
  await assert.rejects(
    () => finalizeCashClosureOperator(closureId, "operator-1", actor, { legacyImmediateAllocation: true }),
    /Classifique todos os suprimentos/,
  );

  const classified = await classifyCashSupply(
    closureId,
    {
      lineId: cashLine.id,
      movementId: "supply-fund-1",
      classification: "cash_fund",
      workspaceId,
    },
    actor,
  );
  const classifiedCash = classified.lines.find((line) => line.channel === "cash");
  assert.equal(classifiedCash?.expectedCents, 10_000);
  assert.equal(classifiedCash?.reportedDifferenceCents, 0);
  assert.equal(classifiedCash?.conferenceDifferenceCents, 0);
  assert.equal(classifiedCash?.differenceCents, 0);

  await upsertClosureFromPdv(built, actor);
  const resynced = await getCashClosure(closureId);
  assert.equal(resynced?.lines.find((line) => line.channel === "cash")?.metadata.supplyClassifications?.[0]?.kind, "cash_fund");
  const finalized = await finalizeCashClosureOperator(closureId, "operator-1", actor, { legacyImmediateAllocation: true });
  assert.equal(finalized.operator.countedCashCents, 6_000);
  assert.equal(finalized.operator.cashDeposit.eligibleCents, 6_000);

  const audit = await listCashClosureAuditLogs(workspaceId, closureId);
  assert.equal(audit.some((entry) => entry.action === "supply_classified"), true);
  await assert.rejects(
    () => classifyCashSupply(
      closureId,
      {
        lineId: cashLine.id,
        movementId: "supply-fund-1",
        classification: "supply",
        workspaceId,
      },
      actor,
    ),
    /finalizado|editados/,
  );
});

test("ressincronização preserva operador de agosto já finalizado sem pendência retroativa", async () => {
  const workspaceId = "workspace-integration-finalized-history";
  const kioskId = "kiosk-integration-finalized-history";
  const date = "2026-08-03";
  const closureId = cashClosureId(kioskId, date);
  const original = builtClosure({ workspaceId, kioskId, date });

  await upsertClosureFromPdv(original, actor);
  const initial = await getCashClosure(closureId);
  const cashLine = initial?.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, reportedCents: 10_000, countedCents: 10_000 }],
    actor,
    { editReported: true, editCounted: true },
  );
  const finalized = await finalizeCashClosureOperator(
    closureId,
    "operator-1",
    actor,
    { legacyImmediateAllocation: true },
  );
  assert.equal(finalized.operator.status, "approved");
  assert.equal(finalized.operator.cashDeposit.eligibleCents, 10_000);

  const resync = builtClosure({ workspaceId, kioskId, date });
  const resyncCashLine = resync.lines.find((line) => line.channel === "cash");
  assert.ok(resyncCashLine);
  resyncCashLine.metadata = {
    ...resyncCashLine.metadata,
    supplyCents: 4_000,
    cashMovements: [{
      id: "historical-supply-1",
      identitySource: "provider",
      kind: "supply",
      pdvDescription: "Supr. no.1492",
      amountCents: 4_000,
      occurredAt: `${date}T09:00:00`,
      date,
      operatorId: "operator-1",
      terminalId: "terminal-1",
      paymentMethodId: "0",
      paymentMethodName: null,
      isCash: false,
      cancelled: false,
    }],
  };
  await upsertClosureFromPdv(resync, actor);

  const preserved = await getCashClosure(closureId);
  const preservedOperator = preserved?.operators.find((operator) => operator.operatorId === "operator-1");
  const preservedCashLine = preserved?.lines.find((line) => line.channel === "cash");
  assert.equal(preservedOperator?.status, "approved");
  assert.equal(preservedOperator?.cashDeposit.eligibleCents, 10_000);
  assert.equal(preservedCashLine?.expectedCents, 10_000);
  assert.equal(preservedCashLine?.countedCents, 10_000);
  assert.equal(preservedCashLine?.differenceCents, 0);
  assert.deepEqual(preservedCashLine?.metadata.supplyClassifications, []);
  await assert.rejects(
    () => classifyCashSupply(
      closureId,
      {
        lineId: cashLine.id,
        movementId: "historical-supply-1",
        classification: "cash_fund",
        workspaceId,
      },
      actor,
    ),
    /finalizado|editados/,
  );
});

test("finaliza e aloca cada operador sem aguardar o restante do dia", async () => {
  const workspaceId = "workspace-integration-operators";
  const kioskId = "kiosk-integration-operators";
  const date = "2035-07-10";
  const closureId = cashClosureId(kioskId, date);
  const built = builtClosure({ workspaceId, kioskId, date });
  built.lines.push(
    {
      ...built.lines[0],
      operatorId: "operator-2",
      operatorName: "Operadora 2",
      expectedAmountCents: 7_000,
      calculatedExpectedAmountCents: 7_000,
    },
    {
      ...built.lines[1],
      operatorId: "operator-2",
      operatorName: "Operadora 2",
      expectedAmountCents: 3_000,
      calculatedExpectedAmountCents: 3_000,
      reportedAmountCents: 3_000,
      countedAmountCents: 3_000,
    },
  );
  built.expectedTotalCents = 25_000;
  built.expectedByChannelCents = { cash: 17_000, pix: 8_000 };
  built.operatorCount = 2;

  await upsertClosureFromPdv(built, actor);
  const initial = await getCashClosure(closureId);
  assert.ok(initial);
  assert.equal(initial.operators.length, 2);
  const firstCash = initial.lines.find((line) => line.operatorId === "operator-1" && line.channel === "cash");
  const secondCash = initial.lines.find((line) => line.operatorId === "operator-2" && line.channel === "cash");
  assert.ok(firstCash);
  assert.ok(secondCash);
  await saveCashClosureDraft(closureId, [
    { id: firstCash.id, reportedCents: 10_000, countedCents: 10_000 },
    { id: secondCash.id, reportedCents: 7_000, countedCents: 7_000 },
  ], actor, { editReported: true, editCounted: true });

  const firstFinalized = await finalizeCashClosureOperator(closureId, "operator-1", actor, { legacyImmediateAllocation: true });
  assert.equal(firstFinalized.closure.status, "pending_review");
  assert.equal(firstFinalized.closure.finalizedOperatorCount, 1);
  assert.equal(firstFinalized.closure.cashDepositEligibleCents, 10_000);
  await processCashDepositQueue(workspaceId, kioskId, actor);
  const partial = await getCashClosure(closureId);
  assert.ok(partial);
  assert.equal(partial.operators.find((operator) => operator.operatorId === "operator-1")?.cashDeposit.status, "allocated");
  assert.equal(partial.operators.find((operator) => operator.operatorId === "operator-2")?.status, "draft");
  assert.equal(partial.closure.cashDeposit.allocatedCents, 10_000);
  const reopenedOperator = await reopenCashClosureWithDepositHandling({
    authorizationContext: authorizedContext(workspaceId),
    workspaceId,
    closureId,
    operatorId: "operator-1",
    reason: "Recontagem da primeira operadora",
    actor,
  });
  assert.equal(reopenedOperator.closure.status, "reopened");
  const afterOperatorReopen = await getCashClosure(closureId);
  assert.equal(afterOperatorReopen?.operators.find((operator) => operator.operatorId === "operator-1")?.status, "reopened");
  await finalizeCashClosureOperator(closureId, "operator-1", actor, { legacyImmediateAllocation: true });
  await processCashDepositQueue(workspaceId, kioskId, actor);
  await assert.rejects(
    () => saveCashClosureDraft(
      closureId,
      [{ id: firstCash.id, countedCents: 9_999 }],
      actor,
      { editReported: false, editCounted: true },
    ),
    /já foi finalizado/,
  );

  await finalizeCashClosureOperator(closureId, "operator-2", actor, { legacyImmediateAllocation: true });
  await processCashDepositQueue(workspaceId, kioskId, actor);
  const completed = await getCashClosure(closureId);
  assert.ok(completed);
  assert.equal(completed.closure.status, "approved");
  assert.equal(completed.closure.finalizedOperatorCount, 2);
  assert.equal(completed.closure.cashDepositEligibleCents, 17_000);
  assert.equal(completed.closure.cashDeposit.allocatedCents, 17_000);
  const batchId = completed.operators.find((operator) => operator.operatorId === "operator-1")?.cashDeposit.batchId;
  assert.ok(batchId);
  const batch = await getCashDepositBatch(batchId);
  assert.ok(batch);
  assert.equal(batch.items.filter((item) => item.closureId === closureId).length, 2);
  assert.equal(batch.items.filter((item) => item.closureId === closureId).reduce((sum, item) => sum + item.amountCents, 0), 17_000);
});

test("finalização registra falta informando somente os valores do Caixa e do Financeiro", async () => {
  const workspaceId = "workspace-integration-finance-note-only";
  const kioskId = "kiosk-integration-finance-note-only";
  const date = "2035-07-08";
  const closureId = cashClosureId(kioskId, date);

  await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  const initial = await getCashClosure(closureId);
  assert.ok(initial);
  const cashLine = initial.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);

  await saveCashClosureDraft(
    closureId,
    [{
      id: cashLine.id,
      reportedCents: 9_800,
      countedCents: 9_900,
    }],
    actor,
    { editReported: true, editCounted: true },
  );

  await finalizeCashClosureOperator(
    closureId,
    "operator-1",
    actor,
    { legacyImmediateAllocation: true },
  );
  const finalized = await getCashClosure(closureId);
  assert.ok(finalized);
  const finalizedCashLine = finalized.lines.find((line) => line.channel === "cash");
  assert.ok(finalizedCashLine);
  assert.equal(finalizedCashLine.reportedNote, null);
  assert.equal(finalizedCashLine.note, null);
  assert.equal(finalizedCashLine.differenceCents, -100);
  assert.equal(finalized.closure.status, "approved");
});

test("preserva a contagem na DRE sem criar depósito quando o fechamento é somente DRE", async () => {
  const workspaceId = "workspace-integration-dre-only";
  const kioskId = "kiosk-integration-dre-only";
  const date = "2035-08-12";
  const closureId = cashClosureId(kioskId, date);

  await financialDbAdmin.collection("cashDepositPeriodPolicies").doc(`${workspaceId}_2035_08`).set({
    id: `${workspaceId}_2035_08`,
    workspaceId,
    year: 2035,
    month: 8,
    policy: "dre_only",
    reason: "Competência histórica usada somente na DRE",
    createdAt: new Date().toISOString(),
    createdBy: actor.userId,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.userId,
  });
  await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  const initial = await getCashClosure(closureId);
  assert.ok(initial);
  assert.equal(initial.closure.cashDepositPolicy, "dre_only");
  const cashLine = initial.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, reportedCents: 9_900, countedCents: 9_900, reportedNote: "Falta apurada", note: "Falta conferida" }],
    actor,
    { editReported: true, editCounted: true },
  );

  const finalized = await finalizeCashClosureOperator(closureId, "operator-1", actor, { legacyImmediateAllocation: true });
  assert.equal(finalized.closure.finalizedCountedCashCents, 9_900);
  assert.equal(finalized.closure.cashDepositEligibleCents, 0);
  assert.equal(finalized.operator.cashDeposit.status, "not_eligible");
  await processCashDepositQueue(workspaceId, kioskId, actor);
  assert.deepEqual(await listCashDepositBatches({ workspaceId, limit: 10 }), []);
});

test("sessão bloqueia a unidade, recebe operador sem depósito precoce e cria malote só com cédulas", async () => {
  const workspaceId = "workspace-integration-counting-session";
  const kioskId = "kiosk-integration-counting-session";
  const date = "2035-09-12";
  const closureId = cashClosureId(kioskId, date);
  const units = [{ id: kioskId, name: "Quiosque sessão" }];
  const session = await createCashCountingSession({ workspaceId, units, actor });

  await saveCashCountingSessionDraftPosition({
    workspaceId,
    sessionId: session.id,
    kioskId,
    date,
    actor,
  });
  const resumedDraft = await getCashCountingSession(session.id);
  assert.equal(resumedDraft?.session.lastDraftKioskId, kioskId);
  assert.equal(resumedDraft?.session.lastDraftDate, date);

  await assert.rejects(
    () => createCashCountingSession({ workspaceId, units, actor }),
    /Já existe uma sessão aberta/,
  );

  await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  const initial = await getCashClosure(closureId);
  const cashLine = initial?.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, reportedCents: 10_000 }],
    actor,
    {
      editReported: true,
      editCounted: true,
      requireCountingSessionForCountedChanges: true,
    },
  );
  await assert.rejects(
    () => saveCashClosureDraft(
      closureId,
      [{ id: cashLine.id, countedCents: 10_000 }],
      actor,
      {
        editReported: false,
        editCounted: true,
        requireCountingSessionForCountedChanges: true,
      },
    ),
    /exige uma sessão de contagem aberta/,
  );
  await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, countedCents: 10_000 }],
    actor,
    {
      editReported: false,
      editCounted: true,
      requireCountingSessionForCountedChanges: true,
      countingSessionId: session.id,
    },
  );
  await finalizeCashClosureOperator(closureId, "operator-1", actor, { countingSessionId: session.id, authorizationContext: authorizedContext(workspaceId) });
  assert.deepEqual(await listCashDepositBatches({ workspaceId, limit: 10 }), []);
  const firstAttachment = await getCashCountingSession(session.id);
  assert.equal(firstAttachment?.operators.length, 1);
  assert.equal(firstAttachment?.session.finalizedOperatorCount, 1);
  assert.equal(firstAttachment?.session.countedCashCents, 10_000);
  assert.equal(firstAttachment?.session.depositEligibleCents, 10_000);
  assert.deepEqual(firstAttachment?.session.periodKeys, ["2035-09"]);

  await reopenCashClosureWithDepositHandling({
    authorizationContext: authorizedContext(workspaceId),
    workspaceId,
    closureId,
    operatorId: "operator-1",
    reason: "Validar retirada atômica da sessão aberta",
    actor,
  });
  const detached = await getCashCountingSession(session.id);
  assert.equal(detached?.operators.length, 0);
  assert.equal(detached?.session.finalizedOperatorCount, 0);
  assert.equal(detached?.session.countedCashCents, 0);
  assert.equal(detached?.session.depositEligibleCents, 0);
  assert.deepEqual(detached?.session.scopeKeys, []);
  assert.deepEqual(detached?.session.periodKeys, []);
  assert.deepEqual(detached?.session.finalizedOperatorCountsByScope, {});
  assert.deepEqual(detached?.session.finalizedOperatorCountsByDate, {});
  await finalizeCashClosureOperator(closureId, "operator-1", actor, { countingSessionId: session.id, authorizationContext: authorizedContext(workspaceId) });

  const firstCounted = await finishCashCountingSession({ workspaceId, sessionId: session.id, actor });
  assert.equal(firstCounted.status, "counted");
  assert.equal((await financialDbAdmin.collection("cashCountingSessionLocks").doc(`${workspaceId}:unit:${kioskId}`).get()).exists, false);
  await reopenCashClosureWithDepositHandling({
    authorizationContext: authorizedContext(workspaceId),
    workspaceId,
    closureId,
    operatorId: "operator-1",
    reason: "Recontagem antes da composição física",
    actor,
  });
  assert.equal((await getCashCountingSession(session.id))?.session.status, "open");
  await finalizeCashClosureOperator(closureId, "operator-1", actor, { countingSessionId: session.id, authorizationContext: authorizedContext(workspaceId) });
  const counted = await finishCashCountingSession({ workspaceId, sessionId: session.id, actor });
  assert.equal(counted.status, "counted");
  assert.equal(counted.depositEligibleCents, 10_000);
  await assert.rejects(
    () => confirmCashCountingSessionDenominations({
      workspaceId,
      sessionId: session.id,
      entries: [{ valueCents: 5_000, quantity: 1 }],
      actor,
    }),
    /total físico informado não confere/,
  );
  const prepared = await confirmCashCountingSessionDenominations({
    workspaceId,
    sessionId: session.id,
    entries: [
      { valueCents: 5_000, quantity: 1 },
      { valueCents: 100, quantity: 50 },
    ],
    actor,
  });
  assert.equal(prepared.session.status, "deposit_ready");
  assert.equal(prepared.session.coinPendingExchangeCents, 0);
  assert.equal(prepared.session.coinReturnedToTillCents, 5_000);
  assert.equal(prepared.session.noteTotalCents, 5_000);
  assert.equal(prepared.batches.length, 1);
  assert.equal(prepared.batches[0].countingSessionId, session.id);
  assert.equal(prepared.batches[0].grossTotalCents, 10_000);
  assert.equal(prepared.batches[0].totalCents, 5_000);
  assert.equal(prepared.batches[0].coinHoldCents, 5_000);
  assert.equal(prepared.batches[0].denominations?.find((entry) => entry.valueCents === 5_000)?.quantity, 1);
  assert.equal(prepared.batches[0].denominations?.some((entry) => entry.kind === "coin"), false);
  assert.equal(prepared.batches[0].reservedCoinDenominations?.find((entry) => entry.valueCents === 100)?.quantity, 50);
  await assert.rejects(
    () => prepareCashDepositCoinHold({
      workspaceId,
      batchId: prepared.batches[0].id,
      coinCents: 100,
      actor,
    }),
    /já foram separadas durante a composição física/,
  );

  await reopenCashClosureWithDepositHandling({
    authorizationContext: authorizedContext(workspaceId),
    workspaceId,
    closureId,
    operatorId: "operator-1",
    reason: "Recontagem depois da composição e antes do boleto",
    actor,
  });
  const reopenedAfterComposition = await getCashCountingSession(session.id);
  assert.equal(reopenedAfterComposition?.session.status, "open");
  assert.equal(reopenedAfterComposition?.session.finalizedOperatorCount, 0);
  assert.equal(reopenedAfterComposition?.session.denominationsConfirmedAt, null);
  assert.equal(reopenedAfterComposition?.session.denominationTotalCents, 10_000);
  assert.equal(reopenedAfterComposition?.session.noteTotalCents, 5_000);
  assert.equal(reopenedAfterComposition?.session.coinReturnedToTillCents, 5_000);
  assert.deepEqual(reopenedAfterComposition?.session.denominations.filter(({ quantity }) => quantity > 0).map(({ valueCents, quantity }) => ({ valueCents, quantity })), [
    { valueCents: 5_000, quantity: 1 },
    { valueCents: 100, quantity: 50 },
  ]);
  assert.deepEqual(reopenedAfterComposition?.session.bags, []);
  assert.deepEqual(reopenedAfterComposition?.session.batchIds, []);
  assert.equal((await financialDbAdmin.collection("cashDepositBatches").doc(prepared.batches[0].id).get()).exists, false);

  await finalizeCashClosureOperator(closureId, "operator-1", actor, { countingSessionId: session.id, authorizationContext: authorizedContext(workspaceId) });
  const recomposed = await finishCashCountingSession({ workspaceId, sessionId: session.id, actor });
  assert.equal(recomposed.status, "deposit_ready");
  assert.equal(recomposed.denominationsConfirmedAt !== null, true);
  assert.deepEqual(recomposed.denominations.filter(({ quantity }) => quantity > 0).map(({ valueCents, quantity }) => ({ valueCents, quantity })), [
    { valueCents: 5_000, quantity: 1 },
    { valueCents: 100, quantity: 50 },
  ]);
  assert.equal(recomposed.batchIds.length, 1);
  assert.equal((await financialDbAdmin.collection("cashDepositBatches").doc(recomposed.batchIds[0]).get()).exists, true);

  const nextSession = await createCashCountingSession({ workspaceId, units, actor });
  assert.equal(nextSession.status, "open");
});

test("sessão de contagem não reabre depois que o boleto foi emitido", async () => {
  const workspaceId = "workspace-integration-issued-session-reopen";
  const kioskId = "kiosk-issued-session-reopen";
  const { session, closureId } = await finalizeSingleOperatorInSession({
    workspaceId,
    kioskId,
    date: "2035-10-03",
    countedCents: 10_000,
  });
  await finishCashCountingSession({ workspaceId, sessionId: session.id, actor });
  const prepared = await confirmCashCountingSessionDenominations({
    workspaceId,
    sessionId: session.id,
    entries: [{ valueCents: 10_000, quantity: 1 }],
    actor,
  });
  const batchRef = financialDbAdmin.collection("cashDepositBatches").doc(prepared.batches[0].id);
  await batchRef.set({
    status: "issued",
    issuedAt: new Date().toISOString(),
    issuedBy: actor.userId,
    interCobrancaId: "cobranca-session-issued",
    interCobrancaIds: ["cobranca-session-issued"],
  }, { merge: true });

  await assert.rejects(
    () => reopenCashClosureWithDepositHandling({
    authorizationContext: authorizedContext(workspaceId),
      workspaceId,
      closureId,
      operatorId: "operator-1",
      reason: "Tentativa depois da emissão do boleto",
      actor,
    }),
    /boleto emitido/,
  );
  assert.equal((await getCashCountingSession(session.id))?.session.status, "deposit_ready");
  assert.equal((await batchRef.get()).exists, true);
});

test("locks globais resolvem concorrência por unidade e permitem unidades diferentes", async () => {
  const workspaceId = "workspace-integration-lock-concurrency";
  const sameUnit = [{ id: "kiosk-concurrent", name: "Quiosque concorrente" }];
  const sameUnitResults = await Promise.allSettled([
    createCashCountingSession({ workspaceId, units: sameUnit, actor }),
    createCashCountingSession({ workspaceId, units: sameUnit, actor }),
  ]);
  assert.equal(sameUnitResults.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(sameUnitResults.filter((result) => result.status === "rejected").length, 1);
  const winner = sameUnitResults.find((result) => result.status === "fulfilled").value;
  await cancelCashCountingSession({
    workspaceId,
    sessionId: winner.id,
    reason: "Liberar unidade após teste concorrente",
    actor,
  });
  assert.equal((await financialDbAdmin.collection("cashCountingSessionLocks").doc(`${workspaceId}:unit:kiosk-concurrent`).get()).exists, false);

  const differentUnitResults = await Promise.allSettled([
    createCashCountingSession({ workspaceId, units: [{ id: "kiosk-parallel-a", name: "Paralela A" }], actor }),
    createCashCountingSession({ workspaceId, units: [{ id: "kiosk-parallel-b", name: "Paralela B" }], actor }),
  ]);
  assert.equal(differentUnitResults.every((result) => result.status === "fulfilled"), true);
});

test("sessão legada aberta bloqueia a mesma unidade independentemente da competência", async () => {
  const workspaceId = "workspace-integration-legacy-unit-lock";
  const kioskId = "kiosk-legacy-unit-lock";
  const legacySessionId = "legacy-open-session";
  await financialDbAdmin.collection("cashCountingSessions").doc(legacySessionId).set({
    id: legacySessionId,
    workspaceId,
    status: "open",
    scopes: [{ key: `${kioskId}:2035-01`, kioskId, kioskName: "Legada", year: 2035, month: 1 }],
    scopeKeys: [`${kioskId}:2035-01`],
    kioskIds: [kioskId],
    kioskNames: ["Legada"],
    periodKeys: ["2035-01"],
    openedBy: actor.userId,
    openedByName: actor.userName,
    openedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await financialDbAdmin.collection("cashCountingSessionLocks").doc(`${workspaceId}:${kioskId}:2035-01`).set({
    id: `${workspaceId}:${kioskId}:2035-01`,
    workspaceId,
    lockKind: "legacy_scope",
    scopeKey: `${kioskId}:2035-01`,
    sessionId: legacySessionId,
    kioskId,
    year: 2035,
    month: 1,
    lockedAt: new Date().toISOString(),
    lockedBy: actor.userId,
  });

  await assert.rejects(
    () => createCashCountingSession({ workspaceId, units: [{ id: kioskId, name: "Legada" }], actor }),
    /Já existe uma sessão aberta/,
  );
  await financialDbAdmin.collection("cashCountingSessions").doc("stale-closed-session").set({
    id: "stale-closed-session",
    workspaceId,
    status: "completed",
    kioskIds: [kioskId],
  });
  await financialDbAdmin.collection("cashCountingSessionLocks").doc(`${workspaceId}:unit:${kioskId}`).set({
    id: `${workspaceId}:unit:${kioskId}`,
    workspaceId,
    lockKind: "unit",
    scopeKey: null,
    sessionId: "stale-closed-session",
    kioskId,
    year: null,
    month: null,
    lockedAt: new Date().toISOString(),
    lockedBy: actor.userId,
  });
  assert.equal((await getOpenCashCountingSessionForScope({ workspaceId, kioskId, year: 2035, month: 1 }))?.id, legacySessionId);
});

test("rascunho não altera agregados da sessão e cancelamento libera o lock", async () => {
  const workspaceId = "workspace-integration-draft-aggregates";
  const kioskId = "kiosk-draft-aggregates";
  const date = "2035-10-03";
  const session = await createCashCountingSession({ workspaceId, units: [{ id: kioskId, name: "Rascunho" }], actor });
  const closureId = cashClosureId(kioskId, date);
  await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  const closure = await getCashClosure(closureId);
  const cashLine = closure?.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, reportedCents: 10_000, countedCents: 10_000 }],
    actor,
    { editReported: true, editCounted: true, requireCountingSessionForCountedChanges: true, countingSessionId: session.id },
  );
  const draftSession = await getCashCountingSession(session.id);
  assert.equal(draftSession?.session.finalizedOperatorCount, 0);
  assert.equal(draftSession?.session.countedCashCents, 0);
  assert.equal(draftSession?.session.depositEligibleCents, 0);
  await cancelCashCountingSession({ workspaceId, sessionId: session.id, reason: "Cancelar sessão ainda sem operadores finalizados", actor });
  assert.equal((await financialDbAdmin.collection("cashCountingSessionLocks").doc(`${workspaceId}:unit:${kioskId}`).get()).exists, false);
});

test("reabertura falha atomicamente quando outra sessão assumiu a unidade", async () => {
  const workspaceId = "workspace-integration-reopen-conflict";
  const kioskId = "kiosk-reopen-conflict";
  const { session, closureId } = await finalizeSingleOperatorInSession({
    workspaceId,
    kioskId,
    date: "2035-10-04",
  });
  await finishCashCountingSession({ workspaceId, sessionId: session.id, actor });
  const occupyingSession = await createCashCountingSession({
    workspaceId,
    units: [{ id: kioskId, name: "Sessão ocupante" }],
    actor,
  });
  await assert.rejects(
    () => reopenCashClosureWithDepositHandling({
    authorizationContext: authorizedContext(workspaceId),
      workspaceId,
      closureId,
      operatorId: "operator-1",
      reason: "Tentar reabrir após nova ocupação",
      actor,
    }),
    /Outra sessão já usa uma das unidades/,
  );
  assert.equal((await getCashCountingSession(session.id))?.session.status, "counted");
  assert.equal((await getCashCountingSession(session.id))?.session.finalizedOperatorCount, 1);
  await cancelCashCountingSession({
    workspaceId,
    sessionId: occupyingSession.id,
    reason: "Liberar unidade ocupante após teste",
    actor,
  });
});

test("sessão composta somente por moedas conclui sem criar malote bancário", async () => {
  const workspaceId = "workspace-integration-coins-only";
  const kioskId = "kiosk-coins-only";
  const { session } = await finalizeSingleOperatorInSession({
    workspaceId,
    kioskId,
    date: "2035-10-05",
    countedCents: 100,
  });
  await finishCashCountingSession({ workspaceId, sessionId: session.id, actor });
  const result = await confirmCashCountingSessionDenominations({
    workspaceId,
    sessionId: session.id,
    entries: [{ valueCents: 100, quantity: 1 }],
    actor,
  });
  assert.equal(result.session.status, "completed");
  assert.equal(result.session.noteTotalCents, 0);
  assert.equal(result.session.coinReturnedToTillCents, 100);
  assert.deepEqual(result.batches, []);
  assert.deepEqual(await listCashDepositBatches({ workspaceId, limit: 10 }), []);
});

test("encerra sessão com mais de 500 operadores usando agregados transacionais", async () => {
  const workspaceId = "workspace-integration-large-counting-session";
  const kioskId = "kiosk-integration-large-counting-session";
  const session = await createCashCountingSession({
    workspaceId,
    units: [{ id: kioskId, name: "Quiosque sessão extensa" }],
    actor,
  });
  const operatorCount = 501;
  const countedCashCents = operatorCount * 100;
  const sessionRef = financialDbAdmin.collection("cashCountingSessions").doc(session.id);
  for (let start = 0; start < operatorCount; start += 400) {
    const batch = financialDbAdmin.batch();
    for (let index = start; index < Math.min(start + 400, operatorCount); index += 1) {
      const id = `closure-${index}_operator-${index}`;
      batch.set(sessionRef.collection("operators").doc(id), {
        id,
        workspaceId,
        sessionId: session.id,
        closureId: `closure-${index}`,
        closureDate: "2035-11-01",
        year: 2035,
        month: 11,
        kioskId,
        kioskName: "Quiosque sessão extensa",
        operatorId: `operator-${index}`,
        operatorName: `Operador ${index}`,
        countedCashCents: 100,
        depositEligibleCents: 100,
        depositPolicy: "standard",
        finalizedAt: new Date(2_100_000_000_000 + index).toISOString(),
        finalizedBy: actor.userId,
      });
    }
    await batch.commit();
  }
  await sessionRef.set({
    finalizedOperatorCount: operatorCount,
    countedCashCents,
    depositEligibleCents: countedCashCents,
    dreOnlyCashCents: 0,
  }, { merge: true });

  const firstPage = await getCashCountingSession(session.id);
  assert.equal(firstPage?.operators.length, 100);
  assert.ok(firstPage?.nextOperatorCursor);
  const secondPage = await getCashCountingSession(session.id, {
    operatorCursor: firstPage?.nextOperatorCursor,
  });
  assert.equal(secondPage?.operators.length, 100);
  assert.notEqual(secondPage?.operators[0]?.id, firstPage?.operators[0]?.id);

  const counted = await finishCashCountingSession({ workspaceId, sessionId: session.id, actor });
  assert.equal(counted.status, "counted");
  assert.equal(counted.finalizedOperatorCount, operatorCount);
  assert.equal(counted.countedCashCents, countedCashCents);
  assert.equal(counted.depositEligibleCents, countedCashCents);
});

test("rejeita fechamento acima do limite de operadores sem truncar a leitura", async () => {
  const closureId = "closure-over-operator-limit";
  const closureRef = financialDbAdmin.collection("cashClosures").doc(closureId);
  const batch = financialDbAdmin.batch();
  batch.set(closureRef, { id: closureId });
  for (let index = 0; index < 51; index += 1) {
    const id = `operator-${String(index).padStart(2, "0")}`;
    batch.set(closureRef.collection("cashClosureOperators").doc(id), { id });
  }
  await batch.commit();

  await assert.rejects(
    () => getCashClosure(closureId),
    /limite operacional de operadores/,
  );
});

test("finaliza revisão legada usando a contagem do Financeiro já preenchida", async () => {
  const workspaceId = "workspace-integration-legacy";
  const kioskId = "kiosk-integration-legacy";
  const date = "2035-07-08";
  const closureId = cashClosureId(kioskId, date);

  await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  const initial = await getCashClosure(closureId);
  assert.ok(initial);
  const cashLine = initial.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, reportedCents: 9_800, reportedNote: "Contagem enviada pelo Caixa" }],
    actor,
  );
  const submitted = await getCashClosure(closureId);
  assert.ok(submitted);
  const submittedCashLine = submitted.lines.find((line) => line.channel === "cash");
  assert.ok(submittedCashLine);
  await financialDbAdmin.collection("cashClosures").doc(closureId).set({ status: "pending_review" }, { merge: true });
  const legacyFinanceLine = recalculateCountedLine(
    submittedCashLine,
    9_900,
    "Contagem feita pelo Financeiro",
    "finance-user",
    "2035-07-08T20:00:00.000Z",
  );
  await financialDbAdmin.collection("cashClosures").doc(closureId)
    .collection("lines").doc(cashLine.id).set(legacyFinanceLine);

  const finalized = await finalizeCashClosure(closureId, actor);
  await processCashDepositQueue(workspaceId, kioskId, actor);
  const persisted = await getCashClosure(closureId);
  assert.ok(persisted);
  const persistedCashLine = persisted.lines.find((line) => line.channel === "cash");
  assert.ok(persistedCashLine);
  assert.equal(finalized.status, "approved");
  assert.equal(finalized.cashDepositEligibleCents, 9_900);
  assert.equal(persistedCashLine.countedCents, 9_900);
  assert.equal(persistedCashLine.note, "Contagem feita pelo Financeiro");
  assert.equal(persisted.closure.cashDeposit.status, "allocated");
});

test("sobra não exige justificativa e moedas seguem para troca antes do boleto", async () => {
  const workspaceId = "workspace-integration-coins";
  const kioskId = "kiosk-integration-coins";
  const date = "2035-07-09";
  const closureId = cashClosureId(kioskId, date);

  await upsertClosureFromPdv(builtClosure({ workspaceId, kioskId, date }), actor);
  const initial = await getCashClosure(closureId);
  assert.ok(initial);
  const cashLine = initial.lines.find((line) => line.channel === "cash");
  assert.ok(cashLine);
  await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, reportedCents: 10_100 }],
    actor,
    { editReported: true, editCounted: false },
  );
  const financeDraft = await saveCashClosureDraft(
    closureId,
    [{ id: cashLine.id, countedCents: 10_050 }],
    actor,
    { editReported: false, editCounted: true },
  );
  const financeCashLine = financeDraft.lines.find((line) => line.channel === "cash");
  assert.equal(financeCashLine.reportedCents, 10_100);
  assert.equal(financeCashLine.countedCents, 10_050);
  assert.equal(financeCashLine.conferenceDifferenceCents, -50);

  const finalized = await finalizeCashClosure(closureId, actor);
  assert.equal(finalized.differenceTotalCents, 50);
  assert.equal(finalized.cashDepositEligibleCents, 10_050);
  await processCashDepositQueue(workspaceId, kioskId, actor);

  const allocated = await getCashClosure(closureId);
  assert.ok(allocated?.closure.cashDeposit.batchId);
  const prepared = await prepareCashDepositCoinHold({
    workspaceId,
    batchId: allocated.closure.cashDeposit.batchId,
    coinCents: 50,
    actor,
  });
  assert.equal(prepared.batch.grossTotalCents, 10_050);
  assert.equal(prepared.batch.coinHoldCents, 50);
  assert.equal(prepared.batch.totalCents, 10_000);
  assert.equal(prepared.balance.pendingExchangeCents, 50);

  const preparedDetail = await getCashDepositBatch(prepared.batch.id);
  assert.ok(preparedDetail);
  assert.equal(preparedDetail.items.reduce((sum, item) => sum + item.amountCents, 0), 10_000);
  assert.equal(preparedDetail.items.some((item) => item.source === "coin_hold" && item.amountCents === -50), true);

  const exchanged = await registerCashCoinExchange({
    workspaceId,
    kioskId,
    amountCents: 50,
    operationId: "d77b2927-91b8-4b9d-a4f5-8131393291fb",
    actor,
  });
  assert.equal(exchanged.idempotent, false);
  assert.equal(exchanged.balance.pendingExchangeCents, 0);
  assert.equal(exchanged.batch.totalCents, 50);
  const idempotent = await registerCashCoinExchange({
    workspaceId,
    kioskId,
    amountCents: 50,
    operationId: "d77b2927-91b8-4b9d-a4f5-8131393291fb",
    actor,
  });
  assert.equal(idempotent.idempotent, true);
  await assert.rejects(
    () => registerCashCoinExchange({
      workspaceId,
      kioskId,
      amountCents: 49,
      operationId: "d77b2927-91b8-4b9d-a4f5-8131393291fb",
      actor,
    }),
    /chave idempotente já foi usada/,
  );
  const balances = await listCashCoinBalances(workspaceId);
  assert.equal(balances.length, 1);
  assert.equal(balances[0].pendingExchangeCents, 0);
});

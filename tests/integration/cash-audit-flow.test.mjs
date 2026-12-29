import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: stockDb } = await import("../../src/lib/firebase-admin.ts");
const { authAdmin } = await import("../../src/lib/firebase-admin.ts");
const { WORKSPACE_ID } = await import("../../src/lib/workspace.ts");
const { addDays, belemDate, hashAudit } = await import("../../src/features/financial/cash-audit/contract.ts");
const { findCashAuditRecipient, matchesOccurrenceBinding } = await import("../../src/features/financial/cash-audit/occurrence.server.ts");
const { hashOccurrence } = await import("../../src/features/financial/cash-audit/occurrence.ts");
const { runCashAuditPage } = await import("../../src/features/financial/cash-audit/run.server.ts");
const { analyzeCashAuditEvidence } = await import("../../src/features/financial/cash-audit/evidence.server.ts");
const { cycleRef, monthRef } = await import("../../src/features/financial/cash-audit/budget.server.ts");
const { readCashAuditSaga, recoverCashAuditSaga } = await import("../../src/features/financial/cash-audit/recovery.server.ts");
const { upsertClosureFromPdv, saveCashClosureDraft } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { countKey } = await import("../../src/features/financial/cash-counting-sessions/deposit-source.server.ts");
const { listWithdrawalClassifications, assertWithdrawalsClassified, classifyAuditedWithdrawal, classifyCashWithdrawal } = await import("../../src/features/financial/cash-closures/withdrawal-classification.server.ts");

const prefix = `cash-audit-flow-${randomUUID().slice(0, 8)}`;
const today = belemDate(new Date());
const day = addDays(today, -15);
const actor = { userId: prefix, userName: "Operador sintético" };
const context = { decoded: { uid: prefix }, userDoc: { id: prefix, username: "Teste" }, workspace_id: WORKSPACE_ID,
  isDefaultAdmin: true, permissions: {} };
const configRef = db.collection("cashAuditConfigs").doc(WORKSPACE_ID);
const owned = new Map();
const own = ref => { owned.set(`${ref.firestore === stockDb ? "stock" : "finance"}:${ref.path}`, ref); return ref; };
let serial = 0;

async function signInDemoUser(role, units, users, isDefaultAdmin, permissions) {
  assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "", /^(127\.0\.0\.1|localhost):[0-9]+$/);
  const password = "demo-cash-audit-password";
  const uid = `${prefix}-${role}`, email = `${uid}@example.test`;
  users.push(uid);
  await authAdmin.createUser({ uid, email, password });
  await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await own(stockDb.collection("profiles").doc(uid)).set({ isDefaultAdmin, permissions });
  await own(stockDb.collection("users").doc(uid)).set({ username: "Teste", email, profileId: uid,
    isActive: true, sessionVersion: 0, unitAccessScope: "selected", unitAccessUnitIds: units,
    profileCompliance: { status: "complete", policyVersion: 1 } });
  const signed = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  assert.equal(signed.status, 200);
  return (await signed.json()).idToken;
}

function closurePayload(unit, amountCents = 1000, supplies = [], day = addDays(today, -15)) {
  const [year, month, dateDay] = day.split("-").map(Number);
  const withdrawal = { id: `${unit}-withdrawal`, identitySource: "provider", kind: "withdrawal", amountCents,
    date: day, occurredAt: `${day}T12:00:00-03:00`, operatorId: "operator", terminalId: "terminal",
    paymentMethodId: "cash", paymentMethodName: "DINHEIRO", pdvReason: "Compra", isCash: true, cancelled: false };
  const movements = [...(amountCents ? [withdrawal] : []), ...supplies];
  return { workspaceId: WORKSPACE_ID, kioskId: unit, kioskName: unit, pdvFilialId: unit, date: day,
    year, month, day: dateDay, status: "draft", expectedTotalCents: 10000 - amountCents,
    expectedByChannelCents: { cash: 10000 - amountCents }, operatorCount: 1, pdvSales: { version: 1, amountCents: 10000 },
    lines: [{ operatorId: "operator", operatorName: "Operador", channel: "cash", channelLabel: "Dinheiro",
      expectedAmountCents: 10000 - amountCents, pdvSales: { version: 1, amountCents: 10000 },
      reportedAmountCents: null, reportedDifferenceAmountCents: null, countedAmountCents: null, differenceAmountCents: null,
      status: "pending", rawPaymentNames: ["DINHEIRO"], metadata: { paymentRowCount: 1, grossCashCents: 10000,
        changeCents: 0, supplyCents: supplies.reduce((sum, row) => sum + row.amountCents, 0), withdrawalCents: amountCents,
        cashMovements: movements }, note: null }],
    source: { provider: "pdvlegal", endpoint: "cupom/get", couponCount: 1, validCouponCount: 1,
      ignoredCancelledCouponCount: 0, estornadoCouponCount: 0, itemCount: 1, paymentRowCount: 1,
      rawPaymentNames: ["DINHEIRO"], unknownPaymentNames: [], integrityWarnings: [], unassignedMovementCount: 0 } };
}
function analysis(total, stockPurchase = false, purchaseDate = day) {
  return { purchaseDocumentKind: "nfe_or_danfe", purchaseDocumentKindConfidence: "high",
    fiscalAuthorizationStatus: "authorized", fiscalAuthorizationEvidence: "protocolo sintético",
    supplierName: "Fornecedor sintético", supplierTaxId: "12345678000195", purchaseDate, amountCents: total,
    items: stockPurchase ? [{ description: "Caixa limão", quantity: 2, unit: "cx", unitPriceCents: total / 2,
      totalCents: total, productId: null, packages: null, aiTreatment: "needs_review", aiConfidence: "low", aiReason: null }] : [],
    confidence: "high", suggestedAccountId: null, payment: null, warnings: [] };
}
async function scenario({ kind = "direct_expense", amount = 1000, total = amount, supplies = [], count = true,
  maxModelCalls = 2, protocol, supplierTaxId = "12345678000195", countQuantity = 2, countUnit = "cx", multiplier = 1, captureOn, firstRunDate = today, general = false, recipientCnpj = "11222333000262" } = {}) {
  const businessDate = captureOn ?? day;
  const firstDay = addDays(firstRunDate, -15);
  const index = ++serial, unit = `${prefix}-${index}`, accountId = `${unit}-account`, centerId = `${unit}-center`;
  protocol ??= String(index).padStart(15, "0");
  const closureId = `${unit}_${businessDate}`;
  await own(stockDb.collection("kiosks").doc(unit)).set({ workspaceId: WORKSPACE_ID, name: unit, pdvFilialId: unit,
    ...(general && recipientCnpj ? { pdvLinkManagedByUnitId: `${unit}-fiscal` } : {}) });
  if (general && recipientCnpj) await own(stockDb.collection("dp_units").doc(`${unit}-fiscal`)).set({
    workspaceId: WORKSPACE_ID, externalSource: "kiosk", externalId: unit, pdvFilialId: unit, cnpj: recipientCnpj,
  });
  own(db.collection("cashClosures").doc(closureId));
  await upsertClosureFromPdv(closurePayload(unit, amount, supplies, businessDate), actor);
  const source = (await listWithdrawalClassifications(closureId, context)).sources[0];
  assert.ok(source?.identityVerified);
  const messageId = `${unit}-photo`, image = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
  const sha256 = createHash("sha256").update(image).digest("hex");
  const path = `financial/cash-withdrawal-evidence/${WORKSPACE_ID}/${source.sourceId}/${messageId}.jpg`;
  const visual = analysis(total, kind === "stock_purchase", businessDate);
  visual.supplierTaxId = supplierTaxId;
  const ocrText = `EMITENTE ${supplierTaxId}` + (kind === "stock_purchase" ? "\nDESTINATARIO 11222333000262" : "");
  own(db.collection("cashWithdrawalEvidence").doc(source.sourceId));
  if (!captureOn) {
    await db.collection("cashWithdrawalEvidence").doc(source.sourceId).set({ workspaceId: WORKSPACE_ID,
      unitId: unit, businessDate: day, source: { fingerprint: source.fingerprint }, submissionIds: [messageId], revision: 1 });
    await own(db.collection("cashWithdrawalDocuments").doc(messageId)).set({ workspaceId: WORKSPACE_ID,
      unitId: unit, businessDate: day, sourceId: source.sourceId, status: "stored", storagePath: path,
      sha256, size: image.length, contentType: "image/jpeg", cashEvidenceIdentity: `${unit}-identity`, submissionId: messageId });
    await own(db.collection("financialInboxMessages").doc(messageId)).set({ workspaceId: WORKSPACE_ID,
      unitId: unit, status: "pending_review", cashAuditStatus: "awaiting_audit", cashEvidenceIdentity: `${unit}-identity`,
      withdrawalEvidence: { sourceId: source.sourceId, fingerprint: source.fingerprint }, mobilePurchaseAnalysis: visual, ocrSnapshot: { text: ocrText } });
  }
  await own(db.collection("accounts").doc(accountId)).set({ name: kind === "stock_purchase" ? `Compras de insumos ${unit}` : `Conta teste ${unit}`, active: true, isGroup: false,
    ...(kind === "stock_purchase" ? { parentId: "estoque_compras_insumos_v2", is_dre_account: false }
      : { dre_position: "despesas_operacionais", is_dre_account: true }) });
  await own(db.collection("resultCenters").doc(centerId)).set({ name: "Centro exclusivo", active: true, unitIds: [unit] });
  const productId = `${unit}-product`, sessionId = `${unit}-session`, lotId = `${unit}-lot`;
  let movementId = `${unit}-missing-movement`;
  if (kind === "stock_purchase" && count) {
    const { buildStockCountItems } = await import("../../src/features/stock-count/session-builder.server.ts");
    const { completeStockCountSession } = await import("../../src/features/stock-count/lib/finalize.ts");
    await own(stockDb.collection("products").doc(productId)).set({ workspaceId: WORKSPACE_ID, baseName: "Caixa limão",
      baseProductId: `${unit}-base`, packageSize: 1, packageType: countUnit,
      ...(general ? { brand: "Marca Nova", aliases: ["Caixa limão Marca Nova"] } : {}), unit: "un", category: "Unidade",
      operationalDestination: "stock", defaultCountingUnit: "package", isArchived: false });
    await own(stockDb.collection("lots").doc(lotId)).set({ kioskId: unit, productId, lotNumber: "L1", expiryDate: "", quantity: 10 });
    const items = await buildStockCountItems(unit, stockDb);
    assert.equal(items.length, 1);
    await own(stockDb.collection("stockAuditSessions").doc(sessionId)).set({ workspaceId: WORKSPACE_ID, kioskId: unit,
      quantityContractVersion: 2, operationalDate: businessDate, status: "pending_review",
      auditedBy: { userId: prefix, username: "Teste" }, items });
    const result = await completeStockCountSession({ context, sessionId, database: stockDb, items: [
      { lotId, counted: { finalValueInCountUnit: 10 + countQuantity, exits: [],
        entries: [{ id: `${unit}-adjustment`, reason: "ENTRADA_CORRECAO", valueInCountUnit: countQuantity }] } },
    ] });
    movementId = result.session.items[0].adjustments[0].movementId;
    assert.ok(movementId);
    own(stockDb.collection("movementHistory").doc(movementId));
    assert.equal((await stockDb.collection("lots").doc(lotId).get()).get("quantity"), 10 + countQuantity);
  }
  const rule = { id: `${unit}-rule`, unitId: unit, kind, supplierTaxId: visual.supplierTaxId,
    ...(kind === "direct_expense" ? { sourceId: source.sourceId } : { recipientTaxId: "11222333000262" }),
    accountPlanId: accountId, resultCenterId: centerId, description: "Compra comprovada",
    items: kind === "stock_purchase" ? [{ receiptDescription: "Caixa limão", receiptUnit: "cx",
      productId, quantityUnit: countUnit, multiplier }] : [], approvalReference: "Aprovação sintética" };
  const approvedRules = general ? [] : [rule];
  const config = { enabled: true, unitIds: [unit], firstRunDate, intervalDays: 15, timeZone: "America/Belem",
    pageDays: 1, maxModelCalls, approvedRules, rulesVersion: hashAudit(approvedRules),
    ...(general ? { classificationPolicy: "documented_occurrence_v1" } : {}) };
  await configRef.set({ workspaceId: WORKSPACE_ID, revision: index, config });
  const counts = { download: 0, extract: 0, verify: 0 };
  const analyzer = (authority, id, targetDay, _adapters, invocation) => analyzeCashAuditEvidence(authority, id, targetDay, {
    downloadOriginal: async requested => { assert.equal(requested, path); counts.download++; return image; },
    extract: async () => { counts.extract++; return visual; },
    verify: async () => { counts.verify++; return { authorizationProtocol: protocol }; },
  }, invocation);
  const runId = hashAudit([WORKSPACE_ID, unit, firstDay, firstRunDate]);
  for (const name of ["cashAuditWindows", "cashAuditProgress", "cashAuditSagas", "cashAuditCountAllocations",
    "cashAuditFiscalClaims", "financialSourceSettlements", "expenses", "localPurchases"]) {
    const id = name === "cashAuditWindows" ? runId : name === "cashAuditProgress" ? hashAudit([WORKSPACE_ID, unit])
      : name === "cashAuditCountAllocations" ? movementId : name === "cashAuditFiscalClaims" ? hashAudit([WORKSPACE_ID, visual.supplierTaxId, visual.purchaseDocumentKind, protocol])
        : name === "expenses" || name === "localPurchases" ? `cash_withdrawal_${source.sourceId}_1` : source.sourceId;
    own(db.collection(name).doc(id));
  }
  return { unit, source, closureId, runId, messageId, movementId, sessionId, accountId, centerId, protocol, businessDate,
    config, rule, visual, counts, analyzer, run: () => runCashAuditPage(unit, analyzer) };
}

test.after(async () => {
  const pending = await db.collection("cashAuditPendingDays").where("workspaceId", "==", WORKSPACE_ID).limit(500).get();
  for (const row of pending.docs.filter(row => String(row.get("unitId")).startsWith(prefix))) await row.ref.delete();
  for (const ref of [...owned.values()].reverse()) await ref.firestore.recursiveDelete(ref);
  await configRef.delete();
  const logs = await db.collection("cashClosureAuditLogs").where("userId", "==", "system:cash-audit-service").limit(500).get();
  for (const row of logs.docs.filter(row => row.get("closureId")?.startsWith(prefix))) await row.ref.delete();
  const recoveryLogs = await db.collection("cashClosureAuditLogs").where("userId", "==", prefix).limit(50).get();
  for (const row of recoveryLogs.docs.filter(row => row.get("closureId")?.startsWith(prefix))) await row.ref.delete();
});

test("51 sources continue at source 51 after a 100-call invocation", async () => {
  const s = await scenario({ maxModelCalls: 100 });
  const payload = closurePayload(s.unit);
  const original = payload.lines[0].metadata.cashMovements[0];
  payload.lines[0].metadata.cashMovements = Array.from({ length: 51 }, (_, index) => ({ ...original,
    id: `${s.unit}-withdrawal-${index}`, amountCents: 100,
    occurredAt: `${day}T12:${String(index).padStart(2, "0")}:00-03:00` }));
  payload.lines[0].metadata.withdrawalCents = 5_100;
  payload.expectedTotalCents = 4_900;
  payload.expectedByChannelCents.cash = 4_900;
  payload.lines[0].expectedAmountCents = 4_900;
  await upsertClosureFromPdv(payload, actor);
  const sources = (await listWithdrawalClassifications(s.closureId, context)).sources;
  assert.equal(sources.length, 51);
  const image = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
  const sha256 = createHash("sha256").update(image).digest("hex");
  const visual = analysis(100);
  const batch = db.batch();
  for (const source of sources) {
    const messageId = `${s.unit}-${source.movementId}`;
    const path = `financial/cash-withdrawal-evidence/${WORKSPACE_ID}/${source.sourceId}/${messageId}.jpg`;
    batch.set(own(db.collection("cashWithdrawalEvidence").doc(source.sourceId)), { workspaceId: WORKSPACE_ID,
      unitId: s.unit, businessDate: day, source: { fingerprint: source.fingerprint }, submissionIds: [messageId], revision: 1 });
    batch.set(own(db.collection("cashWithdrawalDocuments").doc(messageId)), { workspaceId: WORKSPACE_ID,
      unitId: s.unit, businessDate: day, sourceId: source.sourceId, status: "stored", storagePath: path,
      sha256, size: image.length, contentType: "image/jpeg", cashEvidenceIdentity: `${s.unit}-identity`, submissionId: messageId });
    batch.set(own(db.collection("financialInboxMessages").doc(messageId)), { workspaceId: WORKSPACE_ID,
      unitId: s.unit, status: "pending_review", cashEvidenceIdentity: `${s.unit}-identity`,
      withdrawalEvidence: { sourceId: source.sourceId, fingerprint: source.fingerprint },
      mobilePurchaseAnalysis: visual, ocrSnapshot: { text: "EMITENTE 12345678000195" } });
  }
  await batch.commit();
  const calls = { extract: 0, verify: 0 };
  const attempts = new Map();
  const extracted = new Map();
  const verified = new Map();
  const count = (map, sourceId) => map.set(sourceId, (map.get(sourceId) ?? 0) + 1);
  let cacheReplay = false;
  const analyze = async (authority, sourceId, targetDay, _adapters, invocation) => {
    count(attempts, sourceId);
    const adapters = {
      downloadOriginal: async path => {
        assert.ok(path.startsWith(`financial/cash-withdrawal-evidence/${WORKSPACE_ID}/${sourceId}/`));
        return image;
      },
      extract: async () => { count(extracted, sourceId); calls.extract++; return visual; },
      verify: async () => { count(verified, sourceId); calls.verify++; return { authorizationProtocol: "123456789012345" }; },
    };
    const result = await analyzeCashAuditEvidence(authority, sourceId, targetDay, adapters, invocation);
    if (sourceId === sources[50].sourceId) {
      const before = { ...calls };
      const replay = await analyzeCashAuditEvidence(authority, sourceId, targetDay, adapters, invocation);
      assert.deepEqual(replay, result);
      assert.deepEqual(calls, before);
      cacheReplay = true;
    }
    return result;
  };
  const first = await runCashAuditPage(s.unit, analyze);
  assert.equal(first.reason, "INVOCATION_MODELS");
  const windowRef = db.collection("cashAuditWindows").doc(s.runId);
  const checkpoint = await windowRef.get();
  assert.equal(checkpoint.get("nextSourceIndex"), 50);
  assert.equal(checkpoint.get("sourceSetHash"), hashAudit(sources.map(source => [source.sourceId, source.fingerprint])));
  assert.equal(checkpoint.get("modelReservations"), 100);
  assert.deepEqual(calls, { extract: 50, verify: 50 });
  assert.equal(attempts.get(sources[50].sourceId), 1);
  assert.equal(extracted.has(sources[50].sourceId), false);
  assert.equal(verified.has(sources[50].sourceId), false);
  const firstMessages = await Promise.all(sources.slice(0, 50).map(source =>
    db.collection("financialInboxMessages").doc(`${s.unit}-${source.movementId}`).get()));
  assert.ok(firstMessages.every(message => message.get("cashAuditAnalysis")?.verificationMethod === "dual_multimodal"));
  const second = await runCashAuditPage(s.unit, analyze);
  assert.equal(second.status, "processing");
  assert.deepEqual(calls, { extract: 51, verify: 51 });
  assert.equal(attempts.size, 51);
  assert.equal(attempts.get(sources[50].sourceId), 2);
  assert.ok(sources.slice(0, 50).every(source => attempts.get(source.sourceId) === 1));
  assert.equal(extracted.size, 51);
  assert.equal(verified.size, 51);
  assert.ok(sources.every(source => extracted.get(source.sourceId) === 1 && verified.get(source.sourceId) === 1));
  assert.equal(cacheReplay, true);
  assert.equal((await windowRef.get()).get("modelReservations"), 102);
});

test("monthly model ceiling blocks retries and rescans without another external call", async () => {
  const s = await scenario();
  const budgetRef = monthRef(WORKSPACE_ID, today), before = await budgetRef.get();
  await budgetRef.set({ workspaceId: WORKSPACE_ID, month: today.slice(0, 7), modelReservations: 2000 }, { merge: true });
  try {
    const first = await s.run(), retry = await s.run();
    assert.equal(first.status, "budget_exhausted");
    assert.equal(first.reason, "MONTHLY_MODELS");
    assert.equal(retry.status, "budget_exhausted");
    assert.equal(retry.resumeAt, first.resumeAt);
    assert.equal(s.counts.extract, 0);
    assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${s.source.sourceId}_1`).get()).exists, false);
    assert.equal((await budgetRef.get()).get("modelReservations"), 2000);
  } finally {
    if (before.exists) await budgetRef.set(before.data()); else await budgetRef.delete();
  }
});

test("an absent first fortnight stays pending while the next fortnight discovers a withdrawal", async () => {
  const s = await scenario();
  const oldRunDate = addDays(today, -15);
  await configRef.update({ "config.firstRunDate": oldRunDate });
  const olderRun = hashAudit([WORKSPACE_ID, s.unit, addDays(oldRunDate, -15), oldRunDate]);
  own(db.collection("cashAuditWindows").doc(olderRun));
  for (let index = 0; index < 15; index++) {
    const page = await s.run();
    assert.equal(page.reason, "CLOSURE_MISSING");
  }
  const progress = await db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, s.unit])).get();
  assert.equal(progress.get("examinedWindows"), 1);
  const next = await s.run();
  assert.equal(next.day, day);
  assert.equal(s.counts.extract, 1);
  assert.equal((await db.collection("cashAuditPendingDays").doc(hashAudit([olderRun, addDays(oldRunDate, -15)])).get()).get("reason"), "CLOSURE_MISSING");
  assert.equal((await db.collection("cashAuditWindows").doc(olderRun).get()).get("status"), "needs_review");
});

test("photo original, two model reads, direct expense within tolerance and financial settlement", async () => {
  const s = await scenario({ total: 1005 });
  const result = await s.run();
  assert.equal(result.status, "processing"); // one day per page; the missing count remains pending
  assert.deepEqual(s.counts, { download: 1, extract: 1, verify: 1 });
  const expenseId = `cash_withdrawal_${s.source.sourceId}_1`;
  const expense = await db.collection("expenses").doc(expenseId).get();
  assert.equal(expense.get("status"), "paid");
  assert.equal(expense.get("totalValue"), 10);
  assert.equal(expense.get("cashAuditProof.documentAmountCents"), 1005);
  assert.equal(expense.get("sourceSettlement.sourceId"), s.source.sourceId);
  const message = await db.collection("financialInboxMessages").doc(s.messageId).get();
  assert.equal(message.get("linkedExpenseId"), expenseId);
  assert.equal(message.get("status"), "reconciled");
  assert.equal(message.get("resolution.financialState"), "reconciled");
  assert.equal((await db.collection("localPurchases").doc(expenseId).get()).exists, false);
  assert.equal((await db.collection("financialSourceSettlements").doc(s.source.sourceId).get()).get("expenseId"), expenseId);
  assert.equal((await db.collection("cashClosures").doc(s.closureId).collection("withdrawals").doc(s.source.sourceId).get()).get("active"), true);
  assert.equal((await db.collection("cashAuditWindows").doc(s.runId).collection("decisions").get()).docs[0].get("reason"), "DIRECT_EXPENSE_APPLIED");
  await db.runTransaction(async tx => {
    const closureRef = db.collection("cashClosures").doc(s.closureId);
    const header = await tx.get(closureRef), lines = await tx.get(closureRef.collection("lines"));
    await assertWithdrawalsClassified(tx, { id: header.id, ...header.data() }, lines.docs.map(row => ({ id: row.id, ...row.data() })), "operator");
  }, { readOnly: true });
});

test("a one-cent excess over the tolerance keeps the direct expense pending", async () => {
  const s = await scenario({ total: 1006 });
  await s.run();
  const expense = db.collection("expenses").doc(`cash_withdrawal_${s.source.sourceId}_1`);
  const message = await db.collection("financialInboxMessages").doc(s.messageId).get();
  const decisions = await db.collection("cashAuditWindows").doc(s.runId).collection("decisions").get();
  assert.equal((await expense.get()).exists, false);
  assert.equal(message.get("status"), "pending_review");
  assert.equal(decisions.docs[0].get("reason"), "CASH_AUDIT_AMOUNT_OR_SOURCE_MISMATCH");
});

test("complete human count lets the audit service finalize the operator; stale count remains open", async () => {
  async function seed(s, recordVersion = 1) {
    const cashLine = (await db.collection("cashClosures").doc(s.closureId).collection("lines").get()).docs.find(row => row.get("channel") === "cash");
    assert.ok(cashLine);
    await saveCashClosureDraft(s.closureId, [{ id: cashLine.id, reportedCents: 9000 }], actor,
      { editReported: true, editCounted: false });
    const key = countKey({ workspaceId: WORKSPACE_ID, kioskId: s.unit, refDate: day, operatorId: "operator" });
    const sessionId = `${s.unit}-count-session`, session = own(db.collection("cashCountingSessions").doc(sessionId));
    await session.set({ workspaceId: WORKSPACE_ID, kioskIds: [s.unit], openedBy: prefix, status: "counted" });
    await session.collection("operators").doc(key).set({ id: key, countKey: key, sessionId, source: "manual_deposit",
      version: recordVersion, workspaceId: WORKSPACE_ID, kioskId: s.unit, refDate: day, operatorId: "operator",
      operatorNamespace: "pdvlegal.usuariopdv", countedCashCents: 9000, countedBy: prefix,
      countedAt: new Date().toISOString(), depositEligibleCents: 9000, depositPolicy: "standard" });
    const claim = own(db.collection("cashCountingOperatorKeys").doc(key));
    await claim.set({ workspaceId: WORKSPACE_ID, kioskId: s.unit, refDate: day, operatorId: "operator",
      operatorNamespace: "pdvlegal.usuariopdv", source: "manual_deposit", sessionId, sessionOperatorId: key,
      version: 1, state: "active" });
    return { key, version: recordVersion,
      sourceHash: (await db.collection("cashClosures").doc(s.closureId).get()).get("sourceHash") };
  }
  const ready = await scenario();
  const proof = await seed(ready);
  await ready.run();
  const approved = (await db.collection("cashClosures").doc(ready.closureId).collection("cashClosureOperators").get()).docs[0];
  assert.equal(approved.get("status"), "approved");
  assert.equal(approved.get("approvedBy"), "system:cash-audit-service");
  assert.equal(approved.get("approvedByNamespace"), "system.executors");
  assert.equal(approved.get("approvedSourceHash"), proof.sourceHash);
  assert.deepEqual(approved.get("approvedDepositCountReference"), {
    key: proof.key, sessionId: `${ready.unit}-count-session`, recordId: proof.key, version: 1 });
  assert.equal((await db.collection("cashClosures").doc(ready.closureId).get()).get("finalizedOperatorCount"), 1);
  const stale = await scenario();
  await seed(stale, 2);
  await stale.run();
  const pending = (await db.collection("cashClosures").doc(stale.closureId).collection("cashClosureOperators").get()).docs[0];
  assert.notEqual(pending.get("status"), "approved");
  assert.equal((await db.collection("cashAuditWindows").doc(stale.runId).get()).get("reason"), "CLOSURE_GUARD_PENDING");
});

test("electronic closure preserves independent evidence while cash waits and on replay", async () => {
  const s = await scenario();
  const ref = db.collection("cashClosures").doc(s.closureId);
  const cash = (await ref.collection("lines").doc("operator_cash").get()).data();
  const evidence = db.collection("cashAuditElectronicClosures").where("unitId", "==", s.unit);
  const credit = { ...cash, id: "operator_credit_card", channel: "credit_card", expectedCents: 1000,
    countedCents: 900, countedBy: "finance-synthetic", pdvSales: { version: 1, amountCents: 1000 } };
  const debit = { ...cash, id: "operator_debit_card", channel: "debit_card", expectedCents: 1500,
    countedCents: 1500, countedBy: "system:pdv", pdvSales: { version: 1, amountCents: 1500 } };
  const pix = { ...cash, id: "operator_pix", channel: "pix", countedCents: null, countedBy: null,
    pdvSales: { version: 1, amountCents: null }, metadata: {} };
  await Promise.all([credit, debit, pix].map(line => ref.collection("lines").doc(line.id).set(line)));
  try {
    const first = await s.run();
    assert.equal(first.reason, "ELECTRONIC_SOURCE_MISSING");
    const records = (await evidence.get()).docs.map(row => row.data());
    assert.equal(records.length, 2);
    const manual = records.find(row => row.channel === "credit_card"), legacy = records.find(row => row.channel === "debit_card");
    assert.equal(manual.differenceCents, -100);
    assert.equal(manual.comparisonSource, "finance_manual");
    assert.equal(manual.reconciliation, "pending");
    assert.equal(legacy.proofState, "legacy_pdv");
    assert.equal(legacy.differenceCents, null);
    assert.equal((await ref.collection("cashClosureOperators").get()).docs[0].get("status"), "draft");
    assert.deepEqual((await ref.collection("lines").doc(credit.id).get()).data(), credit);
    assert.deepEqual((await ref.collection("lines").doc(debit.id).get()).data(), debit);
    await ref.collection("lines").doc("duplicate-pix").set({ ...pix, id: "duplicate-pix", pdvSales: { version: 1, amountCents: 2700 } });
    await ref.collection("lines").doc(pix.id).update({ pdvSales: { version: 1, amountCents: 2600 } });
    const pendingRef = db.collection("cashAuditPendingDays").doc(hashAudit([s.runId, day]));
    await pendingRef.update({ nextRetryAt: new Date(0).toISOString() });
    await db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, s.unit])).set({ examinedWindows: 1 }, { merge: true });
    const replay = await s.run();
    assert.equal(replay.day, day);
    assert.equal(replay.reason, "ELECTRONIC_SOURCE_MISSING");
    assert.deepEqual((await evidence.get()).docs.map(row => row.data()), records);
  } finally {
    await Promise.all((await evidence.get()).docs.map(row => row.ref.delete()));
  }
});

test("an explicit open PDV register prevents electronic closure until the scoped observation clears", async () => {
  const s = await scenario();
  const { cashSyncUnitRef } = await import("../../src/features/financial/cash-closures/daily-sync-attempts.server.ts");
  const sync = own(cashSyncUnitRef({ workspaceId: WORKSPACE_ID, kioskId: s.unit, date: day }));
  const ref = db.collection("cashClosures").doc(s.closureId);
  const cash = (await ref.collection("lines").doc("operator_cash").get()).data();
  await ref.collection("lines").doc("operator_pix").set({ ...cash, id: "operator_pix", channel: "pix",
    pdvSales: { version: 1, amountCents: 4000 } });
  const evidence = db.collection("cashAuditElectronicClosures").where("unitId", "==", s.unit);
  await sync.set({ workspaceId: WORKSPACE_ID, kioskId: s.unit, date: day, openRegisterOperatorIds: ["operator"] });
  try {
    const first = await s.run();
    assert.equal(first.reason, "PDV_REGISTER_OPEN");
    assert.equal((await evidence.get()).empty, true);
    await sync.update({ openRegisterOperatorIds: [] });
    await db.collection("cashAuditPendingDays").doc(hashAudit([s.runId, day])).update({ nextRetryAt: new Date(0).toISOString() });
    await db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, s.unit])).set({ examinedWindows: 1 }, { merge: true });
    const replay = await s.run();
    assert.equal(replay.day, day);
    const [record] = (await evidence.get()).docs;
    assert.equal(record.get("channel"), "pix");
    assert.equal(record.get("differenceCents"), null);
    assert.equal(record.get("reconciliation"), "pending");
  } finally {
    await Promise.all((await evidence.get()).docs.map(row => row.ref.delete()));
  }
});

test("cash audit skips frozen electronic source under review and resumes only after the observed version is applied", async () => {
  const s = await scenario();
  const { operatorPdvSourceHash } = await import("../../src/features/financial/cash-closures/operator-source-review.server.ts");
  const ref = db.collection("cashClosures").doc(s.closureId), rows = ref.collection("lines");
  const cash = (await rows.doc("operator_cash").get()).data();
  const pix = { ...cash, id: "operator_pix", operatorId: "operator", channel: "pix", pdvSales: { version: 1, amountCents: 4000 } };
  const other = { ...pix, id: "other_pix", operatorId: "other", pdvSales: { version: 1, amountCents: 5000 } };
  const updated = { ...pix, pdvSales: { version: 1, amountCents: 4500 } };
  await rows.doc(pix.id).set(pix);
  await rows.doc(other.id).set(other);
  await ref.collection("cashClosureOperators").doc("operator").update({ status: "approved" });
  const nextHash = operatorPdvSourceHash([cash, updated, other], "operator");
  await ref.update({ pdvChangedAfterApproval: true, pdvOperatorSourceReviews: [{ operatorId: "operator",
    observedHash: nextHash, appliedHash: operatorPdvSourceHash([cash, pix, other], "operator") }] });
  const evidence = db.collection("cashAuditElectronicClosures").where("unitId", "==", s.unit);
  const retry = async () => {
    await db.collection("cashAuditPendingDays").doc(hashAudit([s.runId, day])).update({ nextRetryAt: new Date(0).toISOString() });
    await db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, s.unit])).set({ examinedWindows: 1 }, { merge: true });
    return s.run();
  };
  try {
    const first = await s.run();
    assert.equal(first.reason, "PDV_SOURCE_REVIEW_REQUIRED");
    assert.deepEqual((await evidence.get()).docs.map(row => row.get("operatorId")), ["other"]);
    assert.equal((await retry()).reason, "PDV_SOURCE_REVIEW_REQUIRED");
    assert.equal((await evidence.get()).size, 1);
    await rows.doc(pix.id).set(updated);
    await ref.update({ pdvOperatorSourceReviews: [{ operatorId: "operator", observedHash: nextHash, appliedHash: nextHash }] });
    await retry();
    const records = (await evidence.get()).docs;
    assert.equal(records.length, 2);
    assert.equal(records.find(record => record.get("operatorId") === "operator").get("couponCents"), 4500);
  } finally {
    await Promise.all((await evidence.get()).docs.map(row => row.ref.delete()));
  }
});

test("stock purchase claims one positive completed count and never writes stock", async () => {
  const s = await scenario({ kind: "stock_purchase", countQuantity: 4, countUnit: "pct", multiplier: 2 });
  const beforeSession = (await stockDb.collection("stockAuditSessions").doc(s.sessionId).get()).data();
  const beforeMovement = (await stockDb.collection("movementHistory").doc(s.movementId).get()).data();
  const result = await s.run();
  assert.equal(result.status, "processing");
  const expenseId = `cash_withdrawal_${s.source.sourceId}_1`;
  const purchase = await db.collection("localPurchases").doc(expenseId).get();
  assert.equal(purchase.get("cashAuditSagaStatus"), "verified");
  assert.equal(purchase.get("stockEntryStatus"), "not_needed");
  const receipt = await db.collection("financialInboxMessages").doc(s.messageId).get();
  assert.equal(receipt.get("status"), "reconciled");
  assert.equal(receipt.get("linkedExpenseId"), expenseId);
  assert.deepEqual(purchase.get("stockLines"), []);
  assert.equal(purchase.get("countEntryReferences")[0].movementId, s.movementId);
  assert.equal(purchase.get("items")[0].countQuantity, 4);
  assert.equal(purchase.get("items")[0].quantityUnit, "pct");
  assert.equal((await db.collection("cashAuditCountAllocations").doc(s.movementId).get()).get("sourceId"), s.source.sourceId);
  assert.deepEqual((await stockDb.collection("stockAuditSessions").doc(s.sessionId).get()).data(), beforeSession);
  assert.deepEqual((await stockDb.collection("movementHistory").doc(s.movementId).get()).data(), beforeMovement);
  assert.equal((await stockDb.collection("lots").doc(`${s.unit}-lot`).get()).get("quantity"), 14);
  assert.equal((await db.collection("cashAuditSagas").doc(s.source.sourceId).get()).get("status"), "verified");
});

async function verifyPhase1Purchase(historical, brandMismatch = false, directExpense = false,
  { existingSettlement = false, mismatchExisting = false, recipientCnpj, expectedFailure, largeCatalog = false, serviceStockConflict } = {}) {
  const projectId = "demo-coala-repository", bucketName = `${projectId}.appspot.com`;
  assert.equal(process.env.FIREBASE_PROJECT_ID, projectId);
  assert.equal(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, projectId);
  assert.equal(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET, bucketName);
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? "", /^(127\.0\.0\.1|localhost):[0-9]+$/);
  if (process.env.STORAGE_EMULATOR_HOST) assert.match(process.env.STORAGE_EMULATOR_HOST, /^(?:http:\/\/)?(?:127\.0\.0\.1|localhost):[0-9]+$/);

  const { POST: upload } = await import("../../src/app/api/financial/inbox/mobile-upload/route.ts");
  const { GET: download } = await import("../../src/app/api/documents/archive/sources/[source]/file/route.ts");
  const { adminApp } = await import("../../src/lib/firebase-admin.ts");
  const { getStorage } = await import("firebase-admin/storage");
  const { MOBILE_ATTESTATION_HEADER, signMobileAttestation } = await import("../../src/lib/security/mobile-app-attestation.ts");
  const { mobileInboxDocumentId } = await import("../../src/features/financial/inbox/mobile-upload.ts");
  const s = await scenario({ kind: directExpense ? "direct_expense" : "stock_purchase",
    ...(historical ? { countQuantity: 2, countUnit: "cx", captureOn: "2026-12-05", firstRunDate: "2026-12-16", general: true,
      supplierTaxId: "11222333000181", recipientCnpj, maxModelCalls: brandMismatch || directExpense || expectedFailure ? 3 : 2 }
      : { countQuantity: 4, countUnit: "pct", multiplier: 2, captureOn: addDays(today, -13) }) });
  if (directExpense) s.visual.items = [{ ...analysis(1000, true, s.businessDate).items[0], description: serviceStockConflict ? "FRETE" : "Transporte urbano", unit: "un" }];
  else if (historical) s.visual.items[0].description = brandMismatch ? "Caixa limão Marca Divergente" : "Caixa limão Marca Nova";
  const submissionId = randomUUID(), messageId = mobileInboxDocumentId(WORKSPACE_ID, submissionId);
  const evidenceRef = db.collection("cashWithdrawalEvidence").doc(s.source.sourceId);
  const messageRef = own(db.collection("financialInboxMessages").doc(messageId));
  const archiveRef = own(db.collection("cashWithdrawalDocuments").doc(messageId));
  own(db.collection("mobileInboxUploadReservations").doc(messageId));
  const expenseId = `cash_withdrawal_${s.source.sourceId}_1`;
  const expenseRef = db.collection("expenses").doc(expenseId);
  const purchaseRef = db.collection("localPurchases").doc(expenseId);
  const classificationRef = db.collection("cashClosures").doc(s.closureId).collection("withdrawals").doc(s.source.sourceId);
  const stockState = async () => Object.fromEntries(await Promise.all(["products", "lots", "movementHistory", "stockAuditSessions"].map(async name => [
    name, (await stockDb.collection(name).get()).docs.map(row => [row.ref.path, row.updateTime.toDate().toISOString(), row.data()]),
  ])));
  const largeCatalogRefs = largeCatalog ? Array.from({ length: 501 }, (_, index) =>
    stockDb.collection("products").doc(`${s.unit}-extra-${index}`)) : [];
  for (let first = 0; first < largeCatalogRefs.length; first += 500) {
    const batch = stockDb.batch();
    for (const ref of largeCatalogRefs.slice(first, first + 500)) batch.set(ref, { workspaceId: WORKSPACE_ID,
      baseName: `Item sintético ${ref.id}`, baseProductId: `base-${ref.id}`, packageSize: 1,
      packageType: "un", operationalDestination: "stock", isArchived: false });
    await batch.commit();
  }
  if (serviceStockConflict) await own(stockDb.collection("products").doc(`${s.unit}-service-conflict`)).set({
    workspaceId: WORKSPACE_ID, ...serviceStockConflict, baseProductId: `${s.unit}-legacy-base`, packageSize: 1,
    packageType: "un", operationalDestination: "stock", isArchived: false,
  });
  const originalStock = await stockState();
  const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Zl1sAAAAASUVORK5CYII=", "base64");
  const digest = createHash("sha256").update(photo).digest("hex");
  const issuer = historical ? "11.222.333/0001-81" : "12.345.678/0001-95";
  const ocrText = `DANFE\r\nDESTINATÁRIO / REMETENTE\r\nCOMPRADOR TESTE\r\nCNPJ 11.222.333/0002-62\r\nIDENTIFICAÇÃO DO EMITENTE\r\nMERCADO EXEMPLO\r\nCNPJ ${issuer}\r\nDATA DE EMISSÃO ${s.businessDate}\r\n${s.visual.items[0].description} 2 ${directExpense ? "UN" : "CX"} 5,00 10,00\r\nTOTAL 10,00`;
  const demoEnv = { PDVLEGAL_COD_EMPRESA: "demo", PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo",
    PDVLEGAL_PASSWORD: "demo", MOBILE_APP_ATTESTATION_MODE: "enforce", MOBILE_APP_ATTESTATION_SECRET: "demo-only-attestation-secret-not-for-production" };
  for (const key of Object.keys(demoEnv)) assert.equal(key in process.env, false, `demo requires an unset ${key}`);
  const originalFetch = globalThis.fetch;
  const RealDate = Date;
  const clockStarted = RealDate.now();
  const users = [];
  let originals, pdvReads = 0, pdvAmount = 10;
  let civilTime = new RealDate("2026-12-20T12:00:00-03:00").getTime();
  try {
    Object.assign(process.env, demoEnv);
    const token = await signInDemoUser(historical ? "capture-late" : "capture", [s.unit], users, false,
      { app: { localPurchase: { register: true } }, financial: { view: true, inbox: { view: true }, cashClosures: { view: true } } });
    const { token: attestation } = signMobileAttestation(demoEnv.MOBILE_APP_ATTESTATION_SECRET, users[0]);
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (["127.0.0.1", "localhost"].includes(url.hostname)) return originalFetch(input, init);
      assert.equal(url.origin, "https://api.tabletcloud.com.br");
      if (url.pathname === "/token") return Response.json({ access_token: "demo-pdv-token" });
      assert.equal(init.headers.Authorization, "Bearer demo-pdv-token");
      if (url.pathname === "/formapagamentopdv/get") return Response.json([{ codigo: "cash", nome: "DINHEIRO" }]);
      if (url.pathname === "/usuariopdv/get") return Response.json([]);
      assert.match(url.pathname, /^\/sangriasuprimento\/getSangria\/\d{4}-\d{2}-\d{2}$/);
      if (!url.pathname.endsWith(`/${s.businessDate}`)) return Response.json([]);
      pdvReads++;
      return Response.json([{ codigo: s.source.movementId, codloja: s.unit, codusuario: "operator", terminal_id: "terminal",
        data: `${s.businessDate}T12:00:00-03:00`, codformapgto: "cash", valor: pdvAmount, descricao: "Compra" }]);
    };
    const claimRef = db.collection("financialSourceSettlements").doc(s.source.sourceId);
    if (existingSettlement) {
      // Create the old financial effect through the original domain before the unit adopted audit ownership.
      await configRef.update({ "config.enabled": false });
      await classifyCashWithdrawal(s.closureId, { action: "create", sourceId: s.source.sourceId, fingerprint: s.source.fingerprint,
        accountPlanId: s.accountId, resultCenterId: s.centerId,
        description: mismatchExisting ? "Descrição de outro serviço" : s.visual.items[0].description }, context);
      await configRef.update({ "config.enabled": true });
    }
    const settledRefs = [expenseRef, purchaseRef, claimRef, classificationRef];
    const effectsBefore = existingSettlement ? await Promise.all(settledRefs.map(ref => ref.get())) : null;
    const runRef = db.collection("cashAuditWindows").doc(s.runId);
    const pendingRef = db.collection("cashAuditPendingDays").doc(hashAudit([s.runId, s.businessDate]));
    let listHistorical, lateEvidenceState;
    if (historical) {
      // Shift the app's civil clock while leaving Date.now() and the emulator Auth clock real.
      const WallDate = Date;
      globalThis.Date = new Proxy(WallDate, { construct(target, args) {
        return Reflect.construct(target, args.length ? args : [civilTime + WallDate.now() - clockStarted]);
      } });
      for (let index = 0; index < 15; index++) assert.notEqual((await s.run()).status, "idle");
      assert.equal((await runRef.get()).get("status"), "needs_review");
      assert.equal((await pendingRef.get()).get("reason"), existingSettlement ? "EXISTING_FINANCIAL_PHOTO_UNPROVEN" : "DOCUMENT_OR_FISCAL_PROOF_MISSING");
      const { GET } = await import("../../src/app/api/purchasing/local-purchases/withdrawals/route.ts");
      listHistorical = (params = new URLSearchParams({ unitId: s.unit, date: s.businessDate })) =>
        GET(new NextRequest(`http://localhost/api/purchasing/local-purchases/withdrawals?${params}`, {
          headers: { Authorization: `Bearer ${token}`, [MOBILE_ATTESTATION_HEADER]: attestation },
        }), { params: Promise.resolve({}) });
      const listed = await listHistorical();
      assert.equal(listed.status, 200);
      const selection = await listed.json();
      assert.equal(selection.withdrawals[0].sourceId, s.source.sourceId);
      assert.equal(selection.withdrawals[0].date, "2026-12-05");
      assert.equal(pdvReads, 0);
      const forbidden = await listHistorical(new URLSearchParams({ unitId: "not-assigned", date: s.businessDate }));
      assert.equal(forbidden.status, 403);
      if (!brandMismatch && !directExpense && !expectedFailure) {
        const recent = await listHistorical(new URLSearchParams());
        assert.equal(recent.status, 200);
        assert.deepEqual((await recent.json()).history, [{ unitId: s.unit, unitName: s.unit, from: "2026-12-01", to: "2026-12-20" }]);
      }
      if (existingSettlement && !mismatchExisting) {
        const originalCivilTime = civilTime;
        civilTime = new RealDate("2026-12-12T12:00:00-03:00").getTime();
        // The shared instance has cached other test units; move beyond its ten-minute TTL for this new unit.
        const now = RealDate.now.bind(RealDate);
        const advance = test.mock.method(RealDate, "now", () => now() + 10 * 60_000 + 1_000);
        try {
          const captureAttestation = signMobileAttestation(demoEnv.MOBILE_APP_ATTESTATION_SECRET, users[0]).token;
          const { GET } = await import("../../src/app/api/purchasing/local-purchases/withdrawals/route.ts");
          const recent = await GET(new NextRequest("http://localhost/api/purchasing/local-purchases/withdrawals", {
            headers: { Authorization: `Bearer ${token}`, [MOBILE_ATTESTATION_HEADER]: captureAttestation },
          }), { params: Promise.resolve({}) });
          assert.equal(recent.status, 200);
          assert.ok((await recent.json()).withdrawals.some(row => row.sourceId === s.source.sourceId));
        } finally {
          advance.mock.restore();
          civilTime = originalCivilTime;
        }
      }
      const outside = await listHistorical(new URLSearchParams({ unitId: s.unit, date: "2026-11-30" }));
      assert.equal(outside.status, 400);
    }
    const send = (sourceId = s.source.sourceId, selectedSubmission = submissionId, options = {}) => {
      const body = new FormData();
      for (const [key, value] of Object.entries({ submissionId: selectedSubmission, fundingSource: "cash_withdrawal", unitId: s.unit,
        withdrawalSourceId: sourceId, withdrawalDate: s.businessDate, ocrText, ocrEngine: "mlkit-text-recognition-v2" })) body.set(key, value);
      if (options.plan) body.set("occurrencePlan", JSON.stringify(options.plan));
      body.set("receipt", new Blob([options.image ?? photo], { type: "image/png" }), "nota.png");
      const request = new NextRequest("http://localhost/api/financial/inbox/mobile-upload", { method: "POST", body,
        headers: { Authorization: `Bearer ${token}`, [MOBILE_ATTESTATION_HEADER]: attestation } });
      return upload(request, { params: Promise.resolve({}) });
    };
    if (historical && !brandMismatch && !directExpense) {
      assert.equal((await send("e".repeat(64), randomUUID())).status, 409);
      assert.equal((await send(s.source.sourceId, randomUUID(), { plan: { kind: "direct_expense" } })).status, 400);
      pdvAmount = 11;
      assert.equal((await send(s.source.sourceId, randomUUID())).status, 409);
      pdvAmount = 10;
    }
    if (effectsBefore) {
      for (const forgedFields of [
        { "source.unitId": "another-unit" }, { "source.fingerprint": "0".repeat(64) }, { expenseId: "only-partial-effect" },
        { "source.amountCents": 999 },
      ]) {
        await claimRef.update(forgedFields);
        assert.deepEqual((await (await listHistorical()).json()).withdrawals, []);
        assert.equal((await send()).status, 409);
        await claimRef.set(effectsBefore[2].data());
      }
    }
    const invariantEffects = existingSettlement ? await Promise.all(settledRefs.map(ref => ref.get())) : null;
    const response = await send();
    const payload = await response.json();
    assert.equal(response.status, 201, JSON.stringify(payload));
    const captured = payload.submission;
    assert.equal(captured.kind, "cash_withdrawal_evidence");
    assert.equal(captured.status, "awaiting_audit");
    assert.equal(captured.analysis, null);
    assert.equal(captured.analysisResult, null);
    assert.equal(captured.evidence.financialStatus, "awaiting_audit");
    assert.equal(captured.evidence.archiveDocumentId, messageId);
    assert.equal(captured.evidence.businessDate, s.businessDate);
    if (historical) {
      const queued = await pendingRef.get();
      lateEvidenceState = queued.data();
      assert.equal(queued.get("reason"), "LATE_EVIDENCE");
      assert.equal(queued.get("day"), "2026-12-05");
      assert.equal(queued.get("through"), "2026-12-16");
      assert.deepEqual((await (await listHistorical()).json()).withdrawals, []);
    }
    const [message, archive, evidence] = await Promise.all([messageRef.get(), archiveRef.get(), evidenceRef.get()]);
    assert.equal(message.get("ocrSnapshot.text"), ocrText);
    assert.equal(message.get("ocrSnapshot.status"), "complete");
    assert.equal(message.get("mobilePurchaseAnalysis.supplierTaxId"), s.rule.supplierTaxId);
    assert.equal(message.get("mobilePurchaseAnalysisResult.source"), "ocr");
    assert.equal(message.get("cashAuditAnalysis"), undefined);
    assert.equal(evidence.get("source.fingerprint"), s.source.fingerprint);
    assert.deepEqual(evidence.get("submissionIds"), [messageId]);
    assert.equal(archive.get("status"), "stored");
    assert.equal(archive.get("captureSnapshot.text"), ocrText);
    assert.equal(archive.get("sha256"), digest);
    assert.equal((await expenseRef.get()).exists, existingSettlement);
    assert.equal((await purchaseRef.get()).exists, false);

    const archivePath = archive.get("storagePath");
    assert.equal(archivePath, `financial/cash-withdrawal-evidence/${WORKSPACE_ID}/${s.source.sourceId}/${messageId}/${digest}.png`);
    originals = getStorage(adminApp).bucket(bucketName);
    const acervo = await download(new NextRequest(`http://localhost/api/documents/archive/sources/cashWithdrawalEvidence/file?id=${messageId}`,
      { headers: { Authorization: `Bearer ${token}` } }), { params: Promise.resolve({ source: "cashWithdrawalEvidence" }) });
    assert.equal(acervo.status, 200);
    assert.deepEqual(Buffer.from(await acervo.arrayBuffer()), photo);
    const extract = test.mock.fn(async ({ receipts }) => {
      assert.deepEqual(receipts[0].buffer, photo);
      return s.visual;
    });
    const verify = test.mock.fn(async ({ receiptSha256s }) => {
      assert.deepEqual(receiptSha256s, [digest]);
      return { authorizationProtocol: s.protocol };
    });
    const privateMarker = "SYNTHETIC-FISCAL-FREE-TEXT";
    const classifier = test.mock.fn(async ({ catalog }, beforeExternal) => {
      if (expectedFailure === "OCCURRENCE_MODEL_UNAVAILABLE") {
        await beforeExternal();
        throw new SyntaxError(`Invalid JSON near ${privateMarker}`);
      }
      if (directExpense) return { kind: "direct_expense", accountPlanId: s.accountId, resultCenterId: s.centerId, items: [] };
      if (brandMismatch) {
        assert.deepEqual(catalog.lines, []);
        return { kind: "stock_purchase", accountPlanId: s.accountId, resultCenterId: s.centerId,
          items: [{ receiptLine: 0, productId: s.rule.items[0].productId, countQuantity: 2, quantityUnit: "cx" }] };
      }
      assert.equal(catalog.lines.length, 1);
      const { line, productId, countQuantity, quantityUnit } = catalog.lines[0];
      return { kind: "stock_purchase", accountPlanId: s.accountId, resultCenterId: s.centerId,
        items: [{ receiptLine: line, productId, countQuantity, quantityUnit }] };
    });
    const rejectOldDirectPlan = async (scope, sourceId, fingerprint) => {
      if (historical && !brandMismatch && !directExpense && !expectedFailure && scope.occurrence) {
        const oldPlan = { kind: "direct_expense", accountPlanId: s.accountId, resultCenterId: s.centerId, items: [] };
        const oldBinding = { ...scope.occurrence, plan: oldPlan, planHash: hashOccurrence(oldPlan) };
        await messageRef.update({ cashAuditOccurrence: oldBinding });
        assert.equal(matchesOccurrenceBinding(scope.authority, scope.source, scope.evidence, oldBinding, await messageRef.get()), false);
        await assert.rejects(classifyAuditedWithdrawal({ ...scope, occurrence: oldBinding }, sourceId, fingerprint),
          { code: "CASH_AUDIT_OCCURRENCE_SERVICE_PROOF_REQUIRED" });
        assert.equal((await expenseRef.get()).exists, false);
        await messageRef.update({ cashAuditOccurrence: scope.occurrence });
      }
      return classifyAuditedWithdrawal(scope, sourceId, fingerprint);
    };
    const run = () => runCashAuditPage(s.unit, (authority, id, targetDay, _adapters, invocation) =>
      analyzeCashAuditEvidence(authority, id, targetDay, {
        downloadOriginal: async requested => {
          assert.equal(requested, archivePath);
          return (await originals.file(requested).download())[0];
        }, extract, verify,
      }, invocation), rejectOldDirectPlan, classifier);
    if (invariantEffects) {
      assert.equal((await run()).day, s.businessDate);
      const decisions = await runRef.collection("decisions").get();
      assert.ok(decisions.docs.some(row => row.get("evidenceId") === messageId
        && row.get("reason") === (mismatchExisting ? "EXISTING_FINANCIAL_PHOTO_UNPROVEN" : "FINANCIAL_ALREADY_APPLIED_PHOTO_VERIFIED")));
      const receipt = await messageRef.get();
      assert.equal(receipt.get("status"), mismatchExisting ? "pending_review" : "reconciled");
      assert.equal(receipt.get("linkedExpenseId"), mismatchExisting ? null : expenseRef.id);
      assert.equal(classifier.mock.callCount(), 0);
      assert.equal(extract.mock.callCount(), 1);
      const replay = await send();
      assert.equal(replay.status, 200);
      assert.equal((await replay.json()).submission.duplicate, true);
      assert.equal((await send(s.source.sourceId, randomUUID())).status, 409);
      await pendingRef.set({ ...lateEvidenceState, nextRetryAt: new Date(0).toISOString() });
      assert.equal((await run()).day, s.businessDate);
      assert.equal(extract.mock.callCount(), 1);
      for (const [index, ref] of settledRefs.entries()) {
        const after = await ref.get();
        assert.deepEqual(after.data(), invariantEffects[index].data());
        assert.equal(after.updateTime?.isEqual(invariantEffects[index].updateTime), after.exists ? true : undefined);
      }
      assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", s.source.sourceId).get()).size, 1);
      assert.deepEqual(await stockState(), originalStock);
      if (!mismatchExisting) {
        const original = (await archiveRef.get()).data();
        await classifyCashWithdrawal(s.closureId, { action: "unlink", sourceId: s.source.sourceId, reason: "Corrigir classificação" }, context);
        const reopened = await messageRef.get();
        assert.equal(reopened.get("status"), "pending_review");
        assert.equal(reopened.get("cashAuditStatus"), "verified_evidence");
        assert.equal(reopened.get("linkedExpenseId"), null);
        assert.equal((await expenseRef.get()).get("status"), "cancelled");
        assert.deepEqual((await archiveRef.get()).data(), original);
      }
      return;
    }
    if (expectedFailure) {
      const { defaultErrorSink } = await import("../../src/lib/observability/error-sink.ts");
      const events = [];
      const restore = test.mock.method(defaultErrorSink, "write", event => { events.push(event); });
      try {
        assert.equal((await run()).reason, expectedFailure);
      } finally { restore.mock.restore(); }
      if (expectedFailure === "OCCURRENCE_MODEL_UNAVAILABLE") {
        assert.equal(classifier.mock.callCount(), 1);
        assert.equal(events[0]?.errorCode, "CASH_AUDIT_OCCURRENCE_MODEL_FAILED");
        assert.equal(JSON.stringify(events).includes(privateMarker), false);
      } else assert.equal(classifier.mock.callCount(), 0);
      assert.equal((await expenseRef.get()).exists, false);
      assert.equal((await purchaseRef.get()).exists, false);
      assert.deepEqual(await stockState(), originalStock);
      return;
    }
    if (directExpense) {
      const collection = stockDb.collection.bind(stockDb);
      const productReads = [];
      const probe = test.mock.method(stockDb, "collection", name => {
        if (["products", "stockAuditSessions", "movementHistory"].includes(name)) productReads.push(name);
        return collection(name);
      });
      try {
        const result = await run();
        assert.equal(result.day, s.businessDate);
        assert.equal(result.reason, "OCCURRENCE_SERVICE_PROOF_REQUIRED");
        assert.equal((await pendingRef.get()).get("reason"), result.reason);
        const decisions = await runRef.collection("decisions").get();
        assert.ok(decisions.docs.some(row => row.get("sourceId") === s.source.sourceId
          && row.get("reason") === result.reason && row.get("state") === "needs_review" && row.get("expenseId") === null));
      } finally { probe.mock.restore(); }
      assert.deepEqual(productReads, []);
      assert.equal(classifier.mock.callCount(), 0);
      assert.equal((await runRef.get()).get("modelReservations"), 2);
      assert.equal((await expenseRef.get()).exists, false);
      assert.equal((await purchaseRef.get()).exists, false);
      assert.deepEqual(await stockState(), originalStock);
      return;
    }
    if (brandMismatch) {
      assert.equal((await run()).reason, "OCCURRENCE_TREATMENT_NOT_PROVEN");
      assert.equal(classifier.mock.callCount(), 1);
      assert.equal((await runRef.get()).get("modelReservations"), 3);
      assert.equal((await expenseRef.get()).exists, false);
      assert.equal((await purchaseRef.get()).exists, false);
      assert.deepEqual(await stockState(), originalStock);
      await pendingRef.update({ nextRetryAt: new Date(0).toISOString() });
      assert.equal((await run()).reason, "OCCURRENCE_TREATMENT_NOT_PROVEN");
      assert.equal(classifier.mock.callCount(), 1, "a reviewed negative plan is cached for unchanged evidence and catalog");
      assert.equal((await expenseRef.get()).exists, false);
      return;
    }
    if (historical) {
      const paused = await run();
      assert.equal(paused.day, "2026-12-05");
      assert.equal(paused.reason, "INVOCATION_MODELS");
      assert.equal((await runRef.get()).get("modelReservations"), 2);
      assert.equal(classifier.mock.callCount(), 0);
      assert.equal((await run()).day, "2026-12-05");
      assert.equal((await runRef.get()).get("modelReservations"), 3);
      assert.equal(classifier.mock.callCount(), 1);
    } else {
      for (let index = 0; index < 15; index++) await run();
      assert.equal(classifier.mock.callCount(), 0);
    }
    const decisions = db.collection("cashAuditWindows").doc(s.runId).collection("decisions");
    const firstDecision = (await decisions.get()).docs.find(row => row.get("reason") === "PURCHASE_APPLIED");
    assert.ok(firstDecision);
    assert.equal(firstDecision.get("decisionOrigin"), historical ? "documented_occurrence" : "approved_rule");
    const purchase = await purchaseRef.get();
    const expense = await expenseRef.get();
    const classification = await classificationRef.get();
    assert.equal(purchase.get("cashAuditSagaStatus"), "verified");
    assert.equal(purchase.get("stockEntryStatus"), "not_needed");
    assert.deepEqual(purchase.get("stockLines"), []);
    assert.equal(purchase.get("countEntryReferences")[0].movementId, s.movementId);
    const item = purchase.get("items")[0];
    assert.equal(item.productId, s.rule.items[0].productId);
    assert.equal(item.countQuantity, historical ? 2 : 4);
    assert.equal(item.quantityUnit, historical ? "cx" : "pct");
    assert.equal(purchase.get("purchaseDate"), s.businessDate);
    assert.equal(purchase.get("countEntryReferences")[0].operationalDate, s.businessDate);
    if (historical) {
      assert.equal(expense.get("cashAuditProof.ruleId"), null);
      assert.ok(expense.get("cashAuditProof.planHash"));
      const { GET: detail } = await import("../../src/app/api/financial/cash-audit/windows/[runId]/route.ts");
      const displayed = await detail(new NextRequest(`http://localhost/api/financial/cash-audit/windows/${s.runId}?unitId=${s.unit}`, {
        headers: { Authorization: `Bearer ${token}` },
      }), { params: Promise.resolve({ runId: s.runId }) });
      assert.equal(displayed.status, 200);
      const decision = (await displayed.json()).decisions.find(row => row.reason === "PURCHASE_APPLIED");
      assert.equal(decision?.classification.kind, "stock_purchase");
      assert.equal(decision.classification.ruleId, null);
      assert.equal(decision.decisionOrigin, "documented_occurrence");
    }
    assert.equal(purchase.get("accountPlanId"), s.accountId);
    assert.equal(purchase.get("resultCenterId"), s.centerId);
    assert.equal(expense.get("status"), "paid");
    assert.equal(expense.get("totalValue"), 10);
    assert.equal(classification.get("active"), true);
    assert.equal(classification.get("source.fingerprint"), s.source.fingerprint);
    assert.equal(classification.get("expenseId"), expenseId);
    assert.equal((await db.collection("financialSourceSettlements").doc(s.source.sourceId).get()).get("expenseId"), expenseId);
    const applied = await messageRef.get();
    assert.equal(applied.get("cashAuditStatus"), "financial_applied");
    assert.equal(applied.get("ocrSnapshot.text"), ocrText);
    assert.equal(applied.get("cashAuditAnalysis.sha256"), digest);

    const replay = await send();
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).submission.duplicate, true);
    assert.deepEqual((await evidenceRef.get()).get("submissionIds"), [messageId]);
    assert.equal((await evidenceRef.get()).get("revision"), evidence.get("revision"));
    assert.equal(pdvReads, historical ? 2 : 1);
    assert.equal((await send(s.source.sourceId, submissionId,
      { image: Buffer.concat([photo, Buffer.from([0])]) })).status, 409);
    if (historical) civilTime = new RealDate("2026-12-31T12:00:00-03:00").getTime();
    await pendingRef.update({ nextRetryAt: new Date(0).toISOString(), ...(historical ? { reason: "LATE_EVIDENCE" } : {}) });
    const replayPage = await run();
    assert.equal(replayPage.day, s.businessDate);
    if (historical) assert.equal(classifier.mock.callCount(), 1);
    assert.ok((await decisions.get()).docs.some(row => row.get("reason") === "FINANCIAL_ALREADY_APPLIED"));
    assert.equal(extract.mock.callCount(), 1);
    assert.equal(verify.mock.callCount(), 1);
    assert.equal((await expenseRef.get()).updateTime.isEqual(expense.updateTime), true);
    assert.equal((await purchaseRef.get()).updateTime.isEqual(purchase.updateTime), true);
    assert.equal((await classificationRef.get()).updateTime.isEqual(classification.updateTime), true);
    assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", s.source.sourceId).get()).size, 1);
    assert.equal((await db.collection("cashAuditFiscalClaims").where("sourceId", "==", s.source.sourceId).get()).size, 1);
    assert.deepEqual(await stockState(), originalStock);
    if (historical) {
      // A due new window cannot leapfrog a queued late photo. The next call discovers it.
      const newWindow = await run();
      assert.equal(newWindow.day, "2026-12-16");
      own(db.collection("cashAuditWindows").doc(newWindow.runId));

      const anotherDay = "2026-12-06", pagedClosureId = `${s.unit}_${anotherDay}`;
      const payload = closurePayload(s.unit, 3100, [], anotherDay);
      const original = payload.lines[0].metadata.cashMovements[0];
      payload.lines[0].metadata.cashMovements = Array.from({ length: 31 }, (_, index) => ({ ...original,
        id: `history-${index}`, amountCents: 100, occurredAt: `${anotherDay}T12:${String(index).padStart(2, "0")}:00-03:00` }));
      own(db.collection("cashClosures").doc(pagedClosureId));
      await upsertClosureFromPdv(payload, actor);
      const paged = (await listWithdrawalClassifications(pagedClosureId, context)).sources
        .sort((left, right) => left.sourceId.localeCompare(right.sourceId));
      assert.equal(paged.length, 31);
      const batch = db.batch();
      for (const row of paged.slice(0, 30)) batch.set(own(db.collection("cashWithdrawalEvidence").doc(row.sourceId)), {
        workspaceId: WORKSPACE_ID, unitId: s.unit, businessDate: anotherDay, submissionIds: [`fixture-${row.sourceId}`],
      });
      await batch.commit();
      const params = new URLSearchParams({ unitId: s.unit, date: anotherDay });
      const emptyPage = await (await listHistorical(params)).json();
      assert.deepEqual(emptyPage.withdrawals, []);
      assert.ok(emptyPage.nextCursor);
      params.set("cursor", emptyPage.nextCursor);
      const lastPage = await (await listHistorical(params)).json();
      assert.deepEqual(lastPage.withdrawals.map(row => row.sourceId), [paged.at(-1).sourceId]);
      assert.equal(lastPage.nextCursor, null);
    }
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.Date = RealDate;
    for (const key of Object.keys(demoEnv)) delete process.env[key];
    const stored = await archiveRef.get();
    if (stored.exists) await getStorage(adminApp).bucket(bucketName).file(stored.get("storagePath")).delete({ ignoreNotFound: true });
    for (const uid of users) await authAdmin.deleteUser(uid);
    for (let first = 0; first < largeCatalogRefs.length; first += 500) {
      const batch = stockDb.batch();
      for (const ref of largeCatalogRefs.slice(first, first + 500)) batch.delete(ref);
      await batch.commit();
    }
  }
}

test("phase 1 upload with two CNPJs reaches verified approved stock purchase without additional stock writes", () => verifyPhase1Purchase(false));
test("December 5 photo on December 20 uses historical selection and a new supplier plan on the original stock count", () => verifyPhase1Purchase(true));
test("a three-call occurrence cannot substitute a different brand even when the model returns a real product ID", () => verifyPhase1Purchase(true, true));
test("service review avoids product and count reads with over 500 products", () => verifyPhase1Purchase(true, false, true, { largeCatalog: true }));
test("a mixed-case stock name vetoes a service label", () => verifyPhase1Purchase(true, false, true,
  { serviceStockConflict: { baseName: "FrEtE" } }));
test("a mixed-case stock alias vetoes a service label", () => verifyPhase1Purchase(true, false, true,
  { serviceStockConflict: { baseName: "Item cadastrado", aliases: ["FrEtE"] } }));
test("historical attachment to prior financial effect is documentary only", () => verifyPhase1Purchase(true, false, true, { existingSettlement: true }));
test("a mismatching late attachment remains pending without modifying the prior effect", () => verifyPhase1Purchase(true, false, true,
  { existingSettlement: true, mismatchExisting: true }));
test("a declared recipient without an authoritative unit identity blocks service expense", () => verifyPhase1Purchase(true, false, true,
  { recipientCnpj: null, expectedFailure: "OCCURRENCE_RECIPIENT_UNPROVEN" }));
test("a conflicting unit recipient blocks stock purchase", () => verifyPhase1Purchase(true, false, false,
  { recipientCnpj: "12345678000195", expectedFailure: "OCCURRENCE_RECIPIENT_UNPROVEN" }));
test("malformed fiscal model output does not appear in reported events", () => verifyPhase1Purchase(true, false, false,
  { expectedFailure: "OCCURRENCE_MODEL_UNAVAILABLE" }));

test("fiscal unit identity accepts null or absent filiais but rejects divergent registered values", async () => {
  const unitId = `${prefix}-optional-filial`, fiscalId = `${unitId}-fiscal`;
  const kiosk = own(stockDb.collection("kiosks").doc(unitId));
  const fiscal = own(stockDb.collection("dp_units").doc(fiscalId));
  const scope = { workspaceId: WORKSPACE_ID, unitId };
  const kioskFields = { workspaceId: WORKSPACE_ID, pdvLinkManagedByUnitId: fiscalId };
  const fiscalFields = { workspaceId: WORKSPACE_ID, externalId: unitId, externalSource: "kiosk", cnpj: "11222333000262" };
  for (const [kioskFilial, fiscalFilial, expected] of [
    [{ pdvFilialId: null }, {}, "11222333000262"], [{}, {}, "11222333000262"],
    [{ pdvFilialId: "filial-a" }, { pdvFilialId: "filial-b" }, null],
  ]) {
    await Promise.all([kiosk.set({ ...kioskFields, ...kioskFilial }), fiscal.set({ ...fiscalFields, ...fiscalFilial })]);
    assert.equal(await findCashAuditRecipient(scope, []), expected);
  }
});

test("stale config stops all financial effects", async () => {
  const s = await scenario();
  const original = s.analyzer;
  await assert.rejects(runCashAuditPage(s.unit, async (...args) => {
    const evidence = await original(...args);
    await configRef.update({ revision: 999 });
    return evidence;
  }), error => error.code === "CASH_AUDIT_AUTHORITY_STALE");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${s.source.sourceId}_1`).get()).exists, false);
  assert.equal((await db.collection("financialSourceSettlements").doc(s.source.sourceId).get()).exists, false);
});

test("two simultaneous leases, replay after commit and same fiscal protocol have one effect", async () => {
  const first = await scenario();
  const [a, b] = await Promise.all([first.run(), first.run()]);
  assert.deepEqual([a.status, b.status].sort(), ["idle", "processing"]);
  assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", first.source.sourceId).limit(3).get()).size, 1);
  const replay = await first.run();
  assert.equal(replay.status, "processing"); // next day has no closure; previous day remains applied
  assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", first.source.sourceId).limit(3).get()).size, 1);
  const second = await scenario({ protocol: first.protocol });
  const duplicate = await second.run();
  assert.equal(duplicate.status, "processing");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${second.source.sourceId}_1`).get()).exists, false);
  const decision = (await db.collection("cashAuditWindows").doc(second.runId).collection("decisions").get()).docs[0];
  assert.equal(decision.get("reason"), "CASH_AUDIT_DOCUMENT_DUPLICATE");
});

test("same protocol from distinct proven issuers has distinct fiscal claims", async () => {
  const first = await scenario();
  assert.equal((await first.run()).status, "processing");
  const second = await scenario({ protocol: first.protocol, supplierTaxId: "11222333000262" });
  assert.equal((await second.run()).status, "processing");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${second.source.sourceId}_1`).get()).exists, true);
  assert.notEqual(hashAudit([WORKSPACE_ID, first.visual.supplierTaxId, first.visual.purchaseDocumentKind, first.protocol]),
    hashAudit([WORKSPACE_ID, second.visual.supplierTaxId, second.visual.purchaseDocumentKind, second.protocol]));
});

test("uncertain stock recheck has an audited versioned recovery without another expense", async () => {
  const s = await scenario({ kind: "stock_purchase" });
  const first = await runCashAuditPage(s.unit, s.analyzer,
    (scope, sourceId, fingerprint) => classifyAuditedWithdrawal(scope, sourceId, fingerprint, async () => false));
  assert.equal(first.status, "processing");
  const expenseId = `cash_withdrawal_${s.source.sourceId}_1`;
  const before = await readCashAuditSaga(context, s.source.sourceId);
  assert.equal(before.status, "uncertain");
  assert.equal((await db.collection("cashAuditCountAllocations").doc(s.movementId).get()).get("sourceId"), s.source.sourceId);
  await assert.rejects(recoverCashAuditSaga(context, s.source.sourceId, { expectedVersion: before.version + 1, reason: "Rechecagem da prova original" }));
  const resolved = await recoverCashAuditSaga(context, s.source.sourceId,
    { expectedVersion: before.version, reason: "Rechecagem da prova original" });
  assert.equal(resolved.status, "verified");
  assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", s.source.sourceId).limit(3).get()).size, 1);
  assert.equal((await db.collection("localPurchases").doc(expenseId).get()).get("withdrawalSettlement.sourceId"), s.source.sourceId);
  assert.equal((await db.collection("cashAuditCountAllocations").doc(s.movementId).get()).get("status"), "verified");
  const replay = await recoverCashAuditSaga(context, s.source.sourceId,
    { expectedVersion: before.version, reason: "Rechecagem da prova original" });
  assert.equal(replay.status, "verified");
});

test("recovery without a current unique stock proof leaves paid purchase pending", async () => {
  const s = await scenario({ kind: "stock_purchase" });
  await runCashAuditPage(s.unit, s.analyzer,
    (scope, sourceId, fingerprint) => classifyAuditedWithdrawal(scope, sourceId, fingerprint, async () => false));
  await stockDb.collection("movementHistory").doc(s.movementId).update({ type: "SAIDA" });
  const before = await readCashAuditSaga(context, s.source.sourceId);
  await assert.rejects(recoverCashAuditSaga(context, s.source.sourceId,
    { expectedVersion: before.version, reason: "Reavaliar prova da contagem" }));
  assert.equal((await readCashAuditSaga(context, s.source.sourceId)).status, "uncertain");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${s.source.sourceId}_1`).get()).get("status"), "paid");
  assert.equal((await db.collection("cashAuditCountAllocations").doc(s.movementId).get()).get("sourceId"), s.source.sourceId);
});

test("replacement proof is unique and keeps the old reservation blocked", async () => {
  const s = await scenario({ kind: "stock_purchase" });
  await runCashAuditPage(s.unit, s.analyzer,
    (scope, sourceId, fingerprint) => classifyAuditedWithdrawal(scope, sourceId, fingerprint, async () => false));
  const oldSession = await stockDb.collection("stockAuditSessions").doc(s.sessionId).get();
  const oldMovement = await stockDb.collection("movementHistory").doc(s.movementId).get();
  await oldMovement.ref.update({ type: "SAIDA" });
  const newSessionId = `${s.sessionId}-replacement`, newMovementId = `${s.movementId}-replacement`;
  const adjustmentId = `${s.unit}-replacement-adjustment`;
  await own(stockDb.collection("stockAuditSessions").doc(newSessionId)).set({ ...oldSession.data(),
    items: oldSession.get("items").map(item => ({ ...item, adjustments: [{ ...item.adjustments[0], id: adjustmentId, movementId: newMovementId }] })) });
  await own(stockDb.collection("movementHistory").doc(newMovementId)).set({ ...oldMovement.data(),
    type: "ENTRADA_CORRECAO", sourceId: newSessionId, sourceAdjustmentId: adjustmentId, countingGroupEntryId: adjustmentId });
  own(db.collection("cashAuditCountAllocations").doc(newMovementId));
  const before = await readCashAuditSaga(context, s.source.sourceId);
  const resolved = await recoverCashAuditSaga(context, s.source.sourceId,
    { expectedVersion: before.version, reason: "Prova original invalidada na contagem; nova entrada única conferida" });
  assert.equal(resolved.status, "verified");
  assert.equal((await db.collection("cashAuditCountAllocations").doc(s.movementId).get()).get("status"), "invalid_blocked");
  assert.equal((await db.collection("cashAuditCountAllocations").doc(newMovementId).get()).get("status"), "verified");
  assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", s.source.sourceId).limit(3).get()).size, 1);
});

test("uncertain response after commit resumes without a second expense or fiscal claim", async () => {
  const s = await scenario();
  const uncertain = await runCashAuditPage(s.unit, s.analyzer, async (...args) => {
    await classifyAuditedWithdrawal(...args);
    throw new Error("synthetic response lost after commit");
  });
  assert.equal(uncertain.status, "processing");
  const expenseId = `cash_withdrawal_${s.source.sourceId}_1`;
  assert.equal((await db.collection("expenses").doc(expenseId).get()).exists, true);
  const replay = await s.run();
  assert.equal(replay.status, "processing");
  assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", s.source.sourceId).limit(3).get()).size, 1);
  assert.equal((await db.collection("cashAuditFiscalClaims").where("sourceId", "==", s.source.sourceId).limit(3).get()).size, 1);
});

test("change requires one later exact supply belonging to this operator", async () => {
  const supply = (unit, cents, time = "13:00:00", operatorId = "operator") => ({ id: `${unit}-supply-${time}-${operatorId}`,
    identitySource: "provider", kind: "supply", amountCents: cents, date: day,
    occurredAt: `${day}T${time}-03:00`, operatorId, terminalId: "terminal", paymentMethodId: "cash",
    paymentMethodName: "DINHEIRO", isCash: true, cancelled: false });
  const absent = await scenario({ kind: "stock_purchase", total: 800 });
  assert.equal((await absent.run()).status, "processing");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${absent.source.sourceId}_1`).get()).exists, false);
  const wrong = await scenario({ kind: "stock_purchase", total: 800, supplies: [supply(`${prefix}-${serial + 1}`, 300)] });
  assert.equal((await wrong.run()).status, "processing");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${wrong.source.sourceId}_1`).get()).exists, false);
  const unit = `${prefix}-${serial + 1}`;
  const exact = await scenario({ kind: "stock_purchase", total: 800, supplies: [supply(unit, 200)] });
  assert.equal((await exact.run()).status, "processing");
  const expense = await db.collection("expenses").doc(`cash_withdrawal_${exact.source.sourceId}_1`).get();
  assert.equal(expense.get("totalValue"), 8);
  assert.equal((await db.collection("cashClosures").doc(exact.closureId).collection("withdrawals").doc(exact.source.sourceId).get()).get("changeReturnedCents"), 200);
  const ambiguousUnit = `${prefix}-${serial + 1}`;
  const ambiguous = await scenario({ kind: "stock_purchase", total: 800,
    supplies: [supply(ambiguousUnit, 200), supply(ambiguousUnit, 200, "14:00:00")] });
  assert.equal((await ambiguous.run()).status, "processing");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${ambiguous.source.sourceId}_1`).get()).exists, false);
});

test("missing, duplicate, wrong UOM and legacy counts cannot allocate stock", async () => {
  for (const problem of ["missing", "duplicate", "uom", "legacy"]) {
    const s = await scenario({ kind: "stock_purchase", count: problem !== "missing" });
    const session = stockDb.collection("stockAuditSessions").doc(s.sessionId);
    const movement = stockDb.collection("movementHistory").doc(s.movementId);
    if (problem === "uom") await movement.update({ quantityUnit: "un" });
    if (problem === "legacy") await session.update({ quantityContractVersion: 1 });
    if (problem === "duplicate") {
      const secondSessionId = `${s.sessionId}-second`, secondMovementId = `${s.movementId}-second`;
      const original = (await session.get()).data();
      const secondAdjustmentId = `${s.unit}-second-adjustment`;
      await own(stockDb.collection("stockAuditSessions").doc(secondSessionId)).set({ ...original,
        items: original.items.map(item => ({ ...item,
          adjustments: [{ ...item.adjustments[0], id: secondAdjustmentId, movementId: secondMovementId }] })) });
      await own(stockDb.collection("movementHistory").doc(secondMovementId)).set({ ...(await movement.get()).data(),
        sourceId: secondSessionId, sourceAdjustmentId: secondAdjustmentId, countingGroupEntryId: secondAdjustmentId });
    }
    const page = await s.run();
    assert.equal(page.status, "processing", problem);
    assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${s.source.sourceId}_1`).get()).exists, false, problem);
    assert.equal((await db.collection("cashAuditCountAllocations").doc(s.movementId).get()).exists, false, problem);
  }
});

test("stock rule cannot post a purchase into an operating expense account", async () => {
  const s = await scenario({ kind: "stock_purchase" });
  await db.collection("accounts").doc(s.accountId).update({ is_dre_account: true,
    dre_position: "despesas_operacionais", parentId: null });
  const page = await s.run();
  assert.equal(page.status, "processing");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${s.source.sourceId}_1`).get()).exists, false);
  assert.equal((await db.collection("cashAuditCountAllocations").doc(s.movementId).get()).exists, false);
});

test("evidence changed after the model and rule changed before effect are denied", async () => {
  const changed = await scenario();
  const changedResult = await runCashAuditPage(changed.unit, async (...args) => {
    const value = await changed.analyzer(...args);
    await db.collection("cashWithdrawalEvidence").doc(changed.source.sourceId).update({ "source.fingerprint": "changed" });
    return value;
  });
  assert.equal(changedResult.status, "processing");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${changed.source.sourceId}_1`).get()).exists, false);
  const rule = await scenario();
  await assert.rejects(runCashAuditPage(rule.unit, async (...args) => {
    const value = await rule.analyzer(...args);
    await configRef.update({ "config.approvedRules": [] });
    return value;
  }), error => error.code === "CASH_AUDIT_AUTHORITY_STALE");
  assert.equal((await db.collection("expenses").doc(`cash_withdrawal_${rule.source.sourceId}_1`).get()).exists, false);
});

test("approved rule revision after an effect reopens review without reclassification", async () => {
  const s = await scenario();
  assert.equal((await s.run()).status, "processing");
  const changed = { ...s.rule, description: "Outra classificação aprovada" };
  await configRef.update({ revision: serial + 100, "config.approvedRules": [changed],
    "config.rulesVersion": hashAudit([changed]) });
  const replay = await s.run();
  assert.equal(replay.status, "processing");
  const runRef = db.collection("cashAuditWindows").doc(s.runId);
  const currentScan = (await runRef.get()).get("scanId");
  const decision = (await runRef.collection("decisions").get()).docs.find(row => row.get("scanId") === currentScan);
  assert.equal(decision?.get("reason"), "RULE_CHANGED_AFTER_EFFECT");
  assert.equal((await db.collection("expenses").where("sourceSettlement.sourceId", "==", s.source.sourceId).limit(3).get()).size, 1);
});

test("zero model budget stops before a first lease and preserves a pending window until a positive revision", async () => {
  const disabled = { status: "budget_exhausted", reason: "MODELS_DISABLED", resumeAt: null };
  const initial = await scenario({ maxModelCalls: 0 });
  assert.deepEqual(await initial.run(), disabled);
  assert.equal((await db.collection("cashAuditWindows").doc(initial.runId).get()).exists, false);
  assert.deepEqual(initial.counts, { download: 0, extract: 0, verify: 0 });

  const s = await scenario();
  const evidenceRef = db.collection("cashWithdrawalEvidence").doc(s.source.sourceId);
  const evidence = (await evidenceRef.get()).data();
  await evidenceRef.delete();
  assert.equal((await s.run()).reason, "DOCUMENT_OR_FISCAL_PROOF_MISSING");
  await evidenceRef.set(evidence);
  for (let page = 1; page < 15; page++) await s.run();

  const runRef = db.collection("cashAuditWindows").doc(s.runId);
  const pendingRef = db.collection("cashAuditPendingDays").doc(hashAudit([s.runId, day]));
  await pendingRef.update({ nextRetryAt: new Date(0).toISOString() });
  const { saveCashAuditConfig } = await import("../../src/features/financial/cash-audit/config.server.ts");
  const revisionLogs = [];
  const changeLimit = async maxModelCalls => {
    const expectedRevision = (await configRef.get()).get("revision");
    revisionLogs.push(own(db.collection("cashAuditConfigAuditLogs").doc(hashAudit([WORKSPACE_ID, expectedRevision + 1]))));
    return saveCashAuditConfig(context, { expectedRevision, config: { ...s.config, maxModelCalls } });
  };
  const paused = await changeLimit(0);
  const expenseId = `cash_withdrawal_${s.source.sourceId}_1`;
  const expenseRef = db.collection("expenses").doc(expenseId);
  const settlementRef = db.collection("financialSourceSettlements").doc(s.source.sourceId);
  const messageRef = db.collection("financialInboxMessages").doc(s.messageId);
  const classificationRef = db.collection("cashClosures").doc(s.closureId).collection("withdrawals").doc(s.source.sourceId);
  const progressRef = db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, s.unit]));
  const budgets = [monthRef(WORKSPACE_ID, today), cycleRef(WORKSPACE_ID, today)];
  const references = [runRef, pendingRef, progressRef, ...budgets, expenseRef, settlementRef, messageRef, classificationRef];
  const readState = async () => ({
    docs: (await db.getAll(...references)).map(row => [row.data(), row.updateTime?.valueOf()]),
    calls: (await runRef.collection("modelCalls").get()).docs.map(row => [row.id, row.data()]),
    decisions: (await runRef.collection("decisions").get()).docs.map(row => [row.id, row.data()]),
  });
  const before = await readState();
  assert.equal((await runRef.get()).get("status"), "needs_review");
  assert.equal((await pendingRef.get()).get("reason"), "DOCUMENT_OR_FISCAL_PROOF_MISSING");

  const { GET: jobGET, POST: jobPOST } = await import("../../src/app/api/jobs/cash-audit/route.ts");
  const oldSecret = process.env.CASH_AUDIT_JOB_SECRET;
  const secret = `${prefix}-paused-scheduler`;
  process.env.CASH_AUDIT_JOB_SECRET = secret;
  const request = method => new NextRequest("http://localhost/api/jobs/cash-audit", { method,
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    ...(method === "POST" ? { body: JSON.stringify({ unitId: s.unit }) } : {}) });
  const routeContext = { params: Promise.resolve({}) };
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.deepEqual(await s.run(), disabled);
      const discovery = await jobGET(request("GET"), routeContext);
      assert.equal(discovery.status, 200);
      assert.deepEqual(await discovery.json(), { unitIds: [], configured: true, enabled: true, reason: "MODELS_DISABLED" });
      const invocation = await jobPOST(request("POST"), routeContext);
      assert.equal(invocation.status, 200);
      assert.deepEqual(await invocation.json(), { ...disabled, pages: [] });
    }
    assert.deepEqual(await readState(), before);
    assert.deepEqual(s.counts, { download: 0, extract: 0, verify: 0 });

    const enabled = await changeLimit(2);
    assert.equal(enabled.revision, paused.revision + 1);
    const discovery = await jobGET(request("GET"), routeContext);
    assert.deepEqual(await discovery.json(), { unitIds: [s.unit], configured: true, enabled: true });
    const resumed = await s.run();
    assert.equal(resumed.day, day);
    assert.deepEqual(s.counts, { download: 1, extract: 1, verify: 1 });
    assert.equal((await expenseRef.get()).get("status"), "paid");
    assert.equal((await runRef.get()).get("modelReservations"), 2);
    assert.equal((await runRef.get()).get("visits"), before.docs[0][0].visits + 1);
    assert.equal((await runRef.get()).get("nextDay"), before.docs[0][0].nextDay);
    assert.equal((await progressRef.get()).get("examinedWindows"), before.docs[2][0].examinedWindows);
    assert.equal((await runRef.collection("modelCalls").get()).size, 2);
  } finally {
    if (oldSecret === undefined) delete process.env.CASH_AUDIT_JOB_SECRET;
    else process.env.CASH_AUDIT_JOB_SECRET = oldSecret;
    await Promise.all(revisionLogs.map(ref => ref.delete()));
  }
});

test("two daily pages keep checkpoint and prior scan decisions", async () => {
  const s = await scenario();
  assert.equal((await s.run()).status, "processing");
  const runRef = db.collection("cashAuditWindows").doc(s.runId);
  const scan = (await runRef.get()).get("scanId");
  const nextDay = addDays(day, 1);
  const payload = closurePayload(s.unit, 0);
  payload.date = nextDay;
  payload.day = Number(nextDay.slice(-2));
  payload.lines[0].metadata.cashMovements = [];
  await upsertClosureFromPdv(payload, actor);
  own(db.collection("cashClosures").doc(`${s.unit}_${nextDay}`));
  const second = await s.run();
  assert.equal(second.status, "processing");
  assert.equal(second.day, nextDay);
  assert.equal((await runRef.get()).get("nextDay"), addDays(day, 2));
  assert.equal((await runRef.get()).get("scanId"), scan);
  assert.equal((await runRef.collection("decisions").where("scanId", "==", scan).limit(2).get()).size, 1);
  assert.equal((await db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, s.unit])).get()).exists, false);
});

test("late receipt is reconsidered on a new scan without losing its prior decision", async () => {
  const s = await scenario();
  const evidenceRef = db.collection("cashWithdrawalEvidence").doc(s.source.sourceId);
  const saved = (await evidenceRef.get()).data();
  await evidenceRef.delete();
  assert.equal((await s.run()).status, "processing");
  const runRef = db.collection("cashAuditWindows").doc(s.runId);
  const firstScan = (await runRef.get()).get("scanId");
  assert.equal((await runRef.collection("decisions").where("scanId", "==", firstScan).limit(2).get()).docs[0].get("reason"),
    "DOCUMENT_OR_FISCAL_PROOF_MISSING");
  await evidenceRef.set(saved);
  for (let index = 1; index < 15; index++) await s.run();
  await db.collection("cashAuditPendingDays").doc(hashAudit([s.runId, day])).update({ nextRetryAt: new Date(0).toISOString() });
  const rerun = await s.run();
  assert.equal(rerun.status, "needs_review");
  assert.equal((await runRef.get()).get("nextDay"), today);
  const secondScan = (await runRef.get()).get("scanId");
  assert.notEqual(secondScan, firstScan);
  assert.equal((await runRef.collection("decisions").where("scanId", "==", secondScan).limit(2).get()).docs[0].get("reason"),
    "DIRECT_EXPENSE_APPLIED");
  assert.equal((await runRef.collection("decisions").where("scanId", "==", firstScan).limit(2).get()).size, 1);
});

test("route ACLs, unit isolation, cursor pages, and scheduler secret", async () => {
  const { GET: configGET, PUT: configPUT } = await import("../../src/app/api/financial/cash-audit/config/route.ts");
  const { GET: windowsGET, POST: windowsPOST } = await import("../../src/app/api/financial/cash-audit/windows/route.ts");
  const { GET: detailGET } = await import("../../src/app/api/financial/cash-audit/windows/[runId]/route.ts");
  const { GET: catalogGET } = await import("../../src/app/api/financial/cash-audit/catalog/route.ts");
  const { GET: archiveFileGET } = await import("../../src/app/api/documents/archive/sources/[source]/file/route.ts");
  const { GET: sagaGET, POST: sagaPOST } = await import("../../src/app/api/financial/cash-audit/sagas/[sourceId]/route.ts");
  const { GET: jobGET, POST: jobPOST } = await import("../../src/app/api/jobs/cash-audit/route.ts");
  const s = await scenario();
  const users = [];
  const token = (role, units) => signInDemoUser(role, units, users, role === "admin",
    { financial: { view: true, cashClosures: { view: true } } });
  const request = (path, bearer, method = "GET", body) => new NextRequest(`http://localhost${path}`, {
    method, headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const empty = { params: Promise.resolve({}) };
  const priorSecret = process.env.CASH_AUDIT_JOB_SECRET;
  process.env.CASH_AUDIT_JOB_SECRET = `${prefix}-scheduler-secret`;
  try {
    const admin = await token("admin", [s.unit]);
    const reader = await token("reader", [s.unit]);
    const outsider = await token("outsider", ["other-unit"]);
    assert.equal((await configGET(request("/api/financial/cash-audit/config"), empty)).status, 401);
    assert.equal((await configGET(request("/api/financial/cash-audit/config", reader), empty)).status, 403);
    assert.equal((await configGET(request("/api/financial/cash-audit/config", admin), empty)).status, 200);
    const stale = await configPUT(request("/api/financial/cash-audit/config", admin, "PUT", { expectedRevision: 0, config: s.config }), empty);
    assert.equal(stale.status, 409);
    const catalogPath = `/api/financial/cash-audit/catalog?kind=sources&unitId=${s.unit}&day=${day}`;
    assert.equal((await catalogGET(request(catalogPath, reader), empty)).status, 403);
    const sources = await catalogGET(request(catalogPath, admin), empty);
    assert.equal(sources.status, 200);
    assert.equal((await sources.json()).items[0].sourceId, s.source.sourceId);
    assert.equal((await catalogGET(request(`/api/financial/cash-audit/catalog?kind=sources&unitId=other-unit&day=${day}`, admin), empty)).status, 400);
    const listingPath = `/api/financial/cash-audit/windows?unitId=${s.unit}`;
    assert.equal((await windowsGET(request(listingPath, outsider), empty)).status, 403);
    assert.equal((await windowsPOST(request("/api/financial/cash-audit/windows", reader, "POST", { unitId: s.unit }), empty)).status, 403);
    assert.equal((await windowsPOST(request("/api/financial/cash-audit/windows", admin, "POST", { unitId: "other-unit" }), empty)).status, 200);
    assert.equal((await jobGET(request("/api/jobs/cash-audit"), empty)).status, 401);
    assert.equal((await jobGET(request("/api/jobs/cash-audit", process.env.CASH_AUDIT_JOB_SECRET), empty)).status, 200);
    assert.equal((await jobPOST(request("/api/jobs/cash-audit", process.env.CASH_AUDIT_JOB_SECRET, "POST", { unitId: "other-unit" }), empty)).status, 200);
    for (let i = 0; i < 32; i++) {
      const id = hashAudit([prefix, s.unit, i]);
      await own(db.collection("cashAuditWindows").doc(id)).set({ workspaceId: WORKSPACE_ID, unitId: s.unit,
        runDate: addDays(day, i), from: day, through: today, status: "needs_review", scanId: "scan", updatedAt: today });
    }
    const first = await windowsGET(request(listingPath, reader), empty);
    assert.equal(first.status, 200);
    const page1 = await first.json();
    assert.equal(page1.windows.length, 30);
    assert.ok(page1.nextCursor);
    const second = await windowsGET(request(`${listingPath}&cursor=${page1.nextCursor}`, reader), empty);
    assert.equal(second.status, 200);
    assert.equal((await second.json()).windows.length, 2);
    const detailPath = `/api/financial/cash-audit/windows/${page1.windows[0].id}?unitId=${s.unit}`;
    assert.equal((await detailGET(request(detailPath, outsider), { params: Promise.resolve({ runId: page1.windows[0].id }) })).status, 403);
    const decisionSource = hashAudit([prefix, "detail-source"]), archiveId = `${prefix}-detail-document`, digest = "a".repeat(64);
    const detailRef = db.collection("cashAuditWindows").doc(page1.windows[0].id);
    await own(detailRef.collection("decisions").doc(decisionSource)).set({ scanId: "scan", sourceId: decisionSource, workspaceId: WORKSPACE_ID,
      closureId: `${s.unit}_${day}`, operatorId: "operator", unitId: s.unit, day, state: "needs_review", reason: "APPROVED_RULE_MISSING",
      amountCents: 1234, originLiteral: "Texto literal PDV", treatedName: "Nome normalizado",
      treatedDescription: "Descrição tratada", treatmentProof: { archiveId, sha256: digest, analysisHash: digest, version: 1 },
      evidenceId: archiveId, evidenceSha256: digest, ruleId: null, expenseId: null });
    const archiveRef = own(db.collection("cashWithdrawalDocuments").doc(archiveId));
    await archiveRef.set({ workspaceId: WORKSPACE_ID, unitId: s.unit, businessDate: day, sourceId: decisionSource,
      status: "stored", sha256: digest, size: 5, contentType: "image/jpeg", filename: "comprovante.jpg",
      storagePath: `financial/cash-withdrawal-evidence/${WORKSPACE_ID}/${decisionSource}/${archiveId}/${digest}.jpg` });
    const detailContext = { params: Promise.resolve({ runId: page1.windows[0].id }) };
    const readerDetail = await detailGET(request(detailPath, reader), detailContext);
    assert.equal(readerDetail.status, 200);
    const readerDecision = (await readerDetail.json()).decisions[0];
    assert.equal(readerDecision.amountCents, 1234);
    assert.equal(readerDecision.originLiteral, "Texto literal PDV");
    assert.equal(readerDecision.treatedDescription, "Descrição tratada");
    assert.equal(readerDecision.document.status, "forbidden");
    const archivePath = `/api/documents/archive/sources/cashWithdrawalEvidence/file?id=${archiveId}`;
    const archiveContext = { params: Promise.resolve({ source: "cashWithdrawalEvidence" }) };
    assert.equal((await archiveFileGET(request(archivePath, reader), archiveContext)).status, 403);
    assert.equal((await archiveFileGET(request(archivePath, outsider), archiveContext)).status, 403);
    const adminDetail = await detailGET(request(detailPath, admin), detailContext);
    assert.equal((await adminDetail.json()).decisions[0].document.status, "available");
    await archiveRef.update({ sha256: "b".repeat(64) });
    const invalidDetail = await detailGET(request(detailPath, admin), detailContext);
    assert.equal((await invalidDetail.json()).decisions[0].document.status, "invalid");
    await db.collection("cashAuditSagas").doc(s.source.sourceId).set({ workspaceId: WORKSPACE_ID, unitId: s.unit,
      sourceId: s.source.sourceId, expenseId: "missing-purchase", status: "uncertain", version: 1, updatedAt: today });
    const sagaPath = `/api/financial/cash-audit/sagas/${s.source.sourceId}`;
    const sagaContext = { params: Promise.resolve({ sourceId: s.source.sourceId }) };
    assert.equal((await sagaGET(request(sagaPath), sagaContext)).status, 401);
    assert.equal((await sagaGET(request(sagaPath, reader), sagaContext)).status, 403);
    assert.equal((await sagaGET(request(sagaPath, admin), sagaContext)).status, 200);
    assert.equal((await sagaPOST(request(sagaPath, reader, "POST", { expectedVersion: 1, reason: "Prova atual" }), sagaContext)).status, 403);
    assert.equal((await sagaPOST(request(sagaPath, admin, "POST", { expectedVersion: 1, reason: "Prova atual", bypass: true }), sagaContext)).status, 400);
    const revision = (await configRef.get()).get("revision");
    const hashless = { ...s.config };
    delete hashless.rulesVersion;
    own(db.collection("cashAuditConfigAuditLogs").doc(hashAudit([WORKSPACE_ID, revision + 1])));
    const saved = await configPUT(request("/api/financial/cash-audit/config", admin, "PUT", { expectedRevision: revision, config: hashless }), empty);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).config.rulesVersion, s.config.rulesVersion);
    assert.equal((await configPUT(request("/api/financial/cash-audit/config", admin, "PUT", { expectedRevision: revision, config: hashless }), empty)).status, 409);
    const emptyConfig = { ...hashless, approvedRules: [] };
    assert.equal((await configPUT(request("/api/financial/cash-audit/config", admin, "PUT", { expectedRevision: revision + 1, config: emptyConfig }), empty)).status, 400);
    assert.deepEqual((await (await configGET(request("/api/financial/cash-audit/config", admin), empty)).json()).config.approvedRules, s.config.approvedRules);
    own(db.collection("cashAuditConfigAuditLogs").doc(hashAudit([WORKSPACE_ID, revision + 2])));
    const generic = { ...emptyConfig, classificationPolicy: "documented_occurrence_v1" };
    assert.equal((await configPUT(request("/api/financial/cash-audit/config", admin, "PUT", { expectedRevision: revision + 1, config: generic }), empty)).status, 200);
    assert.equal((await (await configGET(request("/api/financial/cash-audit/config", admin), empty)).json()).config.classificationPolicy, generic.classificationPolicy);
    assert.deepEqual((await configRef.get()).get("config.approvedRules"), []);
  } finally {
    if (priorSecret === undefined) delete process.env.CASH_AUDIT_JOB_SECRET;
    else process.env.CASH_AUDIT_JOB_SECRET = priorSecret;
    for (const uid of users) await authAdmin.deleteUser(uid);
  }
});

test("rule save rechecks exact source, account, center, archived product and counting UOM", async () => {
  const { saveCashAuditConfig } = await import("../../src/features/financial/cash-audit/config.server.ts");
  const direct = await scenario();
  const directRevision = (await configRef.get()).get("revision");
  const directInput = { ...direct.config };
  delete directInput.rulesVersion;
  const directRule = directInput.approvedRules[0];
  await assert.rejects(saveCashAuditConfig(context, { expectedRevision: directRevision,
    config: { ...directInput, approvedRules: [{ ...directRule, sourceId: "0".repeat(64) }] } }));
  await assert.rejects(saveCashAuditConfig(context, { expectedRevision: directRevision,
    config: { ...directInput, firstRunDate: addDays(day, 16) } }));
  const otherUnit = `${direct.unit}-other`;
  await own(stockDb.collection("kiosks").doc(otherUnit)).set({ workspaceId: WORKSPACE_ID, name: otherUnit, active: true });
  await assert.rejects(saveCashAuditConfig(context, { expectedRevision: directRevision,
    config: { ...directInput, unitIds: [direct.unit, otherUnit], approvedRules: [{ ...directRule, unitId: otherUnit }] } }));
  await assert.rejects(saveCashAuditConfig(context, { expectedRevision: directRevision,
    config: { ...directInput, approvedRules: [{ ...directRule, accountPlanId: "missing" }] } }));
  await assert.rejects(saveCashAuditConfig(context, { expectedRevision: directRevision,
    config: { ...directInput, approvedRules: [{ ...directRule, resultCenterId: "missing" }] } }));
  const stock = await scenario({ kind: "stock_purchase" });
  const stockRevision = (await configRef.get()).get("revision");
  const stockInput = { ...stock.config };
  delete stockInput.rulesVersion;
  const productId = stockInput.approvedRules[0].items[0].productId;
  await assert.rejects(saveCashAuditConfig(context, { expectedRevision: stockRevision,
    config: { ...stockInput, approvedRules: [{ ...stockInput.approvedRules[0], items: [{ ...stockInput.approvedRules[0].items[0], quantityUnit: "invalid" }] }] } }));
  await stockDb.collection("products").doc(productId).update({ isArchived: true });
  await assert.rejects(saveCashAuditConfig(context, { expectedRevision: stockRevision, config: stockInput }));
});

test("configuration revision inventory pages exact workspace-scoped human actors", async () => {
  const { saveCashAuditConfig } = await import("../../src/features/financial/cash-audit/config.server.ts");
  const { canViewPersonSource, collectPersonSource } = await import("../../src/features/privacy/person-inventory.server.ts");
  const { unit, config } = await scenario();
  const editor = `${prefix}-config-editor`, otherEditor = `${prefix}-other-editor`;
  for (const id of [editor, otherEditor]) {
    await own(stockDb.collection("users").doc(id)).set({ workspaceId: WORKSPACE_ID, username: "Mesmo nome sintético" });
  }
  const logs = db.collection("cashAuditConfigAuditLogs");
  let revision = (await configRef.get()).get("revision");
  const expected = [];
  let otherPath;
  for (const id of [editor, otherEditor, editor, editor]) {
    const ref = own(logs.doc(hashAudit([WORKSPACE_ID, revision + 1])));
    const saved = await saveCashAuditConfig({ ...context, userDoc: { id } }, { expectedRevision: revision, config });
    assert.equal(saved.revision, revision + 1);
    revision = saved.revision;
    if (id === editor) expected.push(ref.path);
    else otherPath = ref.path;
  }
  const foreignWorkspace = `${prefix}-foreign`;
  await own(logs.doc(`${prefix}-foreign-actor`)).set({ workspaceId: foreignWorkspace, actorId: editor, actorNamespace: "main.users" });
  await own(db.collection("cashAuditConfigs").doc(foreignWorkspace)).set({ workspaceId: foreignWorkspace,
    updatedBy: editor, updatedByNamespace: "main.users" });
  await own(logs.doc(`${prefix}-pdv-subject`)).set({ workspaceId: WORKSPACE_ID, actorId: editor, actorNamespace: "pdvlegal.usuariopdv" });
  await own(logs.doc(`${prefix}-executor`)).set({ workspaceId: WORKSPACE_ID, actorId: "system:cash-audit-service", actorNamespace: "main.users" });

  const ref = { namespace: "main.users", id: editor };
  const otherRef = { ...ref, id: otherEditor };
  const query = (overrides = {}) => collectPersonSource({ actor: context, sourceId: "cash-audit-config-history-actors", ref, limit: 1, ...overrides });
  const current = overrides => query({ sourceId: "cash-audit-config-actors", ...overrides });
  const paths = [];
  let cursor;
  for (let page = 0; page < expected.length; page++) {
    const result = await query({ cursor });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].role, "actor");
    paths.push(result.items[0].recordPath);
    cursor = result.nextCursor;
    const hasMore = page < expected.length - 1;
    assert.equal(result.status, hasMore ? "partial" : "complete");
    if (hasMore) {
      assert.ok(cursor);
      own(stockDb.collection("privacyPersonCursorStates").doc(cursor));
      await assert.rejects(query({ ref: otherRef, cursor }), { code: "PERSON_CURSOR_INVALID" });
    } else assert.equal(cursor, null);
  }
  assert.deepEqual(paths, expected.sort());
  const other = await query({ ref: otherRef });
  assert.deepEqual(other.items.map(row => row.recordPath), [otherPath]);
  assert.equal(canViewPersonSource(context, { ...other.source, permissionPolicy: "unknown-policy" }), false);
  const currentEditor = await current();
  assert.equal(currentEditor.status, "complete");
  assert.equal(currentEditor.nextCursor, null);
  assert.deepEqual(currentEditor.items.map(row => [row.recordPath, row.role]), [[configRef.path, "actor"]]);
  assert.deepEqual((await current({ ref: otherRef })).items, []);
  const reader = { ...context, isDefaultAdmin: false,
    permissions: { financial: { view: true, cashClosures: { view: true } }, settings: { view: true } } };
  for (const collect of [query, current]) {
    for (const wrongRef of [{ ...ref, namespace: "pdvlegal.usuariopdv" }, { ...ref, namespace: "hr.employees" }, { ...ref, id: "system:cash-audit-service" }]) {
      const result = await collect({ ref: wrongRef });
      assert.equal(result.status, "unlinked");
      assert.deepEqual(result.items, []);
    }
    await assert.rejects(collect({ actor: { ...context, workspace_id: foreignWorkspace } }), { code: "PERSON_WORKSPACE_FORBIDDEN" });
    for (const actor of [
      { ...reader, userDoc: { ...reader.userDoc, unitAccessScope: "all" } },
      { ...reader, userDoc: { ...reader.userDoc, unitAccessScope: "selected", unitAccessUnitIds: [`${unit}-other`] } },
      { ...context, viewAs: { profileId: "preview" } },
    ]) {
      const result = await collect({ actor });
      assert.equal(result.status, "restricted");
      assert.deepEqual(result.items, []);
    }
  }
});

test("personal discovery uses exact namespaced IDs and keeps operator, human actor and executor apart", async () => {
  const { sourceById } = await import("../../src/features/privacy/person-inventory.ts");
  const { canViewPersonSourceRow, collectPdvCashAuditDecisions } = await import("../../src/features/privacy/person-inventory.server.ts");
  const s = await scenario();
  await configRef.update({ updatedBy: prefix, updatedByNamespace: "main.users" });
  await s.run();
  const actorSource = sourceById("cash-audit-config-actors");
  const subjectSource = sourceById("cash-audit-decision-operators");
  assert.deepEqual([actorSource.namespace, actorSource.role, subjectSource.namespace, subjectSource.role],
    ["main.users", "actor", "pdvlegal.usuariopdv", "subject"]);
  const actorRows = await db.collection(actorSource.collection).where(actorSource.field, "==", prefix).limit(2).get();
  assert.equal(actorRows.size, 1);
  assert.equal(await canViewPersonSourceRow(context, actorSource, actorRows.docs[0]), true);
  const target = db.collection("cashAuditWindows").doc(s.runId);
  for (let i = 0; i < 25; i++) {
    const parent = db.collection("cashAuditWindows").doc(`${prefix}-privacy-${i}`);
    own(parent);
    await parent.set({ workspaceId: WORKSPACE_ID, unitId: i < 22 ? `${s.unit}-other` : s.unit });
    await parent.collection("decisions").doc("same-operator").set({ workspaceId: i === 24 ? "foreign" : WORKSPACE_ID,
      unitId: i < 22 ? `${s.unit}-other` : s.unit, pdvFilialId: i < 22 ? `${s.unit}-other` : s.unit,
      operatorNamespace: "pdvlegal.usuariopdv", operatorId: "operator" });
  }
  const direct = await target.collection("decisions").get();
  assert.equal(direct.size, 1);
  assert.equal(await canViewPersonSourceRow(context, subjectSource, direct.docs[0]), true);
  const first = await collectPdvCashAuditDecisions({ actor: context, unitId: s.unit, operatorId: "operator", limit: 1, sourceDb: db });
  assert.equal(first.status, "partial");
  const second = await collectPdvCashAuditDecisions({ actor: context, unitId: s.unit, operatorId: "operator", limit: 1,
    cursor: first.nextCursor, sourceDb: db });
  const third = await collectPdvCashAuditDecisions({ actor: context, unitId: s.unit, operatorId: "operator", limit: 1,
    cursor: second.nextCursor, sourceDb: db });
  await Promise.all([first.nextCursor, second.nextCursor].map(token => stockDb.collection("privacyPersonCursorStates").doc(token).delete()));
  assert.equal(third.status, "complete");
  assert.deepEqual([...first.items, ...second.items, ...third.items].map(row => row.recordPath).sort(),
    [direct.docs[0].ref.path, ...[22, 23].map(i => `${prefix}-privacy-${i}`)].map(path => path.includes("/") ? path : `cashAuditWindows/${path}/decisions/same-operator`).sort());
  assert.equal((await collectPdvCashAuditDecisions({ actor: context, unitId: s.unit, operatorId: prefix, limit: 2, sourceDb: db })).items.length, 0);
  assert.equal((await db.collectionGroup(subjectSource.collection).where(subjectSource.field, "==", prefix).limit(2).get()).size, 0);
  assert.equal((await db.collection(actorSource.collection).where(actorSource.field, "==", "system:cash-audit-service").limit(2).get()).size, 0);
  const auditRows = await db.collection("cashClosureAuditLogs").where("closureId", "==", s.closureId).limit(10).get();
  assert.equal(auditRows.docs.filter(row => row.get("userId") === "system:cash-audit-service").length, 1);
});

test("PDV source inventory isolates exact operator, unit, filial, cursor and parent", async () => {
  const { collectPdvCashAuditDecisions: collect } = await import("../../src/features/privacy/person-inventory.server.ts");
  const { pdvOperatorScopeKey } = await import("../../src/features/privacy/pdv-operator-scope.ts");
  const unitId = `${prefix}-inventory-unit`, pdvFilialId = "101", operatorId = "42";
  const scope = { workspaceId: WORKSPACE_ID, unitId, operatorNamespace: "pdvlegal.usuariopdv", operatorId, pdvFilialId };
  const closure = own(db.collection("cashClosures").doc(`${unitId}_${day}`));
  await closure.set({ workspaceId: WORKSPACE_ID, kioskId: unitId, pdvFilialId, date: day });
  const electronic = [];
  for (const [suffix, extra] of [["a", {}], ["b", {}], ["other-filial", { pdvFilialId: "202" }],
    ["other-unit", { unitId: "other" }], ["other-operator", { operatorId: "43" }], ["other-workspace", { workspaceId: "other" }]]) {
    const ref = own(db.collection("cashAuditElectronicClosures").doc(`${unitId}-${suffix}`));
    await ref.set({ ...scope, day, closureId: closure.id, ...extra });
    if (suffix === "a" || suffix === "b") electronic.push(ref.path);
  }
  const keys = [pdvOperatorScopeKey(pdvFilialId, operatorId)];
  const sync = own(db.collection("cashClosureSyncUnits").doc(`${unitId}-sync`));
  const queue = { workspaceId: WORKSPACE_ID, kioskId: unitId, date: day, pdvOperatorScopeKeys: keys };
  const result = { openRegisterOperatorIds: [operatorId] };
  await sync.set({ ...queue, result, resultPdvFilialId: pdvFilialId });
  const attempt = sync.collection("attempts").doc("allowed");
  await attempt.set({ ...queue, pdvFilialId, result });
  const falseParent = own(db.collection("cashClosureSyncUnits").doc(`${unitId}-forged`));
  await falseParent.set({ ...queue, workspaceId: "wrong-parent" });
  await falseParent.collection("attempts").doc("denied").set({ ...queue, pdvFilialId, result });
  const candidate = closure.collection("pdvOperatorReviewSources").doc(operatorId);
  await candidate.set({ ...scope, projection: { workspaceId: WORKSPACE_ID, kioskId: unitId, pdvFilialId, date: day } });
  const base = { actor: context, unitId, operatorId, pdvFilialId, limit: 5, sourceDb: db };
  for (const [sourceId, ref] of [["cash-sync-unit-open-operators", sync], ["cash-sync-attempt-open-operators", attempt],
    ["cash-pdv-review-operators", candidate]]) {
    const response = await collect({ ...base, sourceId });
    assert.deepEqual(response.items.map(item => item.recordPath), [ref.path]);
    assert.deepEqual((await collect({ ...base, sourceId, pdvFilialId: "202" })).items, []);
  }
  const first = await collect({ ...base, sourceId: "cash-electronic-closure-operators", limit: 1 });
  try {
    assert.equal(first.status, "partial");
    for (const changed of [{ pdvFilialId: "202" }, { sourceId: "cash-pdv-review-operators" }]) {
      await assert.rejects(collect({ ...base, sourceId: "cash-electronic-closure-operators", limit: 1, cursor: first.nextCursor, ...changed }),
        { code: "PERSON_CURSOR_INVALID" });
    }
    const second = await collect({ ...base, sourceId: "cash-electronic-closure-operators", limit: 1, cursor: first.nextCursor });
    assert.deepEqual([...first.items, ...second.items].map(item => item.recordPath), electronic);
    const restricted = { ...context, isDefaultAdmin: false, permissions: { financial: { view: true, cashClosures: { view: true } } },
      userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["other"] } };
    await assert.rejects(collect({ ...base, sourceId: "cash-electronic-closure-operators", actor: restricted }), { code: "PERSON_UNIT_FORBIDDEN" });
  } finally {
    if (first.nextCursor) await stockDb.collection("privacyPersonCursorStates").doc(first.nextCursor).delete();
  }
});

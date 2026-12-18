import assert from "node:assert/strict";
import test from "node:test";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { WORKSPACE_ID } = await import("../../src/lib/workspace.ts");
const { Timestamp } = await import("firebase-admin/firestore");
const { upsertClosureFromPdv, getCashClosure, saveCashClosureDraft, finalizeCashClosure, finalizeCashClosureOperator } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { reopenCashClosureWithDepositHandling } = await import("../../src/features/financial/cash-deposits/repository.server.ts");
const { classifyCashWithdrawal, listWithdrawalClassifications } = await import("../../src/features/financial/cash-closures/withdrawal-classification.server.ts");
const { registerReportedPayment, queueMatchedBankPayment } = await import("../../src/features/financial/obligations/service.server.ts");

const prefix = "withdrawal-integration";
const actor = { userId: prefix, userName: "Teste sangrias" };
const context = { decoded: { uid: prefix }, userDoc: { username: "Teste sangrias" }, workspace_id: WORKSPACE_ID, isDefaultAdmin: true, permissions: {} };
const accountId = `${prefix}-account`;
const stockAccountId = `${prefix}-stock-account`;
const patrimonialAccountId = `${prefix}-patrimonial-account`;
const centerId = `${prefix}-center`;
const unit = `${prefix}-unit`;
const ownedRefs = new Map();
const own = ref => { ownedRefs.set(ref.path, ref); return ref; };
const rejectedCode = code => error => error.code === `CASH_WITHDRAWAL_${code}`;

function built(date, amountCents = 1000, extra = {}) {
  const [year, month, day] = date.split("-").map(Number);
  const movements = amountCents ? [{ id: `${prefix}-${date}`, identitySource: "provider", kind: "withdrawal", amountCents,
    date, occurredAt: `${date}T12:00:00-03:00`, operatorId: "op", terminalId: "terminal", paymentMethodId: "cash", paymentMethodName: "DINHEIRO",
    pdvReason: "Compra de limão", isCash: true, cancelled: false }] : [];
  return { workspaceId: WORKSPACE_ID, kioskId: unit, kioskName: "Unidade teste", pdvFilialId: `${prefix}-pdv`, date, year, month, day, status: "draft",
    expectedTotalCents: 10000 - amountCents, expectedByChannelCents: { cash: 10000 - amountCents }, operatorCount: 1,
    pdvSales: { version: 1, amountCents: 10000 },
    lines: [{ operatorId: "op", operatorName: "Operador", channel: "cash", channelLabel: "Dinheiro", expectedAmountCents: 10000 - amountCents,
      pdvSales: { version: 1, amountCents: 10000 }, reportedAmountCents: null, reportedDifferenceAmountCents: null, countedAmountCents: null, differenceAmountCents: null,
      status: "pending", rawPaymentNames: ["DINHEIRO"], metadata: { paymentRowCount: 1, grossCashCents: 10000, changeCents: 0, supplyCents: 0, withdrawalCents: amountCents, cashMovements: movements }, note: null }],
    source: { provider: "pdvlegal", endpoint: "cupom/get", couponCount: 1, validCouponCount: 1, ignoredCancelledCouponCount: 0, estornadoCouponCount: 0,
      itemCount: 1, paymentRowCount: 1, rawPaymentNames: ["DINHEIRO"], unknownPaymentNames: [], integrityWarnings: [], unassignedMovementCount: 0 }, ...extra };
}
async function setup(date, amount = 1000) {
  const payload = built(date, amount);
  const result = await upsertClosureFromPdv(payload, actor);
  const id = result.closure.id;
  own(db.collection("cashClosures").doc(id));
  const initial = await getCashClosure(id);
  await saveCashClosureDraft(id, [{ id: initial.lines[0].id, reportedCents: 10000 - amount, countedCents: 10000 - amount }], actor, { editReported: true, editCounted: true });
  return { id, source: (await listWithdrawalClassifications(id, context)).sources[0] };
}
const createInput = source => ({ action: "create", sourceId: source.sourceId, fingerprint: source.fingerprint, accountPlanId: accountId, resultCenterId: centerId, description: "Material de limpeza" });
async function classify(id, input, ctx = context) {
  const result = await classifyCashWithdrawal(id, input, ctx);
  own(db.collection("expenses").doc(result.classification.expenseId));
  own(db.collection("financialSourceSettlements").doc(input.sourceId));
  return result;
}

test.before(async () => {
  await own(db.collection("accounts").doc(accountId)).set({ name: "Limpeza", active: true, isGroup: false, dre_position: "despesas_operacionais", is_dre_account: true });
  await own(db.collection("accounts").doc(stockAccountId)).set({ name: "Insumos composição", active: true, isGroup: false, parentId: "estoque_compras_insumos_v2", is_dre_account: false });
  await own(db.collection("accounts").doc(patrimonialAccountId)).set({ name: "Conta patrimonial alheia", active: true, isGroup: false, parentId: "outro_grupo_patrimonial", is_dre_account: false });
  await own(db.collection("resultCenters").doc(centerId)).set({ name: "Centro exclusivo", active: true, unitIds: [unit] });
});
test.after(async () => {
  // Only documents created by these tests, never real/whole financial collections.
  for (const ref of ownedRefs.values()) await db.recursiveDelete(ref);
  for (const name of ["cashClosureAuditLogs", "cashClosureMonthlySummaries", "cashClosureUnitSummaries", "cashDepositQueues"]) {
    const snapshot = await db.collection(name).where(name === "cashClosureAuditLogs" ? "userId" : "kioskId", "==", name === "cashClosureAuditLogs" ? prefix : unit).limit(500).get();
    for (const doc of snapshot.docs) await db.recursiveDelete(doc.ref);
  }
});
test("bloqueia finalização legada sem classificação e cria apenas uma despesa sob concorrência/retry", async () => {
  const { id, source } = await setup("2035-08-01");
  await assert.rejects(finalizeCashClosure(id, actor), rejectedCode("CLASSIFICATION_REQUIRED"));
  const results = await Promise.all([classify(id, createInput(source)), classify(id, createInput(source))]);
  assert.equal(results[0].classification.expenseId, results[1].classification.expenseId);
  assert.equal(results.filter(row => row.idempotent).length, 1);
  const expense = (await db.collection("expenses").doc(results[0].classification.expenseId).get()).data();
  assert.equal(expense.status, "paid");
  assert.equal(expense.totalValue, 10);
  assert.equal(expense.competenceMonth, "2035-08");
  assert.equal(expense.paidAt.toDate().toISOString().slice(0, 10), "2035-08-01");
  assert.equal(expense.settlementSummary.balanceAmountCents, 0);
  assert.equal((await db.collection("payments").where("expenseId", "==", results[0].classification.expenseId).get()).empty, true);
  await finalizeCashClosure(id, actor);
  assert.equal((await getCashClosure(id)).closure.status, "approved");
  await assert.rejects(classifyCashWithdrawal(id, { action: "unlink", sourceId: source.sourceId, reason: "Correção" }, context), rejectedCode("REOPEN_REQUIRED"));
  await assert.rejects(registerReportedPayment(results[0].classification.expenseId, { idempotencyKey: "x" }, { uid: prefix }), error => error.code === "EXPENSE_SETTLED_AT_SOURCE");
  await assert.rejects(queueMatchedBankPayment({ batch: db.batch(), expenseId: results[0].classification.expenseId, expense, bankTransactionId: "none", principalAmount: 10, cashAmount: 10, paidAt: Timestamp.now(), actor: { uid: prefix } }), error => error.code === "EXPENSE_SETTLED_AT_SOURCE");
});
test("classificação manual rejeita vínculo com despesa existente", async () => {
  const { id, source } = await setup("2035-08-02");
  const ref = own(db.collection("expenses").doc(`${prefix}-manual`));
  await ref.set({ workspaceId: WORKSPACE_ID, totalValue: 10, description: "Compra avulsa", status: "pending" });
  await assert.rejects(
    classifyCashWithdrawal(id, { action: "link", sourceId: source.sourceId, fingerprint: source.fingerprint, existingExpenseId: ref.id }, context),
    rejectedCode("LINK_DISABLED"),
  );
  assert.equal((await ref.get()).get("status"), "pending");
});
test("resync/reabertura não duplica; origem alterada exige correção e recertifica a contagem", async () => {
  const { id, source } = await setup("2035-08-03");
  const first = await classify(id, createInput(source));
  await finalizeCashClosure(id, actor);
  await upsertClosureFromPdv(built("2035-08-03", 2000), actor);
  assert.equal((await getCashClosure(id)).closure.pdvChangedAfterApproval, true);
  await reopenCashClosureWithDepositHandling({ authorizationContext: context, closureId: id, workspaceId: WORKSPACE_ID, reason: "Conferir origem alterada", actor, operatorId: "op" });
  const updated = await getCashClosure(id);
  assert.equal(updated.lines[0].metadata.withdrawalCents, 2000);
  assert.equal(updated.lines[0].countedCents, 9000);
  assert.equal(updated.closure.pdvChangedAfterApproval, true);
  await assert.rejects(finalizeCashClosure(id, actor), rejectedCode("CLASSIFICATION_REQUIRED"));
  await classify(id, { action: "unlink", sourceId: source.sourceId, reason: "Valor corrigido pelo PDV" });
  assert.equal((await db.collection("expenses").doc(first.classification.expenseId).get()).data().status, "cancelled");
  const changed = (await listWithdrawalClassifications(id, context)).sources[0];
  await assert.rejects(classify(id, createInput(changed)), rejectedCode("REASON_REQUIRED"));
  const replacement = await classify(id, { ...createInput(changed), reason: "Valor corrigido pelo PDV" });
  assert.notEqual(replacement.classification.expenseId, first.classification.expenseId);
  const current = await getCashClosure(id);
  await saveCashClosureDraft(id, [{ id: current.lines[0].id, reportedCents: 8000, countedCents: 8000 }], actor, { editReported: true, editCounted: true });
  await finalizeCashClosure(id, actor);
  assert.equal((await getCashClosure(id)).closure.pdvChangedAfterApproval, false);
  await upsertClosureFromPdv(built("2035-08-03", 2000), actor);
  assert.equal((await classify(id, { ...createInput(changed), reason: "Retry" })).idempotent, true);
});

test("dois operadores recertificam fonte nova antes de liberar as diferenças da DRE", async () => {
  const date = "2035-08-08";
  function twoOperators(amount) {
    const payload = built(date, 0);
    payload.lines = ["op", "op2"].map(operatorId => ({ ...payload.lines[0], operatorId, operatorName: operatorId,
      expectedAmountCents: amount, pdvSales: { version: 1, amountCents: amount },
      metadata: { ...payload.lines[0].metadata, grossCashCents: amount } }));
    return { ...payload, operatorCount: 2, expectedTotalCents: amount * 2, expectedByChannelCents: { cash: amount * 2 }, pdvSales: { version: 1, amountCents: amount * 2 } };
  }
  const result = await upsertClosureFromPdv(twoOperators(10000), actor), id = result.closure.id;
  own(db.collection("cashClosures").doc(id));
  const initial = await getCashClosure(id);
  await saveCashClosureDraft(id, initial.lines.map(line => ({ id: line.id, reportedCents: 10000, countedCents: 10000 })), actor, { editReported: true, editCounted: true });
  await finalizeCashClosure(id, actor);
  await upsertClosureFromPdv(twoOperators(11000), actor);
  assert.equal((await getCashClosure(id)).closure.pdvChangedAfterApproval, true);
  for (const operatorId of ["op", "op2"]) {
    await reopenCashClosureWithDepositHandling({ authorizationContext: context, closureId: id, workspaceId: WORKSPACE_ID, reason: "Revisão da fonte", actor, operatorId });
    const current = await getCashClosure(id), line = current.lines.find(row => row.operatorId === operatorId);
    assert.equal(current.closure.pdvSales.amountCents, operatorId === "op" ? 21000 : 22000);
    assert.equal(line.pdvSales.amountCents, 11000);
    await saveCashClosureDraft(id, [{ id: line.id, reportedCents: 11000, countedCents: 11000 }], actor, { editReported: true, editCounted: true });
    await finalizeCashClosureOperator(id, operatorId, actor, { legacyImmediateAllocation: true });
    assert.equal((await getCashClosure(id)).closure.pdvChangedAfterApproval, operatorId === "op");
  }
});

test("scope, permissões, conta-grupo, centro compartilhado e PDV sem identidade são barrados", async () => {
  const { id, source } = await setup("2035-08-04");
  await assert.rejects(classify(id, createInput(source), { ...context, workspace_id: "foreign" }), rejectedCode("WORKSPACE"));
  await assert.rejects(classify(id, createInput(source), { ...context, isDefaultAdmin: false }), rejectedCode("FORBIDDEN"));
  const group = own(db.collection("accounts").doc(`${prefix}-group`));
  const child = own(db.collection("accounts").doc(`${prefix}-child`));
  await group.set({ name: "Grupo", active: true, isGroup: false, dre_position: "despesas_operacionais" });
  await child.set({ parentId: group.id });
  await assert.rejects(classify(id, { ...createInput(source), accountPlanId: group.id }), rejectedCode("ACCOUNT_INVALID"));
  const center = own(db.collection("resultCenters").doc(`${prefix}-shared`));
  await center.set({ active: true, name: "Compartilhado", unitIds: [unit, "foreign"] });
  await assert.rejects(classify(id, { ...createInput(source), resultCenterId: center.id }), rejectedCode("CENTER_INVALID"));
  const unverified = built("2035-08-04");
  delete unverified.lines[0].metadata.cashMovements[0].identitySource;
  await upsertClosureFromPdv(unverified, actor);
  await assert.rejects(classify(id, createInput(source)), rejectedCode("IDENTITY_UNVERIFIED"));
});

test("aceita insumo de composição fora da DRE e mantém outras contas patrimoniais bloqueadas", async () => {
  const stock = await setup("2035-08-09");
  assert.equal(stock.source.pdvReason, "Compra de limão");
  const result = await classify(stock.id, { ...createInput(stock.source), accountPlanId: stockAccountId, description: stock.source.pdvReason });
  assert.equal(result.classification.accountPlanId, stockAccountId);
  assert.equal((await db.collection("expenses").doc(result.classification.expenseId).get()).data().accountPlan, stockAccountId);

  const unrelated = await setup("2035-08-10");
  await assert.rejects(
    classify(unrelated.id, { ...createInput(unrelated.source), accountPlanId: patrimonialAccountId }),
    rejectedCode("ACCOUNT_INVALID"),
  );
});

test("sem sangrias permite finalizar; contagem alterada revalida autorização sênior na transação", async () => {
  const { id } = await setup("2035-08-05", 0);
  const current = await getCashClosure(id);
  await saveCashClosureDraft(id, [{ id: current.lines[0].id, reportedCents: 7000, countedCents: 7000, note: "Falta", reportedNote: "Falta" }], actor, { editReported: true, editCounted: true });
  const restricted = { ...context, isDefaultAdmin: false, userDoc: { ...context.userDoc, unitAccessScope: "all" }, permissions: { financial: { view: true, cashClosures: { approve: true } } } };
  await assert.rejects(finalizeCashClosureOperator(id, "op", actor, { legacyImmediateAllocation: true, authorizationContext: restricted }), /perfil sênior/);
  await finalizeCashClosure(id, actor);
  assert.equal((await getCashClosure(id)).closure.status, "approved");
});

test("sangria retirada pelo PDV exige desfazer a despesa, mesmo quando a linha contada é preservada", async () => {
  const { id, source } = await setup("2035-08-06");
  const first = await classify(id, createInput(source));
  const removed = built("2035-08-06", 0, { lines: [], expectedTotalCents: 0, expectedByChannelCents: {}, operatorCount: 0, pdvSales: { version: 1, amountCents: 0 } });
  await upsertClosureFromPdv(removed, actor);
  assert.equal((await listWithdrawalClassifications(id, context)).sources.length, 0);
  await assert.rejects(finalizeCashClosure(id, actor), rejectedCode("ORPHAN_CLASSIFICATION"));
  await classify(id, { action: "unlink", sourceId: source.sourceId, reason: "Sangria cancelada no PDV" });
  assert.equal((await db.collection("expenses").doc(first.classification.expenseId).get()).data().status, "cancelled");
  await upsertClosureFromPdv(built("2035-08-06"), actor);
  assert.equal((await listWithdrawalClassifications(id, context)).sources.length, 1);
}); // cash-withdrawal-classification integration coverage

const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const { operatorPdvSourceHash } = await import("../../src/features/financial/cash-closures/operator-source-review.server.ts");

function collected(date, sales) {
  return buildCashClosureFromPdv(sales.map(([operatorId, cents]) => ({
    codcupom: operatorId, usuariorecebimento_id: operatorId, terminal_id: "T",
    dtrecebimento: `${date}T15:00:00`, valortotal: cents / 100,
    formaPgtos: [{ nome: "DINHEIRO", valortotal: cents / 100 }],
  })), { workspaceId: WORKSPACE_ID, kioskId: unit, kioskName: "Unidade teste", pdvFilialId: "101", date, movementDates: [date] });
}

async function approvedCollection(date) {
  const initial = await upsertClosureFromPdv(collected(date, [[42, 10000], [43, 10000]]), actor);
  const id = initial.closure.id;
  const root = own(db.collection("cashClosures").doc(id));
  await saveCashClosureDraft(id, initial.lines.map(line => ({ id: line.id, reportedCents: 10000, countedCents: 10000,
    note: "Contagem independente registrada" })), actor, { editReported: true, editCounted: true });
  await finalizeCashClosure(id, actor);
  return { id, root };
}

test("POST reabre e atualiza um único operador com a permissão de reabertura", async () => {
  const date = "2035-08-16", { id, root } = await approvedCollection(date);
  const { dbAdmin: main, authAdmin } = await import("../../src/lib/firebase-admin.ts");
  const { POST } = await import("../../src/app/api/financial/cash-closures/[closureId]/reopen/route.ts");
  const { POST: approve } = await import("../../src/app/api/financial/cash-closures/[closureId]/finalize/route.ts");
  const { GET: read } = await import("../../src/app/api/financial/cash-closures/[closureId]/route.ts");
  const { NextRequest } = await import("next/server");
  const originalFetch = globalThis.fetch;
  const uid = `${prefix}-reopen-post`, email = `${uid}@example.test`, password = "demo-pdv-reopen";
  const profile = main.collection("profiles").doc(uid), user = main.collection("users").doc(uid);
  await authAdmin.createUser({ uid, email, password });
  try {
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await profile.set({ permissions: { financial: { view: true, cashClosures: { view: true, reopen: true, approve: true, resync: false } } } });
    await user.set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: "selected", unitAccessUnitIds: ["outra-unidade"], profileCompliance: { status: "complete", policyVersion: 1 } });
    const signed = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
    assert.equal(signed.status, 200);
    const { idToken } = await signed.json();
    const reopen = () => POST(new NextRequest(`http://localhost/api/financial/cash-closures/${id}/reopen`, {
      method: "POST", headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ operatorId: "43", reason: "Nova versão do PDV" }),
    }), { params: Promise.resolve({ closureId: id }) });
    const otherRef = root.collection("cashClosureOperators").doc("42");
    const otherBefore = (await otherRef.get()).data();
    await upsertClosureFromPdv(collected(date, [[42, 10000], [43, 11000]]), actor);
    assert.equal((await reopen()).status, 403);
    assert.equal((await root.collection("lines").doc("43_cash").get()).get("pdvSales.amountCents"), 10000);
    await user.update({ unitAccessUnitIds: [unit] });
    let pdvRequests = 0;
    globalThis.fetch = (input, init) => {
      if (new URL(input instanceof Request ? input.url : String(input)).origin === "https://api.tabletcloud.com.br") {
        pdvRequests++;
        throw new Error("unexpected PDV provider request");
      }
      return originalFetch(input, init);
    };
    const response = await reopen();
    assert.equal(response.status, 200);
    assert.equal(pdvRequests, 0);
    const result = await response.json();
    assert.equal(result.closure.pdvSales.amountCents, 21000);
    assert.equal(result.closure.pdvChangedAfterApproval, true);
    assert.equal(JSON.stringify(result).includes("projection"), false);
    const applied = (await root.collection("lines").doc("43_cash").get()).data();
    assert.equal(applied.countedCents, 10000);
    assert.equal(applied.countedBy, actor.userId);
    assert.equal(applied.note, "Contagem independente registrada");
    assert.deepEqual((await otherRef.get()).data(), otherBefore);
    const credentials = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
    const readRoute = () => read(new NextRequest(`http://localhost/api/financial/cash-closures/${id}`, { headers: credentials }),
      { params: Promise.resolve({ closureId: id }) });
    const displayed = await readRoute();
    assert.equal(displayed.status, 200);
    const previousVersion = (await displayed.json()).operators.find(operator => operator.operatorId === "43").pdvApprovalSourceVersion;
    assert.match(previousVersion, /^[a-f0-9]{64}$/);
    await upsertClosureFromPdv(collected(date, [[42, 10000], [43, 12000]]), actor);
    const newer = await readRoute();
    const currentVersion = (await newer.json()).operators.find(operator => operator.operatorId === "43").pdvApprovalSourceVersion;
    assert.match(currentVersion, /^[a-f0-9]{64}$/);
    assert.notEqual(previousVersion, currentVersion);
    for (const version of [undefined, previousVersion]) {
      const denied = await approve(new NextRequest(`http://localhost/api/financial/cash-closures/${id}/finalize`, {
        method: "POST", headers: credentials, body: JSON.stringify({ operatorId: "43", pdvApprovalSourceVersion: version }),
      }), { params: Promise.resolve({ closureId: id }) });
      assert.equal(denied.status, 409);
      assert.equal((await denied.json()).error.code, "CASH_CLOSURE_PDV_SOURCE_REVIEW_REQUIRED");
    }
    assert.equal((await root.collection("cashClosureOperators").doc("43").get()).get("status"), "reopened");
  } finally {
    globalThis.fetch = originalFetch;
    await Promise.all([authAdmin.deleteUser(uid), profile.delete(), user.delete()]);
    const logs = await db.collection("cashClosureAuditLogs").where("userId", "==", uid).limit(25).get();
    await Promise.all(logs.docs.map(row => row.ref.delete()));
  }
});

test("operador removido e projeção com filial divergente ficam pendentes até uma fonte válida", async () => {
  const date = "2035-08-17", { id, root } = await approvedCollection(date);
  const reopen = operatorId => reopenCashClosureWithDepositHandling({ workspaceId: WORKSPACE_ID, closureId: id,
    operatorId, reason: "Conferir nova origem", actor, authorizationContext: context });
  const blocked = error => error.code === "CASH_CLOSURE_PDV_SOURCE_REVIEW_REQUIRED";
  await upsertClosureFromPdv(collected(date, [[42, 11000]]), actor);
  const candidate = root.collection("pdvOperatorReviewSources").doc("42");
  assert.equal((await candidate.get()).exists, true);
  await candidate.update({ "projection.pdvFilialId": "999" });
  await reopen("42");
  await reopen("43");
  const unresolved = await getCashClosure(id);
  assert.deepEqual(unresolved.lines.map(line => line.pdvSales.amountCents), [10000, 10000]);
  assert.equal(unresolved.closure.pdvChangedAfterApproval, true);
  for (const operatorId of ["42", "43"]) {
    await assert.rejects(finalizeCashClosureOperator(id, operatorId, actor, { legacyImmediateAllocation: true }), blocked);
  }
  await upsertClosureFromPdv(collected(date, [[42, 11000], [43, 11000]]), actor);
  const recovered = await getCashClosure(id);
  assert.equal(recovered.closure.pdvSales.amountCents, 22000);
  await finalizeCashClosureOperator(id, "43", actor, { legacyImmediateAllocation: true });
  assert.equal((await getCashClosure(id)).closure.pdvChangedAfterApproval, true);
  await finalizeCashClosureOperator(id, "42", actor, { legacyImmediateAllocation: true });
  assert.equal((await getCashClosure(id)).closure.pdvChangedAfterApproval, false);
});

test("uma observação atrasada ou aprovação de versão anterior não substitui a origem mais nova", async () => {
  const date = "2035-08-18", { id, root } = await approvedCollection(date);
  const upsert = (sales, observedAt) => upsertClosureFromPdv(collected(date, sales), actor, { observedAt });
  await upsert([[42, 11000], [43, 11000]], "2035-08-19T10:00:00.000Z");
  const reopen = operatorId => reopenCashClosureWithDepositHandling({ workspaceId: WORKSPACE_ID, closureId: id,
    operatorId, reason: "Conferir a versão recente", actor, authorizationContext: context });
  await reopen("43"); await reopen("42");
  const current = await getCashClosure(id);
  const previousHash = operatorPdvSourceHash(current.lines, "42");
  await upsert([[42, 12000], [43, 11000]], "2035-08-19T12:00:00.000Z");
  const stale = await upsert([[42, 11100], [43, 11000]], "2035-08-19T11:00:00.000Z");
  assert.equal(stale.didImport, false);
  const outcomes = await Promise.allSettled([
    finalizeCashClosureOperator(id, "42", actor, { legacyImmediateAllocation: true, expectedPdvOperatorSourceHash: previousHash }),
    finalizeCashClosureOperator(id, "43", actor, { legacyImmediateAllocation: true, expectedPdvOperatorSourceHash: operatorPdvSourceHash(current.lines, "43") }),
  ]);
  assert.equal(outcomes[0].status, "rejected");
  assert.equal(outcomes[0].reason.code, "CASH_CLOSURE_PDV_SOURCE_REVIEW_REQUIRED");
  assert.equal(outcomes[1].status, "fulfilled");
  assert.equal((await root.get()).get("pdvChangedAfterApproval"), true);
  const approved = (await root.collection("cashClosureOperators").doc("43").get()).data();
  await finalizeCashClosureOperator(id, "42", actor, { legacyImmediateAllocation: true });
  assert.equal((await root.get()).get("pdvSales.amountCents"), 23000);
  assert.equal((await root.get()).get("pdvChangedAfterApproval"), false);
  assert.deepEqual((await root.collection("cashClosureOperators").doc("43").get()).data(), approved);
});

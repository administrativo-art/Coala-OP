import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: main, authAdmin } = await import("../../src/lib/firebase-admin.ts");
const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const { upsertClosureFromPdv, saveCashClosureDraft, getCashClosure, applyStoneCashDay, finalizeCashClosureOperator } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { collectStoneCashDay } = await import("../../src/features/financial/cash-closures/stone-cash-service.server.ts");
const { saveDailySalesReview } = await import("../../src/features/financial/sales-reconciliation/review-state.server.ts");
const { dailySalesReviewIdentityId } = await import("../../src/features/financial/sales-reconciliation/review-state.ts");
const { POST } = await import("../../src/app/api/financial/cash-closures/stone-counts/route.ts");
const { PATCH } = await import("../../src/app/api/financial/cash-closures/[closureId]/route.ts");
const { createCashCountingSession, cancelCashCountingSession } = await import("../../src/features/financial/cash-counting-sessions/repository.server.ts");
const date = "2026-11-28", kioskId = "stone-cash-demo", id = `${kioskId}_${date}`, workspace = "coala";
const actor = { userId: "stone-cash-admin", userName: "Demo" };
const context = { decoded: { uid: actor.userId }, userDoc: {}, workspace_id: workspace, isDefaultAdmin: true, permissions: {} };
const requestBody = { kioskId, mappingId: "stone-cash-mapping", stoneCode: "123", referenceDate: date };
const reviewId = dailySalesReviewIdentityId({ ...requestBody, workspaceId: workspace });
const coupons = [
  { codcupom: "1", usuariorecebimento_id: "42", terminal_id: "TERM-1", dtrecebimento: `${date}T16:00:00`, valortotal: "90.00",
    formaPgtos: [{ nome: "DINHEIRO", valortotal: "80.00" }, { nome: "CARTAO DEBITO", valortotal: "10.00", detalhes: [{ nsu: "stone-1", subadquirente: "STONE" }] }] },
  { codcupom: "2", usuariorecebimento_id: "99", dtrecebimento: `${date}T16:01:00`, valortotal: "10.00", formaPgtos: [{ nome: "DINHEIRO", valortotal: "10.00" }] },
];
const native = [{ codigo: 901, codloja: 101, codusuario: 42, terminal_id: "TERM-1", dt_inicial: `${date}T10:00:00`, dt_final: `${date}T22:00:00`,
  itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorinformado: 120, valorpdv: 132, diferenca: -12 },
    { codformapgto: 2, descricaoformapgto: "CARTAO DEBITO", valorinformado: 0, valorpdv: 10, diferenca: -10 }] }];
const xml = `<Conciliation><Header><StoneCode>123</StoneCode><ReferenceDate>20261128</ReferenceDate><LayoutVersion>2.2</LayoutVersion><FileId>stone-cash-file</FileId><GenerationDateTime>20261129050001</GenerationDateTime></Header><FinancialTransactions><Transaction><Events><Captures>1</Captures><Payments>0</Payments><Cancellations>0</Cancellations><CancellationCharges>0</CancellationCharges><Chargebacks>0</Chargebacks><ChargebackRefunds>0</ChargebackRefunds></Events><AcquirerTransactionKey>stone-1</AcquirerTransactionKey><CaptureLocalDateTime>20261128160000</CaptureLocalDateTime><AccountType>1</AccountType><CapturedAmount>10.00</CapturedAmount><AuthorizationCurrencyCode>986</AuthorizationCurrencyCode></Transaction></FinancialTransactions><FinancialTransactionsAccounts></FinancialTransactionsAccounts></Conciliation>`;
const originalFetch = globalThis.fetch;
const env = { PDVLEGAL_COD_EMPRESA: "demo", PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo", PDVLEGAL_PASSWORD: "demo", STONE_CONCILIATION_API_KEY: "demo", STONE_CONCILIATION_DOCUMENT: "" };
const previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
const calls = [];
const tokens = [];
const parent = db.collection("cashClosures").doc(id);
async function rawState() {
  const [head, lines, operators, audits] = await Promise.all([parent.get(), parent.collection("lines").limit(351).get(), parent.collection("cashClosureOperators").limit(51).get(),
    db.collection("cashClosureAuditLogs").where("closureId", "==", id).limit(100).get()]);
  return { head: head.data(), lines: lines.docs.map(row => row.data()), operators: operators.docs.map(row => row.data()), auditCount: audits.size };
}
const collect = () => collectStoneCashDay(requestBody, context, AbortSignal.timeout(30_000));
const http = (token, body) => POST(new NextRequest("http://localhost/api/financial/cash-closures/stone-counts", {
  method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
}), {});
test.before(async () => {
  Object.assign(process.env, env);
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.tabletcloud.com.br")) {
      calls.push(url);
      if (url.endsWith("/token")) return Response.json({ access_token: "demo-provider-token" });
      if (url.includes("/cupom/get/")) return Response.json(coupons);
      assert.equal(url, `https://api.tabletcloud.com.br/conferenciacaixa/get/${date}/${date}/101`);
      return Response.json(native);
    }
    if (url.startsWith("https://conciliation.stone.com.br/")) { calls.push(url); return new Response(xml); }
    return originalFetch(input, init);
  };
  for (const [uid, admin] of [[actor.userId, true], ["stone-cash-restricted", false]]) {
    const email = `${uid}@example.test`, password = "demo-stone-password";
    await authAdmin.createUser({ uid, email, password });
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await main.collection("profiles").doc(uid).set({ isDefaultAdmin: admin, permissions: { financial: { view: true, cashClosures: { view: true, approve: true, resync: true } } } });
    await main.collection("users").doc(uid).set({ username: "Demo", email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: "selected", unitAccessUnitIds: ["different-unit"], profileCompliance: { status: "complete", policyVersion: 1 } });
    const response = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }),
    }); tokens.push((await response.json()).idToken);
  }
  await main.collection("kiosks").doc(kioskId).set({ workspaceId: workspace, name: "Demo", pdvFilialId: "101" });
  await db.collection("bankAccounts").doc("stone-cash-account").set({ workspaceId: workspace });
});
test.beforeEach(async () => {
  native[0].itens[1].valorpdv = 10;
  await db.recursiveDelete(parent);
  await db.recursiveDelete(db.collection("dailySalesReviews").doc(reviewId));
  await db.collection("stoneMerchantMappings").doc(requestBody.mappingId).set({ workspaceId: workspace, kioskId,
    accountId: "stone-cash-account", stoneCodes: ["123"], terminalIds: [], status: "active", validFrom: "2026-01-01", revision: 1 });
  await upsertClosureFromPdv(buildCashClosureFromPdv(coupons, { workspaceId: workspace, kioskId, kioskName: "Demo", pdvFilialId: "101", date }), actor);
  await saveCashClosureDraft(id, [{ id: "42_cash", reportedCents: 8000, countedCents: 8100 }, { id: "99_cash", reportedCents: 1000, countedCents: 1000 }], actor, { editReported: true, editCounted: true });
  await finalizeCashClosureOperator(id, "99", actor, { legacyImmediateAllocation: true, authorizationContext: context });
  const source = await collect();
  await saveDailySalesReview(source.result, actor.userId);
  calls.length = 0;
});
test.after(async () => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await db.recursiveDelete(parent);
  for (const name of ["dailySalesReviews", "dailySalesReviewSnapshots"]) await db.recursiveDelete(db.collection(name).doc(reviewId));
  await db.collection("stoneMerchantMappings").doc(requestBody.mappingId).delete();
  await db.collection("bankAccounts").doc("stone-cash-account").delete();
  await main.collection("kiosks").doc(kioskId).delete();
  for (const uid of [actor.userId, "stone-cash-restricted"]) { await authAdmin.deleteUser(uid); await main.collection("profiles").doc(uid).delete(); await main.collection("users").doc(uid).delete(); }
});

test("HTTP preview is read-only; apply derives gross, keeps human/approved/declared zero and is idempotent", async () => {
  const before = await rawState();
  assert.equal((await http(null, { ...requestBody, action: "preview" })).status, 401);
  assert.equal((await http(tokens[1], { ...requestBody, action: "preview" })).status, 403);
  assert.equal((await http(tokens[0], { ...requestBody, action: "apply", previewHash: "a".repeat(64), countedCents: 1000 })).status, 400);
  const previewResponse = await http(tokens[0], { ...requestBody, action: "preview" });
  assert.equal(previewResponse.status, 200);
  const { preview } = await previewResponse.json();
  assert.equal(preview.rows.find(row => row.channel === "debit_card").status, "eligible");
  assert.equal(calls.length, 4); // one PDV token, two fixed GETs, one Stone XML
  assert.deepEqual(await rawState(), before);
  const response = await http(tokens[0], { ...requestBody, action: "apply", previewHash: preview.previewHash });
  assert.equal(response.status, 200); assert.equal((await response.json()).changed, true);
  const after = await rawState(), card = after.lines.find(line => line.id === "42_debit_card");
  assert.equal(card.expectedCents, 1000); assert.equal(card.reportedCents, 0); assert.equal(card.countedCents, 1000);
  assert.equal(card.countedBy, "system:stone-cash-proof"); assert.equal(card.stoneCountProof.status, "valid");
  for (const field of ["countedCents", "countedBy", "countedAt"]) assert.deepEqual(after.lines.find(line => line.id === "42_cash")[field], before.lines.find(line => line.id === "42_cash")[field]);
  assert.deepEqual(after.operators.find(op => op.operatorId === "99"), before.operators.find(op => op.operatorId === "99"));
  assert.deepEqual(after.lines.find(line => line.id === "99_cash"), before.lines.find(line => line.id === "99_cash"));
  assert.equal(after.head.pdvChangedAfterApproval, before.head.pdvChangedAfterApproval);
  for (const field of ["cashDeposit", "finalizedCountedCashCents", "finalizedCountedTotalCents", "finalizedCashDifferences"]) assert.deepEqual(after.head[field], before.head[field]);
  const again = await http(tokens[0], { ...requestBody, action: "apply", previewHash: preview.previewHash });
  assert.equal(again.status, 200); assert.equal((await again.json()).changed, false);
  assert.deepEqual(await rawState(), after);
  assert.equal((await parent.collection("operators").limit(1).get()).empty, true);
  const patch = body => PATCH(new NextRequest(`http://localhost/api/financial/cash-closures/${id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens[0]}` }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ closureId: id }) });
  assert.equal((await patch({ lines: [{ id: card.id, countedCents: 1000, stoneCountProof: card.stoneCountProof }] })).status, 400);
  assert.equal((await patch({ lines: [{ id: card.id, countedCents: 1000, manualOverride: true }] })).status, 409);
  await assert.rejects(saveCashClosureDraft(id, [{ id: card.id, countedCents: 1000, manualOverride: true }], actor,
    { editReported: true, editCounted: false }), error => error.code === "CASH_STONE_MANUAL_FORBIDDEN");
  const session = await createCashCountingSession({ workspaceId: workspace, units: [{ id: kioskId, name: "Demo" }], actor });
  try {
    const manual = await patch({ countingSessionId: session.id, lines: [{ id: card.id, countedCents: 1000, manualOverride: true }] });
    assert.equal(manual.status, 200);
    const saved = (await parent.collection("lines").doc(card.id).get()).data();
    assert.equal(saved.countedBy, actor.userId); assert.equal(saved.countedCents, 1000);
    assert.equal(saved.reportedCents, 0); assert.equal(saved.expectedCents, 1000);
    assert.equal(saved.stoneCountProof.status, "stale"); assert.equal(saved.stoneCountProof.staleReason, "manual_count");
    const history = await db.collection("cashClosureAuditLogs").where("closureId", "==", id).where("action", "==", "stone_count_overridden").limit(10).get();
    assert.equal(history.size, 1); assert.equal(history.docs[0].get("userId"), actor.userId);
  } finally {
    await cancelCashCountingSession({ workspaceId: workspace, sessionId: session.id, reason: "Limpar sessão demo do teste", actor });
    await db.recursiveDelete(db.collection("cashCountingSessions").doc(session.id));
  }
});

test("human count racing collection is a transaction conflict and is never overwritten", async () => {
  const collected = await collect();
  await parent.collection("lines").doc("42_debit_card").update({ countedCents: 777, countedBy: "human-race", countedAt: "2026-12-12T23:00:00Z" });
  const before = await rawState();
  await assert.rejects(applyStoneCashDay(collected, collected.prepared.preview.previewHash, context), error => error.code === "CASH_STONE_SOURCE_CHANGED");
  assert.deepEqual(await rawState(), before);
});

test("canonical approval and source review/mapping races reject apply without touching approval", async () => {
  let collected = await collect();
  await finalizeCashClosureOperator(id, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context });
  const before = await rawState();
  await assert.rejects(applyStoneCashDay(collected, collected.prepared.preview.previewHash, context), error => error.code === "CASH_STONE_SOURCE_CHANGED");
  assert.deepEqual(await rawState(), before);
  collected = await collect();
  assert.equal(collected.prepared.targets.length, 0);
  await db.collection("dailySalesReviews").doc(reviewId).update({ revision: 99 });
  await assert.rejects(applyStoneCashDay(collected, collected.prepared.preview.previewHash, context), error => error.code === "CASH_STONE_SOURCE_CHANGED");
});

test("review mismatch remains pending; wrong workspace and mapping mutation cannot apply", async () => {
  await db.collection("dailySalesReviews").doc(reviewId).update({ sourceFingerprint: "a".repeat(64) });
  const mismatch = await collect();
  assert.equal(mismatch.prepared.targets.length, 0);
  assert.equal(mismatch.prepared.preview.rows[0].reason, "requires_review_collection");
  await saveDailySalesReview(mismatch.result, actor.userId);
  const source = await collect();
  await db.collection("stoneMerchantMappings").doc(requestBody.mappingId).update({ revision: 2 });
  const before = await rawState();
  await assert.rejects(applyStoneCashDay(source, source.prepared.preview.previewHash, context), error => error.code === "CASH_STONE_SOURCE_CHANGED");
  await assert.rejects(collectStoneCashDay(requestBody, { ...context, workspace_id: "other" }, AbortSignal.timeout(10_000)));
  assert.deepEqual(await rawState(), before);
});

test("native source change makes only the automatic open channel pending and retains the old proof", async () => {
  const first = await collect();
  await applyStoneCashDay(first, first.prepared.preview.previewHash, context);
  const before = await rawState(), old = before.lines.find(line => line.id === "42_debit_card");
  native[0].itens[1].valorpdv = 11;
  const changed = await collect();
  assert.equal(changed.prepared.targets.length, 0); assert.equal(changed.prepared.invalidations.length, 1);
  const result = await applyStoneCashDay(changed, changed.prepared.preview.previewHash, context);
  assert.deepEqual(result.invalidatedLineIds, ["42_debit_card"]);
  const after = await rawState(), line = after.lines.find(row => row.id === "42_debit_card");
  assert.equal(line.countedCents, null); assert.equal(line.countedBy, null); assert.equal(line.expectedCents, 1100);
  assert.equal(line.reportedCents, 0); assert.equal(line.stoneCountProof.status, "stale");
  assert.equal(line.stoneCountProof.evidenceHash, old.stoneCountProof.evidenceHash);
  assert.deepEqual(after.operators.find(op => op.operatorId === "99"), before.operators.find(op => op.operatorId === "99"));
  const again = await collect();
  assert.equal((await applyStoneCashDay(again, again.prepared.preview.previewHash, context)).changed, false);
  assert.deepEqual(await rawState(), after);
});

test("generic resync never invalidates an approved Stone count or rewrites its canonical approval", async () => {
  const first = await collect();
  await applyStoneCashDay(first, first.prepared.preview.previewHash, context);
  await finalizeCashClosureOperator(id, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context });
  const before = await rawState();
  const changed = structuredClone(coupons);
  changed[0].valortotal = "91.00"; changed[0].formaPgtos[1].valortotal = "11.00";
  await upsertClosureFromPdv(buildCashClosureFromPdv(changed, { workspaceId: workspace, kioskId, kioskName: "Demo", pdvFilialId: "101", date }), actor);
  const after = await rawState();
  assert.deepEqual(after.lines, before.lines);
  assert.deepEqual(after.operators.find(op => op.operatorId === "42"), before.operators.find(op => op.operatorId === "42"));
  const financial = op => Object.fromEntries(Object.entries(op).filter(([field]) => field !== "updatedAt"));
  assert.deepEqual(after.operators.map(financial), before.operators.map(financial)); // unrelated legacy resync may refresh its derived timestamp
  const read = await getCashClosure(id), line = read.lines.find(row => row.id === "42_debit_card");
  assert.equal(line.countedCents, 1000); assert.equal(line.countedBy, "system:stone-cash-proof");
  assert.equal(line.stoneCountProof.status, "valid"); assert.equal(read.closure.status, "approved");
});

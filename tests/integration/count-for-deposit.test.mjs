import assert from "node:assert/strict";
import test from "node:test";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: main, authAdmin } = await import("../../src/lib/firebase-admin.ts");
const sessions = await import("../../src/features/financial/cash-counting-sessions/repository.server.ts");
const { countKey } = await import("../../src/features/financial/cash-counting-sessions/deposit-source.server.ts");
const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const cash = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { reopenCashClosureWithDepositHandling } = await import("../../src/features/financial/cash-deposits/repository.server.ts");
const actor = { userId: "count-deposit-demo-actor", userName: "Demo" }, context = { workspace_id: "coala", decoded: { uid: actor.userId }, userDoc: { username: "Demo" }, permissions: {}, isDefaultAdmin: true };
const users = [], extraRefs = [], units = new Set(), ids = new Set(), date = "2026-12-12", originalFetch = globalThis.fetch;
const env = { PDVLEGAL_COD_EMPRESA: "demo", PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo", PDVLEGAL_PASSWORD: "demo", COUNT_FOR_DEPOSIT_WRITES_ENABLED: "true" };
const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
let providerCalls = 0;
let providerUsers = [{ codigo: 42, nome: "Demo operador", codFilial: 101, ativo: true }];
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== "https://api.tabletcloud.com.br") return originalFetch(input, init);
  providerCalls++;
  if (url.pathname.endsWith("/token")) return Response.json({ access_token: "demo" });
  if (url.pathname.endsWith("/usuariopdv/get")) return Response.json(providerUsers);
  const scope = url.pathname.match(/\/(conferenciacaixa|cupom)\/get\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})\/(\d+)$/);
  if (!scope) throw new Error("Unexpected mocked provider route");
  const [, endpoint, from, to, filial] = scope;
  assert.equal(from, to);
  const operators = providerUsers.filter(user => user.codFilial === Number(filial));
  if (endpoint === "cupom") return Response.json(operators.map(user => ({ codcupom: user.codigo,
    usuariorecebimento_id: user.codigo, terminal_id: "T", dtrecebimento: `${from}T15:00:00`,
    valortotal: 81, formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }] })));
  return Response.json(operators.map(user => ({ codigo: user.codigo, codloja: user.codFilial, codusuario: user.codigo,
    terminal_id: "T", dt_inicial: `${from}T12:00:00`, dt_final: `${from}T21:00:00`,
    itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 81, valorinformado: 81, diferenca: 0 }] })));
};
test.before(() => Object.assign(process.env, env));
async function setup(name, pdvFilialId = "101") {
  const unit = `count-deposit-${name}`; units.add(unit);
  await main.collection("kiosks").doc(unit).set({ name: "Demo", pdvFilialId }); // permitted default-workspace legacy
  const session = await sessions.createCashCountingSession({ workspaceId: "coala", units: [{ id: unit, name: "Demo" }], actor }); ids.add(session.id);
  return { unit, session, body: { kioskId: unit, refDate: date, operatorId: "42", countedCashCents: 8100 } };
}
test.after(async () => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  for (const ref of extraRefs) await db.recursiveDelete(ref);
  for (const uid of users) { await main.collection("users").doc(uid).delete(); await main.collection("profiles").doc(uid).delete(); await authAdmin.deleteUser(uid); }
  for (const id of ids) await db.recursiveDelete(db.collection("cashCountingSessions").doc(id));
  for (const unit of units) {
    await main.collection("kiosks").doc(unit).delete(); await db.recursiveDelete(db.collection("cashClosures").doc(`${unit}_${date}`));
    for (const collection of ["cashCountingOperatorKeys", "cashCountingSessionLocks", "cashClosureMonthlySummaries", "cashClosureUnitSummaries"]) {
      const rows = await db.collection(collection).where("kioskId", "==", unit).get(); for (const row of rows.docs) await db.recursiveDelete(row.ref);
    }
  }
  for (const collection of ["cashCountingSessionAuditLogs", "cashClosureAuditLogs"]) {
    const rows = await db.collection(collection).where(collection === "cashCountingSessionAuditLogs" ? "actorId" : "userId", "==", actor.userId).get();
    for (const row of rows.docs) await row.ref.delete();
  }
});

test("81 is immediately available without PDV daily closure, fund deduction or audit approval; empty differs from zero", async () => {
  const { unit, session, body } = await setup("simple");
  delete process.env.COUNT_FOR_DEPOSIT_WRITES_ENABLED;
  await assert.rejects(sessions.registerManualDepositCount(session.id, body, context), error => error.code === "DEPOSIT_COUNT_NOT_ENABLED");
  process.env.COUNT_FOR_DEPOSIT_WRITES_ENABLED = "true";
  for (const value of [null, undefined, "", 81.5, -1]) await assert.rejects(sessions.registerManualDepositCount(session.id, { ...body, countedCashCents: value }, context), error => error.code === "DEPOSIT_COUNT_INPUT_INVALID");
  const result = await sessions.registerManualDepositCount(session.id, body, context);
  assert.equal(result.outcome, "registered"); assert.equal(result.record.source, "manual_deposit");
  assert.equal(result.record.countedBy, actor.userId); assert.equal(result.record.operatorNamespace, "pdvlegal.usuariopdv");
  assert.equal(result.record.countedCashCents, 8100); assert.equal(result.record.depositEligibleCents, 8100); assert.equal(result.record.closureId, null);
  assert.equal(result.session.depositEligibleCents, 8100); assert.equal((await db.collection("cashClosures").doc(`${unit}_${date}`).get()).exists, false);
  const retries = await Promise.all([sessions.registerManualDepositCount(session.id, body, context), sessions.registerManualDepositCount(session.id, body, context)]);
  assert.ok(retries.every(row => row.outcome === "existing")); assert.equal((await sessions.getCashCountingSessionSummary(session.id)).finalizedOperatorCount, 1);
  await assert.rejects(sessions.registerManualDepositCount(session.id, { ...body, countedCashCents: 8200 }, context), error => error.code === "DEPOSIT_COUNT_CORRECTION_REQUIRED");
  const zero = await sessions.registerManualDepositCount(session.id, { ...body, refDate: "2026-12-11", countedCashCents: 0 }, context);
  assert.equal(zero.record.depositEligibleCents, 0); assert.equal(zero.session.depositEligibleCents, 8100);
  assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" })).get()).get("version"), 1);
});

test("durable claim survives finishing and prevents a second session entitlement", async () => {
  const { unit, session, body } = await setup("cross-session");
  const first = await sessions.registerManualDepositCount(session.id, body, context);
  await sessions.finishCashCountingSession({ workspaceId: "coala", sessionId: session.id, actor });
  const second = await sessions.createCashCountingSession({ workspaceId: "coala", units: [{ id: unit, name: "Demo" }], actor }); ids.add(second.id);
  const calls = providerCalls;
  const retry = await sessions.registerManualDepositCount(second.id, body, context);
  assert.equal(retry.outcome, "existing"); assert.equal(retry.record.id, first.record.id); assert.equal(retry.record.sessionId, session.id);
  assert.equal(providerCalls, calls); assert.equal((await sessions.getCashCountingSessionSummary(second.id)).countedCashCents, 0);
});

test("correction is explicit CAS, keeps stable pagination timestamp and refuses any issued history", async () => {
  const { session, body } = await setup("correction"), result = await sessions.registerManualDepositCount(session.id, body, context);
  const corrected = await sessions.correctManualDepositCount(session.id, result.record.id, { expectedVersion: 1, countedCashCents: 8200, reason: "Recontagem humana" }, context);
  assert.equal(corrected.record.version, 2); assert.equal(corrected.record.finalizedAt, result.record.finalizedAt); assert.equal(corrected.session.depositEligibleCents, 8200);
  await assert.rejects(sessions.correctManualDepositCount(session.id, result.record.id, { expectedVersion: 1, countedCashCents: 8300, reason: "Corrida de versão" }, context), error => error.code === "DEPOSIT_COUNT_VERSION_CONFLICT");
  await sessions.finishCashCountingSession({ workspaceId: "coala", sessionId: session.id, actor });
  const composed = await sessions.confirmCashCountingSessionDenominations({ workspaceId: "coala", sessionId: session.id, entries: [{ valueCents: 2000, quantity: 4 }, { valueCents: 200, quantity: 1 }], actor });
  const batchId = composed.batchIds?.[0] ?? composed.session?.batchIds?.[0]; assert.ok(batchId); extraRefs.push(db.collection("cashDepositBatches").doc(batchId));
  await db.collection("cashDepositBatches").doc(batchId).update({ status: "issuing", bankWarning: "emissão incerta" });
  await assert.rejects(sessions.correctManualDepositCount(session.id, result.record.id, { expectedVersion: 2, countedCashCents: 8300, reason: "Correção após tentativa" }, context), /boleto emitido/);
  assert.equal((await db.collection("cashCountingSessions").doc(session.id).collection("operators").doc(result.record.id).get()).get("countedCashCents"), 8200);
});

test("late import and audit approve/reopen do not allocate, detach or change the frozen count", async () => {
  const { unit, session, body } = await setup("late"), result = await sessions.registerManualDepositCount(session.id, body, context);
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 42, terminal_id: "T", dtrecebimento: `${date}T15:00:00`, valortotal: 92, formaPgtos: [{ nome: "DINHEIRO", valortotal: 92 }] }], { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
  await cash.upsertClosureFromPdv(built, actor);
  await sessions.finishCashCountingSession({ workspaceId: "coala", sessionId: session.id, actor });
  const composed = await sessions.confirmCashCountingSessionDenominations({ workspaceId: "coala", sessionId: session.id, actor,
    entries: [{ valueCents: 2000, quantity: 4 }, { valueCents: 100, quantity: 1 }] });
  const batchId = composed.batchIds?.[0] ?? composed.session?.batchIds?.[0]; assert.ok(batchId);
  const batch = db.collection("cashDepositBatches").doc(batchId); extraRefs.push(batch);
  await batch.update({ status: "paid", interCobrancaId: "count-deposit-paid", interCobrancaIds: ["count-deposit-paid"], ledgerTransactionId: "count-deposit-ledger", issuedAt: date, paidAt: date });
  const id = `${unit}_${date}`, rawCount = (await db.collection("cashCountingSessions").doc(session.id).collection("operators").doc(result.record.id).get()).data();
  const rawSession = (await db.collection("cashCountingSessions").doc(session.id).get()).data(), paidBatch = (await batch.get()).data();
  const data = await cash.getCashClosure(id, { includeIndependent: true, authorizationContext: context }); assert.equal(data.lines[0].countedCents, 8100); assert.equal(data.lines[0].countedBy, actor.userId);
  await cash.saveCashClosureDraft(id, [{ id: "42_cash", reportedCents: 8000 }], actor, { editReported: true, editCounted: false, authorizationContext: context });
  await assert.rejects(cash.finalizeCashClosureOperator(id, "42", actor, { independentCount: true, authorizationContext: context, depositCountReference: { key: result.record.id, version: 2 } }), error => error.code === "DEPOSIT_COUNT_VERSION_CONFLICT");
  await cash.finalizeCashClosureOperator(id, "42", actor, { independentCount: true, authorizationContext: context, depositCountReference: { key: result.record.id, version: 1 } });
  await reopenCashClosureWithDepositHandling({ authorizationContext: context, workspaceId: "coala", closureId: id, operatorId: "42", reason: "Auditoria posterior", actor });
  assert.deepEqual((await db.collection("cashCountingSessions").doc(session.id).get()).data(), rawSession);
  assert.deepEqual((await db.collection("cashCountingSessions").doc(session.id).collection("operators").doc(result.record.id).get()).data(), rawCount);
  assert.deepEqual((await batch.get()).data(), paidBatch);
  assert.equal((await db.collection("cashDepositBatches").where("countingSessionId", "==", session.id).get()).size, 1);
});


test("concurrent first registrations create one record, claim, audit and aggregate increment", async () => {
  const { session, body } = await setup("race");
  const results = await Promise.all([sessions.registerManualDepositCount(session.id, body, context), sessions.registerManualDepositCount(session.id, body, context)]);
  assert.deepEqual(results.map(row => row.outcome).sort(), ["existing", "registered"]);
  const detail = await sessions.getCashCountingSession(session.id); assert.equal(detail.operators.length, 1); assert.equal(detail.session.depositEligibleCents, 8100);
  const audit = await db.collection("cashCountingSessionAuditLogs").where("sessionId", "==", session.id).get();
  assert.equal(audit.docs.filter(row => row.get("action") === "manual_count_registered").length, 1);
});

test("human legacy draft requires explicit fingerprint adoption; automatic data never supplies a human actor", async () => {
  const { unit, session, body } = await setup("draft");
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 42, dtrecebimento: `${date}T15:00:00`, valortotal: 92, formaPgtos: [{ nome: "DINHEIRO", valortotal: 92 }] }], { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
  const id = `${unit}_${date}`; await cash.upsertClosureFromPdv(built, actor);
  const ref = db.collection("cashClosures").doc(id).collection("lines").doc("42_cash"), stamp = "2026-12-12T21:00:00Z";
  await ref.update({ countedCents: 8100, countedBy: "previous-human", countedAt: stamp });
  await assert.rejects(sessions.registerManualDepositCount(session.id, body, context), error => error.code === "DEPOSIT_COUNT_DRAFT_ADOPTION_REQUIRED");
  const lookup = await sessions.lookupDepositCount({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" }, context);
  assert.equal(lookup.state, "human_draft");
  const registered = await sessions.registerManualDepositCount(session.id, { ...body, adoptDraft: { closureId: id, lineId: ref.id, fingerprint: lookup.draft.fingerprint } }, context);
  assert.equal(registered.record.countedBy, "previous-human"); assert.equal(registered.record.countedAt, stamp);
  const automatic = await setup("automatic");
  await cash.upsertClosureFromPdv({ ...built, kioskId: automatic.unit }, actor);
  await db.collection("cashClosures").doc(`${automatic.unit}_${date}`).collection("lines").doc("42_cash").update({ countedCents: 8100, countedBy: "system:pdv", countedAt: stamp });
  const actual = await sessions.registerManualDepositCount(automatic.session.id, automatic.body, context);
  assert.equal(actual.record.countedBy, actor.userId); assert.notEqual(actual.record.countedAt, stamp);
});

test("legacy pending/splits/uncertain session history with empty closureIds is never treated as free", async () => {
  for (const kind of ["pending_allocator", "split", "uncertain", "broken", "limit"]) {
    const { unit, session, body } = await setup(`legacy-${kind}`), closureId = `${unit}_${date}`;
    const ref = db.collection("cashClosures").doc(closureId);
    await ref.set({ workspaceId: "coala", kioskId: unit, date, status: "draft", cashDeposit: { status: "not_eligible" } });
    const op = ref.collection("cashClosureOperators").doc("42");
    if (kind === "pending_allocator") await op.set({ operatorId: "42", status: "approved", cashDeposit: { status: "not_allocated", allocationReason: "pending_allocator", eligibleCents: 8100 } });
    if (kind === "split") await op.set({ operatorId: "42", status: "approved", cashDeposit: { status: "allocated", manualSplitBatchIds: ["count-deposit-legacy-split"] } });
    if (kind === "split") { const batch = db.collection("cashDepositBatches").doc("count-deposit-legacy-split"); extraRefs.push(batch); await batch.set({ workspaceId: "coala", kioskId: unit, status: "issued", interCobrancaId: "count-deposit-legacy-bill" });
      const bill = db.collection("interCobrancas").doc("count-deposit-legacy-bill"); extraRefs.push(bill); await bill.set({ workspaceId: "coala", status: "issued" }); }
    if (["uncertain", "broken"].includes(kind)) {
      await op.set({ operatorId: "42", countingSessionId: `count-deposit-${kind}-old`, cashDeposit: { status: "allocated" } });
      const old = db.collection("cashCountingSessions").doc(`count-deposit-${kind}-old`); extraRefs.push(old);
      await old.set({ workspaceId: "coala", kioskIds: [unit], batchIds: [`count-deposit-${kind}-batch`] });
      if (kind === "uncertain") { const batch = db.collection("cashDepositBatches").doc("count-deposit-uncertain-batch"); extraRefs.push(batch); await batch.set({ workspaceId: "coala", kioskId: unit, status: "issuing", closureIds: [], dates: [], interCobrancaId: "count-deposit-uncertain-bill" });
        const bill = db.collection("interCobrancas").doc("count-deposit-uncertain-bill"); extraRefs.push(bill); await bill.set({ workspaceId: "coala", status: "requested", ledgerTransactionId: "count-deposit-old-ledger" });
        const ledger = db.collection("transactions").doc("count-deposit-old-ledger"); extraRefs.push(ledger); await ledger.set({ workspaceId: "coala", amount: 81 }); }
    }
    if (kind === "limit") {
      const batch = db.collection("cashDepositBatches").doc("count-deposit-limit-batch"); extraRefs.push(batch); await batch.set({ workspaceId: "coala" });
      const write = db.batch(); for (let i = 0; i < 101; i++) write.set(batch.collection("items").doc(`item-${i}`), { workspaceId: "coala", closureId, operatorId: "99" }); await write.commit();
    }
    await assert.rejects(sessions.registerManualDepositCount(session.id, body, context), error => String(error.code).startsWith("DEPOSIT_COUNT_LEGACY_"));
    assert.equal((await sessions.getCashCountingSessionSummary(session.id)).countedCashCents, 0);
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" })).get()).exists, false);
  }
});

test("rollout accepts October onward only, preserving August historical policy without new counts", async () => {
  const { session, body } = await setup("rollout");
  const before = await sessions.getCashCountingSession(session.id);
  for (const refDate of ["2026-08-03", "2026-09-30"]) for (const countedCashCents of [0, 8100]) {
    await assert.rejects(sessions.registerManualDepositCount(session.id, { ...body, refDate, countedCashCents }, context), error => error.code === "DEPOSIT_COUNT_INPUT_INVALID");
  }
  assert.deepEqual(await sessions.getCashCountingSession(session.id), before);
  const october = await sessions.registerManualDepositCount(session.id, { ...body, refDate: "2026-10-01" }, context);
  assert.equal(october.record.depositPolicy, "standard"); assert.equal(october.record.depositEligibleCents, 8100);
});

test("HTTP authorizes all session units before catalog and exposes the closed registration gate", async () => {
  const { NextRequest } = await import("next/server");
  const first = await setup("http-a"), other = `count-deposit-http-b`; units.add(other); await main.collection("kiosks").doc(other).set({ name: "DemoB", pdvFilialId: "101" });
  await db.collection("cashCountingSessions").doc(first.session.id).update({ kioskIds: [first.unit, other], kioskNames: ["Demo", "DemoB"] });
  const tokens = [];
  for (const [uid, admin] of [["count-deposit-http-admin", true], ["count-deposit-http-limited", false]]) {
    users.push(uid); const email = `${uid}@example.test`, password = "demo-count-password";
    await authAdmin.createUser({ uid, email, password }); await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await main.collection("profiles").doc(uid).set({ isDefaultAdmin: admin, permissions: { financial: { view: true, cashClosures: { view: true, approve: true } } } });
    await main.collection("users").doc(uid).set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "selected", unitAccessUnitIds: [first.unit], profileCompliance: { status: "complete", policyVersion: 1 } });
    const response = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) }); assert.equal(response.status, 200); tokens.push((await response.json()).idToken);
  }
  const { GET, POST } = await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/operators/route.ts");
  const ctx = { params: Promise.resolve({ sessionId: first.session.id }) }, base = `http://localhost/api/financial/cash-counting-sessions/${first.session.id}/operators`;
  const get = token => GET(new NextRequest(`${base}?kioskId=${first.unit}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }), ctx);
  const post = (token, body = first.body) => POST(new NextRequest(base, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), ctx);
  const calls = providerCalls;
  assert.equal((await get()).status, 401); assert.equal((await get(tokens[1])).status, 403); assert.equal((await post(tokens[1])).status, 403); assert.equal(providerCalls, calls);
  assert.equal((await post(tokens[0], { ...first.body, countedBy: "forged" })).status, 400);
  process.env.COUNT_FOR_DEPOSIT_WRITES_ENABLED = "false";
  assert.equal((await post(tokens[0])).status, 409); assert.equal(providerCalls, calls);
  const catalog = await get(tokens[0]); assert.equal(catalog.status, 200); const view = await catalog.json(); assert.equal(view.capabilities.registrationEnabled, false); assert.equal(view.operators[0].operatorId, "42");
  process.env.COUNT_FOR_DEPOSIT_WRITES_ENABLED = "true";
  const registered = await post(tokens[0]); assert.equal(registered.status, 200, await registered.text());
  const { GET: readSession } = await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/route.ts");
  assert.equal((await readSession(new NextRequest(`http://localhost/api/financial/cash-counting-sessions/${first.session.id}`, { headers: { Authorization: `Bearer ${tokens[1]}` } }), ctx)).status, 403);
});

test("legacy allocator contends on the independent claim and cannot create a second entitlement", async () => {
  const { unit, session, body } = await setup("allocator-guard"), result = await sessions.registerManualDepositCount(session.id, body, context);
  const closureId = `${unit}_${date}`, ref = db.collection("cashClosures").doc(closureId);
  const built = buildCashClosureFromPdv([{ codcupom: 711, usuariorecebimento_id: 42, terminal_id: "T", dtrecebimento: `${date}T12:00:00`, valortotal: 92, formaPgtos: [{ nome: "DINHEIRO", valortotal: 92 }] }], { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
  await cash.upsertClosureFromPdv(built, actor);
  // Simulate a pre-guard pending allocator record. It must collide on the same durable key.
  await ref.collection("cashClosureOperators").doc("42").set({ id: "42", workspaceId: "coala", kioskId: unit, closureId, operatorId: "42", status: "approved", approvedAt: `${date}T19:00:00Z`, cashDeposit: { status: "not_allocated", allocationReason: "pending_allocator", eligibleCents: 8100 } }, { merge: true });
  const before = (await db.collection("cashCountingSessions").doc(session.id).get()).data();
  const { allocatePendingCashClosures } = await import("../../src/features/financial/cash-deposits/repository.server.ts");
  await assert.rejects(allocatePendingCashClosures("coala", unit, actor, 1), error => error.code === "DEPOSIT_COUNT_INDEPENDENT_SOURCE");
  assert.deepEqual((await db.collection("cashCountingSessions").doc(session.id).get()).data(), before);
  assert.deepEqual((await db.collection("cashCountingSessions").doc(session.id).collection("operators").doc(result.record.id).get()).data(), result.record);
  assert.equal((await db.collection("cashDepositBatches").where("workspaceId", "==", "coala").where("kioskId", "==", unit).get()).size, 0);
});

test("personal count rows require canonical parent, exact workspace and every session unit", async () => {
  const { unit, session, body } = await setup("privacy"), result = await sessions.registerManualDepositCount(session.id, body, context);
  const { canViewPersonSourceRow } = await import("../../src/features/privacy/person-inventory.server.ts");
  const { sourceById } = await import("../../src/features/privacy/person-inventory.ts");
  const source = sourceById("cash-count-counters"), rowRef = db.collection("cashCountingSessions").doc(session.id).collection("operators").doc(result.record.id);
  const selected = { ...context, isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: [unit] }, permissions: { financial: { view: true, cashClosures: { view: true } } } };
  assert.equal(await canViewPersonSourceRow(selected, source, await rowRef.get()), true);
  assert.equal(await canViewPersonSourceRow({ ...selected, workspace_id: "other" }, source, await rowRef.get()), false);
  const parent = db.collection("cashCountingSessions").doc(session.id);
  await parent.update({ kioskIds: [unit, "not-authorized"] });
  assert.equal(await canViewPersonSourceRow(selected, source, await rowRef.get()), false);
  await parent.update({ kioskIds: [unit] });
  const intrusion = db.collection("unknown-count-parent").doc(session.id).collection("operators").doc(result.record.id); extraRefs.push(intrusion);
  await intrusion.set(result.record); assert.equal(await canViewPersonSourceRow(selected, source, await intrusion.get()), false);
  await rowRef.update({ countedBy: "system:pdv" }); assert.equal(await canViewPersonSourceRow(selected, source, await rowRef.get()), false);
});

test("sequential approvals preserve approved independent snapshots; a correction requires a fresh audit CAS", async () => {
  const { unit, session, body } = await setup("approval-snapshots", "102");
  const savedUsers = providerUsers;
  providerUsers = [...savedUsers.map(user => ({ ...user, codFilial: 102 })), { codigo: 43, nome: "Other demo", codFilial: 102, ativo: true }];
  try {
    const a = await sessions.registerManualDepositCount(session.id, body, context);
    const b = await sessions.registerManualDepositCount(session.id, { ...body, operatorId: "43", countedCashCents: 5000 }, context);
    const built = buildCashClosureFromPdv([42,43].map(id => ({ codcupom: id, usuariorecebimento_id: id, terminal_id: "T", dtrecebimento: `${date}T15:00:00`, valortotal: id === 42 ? 92 : 50, formaPgtos: [{ nome: "DINHEIRO", valortotal: id === 42 ? 92 : 50 }] })), { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "102", date });
    await cash.upsertClosureFromPdv(built, actor);
    const ref = db.collection("cashClosures").doc(`${unit}_${date}`), line = ref.collection("lines").doc("42_cash");
    await line.update({ reportedCents: 9200, countedCents: 8200, countedBy: "older-human", countedAt: `${date}T10:00:00Z` });
    await ref.collection("lines").doc("43_cash").update({ reportedCents: 5000 });
    const raw = (await line.get()).data();
    await cash.saveCashClosureDraft(ref.id, [{ id: "42_cash", countedCents: 8100, note: "Audit note" }], { userId: "other-reviewer", userName: "Demo" }, { editReported: false, editCounted: true, authorizationContext: context });
    const afterPatch = (await line.get()).data();
    for (const field of ["countedCents", "countedBy", "countedAt", "stoneCountProof"]) assert.deepEqual(afterPatch[field], raw[field]);
    assert.equal(afterPatch.note, "Audit note");
    const approve = (operatorId, record, version = 1) => cash.finalizeCashClosureOperator(ref.id, operatorId, actor, { independentCount: true, authorizationContext: context, depositCountReference: { key: record.id, version } });
    await approve("42", a.record);
    const approvedA = (await ref.collection("cashClosureOperators").doc("42").get()).data(); assert.equal(approvedA.countedCashCents, 8100);
    await approve("43", b.record);
    assert.deepEqual((await ref.collection("cashClosureOperators").doc("42").get()).data(), approvedA);
    const headerBefore = (await ref.get()).data(); assert.equal(headerBefore.finalizedCountedCashCents, 13100);
    assert.deepEqual(headerBefore.finalizedCashDifferences, { version: 1, shortageCents: 1100, surplusCents: 0 });
    assert.deepEqual(headerBefore.dreSelectedCashDifferences, headerBefore.finalizedCashDifferences);
    const revised = await sessions.correctManualDepositCount(session.id, a.record.id, { expectedVersion: 1, countedCashCents: 8300, reason: "Recontagem física explícita" }, context);
    assert.equal(revised.record.version, 2); assert.deepEqual((await ref.get()).data(), headerBefore);
    assert.deepEqual((await ref.collection("cashClosureOperators").doc("42").get()).data(), approvedA);
    const view = await cash.getCashClosure(ref.id, { includeIndependent: true, authorizationContext: context });
    const stale = view.operators.find(op => op.operatorId === "42");
    assert.equal(stale.depositCountAuditState, "stale"); assert.equal(stale.countedCashCents, 8100); assert.equal(stale.approvedDepositCountReference.version, 1);
    assert.equal(view.lines.find(row => row.operatorId === "42").countedCents, 8300);
    assert.equal(view.closure.status, "pending_review"); assert.equal(view.closure.finalizedCountedCashCents, 13100);
    assert.deepEqual(view.closure.dreSelectedCashDifferences, headerBefore.dreSelectedCashDifferences);
    await assert.rejects(approve("42", a.record), error => error.code === "DEPOSIT_COUNT_VERSION_CONFLICT");
    await approve("42", a.record, 2);
    const current = await cash.getCashClosure(ref.id, { includeIndependent: true, authorizationContext: context });
    assert.equal(current.operators.find(op => op.operatorId === "42").depositCountAuditState, "current");
    assert.equal(current.closure.finalizedCountedCashCents, 13300); assert.equal((await line.get()).get("countedCents"), 8200);
  } finally { providerUsers = savedUsers; }
});

test("attributed legacy money of another operator does not reserve this free operator key", async () => {
  const { unit, session, body } = await setup("legacy-attribution"), closureId = `${unit}_${date}`;
  const built = buildCashClosureFromPdv([42,43].map(id => ({ codcupom: id, usuariorecebimento_id: id, dtrecebimento: `${date}T12:00:00`, valortotal: 81, formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }] })), { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
  await cash.upsertClosureFromPdv(built, actor);
  const ref = db.collection("cashClosures").doc(closureId), batch = db.collection("cashDepositBatches").doc("count-deposit-attributed-batch"); extraRefs.push(batch);
  const deposit = { status: "allocated", eligibleCents: 8100, allocatedCents: 8100, batchId: batch.id, batchItemId: "legacy-a", allocationReason: null };
  await batch.set({ workspaceId: "coala", kioskId: unit, status: "locked", itemCount: 1 });
  await batch.collection("items").doc("legacy-a").set({ workspaceId: "coala", closureId, operatorId: "43", operatorBreakdown: [], amountCents: 8100 });
  await ref.update({ status: "pending_review", cashDeposit: deposit });
  await ref.collection("cashClosureOperators").doc("43").update({ status: "approved", cashDeposit: deposit });
  const previous = (await ref.collection("cashClosureOperators").doc("43").get()).data();
  assert.equal((await sessions.registerManualDepositCount(session.id, body, context)).outcome, "registered");
  assert.deepEqual((await ref.collection("cashClosureOperators").doc("43").get()).data(), previous);
});

test("audit GET and cross-session HTTP retry reject a count from a partially authorized original session", async () => {
  const { unit, session, body } = await setup("audit-all-units"), registered = await sessions.registerManualDepositCount(session.id, body, context);
  await sessions.finishCashCountingSession({ workspaceId: "coala", sessionId: session.id, actor });
  await db.collection("cashCountingSessions").doc(session.id).update({ kioskIds: [unit, "foreign-unit"] });
  const built = buildCashClosureFromPdv([{ codcupom: 42, usuariorecebimento_id: 42, dtrecebimento: `${date}T12:00:00`, valortotal: 81, formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }] }], { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
  await cash.upsertClosureFromPdv(built, actor);
  const uid = "count-deposit-http-source-acl", email = `${uid}@example.test`, password = "demo-count-password"; users.push(uid);
  await authAdmin.createUser({ uid, email, password }); await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await main.collection("profiles").doc(uid).set({ permissions: { financial: { view: true, cashClosures: { view: true, approve: true, reopen: true } } } });
  await main.collection("users").doc(uid).set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "selected", unitAccessUnitIds: [unit], profileCompliance: { status: "complete", policyVersion: 1 } });
  const auth = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const token = (await auth.json()).idToken, { NextRequest } = await import("next/server");
  const { GET } = await import("../../src/app/api/financial/cash-closures/[closureId]/route.ts");
  const response = await GET(new NextRequest(`http://localhost/api/financial/cash-closures/${unit}_${date}`, { headers: { Authorization: `Bearer ${token}` } }), { params: Promise.resolve({ closureId: `${unit}_${date}` }) });
  assert.equal(response.status, 403); assert.equal((await response.text()).includes(registered.record.countedAt), false);
  const retrySession = await sessions.createCashCountingSession({ workspaceId: "coala", units: [{ id: unit, name: "Demo" }], actor }); ids.add(retrySession.id);
  const { POST } = await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/operators/route.ts");
  const retry = await POST(new NextRequest(`http://localhost/api/financial/cash-counting-sessions/${retrySession.id}/operators`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), { params: Promise.resolve({ sessionId: retrySession.id }) });
  assert.equal(retry.status, 403); assert.equal((await db.collection("cashCountingSessions").doc(retrySession.id).get()).get("countedCashCents"), 0);
});

test("every referenced batch must be completely attributed, including opaque session/split chains", async () => {
  for (const link of ["header", "session", "split", "limit", "invalid-subject"]) {
    const { unit, session, body } = await setup(`complete-chain-${link}`), closureId = `${unit}_${date}`;
    const built = buildCashClosureFromPdv([42,43].map(id => ({ codcupom: id, usuariorecebimento_id: id, dtrecebimento: `${date}T12:00:00`, valortotal: 81, formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }] })), { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
    await cash.upsertClosureFromPdv(built, actor);
    const root = db.collection("cashClosures").doc(closureId), a = db.collection("cashDepositBatches").doc(`count-deposit-chain-a-${link}`), opaque = db.collection("cashDepositBatches").doc(`count-deposit-chain-opaque-${link}`);
    const old = db.collection("cashCountingSessions").doc(`count-deposit-chain-session-${link}`); extraRefs.push(a, opaque, old);
    await a.set({ workspaceId: "coala", kioskId: unit, status: "locked", itemCount: 1 });
    await a.collection("items").doc("a").set({ workspaceId: "coala", batchId: a.id, closureId, kioskId: unit, closureDate: date, operatorId: "43", operatorBreakdown: [], amountCents: 8100 });
    await opaque.set({ workspaceId: "coala", kioskId: unit, countingSessionId: old.id, status: "locked", closureIds: [], dates: [], itemCount: link === "limit" ? 101 : 1 });
    await opaque.collection("items").doc("session-cash").set({ workspaceId: "coala", batchId: opaque.id, closureId: `counting-session:${old.id}`, kioskId: unit, closureDate: date, source: "counting_session", ...(link === "invalid-subject" ? { operatorId: 42 } : {}), operatorBreakdown: [], amountCents: 8100 });
    await old.set({ workspaceId: "coala", kioskIds: [unit], openedBy: actor.userId, batchIds: [opaque.id] });
    const deposit = { status: "allocated", eligibleCents: 8100, batchId: a.id, allocatedCents: 8100 };
    await root.update({ status: "pending_review", cashDeposit: deposit });
    await root.collection("cashClosureOperators").doc("43").update({ status: "approved", cashDeposit: deposit });
    if (link === "session") await root.update({ countingSessionId: old.id });
    else if (link === "split") await a.update({ manualSplitBatchIds: [opaque.id] });
    else await root.update({ "cashDeposit.manualSplitBatchIds": [a.id, opaque.id] });
    const before = (await root.get()).data();
    await assert.rejects(sessions.registerManualDepositCount(session.id, body, context), error => ["DEPOSIT_COUNT_LEGACY_AMBIGUOUS", "DEPOSIT_COUNT_LEGACY_LIMIT"].includes(error.code));
    assert.deepEqual((await root.get()).data(), before); assert.equal((await sessions.getCashCountingSessionSummary(session.id)).countedCashCents, 0);
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" })).get()).exists, false);
  }
});

async function legacyDraft(name) {
  const fixture = await setup(name), { unit, session } = fixture, closureId = `${unit}_${date}`;
  const built = buildCashClosureFromPdv([{ codcupom: 42, usuariorecebimento_id: 42, dtrecebimento: `${date}T12:00:00`, valortotal: 81, formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }] }], { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
  await cash.upsertClosureFromPdv(built, actor);
  await cash.saveCashClosureDraft(closureId, [{ id: "42_cash", reportedCents: 8100, countedCents: 8100 }], actor, { editReported: true, editCounted: true, requireCountingSessionForCountedChanges: true, countingSessionId: session.id, authorizationContext: context });
  return { ...fixture, closureId };
}

test("legacy reopen then cancel S1 permits S2 without a stranded claim or duplicate entitlement", async () => {
  for (const mode of ["legacy", "manual-adoption"]) {
    const { unit, session: first, body, closureId } = await legacyDraft(`legacy-rebind-${mode}`);
    await cash.finalizeCashClosureOperator(closureId, "42", actor, { countingSessionId: first.id, authorizationContext: context });
    const key = countKey({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" });
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(key).get()).exists, false);
    const recovered = await sessions.registerManualDepositCount(first.id, body, context);
    assert.equal(recovered.outcome, "existing_legacy");
    assert.equal((await sessions.getCashCountingSession(first.id)).operators.length, 1);
    await reopenCashClosureWithDepositHandling({ authorizationContext: context, workspaceId: "coala", closureId, operatorId: "42", reason: "Recontagem pré-emissão", actor });
    assert.equal((await sessions.getCashCountingSession(first.id)).operators.length, 0);
    await sessions.cancelCashCountingSession({ workspaceId: "coala", sessionId: first.id, reason: "Sessão vazia", actor });
    const second = await sessions.createCashCountingSession({ workspaceId: "coala", units: [{ id: unit, name: "Demo" }], actor }); ids.add(second.id);
    if (mode === "legacy") await cash.finalizeCashClosureOperator(closureId, "42", actor, { countingSessionId: second.id, authorizationContext: context });
    else {
      const available = await sessions.lookupDepositCount({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" }, context);
      assert.equal(available.state, "human_draft");
      await assert.rejects(sessions.registerManualDepositCount(second.id, body, context), error => error.code === "DEPOSIT_COUNT_DRAFT_ADOPTION_REQUIRED");
      await sessions.registerManualDepositCount(second.id, { ...body, adoptDraft: { closureId, lineId: available.draft.lineId, fingerprint: available.draft.fingerprint } }, context);
    }
    const count = await sessions.getCashCountingSession(second.id), old = await sessions.getCashCountingSession(first.id);
    assert.equal(count.session.countedCashCents, 8100); assert.equal(count.operators.length, 1);
    assert.equal(old.session.status, "cancelled"); assert.equal(old.session.countedCashCents, 0); assert.equal(old.operators.length, 0);
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(key).get()).exists, mode === "manual-adoption");
  }
});

test("legacy finalize racing manual registration creates one entitlement even if compatible replay succeeds", async () => {
  const { unit, session, body, closureId } = await legacyDraft("legacy-manual-race");
  const draft = await sessions.lookupDepositCount({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" }, context);
  assert.equal(draft.state, "human_draft");
  const result = await Promise.allSettled([
    cash.finalizeCashClosureOperator(closureId, "42", actor, { countingSessionId: session.id, authorizationContext: context }),
    sessions.registerManualDepositCount(session.id, { ...body, adoptDraft: { closureId, lineId: draft.draft.lineId, fingerprint: draft.draft.fingerprint } }, context),
  ]);
  assert.ok(result.some(entry => entry.status === "fulfilled"));
  const detail = await sessions.getCashCountingSession(session.id); assert.equal(detail.operators.length, 1); assert.equal(detail.session.countedCashCents, 8100); assert.equal(detail.session.depositEligibleCents, 8100);
  const source = detail.operators[0].source;
  assert.ok(["legacy_approval", "manual_deposit"].includes(source));
  if (result[1].status === "fulfilled") assert.ok(["registered", "existing_legacy"].includes(result[1].value.outcome));
  assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" })).get()).exists, source === "manual_deposit");
});

test("five session mutation HTTP routes deny partial unit scope before constructing any operator query", async () => {
  const { unit, session, body } = await setup("mutation-acl"); await sessions.registerManualDepositCount(session.id, body, context);
  const root = db.collection("cashCountingSessions").doc(session.id); await root.update({ kioskIds: [unit, "foreign-unit"] });
  const before = (await root.get()).data(), uid = "count-deposit-five-route-acl", email = `${uid}@example.test`, password = "demo-count-password"; users.push(uid);
  await authAdmin.createUser({ uid, email, password }); await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await main.collection("profiles").doc(uid).set({ permissions: { financial: { view: true, cashClosures: { view: true, approve: true, reopen: true }, cashDeposits: { view: true, issue: true } } } });
  await main.collection("users").doc(uid).set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "selected", unitAccessUnitIds: [unit], profileCompliance: { status: "complete", policyVersion: 1 } });
  const signed = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const token = (await signed.json()).idToken, { NextRequest } = await import("next/server");
  const routes = [
    ["finish", "POST", {}, await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/finish/route.ts")],
    ["cancel", "POST", { reason: "Cancelar" }, await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/cancel/route.ts")],
    ["denominations", "POST", { denominations: [] }, await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/denominations/route.ts")],
    ["coins/exchange", "POST", { denominations: [] }, await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/coins/exchange/route.ts")],
    ["draft-position", "PATCH", { kioskId: unit, date }, await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/draft-position/route.ts")],
  ];
  const prototype = Object.getPrototypeOf(root), originalCollection = prototype.collection; let personalQueries = 0;
  prototype.collection = function(path) { if (this.path === root.path && path === "operators") personalQueries++; return originalCollection.call(this, path); };
  try {
    for (const [suffix, method, payload, route] of routes) {
      const response = await route[method](new NextRequest(`http://localhost/api/financial/cash-counting-sessions/${session.id}/${suffix}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(payload) }), { params: Promise.resolve({ sessionId: session.id }) });
      assert.equal(response.status, 403, suffix); assert.equal(personalQueries, 0, suffix);
    }
  } finally { prototype.collection = originalCollection; }
  assert.deepEqual((await root.get()).data(), before);
});

test("contradictory exact closure identity never frees B even when the aggregate reconciles", async () => {
  for (const contradiction of ["date", "unit", "invalid-date", "invalid-unit"]) {
    const { unit, session, body } = await setup(`identity-contradiction-${contradiction}`), closureId = `${unit}_${date}`;
    const built = buildCashClosureFromPdv([42,43].map(id => ({ codcupom: id, usuariorecebimento_id: id, dtrecebimento: `${date}T12:00:00`, valortotal: 81, formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }] })), { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date });
    await cash.upsertClosureFromPdv(built, actor);
    const root = db.collection("cashClosures").doc(closureId), batch = db.collection("cashDepositBatches").doc(`count-deposit-contradict-${contradiction}`); extraRefs.push(batch);
    await batch.set({ workspaceId: "coala", kioskId: unit, status: "locked", itemCount: 2 });
    await batch.collection("items").doc("a").set({ workspaceId: "coala", batchId: batch.id, closureId, kioskId: unit, closureDate: date, operatorId: "43", operatorBreakdown: [], amountCents: 8100 });
    await batch.collection("items").doc("b").set({ workspaceId: "coala", batchId: batch.id, closureId, kioskId: contradiction === "unit" ? "contradictory-unit" : contradiction === "invalid-unit" ? 17343 : unit, closureDate: contradiction === "date" ? "2026-12-11" : contradiction === "invalid-date" ? null : date, operatorId: "42", operatorBreakdown: [], amountCents: 8100 });
    const deposit = { status: "allocated", eligibleCents: 16200, allocatedCents: 16200, batchId: batch.id };
    await root.update({ status: "pending_review", cashDeposit: deposit });
    await root.collection("cashClosureOperators").doc("43").update({ status: "approved", cashDeposit: { ...deposit, eligibleCents: 8100, allocatedCents: 8100 } });
    const before = (await root.get()).data();
    for (const operation of [() => sessions.registerManualDepositCount(session.id, body, context), () => sessions.lookupDepositCount({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" }, context)]) await assert.rejects(operation(), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
    assert.deepEqual((await root.get()).data(), before); assert.equal((await sessions.getCashCountingSessionSummary(session.id)).countedCashCents, 0);
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" })).get()).exists, false);
  }
});

test("central legacy attachment and detachment authorize all session units before records or shared composition", async () => {
  const { unit, session: initial, closureId } = await legacyDraft("central-all-unit-acl");
  await sessions.cancelCashCountingSession({ workspaceId: "coala", sessionId: initial.id, reason: "Abrir seleção completa", actor });
  const other = "count-deposit-central-other-unit"; units.add(other); await main.collection("kiosks").doc(other).set({ name: "Demo other", pdvFilialId: "101" });
  const shared = await sessions.createCashCountingSession({ workspaceId: "coala", units: [{ id: unit, name: "Demo" }, { id: other, name: "Other" }], actor }); ids.add(shared.id);
  const built = buildCashClosureFromPdv([{ codcupom: 51, usuariorecebimento_id: 42, dtrecebimento: `${date}T12:00:00`, valortotal: 81, formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }] }], { workspaceId: "coala", kioskId: other, kioskName: "Other", pdvFilialId: "101", date });
  await cash.upsertClosureFromPdv(built, actor);
  const otherId = `${other}_${date}`;
  await cash.saveCashClosureDraft(otherId, [{ id: "42_cash", reportedCents: 8100, countedCents: 8100 }], actor, { editReported: true, editCounted: true, authorizationContext: context, countingSessionId: shared.id, requireCountingSessionForCountedChanges: true });
  await cash.finalizeCashClosureOperator(otherId, "42", actor, { countingSessionId: shared.id, authorizationContext: context });
  const uid = "count-deposit-central-session-acl", email = `${uid}@example.test`, password = "demo-count-password"; users.push(uid);
  await authAdmin.createUser({ uid, email, password }); await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await main.collection("profiles").doc(uid).set({ permissions: { financial: { view: true, cashClosures: { view: true, approve: true, reopen: true } } } });
  await main.collection("users").doc(uid).set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "selected", unitAccessUnitIds: [unit], profileCompliance: { status: "complete", policyVersion: 1 } });
  const signed = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const token = (await signed.json()).idToken, { NextRequest } = await import("next/server");
  const finalize = await import("../../src/app/api/financial/cash-closures/[closureId]/finalize/route.ts"), reopen = await import("../../src/app/api/financial/cash-closures/[closureId]/reopen/route.ts");
  const sessionRef = db.collection("cashCountingSessions").doc(shared.id), root = db.collection("cashClosures").doc(closureId);
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, routeContext = { params: Promise.resolve({ closureId }) };
  const countKeyRef = db.collection("cashCountingOperatorKeys").doc(countKey({ workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "42" }));
  const lockRefs = [...(await db.collection("cashCountingSessionLocks").where("sessionId", "==", shared.id).get()).docs.map(row => row.ref)];
  const snapshot = async refs => Promise.all(refs.map(async ref => ({ path: ref.path, exists: (await ref.get()).exists, data: (await ref.get()).data() ?? null })));
  let personalQueries = 0; const prototype = Object.getPrototypeOf(sessionRef), originalCollection = prototype.collection;
  const watchedBatches = new Set();
  prototype.collection = function(path) { if (this.path === sessionRef.path && path === "operators" || watchedBatches.has(this.path) && path === "items") personalQueries++; return originalCollection.call(this, path); };
  try {
    const refs = [sessionRef, root, root.collection("cashClosureOperators").doc("42"), countKeyRef, ...lockRefs], before = await snapshot(refs);
    const denied = await finalize.POST(new NextRequest(`http://localhost/api/financial/cash-closures/${closureId}/finalize`, { method: "POST", headers, body: JSON.stringify({ operatorId: "42", countingSessionId: shared.id }) }), routeContext);
    assert.equal(denied.status, 403); assert.equal(personalQueries, 0); assert.deepEqual(await snapshot(refs), before);
    await assert.rejects(cash.finalizeCashClosureOperator(closureId, "42", actor, { countingSessionId: shared.id }), error => error.code === "DEPOSIT_COUNT_SESSION_FORBIDDEN");
    assert.equal(personalQueries, 0);
  } finally { prototype.collection = originalCollection; }
  await cash.finalizeCashClosureOperator(closureId, "42", actor, { countingSessionId: shared.id, authorizationContext: context });
  await sessions.finishCashCountingSession({ workspaceId: "coala", sessionId: shared.id, actor });
  const composed = await sessions.confirmCashCountingSessionDenominations({ workspaceId: "coala", sessionId: shared.id, actor, entries: [{ valueCents: 10000, quantity: 1 }, { valueCents: 5000, quantity: 1 }, { valueCents: 1000, quantity: 1 }, { valueCents: 200, quantity: 1 }] });
  const batchIds = composed.batchIds ?? composed.session.batchIds; assert.equal(batchIds.length, 1);
  const batch = db.collection("cashDepositBatches").doc(batchIds[0]); extraRefs.push(batch); watchedBatches.add(batch.path);
  const children = await batch.collection("items").get(), recordRefs = (await sessionRef.collection("operators").get()).docs.map(row => row.ref);
  const protectedRefs = [sessionRef, root, root.collection("cashClosureOperators").doc("42"), countKeyRef, batch, ...children.docs.map(row => row.ref), ...recordRefs, ...lockRefs];
  const beforeReopen = await snapshot(protectedRefs); personalQueries = 0;
  prototype.collection = function(path) { if (this.path === sessionRef.path && path === "operators" || watchedBatches.has(this.path) && path === "items") personalQueries++; return originalCollection.call(this, path); };
  try {
    const denied = await reopen.POST(new NextRequest(`http://localhost/api/financial/cash-closures/${closureId}/reopen`, { method: "POST", headers, body: JSON.stringify({ operatorId: "42", reason: "Recontagem", authorizationContext: { isDefaultAdmin: true } }) }), routeContext);
    assert.equal(denied.status, 403); assert.equal(personalQueries, 0); assert.deepEqual(await snapshot(protectedRefs), beforeReopen);
  } finally { prototype.collection = originalCollection; }
  await reopenCashClosureWithDepositHandling({ workspaceId: "coala", closureId, operatorId: "42", reason: "Recontagem autorizada completa", actor, authorizationContext: context });
  assert.equal((await sessions.getCashCountingSessionSummary(shared.id)).countedCashCents, 8100); assert.equal((await batch.get()).exists, false);
});

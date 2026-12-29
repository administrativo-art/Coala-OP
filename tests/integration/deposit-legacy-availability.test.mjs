import assert from "node:assert/strict";
import test from "node:test";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: main, authAdmin } = await import("../../src/lib/firebase-admin.ts");
const sessions = await import("../../src/features/financial/cash-counting-sessions/repository.server.ts");
const { countKey } = await import("../../src/features/financial/cash-counting-sessions/deposit-source.server.ts");
const actor = { userId: "deposit-availability-owner", userName: "Demo" }, context = { workspace_id: "coala", decoded: { uid: actor.userId }, userDoc: {}, permissions: {}, isDefaultAdmin: true };
const date = "2026-11-10", owned = [], units = [], users = [], originalFetch = globalThis.fetch;
const env = { PDVLEGAL_COD_EMPRESA: "demo", PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo", PDVLEGAL_PASSWORD: "demo", COUNT_FOR_DEPOSIT_WRITES_ENABLED: "true" };
const beforeEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
Object.assign(process.env, env);
const providerUsers = [41, 42, 43].map(codigo => ({
  codigo,
  nome: "Demo",
  codFilial: 101,
  ativo: true,
}));
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== "https://api.tabletcloud.com.br") return originalFetch(input, init);

  if (url.pathname.endsWith("/token")) return Response.json({ access_token: "demo" });
  if (url.pathname.endsWith("/usuariopdv/get")) return Response.json(providerUsers);

  const scope = url.pathname.match(/\/(conferenciacaixa|cupom)\/get\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})\/(\d+)$/);
  if (!scope) throw new Error("Unexpected mocked provider route");
  const [, endpoint, from, to, branchId] = scope;
  assert.equal(from, to);
  const operators = providerUsers.filter(user => user.codFilial === Number(branchId));
  if (endpoint === "cupom") {
    return Response.json(operators.map(user => ({
      codcupom: user.codigo,
      usuariorecebimento_id: user.codigo,
      terminal_id: "T",
      dtrecebimento: `${from}T15:00:00`,
      valortotal: 81,
      formaPgtos: [{ nome: "DINHEIRO", valortotal: 81 }],
    })));
  }
  return Response.json(operators.map(user => ({
    codigo: user.codigo,
    codloja: user.codFilial,
    codusuario: user.codigo,
    terminal_id: "T",
    dt_inicial: `${from}T12:00:00`,
    dt_final: `${from}T21:00:00`,
    itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 81, valorinformado: 81, diferenca: 0 }],
  })));
};

async function fixture(name) {
  const unit = `deposit-precomposition-${name}`; units.push(unit);
  await main.collection("kiosks").doc(unit).set({ name: "Demo", pdvFilialId: "101" });
  const session = await sessions.createCashCountingSession({ workspaceId: "coala", units: [{ id: unit, name: "Demo" }], actor });
  const sessionRef = db.collection("cashCountingSessions").doc(session.id), closureId = `${unit}_${date}`, closure = db.collection("cashClosures").doc(closureId); owned.push(sessionRef, closure);
  const deposit = { status: "not_allocated", eligibleCents: 14800, allocatedCents: 0, issuedCents: 0, paidCents: 0, batchId: null, batchItemId: null, adjustmentId: null, manualSplitRequired: false, manualSplitBatchIds: [], allocationReason: "awaiting_counting_session" };
  await closure.set({ workspaceId: "coala", kioskId: unit, date, status: "approved", operatorCount: 2, cashDeposit: deposit, source: { provider: "pdvlegal" } });
  const writer = db.batch();
  for (const [operatorId, amount] of [["41",3300],["42",11500]]) {
    writer.set(closure.collection("cashClosureOperators").doc(operatorId), { workspaceId: "coala", kioskId: unit, date, closureId, operatorId, status: "approved", countedCashCents: amount, countingSessionId: session.id,
      cashDeposit: { eligibleCents: amount, batchId: null, batchItemId: null, status: "not_allocated", manualSplitRequired: false, allocationReason: "awaiting_counting_session" } });
    writer.set(closure.collection("lines").doc(`${operatorId}_cash`), { workspaceId: "coala", kioskId: unit, date, operatorId, channel: "cash", expectedCents: amount + 4000, reportedCents: 0, countedCents: amount });
    writer.set(sessionRef.collection("operators").doc(`${closureId}_${operatorId}`), { workspaceId: "coala", kioskId: unit, sessionId: session.id, closureId, closureDate: date, operatorId, countedCashCents: amount, depositEligibleCents: amount, depositPolicy: "standard" });
  }
  // Other dates account for the rest of the real-shaped 53-row/674410 session; the day proof must not scan them.
  const remainder = 674410 - 14800, base = Math.floor(remainder / 51);
  for (let index = 0; index < 51; index++) {
    const operatorId = String(3000 + index), otherDate = "2026-11-09", amount = base + (index === 0 ? remainder - base * 51 : 0);
    writer.set(sessionRef.collection("operators").doc(`${unit}_${otherDate}_${operatorId}`), { workspaceId: "coala", kioskId: unit, sessionId: session.id, closureId: `${unit}_${otherDate}`, closureDate: otherDate, operatorId, countedCashCents: amount, depositEligibleCents: amount, depositPolicy: "standard" });
  }
  writer.update(sessionRef, { finalizedOperatorCount: 53, countedCashCents: 674410, depositEligibleCents: 674410, scopes: [{ key: `${unit}:2026-11`, kioskId: unit, kioskName: "Demo", year: 2026, month: 11 }], scopeKeys: [`${unit}:2026-11`], periodKeys: ["2026-11"], finalizedOperatorCountsByScope: { [`${unit}:2026-11`]: 53 }, finalizedOperatorCountsByDate: { [date]: 2, "2026-11-09": 51 } });
  await writer.commit();
  return { unit, session, sessionRef, closure, closureId, scope: { workspaceId: "coala", kioskId: unit, refDate: date, operatorId: "43" }, body: { kioskId: unit, refDate: date, operatorId: "43", countedCashCents: 8100 } };
}
const raw = async fixture => ({ closure: (await fixture.closure.get()).data(), canonical: (await fixture.closure.collection("cashClosureOperators").orderBy("operatorId").get()).docs.map(row => row.data()), lines: (await fixture.closure.collection("lines").get()).docs.map(row => row.data()) });
test.after(async () => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(beforeEnv)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  for (const ref of owned) await db.recursiveDelete(ref);
  for (const unit of units) {
    await main.collection("kiosks").doc(unit).delete();
    for (const collection of ["cashCountingOperatorKeys", "cashCountingSessionLocks"]) for (const row of (await db.collection(collection).where("kioskId", "==", unit).get()).docs) await row.ref.delete();
  }
  for (const uid of users) { await main.collection("users").doc(uid).delete(); await main.collection("profiles").doc(uid).delete(); await authAdmin.deleteUser(uid); }
});

test("RAW-shaped closed day with two counted operators and no composition permits an absent target without changing legacy money", async () => {
  const value = await fixture("available"), before = await raw(value);
  assert.deepEqual(await sessions.lookupDepositCount(value.scope, context), { state: "available" });
  const registered = await sessions.registerManualDepositCount(value.session.id, value.body, context);
  assert.equal(registered.outcome, "registered"); assert.equal(registered.record.countedCashCents, 8100); assert.equal(registered.record.depositEligibleCents, 8100);
  assert.equal(registered.session.countedCashCents, 674410 + 8100); assert.equal(registered.session.finalizedOperatorCount, 54);
  assert.deepEqual(await raw(value), before);
  const legacy = (await value.sessionRef.collection("operators").doc(`${value.closureId}_41`).get()).data();
  assert.equal(legacy.source, undefined); assert.equal(legacy.countedBy, undefined);
  assert.equal((await sessions.registerManualDepositCount(value.session.id, value.body, context)).outcome, "existing");
  assert.equal((await value.sessionRef.get()).get("countedCashCents"), 682510);
});

test("a known legacy target stays bound and cannot create another entitlement", async () => {
  const value = await fixture("bound"), before = (await value.sessionRef.get()).data();
  const scope = { ...value.scope, operatorId: "41" };
  assert.equal((await sessions.lookupDepositCount(scope, context)).state, "legacy_approval");
  assert.equal((await sessions.registerManualDepositCount(value.session.id, { ...value.body, operatorId: "41", countedCashCents: 3300 }, context)).outcome, "existing_legacy");
  await assert.rejects(sessions.registerManualDepositCount(value.session.id, { ...value.body, operatorId: "41" }, context), error => error.code === "DEPOSIT_COUNT_LEGACY_BOUND");
  assert.deepEqual((await value.sessionRef.get()).data(), before);
  assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey(scope)).get()).exists, false);
});

test("precomposition accepts every canonical header status independently of audit approval and preserves legacy records", async () => {
  for (const status of ["not_synced", "draft", "pending_review", "approved", "reopened", "sync_error"]) {
    const value = await fixture(`header-status-${status}`); await value.closure.update({ status });
    const legacy = value.sessionRef.collection("operators").doc(`${value.closureId}_41`);
    // Current records may carry refDate; older records legitimately omit it.
    if (status === "pending_review") await legacy.update({ refDate: date });
    const before = await raw(value), beforeLegacy = (await legacy.get()).data();
    assert.deepEqual(await sessions.lookupDepositCount(value.scope, context), { state: "available" });
    assert.equal((await sessions.registerManualDepositCount(value.session.id, value.body, context)).outcome, "registered");
    assert.equal((await sessions.registerManualDepositCount(value.session.id, value.body, context)).outcome, "existing");
    assert.equal((await value.sessionRef.get()).get("countedCashCents"), 682510);
    assert.equal((await value.sessionRef.get()).get("finalizedOperatorCount"), 54);
    assert.deepEqual(await raw(value), before); assert.deepEqual((await legacy.get()).data(), beforeLegacy);
  }
});

test("precomposition rejects missing, malformed and unknown header statuses in lookup and registration without writes", async () => {
  for (const [index, status] of [undefined, null, 0, {}, "unknown"].entries()) {
    const value = await fixture(`invalid-header-status-${index}`), header = (await value.closure.get()).data();
    if (status === undefined) delete header.status; else header.status = status;
    await value.closure.set(header);
    const before = await raw(value), beforeSession = (await value.sessionRef.get()).data();
    await assert.rejects(sessions.lookupDepositCount(value.scope, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
    await assert.rejects(sessions.registerManualDepositCount(value.session.id, value.body, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
    assert.deepEqual(await raw(value), before); assert.deepEqual((await value.sessionRef.get()).data(), beforeSession);
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey(value.scope)).get()).exists, false);
  }
});

test("precomposition rejects contradictory or malformed refDate in lookup and registration without writes", async () => {
  for (const [index, refDate] of ["2026-11-11", null, 0, {}, ""].entries()) {
    const value = await fixture(`invalid-refdate-${index}`), legacy = value.sessionRef.collection("operators").doc(`${value.closureId}_41`);
    await legacy.update({ refDate });
    const before = await raw(value), beforeSession = (await value.sessionRef.get()).data(), beforeLegacy = (await legacy.get()).data();
    await assert.rejects(sessions.lookupDepositCount(value.scope, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
    await assert.rejects(sessions.registerManualDepositCount(value.session.id, value.body, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
    assert.deepEqual(await raw(value), before); assert.deepEqual((await value.sessionRef.get()).data(), beforeSession);
    assert.deepEqual((await legacy.get()).data(), beforeLegacy);
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey(value.scope)).get()).exists, false);
  }
});

test("precomposition rejects session eligible greater than counted in lookup and registration without writes", async () => {
  const value = await fixture("eligible-greater-than-counted");
  // Both aggregates contain the entire day; their contradiction must still prevent a new entitlement.
  await value.sessionRef.update({ depositEligibleCents: 674411 });
  const before = await raw(value), beforeSession = (await value.sessionRef.get()).data();
  await assert.rejects(sessions.lookupDepositCount(value.scope, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
  await assert.rejects(sessions.registerManualDepositCount(value.session.id, value.body, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
  assert.deepEqual(await raw(value), before); assert.deepEqual((await value.sessionRef.get()).data(), beforeSession);
  assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey(value.scope)).get()).exists, false);
  assert.equal((await value.sessionRef.collection("operators").doc(countKey(value.scope)).get()).exists, false);
});

test("unexplained cache, missing or changed records, composition history and partial canonical sets fail closed", async () => {
  for (const kind of ["cache", "missing", "changed", "history", "canonical", "session-stage", "scope", "header-paid", "header-missing"]) {
    const value = await fixture(kind);
    if (kind === "cache") await value.closure.update({ "cashDeposit.eligibleCents": 14900 });
    if (kind === "header-paid") await value.closure.update({ "cashDeposit.paidCents": 14800 });
    if (kind === "header-missing") { const data = (await value.closure.get()).data(); delete data.cashDeposit.paidCents; await value.closure.set(data); }
    if (kind === "missing") await value.sessionRef.collection("operators").doc(`${value.closureId}_41`).delete();
    if (kind === "changed") await value.sessionRef.collection("operators").doc(`${value.closureId}_41`).update({ depositEligibleCents: 3301, countedCashCents: 3301 });
    if (kind === "history") { const batch = db.collection("cashDepositBatches").doc(`deposit-availability-history-${value.unit}`); owned.push(batch); await batch.set({ workspaceId: "coala", countingSessionId: value.session.id, status: "cancelled" }); }
    if (kind === "canonical") await value.closure.update({ operatorCount: 3 });
    if (kind === "session-stage") await value.sessionRef.update({ denominationsConfirmedAt: "2026-12-12T12:00:00Z" });
    if (kind === "scope") await value.sessionRef.collection("operators").doc(`${value.closureId}_41`).update({ operatorId: "99" });
    const before = (await value.sessionRef.get()).data();
    await assert.rejects(sessions.lookupDepositCount(value.scope, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
    await assert.rejects(sessions.registerManualDepositCount(value.session.id, value.body, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
    assert.deepEqual((await value.sessionRef.get()).data(), before);
    assert.equal((await db.collection("cashCountingOperatorKeys").doc(countKey(value.scope)).get()).exists, false);
  }
});

test("source changes after lookup and concurrent registration revalidate instead of duplicating credit", async () => {
  const stale = await fixture("stale"); assert.equal((await sessions.lookupDepositCount(stale.scope, context)).state, "available");
  await stale.sessionRef.collection("operators").doc(`${stale.closureId}_42`).update({ countedCashCents: 10000 });
  await assert.rejects(sessions.registerManualDepositCount(stale.session.id, stale.body, context), error => error.code === "DEPOSIT_COUNT_LEGACY_AMBIGUOUS");
  const value = await fixture("race"), results = await Promise.all([sessions.registerManualDepositCount(value.session.id, value.body, context), sessions.registerManualDepositCount(value.session.id, value.body, context)]);
  assert.deepEqual(results.map(row => row.outcome).sort(), ["existing", "registered"]); assert.equal((await value.sessionRef.get()).get("countedCashCents"), 682510);
});

test("all original session units are authorized before linked legacy count records", async () => {
  const value = await fixture("acl"); await value.sessionRef.update({ kioskIds: [value.unit, "foreign-unit"] });
  const limited = { ...context, isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: [value.unit] }, permissions: { financial: { view: true, cashClosures: { view: true, approve: true } } } };
  const prototype = Object.getPrototypeOf(value.sessionRef), original = prototype.collection; let records = 0;
  prototype.collection = function(name) { if (this.path === value.sessionRef.path && name === "operators") records++; return original.call(this, name); };
  try { await assert.rejects(sessions.lookupDepositCount(value.scope, limited), error => error.code === "DEPOSIT_COUNT_SESSION_FORBIDDEN"); assert.equal(records, 0); }
  finally { prototype.collection = original; }
});

test("the authenticated catalog GET returns available for the proven precomposition case without financial writes", async () => {
  const value = await fixture("http"), before = await raw(value), beforeSession = (await value.sessionRef.get()).data();
  const uid = "deposit-availability-http", email = `${uid}@example.test`, password = "demo-only-password"; users.push(uid);
  await authAdmin.createUser({ uid, email, password }); await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await main.collection("profiles").doc(uid).set({ isDefaultAdmin: true, permissions: { financial: { view: true, cashClosures: { view: true, approve: true } } } });
  await main.collection("users").doc(uid).set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "all", profileCompliance: { status: "complete", policyVersion: 1 } });
  const signed = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  assert.equal(signed.status, 200); const token = (await signed.json()).idToken;
  const { NextRequest } = await import("next/server"), { GET } = await import("../../src/app/api/financial/cash-counting-sessions/[sessionId]/operators/route.ts");
  const response = await GET(new NextRequest(`http://localhost/api/financial/cash-counting-sessions/${value.session.id}/operators?kioskId=${value.unit}&refDate=${date}&operatorId=43`, { headers: { Authorization: `Bearer ${token}` } }), { params: Promise.resolve({ sessionId: value.session.id }) });
  assert.equal(response.status, 200); const result = await response.json(); assert.equal(result.availability.state, "available");
  assert.deepEqual(await raw(value), before); assert.deepEqual((await value.sessionRef.get()).data(), beforeSession);
});

test("historical audit cutoff is projected by the existing list and summary APIs without changing records or creating entitlements", async () => {
  const unit = "deposit-audit-cutoff"; units.push(unit);
  const monthly = [], originals = [];
  for (const [refDate, month] of [["2026-09-30", 9], ["2026-10-01", 10]]) {
    const ref = db.collection("cashClosures").doc(`${unit}_${refDate}`); owned.push(ref);
    await ref.set({ workspaceId: "coala", kioskId: unit, date: refDate, year: 2026, month, status: "pending_review",
      nativeConferenceUpdatedAt: "2026-12-13T00:00:00Z", expectedTotalCents: 13200, reportedTotalCents: 12000,
      countedTotalCents: 8100, approvedSnapshot: { amountCents: 8100, version: 2 }, cashDeposit: { eligibleCents: 8100, paidCents: 0 } });
    const summary = db.collection("cashClosureMonthlySummaries").doc(`coala_${unit}_2026_${month}`); owned.push(summary); monthly.push(summary);
    await summary.set({ workspaceId: "coala", kioskId: unit, year: 2026, month, closureCount: 1,
      pendingCount: 1, partialCount: 1, approvedCount: 0, syncErrorCount: 0, expectedTotalCents: 13200, countedCashCents: 8100, paidCashCents: 0 });
    originals.push({ ref, data: (await ref.get()).data() }, { ref: summary, data: (await summary.get()).data() });
  }
  const uid = "deposit-audit-cutoff-http", email = `${uid}@example.test`, password = "demo-only-password"; users.push(uid);
  await authAdmin.createUser({ uid, email, password }); await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await main.collection("profiles").doc(uid).set({ isDefaultAdmin: true, permissions: { financial: { view: true, cashClosures: { view: true } } } });
  await main.collection("users").doc(uid).set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "all", profileCompliance: { status: "complete", policyVersion: 1 } });
  const signed = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  assert.equal(signed.status, 200); const token = (await signed.json()).idToken, { NextRequest } = await import("next/server");
  const { GET: list } = await import("../../src/app/api/financial/cash-closures/route.ts"), { GET: months } = await import("../../src/app/api/financial/cash-closures/months/route.ts");
  const request = path => new NextRequest(`http://localhost${path}?kioskId=${unit}`, { headers: { Authorization: `Bearer ${token}` } });
  const listed = await list(request("/api/financial/cash-closures")); assert.equal(listed.status, 200);
  const days = (await listed.json()).closures; assert.equal(days.length, 2);
  assert.equal(days.find(row => row.date === "2026-09-30").auditDisposition.state, "historical_cutoff");
  assert.equal(days.find(row => row.date === "2026-10-01").auditDisposition.state, "normal");
  assert.equal(days.every(row => row.status === "pending_review" && row.countedTotalCents === 8100 && row.reportedTotalCents === 12000 && !row.approvedBy && !row.countedBy), true);
  const summariesResponse = await months(request("/api/financial/cash-closures/months")); assert.equal(summariesResponse.status, 200);
  const summaries = (await summariesResponse.json()).summaries, old = summaries.find(row => row.month === 9), current = summaries.find(row => row.month === 10);
  assert.equal(old.auditSummary.pendingCount, 0); assert.equal(old.auditSummary.partialCount, 0); assert.equal(old.auditSummary.historicalClosureCount, 1);
  assert.equal(old.pendingCount, 1); assert.equal(old.partialCount, 1); assert.equal(old.approvedCount, 0);
  assert.equal(current.auditSummary.pendingCount, 1); assert.equal(current.auditSummary.historicalClosureCount, 0);
  for (const { ref, data } of originals) assert.deepEqual((await ref.get()).data(), data);
  assert.equal((await db.collection("cashClosures").where("kioskId", "==", unit).get()).size, 2);
  assert.equal((await db.collection("cashCountingOperatorKeys").where("kioskId", "==", unit).limit(1).get()).empty, true);
});

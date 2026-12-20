import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { summarizeCashClosureLines } from "../../src/features/financial/cash-closures/line-summary.ts";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: mainDb, authAdmin } = await import("../../src/lib/firebase-admin.ts");
const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const { upsertClosureFromPdv, getCashClosure, importNativeCashConference, saveCashClosureDraft, adjustCashClosureExpected, restoreCashClosureExpected, finalizeCashClosureOperator } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { createCashCountingSession, cancelCashCountingSession } = await import("../../src/features/financial/cash-counting-sessions/repository.server.ts");
const workspace = "coala", kioskId = "native-integration-unit", date = "2026-11-28", id = `${kioskId}_${date}`;
const context = { decoded: { uid: "native-integration-user" }, userDoc: {}, workspace_id: workspace, isDefaultAdmin: true, permissions: {} };
const scope = { kioskId, date, pdvFilialId: "101" };
const actor = { userId: context.decoded.uid, userName: "Teste" };
const ownedClosures = new Set([id]);
const raw = [{ codigo: 901, codloja: 101, codusuario: 42, terminal_id: "TERM-A", dt_inicial: `${date}T15:00:00`, dt_final: `${date}T22:00:00`,
  itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorinformado: 120, valorpdv: 132, diferenca: -12 }, { codformapgto: 2, descricaoformapgto: "CARTAO DEBITO", valorinformado: 0, valorpdv: 201, diferenca: -201 }] }];
const call = (ctx = context) => importNativeCashConference({ id, operatorId: "42", raw, context: ctx, scope });
async function rawState(closureId) {
  const parent = db.collection("cashClosures").doc(closureId);
  const [document, lines, canonical, shadow, audit] = await Promise.all([parent.get(), parent.collection("lines").get(), parent.collection("cashClosureOperators").get(), parent.collection("operators").get(), db.collection("cashClosureAuditLogs").where("closureId", "==", closureId).get()]);
  return { header: document.data(), lines: lines.docs.map(row => row.data()), canonical: canonical.docs.map(row => row.data()), shadow: shadow.docs.map(row => row.data()), auditCount: audit.size };
}
test.before(async () => {
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 42, dtrecebimento: `${date}T16:00:00`, valortotal: 281, formaPgtos: [{ nome: "DINHEIRO", valortotal: 80 }, { nome: "CARTAO DEBITO", valortotal: 201 }] }], { workspaceId: workspace, kioskId, kioskName: "Teste", pdvFilialId: "101", date });
  await upsertClosureFromPdv(built, actor);
  await saveCashClosureDraft(id, [{ id: "42_cash", countedCents: 8100, note: "Contagem física teste" }], actor, { editReported: false, editCounted: true });
});
test.after(async () => {
  for (const closureId of ownedClosures) await db.recursiveDelete(db.collection("cashClosures").doc(closureId));
  for (const name of ["cashClosureAuditLogs", "cashClosureMonthlySummaries", "cashClosureUnitSummaries"]) {
    const rows = name === "cashClosureAuditLogs" ? await db.collection(name).where("closureId", "==", id).get() : await db.collection(name).where("kioskId", "==", kioskId).get();
    for (const row of rows.docs) await row.ref.delete();
  }
});

test("A8.4 revalida ambiente e unidade para ajuste e restauração, sem efeito fora do escopo", async () => {
  const unit = "a84-adjust", key = unit + "_" + date;
  ownedClosures.add(key);
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 42,
    dtrecebimento: date + "T16:00:00", valortotal: 80, formaPgtos: [{ nome: "DINHEIRO", valortotal: 80 }] }],
    { workspaceId: workspace, kioskId: unit, kioskName: "Teste", pdvFilialId: "101", date });
  await upsertClosureFromPdv(built, actor);
  const authorized = { id: key, workspaceId: workspace, kioskId: unit };
  const input = { lineId: "42_cash", correctedExpectedCents: 8100, reason: "Conferência sintética" };
  for (const operation of [adjustCashClosureExpected, restoreCashClosureExpected]) {
    const previous = await rawState(key);
    for (const change of [{ workspaceId: "foreign" }, { kioskId: "other" }, { id: "unrelated" }]) {
      await assert.rejects(operation(key, input, actor, { ...authorized, ...change }), /não encontrado/);
      assert.deepEqual(await rawState(key), previous);
    }
    const result = await operation(key, input, actor, authorized);
    assert.equal(result.lines.find(line => line.id === input.lineId).expectedCents, operation === adjustCashClosureExpected ? 8100 : 8000);
  }
});

test("imports missing official channels without rewriting another approved operator", async () => {
  const unit = "native-multiple-operators", closureId = `${unit}_${date}`;
  ownedClosures.add(closureId);
  const built = buildCashClosureFromPdv([
    { codcupom: 1, usuariorecebimento_id: 42, dtrecebimento: `${date}T16:00:00`, valortotal: 281, formaPgtos: [{ nome: "DINHEIRO", valortotal: 80 }, { nome: "CARTAO DEBITO", valortotal: 201 }] },
    { codcupom: 2, usuariorecebimento_id: 99, dtrecebimento: `${date}T16:00:00`, valortotal: 50, formaPgtos: [{ nome: "DINHEIRO", valortotal: 50 }] },
  ], { workspaceId: workspace, kioskId: unit, kioskName: "Teste", pdvFilialId: "101", date });
  await upsertClosureFromPdv(built, actor);
  await saveCashClosureDraft(closureId, [{ id: "99_cash", reportedCents: 5000, countedCents: 5000 }], actor, { editReported: true, editCounted: true });
  await finalizeCashClosureOperator(closureId, "99", actor, { legacyImmediateAllocation: true, authorizationContext: context });
  const otherRef = db.collection("cashClosures").doc(closureId).collection("cashClosureOperators").doc("99");
  const other = (await otherRef.get()).data();
  assert.ok(other); assert.equal(other.status, "approved"); assert.equal(other.approvedBy, actor.userId);
  const headerBefore = (await db.collection("cashClosures").doc(closureId).get()).data();
  assert.equal(headerBefore.operatorCount, 2); assert.equal(headerBefore.finalizedOperatorCount, 1);
  assert.equal(headerBefore.finalizedCountedCashCents, 5000);
  const otherLineRef = db.collection("cashClosures").doc(closureId).collection("lines").doc("99_cash");
  const otherLine = (await otherLineRef.get()).data();
  const rawWithPix = [{ ...raw[0], itens: [raw[0].itens[0], { codformapgto: 3, descricaoformapgto: "PIX STONE", valorinformado: 0, valorpdv: 13, diferenca: -13 }] }];
  const result = await importNativeCashConference({ id: closureId, operatorId: "42", raw: rawWithPix, context, scope: { kioskId: unit, date, pdvFilialId: "101" } });
  const pix = result.lines.find(line => line.id === "42_pix");
  assert.equal(pix.expectedCents, 1300); assert.equal(pix.reportedCents, 0); assert.equal(pix.countedCents, null);
  assert.equal(pix.nativeConference.entries[0].operatorId, "42");
  const missing = result.lines.find(line => line.id === "42_debit_card");
  assert.equal(missing.nativeConferenceMissing, true); assert.equal(missing.reportedCents, null); assert.equal(missing.countedCents, null);
  const summary = summarizeCashClosureLines(result.lines.filter(line => line.operatorId === "42"));
  assert.equal(summary.expected, 14500); assert.equal(summary.sourceMissing, 1); assert.equal(summary.unreported, 0);
  assert.deepEqual((await otherRef.get()).data(), other);
  assert.deepEqual((await otherLineRef.get()).data(), otherLine);
  assert.equal(result.closure.pdvChangedAfterApproval, false);
  const rawHeader = (await db.collection("cashClosures").doc(closureId).get()).data();
  assert.equal(rawHeader.operatorCount, 2); assert.equal(rawHeader.finalizedOperatorCount, 1);
  for (const field of ["finalizedCountedTotalCents", "finalizedCountedCashCents", "finalizedDifferenceTotalCents", "finalizedCashDifferences", "cashDeposit"]) assert.deepEqual(rawHeader[field], headerBefore[field], field);
  assert.equal((await db.collection("cashClosures").doc(closureId).collection("operators").get()).size, 0);
  await assert.rejects(finalizeCashClosureOperator(closureId, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context }), /Preencha/);
  await saveCashClosureDraft(closureId, [
    { id: "42_cash", countedCents: 13200 }, { id: "42_pix", countedCents: 1300 }, { id: "42_debit_card", countedCents: 20100 },
  ], actor, { editReported: false, editCounted: true });
  const countedMissing = (await getCashClosure(closureId)).lines.find(line => line.id === "42_debit_card");
  assert.equal(countedMissing.reportedCents, null); assert.equal(countedMissing.countedCents, 20100);
  assert.equal(countedMissing.differenceCents, null); assert.equal(countedMissing.conferenceDifferenceCents, null);
  assert.equal(countedMissing.expectedCents, missing.expectedCents); // retained coupon evidence, not an official value
  const missingSession = await createCashCountingSession({ workspaceId: workspace, units: [{ id: unit, name: "Teste" }], actor });
  try {
    await saveCashClosureDraft(closureId, [{ id: countedMissing.id, reportedCents: 20100, countedCents: 20101 }], actor, { editReported: true, editCounted: true, countingSessionId: missingSession.id });
    const compatibleMissing = (await getCashClosure(closureId)).lines.find(line => line.id === countedMissing.id);
    assert.equal(compatibleMissing.countedCents, 20101); assert.equal(compatibleMissing.reportedCents, null);
    assert.equal(compatibleMissing.nativeConferenceMissing, true); assert.equal(compatibleMissing.differenceCents, null);
    await assert.rejects(saveCashClosureDraft(closureId, [{ id: countedMissing.id, reportedCents: 20100 }], actor, { editReported: true, editCounted: false }), /não pode ser editado/);
    await saveCashClosureDraft(closureId, [{ id: countedMissing.id, countedCents: 20100 }], actor, { editReported: false, editCounted: true });
  } finally {
    await cancelCashCountingSession({ workspaceId: workspace, sessionId: missingSession.id, reason: "Limpar sessão demo do teste", actor });
    await db.recursiveDelete(db.collection("cashCountingSessions").doc(missingSession.id));
  }
  const finalized = await finalizeCashClosureOperator(closureId, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context });
  assert.equal(finalized.operator.status, "approved");
  const retained = (await getCashClosure(closureId)).lines.find(line => line.id === "42_debit_card");
  assert.equal(retained.nativeConferenceMissing, true); assert.equal(retained.reportedCents, null);
  assert.equal(retained.countedCents, 20100); assert.equal(retained.countedBy, actor.userId);
  assert.equal(retained.differenceCents, null);
  const finalizedSummary = summarizeCashClosureLines((await getCashClosure(closureId)).lines.filter(line => line.operatorId === "42"));
  assert.equal(finalizedSummary.pending, 0); assert.equal(finalizedSummary.difference, null); assert.equal(finalizedSummary.partial, true);
  assert.deepEqual((await otherRef.get()).data(), other);
  assert.deepEqual((await otherLineRef.get()).data(), otherLine);
});

test("canonical approval blocks import under a draft parent regardless of absent or draft shadow", async () => {
  for (const shadowDraft of [false, true]) {
    const unit = `native-approved-guard-${shadowDraft}`, closureId = `${unit}_${date}`;
    ownedClosures.add(closureId);
    const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 42, dtrecebimento: `${date}T16:00:00`, valortotal: 80, formaPgtos: [{ nome: "DINHEIRO", valortotal: 80 }] }], { workspaceId: workspace, kioskId: unit, kioskName: "Teste", pdvFilialId: "101", date });
    await upsertClosureFromPdv(built, actor);
    await saveCashClosureDraft(closureId, [{ id: "42_cash", reportedCents: 8000, countedCents: 8100 }], actor, { editReported: true, editCounted: true });
    await finalizeCashClosureOperator(closureId, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context });
    const parent = db.collection("cashClosures").doc(closureId);
    await parent.update({ status: "draft" }); // raw historical header can be stale
    if (shadowDraft) await parent.collection("operators").doc("42").set({ operatorId: "42", status: "draft", marker: "preexisting-shadow-fixture" });
    const before = await rawState(closureId);
    assert.equal(before.header.status, "draft"); assert.equal(before.canonical[0].status, "approved");
    await assert.rejects(importNativeCashConference({ id: closureId, operatorId: "42", raw, context, scope: { kioskId: unit, date, pdvFilialId: "101" } }), /finalizado/);
    assert.deepEqual(await rawState(closureId), before);
  }
});

test("native HTTP route authenticates, rejects invalid body/unit and imports with a mocked provider", async () => {
  const unit = "native-http-unit", closureId = `${unit}_${date}`;
  const raceUnit = "native-http-approval-race", raceId = `${raceUnit}_${date}`;
  ownedClosures.add(closureId);
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 42, dtrecebimento: `${date}T16:00:00`, valortotal: 80, formaPgtos: [{ nome: "DINHEIRO", valortotal: 80 }] }], { workspaceId: workspace, kioskId: unit, kioskName: "Teste", pdvFilialId: "101", date });
  await upsertClosureFromPdv(built, actor);
  await mainDb.collection("kiosks").doc(unit).set({ name: "Teste", pdvFilialId: "101" });
  const actors = [{ uid: "native-http-allowed", units: [unit, raceUnit] }, { uid: "native-http-denied", units: ["another-unit"] }];
  const password = "demo-native-password";
  const tokens = [];
  for (const user of actors) {
    const email = `${user.uid}@example.test`;
    await authAdmin.createUser({ uid: user.uid, email, password });
    await authAdmin.setCustomUserClaims(user.uid, { profileId: user.uid, sessionVersion: 0 });
    await mainDb.collection("profiles").doc(user.uid).set({ permissions: { financial: { view: true, cashClosures: { view: true, resync: true } } } });
    await mainDb.collection("users").doc(user.uid).set({ username: "Teste", email, profileId: user.uid, isActive: true, sessionVersion: 0, unitAccessScope: "selected", unitAccessUnitIds: user.units, profileCompliance: { status: "complete", policyVersion: 1 } });
    const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
    assert.equal(response.ok, true); tokens.push((await response.json()).idToken);
  }
  const { POST } = await import("../../src/app/api/financial/cash-closures/[closureId]/native-conference/route.ts");
  const request = (token, body, targetId = closureId) => POST(new NextRequest(`http://localhost/api/financial/cash-closures/${targetId}/native-conference`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ closureId: targetId }) });
  const originalFetch = globalThis.fetch;
  const envKeys = ["PDVLEGAL_COD_EMPRESA", "PDVLEGAL_TOKEN", "PDVLEGAL_USERNAME", "PDVLEGAL_PASSWORD"];
  const savedEnv = envKeys.map(key => process.env[key]);
  let calls = 0;
  let beforeNativeResponse = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.tabletcloud.com.br")) {
      calls++;
      if (url.endsWith("/token")) return Response.json({ access_token: "mock-provider-token" });
      assert.equal(url, `https://api.tabletcloud.com.br/conferenciacaixa/get/${date}/${date}/101`);
      if (beforeNativeResponse) { await beforeNativeResponse(); beforeNativeResponse = null; }
      return Response.json(raw);
    }
    return originalFetch(input, init);
  };
  envKeys.forEach(key => { process.env[key] = "demo-only"; });
  try {
    assert.equal((await request(null, { operatorId: "42" })).status, 401);
    assert.equal((await request(tokens[0], { operatorId: "42", reportedCents: 1 })).status, 400);
    assert.equal((await request(tokens[1], { operatorId: "42" })).status, 403);
    assert.equal(calls, 0);
    const response = await request(tokens[0], { operatorId: "42" });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.lines.find(line => line.channel === "cash").reportedCents, 12000);
    assert.equal(payload.lines.find(line => line.channel === "debit_card").countedCents, null);
    assert.equal(calls, 2);
    assert.equal((await db.collection("cashClosures").doc(closureId).collection("operators").get()).size, 0);
    ownedClosures.add(raceId);
    const racing = buildCashClosureFromPdv([
      { codcupom: 1, usuariorecebimento_id: 42, dtrecebimento: `${date}T16:00:00`, valortotal: 80, formaPgtos: [{ nome: "DINHEIRO", valortotal: 80 }] },
      { codcupom: 2, usuariorecebimento_id: 43, dtrecebimento: `${date}T16:00:00`, valortotal: 10, formaPgtos: [{ nome: "DINHEIRO", valortotal: 10 }] },
    ], { workspaceId: workspace, kioskId: raceUnit, kioskName: "Teste", pdvFilialId: "101", date });
    await upsertClosureFromPdv(racing, actor);
    await mainDb.collection("kiosks").doc(raceUnit).set({ name: "Teste", pdvFilialId: "101" });
    await saveCashClosureDraft(raceId, [{ id: "42_cash", reportedCents: 8000, countedCents: 8100 }], actor, { editReported: true, editCounted: true });
    let afterApproval;
    beforeNativeResponse = async () => {
      await finalizeCashClosureOperator(raceId, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context });
      afterApproval = await rawState(raceId);
      assert.equal(afterApproval.header.status, "pending_review");
      assert.equal(afterApproval.canonical.find(row => row.operatorId === "42").status, "approved");
    };
    const blocked = await request(tokens[0], { operatorId: "42" }, raceId);
    assert.equal(blocked.status, 503); assert.ok(afterApproval); assert.equal(beforeNativeResponse, null);
    assert.deepEqual(await rawState(raceId), afterApproval);
  } finally {
    globalThis.fetch = originalFetch;
    envKeys.forEach((key, index) => savedEnv[index] === undefined ? delete process.env[key] : process.env[key] = savedEnv[index]);
    for (const user of actors) { await authAdmin.deleteUser(user.uid); await mainDb.collection("profiles").doc(user.uid).delete(); await mainDb.collection("users").doc(user.uid).delete(); }
    for (const unitId of [unit, raceUnit]) await mainDb.collection("kiosks").doc(unitId).delete();
  }
});

test("cash inventory actor references require the declared parent, its workspace and its unit", async () => {
  const { sourceById } = await import("../../src/features/privacy/person-inventory.ts");
  const { canViewPersonSourceRow } = await import("../../src/features/privacy/person-inventory.server.ts");
  const scoped = { ...context, isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: [kioskId] }, permissions: { financial: { view: true, cashClosures: { view: true } } } };
  const line = await db.collection("cashClosures").doc(id).collection("lines").doc("42_cash").get();
  const operator = await db.collection("cashClosures").doc(id).collection("cashClosureOperators").doc("42").get();
  assert.equal(operator.exists, true);
  assert.equal(await canViewPersonSourceRow(scoped, sourceById("cash-closure-line-counters"), line), true);
  assert.equal(await canViewPersonSourceRow(scoped, sourceById("cash-closure-operator-approvers"), operator), true);
  assert.equal(await canViewPersonSourceRow({ ...scoped, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["another"] } }, sourceById("cash-closure-line-counters"), line), false);
  const approved = await db.collection("cashClosures").doc(`native-multiple-operators_${date}`).collection("cashClosureOperators").doc("99").get();
  assert.equal(approved.get("approvedBy"), actor.userId);
  assert.equal(await canViewPersonSourceRow({ ...scoped, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["native-multiple-operators"] } }, sourceById("cash-closure-operator-approvers"), approved), true);
  const spoofParent = db.collection("native-spoof-parent").doc("doc");
  const foreignParent = db.collection("cashClosures").doc("native-spoof-closure");
  try {
    const spoof = spoofParent.collection("lines").doc("line");
    await spoof.set({ countedBy: actor.userId, workspaceId: workspace, kioskId });
    assert.equal(await canViewPersonSourceRow(scoped, sourceById("cash-closure-line-counters"), await spoof.get()), false);
    await foreignParent.set({ workspaceId: "another", kioskId });
    const child = foreignParent.collection("lines").doc("line");
    await child.set({ countedBy: actor.userId, workspaceId: workspace, kioskId });
    assert.equal(await canViewPersonSourceRow(scoped, sourceById("cash-closure-line-counters"), await child.get()), false);
    await foreignParent.update({ workspaceId: workspace, kioskId: "another" });
    assert.equal(await canViewPersonSourceRow(scoped, sourceById("cash-closure-line-counters"), await child.get()), false);
  } finally { await db.recursiveDelete(spoofParent); await db.recursiveDelete(foreignParent); }
});
test("native hydration is scoped, preserves human count and is idempotent", async () => {
  const before = await getCashClosure(id);
  await assert.rejects(call({ ...context, workspace_id: "another" }), /Escopo/);
  await assert.rejects(call({ ...context, isDefaultAdmin: false, permissions: { financial: { view: true, cashClosures: { view: true } } } }), /permissão/);
  assert.equal((await getCashClosure(id)).closure.sourceHash, before.closure.sourceHash);
  const result = await call();
  const cash = result.lines.find(line => line.channel === "cash");
  assert.equal(cash.expectedCents, 13200); assert.equal(cash.reportedCents, 12000); assert.equal(cash.countedCents, 8100);
  assert.equal(cash.countedBy, actor.userId); assert.equal(cash.countedAt, before.lines.find(line => line.channel === "cash").countedAt);
  const card = result.lines.find(line => line.channel === "debit_card");
  assert.equal(card.reportedCents, 0); assert.equal(card.countedCents, null);
  assert.equal((await call()).changed, false);
  const read = await getCashClosure(id);
  assert.equal(read.lines.find(line => line.channel === "debit_card").reportedCents, 0);
  await assert.rejects(saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999 }], actor, { editReported: true, editCounted: false }), /não pode ser editado/);
  const official = { expected: cash.expectedCents, source: cash.nativeConference, reported: cash.reportedCents, by: cash.reportedBy, at: cash.reportedAt };
  await assert.rejects(saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999, countedCents: 8200 }], actor, { editReported: true, editCounted: false }), /não pode ser editado/);
  await assert.rejects(saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999, countedCents: 8200 }], actor, { editReported: true, editCounted: true, requireCountingSessionForCountedChanges: true }), /sessão/);
  await assert.rejects(saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999, countedCents: 8100 }], actor, { editReported: true, editCounted: true }), /sessão/);
  await assert.rejects(saveCashClosureDraft(id, [{ id: card.id, reportedCents: 999, countedCents: null }], actor, { editReported: true, editCounted: true }), /sessão/);
  assert.equal((await getCashClosure(id)).lines.find(line => line.id === cash.id).countedCents, 8100);
  const session = await createCashCountingSession({ workspaceId: workspace, units: [{ id: kioskId, name: "Teste" }], actor });
  try {
    const countedPermissions = { editReported: true, editCounted: true, requireCountingSessionForCountedChanges: true, countingSessionId: session.id };
    await assert.rejects(saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999, countedCents: 8100 }], actor, { ...countedPermissions, editCounted: false }), /não pode ser editado/);
    await saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999, countedCents: 8100 }, { id: card.id, reportedCents: 999, countedCents: null }], actor, countedPermissions);
    const unchanged = await getCashClosure(id);
    const sameCash = unchanged.lines.find(line => line.id === cash.id);
    assert.deepEqual({ expected: sameCash.expectedCents, source: sameCash.nativeConference, reported: sameCash.reportedCents, by: sameCash.reportedBy, at: sameCash.reportedAt }, official);
    assert.deepEqual(unchanged.lines.find(line => line.id === card.id), read.lines.find(line => line.id === card.id));
    await saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999, countedCents: 8101 }], actor, countedPermissions);
    const compatible = (await getCashClosure(id)).lines.find(line => line.id === cash.id);
    assert.equal(compatible.countedCents, 8101); assert.equal(compatible.countedBy, actor.userId);
    assert.deepEqual({ expected: compatible.expectedCents, source: compatible.nativeConference, reported: compatible.reportedCents, by: compatible.reportedBy, at: compatible.reportedAt }, official);
    await saveCashClosureDraft(id, [{ id: cash.id, reportedCents: 999, countedCents: 8100 }], actor, countedPermissions);
  } finally {
    await cancelCashCountingSession({ workspaceId: workspace, sessionId: session.id, reason: "Limpar sessão demo do teste", actor });
    await db.recursiveDelete(db.collection("cashCountingSessions").doc(session.id));
  }
  await assert.rejects(adjustCashClosureExpected(id, { lineId: cash.id, correctedExpectedCents: 999, reason: "Tentativa indevida" }, actor, { id, workspaceId: workspace, kioskId }), /não pode ser editado/);
  await assert.rejects(finalizeCashClosureOperator(id, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context }), /Preencha/);
  await saveCashClosureDraft(id, [{ id: card.id, countedCents: 20100 }], actor, { editReported: false, editCounted: true });
  const finalized = await finalizeCashClosureOperator(id, "42", actor, { legacyImmediateAllocation: true, authorizationContext: context });
  assert.equal(finalized.operator.status, "approved");
  await assert.rejects(call(), /finalizado/);
  assert.equal((await getCashClosure(id)).closure.status, "approved");
  assert.equal((await getCashClosure(id)).lines.find(line => line.channel === "cash").countedCents, 8100);
});

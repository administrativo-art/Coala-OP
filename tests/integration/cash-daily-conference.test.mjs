import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: main, authAdmin } = await import("../../src/lib/firebase-admin.ts");
const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const { readCashConferenceBase, persistCashConferenceDiagnostic, upsertClosureFromPdv } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { createCashConferenceCollector, observeCashConference, DAILY_CONFERENCE_LIMITS } = await import("../../src/features/financial/cash-closures/daily-conference.server.ts");
const { buildCashConferenceDiagnostic, importedSourceReference, officialSourceReference, approvalSourceReference } = await import("../../src/features/financial/cash-closures/daily-conference.ts");
const { POST: SYNC } = await import("../../src/app/api/financial/cash-closures/sync/route.ts");
const { GET, POST } = await import("../../src/app/api/financial/cash-closures/[closureId]/daily-conference/route.ts");
const { POST: JOB } = await import("../../src/app/api/jobs/cash-closures/daily-sync/route.ts");
const date = "2026-11-28", kioskId = "daily-conference-demo", id = `${kioskId}_${date}`, workspaceId = "coala";
const actor = { userId: "daily-conference-admin", userName: "Demo" };
const unit = { id: kioskId, name: "Demo", pdvFilialId: "101" };
const parent = db.collection("cashClosures").doc(id);
const coupon = (code, amount, extra = {}) => ({ codcupom: code, usuariorecebimento_id: 42, terminal_id: "TERM-A", dtrecebimento: `${date}T16:00:00`, valortotal: amount,
  formaPgtos: [{ nome: "DINHEIRO", valortotal: amount }], ...extra });
const conference = (extra = {}) => ({ codigo: 901, codloja: 101, codusuario: 42, terminal_id: "TERM-A", dt_inicial: `${date}T15:00:00`, dt_final: `${date}T22:00:00`,
  itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 132, valorinformado: 120, diferenca: -12 }], ...extra });
const fund = { id: "fund-1", identitySource: "provider", kind: "supply", amountCents: 4000, date, occurredAt: `${date}T15:00:00`, operatorId: "42", terminalId: "TERM-A", paymentMethodId: "1", paymentMethodName: "DINHEIRO", isCash: true, cancelled: false };
const context = { workspaceId, kioskId, kioskName: "Demo", pdvFilialId: "101", date, movementDates: [date], cashMovements: [fund], nativeConferences: [conference()] };
const makeBuild = amount => buildCashClosureFromPdv([coupon(1, amount)], context);
const tokens = [], fetchOriginal = globalThis.fetch;
const environment = { PDVLEGAL_COD_EMPRESA: "demo", PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo", PDVLEGAL_PASSWORD: "demo", CASH_CLOSURE_JOB_SECRET: "demo-daily-conference" };
const previousEnv = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
let failSource = false;
const calls = [];
const request = (method, token, body) => new NextRequest(`http://localhost/api/financial/cash-closures/${id}/daily-conference`, {
  method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" }, ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
});
const routeContext = { params: Promise.resolve({ closureId: id }) };
async function raw() {
  const [header, lines, operators] = await Promise.all([parent.get(), parent.collection("lines").get(), parent.collection("cashClosureOperators").get()]);
  return { head: header.data(), parentUpdateTime: header.updateTime?.toMillis(), lines: lines.docs.map(row => row.data()), operators: operators.docs.map(row => row.data()) };
}
async function cleanAudit() {
  const rows = await db.collection("cashClosureAuditLogs").where("closureId", "==", id).get();
  await Promise.all(rows.docs.map(row => row.ref.delete()));
}
async function persist(base, diagnostic, previousDiagnostic = base.diagnostic?.fingerprint ?? null) {
  return persistCashConferenceDiagnostic({ id, scope: { workspaceId, kioskId, filialId: "101", date }, actor,
    expectedBinding: importedSourceReference(base.closure, base.lines).binding, expectedOfficialBinding: officialSourceReference(base.lines), expectedApprovalBinding: approvalSourceReference(base.closure, base.operators), previousDiagnostic, diagnostic });
}
const observe = extra => observeCashConference({ workspaceId, unit, date, actor, ...extra });

test.before(async () => {
  Object.assign(process.env, environment);
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (!url.startsWith("https://api.tabletcloud.com.br")) return fetchOriginal(input, init);
    calls.push(url);
    if (failSource) return Response.json({}, { status: 503 });
    assert.ok(init.signal instanceof AbortSignal);
    if (url.endsWith("/token")) return Response.json({ access_token: "demo-token" });
    if (url.includes("/conferenciacaixa/get/")) return Response.json([conference()]);
    if (url.includes("/cupom/get/")) return Response.json([coupon(1, 80), coupon(2, 12)]);
    if (url.includes("/getSuprimento/")) return Response.json([{ codigo: "fund-1", codloja: 101, codusuario: 42, terminal_id: "TERM-A", data: `${date}T15:00:00`, valor: 40, codformapgto: 1 }]);
    if (url.includes("/getSangria/")) return Response.json([]);
    if (url.endsWith("/formapagamentopdv/get")) return Response.json([{ codigo: 1, nome: "DINHEIRO" }]);
    if (url.endsWith("/usuariopdv/get")) return Response.json([]);
    throw new Error("Unexpected demo provider path");
  };
  for (const [uid, admin] of [[actor.userId, true], ["daily-conference-restricted", false], ["daily-conference-viewer", false]]) {
    const email = `${uid}@example.test`, password = "demo-daily-password";
    await authAdmin.createUser({ uid, email, password });
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await main.collection("profiles").doc(uid).set({ isDefaultAdmin: admin, permissions: { financial: { view: true, cashClosures: { view: true, resync: uid !== "daily-conference-viewer" } } } });
    await main.collection("users").doc(uid).set({ username: "Demo", email, profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "selected", unitAccessUnitIds: [uid === "daily-conference-viewer" ? kioskId : "different-unit"], profileCompliance: { status: "complete", policyVersion: 1 } });
    const response = await fetchOriginal(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }),
    }); tokens.push((await response.json()).idToken);
  }
  await main.collection("kiosks").doc(kioskId).set({ workspaceId, name: "Demo", pdvFilialId: "101" });
});
test.beforeEach(async () => {
  failSource = false; calls.length = 0;
  await db.recursiveDelete(parent); await cleanAudit();
  await upsertClosureFromPdv(makeBuild(80), actor);
  await parent.collection("lines").doc("42_cash").update({ countedCents: 8100, countedBy: "human-demo", countedAt: "2026-12-12T23:00:00Z" });
});
test.after(async () => {
  globalThis.fetch = fetchOriginal;
  for (const [key, value] of Object.entries(previousEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await db.recursiveDelete(parent); await cleanAudit(); await main.collection("kiosks").doc(kioskId).delete();
  for (const uid of [actor.userId, "daily-conference-restricted", "daily-conference-viewer"]) { await authAdmin.deleteUser(uid); await main.collection("profiles").doc(uid).delete(); await main.collection("users").doc(uid).delete(); }
});

test("HTTP scope and observation persist only versioned diagnostics, never finance or the parent summary trigger", async () => {
  const before = await raw();
  assert.equal((await GET(request("GET"), routeContext)).status, 401);
  assert.equal((await GET(request("GET", tokens[1]), routeContext)).status, 403);
  assert.equal((await GET(request("GET", tokens[2]), routeContext)).status, 200);
  assert.equal((await POST(request("POST", tokens[2]), routeContext)).status, 403);
  assert.equal((await POST(request("POST", tokens[0], { countedCents: 0 }), routeContext)).status, 400);
  const response = await POST(request("POST", tokens[0]), routeContext);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.status, "stored"); assert.equal(result.dto.diagnostic.state, "diverge");
  assert.equal(result.dto.diagnostic.imported[0].differenceCents, -1200);
  assert.equal(result.dto.diagnostic.candidate.comparisons[0].state, "confere");
  assert.equal(result.dto.operators[0].dailyChannels[0].finance.amountCents, 8100);
  assert.deepEqual(await raw(), before);
  const saved = await readCashConferenceBase(id);
  assert.equal(saved.diagnostic.fingerprint, result.dto.diagnostic.fingerprint);
  const audits = await db.collection("cashClosureAuditLogs").where("closureId", "==", id).get();
  assert.equal(audits.docs.filter(row => row.get("action") === "cash_conference_diagnosed").length, 1);
  assert.equal(audits.docs.filter(row => row.get("action") === "cash_conference_state").length, 1);
  const replay = await POST(request("POST", tokens[0]), routeContext);
  assert.equal((await replay.json()).status, "unchanged");
  assert.equal((await readCashConferenceBase(id)).diagnostic.observedAt, saved.diagnostic.observedAt);
  assert.equal((await db.collection("cashClosureAuditLogs").where("closureId", "==", id).get()).size, audits.size);
  assert.equal((await GET(request("GET", tokens[0]), routeContext)).status, 200);
  await parent.update({ workspaceId: "other" });
  assert.equal((await GET(request("GET", tokens[0]), routeContext)).status, 403);
});

test("failed collection retains previous comparison/time and no current success or zero is fabricated", async () => {
  await observe(); const before = await readCashConferenceBase(id), state = await raw();
  failSource = true;
  const result = await observe();
  assert.equal(result.status, "source_unavailable"); assert.equal(result.attempt.state, "failed");
  assert.equal(result.dto.diagnostic.observedAt, before.diagnostic.observedAt);
  assert.equal(result.dto.diagnostic.fingerprint, before.diagnostic.fingerprint);
  assert.deepEqual(await raw(), state);
});

test("CAS ignores human counting but rejects imported/native changes and concurrent diagnostic versions", async () => {
  let base = await readCashConferenceBase(id);
  const diagnostic = buildCashConferenceDiagnostic({ ...base, officialRaw: [conference()], observedAt: "2026-12-13T00:00:00Z" });
  await parent.collection("lines").doc("42_cash").update({ countedCents: 8200, countedBy: "human-new" });
  assert.equal((await persist(base, diagnostic)).status, "stored");
  base = await readCashConferenceBase(id);
  const changed = buildCashConferenceDiagnostic({ ...base, officialRaw: [conference({ itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 140, valorinformado: 120, diferenca: -20 }] })], observedAt: "2026-12-13T01:00:00Z" });
  await parent.collection("lines").doc("42_cash").update({ "pdvSales.amountCents": 7900 });
  assert.equal((await persist(base, changed)).status, "superseded");
  assert.equal((await readCashConferenceBase(id)).diagnostic.fingerprint, diagnostic.fingerprint);
  await parent.collection("lines").doc("42_cash").update({ "pdvSales.amountCents": 8000, nativeConferenceMissing: true });
  assert.equal((await persist(base, changed)).status, "superseded");
  await parent.collection("lines").doc("42_cash").update({ nativeConferenceMissing: false });
  assert.equal((await persist(base, changed, null)).status, "superseded");
});

test("approved canonical history and per-line evidence survive a fresh import, including approval after collection", async () => {
  const collected = makeBuild(92);
  await parent.collection("cashClosureOperators").doc("42").update({ status: "approved", approvedBy: actor.userId, approvedAt: "2026-12-12T23:00:00Z" });
  const before = await raw();
  await upsertClosureFromPdv(collected, actor, { nativeConferences: [conference()] });
  const after = await raw();
  assert.deepEqual(after.lines, before.lines); assert.deepEqual(after.operators, before.operators);
  assert.equal(after.head.pdvSales.amountCents, 8000);
  assert.equal((await parent.collection("operators").get()).empty, true);
  const result = await observe();
  assert.equal(result.dto.diagnostic.state, "diverge");
  assert.equal(result.dto.diagnostic.candidate.comparisons[0].state, "confere");
  assert.deepEqual((await raw()).lines, before.lines);
});

test("create-only import uses one collected projection and native-only operator remains unknown, never auto-approved", async () => {
  await db.recursiveDelete(parent);
  const provider = { token: async () => "demo", conferences: async () => [conference()], coupons: async () => [],
    movements: async () => ({ withdrawals: [], supplies: [], paymentMethods: [] }), users: async () => [] };
  const result = await observe({ createIfMissing: true, collector: createCashConferenceCollector(provider) });
  const state = await raw();
  assert.equal(state.head.status, "draft"); assert.equal(state.head.pdvSales.amountCents, null);
  assert.equal(state.lines[0].expectedCents, 13200); assert.equal(state.lines[0].reportedCents, 12000);
  assert.equal(state.lines[0].countedCents, null); assert.equal(state.lines[0].pdvSales.amountCents, null);
  assert.equal(result.dto.diagnostic.state, "evidencia_insuficiente");
  const protectedState = await raw();
  const skipped = await upsertClosureFromPdv(makeBuild(92), actor, { createOnly: true });
  assert.equal(skipped.sourceChanged, false); assert.equal(skipped.didImport, false);
  assert.deepEqual(await raw(), protectedState);
});

test("injected collector caches token/filial/day and global movements, D-2 only for the exact cross-midnight window", async () => {
  const counts = { token: 0, native: 0, coupons: [], movements: [], users: 0 }, deadlines = [];
  const provider = {
    token: async limits => { counts.token++; deadlines.push(limits.deadlineAt); return "demo"; },
    conferences: async (_token, _date, filial, limits) => { counts.native++; deadlines.push(limits.deadlineAt); return [conference({ codloja: Number(filial), ...(filial === "102" ? { dt_inicial: "2026-11-27T23:00:00" } : {}) })]; },
    coupons: async (_token, day, filial) => { counts.coupons.push(`${filial}:${day}`); return []; },
    movements: async (_token, day) => { counts.movements.push(day); return { withdrawals: [], supplies: [], paymentMethods: [] }; },
    users: async () => { counts.users++; return []; },
  };
  const collector = createCashConferenceCollector(provider), deadline = Date.now() + 30000, signal = AbortSignal.timeout(30000);
  const [a, same, b] = await Promise.all([collector.collect("101", date, signal, deadline), collector.collect("101", date, signal, deadline), collector.collect("102", date, signal, deadline)]);
  assert.equal(a, same); assert.deepEqual(a.collectedDates, [date]); assert.deepEqual(b.collectedDates, ["2026-11-27", date]);
  await Promise.all([collector.names(signal, deadline), collector.names(signal, deadline)]);
  assert.equal(counts.token, 1); assert.equal(counts.native, 2); assert.equal(counts.users, 1);
  assert.equal(counts.coupons.length, 3); assert.deepEqual(counts.movements.sort(), ["2026-11-27", date]);
  assert.ok(deadlines.every(value => value === deadline)); assert.equal(collector.stats().apiCalls, 13);
});

test("injected deadline/abort cancels in-flight collection and incomplete movement shapes cannot certify zero", async () => {
  let ready; const entered = new Promise(resolve => { ready = resolve; });
  const provider = { token: async () => "demo", conferences: async () => [conference()], users: async () => [],
    movements: async () => ({ withdrawals: [], supplies: [], paymentMethods: [] }),
    coupons: async (_token, _day, _filial, limits) => new Promise((_resolve, reject) => { ready(); limits.signal.addEventListener("abort", () => reject(limits.signal.reason), { once: true }); }) };
  const controller = new AbortController(), collector = createCashConferenceCollector(provider);
  const pending = collector.collect("101", date, controller.signal, Date.now() + 30000);
  await entered; controller.abort(new Error("demo abort")); await assert.rejects(pending, error => error.reasonCode === "CANCELLED" && error.stage === "coupons_fetch");
  await assert.rejects(async () => collector.collect("101", date, AbortSignal.timeout(1000), Date.now() - 1), error => error.reasonCode === "EVIDENCE_DEADLINE");
  const invalid = createCashConferenceCollector({ ...provider, coupons: async () => [], movements: async () => ({ withdrawals: {}, supplies: [], paymentMethods: [] }) });
  await assert.rejects(invalid.collect("101", date, AbortSignal.timeout(30000), Date.now() + 30000), error => error.reasonCode === "MOVEMENT_ENVELOPE_INVALID" && error.stage === "withdrawals_validate");
  const oversized = createCashConferenceCollector({ ...provider, coupons: async () => [], token: async limits => { limits.onBytes(DAILY_CONFERENCE_LIMITS.totalBytes + 1); return "demo"; } });
  await assert.rejects(oversized.collect("101", date, AbortSignal.timeout(30000), Date.now() + 30000), error => error.reasonCode === "BUDGET_EXCEEDED");
});

test("daily job requires its service secret and observes existing closure without financial resync", async () => {
  const call = secret => JOB(new NextRequest("http://localhost/api/jobs/cash-closures/daily-sync", { method: "POST", headers: { "Content-Type": "application/json", ...(secret ? { Authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify({ date }) }), {});
  assert.equal((await call()).status, 401);
  const before = await raw(), response = await call(environment.CASH_CLOSURE_JOB_SECRET);
  assert.equal(response.status, 200); const result = await response.json();
  assert.equal(result.results.length, 1); assert.equal(result.results[0].status, "success");
  assert.deepEqual(await raw(), before);
});


test("new day commits the exact collected line evidence and replay never substitutes another collection", async () => {
  await db.recursiveDelete(parent);
  const result = await observe({ createIfMissing: true });
  const base = await readCashConferenceBase(id), line = base.lines[0];
  assert.equal(result.dto.diagnostic.state, "confere");
  assert.equal(base.closure.source.couponCount, 2); assert.equal(line.pdvSales.amountCents, 9200);
  assert.equal(base.closure.importSnapshot.kind, "collection-manifest"); assert.deepEqual(base.closure.importSnapshot.windows, []);
  assert.equal(line.importEvidence.amounts.salesCents, 9200);
  assert.equal(line.importEvidence.amounts.expectedCents, 13200); assert.ok(line.importEvidence.committedAt);
  assert.equal(line.expectedCents, 13200); assert.equal(line.reportedCents, 12000); assert.equal(line.countedCents, null);
  assert.equal(line.importEvidence.importId, line.importEvidence.fingerprint);
  assert.equal(calls.filter(url => url.includes("/cupom/get/")).length, 1);
  const original = await raw();
  await upsertClosureFromPdv(makeBuild(80), actor, { createOnly: true });
  assert.deepEqual(await raw(), original);
});

test("absolute deadline reaches the real transport and aborts an in-flight token request", async () => {
  const currentFetch = globalThis.fetch;
  let entered = false;
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith("https://api.tabletcloud.com.br")) return currentFetch(input, init);
    entered = true;
    return new Promise((_resolve, reject) => { init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }); });
  };
  try {
    await assert.rejects(createCashConferenceCollector().collect("101", date, AbortSignal.timeout(30000), Date.now() + 30), error => error.reasonCode === "EVIDENCE_DEADLINE" || error.reasonCode === "TIMEOUT");
    assert.equal(entered, true);
  } finally { globalThis.fetch = currentFetch; }
});


test("bounded coupon transport rejects absent or incomplete envelopes instead of certifying a zero", async () => {
  const { fetchAllCouponsForDay } = await import("../../src/lib/integrations/pdv-legal-admin.ts");
  const currentFetch = globalThis.fetch;
  let payload;
  globalThis.fetch = async (input, init) => String(input).includes("https://api.tabletcloud.com.br/cupom/get/") ? Response.json(payload) : currentFetch(input, init);
  const limits = { timeoutMs: 1000, maxBytes: 1000, maxRows: 100, signal: AbortSignal.timeout(5000), deadlineAt: Date.now() + 5000 };
  try {
    for (payload of [{}, { data: null }, { data: [], totalCount: "1" }, { data: [], hasMore: true }]) {
      await assert.rejects(fetchAllCouponsForDay("demo", date, "101", limits), error => error.code === "COUPONS_INCOMPLETE");
    }
    for (payload of [[], { data: [] }]) assert.deepEqual(await fetchAllCouponsForDay("demo", date, "101", limits), []);
  } finally { globalThis.fetch = currentFetch; }
});


test("review: approval and reopening during HTTP collection supersede the diagnostic with zero diagnostic writes", async () => {
  for (const transition of ["approved", "reopened"]) {
    if (transition === "reopened") {
      await parent.collection("cashClosureOperators").doc("42").update({ status: "approved", approvedAt: "2026-12-13T01:00:00Z" });
      await parent.update({ status: "approved", approvedAt: "2026-12-13T01:00:00Z" });
    }
    const currentFetch = globalThis.fetch;
    let raced;
    const auditBefore = (await db.collection("cashClosureAuditLogs").where("closureId", "==", id).get()).size;
    globalThis.fetch = async (input, init) => {
      if (String(input).includes("https://api.tabletcloud.com.br/conferenciacaixa/get/")) {
        const field = transition === "approved" ? "approvedAt" : "reopenedAt";
        await parent.collection("cashClosureOperators").doc("42").update({ status: transition, [field]: "2026-12-13T02:00:00Z" });
        await parent.update({ status: transition, [field]: "2026-12-13T02:00:00Z" });
        raced = await raw();
      }
      return currentFetch(input, init);
    };
    try {
      const response = await POST(request("POST", tokens[0]), routeContext);
      assert.equal(response.status, 200); assert.equal((await response.json()).status, "superseded");
      assert.deepEqual(await raw(), raced);
      assert.equal((await db.collection("cashClosureAuditLogs").where("closureId", "==", id).get()).size, auditBefore);
      assert.equal((await readCashConferenceBase(id)).diagnostic, null);
    } finally { globalThis.fetch = currentFetch; }
  }
});

test("review: manual HTTP coupon sync survives native outage and keeps official totals and human authorship", async () => {
  await upsertClosureFromPdv(makeBuild(80), actor, { nativeConferences: [conference()] });
  const before = (await raw()).lines[0], currentFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => String(input).includes("https://api.tabletcloud.com.br/conferenciacaixa/get/")
    ? Response.json({}, { status: 503 }) : currentFetch(input, init);
  try {
    const response = await SYNC(new NextRequest("http://localhost/api/financial/cash-closures/sync", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens[0]}` }, body: JSON.stringify({ kioskId, date }),
    }), { params: Promise.resolve({}) });
    assert.equal(response.status, 200);
    const body = await response.json(), line = body.lines[0];
    assert.equal(body.nativeSourceStatus, "unavailable"); assert.equal(body.closure.syncError, null); assert.equal(body.closure.status, "draft");
    assert.equal(line.pdvSales.amountCents, 9200); assert.equal(line.expectedCents, 13200); assert.equal(line.reportedCents, 12000);
    for (const field of ["countedCents", "countedBy", "countedAt", "nativeConference", "reportedBy", "reportedAt"]) assert.deepEqual(line[field], before[field]);
    assert.ok(line.importEvidence.limitations.includes("NATIVE_WINDOWS_UNAVAILABLE_AT_IMPORT"));
    assert.equal(line.importEvidence.windows.length, 0);
  } finally { globalThis.fetch = currentFetch; }
});

test("review: identical financial syncs with a finalized operator keep one source hash; real PDV changes remain protected", async () => {
  const rawCoupons = [coupon(1, 80), coupon(2, 10, { usuariorecebimento_id: 99 })];
  const official = [conference(), conference({ codigo: 902, codusuario: 99, itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 10, valorinformado: 10, diferenca: 0 }] })];
  const built = () => buildCashClosureFromPdv(rawCoupons, { ...context, nativeConferences: official });
  await db.recursiveDelete(parent);
  await upsertClosureFromPdv(built(), actor, { nativeConferences: official });
  const initial = await raw();
  await parent.collection("cashClosureOperators").doc("42").update({ status: "approved", approvedAt: "2026-12-13T01:00:00Z", approvedSourceHash: initial.head.sourceHash });
  await parent.update({ status: "pending_review", finalizedOperatorCount: 1, pdvChangedAfterApproval: false });
  const frozen = (await raw()).operators.find(op => op.operatorId === "42");
  for (let iteration = 0; iteration < 2; iteration++) {
    const result = await upsertClosureFromPdv(built(), actor, { nativeConferences: official });
    assert.equal(result.sourceChanged, false); assert.equal(result.closure.sourceHash, initial.head.sourceHash);
    assert.equal(result.closure.pdvChangedAfterApproval, false);
    assert.deepEqual((await raw()).operators.find(op => op.operatorId === "42"), frozen);
  }
  // A hash from an older deployed algorithm is retained when the actual projection is equivalent.
  await parent.update({ sourceHash: "legacy-financial-hash" });
  const equivalent = await upsertClosureFromPdv(built(), actor, { nativeConferences: official });
  assert.equal(equivalent.sourceChanged, false); assert.equal(equivalent.closure.sourceHash, "legacy-financial-hash");
  rawCoupons[1] = coupon(2, 11, { usuariorecebimento_id: 99 });
  official[1].itens[0].valorpdv = 11;
  const changed = await upsertClosureFromPdv(built(), actor, { nativeConferences: official });
  assert.equal(changed.sourceChanged, true); assert.equal(changed.closure.pdvChangedAfterApproval, true);
  assert.notEqual(changed.closure.sourceHash, initial.head.sourceHash);
  assert.deepEqual((await raw()).operators.find(op => op.operatorId === "42"), frozen);
});

test("review: existing scheduled Function sends the exact accepted service header and empty body for D-1", async t => {
  const source = await readFile(new URL("../../functions/src/cash-closure-jobs.ts", import.meta.url), "utf8");
  assert.match(source, /schedule: '0 6 \* \* \*'/); assert.match(source, /timeZone: 'America\/Belem'/);
  const previousUrl = process.env.CASH_CLOSURE_JOB_URL, currentFetch = globalThis.fetch;
  process.env.CASH_CLOSURE_JOB_URL = "http://localhost/api/jobs/cash-closures/daily-sync";
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-29T09:00:00Z") });
  let sent;
  globalThis.fetch = async (input, init) => {
    if (String(input) === process.env.CASH_CLOSURE_JOB_URL) {
      sent = init;
      return JOB(new NextRequest(String(input), init), {});
    }
    return currentFetch(input, init);
  };
  try {
    // Execute the actual callback, injecting only the unavailable SDK boundary.
    // This proves the emitted request contract, not Cloud Scheduler deployment.
    const exports = {};
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
      exports, fetch: (...args) => globalThis.fetch(...args), console: { log() {} },
      require(name) {
        if (name === "firebase-functions/params") return {
          defineSecret: key => { assert.equal(key, "CASH_CLOSURE_JOB_SECRET"); return { value: () => environment.CASH_CLOSURE_JOB_SECRET }; },
          defineString: key => { assert.equal(key, "CASH_CLOSURE_JOB_URL"); return { value: () => process.env.CASH_CLOSURE_JOB_URL }; },
        };
        assert.equal(name, "firebase-functions/v2/scheduler");
        return { onSchedule: (options, callback) => ({ options, run: callback }) };
      },
    }, { timeout: 1000 });
    const { cashClosureDailySync } = exports;
    assert.equal(cashClosureDailySync.options.schedule, "0 6 * * *");
    assert.equal(cashClosureDailySync.options.timeZone, "America/Belem");
    assert.equal(cashClosureDailySync.options.retryCount, 0);
    const { cashClosureSyncRecovery } = exports;
    assert.equal(cashClosureSyncRecovery.options.schedule, "0 9,12,18,23 * * *");
    assert.equal(cashClosureSyncRecovery.options.timeZone, "America/Belem");
    assert.equal(cashClosureSyncRecovery.options.retryCount, 0);
    const before = await raw();
    await cashClosureDailySync.run({ jobName: "demo-daily", scheduleTime: "2026-11-29T09:00:00Z" });
    assert.equal(sent.body, "{}"); assert.equal(sent.headers.Authorization, `Bearer ${environment.CASH_CLOSURE_JOB_SECRET}`);
    assert.deepEqual(await raw(), before);
    assert.equal((await readCashConferenceBase(id)).diagnostic.state, "diverge");
    calls.length = 0;
    t.mock.timers.setTime(new Date("2026-11-29T12:00:00Z").getTime());
    await cashClosureSyncRecovery.run({ jobName: "demo-recovery", scheduleTime: "2026-11-29T12:00:00Z" });
    assert.deepEqual(JSON.parse(sent.body), { mode: "recover" });
    assert.equal(calls.length, 0);
  } finally {
    t.mock.timers.reset(); globalThis.fetch = currentFetch;
    if (previousUrl === undefined) delete process.env.CASH_CLOSURE_JOB_URL; else process.env.CASH_CLOSURE_JOB_URL = previousUrl;
  }
});


test("CI contract: incomplete diagnostic artifacts stay null and never change financial data", async () => {
  await observe();
  const heads = await db.collection("cashClosureAuditLogs").where("closureId", "==", id).where("action", "==", "cash_conference_state").limit(2).get();
  assert.equal(heads.size, 1);
  const head = heads.docs[0], versionId = head.get("newValue.versionId");
  const version = await db.collection("cashClosureAuditLogs").doc(versionId).get();
  await head.ref.set({ ...head.data(), newValue: { versionId } });
  await version.ref.set({ ...version.data(), newValue: {} });
  const before = await raw();
  assert.equal((await readCashConferenceBase(id)).diagnostic, null);
  assert.deepEqual(await raw(), before);
});


test("since-date cumulative movement batches preserve a two-day closing window without duplication or next-day leakage",async()=>{
  const day="2026-12-13",previous="2026-12-12",next="2026-12-14",calls=[];
  const movement=(codigo,date,kind,valor)=>({codigo,codloja:101,codusuario:42,terminal_id:"TERM-A",dtmovimento:`${date}T${date===previous?"23":"00"}:${kind==="supply"?"10":"20"}:00`,valor,codformapgto:kind==="supply"?0:1});
  const supplies=[movement(1,previous,"supply",40),movement(2,day,"supply",40),movement(3,next,"supply",40)],withdrawals=[movement(11,previous,"withdrawal",2),movement(12,day,"withdrawal",3),movement(13,next,"withdrawal",4)];
  const official=[conference({dt_inicial:`${previous}T23:00:00`,dt_final:`${day}T01:00:00`,itens:[{codformapgto:1,descricaoformapgto:"DINHEIRO",valorpdv:90,valorinformado:90,diferenca:0}]})];
  const collector=createCashConferenceCollector({token:async()=>"demo",conferences:async()=>official,users:async()=>[],
    coupons:async(_token,date)=>[coupon(date===previous?1:2,date===previous?5:10,{dtrecebimento:`${date}T${date===previous?"23":"00"}:30:00`})],
    movements:async(_token,from)=>{calls.push(from);return{paymentMethods:[{codigo:1,nome:"DINHEIRO"}],withdrawals:withdrawals.filter(row=>row.dtmovimento.slice(0,10)>=from),supplies:[...supplies.filter(row=>row.dtmovimento.slice(0,10)>=from),{codigo:99,codloja:202,valor:null,dtmovimento:"unknown"}]};}});
  const deadline=Date.now()+30000,signal=AbortSignal.timeout(30000),collected=await collector.collect("101",day,signal,deadline);
  assert.deepEqual(collected.collectedDates,[previous,day]);assert.deepEqual(calls.sort(),[previous,day]);assert.equal(collected.cashMovements.length,4);
  assert.equal(new Set(collected.cashMovements.map(row=>`${row.kind}:${row.id}`)).size,4);assert.ok(collected.cashMovements.every(row=>row.date!==next));
  assert.equal(await collector.collect("101",day,signal,deadline),collected);assert.equal(calls.length,2);
  const built=buildCashClosureFromPdv(collected.coupons,{workspaceId:"coala",kioskId:"since-date-demo",kioskName:"Demo",pdvFilialId:"101",date:day,cashMovements:collected.cashMovements,collectedDates:collected.collectedDates,movementDates:collected.movementDates,nativeConferences:collected.officialRaw});
  const cash=built.lines.find(row=>row.channel==="cash");assert.equal(cash.pdvSales.amountCents,1000);assert.equal(cash.metadata.supplyCents,4000);assert.equal(cash.metadata.withdrawalCents,300);
  assert.equal(cash.importEvidence.windows.length,1);const window=cash.importEvidence.windows[0];assert.equal(window.complete,true);assert.equal(window.amounts.salesCents,1500);assert.equal(window.amounts.supplyCents,8000);assert.equal(window.amounts.withdrawalCents,500);assert.equal(window.amounts.expectedCents,9000);assert.equal(window.movements.length,4);
});

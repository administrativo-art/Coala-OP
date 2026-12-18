import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: main, authAdmin } = await import("../../src/lib/firebase-admin.ts");
const { defaultErrorSink, StructuredConsoleSink } = await import("../../src/lib/observability/index.ts");
const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const { upsertClosureFromPdv } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { createCashConferenceCollector, observeCashConference, runDailyCashConferences, DAILY_CONFERENCE_LIMITS } = await import("../../src/features/financial/cash-closures/daily-conference.server.ts");
const { POST } = await import("../../src/app/api/financial/cash-closures/[closureId]/daily-conference/route.ts");
const { POST: JOB } = await import("../../src/app/api/jobs/cash-closures/daily-sync/route.ts");
const date = "2026-11-28", kioskId = "source-diagnostics-demo", id = `${kioskId}_${date}`, uid = "source-diagnostics-admin";
const scope = { workspaceId: "coala", kioskId, kioskName: "Demo", pdvFilialId: "101", date };
const actor = { userId: uid, userName: "Demo" }, parent = db.collection("cashClosures").doc(id);
const native = [{ codigo: 901, codloja: 101, codusuario: 42, terminal_id: "TERM-A", dt_inicial: `${date}T15:00:00`, dt_final: `${date}T22:00:00`, itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 132, valorinformado: 120, diferenca: -12 }] }];
const coupon = { codcupom: 1, usuariorecebimento_id: 42, terminal_id: "TERM-A", dtrecebimento: `${date}T16:00:00`, valortotal: 80, formaPgtos: [{ nome: "DINHEIRO", valortotal: 80 }] };
const fund = { codigo: 1, codloja: 101, codusuario: 42, terminal_id: "TERM-A", data: `${date}T15:00:00`, valor: 40, codformapgto: 1 };
const sentinel = "DO_NOT_EMIT_AUTH_PASSWORD_RAW_PAYLOAD", originalFetch = globalThis.fetch, originalWrite = defaultErrorSink.write;
const events = [], jobs = [];
let mode = "ok", token, forbiddenReads = 0;
const fakeEnv = { PDVLEGAL_COD_EMPRESA: "demo", PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo", PDVLEGAL_PASSWORD: "demo", CASH_CLOSURE_JOB_SECRET: "demo-source-secret" };
function hostile(Class = TypeError) {
  const error = new Class(sentinel);
  for (const key of ["message", "detail", "cause"]) Object.defineProperty(error, key, { get() { forbiddenReads++; throw new Error(sentinel); } });
  return error;
}
function hostileProxy() {
  return new Proxy({}, {
    getPrototypeOf() { throw new Error(sentinel); },
    get(_target, key) { if (["message", "cause", "detail"].includes(String(key))) forbiddenReads++; throw new Error(sentinel); },
  });
}
async function raw() {
  const [head, lines, operators, audit] = await Promise.all([parent.get(), parent.collection("lines").get(), parent.collection("cashClosureOperators").get(), db.collection("cashClosureAuditLogs").where("closureId", "==", id).limit(100).get()]);
  return { head: head.data(), updateTime: head.updateTime.toMillis(), lines: lines.docs.map(row => row.data()), operators: operators.docs.map(row => row.data()), audits: audit.docs.map(row => row.data()) };
}
const request = (auth = token) => new NextRequest(`http://localhost/api/financial/cash-closures/${id}/daily-conference`, { method: "POST", headers: { "Content-Type": "application/json", "x-request-id": "source-diag-request-demo", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: "{}" });
const route = () => POST(request(), { params: Promise.resolve({ closureId: id }) });
function assertSafe(body) {
  const output = JSON.stringify({ body, events });
  for (const text of [sentinel, "Bearer demo-source-token", "api.tabletcloud.com.br", "rawProviderBody", "providerPassword"]) assert.ok(!output.includes(text), text);
  assert.equal(forbiddenReads, 0);
  assert.equal(events.length, 1);
  assert.equal(body.attempt.eventId, events[0].eventId);
  assert.equal(events[0].errorCode, "CASH_CONFERENCE_SOURCE_UNAVAILABLE");
  assert.equal(events[0].metadataSanitized.operation, body.attempt.stage);
  assert.equal(events[0].metadataSanitized.reasonCode, body.attempt.reasonCode);
}
test.before(async () => {
  for (const key of Object.keys(fakeEnv)) if (key in process.env) throw new Error("Teste requer ausência de variáveis privadas PDV/job.");
  Object.assign(process.env, fakeEnv);
  defaultErrorSink.write = event => { events.push(event); };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (!url.startsWith("https://api.tabletcloud.com.br/")) return originalFetch(input, init);
    if (url.endsWith("/token")) {
      assert.equal(init.method, "POST");
      if (mode === "token") return Response.json({ rawProviderBody: sentinel }, { status: 503 });
      return Response.json({ access_token: "demo-source-token" });
    }
    assert.equal(init.headers.Authorization, "Bearer demo-source-token");
    if (url.includes("/conferenciacaixa/")) {
      assert.equal(url, `https://api.tabletcloud.com.br/conferenciacaixa/get/${date}/${date}/101`);
      if (mode.startsWith("native_http_")) return Response.json({ rawProviderBody: sentinel }, { status: Number(mode.slice("native_http_".length)) });
      if (mode === "native_fetch") return Response.json({ rawProviderBody: sentinel }, { status: 503 });
      if (mode === "native_validate") return Response.json({ rawProviderBody: sentinel });
      if (mode === "runtime_type") throw hostile();
      if (mode === "runtime_range") throw hostile(RangeError);
      if (mode === "runtime_proxy") throw hostileProxy();
      return Response.json(native);
    }
    if (url.includes("/cupom/")) {
      assert.equal(url, `https://api.tabletcloud.com.br/cupom/get/${date}/${date}/101`);
      return mode === "coupons_fetch" ? Response.json({ providerPassword: sentinel }, { status: 503 }) : Response.json([coupon]);
    }
    if (url.includes("/getSuprimento/")) {
      assert.equal(url, `https://api.tabletcloud.com.br/sangriasuprimento/getSuprimento/${date}`);
      if (mode === "supplies_fetch") return Response.json({ rawProviderBody: sentinel }, { status: 503 });
      if (mode === "supplies_validate") return Response.json([{ ...fund, codloja: null }]);
      if (mode === "movement_conflict") return Response.json([fund, { ...fund, valor: 41 }]);
      return Response.json([fund]);
    }
    if (url.includes("/getSangria/")) {
      assert.equal(url, `https://api.tabletcloud.com.br/sangriasuprimento/getSangria/${date}`);
      return mode === "withdrawals_fetch" ? Response.json({ rawProviderBody: sentinel }, { status: 503 }) : Response.json([]);
    }
    assert.equal(url, "https://api.tabletcloud.com.br/formapagamentopdv/get");
    if (mode === "payment_methods_fetch") return Response.json({ rawProviderBody: sentinel }, { status: 503 });
    if (mode === "payment_methods_validate") return Response.json([{}]);
    return Response.json([{ codigo: 1, nome: "DINHEIRO" }]);
  };
  const email = `${uid}@example.test`, password = "demo-only-password";
  await authAdmin.createUser({ uid, email, password }); await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await main.collection("profiles").doc(uid).set({ isDefaultAdmin: true, permissions: {} });
  await main.collection("users").doc(uid).set({ username: "Demo", email, profileId: uid, isActive: true, sessionVersion: 0, profileCompliance: { status: "complete", policyVersion: 1 } });
  const signed = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  token = (await signed.json()).idToken;
  await main.collection("kiosks").doc(kioskId).set({ workspaceId: "coala", name: "Demo", pdvFilialId: "101" });
  await upsertClosureFromPdv(buildCashClosureFromPdv([coupon], scope), actor);
  await parent.collection("lines").doc("42_cash").update({ countedCents: 8100, countedBy: uid, countedAt: "2026-12-13T00:00:00Z" });
});
test.beforeEach(() => { mode = "ok"; events.length = 0; forbiddenReads = 0; });
test.after(async () => {
  globalThis.fetch = originalFetch; defaultErrorSink.write = originalWrite;
  for (const key of Object.keys(fakeEnv)) delete process.env[key];
  await db.recursiveDelete(parent);
  const audits = await db.collection("cashClosureAuditLogs").where("closureId", "==", id).limit(100).get();
  await Promise.all(audits.docs.map(row => row.ref.delete()));
  for (const job of jobs) await db.collection("cashClosureJobRuns").doc(job).delete();
  await main.collection("kiosks").doc(kioskId).delete(); await authAdmin.deleteUser(uid);
  await main.collection("users").doc(uid).delete(); await main.collection("profiles").doc(uid).delete();
});

test("source HTTP failures identify each actual default endpoint without disclosing provider payload or changing finance", async () => {
  const baseline = await raw();
  for (const [failure, reasonCode] of [["token", "HTTP_SERVER_ERROR"], ["native_fetch", "HTTP_SERVER_ERROR"], ["native_validate", "NATIVE_INVALID"], ["coupons_fetch", "HTTP_SERVER_ERROR"], ["supplies_fetch", "HTTP_SERVER_ERROR"], ["withdrawals_fetch", "HTTP_SERVER_ERROR"], ["payment_methods_fetch", "HTTP_SERVER_ERROR"], ["payment_methods_validate", "PAYMENT_CATALOG_INCOMPLETE"], ["supplies_validate", "MOVEMENT_FILIAL_MISSING"]]) {
    mode = failure; events.length = 0;
    const response = await route(), body = await response.json();
    assert.equal(response.status, 200); assert.equal(body.status, "source_unavailable");
    assert.equal(body.attempt.code, "SOURCE_UNAVAILABLE"); assert.equal(body.attempt.stage, failure); assert.equal(body.attempt.reasonCode, reasonCode);
    assertSafe(body); assert.deepEqual(await raw(), baseline);
    assert.equal(events[0].requestId, response.headers.get("x-request-id"));
  }
});

test("source HTTP runtime TypeError and RangeError never inspect or emit hostile messages/details/causes", async () => {
  for (const [failure, reason] of [["runtime_type", "RUNTIME_TYPE_ERROR"], ["runtime_range", "RUNTIME_RANGE_ERROR"]]) {
    mode = failure; events.length = 0;
    const body = await (await route()).json();
    assert.equal(body.attempt.stage, "native_fetch"); assert.equal(body.attempt.reasonCode, reason); assertSafe(body);
    const lines = [];
    new StructuredConsoleSink({ log: line => lines.push(line), error: line => lines.push(line) }, {}).write(events[0]);
    assert.ok(!lines.join("").includes(sentinel)); assert.ok(!lines.join("").includes("api.tabletcloud.com.br"));
  }
});

test("source failure retains the previous comparison and timestamp, while success produces no source error event", async () => {
  const first = await (await route()).json(); assert.equal(first.status, "stored"); assert.equal(events.length, 0);
  const baseline = await raw(); mode = "native_validate";
  const failed = await (await route()).json();
  assert.equal(failed.dto.diagnostic.fingerprint, first.dto.diagnostic.fingerprint);
  assert.equal(failed.dto.diagnostic.observedAt, first.dto.diagnostic.observedAt);
  assertSafe(failed); assert.deepEqual(await raw(), baseline);
});

test("source budget and cancellation are typed once, do not leak abort causes and never alter financial state", async () => {
  const baseline = await raw(), unit = { id: kioskId, name: "Demo", pdvFilialId: "101" };
  const basic = { token: async () => "demo", conferences: async () => native, coupons: async () => [coupon], movements: async () => ({ withdrawals: [], supplies: [], paymentMethods: [] }), users: async () => [] };
  const oversized = createCashConferenceCollector({ ...basic, token: async limits => { limits.onBytes(DAILY_CONFERENCE_LIMITS.totalBytes + 1); return "demo"; } });
  let body = await observeCashConference({ workspaceId: "coala", unit, date, collector: oversized });
  assert.equal(body.attempt.stage, "collection"); assert.equal(body.attempt.reasonCode, "BUDGET_EXCEEDED"); assertSafe(body);
  events.length = 0;
  let ready; const entered = new Promise(resolve => { ready = resolve; }); const controller = new AbortController();
  const cancelled = createCashConferenceCollector({ ...basic, coupons: async (_token, _date, _filial, limits) => new Promise((_resolve, reject) => {
    ready(); limits.signal.addEventListener("abort", () => reject(hostile()), { once: true });
  }) });
  const pending = observeCashConference({ workspaceId: "coala", unit, date, collector: cancelled, signal: controller.signal });
  await entered; controller.abort(hostile()); body = await pending;
  assert.equal(body.attempt.stage, "coupons_fetch"); assert.equal(body.attempt.reasonCode, "CANCELLED"); assertSafe(body);
  assert.deepEqual(await raw(), baseline);
});

test("daily job logs a returned source failure once and correlates result/event without financial writes", async () => {
  const baseline = await raw(); mode = "payment_methods_validate";
  const response = await JOB(new NextRequest("http://localhost/api/jobs/cash-closures/daily-sync", { method: "POST", headers: { Authorization: `Bearer ${fakeEnv.CASH_CLOSURE_JOB_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ date }) }), {});
  assert.equal(response.status, 503);
  const body = await response.json(); jobs.push(body.runId);
  assert.equal(body.results.length, 1); assert.equal(body.results[0].status, "partial");
  assert.equal(body.results[0].pendingReason, "SOURCE_INCOMPLETE");
  assert.equal(body.results[0].stage, "payment_methods_validate"); assert.equal(body.results[0].reasonCode, "PAYMENT_CATALOG_INCOMPLETE");
  assert.equal(events.length, 1); assert.equal(events[0].source, "job"); assert.equal(events[0].eventId, body.results[0].eventId);
  assert.deepEqual(await raw(), baseline);
});

test("source sink failure is best-effort and preserves the previous comparison and all financial data", async () => {
  const previous = await (await route()).json();
  const baseline = await raw(); mode = "native_fetch"; events.length = 0;
  for (const sink of [{ write() { throw hostile(); } }, { write() { return Promise.reject(hostile()); } }]) {
    const result = await observeCashConference({ workspaceId: "coala", unit: { id: kioskId, name: "Demo", pdvFilialId: "101" }, date, observation: { sink } });
    assert.equal(result.status, "source_unavailable"); assert.equal(result.attempt.stage, "native_fetch");
    assert.equal(result.attempt.reasonCode, "HTTP_SERVER_ERROR"); assert.equal(typeof result.attempt.eventId, "string");
    assert.equal(result.dto.diagnostic.fingerprint, previous.dto.diagnostic.fingerprint);
    assert.equal(result.dto.diagnostic.observedAt, previous.dto.diagnostic.observedAt);
    assert.ok(!JSON.stringify(result).includes(sentinel)); assert.equal(forbiddenReads, 0);
    assert.deepEqual(await raw(), baseline);
  }
  assert.equal(events.length, 0); // A reference is returned; sink failure does not prove ingestion.
});

test("review regression: HTTP Proxy rejection keeps its source stage and cannot replace the failure or financial data", async () => {
  const baseline = await raw(); mode = "runtime_proxy";
  const response = await route(), body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.status, "source_unavailable");
  assert.equal(body.attempt.code, "SOURCE_UNAVAILABLE"); assert.equal(body.attempt.stage, "native_fetch");
  assert.equal(body.attempt.reasonCode, "UNKNOWN_SOURCE_FAILURE");
  assertSafe(body); assert.deepEqual(await raw(), baseline);
});

test("review regression: conflicting actual movement payload is rejected by the default reader and strict parser", async () => {
  const baseline = await raw(); mode = "movement_conflict";
  const response = await route(), body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.status, "source_unavailable");
  assert.equal(body.attempt.code, "SOURCE_UNAVAILABLE"); assert.equal(body.attempt.stage, "movement_validate");
  assert.equal(body.attempt.reasonCode, "MOVEMENT_IDENTITY_CONFLICT");
  assertSafe(body); assert.deepEqual(await raw(), baseline);
});

test("review regression: the job's unknown-error guard cannot throw on or propagate a hostile Proxy", async () => {
  const baseline = await raw(), proxy = hostileProxy();
  const unit = { id: kioskId, pdvFilialId: "101", get name() { throw proxy; } };
  const collector = createCashConferenceCollector({ token: async () => "demo", conferences: async () => native, coupons: async () => [coupon], movements: async () => ({ withdrawals: [], supplies: [], paymentMethods: [] }), users: async () => [] });
  let reported = 0;
  const result = await runDailyCashConferences({ workspaceId: "coala", date, units: [unit], collector,
    onError(_unit, error) {
      reported++; assert.notEqual(error, proxy); assert.equal(error.code, "CASH_CONFERENCE_UNIT_FAILED");
      assert.equal(error.cause, undefined); assert.ok(!JSON.stringify(error).includes(sentinel));
      return "safe-unit-event";
    } });
  assert.equal(reported, 1); assert.equal(result[0].status, "failed"); assert.equal(result[0].eventId, "safe-unit-event");
  assert.equal(forbiddenReads, 0); assert.deepEqual(await raw(), baseline);
});

test("review regression: default bounded HTTP reader emits fixed status categories without changing rejection", async () => {
  const baseline = await raw();
  for (const [status, reason] of [[401, "HTTP_AUTH_REJECTED"], [403, "HTTP_AUTH_REJECTED"], [404, "HTTP_NOT_FOUND"], [429, "HTTP_RATE_LIMITED"], [503, "HTTP_SERVER_ERROR"]]) {
    mode = `native_http_${status}`; events.length = 0;
    const response = await route(), body = await response.json();
    assert.equal(response.status, 200); assert.equal(body.status, "source_unavailable");
    assert.equal(body.attempt.stage, "native_fetch"); assert.equal(body.attempt.reasonCode, reason);
    assertSafe(body); assert.deepEqual(await raw(), baseline);
  }
});

test("daily job with no imported base reports source failure once without creating a financial closure", async () => {
  await db.recursiveDelete(parent); mode = "native_fetch";
  const audits = (await db.collection("cashClosureAuditLogs").where("closureId", "==", id).limit(100).get()).size;
  const response = await JOB(new NextRequest("http://localhost/api/jobs/cash-closures/daily-sync", { method: "POST", headers: { Authorization: `Bearer ${fakeEnv.CASH_CLOSURE_JOB_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ date }) }), {});
  const body = await response.json(); jobs.push(body.runId);
  assert.equal(response.status, 503); assert.equal(body.results[0].stage, "native_fetch");
  assert.equal(events.length, 1); assert.equal(body.results[0].eventId, events[0].eventId);
  assert.equal((await parent.get()).exists, false);
  assert.equal((await db.collection("cashClosureAuditLogs").where("closureId", "==", id).limit(100).get()).size, audits);
});

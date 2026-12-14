import assert from "node:assert/strict";
import test from "node:test";
import { PdvSourceStageError, pdvHttpFailureCode, isPdvSourceStageError, pdvSourceBoundary, pdvSourceFailure, pdvSourceValidation, type PdvSourceStage } from "../../src/lib/integrations/pdv-source-diagnostics";
import { parsePdvCashMovements } from "../../src/features/financial/cash-closures/pdv-cash-movements";

const secret = "DO_NOT_EMIT_auth_password_raw_payload";
function hostile() {
  let reads = 0;
  const error = new TypeError(secret);
  for (const key of ["message", "detail", "cause"]) Object.defineProperty(error, key, { configurable: true, get() { reads++; throw new Error(secret); } });
  return { error, reads: () => reads };
}

test("source boundary does not read or retain provider messages, details or causes", async () => {
  const original = hostile();
  await assert.rejects(pdvSourceBoundary("token", async () => { throw original.error; }), error => {
    assert.ok(error instanceof PdvSourceStageError);
    assert.equal(error.reasonCode, "RUNTIME_TYPE_ERROR"); assert.equal(error.stage, "token");
    assert.equal(Object.getOwnPropertyDescriptor(error, "cause"), undefined);
    assert.ok(!String(error.stack).includes(secret)); assert.ok(!JSON.stringify(error).includes(secret));
    return true;
  });
  assert.equal(original.reads(), 0);
});

test("source codes and stages are allowlisted, including native and built-in runtime failures", () => {
  assert.deepEqual(pdvSourceFailure({ code: "FETCH_FAILED", message: secret }, "supplies_fetch"), { stage: "supplies_fetch", reasonCode: "FETCH_FAILED" });
  assert.equal(pdvSourceFailure({ code: "INVALID" }, "native_validate").reasonCode, "NATIVE_INVALID");
  assert.equal(pdvSourceFailure({ code: "INVALID" }, "coupons_fetch").reasonCode, "UNKNOWN_SOURCE_FAILURE");
  assert.equal(pdvSourceFailure(new RangeError(secret), "native_validate").reasonCode, "RUNTIME_RANGE_ERROR");
  assert.equal(pdvSourceFailure(new DOMException(secret, "TimeoutError"), "native_fetch").reasonCode, "TIMEOUT");
  assert.equal(pdvSourceFailure(new DOMException(secret, "AbortError"), "coupons_fetch").reasonCode, "CANCELLED");
  assert.equal(pdvSourceFailure({ code: secret, name: secret }, "coupons_fetch").reasonCode, "UNKNOWN_SOURCE_FAILURE");
  const forged = new PdvSourceStageError(secret as PdvSourceStage, secret as never);
  assert.deepEqual(pdvSourceFailure(forged, "token"), { stage: "collection", reasonCode: "UNKNOWN_SOURCE_FAILURE" });
});

test("cancellation, deadline and shared budget keep typed reasons without inspecting arbitrary abort causes", () => {
  const controller = new AbortController(), original = hostile(); controller.abort(original.error);
  assert.deepEqual(pdvSourceFailure(original.error, "coupons_fetch", { signal: controller.signal }), { stage: "coupons_fetch", reasonCode: "CANCELLED" });
  assert.equal(pdvSourceFailure(original.error, "token", { deadlineAt: Date.now() - 1 }).reasonCode, "EVIDENCE_DEADLINE");
  assert.deepEqual(pdvSourceFailure(new PdvSourceStageError("collection", "BUDGET_EXCEEDED"), "token", { signal: controller.signal }), { stage: "collection", reasonCode: "BUDGET_EXCEEDED" });
  assert.equal(original.reads(), 0);
});

test("concurrent promise failures retain their own boundaries instead of the last started stage", async () => {
  let failLater!: (reason: unknown) => void;
  const later = pdvSourceBoundary("coupons_fetch", () => new Promise((_resolve, reject) => { failLater = reject; }));
  const earlier = pdvSourceBoundary("supplies_fetch", async () => { throw { code: "FETCH_FAILED", message: secret }; });
  await assert.rejects(Promise.all([later, earlier]), error => error instanceof PdvSourceStageError && error.stage === "supplies_fetch");
  failLater(new TypeError(secret));
  await assert.rejects(later, error => error instanceof PdvSourceStageError && error.stage === "coupons_fetch" && error.reasonCode === "RUNTIME_TYPE_ERROR");
});

test("strict parser reports the exact source while preserving rejection and zero rules", () => {
  const base = { strict: true, date: "2026-11-28", filialId: "101", withdrawals: [], supplies: [], paymentMethods: [] };
  for (const [key, stage] of [["withdrawals", "withdrawals_validate"], ["supplies", "supplies_validate"], ["paymentMethods", "payment_methods_validate"]] as const) {
    assert.throws(() => parsePdvCashMovements({ ...base, [key]: { data: [], totalCount: "1" } }), error => error instanceof PdvSourceStageError && error.stage === stage && error.reasonCode === "MOVEMENT_ENVELOPE_INCOMPLETE");
  }
  assert.throws(() => parsePdvCashMovements({ ...base, paymentMethods: [{}] }), error => error instanceof PdvSourceStageError && error.reasonCode === "PAYMENT_CATALOG_INCOMPLETE");
  assert.throws(() => parsePdvCashMovements({ ...base, supplies: [{ codigo: 1, valor: 4, data: "2026-11-28" }] }), error => error instanceof PdvSourceStageError && error.reasonCode === "MOVEMENT_FILIAL_MISSING");
  assert.throws(() => pdvSourceValidation("native_validate", () => { throw { code: "AMBIGUOUS", message: secret }; }), error => error instanceof PdvSourceStageError && error.reasonCode === "NATIVE_AMBIGUOUS");
  assert.deepEqual(parsePdvCashMovements(base), []);
  assert.deepEqual(parsePdvCashMovements({ ...base, strict: false, supplies: {} }), []);
});

test("review regression: hostile Proxy prototype cannot replace classification or escape its boundary", async () => {
  let forbiddenReads = 0;
  const proxy = new Proxy({}, {
    getPrototypeOf() { throw new Error(secret); },
    get(_target, key) { if (["message", "cause", "detail"].includes(String(key))) forbiddenReads++; throw new Error(secret); },
  });
  assert.equal(isPdvSourceStageError(proxy), false);
  assert.deepEqual(pdvSourceFailure(proxy, "native_fetch"), { stage: "native_fetch", reasonCode: "UNKNOWN_SOURCE_FAILURE" });
  await assert.rejects(pdvSourceBoundary("native_fetch", async () => { throw proxy; }), error => {
    assert.notEqual(error, proxy); assert.ok(error instanceof PdvSourceStageError);
    assert.equal(error.stage, "native_fetch"); assert.equal(error.reasonCode, "UNKNOWN_SOURCE_FAILURE");
    assert.ok(!String(error.stack).includes(secret)); return true;
  });
  assert.equal(forbiddenReads, 0);
});


test("fixed HTTP reasons distinguish auth, missing route, rate limit and server without response bodies", () => {
  for (const status of [401, 403]) assert.equal(pdvHttpFailureCode(status), "HTTP_AUTH_REJECTED");
  assert.equal(pdvHttpFailureCode(404), "HTTP_NOT_FOUND"); assert.equal(pdvHttpFailureCode(429), "HTTP_RATE_LIMITED");
  for (const status of [500, 503, 599]) assert.equal(pdvHttpFailureCode(status), "HTTP_SERVER_ERROR");
  assert.equal(pdvHttpFailureCode(418), "HTTP_REJECTED");
});

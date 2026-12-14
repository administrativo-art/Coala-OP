import assert from "node:assert/strict";
import test from "node:test";
import { countKey, assertClaimScope, PDV_OPERATOR_NAMESPACE, type CountingClaim } from "../../src/features/financial/cash-counting-sessions/deposit-source.server";
import { eligibleCountingOperators, operatorsWhoClosedCashOnDay, dayOperatorIdsFromProvider } from "../../src/features/financial/cash-counting-sessions/operator-catalog.server";
import { registerDepositCountSchema, correctDepositCountSchema } from "../../src/features/financial/cash-counting-sessions/schemas";
import { readSubjectRef } from "../../src/features/privacy/person-subject";
import { sourceById } from "../../src/features/privacy/person-inventory";
import { canViewPersonSource, canViewPersonRecord } from "../../src/features/privacy/person-inventory.server";

test("claim identity preserves workspace/unit/date/external namespace, without name or amount equivalence", () => {
  const scope = { workspaceId: "coala", kioskId: "demo-a", refDate: "2026-12-12", operatorId: "42" };
  const key = countKey(scope); assert.match(key, /^[a-f0-9]{64}$/); assert.equal(countKey({ ...scope }), key);
  for (const changed of [{ workspaceId: "other" }, { kioskId: "demo-b" }, { refDate: "2026-12-11" }, { operatorId: "043" }]) assert.notEqual(countKey({ ...scope, ...changed }), key);
  const claim: CountingClaim = { ...scope, operatorNamespace: PDV_OPERATOR_NAMESPACE, source: "manual_deposit", sessionId: "s", sessionOperatorId: key, version: 1, state: "active" };
  assert.doesNotThrow(() => assertClaimScope(claim, scope));
  assert.throws(() => assertClaimScope({ ...claim, operatorNamespace: "main.users" } as unknown as CountingClaim, scope));
  assert.equal(readSubjectRef({ namespace: PDV_OPERATOR_NAMESPACE, id: "42" }), null); // No global main.users equivalence.
});

test("catalog accepts exact filial or unique explicit access, never matching names or inactive/duplicate IDs", () => {
  const user = (id: string, filialId: string | null, active: boolean | null = true) => ({ id, filialId, active, profileId: null, name: "Same display name" });
  const rows = eligibleCountingOperators([user("1", "101"), user("2", "102"), user("3", null), user("4", null), user("5", "101", false), user("6", "101"), user("6", "101"), user("7", "101", null)], "101", new Set(["3", "2"]));
  assert.deepEqual(rows.map(row => row.operatorId), ["1", "3", "7"]);
  assert.deepEqual(rows.map(row => row.identityBasis), ["provider_filial", "explicit_active_access", "provider_filial"]);
});

test("catalog for a dated bag lists only operators who closed cash that day, never the whole unit roster", () => {
  const user = (id: string, name: string, filialId: string | null = "101", active: boolean | null = true) => ({ id, filialId, active, profileId: null, name });
  const users = [user("1", "Aliny"), user("2", "Sara"), user("3", "Heucilene"), user("4", "Edna"), user("5", "Fora da filial", "102"), user("6", "Duplicado"), user("6", "Duplicado")];
  const rows = operatorsWhoClosedCashOnDay(users, ["3", "1", "5", "6", "99"]);
  assert.deepEqual(rows.map(row => row.name), ["Aliny", "Fora da filial", "Heucilene"]);
  assert.ok(rows.every(row => row.identityBasis === "provider_day_conference"));
  assert.deepEqual(operatorsWhoClosedCashOnDay(users, []), []);
  assert.equal(operatorsWhoClosedCashOnDay(users, ["4"]).some(row => row.operatorId === "2"), false);
});

test("day operators are read leniently: ambiguous closings never lock a date, overnight and coupon-only operators count", () => {
  const dup = { codigo: 1, codloja: 101, codusuario: 1, terminal_id: "T1", dt_inicial: "2026-12-10T08:00:00", dt_final: "2026-12-10T17:00:00", itens: [{ codformapgto: 1 }, { codformapgto: 1 }] };
  const overnight = { ...dup, codigo: 2, codusuario: 2, dt_inicial: "2026-12-10T20:00:00", dt_final: "2026-12-11T04:00:00" };
  const otherFilial = { ...dup, codigo: 3, codusuario: 3, codloja: 102 };
  const ids = dayOperatorIdsFromProvider([dup, dup, overnight, otherFilial, null, "x"], undefined, "101", "2026-12-10");
  assert.deepEqual(ids.sort(), ["1", "2"]);
  assert.deepEqual(dayOperatorIdsFromProvider({ not: "array" }, undefined, "101", "2026-12-10"), []);
});

test("registration requires explicit integer cents and refuses spoofed evidence/actor; correction requires CAS and reason", () => {
  const body = { kioskId: "demo-a", refDate: "2026-12-12", operatorId: "42", countedCashCents: 8100 };
  assert.equal(registerDepositCountSchema.parse(body).countedCashCents, 8100);
  assert.equal(registerDepositCountSchema.parse({ ...body, countedCashCents: 0 }).countedCashCents, 0);
  for (const countedCashCents of [null, undefined, "", "81", 81.5, -1, Number.MAX_SAFE_INTEGER + 1]) assert.equal(registerDepositCountSchema.safeParse({ ...body, countedCashCents }).success, false);
  for (const extra of [{ countedBy: "fake" }, { countedAt: "fake" }, { source: "manual_deposit" }, { version: 9 }, { closureId: "fake" }]) assert.equal(registerDepositCountSchema.safeParse({ ...body, ...extra }).success, false);
  assert.equal(correctDepositCountSchema.safeParse({ expectedVersion: 1, countedCashCents: 0, reason: "Correção humana" }).success, true);
  assert.equal(correctDepositCountSchema.safeParse({ expectedVersion: 0, countedCashCents: 0, reason: "" }).success, false);
});

test("inventory separates external subjects from main.users actors and requires every session unit", () => {
  const actor = { workspace_id: "coala", isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["demo-a"] }, permissions: { financial: { view: true, cashClosures: { view: true } } } } as Parameters<typeof canViewPersonSource>[0];
  const subject = sourceById("cash-count-operator-subjects")!, counter = sourceById("cash-count-counters")!;
  assert.equal(subject.namespace, PDV_OPERATOR_NAMESPACE); assert.equal(counter.namespace, "main.users"); assert.equal(subject.parentCollection, "cashCountingSessions");
  for (const source of [subject, counter]) {
    assert.equal(source.coverage, "legacy_gap"); assert.equal(canViewPersonRecord(actor, source, { workspaceId: "coala", kioskIds: ["demo-a"] }), true);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: "coala", kioskIds: ["demo-a", "demo-b"] }), false);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: "other", kioskIds: ["demo-a"] }), false);
    assert.equal(canViewPersonSource(actor, { ...source, permissionPolicy: "unknown" } as unknown as typeof source), false);
  }
  for (const id of ["cash-count-preflight-policy-creators", "cash-count-preflight-closure-approvers", "cash-count-preflight-item-subjects", "cash-count-preflight-adjustment-actors", "cash-count-preflight-batch-issuers"]) assert.equal(canViewPersonSource({ ...actor, isDefaultAdmin: true }, sourceById(id)!), false);
});

test("null-filial identity accepts only an explicit exact-unit access or exact kiosk map key", async () => {
  const { explicitCountingOperatorIds } = await import("../../src/features/financial/cash-counting-sessions/operator-catalog.server");
  const user = { unitIds: ["unit-a", "unit-b"], assignedKioskIds: ["kiosk-a"] };
  assert.deepEqual(explicitCountingOperatorIds({ ...user, registrationIdPdv: "42" }, "kiosk-a", "unit-a", "101"), []);
  assert.deepEqual(explicitCountingOperatorIds({ ...user, pdvOperatorIds: { other: "42" } }, "kiosk-a", "unit-a", "101"), []);
  assert.deepEqual(explicitCountingOperatorIds({ ...user, pdvOperatorIds: { "kiosk-a": "42" } }, "kiosk-a", "unit-a", "101"), ["42"]);
  assert.deepEqual(explicitCountingOperatorIds({ ...user, pdvAccesses: [{ externalUserId: "43", unitId: "unit-a", filialId: "101", status: "active" }] }, "kiosk-a", "unit-a", "101"), ["43"]);
  for (const access of [{ unitId: null, status: "active" }, { unitId: "unit-b", status: "active" }, { unitId: "unit-a", status: "inactive" }, { unitId: "unit-a", status: "active", filialId: "102" }]) assert.deepEqual(explicitCountingOperatorIds({ ...user, pdvAccesses: [{ externalUserId: "43", ...access }] }, "kiosk-a", "unit-a", "101"), []);
});

test("replay authorizes every original session unit before reading the personal count record", async () => {
  const { readIndependentCount } = await import("../../src/features/financial/cash-counting-sessions/deposit-source.server");
  const scope = { workspaceId: "coala", kioskId: "demo-a", refDate: "2026-12-12", operatorId: "42" }, key = countKey(scope), reads: string[] = [];
  const tx = { async get(ref: { path: string }) { reads.push(ref.path);
    if (ref.path === `cashCountingOperatorKeys/${key}`) return { exists: true, data: () => ({ ...scope, source: "manual_deposit", operatorNamespace: PDV_OPERATOR_NAMESPACE, sessionId: "original", sessionOperatorId: key, version: 1 }) };
    if (ref.path === "cashCountingSessions/original") return { exists: true, data: () => ({ workspaceId: "coala", kioskIds: ["demo-a", "demo-b"], openedBy: "human" }) };
    throw Error("Personal record must not be read before scope check");
  } } as unknown as FirebaseFirestore.Transaction;
  const context = { workspace_id: "coala", decoded: { uid: "human" }, isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["demo-a"] }, permissions: { financial: { view: true, cashClosures: { view: true, approve: true } } } } as Parameters<typeof readIndependentCount>[2];
  await assert.rejects(readIndependentCount(tx, scope, context, "approve", true));
  assert.deepEqual(reads, [`cashCountingOperatorKeys/${key}`, "cashCountingSessions/original"]);
});

test("day lookup reads coupons only when closings name nobody and caches only complete past days", async () => {
  const { dayCouponsNeeded, dayLookupCacheable } = await import("@/features/financial/cash-counting-sessions/operator-catalog.server");
  assert.equal(dayCouponsNeeded(true, ["1"]), false);
  assert.equal(dayCouponsNeeded(true, []), true);
  assert.equal(dayCouponsNeeded(false, []), true);
  const base = { closingsOk: true, couponsNeeded: false, couponsOk: false, refDate: "2026-12-12", today: "2026-12-14" };
  assert.equal(dayLookupCacheable(base), true);
  assert.equal(dayLookupCacheable({ ...base, couponsNeeded: true, couponsOk: false }), false, "failed coupons never cache an empty list");
  assert.equal(dayLookupCacheable({ ...base, couponsNeeded: true, couponsOk: true }), true);
  assert.equal(dayLookupCacheable({ ...base, closingsOk: false, couponsNeeded: true, couponsOk: true }), false, "a temporary closings failure is not cached");
  assert.equal(dayLookupCacheable({ ...base, refDate: "2026-12-14" }), false, "today is never cached");
});

import assert from "node:assert/strict";
import test from "node:test";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { WORKSPACE_ID } = await import("../../src/lib/workspace.ts");
const { hashAudit, belemDate, dueCashAuditWindow, addDays } = await import("../../src/features/financial/cash-audit/contract.ts");
const { runCashAuditPage } = await import("../../src/features/financial/cash-audit/run.server.ts");
const { assertCashAuditAuthority } = await import("../../src/features/financial/cash-audit/authority.server.ts");
const { monthRef } = await import("../../src/features/financial/cash-audit/budget.server.ts");

const unitId = "demo-cash-audit-unit";
const configRef = db.collection("cashAuditConfigs").doc(WORKSPACE_ID);
const progressRef = db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, unitId]));
const config = { enabled: true, unitIds: [unitId], firstRunDate: belemDate(new Date()), intervalDays: 15,
  timeZone: "America/Belem", pageDays: 1, maxModelCalls: 2, classificationPolicy: "documented_occurrence_v1", approvedRules: [], rulesVersion: hashAudit([]) };

test("a missing closure records a bounded pending day and advances discovery", async () => {
  await configRef.set({ workspaceId: WORKSPACE_ID, revision: 1, config });
  try {
    const first = await runCashAuditPage(unitId);
    assert.equal(first.status, "processing");
    assert.equal(first.reason, "CLOSURE_MISSING");
    assert.equal((await progressRef.get()).exists, false);
    const second = await runCashAuditPage(unitId);
    assert.equal(second.status, "processing");
    assert.equal(second.day, addDays(first.day, 1));
    const pending = await db.collection("cashAuditPendingDays").doc(hashAudit([first.runId, first.day])).get();
    assert.equal(pending.get("reason"), "CLOSURE_MISSING");
    const window = dueCashAuditWindow(config, belemDate(new Date()), 0);
    assert.equal(first.day, window.from);
  } finally {
    const runId = hashAudit([WORKSPACE_ID, unitId, dueCashAuditWindow(config, belemDate(new Date()), 0).from,
      dueCashAuditWindow(config, belemDate(new Date()), 0).through]);
    const rows = await db.collection("cashAuditPendingDays").where("workspaceId", "==", WORKSPACE_ID).where("unitId", "==", unitId).limit(20).get();
    await Promise.all([...rows.docs.map(row => row.ref.delete()), db.recursiveDelete(db.collection("cashAuditWindows").doc(runId)), configRef.delete(), progressRef.delete()]);
  }
});

test("service authority rejects a changed revision and wrong unit", async () => {
  const window = dueCashAuditWindow(config, belemDate(new Date()), 0);
  const runId = hashAudit([WORKSPACE_ID, unitId, window.from, window.through]);
  const runRef = db.collection("cashAuditWindows").doc(runId);
  const authority = { workspaceId: WORKSPACE_ID, unitId, window, configRevision: 1, rulesVersion: config.rulesVersion,
    leaseId: "lease-a", runId, scanId: "scan-a" };
  await configRef.set({ workspaceId: WORKSPACE_ID, revision: 1, config });
  await runRef.set({ workspaceId: WORKSPACE_ID, unitId, from: window.from, through: window.through,
    configRevision: 1, leaseId: "lease-a", scanId: "scan-a",
    leaseUntil: new Date(Date.now() + 60_000).toISOString(), status: "processing" });
  try {
    await db.runTransaction(tx => assertCashAuditAuthority(tx, authority, window.from));
    await assert.rejects(db.runTransaction(tx => assertCashAuditAuthority(tx, { ...authority, unitId: "other" }, window.from)));
    await configRef.update({ revision: 2 });
    await assert.rejects(db.runTransaction(tx => assertCashAuditAuthority(tx, authority, window.from)));
  } finally {
    await Promise.all([db.recursiveDelete(runRef), configRef.delete()]);
  }
});

test("monthly visit cap survives repeated invocations and exposes resumption", async () => {
  const window = dueCashAuditWindow(config, belemDate(new Date()), 0);
  const runId = hashAudit([WORKSPACE_ID, unitId, window.from, window.through]);
  const month = monthRef(WORKSPACE_ID, belemDate(new Date()));
  const before = await month.get();
  await configRef.set({ workspaceId: WORKSPACE_ID, revision: 1, config });
  await month.set({ workspaceId: WORKSPACE_ID, visits: 3000 }, { merge: true });
  try {
    const first = await runCashAuditPage(unitId);
    const second = await runCashAuditPage(unitId);
    assert.equal(first.status, "budget_exhausted");
    assert.equal(first.reason, "MONTHLY_VISITS");
    assert.equal(second.status, "budget_exhausted");
    assert.equal(second.resumeAt, first.resumeAt);
    assert.equal((await month.get()).get("visits"), 3000);
    assert.equal((await db.collection("cashAuditWindows").doc(runId).get()).get("visits"), undefined);
  } finally {
    await Promise.all([db.recursiveDelete(db.collection("cashAuditWindows").doc(runId)), configRef.delete()]);
    if (before.exists) await month.set(before.data()); else await month.delete();
  }
});

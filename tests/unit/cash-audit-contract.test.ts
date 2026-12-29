import { strict as assert } from "node:assert";
import { test } from "node:test";
import { cashAuditConfigSchema, cashAuditConfigInputSchema, dueCashAuditWindow, cashAuditWindowForDay, auditDayInWindow, hashAudit } from "../../src/features/financial/cash-audit/contract";
import { auditedStockChangeCents, matchesCashWithdrawalDocumentAmount } from "../../src/features/financial/cash-audit/contract";
import { cashAuditPostedInboxPatch } from "../../src/features/financial/cash-audit/inbox-resolution";

test("compares the note and paid amount within five centavos in both directions", () => {
  for (const total of [3095, 3099, 3100, 3101, 3105]) {
    assert.equal(matchesCashWithdrawalDocumentAmount(total, 3100), true);
  }
  for (const total of [3094, 3106, null, 0, 3100.5]) {
    assert.equal(matchesCashWithdrawalDocumentAmount(total, 3100), false);
  }
});

test("an exclusive stock change takes priority over an accounting difference", () => {
  assert.equal(auditedStockChangeCents(3105, 3100, false), 0);
  assert.equal(auditedStockChangeCents(3095, 3100, false), 0);
  assert.equal(auditedStockChangeCents(3095, 3100, true), 5);
  assert.equal(auditedStockChangeCents(3094, 3100, true), 6);
  assert.equal(auditedStockChangeCents(3094, 3100, false), null);
  assert.equal(auditedStockChangeCents(3106, 3100, false), null);
});

test("an applied cash expense resolves the financial inbox item without changing bank state", () => {
  const patch = cashAuditPostedInboxPatch("expense", "2026-12-29T12:00:00Z", "pending_review");
  assert.equal(patch.cashAuditStatus, "financial_applied");
  assert.equal(patch.linkedExpenseId, "expense");
  assert.ok("status" in patch);
  assert.equal(patch.status, "reconciled");
  assert.equal(patch.resolution?.targetId, "expense");
  assert.equal(patch.resolution?.financialState, "reconciled");
  assert.equal("bankState" in patch, false);
  for (const status of ["archived", "ignored"]) {
    assert.equal("status" in cashAuditPostedInboxPatch("expense", "2026-12-29T12:00:00Z", status), false);
  }
});

const config = cashAuditConfigSchema.parse({ enabled: true, unitIds: ["matriz"], firstRunDate: "2026-12-15",
  intervalDays: 15, timeZone: "America/Belem", pageDays: 2, maxModelCalls: 10, classificationPolicy: "documented_occurrence_v1", approvedRules: [], rulesVersion: hashAudit([]) });
test("windows stay anchored through delayed executions", () => {
  assert.deepEqual(dueCashAuditWindow(config, "2026-12-14", 0), null);
  const first = dueCashAuditWindow(config, "2027-01-20", 0)!;
  assert.deepEqual(first, { from: "2026-11-30", through: "2026-12-15", runDate: "2026-12-15" });
  assert.equal(auditDayInWindow("2026-12-14", first), true);
  assert.equal(auditDayInWindow("2026-12-15", first), false);
  assert.equal(dueCashAuditWindow(config, "2027-01-20", 1)?.from, "2026-12-15");
});
test("configuration rejects unknown fields, duplicate units and invalid dates", () => {
  assert.equal(cashAuditConfigSchema.safeParse({ ...config, unitIds: ["matriz", "matriz"] }).success, false);
  assert.equal(cashAuditConfigSchema.safeParse({ ...config, firstRunDate: "2026-02-30" }).success, false);
  assert.equal(cashAuditConfigSchema.safeParse({ ...config, effectMode: "ignore_guards" }).success, false);
});
test("PUT accepts rules without a digest and rejects a mismatched legacy digest", () => {
  const { rulesVersion: _rulesVersion, ...withoutHash } = config;
  assert.equal(cashAuditConfigInputSchema.safeParse(withoutHash).success, true);
  assert.equal(cashAuditConfigInputSchema.safeParse({ ...withoutHash, rulesVersion: "0".repeat(64) }).success, false);
  assert.equal(cashAuditConfigSchema.safeParse({ ...withoutHash, rulesVersion: hashAudit(withoutHash.approvedRules) }).success, true);
});
test("documented occurrence policy is explicit and accepts zero approved rules", () => {
  const { rulesVersion: _rulesVersion, classificationPolicy: _classificationPolicy, ...withoutHash } = config;
  assert.equal(cashAuditConfigInputSchema.safeParse(withoutHash).success, false);
  assert.equal(cashAuditConfigSchema.safeParse({ ...withoutHash, rulesVersion: hashAudit([]) }).success, false);
  assert.equal(cashAuditConfigInputSchema.parse({ ...withoutHash, enabled: false }).classificationPolicy, undefined);
  const occurrence = cashAuditConfigInputSchema.parse({ ...withoutHash, classificationPolicy: "documented_occurrence_v1" });
  assert.equal(occurrence.enabled, true);
  assert.deepEqual(occurrence.approvedRules, []);
  assert.equal(cashAuditConfigInputSchema.safeParse({ ...withoutHash, classificationPolicy: "unapproved_rule" }).success, false);
});

test("server supplies finite visit and model caps and rejects expansion above maxima", () => {
  assert.deepEqual([config.maxCycleVisits, config.maxWindowVisits, config.maxMonthlyVisits], [1000, 1500, 3000]);
  assert.deepEqual([config.maxCycleModelCalls, config.maxWindowModelCalls, config.maxMonthlyModelCalls], [1000, 1000, 2000]);
  assert.equal(cashAuditConfigSchema.safeParse({ ...config, maxMonthlyVisits: 6001 }).success, false);
  assert.equal(cashAuditConfigSchema.safeParse({ ...config, maxCycleModelCalls: 2001 }).success, false);
});
test("late photo maps to the immutable original fortnight", () => {
  assert.equal(cashAuditWindowForDay(config, "2026-12-14")?.runDate, "2026-12-15");
  assert.equal(cashAuditWindowForDay(config, "2026-12-15")?.runDate, "2026-12-30");
  assert.equal(cashAuditWindowForDay(config, "2026-11-29"), null);
});

import assert from "node:assert/strict";
import test from "node:test";
import { cashClosureAuditDisposition, projectCashClosureAudit, projectCashClosureAuditSummary } from "../../src/features/financial/cash-closures/audit-disposition";
import type { CashClosureMonthlySummary, CashClosureStatus } from "../../src/features/financial/cash-closures/types";

test("audit cutoff includes September30 and leaves October1 normal without inventing approval", () => {
  const historical = cashClosureAuditDisposition("coala", "2026-09-30");
  assert.equal(historical.state, "historical_cutoff");
  assert.equal(historical.label, "Encerrado por corte histórico — sem documentação");
  assert.equal(historical.auditPendingEligible, false); assert.equal(historical.reason, "without_documentation");
  assert.deepEqual(historical.policy, { id: "coala-cash-audit-cutoff", version: 1, workspaceId: "coala", normalFromDate: "2026-10-01" });
  assert.equal(cashClosureAuditDisposition("coala", "2026-10-01").state, "normal");
  assert.equal(cashClosureAuditDisposition("coala", "2026-10-01").auditPendingEligible, true);
});

test("read projection preserves every financial status, value, snapshot and missing actor", () => {
  for (const status of ["not_synced", "draft", "pending_review", "approved", "reopened", "sync_error"] satisfies CashClosureStatus[]) {
    const value = { workspaceId: "coala", date: "2026-09-30", status, expectedTotalCents: 13200, reportedTotalCents: 12000,
      countedTotalCents: 8100, snapshot: { version: 2, amountCents: 8100 }, cashDeposit: { eligibleCents: 8100, paidCents: 8100 } };
    const before = structuredClone(value), { auditDisposition, ...rest } = projectCashClosureAudit(value);
    assert.equal(auditDisposition.state, "historical_cutoff"); assert.deepEqual(rest, before); assert.deepEqual(value, before);
    assert.equal(Object.hasOwn(rest, "approvedBy"), false); assert.equal(Object.hasOwn(rest, "countedBy"), false);
  }
});

test("cutoff is scoped to coala and invalid dates never establish historical closure", () => {
  assert.equal(cashClosureAuditDisposition("other", "2026-09-30").state, "normal");
  assert.equal(cashClosureAuditDisposition("other", "2026-09-30").policy, null);
  for (const date of ["", "2026-09-31", "2026-9-30", "unknown"]) assert.equal(cashClosureAuditDisposition("coala", date).state, "normal");
  // A calendar without a closure needs only this pure disposition, not a synthetic financial record.
  assert.equal(cashClosureAuditDisposition("coala", "2026-08-01").state, "historical_cutoff");
});

test("only audit pending counters are excluded; financial totals, real approvals and records remain unchanged", () => {
  const value = { workspaceId: "coala", year: 2026, month: 9, closureCount: 4, pendingCount: 2, partialCount: 1,
    syncErrorCount: 1, approvedCount: 1, expectedTotalCents: 13200, countedTotalCents: 8100, countedCashCents: 8100,
    paidCashCents: 8100, dreRevenueTotalCents: 9200 } as CashClosureMonthlySummary;
  const before = structuredClone(value), { auditSummary, ...rest } = projectCashClosureAuditSummary(value);
  assert.equal(auditSummary?.historicalClosureCount, 4); assert.equal(auditSummary?.pendingCount, 0);
  assert.equal(auditSummary?.partialCount, 0); assert.equal(auditSummary?.syncErrorCount, 0);
  assert.deepEqual(rest, before); assert.deepEqual(value, before);
  for (const normal of [{ ...value, month: 10 }, { ...value, workspaceId: "other" }]) {
    const projected = projectCashClosureAuditSummary(normal);
    assert.equal(projected.auditSummary?.disposition.state, "normal"); assert.equal(projected.auditSummary?.historicalClosureCount, 0);
    assert.equal(projected.auditSummary?.pendingCount, 2); assert.equal(projected.auditSummary?.partialCount, 1); assert.equal(projected.auditSummary?.syncErrorCount, 1);
  }
});

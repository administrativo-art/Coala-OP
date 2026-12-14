import type { CashClosure, CashClosureMonthlySummary } from "./types";

/** Organization policy, applied only to audit reads. Reversing it does not require a data migration. */
const COALA_AUDIT_POLICY = Object.freeze({
  id: "coala-cash-audit-cutoff", version: 1, workspaceId: "coala", normalFromDate: "2026-10-01",
});
export type CashClosureAuditDisposition = {
  state: "normal" | "historical_cutoff";
  policy: typeof COALA_AUDIT_POLICY | null;
  auditPendingEligible: boolean;
  reason: "without_documentation" | null;
  label: string | null;
};

export function cashClosureAuditDisposition(workspaceId: string, date: string): CashClosureAuditDisposition {
  const policy = workspaceId === COALA_AUDIT_POLICY.workspaceId ? COALA_AUDIT_POLICY : null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  const validDate = parsed && Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
  const historical = !!policy && !!validDate && date < policy.normalFromDate;
  return { state: historical ? "historical_cutoff" : "normal", policy, auditPendingEligible: !historical,
    reason: historical ? "without_documentation" : null,
    label: historical ? "Encerrado por corte histórico — sem documentação" : null };
}

export function projectCashClosureAudit<T extends Pick<CashClosure, "workspaceId" | "date">>(closure: T) {
  return { ...closure, auditDisposition: cashClosureAuditDisposition(closure.workspaceId, closure.date) };
}

export type CashClosureAuditSummary = {
  disposition: CashClosureAuditDisposition;
  historicalClosureCount: number;
  pendingCount: number;
  partialCount: number;
  syncErrorCount: number;
};

export function projectCashClosureAuditSummary(summary: CashClosureMonthlySummary): CashClosureMonthlySummary {
  // The configured cutoff is a month boundary; no daily reads or historical documents are synthesized.
  const disposition = cashClosureAuditDisposition(summary.workspaceId,
    `${summary.year}-${String(summary.month).padStart(2, "0")}-01`);
  const historical = disposition.state === "historical_cutoff";
  return { ...summary, auditSummary: { disposition, historicalClosureCount: historical ? summary.closureCount : 0,
    pendingCount: historical ? 0 : summary.pendingCount,
    partialCount: historical ? 0 : summary.partialCount ?? 0,
    syncErrorCount: historical ? 0 : summary.syncErrorCount } };
}

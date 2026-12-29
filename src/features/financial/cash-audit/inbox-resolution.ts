import {
  FINANCIAL_INBOX_RESOLUTION_VERSION, identifiedFinancialInboxResolution, pendingFinancialInboxResolution,
} from "../inbox/resolution-contract";

export const CASH_AUDIT_EXECUTOR_ID = "system:cash-audit-service";

export function cashAuditPostedInboxPatch(expenseId: string, at: string, status: unknown) {
  const linkage = { cashAuditStatus: "financial_applied" as const, linkedExpenseId: expenseId, updatedAt: at };
  if (status === "archived" || status === "ignored" || status === "reconciled") return linkage;
  return {
    ...linkage,
    status: "reconciled" as const,
    resolution: identifiedFinancialInboxResolution({
      kind: "new_charge", targetType: "expense", targetId: expenseId, financialState: "reconciled",
      mode: "automatic", reasons: ["A despesa foi quitada pela sangria do PDV."], at, by: CASH_AUDIT_EXECUTOR_ID,
    }),
    resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
  };
}

export function cashAuditReversedInboxPatch(at: string, status: unknown) {
  const linkage = { cashAuditStatus: "verified_evidence" as const, linkedExpenseId: null, updatedAt: at };
  if (status !== "reconciled") return linkage;
  return {
    ...linkage,
    status: "pending_review" as const,
    resolution: pendingFinancialInboxResolution(),
    resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
  };
}

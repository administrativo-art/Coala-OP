import "server-only";

import { canAccessFinancialExpense, isFinancialResourceId } from "@/features/financial/lib/expense-action-scope.server";
import type { ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { WORKSPACE_ID } from "@/lib/workspace";
import { paymentRequestRef } from "./repository.server";
import { expenseReferencesRequest } from "./sensitive-action-access.server";
import { needsSupplierPixBankCheck, paymentSubmissionAttemptCount } from "./submission-retry";
import type { BankPaymentRequest } from "./types";

function unavailable() {
  return new AppError({
    code: "SUPPLIER_PIX_BANK_CHECK_UNAVAILABLE",
    kind: "CONFLICT",
    safeMessage: "A solicitação mudou ou não exige conferência manual. Atualize a lista.",
  });
}

export async function recordSupplierPixBankCheck(request: BankPaymentRequest, actor: ServerUserContext) {
  const ref = paymentRequestRef(request.id);
  const checkedAt = new Date().toISOString();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw unavailable();
    const current = { ...snapshot.data(), id: snapshot.id } as BankPaymentRequest;
    const { expenseId, submissionStartedAt } = current;
    if (current.sourceType !== "expense_supplier_pix" || !needsSupplierPixBankCheck(current) || !submissionStartedAt
      || submissionStartedAt !== request.submissionStartedAt || !isFinancialResourceId(expenseId)
      || expenseId !== request.expenseId || expenseId !== current.sourceId
      || (current.workspaceId ?? WORKSPACE_ID) !== actor.workspace_id) throw unavailable();

    const expense = (await transaction.get(financialDbAdmin.collection("expenses").doc(expenseId))).data();
    const purchaseScope = current.purchasePixSource;
    const purchaseUnit = expense?.originModule === "purchasing" && purchaseScope?.purchaseOrderId === expense.purchaseOrderId
      ? purchaseScope?.unitId : undefined;
    if (!expense || !canAccessFinancialExpense(actor, expense, purchaseUnit)
      || !expenseReferencesRequest(expense, current)) throw unavailable();

    if (current.supplierPixBankCheck?.submissionStartedAt === submissionStartedAt) {
      return current.supplierPixBankCheck;
    }

    const check = { checkedAt, submissionStartedAt, outcome: "not_found_in_app" } as const;
    transaction.update(ref, { supplierPixBankCheck: check });
    transaction.create(ref.collection("events").doc(), {
      type: "SUPPLIER_PIX_NOT_FOUND_IN_APP_RECORDED",
      at: checkedAt,
      actorId: actor.decoded.uid,
      attempt: paymentSubmissionAttemptCount(current),
      ...check,
    });
    return check;
  });
}

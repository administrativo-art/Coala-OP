import "server-only";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import type { BankPaymentRequest } from "../payment-requests/types";

export function financialInboxExpensePaymentTarget(expense: FirebaseFirestore.DocumentData, installmentNumber: number | null) {
  const installments = Array.isArray(expense.installments) ? expense.installments as FirebaseFirestore.DocumentData[] : [];
  const single = installments.length <= 1 && expense.paymentMethod !== "installments";
  const selected = installmentNumber == null && !single ? [] : installments.filter(
    (row, index) => Number(row.number ?? index + 1) === (installmentNumber ?? 1),
  );
  if (selected.length > 1 || (!single && selected.length !== 1) || (single && installmentNumber != null && installmentNumber !== 1)) return null;
  const target = selected[0] ?? expense;
  if (single && ["paymentRequestId", "linkedBankTransactionId", "financialInboxMessageId"].some(
    (field) => target[field] && expense[field] && target[field] !== expense[field],
  )) return null;
  const sourceId = target.financialInboxMessageId || (single ? expense.financialInboxMessageId : null);
  if (typeof sourceId !== "string" || !/^[a-zA-Z0-9_-]{1,180}$/.test(sourceId)) return null;
  return { target, single, sourceId, installmentNumber,
    requestId: target.paymentRequestId || (single ? expense.paymentRequestId : null),
    principal: Number(single ? expense.totalValue : target.value),
  };
}

export function matchesFinancialInboxPaymentSource(params: {
  expenseId: string;
  workspaceId: string | undefined;
  source: NonNullable<ReturnType<typeof financialInboxExpensePaymentTarget>>;
  request: BankPaymentRequest;
  primary: FirebaseFirestore.DocumentData;
  primaryId: string;
}) {
  const { expenseId, workspaceId, source, request, primary, primaryId } = params;
  const installment = source.installmentNumber ?? (source.single ? 1 : null);
  return Boolean(workspaceId && request.workspaceId === workspaceId
    && request.sourceType === "financial_inbox" && ["barcode", "pix_copy_paste"].includes(request.paymentRail)
    && request.expenseId === expenseId && request.sourceId === source.sourceId && primaryId === source.sourceId
    && !request.supersededByPaymentRequestId && (!source.requestId || source.requestId === request.id)
    && (request.installmentNumber ?? (source.single ? 1 : null)) === installment
    && primary.workspaceId === workspaceId && primary.linkedExpenseId === expenseId && primary.paymentRequestId === request.id
    && (primary.linkedExpenseInstallmentNumber ?? (source.single ? 1 : null)) === installment
    && primary.status !== "ignored" && source.principal > 0
    && Math.round(request.amount * 100) === Math.round(source.principal * 100));
}

function expectedDebitReference(id: string) {
  return financialDbAdmin.collection("expectedBankDebits").doc(`request_${id}`);
}

function matchesInboxExpectedDebit(debit: FirebaseFirestore.DocumentData, request: BankPaymentRequest) {
  return debit.workspaceId === request.workspaceId && debit.paymentRequestId === request.id
    && debit.expenseId === request.expenseId && debit.sourceType === request.sourceType
    && (debit.financialInboxMessageId ?? null) === (request.sourceType === "financial_inbox" ? request.sourceId : null)
    && debit.principalAmountCents === Math.round(request.amount * 100)
    && (!request.interRequestId || debit.bankTransactionCode === request.interRequestId);
}

export async function readInboxExpectedDebit(
  transaction: FirebaseFirestore.Transaction,
  request: BankPaymentRequest,
) {
  if (!request.workspaceId || !request.expenseId || !["expense_boleto", "financial_inbox"].includes(request.sourceType)) return null;
  const snapshot = await transaction.get(expectedDebitReference(request.id));
  const debit = snapshot.data();
  return debit && matchesInboxExpectedDebit(debit, request) ? debit : null;
}

export async function readReciprocalInboxStatementEvidence(params: {
  transaction: FirebaseFirestore.Transaction;
  request: BankPaymentRequest;
  expense: FirebaseFirestore.DocumentData;
  target: FirebaseFirestore.DocumentData;
  installment: boolean;
  verifiedInboxSource?: boolean;
  allowLegacyLedgerWithoutDebit?: boolean;
}) {
  const { transaction, request, expense, target, installment } = params;
  const statementId = request.statementTransactionId;
  if (!statementId || !/^[a-zA-Z0-9_-]{1,220}$/.test(statementId)
    || request.status !== "paid" || request.statementReconciliationStatus !== "matched"
    || !request.workspaceId || expense.workspaceId !== request.workspaceId
    || (target.linkedBankTransactionId ?? (!installment ? expense.linkedBankTransactionId : null)) !== statementId
    || (installment ? target.status !== "paid" : expense.status !== "paid"
      || expense.settlementSummary?.reconciliationStatus !== "MATCHED"
      || expense.settlementSummary?.balanceAmountCents !== 0)) return null;
  const recordedRequestId = target.paymentRequestId ?? (!installment ? expense.paymentRequestId : null);
  if (recordedRequestId && recordedRequestId !== request.id) return null;
  if (!recordedRequestId) {
    if (request.sourceType !== "financial_inbox" || !request.expenseId) return null;
    if (!params.verifiedInboxSource) {
      const source = financialInboxExpensePaymentTarget(expense, request.installmentNumber ?? null);
      if (!source || source.sourceId !== request.sourceId) return null;
      const primary = await transaction.get(financialDbAdmin.collection("financialInboxMessages").doc(source.sourceId));
      if (!primary.exists || !matchesFinancialInboxPaymentSource({
        expenseId: request.expenseId, workspaceId: expense.workspaceId, source, request,
        primary: primary.data()!, primaryId: primary.id,
      })) return null;
    }
  }
  const debitSnapshot = await transaction.get(expectedDebitReference(request.id));
  const debit = debitSnapshot.data();
  if (debitSnapshot.exists) {
    if (!debit || !matchesInboxExpectedDebit(debit, request) || debit.status !== "matched"
      || debit.statementTransactionId !== statementId || !debit.matchedAt) return null;
  } else if (!(params.allowLegacyLedgerWithoutDebit && params.verifiedInboxSource
    && request.sourceType === "financial_inbox" && !request.interRequestId)) return null;
  const cashAmountCents = debit ? debit.amountCents : Math.round(request.amount * 100);
  if (!Number.isSafeInteger(cashAmountCents) || cashAmountCents <= 0) return null;
  const ledger = await transaction.get(financialDbAdmin.collection("transactions").doc(statementId));
  if (!ledger.exists || (ledger.get("workspaceId") != null && ledger.get("workspaceId") !== request.workspaceId)
    || ledger.get("type") !== "expense_payment" || ledger.get("paymentRequestId") !== request.id
    || ledger.get("expenseId") !== request.expenseId || ledger.get("linkedExpenseId") !== request.expenseId
    || Math.round(Number(ledger.get("amount")) * 100) !== cashAmountCents) return null;
  return debit ? "expected_debit" : "legacy_ledger";
}

export async function hasReciprocalInboxStatementEvidence(params: Parameters<typeof readReciprocalInboxStatementEvidence>[0]) {
  return (await readReciprocalInboxStatementEvidence(params)) !== null;
}

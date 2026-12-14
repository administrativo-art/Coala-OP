import "server-only";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import type { BankPaymentRequest } from "../payment-requests/types";
import {
  financialInboxExpensePaymentTarget, matchesFinancialInboxPaymentSource,
  readInboxExpectedDebit, readReciprocalInboxStatementEvidence,
} from "./payment-evidence.server";
import { planFinancialInboxPaymentProjection } from "./payment-projection";
import type { FinancialInboxMessage } from "./types";

const MAX_REPLACEMENT_HOPS = 4;
const SAFE_ID = /^[a-zA-Z0-9_-]{1,180}$/;

async function followsCurrentRequest(
  transaction: FirebaseFirestore.Transaction,
  previous: BankPaymentRequest,
  current: BankPaymentRequest,
) {
  const visited = new Set([previous.id]);
  for (let hop = 0; previous.id !== current.id && hop < MAX_REPLACEMENT_HOPS; hop += 1) {
    const nextId = previous.supersededByPaymentRequestId;
    if (!["failed", "rejected", "approval_expired", "cancelled"].includes(previous.status)
      || !nextId || !SAFE_ID.test(nextId) || visited.has(nextId)) return false;
    visited.add(nextId);
    const snapshot = nextId === current.id ? null
      : await transaction.get(financialDbAdmin.collection("bankPaymentRequests").doc(nextId));
    if (snapshot && !snapshot.exists) return false;
    const next = snapshot ? { ...snapshot.data(), id: snapshot.id } as BankPaymentRequest : current;
    if (next.supersedesPaymentRequestId !== previous.id || next.workspaceId !== current.workspaceId
      || next.sourceType !== "financial_inbox" || next.sourceId !== current.sourceId
      || next.expenseId !== current.expenseId || next.paymentRail !== current.paymentRail
      || next.installmentNumber !== current.installmentNumber
      || Math.round(next.amount * 100) !== Math.round(current.amount * 100)) return false;
    previous = next;
  }
  return previous.id === current.id;
}

export function isConfirmedSecondaryInboxReminder(
  message: FinancialInboxMessage,
  sourceMessageId: string,
  expenseId: string,
  expense: FirebaseFirestore.DocumentData,
  installmentNumber: number | null,
  single: boolean,
  primaryProvisionId?: string | null,
) {
  const resolution = message.resolution;
  // The provisioning flow records the same provenance on the actual expense and its primary message.
  const provisionMatches = !message.linkedProvisionId || (
    expense.provisionType === "actual" && expense.provisionReconciliationStatus === "reconciled"
    && expense.reconciledProvisionId === message.linkedProvisionId && primaryProvisionId === message.linkedProvisionId
  );
  return message.workspaceId === expense.workspaceId && message.id !== sourceMessageId && message.status !== "ignored"
    && !message.documentAnalysisOperation && !message.rawArchiveOperation
    && resolution && ["identified", "archived"].includes(resolution.status)
    && ["reminder", "duplicate"].includes(resolution.kind ?? "") && resolution.targetType === "expense"
    && resolution.targetId === expenseId
    && (resolution.installmentNumber ?? (single ? 1 : null)) === (installmentNumber ?? (single ? 1 : null))
    && (!message.linkedExpenseId || message.linkedExpenseId === expenseId) && provisionMatches
    && (message.linkedExpenseInstallmentNumber == null || message.linkedExpenseInstallmentNumber === installmentNumber)
    && (!message.obligationId || message.obligationId === expense.obligationId)
    && (!message.paymentRequestSourceType || message.paymentRequestSourceType === "financial_inbox");
}

export async function readInboxReminderPayment(params: {
  transaction: FirebaseFirestore.Transaction;
  workspaceId: string;
  expenseId: string;
  expense: FirebaseFirestore.DocumentData;
  installmentNumber: number | null;
  previous?: BankPaymentRequest;
  legacyReminders?: readonly FinancialInboxMessage[];
}) {
  const { transaction, workspaceId, expenseId, expense, installmentNumber, previous } = params;
  if (expense.workspaceId !== workspaceId) return null;
  const source = financialInboxExpensePaymentTarget(expense, installmentNumber);
  if (!source) return null;
  const { target, single, sourceId: sourceMessageId } = source;
  const primarySnapshot = await transaction.get(financialDbAdmin.collection("financialInboxMessages").doc(sourceMessageId));
  const primary = primarySnapshot.data();
  if (!primary || primary.workspaceId !== workspaceId || primary.linkedExpenseId !== expenseId
    || (primary.linkedExpenseInstallmentNumber ?? (single ? 1 : null)) !== (installmentNumber ?? (single ? 1 : null))
    || primary.status === "ignored") return { kind: "invalid" } as const;
  if (primary.documentAnalysisOperation || primary.rawArchiveOperation) return { kind: "blocked" } as const;
  const requestId = primary.paymentRequestId;
  if (requestId == null || requestId === "") return { kind: "invalid" } as const;
  if (typeof requestId !== "string" || !SAFE_ID.test(requestId)) return { kind: "invalid" } as const;
  const requestSnapshot = previous?.id === requestId ? null
    : await transaction.get(financialDbAdmin.collection("bankPaymentRequests").doc(requestId));
  if (requestSnapshot && !requestSnapshot.exists) return { kind: "invalid" } as const;
  const request = requestSnapshot ? { ...requestSnapshot.data(), id: requestSnapshot.id } as BankPaymentRequest : previous!;
  if (!matchesFinancialInboxPaymentSource({ expenseId, workspaceId, source, request, primary, primaryId: primarySnapshot.id })) return { kind: "invalid" } as const;
  if (previous && (previous.sourceType !== request.sourceType || previous.workspaceId !== workspaceId
    || previous.sourceId !== sourceMessageId || previous.expenseId !== expenseId || previous.paymentRail !== request.paymentRail
    || previous.installmentNumber !== request.installmentNumber || Math.round(previous.amount * 100) !== Math.round(request.amount * 100)
    || !await followsCurrentRequest(transaction, previous, request))) return { kind: "invalid" } as const;

  const primaryProvisionId = typeof primary.linkedProvisionId === "string" ? primary.linkedProvisionId : null;
  const eligibleLegacyReminderIds = (params.legacyReminders ?? []).filter((message) =>
    isConfirmedSecondaryInboxReminder(message, sourceMessageId, expenseId, expense, installmentNumber, single, primaryProvisionId)
    && (!message.paymentRequestId || message.paymentRequestId === request.id)
    && (!message.statementTransactionId || message.statementTransactionId === request.statementTransactionId),
  ).map((message) => message.id);
  const statementEvidence = await readReciprocalInboxStatementEvidence({
    transaction, request, expense, target, installment: !single, verifiedInboxSource: true,
    allowLegacyLedgerWithoutDebit: eligibleLegacyReminderIds.length > 0,
  });
  const reciprocalStatementMatch = statementEvidence === "expected_debit";
  const legacyStatementReminderIds = statementEvidence === "legacy_ledger" ? eligibleLegacyReminderIds : [];
  let provenReminderHandoff = reciprocalStatementMatch;
  if (request.interRequestId?.trim() && request.statementReconciliationStatus !== "divergent"
    && (["processing", "awaiting_statement"].includes(request.status)
      || request.status === "scheduled" && request.bankStatus?.trim().toUpperCase() === "AGENDADO")) {
    const debit = await readInboxExpectedDebit(transaction, request);
    provenReminderHandoff = request.status === "scheduled" ? debit?.status === "active"
      : ["active", "awaiting_statement"].includes(debit?.status);
  }
  return { kind: "matched" as const, request, previous: previous ?? request, expense, expenseId, installmentNumber, sourceMessageId, single,
    primaryProvisionId, reciprocalStatementMatch, legacyStatementReminderIds, provenReminderHandoff };
}

type MatchedInboxReminderPayment = Extract<Awaited<ReturnType<typeof readInboxReminderPayment>>, { kind: "matched" }>;

export function hasInboxReminderStatementMatch(payment: MatchedInboxReminderPayment, messageId: string) {
  return payment.reciprocalStatementMatch || payment.legacyStatementReminderIds.includes(messageId);
}

export function planInboxReminderPayment(
  message: FinancialInboxMessage,
  payment: MatchedInboxReminderPayment,
  observedAt: string,
) {
  const { request, previous, expense, expenseId, installmentNumber, sourceMessageId, single,
    primaryProvisionId, provenReminderHandoff } = payment;
  if (!isConfirmedSecondaryInboxReminder(message, sourceMessageId, expenseId, expense, installmentNumber, single, primaryProvisionId)
    || (message.paymentRequestId && message.paymentRequestId !== previous.id)
    || (message.statementTransactionId && message.paymentRequestSourceType !== "financial_inbox"
      && message.statementTransactionId !== request.statementTransactionId)) return null;
  const reciprocalStatementMatch = hasInboxReminderStatementMatch(payment, message.id);
  if (!message.paymentRequestId && request.status === "paid" && !reciprocalStatementMatch
    && (message.status !== "archived" || message.archivedBy !== "system:financial-inbox-handoff")) return null;

  const plan = planFinancialInboxPaymentProjection({
    message, request, observedAt, reciprocalStatementMatch,
    provenReminderHandoff: provenReminderHandoff || reciprocalStatementMatch,
  });
  const patch = {
    ...plan.patch, resolution: plan.patch.resolution as FinancialInboxMessage["resolution"],
    paymentRequestSourceType: "financial_inbox" as const, paymentRequestId: request.id,
    statementTransactionId: reciprocalStatementMatch ? request.statementTransactionId ?? null : null };
  if (message.paymentRequestId === patch.paymentRequestId && message.paymentRequestSourceType === patch.paymentRequestSourceType
    && message.status === plan.patch.status && message.bankState === plan.patch.bankState
    && message.resolution?.financialState === patch.resolution?.financialState
    && (message.bankTransactionId ?? null) === (request.interRequestId ?? null)
    && (message.statementTransactionId ?? null) === patch.statementTransactionId) return null;
  return { patch, transition: plan.transition };
}

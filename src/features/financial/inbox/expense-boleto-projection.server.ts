import "server-only";

import { FieldPath } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { expenseBoletoAttachmentId } from "../payment-requests/expense-boleto";
import type { BankPaymentRequest, BarcodeBankPaymentRequest } from "../payment-requests/types";
import {
  currentExpenseBoletoTarget,
  expenseBoletoStillMatches,
  inboxBoletoEvidenceAgrees,
  inboxBoletoResolutionConflicts,
  readCanonicalExpenseBoleto,
} from "./existing-expense-boleto";
import { hasReciprocalInboxStatementEvidence } from "./payment-evidence.server";
import { planFinancialInboxPaymentProjection, type FinancialInboxPaymentProjectionPlan } from "./payment-projection";
import { hasInboxReminderStatementMatch, planInboxReminderPayment, readInboxReminderPayment } from "./settled-reminder.server";
import type { FinancialInboxMessage } from "./types";

const MESSAGE_PAGE_SIZE = 20;
const QUEUE_PAGE_SIZE = 10;
const MAX_REPLACEMENT_HOPS = 4;
const AVAILABLE_AT = "expenseBoletoInboxProjectionAvailableAt";

function queueRef(requestId: string) {
  return financialDbAdmin.collection("financialSystemState").doc(`expense-boleto-inbox-projection_${requestId}`);
}

function tracksInboxReminders(request: BankPaymentRequest) {
  return Boolean(request.workspaceId && request.expenseId && (
    request.sourceType === "expense_boleto" && request.paymentRail === "barcode"
    || request.sourceType === "financial_inbox" && ["barcode", "pix_copy_paste"].includes(request.paymentRail)
  ));
}

export function enqueueExpenseBoletoInboxProjection(
  writer: { set(reference: FirebaseFirestore.DocumentReference, data: FirebaseFirestore.DocumentData): void },
  request: BankPaymentRequest,
  at: string,
) {
  if (!tracksInboxReminders(request)) return;
  writer.set(queueRef(request.id), { [AVAILABLE_AT]: at, requestId: request.id, cursor: null });
}

async function followExpenseBoletoReplacement(
  transaction: FirebaseFirestore.Transaction,
  original: BarcodeBankPaymentRequest,
  currentId: string,
) {
  let previous = original;
  const visited = new Set([original.id]);
  for (let hops = 0; previous.id !== currentId && hops < MAX_REPLACEMENT_HOPS; hops += 1) {
    const nextId = previous.supersededByPaymentRequestId;
    if (previous.status !== "cancelled" || !nextId || !/^[a-zA-Z0-9_-]{1,180}$/.test(nextId) || visited.has(nextId)) return null;
    visited.add(nextId);
    const next = await transaction.get(financialDbAdmin.collection("bankPaymentRequests").doc(nextId));
    if (!next.exists) return null;
    const request = { ...next.data(), id: next.id } as BarcodeBankPaymentRequest;
    if (request.supersedesPaymentRequestId !== previous.id || request.workspaceId !== original.workspaceId
      || request.sourceType !== "expense_boleto" || request.paymentRail !== "barcode"
      || request.expenseId !== original.expenseId || request.sourceId !== original.sourceId
      || request.installmentNumber !== original.installmentNumber
      || request.barcodeSnapshot?.code !== original.barcodeSnapshot.code
      || request.barcodeSnapshot.beneficiaryDocument !== original.barcodeSnapshot.beneficiaryDocument
      || request.barcodeSnapshot.dueDate !== original.barcodeSnapshot.dueDate
      || Math.round(request.amount * 100) !== Math.round(original.amount * 100)) return null;
    previous = request;
  }
  return previous.id === currentId && !previous.supersededByPaymentRequestId ? previous : null;
}

export async function flushExpenseBoletoInboxProjection(
  requestId: string,
  { now = new Date(), dryRun = false }: { now?: Date; dryRun?: boolean } = {},
) {
  const at = now.toISOString();
  const retryAt = new Date(now.getTime() + 2 * 60_000).toISOString();
  const pending = queueRef(requestId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const queue = await transaction.get(pending);
    const empty = { scanned: 0, projected: 0, complete: true };
    if (!queue.exists || queue.get("requestId") !== requestId || queue.get(AVAILABLE_AT) > at) return empty;
    const finish = () => {
      if (!dryRun) transaction.delete(pending);
      return empty;
    };
    const requestRef = financialDbAdmin.collection("bankPaymentRequests").doc(requestId);
    const previousSnapshot = await transaction.get(requestRef);
    if (!previousSnapshot.exists) return finish();
    const previous = { ...previousSnapshot.data(), id: previousSnapshot.id } as BankPaymentRequest;
    if (!tracksInboxReminders(previous) || !previous.workspaceId || !previous.expenseId) return finish();
    const expenseId = previous.expenseId;
    const direct = previous.sourceType === "expense_boleto";
    let query = financialDbAdmin.collection("financialInboxMessages").where("workspaceId", "==", previous.workspaceId);
    query = direct
      ? query.where("paymentRequestId", "==", previous.id).where("paymentRequestSourceType", "==", "expense_boleto")
      : query.where("resolution.targetType", "==", "expense").where("resolution.targetId", "==", expenseId);
    query = query.orderBy(FieldPath.documentId()).limit(MESSAGE_PAGE_SIZE + 1);
    const cursor = typeof queue.get("cursor") === "string" ? queue.get("cursor") as string : null;
    if (cursor) query = query.startAfter(cursor);
    const candidates = await transaction.get(query);
    if (candidates.empty) return finish();

    const expense = (await transaction.get(financialDbAdmin.collection("expenses").doc(expenseId))).data();
    if (!expense || expense.workspaceId !== previous.workspaceId) return finish();
    const page = candidates.docs.slice(0, MESSAGE_PAGE_SIZE).map((snapshot) => ({
      snapshot, message: { ...snapshot.data(), id: snapshot.id } as FinancialInboxMessage,
    }));
    let request: BankPaymentRequest;
    let planForMessage: (message: FinancialInboxMessage) => FinancialInboxPaymentProjectionPlan | null;
    if (direct) {
      if (previous.paymentRail !== "barcode" || previous.expenseId !== previous.sourceId || !previous.barcodeSnapshot) return finish();
      const installmentNumber = expense.paymentMethod === "installments" ? previous.installmentNumber ?? null : null;
      const target = currentExpenseBoletoTarget(expense, installmentNumber);
      if (!target) return finish();
      const attachmentSnapshot = await transaction.get(financialDbAdmin.collection("expenseBoletoAttachments")
        .doc(expenseBoletoAttachmentId(expenseId, installmentNumber ?? undefined)));
      const attachment = readCanonicalExpenseBoleto(attachmentSnapshot.data());
      if (!attachment || attachment.expenseId !== expenseId
        || attachment.installmentNumber !== (installmentNumber ?? undefined)) return finish();
      const current = await followExpenseBoletoReplacement(transaction, previous, target.paymentRequestId);
      if (!current || !expenseBoletoStillMatches({ attachment, expense, request: current, target })) return finish();
      request = current;
      const reciprocalStatementMatch = await hasReciprocalInboxStatementEvidence({
        transaction, request: current, expense, target, installment: installmentNumber != null,
      });
      const statementTransactionId = reciprocalStatementMatch ? current.statementTransactionId ?? null : null;
      planForMessage = (message) => {
        if (message.paymentRequestSourceType !== "expense_boleto" || message.status === "ignored"
          || message.resolution?.targetId !== expenseId
          || !inboxBoletoEvidenceAgrees(message.classification, attachment, expense.supplier)
          || inboxBoletoResolutionConflicts(message, expenseId, installmentNumber, previous.id)) return null;
        const plan = planFinancialInboxPaymentProjection({ message, request: current, observedAt: at, reciprocalStatementMatch });
        const financialState = (plan.patch.resolution as FinancialInboxMessage["resolution"])?.financialState;
        if (message.paymentRequestId === current.id && message.status === plan.patch.status
          && message.bankState === plan.patch.bankState && message.resolution?.financialState === financialState
          && (message.bankTransactionId ?? null) === (current.interRequestId ?? null)
          && (message.statementTransactionId ?? null) === statementTransactionId) return null;
        return { ...plan, patch: { ...plan.patch, paymentRequestId: current.id, statementTransactionId } };
      };
    } else {
      const payment = await readInboxReminderPayment({
        transaction, workspaceId: previous.workspaceId, expense, expenseId,
        installmentNumber: previous.installmentNumber ?? null, previous,
        legacyReminders: page.map(({ message }) => message).filter((message) => Boolean(message.linkedProvisionId)),
      });
      if (payment?.kind === "blocked") {
        if (!dryRun) transaction.update(pending, { [AVAILABLE_AT]: retryAt });
        return { scanned: candidates.size, projected: 0, complete: false };
      }
      if (payment?.kind !== "matched") return finish();
      request = payment.request;
      planForMessage = (message) => {
        if (message.linkedProvisionId && request.status === "paid" && !hasInboxReminderStatementMatch(payment, message.id)) return null;
        return planInboxReminderPayment(message, payment, at);
      };
    }

    let blocked = false;
    let projected = 0;
    let last = cursor;
    for (const { snapshot, message } of page) {
      if (message.documentAnalysisOperation || message.rawArchiveOperation) {
        blocked = true;
        break;
      }
      last = snapshot.id;
      const plan = planForMessage(message);
      if (!plan) continue;
      projected += 1;
      if (dryRun) continue;
      transaction.update(snapshot.ref, plan.patch);
      transaction.create(snapshot.ref.collection("events").doc(), {
        type: plan.transition === "archive" ? "MESSAGE_ARCHIVED_AFTER_FINANCIAL_HANDOFF"
          : plan.transition === "action_required" ? "BANK_PAYMENT_ACTION_REQUIRED"
            : direct ? "EXISTING_EXPENSE_BOLETO_PROJECTED" : "EXISTING_INBOX_REMINDER_PROJECTED",
        at,
        actorId: "system:financial-inbox-handoff",
        workspaceId: previous.workspaceId,
        paymentRequestId: request.id,
        previousPaymentRequestId: previous.id,
        requestStatus: request.status,
        previousStatus: message.status,
      });
    }
    const complete = !blocked && candidates.size <= MESSAGE_PAGE_SIZE;
    if (!dryRun) {
      if (complete) transaction.delete(pending);
      else transaction.update(pending, {
        cursor: last,
        [AVAILABLE_AT]: blocked ? retryAt : at,
      });
    }
    return { scanned: candidates.size, projected, complete };
  });
}

export async function resumeExpenseBoletoInboxProjections(params: { dryRun: boolean; now: Date }) {
  const queue = await financialDbAdmin.collection("financialSystemState").where(AVAILABLE_AT, "<=", params.now.toISOString())
    .orderBy(AVAILABLE_AT).limit(QUEUE_PAGE_SIZE + 1).get();
  const result = { queued: queue.size, scanned: 0, projected: 0, more: queue.size > QUEUE_PAGE_SIZE };
  for (const entry of queue.docs.slice(0, QUEUE_PAGE_SIZE)) {
    const requestId = entry.get("requestId");
    if (typeof requestId !== "string" || entry.id !== queueRef(requestId).id) continue;
    const page = await flushExpenseBoletoInboxProjection(requestId, params);
    result.scanned += page.scanned;
    result.projected += page.projected;
    if (!page.complete) result.more = true;
  }
  return result;
}

export async function projectExpenseBoletoInboxAfterCommit(request: BankPaymentRequest) {
  if (!tracksInboxReminders(request)) return;
  // If this attempt fails, the committed queue entry stays available for maintenance.
  await flushExpenseBoletoInboxProjection(request.id).catch(() => undefined);
}

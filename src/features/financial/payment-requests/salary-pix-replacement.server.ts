import { createHash, randomUUID } from "node:crypto";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { getInterPixStatus, isInterPixCancelled } from "@/lib/integrations/inter/pix-payments.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { createBeneficiarySnapshot, resolvePaymentBeneficiary } from "../beneficiaries/resolver.server";
import type { BeneficiarySnapshot, ResolvedPaymentBeneficiary } from "../beneficiaries/types";
import { assertExpenseAllowsNewPayment } from "../lib/source-settlement";
import { paymentSubmissionRequiresManualReconciliation } from "./bank-status-observation";
import { paymentRequestError } from "./business-error";
import { comparePaymentReceiverToSnapshot } from "./reconciliation";
import { getPaymentRequest, paymentRequestRef } from "./repository.server";
import { assertPayrollSalarySourceCurrent } from "./payroll-salary-source.server";
import type { BankPaymentRequest, PaymentActor, PixBankPaymentRequest } from "./types";

function isLegacySalary(request: BankPaymentRequest): request is PixBankPaymentRequest {
  return request.sourceType === "salary" && (!request.paymentRail || request.paymentRail === "pix")
    && !request.payrollFinanceOperation && request.beneficiaryReference?.sourceType === "employee";
}

function assertFutureOrToday(date: string) {
  const parsed = new Date(`${date}T12:00:00Z`);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date < today) {
    throw paymentRequestError("A nova data deve ser válida e a partir de hoje.");
  }
}

function assertOpenSalaryExpense(request: PixBankPaymentRequest, expense: FirebaseFirestore.DocumentData | undefined, linkedId: string) {
  if (!expense || request.workspaceId !== WORKSPACE_ID || expense.workspaceId !== request.workspaceId
    || expense.paymentRequestId !== linkedId || expense.status !== "pending" || expense.paidAt
    || expense.paymentState === "paid" || expense.linkedBankTransactionId || expense.statementTransactionId
    || expense.payrollFinanceOperation || expense.provisionType !== "actual" || expense.payrollEarningType !== "salary"
    || Math.round(Number(expense.totalValue) * 100) !== Math.round(request.amount * 100)
    || String(expense.description ?? "").trim() !== request.description) {
    throw paymentRequestError("A despesa salarial mudou ou apresenta registro de liquidação.");
  }
  assertExpenseAllowsNewPayment(expense);
}

function hasSameDestination(original: BeneficiarySnapshot, replacement: BeneficiarySnapshot) {
  return original?.paymentMethod === "pix_key" && replacement?.paymentMethod === "pix_key"
    && Boolean(original.documentHash && original.destinationHash)
    && original.documentHash === replacement.documentHash && original.destinationHash === replacement.destinationHash;
}

function hasSameSalaryIdentity(previous: PixBankPaymentRequest, next: PixBankPaymentRequest) {
  return previous.workspaceId === next.workspaceId && previous.expenseId === next.expenseId
    && previous.sourceId === next.sourceId && previous.amount === next.amount && previous.description === next.description
    && previous.beneficiaryReference.sourceId === next.beneficiaryReference.sourceId
    && hasSameDestination(previous.beneficiarySnapshot, next.beneficiarySnapshot);
}

export function assertSalaryReplacementDestination(request: PixBankPaymentRequest, beneficiary: ResolvedPaymentBeneficiary) {
  if (!beneficiary.validated || !hasSameDestination(request.beneficiarySnapshot, createBeneficiarySnapshot(beneficiary))) {
    throw paymentRequestError("O destino Pix do salário mudou após a autorização.");
  }
}

export function isSalaryReplacement(request: BankPaymentRequest): request is PixBankPaymentRequest & { supersedesPaymentRequestId: string } {
  return request.sourceType === "salary" && Boolean(request.supersedesPaymentRequestId);
}

export function paymentRequestWriteResponse(request: BankPaymentRequest) {
  if (!isSalaryReplacement(request)) return request;
  const { id, status, sourceType, sourceId, expenseId, amount, scheduledFor, supersedesPaymentRequestId,
    interRequestId, bankStatus, bankScheduledFor } = request;
  return { id, status, sourceType, sourceId, expenseId, amount, scheduledFor, supersedesPaymentRequestId,
    interRequestId, bankStatus, bankScheduledFor };
}

function hasSettlementEvidence(request: BankPaymentRequest) {
  return request.bankLiquidationObservedAt || request.paidAt || request.statementTransactionId
    || ["expected", "matched"].includes(request.statementReconciliationStatus ?? "")
    || paymentSubmissionRequiresManualReconciliation(request);
}

async function assertNoSalaryPaymentConflict(transaction: FirebaseFirestore.Transaction, request: PixBankPaymentRequest, previousId = request.id) {
  const expenseId = request.sourceId;
  const [payments, orders, oldDebit, newDebit] = await Promise.all([
    transaction.get(financialDbAdmin.collection("payments").where("expenseId", "==", expenseId).limit(1)),
    transaction.get(financialDbAdmin.collection("bankPaymentRequests").where("expenseId", "==", expenseId).limit(25)),
    transaction.get(financialDbAdmin.collection("expectedBankDebits").doc(`request_${previousId}`)),
    previousId === request.id ? null : transaction.get(financialDbAdmin.collection("expectedBankDebits").doc(`request_${request.id}`)),
  ]);
  if (!payments.empty || oldDebit.exists || newDebit?.exists || orders.size === 25
    || orders.docs.some((order) => order.id !== request.id && order.id !== previousId)) {
    throw paymentRequestError("A origem possui outro pagamento, débito esperado ou vínculo que exige revisão.");
  }
}

function assertOrderCanBeReplaced(request: BankPaymentRequest): asserts request is PixBankPaymentRequest & { expenseId: string; interRequestId: string } {
  if (!isLegacySalary(request) || request.workspaceId !== WORKSPACE_ID || request.sourceId !== request.expenseId
    || !request.expenseId || !request.interRequestId || !request.scheduledFor || request.bankInstructionOrigin
    || request.supersedesPaymentRequestId
    || !Number.isSafeInteger(Math.round(request.amount * 100)) || request.amount <= 0
    || !["scheduled", "rejected"].includes(request.status) || hasSettlementEvidence(request)) {
    throw paymentRequestError("A ordem salarial anterior não está apta para substituição.");
  }
}

/** Called inside the authorization and submission transactions. */
export async function assertSalaryReplacementCurrent(transaction: FirebaseFirestore.Transaction,
  request: PixBankPaymentRequest, expense: FirebaseFirestore.DocumentData | undefined, actorWorkspaceId: string | undefined) {
  if (!request.supersedesPaymentRequestId) return;
  if (request.workspaceId !== actorWorkspaceId) throw paymentRequestError("A ordem salarial não pertence ao workspace da sessão.");
  assertFutureOrToday(request.scheduledFor ?? "");
  assertOpenSalaryExpense(request, expense, request.id);
  await assertPayrollSalarySourceCurrent(request, expense ?? null);
  const previousDoc = await transaction.get(paymentRequestRef(request.supersedesPaymentRequestId));
  const previous = { ...previousDoc.data(), id: previousDoc.id } as BankPaymentRequest;
  if (!previousDoc.exists || !isClosedPredecessor(previous, request)) {
    throw paymentRequestError("O vínculo com o Pix cancelado ou a situação da despesa mudou.");
  }
  await assertNoSalaryPaymentConflict(transaction, request, previous.id);
}

function isClosedPredecessor(previous: BankPaymentRequest, replacement: PixBankPaymentRequest): previous is PixBankPaymentRequest & { interRequestId: string } {
  return isLegacySalary(previous) && Boolean(previous.interRequestId) && previous.status === "cancelled"
    && isInterPixCancelled(previous.bankStatus) && previous.supersededByPaymentRequestId === replacement.id
    && !previous.supersedesPaymentRequestId && !hasSettlementEvidence(previous) && hasSameSalaryIdentity(previous, replacement);
}

export async function beginSalaryReplacementBankDispatch(request: PixBankPaymentRequest,
  reservationId: string, actorWorkspaceId: string | undefined) {
  const requestRef = paymentRequestRef(request.id);
  const expenseRef = financialDbAdmin.collection("expenses").doc(request.sourceId);
  await financialDbAdmin.runTransaction(async (transaction) => {
    const [snapshot, expense] = await Promise.all([transaction.get(requestRef), transaction.get(expenseRef)]);
    const current = { ...snapshot.data(), id: snapshot.id } as BankPaymentRequest;
    if (!snapshot.exists || !isSalaryReplacement(current) || current.status !== "submitting"
      || current.submissionReservationId !== reservationId || current.salaryPixDispatchedAt
      || current.idempotencyKey !== request.idempotencyKey || current.scheduledFor !== request.scheduledFor
      || current.supersedesPaymentRequestId !== request.supersedesPaymentRequestId || !hasSameSalaryIdentity(current, request)) {
      throw paymentRequestError("A reserva de envio salarial mudou antes da chamada ao Inter.");
    }
    await assertSalaryReplacementCurrent(transaction, current, expense.data(), actorWorkspaceId);
    transaction.update(expenseRef, { salaryPixDispatch: { requestId: current.id, reservationId } });
    transaction.update(requestRef, { salaryPixDispatchedAt: new Date().toISOString() });
  });
}

export function ownsSalaryReplacementDispatch(snapshot: FirebaseFirestore.DocumentSnapshot, reservationId: string) {
  return snapshot.get("submissionReservationId") === reservationId && Boolean(snapshot.get("salaryPixDispatchedAt"))
    && (snapshot.get("status") === "submitting"
      || (snapshot.get("status") === "failed" && snapshot.get("lastError.code") === "INTER_SUBMISSION_RESULT_UNKNOWN"));
}

async function confirmCancelledInInter(request: PixBankPaymentRequest & { interRequestId: string }, readBank: typeof getInterPixStatus) {
  const { transacaoPix: bankOrder } = await readBank(request.interRequestId);
  const bankStatus = String(bankOrder?.status ?? "").trim().toUpperCase();
  if (!bankOrder || !isInterPixCancelled(bankStatus)
    || bankOrder.codigoSolicitacao !== request.interRequestId
    || bankOrder.valor == null || Math.round(Number(bankOrder.valor) * 100) !== Math.round(request.amount * 100)
    || comparePaymentReceiverToSnapshot({ receiverDocument: bankOrder.recebedor?.cpfCnpj,
      snapshotDocument: request.beneficiarySnapshot?.document,
      snapshotDocumentHash: request.beneficiarySnapshot?.documentHash }) === "divergent") {
    throw paymentRequestError("O Inter não confirmou o cancelamento deste Pix salarial com dados compatíveis.");
  }
  return bankStatus;
}

export async function verifySalaryReplacementBankCancellation(request: PixBankPaymentRequest, readBank = getInterPixStatus) {
  if (!request.supersedesPaymentRequestId) return;
  const previous = await getPaymentRequest(request.supersedesPaymentRequestId);
  if (!isClosedPredecessor(previous, request)) throw paymentRequestError("O vínculo com o Pix cancelado mudou.");
  await confirmCancelledInInter(previous, readBank);
}

function readExistingReplacement(previous: BankPaymentRequest, replacement: BankPaymentRequest,
  expense: FirebaseFirestore.DocumentData | undefined, scheduledFor: string) {
  if (!isLegacySalary(replacement) || !isClosedPredecessor(previous, replacement)
    || replacement.supersedesPaymentRequestId !== previous.id || replacement.scheduledFor !== scheduledFor
    || expense?.paymentRequestId !== replacement.id || replacement.status === "cancelled" || replacement.supersededByPaymentRequestId) {
    throw paymentRequestError("A ordem já foi substituída e o vínculo ou a data mudou. Confira a ordem atual.");
  }
  return replacement;
}

export async function replaceCancelledSalaryPix(initial: BankPaymentRequest, scheduledFor: string, actor: PaymentActor,
  readBank: typeof getInterPixStatus = getInterPixStatus) {
  assertFutureOrToday(scheduledFor);
  if (isLegacySalary(initial) && initial.status === "cancelled" && initial.supersededByPaymentRequestId) {
    return financialDbAdmin.runTransaction(async (transaction) => {
      const [old, next, expense] = await Promise.all([
        transaction.get(paymentRequestRef(initial.id)),
        transaction.get(paymentRequestRef(initial.supersededByPaymentRequestId!)),
        transaction.get(financialDbAdmin.collection("expenses").doc(initial.sourceId)),
      ]);
      if (!old.exists || !next.exists) throw paymentRequestError("A ordem substituta não foi encontrada.");
      return readExistingReplacement({ ...old.data(), id: old.id } as BankPaymentRequest,
        { ...next.data(), id: next.id } as BankPaymentRequest, expense.data(), scheduledFor);
    });
  }
  assertOrderCanBeReplaced(initial);
  if (initial.scheduledFor === scheduledFor) throw paymentRequestError("Informe uma data diferente da ordem original.");

  const [bankStatus, beneficiary] = await Promise.all([
    confirmCancelledInInter(initial, readBank),
    resolvePaymentBeneficiary(initial.beneficiaryReference),
  ]);
  if (!beneficiary.validated) throw paymentRequestError("O favorecido salarial precisa estar validado.");
  const now = new Date().toISOString();
  const requestRef = paymentRequestRef(initial.id);
  const replacementRef = paymentRequestRef(`salary_replace_${createHash("sha256").update(initial.id).digest("hex")}`);
  const expenseRef = financialDbAdmin.collection("expenses").doc(initial.expenseId);
  const replacement: PixBankPaymentRequest = {
    id: replacementRef.id, sourceType: "salary", paymentRail: "pix", sourceId: initial.sourceId,
    expenseId: initial.expenseId, workspaceId: initial.workspaceId, amount: initial.amount, description: initial.description,
    scheduledFor, beneficiaryReference: initial.beneficiaryReference, beneficiarySnapshot: createBeneficiarySnapshot(beneficiary, now),
    status: "awaiting_financial_authorization", idempotencyKey: randomUUID(), submissionAttemptCount: 0,
    statementReconciliationStatus: "not_expected", supersedesPaymentRequestId: initial.id,
    createdAt: now, updatedAt: now, createdBy: actor.uid,
  };
  if (!hasSameSalaryIdentity(initial, replacement)) throw paymentRequestError("O destino Pix original mudou ou não pode ser comprovado.");

  return financialDbAdmin.runTransaction(async (transaction) => {
    const [snapshot, expense, existing] = await Promise.all([
      transaction.get(requestRef), transaction.get(expenseRef), transaction.get(replacementRef),
    ]);
    if (!snapshot.exists) throw paymentRequestError("A solicitação original não foi encontrada.");
    const current = { ...snapshot.data(), id: snapshot.id } as BankPaymentRequest;
    if (existing.exists) {
      return readExistingReplacement(current, { ...existing.data(), id: existing.id } as BankPaymentRequest, expense.data(), scheduledFor);
    }
    assertOrderCanBeReplaced(current);
    assertOpenSalaryExpense(current, expense.data(), current.id);
    await assertPayrollSalarySourceCurrent(current, expense.data() ?? null);
    if (!hasSameSalaryIdentity(current, replacement) || current.interRequestId !== initial.interRequestId
      || current.scheduledFor !== initial.scheduledFor || current.supersededByPaymentRequestId) {
      throw paymentRequestError("A ordem salarial original mudou durante a substituição.");
    }
    await assertNoSalaryPaymentConflict(transaction, current);
    const { id: replacementId, ...record } = replacement;
    transaction.create(replacementRef, record);
    transaction.update(requestRef, { status: "cancelled", bankStatus, cancelledAt: now, cancelledBy: actor.uid,
      nextBankStatusCheckAt: null, supersededByPaymentRequestId: replacementId, updatedAt: now });
    transaction.update(expenseRef, { paymentRequestId: replacementId, updatedAt: now, updatedBy: actor.uid });
    const audit = { at: now, actorId: actor.uid, actorEmail: actor.email ?? null, scheduledFor,
      previousPaymentRequestId: current.id, replacementPaymentRequestId: replacementId };
    transaction.create(requestRef.collection("events").doc(), { type: "CANCELLED_SALARY_PIX_REPLACED", ...audit, bankStatus });
    transaction.create(replacementRef.collection("events").doc(), { type: "SALARY_PIX_REPLACEMENT_CREATED", ...audit });
    return replacement;
  });
}

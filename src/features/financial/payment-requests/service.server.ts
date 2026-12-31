import { PEPPER_ACTOR, pepperExpenseMatches, type PepperCase, type PepperRule } from "../inbox/pepper-policy";
import { assertFinancialExpenseScope, isFinancialResourceId, type FinancialResourceActor } from "../lib/expense-action-scope.server";
import { projectDocumentReceiptPaid } from "./document-receipt-projection.server";
import { paymentRequestError } from "./business-error";
import { assertExpenseAllowsNewPayment } from "../lib/source-settlement";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { FieldValue } from "firebase-admin/firestore";
import { authAdmin, dbAdmin } from "@/lib/firebase-admin";
import { canAccessUnit } from "@/lib/unit-access";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { normalizeBrazilianDocument } from "../beneficiaries/normalization";
import { createBeneficiarySnapshot, resolveDeclaredEntityPixBeneficiary, resolvePaymentBeneficiary, resolveValidatedEntityPixBeneficiary } from "../beneficiaries/resolver.server";
import type { PaymentBeneficiaryReference } from "../beneficiaries/types";
import { createAndStoreConfirmedPaymentProof } from "@/lib/integrations/inter/proof.server";
import { InterApiError } from "@/lib/integrations/inter/error";
import { safeInterPaymentError } from "@/lib/integrations/inter/payment-error";
import { cancelInterBarcodePayment, findInterBarcodePaymentsByCode, getInterBarcodePayment, mapInterBarcodeStatus, submitInterBarcodePayment } from "@/lib/integrations/inter/barcode-payments.server";
import { getInterPixStatus, isInterPixCancelled, mapInterPixStatus, submitInterPix } from "@/lib/integrations/inter/pix-payments.server";
import { listInterStatementEntries } from "@/lib/integrations/inter/statements.server";
import { maskPaymentBarcode, normalizePaymentBarcode } from "@/features/financial/inbox/parser";
import { evaluateReplacementBankPreflight, type ReplacementBankObservation } from "./replacement-preflight";
import { paymentBarcodeHash } from "@/features/financial/inbox/document-identity";
import { assertExpenseBoletoTarget, expenseBoletoAttachmentId, expenseBoletoSchema } from "./expense-boleto";
import { governmentCollectionBarcode, inboxBarcodePaymentPreparationSchema, validatedCollectionBarcode } from "./inbox-barcode";
import { inboxBarcodeDateAllowed } from "./inbox-bank-day";
import {
  compareFgtsPixReceiver,
  InboxPixPaymentPreparationError,
  inboxPixCopyPastePreparationSchema,
  mapInterPixSubmissionStatus,
  pixCopyPasteBeneficiary,
  planInboxPixCopyPastePreparation,
} from "./inbox-pix-copy-paste";
import { matchesPayrollOperation, type PayrollFinanceOperation } from "@/features/dp/payroll-cycle/finance-operation";
import { assertSalaryPaymentTarget } from "./salary-payment";
import { assertSalaryReplacementCurrent, assertSalaryReplacementDestination, beginSalaryReplacementBankDispatch, isSalaryReplacement, ownsSalaryReplacementDispatch, verifySalaryReplacementBankCancellation } from "./salary-pix-replacement.server";
import { assertPayrollSalarySourceCurrent, PayrollSalarySourceStaleError, recordStalePayrollSalarySource } from "./payroll-salary-source.server";
import { assertArchivedBoletoUnused, assertExpenseSupplierPixTarget, assertSupplierPixInstallmentHistory, assertSupplierPixBankClosed, assertSupplierPixBeneficiary, hasConflictingSupplierPixHistory, supplierPixDestinationUnchanged, supplierPixSourceFingerprint, SUPPLIER_PIX_HISTORY_LIMIT } from "./expense-supplier-pix.server";
import { assertPurchasePixIndication, assertPurchasePixSource, loadPurchasePixSource } from "./purchase-supplier-pix.server";
import { assertExpenseComplementPaymentTarget } from "./expense-complement";
import { assertConsultancyActualPaymentTarget } from "./consultancy-provision-payment";
import { assertValidatedConsultancyContract } from "./consultancy-contract.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { addPaymentEvent, findPaymentRequestBySource, getPaymentRequest, paymentRequestRef, revalidatePaidPaymentBeneficiary, transitionPaymentRequest } from "./repository.server";
import {
  paymentSubmissionRequiresManualReconciliation,
  planBankStatusObservation,
} from "./bank-status-observation";
import {
  expectedBarcodeDebitAmountCents,
  interBarcodePaymentDate,
  interBarcodePaymentMatchesRequest,
  observeInterBarcodeAmounts,
} from "./barcode-amounts";
import { comparePaymentReceiverToSnapshot, findExactPixReceiverDocument } from "./reconciliation";
import type { BankPaymentRequest, BankPaymentRequestStatus, LegacyBankPaymentSourceType, PaymentActor, PaymentLegalEntitySnapshot, PixBankPaymentRequest } from "./types";
import { canCreateCorrectedPaymentRequest, canRetryDefinitivelyRejectedPayment, hasFreshClearBankPreflight, omitRejectedBeneficiaryDocument, paymentSubmissionAttemptCount } from "./submission-retry";
import { assertFinancialInboxPaymentTarget, overdueBarcodeSettlementRevisionSchema, planOverdueBarcodeSettlementRevision, type OverdueBarcodeSettlementRevisionInput } from "./overdue-settlement";
import {
  FINANCIAL_SERVICE_APPROVAL_MAX_AMOUNT_CENTS,
  FINANCIAL_SERVICE_APPROVAL_POLICY,
  FINANCIAL_SERVICE_APPROVER_ID,
  financialServiceApprovalRejection,
} from "./service-approval-policy";
import {
  assertDuplicateChecksClear,
  expenseAndObligationDuplicateCheck,
  importedStatementDuplicateCheck,
  localRequestDuplicateCheck,
  sourceAndFingerprintDuplicateCheck,
} from "./inbox-deduplication";
import { barcodeBankPreflight, MobileBoletoSubmissionBlocked, requireClearMobileBoletoPreflight } from "./barcode-bank-preflight";
import {
  enqueueExpenseBoletoInboxProjection,
  projectExpenseBoletoInboxAfterCommit,
} from "@/features/financial/inbox/expense-boleto-projection.server";
import { planFinancialInboxPaymentProjection } from "@/features/financial/inbox/payment-projection";
import type { FinancialInboxMessage } from "@/features/financial/inbox/types";

export class FinancialServiceApprovalIneligibleError extends Error {}
export class PaymentRequestRecoveryError extends Error {}
export class PaymentRequestCancellationError extends Error {}

const financialServiceApprover: PaymentActor = {
  uid: FINANCIAL_SERVICE_APPROVER_ID,
  email: null,
  name: "Aprovador financeiro do backend",
};

function assertGeneratedReceiptPaymentTarget(
  request: Pick<PixBankPaymentRequest, "sourceId" | "expenseId" | "beneficiaryReference" | "amount">,
  expense: FirebaseFirestore.DocumentData | undefined,
  requestId?: string,
) {
  const reference = expense?.beneficiaryReference;
  const amountCents = Math.round(Number(request.amount) * 100);
  const totalCents = Math.round(Number(expense?.totalValue) * 100);
  const netCents = expense?.netPayableValue == null ? totalCents : Math.round(Number(expense.netPayableValue) * 100);
  if (!request.expenseId || !expense || expense.workspaceId !== WORKSPACE_ID
    || expense.generatedReceiptId !== request.sourceId
    || (expense.originModule && expense.originModule !== "generated_receipt")
    || expense.status !== "pending" || expense.paidAt || expense.paymentState === "paid"
    || reference?.sourceType !== request.beneficiaryReference.sourceType
    || reference?.sourceId !== request.beneficiaryReference.sourceId
    || !Number.isSafeInteger(amountCents) || amountCents <= 0
    || !Number.isSafeInteger(totalCents) || !Number.isSafeInteger(netCents)
    || amountCents !== totalCents || amountCents !== netCents
    || (requestId && expense.paymentRequestId !== requestId)) {
    throw paymentRequestError("O recibo, a despesa, o favorecido ou o valor líquido não correspondem à solicitação bancária.");
  }
}

// Optional callback is an in-process seam for deterministic emulator races, not an HTTP field.
export async function createPaymentRequest(input: {
  sourceType: LegacyBankPaymentSourceType;
  sourceId: string;
  expenseId?: string;
  beneficiaryReference: PaymentBeneficiaryReference;
  legalEntitySnapshot?: PaymentLegalEntitySnapshot;
  amount: number;
  description: string;
  scheduledFor?: string | null;
}, actor: PaymentActor, onExistingFound?: () => Promise<void>): Promise<PixBankPaymentRequest> {
  if (input.sourceType === "purchase_order") {
    throw paymentRequestError("Pedidos de compra exigem despesa financeira vinculada antes do Pix.");
  }
  if (input.sourceType === "generated_receipt") {
    const expense = input.expenseId ? await financialDbAdmin.collection("expenses").doc(input.expenseId).get() : null;
    assertGeneratedReceiptPaymentTarget(input, expense?.data());
  }
  if (input.expenseId) { const target = await financialDbAdmin.collection("expenses").doc(input.expenseId).get(); if (target.exists) {
    assertExpenseAllowsNewPayment(target.data()!);
    if (target.get("supplierPixInstallmentLock")) throw paymentRequestError("Despesa reservada para Pix parcelado.");
  } }
  const salaryEmployee = input.sourceType === "salary" && input.beneficiaryReference.sourceType === "employee"
    ? await hrDbAdmin.collection("employees").doc(input.beneficiaryReference.sourceId).get() : null;
  let salaryOperation: PayrollFinanceOperation | undefined;
  let linkedSalaryRequestId: string | undefined;
  const assertOperation = (value: unknown) => {
    if (salaryOperation ? !matchesPayrollOperation(value, salaryOperation) : value != null)
      throw paymentRequestError("A operação da folha não corresponde à despesa salarial.");
  };
  if (input.sourceType === "salary") {
    const salaryExpense = input.expenseId ? await financialDbAdmin.collection("expenses").doc(input.expenseId).get() : null;
    salaryOperation = salaryExpense?.get('payrollFinanceOperation');
    linkedSalaryRequestId = salaryExpense?.get("paymentRequestId");
    assertSalaryPaymentTarget(input, salaryExpense?.exists ? salaryExpense.data()! : null,
      salaryEmployee?.exists ? { id: salaryEmployee.id, authUid: salaryEmployee.get("auth_uid"),
        sourceUserId: salaryEmployee.get("source_user_id") } : null, WORKSPACE_ID);
    await assertPayrollSalarySourceCurrent(input, salaryExpense?.exists ? salaryExpense.data()! : null,
      { requireOrderLink: false });
  }
  const existing = linkedSalaryRequestId
    ? await getPaymentRequest(linkedSalaryRequestId)
    : await findPaymentRequestBySource(input.sourceType, input.sourceId, WORKSPACE_ID);
  if (existing) {
    await onExistingFound?.();
    return financialDbAdmin.runTransaction(async (transaction) => {
      const requestRef = paymentRequestRef(existing.id);
      const expenseRef = input.expenseId ? financialDbAdmin.collection("expenses").doc(input.expenseId) : null;
      const [currentSnapshot, expense] = await Promise.all([
        transaction.get(requestRef), expenseRef ? transaction.get(expenseRef) : Promise.resolve(null),
      ]);
      if (!currentSnapshot.exists) throw paymentRequestError("A solicitação bancária existente não foi encontrada.");
      const current = { id: currentSnapshot.id, ...currentSnapshot.data() } as BankPaymentRequest;
      if (current.paymentRail && String(current.paymentRail) !== "pix") {
        throw paymentRequestError("A origem da solicitação bancária existente é incompatível.");
      }
      if (current.sourceType !== input.sourceType || current.sourceId !== input.sourceId
        || current.workspaceId !== WORKSPACE_ID
        || (input.sourceType === "salary"
          ? !Number.isFinite(current.amount) || Math.round(current.amount * 100) !== Math.round(input.amount * 100)
          : Math.abs(current.amount - Number(input.amount.toFixed(2))) > 0.01)
        || current.expenseId !== input.expenseId
        || current.beneficiaryReference?.sourceType !== input.beneficiaryReference.sourceType
        || current.beneficiaryReference?.sourceId !== input.beneficiaryReference.sourceId
        || (current.scheduledFor ?? null) !== (input.scheduledFor ?? null)) {
        throw paymentRequestError("A solicitação bancária existente diverge dos dados aprovados. Faça a conferência antes de continuar.");
      }
      if (expenseRef) {
        if (!expense?.exists) throw paymentRequestError("A despesa vinculada à solicitação não foi encontrada.");
        assertExpenseAllowsNewPayment(expense.data()!);
        if (expense.get("supplierPixInstallmentLock")) throw paymentRequestError("Despesa reservada para Pix parcelado.");
        if (current.sourceType === "generated_receipt") assertGeneratedReceiptPaymentTarget(input, expense.data());
        if (current.sourceType === "salary") {
          assertOperation(current.payrollFinanceOperation);
          assertOperation(expense.get('payrollFinanceOperation'));
          assertSalaryPaymentTarget(input, expense.data()!,
            salaryEmployee?.exists ? { id: salaryEmployee.id, authUid: salaryEmployee.get("auth_uid"),
              sourceUserId: salaryEmployee.get("source_user_id") } : null, WORKSPACE_ID);
          await assertPayrollSalarySourceCurrent(input, expense.data()!, { requireOrderLink: false });
        }
        const linkedRequestId = String(expense.get("paymentRequestId") || "").trim();
        if (linkedRequestId && linkedRequestId !== current.id) throw paymentRequestError("A despesa já possui outra solicitação bancária.");
        if (!linkedRequestId) {
          const installments = current.sourceType === "consultancy_provision" && Array.isArray(expense.get("installments"))
            ? (expense.get("installments") as Record<string, unknown>[]).map((item) => ({ ...item, paymentRequestId: current.id }))
            : null;
          transaction.set(expenseRef, { paymentRequestId: current.id,
            ...(installments ? { installments } : {}), updatedAt: new Date().toISOString() }, { merge: true });
        }
      }
      return current as PixBankPaymentRequest;
    });
  }
  if (input.sourceType === "expense_complement") {
    if (input.beneficiaryReference.sourceType !== "employee") {
      throw paymentRequestError("O complemento deve usar o colaborador favorecido da despesa.");
    }
    await assertExpenseComplementPaymentTarget({
      sourceId: input.sourceId,
      expenseId: input.expenseId ?? "",
      beneficiaryReference: input.beneficiaryReference,
      amount: input.amount,
      description: input.description,
      scheduledFor: input.scheduledFor,
    });
  }
  let consultancyEmployee: { id: string; name?: unknown; status?: unknown } | null = null;
  if (input.sourceType === "consultancy_provision") {
    if (input.beneficiaryReference.sourceType !== "employee") throw paymentRequestError("A consultoria exige favorecido identificado no RH.");
    const employee = await hrDbAdmin.collection("employees").doc(input.beneficiaryReference.sourceId).get();
    consultancyEmployee = employee.exists ? { id: employee.id, ...employee.data() } : null;
    const actual = input.expenseId ? await financialDbAdmin.collection("expenses").doc(input.expenseId).get() : null;
    assertConsultancyActualPaymentTarget(input, actual?.exists ? { id: actual.id, ...actual.data() } : null, consultancyEmployee, WORKSPACE_ID);
  }
  const beneficiary = await resolvePaymentBeneficiary(input.beneficiaryReference);
  if (!beneficiary.validated) throw paymentRequestError("O favorecido ainda não foi validado.");
  const now = new Date().toISOString();
  const ref = paymentRequestRef(randomUUID());
  const status: BankPaymentRequestStatus = "awaiting_financial_authorization";
  if (input.scheduledFor && (!isValidIsoDate(input.scheduledFor) || input.scheduledFor < todayInBelem())) {
    throw paymentRequestError("A data programada do pagamento é inválida ou está no passado.");
  }
  const request: PixBankPaymentRequest = {
    id: ref.id,
    workspaceId: WORKSPACE_ID,
    ...input,
    ...(salaryOperation ? { payrollFinanceOperation: salaryOperation } : {}),
    amount: Number(input.amount.toFixed(2)),
    description: input.description.trim().slice(0, 140),
    beneficiarySnapshot: createBeneficiarySnapshot(beneficiary, now),
    status,
    idempotencyKey: randomUUID(),
    createdAt: now,
    createdBy: actor.uid,
    updatedAt: now,
  };
  const eventRef = ref.collection("events").doc(randomUUID());
  await financialDbAdmin.runTransaction(async (transaction) => {
    if (input.expenseId) {
      const expenseRef = financialDbAdmin.collection("expenses").doc(input.expenseId);
      const expense = await transaction.get(expenseRef);
      if (!expense.exists) throw paymentRequestError("A despesa vinculada à solicitação não foi encontrada.");
      assertExpenseAllowsNewPayment(expense.data()!);
      if (expense.get("supplierPixInstallmentLock")) throw paymentRequestError("Despesa reservada para Pix parcelado.");
      if (input.sourceType === "generated_receipt") assertGeneratedReceiptPaymentTarget(input, expense.data());
      if (input.sourceType === "salary") {
        assertOperation(expense.get('payrollFinanceOperation'));
        assertSalaryPaymentTarget(input, expense.data()!,
          salaryEmployee?.exists ? { id: salaryEmployee.id, authUid: salaryEmployee.get("auth_uid"),
            sourceUserId: salaryEmployee.get("source_user_id") } : null, WORKSPACE_ID);
        await assertPayrollSalarySourceCurrent(input, expense.data()!, { requireOrderLink: false });
      }
      if (input.sourceType === "consultancy_provision") {
        const [payments, otherRequests] = await Promise.all([
          transaction.get(financialDbAdmin.collection("payments").where("expenseId", "==", input.expenseId).limit(2)),
          transaction.get(financialDbAdmin.collection("bankPaymentRequests").where("expenseId", "==", input.expenseId).limit(2)),
        ]);
        if (payments.docs.some((item) => item.get("reversed") !== true) || !otherRequests.empty) {
          throw paymentRequestError("A obrigação real já possui pagamento ou solicitação bancária.");
        }
        assertConsultancyActualPaymentTarget(input, { id: expense.id, ...expense.data() }, consultancyEmployee, WORKSPACE_ID);
      }
      const linkedRequestId = String(expense.get("paymentRequestId") || "").trim();
      if (linkedRequestId && linkedRequestId !== ref.id) {
        throw paymentRequestError("A despesa já possui outra solicitação bancária.");
      }
      const consultancyInstallments = input.sourceType === "consultancy_provision" && Array.isArray(expense.get("installments"))
        ? (expense.get("installments") as Record<string, unknown>[]).map((item) => ({ ...item, paymentRequestId: ref.id }))
        : null;
      transaction.set(expenseRef, { paymentRequestId: ref.id, ...(consultancyInstallments ? { installments: consultancyInstallments } : {}), updatedAt: now }, { merge: true });
    }
    transaction.create(ref, Object.fromEntries(Object.entries(request).filter(([key]) => key !== "id")));
    transaction.create(eventRef, {
      type: "PAYMENT_REQUEST_CREATED",
      at: now,
      actorId: actor.uid,
      actorEmail: actor.email ?? null,
      status,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      amount: request.amount,
    });
  });
  return request;
}

function todayInBelem() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function recoveryScheduledFor(value: string) {
  const today = todayInBelem();
  return isValidIsoDate(value) && value >= today ? value : today;
}

function isValidIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Only an explicit bank return can establish the accepted salary date. */
function observedPixPaymentDate(value: unknown) {
  if (typeof value !== "string") return null;
  const day = value.slice(0, 10);
  const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
  return isValidIsoDate(day) && (value === day || timestamp) ? day : null;
}

function inboxMessageRef(inboxMessageId: string) {
  return financialDbAdmin.collection("financialInboxMessages").doc(inboxMessageId);
}

/** Espaço de trabalho da cobrança, para o escopo da rota de preparação (null se não existir). */
export async function getInboxMessageWorkspaceId(inboxMessageId: string) {
  const snapshot = await inboxMessageRef(inboxMessageId).get();
  return snapshot.exists ? String(snapshot.get("workspaceId") || "") || null : null;
}

/**
 * Transação comum da preparação a partir da caixa (código de barras e Pix copia e cola):
 * relê cobrança, despesa e solicitação, cria a solicitação e marca a cobrança.
 * `assertCurrent` acrescenta conferências do trilho; `fail` define o tipo de erro exibível.
 */
async function commitInboxPaymentPreparation(params: {
  ref: FirebaseFirestore.DocumentReference;
  messageRef: FirebaseFirestore.DocumentReference;
  workspaceId: string;
  expenseId: string;
  request: BankPaymentRequest;
  actor: PaymentActor;
  now: string;
  scheduledFor: string;
  amountCents: number;
  messageEventDetails?: Record<string, unknown>;
  assertCurrent?: (message: FirebaseFirestore.DocumentSnapshot, expense: FirebaseFirestore.DocumentSnapshot, existing: FirebaseFirestore.DocumentSnapshot) => void;
  pepper?: Pick<PepperPreparationScope, "authorize" | "commit">;
  rejectOtherBarcode?: string | null;
  fail?: (message: string) => Error;
}) {
  const fail = params.fail ?? ((message: string) => new Error(message));
  const { ref, messageRef, actor, now, request } = params;
  return financialDbAdmin.runTransaction(async (transaction) => {
    await params.pepper?.authorize(transaction);
    const expenseRef = financialDbAdmin.collection("expenses").doc(params.expenseId);
    const [currentMessageSnapshot, currentExpenseSnapshot, currentRequestSnapshot] = await Promise.all([
      transaction.get(messageRef),
      transaction.get(expenseRef),
      transaction.get(ref),
    ]);
    if (!currentMessageSnapshot.exists || currentMessageSnapshot.get("workspaceId") !== params.workspaceId) {
      throw fail("Cobrança recebida não encontrada.");
    }
    if (currentMessageSnapshot.get("linkedExpenseId") !== params.expenseId
      || currentMessageSnapshot.get("existingSettlement.transactionId")
      || currentMessageSnapshot.get("existingBankPayment.transactionId")) {
      throw fail("A cobrança mudou durante a preparação. Atualize e confira os dados novamente.");
    }
    if (!currentExpenseSnapshot.exists || currentExpenseSnapshot.get("workspaceId") !== params.workspaceId) {
      throw fail("A despesa vinculada não pertence ao mesmo ambiente da cobrança.");
    }
    assertExpenseAllowsNewPayment(currentExpenseSnapshot.data()!);
    params.assertCurrent?.(currentMessageSnapshot, currentExpenseSnapshot, currentRequestSnapshot);
    if (currentRequestSnapshot.exists) {
      if (params.pepper) throw fail("Uma ordem já foi preparada. Confira o pagador e a solicitação existente.");
      const linkedRequestId = String(currentMessageSnapshot.get("paymentRequestId") || "").trim();
      if (linkedRequestId && linkedRequestId !== ref.id) {
        throw fail("A cobrança passou a apontar para outra solicitação bancária.");
      }
      return { id: currentRequestSnapshot.id, ...currentRequestSnapshot.data() } as BankPaymentRequest;
    }
    if (currentMessageSnapshot.get("status") !== "linked") {
      throw fail("A cobrança mudou durante a preparação. Atualize e confira os dados novamente.");
    }
    if (params.rejectOtherBarcode) {
      const matches = await transaction.get(ref.parent
        .where("barcodeSnapshot.codeHash", "==", params.rejectOtherBarcode).limit(2));
      if (!matches.empty) throw fail("O boleto já existe em outra solicitação. Confira a duplicidade.");
    }
    transaction.create(ref, Object.fromEntries(Object.entries(request).filter(([key]) => key !== "id")));
    transaction.set(messageRef, {
      status: "awaiting_authorization",
      bankState: "awaiting_authorization",
      paymentRequestId: ref.id,
      "resolution.status": "identified",
      "resolution.financialState": "payment_prepared",
      updatedAt: now,
    }, { merge: true });
    transaction.create(messageRef.collection("events").doc(), {
      type: "BANK_PAYMENT_PREPARED", at: now, actorId: actor.uid, actorEmail: actor.email ?? null,
      paymentRequestId: ref.id, scheduledFor: params.scheduledFor, amountCents: params.amountCents,
      ...params.messageEventDetails,
    });
    transaction.create(ref.collection("events").doc(), {
      type: "PAYMENT_REQUEST_CREATED", at: now, actorId: actor.uid, actorEmail: actor.email ?? null,
      status: request.status, sourceType: request.sourceType, sourceId: request.sourceId,
      amount: request.amount, paymentRail: request.paymentRail, scheduledFor: params.scheduledFor,
    });
    params.pepper?.commit(transaction, ref.id);
    return null;
  });
}

type PepperPreparationScope = {
  kind: "pepper-preparation";
  expenseId: string;
  expectedMessageUpdatedAt: string;
  case: PepperCase;
  rule: PepperRule;
  confirmedAllocations?: { accountPlanId: string; amountCents: number }[];
  authorize: (transaction: FirebaseFirestore.Transaction) => Promise<void>;
  commit: (transaction: FirebaseFirestore.Transaction, orderId: string) => void;
};

export async function createInboxBarcodePaymentRequest(input: {
  inboxMessageId: string;
  workspaceId: string;
  scheduledFor: string;
  barcode?: string;
  beneficiaryDocument?: string;
}, actor: PaymentActor, scope: FinancialResourceActor | "service-approved-inbox" | PepperPreparationScope) {
  const pepper = typeof scope === "object" && scope && "kind" in scope ? scope : null;
  if (!isFinancialResourceId(input.inboxMessageId) || !input.workspaceId) {
    throw paymentRequestError("Cobrança recebida não encontrada.");
  }
  if (pepper) {
    if (actor.uid !== PEPPER_ACTOR.uid || input.workspaceId !== WORKSPACE_ID
      || input.barcode !== pepper.case.barcode || input.scheduledFor !== pepper.case.dueDate
      || input.beneficiaryDocument !== pepper.rule.supplierCnpj) {
      throw paymentRequestError("Preparação fora do escopo aprovado para Pepper.");
    }
  } else if (scope === "service-approved-inbox"
    ? actor.uid !== FINANCIAL_SERVICE_APPROVER_ID || input.workspaceId !== WORKSPACE_ID
    : !scope || "kind" in scope || scope.workspace_id !== input.workspaceId || scope.userDoc.id !== actor.uid) {
    throw paymentRequestError("Cobrança recebida não encontrada.");
  }
  function checkExpense(expense: FirebaseFirestore.DocumentData) {
    if (pepper && !pepperExpenseMatches(expense, pepper.rule, pepper.case, "pending")) {
      throw paymentRequestError("A despesa diverge da regra de preparação.");
    }
    if (pepper?.confirmedAllocations) {
      const allocations = expense.accountAllocations;
      if (expense.hasAccountAllocations !== true || !Array.isArray(allocations)
        || allocations.length !== pepper.confirmedAllocations.length || !pepper.confirmedAllocations.every(expected =>
          allocations.some(row => row?.accountPlanId === expected.accountPlanId
            && typeof row.amount === "number" && Math.abs(row.amount * 100 - expected.amountCents) < 0.000001))) {
        throw paymentRequestError("Os componentes da despesa divergem da confirmação registrada.");
      }
    }
    if (scope !== "service-approved-inbox" && !("kind" in scope)) assertFinancialExpenseScope(scope, expense);
  }
  const preparation = inboxBarcodePaymentPreparationSchema.parse({
    scheduledFor: input.scheduledFor,
    barcode: input.barcode,
    beneficiaryDocument: input.beneficiaryDocument,
  });
  const messageRef = inboxMessageRef(input.inboxMessageId);
  const messageSnapshot = await messageRef.get();
  if (!messageSnapshot.exists) throw paymentRequestError("Cobrança recebida não encontrada.");
  const message = messageSnapshot.data() as Record<string, any>;
  if (message.workspaceId !== input.workspaceId) throw paymentRequestError("Cobrança recebida não encontrada.");
  if (message.existingSettlement?.transactionId) {
    throw paymentRequestError("A cobrança já corresponde a um pagamento confirmado no extrato.");
  }
  if (message.existingBankPayment?.transactionId) {
    throw paymentRequestError("A parcela já possui um pagamento no Banco Inter. Confira o agendamento existente.");
  }
  if (!isFinancialResourceId(message.linkedExpenseId)) throw paymentRequestError("Vincule a cobrança a uma despesa antes de preparar o pagamento.");
  if (pepper && (message.linkedExpenseId !== pepper.expenseId || message.updatedAt !== pepper.expectedMessageUpdatedAt
    || message.classification?.barcode !== pepper.case.barcode || message.classification?.amountCents !== pepper.case.amountCents)) {
    throw paymentRequestError("A cobrança mudou desde a conferência de Pepper.");
  }
  const linkedExpenseSnapshot = await financialDbAdmin.collection("expenses").doc(String(message.linkedExpenseId)).get();
  if (!linkedExpenseSnapshot.exists || linkedExpenseSnapshot.get("workspaceId") !== input.workspaceId) {
    throw paymentRequestError("A despesa vinculada não pertence ao mesmo ambiente da cobrança.");
  }
  checkExpense(linkedExpenseSnapshot.data()!);
  assertExpenseAllowsNewPayment(linkedExpenseSnapshot.data()!);
  const code = normalizePaymentBarcode(String(preparation.barcode || message.classification?.barcode || ""));
  if (!code) throw paymentRequestError("A cobrança não possui uma linha digitável válida com 44, 46, 47 ou 48 dígitos.");
  const dueDate = String(message.classification?.dueDate || "");
  if (!isValidIsoDate(dueDate)) throw paymentRequestError("Confirme o vencimento antes de preparar o pagamento.");
  const scheduledFor = preparation.scheduledFor;
  const today = todayInBelem();
  if (!isValidIsoDate(scheduledFor) || scheduledFor < today) {
    throw paymentRequestError("A data do pagamento não pode estar no passado.");
  }
  if (!inboxBarcodeDateAllowed({
    dueDate, scheduledFor, today, code,
    fiscalIdentity: message.classification?.fiscalIdentity,
  })) {
    throw paymentRequestError("Escolha uma data até o vencimento da cobrança.");
  }
  const amountCents = Number(message.classification?.amountCents);
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw paymentRequestError("Confirme o valor antes de preparar o pagamento.");
  if (code.startsWith("8") && [44, 48].includes(code.length)) {
    const collection = validatedCollectionBarcode(code);
    if (!collection || (collection.amountCents != null && collection.amountCents !== amountCents)) {
      throw paymentRequestError("A linha de arrecadação é inválida ou diverge do valor confirmado da cobrança.");
    }
  }
  const governmentCollection = governmentCollectionBarcode(code);
  if (governmentCollection?.amountCents != null && governmentCollection.amountCents !== amountCents) {
    throw paymentRequestError("O valor da guia de arrecadação diverge do valor confirmado da cobrança.");
  }
  const beneficiaryDocument = preparation.beneficiaryDocument ?? null;
  if (!beneficiaryDocument && !governmentCollection) {
    throw paymentRequestError("Informe o CNPJ do favorecido. Só guias de arrecadação de órgão público dispensam esse dado.");
  }
  // O outro preparador pode ter concluído entre a leitura da mensagem e a busca da ordem.
  // Só aceitamos a transição exata produzida por commitInboxPaymentPreparation.
  const installmentNumber = Number(message.linkedExpenseInstallmentNumber) > 0
    ? Number(message.linkedExpenseInstallmentNumber) : null;
  function assertSamePreparation(current: FirebaseFirestore.DocumentSnapshot, order: FirebaseFirestore.DocumentSnapshot) {
    const linked = current.get("paymentRequestId");
    if (linked && (!order.exists || linked !== order.id)) throw paymentRequestError("Vínculo da cobrança alterado.");
    if (current.updateTime?.isEqual(messageSnapshot.updateTime!)) return;
    if (!order.exists || message.status !== "linked" || message.paymentRequestId ||
        order.get("status") !== "awaiting_financial_authorization" ||
        typeof order.get("createdAt") !== "string" ||
        !isDeepStrictEqual(current.data(), {
          ...message,
          status: "awaiting_authorization",
          bankState: "awaiting_authorization",
          paymentRequestId: order.id,
          "resolution.status": "identified",
          "resolution.financialState": "payment_prepared",
          updatedAt: order.get("createdAt"),
        })) throw paymentRequestError("Vínculo da cobrança alterado.");
  }
  const existing = await findPaymentRequestBySource("financial_inbox", input.inboxMessageId, input.workspaceId);
  if (existing) {
    if (pepper) throw paymentRequestError("Uma ordem já foi preparada. Confira o pagador e a solicitação existente.");
    const verified = await financialDbAdmin.runTransaction(async transaction => {
      const [currentMessage, currentExpense, currentRequest] = await transaction.getAll(
        messageRef, linkedExpenseSnapshot.ref, paymentRequestRef(existing.id),
      );
      if (!currentMessage.exists || !currentExpense.exists || !currentRequest.exists ||
          currentMessage.get("workspaceId") !== input.workspaceId ||
          currentMessage.get("linkedExpenseId") !== linkedExpenseSnapshot.id ||
          currentExpense.get("workspaceId") !== input.workspaceId ||
          currentMessage.get("existingSettlement.transactionId") || currentMessage.get("existingBankPayment.transactionId")) {
        throw paymentRequestError("Vínculo da cobrança alterado.");
      }
      assertSamePreparation(currentMessage, currentRequest);
      checkExpense(currentExpense.data()!);
      assertExpenseAllowsNewPayment(currentExpense.data()!);
      return { ...currentRequest.data(), id: currentRequest.id } as BankPaymentRequest;
    });
    return assertMatchingInboxBarcodeRequest(verified, {
      workspaceId: input.workspaceId,
      inboxMessageId: input.inboxMessageId,
      expenseId: String(message.linkedExpenseId),
      installmentNumber,
      code,
      dueDate,
      scheduledFor,
      beneficiaryDocument,
      amountCents,
    });
  }
  if (message.status !== "linked") {
    throw paymentRequestError("Somente a cobrança principal vinculada pode preparar um pagamento.");
  }

  const now = new Date().toISOString();
  const ref = paymentRequestRef(`inbox_${input.inboxMessageId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 170)}`);
  const request: BankPaymentRequest = {
    id: ref.id,
    workspaceId: input.workspaceId,
    sourceType: "financial_inbox",
    sourceId: input.inboxMessageId,
    expenseId: String(message.linkedExpenseId),
    installmentNumber,
    paymentRail: "barcode",
    ...(pepper ? { legalEntitySnapshot: pepper.rule.payer } : {}),
    barcodeSnapshot: {
      type: "barcode" as const,
      code,
      codeHash: paymentBarcodeHash(code),
      maskedCode: maskPaymentBarcode(code)!,
      dueDate,
      scheduledFor,
      beneficiaryDocument,
    },
    amount: amountCents / 100,
    description: String(message.subject || "Pagamento de cobrança").trim().slice(0, 140),
    status: "awaiting_financial_authorization",
    idempotencyKey: randomUUID(),
    statementReconciliationStatus: "not_expected",
    createdAt: now,
    createdBy: actor.uid,
    updatedAt: now,
  };
  const existingAtCommit = await commitInboxPaymentPreparation({
    ref,
    messageRef,
    workspaceId: input.workspaceId,
    expenseId: String(message.linkedExpenseId),
    request,
    actor,
    now,
    scheduledFor,
    amountCents,
    ...(pepper ? { pepper, rejectOtherBarcode: paymentBarcodeHash(code), messageEventDetails: { pepperRuleId: pepper.rule.id } } : {}),
    assertCurrent: (current, expense, existing) => {
      checkExpense(expense.data()!);
      assertSamePreparation(current, existing);
    },
  });
  if (existingAtCommit) {
    return assertMatchingInboxBarcodeRequest(existingAtCommit, {
      workspaceId: input.workspaceId,
      inboxMessageId: input.inboxMessageId,
      expenseId: String(message.linkedExpenseId),
      installmentNumber,
      code,
      dueDate,
      scheduledFor,
      beneficiaryDocument,
      amountCents,
    });
  }
  return request;
}

export async function createInboxPixCopyPastePaymentRequest(input: {
  inboxMessageId: string;
  workspaceId: string;
  scheduledFor: string;
  pixCopyPaste: string;
}, actor: PaymentActor) {
  const preparation = inboxPixCopyPastePreparationSchema.parse({
    scheduledFor: input.scheduledFor,
    pixCopyPaste: input.pixCopyPaste,
  });
  const messageRef = inboxMessageRef(input.inboxMessageId);
  const messageSnapshot = await messageRef.get();
  if (!messageSnapshot.exists) throw new InboxPixPaymentPreparationError("Cobrança recebida não encontrada.");
  const plan = planInboxPixCopyPastePreparation({
    message: { id: messageSnapshot.id, ...messageSnapshot.data() },
    workspaceId: input.workspaceId,
    scheduledFor: preparation.scheduledFor,
    pixCopyPaste: preparation.pixCopyPaste,
    today: todayInBelem(),
  });
  const linkedExpense = await financialDbAdmin.collection("expenses").doc(plan.expenseId).get();
  if (!linkedExpense.exists) throw new InboxPixPaymentPreparationError("Despesa vinculada não encontrada.");
  assertExpenseAllowsNewPayment(linkedExpense.data()!);
  const ref = paymentRequestRef(`inbox_${input.inboxMessageId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 170)}`);
  const matchesExisting = (existing: BankPaymentRequest) => {
    if (existing.workspaceId !== input.workspaceId
      || existing.sourceType !== "financial_inbox"
      || existing.sourceId !== input.inboxMessageId
      || (existing.installmentNumber ?? null) !== (plan.installmentNumber ?? null)
      || existing.expenseId !== plan.expenseId
      || existing.paymentRail !== "pix_copy_paste"
      || existing.pixCopyPasteSnapshot.payloadHash !== plan.snapshot.payloadHash
      || existing.pixCopyPasteSnapshot.scheduledFor !== plan.snapshot.scheduledFor
      || Math.round(existing.amount * 100) !== plan.amountCents) {
      throw new InboxPixPaymentPreparationError("A solicitação bancária existente diverge dos dados confirmados. Faça a conferência antes de continuar.");
    }
    return existing;
  };
  const existing = await findPaymentRequestBySource("financial_inbox", input.inboxMessageId, input.workspaceId);
  if (existing) return matchesExisting(existing);
  if (messageSnapshot.get("status") !== "linked") {
    throw new InboxPixPaymentPreparationError("Somente a cobrança principal vinculada pode preparar um pagamento.");
  }
  const samePayload = await financialDbAdmin.collection("bankPaymentRequests")
    .where("workspaceId", "==", input.workspaceId)
    .where("pixCopyPasteSnapshot.payloadHash", "==", plan.snapshot.payloadHash)
    .limit(2)
    .get();
  if (samePayload.docs.some((document) => document.id !== ref.id)) {
    throw new InboxPixPaymentPreparationError("Este Pix copia e cola já pertence a outra solicitação bancária.");
  }
  const now = new Date().toISOString();
  const request: BankPaymentRequest = {
    id: ref.id,
    workspaceId: input.workspaceId,
    sourceType: "financial_inbox",
    sourceId: input.inboxMessageId,
    expenseId: plan.expenseId,
    installmentNumber: plan.installmentNumber,
    paymentRail: "pix_copy_paste",
    pixCopyPasteSnapshot: plan.snapshot,
    amount: plan.amountCents / 100,
    description: String(messageSnapshot.get("subject") || "Pagamento de guia").trim().slice(0, 140),
    scheduledFor: plan.snapshot.scheduledFor,
    status: "awaiting_financial_authorization",
    idempotencyKey: randomUUID(),
    statementReconciliationStatus: "not_expected",
    createdAt: now,
    createdBy: actor.uid,
    updatedAt: now,
  };
  const existingAtCommit = await commitInboxPaymentPreparation({
    ref,
    messageRef,
    workspaceId: input.workspaceId,
    expenseId: plan.expenseId,
    request,
    actor,
    now,
    scheduledFor: plan.snapshot.scheduledFor,
    amountCents: plan.amountCents,
    messageEventDetails: { paymentRail: "pix_copy_paste", pixPayloadHash: plan.snapshot.payloadHash },
    fail: (message) => new InboxPixPaymentPreparationError(message),
    assertCurrent: (currentMessage, currentExpense) => {
      if (Number(currentMessage.get("classification.amountCents")) !== plan.amountCents
        || currentMessage.get("classification.dueDate") !== plan.snapshot.dueDate) {
        throw new InboxPixPaymentPreparationError("A cobrança mudou durante a preparação. Atualize e confira os dados novamente.");
      }
      const linkedExpenseRequestId = String(currentExpense.get("paymentRequestId") || "").trim();
      if (linkedExpenseRequestId && linkedExpenseRequestId !== ref.id) {
        throw new InboxPixPaymentPreparationError("A despesa já possui outra solicitação bancária.");
      }
    },
  });
  return existingAtCommit ? matchesExisting(existingAtCommit) : request;
}

function assertMatchingInboxBarcodeRequest(existing: BankPaymentRequest, expected: {
  workspaceId: string;
  inboxMessageId: string;
  expenseId: string;
  installmentNumber: number | null;
  code: string;
  dueDate: string;
  scheduledFor: string;
  beneficiaryDocument: string | null;
  amountCents: number;
}) {
  if (existing.workspaceId !== expected.workspaceId
    || existing.sourceType !== "financial_inbox"
    || existing.sourceId !== expected.inboxMessageId
    || (existing.installmentNumber ?? null) !== expected.installmentNumber
    || existing.expenseId !== expected.expenseId
    || existing.paymentRail !== "barcode"
    || existing.barcodeSnapshot.code !== expected.code
    || existing.barcodeSnapshot.dueDate !== expected.dueDate
    || existing.barcodeSnapshot.scheduledFor !== expected.scheduledFor
    || (existing.barcodeSnapshot.beneficiaryDocument ?? null) !== expected.beneficiaryDocument
    || Math.round(existing.amount * 100) !== expected.amountCents) {
    throw paymentRequestError("A solicitação bancária existente diverge dos dados confirmados. Faça a conferência antes de continuar.");
  }
  return existing;
}

export async function createCorrectedInboxBarcodePaymentRequest(id: string, actor: PaymentActor) {
  const initial = await getPaymentRequest(id);
  if (!canCreateCorrectedPaymentRequest(initial) || initial.sourceType !== "financial_inbox" || initial.paymentRail !== "barcode") {
    throw new PaymentRequestRecoveryError("Esta solicitação não aceita uma nova versão. Consulte o motivo e a situação bancária atual.");
  }
  if (!initial.workspaceId) throw new PaymentRequestRecoveryError("A solicitação não possui ambiente financeiro confirmado.");
  if (!initial.expenseId) throw new PaymentRequestRecoveryError("A solicitação não possui despesa vinculada.");
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(initial.sourceId);
  const expenseRef = financialDbAdmin.collection("expenses").doc(initial.expenseId);
  const [messageSnapshot, expenseSnapshot] = await Promise.all([messageRef.get(), expenseRef.get()]);
  if (!messageSnapshot.exists || !expenseSnapshot.exists) throw new PaymentRequestRecoveryError("A cobrança ou a despesa vinculada não foi encontrada.");
  if (messageSnapshot.get("workspaceId") !== initial.workspaceId || expenseSnapshot.get("workspaceId") !== initial.workspaceId) {
    throw new PaymentRequestRecoveryError("A cobrança, a despesa e a solicitação não pertencem ao mesmo ambiente financeiro.");
  }
  const revisedAt = new Date(String(messageSnapshot.get("updatedAt") || ""));
  const failedAt = new Date(String(initial.lastError?.occurredAt || initial.updatedAt));
  if (Number.isNaN(revisedAt.getTime()) || Number.isNaN(failedAt.getTime()) || revisedAt <= failedAt) {
    throw new PaymentRequestRecoveryError("Corrija os dados ou reprocesse o documento antes de criar uma nova tentativa.");
  }

  const code = normalizePaymentBarcode(String(messageSnapshot.get("classification.barcode") || initial.barcodeSnapshot.code));
  const dueDate = String(messageSnapshot.get("classification.dueDate") || initial.barcodeSnapshot.dueDate);
  const amountCents = Number(
    messageSnapshot.get("classification.amountCents") ?? Math.round(Number(initial.amount) * 100),
  );
  const beneficiaryDocument = String(
    messageSnapshot.get("classification.billingIdentity.supplierTaxId")
      || initial.barcodeSnapshot.beneficiaryDocument
      || "",
  ).replace(/\D/g, "");
  const scheduledFor = recoveryScheduledFor(initial.barcodeSnapshot.scheduledFor);
  if (!code) throw new PaymentRequestRecoveryError("A cobrança revisada não possui linha digitável válida.");
  if (!isValidIsoDate(dueDate) || !isValidIsoDate(scheduledFor)) {
    throw new PaymentRequestRecoveryError("Revise o vencimento e a data programada antes de criar a nova tentativa.");
  }
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new PaymentRequestRecoveryError("Revise o valor da cobrança antes de criar a nova tentativa.");

  let bankCandidates: Awaited<ReturnType<typeof findInterBarcodePaymentsByCode>> = [];
  if (!hasFreshClearBankPreflight(initial)) {
    try {
      bankCandidates = await findInterBarcodePaymentsByCode(code);
    } catch (cause) {
      const safe = safeInterPaymentError(cause);
      throw new PaymentRequestRecoveryError(
        safe.code === "INTER_REQUEST_FAILED"
          ? "Não foi possível consultar o Banco Inter para validar a nova tentativa. Verifique a configuração da integração e tente novamente."
          : `Não foi possível consultar o Banco Inter para validar a nova tentativa. ${safe.safeMessage}`,
      );
    }
  }
  const activeBankPayment = bankCandidates.find((candidate) =>
    !["rejected", "approval_expired"].includes(mapInterBarcodeStatus(candidate.statusPagamento, scheduledFor)));
  if (activeBankPayment) {
    throw new PaymentRequestRecoveryError("O Banco Inter já possui um pagamento para esta linha digitável. Atualize a situação antes de tentar novamente.");
  }

  const barcodeHash = paymentBarcodeHash(code);
  const duplicates = await financialDbAdmin.collection("bankPaymentRequests")
    .where("workspaceId", "==", initial.workspaceId)
    .where("barcodeSnapshot.codeHash", "==", barcodeHash)
    .limit(26)
    .get();
  const conflicting = duplicates.docs.find((document) => document.id !== initial.id
    && !["failed", "rejected", "approval_expired", "cancelled"].includes(String(document.get("status") || "")));
  if (conflicting) throw new PaymentRequestRecoveryError("Já existe outra solicitação ativa para este boleto.");

  const now = new Date().toISOString();
  const replacementRef = paymentRequestRef(`${initial.id}_v${paymentSubmissionAttemptCount(initial) + 1}`);
  const replacement: BankPaymentRequest = {
    id: replacementRef.id,
    workspaceId: initial.workspaceId,
    sourceType: "financial_inbox",
    sourceId: initial.sourceId,
    expenseId: initial.expenseId,
    installmentNumber: initial.installmentNumber ?? null,
    paymentRail: "barcode",
    barcodeSnapshot: {
      type: "barcode" as const,
      code,
      codeHash: barcodeHash,
      maskedCode: maskPaymentBarcode(code)!,
      dueDate,
      scheduledFor,
      ...(beneficiaryDocument ? { beneficiaryDocument } : {}),
    },
    amount: amountCents / 100,
    description: initial.description,
    status: "awaiting_financial_authorization",
    idempotencyKey: randomUUID(),
    submissionAttemptCount: 0,
    lastError: null,
    statementReconciliationStatus: "not_expected",
    supersedesPaymentRequestId: initial.id,
    supersededByPaymentRequestId: null,
    createdAt: now,
    createdBy: actor.uid,
    updatedAt: now,
  };

  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [currentSnapshot, currentMessage, currentExpense, existingReplacement] = await Promise.all([
      transaction.get(paymentRequestRef(initial.id)),
      transaction.get(messageRef),
      transaction.get(expenseRef),
      transaction.get(replacementRef),
    ]);
    if (!currentSnapshot.exists) throw new PaymentRequestRecoveryError("A solicitação original não foi encontrada.");
    const current = { id: currentSnapshot.id, ...currentSnapshot.data() } as BankPaymentRequest;
    if (current.supersededByPaymentRequestId) {
      if (existingReplacement.exists && current.supersededByPaymentRequestId === existingReplacement.id) {
        return { id: existingReplacement.id, ...existingReplacement.data() } as BankPaymentRequest;
      }
      throw new PaymentRequestRecoveryError("A solicitação original já foi substituída por outra versão.");
    }
    if (!canCreateCorrectedPaymentRequest(current)) throw new PaymentRequestRecoveryError("A solicitação mudou durante a revisão.");
    if (!currentMessage.exists || !currentExpense.exists
      || currentMessage.get("paymentRequestId") !== current.id
      || currentExpense.get("paymentRequestId") !== current.id) {
      throw new PaymentRequestRecoveryError("O vínculo entre cobrança, despesa e solicitação mudou durante a revisão.");
    }
    assertExpenseAllowsNewPayment(currentExpense.data()!);
    if (existingReplacement.exists) return { id: existingReplacement.id, ...existingReplacement.data() } as BankPaymentRequest;
    transaction.create(replacementRef, Object.fromEntries(Object.entries(replacement).filter(([key, value]) => key !== "id" && value !== undefined)));
    transaction.set(paymentRequestRef(initial.id), { supersededByPaymentRequestId: replacement.id, updatedAt: now }, { merge: true });
    transaction.set(messageRef, {
      paymentRequestId: replacement.id,
      status: "awaiting_authorization",
      bankState: "awaiting_authorization",
      "resolution.status": "identified",
      "resolution.financialState": "payment_prepared",
      updatedAt: now,
    }, { merge: true });
    transaction.set(expenseRef, { paymentRequestId: replacement.id, updatedAt: now }, { merge: true });
    transaction.create(paymentRequestRef(initial.id).collection("events").doc(), {
      type: "PAYMENT_REQUEST_SUPERSEDED", at: now, actorId: actor.uid,
      actorEmail: actor.email ?? null, replacementPaymentRequestId: replacement.id,
    });
    transaction.create(replacementRef.collection("events").doc(), {
      type: "PAYMENT_REQUEST_RECREATED_AFTER_REVIEW", at: now, actorId: actor.uid,
      actorEmail: actor.email ?? null, supersedesPaymentRequestId: initial.id,
    });
    transaction.create(messageRef.collection("events").doc(), {
      type: "BANK_PAYMENT_REQUEST_RECREATED", at: now, actorId: actor.uid,
      actorEmail: actor.email ?? null, paymentRequestId: replacement.id,
      supersedesPaymentRequestId: initial.id,
    });
    enqueueExpenseBoletoInboxProjection(transaction, current, now);
    return replacement;
  });
  await projectExpenseBoletoInboxAfterCommit(initial);
  return result;
}

function inactiveInterBarcodeStatus(status: unknown) {
  const normalized = String(status ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]/gi, "")
    .toUpperCase();
  return ["CANCELADO", "REJEITADO", "RECUSADO"].includes(normalized);
}

function rejectedCancelledExpenseBoleto(request: BankPaymentRequest) {
  return request.status === "rejected" && String(request.bankStatus ?? "").trim().toUpperCase() === "CANCELADO";
}

function assertExpenseBoletoReplacement(previous: BankPaymentRequest, replacement: BankPaymentRequest, scheduledFor: string) {
  if (previous.sourceType !== "expense_boleto" || previous.paymentRail !== "barcode" || replacement.paymentRail !== "barcode"
    || replacement.sourceType !== "expense_boleto" || replacement.workspaceId !== previous.workspaceId
    || replacement.supersedesPaymentRequestId !== previous.id
    || replacement.sourceId !== previous.sourceId || replacement.expenseId !== previous.expenseId
    || replacement.amount !== previous.amount
    || (replacement.installmentNumber ?? null) !== (previous.installmentNumber ?? null)
    || replacement.barcodeSnapshot.code !== previous.barcodeSnapshot.code
    || replacement.barcodeSnapshot.dueDate !== previous.barcodeSnapshot.dueDate
    || replacement.barcodeSnapshot.beneficiaryDocument !== previous.barcodeSnapshot.beneficiaryDocument
    || replacement.barcodeSnapshot.scheduledFor !== scheduledFor) {
    throw new PaymentRequestCancellationError("A versão substituta não corresponde à solicitação cancelada.");
  }
  return replacement;
}

function assertExpenseBoletoCancellationTarget(request: BankPaymentRequest, replacementScheduledFor: string) {
  if (request.bankInstructionOrigin === "inter_dda") {
    throw new PaymentRequestCancellationError("Agendamento importado do Inter não pode ser cancelado por este fluxo.");
  }
  if (request.sourceType !== "expense_boleto" || request.paymentRail !== "barcode") {
    throw new PaymentRequestCancellationError("Somente boleto anexado à despesa aceita esta correção de data.");
  }
  if (!["awaiting_bank_approval", "scheduled"].includes(request.status)
    && !(request.bankCancellation?.status === "pending" && inactiveInterBarcodeStatus(request.bankStatus))
    && !(rejectedCancelledExpenseBoleto(request)
      && (!request.bankCancellation || request.bankCancellation.alreadyCancelledAtStart === true))) {
    throw new PaymentRequestCancellationError("A solicitação não está pendente de aprovação nem agendada no banco.");
  }
  if (!request.interRequestId) {
    throw new PaymentRequestCancellationError("A solicitação não possui código bancário para cancelamento.");
  }
  const today = todayInBelem();
  if (!isValidIsoDate(replacementScheduledFor)
    || replacementScheduledFor < today
    || replacementScheduledFor > request.barcodeSnapshot.dueDate) {
    throw new PaymentRequestCancellationError("A nova data deve estar entre hoje e o vencimento do boleto.");
  }
  if (request.supersededByPaymentRequestId) {
    throw new PaymentRequestCancellationError("A solicitação já foi substituída por outra versão.");
  }
}

async function observeExpenseBoletoReplacementBank(request: BankPaymentRequest, scheduledFor: string) {
  if (request.paymentRail !== "barcode" || !request.interRequestId) {
    throw new PaymentRequestCancellationError("A solicitação não possui boleto e código bancário para conferência.");
  }
  let observation: ReplacementBankObservation;
  try {
    const payment = await getInterBarcodePayment(request.interRequestId);
    observation = payment ? { state: "observed", payment } : { state: "not_found" };
  } catch {
    observation = { state: "unavailable" };
  }
  return evaluateReplacementBankPreflight({
    requestId: request.id, interRequestId: request.interRequestId, amount: request.amount,
    barcode: request.barcodeSnapshot.code, beneficiaryDocument: request.barcodeSnapshot.beneficiaryDocument,
    dueDate: request.barcodeSnapshot.dueDate, scheduledFor,
  }, observation, new Date().toISOString());
}

/** Live read only. The replacement still revalidates this evidence before its journal. */
export async function preflightExpenseBoletoReplacement(request: BankPaymentRequest, scheduledFor: string, workspaceId: string) {
  if (request.workspaceId !== workspaceId || request.workspaceId !== WORKSPACE_ID) {
    throw new PaymentRequestCancellationError("A solicitação não pertence ao ambiente financeiro ativo.");
  }
  assertExpenseBoletoCancellationTarget(request, scheduledFor);
  return observeExpenseBoletoReplacementBank(request, scheduledFor);
}

export async function cancelAndReplaceExpenseBoletoPaymentRequest(
  id: string,
  replacementScheduledFor: string,
  actor: PaymentActor,
) {
  const initial = await getPaymentRequest(id);
  if (initial.workspaceId !== WORKSPACE_ID) throw new PaymentRequestCancellationError("A solicitação não pertence ao ambiente financeiro ativo.");
  if (initial.status === "cancelled" && initial.supersededByPaymentRequestId) {
    if (initial.bankCancellation?.status !== "confirmed"
      || initial.bankCancellation.replacementScheduledFor !== replacementScheduledFor) {
      throw new PaymentRequestCancellationError("A solicitação já foi cancelada com outra substituição.");
    }
    const existing = await getPaymentRequest(initial.supersededByPaymentRequestId).catch(() => null);
    if (!existing) {
      throw new PaymentRequestCancellationError("A versão substituta não corresponde à solicitação cancelada.");
    }
    return assertExpenseBoletoReplacement(initial, existing, replacementScheduledFor);
  }
  assertExpenseBoletoCancellationTarget(initial, replacementScheduledFor);

  // A cancelled bank order cannot be reactivated. Confirm that exact order before
  // journaling a new version, without issuing another cancellation or payment.
  const replaceAlreadyCancelled = initial.bankCancellation?.alreadyCancelledAtStart === true
    || (rejectedCancelledExpenseBoleto(initial) && !initial.bankCancellation);
  if (replaceAlreadyCancelled) {
    const preflight = await observeExpenseBoletoReplacementBank(initial, replacementScheduledFor);
    if (!preflight.eligible) {
      throw new PaymentRequestCancellationError("O Inter não confirmou a ordem cancelada com a mesma identidade e valor. Nenhuma nova solicitação foi criada.");
    }
  }

  const requestRef = paymentRequestRef(initial.id);
  const expenseRef = financialDbAdmin.collection("expenses").doc(initial.sourceId);
  const expectedDebitRef = financialDbAdmin.collection("expectedBankDebits").doc(`request_${initial.id}`);
  const startedAt = new Date().toISOString();
  const cancellationEventId = randomUUID();
  const bankTransactionCode = initial.interRequestId!;

  const claimedCancellation = await financialDbAdmin.runTransaction(async (transaction) => {
    const [snapshot, expense, expectedDebit] = await Promise.all([
      transaction.get(requestRef),
      transaction.get(expenseRef),
      transaction.get(expectedDebitRef),
    ]);
    if (!snapshot.exists || !expense.exists) {
      throw new PaymentRequestCancellationError("A solicitação ou a despesa vinculada não foi encontrada.");
    }
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    const installments = expense.get("installments");
    const attachment = await transaction.get(financialDbAdmin.collection("expenseBoletoAttachments").doc(
      expenseBoletoAttachmentId(current.sourceId,
        Array.isArray(installments) && installments.length > 1 ? current.installmentNumber ?? undefined : undefined),
    ));
    assertExpenseBoletoCancellationTarget(current, replacementScheduledFor);
    if (replaceAlreadyCancelled && (!rejectedCancelledExpenseBoleto(current)
      || current.sourceId !== initial.sourceId || current.expenseId !== initial.expenseId
      || current.amount !== initial.amount
      || current.barcodeSnapshot!.code !== initial.barcodeSnapshot!.code
      || current.barcodeSnapshot!.dueDate !== initial.barcodeSnapshot!.dueDate
      || current.barcodeSnapshot!.scheduledFor !== initial.barcodeSnapshot!.scheduledFor
      || current.barcodeSnapshot!.beneficiaryDocument !== initial.barcodeSnapshot!.beneficiaryDocument)) {
      throw new PaymentRequestCancellationError("A ordem cancelada mudou após a consulta ao Inter. Nenhuma substituição foi feita.");
    }
    if (current.workspaceId !== initial.workspaceId || expense.get("workspaceId") !== initial.workspaceId) {
      throw new PaymentRequestCancellationError("A solicitação e a despesa não pertencem ao mesmo ambiente financeiro.");
    }
    if (current.interRequestId !== bankTransactionCode || current.installmentNumber !== initial.installmentNumber) {
      throw new PaymentRequestCancellationError("O código bancário mudou durante a conferência.");
    }
    const targetInstallment = Array.isArray(installments) && installments.length > 1
      ? installments.find((item: Record<string, unknown>, index: number) => Number(item.number ?? index + 1) === current.installmentNumber)
      : null;
    if ((targetInstallment ? targetInstallment.paymentRequestId : expense.get("paymentRequestId")) !== current.id) {
      throw new PaymentRequestCancellationError("O vínculo entre despesa e solicitação mudou durante a conferência.");
    }
    if (!["pending", "provisioned"].includes(String(expense.get("status")))
      || expense.get("paymentState") === "paid" || expense.get("paidAt") || expense.get("linkedBankTransactionId")
      || (targetInstallment && (!["pending", "provisioned"].includes(String(targetInstallment.status))
        || targetInstallment.paidAt || targetInstallment.linkedBankTransactionId))
      || Math.round(Number(targetInstallment ? targetInstallment.value : expense.get("totalValue")) * 100) !== Math.round(current.amount * 100)
      || current.statementReconciliationStatus === "matched" || current.statementTransactionId
      || (expectedDebit.exists && (expectedDebit.get("workspaceId") !== current.workspaceId
        || expectedDebit.get("paymentRequestId") !== current.id
        || expectedDebit.get("expenseId") !== current.expenseId
        || expectedDebit.get("bankTransactionCode") !== bankTransactionCode
        || ["matched", "divergent"].includes(String(expectedDebit.get("status")))
        || expectedDebit.get("matchedAt") || expectedDebit.get("statementTransactionId")))) {
      throw new PaymentRequestCancellationError("A despesa ou o débito bancário exige reconciliação antes do cancelamento.");
    }
    if (!attachment.exists || attachment.get("workspaceId") !== current.workspaceId
      || attachment.get("barcode") !== current.barcodeSnapshot!.code
      || attachment.get("dueDate") !== current.barcodeSnapshot!.dueDate
      || attachment.get("beneficiaryDocument") !== current.barcodeSnapshot!.beneficiaryDocument
      || Number(attachment.get("amountCents")) !== Math.round(current.amount * 100)) {
      throw new PaymentRequestCancellationError("O anexo do boleto mudou após o envio.");
    }
    const currentCancellation = current.bankCancellation;
    if (currentCancellation) {
      if (currentCancellation.status === "confirmed"
        || currentCancellation.replacementScheduledFor !== replacementScheduledFor
        || currentCancellation.bankTransactionCode !== bankTransactionCode) {
        throw new PaymentRequestCancellationError("Já existe outro cancelamento em conferência para esta solicitação.");
      }
      return false;
    }
    transaction.set(requestRef, {
      bankCancellation: {
        status: "pending",
        ...(replaceAlreadyCancelled ? { alreadyCancelledAtStart: true } : {}),
        requestedAt: startedAt,
        requestedBy: actor.uid,
        requestedByEmail: actor.email ?? null,
        bankTransactionCode,
        replacementScheduledFor,
      },
      updatedAt: startedAt,
    }, { merge: true });
    transaction.create(requestRef.collection("events").doc(cancellationEventId), {
      type: replaceAlreadyCancelled ? "INTER_BARCODE_CANCELLED_ORDER_REPLACEMENT_STARTED" : "INTER_BARCODE_CANCELLATION_STARTED",
      at: startedAt,
      actorId: actor.uid,
      actorEmail: actor.email ?? null,
      interRequestId: bankTransactionCode,
      replacementScheduledFor,
    });
    return true;
  });

  let cancellationConfirmed = false;
  if (replaceAlreadyCancelled) {
    cancellationConfirmed = true;
  } else if (claimedCancellation) {
    try {
      await cancelInterBarcodePayment(bankTransactionCode);
      cancellationConfirmed = true;
    } catch {
      const observed = await getInterBarcodePayment(bankTransactionCode).catch(() => null);
      cancellationConfirmed = inactiveInterBarcodeStatus(observed?.statusPagamento);
      if (!cancellationConfirmed) {
        throw new PaymentRequestCancellationError("O cancelamento bancário ainda não foi confirmado. Consulte o Inter antes de retomar.");
      }
    }
  } else {
    const observed = await getInterBarcodePayment(bankTransactionCode).catch(() => null);
    cancellationConfirmed = inactiveInterBarcodeStatus(observed?.statusPagamento);
    if (!cancellationConfirmed) {
      throw new PaymentRequestCancellationError("Já existe um cancelamento em conferência. Aguarde a confirmação do Inter.");
    }
  }

  if (!cancellationConfirmed) {
    throw new PaymentRequestCancellationError("O Banco Inter não confirmou o cancelamento.");
  }

  const confirmedAt = new Date().toISOString();
  const replacement = await financialDbAdmin.runTransaction(async (transaction) => {
    const [snapshot, expense, expectedDebit] = await Promise.all([
      transaction.get(requestRef),
      transaction.get(expenseRef),
      transaction.get(expectedDebitRef),
    ]);
    if (!snapshot.exists || !expense.exists) {
      throw new PaymentRequestCancellationError("O cancelamento foi confirmado pelo banco, mas a solicitação local exige reconciliação.");
    }
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    const installments = expense.get("installments");
    const attachment = await transaction.get(financialDbAdmin.collection("expenseBoletoAttachments").doc(
      expenseBoletoAttachmentId(current.sourceId,
        Array.isArray(installments) && installments.length > 1 ? current.installmentNumber ?? undefined : undefined),
    ));
    if (current.supersededByPaymentRequestId) {
      const existingReplacement = await transaction.get(paymentRequestRef(current.supersededByPaymentRequestId));
      if (existingReplacement.exists) {
        return assertExpenseBoletoReplacement(current,
          { id: existingReplacement.id, ...existingReplacement.data() } as BankPaymentRequest, replacementScheduledFor);
      }
      throw new PaymentRequestCancellationError("O cancelamento foi confirmado, mas a versão substituta não foi encontrada.");
    }
    if (current.interRequestId !== bankTransactionCode || current.paymentRail !== "barcode" || current.sourceType !== "expense_boleto"
      || current.workspaceId !== initial.workspaceId || expense.get("workspaceId") !== current.workspaceId
      || current.amount !== initial.amount
      || current.installmentNumber !== initial.installmentNumber
      || current.barcodeSnapshot.code !== initial.barcodeSnapshot!.code
      || current.barcodeSnapshot.dueDate !== initial.barcodeSnapshot!.dueDate
      || current.barcodeSnapshot.scheduledFor !== initial.barcodeSnapshot!.scheduledFor
      || current.barcodeSnapshot.beneficiaryDocument !== initial.barcodeSnapshot!.beneficiaryDocument
      || current.bankCancellation?.status !== "pending"
      || current.bankCancellation.bankTransactionCode !== bankTransactionCode
      || current.bankCancellation.replacementScheduledFor !== replacementScheduledFor
      || (!["awaiting_bank_approval", "scheduled"].includes(current.status)
        && !(current.status === "rejected" && inactiveInterBarcodeStatus(current.bankStatus)))
      || current.statementReconciliationStatus === "matched" || current.statementTransactionId) {
      throw new PaymentRequestCancellationError("O cancelamento foi confirmado, mas a solicitação mudou e exige reconciliação.");
    }
    const targetInstallment = Array.isArray(installments) && installments.length > 1
      ? installments.find((item: Record<string, unknown>, index: number) => Number(item.number ?? index + 1) === current.installmentNumber)
      : null;
    if ((targetInstallment ? targetInstallment.paymentRequestId : expense.get("paymentRequestId")) !== current.id) {
      throw new PaymentRequestCancellationError("O cancelamento foi confirmado, mas o vínculo da despesa mudou e exige reconciliação.");
    }
    if (!["pending", "provisioned"].includes(String(expense.get("status")))
      || expense.get("paymentState") === "paid" || expense.get("paidAt") || expense.get("linkedBankTransactionId")
      || (targetInstallment && (!["pending", "provisioned"].includes(String(targetInstallment.status))
        || targetInstallment.paidAt || targetInstallment.linkedBankTransactionId))
      || Math.round(Number(targetInstallment ? targetInstallment.value : expense.get("totalValue")) * 100) !== Math.round(current.amount * 100)) {
      throw new PaymentRequestCancellationError("O cancelamento foi confirmado, mas a despesa foi liquidada ou alterada.");
    }
    if (!attachment.exists || attachment.get("workspaceId") !== current.workspaceId
      || attachment.get("barcode") !== current.barcodeSnapshot.code
      || attachment.get("dueDate") !== current.barcodeSnapshot.dueDate
      || attachment.get("beneficiaryDocument") !== current.barcodeSnapshot.beneficiaryDocument
      || Number(attachment.get("amountCents")) !== Math.round(current.amount * 100)) {
      throw new PaymentRequestCancellationError("O cancelamento foi confirmado, mas o anexo do boleto mudou.");
    }
    if (expectedDebit.exists && (expectedDebit.get("workspaceId") !== current.workspaceId
      || expectedDebit.get("paymentRequestId") !== current.id
      || expectedDebit.get("expenseId") !== current.expenseId
      || expectedDebit.get("bankTransactionCode") !== bankTransactionCode
      || ["matched", "divergent"].includes(String(expectedDebit.get("status")))
      || expectedDebit.get("matchedAt") || expectedDebit.get("statementTransactionId"))) {
      throw new PaymentRequestCancellationError("O cancelamento foi confirmado, mas o débito bancário exige reconciliação.");
    }

    const replacementRef = paymentRequestRef(`${current.id}_v${paymentSubmissionAttemptCount(current) + 1}`);
    const existingReplacement = await transaction.get(replacementRef);
    if (existingReplacement.exists) {
      throw new PaymentRequestCancellationError("A versão substituta já existe sem vínculo recíproco. Reconcilie antes de continuar.");
    }
    const replacement: BankPaymentRequest = {
      id: replacementRef.id,
      workspaceId: current.workspaceId,
      sourceType: "expense_boleto",
      sourceId: current.sourceId,
      expenseId: current.expenseId,
      installmentNumber: current.installmentNumber ?? null,
      paymentRail: "barcode",
      barcodeSnapshot: { ...current.barcodeSnapshot, scheduledFor: replacementScheduledFor },
      amount: current.amount,
      description: current.description,
      status: "awaiting_financial_authorization",
      idempotencyKey: randomUUID(),
      submissionAttemptCount: 0,
      lastError: null,
      statementReconciliationStatus: "not_expected",
      supersedesPaymentRequestId: current.id,
      supersededByPaymentRequestId: null,
      createdAt: confirmedAt,
      createdBy: actor.uid,
      updatedAt: confirmedAt,
    };

    transaction.create(replacementRef, Object.fromEntries(Object.entries(replacement).filter(([key, value]) => key !== "id" && value !== undefined)));
    transaction.set(requestRef, {
      status: "cancelled",
      bankStatus: "CANCELADO",
      bankCancellation: {
        ...current.bankCancellation,
        status: "confirmed",
        confirmedAt,
        bankTransactionCode,
        replacementScheduledFor,
      },
      cancelledAt: confirmedAt,
      cancelledBy: actor.uid,
      statementReconciliationStatus: "not_expected",
      nextBankStatusCheckAt: null,
      supersededByPaymentRequestId: replacement.id,
      lastError: null,
      updatedAt: confirmedAt,
    }, { merge: true });
    if (expectedDebit.exists) transaction.set(expectedDebitRef, {
        status: "cancelled",
        bankStatus: "CANCELADO",
        updatedAt: confirmedAt,
      }, { merge: true });
    if (targetInstallment) {
      transaction.set(expenseRef, {
        installments: installments.map((item: Record<string, unknown>, index: number) => Number(item.number ?? index + 1) === current.installmentNumber
          ? { ...item, paymentRequestId: replacement.id }
          : item),
        updatedAt: confirmedAt,
        updatedBy: actor.uid,
      }, { merge: true });
    } else {
      transaction.set(expenseRef, { paymentRequestId: replacement.id, updatedAt: confirmedAt, updatedBy: actor.uid }, { merge: true });
    }
    transaction.create(requestRef.collection("events").doc(), {
      type: "INTER_BARCODE_PAYMENT_CANCELLED_AND_REPLACED",
      at: confirmedAt,
      actorId: actor.uid,
      actorEmail: actor.email ?? null,
      interRequestId: bankTransactionCode,
      replacementPaymentRequestId: replacement.id,
      replacementScheduledFor,
      bankCancellationAlreadyObserved: replaceAlreadyCancelled,
    });
    transaction.create(replacementRef.collection("events").doc(), {
      type: "PAYMENT_REQUEST_RECREATED_AFTER_BANK_CANCELLATION",
      at: confirmedAt,
      actorId: actor.uid,
      actorEmail: actor.email ?? null,
      supersedesPaymentRequestId: current.id,
      scheduledFor: replacementScheduledFor,
    });
    transaction.create(expenseRef.collection("events").doc(), {
      type: "EXPENSE_BOLETO_PAYMENT_RESCHEDULED",
      at: confirmedAt,
      actorId: actor.uid,
      previousPaymentRequestId: current.id,
      paymentRequestId: replacement.id,
      scheduledFor: replacementScheduledFor,
    });
    enqueueExpenseBoletoInboxProjection(transaction, current, confirmedAt);
    return replacement;
  });
  await projectExpenseBoletoInboxAfterCommit(initial);
  return replacement;
}

type SupplierPixActorScope = { user: FirebaseFirestore.DocumentData; isDefaultAdmin: boolean };

async function supplierPixActorScope(actor: PaymentActor | "system"): Promise<SupplierPixActorScope> {
  if (actor === "system") throw new Error("O Pix de fornecedor exige operador autenticado.");
  const user = await dbAdmin.collection("users").doc(actor.uid).get();
  if (!user.exists || user.get("isActive") === false) throw new Error("Operador do Pix indisponível.");
  const profileId = String(user.get("profileId") ?? "").trim();
  const profile = profileId ? await dbAdmin.collection("profiles").doc(profileId).get() : null;
  const claims = profileId ? null : (await authAdmin.getUser(actor.uid)).customClaims;
  const isDefaultAdmin = profileId ? profile?.get("isDefaultAdmin") === true
    : claims?.profileId ? false : claims?.isDefaultAdmin === true;
  return { user: user.data()!, isDefaultAdmin };
}

function assertSupplierPixActorScope(request: BankPaymentRequest, expense: FirebaseFirestore.DocumentData | undefined, scope: SupplierPixActorScope) {
  if (request.sourceType !== "expense_supplier_pix" || request.workspaceId !== WORKSPACE_ID
    || !expense || expense.workspaceId !== WORKSPACE_ID || request.sourceId !== request.expenseId
    || ((request.installmentNumber != null && expense.paymentMethod === "installments" && expense.installments?.length > 1)
      ? expense.installments.find((item: FirebaseFirestore.DocumentData) => item.number === request.installmentNumber)?.paymentRequestId !== request.id
      : expense.paymentRequestId !== request.id)
    || expense.status !== "pending" || expense.paidAt || expense.paymentState === "paid"
    || (request.installmentNumber != null && (!request.supplierPixSourceFingerprint
      || supplierPixSourceFingerprint(expense) !== request.supplierPixSourceFingerprint
      || expense.supplierPixInstallmentLock?.version !== 1
      || expense.supplierPixInstallmentLock.sourceFingerprint !== request.supplierPixSourceFingerprint))
    || !canAccessUnit(scope.user, String(expense.unitId ?? ""), { isDefaultAdmin: scope.isDefaultAdmin })) {
    throw new Error("Operador sem acesso à unidade ou vínculo da despesa Pix.");
  }
}

function resolveSupplierPixBeneficiary(request: PixBankPaymentRequest) {
  return request.beneficiarySnapshot?.identityKind === "operator_declared_person"
    ? resolveDeclaredEntityPixBeneficiary(request.beneficiaryReference.sourceId)
    : resolveValidatedEntityPixBeneficiary(request.beneficiaryReference.sourceId);
}

function assertDeclaredSupplierPixSource(request: PixBankPaymentRequest, expense: FirebaseFirestore.DocumentData | undefined,
  requireUpcomingDate = true) {
  if (request.beneficiarySnapshot?.identityKind !== "operator_declared_person") return;
  const snapshot = request.beneficiarySnapshot;
  if (!expense || expense.supplierIdentity?.identityKind !== "operator_declared_person"
    || expense.supplierIdentity.personRef?.namespace !== "main.entities"
    || expense.supplierIdentity.personRef.id !== request.beneficiaryReference.sourceId
    || snapshot.personRef?.namespace !== "main.entities"
    || snapshot.personRef.id !== request.beneficiaryReference.sourceId
    || !snapshot.declarationFingerprint
    || expense.supplierIdentity.declarationFingerprint !== snapshot.declarationFingerprint
    || expense.supplierIdentity.destinationHash !== snapshot.destinationHash
    || !request.supplierPixSourceFingerprint
    || request.supplierPixSourceFingerprint !== supplierPixSourceFingerprint(expense)
    || !request.scheduledFor || !isValidIsoDate(request.scheduledFor)
    || (requireUpcomingDate && request.scheduledFor < todayInBelem())) {
    throw new Error("A identidade, a classificação ou a data do Pix declarado mudou.");
  }
}

type PaymentVersionCheck = {
  expected: string;
  fingerprint: (request: BankPaymentRequest) => string;
};

function assertPaymentVersion(request: BankPaymentRequest, check?: PaymentVersionCheck) {
  if (check && check.fingerprint(request) !== check.expected) {
    throw paymentRequestError("A solicitação mudou depois da conferência. Atualize antes de confirmar.");
  }
}

export async function authorizePaymentRequest(id: string, actor: PaymentActor,
  sendPix: typeof submitInterPix = submitInterPix, versionCheck?: PaymentVersionCheck) {
  const pending = await getPaymentRequest(id);
  assertPaymentVersion(pending, versionCheck);
  const purchaseSource = pending.sourceType === "expense_supplier_pix" && pending.purchasePixSource
    ? await loadPurchasePixSource(pending.purchasePixSource.purchaseOrderId) : null;
  const supplierPixBeneficiary = pending.sourceType === "expense_supplier_pix"
    ? await resolveSupplierPixBeneficiary(pending) : null;
  if (pending.sourceType === "expense_supplier_pix" && supplierPixBeneficiary
    && !supplierPixDestinationUnchanged(pending.beneficiarySnapshot, supplierPixBeneficiary)) {
    throw new Error("O favorecido Pix mudou após o preparo.");
  }
  if (pending.expenseId) { const target = await financialDbAdmin.collection("expenses").doc(pending.expenseId).get(); if (target.exists) assertExpenseAllowsNewPayment(target.data()!, pending.sourceType === "expense_supplier_pix" && pending.installmentNumber != null ? "supplier_installment_pix" : undefined); }
  if (pending.sourceType === "salary") {
    const target = pending.expenseId ? await financialDbAdmin.collection("expenses").doc(pending.expenseId).get() : null;
    try { await assertPayrollSalarySourceCurrent(pending, target?.exists ? target.data()! : null); }
    catch (cause) {
      if (cause instanceof PayrollSalarySourceStaleError)
        await recordStalePayrollSalarySource(pending, target?.exists ? target.data()! : null, actor.uid);
      throw cause;
    }
  }
  const supplierPixScope = pending.sourceType === "expense_supplier_pix" ? await supplierPixActorScope(actor) : null;
  const now = new Date().toISOString();
  const request = await transitionPaymentRequest(id, ["awaiting_financial_authorization"], "ready_to_submit", { authorizedAt: now, authorizedBy: actor.uid },
    async (transaction, current) => {
      assertPaymentVersion(current, versionCheck);
      if (current.sourceType !== "expense_supplier_pix") {
        if (current.expenseId) {
          const otherExpense = await transaction.get(financialDbAdmin.collection("expenses").doc(current.expenseId));
          if (!otherExpense.exists) throw new Error("A despesa vinculada não foi encontrada.");
          assertExpenseAllowsNewPayment(otherExpense.data()!);
          if (current.sourceType === "salary") {
            if (isSalaryReplacement(current)) await assertSalaryReplacementCurrent(transaction, current, otherExpense.data(), actor.workspaceId);
            else await assertPayrollSalarySourceCurrent(current, otherExpense.data()!);
          }
        }
        return;
      }
      if (!supplierPixScope) throw new Error("Escopo do Pix de fornecedor indisponível.");
      const expense = await transaction.get(financialDbAdmin.collection("expenses").doc(current.sourceId));
      assertSupplierPixActorScope(current, expense.data(), supplierPixScope);
      assertDeclaredSupplierPixSource(current, expense.data());
      assertExpenseAllowsNewPayment(expense.data()!, current.installmentNumber != null ? "supplier_installment_pix" : undefined);
      if (current.purchasePixSource) {
        if (!purchaseSource) throw new Error("A compra mudou após o preparo.");
        assertPurchasePixSource(current.sourceId, expense.data(), current.purchasePixSource, purchaseSource);
      }
      if (current.purchasePixIndication) {
        if (!purchaseSource) throw new Error("A indicação do favorecido mudou.");
        assertPurchasePixIndication(current.sourceId, expense.data(), current.purchasePixIndication, purchaseSource);
      }
      assertExpenseSupplierPixTarget(expense.data(), WORKSPACE_ID, current.beneficiaryReference.sourceId,
        supplierPixBeneficiary ? assertSupplierPixBeneficiary(supplierPixBeneficiary) : "",
        Math.round(current.amount * 100), current.supplierPixConfirmation, current.purchasePixIndication,
        current.installmentNumber ?? undefined, current.id);
    });
  await addPaymentEvent(id, "FINANCIAL_AUTHORIZATION_GRANTED", actor);
  if (request.sourceType === "aso" || request.sourceType === "termination" || request.sourceType === "vacation") {
    const notificationId = request.sourceType === "aso"
      ? `aso_payment_${request.sourceId}`
      : request.sourceType === "vacation"
        ? `vacation_payment_${request.sourceId}`
        : `termination_payment_${request.sourceId}`;
    await hrDbAdmin.collection("hrNotifications").doc(notificationId).set({ status: "completed", authorizedAt: now, authorizedBy: actor.uid, updatedAt: now }, { merge: true });
  }
  if (request.sourceType !== "termination" && request.sourceType !== "aso") return request;
  return submitPaymentRequest(id, actor, undefined, sendPix, versionCheck
    ? { versionCheck: { ...versionCheck, expected: versionCheck.fingerprint(request) } } : undefined);
}

export async function authorizeAndSubmitServiceApprovedPayment(id: string, allowedSourceIds: ReadonlySet<string>) {
  let request = await getPaymentRequest(id);
  const messageSnapshot = request.sourceType === "financial_inbox"
    ? await financialDbAdmin.collection("financialInboxMessages").doc(request.sourceId).get()
    : null;
  const rejection = financialServiceApprovalRejection({
    request,
    inboxMessageId: messageSnapshot?.id ?? "",
    inboxMessage: messageSnapshot?.exists ? messageSnapshot.data() ?? null : null,
    allowedSourceIds,
    workspaceId: WORKSPACE_ID,
    today: todayInBelem(),
  });
  if (rejection) throw new FinancialServiceApprovalIneligibleError(rejection);
  if (request.status === "awaiting_financial_authorization") {
    request = await authorizePaymentRequest(id, financialServiceApprover);
    await addPaymentEvent(id, "FINANCIAL_SERVICE_APPROVAL_POLICY_APPLIED", financialServiceApprover, {
      policy: FINANCIAL_SERVICE_APPROVAL_POLICY,
      maxAmountCents: FINANCIAL_SERVICE_APPROVAL_MAX_AMOUNT_CENTS,
    });
  }
  return submitPaymentRequest(request.id, financialServiceApprover);
}

export async function reviseAndAuthorizeOverdueBarcodePaymentRequest(
  id: string,
  rawInput: OverdueBarcodeSettlementRevisionInput,
  actor: PaymentActor,
) {
  const input = overdueBarcodeSettlementRevisionSchema.parse(rawInput);
  const initial = await getPaymentRequest(id);
  if (initial.sourceType !== "financial_inbox" || initial.paymentRail !== "barcode") {
    throw new Error("Somente boleto vencido originado na caixa financeira pode ser revisado por este fluxo.");
  }
  const activeBankPayments = (await findInterBarcodePaymentsByCode(initial.barcodeSnapshot.code))
    .filter((candidate) => !["REJEITADO", "RECUSADO", "CANCELADO"].includes(String(candidate.statusPagamento || "").toUpperCase()));
  if (activeBankPayments.length > 0) {
    throw new Error("O Banco Inter já possui pagamento para esta linha digitável. Confira o Internet Banking antes de continuar.");
  }
  const now = new Date().toISOString();
  const ref = paymentRequestRef(id);
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(initial.sourceId);
  if (!initial.expenseId) throw new Error("A solicitação não possui despesa vinculada.");
  const expenseRef = financialDbAdmin.collection("expenses").doc(initial.expenseId);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [requestSnapshot, messageSnapshot, expenseSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(messageRef),
      transaction.get(expenseRef),
    ]);
    if (!requestSnapshot.exists || !messageSnapshot.exists || !expenseSnapshot.exists) throw new Error("Solicitação, cobrança ou despesa vinculada não encontrada.");
    assertExpenseAllowsNewPayment(expenseSnapshot.data()!);
    const current = { id: requestSnapshot.id, ...requestSnapshot.data() } as BankPaymentRequest;
    const message = { id: messageSnapshot.id, ...messageSnapshot.data() };
    const expense = { id: expenseSnapshot.id, ...expenseSnapshot.data() };
    const patch = planOverdueBarcodeSettlementRevision({
      request: current,
      message: message as Parameters<typeof planOverdueBarcodeSettlementRevision>[0]["message"],
      expense,
      input,
      actor,
      now,
      today: todayInBelem(),
    });
    transaction.set(ref, patch, { merge: true });
    const projection = planFinancialInboxPaymentProjection({
      message: message as FinancialInboxMessage,
      request: { ...current, ...patch } as BankPaymentRequest,
      observedAt: now,
    });
    transaction.set(messageRef, projection.patch, { merge: true });
    transaction.set(expenseRef, { paymentRequestId: id, updatedAt: now }, { merge: true });
    transaction.create(ref.collection("events").doc(), {
      type: "OVERDUE_BARCODE_SETTLEMENT_REAUTHORIZED",
      at: now,
      actorId: actor.uid,
      actorEmail: actor.email ?? null,
      sourceAttachmentId: input.sourceAttachmentId,
      evidenceSource: input.evidenceSource,
      principalAmountCents: input.principalAmountCents,
      settlementAmountCents: input.settlementAmountCents,
      lateChargeAmountCents: input.lateChargeAmountCents,
      scheduledFor: input.scheduledFor,
      previousSubmissionAttemptCount: paymentSubmissionAttemptCount(current),
    });
    enqueueExpenseBoletoInboxProjection(transaction, current, now);
    return { ...current, ...patch } as BankPaymentRequest;
  });
  await projectExpenseBoletoInboxAfterCommit(result);
  return result;
}

/**
 * Grava o resultado aceito pelo Inter em transação: solicitação, débito esperado e,
 * para origem da caixa, projeção e eventos da cobrança. Comum ao código de barras e
 * ao Pix copia e cola da guia; o trilho informa valor esperado, datas e eventos.
 */
async function commitBankSubmissionResult(params: {
  id: string;
  pending: BankPaymentRequest;
  actor: PaymentActor | "system";
  requestPatch: Record<string, unknown> & { status: BankPaymentRequestStatus };
  submittedAt: string;
  interRequestId: string;
  expectedDebit: {
    amountCents: number;
    expectedDate: string;
    dueDate: string;
    barcodeLastDigits: string | null;
    pixPayloadHash?: string | null;
    counterpartyFallback?: string | null;
  };
  messageEvent: { type: string; details: Record<string, unknown> };
  requestEvent: { type: string; details: Record<string, unknown> };
}) {
  const { id, pending, actor, requestPatch, submittedAt, interRequestId } = params;
  const requestRef = paymentRequestRef(id);
  const expectedDebitRef = financialDbAdmin.collection("expectedBankDebits").doc(`request_${id}`);
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(pending.sourceId);
  const expectedStatus = requestPatch.status === "awaiting_statement" ? "awaiting_statement" : "active";
  const requestEventId = randomUUID();
  const messageEventId = randomUUID();
  const request = await financialDbAdmin.runTransaction(async (transaction) => {
    const [currentSnapshot, currentMessageSnapshot] = await Promise.all([
      transaction.get(requestRef),
      pending.sourceType === "financial_inbox" ? transaction.get(messageRef) : Promise.resolve(null),
    ]);
    if (!currentSnapshot.exists || currentSnapshot.get("status") !== "submitting") {
      throw new Error("A solicitação mudou enquanto o Banco Inter processava o envio.");
    }
    if (pending.sourceType === "financial_inbox" && !currentMessageSnapshot?.exists) {
      throw new Error("A cobrança vinculada não foi encontrada após o envio ao banco.");
    }
    transaction.set(requestRef, requestPatch, { merge: true });
    transaction.set(expectedDebitRef, {
      workspaceId: WORKSPACE_ID,
      status: expectedStatus,
      paymentRequestId: id,
      financialInboxMessageId: pending.sourceType === "financial_inbox" ? pending.sourceId : null,
      sourceType: pending.sourceType,
      expenseId: pending.expenseId,
      amountCents: params.expectedDebit.amountCents,
      principalAmountCents: Math.round(pending.amount * 100),
      expectedDate: params.expectedDebit.expectedDate,
      dueDate: params.expectedDebit.dueDate,
      bankTransactionCode: interRequestId,
      barcodeLastDigits: params.expectedDebit.barcodeLastDigits,
      ...(params.expectedDebit.pixPayloadHash ? { pixPayloadHash: params.expectedDebit.pixPayloadHash } : {}),
      counterpartyName: pending.sourceType === "financial_inbox"
        ? String(currentMessageSnapshot?.get("classification.supplierName") || "").trim()
          || params.expectedDebit.counterpartyFallback || null
        : null,
      createdAt: submittedAt,
      updatedAt: submittedAt,
    }, { merge: true });
    const projectionPlan = pending.sourceType === "financial_inbox" && currentMessageSnapshot?.exists
      ? planFinancialInboxPaymentProjection({
          message: { id: currentMessageSnapshot.id, ...currentMessageSnapshot.data() } as FinancialInboxMessage,
          request: { ...pending, ...requestPatch } as BankPaymentRequest,
          observedAt: submittedAt,
        })
      : null;
    if (projectionPlan) transaction.set(messageRef, projectionPlan.patch, { merge: true });
    if (pending.sourceType === "financial_inbox") transaction.set(messageRef.collection("events").doc(messageEventId), {
      type: params.messageEvent.type,
      at: submittedAt,
      actorId: actor === "system" ? "system" : actor.uid,
      interRequestId,
      ...params.messageEvent.details,
    });
    if (projectionPlan?.transition === "archive") transaction.set(messageRef.collection("events").doc(), {
      type: "MESSAGE_ARCHIVED_AFTER_FINANCIAL_HANDOFF",
      at: submittedAt,
      actorId: "system:financial-inbox-handoff",
      paymentRequestId: id,
      interRequestId,
      previousStatus: currentMessageSnapshot?.get("status") ?? null,
    });
    transaction.set(requestRef.collection("events").doc(requestEventId), {
      type: params.requestEvent.type,
      at: submittedAt,
      actorId: actor === "system" ? "system" : actor.uid,
      actorEmail: actor === "system" ? null : actor.email ?? null,
      interRequestId,
      ...params.requestEvent.details,
    });
    const request = { ...pending, ...requestPatch } as BankPaymentRequest;
    enqueueExpenseBoletoInboxProjection(transaction, request, submittedAt);
    return request;
  });
  await projectExpenseBoletoInboxAfterCommit(request);
  return request;
}

// Optional callback runs only in process after reservation; it cannot bypass server checks.
export async function submitPaymentRequest(
  id: string,
  actor: PaymentActor | "system",
  onReserved?: () => Promise<void>,
  sendPix: typeof submitInterPix = submitInterPix,
  options: { receiptVerified?: true; readSalaryReplacementBank?: typeof getInterPixStatus; versionCheck?: PaymentVersionCheck;
    requireClearMobileBoleto?: true; lookupBoletoAtInter?: typeof findInterBarcodePaymentsByCode } = {},
) {
  const requestRef = paymentRequestRef(id);
  const preflightRequest = await getPaymentRequest(id);
  assertPaymentVersion(preflightRequest, options.versionCheck);
  const requireClearBoleto = options.requireClearMobileBoleto === true && preflightRequest.paymentRail === "barcode";
  const purchaseSource = preflightRequest.sourceType === "expense_supplier_pix" && preflightRequest.purchasePixSource
    ? await loadPurchasePixSource(preflightRequest.purchasePixSource.purchaseOrderId) : null;
  let supplierPixDocument: string | null = null;
  const supplierPixScope = preflightRequest.sourceType === "expense_supplier_pix" ? await supplierPixActorScope(actor) : null;
  if (preflightRequest.expenseId) { const target = await financialDbAdmin.collection("expenses").doc(preflightRequest.expenseId).get(); if (target.exists) assertExpenseAllowsNewPayment(target.data()!, preflightRequest.sourceType === "expense_supplier_pix" && preflightRequest.installmentNumber != null ? "supplier_installment_pix" : undefined); }
  if (preflightRequest.sourceType === "salary") {
    if (actor === "system") throw paymentRequestError("Salário exige envio humano autorizado.");
    if (isSalaryReplacement(preflightRequest) && actor.workspaceId !== preflightRequest.workspaceId) {
      throw paymentRequestError("A ordem salarial não pertence ao workspace da sessão.");
    }
    const target = preflightRequest.expenseId ? await financialDbAdmin.collection("expenses").doc(preflightRequest.expenseId).get() : null;
    try { await assertPayrollSalarySourceCurrent(preflightRequest, target?.exists ? target.data()! : null); }
    catch (cause) {
      if (cause instanceof PayrollSalarySourceStaleError)
        await recordStalePayrollSalarySource(preflightRequest, target?.exists ? target.data()! : null, actor.uid);
      throw cause;
    }
    await verifySalaryReplacementBankCancellation(preflightRequest, options.readSalaryReplacementBank);
  }
  if (preflightRequest.sourceType === "consultancy_provision") {
    if (preflightRequest.beneficiaryReference?.sourceType !== "employee" || !preflightRequest.scheduledFor) throw new Error("A consultoria perdeu favorecido ou data programada.");
    const forecast = await financialDbAdmin.collection("expenses").doc(preflightRequest.sourceId).get();
    await assertValidatedConsultancyContract(String(forecast.get("consultancyContractDocumentId") ?? ""), preflightRequest.beneficiaryReference.sourceId, preflightRequest.scheduledFor);
  }
  if (preflightRequest.sourceType === "expense_supplier_pix" && preflightRequest.supersedesPaymentRequestId) {
    const previous = await getPaymentRequest(preflightRequest.supersedesPaymentRequestId);
    if (previous.sourceType !== "expense_supplier_pix" || previous.supersededByPaymentRequestId !== id) {
      throw new Error("O vínculo com a solicitação anterior mudou.");
    }
    await assertSupplierPixBankClosed(previous);
  }
  if (preflightRequest.sourceType === "expense_supplier_pix") {
    const beneficiary = await resolveSupplierPixBeneficiary(preflightRequest);
    supplierPixDocument = assertSupplierPixBeneficiary(beneficiary);
    if (!supplierPixDestinationUnchanged(preflightRequest.beneficiarySnapshot, beneficiary)) {
      throw new Error("A chave Pix ou a identidade fiscal mudou após o preparo. Confirme novamente o favorecido.");
    }
  }
  const submissionStartedAt = new Date().toISOString();
  const submissionEventId = randomUUID();
  const reserved = await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(requestRef);
    if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    assertPaymentVersion(current, options.versionCheck);
    if (current.sourceType === "document_receipt" && (!options.receiptVerified || process.env.INTER_DOCUMENT_RECEIPT_BANK_APPROVAL_CONFIRMED !== "true")) {
      throw new Error("A aprovação Pix no aplicativo Inter não foi confirmada para esta origem.");
    }
    const target = current.expenseId ? await transaction.get(financialDbAdmin.collection("expenses").doc(current.expenseId)) : null;
    if (target?.exists) assertExpenseAllowsNewPayment(target.data()!, current.sourceType === "expense_supplier_pix" && current.installmentNumber != null ? "supplier_installment_pix" : undefined);
    if (current.sourceType === "salary") {
      if (actor === "system") throw paymentRequestError("Salário exige envio humano autorizado.");
      if (isSalaryReplacement(current)) await assertSalaryReplacementCurrent(transaction, current, target?.data(), actor.workspaceId);
      else await assertPayrollSalarySourceCurrent(current, target?.exists ? target.data()! : null);
    }
    if (current.sourceType === "generated_receipt") {
      if (current.workspaceId !== WORKSPACE_ID) throw new Error("A solicitação do recibo pertence a outro ambiente financeiro.");
      if (current.paymentRail && String(current.paymentRail) !== "pix") {
        throw new Error("O recibo exige pedido Pix válido.");
      }
      assertGeneratedReceiptPaymentTarget(current, target?.data(), current.id);
    }
    if (current.sourceType === "expense_supplier_pix") {
      if (!supplierPixScope) throw new Error("Escopo do Pix de fornecedor indisponível.");
      if (actor === "system" || current.expenseId !== current.sourceId
        || current.beneficiaryReference.sourceType !== "entity") {
        throw new Error("O Pix do fornecedor exige envio manual vinculado à despesa.");
      }
      const expenseId = current.sourceId;
      const [expense, payment, relatedRequests] = await Promise.all([
        transaction.get(financialDbAdmin.collection("expenses").doc(expenseId)),
        transaction.get(financialDbAdmin.collection("payments").where("expenseId", "==", expenseId).limit(current.installmentNumber != null ? 101 : 1)),
        transaction.get(financialDbAdmin.collection("bankPaymentRequests").where("expenseId", "==", expenseId).limit(current.installmentNumber != null ? 101 : SUPPLIER_PIX_HISTORY_LIMIT)),
      ]);
      assertSupplierPixActorScope(current, expense.data(), supplierPixScope);
      assertDeclaredSupplierPixSource(current, expense.data());
      if (current.purchasePixSource) {
        if (!purchaseSource) throw new Error("A compra mudou após o preparo.");
        assertPurchasePixSource(expenseId, expense.data(), current.purchasePixSource, purchaseSource);
      }
      if (current.purchasePixIndication) {
        if (!purchaseSource) throw new Error("A indicação do favorecido mudou.");
        assertPurchasePixIndication(expenseId, expense.data(), current.purchasePixIndication, purchaseSource);
      }
      const document = supplierPixDocument ?? "";
      const description = assertExpenseSupplierPixTarget(
        expense.data(), WORKSPACE_ID, current.beneficiaryReference.sourceId,
        normalizeBrazilianDocument(document), Math.round(current.amount * 100), current.supplierPixConfirmation, current.purchasePixIndication,
        current.installmentNumber ?? undefined, current.id,
      );
      const multiple = expense.get("paymentMethod") === "installments" && expense.get("installments")?.length > 1;
      if (multiple) assertSupplierPixInstallmentHistory(expense.get("installments"), relatedRequests.docs, payment.docs, WORKSPACE_ID,
        current.installmentNumber!, current.id, current.supersedesPaymentRequestId ?? undefined);
      if (current.workspaceId !== WORKSPACE_ID || current.description !== description
        || (!multiple && (expense.get("paymentRequestId") !== current.id || !payment.empty
          || hasConflictingSupplierPixHistory(relatedRequests.docs, current.id, current.supersedesPaymentRequestId ?? undefined)))) {
        throw new Error("O vínculo, os dados da despesa ou os pagamentos mudaram após o preparo.");
      }
    }
    if (current.bankInstructionOrigin === "inter_dda") {
      throw new Error("Agendamento importado do Inter não pode ser reenviado.");
    }
    if (!["ready_to_submit", "failed"].includes(current.status)) {
      throw new Error(`A solicitação está em ${current.status} e não pode ser enviada ao banco.`);
    }
    const retryingDefinitiveRejection = canRetryDefinitivelyRejectedPayment(current);
    const omitBeneficiaryDocumentOnRetry = omitRejectedBeneficiaryDocument(current);
    if (current.status === "failed" && !retryingDefinitiveRejection) {
      throw new Error("Envio anterior exige conferência manual antes de outra tentativa.");
    }
    if (paymentSubmissionRequiresManualReconciliation(current)) {
      throw new Error("A solicitação possui divergência bancária e exige revisão manual; o reenvio foi bloqueado.");
    }
    if (current.sourceType === "financial_inbox") {
      if (!current.expenseId) throw new Error("A solicitação não possui despesa vinculada.");
      const workspaceId = String(current.workspaceId || "").trim();
      if (!workspaceId) throw new Error("A solicitação não possui ambiente financeiro confirmado.");
      const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(current.sourceId);
      const expenseRef = financialDbAdmin.collection("expenses").doc(current.expenseId);
      const [messageSnapshot, expenseSnapshot] = await Promise.all([
        transaction.get(messageRef),
        transaction.get(expenseRef),
      ]);
      if (!messageSnapshot.exists || !expenseSnapshot.exists) throw new Error("A cobrança ou a despesa vinculada não foi encontrada.");
      assertFinancialInboxPaymentTarget({
        request: current,
        message: { id: messageSnapshot.id, ...messageSnapshot.data() },
        expense: { id: expenseSnapshot.id, ...expenseSnapshot.data() },
        today: todayInBelem(),
      });
      if (messageSnapshot.get("workspaceId") !== workspaceId || expenseSnapshot.get("workspaceId") !== workspaceId) {
        throw new Error("A cobrança, a despesa e a solicitação não pertencem ao mesmo ambiente financeiro.");
      }
      if (messageSnapshot.get("paymentRequestId") !== current.id) {
        throw new Error("A cobrança não aponta para esta solicitação bancária.");
      }
      // Identidade do documento: linha digitável (boleto/guia) ou payload do Pix copia e cola.
      const documentIdentity = current.paymentRail === "pix_copy_paste"
        ? {
            hashField: "pixCopyPasteSnapshot.payloadHash",
            hash: current.pixCopyPasteSnapshot.payloadHash,
            codeField: null,
            code: "",
            dueDate: current.pixCopyPasteSnapshot.dueDate,
            scheduledFor: current.pixCopyPasteSnapshot.scheduledFor,
          }
        : {
            hashField: "barcodeSnapshot.codeHash",
            hash: current.barcodeSnapshot.codeHash || paymentBarcodeHash(current.barcodeSnapshot.code),
            codeField: "barcodeSnapshot.code",
            code: current.barcodeSnapshot.code,
            dueDate: current.barcodeSnapshot.dueDate,
            scheduledFor: current.barcodeSnapshot.scheduledFor,
          };
      if (!documentIdentity.hash) throw new Error("O documento de pagamento não possui impressão digital válida.");
      const rawSha256 = String(messageSnapshot.get("rawSha256") || "").trim() || null;
      const obligationId = String(expenseSnapshot.get("obligationId") || messageSnapshot.get("obligationId") || "").trim();
      const statementAmount = current.requestedSettlementAmount ?? current.amount;
      const dueDate = new Date(`${documentIdentity.dueDate}T12:00:00-03:00`);
      const scheduledDate = new Date(`${documentIdentity.scheduledFor}T12:00:00-03:00`);
      if (Number.isNaN(dueDate.getTime()) || Number.isNaN(scheduledDate.getTime())) {
        throw new Error("A cobrança não possui datas válidas para a verificação do extrato.");
      }
      const statementStart = new Date(dueDate.getTime() - 21 * 86_400_000);
      const statementEnd = new Date(Math.max(dueDate.getTime(), scheduledDate.getTime()) + 2 * 86_400_000);
      const requestHashQuery = financialDbAdmin.collection("bankPaymentRequests")
        .where("workspaceId", "==", workspaceId)
        .where(documentIdentity.hashField, "==", documentIdentity.hash)
        .limit(26);
      const requestCodeQuery = documentIdentity.codeField
        ? financialDbAdmin.collection("bankPaymentRequests")
          .where("workspaceId", "==", workspaceId)
          .where(documentIdentity.codeField, "==", documentIdentity.code)
          .limit(26)
        : null;
      const requestSourceQuery = financialDbAdmin.collection("bankPaymentRequests")
        .where("workspaceId", "==", workspaceId)
        .where("sourceType", "==", "financial_inbox")
        .where("sourceId", "==", current.sourceId)
        .limit(3);
      const fingerprintQuery = rawSha256
        ? financialDbAdmin.collection("financialInboxMessages")
          .where("workspaceId", "==", workspaceId)
          .where("rawSha256", "==", rawSha256)
          .limit(3)
        : null;
      const paymentsQuery = financialDbAdmin.collection("payments")
        .where("workspaceId", "==", workspaceId)
        .where("expenseId", "==", current.expenseId)
        .limit(26);
      const paymentLinksQuery = obligationId
        ? financialDbAdmin.collection("obligationPaymentLinks").where("obligationId", "==", obligationId).limit(26)
        : null;
      const statementQuery = financialDbAdmin.collection("bankStatementEvents")
        .where("provider", "==", "inter")
        .where("direction", "==", "out")
        .where("amount", "==", statementAmount)
        .where("date", ">=", statementStart)
        .where("date", "<=", statementEnd)
        .limit(26);
      // Keep these reads explicit. Besides making the fail-closed contract easier
      // to audit, it avoids an expensive inferred union across optional Firestore
      // query/document snapshots during TypeScript compilation.
      const hashRequests = await transaction.get(requestHashQuery);
      const codeRequests = requestCodeQuery ? await transaction.get(requestCodeQuery) : null;
      const sourceRequests = await transaction.get(requestSourceQuery);
      const fingerprintMessages = fingerprintQuery ? await transaction.get(fingerprintQuery) : null;
      const payments = await transaction.get(paymentsQuery);
      const paymentLinks = paymentLinksQuery ? await transaction.get(paymentLinksQuery) : null;
      const obligation = obligationId
        ? await transaction.get(financialDbAdmin.collection("financialObligations").doc(obligationId))
        : null;
      const statementEvents = await transaction.get(statementQuery);
      const requestDocuments = new Map([
        ...hashRequests.docs,
        ...(codeRequests?.docs ?? []),
        ...sourceRequests.docs,
      ].map((document) => [document.id, document]));
      assertDuplicateChecksClear([
        localRequestDuplicateCheck({
          currentRequestId: current.id,
          requests: [...requestDocuments.values()].map((document) => ({ id: document.id, data: document.data() })),
          truncated: hashRequests.size > 25 || (codeRequests?.size ?? 0) > 25 || sourceRequests.size > 2,
        }),
        sourceAndFingerprintDuplicateCheck({
          currentMessageId: current.sourceId,
          messages: (fingerprintMessages?.docs ?? []).map((document) => ({ id: document.id, data: document.data() })),
          rawSha256,
          truncated: Boolean(fingerprintMessages && fingerprintMessages.size > 2),
        }),
        expenseAndObligationDuplicateCheck({
          expense: expenseSnapshot.data() ?? null,
          obligation: obligation?.exists ? obligation.data() ?? null : null,
          payments: payments.docs.map((document) => document.data()),
          paymentLinks: paymentLinks?.docs.map((document) => document.data()) ?? [],
          truncated: payments.size > 25 || Boolean(paymentLinks && paymentLinks.size > 25),
        }),
        importedStatementDuplicateCheck({
          events: statementEvents.docs.map((document) => document.data()),
          barcode: documentIdentity.code,
          supplierTaxId: messageSnapshot.get("classification.billingIdentity.supplierTaxId"),
          supplierName: messageSnapshot.get("classification.supplierName"),
          truncated: statementEvents.size > 25,
        }),
      ]);
    }
    if (current.sourceType === "expense_boleto") {
      if (current.interRequestId || (current.submissionStartedAt && !retryingDefinitiveRejection)) throw new Error("Envio anterior exige conferência manual antes de outra tentativa.");
      const expense = await transaction.get(financialDbAdmin.collection("expenses").doc(current.sourceId));
      const data = expense.data();
      const targetInstallment = data && Array.isArray(data.installments) && data.installments.length > 1
        ? data.installments.find((item: Record<string, unknown>, index: number) => Number(item.number ?? index + 1) === current.installmentNumber)
        : null;
      if (!data || (targetInstallment ? targetInstallment.paymentRequestId : data.paymentRequestId) !== id) throw new Error("A despesa mudou após a preparação.");
      const stored = await transaction.get(financialDbAdmin.collection("expenseBoletoAttachments").doc(expenseBoletoAttachmentId(current.sourceId, targetInstallment ? current.installmentNumber ?? undefined : undefined)));
      if (!stored.exists || stored.get("workspaceId") !== WORKSPACE_ID) throw new Error("Anexo não encontrado.");
      const input = expenseBoletoSchema.parse(Object.fromEntries(Object.keys(expenseBoletoSchema.shape).map(key => [key, stored.data()?.[key]])));
      assertExpenseBoletoTarget(data, input, WORKSPACE_ID);
      if (current.barcodeSnapshot.scheduledFor < todayInBelem() || current.barcodeSnapshot.scheduledFor > input.dueDate) throw new Error("Confira a data programada antes do envio.");
      if (input.barcode !== current.barcodeSnapshot.code || input.beneficiaryDocument !== current.barcodeSnapshot.beneficiaryDocument || input.amountCents !== Math.round(current.amount * 100)) throw new Error("O boleto mudou após a preparação.");
    }
    if (current.sourceType === "consultancy_provision") {
      if (!current.expenseId || current.beneficiaryReference?.sourceType !== "employee" || !current.beneficiarySnapshot) {
        throw new Error("A solicitação da consultoria perdeu a origem ou o favorecido.");
      }
      const [actual, forecast, payments, requests] = await Promise.all([
        transaction.get(financialDbAdmin.collection("expenses").doc(current.expenseId)),
        transaction.get(financialDbAdmin.collection("expenses").doc(current.sourceId)),
        transaction.get(financialDbAdmin.collection("payments").where("expenseId", "==", current.expenseId).limit(2)),
        transaction.get(financialDbAdmin.collection("bankPaymentRequests").where("expenseId", "==", current.expenseId).limit(3)),
      ]);
      if (!actual.exists || !forecast.exists || forecast.get("status") !== "reconciled" || forecast.get("replacedByExpenseId") !== current.expenseId
        || forecast.get("consultancyEmployeeId") !== current.beneficiaryReference.sourceId
        || forecast.get("consultancyContractDocumentId") !== actual.get("consultancyContractDocumentId")
        || payments.docs.some((item) => item.get("reversed") !== true)
        || requests.size > 2 || requests.docs.some((item) => item.id !== current.id)) {
        throw new Error("A provisão, a obrigação real ou os pagamentos mudaram; envio bloqueado.");
      }
      assertConsultancyActualPaymentTarget({
        sourceId: current.sourceId, expenseId: current.expenseId,
        beneficiaryReference: current.beneficiaryReference, amount: current.amount,
        description: current.description, scheduledFor: current.scheduledFor,
      }, { id: actual.id, ...actual.data() }, {
        id: current.beneficiaryReference.sourceId, name: current.beneficiarySnapshot.name, status: "active",
      }, WORKSPACE_ID, current.id);
      if (current.scheduledFor && current.scheduledFor < todayInBelem()) throw new Error("A data programada passou; envie somente após revisar o vencimento.");
    }
    const patch = {
      status: "submitting" as const,
      lastError: null,
      submissionStartedAt,
      submissionAttemptCount: paymentSubmissionAttemptCount(current) + 1,
      ...(requireClearBoleto || ["generated_receipt", "expense_supplier_pix"].includes(current.sourceType) || isSalaryReplacement(current)
        ? { submissionReservationId: submissionEventId } : {}),
      ...(current.sourceType === "financial_inbox" ? {
        duplicateCheck: {
          checkedAt: submissionStartedAt,
          localRequests: "clear",
          expenseAndObligation: "clear",
          importedStatement: "clear",
          documentFingerprint: "clear",
          sourceIdentity: "clear",
          interSchedulesAndPayments: "pending",
          exclusiveLockId: submissionEventId,
        },
      } : {}),
      updatedAt: submissionStartedAt,
    };
    transaction.set(requestRef, patch, { merge: true });
    enqueueExpenseBoletoInboxProjection(transaction, current, submissionStartedAt);
    transaction.set(requestRef.collection("events").doc(submissionEventId), {
      type: retryingDefinitiveRejection ? "INTER_SUBMISSION_RETRY_STARTED" : "INTER_SUBMISSION_STARTED",
      at: submissionStartedAt,
      actorId: actor === "system" ? "system" : actor.uid,
      actorEmail: actor === "system" ? null : actor.email ?? null,
      ...(omitBeneficiaryDocumentOnRetry ? { beneficiaryDocumentOmittedAfterInterRejection: true } : {}),
    });
    return {
      pending: { ...current, ...patch, omitBeneficiaryDocumentOnRetry } as BankPaymentRequest & { omitBeneficiaryDocumentOnRetry: boolean },
      prior: {
        status: current.status,
        lastError: current.lastError,
        submissionStartedAt: current.submissionStartedAt,
        submissionAttemptCount: current.submissionAttemptCount,
        duplicateCheck: current.duplicateCheck,
      },
    };
  });
  const { pending, prior } = reserved;
  await projectExpenseBoletoInboxAfterCommit(pending);
  const restoreBeforeBank = requireClearBoleto || pending.sourceType === "generated_receipt" || pending.sourceType === "expense_supplier_pix" || isSalaryReplacement(pending);
  let bankCallStarted = false;
  try {
    if (restoreBeforeBank) await onReserved?.();
    if (pending.paymentRail === "barcode") {
      if (!pending.barcodeSnapshot) throw new Error("Os dados da linha digitável não estão disponíveis.");
      const candidates = await (options.lookupBoletoAtInter ?? findInterBarcodePaymentsByCode)(
        pending.barcodeSnapshot.code, true,
      ).catch((cause) => {
        if (requireClearBoleto) {
          throw new MobileBoletoSubmissionBlocked("A consulta final ao Inter não foi concluída. Tente consultar o boleto novamente.");
        }
        throw cause;
      });
      if (requireClearBoleto) {
        requireClearMobileBoletoPreflight({
          candidates, requestedAmount: pending.amount, dueDate: pending.barcodeSnapshot.dueDate,
          scheduledFor: pending.barcodeSnapshot.scheduledFor, beneficiaryDocument: pending.barcodeSnapshot.beneficiaryDocument,
        });
      }
      const bankCandidates = candidates
        .filter((candidate) => !["REJEITADO", "RECUSADO", "CANCELADO"].includes(String(candidate.statusPagamento || "").toUpperCase()));
      if (pending.sourceType === "financial_inbox" && bankCandidates.some((candidate) =>
        mapInterBarcodeStatus(candidate.statusPagamento, pending.barcodeSnapshot.scheduledFor) === "paid")) {
        throw new Error("O Inter já registra pagamento realizado para esta linha digitável. Envio bloqueado para revisão.");
      }
      if (bankCandidates.length > 1) {
        throw new Error("O Banco Inter retornou mais de um pagamento para esta linha digitável. Confira no Internet Banking antes de continuar.");
      }
      const previous = bankCandidates.filter((candidate) => interBarcodePaymentMatchesRequest({
        payment: candidate,
        requestedAmount: pending.amount,
        dueDate: pending.barcodeSnapshot.dueDate,
        scheduledFor: pending.barcodeSnapshot.scheduledFor,
      }));
      if (bankCandidates.length > 0 && previous.length === 0) {
        throw new Error("O Banco Inter já possui pagamento para esta linha digitável com valores incompatíveis. Confira no Internet Banking antes de continuar.");
      }
      const recovered = previous[0] ?? null;
      if (!recovered) bankCallStarted = true;
      const result = recovered ? {
        quantidadeAprovadores: recovered.aprovacoesNecessarias,
        dataAgendamento: recovered.dataPagamento,
        statusPagamento: recovered.statusPagamento,
        codigoTransacao: recovered.codigoTransacao,
      } : await submitInterBarcodePayment({
          code: pending.barcodeSnapshot.code,
          amount: pending.requestedSettlementAmount ?? pending.amount,
          dueDate: pending.barcodeSnapshot.dueDate,
          scheduledFor: pending.barcodeSnapshot.scheduledFor,
          beneficiaryDocument: pending.omitBeneficiaryDocumentOnRetry ? null : pending.barcodeSnapshot.beneficiaryDocument,
        });
      const interRequestId = String(result.codigoTransacao ?? "");
      if (!interRequestId) throw new Error("O Banco Inter não retornou o código da transação.");
      const approvalRequired = recovered
        ? Number(recovered.aprovacoesRealizadas || 0) < Number(recovered.aprovacoesNecessarias || 0)
        : Number(result.quantidadeAprovadores || 0) > 0;
      const mapped = approvalRequired
        ? "awaiting_bank_approval" as const
        : mapInterBarcodeStatus(result.statusPagamento, pending.barcodeSnapshot.scheduledFor);
      const next = mapped === "paid" ? "awaiting_statement" as const : mapped;
      const submittedAt = new Date().toISOString();
      const recoveredAmounts = recovered ? observeInterBarcodeAmounts({
        requestedAmount: pending.amount,
        dueDate: pending.barcodeSnapshot.dueDate,
        paymentDate: interBarcodePaymentDate(recovered, pending.barcodeSnapshot.scheduledFor),
        nominalAmount: recovered.valorNominal,
        paidAmount: recovered.valorPago,
      }) : null;
      const observation = planBankStatusObservation({
        current: pending,
        nextStatus: next,
        rawBankStatus: result.statusPagamento,
        observedAt: submittedAt,
        scheduledFor: pending.barcodeSnapshot.scheduledFor,
      });
      const requestPatch = {
        status: next,
        updatedAt: submittedAt,
        interRequestId,
        submittedAt,
        bankScheduledFor: result.dataAgendamento?.slice(0, 10) ?? null,
        ...(recoveredAmounts?.nominalAmountCents != null
          ? { bankNominalAmount: recoveredAmounts.nominalAmountCents / 100 }
          : {}),
        ...(recoveredAmounts?.settlementAmountCents != null
          ? { bankSettlementAmount: recoveredAmounts.settlementAmountCents / 100 }
          : {}),
        ...(recoveredAmounts && recoveredAmounts.lateChargeAmountCents > 0
          ? { bankLateChargeAmount: recoveredAmounts.lateChargeAmountCents / 100 }
          : {}),
        ...observation.patch,
        statementReconciliationStatus: "expected" as const,
        ...(pending.sourceType === "financial_inbox" ? {
          duplicateCheck: {
            ...pending.duplicateCheck,
            interSchedulesAndPayments: recovered ? "existing_recovered" : "clear",
            completedAt: submittedAt,
          },
        } : {}),
        ...(next === "awaiting_statement" && recoveredAmounts?.settlementAmountCents == null
          ? { nextBankStatusCheckAt: new Date(new Date(submittedAt).getTime() + 5 * 60_000).toISOString() }
          : {}),
      };
      return commitBankSubmissionResult({
        id,
        pending,
        actor,
        requestPatch,
        submittedAt,
        interRequestId,
        expectedDebit: {
          amountCents: expectedBarcodeDebitAmountCents({
            requestedAmount: pending.amount,
            requestedSettlementAmount: pending.requestedSettlementAmount,
            observedSettlementAmountCents: recoveredAmounts?.settlementAmountCents,
          }),
          expectedDate: pending.barcodeSnapshot.scheduledFor,
          dueDate: pending.barcodeSnapshot.dueDate,
          barcodeLastDigits: pending.barcodeSnapshot.code.slice(-8),
        },
        messageEvent: {
          type: "INTER_BARCODE_PAYMENT_ACCEPTED",
          details: { bankStatus: result.statusPagamento ?? null, scheduledFor: pending.barcodeSnapshot.scheduledFor },
        },
        requestEvent: {
          type: approvalRequired ? "BANK_APPROVAL_REQUIRED" : "INTER_SUBMISSION_ACCEPTED",
          details: {
            bankStatus: result.statusPagamento ?? null,
            scheduledFor: pending.barcodeSnapshot.scheduledFor,
            recoveredFromBankPreflight: Boolean(recovered),
          },
        },
      });
    }
    if (pending.paymentRail === "pix_copy_paste") {
      if (pending.sourceType !== "financial_inbox") throw new Error("Pix copia e cola só é aceito para cobrança da caixa financeira.");
      const snapshot = pending.pixCopyPasteSnapshot;
      const result = await sendPix({
        idempotencyKey: pending.idempotencyKey,
        amount: pending.amount,
        description: pending.description,
        beneficiary: pixCopyPasteBeneficiary(snapshot),
        scheduledFor: snapshot.scheduledFor > todayInBelem() ? snapshot.scheduledFor : null,
      });
      const interRequestId = String(result.codigoSolicitacao ?? "");
      if (!interRequestId) throw new Error("O Banco Inter não retornou o código da solicitação.");
      const next = mapInterPixSubmissionStatus({ returnType: result.tipoRetorno, paymentDate: result.dataPagamento, today: todayInBelem() });
      const submittedAt = new Date().toISOString();
      const observation = planBankStatusObservation({
        current: pending,
        nextStatus: next,
        rawBankStatus: result.tipoRetorno,
        observedAt: submittedAt,
        scheduledFor: snapshot.scheduledFor,
      });
      const requestPatch = {
        status: next,
        updatedAt: submittedAt,
        interRequestId,
        submittedAt,
        bankScheduledFor: result.dataPagamento?.slice(0, 10) ?? null,
        ...observation.patch,
        statementReconciliationStatus: "expected" as const,
        duplicateCheck: {
          ...pending.duplicateCheck,
          interSchedulesAndPayments: "clear",
          completedAt: submittedAt,
        },
      };
      return commitBankSubmissionResult({
        id,
        pending,
        actor,
        requestPatch,
        submittedAt,
        interRequestId,
        expectedDebit: {
          amountCents: Math.round(pending.amount * 100),
          expectedDate: snapshot.scheduledFor,
          dueDate: snapshot.dueDate,
          barcodeLastDigits: null,
          pixPayloadHash: snapshot.payloadHash,
          counterpartyFallback: snapshot.merchantName,
        },
        messageEvent: {
          type: "INTER_PIX_COPY_PASTE_PAYMENT_ACCEPTED",
          details: { bankReturnType: result.tipoRetorno ?? null, scheduledFor: snapshot.scheduledFor },
        },
        requestEvent: {
          type: next === "awaiting_bank_approval" ? "BANK_APPROVAL_REQUIRED" : "INTER_SUBMISSION_ACCEPTED",
          details: { bankReturnType: result.tipoRetorno ?? null, scheduledFor: snapshot.scheduledFor },
        },
      });
    }
    if (!pending.beneficiaryReference || !pending.beneficiarySnapshot) {
      throw new Error("Os dados do favorecido não estão disponíveis.");
    }
    const beneficiary = pending.sourceType === "expense_supplier_pix"
      ? await resolveSupplierPixBeneficiary(pending)
      : await resolvePaymentBeneficiary(pending.beneficiaryReference);
    if (beneficiary.sourceUpdatedAt !== pending.beneficiarySnapshot.sourceUpdatedAt) {
      throw new Error("Os dados do favorecido mudaram após a criação. Crie uma nova solicitação para revalidar o pagamento.");
    }
    if (isSalaryReplacement(pending)) assertSalaryReplacementDestination(pending, beneficiary);
    if (pending.sourceType === "expense_supplier_pix") {
      const document = assertSupplierPixBeneficiary(beneficiary);
      const scope = await supplierPixActorScope(actor);
      if (!supplierPixDestinationUnchanged(pending.beneficiarySnapshot, beneficiary)) {
        throw new Error("A chave Pix ou a identidade fiscal mudou após o preparo. Confirme novamente o favorecido.");
      }
      const expense = await financialDbAdmin.collection("expenses").doc(pending.sourceId).get();
      assertSupplierPixActorScope(pending, expense.data(), scope);
      assertDeclaredSupplierPixSource(pending, expense.data());
      if (pending.purchasePixSource) {
        const latestPurchase = await loadPurchasePixSource(pending.purchasePixSource.purchaseOrderId);
        assertPurchasePixSource(pending.sourceId, expense.data(), pending.purchasePixSource, latestPurchase);
      }
      if (pending.purchasePixIndication) {
        const latestPurchase = await loadPurchasePixSource(pending.purchasePixIndication.purchaseOrderId);
        assertPurchasePixIndication(pending.sourceId, expense.data(), pending.purchasePixIndication, latestPurchase);
      }
      const description = assertExpenseSupplierPixTarget(
        expense.data(), WORKSPACE_ID, pending.beneficiaryReference.sourceId,
        document, Math.round(pending.amount * 100), pending.supplierPixConfirmation, pending.purchasePixIndication,
        pending.installmentNumber ?? undefined, pending.id,
      );
      const linkedId = pending.installmentNumber != null && expense.get("paymentMethod") === "installments"
        ? expense.get("installments")?.find((item: FirebaseFirestore.DocumentData) => item.number === pending.installmentNumber)?.paymentRequestId
        : expense.get("paymentRequestId");
      if (linkedId !== pending.id || pending.description !== description) {
        throw new Error("A despesa mudou após a autorização.");
      }
      if (pending.installmentNumber != null) {
        const [payments, requests] = await Promise.all([
          financialDbAdmin.collection("payments").where("expenseId", "==", pending.sourceId).limit(101).get(),
          financialDbAdmin.collection("bankPaymentRequests").where("expenseId", "==", pending.sourceId).limit(101).get(),
        ]);
        assertSupplierPixInstallmentHistory(expense.get("installments"), requests.docs, payments.docs,
          WORKSPACE_ID, pending.installmentNumber, pending.id, pending.supersedesPaymentRequestId ?? undefined);
      }
      await assertArchivedBoletoUnused(expense.data(), pending.supplierPixConfirmation?.replacedBoletoHash);
    }
    if (pending.sourceType === "generated_receipt") {
      const expense = pending.expenseId
        ? await financialDbAdmin.collection("expenses").doc(pending.expenseId).get() : null;
      if (pending.workspaceId !== WORKSPACE_ID) throw new Error("A solicitação do recibo pertence a outro ambiente financeiro.");
      assertGeneratedReceiptPaymentTarget(pending, expense?.data(), pending.id);
    }
    if (!pending.beneficiarySnapshot.documentHash
      && pending.beneficiarySnapshot.identityKind !== "operator_declared_person") {
      const refreshedSnapshot = createBeneficiarySnapshot(beneficiary, pending.beneficiarySnapshot.resolvedAt);
      if (refreshedSnapshot.documentHash) {
        pending.beneficiarySnapshot = {
          ...pending.beneficiarySnapshot,
          documentHash: refreshedSnapshot.documentHash,
        };
        await paymentRequestRef(id).set({ beneficiarySnapshot: pending.beneficiarySnapshot }, { merge: true });
      }
    }
    if (pending.sourceType === "expense_supplier_pix" && pending.scheduledFor
      && (!isValidIsoDate(pending.scheduledFor) || pending.scheduledFor < todayInBelem())) {
      throw new Error("A data programada do Pix passou; prepare nova solicitação.");
    }
    if (isSalaryReplacement(pending)) {
      if (actor === "system") throw paymentRequestError("Salário exige envio humano autorizado.");
      await beginSalaryReplacementBankDispatch(pending, submissionEventId, actor.workspaceId);
    }
    if (restoreBeforeBank) bankCallStarted = true;
    const result = await sendPix({
      idempotencyKey: pending.idempotencyKey,
      amount: pending.amount,
      description: pending.description,
      beneficiary,
      scheduledFor: pending.scheduledFor,
    });
    const interRequestId = String(result.codigoSolicitacao ?? "");
    if (!interRequestId) throw new Error("O Banco Inter não retornou o código da solicitação.");
    if (pending.sourceType === "expense_supplier_pix" && pending.scheduledFor
      && result.dataPagamento?.slice(0, 10) !== pending.scheduledFor) {
      throw new Error("O banco retornou data diferente do agendamento; conferir a ordem antes de qualquer nova tentativa.");
    }
    const bankScheduledFor = pending.sourceType === "salary" ? observedPixPaymentDate(result.dataPagamento) : null;
    const paymentDate = pending.sourceType === "salary" ? bankScheduledFor : result.dataPagamento;
    const approval = String(result.tipoRetorno ?? "").toUpperCase() === "APROVACAO";
    const next = approval
      ? "awaiting_bank_approval"
      : paymentDate && paymentDate > todayInBelem()
        ? "scheduled"
        : "processing";
    const submittedAt = new Date().toISOString();
    const observation = planBankStatusObservation({
      current: pending,
      nextStatus: next,
      rawBankStatus: result.tipoRetorno,
      observedAt: submittedAt,
      scheduledFor: pending.sourceType === "salary" ? bankScheduledFor : result.dataPagamento ?? pending.scheduledFor,
    });
    const requestPatch = {
      status: next,
      updatedAt: submittedAt,
      interRequestId,
      submittedAt,
      ...(pending.sourceType === "salary" ? { bankScheduledFor } : {}),
      ...(isSalaryReplacement(pending) ? { lastError: null } : {}),
      ...observation.patch,
    };
    const requestRef = paymentRequestRef(id);
    const eventId = randomUUID();
    const request = await financialDbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(requestRef);
      if (!snapshot.exists || (isSalaryReplacement(pending)
        ? !ownsSalaryReplacementDispatch(snapshot, submissionEventId) : snapshot.get("status") !== "submitting")) {
        throw new Error("A solicitação mudou enquanto o Banco Inter processava o envio.");
      }
      transaction.set(requestRef, requestPatch, { merge: true });
      transaction.set(requestRef.collection("events").doc(eventId), {
        type: approval ? "BANK_APPROVAL_REQUIRED" : "INTER_SUBMISSION_ACCEPTED",
        at: submittedAt,
        actorId: actor === "system" ? "system" : actor.uid,
        actorEmail: actor === "system" ? null : actor.email ?? null,
        interRequestId,
        bankReturnType: result.tipoRetorno ?? null,
        ...(pending.sourceType === "salary" ? { bankScheduledFor } : {}),
      });
      return { ...pending, ...requestPatch } as BankPaymentRequest;
    });
    return request;
  } catch (error) {
    // The Inter client gets its OAuth token before making the Pix POST.
    const supplierPixAuthenticationFailed = pending.sourceType === "expense_supplier_pix"
      && bankCallStarted && error instanceof InterApiError && error.operation === "oauth-token";
    if (restoreBeforeBank && (!bankCallStarted || supplierPixAuthenticationFailed)) {
      const at = new Date().toISOString();
      const restored = await financialDbAdmin.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(requestRef);
        if (!snapshot.exists || snapshot.get("status") !== "submitting"
          || snapshot.get("submissionReservationId") !== submissionEventId
          || snapshot.get("submissionStartedAt") !== submissionStartedAt
          || snapshot.get("updatedAt") !== submissionStartedAt
          || snapshot.get("submissionAttemptCount") !== paymentSubmissionAttemptCount(prior) + 1
          || snapshot.get("interRequestId")) {
          throw new Error("A reserva do pagamento mudou; confira o estado antes de tentar novamente.");
        }
        transaction.update(requestRef, {
          status: prior.status,
          lastError: prior.lastError ?? FieldValue.delete(),
          submissionStartedAt: prior.submissionStartedAt ?? FieldValue.delete(),
          submissionAttemptCount: prior.submissionAttemptCount ?? FieldValue.delete(),
          submissionReservationId: FieldValue.delete(),
          ...(requireClearBoleto ? { duplicateCheck: prior.duplicateCheck ?? FieldValue.delete() } : {}),
          updatedAt: at,
        });
        const restored = { ...pending, status: prior.status, updatedAt: at };
        if (requireClearBoleto) enqueueExpenseBoletoInboxProjection(transaction, restored, at);
        transaction.create(requestRef.collection("events").doc(), {
          type: requireClearBoleto ? "MOBILE_BOLETO_BANK_CHECK_BLOCKED_BEFORE_SUBMISSION"
            : supplierPixAuthenticationFailed ? "SUPPLIER_PIX_OAUTH_FAILED_BEFORE_SUBMISSION"
            : isSalaryReplacement(pending) ? "LOCAL_SALARY_PIX_VALIDATION_BLOCKED_BEFORE_INTER"
            : pending.sourceType === "expense_supplier_pix" ? "LOCAL_SUPPLIER_PIX_VALIDATION_BLOCKED_BEFORE_INTER"
              : "LOCAL_RECEIPT_VALIDATION_BLOCKED_BEFORE_INTER",
          at,
          actorId: actor === "system" ? "system" : actor.uid,
          actorEmail: actor === "system" ? null : actor.email ?? null,
          reservationId: submissionEventId,
        });
        return restored;
      });
      if (requireClearBoleto) await projectExpenseBoletoInboxAfterCommit(restored);
      throw error;
    }
    const lastError = safeInterPaymentError(error);
    const failedAt = new Date().toISOString();
    await financialDbAdmin.runTransaction(async (transaction) => {
      const requestRef = paymentRequestRef(id);
      const snapshot = await transaction.get(requestRef);
      if (!snapshot.exists || (isSalaryReplacement(pending)
        ? !ownsSalaryReplacementDispatch(snapshot, submissionEventId) : snapshot.get("status") !== "submitting")) {
        throw new Error("A solicitação mudou enquanto a falha bancária era registrada.");
      }
      const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
      const messageRef = current.sourceType === "financial_inbox"
        ? financialDbAdmin.collection("financialInboxMessages").doc(current.sourceId)
        : null;
      const messageSnapshot = messageRef ? await transaction.get(messageRef) : null;
      const failedRequest = { ...current, status: "failed" as const, lastError, updatedAt: failedAt };
      transaction.set(requestRef, { status: "failed", lastError, updatedAt: failedAt }, { merge: true });
      enqueueExpenseBoletoInboxProjection(transaction, failedRequest, failedAt);
      transaction.set(requestRef.collection("events").doc(), {
        type: "INTER_SUBMISSION_FAILED",
        at: failedAt,
        actorId: actor === "system" ? "system" : actor.uid,
        actorEmail: actor === "system" ? null : actor.email ?? null,
        code: lastError.code,
        responseDetails: lastError.details ?? null,
      });
      if (messageRef && messageSnapshot?.exists) {
        const plan = planFinancialInboxPaymentProjection({
          message: { id: messageSnapshot.id, ...messageSnapshot.data() } as FinancialInboxMessage,
          request: failedRequest,
          observedAt: failedAt,
        });
        transaction.set(messageRef, plan.patch, { merge: true });
        transaction.set(messageRef.collection("events").doc(), {
          type: "BANK_PAYMENT_ACTION_REQUIRED",
          at: failedAt,
          actorId: "system:financial-inbox",
          paymentRequestId: id,
          reasonCode: lastError.code,
        });
      }
    });
    await projectExpenseBoletoInboxAfterCommit(pending);
    throw new Error(lastError.safeMessage);
  }
}

/** Internal post-payment projection. Replaying a paid salary must not rewrite its proof or create another payment. */
export async function completeSource(request: BankPaymentRequest) {
  if (request.sourceType === "aso") {
    await hrDbAdmin.collection("onboardingProcesses").doc(request.sourceId).set({
      asoWorkflow: { paymentRequestId: request.id, paymentStatus: "paid", paymentProofStoragePath: request.proofStoragePath, paymentConfirmedAt: request.paidAt },
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    return;
  }
  if (request.sourceType === "termination") {
    await hrDbAdmin.collection("terminationProcesses").doc(request.sourceId).set({
      payment: {
        status: "paid",
        requestId: request.id,
        amount: request.amount,
        paidAt: request.paidAt ?? null,
        proofStoragePath: request.proofStoragePath ?? null,
        maskedDestination: request.beneficiarySnapshot?.maskedPaymentDestination ?? "Destino protegido",
        lastError: null,
      },
      lastActivityAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    return;
  }
  if (request.sourceType === "vacation") {
    const { completeVacationPayment } = await import("@/features/hr/vacations/payment-completion.server");
    await completeVacationPayment({
      vacationId: request.sourceId,
      paymentRequestId: request.id,
      amount: request.amount,
      paidAt: request.paidAt ?? new Date().toISOString(),
      proofStoragePath: request.proofStoragePath ?? null,
    });
  }
  if (request.sourceType === "purchase_order") {
    const now = new Date().toISOString();
    await Promise.all([
      dbAdmin.collection("purchase_orders").doc(request.sourceId).set({
        paymentStatus: "paid",
        paymentRequestId: request.id,
        paidAt: request.paidAt ?? null,
        updatedAt: now,
      }, { merge: true }),
      dbAdmin.collection("purchase_financials")
        .where("purchaseOrderId", "==", request.sourceId)
        .limit(10)
        .get()
        .then((snapshot) => Promise.all(snapshot.docs.map((document) => document.ref.set({
          status: "paid",
          paymentRequestId: request.id,
          paidAt: request.paidAt ?? null,
          updatedAt: now,
        }, { merge: true })))).then(() => undefined),
    ]);
  }
  if (request.expenseId) {
    const now = new Date().toISOString();
    const paymentMethodLabel = request.paymentRail === "barcode" ? "Boleto Banco Inter" : "Pix Banco Inter";
    const expenseRef = financialDbAdmin.collection("expenses").doc(request.expenseId);
    const paymentRef = financialDbAdmin.collection("payments").doc(`inter_${request.id}`);
    const transactionRef = financialDbAdmin.collection("transactions").doc(`inter_${request.id}`);
    await financialDbAdmin.runTransaction(async (transaction) => {
      const [expense, priorPayment, priorTransaction] = await Promise.all([
        transaction.get(expenseRef), transaction.get(paymentRef), transaction.get(transactionRef),
      ]);
      if (!expense.exists) throw paymentRequestError("A despesa vinculada à solicitação não foi encontrada.");
      const settlementContext = isSalaryReplacement(request) ? { requestId: request.id, reservationId: request.submissionReservationId }
        : request.sourceType === "expense_supplier_pix" && request.installmentNumber != null ? "supplier_installment_pix" : undefined;
      assertExpenseAllowsNewPayment(expense.data()!, settlementContext);
      const expenseData = expense.data()!;
      const installments = Array.isArray(expenseData.installments) ? expenseData.installments : [];
      if (request.sourceType === "salary") {
        if (!request.expenseId || request.sourceId !== request.expenseId
          || request.beneficiaryReference?.sourceType !== "employee")
          throw paymentRequestError("Origem salarial não corresponde à despesa e ao empregado.");
        const proofPath = `financial/payment-proofs/${request.id}/comprovante-pagamento.pdf`;
        if (request.proofStoragePath !== proofPath || !/^[a-f0-9]{64}$/.test(request.proofSha256 ?? "")
          || !/^[1-9][0-9]*$/.test(request.proofGeneration ?? "")
          || !request.paidAt || !Number.isFinite(Date.parse(request.paidAt)))
          throw paymentRequestError("Comprovante salarial sem hash e versão comprovados.");
        if (priorPayment.exists || priorTransaction.exists) {
          if (!priorPayment.exists || !priorTransaction.exists || expenseData.status !== "paid"
            || expenseData.workspaceId !== (request.workspaceId ?? WORKSPACE_ID)
            || expenseData.provisionType !== "actual" || expenseData.payrollEarningType !== "salary"
            || expenseData.employeeId !== request.beneficiaryReference.sourceId
            || expenseData.description !== request.description
            || expenseData.paidAt !== request.paidAt
            || Math.round(Number(expenseData.totalValue) * 100) !== Math.round(request.amount * 100)
            || expenseData.paymentRequestId !== request.id || expenseData.paymentProofStoragePath !== proofPath
            || expenseData.paymentProofSha256 !== request.proofSha256
            || String(expenseData.paymentProofGeneration ?? "") !== request.proofGeneration
            || priorPayment.get("workspaceId") !== (request.workspaceId ?? WORKSPACE_ID)
            || priorTransaction.get("workspaceId") !== (request.workspaceId ?? WORKSPACE_ID)
            || priorPayment.get("paymentRequestId") !== request.id || priorTransaction.get("paymentRequestId") !== request.id
            || priorPayment.get("expenseId") !== request.expenseId || priorTransaction.get("expenseId") !== request.expenseId
            || priorPayment.get("installmentNumber") !== null || priorTransaction.get("installmentNumber") !== null
            || priorPayment.get("paidAt") !== request.paidAt || priorTransaction.get("date") !== request.paidAt
            || priorPayment.get("paymentMethodLabel") !== paymentMethodLabel
            || priorTransaction.get("paymentMethodLabel") !== paymentMethodLabel
            || priorPayment.get("proofStoragePath") !== proofPath || priorTransaction.get("proofStoragePath") !== proofPath
            || priorPayment.get("proofSha256") !== request.proofSha256
            || priorTransaction.get("proofSha256") !== request.proofSha256
            || String(priorPayment.get("proofGeneration") ?? "") !== request.proofGeneration
            || String(priorTransaction.get("proofGeneration") ?? "") !== request.proofGeneration
            || priorPayment.get("createdBy") !== "bank-reconciliation"
            || priorTransaction.get("createdBy") !== "bank-reconciliation"
            || priorTransaction.get("type") !== "expense" || priorTransaction.get("description") !== request.description
            || Math.round(Number(priorPayment.get("totalPaid")) * 100) !== Math.round(request.amount * 100)
            || Math.round(Number(priorTransaction.get("amount")) * 100) !== Math.round(request.amount * 100))
            throw paymentRequestError("Projeção salarial anterior incompleta ou divergente.");
          return;
        }
        if (expenseData.status !== "pending" || expenseData.paymentRequestId !== request.id)
          throw paymentRequestError("Despesa salarial mudou antes da projeção da baixa.");
      }
      const multiPix = request.sourceType === "expense_supplier_pix" && request.installmentNumber != null;
      if (request.sourceType === "expense_supplier_pix") {
        assertDeclaredSupplierPixSource(request, expenseData, false);
      }
      if (multiPix) {
        const numbers = installments.map((item: Record<string, unknown>) => item.number);
        const target = installments.find((item: Record<string, unknown>) => item.number === request.installmentNumber);
        const cents = (value: unknown) => Math.round(Number(value) * 100);
        if (expenseData.workspaceId !== request.workspaceId || expenseData.paymentMethod !== "installments"
          || installments.length < 2
          || !request.supplierPixSourceFingerprint
          || supplierPixSourceFingerprint(expenseData) !== request.supplierPixSourceFingerprint
          || expenseData.supplierPixInstallmentLock?.version !== 1
          || expenseData.supplierPixInstallmentLock.sourceFingerprint !== request.supplierPixSourceFingerprint
          || expenseData.paymentRequestId || expenseData.linkedBankTransactionId
          || !Number.isSafeInteger(request.installmentNumber) || numbers.length !== new Set(numbers).size
          || !target || target.paymentRequestId !== request.id || cents(target.value) !== cents(request.amount)
          || installments.some((item: Record<string, unknown>) => !Number.isSafeInteger(item.number)
            || !Number.isFinite(cents(item.value)) || cents(item.value) <= 0)
          || installments.reduce((sum: number, item: Record<string, unknown>) => sum + cents(item.value), 0) !== cents(expenseData.totalValue)) {
          throw paymentRequestError("A parcela ou a despesa mudou antes da baixa Pix.");
        }
        if (priorPayment.exists || priorTransaction.exists) {
          if (!priorPayment.exists || !priorTransaction.exists || target.status !== "paid"
            || priorPayment.get("paymentRequestId") !== request.id || priorTransaction.get("paymentRequestId") !== request.id
            || priorPayment.get("installmentNumber") !== request.installmentNumber
            || priorTransaction.get("installmentNumber") !== request.installmentNumber
            || priorPayment.get("expenseId") !== request.expenseId || priorTransaction.get("expenseId") !== request.expenseId
            || cents(priorPayment.get("totalPaid")) !== cents(request.amount)
            || cents(priorTransaction.get("amount")) !== cents(request.amount)) {
            throw paymentRequestError("A baixa Pix anterior está incompleta ou diverge da parcela.");
          }
          return;
        }
        if (expenseData.paidAt || expenseData.status !== "pending" || target.status !== "pending" || target.paidAt || target.linkedBankTransactionId
          || installments.some((item: Record<string, unknown>) => item.number !== request.installmentNumber
            && item.status === "paid" && !item.paidAt)) {
          throw paymentRequestError("A parcela Pix já foi liquidada ou diverge da despesa.");
        }
      }
      transaction.set(paymentRef, {
        workspaceId: request.workspaceId ?? WORKSPACE_ID,
        expenseId: request.expenseId, installmentNumber: request.installmentNumber ?? null, paymentRequestId: request.id, paidAt: request.paidAt,
        totalPaid: request.amount, paymentMethodLabel, proofStoragePath: request.proofStoragePath,
        ...(request.sourceType === "salary" ? { proofSha256: request.proofSha256, proofGeneration: request.proofGeneration } : {}),
        createdAt: now, createdBy: "bank-reconciliation",
      }, { merge: false });
      const isInstallmentBoleto = (request.sourceType === "expense_boleto" || request.sourceType === "expense_supplier_pix")
        && installments.length > 1 && request.installmentNumber != null;
      const supplierPixNote = request.sourceType === "expense_supplier_pix" && request.proofStoragePath && request.interRequestId
        ? `Pix Banco Inter confirmado em ${String(request.paidAt).slice(0, 10)}${request.supplierPixConfirmation ? ` (competência ${request.supplierPixConfirmation.competenceMonth})` : ""}. Referência ${request.interRequestId}. Comprovante anexado.`
        : null;
      const notes = typeof expenseData.notes === "string" ? expenseData.notes : "";
      const supplierPixProof = supplierPixNote ? {
        ...(isInstallmentBoleto ? {} : { paymentProofStoragePath: request.proofStoragePath }),
        notes: notes.includes(supplierPixNote) ? notes : [notes, supplierPixNote].filter(Boolean).join("\n"),
      } : {};
      const isSingleInstallmentPix = installments.length === 1
        && (request.sourceType === "consultancy_provision" || request.sourceType === "expense_supplier_pix");
      if (isInstallmentBoleto || isSingleInstallmentPix) {
        const nextInstallments = installments.map((item: Record<string, unknown>, index: number) => isSingleInstallmentPix || Number(item.number ?? index + 1) === request.installmentNumber
          ? { ...item, status: "paid", paidAt: request.paidAt, paymentRequestId: request.id, paymentProofStoragePath: request.proofStoragePath ?? null }
          : item);
        const allPaid = nextInstallments.every((item: Record<string, unknown>) => item.status === "paid" || Boolean(item.paidAt));
        transaction.set(expenseRef, {
          installments: nextInstallments,
          ...supplierPixProof,
          status: allPaid ? "paid" : expenseData.status,
          ...(allPaid ? { paidAt: request.paidAt } : {}),
          updatedAt: now,
        }, { merge: true });
      } else {
        transaction.set(expenseRef, { status: "paid", paidAt: request.paidAt, paymentRequestId: request.id, paymentProofStoragePath: request.proofStoragePath,
          ...(isSalaryReplacement(request) ? { salaryPixDispatch: FieldValue.delete() } : {}),
          ...(request.proofSha256 && request.proofGeneration
            ? { paymentProofSha256: request.proofSha256, paymentProofGeneration: request.proofGeneration } : {}),
          ...supplierPixProof, updatedAt: now }, { merge: true });
      }
      transaction.set(transactionRef, {
        type: "expense", expenseId: request.expenseId, installmentNumber: request.installmentNumber ?? null, paymentRequestId: request.id,
        description: request.description, amount: request.amount, date: request.paidAt,
        paymentMethodLabel,
        ...(request.sourceType === "salary" ? { workspaceId: request.workspaceId ?? WORKSPACE_ID,
          proofStoragePath: request.proofStoragePath,
          proofSha256: request.proofSha256, proofGeneration: request.proofGeneration } : {}),
        createdAt: now, createdBy: "bank-reconciliation",
      }, { merge: false });
    });
  }
  if (request.sourceType === "generated_receipt") {
    await financialDbAdmin.collection("generatedReceipts").doc(request.sourceId).set({ status: "paid", paidAt: request.paidAt, paymentRequestId: request.id, paymentProofStoragePath: request.proofStoragePath, updatedAt: new Date().toISOString() }, { merge: true });
  }
  if (request.sourceType === "document_receipt") {
    await projectDocumentReceiptPaid(dbAdmin, { documentId: request.sourceId, requestId: request.id, paidAt: request.paidAt, pdfHash: request.receiptPdfContentHash });
  }
}

async function attachFinancialInboxProof(request: BankPaymentRequest) {
  if ((request.paymentRail !== "barcode" && request.paymentRail !== "pix_copy_paste") || !request.proofStoragePath) return;
  const now = new Date().toISOString();
  if (request.expenseId && !(request.sourceType === "expense_boleto" && request.installmentNumber != null)) {
    const expenseRef = financialDbAdmin.collection("expenses").doc(request.expenseId);
    await financialDbAdmin.runTransaction(async transaction => {
      const expense = await transaction.get(expenseRef);
      if (!expense.exists) throw paymentRequestError("Despesa do comprovante indisponível.");
      assertExpenseAllowsNewPayment(expense.data()!);
      if (request.sourceType === "financial_inbox") transaction.set(financialDbAdmin.collection("financialInboxMessages").doc(request.sourceId), {
        paymentProofStoragePath: request.proofStoragePath, updatedAt: now,
      }, { merge: true });
      transaction.set(expenseRef, { paymentProofStoragePath: request.proofStoragePath, updatedAt: now }, { merge: true });
    });
    return;
  }
  const batch = financialDbAdmin.batch();
  if (request.sourceType === "financial_inbox") batch.set(financialDbAdmin.collection("financialInboxMessages").doc(request.sourceId), {
    paymentProofStoragePath: request.proofStoragePath,
    updatedAt: now,
  }, { merge: true });
  await batch.commit();
}

// O endpoint tem timeout operacional de cinco minutos. A trava dura o dobro
// para que uma nova execução não assuma o trabalho antes da anterior terminar.
const POST_PAYMENT_LEASE_MS = 10 * 60_000;

async function claimPostPaymentProcessing(id: string) {
  const leaseId = randomUUID();
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + POST_PAYMENT_LEASE_MS).toISOString();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const ref = paymentRequestRef(id);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    if (current.status !== "paid" || current.postPaymentProcessingStatus === "completed") return null;
    const currentLease = current.postPaymentProcessingLeaseUntil
      ? new Date(current.postPaymentProcessingLeaseUntil)
      : null;
    if (currentLease && !Number.isNaN(currentLease.getTime()) && currentLease > now) return null;
    const attemptCount = (current.postPaymentProcessingAttemptCount ?? 0) + 1;
    const patch = {
      postPaymentProcessingStatus: "pending" as const,
      postPaymentProcessingAttemptCount: attemptCount,
      postPaymentProcessingLeaseId: leaseId,
      postPaymentProcessingLeaseUntil: leaseUntil,
      nextPostPaymentAttemptAt: leaseUntil,
      updatedAt: now.toISOString(),
    };
    transaction.set(ref, patch, { merge: true });
    return { leaseId, request: { ...current, ...patch } as BankPaymentRequest };
  });
}

async function releasePostPaymentProcessingAfterFailure(
  id: string,
  leaseId: string,
  attemptCount: number,
  error: unknown,
) {
  const now = new Date();
  const delayMinutes = Math.min(360, 5 * (2 ** Math.min(Math.max(attemptCount - 1, 0), 6)));
  const nextAttemptAt = new Date(now.getTime() + delayMinutes * 60_000).toISOString();
  const safeError = safeInterPaymentError(error, now.toISOString());
  await financialDbAdmin.runTransaction(async (transaction) => {
    const ref = paymentRequestRef(id);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get("postPaymentProcessingLeaseId") !== leaseId) return;
    transaction.set(ref, {
      postPaymentProcessingStatus: "pending",
      postPaymentProcessingLeaseId: null,
      postPaymentProcessingLeaseUntil: null,
      nextPostPaymentAttemptAt: nextAttemptAt,
      lastPostPaymentError: safeError,
      updatedAt: now.toISOString(),
    }, { merge: true });
  });
}

async function completePostPaymentProcessingLease(
  current: BankPaymentRequest,
  leaseId: string,
) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const ref = paymentRequestRef(current.id);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get("postPaymentProcessingLeaseId") !== leaseId) {
      throw new Error("A trava do pós-pagamento expirou antes da conclusão.");
    }
    const updatedAt = new Date().toISOString();
    const patch = {
      postPaymentProcessingStatus: "completed" as const,
      postPaymentProcessingLeaseId: null,
      postPaymentProcessingLeaseUntil: null,
      nextPostPaymentAttemptAt: null,
      lastPostPaymentError: null,
      updatedAt,
    };
    transaction.set(ref, patch, { merge: true });
    return { ...current, ...patch } as BankPaymentRequest;
  });
}

async function persistPostPaymentStep(params: {
  current: BankPaymentRequest;
  leaseId: string;
  patch: Record<string, unknown>;
  eventId: string;
  eventType: string;
  eventData?: Record<string, unknown>;
}) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const ref = paymentRequestRef(params.current.id);
    const snapshot = await transaction.get(ref);
    if (
      !snapshot.exists
      || snapshot.get("status") !== "paid"
      || snapshot.get("postPaymentProcessingLeaseId") !== params.leaseId
    ) {
      throw new Error("A trava do pós-pagamento não está mais válida.");
    }
    const updatedAt = new Date().toISOString();
    transaction.set(ref, { ...params.patch, updatedAt }, { merge: true });
    transaction.set(ref.collection("events").doc(params.eventId), {
      type: params.eventType,
      at: updatedAt,
      actorId: "system",
      actorEmail: null,
      ...params.eventData,
    }, { merge: true });
    return {
      ...params.current,
      ...snapshot.data(),
      ...params.patch,
      updatedAt,
    } as BankPaymentRequest;
  });
}

async function finishPaidPaymentRequest(request: BankPaymentRequest) {
  request = await revalidatePaidPaymentBeneficiary(request);
  if (
    request.postPaymentProcessingStatus === "completed"
    && request.proofStoragePath
    && request.sourceCompletedAt
  ) return request;
  const claim = await claimPostPaymentProcessing(request.id);
  if (!claim) return request;
  let current = claim.request;
  try {
    if (!current.proofStoragePath) {
      const proof = await createAndStoreConfirmedPaymentProof(current);
      current = await persistPostPaymentStep({
        current,
        leaseId: claim.leaseId,
        patch: proof,
        eventId: "post-payment-proof-stored-v1",
        eventType: "PAYMENT_PROOF_STORED",
        eventData: proof,
      });
    }
    if (current.paymentRail === "barcode") {
      await attachFinancialInboxProof(current);
    } else if (!current.sourceCompletedAt) {
      await completeSource(current);
    }
    if (!current.sourceCompletedAt) {
      const sourceCompletedAt = new Date().toISOString();
      current = await persistPostPaymentStep({
        current,
        leaseId: claim.leaseId,
        patch: { sourceCompletedAt },
        eventId: "post-payment-source-completed-v1",
        eventType: "SOURCE_COMPLETED_AFTER_PAYMENT",
        eventData: {
          sourceType: current.sourceType,
          sourceId: current.sourceId,
        },
      });
    }
    current = await completePostPaymentProcessingLease(current, claim.leaseId);
    return current;
  } catch (error) {
    await releasePostPaymentProcessingAfterFailure(
      current.id,
      claim.leaseId,
      current.postPaymentProcessingAttemptCount ?? 1,
      error,
    );
    throw error;
  }
}

export async function deferBankStatusRefreshAfterFailure(id: string, now = new Date()) {
  await financialDbAdmin.runTransaction(async (transaction) => {
    const ref = paymentRequestRef(id);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return;
    const status = snapshot.get("status") as BankPaymentRequestStatus;
    if (!["awaiting_bank_approval", "scheduled", "processing", "awaiting_statement"].includes(status)) return;
    const failureCount = (Number(snapshot.get("bankStatusPollFailureCount")) || 0) + 1;
    const delayMinutes = Math.min(60, 5 * (2 ** Math.min(failureCount, 3)));
    transaction.set(ref, {
      bankStatusPollFailureCount: failureCount,
      nextBankStatusCheckAt: new Date(now.getTime() + delayMinutes * 60_000).toISOString(),
      updatedAt: now.toISOString(),
    }, { merge: true });
  });
}

export async function markStalePaymentSubmissionForReview(
  id: string,
  staleBefore: Date,
) {
  const eventId = randomUUID();
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const ref = paymentRequestRef(id);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get("status") !== "submitting") return null;
    const startedAt = new Date(String(snapshot.get("submissionStartedAt") || snapshot.get("updatedAt") || ""));
    if (Number.isNaN(startedAt.getTime()) || startedAt > staleBefore) return null;
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    const occurredAt = new Date().toISOString();
    const lastError = {
      code: "INTER_SUBMISSION_RESULT_UNKNOWN",
      safeMessage: isSalaryReplacement(current)
        ? "O resultado do envio salarial ainda não foi confirmado. Confira a ordem no Inter antes de qualquer nova tentativa."
        : "O envio ao banco foi interrompido antes da confirmação interna. Revise a solicitação; um novo envio usará a mesma chave idempotente ou recuperará o boleto no Inter.",
      occurredAt,
    };
    const messageRef = current.sourceType === "financial_inbox"
      ? financialDbAdmin.collection("financialInboxMessages").doc(current.sourceId)
      : null;
    const messageSnapshot = messageRef ? await transaction.get(messageRef) : null;
    transaction.set(ref, {
      status: "failed",
      lastError,
      updatedAt: occurredAt,
    }, { merge: true });
    enqueueExpenseBoletoInboxProjection(transaction, current, occurredAt);
    transaction.set(ref.collection("events").doc(eventId), {
      type: "INTER_SUBMISSION_RESULT_UNKNOWN",
      at: occurredAt,
      actorId: "system",
      actorEmail: null,
    });
    if (messageRef && messageSnapshot?.exists) {
      const plan = planFinancialInboxPaymentProjection({
        message: { id: messageSnapshot.id, ...messageSnapshot.data() } as FinancialInboxMessage,
        request: { ...current, status: "failed", lastError, updatedAt: occurredAt } as BankPaymentRequest,
        observedAt: occurredAt,
      });
      transaction.set(messageRef, plan.patch, { merge: true });
      transaction.set(messageRef.collection("events").doc(), {
        type: "BANK_PAYMENT_ACTION_REQUIRED",
        at: occurredAt,
        actorId: "system:financial-inbox",
        paymentRequestId: id,
        reasonCode: lastError.code,
      });
    }
    return current;
  });
  if (!result) return null;
  await projectExpenseBoletoInboxAfterCommit(result);
  return { id, status: "failed" as const };
}

async function persistBarcodeBankObservation(params: {
  id: string;
  nextStatus: BankPaymentRequestStatus;
  rawBankStatus?: string | null;
  scheduledFor: string;
  bankAuthentication?: string | null;
  bankNsu?: string | null;
  bankNominalAmountCents?: number | null;
  bankSettlementAmountCents?: number | null;
  bankLateChargeAmountCents?: number;
  actor: PaymentActor | "system";
  observedAt: string;
}) {
  const eventId = randomUUID();
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const requestRef = paymentRequestRef(params.id);
    const snapshot = await transaction.get(requestRef);
    if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    if (
      (current.paymentRail !== "barcode" && current.paymentRail !== "pix_copy_paste")
      || !["awaiting_bank_approval", "scheduled", "processing", "awaiting_statement", "failed"].includes(current.status)
    ) return current;
    if (current.bankCancellation?.status === "pending" && inactiveInterBarcodeStatus(params.rawBankStatus)) return current;
    const documentSchedule = current.paymentRail === "pix_copy_paste"
      ? { scheduledFor: current.pixCopyPasteSnapshot.scheduledFor, dueDate: current.pixCopyPasteSnapshot.dueDate, lastDigits: null, pixPayloadHash: current.pixCopyPasteSnapshot.payloadHash }
      : { scheduledFor: current.barcodeSnapshot.scheduledFor, dueDate: current.barcodeSnapshot.dueDate, lastDigits: current.barcodeSnapshot.code.slice(-8), pixPayloadHash: null };
    const messageRef = current.sourceType === "financial_inbox"
      ? financialDbAdmin.collection("financialInboxMessages").doc(current.sourceId)
      : null;
    const messageSnapshot = messageRef ? await transaction.get(messageRef) : null;
    const observation = planBankStatusObservation({
      current,
      nextStatus: params.nextStatus,
      rawBankStatus: params.rawBankStatus,
      observedAt: params.observedAt,
      scheduledFor: params.scheduledFor,
    });
    const amountChanged = (
      params.bankNominalAmountCents != null
      && Math.round(Number(current.bankNominalAmount ?? -1) * 100) !== params.bankNominalAmountCents
    ) || (
      params.bankSettlementAmountCents != null
      && Math.round(Number(current.bankSettlementAmount ?? -1) * 100) !== params.bankSettlementAmountCents
    ) || (
      params.bankSettlementAmountCents != null
      && Math.round(Number(current.bankLateChargeAmount ?? 0) * 100) !== (params.bankLateChargeAmountCents ?? 0)
    );
    if (!observation.changed && !amountChanged) return current;
    const settlementKnown = params.bankSettlementAmountCents != null || current.bankSettlementAmount != null;
    const preserveStatementReview = current.statementReconciliationStatus === "divergent"
      && current.lastError?.code === "STATEMENT_BOLETO_DIVERGENCE";
    const patch = {
      status: params.nextStatus,
      updatedAt: params.observedAt,
      bankStatusPollFailureCount: 0,
      ...observation.patch,
      ...(params.bankNominalAmountCents != null
        ? { bankNominalAmount: params.bankNominalAmountCents / 100 }
        : {}),
      ...(params.bankSettlementAmountCents != null
        ? { bankSettlementAmount: params.bankSettlementAmountCents / 100 }
        : {}),
      ...(params.bankSettlementAmountCents != null
        ? { bankLateChargeAmount: (params.bankLateChargeAmountCents ?? 0) / 100 }
        : {}),
      ...(params.nextStatus === "awaiting_statement" && !preserveStatementReview ? { statementReconciliationStatus: "expected" as const } : {}),
      ...(params.nextStatus === "awaiting_statement" && !settlementKnown
        ? { nextBankStatusCheckAt: new Date(new Date(params.observedAt).getTime() + 5 * 60_000).toISOString() }
        : {}),
    };
    transaction.set(requestRef, patch, { merge: true });
    if (observation.statusChanged || observation.bankStatusChanged || amountChanged) {
      enqueueExpenseBoletoInboxProjection(transaction, current, params.observedAt);
      transaction.set(financialDbAdmin.collection("expectedBankDebits").doc(`request_${params.id}`), {
        workspaceId: current.workspaceId ?? WORKSPACE_ID,
        status: preserveStatementReview ? "review"
          : params.nextStatus === "awaiting_statement" ? "awaiting_statement"
          : ["rejected", "approval_expired"].includes(params.nextStatus)
            ? "cancelled"
            : "active",
        paymentRequestId: current.id,
        financialInboxMessageId: current.sourceType === "financial_inbox" ? current.sourceId : null,
        sourceType: current.sourceType,
        expenseId: current.expenseId ?? null,
        bankStatus: params.rawBankStatus ?? null,
        bankAuthentication: params.bankAuthentication ?? null,
        bankNsu: params.bankNsu ?? null,
        amountCents: expectedBarcodeDebitAmountCents({
          requestedAmount: current.amount,
          requestedSettlementAmount: current.requestedSettlementAmount,
          currentSettlementAmount: current.bankSettlementAmount,
          observedSettlementAmountCents: params.bankSettlementAmountCents,
        }),
        principalAmountCents: Math.round(current.amount * 100),
        expectedDate: documentSchedule.scheduledFor,
        dueDate: documentSchedule.dueDate,
        bankTransactionCode: current.interRequestId ?? null,
        barcodeLastDigits: documentSchedule.lastDigits,
        ...(documentSchedule.pixPayloadHash ? { pixPayloadHash: documentSchedule.pixPayloadHash } : {}),
        counterpartyName: current.sourceType === "financial_inbox"
          ? String(messageSnapshot?.get("classification.supplierName") || "").trim() || null
          : null,
        createdAt: current.submittedAt ?? current.createdAt,
        updatedAt: params.observedAt,
      }, { merge: true });
      if (messageRef && messageSnapshot?.exists) {
        const plan = planFinancialInboxPaymentProjection({
          message: { id: messageSnapshot.id, ...messageSnapshot.data() } as FinancialInboxMessage,
          request: { ...current, ...patch, status: params.nextStatus },
          observedAt: params.observedAt,
        });
        transaction.set(messageRef, plan.patch, { merge: true });
        if (plan.transition === "archive") transaction.set(messageRef.collection("events").doc(), {
          type: "MESSAGE_ARCHIVED_AFTER_FINANCIAL_HANDOFF",
          at: params.observedAt,
          actorId: "system:financial-inbox-handoff",
          paymentRequestId: current.id,
          interRequestId: current.interRequestId ?? null,
          previousStatus: messageSnapshot.get("status") ?? null,
        });
        if (plan.transition === "action_required") transaction.set(messageRef.collection("events").doc(), {
          type: "BANK_PAYMENT_ACTION_REQUIRED",
          at: params.observedAt,
          actorId: "system:financial-inbox",
          paymentRequestId: current.id,
          reasonCode: params.nextStatus,
        });
      }
    }
    if (observation.shouldWriteAuditEvent || amountChanged) {
      transaction.set(requestRef.collection("events").doc(eventId), {
        type: observation.approvalObserved
          ? "BANK_APPROVAL_OBSERVED"
          : amountChanged
            ? "BANK_SETTLEMENT_AMOUNT_OBSERVED"
            : "BANK_STATUS_RECONCILED",
        at: params.observedAt,
        actorId: params.actor === "system" ? "system" : params.actor.uid,
        actorEmail: params.actor === "system" ? null : params.actor.email ?? null,
        bankStatus: params.rawBankStatus ?? null,
        status: params.nextStatus,
        observedAt: params.observedAt,
        ...(params.bankSettlementAmountCents != null
          ? { settlementAmountCents: params.bankSettlementAmountCents }
          : {}),
        ...(params.bankSettlementAmountCents != null
          ? { lateChargeAmountCents: params.bankLateChargeAmountCents ?? 0 }
          : {}),
        ...(observation.schedulingObserved ? { scheduledFor: params.scheduledFor } : {}),
      });
    }
    return { ...current, ...patch } as BankPaymentRequest;
  });
  await projectExpenseBoletoInboxAfterCommit(result);
  return result;
}

async function preflightUnidentifiedInboxBarcodeRequest(
  current: BankPaymentRequest,
  actor: PaymentActor | "system",
) {
  if (
    current.sourceType !== "financial_inbox"
    || current.paymentRail !== "barcode"
    || current.status !== "failed"
    || current.interRequestId
  ) return current;

  const preflight = barcodeBankPreflight({
    candidates: await findInterBarcodePaymentsByCode(current.barcodeSnapshot.code),
    requestedAmount: current.amount,
    dueDate: current.barcodeSnapshot.dueDate,
    scheduledFor: current.barcodeSnapshot.scheduledFor,
    beneficiaryDocument: current.barcodeSnapshot.beneficiaryDocument,
  });
  if (preflight.kind === "blocked") throw new Error(preflight.reason);
  const observedAt = new Date().toISOString();
  if (preflight.kind === "clear") {
    const eventId = randomUUID();
    return financialDbAdmin.runTransaction(async (transaction) => {
      const ref = paymentRequestRef(current.id);
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
      const latest = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
      if (latest.interRequestId || latest.status !== "failed") return latest;
      const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(latest.sourceId);
      const messageSnapshot = await transaction.get(messageRef);
      const bankPreflight = { checkedAt: observedAt, outcome: "clear" as const, bankTransactionCode: null };
      transaction.set(ref, { bankPreflight, updatedAt: observedAt }, { merge: true });
      transaction.set(ref.collection("events").doc(eventId), {
        type: "INTER_BANK_PREFLIGHT_CLEAR",
        at: observedAt,
        actorId: actor === "system" ? "system" : actor.uid,
        actorEmail: actor === "system" ? null : actor.email ?? null,
      });
      if (messageSnapshot.exists) {
        const plan = planFinancialInboxPaymentProjection({
          message: { id: messageSnapshot.id, ...messageSnapshot.data() } as FinancialInboxMessage,
          request: latest,
          observedAt,
        });
        transaction.set(messageRef, plan.patch, { merge: true });
        transaction.set(messageRef.collection("events").doc("payment-failure-projection-v1"), {
          type: "BANK_PAYMENT_ACTION_REQUIRED",
          at: observedAt,
          actorId: "system:financial-inbox",
          paymentRequestId: latest.id,
          reasonCode: latest.lastError?.code ?? "PAYMENT_REQUEST_FAILED",
        }, { merge: true });
      }
      return { ...latest, bankPreflight, updatedAt: observedAt } as BankPaymentRequest;
    });
  }
  const { payment: candidate, bankTransactionCode } = preflight;
  const eventId = randomUUID();
  await financialDbAdmin.runTransaction(async (transaction) => {
    const ref = paymentRequestRef(current.id);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
    const latest = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    if (latest.interRequestId && latest.interRequestId !== bankTransactionCode) {
      throw new Error("A solicitação passou a apontar para outra transação bancária. Atualize antes de continuar.");
    }
    if (latest.status !== "failed" && !latest.interRequestId) {
      throw new Error("A solicitação mudou durante a consulta ao banco. Atualize antes de continuar.");
    }
    const bankPreflight = {
      checkedAt: observedAt,
      outcome: "existing_recovered" as const,
      bankTransactionCode,
    };
    transaction.set(ref, {
      interRequestId: bankTransactionCode,
      submittedAt: latest.submittedAt ?? candidate.dataInclusao ?? observedAt,
      bankScheduledFor: candidate.dataPagamento?.slice(0, 10) ?? null,
      bankPreflight,
      updatedAt: observedAt,
    }, { merge: true });
    transaction.set(ref.collection("events").doc(eventId), {
      type: "INTER_BANK_PAYMENT_RECOVERED",
      at: observedAt,
      actorId: actor === "system" ? "system" : actor.uid,
      actorEmail: actor === "system" ? null : actor.email ?? null,
      interRequestId: bankTransactionCode,
      bankStatus: candidate.statusPagamento ?? null,
    });
  });
  return getPaymentRequest(current.id);
}

async function persistPixBankObservation(params: {
  id: string;
  nextStatus: BankPaymentRequestStatus;
  rawBankStatus: string;
  scheduledFor?: string | null;
  endToEndId?: string | null;
  paidAt?: string | null;
  actor: PaymentActor | "system";
  observedAt: string;
  beneficiaryVerificationStatus?: "verified" | "unavailable";
  beneficiaryVerificationWarning?: string | null;
}) {
  const eventId = randomUUID();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const requestRef = paymentRequestRef(params.id);
    const snapshot = await transaction.get(requestRef);
    if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    if (
      current.paymentRail === "barcode"
      || !["awaiting_bank_approval", "scheduled", "processing", "failed", "rejected", "approval_expired"].includes(current.status)
    ) return current;
    const observation = planBankStatusObservation({
      current,
      nextStatus: params.nextStatus,
      rawBankStatus: params.rawBankStatus,
      observedAt: params.observedAt,
      scheduledFor: current.sourceType === "salary" ? observedPixPaymentDate(current.bankScheduledFor) : params.scheduledFor,
    });
    const patch: Record<string, unknown> = { ...observation.patch };
    if ((current.bankStatusPollFailureCount ?? 0) !== 0) patch.bankStatusPollFailureCount = 0;
    if ((current.endToEndId ?? null) !== (params.endToEndId ?? null)) {
      patch.endToEndId = params.endToEndId ?? null;
    }
    if (params.nextStatus === "paid") {
      patch.paidAt = params.paidAt ?? params.observedAt;
      patch.postPaymentProcessingStatus = "pending";
      patch.nextPostPaymentAttemptAt = params.observedAt;
      patch.beneficiaryVerificationStatus = params.beneficiaryVerificationStatus ?? "unavailable";
      patch.beneficiaryVerificationWarning = params.beneficiaryVerificationWarning ?? null;
      patch.beneficiaryVerificationObservedAt = params.observedAt;
      // A prior false divergence caused by a masked document must not survive a
      // later successful bank observation. A complete mismatch is blocked
      // before this function is called.
      patch.bankReconciliationDivergenceField = null;
      patch.statementReconciliationStatus = "not_expected";
      patch.lastError = null;
    }
    if (!observation.changed && Object.keys(patch).length === 0) return current;
    const updatedAt = params.observedAt;
    if (isSalaryReplacement(current) && current.expenseId && current.interRequestId && !current.paidAt
      && params.nextStatus === "rejected" && isInterPixCancelled(params.rawBankStatus)) {
      const expenseRef = financialDbAdmin.collection("expenses").doc(current.expenseId);
      const expense = await transaction.get(expenseRef);
      if (expense.get("paymentRequestId") === current.id && expense.get("salaryPixDispatch.requestId") === current.id
        && current.submissionReservationId && expense.get("salaryPixDispatch.reservationId") === current.submissionReservationId) {
        transaction.update(expenseRef, { salaryPixDispatch: FieldValue.delete(), updatedAt });
      }
    }
    transaction.set(requestRef, {
      status: params.nextStatus,
      updatedAt,
      ...patch,
    }, { merge: true });
    if (observation.shouldWriteAuditEvent) {
      transaction.set(requestRef.collection("events").doc(eventId), {
        type: observation.approvalObserved ? "BANK_APPROVAL_OBSERVED" : "BANK_STATUS_RECONCILED",
        at: updatedAt,
        actorId: params.actor === "system" ? "system" : params.actor.uid,
        actorEmail: params.actor === "system" ? null : params.actor.email ?? null,
        bankStatus: params.rawBankStatus,
        status: params.nextStatus,
        observedAt: updatedAt,
      });
    }
    return {
      ...current,
      status: params.nextStatus,
      updatedAt,
      ...patch,
    } as BankPaymentRequest;
  });
}

async function blockBankReconciliationDivergence(params: {
  id: string;
  actor: PaymentActor | "system";
  field: "amount" | "beneficiary_source" | "receiver";
  rawBankStatus?: string | null;
  safeMessage: string;
}) {
  const eventId = randomUUID();
  const observedAt = new Date().toISOString();
  const request = await financialDbAdmin.runTransaction(async (transaction) => {
    const requestRef = paymentRequestRef(params.id);
    const snapshot = await transaction.get(requestRef);
    if (!snapshot.exists || snapshot.get("status") === "paid") return;
    const current = { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
    if (current.sourceType === "salary" && current.status === "cancelled" && current.supersededByPaymentRequestId) return;
    const sameDivergenceAlreadyRecorded = current.status === "failed"
      && current.statementReconciliationStatus === "divergent"
      && current.lastError?.code === "BANK_RECONCILIATION_DIVERGENCE"
      && (current.bankStatus ?? null) === (params.rawBankStatus ?? null);
    if (sameDivergenceAlreadyRecorded) return;
    transaction.set(requestRef, {
      status: "failed",
      bankStatus: params.rawBankStatus ?? null,
      bankStatusPollFailureCount: 0,
      nextBankStatusCheckAt: null,
      statementReconciliationStatus: "divergent",
      bankReconciliationDivergenceField: params.field,
      lastError: {
        code: "BANK_RECONCILIATION_DIVERGENCE",
        safeMessage: params.safeMessage,
        occurredAt: observedAt,
      },
      updatedAt: observedAt,
    }, { merge: true });
    if (current.paymentRail === "barcode") {
      transaction.set(financialDbAdmin.collection("expectedBankDebits").doc(`request_${params.id}`), {
        status: "divergent",
        bankStatus: params.rawBankStatus ?? null,
        updatedAt: observedAt,
      }, { merge: true });
      if (current.sourceType === "financial_inbox") transaction.set(financialDbAdmin.collection("financialInboxMessages").doc(current.sourceId), {
        status: "divergent",
        bankState: "divergent",
        "resolution.status": "identified",
        "resolution.financialState": "scheduled",
        updatedAt: observedAt,
      }, { merge: true });
    }
    enqueueExpenseBoletoInboxProjection(transaction, current, observedAt);
    transaction.set(requestRef.collection("events").doc(eventId), {
      type: "BANK_RECONCILIATION_DIVERGENCE",
      at: observedAt,
      actorId: params.actor === "system" ? "system" : params.actor.uid,
      actorEmail: params.actor === "system" ? null : params.actor.email ?? null,
      field: params.field,
      bankStatus: params.rawBankStatus ?? null,
    });
    return current;
  });
  if (request) await projectExpenseBoletoInboxAfterCommit(request);
}

export async function refreshPaymentRequest(id: string, actor: PaymentActor | "system",
  readPixBank: typeof getInterPixStatus = getInterPixStatus, scopedRequest?: BankPaymentRequest) {
  let current = scopedRequest ?? await getPaymentRequest(id);
  if (current.sourceType === "salary" && current.status === "cancelled" && current.supersededByPaymentRequestId) return current;
  if (current.paymentRail === "pix_copy_paste") {
    if (current.status === "paid") return finishPaidPaymentRequest(current);
    if (!current.interRequestId) throw new Error("A solicitação ainda não foi enviada ao Banco Inter.");
    const bank = await getInterPixStatus(current.interRequestId);
    const transaction = bank.transacaoPix ?? {};
    const rawStatus = String(transaction.status ?? "");
    const mapped = mapInterPixStatus(rawStatus, current.pixCopyPasteSnapshot.scheduledFor);
    if (mapped === "paid" && Number(transaction.valor ?? 0).toFixed(2) !== Number(current.amount).toFixed(2)) {
      const safeMessage = "O valor confirmado pelo banco diverge da guia. O pagamento não foi baixado.";
      await blockBankReconciliationDivergence({ id, actor, field: "amount", rawBankStatus: rawStatus, safeMessage });
      throw new Error(safeMessage);
    }
    if (compareFgtsPixReceiver(transaction.recebedor?.cpfCnpj) === "divergent") {
      const safeMessage = "O recebedor confirmado pelo banco não é a Caixa (FGTS Digital). O pagamento não foi baixado.";
      await blockBankReconciliationDivergence({ id, actor, field: "receiver", rawBankStatus: rawStatus, safeMessage });
      throw new Error(safeMessage);
    }
    // Como na guia por código de barras, o pagamento no banco espera o extrato para baixar a despesa.
    const next = current.status === "awaiting_statement"
      ? "awaiting_statement" as const
      : mapped === "paid" ? "awaiting_statement" as const : mapped;
    return persistBarcodeBankObservation({
      id,
      nextStatus: next,
      rawBankStatus: rawStatus,
      scheduledFor: current.pixCopyPasteSnapshot.scheduledFor,
      actor,
      observedAt: new Date().toISOString(),
    });
  }
  if (current.paymentRail === "barcode") {
    if (current.status === "paid") return finishPaidPaymentRequest(current);
    if (!current.interRequestId && current.sourceType === "financial_inbox" && current.status === "failed") {
      current = await preflightUnidentifiedInboxBarcodeRequest(current, actor);
      if (!current.interRequestId) return current;
    }
    if (!current.interRequestId || !current.barcodeSnapshot) throw new Error("A solicitação ainda não foi enviada ao Banco Inter.");
    const bank = await getInterBarcodePayment(current.interRequestId);
    if (!bank) throw new Error("O Banco Inter ainda não retornou este pagamento.");
    if (current.bankCancellation?.status === "pending" && inactiveInterBarcodeStatus(bank.statusPagamento)) return current;
    const approvalRequired = Number(bank.aprovacoesRealizadas || 0) < Number(bank.aprovacoesNecessarias || 0);
    const nextBank = approvalRequired
      ? "awaiting_bank_approval" as const
      : mapInterBarcodeStatus(bank.statusPagamento, current.barcodeSnapshot.scheduledFor);
    const amounts = observeInterBarcodeAmounts({
      requestedAmount: current.amount,
      dueDate: current.barcodeSnapshot.dueDate,
      paymentDate: interBarcodePaymentDate(bank, current.barcodeSnapshot.scheduledFor),
      nominalAmount: bank.valorNominal,
      paidAmount: bank.valorPago,
    });
    if (amounts.divergence) {
      const safeMessage = amounts.divergence === "nominal"
        ? "O principal retornado pelo banco diverge da cobrança. A baixa foi bloqueada."
        : "O valor liquidado retornado pelo banco não é compatível com o principal e o vencimento. A baixa foi bloqueada.";
      await blockBankReconciliationDivergence({
        id,
        actor,
        field: "amount",
        rawBankStatus: bank.statusPagamento,
        safeMessage,
      });
      throw new Error(safeMessage);
    }
    const next = current.status === "awaiting_statement"
      ? "awaiting_statement" as const
      : nextBank === "paid" ? "awaiting_statement" as const : nextBank;
    const observedAt = new Date().toISOString();
    return persistBarcodeBankObservation({
      id,
      nextStatus: next,
      rawBankStatus: bank.statusPagamento,
      scheduledFor: current.barcodeSnapshot.scheduledFor,
      bankAuthentication: bank.autenticacao ? String(bank.autenticacao) : null,
      bankNsu: bank.nsu ?? null,
      bankNominalAmountCents: amounts.nominalAmountCents,
      bankSettlementAmountCents: amounts.settlementAmountCents,
      bankLateChargeAmountCents: amounts.lateChargeAmountCents,
      actor,
      observedAt,
    });
  }
  if (current.status === "paid") {
    return finishPaidPaymentRequest(current);
  }
  if (!current.interRequestId) throw new Error("A solicitação ainda não foi enviada ao Banco Inter.");
  const interRequestId = current.interRequestId;
  if (!current.beneficiaryReference || !current.beneficiarySnapshot) throw new Error("Os dados do favorecido não estão disponíveis.");
  const bank = await readPixBank(interRequestId);
  const transaction = bank.transacaoPix ?? {};
  const rawStatus = String(transaction.status ?? "");
  const bankScheduleForObservation = current.sourceType === "salary" ? observedPixPaymentDate(current.bankScheduledFor) : current.scheduledFor;
  const next = mapInterPixStatus(rawStatus, bankScheduleForObservation);
  if (isSalaryReplacement(current) && transaction.codigoSolicitacao !== interRequestId) {
    const safeMessage = "O identificador do Pix salarial retornado pelo Inter diverge da ordem.";
    await blockBankReconciliationDivergence({ id, actor, field: "beneficiary_source", rawBankStatus: rawStatus, safeMessage });
    throw new Error(safeMessage);
  }
  if (Number(transaction.valor ?? 0).toFixed(2) !== Number(current.amount).toFixed(2)) {
    const safeMessage = "O valor confirmado pelo banco diverge da solicitação. O pagamento não foi baixado.";
    await blockBankReconciliationDivergence({ id, actor, field: "amount", rawBankStatus: rawStatus, safeMessage });
    throw new Error(safeMessage);
  }
  const declared = current.sourceType === "expense_supplier_pix"
    && current.beneficiarySnapshot.identityKind === "operator_declared_person";
  if (declared) {
    const exactBankIds = transaction.codigoSolicitacao === interRequestId
      && (!current.endToEndId || current.endToEndId === transaction.endToEnd)
      && (next !== "paid" || Boolean(transaction.endToEnd));
    const frozen = current.beneficiarySnapshot;
    if (!exactBankIds || frozen.documentHash || !frozen.destinationHash
      || frozen.personRef?.namespace !== "main.entities"
      || frozen.personRef.id !== current.beneficiaryReference.sourceId
      || !frozen.declarationFingerprint || !current.supplierPixSourceFingerprint) {
      const safeMessage = "Os IDs bancários ou a identidade declarada divergem da solicitação; baixa bloqueada.";
      await blockBankReconciliationDivergence({ id, actor, field: "beneficiary_source", rawBankStatus: rawStatus, safeMessage });
      throw new Error(safeMessage);
    }
  }
  if (!declared && !current.beneficiarySnapshot.documentHash) {
    const beneficiary = await resolvePaymentBeneficiary(current.beneficiaryReference);
    if (beneficiary.sourceUpdatedAt !== current.beneficiarySnapshot.sourceUpdatedAt) {
      const safeMessage = "Os dados do favorecido mudaram após o envio. O pagamento exige conferência manual antes da baixa.";
      await blockBankReconciliationDivergence({
        id,
        actor,
        field: "beneficiary_source",
        rawBankStatus: rawStatus,
        safeMessage,
      });
      throw new Error(safeMessage);
    }
    const refreshedSnapshot = createBeneficiarySnapshot(beneficiary, current.beneficiarySnapshot.resolvedAt);
    if (!refreshedSnapshot.documentHash) {
      const safeMessage = "Não foi possível validar com segurança o documento do favorecido confirmado pelo banco.";
      await blockBankReconciliationDivergence({
        id,
        actor,
        field: "beneficiary_source",
        rawBankStatus: rawStatus,
        safeMessage,
      });
      throw new Error(safeMessage);
    }
    current = {
      ...current,
      beneficiarySnapshot: {
        ...current.beneficiarySnapshot,
        documentHash: refreshedSnapshot.documentHash,
      },
    };
    await paymentRequestRef(id).set({ beneficiarySnapshot: current.beneficiarySnapshot }, { merge: true });
    await addPaymentEvent(id, "BENEFICIARY_DOCUMENT_HASH_BACKFILLED", "system", { sourceType: current.beneficiaryReference.sourceType });
  }
  let receiverComparison = declared ? "unavailable" as const : comparePaymentReceiverToSnapshot({
    receiverDocument: transaction.recebedor?.cpfCnpj,
    snapshotDocument: current.beneficiarySnapshot.document,
    snapshotDocumentHash: current.beneficiarySnapshot.documentHash,
  });
  if (!declared && receiverComparison === "unavailable" && next === "paid") {
    try {
      const movementDate = String(transaction.dataHoraMovimento ?? "").slice(0, 10);
      const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(movementDate)
        ? new Date(`${movementDate}T12:00:00.000Z`)
        : new Date();
      const startDate = new Date(baseDate);
      const endDate = new Date(baseDate);
      startDate.setUTCDate(startDate.getUTCDate() - 1);
      endDate.setUTCDate(endDate.getUTCDate() + 1);
      const receiverDocument = findExactPixReceiverDocument(
        await listInterStatementEntries(startDate.toISOString().slice(0, 10), endDate.toISOString().slice(0, 10)),
        {
          interRequestId,
          endToEndId: transaction.endToEnd,
          amount: current.amount,
        },
      );
      if (receiverDocument) receiverComparison = comparePaymentReceiverToSnapshot({
        receiverDocument,
        snapshotDocument: current.beneficiarySnapshot.document,
        snapshotDocumentHash: current.beneficiarySnapshot.documentHash,
      });
    } catch {
      // The status remains authoritative for payment state. Missing statement
      // evidence keeps identity pending and never creates a divergence.
    }
  }
  if (receiverComparison === "divergent") {
    const safeMessage = "O favorecido confirmado pelo banco diverge da solicitação. O pagamento não foi baixado.";
    await blockBankReconciliationDivergence({ id, actor, field: "receiver", rawBankStatus: rawStatus, safeMessage });
    throw new Error(safeMessage);
  }
  if (
    receiverComparison === "unavailable"
    && current.lastError?.code === "BANK_RECONCILIATION_DIVERGENCE"
  ) {
    // Never erase a previously recorded full-document divergence using a
    // later masked response. Exact statement evidence is required to recover.
    return current;
  }
  const observedAt = new Date().toISOString();
  let updated = await persistPixBankObservation({
    id,
    nextStatus: next,
    rawBankStatus: rawStatus,
    scheduledFor: bankScheduleForObservation,
    endToEndId: transaction.endToEnd,
    paidAt: transaction.dataHoraMovimento,
    actor,
    observedAt,
    beneficiaryVerificationStatus: receiverComparison === "matched" ? "verified" : "unavailable",
    beneficiaryVerificationWarning: declared
      ? "CPF não informado; chave declarada pelo operador. O banco não verificou a titularidade nesta solicitação."
      : receiverComparison === "matched"
      ? null
      : "O Inter confirmou o pagamento, mas mascarou o CPF/CNPJ neste retorno. A identidade será confirmada pelo extrato completo; isso não indica divergência.",
  });
  if (next === "paid") updated = await finishPaidPaymentRequest(updated);
  return updated;
}

import { randomUUID } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";

import { expenseBoletoAttachmentId } from "../payment-requests/expense-boleto";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { calculateFinancialObligationSummary } from "@/features/financial/obligations/calculations";
import { financialExpenseAccountingFields } from "@/features/financial/lib/expense-accounting-contract";
import { inheritExpenseReferenceCenter } from "@/features/financial/lib/expense-reference-center";
import { assertExpenseAllowsNewPayment } from "@/features/financial/lib/source-settlement";
import type { PaymentActor } from "@/features/financial/payment-requests/types";
import { classifyFinancialEmail, compareFiscalIdentities, extractBillingIdentity, mergeBillingIdentities } from "./parser";
import { chooseExistingExpenseSuggestion, existingPayment, type InboxExpenseCandidate } from "./expense-suggestions";
import { chooseProvisionSuggestion, scoreProvisionCandidate, type ProvisionCandidate } from "./provision-suggestions";
import { chooseCreationSuggestion } from "./creation-suggestions";
import { shouldAutomaticallyIdentifyInboxCharge } from "./automation-policy";
import {
  assertConfirmedExistingExpense,
  confirmFinancialInboxDocument,
  supplierNamesAreCompatible,
  telecomBillingIdentitiesMatch,
  type ConfirmedInboxDocumentInput,
} from "./confirmed-document";
import {
  defaultFinancialInboxAutomationSettings,
  getFinancialInboxAutomationSettings,
  getTrustedInboxSuppliers,
} from "./automation-settings.server";
import { hasVerifiedInboxSender, shouldAttemptFinancialInboxDocumentAi, triageFinancialInboxMessage } from "./triage-policy";
import { canCommitFinancialInboxAnalysis } from "./analysis-commit-policy";
import { forecastAllocationsMatchConfirmedAmount } from "./account-allocation-confirmation";
import { forecastWorkspaceMatches } from "./forecast-workspace";
import {
  automaticReminderResolutionPatch,
  discardedFinancialInboxResolution,
  FINANCIAL_INBOX_RESOLUTION_VERSION,
  identifiedFinancialInboxResolution,
  pendingFinancialInboxResolution,
  resolutionForDisplay,
} from "./resolution-contract";
import { prepareFinancialInboxDocuments } from "./document-processing.server";
import {
  financialDocumentIdentityFromClassification,
  mergeFinancialDocumentIdentities,
  paymentBarcodeHash,
} from "./document-identity";
import {
  EXISTING_EXPENSE_BOLETO_DEFAULT_STATUS, storedInboxPdfHashes,
} from "./existing-expense-boleto";
import { recognizeExistingExpenseBoleto } from "./existing-expense-boleto.server";
import { getFinancialInboxMessage } from "./repository.server";
import {
  buildFinancialInboxSearchTerms,
  FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
} from "./search-index";
import { isConfirmedSecondaryInboxReminder, planInboxReminderPayment, readInboxReminderPayment } from "./settled-reminder.server";
import { classificationForFinancialInboxReanalysis } from "./reanalysis-classification";
import type { FinancialInboxClassification, FinancialInboxMessage } from "./types";
import {
  financialInboxManualArchivePlan,
  FINANCIAL_INBOX_RETENTION_POLICY_VERSION,
} from "./retention-policy";

const MAX_PROVISION_CANDIDATES = 100;
const MAX_EXISTING_EXPENSE_CANDIDATES = 500;
const MAX_MATCHED_PAYMENT_CANDIDATES = 100;
const MAX_MATCHED_BARCODE_PAYMENT_CANDIDATES = 10;
// Custo de triagem: no máximo 10 leituras por cobrança relevante. Com 300
// cobranças/mês, o teto esperado é 3.000 leituras/mês, além de reanálises manuais.
// O cruzamento lê no máximo 501 despesas abertas, 101 pagamentos do mesmo valor,
// 22 solicitações pelo hash/código de barras, 110 despesas referenciadas e 100 previsões.
// Com 50 cobranças/mês, o teto é 41.700 leituras/mês, incluindo análise automática
// e reanálises manuais.
// Um candidato documental forte acrescenta 1 leitura pontual da configuração
// opt-in do workspace antes de qualquer identificação automática.

function hasDirectBoletoAttachment(expense: Record<string, unknown>, installmentNumber: number | null) {
  const installments = Array.isArray(expense.installments) ? expense.installments as Record<string, unknown>[] : [];
  const target = installmentNumber == null
    ? expense
    : installments.find((item, index) => Number(item.number ?? index + 1) === installmentNumber);
  return Boolean(target?.boletoAttachment || (installments.length <= 1 && expense.boletoAttachment)
    || (installmentNumber == null && installments.some((item) => item.boletoAttachment)));
}

async function isDirectExpenseBoletoTarget(
  transaction: FirebaseFirestore.Transaction,
  expenseId: string,
  expense: Record<string, unknown>,
  installmentNumber: number | null,
) {
  if (hasDirectBoletoAttachment(expense, installmentNumber)) return true;
  const installments = Array.isArray(expense.installments) ? expense.installments as Record<string, unknown>[] : [];
  const single = installments.length <= 1 && expense.paymentMethod !== "installments";
  const row = installments.find((item, index) => Number(item.number ?? index + 1) === (installmentNumber ?? (single ? 1 : null)));
  const canonical = await transaction.get(financialDbAdmin.collection("expenseBoletoAttachments")
    .doc(expenseBoletoAttachmentId(expenseId, single ? undefined : installmentNumber ?? undefined)));
  if (canonical.exists) return true;
  const currentIds = [...new Set([single || installmentNumber == null ? expense.paymentRequestId : null, row?.paymentRequestId])]
    .filter((value): value is string => typeof value === "string" && Boolean(value));
  const requests = await Promise.all(currentIds.map((id) => transaction.get(financialDbAdmin.collection("bankPaymentRequests").doc(id))));
  return requests.some((request) => request.get("sourceType") === "expense_boleto");
}

function money(value: unknown) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function dateTimestamp(value: string | null, fallback: Date) {
  if (!value) return Timestamp.fromDate(fallback);
  const date = new Date(`${value}T12:00:00-03:00`);
  return Timestamp.fromDate(Number.isNaN(date.getTime()) ? fallback : date);
}

function inboxThreadMessage(
  message: Pick<FinancialInboxMessage, "id" | "subject" | "receivedAt" | "status" | "resolution">,
) {
  const kind = message.resolution?.kind;
  return {
    id: message.id,
    subject: message.subject,
    receivedAt: message.receivedAt,
    status: message.status,
    kind: kind === "new_charge" || kind === "reminder" || kind === "duplicate" ? kind : null,
  } as const;
}

function mergeInboxThreadMessages(...groups: unknown[]) {
  const byId = new Map<string, ReturnType<typeof inboxThreadMessage>>();
  groups.flatMap((group) => Array.isArray(group) ? group : []).forEach((value) => {
    if (!value || typeof value !== "object") return;
    const message = value as ReturnType<typeof inboxThreadMessage>;
    if (!message.id || !message.subject || !message.receivedAt) return;
    byId.set(message.id, message);
  });
  return [...byId.values()].sort((left, right) => left.receivedAt.localeCompare(right.receivedAt));
}

function mergeExpenseAliases(currentValue: unknown, ...candidates: unknown[]) {
  const values = [
    ...(Array.isArray(currentValue) ? currentValue : []),
    ...candidates,
  ].map((value) => String(value ?? "").trim()).filter(Boolean);
  const byKey = new Map<string, string>();
  values.forEach((value) => {
    const key = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
    if (!byKey.has(key)) byKey.set(key, value);
  });
  return [...byKey.values()].slice(0, 20);
}

function isoDateKey(value: unknown) {
  try {
    const date = value && typeof (value as { toDate?: unknown }).toDate === "function"
      ? (value as { toDate: () => Date }).toDate()
      : value ? new Date(value as string | number | Date) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : null;
  } catch {
    return null;
  }
}

function copyExpenseClassification(provision: Record<string, unknown>) {
  const fields = [
    "accountPlan", "accountId", "accountPlanName", "hasAccountAllocations", "accountAllocations",
    "hasPersonAllocations", "personAllocations", "isApportioned", "resultCenter", "resultCenterId", "resultCenterName",
    "referenceResultCenterId", "referenceResultCenterName",
    "apportionments", "rateioCriterion", "rateioEffectiveFrom", "rateioFirstMonthMode",
    "plannedPaymentMethodType", "plannedBankAccountId", "plannedBankAccountName",
    "plannedPaymentMethodId", "plannedPaymentMethodLabel", "provisionSeriesKey",
    "aliases",
  ];
  return Object.fromEntries(fields.filter((field) => field in provision).map((field) => [field, provision[field]]));
}

type InboxAccountAllocationInput = {
  accountPlanId: string;
  amountCents: number;
};

async function validateInboxAccountAllocations(input: InboxAccountAllocationInput[] | undefined) {
  if (!input) return null;
  if (input.length < 2) throw new Error("Informe ao menos duas apropriações contábeis.");
  const ids = input.map((allocation) => allocation.accountPlanId.trim());
  if (new Set(ids).size !== ids.length) {
    throw new Error("Cada conta pode aparecer apenas uma vez nas apropriações.");
  }
  const references = ids.map((id) => financialDbAdmin.collection("accounts").doc(id));
  const [documents, childSnapshots] = await Promise.all([
    financialDbAdmin.getAll(...references),
    Promise.all(ids.map((id) => financialDbAdmin.collection("accounts")
      .where("parentId", "==", id)
      .limit(1)
      .get())),
  ]);
  return documents.map((document, index) => {
    const account = document.data();
    if (!document.exists
      || !account
      || account.active === false
      || account.is_dre_account === false
      || account.isGroup === true
      || !childSnapshots[index]?.empty) {
      throw new Error("A apropriação exige contas analíticas ativas da DRE.");
    }
    return {
      accountPlanId: document.id,
      accountPlanName: String(account.name || document.id),
      amount: money(input[index]!.amountCents / 100),
      amountCents: input[index]!.amountCents,
    };
  });
}

export async function analyzeFinancialInboxMessage(
  id: string,
  expectedWorkspaceId?: string,
  testHooks?: { beforeCommit?: () => Promise<void> },
) {
  const message = await getFinancialInboxMessage(id);
  if (expectedWorkspaceId && message.workspaceId !== expectedWorkspaceId) {
    throw new Error("Cobrança recebida não encontrada.");
  }
  if (message.status === "ignored" || message.status === "archived"
    || message.mobilePurchaseWorkflow === "deferred_cash_audit_v1"
    || message.paymentRequestSourceType === "expense_boleto") return message;
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(id);
  const analysisId = randomUUID();
  const acquired = await financialDbAdmin.runTransaction(async (transaction) => {
    const current = await transaction.get(messageRef);
    if (!current.exists || current.get("workspaceId") !== message.workspaceId
      || current.get("updatedAt") !== message.updatedAt
      || current.get("rawArchiveOperation") || current.get("documentAnalysisOperation")) return false;
    transaction.update(messageRef, { documentAnalysisOperation: { id: analysisId, startedAt: new Date().toISOString() } });
    return true;
  });
  if (!acquired) return getFinancialInboxMessage(id);
  try {
  const checkedAt = new Date().toISOString();
  const preliminaryTriage = triageFinancialInboxMessage({
    classification: message.classification, senderDomain: message.senderDomain,
    attachments: message.attachments,
  });
  const trustedSuppliers = preliminaryTriage.kind === "noise" || message.provider === "mobile"
    ? [] : await getTrustedInboxSuppliers(message.workspaceId);
  const initialTriage = triageFinancialInboxMessage({
    classification: message.classification, senderDomain: message.senderDomain,
    attachments: message.attachments, trustedSuppliers,
    senderAuthenticated: hasVerifiedInboxSender(message),
  });
  const deterministicDocuments = await prepareFinancialInboxDocuments(message, false);
  const deterministicClassification = classifyFinancialEmail({
    subject: message.subject,
    text: message.textContent,
    senderDomain: message.senderDomain,
    documentText: deterministicDocuments.documentText,
    documentHints: deterministicDocuments.hints,
    documentReferences: message.attachments.map((attachment) => attachment.filename),
  }).classification;
  const deterministicTriage = triageFinancialInboxMessage({
    classification: deterministicClassification, senderDomain: message.senderDomain,
    attachments: deterministicDocuments.attachments, trustedSuppliers,
    senderAuthenticated: hasVerifiedInboxSender(message),
  });
  const analysisCanResolve = !message.linkedProvisionId && EXISTING_EXPENSE_BOLETO_DEFAULT_STATUS.includes(message.status);
  const recognize = (documents: typeof deterministicDocuments, classification: FinancialInboxClassification) =>
    recognizeExistingExpenseBoleto({
      messageId: id, workspaceId: message.workspaceId, actorId: "system:financial-inbox",
      analysis: {
        claimId: analysisId,
        expected: message,
        message: {
          ...message,
          classification,
          attachments: documents.attachments,
          archiveWarnings: [...new Set([...(message.archiveWarnings ?? []), ...documents.warnings])],
          linkResolution: documents.linkResolution,
        },
      },
    });
  const recognitionEndsAnalysis = (outcome: string | undefined) =>
    outcome === "matched" || outcome === "already_applied" || outcome === "message_conflict" || outcome === "not_found";
  let recognition = analysisCanResolve && storedInboxPdfHashes({ ...message, attachments: deterministicDocuments.attachments }).length
    ? await recognize(deterministicDocuments, deterministicClassification) : null;
  if (recognitionEndsAnalysis(recognition?.outcome)) return getFinancialInboxMessage(id);
  // Documento genérico só deixa o parser local quando já há evidência financeira
  // ou o domínio cadastrado possui autenticação alinhada. Ruído não chama IA.
  const allowDocumentAi = shouldAttemptFinancialInboxDocumentAi({
    initial: initialTriage,
    afterDeterministicExtraction: deterministicTriage,
    attachments: deterministicDocuments.attachments,
    authenticatedTrustedDomain: hasVerifiedInboxSender(message)
      && Boolean(message.senderDomain && trustedSuppliers.some((supplier) => supplier.senderDomain === message.senderDomain)),
  });
  const documents = allowDocumentAi
    ? await prepareFinancialInboxDocuments(message, true, deterministicDocuments)
    : deterministicDocuments;
  const reparsed = allowDocumentAi ? classifyFinancialEmail({
    subject: message.subject,
    text: message.textContent,
    senderDomain: message.senderDomain,
    documentText: documents.documentText,
    documentHints: documents.hints,
    documentReferences: message.attachments.map((attachment) => attachment.filename),
  }).classification : deterministicClassification;
  const classification = classificationForFinancialInboxReanalysis({
    status: message.status,
    current: message.classification,
    reparsed,
  });
  if (allowDocumentAi && recognition?.outcome === "needs_extraction") {
    recognition = await recognize(documents, classification);
    if (recognitionEndsAnalysis(recognition.outcome)) return getFinancialInboxMessage(id);
  }
  const expenseBoletoRequiresReview = Boolean(recognition && !["no_match", "manual_mode"].includes(recognition.outcome));

  const triage = triageFinancialInboxMessage({
    classification, senderDomain: message.senderDomain,
    attachments: documents.attachments, trustedSuppliers,
    senderAuthenticated: hasVerifiedInboxSender(message),
  });

  let expenseCandidates: InboxExpenseCandidate[] = [];
  let protectedExpenseCandidates: InboxExpenseCandidate[] = [];
  let expenseScanTruncated = false;
  if (triage.kind === "candidate" && classification.financeLikely && (
    Boolean(classification.barcode)
    || Boolean(classification.amountCents && classification.dueDate && classification.supplierName)
  )) {
    const incomingBarcodeHash = paymentBarcodeHash(classification.barcode);
    const [openSnapshot, paymentSnapshot, barcodeHashPaymentSnapshot, legacyBarcodePaymentSnapshot] = await Promise.all([
      financialDbAdmin.collection("expenses")
      .where("workspaceId", "==", message.workspaceId)
      .where("status", "in", ["pending", "partially_paid"])
      .limit(MAX_EXISTING_EXPENSE_CANDIDATES + 1)
      .get(),
      classification.amountCents
        ? financialDbAdmin.collection("payments")
          .where("workspaceId", "==", message.workspaceId)
          .where("principalAmountCents", "==", classification.amountCents)
          .limit(MAX_MATCHED_PAYMENT_CANDIDATES + 1)
          .get()
        : Promise.resolve(null),
      classification.barcode
        ? financialDbAdmin.collection("bankPaymentRequests")
          .where("workspaceId", "==", message.workspaceId)
          .where("barcodeSnapshot.codeHash", "==", incomingBarcodeHash)
          .limit(MAX_MATCHED_BARCODE_PAYMENT_CANDIDATES + 1)
          .get()
        : Promise.resolve(null),
      classification.barcode
        ? financialDbAdmin.collection("bankPaymentRequests")
          .where("workspaceId", "==", message.workspaceId)
          .where("barcodeSnapshot.code", "==", classification.barcode)
          .limit(MAX_MATCHED_BARCODE_PAYMENT_CANDIDATES + 1)
          .get()
        : Promise.resolve(null),
    ]);
    expenseScanTruncated = openSnapshot.size > MAX_EXISTING_EXPENSE_CANDIDATES
      || Boolean(paymentSnapshot && paymentSnapshot.size > MAX_MATCHED_PAYMENT_CANDIDATES)
      || Boolean(barcodeHashPaymentSnapshot && barcodeHashPaymentSnapshot.size > MAX_MATCHED_BARCODE_PAYMENT_CANDIDATES)
      || Boolean(legacyBarcodePaymentSnapshot && legacyBarcodePaymentSnapshot.size > MAX_MATCHED_BARCODE_PAYMENT_CANDIDATES);
    if (!expenseScanTruncated) {
      const evidenceByExpenseId = new Map<string, Array<{ transactionId: string; paidAt: string | null }>>();
      const barcodeEvidenceByExpenseId = new Map<string, Array<{
        code: string;
        installmentNumber: number | null;
        payment: { transactionId: string; bankStatus: string | null; schedulingStatus: string | null; scheduledFor: string | null };
      }>>();
      for (const document of paymentSnapshot?.docs ?? []) {
        const payment = document.data();
        const expenseId = String(payment.expenseId ?? "").trim();
        const transactionId = String(payment.bankTransactionId ?? "").trim();
        if (!expenseId || !transactionId || payment.status !== "MATCHED" || payment.evidenceSource !== "BANK_STATEMENT") continue;
        const paidAt = isoDateKey(payment.paidAt);
        evidenceByExpenseId.set(expenseId, [
          ...(evidenceByExpenseId.get(expenseId) ?? []),
          { transactionId, paidAt },
        ]);
      }
      const barcodePaymentDocuments = new Map([
        ...(barcodeHashPaymentSnapshot?.docs ?? []),
        ...(legacyBarcodePaymentSnapshot?.docs ?? []),
      ].map((document) => [document.id, document]));
      for (const document of barcodePaymentDocuments.values()) {
        const payment = document.data();
        const expenseId = String(payment.expenseId ?? "").trim();
        const code = String(payment.barcodeSnapshot?.code ?? "").trim();
        const codeHash = String(payment.barcodeSnapshot?.codeHash || paymentBarcodeHash(code) || "");
        const status = String(payment.status ?? "").trim();
        if (!expenseId || !code || !incomingBarcodeHash || codeHash !== incomingBarcodeHash
          || /^(?:cancelled|rejected|failed|approval_expired)$/.test(status)) continue;
        barcodeEvidenceByExpenseId.set(expenseId, [
          ...(barcodeEvidenceByExpenseId.get(expenseId) ?? []),
          {
            code,
            installmentNumber: Number.isInteger(Number(payment.installmentNumber))
              && Number(payment.installmentNumber) > 0
              ? Number(payment.installmentNumber)
              : null,
            payment: {
              transactionId: String(payment.interRequestId ?? document.id),
              bankStatus: typeof payment.bankStatus === "string" ? payment.bankStatus : null,
              schedulingStatus: status || null,
              scheduledFor: typeof payment.barcodeSnapshot?.scheduledFor === "string"
                ? payment.barcodeSnapshot.scheduledFor
                : null,
            },
          },
        ]);
      }
      const openById = new Map(openSnapshot.docs.map((document) => [document.id, document]));
      const missingPaidRefs = [...new Set([
        ...evidenceByExpenseId.keys(),
        ...barcodeEvidenceByExpenseId.keys(),
      ])]
        .filter((expenseId) => !openById.has(expenseId))
        .map((expenseId) => financialDbAdmin.collection("expenses").doc(expenseId));
      const paidSnapshots = missingPaidRefs.length ? await financialDbAdmin.getAll(...missingPaidRefs) : [];
      const candidateDocuments = [...openSnapshot.docs, ...paidSnapshots.filter((document) => (
        document.exists && document.get("workspaceId") === message.workspaceId
      ))];
      const candidateFromDocument = (document: (typeof candidateDocuments)[number]): InboxExpenseCandidate => ({
        id: document.id,
        ...document.data(),
        settlementEvidence: evidenceByExpenseId.get(document.id) ?? null,
        bankPaymentEvidence: barcodeEvidenceByExpenseId.get(document.id) ?? null,
      });
      protectedExpenseCandidates = candidateDocuments
        .filter((document) => Boolean(document.get("supplierPixInstallmentLock")))
        .map(candidateFromDocument);
      expenseCandidates = candidateDocuments
        .filter((document) => !document.get("supplierPixInstallmentLock"))
        .map(candidateFromDocument);
    }
  }
  const existingExpenseSuggestion = chooseExistingExpenseSuggestion(classification, expenseCandidates);
  const suggestedExpense = expenseCandidates.find((item) => item.id === existingExpenseSuggestion.expenseId);
  existingExpenseSuggestion.alternatives = (existingExpenseSuggestion.alternatives ?? []).filter((alternative) => {
    const candidate = expenseCandidates.find((item) => item.id === alternative.expenseId);
    return candidate && !hasDirectBoletoAttachment(candidate, alternative.installmentNumber ?? null);
  });
  existingExpenseSuggestion.manualLinkEligible = Boolean(suggestedExpense || existingExpenseSuggestion.alternatives.length);
  const directBoletoSuggested = suggestedExpense
    && hasDirectBoletoAttachment(suggestedExpense, existingExpenseSuggestion.installmentNumber ?? null);
  if (directBoletoSuggested || expenseBoletoRequiresReview) {
    existingExpenseSuggestion.automaticLinkEligible = false;
    existingExpenseSuggestion.manualLinkEligible = false;
    existingExpenseSuggestion.status = "ambiguous";
    existingExpenseSuggestion.alternatives = [];
    existingExpenseSuggestion.reasons = ["o boleto direto exige um PDF idêntico ao anexo canônico e a conferência do pedido atual"];
  }
  const protectedExpenseSuggestion = chooseExistingExpenseSuggestion(classification, protectedExpenseCandidates);
  const protectedExpenseMatch = protectedExpenseSuggestion.status !== "not_found";
  if (protectedExpenseMatch) {
    existingExpenseSuggestion.status = "ambiguous";
    existingExpenseSuggestion.automaticLinkEligible = false;
    existingExpenseSuggestion.reasons = ["despesa com Pix parcelado exige revisão manual da cobrança recebida"];
  }
  if (expenseScanTruncated) {
    existingExpenseSuggestion.status = "ambiguous";
    existingExpenseSuggestion.reasons = ["há mais despesas abertas do que o limite seguro da análise"];
  }

  let candidates: ProvisionCandidate[] = [];
  if (!directBoletoSuggested && !expenseBoletoRequiresReview && existingExpenseSuggestion.status !== "suggested"
    && triage.kind === "candidate" && classification.financeLikely && classification.competence) {
    const snapshot = await financialDbAdmin.collection("expenses")
      .where("workspaceId", "==", message.workspaceId)
      .where("provisionType", "==", "forecast")
      .where("status", "==", "provisioned")
      .where("provisionCompetence", "==", classification.competence)
      .limit(MAX_PROVISION_CANDIDATES)
      .get();
    candidates = snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
  }
  const suggestion = chooseProvisionSuggestion(classification, candidates, checkedAt);
  const creationSuggestion = chooseCreationSuggestion({
    subject: message.subject,
    classification,
    existingExpenseSuggestion,
    provisionSuggestion: suggestion,
  });
  const automationSettings = analysisCanResolve && existingExpenseSuggestion.automaticLinkEligible === true
    ? await getFinancialInboxAutomationSettings(message.workspaceId)
    : defaultFinancialInboxAutomationSettings();
  const automaticIdentificationAllowed = shouldAutomaticallyIdentifyInboxCharge({
    settings: automationSettings,
    suggestion: existingExpenseSuggestion,
  });
  const automaticReminder = triage.kind !== "candidate" || !analysisCanResolve || expenseBoletoRequiresReview
    ? null
    : automaticIdentificationAllowed
      ? automaticReminderResolutionPatch({ suggestion: existingExpenseSuggestion, at: checkedAt })
      : null;
  const automaticReminderResolution = automaticReminder
    ? { ...automaticReminder.resolution, financialState: "open" as const }
    : null;
  const nextResolution = automaticReminderResolution
    ?? (triage.kind === "noise" && analysisCanResolve
      ? discardedFinancialInboxResolution({
          mode: "automatic",
          at: checkedAt,
          by: "system:financial-inbox",
          reasons: [triage.reasonCode],
        })
      : analysisCanResolve
        ? pendingFinancialInboxResolution()
        : resolutionForDisplay(message));
  const nextStatus = triage.kind === "noise"
    ? "ignored"
    : protectedExpenseMatch ? "pending_review"
    : automaticReminder
      ? automaticReminder.status
    : triage.kind === "candidate" && (existingExpenseSuggestion.status === "suggested"
      || suggestion.status === "suggested"
      || creationSuggestion.status === "suggested")
      ? "suggestion_available"
      : message.status === "document_pending"
        && documents.attachments.some((attachment) => ["extracted", "ocr_extracted"].includes(attachment.extractionStatus ?? ""))
        ? "pending_review"
        : message.status === "suggestion_available" ? "pending_review" : message.status;
  const persistedStatus = ["pending_review", "document_pending", "suggestion_available"].includes(message.status)
    ? nextStatus
    : message.status;
  const targetExpense = automaticReminder
    ? expenseCandidates.find((candidate) => candidate.id === automaticReminder.resolution.targetId)
    : null;
  await testHooks?.beforeCommit?.();
  let protectedAtCommitResult = false;
  const committed = await financialDbAdmin.runTransaction(async (transaction) => {
    const current = await transaction.get(messageRef);
    if (!current.exists || current.get("documentAnalysisOperation")?.id !== analysisId || current.get("rawArchiveOperation")
      || (current.get("linkedProvisionId") ?? null) !== (message.linkedProvisionId ?? null) || !canCommitFinancialInboxAnalysis(message, {
      workspaceId: current.get("workspaceId"), status: current.get("status"),
      updatedAt: current.get("updatedAt"), linkedExpenseId: current.get("linkedExpenseId"),
      paymentRequestId: current.get("paymentRequestId"),
    })) return false;
    const targetExpenseSnapshot = targetExpense
      ? await transaction.get(financialDbAdmin.collection("expenses").doc(targetExpense.id))
      : null;
    const protectedAtCommit = Boolean(targetExpenseSnapshot?.get("supplierPixInstallmentLock"));
    protectedAtCommitResult = protectedAtCommit;
    if (automaticReminder && (!targetExpense || (targetExpenseSnapshot?.exists
      && await isDirectExpenseBoletoTarget(transaction, targetExpense.id, targetExpenseSnapshot.data()!,
        automaticReminder.resolution.installmentNumber)))) return false;
    if (targetExpense && (!targetExpenseSnapshot?.exists
      || targetExpenseSnapshot.get("workspaceId") !== message.workspaceId
      || (!protectedAtCommit && (
        String(targetExpenseSnapshot.get("updatedAt") ?? "") !== String((targetExpense as Record<string, unknown>).updatedAt ?? "")
        || targetExpenseSnapshot.get("status") !== targetExpense.status
        || String(targetExpenseSnapshot.get("financialInboxMessageId") ?? "")
          !== String((targetExpense as Record<string, unknown>).financialInboxMessageId ?? "")
      )))) return false;
    const payment = targetExpense && targetExpenseSnapshot?.exists && automaticReminder && !protectedAtCommit
      ? await readInboxReminderPayment({
        transaction, workspaceId: message.workspaceId, expenseId: targetExpense.id, expense: targetExpenseSnapshot.data()!,
        installmentNumber: automaticReminder.resolution.installmentNumber,
      })
      : null;
    const reminderPlan = payment?.kind === "matched" ? planInboxReminderPayment({
      ...message, classification, documentAnalysisOperation: null,
      status: "identified", resolution: automaticReminderResolution,
    }, payment, checkedAt) : null;
    transaction.set(messageRef, {
    classification,
    triage,
    searchTerms: buildFinancialInboxSearchTerms({ ...message, classification }),
    searchIndexVersion: FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
    searchIndexedAt: checkedAt,
    attachments: documents.attachments,
    archiveWarnings: [...new Set([...(message.archiveWarnings ?? []), ...documents.warnings])],
    linkResolution: documents.linkResolution,
    existingExpenseSuggestion: protectedAtCommit ? {
      ...existingExpenseSuggestion,
      status: "ambiguous",
      automaticLinkEligible: false,
      manualLinkEligible: false,
      reasons: ["despesa com Pix parcelado exige revisão manual da cobrança recebida"],
    } : existingExpenseSuggestion,
    provisionSuggestion: suggestion,
    creationSuggestion,
    status: protectedAtCommit ? "pending_review" : persistedStatus,
    resolution: protectedAtCommit ? pendingFinancialInboxResolution() : nextResolution,
    resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
    ...(automaticReminder && !protectedAtCommit ? { bankState: "not_prepared", bankTransactionId: null } : {}),
    ...reminderPlan?.patch,
    updatedAt: checkedAt,
    documentAnalysisOperation: null,
    }, { merge: true });
  if (persistedStatus === "ignored" && message.status !== "ignored" && triage.kind === "noise") {
    transaction.set(messageRef.collection("events").doc("auto-marketing-v1"), {
      type: "MESSAGE_AUTO_IGNORED_MARKETING",
      at: checkedAt,
      actorId: "system:financial-inbox",
      reasonCode: triage.reasonCode,
    }, { merge: true });
  }
  if (automaticReminder && !protectedAtCommit) {
    transaction.set(messageRef.collection("events").doc("automatic-reminder-identification-v1"), {
      type: "CHARGE_IDENTIFIED_AS_EXISTING",
      at: checkedAt,
      actorId: "system:financial-inbox",
      expenseId: automaticReminder.resolution.targetId,
      installmentNumber: automaticReminder.resolution.installmentNumber,
      financialState: reminderPlan?.patch.resolution?.financialState ?? "open",
      reasons: automaticReminder.resolution.reasons,
      automationMode: automationSettings.mode,
      automationPolicyVersion: automationSettings.policyVersion,
      resolutionOnly: true,
    }, { merge: true });
    if (reminderPlan?.transition === "archive") transaction.set(messageRef.collection("events").doc("automatic-reminder-archive-v1"), {
      type: "MESSAGE_ARCHIVED_AFTER_FINANCIAL_HANDOFF",
      at: checkedAt,
      actorId: "system:financial-inbox-handoff",
      paymentRequestId: payment?.kind === "matched" ? payment.request.id : null,
      bankTransactionId: payment?.kind === "matched" ? payment.request.interRequestId ?? null : null,
      previousStatus: message.status,
    }, { merge: true });
  }
    transaction.create(messageRef.collection("events").doc(), {
      type: "INBOX_TRIAGED", at: checkedAt, actorId: "system:financial-inbox",
      kind: triage.kind, reasonCode: triage.reasonCode, policyVersion: triage.policyVersion,
      knownSupplier: triage.knownSupplier,
    });
    return true;
  });
  if (!committed) return getFinancialInboxMessage(id);
  if (protectedAtCommitResult || automaticReminder) return getFinancialInboxMessage(id);
  return {
    ...message,
    classification,
    triage,
    attachments: documents.attachments,
    archiveWarnings: [...new Set([...(message.archiveWarnings ?? []), ...documents.warnings])],
    linkResolution: documents.linkResolution,
    existingExpenseSuggestion,
    provisionSuggestion: suggestion,
    creationSuggestion,
    status: persistedStatus,
    resolution: nextResolution,
  } as FinancialInboxMessage;
  } finally {
    await financialDbAdmin.runTransaction(async (transaction) => {
      const current = await transaction.get(messageRef);
      if (current.exists && current.get("documentAnalysisOperation")?.id === analysisId) transaction.update(messageRef, { documentAnalysisOperation: null });
    });
  }
}

type InboxLinkGuard = {
  assert: (transaction: FirebaseFirestore.Transaction, message: FinancialInboxMessage, target: Record<string, unknown>, targetId: string) => Promise<void>;
  checkpoint: (targetId: string, linkedAt: string) => NonNullable<FinancialInboxMessage["pepperLinkedCheckpoint"]>;
  supplierEntityId?: string;
};

export async function linkSuggestedInboxCharge(
  id: string,
  actor: PaymentActor,
  expectedWorkspaceId: string,
  accountAllocations?: InboxAccountAllocationInput[],
  provisionExpenseId?: string,
  documentConfirmation?: ConfirmedInboxDocumentInput,
  assertCurrent?: InboxLinkGuard,
) {
  const analyzedMessage = await getFinancialInboxMessage(id);
  if (assertCurrent && !provisionExpenseId) throw new Error("A confirmação automatizada exige previsão específica.");
  if (analyzedMessage.workspaceId !== expectedWorkspaceId) throw new Error("Cobrança recebida não encontrada.");
  if (analyzedMessage.mobilePurchaseWorkflow === "deferred_cash_audit_v1") throw new Error("A foto é evidência documental da sangria e aguarda tratamento financeiro na origem.");
  if (Boolean(provisionExpenseId) !== Boolean(documentConfirmation)) {
    throw new Error("A previsão e a confirmação documental devem ser informadas juntas.");
  }
  if (!provisionExpenseId
    && analyzedMessage.existingExpenseSuggestion?.status === "suggested"
    && analyzedMessage.existingExpenseSuggestion.expenseId) {
    if (accountAllocations) {
      throw new Error("A apropriação informada só pode ser aplicada ao conciliar uma previsão.");
    }
    return linkInboxChargeToExistingExpense(
      id,
      analyzedMessage.existingExpenseSuggestion.expenseId,
      actor,
      expectedWorkspaceId,
      analyzedMessage.existingExpenseSuggestion.installmentNumber,
    );
  }
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(id);
  const actualRef = financialDbAdmin.collection("expenses").doc(`inbox_${id}`);
  const now = Timestamp.now();
  const nowIso = now.toDate().toISOString();
  const validatedAccountAllocations = await validateInboxAccountAllocations(accountAllocations);

  return financialDbAdmin.runTransaction(async (transaction) => {
    const messageSnapshot = await transaction.get(messageRef);
    if (!messageSnapshot.exists) throw new Error("Cobrança recebida não encontrada.");
    const message = { id: messageSnapshot.id, ...messageSnapshot.data() } as FinancialInboxMessage;
    if (message.workspaceId !== expectedWorkspaceId) throw new Error("Cobrança recebida não encontrada.");
    if (message.mobilePurchaseWorkflow === "deferred_cash_audit_v1") throw new Error("A foto é evidência documental da sangria e aguarda tratamento financeiro na origem.");
    if (message.linkedExpenseId) {
      if (validatedAccountAllocations) {
        throw new Error("A cobrança já foi conciliada; confira a despesa antes de alterar sua apropriação.");
      }
      return { message, expenseId: message.linkedExpenseId, duplicate: true };
    }
    const classification = documentConfirmation
      ? confirmFinancialInboxDocument(message.classification, documentConfirmation)
      : message.classification;
    const provisionId = provisionExpenseId || (message.provisionSuggestion?.status === "suggested"
      ? message.provisionSuggestion.provisionExpenseId
      : null);
    if (!provisionId) throw new Error("A cobrança não possui uma sugestão única de provisionamento.");
    if (classification.amountCents == null || classification.amountCents <= 0) {
      throw new Error("Confirme o valor da cobrança antes de vinculá-la.");
    }
    if (validatedAccountAllocations
      && validatedAccountAllocations.reduce((total, allocation) => total + allocation.amountCents, 0)
        !== classification.amountCents) {
      throw new Error("A soma das apropriações deve ser igual ao valor da cobrança.");
    }
    const provisionRef = financialDbAdmin.collection("expenses").doc(provisionId);
    const provisionSnapshot = await transaction.get(provisionRef);
    if (!provisionSnapshot.exists) throw new Error("O provisionamento sugerido não existe mais.");
    const provision = provisionSnapshot.data() as Record<string, unknown>;
    await assertCurrent?.assert(transaction, message, provision, provisionId);
    if (provision.provisionType !== "forecast" || provision.status !== "provisioned") {
      throw new Error("O provisionamento sugerido já foi tratado. Analise novamente a cobrança.");
    }
    if (provision.provisionCompetence !== classification.competence) {
      throw new Error("A competência da cobrança diverge do provisionamento.");
    }
    if (!validatedAccountAllocations && !forecastAllocationsMatchConfirmedAmount(provision, classification.amountCents)) {
      throw new Error("A apropriação da previsão não soma o valor confirmado; informe os componentes reais da guia.");
    }
    if (["tax", "fgts", "inss_darf"].includes(classification.documentType)
      && !classification.fiscalIdentity) {
      throw new Error("Reanalise o documento fiscal antes de vincular a cobrança à previsão.");
    }
    if (documentConfirmation && !supplierNamesAreCompatible(classification.supplierName, provision.supplier)) {
      throw new Error("O fornecedor confirmado não corresponde ao provisionamento informado.");
    }
    const provisionDueDate = isoDateKey(provision.dueDate);
    if (documentConfirmation && provisionDueDate && provisionDueDate !== classification.dueDate) {
      throw new Error("O vencimento confirmado não corresponde ao provisionamento informado.");
    }
    const confirmedSupplierTaxId = classification.billingIdentity?.supplierTaxId;
    const provisionSupplierTaxId = (provision.billingIdentity as { supplierTaxId?: unknown } | null | undefined)?.supplierTaxId;
    if (documentConfirmation && provisionSupplierTaxId
      && CnpjValidator.clean(String(provisionSupplierTaxId)) !== CnpjValidator.clean(confirmedSupplierTaxId ?? "")) {
      throw new Error("O CNPJ confirmado não corresponde ao provisionamento informado.");
    }
    let verifiedTelecomIdentity = false;
    if (documentConfirmation && ["mobile", "landline"].includes(classification.billingIdentity?.serviceType ?? "")) {
      const forecastIdentity = (provision.billingIdentity as FinancialInboxMessage["classification"]["billingIdentity"] | null | undefined)
        ?? extractBillingIdentity([provision.description, provision.supplier, provision.notes].filter(Boolean).join("\n"));
      verifiedTelecomIdentity = telecomBillingIdentitiesMatch(classification.billingIdentity, forecastIdentity);
      if (!verifiedTelecomIdentity) {
        throw new Error("A conta e a linha telefônica confirmadas devem corresponder à previsão.");
      }
    }
    if (!forecastWorkspaceMatches(provision, expectedWorkspaceId, verifiedTelecomIdentity, classification.fiscalIdentity?.documentKind)) {
      throw new Error("O provisionamento informado não pertence ao espaço de trabalho da cobrança.");
    }
    const provisionMatch = scoreProvisionCandidate(classification, {
      id: provisionId,
      ...provision,
    });
    if (!provisionMatch.eligible || provisionMatch.score < 50) {
      throw new Error("A natureza fiscal do documento não corresponde à previsão sugerida. Reanalise a cobrança.");
    }

    const actualValue = money(classification.amountCents / 100);
    const provisionedValue = money(provision.totalValue);
    const variance = money(actualValue - provisionedValue);
    const obligationId = String(provision.obligationId || `obl_${provisionId}`);
    const dueDate = dateTimestamp(classification.dueDate, now.toDate());
    const competenceDate = dateTimestamp(
      classification.competence ? `${classification.competence}-01` : null,
      dueDate.toDate(),
    );
    const supplier = classification.supplierName || String(provision.supplier || "");
    const description = String(provision.description || message.subject).trim();
    const aliases = mergeExpenseAliases(provision.aliases, message.subject);
    const documentIdentity = financialDocumentIdentityFromClassification(classification, id);
    const matchConfidence = provisionMatch.score >= 80 ? "high" : "medium";
    const matchReasons = documentConfirmation
      ? [...new Set([...provisionMatch.reasons, "documento confirmado manualmente"])]
      : message.provisionSuggestion?.reasons ?? provisionMatch.reasons;
    const initialResolution = identifiedFinancialInboxResolution({
      kind: "new_charge",
      targetType: "expense",
      targetId: actualRef.id,
      financialState: "open",
      mode: "manual",
      confidence: documentConfirmation ? matchConfidence : message.provisionSuggestion?.confidence ?? null,
      reasons: matchReasons,
      at: nowIso,
      by: actor.uid,
    });
    const initialThreadMessage = inboxThreadMessage({
      ...message,
      status: "linked",
      resolution: initialResolution,
    });
    const actual = {
      ...copyExpenseClassification(provision),
      ...(assertCurrent ? { unitId: provision.unitId, supplierId: assertCurrent.supplierEntityId ?? provision.supplierId } : {}),
      ...(validatedAccountAllocations ? {
        accountPlan: validatedAccountAllocations[0]!.accountPlanId,
        accountId: validatedAccountAllocations[0]!.accountPlanId,
        accountPlanName: validatedAccountAllocations[0]!.accountPlanName,
        hasAccountAllocations: true,
        accountAllocations: validatedAccountAllocations.map((allocation) => ({
          accountPlanId: allocation.accountPlanId,
          accountPlanName: allocation.accountPlanName,
          amount: allocation.amount,
        })),
        hasPersonAllocations: false,
        personAllocations: null,
      } : {}),
      ...inheritExpenseReferenceCenter({}, provision),
      ...financialExpenseAccountingFields({
        competenceMonth: classification.competence,
        competenceDate,
      }),
      workspaceId: expectedWorkspaceId,
      description,
      aliases,
      supplier,
      notes: `Cobrança recebida por e-mail: ${message.subject}`,
      totalValue: actualValue,
      competenceDate,
      dueDate,
      paymentMethod: "single",
      installments: [{ number: 1, dueDate, value: actualValue, status: "pending" }],
      provisionType: "actual",
      provisionCompetence: classification.competence,
      obligationId,
      reconciledProvisionId: provisionId,
      provisionReconciliationStatus: "reconciled",
      provisionedValue,
      provisionVariance: variance,
      provisionReconciledAt: now,
      provisionReconciledBy: actor.uid,
      originModule: "financial_inbox",
      financialInboxMessageId: id,
      billingIdentity: classification.billingIdentity ?? null,
      documentIdentity,
      fiscalIdentity: classification.fiscalIdentity ?? null,
      status: "pending",
      createdAt: now,
      createdBy: actor.uid,
      updatedAt: now,
    };
    const summary = calculateFinancialObligationSummary({
      forecastAmountCents: Math.round(provisionedValue * 100),
      actualAmountCents: classification.amountCents,
      settlementAmountCents: classification.amountCents,
    });
    transaction.create(actualRef, actual);
    transaction.set(provisionRef, {
      obligationId,
      status: "reconciled",
      replacedByExpenseId: actualRef.id,
      actualValue,
      provisionVariance: variance,
      provisionReconciliationStatus: "reconciled",
      provisionReconciledAt: now,
      provisionReconciledBy: actor.uid,
      updatedAt: now,
    }, { merge: true });
    transaction.set(financialDbAdmin.collection("financialObligations").doc(obligationId), {
      seriesKey: provision.provisionSeriesKey || null,
      competenceKey: classification.competence,
      ...(assertCurrent?.supplierEntityId ? { workspaceId: expectedWorkspaceId, unitId: provision.unitId } : {}),
      sourceType: "financial_inbox",
      sourceId: id,
      supplierName: supplier || null,
      billingIdentity: classification.billingIdentity ?? null,
      documentIdentity,
      fiscalIdentity: classification.fiscalIdentity ?? null,
      primaryInboxMessageId: id,
      inboxMessageIds: FieldValue.arrayUnion(id),
      inboxMessageSummaries: [initialThreadMessage],
      status: summary.obligationStatus,
      reconciliationStatus: summary.reconciliationStatus,
      summary,
      forecastExpenseId: provisionId,
      actualExpenseId: actualRef.id,
      createdAt: provision.createdAt || now,
      updatedAt: now,
    }, { merge: true });
    transaction.set(messageRef, {
      status: "linked",
      linkedExpenseId: actualRef.id,
      ...(assertCurrent ? { pepperLinkedCheckpoint: assertCurrent.checkpoint(actualRef.id, nowIso) } : {}),
      linkedProvisionId: provisionId,
      obligationId,
      resolution: initialResolution,
      thread: { primaryMessageId: id, messageCount: 1, messages: [initialThreadMessage] },
      resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
      classification,
      searchTerms: buildFinancialInboxSearchTerms({ ...message, classification }),
      searchIndexVersion: FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
      searchIndexedAt: nowIso,
      provisionSuggestion: {
        status: "linked",
        provisionExpenseId: provisionId,
        confidence: matchConfidence,
        score: provisionMatch.score,
        reasons: matchReasons,
        description,
        supplier: String(provision.supplier || supplier),
        competence: classification.competence,
        dueDate: provisionDueDate,
        provisionedAmountCents: Math.round(provisionedValue * 100),
        billingIdentity: provision.billingIdentity ?? null,
        checkedAt: nowIso,
      },
      reviewedAt: nowIso,
      reviewedBy: actor.uid,
      updatedAt: nowIso,
    }, { merge: true });
    transaction.create(messageRef.collection("events").doc(), {
      type: "CHARGE_LINKED_TO_PROVISION",
      at: nowIso,
      actorId: actor.uid,
      actorEmail: actor.email ?? null,
      expenseId: actualRef.id,
      provisionExpenseId: provisionId,
      obligationId,
      actualValue,
      provisionedValue,
      variance,
      documentConfirmation: documentConfirmation ? {
        amountCents: classification.amountCents,
        dueDate: classification.dueDate,
        competence: classification.competence,
        supplierName: supplier,
        supplierTaxId: classification.billingIdentity?.supplierTaxId ?? null,
        barcodeHash: paymentBarcodeHash(classification.barcode),
      } : null,
      accountAllocations: validatedAccountAllocations?.map((allocation) => ({
        accountPlanId: allocation.accountPlanId,
        accountPlanName: allocation.accountPlanName,
        amount: allocation.amount,
      })) ?? null,
      accountAllocationsReplaced: Boolean(validatedAccountAllocations),
    });
    return {
      message: { ...message, classification, linkedExpenseId: actualRef.id, linkedProvisionId: provisionId },
      expenseId: actualRef.id,
      duplicate: false,
    };
  });
}

function inboxStateForExistingMatch(
  settlement: FinancialInboxMessage["existingSettlement"],
  payment: FinancialInboxMessage["existingBankPayment"],
) {
  if (settlement) return { status: "reconciled" as const, bankState: "reconciled" as const };
  if (!payment) return { status: "linked" as const, bankState: "not_prepared" as const };
  const state = `${payment.schedulingStatus ?? ""} ${payment.bankStatus ?? ""}`.toLowerCase();
  if (/aguardando[_\s-]*(?:aprova|autoriza)|awaiting[_\s-]*(?:approval|authorization)/.test(state)) {
    return { status: "awaiting_authorization" as const, bankState: "awaiting_bank_approval" as const };
  }
  if (/agendad|scheduled/.test(state)) return { status: "scheduled" as const, bankState: "scheduled" as const };
  if (/process|execut|paid|pago|conclu/.test(state)) {
    return { status: "awaiting_statement" as const, bankState: "awaiting_statement" as const };
  }
  return { status: "linked" as const, bankState: "not_prepared" as const };
}

async function resolveInboxExpenseReminder(params: {
  transaction: FirebaseFirestore.Transaction;
  messageRef: FirebaseFirestore.DocumentReference;
  message: FinancialInboxMessage;
  expenseId: string;
  expense: FirebaseFirestore.DocumentData;
  installmentNumber: number | null;
  actor: PaymentActor;
  now: string;
}) {
  const { transaction, messageRef, message, expenseId, expense, installmentNumber, actor, now } = params;
  const existing = message.resolution;
  const hasTarget = existing?.targetId != null || existing?.targetType != null || existing?.installmentNumber != null;
  if ((hasTarget && (existing?.targetType !== "expense" || existing.targetId !== expenseId
      || (existing.installmentNumber ?? null) !== installmentNumber))
    || (message.linkedExpenseId && (message.linkedExpenseId !== expenseId
      || (message.linkedExpenseInstallmentNumber ?? null) !== installmentNumber))
    || (message.linkedExpenseInstallmentNumber != null && message.linkedExpenseInstallmentNumber !== installmentNumber)
    || (message.linkedProvisionId && !hasTarget) || (message.obligationId && message.obligationId !== expense.obligationId)) {
    throw new Error("A cobrança já possui vínculo financeiro e não pode ser movida para outro lançamento.");
  }
  if (message.status === "ignored" || message.rawArchiveOperation || message.documentAnalysisOperation) {
    throw new Error("A cobrança está indisponível para identificação.");
  }
  if (expense.provisionType === "forecast") throw new Error("A cobrança deve ser vinculada à despesa real, não à previsão.");
  if (message.paymentRequestId && !hasTarget) {
    throw new Error("A cobrança já possui pedido de pagamento; confira antes de vincular.");
  }

  let review: Partial<FinancialInboxMessage> = {};
  if (!hasTarget) {
    if (message.status === "archived") throw new Error("A cobrança está indisponível para identificação.");
    if (["tax", "fgts", "inss_darf"].includes(message.classification.documentType) && !message.classification.fiscalIdentity) {
      throw new Error("Reanalise o documento fiscal antes de vinculá-lo a uma despesa.");
    }
    const suggestion = chooseExistingExpenseSuggestion(message.classification, [{ id: expenseId, ...expense }]);
    const selected = suggestion.alternatives?.find((alternative) => alternative.expenseId === expenseId
      && alternative.installmentNumber === installmentNumber)
      ?? (suggestion.status === "suggested" && suggestion.installmentNumber === installmentNumber ? suggestion : null);
    if (!selected) throw new Error("A despesa selecionada não corresponde mais à cobrança. Analise novamente.");
    review = {
      status: "identified",
      resolution: identifiedFinancialInboxResolution({
        kind: "reminder", targetType: "expense", targetId: expenseId, installmentNumber,
        financialState: "open", mode: "manual",
        confidence: ["document", "identity"].includes(selected.matchStrength ?? "") ? "high" : "medium",
        reasons: selected.reasons, at: now, by: actor.uid,
      }),
      resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
      reviewedAt: now,
      reviewedBy: actor.uid,
      updatedAt: now,
    };
  }
  const payment = await readInboxReminderPayment({
    transaction, workspaceId: message.workspaceId, expenseId, expense, installmentNumber,
    legacyReminders: hasTarget ? [message] : undefined,
  });
  if (message.linkedProvisionId && (payment?.kind !== "matched" || !isConfirmedSecondaryInboxReminder(
    message, payment.sourceMessageId, expenseId, expense, installmentNumber, payment.single, payment.primaryProvisionId,
  ))) {
    throw new Error("A origem da provisão conciliada diverge do lembrete.");
  }
  const plan = payment?.kind === "matched" ? planInboxReminderPayment({ ...message, ...review }, payment, now) : null;
  if (hasTarget && !plan) return { message, expenseId, duplicate: true };
  const patch = { ...review, ...plan?.patch };
  transaction.update(messageRef, patch);
  transaction.create(messageRef.collection("events").doc(), {
    type: !hasTarget ? "CHARGE_IDENTIFIED_AS_EXISTING" : plan?.transition === "archive"
      ? "MESSAGE_ARCHIVED_AFTER_FINANCIAL_HANDOFF" : plan?.transition === "action_required"
        ? "BANK_PAYMENT_ACTION_REQUIRED" : "EXISTING_INBOX_REMINDER_PROJECTED",
    at: now, actorId: actor.uid, workspaceId: message.workspaceId,
    expenseId, installmentNumber, paymentRequestId: plan?.patch.paymentRequestId ?? null, previousStatus: message.status,
  });
  return { message: { ...message, ...patch } as FinancialInboxMessage, expenseId, duplicate: false };
}

export async function linkInboxChargeToExistingExpense(
  id: string,
  expenseId: string,
  actor: PaymentActor,
  expectedWorkspaceId: string,
  installmentNumber: number | null = null,
  resolutionOnly = false,
  documentConfirmation?: ConfirmedInboxDocumentInput,
  expenseAccountingConfirmation?: { accountPlanId: string; resultCenterId: string; apportionments?: Array<{ resultCenter: string; percentage: number }> },
  assertCurrent?: InboxLinkGuard,
) {
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(id);
  const expenseRef = financialDbAdmin.collection("expenses").doc(expenseId);
  const now = new Date().toISOString();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const [messageSnapshot, expenseSnapshot] = await Promise.all([
      transaction.get(messageRef),
      transaction.get(expenseRef),
    ]);
    if (!messageSnapshot.exists) throw new Error("Cobrança recebida não encontrada.");
    if (!expenseSnapshot.exists) throw new Error("Despesa não encontrada.");
    const message = { id: messageSnapshot.id, ...messageSnapshot.data() } as FinancialInboxMessage;
    if (message.workspaceId !== expectedWorkspaceId) throw new Error("Cobrança recebida não encontrada.");
    if (message.mobilePurchaseWorkflow === "deferred_cash_audit_v1") throw new Error("A foto é evidência documental da sangria e aguarda tratamento financeiro na origem.");
    const expense = expenseSnapshot.data() || {};
    if (expense.workspaceId !== expectedWorkspaceId) throw new Error("Despesa não encontrada.");
    if (await isDirectExpenseBoletoTarget(transaction, expenseId, expense, installmentNumber)) {
      throw new Error("O boleto direto exige um PDF idêntico ao anexo canônico e a conferência do pedido atual.");
    }
    await assertCurrent?.assert(transaction, message, expense, expenseId);
    assertExpenseAllowsNewPayment(expense);
    if (resolutionOnly) {
      if (documentConfirmation || expenseAccountingConfirmation) {
        throw new Error("A identificação do lembrete não recebe confirmação documental ou contábil.");
      }
      return resolveInboxExpenseReminder({ transaction, messageRef, message, expenseId, expense, installmentNumber, actor, now });
    }
    if (documentConfirmation && message.linkedExpenseId === expenseId
      && message.linkedExpenseInstallmentNumber == null) {
      confirmFinancialInboxDocument(message.classification, documentConfirmation);
      if (!expenseAccountingConfirmation) throw new Error("Confirme a classificação contábil da despesa.");
      assertConfirmedExistingExpense(expense, id, documentConfirmation, expenseAccountingConfirmation);
      return { message, expenseId, duplicate: true };
    }
    if (documentConfirmation) {
      if (!expenseAccountingConfirmation || installmentNumber != null) {
        throw new Error("A confirmação documental exige despesa real única e classificação contábil confirmada.");
      }
      if (message.paymentRequestId) throw new Error("A cobrança já possui pedido de pagamento; confira antes de vincular.");
      assertConfirmedExistingExpense(expense, id, documentConfirmation, expenseAccountingConfirmation);
    }
    if (message.linkedExpenseId && message.linkedExpenseId !== expenseId) {
      throw new Error("A cobrança já está vinculada a outra despesa.");
    }
    if (expense.provisionType === "forecast") throw new Error("A cobrança deve ser vinculada à despesa real, não à previsão.");
    const confirmedClassification = documentConfirmation
      ? confirmFinancialInboxDocument(message.classification, documentConfirmation)
      : message.classification;
    if (["tax", "fgts", "inss_darf"].includes(confirmedClassification.documentType)
      && !confirmedClassification.fiscalIdentity) {
      throw new Error("Reanalise o documento fiscal antes de vinculá-lo a uma despesa.");
    }
    if (documentConfirmation && expense.fiscalIdentity
      && !compareFiscalIdentities(confirmedClassification.fiscalIdentity,
        expense.fiscalIdentity as FinancialInboxMessage["classification"]["fiscalIdentity"]).compatible) {
      throw new Error("A natureza fiscal da guia diverge da despesa.");
    }
    const reevaluatedSuggestion = chooseExistingExpenseSuggestion(confirmedClassification, [{ id: expenseId, ...expense }]);
    const selectedAlternative = reevaluatedSuggestion.alternatives?.find((alternative) => (
      alternative.expenseId === expenseId
      && alternative.installmentNumber === installmentNumber
    )) ?? null;
    if (installmentNumber != null && !selectedAlternative) {
      throw new Error("A parcela selecionada não corresponde mais à cobrança. Analise novamente.");
    }
    const exactSuggestion = reevaluatedSuggestion.status === "suggested"
      && reevaluatedSuggestion.installmentNumber === installmentNumber
      ? reevaluatedSuggestion
      : null;
    const installments = Array.isArray(expense.installments)
      ? expense.installments as Array<Record<string, unknown>>
      : [];
    const installmentIndex = installmentNumber == null
      ? -1
      : installments.findIndex((installment, index) => Number(installment.number ?? index + 1) === installmentNumber);
    if (installmentNumber != null && installmentIndex < 0) throw new Error("A parcela sugerida não existe mais.");
    const targetInstallment = installmentIndex >= 0 ? installments[installmentIndex] : null;
    if (message.linkedExpenseId === expenseId
      && (installmentNumber == null || message.linkedExpenseInstallmentNumber === installmentNumber)) {
      return { message, expenseId, duplicate: true };
    }
    if (targetInstallment?.financialInboxMessageId && targetInstallment.financialInboxMessageId !== id) {
      throw new Error("A parcela já está vinculada a outra cobrança recebida.");
    }
    if (installmentNumber == null && expense.financialInboxMessageId && expense.financialInboxMessageId !== id) {
      throw new Error("A despesa já está vinculada a outra cobrança recebida.");
    }
    const obligationId = String(expense.obligationId || `obl_${expenseId}`);
    const obligationRef = financialDbAdmin.collection("financialObligations").doc(obligationId);
    const previousObligationId = message.obligationId && message.obligationId !== obligationId
      ? message.obligationId
      : null;
    const previousObligationRef = previousObligationId
      ? financialDbAdmin.collection("financialObligations").doc(previousObligationId)
      : null;
    const [obligationSnapshot, previousObligationSnapshot] = await Promise.all([
      transaction.get(obligationRef),
      previousObligationRef ? transaction.get(previousObligationRef) : Promise.resolve(null),
    ]);
    const obligation = obligationSnapshot.data() || {};
    if (documentConfirmation) {
      const barcodeHash = paymentBarcodeHash(confirmedClassification.barcode);
      const expenseBarcodeHash = (expense.documentIdentity as { barcodeHash?: unknown } | null | undefined)?.barcodeHash;
      const obligationBarcodeHash = (obligation.documentIdentity as { barcodeHash?: unknown } | null | undefined)?.barcodeHash;
      if ((expenseBarcodeHash && expenseBarcodeHash !== barcodeHash)
        || (obligationBarcodeHash && obligationBarcodeHash !== barcodeHash)) {
        throw new Error("A guia diverge do código já registrado na despesa ou obrigação.");
      }
    }
    if (previousObligationSnapshot?.exists
      && String(previousObligationSnapshot.get("primaryInboxMessageId") ?? "") === id) {
      throw new Error("A cobrança principal não pode ser movida sem revisar toda a obrigação.");
    }
    const previousPrimaryMessageId = previousObligationSnapshot?.exists
      ? String(previousObligationSnapshot.get("primaryInboxMessageId") ?? "").trim()
      : "";
    const previousPrimaryMessageRef = previousPrimaryMessageId
      ? financialDbAdmin.collection("financialInboxMessages").doc(previousPrimaryMessageId)
      : null;
    const previousPrimaryMessageSnapshot = previousPrimaryMessageRef
      ? await transaction.get(previousPrimaryMessageRef)
      : null;
    const primaryMessageId = String(obligation.primaryInboxMessageId || expense.financialInboxMessageId || id);
    const primaryMessageRef = financialDbAdmin.collection("financialInboxMessages").doc(primaryMessageId);
    const primaryMessageSnapshot = primaryMessageId === id ? messageSnapshot : await transaction.get(primaryMessageRef);
    const primaryMessage = primaryMessageSnapshot.exists
      ? { id: primaryMessageSnapshot.id, ...primaryMessageSnapshot.data() } as FinancialInboxMessage
      : null;
    const expenseDateKey = (value: unknown, competence = false) => {
      const date = value && typeof (value as { toDate?: unknown }).toDate === "function"
        ? (value as { toDate: () => Date }).toDate()
        : value ? new Date(value as string | number | Date) : null;
      if (!date || Number.isNaN(date.getTime())) return null;
      const iso = date.toISOString().slice(0, 10);
      return competence ? iso.slice(0, 7) : iso;
    };
    const classificationSource = exactSuggestion?.status === "suggested" ? exactSuggestion : selectedAlternative;
    const classification = {
      ...confirmedClassification,
      supplierName: confirmedClassification.supplierName || String(expense.supplier || "") || null,
      amountCents: confirmedClassification.amountCents == null && Number(classificationSource?.amountCents ?? expense.totalValue) > 0
        ? Math.round(Number(classificationSource?.amountCents ?? Number(expense.totalValue) * 100))
        : confirmedClassification.amountCents,
      dueDate: confirmedClassification.dueDate || classificationSource?.dueDate || expenseDateKey(expense.dueDate),
      competence: confirmedClassification.competence || expenseDateKey(expense.competenceDate, true),
    };
    const directSettlementId = String(targetInstallment?.linkedBankTransactionId ?? "").trim();
    const existingSettlement = exactSuggestion?.existingSettlement
      ?? (directSettlementId ? { transactionId: directSettlementId, paidAt: isoDateKey(targetInstallment?.paidAt) } : null);
    const existingBankPayment = exactSuggestion?.existingBankPayment
      ?? (existingSettlement || !targetInstallment ? null : existingPayment(targetInstallment));
    const inboxState = inboxStateForExistingMatch(existingSettlement, existingBankPayment);
    const billingIdentity = mergeBillingIdentities(
      (expense.billingIdentity as FinancialInboxMessage["classification"]["billingIdentity"]) ?? {
        supplierTaxId: null,
        customerAccount: null,
        contractNumber: null,
        serviceType: null,
        serviceNumbers: [],
      },
      [confirmedClassification.billingIdentity],
    );
    const documentIdentity = mergeFinancialDocumentIdentities(
      expense.documentIdentity ?? obligation.documentIdentity,
      financialDocumentIdentityFromClassification(classification, id),
    );
    const fiscalIdentity = confirmedClassification.fiscalIdentity
      ?? expense.fiscalIdentity
      ?? obligation.fiscalIdentity
      ?? null;
    const identityPatch = {
      aliases: mergeExpenseAliases(expense.aliases, message.subject),
      billingIdentity,
      documentIdentity,
      fiscalIdentity,
      updatedAt: Timestamp.now(),
    };
    if (installmentIndex >= 0) {
      const nextInstallments = installments.map((installment, index) => index === installmentIndex
        ? {
            ...installment,
            financialInboxMessageId: id,
            financialInboxLinkedAt: now,
            financialInboxLinkedBy: actor.uid,
            documentIdentity: mergeFinancialDocumentIdentities(
              installment.documentIdentity,
              financialDocumentIdentityFromClassification(classification, id),
            ),
          }
        : installment);
      transaction.set(expenseRef, {
        ...identityPatch,
        installments: nextInstallments,
      }, { merge: true });
    } else {
      transaction.set(expenseRef, {
        ...identityPatch,
        financialInboxMessageId: id,
      }, { merge: true });
    }
    const isNewCharge = (
      Boolean(documentConfirmation)
      || expense.financialInboxMessageId === id
      || String(expense.originModule ?? "") === "financial_inbox"
      || Boolean(expense.reconciledProvisionId)
    );
    const financialState = existingSettlement
      ? "reconciled" as const
      : existingBankPayment
        ? inboxState.status === "scheduled" || inboxState.status === "awaiting_statement"
          ? "scheduled" as const
          : "payment_prepared" as const
        : "open" as const;
    const resolution = identifiedFinancialInboxResolution({
      kind: isNewCharge ? "new_charge" : "reminder",
      targetType: "expense",
      targetId: expenseId,
      installmentNumber,
      financialState,
      mode: "manual",
      confidence: classificationSource?.matchStrength === "document" || classificationSource?.matchStrength === "identity"
        ? "high"
        : "medium",
      reasons: classificationSource?.reasons ?? [],
      at: now,
      by: actor.uid,
    });
    const archiveAfterHandoff = ["scheduled", "awaiting_statement", "reconciled"].includes(inboxState.status)
      && Boolean(existingBankPayment?.transactionId || existingSettlement?.transactionId);
    const persistedResolution = archiveAfterHandoff
      ? { ...resolution, status: "archived" as const }
      : resolution;
    const persistedMessageStatus = archiveAfterHandoff
      ? "archived" as const
      : inboxState.status;
    const archivePlan = archiveAfterHandoff
      ? financialInboxManualArchivePlan(message, new Date(now))
      : null;
    const currentThreadMessage = inboxThreadMessage({
      ...message,
      status: persistedMessageStatus,
      resolution: persistedResolution,
    });
    const primaryThreadMessages = primaryMessage?.thread?.messages
      ?? (primaryMessage ? [inboxThreadMessage(primaryMessage)] : []);
    const threadMessages = mergeInboxThreadMessages(
      obligation.inboxMessageSummaries,
      primaryThreadMessages,
      [currentThreadMessage],
    );
    const thread = { primaryMessageId, messageCount: threadMessages.length, messages: threadMessages };
    if (previousObligationRef && previousObligationSnapshot?.exists) {
      const previousSummaries = Array.isArray(previousObligationSnapshot.get("inboxMessageSummaries"))
        ? previousObligationSnapshot.get("inboxMessageSummaries") as Array<{ id?: string }>
        : [];
      const remainingSummaries = previousSummaries.filter((entry) => entry.id !== id);
      transaction.set(previousObligationRef, {
        inboxMessageIds: FieldValue.arrayRemove(id),
        inboxMessageSummaries: remainingSummaries,
        updatedAt: now,
      }, { merge: true });
      if (previousPrimaryMessageRef && previousPrimaryMessageSnapshot?.exists) {
        transaction.set(previousPrimaryMessageRef, {
          thread: {
            primaryMessageId: previousPrimaryMessageId,
            messageCount: remainingSummaries.length,
            messages: remainingSummaries,
          },
          updatedAt: now,
        }, { merge: true });
      }
    }
    transaction.set(obligationRef, {
      id: obligationId,
      billingIdentity,
      documentIdentity,
      fiscalIdentity,
      primaryInboxMessageId: primaryMessageId,
      inboxMessageIds: FieldValue.arrayUnion(id),
      inboxMessageSummaries: threadMessages,
      updatedAt: now,
    }, { merge: true });
    if (primaryMessageId !== id) transaction.set(primaryMessageRef, { thread, updatedAt: now }, { merge: true });
    transaction.set(messageRef, {
      status: persistedMessageStatus,
      bankState: inboxState.bankState,
      bankTransactionId: existingBankPayment?.transactionId ?? existingSettlement?.transactionId ?? null,
      linkedExpenseId: expenseId,
      linkedExpenseInstallmentNumber: installmentNumber,
      linkedProvisionId: expense.reconciledProvisionId || null,
      obligationId,
      thread,
      resolution: persistedResolution,
      resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
      classification: { ...classification, billingIdentity },
      searchTerms: buildFinancialInboxSearchTerms({
        ...message,
        classification: { ...classification, billingIdentity },
      }),
      searchIndexVersion: FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
      searchIndexedAt: now,
      existingBankPayment,
      existingSettlement,
      ...(classificationSource ? {
        existingExpenseSuggestion: {
          ...message.existingExpenseSuggestion,
          status: "linked",
          expenseId,
          installmentNumber,
          installmentTotal: classificationSource.installmentTotal,
          description: classificationSource.description,
          supplier: classificationSource.supplier,
          amountCents: classificationSource.amountCents,
          dueDate: classificationSource.dueDate,
          reasons: classificationSource.reasons,
          paymentState: existingSettlement ? "paid" : existingBankPayment ? "scheduled" : "needs_scheduling",
          existingBankPayment,
          existingSettlement,
        },
      } : {}),
      reviewedAt: now,
      reviewedBy: actor.uid,
      ...(assertCurrent ? { pepperLinkedCheckpoint: assertCurrent.checkpoint(expenseId, now) } : {}),
      ...(archivePlan ? {
        archivedAt: now,
        archivedBy: "system:financial-inbox-handoff",
        archivedFromStatus: "identified",
        retentionClass: archivePlan.retentionClass,
        purgeEligibleAt: archivePlan.purgeEligibleAt,
        retentionPolicyVersion: FINANCIAL_INBOX_RETENTION_POLICY_VERSION,
      } : {}),
      updatedAt: now,
    }, { merge: true });
    transaction.create(messageRef.collection("events").doc(), {
      type: installmentNumber == null ? "CHARGE_LINKED_MANUALLY" : "CHARGE_LINKED_TO_EXISTING_INSTALLMENT",
      at: now,
      actorId: actor.uid,
      actorEmail: actor.email ?? null,
      expenseId,
      installmentNumber,
      bankPaymentTransactionId: existingBankPayment?.transactionId ?? null,
      statementTransactionId: existingSettlement?.transactionId ?? null,
      obligationId,
      resolutionOnly: false,
      documentConfirmation: documentConfirmation ? {
        amountCents: classification.amountCents,
        dueDate: classification.dueDate,
        competence: classification.competence,
        barcodeHash: paymentBarcodeHash(classification.barcode),
        taxpayerTaxId: classification.fiscalIdentity?.taxpayerTaxId ?? null,
        accountPlanId: expenseAccountingConfirmation?.accountPlanId ?? null,
        resultCenterId: expenseAccountingConfirmation?.resultCenterId ?? null,
        apportionments: expenseAccountingConfirmation?.apportionments ?? null,
      } : null,
    });
    if (archiveAfterHandoff) transaction.set(messageRef.collection("events").doc(), {
      type: "MESSAGE_ARCHIVED_AFTER_FINANCIAL_HANDOFF",
      at: now,
      actorId: "system:financial-inbox-handoff",
      paymentRequestId: null,
      bankTransactionId: existingBankPayment?.transactionId ?? existingSettlement?.transactionId ?? null,
      previousStatus: message.status,
    });
    return {
      message: {
        ...message,
        status: persistedMessageStatus,
        bankState: inboxState.bankState,
        bankTransactionId: existingBankPayment?.transactionId ?? existingSettlement?.transactionId ?? null,
        resolution: persistedResolution,
        classification: { ...classification, billingIdentity },
        linkedExpenseId: expenseId,
        ...(archivePlan ? {
          archivedAt: now,
          archivedBy: "system:financial-inbox-handoff",
          archivedFromStatus: "identified" as const,
        } : {}),
      },
      expenseId,
      duplicate: message.linkedExpenseId === expenseId,
    };
  });
}

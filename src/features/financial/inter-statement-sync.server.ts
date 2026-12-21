import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { REVIEW_SAMPLE_LIMIT, type ConflictEvent, type ReviewDetail, type ReviewSample } from "./inter-statement-review.server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import {
  beginStatementAttempt, finishStatementAttempt, interStatementStateId, statementFailure,
  type StatementCounts,
} from "./inter-statement-run.server";
import {
  checkInterCreditHistory, configuredInterStatementAccount, creditDocuments, indexInterLedgerDocument, interCreditLedgerMatches, interLedgerIndexRef, ledgerIdentity, prepareInterCredit,
  INTER_STATEMENT_ACTOR, interStatementCreditReviewRef, matchesCreditReview, readInterLedgerAccountWorkspace, proveInterCashDepositOrigin, readInterLedgerIndex, updateStatementCreditEvidence,
} from "./inter-statement-ledger-index.server";
import {
  applyInterCreditWindowObservations, collectInterCreditObservations, mergeInterCreditWindowObservations,
  readInterObservationLocators, resolveConfirmedInterReceipt, suspendDecisionsAfterIncompleteWindow, type InterCreditWindowObservation,
} from "./inter-credit-receipt.server";
import { drainInterCreditWindow, recoverIncompleteInterCreditWindow, reopenInterCreditWindow, stageInterCreditWindow } from "./inter-credit-window.server";
import { creditIdentity, readCumulativeStatementCreditIdentity, strictCreditCents } from "./lib/inter-credit-identity";
import { bankReceiverDocumentHashes, compatibleBankReceiverDocuments, documentHash } from "@/lib/integrations/inter/statement-beneficiary";
import {
  interStatementSessionDocumentId,
  inspectStatementBatch,
  interStatementTransactionDocumentId,
  listInterStatementEntries,
  statementIdentity,
  statementIdentityForEntry,
  statementReferenceExternalId,
  type InterStatementEntry,
} from "@/lib/integrations/inter/statements.server";
import {
  findExpenseMatchSuggestion,
  refreshStatementSessionItem,
  sanitizeStatementSessionItemForFirestore,
  type StatementExpenseMatchCandidate,
  type StatementExpenseMatchSuggestion,
} from "@/features/financial/lib/inter-statement-reconciliation";
import { inferStatementPaymentMethodFromText } from "@/features/financial/lib/statement-payment-method";
import { queueMatchedBankPayment } from "@/features/financial/obligations/service.server";
import {
  findExpectedBankDebitGroupMatches,
  findExpectedBankDebitMatch,
  expectedDebitPrincipalForExpense,
  settleExpectedDebitInstallments,
  type ExpectedBankDebitCandidate,
} from "@/features/financial/payment-requests/expected-bank-debits";
import { planPaymentRequestStatementSettlement } from "@/features/financial/payment-requests/statement-settlement";
import type { BankPaymentRequest } from "@/features/financial/payment-requests/types";
import { supplierPixSourceFingerprint } from "@/features/financial/payment-requests/expense-supplier-pix.server";
import {
  observeBarcodeStatementSettlement,
  planLateChargeBreakdown,
} from "@/features/financial/payment-requests/barcode-amounts";
import { financialExpenseAccountingFields } from "@/features/financial/lib/expense-accounting-contract";
import {
  enqueueExpenseBoletoInboxProjection,
  projectExpenseBoletoInboxAfterCommit,
} from "@/features/financial/inbox/expense-boleto-projection.server";
import { currentExpenseBoletoTarget } from "@/features/financial/inbox/existing-expense-boleto";
import { planFinancialInboxPaymentProjection } from "@/features/financial/inbox/payment-projection";
import { financialInboxExpensePaymentTarget, matchesFinancialInboxPaymentSource } from "@/features/financial/inbox/payment-evidence.server";
import type { FinancialInboxMessage } from "@/features/financial/inbox/types";

const TIME_ZONE = "America/Belem";
const SYSTEM_ACTOR = INTER_STATEMENT_ACTOR;
// As buscas de obrigações continuam limitadas por fonte. O ledger é
// consultado por conta e referência, sem inferir unicidade de um censo truncado.
const MATCH_QUERY_LIMITS = {
  pendingExpenses: 500,
  partiallyPaidExpenses: 250,
  reportedPayments: 100,
  expectedBankDebits: 100,
} as const;
const IMPORT_ALIAS_LIMIT = 100;
const PIX_RECOVERY_CENSUS_LIMIT = 2;
const PIX_RECOVERY_SESSION_LIMIT = 100;

type PendingExpenseMatch = StatementExpenseMatchCandidate;

type ImportAliasData = {
  id: string;
  pattern: string;
  matchType: "contains" | "startsWith" | "endsWith" | "exact";
  caseSensitive: boolean;
  accountPlanId?: string;
  accountPlanName?: string;
  resultCenterId?: string;
  resultCenterName?: string;
  supplier?: string;
  descriptionOverride?: string;
};

type StatementPaymentMethod = {
  id: string;
  type: "debit_card" | "credit_card" | "pix" | "transfer" | "cash";
  label: string;
};

type ExistingInterLedgerCandidate = {
  transactionId: string;
  direction: "in" | "out";
  amount: number;
  date: Date;
  description: string;
  expenseId?: string;
  installmentNumber?: number;
  references: string[];
};

function resolvedLedgerCandidate(
  transactionId: string,
  data: Record<string, unknown>,
): ExistingInterLedgerCandidate | null {
  const expenseId = String(data.linkedExpenseId || data.expenseId || "").trim();
  const date = asDate(data.date || data.paidAt || data.createdAt);
  const amount = Number(data.amount) || 0;
  if (data.auditStatus !== "resolved" || !expenseId || !date || amount <= 0) return null;
  return {
    transactionId,
    direction: data.direction === "in" || data.type === "transfer_in" ? "in" : "out",
    amount,
    date,
    description: String(data.description || "Movimentação Banco Inter"),
    expenseId,
    installmentNumber: typeof data.installmentNumber === "number" ? data.installmentNumber : undefined,
    references: Array.isArray(data.bankReferences)
      ? data.bankReferences.map(String).filter(Boolean)
      : [],
  };
}

function dateInTimeZone(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function asDate(value: unknown) {
  if (value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function statementDate(isoDate: string) {
  return new Date(`${isoDate}T12:00:00-03:00`);
}

function aliasMatches(description: string, alias: ImportAliasData) {
  const haystack = alias.caseSensitive ? description : description.toLocaleLowerCase("pt-BR");
  const needle = alias.caseSensitive ? alias.pattern : alias.pattern.toLocaleLowerCase("pt-BR");
  if (!needle) return false;
  if (alias.matchType === "exact") return haystack === needle;
  if (alias.matchType === "startsWith") return haystack.startsWith(needle);
  if (alias.matchType === "endsWith") return haystack.endsWith(needle);
  return haystack.includes(needle);
}

function normalizedText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase("pt-BR");
}

function canAutoMatchExpense(entry: InterStatementEntry) {
  if (entry.amount >= 0) return false;
  const text = normalizedText(`${entry.description} ${entry.operationType} ${entry.transactionType}`);
  return !text.includes("FATURA") && !text.includes("ESTORNO") && !text.includes("DEVOLUCAO");
}

function ledgerDirection(data: Record<string, unknown>) {
  const inferred = data.type === "transfer_in" || data.type === "revenue" ? "in"
    : data.type === "expense" || data.type === "expense_payment" ? "out" : null;
  if (data.direction === "in" || data.direction === "out") {
    return inferred === null || inferred === data.direction ? data.direction : null;
  }
  return inferred;
}

function buildSummary(items: Array<Record<string, unknown>>) {
  return {
    total: items.length,
    pending: items.filter((item) => String(item.status || "") === "pending").length,
    audited: items.filter((item) => String(item.status || "") === "audited").length,
    ignored: items.filter((item) => String(item.status || "") === "ignored").length,
    completed: items.filter((item) => String(item.status || "") === "completed").length,
  };
}

function statementMetadata(entry: InterStatementEntry) {
  return {
    bankStatementData: entry.raw,
    bankReferences: entry.references,
    bankOperationType: entry.operationType || null,
    bankTransactionType: entry.transactionType || null,
  };
}

function numericBankValue(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? Math.abs(value) : 0;
  if (typeof value !== "string") return 0;
  const normalized = value.replace(/R\$/gi, "").replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? Math.abs(parsed) : 0;
}

function extractBankCharges(value: unknown) {
  let interest = 0;
  let fine = 0;
  function visit(current: unknown, depth = 0) {
    if (!current || typeof current !== "object" || depth > 5) return;
    for (const [key, entry] of Object.entries(current as Record<string, unknown>)) {
      const normalizedKey = normalizedText(key);
      if (/JUROS|MORA/.test(normalizedKey)) interest = Math.max(interest, numericBankValue(entry));
      else if (/MULTA/.test(normalizedKey)) fine = Math.max(fine, numericBankValue(entry));
      else visit(entry, depth + 1);
    }
  }
  visit(value);
  return { interest: Number(interest.toFixed(2)), fine: Number(fine.toFixed(2)) };
}

function extractBankBeneficiaryIdentifiers(value: unknown) {
  const identifiers = new Set<string>();
  function visit(current: unknown, depth = 0) {
    if (!current || typeof current !== "object" || depth > 5) return;
    for (const [key, entry] of Object.entries(current as Record<string, unknown>)) {
      const normalizedKey = normalizedText(key);
      if (
        typeof entry === "string"
        && /(CPF|CNPJ|DOCUMENTO|CHAVE.*PIX|PIX.*CHAVE|PIXKEY|CONTA.*DESTINO)/.test(normalizedKey)
        && entry.trim()
      ) {
        identifiers.add(entry.trim());
      } else if (entry && typeof entry === "object") {
        visit(entry, depth + 1);
      }
    }
  }
  visit(value);
  return [...identifiers];
}

function cents(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(Math.abs(number) * 100) : NaN;
}

function uniqueStrongPixReferences(entry: InterStatementEntry) {
  const references = [...new Set(entry.references.map((value) => value.trim()))];
  const requests = references.filter((value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value));
  const endToEnd = references.filter((value) => /^E[A-Za-z0-9]{20,40}$/.test(value));
  return requests.length <= 1 && endToEnd.length <= 1
    ? { requestId: requests[0], endToEndId: endToEnd[0] }
    : null;
}

function originalPixIdentity(entry: InterStatementEntry, source: Record<string, unknown>) {
  const references = source.bankReferences;
  if (!Array.isArray(references) || !references.every((value) => typeof value === "string")) return false;
  const original = uniqueStrongPixReferences({ ...entry, references });
  const current = uniqueStrongPixReferences(entry);
  const originalDocuments = bankReceiverDocumentHashes(source.bankStatementData);
  const currentDocuments = bankReceiverDocumentHashes(entry.raw);
  return Boolean(original && current && (original.requestId || original.endToEndId)
    && original.requestId === current.requestId && original.endToEndId === current.endToEndId
    && originalDocuments.length === 1 && currentDocuments.length === 1
    && compatibleBankReceiverDocuments(originalDocuments, currentDocuments));
}

export function buildSessionItem(params: {
  entry: InterStatementEntry;
  transactionId: string;
  accountId: string;
  accountName: string;
  alias?: ImportAliasData;
  match?: PendingExpenseMatch | null;
  suggestion?: StatementExpenseMatchSuggestion | null;
  existingLedger?: ExistingInterLedgerCandidate | null;
  paymentMethod?: StatementPaymentMethod | null;
}) {
  const { entry, transactionId, accountId, accountName, alias, match, suggestion, existingLedger, paymentMethod } = params;
  const isDebit = entry.amount < 0;
  const prelinkedSuggestion = suggestion?.confidence === "high" ? suggestion : null;
  const linkedExpenseId = match?.expenseId || prelinkedSuggestion?.expenseId || existingLedger?.expenseId || "";
  const suggestedExpense = match || suggestion;
  const linkedExpenseDescription = suggestedExpense?.expenseDescription || existingLedger?.description || "";
  const linkedInstallmentNumber = suggestedExpense?.installmentNumber || existingLedger?.installmentNumber;
  const description = alias?.descriptionOverride || linkedExpenseDescription || entry.description;
  const additionalCharges = suggestion?.additionalCharges || 0;
  const bankCharges = extractBankCharges(entry.raw);
  const bankChargeTotal = bankCharges.interest + bankCharges.fine;
  const chargesMatchBankBreakdown = additionalCharges > 0 && Math.abs(bankChargeTotal - additionalCharges) <= 0.05;
  const suggestedPrincipal = suggestedExpense?.settlementPrincipalValue || suggestedExpense?.value;
  const suggestedInterest = suggestedExpense?.interest || (chargesMatchBankBreakdown ? bankCharges.interest : 0);
  const suggestedFine = suggestedExpense?.fine || (chargesMatchBankBreakdown ? bankCharges.fine : 0);

  return {
    id: transactionId,
    origin: "bank_statement",
    syncSource: "inter_api",
    externalTransactionId: entry.externalId,
    linkedBankTransactionId: transactionId,
    ...statementMetadata(entry),
    date: entry.date,
    amount: entry.amount,
    rawDescription: entry.description,
    matchedAliasId: alias?.id || null,
    suggestedExpenseId: suggestedExpense?.expenseId || linkedExpenseId || null,
    suggestedExpenseDescription: linkedExpenseDescription || null,
    suggestedInstallmentNumber: linkedInstallmentNumber || null,
    suggestedInstallmentValue: suggestedPrincipal || (existingLedger ? Math.abs(entry.amount) : null),
    suggestedAdditionalCharges: additionalCharges || null,
    suggestedReportedPaymentId: suggestedExpense?.reportedPaymentId || null,
    suggestedReportedLinkId: suggestedExpense?.reportedLinkId || null,
    suggestedConfidence: suggestion?.confidence || (match || existingLedger ? "high" : null),
    expenseDraft: {
      mode: linkedExpenseId ? "existing" : "new",
      linkedExpenseId,
      reportedPaymentId: suggestedExpense?.reportedPaymentId || "",
      reportedLinkId: suggestedExpense?.reportedLinkId || "",
      purchaseOrderId: "",
      purchaseLinkMode: "goods",
      allocatedAmount: Math.abs(entry.amount),
      settlementBaseValue: suggestedPrincipal || Math.abs(entry.amount),
      settlementInstallmentNumber: suggestedExpense?.installmentNumber || 0,
      interest: suggestedInterest,
      fine: suggestedFine,
      discount: suggestedExpense?.discount || 0,
      abatement: suggestedExpense?.abatement || 0,
      chargesAccountPlanId: suggestedExpense?.chargesAccountPlanId || "",
      chargesAccountPlanName: suggestedExpense?.chargesAccountPlanName || "",
      description,
      supplier: alias?.supplier || suggestedExpense?.supplier || "",
      accountPlanId: alias?.accountPlanId || "",
      accountPlanName: alias?.accountPlanName || "",
      hasAccountAllocations: false,
      accountAllocations: [],
      isApportioned: false,
      resultCenterId: alias?.resultCenterId || "",
      resultCenterName: alias?.resultCenterName || "",
      apportionments: [],
      splitAllocationMode: "amount",
      splitExpenses: [],
      competenceDate: `${entry.date.slice(0, 7)}-01`,
      dueDate: entry.date,
      notes: `Sincronizado automaticamente do Banco Inter: ${entry.description}`,
    },
    financialDraft: {
      movementKind: "standard",
      date: entry.date,
      description,
      accountId,
      accountName,
      paymentMethodId: paymentMethod?.id || "",
      paymentMethodLabel: paymentMethod?.label || "",
      counterpartyAccountId: "",
      counterpartyAccountName: "",
      counterpartyPaymentMethodId: "",
      counterpartyPaymentMethodLabel: "",
      notes: entry.description,
    },
    status: existingLedger || !isDebit ? "completed" : "pending",
  };
}

function beneficiaryMatchingFields(source: Record<string, unknown>) {
  const snapshot = source.beneficiarySnapshot && typeof source.beneficiarySnapshot === "object"
    ? source.beneficiarySnapshot as Record<string, unknown>
    : {};
  const strings = (values: unknown[]) => values.flatMap((value) => (
    typeof value === "string" || typeof value === "number"
      ? [String(value).trim()]
      : []
  )).filter(Boolean);
  return {
    beneficiaryAliases: strings([
      source.employeeName,
      source.supplier,
      source.beneficiaryName,
      snapshot.name,
    ]),
    beneficiaryIdentifiers: strings([
      source.employeeCpf,
      source.beneficiaryDocument,
      source.pixKey,
      snapshot.document,
      snapshot.documentHash,
      snapshot.maskedPaymentDestination,
    ]),
  };
}

async function loadPendingExpenseMatches() {
  const [pendingSnapshot, partialSnapshot, reportedPaymentsSnapshot] = await Promise.all([
    financialDbAdmin.collection("expenses").where("status", "==", "pending").limit(MATCH_QUERY_LIMITS.pendingExpenses).get(),
    financialDbAdmin.collection("expenses").where("status", "==", "partially_paid").limit(MATCH_QUERY_LIMITS.partiallyPaidExpenses).get(),
    financialDbAdmin.collection("payments").where("status", "==", "REPORTED").limit(MATCH_QUERY_LIMITS.reportedPayments).get(),
  ]);
  const complete =
    pendingSnapshot.size < MATCH_QUERY_LIMITS.pendingExpenses &&
    partialSnapshot.size < MATCH_QUERY_LIMITS.partiallyPaidExpenses &&
    reportedPaymentsSnapshot.size < MATCH_QUERY_LIMITS.reportedPayments;
  const expenseDocuments = [...pendingSnapshot.docs, ...partialSnapshot.docs];
  const expenseCandidates = expenseDocuments.flatMap((document): PendingExpenseMatch[] => {
    const expense = document.data();
    if (expense.originModule === "purchasing") return [];
    const outstandingBalance = Number(expense.settlementSummary?.balanceAmountCents) / 100;
    if (expense.status === "partially_paid" && outstandingBalance > 0) {
      const dueDate = asDate(expense.dueDate);
      if (!dueDate) return [];
      return [{
        candidateKey: `balance:${document.id}`,
        expenseId: document.id,
        expenseDescription: String(expense.description || "Despesa"),
        supplier: String(expense.supplier || ""),
        dueDate,
        value: outstandingBalance,
        settlementPrincipalValue: outstandingBalance,
        ...beneficiaryMatchingFields(expense),
      }];
    }
    const installments = Array.isArray(expense.installments)
      ? expense.installments.filter(
          (installment: Record<string, unknown>) =>
            installment.status !== "paid" &&
            installment.status !== "cancelled" &&
            Number(installment.value) > 0
        )
      : [];

    if (installments.length > 0) {
      return installments.flatMap((installment: Record<string, unknown>, index: number) => {
        const dueDate = asDate(installment.dueDate) || asDate(expense.dueDate);
        if (!dueDate) return [];
        return [{
          candidateKey: `installment:${document.id}:${Number(installment.number) || index + 1}`,
          expenseId: document.id,
          expenseDescription: String(expense.description || "Despesa"),
          supplier: String(expense.supplier || ""),
          installmentNumber: Number(installment.number) || index + 1,
          dueDate,
          value: Number(installment.value) || 0,
          ...beneficiaryMatchingFields(expense),
        }];
      });
    }

    const dueDate = asDate(expense.dueDate);
    const value = Number(expense.totalValue) || 0;
    if (!dueDate || value <= 0) return [];
    return [{
      candidateKey: `expense:${document.id}`,
      expenseId: document.id,
      expenseDescription: String(expense.description || "Despesa"),
      supplier: String(expense.supplier || ""),
      installmentNumber: typeof expense.installmentNumber === "number" ? expense.installmentNumber : undefined,
      dueDate,
      value,
      ...beneficiaryMatchingFields(expense),
    }];
  });

  const reportedPaymentCandidates = reportedPaymentsSnapshot.docs.flatMap((document): PendingExpenseMatch[] => {
    const payment = document.data();
    const expenseId = String(payment.expenseId || "");
    const paidAt = asDate(payment.paidAt);
    const cashValue = Number.isInteger(payment.cashAmountCents)
      ? Number(payment.cashAmountCents) / 100
      : Number(payment.totalPaid) || 0;
    const principalValue = Number.isInteger(payment.principalAmountCents)
      ? Number(payment.principalAmountCents) / 100
      : Number(payment.baseValue) || cashValue;
    if (!expenseId || !paidAt || cashValue <= 0 || principalValue <= 0) return [];
    return [{
      candidateKey: `reported:${document.id}`,
      expenseId,
      expenseDescription: String(payment.description || "Pagamento informado"),
      supplier: String(payment.supplier || ""),
      dueDate: paidAt,
      value: cashValue,
      settlementPrincipalValue: principalValue,
      reportedPaymentId: document.id,
      reportedLinkId: String(payment.linkId || "") || undefined,
      interest: Number(payment.interest) || 0,
      fine: Number(payment.fine) || 0,
      discount: Number(payment.discount) || 0,
      abatement: Number(payment.abatement) || 0,
      chargesAccountPlanId: String(payment.chargesAccountPlanId || "") || undefined,
      chargesAccountPlanName: String(payment.chargesAccountPlanName || "") || undefined,
      ...beneficiaryMatchingFields(payment),
    }];
  });

  return {
    candidates: complete ? [...reportedPaymentCandidates, ...expenseCandidates] : [],
    complete,
    documentsRead: pendingSnapshot.size + partialSnapshot.size + reportedPaymentsSnapshot.size,
  };
}

async function loadAliases() {
  const snapshot = await financialDbAdmin.collection("importAliases").limit(IMPORT_ALIAS_LIMIT).get();
  return snapshot.docs.map((document): ImportAliasData => {
    const alias = document.data();
    return {
      id: document.id,
      pattern: String(alias.pattern || ""),
      matchType: alias.matchType === "exact" || alias.matchType === "startsWith" || alias.matchType === "endsWith"
        ? alias.matchType
        : "contains",
      caseSensitive: alias.caseSensitive === true,
      accountPlanId: alias.accountPlanId || undefined,
      accountPlanName: alias.accountPlanName || undefined,
      resultCenterId: alias.resultCenterId || undefined,
      resultCenterName: alias.resultCenterName || undefined,
      supplier: alias.supplier || undefined,
      descriptionOverride: alias.descriptionOverride || undefined,
    };
  });
}

async function loadExpectedBankDebits() {
  const snapshot = await financialDbAdmin.collection("expectedBankDebits")
    .where("status", "in", ["active", "awaiting_statement"])
    .limit(MATCH_QUERY_LIMITS.expectedBankDebits)
    .get();
  const complete = snapshot.size < MATCH_QUERY_LIMITS.expectedBankDebits;
  const baseCandidates = snapshot.docs.flatMap((document): ExpectedBankDebitCandidate[] => {
    const data = document.data();
    const expectedDate = asDate(data.expectedDate);
    const amount = Number(data.amountCents) / 100;
    const principalAmount = Number(data.principalAmountCents ?? data.amountCents) / 100;
    const paymentRequestId = String(data.paymentRequestId || "");
    const financialInboxMessageId = String(data.financialInboxMessageId || "");
    const expenseId = String(data.expenseId || "");
    if (!expectedDate || amount <= 0 || principalAmount <= 0 || !paymentRequestId || (!financialInboxMessageId && data.sourceType !== "expense_boleto") || !expenseId) return [];
    return [{
      id: document.id,
      paymentRequestId,
      financialInboxMessageId,
      expenseId,
      amount,
      principalAmount,
      expectedDate,
      references: [data.bankTransactionCode, data.paymentRequestId]
        .filter((value): value is string => typeof value === "string" && Boolean(value.trim())),
      counterpartyName: typeof data.counterpartyName === "string" ? data.counterpartyName : null,
    }];
  });
  if (!complete || baseCandidates.length === 0) {
    return { candidates: [], complete, documentsRead: snapshot.size };
  }
  const missingCounterparty = baseCandidates.filter((candidate) => !candidate.counterpartyName);
  const expenseSnapshots = missingCounterparty.length
    ? await financialDbAdmin.getAll(...missingCounterparty.map((candidate) => financialDbAdmin.collection("expenses").doc(candidate.expenseId)))
    : [];
  const counterpartyByExpenseId = new Map(expenseSnapshots.flatMap((document) => {
    if (!document.exists) return [];
    const counterpartyName = String(document.get("supplier") || "").trim();
    return counterpartyName ? [[document.id, counterpartyName] as const] : [];
  }));
  const candidates = baseCandidates.map((candidate) => ({
    ...candidate,
    counterpartyName: candidate.counterpartyName || counterpartyByExpenseId.get(candidate.expenseId) || null,
  }));
  return {
    candidates,
    complete,
    documentsRead: snapshot.size + expenseSnapshots.length,
  };
}

class ExpectedBankDebitReviewError extends Error {
  constructor(message: string, readonly divergentRequest?: BankPaymentRequest) {
    super(message);
  }
}
class ExpectedBankDebitPendingError extends Error {}

async function loadLateChargesAccount() {
  const snapshot = await financialDbAdmin.collection("accounts")
    .where("name", "==", "Juros e multas")
    .limit(3)
    .get();
  const candidates = snapshot.docs.filter((document) => {
    const data = document.data();
    return data.active !== false && data.isGroup !== true && data.is_dre_account !== false;
  });
  if (candidates.length !== 1) {
    throw new ExpectedBankDebitReviewError(
      "A conta analítica Juros e multas não foi localizada de forma única; a baixa automática foi bloqueada.",
    );
  }
  const children = await financialDbAdmin.collection("accounts")
    .where("parentId", "==", candidates[0].id)
    .limit(1)
    .get();
  if (!children.empty) {
    throw new ExpectedBankDebitReviewError(
      "A conta Juros e multas não é uma folha do plano de contas; a baixa automática foi bloqueada.",
    );
  }
  return { id: candidates[0].id, name: String(candidates[0].get("name") || "Juros e multas") };
}

async function releaseExpectedBankDebitLease(expectedDebitId: string, leaseId: string) {
  const ref = financialDbAdmin.collection("expectedBankDebits").doc(expectedDebitId);
  await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get("reconciliationLeaseId") !== leaseId) return;
    transaction.set(ref, {
      reconciliationLeaseId: null,
      reconciliationLeaseUntil: null,
      updatedAt: Timestamp.now(),
    }, { merge: true });
  });
}

async function reconcileExpectedBankDebit(params: {
  expected: ExpectedBankDebitCandidate;
  entry: InterStatementEntry;
  transactionId: string;
  groupMatched?: boolean;
}) {
  const expectedDebitRef = financialDbAdmin.collection("expectedBankDebits").doc(params.expected.id);
  const leaseId = `statement:${params.transactionId}:${randomUUID()}`;
  const leaseStartedAt = new Date();
  const leaseUntil = new Date(leaseStartedAt.getTime() + 10 * 60_000).toISOString();
  const claimed = await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(expectedDebitRef);
    if (!snapshot.exists || !["active", "awaiting_statement"].includes(String(snapshot.get("status") || ""))) {
      return false;
    }
    const activeLease = asDate(snapshot.get("reconciliationLeaseUntil"));
    if (activeLease && activeLease > leaseStartedAt) return false;
    transaction.set(expectedDebitRef, {
      reconciliationLeaseId: leaseId,
      reconciliationLeaseUntil: leaseUntil,
      updatedAt: leaseStartedAt.toISOString(),
    }, { merge: true });
    return true;
  });
  if (!claimed) return { isDivergent: false, skipped: true };
  try {
    const expenseRef = financialDbAdmin.collection("expenses").doc(params.expected.expenseId);
    const paymentRequestRef = financialDbAdmin.collection("bankPaymentRequests").doc(params.expected.paymentRequestId);
    const inboxMessageRef = params.expected.financialInboxMessageId
      ? financialDbAdmin.collection("financialInboxMessages").doc(params.expected.financialInboxMessageId)
      : null;
    const statementRef = financialDbAdmin.collection("transactions").doc(params.transactionId);
    const statementEventRef = financialDbAdmin.collection("bankStatementEvents").doc(params.transactionId);
    // A seleção anterior é só candidata. Todos os documentos que sustentam a baixa
    // são lidos na mesma versão e protegidos por precondição no commit.
    const [expenseSnapshot, paymentRequestSnapshot, expectedDebitSnapshot, statementSnapshot, statementEventSnapshot, inboxMessageSnapshot] =
      await financialDbAdmin.runTransaction((transaction) => transaction.getAll(
        expenseRef, paymentRequestRef, expectedDebitRef, statementRef, statementEventRef, ...(inboxMessageRef ? [inboxMessageRef] : []),
      ), { readOnly: true });
    if (!expenseSnapshot.updateTime) {
      throw new ExpectedBankDebitReviewError("A despesa esperada para o débito bancário não foi encontrada.");
    }
    if (!paymentRequestSnapshot.updateTime) {
      throw new ExpectedBankDebitReviewError("A solicitação bancária esperada para o débito não foi encontrada.");
    }
    if (
      !expectedDebitSnapshot.exists
      || expectedDebitSnapshot.get("reconciliationLeaseId") !== leaseId
      || !expectedDebitSnapshot.updateTime
    ) {
      return { isDivergent: false, skipped: true };
    }
    const cash = Math.abs(params.entry.amount);
    const workspaceId = expenseSnapshot.get("workspaceId");
    if (!statementSnapshot.updateTime || !statementEventSnapshot.updateTime
      || params.entry.amount >= 0 || statementSnapshot.get("auditStatus") !== "pending"
      || statementSnapshot.get("expenseId") || statementSnapshot.get("linkedExpenseId") || statementSnapshot.get("paymentRequestId")
      || statementSnapshot.get("type") !== "expense_payment" || statementSnapshot.get("direction") !== "out"
      || statementSnapshot.get("externalTransactionId") !== params.entry.externalId
      || statementSnapshot.get("importSource") !== "inter_api"
      || !statementSnapshot.get("accountId") || statementSnapshot.get("accountId") !== statementEventSnapshot.get("accountId")
      || (statementSnapshot.get("workspaceId") != null && statementSnapshot.get("workspaceId") !== workspaceId)
      || (statementEventSnapshot.get("workspaceId") != null && statementEventSnapshot.get("workspaceId") !== workspaceId)
      || asDate(statementSnapshot.get("date"))?.getTime() !== statementDate(params.entry.date).getTime()
      || cents(statementSnapshot.get("amount")) !== cents(cash)
      || statementEventSnapshot.get("linkedTransactionId") !== statementRef.id || statementEventSnapshot.get("linkedExpenseId")
      || statementEventSnapshot.get("provider") !== "inter"
      || statementEventSnapshot.get("externalTransactionId") !== params.entry.externalId) {
      throw new ExpectedBankDebitPendingError("A movimentação mudou durante a conciliação.");
    }
    const principalCents = Number(expectedDebitSnapshot.get("principalAmountCents") ?? expectedDebitSnapshot.get("amountCents"));
    const expectedAmountCents = Number(expectedDebitSnapshot.get("amountCents"));
    const expectedDate = asDate(expectedDebitSnapshot.get("expectedDate"));
    const references: string[] = [expectedDebitSnapshot.get("bankTransactionCode"), expectedDebitSnapshot.get("paymentRequestId")]
      .filter((reference): reference is string => typeof reference === "string" && Boolean(reference.trim()));
    if (!["active", "awaiting_statement"].includes(expectedDebitSnapshot.get("status"))
      || expectedDebitSnapshot.get("expenseId") !== params.expected.expenseId
      || expectedDebitSnapshot.get("paymentRequestId") !== params.expected.paymentRequestId
      || (expectedDebitSnapshot.get("financialInboxMessageId") ?? "") !== params.expected.financialInboxMessageId
      || !Number.isSafeInteger(expectedAmountCents) || expectedAmountCents !== cents(params.expected.amount)
      || !Number.isSafeInteger(principalCents) || principalCents !== cents(params.expected.principalAmount)
      || !expectedDate || expectedDate.getTime() !== params.expected.expectedDate.getTime()
      || !isDeepStrictEqual(references, params.expected.references)) {
      throw new ExpectedBankDebitPendingError("O débito esperado mudou durante a conciliação.");
    }
    const expense = expenseSnapshot.data() || {};
    const paymentRequest = {
      id: paymentRequestSnapshot.id,
      ...(paymentRequestSnapshot.data() || {}),
    } as BankPaymentRequest;
    const inboxMessage = inboxMessageSnapshot?.exists
      ? { id: inboxMessageSnapshot.id, ...inboxMessageSnapshot.data() } as FinancialInboxMessage
      : null;
    const paymentRequestStatusAllowed = [
      "awaiting_bank_approval", "scheduled", "processing", "awaiting_statement",
    ].includes(paymentRequest.status)
      || (paymentRequest.status === "failed"
        && paymentRequest.lastError?.code === "BANK_RECONCILIATION_DIVERGENCE");
    if (
      paymentRequest.expenseId !== params.expected.expenseId
      || (paymentRequest.paymentRail !== "barcode"
        && !(paymentRequest.paymentRail === "pix_copy_paste" && paymentRequest.sourceType === "financial_inbox"))
      || (paymentRequest.sourceType === "financial_inbox"
        ? paymentRequest.sourceId !== params.expected.financialInboxMessageId
        : paymentRequest.sourceId !== params.expected.expenseId || Boolean(params.expected.financialInboxMessageId))
      || !paymentRequest.workspaceId || paymentRequest.workspaceId !== workspaceId
      || expectedDebitSnapshot.get("workspaceId") !== paymentRequest.workspaceId
      || expectedDebitSnapshot.get("sourceType") !== paymentRequest.sourceType
      || expectedDebitSnapshot.get("bankTransactionCode") !== paymentRequest.interRequestId
      || paymentRequest.supersededByPaymentRequestId || paymentRequest.statementTransactionId
      || cents(paymentRequest.amount) !== principalCents
      || !paymentRequestStatusAllowed
    ) {
      throw new ExpectedBankDebitReviewError(
        "A solicitação bancária diverge do débito esperado; a baixa automática foi bloqueada.",
      );
    }
    const installmentNumber = paymentRequest.installmentNumber ?? null;
    const expensePrincipal = expectedDebitPrincipalForExpense(expense, installmentNumber);
    const principal = principalCents / 100;
    if (expensePrincipal === null || cents(expensePrincipal) !== principalCents) {
      throw new ExpectedBankDebitReviewError(
        "O principal da despesa diverge da solicitação bancária; a baixa automática foi bloqueada.",
      );
    }
    const inboxTarget = paymentRequest.sourceType === "financial_inbox"
      ? financialInboxExpensePaymentTarget(expense, installmentNumber) : null;
    if (paymentRequest.sourceType === "financial_inbox") {
      if (!inboxTarget || !inboxMessage || !matchesFinancialInboxPaymentSource({
        expenseId: params.expected.expenseId, workspaceId: expense.workspaceId, source: inboxTarget,
        request: paymentRequest, primary: inboxMessage, primaryId: inboxMessage.id,
      })) {
        throw new ExpectedBankDebitPendingError("A origem da cobrança mudou durante a conciliação.");
      }
      if (inboxMessage.documentAnalysisOperation || inboxMessage.rawArchiveOperation) {
        throw new ExpectedBankDebitPendingError("A cobrança de origem está em processamento.");
      }
    }
    const settlementObservation = observeBarcodeStatementSettlement({
      principalAmount: principal,
      cashAmount: cash,
      expectedAmount: expectedAmountCents / 100,
      bankSettlementAmount: paymentRequest.bankSettlementAmount,
      dueDate: paymentRequest.paymentRail === "pix_copy_paste"
        ? paymentRequest.pixCopyPasteSnapshot.dueDate
        : paymentRequest.barcodeSnapshot.dueDate,
      paidOn: params.entry.date,
    });
    if (settlementObservation.divergence === "expected_amount") {
      throw new ExpectedBankDebitPendingError(
        "O valor atualizado do débito esperado ainda não foi persistido.",
      );
    }
    if (
      settlementObservation.divergence === "bank_settlement"
      && paymentRequest.bankSettlementAmount == null
    ) {
      throw new ExpectedBankDebitPendingError(
        "O Banco Inter ainda não confirmou o valor liquidado do boleto.",
      );
    }
    if (settlementObservation.divergence) {
      throw new ExpectedBankDebitReviewError(
        "O débito do extrato diverge do valor e do vencimento confirmados pelo banco; a baixa automática foi bloqueada.",
        paymentRequest,
      );
    }
    const difference = settlementObservation.differenceCents / 100;
    const bankCharges = extractBankCharges(params.entry.raw);
    const classifiedCharges = planLateChargeBreakdown({
      difference,
      bankInterest: bankCharges.interest,
      bankFine: bankCharges.fine,
    });
    const lateChargesAccount = difference > 0 ? await loadLateChargesAccount() : null;
    const paidAt = Timestamp.fromDate(statementDate(params.entry.date));
    const now = Timestamp.now();
    const batch = financialDbAdmin.batch();
    const existingChargeExpenseId = String(
      expense.manualChargesExpenseId || expense.bankChargesExpenseId || "",
    ).trim();
    const chargeExpenseId = difference > 0
      ? existingChargeExpenseId || `expected_charge_${params.transactionId}`
      : null;
    const match = await queueMatchedBankPayment({
      batch,
      expenseId: params.expected.expenseId,
      expense,
      expenseUpdateTime: expenseSnapshot.updateTime,
      bankTransactionId: params.transactionId,
      principalAmount: principal,
      cashAmount: cash,
      interest: classifiedCharges.interest,
      fine: classifiedCharges.fine,
      otherCharge: classifiedCharges.otherCharge,
      paidAt,
      actor: { uid: SYSTEM_ACTOR, name: "Conciliação Banco Inter" },
      chargesAccountPlanId: lateChargesAccount?.id ?? null,
      chargesAccountPlanName: lateChargesAccount?.name ?? null,
      chargeExpenseId,
      settlePaymentRequest: false,
    });
    if (chargeExpenseId && lateChargesAccount) {
      batch.set(financialDbAdmin.collection("expenses").doc(chargeExpenseId), {
        ...financialExpenseAccountingFields({ competenceDate: paidAt }),
        accountPlan: lateChargesAccount.id,
        accountId: lateChargesAccount.id,
        accountPlanId: lateChargesAccount.id,
        accountPlanName: lateChargesAccount.name,
        description: `Juros e multa | ${String(expense.description || "Despesa")}`,
        supplier: expense.supplier || null,
        notes: `Encargos calculados pelo banco na liquidação de boleto vencido. Principal: ${principal.toFixed(2)}.`,
        totalValue: difference,
        competenceDate: paidAt,
        dueDate: paidAt,
        paymentMethod: "single",
        type: "encargo",
        originExpenseId: params.expected.expenseId,
        interest: classifiedCharges.interest,
        fine: classifiedCharges.fine,
        otherCharge: classifiedCharges.otherCharge,
        hasAccountAllocations: false,
        accountAllocations: null,
        hasPersonAllocations: false,
        personAllocations: null,
        isApportioned: expense.isApportioned === true,
        referenceResultCenterId: expense.referenceResultCenterId || expense.resultCenterId || null,
        referenceResultCenterName: expense.referenceResultCenterName || expense.resultCenterName || expense.resultCenter || null,
        resultCenter: expense.isApportioned === true ? null : expense.resultCenter || expense.resultCenterName || null,
        resultCenterId: expense.isApportioned === true ? null : expense.resultCenterId || null,
        resultCenterName: expense.isApportioned === true ? null : expense.resultCenterName || expense.resultCenter || null,
        apportionments: expense.isApportioned === true ? expense.apportionments || null : null,
        installments: [{
          number: 1,
          dueDate: paidAt,
          value: difference,
          status: "paid",
          paidAt,
          linkedBankTransactionId: params.transactionId,
        }],
        status: "paid",
        paymentState: "paid",
        paidAt,
        paidByImport: true,
        isPaymentAdjustment: true,
        evidenceSource: "BANK_STATEMENT",
        obligationId: match.obligationId,
        paymentId: match.paymentId,
        linkedBankTransactionId: params.transactionId,
        ...(existingChargeExpenseId ? {} : { createdBy: SYSTEM_ACTOR, createdAt: now }),
        updatedAt: now,
      }, { merge: true });
    }
    const isDivergent = match.summary.reconciliationStatus === "DIVERGENT";
    const statementSettlement = isDivergent ? null : planPaymentRequestStatementSettlement({
      request: paymentRequest,
      expenseId: params.expected.expenseId,
      bankTransactionId: params.transactionId,
      cashAmount: cash,
      paidAt: paidAt.toDate().toISOString(),
      observedAt: now.toDate().toISOString(),
    });
    if (!isDivergent && !statementSettlement) {
      throw new ExpectedBankDebitReviewError("A solicitação bancária não aceita a baixa pelo extrato.");
    }
    const installments = Array.isArray(expense.installments)
      ? settleExpectedDebitInstallments(
          expense.installments,
          installmentNumber,
          match.summary.obligationStatus === "PAID",
          paidAt,
          params.transactionId,
        )
      : null;
    batch.set(expenseRef, {
      ...match.expensePatch,
      ...(installments ? { installments } : {}),
      linkedBankTransactionId: params.transactionId,
      paymentRequestId: params.expected.paymentRequestId,
      paidAt: match.summary.obligationStatus === "PAID" ? paidAt : expense.paidAt || null,
      ...(chargeExpenseId ? { bankChargesExpenseId: chargeExpenseId } : {}),
    }, { merge: true });
    batch.update(statementRef, {
      expenseId: params.expected.expenseId,
      linkedExpenseId: params.expected.expenseId,
      paymentRequestId: params.expected.paymentRequestId,
      auditStatus: "resolved",
      autoMatched: true,
      autoMatchConfidence: params.groupMatched ? "expected_bank_debit_group" : "expected_bank_debit",
      expectedBankDebitMatchMode: params.groupMatched ? "set" : "individual",
      bankReconciledAt: now,
    }, { lastUpdateTime: statementSnapshot.updateTime });
    batch.update(statementEventRef, {
      linkedExpenseId: params.expected.expenseId,
      reconciliationMode: params.groupMatched ? "expected_bank_debit_group" : "expected_bank_debit",
      reconciliationError: FieldValue.delete(),
      updatedAt: now,
    }, { lastUpdateTime: statementEventSnapshot.updateTime });
    batch.update(expectedDebitRef, {
      status: isDivergent ? "divergent" : "matched",
      ...(isDivergent ? {} : { principalAmountCents: principalCents }),
      statementTransactionId: params.transactionId,
      matchedAt: now,
      matchMode: params.groupMatched ? "set" : "individual",
      reconciliationError: FieldValue.delete(),
      reconciliationLeaseId: null,
      reconciliationLeaseUntil: null,
      updatedAt: now,
    }, { lastUpdateTime: expectedDebitSnapshot.updateTime });
    batch.update(paymentRequestRef, isDivergent ? {
      status: "awaiting_statement",
      bankStatus: "STATEMENT_DIVERGENT",
      statementReconciliationStatus: "divergent",
      statementTransactionId: params.transactionId,
      paidAt: paidAt.toDate().toISOString(),
      sourceCompletedAt: null,
      updatedAt: now.toDate().toISOString(),
    } : {
      ...statementSettlement!.patch,
      bankStatus: "STATEMENT_MATCHED",
      sourceCompletedAt: now.toDate().toISOString(),
    }, { lastUpdateTime: paymentRequestSnapshot.updateTime });
    if (paymentRequest.sourceType === "financial_inbox" && inboxMessageRef && inboxMessage && inboxMessageSnapshot?.updateTime) {
      const inboxPatch = isDivergent
        ? {
            status: "divergent",
            bankState: "divergent",
            "resolution.status": "identified",
            "resolution.financialState": "scheduled",
            statementTransactionId: params.transactionId,
            updatedAt: now.toDate().toISOString(),
          }
        : {
            ...planFinancialInboxPaymentProjection({
              message: inboxMessage,
              request: {
                ...paymentRequest,
                ...statementSettlement!.patch,
              },
              // Os vínculos do extrato, baixa, débito e pedido entram no mesmo batch.
              reciprocalStatementMatch: match.summary.reconciliationStatus === "MATCHED"
                && (inboxTarget?.single === false || match.summary.obligationStatus === "PAID"),
              observedAt: now.toDate().toISOString(),
            }).patch,
            statementTransactionId: params.transactionId,
          };
      batch.update(inboxMessageRef, inboxPatch, { lastUpdateTime: inboxMessageSnapshot.updateTime });
    }
    batch.set(paymentRequestRef.collection("events").doc(`statement-payment-${params.transactionId}`), isDivergent ? {
      type: "STATEMENT_DIVERGENCE_FOUND",
      at: now.toDate().toISOString(),
      actorId: "system",
      actorEmail: null,
      statementTransactionId: params.transactionId,
      expenseId: params.expected.expenseId,
      cashAmount: cash,
      principalAmount: principal,
    } : {
      ...statementSettlement!.event,
      principalAmount: principal,
    });
    enqueueExpenseBoletoInboxProjection(batch, paymentRequest, now.toDate().toISOString());
    await batch.commit();
    await projectExpenseBoletoInboxAfterCommit(paymentRequest);
    return { isDivergent, skipped: false };
  } catch (error) {
    if (error instanceof ExpectedBankDebitReviewError) {
      const reviewAt = Timestamp.now();
      const divergence = error.divergentRequest;
      const review = await financialDbAdmin.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(expectedDebitRef);
        if (!snapshot.exists || snapshot.get("reconciliationLeaseId") !== leaseId) return { retry: true, request: null };
        const release = { reconciliationLeaseId: null, reconciliationLeaseUntil: null, updatedAt: reviewAt };
        let confirmed: BankPaymentRequest | null = null;
        if (divergence) {
          const requestRef = financialDbAdmin.collection("bankPaymentRequests").doc(divergence.id);
          const primaryRef = divergence.sourceType === "financial_inbox" && params.expected.financialInboxMessageId
            ? financialDbAdmin.collection("financialInboxMessages").doc(params.expected.financialInboxMessageId) : null;
          const [requestSnapshot, expenseSnapshot, primarySnapshot] = await Promise.all([
            transaction.get(requestRef),
            transaction.get(financialDbAdmin.collection("expenses").doc(params.expected.expenseId)),
            primaryRef ? transaction.get(primaryRef) : null,
          ]);
          const request = requestSnapshot.exists ? { ...requestSnapshot.data(), id: requestSnapshot.id } as BankPaymentRequest : null;
          const expense = expenseSnapshot.data();
          const source = request?.sourceType === "financial_inbox" ? request.sourceId : null;
          const primary = primarySnapshot?.exists ? { ...primarySnapshot.data(), id: primarySnapshot.id } as FinancialInboxMessage : null;
          const direct = request?.sourceType === "expense_boleto";
          const target = direct && expense && currentExpenseBoletoTarget(expense,
            expense.paymentMethod === "installments" ? request.installmentNumber ?? null : null);
          const inboxTarget = !direct && expense && request
            ? financialInboxExpensePaymentTarget(expense, request.installmentNumber ?? null) : null;
          const principal = Number(snapshot.get("principalAmountCents") ?? snapshot.get("amountCents")) / 100;
          const dueDate = request?.paymentRail === "barcode" ? request.barcodeSnapshot?.dueDate
            : request?.paymentRail === "pix_copy_paste" ? request.pixCopyPasteSnapshot?.dueDate : null;
          const samePayment = request && request.workspaceId && request.interRequestId && dueDate
            && ["active", "awaiting_statement"].includes(snapshot.get("status"))
            && request.sourceType === divergence.sourceType && (direct || request.sourceType === "financial_inbox")
            && request.paymentRail === divergence.paymentRail
            && (request.paymentRail === "barcode" && divergence.paymentRail === "barcode"
              ? request.barcodeSnapshot?.code === divergence.barcodeSnapshot?.code
                && request.barcodeSnapshot?.beneficiaryDocument === divergence.barcodeSnapshot?.beneficiaryDocument
                && dueDate === divergence.barcodeSnapshot?.dueDate
              : request.paymentRail === "pix_copy_paste" && divergence.paymentRail === "pix_copy_paste"
                && request.pixCopyPasteSnapshot?.payloadHash === divergence.pixCopyPasteSnapshot?.payloadHash
                && dueDate === divergence.pixCopyPasteSnapshot?.dueDate)
            && (request.paymentRail === "barcode" || request.paymentRail === "pix_copy_paste" && !direct)
            && request.sourceId === divergence.sourceId && request.expenseId === params.expected.expenseId
            && request.installmentNumber === divergence.installmentNumber
            && request.interRequestId === divergence.interRequestId
            && snapshot.id === `request_${request.id}` && snapshot.get("paymentRequestId") === request.id
            && snapshot.get("workspaceId") === request.workspaceId && snapshot.get("expenseId") === request.expenseId
            && snapshot.get("sourceType") === request.sourceType
            && (snapshot.get("financialInboxMessageId") ?? null) === source
            && snapshot.get("bankTransactionCode") === request.interRequestId
            && asDate(snapshot.get("expectedDate"))?.getTime() === params.expected.expectedDate.getTime()
            && !request.supersededByPaymentRequestId && !request.statementTransactionId
            && (["awaiting_bank_approval", "scheduled", "processing", "awaiting_statement"].includes(request.status)
              || request.status === "failed" && request.lastError?.code === "BANK_RECONCILIATION_DIVERGENCE")
            && expense?.workspaceId === request.workspaceId
            && (direct ? request.sourceId === request.expenseId && target && target.paymentRequestId === request.id
              : inboxTarget && primary && !primary.documentAnalysisOperation && !primary.rawArchiveOperation
                && matchesFinancialInboxPaymentSource({
                  expenseId: params.expected.expenseId, workspaceId: expense.workspaceId, source: inboxTarget,
                  request, primary, primaryId: primary.id,
                }))
            && principal > 0 && Math.round(request.amount * 100) === Math.round(principal * 100)
            && Math.round(Number(expectedDebitPrincipalForExpense(expense!, request.installmentNumber ?? null)) * 100) === Math.round(principal * 100);
          const observed = samePayment ? observeBarcodeStatementSettlement({
            principalAmount: principal,
            cashAmount: Math.abs(params.entry.amount),
            expectedAmount: Number(snapshot.get("amountCents")) / 100,
            bankSettlementAmount: request.bankSettlementAmount,
            dueDate,
            paidOn: params.entry.date,
          }) : null;
          if (!request || !observed?.divergence || observed.divergence === "expected_amount"
            || (observed.divergence === "bank_settlement" && request.bankSettlementAmount == null)) {
            // Evidence changed during import. Keep the debit eligible for the next statement pass.
            transaction.update(expectedDebitRef, release);
            return { retry: true, request: null };
          }
          const at = reviewAt.toDate().toISOString();
          const patch = {
            statementReconciliationStatus: "divergent" as const,
            bankReconciliationDivergenceField: "amount",
            lastError: { code: "STATEMENT_BOLETO_DIVERGENCE", safeMessage: "O débito importado exige revisão.", occurredAt: at },
            updatedAt: at,
          };
          transaction.update(requestRef, patch);
          transaction.set(requestRef.collection("events").doc(`statement-review-${params.transactionId}`), {
            type: "STATEMENT_DIVERGENCE_FOUND",
            at, actorId: SYSTEM_ACTOR, statementTransactionId: params.transactionId,
            reasonCode: patch.lastError.code,
          }, { merge: true });
          if (primaryRef && primary) {
            const plan = planFinancialInboxPaymentProjection({ message: primary, request: { ...request, ...patch }, observedAt: at });
            transaction.update(primaryRef, plan.patch);
            transaction.set(primaryRef.collection("events").doc(`statement-review-${params.transactionId}`), {
              type: "BANK_PAYMENT_ACTION_REQUIRED", at, actorId: SYSTEM_ACTOR, paymentRequestId: request.id,
              previousStatus: primary.status, reasonCode: patch.lastError.code,
            }, { merge: true });
          }
          enqueueExpenseBoletoInboxProjection(transaction, request, at);
          confirmed = request;
        }
        transaction.update(expectedDebitRef, {
          ...release,
          status: "review",
          reconciliationError: "A conciliação do débito esperado exige revisão.",
        });
        return { retry: false, request: confirmed };
      });
      if (review.request) await projectExpenseBoletoInboxAfterCommit(review.request);
      if (review.retry) throw new ExpectedBankDebitPendingError("Os dados do débito esperado mudaram durante a conciliação.");
    } else {
      await releaseExpectedBankDebitLease(params.expected.id, leaseId).catch(() => undefined);
    }
    throw error;
  }
}

async function recordExpectedBankDebitDiagnostic(params: {
  transactionId: string;
  accountId: string;
  externalTransactionId: string;
  requiresReview: boolean;
}) {
  const { transactionId, accountId, externalTransactionId, requiresReview } = params;
  const eventRef = financialDbAdmin.collection("bankStatementEvents").doc(transactionId);
  const ledgerRef = financialDbAdmin.collection("transactions").doc(transactionId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const [event, ledger] = await transaction.getAll(eventRef, ledgerRef);
    if (!event.exists || !ledger.exists || event.get("linkedTransactionId") !== ledger.id
      || event.get("provider") !== "inter" || ledger.get("importSource") !== "inter_api"
      || event.get("accountId") !== accountId || ledger.get("accountId") !== accountId
      || event.get("externalTransactionId") !== externalTransactionId || ledger.get("externalTransactionId") !== externalTransactionId
      || ledger.get("type") !== "expense_payment" || ledger.get("auditStatus") !== "pending"
      || event.get("linkedExpenseId") || ledger.get("linkedExpenseId") || ledger.get("expenseId") || ledger.get("paymentRequestId")) return;
    const mode = event.get("reconciliationMode");
    if (!["statement_entry", "existing_statement_transaction", "expected_bank_debit_retry", "expected_bank_debit_review"].includes(mode)
      || (!requiresReview && mode === "expected_bank_debit_review")) return;
    transaction.update(eventRef, {
      reconciliationMode: requiresReview ? "expected_bank_debit_review" : "expected_bank_debit_retry",
      reconciliationError: requiresReview
        ? "A conciliação do débito esperado exige revisão."
        : "A conciliação automática será tentada novamente.",
      updatedAt: Timestamp.now(),
    });
  });
}

const LEGACY_REFERENCE_LOOKUP_LIMIT = 8;

function sameStatementMovement(entry: InterStatementEntry, source: Record<string, unknown>, accountId: string) {
  return source.accountId === accountId
    && source.direction === (entry.amount < 0 ? "out" : "in")
    && strictCreditCents(source.amount) !== null && strictCreditCents(source.amount) === strictCreditCents(Math.abs(entry.amount))
    && statementMovementDate(source.date) === entry.date;
}

function statementMovementDate(value: unknown) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = asDate(value);
  return date ? dateInTimeZone(date) : null;
}

function isBankPayload(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function bankPayload(value: unknown): Record<string, unknown> {
  return isBankPayload(value) ? value : {};
}

function complementBankPayload(current: Record<string, unknown>, incoming: Record<string, unknown>): Record<string, unknown> {
  const result = { ...current };
  for (const [key, value] of Object.entries(incoming)) {
    if (key === "__proto__") continue;
    const previous = Object.hasOwn(result, key) ? result[key] : undefined;
    if (previous === null || previous === undefined || previous === "") {
      result[key] = value;
    } else if (isBankPayload(value) && isBankPayload(previous)) {
      result[key] = complementBankPayload(previous, value);
    }
  }
  return result;
}

function appendBankValues(current: unknown, incoming: string[], limit = 50) {
  const previous = Array.isArray(current) ? current.filter((item): item is string => typeof item === "string") : [];
  return [...new Set([...previous, ...incoming])].slice(0, Math.max(previous.length, limit));
}

type RegisteredStatement = {
  inserted: boolean;
  matched: boolean;
  reconciledExisting: boolean;
  transactionId: string;
  appliedLedger: ExistingInterLedgerCandidate | null;
  updated?: boolean;
  effectiveEntry?: InterStatementEntry;
  allowReconciliation?: boolean;
  skipped?: false;
};

function statementReview(reason: string, detail?: ReviewDetail) {
  return { inserted: false, matched: false, reconciledExisting: false, transactionId: "",
    appliedLedger: null, skipped: true as const, reason, ...(detail ? { detail } : {}) };
}

async function assertCurrentStatementAttempt(
  transaction: FirebaseFirestore.Transaction, accountId: string, attemptId: string,
) {
  const state = await transaction.get(financialDbAdmin.collection("integrationState").doc(interStatementStateId(accountId)));
  if (state.get("activeAttempt.id") !== attemptId) throw new Error("A execução do extrato perdeu a exclusividade da conta.");
}

async function planInterStatement(
  transaction: FirebaseFirestore.Transaction, accountId: string, entry: InterStatementEntry,
) {
  const identity = statementIdentityForEntry(entry);
  const rawIdentity = creditIdentity(accountId, identity.references);
  const references = Object.entries(identity.references).filter(([type]) => type !== "codigoSolicitacao");
  const typedKeys = new Set(references.map(([type]) => rawIdentity[type].key));
  const locators = await readInterObservationLocators(transaction, accountId, identity.observed);
  const aliases = locators.bankAliases;
  const targets = locators.receiptIds.map((id) => `receipt:${id}`);
  const reject = (reason: string, collision?: "history", detail?: ReviewDetail) =>
    ({ reason, collision, targets, locators, detail } as const);
  const transactionId = interStatementTransactionDocumentId(accountId, entry.externalId);
  const events = financialDbAdmin.collection("bankStatementEvents");
  const linkedEvents = new Set<string>();
  // Classify only events already read by this plan. An alias alone is not evidence of a posting.
  const pointers = new Map<string, string>();
  const versions = new Map<string, ConflictEvent>();
  const observePointer = (doc: FirebaseFirestore.DocumentSnapshot) => {
    if (doc.updateTime) versions.set(doc.id, { key: doc.id, seconds: doc.updateTime.seconds, nanos: doc.updateTime.nanoseconds });
    const pointer = doc.get("linkedTransactionId");
    if (doc.get("accountId") === accountId && doc.get("provider") === "inter"
      && typeof pointer === "string" && pointer.trim() && !pointer.includes("/")) pointers.set(doc.id, pointer);
  };
  const pendingCredits = new Set<string>();
  let typedAnchor = false;
  let invalidPointer = false;
  for (const alias of aliases) {
    if (!alias.exists) continue;
    if (alias.get("accountId") !== accountId) {
      invalidPointer = true;
      continue;
    }
    const eventId = alias.get("eventId");
    const pending = alias.get("pendingCreditId");
    if (typeof eventId === "string" && /^inter_[a-f0-9]{48}$/.test(eventId) && pending === undefined) {
      linkedEvents.add(eventId);
      targets.push(`event:${eventId}`);
      typedAnchor ||= typedKeys.has(alias.id);
    } else if (typeof pending === "string" && /^inter_[a-f0-9]{48}$/.test(pending) && eventId === undefined) {
      pendingCredits.add(pending);
      targets.push(`review:${pending}`);
      typedAnchor ||= typedKeys.has(alias.id);
    } else invalidPointer = true;
  }
  if (entry.invalid) return reject("invalid_bank_movement");
  if (identity.conflict || Object.values(identity.references).some((value) => !entry.references.includes(value))) {
    return reject("conflicting_bank_references");
  }
  if (!references.length) return reject("missing_bank_identity");

  if (invalidPointer) return reject("invalid_identity_pointer");
  if (pendingCredits.size > 1) return reject("multiple_credit_reviews");
  const pendingCreditId = [...pendingCredits][0];
  const priorCreditReview = pendingCreditId
    ? await transaction.get(interStatementCreditReviewRef(accountId, pendingCreditId)) : null;
  if (priorCreditReview) {
    if (entry.amount <= 0 || !priorCreditReview.exists || priorCreditReview.get("occurrenceId") !== pendingCreditId
      || !matchesCreditReview(priorCreditReview, {
        accountId, amount: entry.amount, origin: "statement", occurrenceId: transactionId,
        statementDate: entry.date, references: identity.references,
      })) return reject("invalid_credit_review_pointer");
    const resolved = priorCreditReview.get("resolvedEventId");
    if (resolved !== undefined) {
      if (typeof resolved !== "string" || !/^inter_[a-f0-9]{48}$/.test(resolved)) return reject("invalid_credit_review_pointer");
      linkedEvents.add(resolved);
      targets.push(`event:${resolved}`);
    }
  }

  if (aliases.some((alias) => !alias.exists)) {
    // The census is account-scoped and only queries observed reference values.
    const lookup = await transaction.get(events.where("accountId", "==", accountId)
      .where("bankReferences", "array-contains-any", [...new Set(Object.values(identity.references))])
      .limit(LEGACY_REFERENCE_LOOKUP_LIMIT));
    if (lookup.size === LEGACY_REFERENCE_LOOKUP_LIMIT) return reject("legacy_census_incomplete");
    let untyped = false;
    for (const document of lookup.docs) {
      if (document.get("provider") !== "inter") continue;
      const original = statementIdentity(bankPayload(document.get("bankStatementData")), true);
      if (references.some(([type, value]) => original.references[type] === value)) {
        linkedEvents.add(document.id);
        observePointer(document);
        targets.push(`event:${document.id}`);
        typedAnchor = true;
      } else if ((identity.references.codigoSolicitacao
          && original.references.codigoSolicitacao === identity.references.codigoSolicitacao
          && !Object.keys(original.references).some((type) => type !== "codigoSolicitacao"))
        || references.some(([type, value]) => Object.entries(original.observed).some(([knownType, knownValues]) =>
          knownType !== "codigoSolicitacao" && knownType !== type && knownValues.includes(value))
          || (!Object.values(original.references).includes(value) && (!original.references[type] || original.conflict)
            && Array.isArray(document.get("bankReferences")) && document.get("bankReferences").includes(value)))) {
        // A reference under the wrong type is enough to hold the row for
        // review. It cannot replace a shared typed settlement identifier.
        targets.push(`event:${document.id}`);
        untyped = true;
      }
    }
    if (untyped) return reject("untyped_legacy_reference");
    const legacyId = entry.legacyExternalId && interStatementTransactionDocumentId(accountId, entry.legacyExternalId);
    const directIds = [...new Set([transactionId, ...(legacyId ? [legacyId] : [])])];
    const directEvents = await transaction.getAll(...directIds.map((id) => events.doc(id)));
    for (const candidate of directEvents) {
      if (candidate.exists) {
        linkedEvents.add(candidate.id);
        observePointer(candidate);
        targets.push(`event:${candidate.id}`);
        const original = statementIdentity(bankPayload(candidate.get("bankStatementData")), true);
        typedAnchor ||= references.some(([type, value]) => original.references[type] === value);
      }
    }
    if (legacyId && !linkedEvents.has(legacyId) && (await transaction.get(financialDbAdmin.collection("transactions").doc(legacyId))).exists) {
      return reject("legacy_ledger_without_event");
    }
  }
  if (linkedEvents.size > 1) {
    const detail = pointers.size !== linkedEvents.size ? "events_unknown_pointer"
      : new Set(pointers.values()).size === 1 ? "events_same_pointer" : "events_distinct_pointers";
    return { ...reject("multiple_bank_events", undefined, detail),
      conflictEvents: detail === "events_distinct_pointers" && versions.size === linkedEvents.size
        ? [...versions.values()] : undefined };
  }
  if ((linkedEvents.size || pendingCredits.size) && !typedAnchor) return reject("conflicting_bank_references");

  const existingEventId = [...linkedEvents][0];
  const existingEvent = existingEventId ? await transaction.get(events.doc(existingEventId)) : null;
  const eventData = existingEvent?.data();
  if (existingEventId && (!eventData || eventData.provider !== "inter" || !sameStatementMovement(entry, eventData, accountId))) {
    return reject("bank_movement_mismatch");
  }
  const linkedTransactionId = eventData?.linkedTransactionId;
  const linkedTransaction = typeof linkedTransactionId === "string" && linkedTransactionId && !linkedTransactionId.includes("/")
    ? await transaction.get(financialDbAdmin.collection("transactions").doc(linkedTransactionId)) : null;
  const linkedData = linkedTransaction?.data();
  const incomingReceiver = bankReceiverDocumentHashes(entry.raw);
  if (eventData && (!linkedData || linkedData.accountId !== accountId)) {
    const detail = linkedTransactionId === undefined || linkedTransactionId === null ? "missing_link"
      : !linkedTransaction ? "malformed_link"
      : !linkedData ? "missing_transaction"
      : linkedData.accountId == null ? "account_missing"
      : typeof linkedData.accountId !== "string" || !linkedData.accountId.trim() || linkedData.accountId.includes("/") ? "account_malformed"
      : linkedData.accountId.trim() === accountId ? "account_whitespace" : "different_account";
    return reject("invalid_ledger_pointer", undefined, detail);
  }
  if (!compatibleBankReceiverDocuments(incomingReceiver, bankReceiverDocumentHashes(eventData?.bankStatementData),
    bankReceiverDocumentHashes(linkedData?.bankStatementData))) return reject("conflicting_bank_beneficiary");
  const original = statementIdentity(bankPayload(eventData?.bankStatementData), true);
  const storedReferences = eventData?.bankReferences;
  if (eventData && Object.values(original.references).some((value) =>
    !Array.isArray(storedReferences) || !storedReferences.includes(value))) return reject("conflicting_bank_references");
  const amountCents = strictCreditCents(entry.amount);
  const approvalPosting = amountCents && existingEventId && eventData?.reconciliationMode === "statement_entry"
    ? await transaction.get(creditDocuments({ accountId, amount: entry.amount, occurrenceId: existingEventId, origin: "statement" }).posting)
    : null;
  const approvalIds = [...new Set([approvalPosting?.get("decisionIds"), eventData?.interCreditDecisionIds, priorCreditReview?.get("decisionIds")]
    .flatMap((ids) => Array.isArray(ids) ? ids : []))] as string[];
  const creditSources = { event: eventData, auxiliaries: [priorCreditReview?.data(), approvalPosting?.data()] };
  const completeIdentity = readCumulativeStatementCreditIdentity(accountId, { ...creditSources, incoming: identity.references });
  if (!completeIdentity) return reject("conflicting_bank_references");
  const bankCredit = amountCents ? { date: entry.date, amountCents, identity: completeIdentity } : null;
  const priorIdentity = readCumulativeStatementCreditIdentity(accountId, creditSources);
  const addsReference = Object.entries(rawIdentity).some(([type, value]) => priorIdentity?.[type]?.key !== value.key);
  if (existingEvent && eventData?.reconciliationMode === "statement_entry" && bankCredit
    && (approvalIds.length ? !interCreditLedgerMatches(linkedData, accountId, bankCredit.amountCents, "statement")
      : linkedData?.type !== "revenue" || linkedData.direction !== "in" || strictCreditCents(linkedData.amount) !== bankCredit.amountCents)) {
    return reject("linked_ledger_mismatch");
  }
  if (existingEvent && bankCredit && addsReference && linkedTransaction) {
    const history = await checkInterCreditHistory(transaction, accountId, bankCredit.identity, linkedTransaction.id);
    if (history === "incomplete") return reject("ledger_index_incomplete");
    if (history === "overlap") {
      const strong = await checkInterCreditHistory(transaction, accountId, bankCredit.identity, linkedTransaction.id, false);
      return strong === "overlap" ? reject("inter_credit_history_overlap", "history")
        : reject("inter_credit_history_overlap");
    }
  }
  // Pass only the observed bank references. Stored aliases cannot provide a
  // stronger anchor than the bank supplied in this particular response.
  const receipt = await resolveConfirmedInterReceipt(transaction, accountId,
    bankCredit && { ...bankCredit, identity: rawIdentity }, existingEventId ?? transactionId, locators);
  if (receipt.kind === "unavailable") return reject("inter_credit_receipt_unavailable");
  if (receipt.kind === "review") return reject("inter_credit_receipt_conflict", receipt.collision === "history" ? "history" : undefined);
  if ((receipt.kind === "waiting" && existingEventId)
    || (eventData?.reconciliationMode === "approved_inter_receipt" && (receipt.kind !== "linked" || receipt.eventId !== existingEventId
      || receipt.ledgerId !== linkedTransactionId))
    || (receipt.kind === "linked" && existingEventId && eventData?.reconciliationMode !== "approved_inter_receipt")) {
    return reject("inter_credit_receipt_conflict");
  }
  const census = !existingEventId && receipt.kind !== "waiting"
    ? await readInterLedgerIndex(transaction, accountId, identity.references) : null;
  const candidate = census?.candidates[0];
  for (const item of census?.candidates ?? []) targets.push(`ledger:${item.ledgerId}`);
  if (census && !census.complete) return reject("ledger_index_incomplete");
  if (census?.truncated) return reject("incomplete_ledger_census");
  if (census && census.candidates.length > 1) return reject("multiple_ledger_candidates");
  if (receipt.kind === "linked" && candidate && candidate.ledgerId !== receipt.ledgerId) return reject("inter_credit_receipt_conflict");
  const candidateLedger = candidate && receipt.kind !== "linked"
    && typeof candidate.ledgerId === "string" && candidate.ledgerId && !candidate.ledgerId.includes("/")
    ? await transaction.get(financialDbAdmin.collection("transactions").doc(candidate.ledgerId)) : null;
  const candidateData = candidateLedger?.data();
  if (candidate && receipt.kind !== "linked") {
    if (!candidateLedger) return reject("invalid_ledger_pointer", undefined, "malformed_index_link");
    if (!candidateData || candidateData.accountId !== accountId || candidateData.externalTransactionId
      || (Array.isArray(candidateData.externalTransactionIds) && candidateData.externalTransactionIds.length)
      || !["bank-reconciliation", "inter-reconciliation"].includes(String(candidateData.createdBy))
      || ledgerDirection(candidateData) !== (entry.amount < 0 ? "out" : "in")
      || strictCreditCents(candidateData.amount) === null || strictCreditCents(candidateData.amount) !== strictCreditCents(Math.abs(entry.amount))
      || statementMovementDate(candidateData.date || candidateData.paidAt) !== entry.date) return reject("linked_ledger_mismatch");
    if (!compatibleBankReceiverDocuments(incomingReceiver, bankReceiverDocumentHashes(candidateData.bankStatementData))) {
      return reject("conflicting_bank_beneficiary");
    }
    const original = ledgerIdentity(candidateData);
    const comparable = Object.entries(identity.references).filter(([type]) => original.observed[type]);
    if (original.conflict || comparable.some(([type, value]) => original.references[type] !== value)) return reject("linked_ledger_mismatch");
    const shared = comparable.filter(([type]) => type !== "codigoSolicitacao");
    if (!shared.length) return reject("unproven_ledger_settlement");
    if (!await proveInterCashDepositOrigin(transaction, accountId, candidateLedger.id, candidateData, candidate.proof, shared)) {
      return reject("unproven_ledger_origin", undefined, "candidate_without_proof");
    }
    const linked = await transaction.get(events.where("accountId", "==", accountId)
      .where("linkedTransactionId", "==", candidateLedger.id).limit(1));
    if (!linked.empty) return reject("linked_ledger_mismatch");
  }
  if (receipt.kind === "linked" && !existingEventId) {
    if (receipt.eventId !== transactionId) {
      const target = await transaction.get(events.doc(receipt.eventId));
      const prior = target.data();
      if (!prior || prior.provider !== "inter" || !sameStatementMovement(entry, prior, accountId)
        || prior.reconciliationMode !== "approved_inter_receipt" || prior.linkedTransactionId !== receipt.ledgerId
        || typeof prior.externalTransactionId !== "string") return reject("inter_credit_receipt_conflict");
      if (!compatibleBankReceiverDocuments(incomingReceiver, bankReceiverDocumentHashes(prior.bankStatementData))) {
        return reject("conflicting_bank_beneficiary");
      }
    } else {
      const previous = await transaction.get(events.where("accountId", "==", accountId)
        .where("linkedTransactionId", "==", receipt.ledgerId).limit(1));
      if (!previous.empty) return reject("inter_credit_receipt_conflict");
    }
  }
  return { reason: null, targets, locators, aliases, pendingCreditId, priorCreditReview, existingEvent,
    eventData, approvalIds, priorIdentity, bankCredit, receipt, candidateLedger, candidateData, linkedTransaction, linkedData } as const;
}

export async function registerEntry(params: {
  entry: InterStatementEntry;
  accountId: string;
  accountName: string;
  alias?: ImportAliasData;
  paymentMethods?: StatementPaymentMethod[];
  attemptId?: string;
}): Promise<RegisteredStatement | ReturnType<typeof statementReview>> {
  const { entry, accountId, accountName, alias, paymentMethods = [] } = params;
  const identity = statementIdentityForEntry(entry);
  const references = Object.entries(identity.references).filter(([type]) => type !== "codigoSolicitacao");
  const events = financialDbAdmin.collection("bankStatementEvents");

  if (!params.attemptId) {
    await financialDbAdmin.runTransaction(async (transaction) => {
      const workspace = await readInterLedgerAccountWorkspace(transaction, accountId);
      if (!workspace) return;
      const state = await transaction.get(financialDbAdmin.collection("integrationState").doc(interStatementStateId(accountId)));
      if (state.get("activeAttempt")) return;
      const plan = await planInterStatement(transaction, accountId, entry);
      if (!plan.targets.length) return;
      const observations = await collectInterCreditObservations(transaction, accountId, workspace, entry, plan.locators, {
        blocked: plan.reason !== null, collision: plan.reason === null ? undefined : plan.collision,
      });
      await applyInterCreditWindowObservations(transaction, accountId, mergeInterCreditWindowObservations(observations));
    });
  }

  return financialDbAdmin.runTransaction(async (transaction) => {
    if (params.attemptId) await assertCurrentStatementAttempt(transaction, accountId, params.attemptId);
    else {
      const state = await transaction.get(financialDbAdmin.collection("integrationState").doc(interStatementStateId(accountId)));
      if (state.get("activeAttempt")) return statementReview("inter_statement_attempt_in_progress");
    }
    if (!await readInterLedgerAccountWorkspace(transaction, accountId)) return statementReview("inter_credit_account_identity_unavailable");
    const plan = await planInterStatement(transaction, accountId, entry);
    if (plan.reason !== null) return statementReview(plan.reason, plan.detail);
    const { aliases, pendingCreditId, priorCreditReview, existingEvent, eventData, approvalIds,
      priorIdentity, bankCredit, receipt, candidateLedger, candidateData, linkedTransaction, linkedData } = plan;
    const existingEventId = existingEvent?.id;
    // A pending approved occurrence keeps the same ID when a later bank
    // response uses a different primary alias.
    const transactionId = pendingCreditId && approvalIds.length
      ? pendingCreditId : interStatementTransactionDocumentId(accountId, entry.externalId);
    const transactionRef = financialDbAdmin.collection("transactions").doc(transactionId);
    const eventRef = events.doc(transactionId);
    const pendingKeys = bankPayload(priorCreditReview?.get("referenceKeys"));
    const reviewEvidence = {
      ...(priorCreditReview ? { creditReviewKeys: pendingKeys } : {}),
      ...(bankCredit ? { creditIdentity: bankCredit.identity } : {}),
    };
    const assignAliases = (id: string, decisionIds: string[] = []) => {
      if (priorCreditReview && priorCreditReview.get("resolvedEventId") === undefined) {
        transaction.update(priorCreditReview.ref, {
          status: "cleared_by_bank_evidence", resolvedEventId: id, reviewedAt: Timestamp.now(),
          ...(decisionIds.length ? { decisionIds: FieldValue.arrayUnion(...decisionIds) } : {}),
        });
      }
      for (const alias of aliases) {
        if (!alias.exists) transaction.create(alias.ref, { eventId: id, accountId });
        else if (pendingCreditId && alias.get("pendingCreditId") === pendingCreditId) {
          transaction.set(alias.ref, { eventId: id, accountId });
        }
      }
    };
    if (receipt.kind === "waiting") {
      receipt.keepEvidence();
      return statementReview("inter_credit_receipt_waiting_for_deposit");
    }
    if (existingEvent && eventData && existingEventId && linkedTransaction && linkedData) {
      const original = statementIdentity(bankPayload(eventData.bankStatementData), true);
      const remembered = bankPayload(eventData.creditReviewKeys);
      const externalId = eventData.externalTransactionId;
      const linkedTransactionId = linkedTransaction.id;
      if (typeof externalId !== "string" || !externalId) return statementReview("invalid_ledger_pointer", "missing_external_id");
      const currentEntry = { ...entry, externalId };
      const linkedTransactionRef = linkedTransaction.ref;

      const mode = eventData.reconciliationMode;
      if (mode === "approved_inter_receipt") {
        if (receipt?.kind !== "linked" || receipt.eventId !== existingEventId || receipt.ledgerId !== linkedTransactionId) {
          return statementReview("inter_credit_receipt_conflict");
        }
        receipt.bind();
        assignAliases(existingEventId, receipt.decisionIds);
        return {
          inserted: false, matched: false, reconciledExisting: true, transactionId: linkedTransactionId,
          effectiveEntry: { ...currentEntry, raw: bankPayload(eventData.bankStatementData),
            references: Array.isArray(eventData.bankReferences) ? eventData.bankReferences : entry.references },
          appliedLedger: { transactionId: linkedTransactionId, direction: "in", amount: Math.abs(entry.amount),
            date: statementDate(entry.date), description: String(eventData.description || entry.description), references: entry.references },
        };
      }
      const knownCreditIdentity = bankCredit?.identity;
      if (mode === "existing_statement_transaction") return statementReview("unproven_ledger_origin", "legacy_statement_link");
      const linkedDirection = ledgerDirection(linkedData);
      const linkedIdentity = statementIdentity(bankPayload(linkedData.bankStatementData), Boolean(identity.references.codigoSolicitacao));
      const linkedRefs = ledgerIdentity(linkedData);
      if (mode === "existing_inter_ledger") {
        const indexEntry = await transaction.get(interLedgerIndexRef(accountId, linkedTransactionId));
        const proof = indexEntry.get("proof");
        const shared = Object.entries({ ...original.references, ...identity.references }).filter(([type, value]) =>
          type !== "codigoSolicitacao" && linkedRefs.references[type] === value);
        if (!await proveInterCashDepositOrigin(transaction, accountId, linkedTransactionId, linkedData, proof, shared)) {
          const keys = bankPayload(proof).settlementKeys;
          const detail = !indexEntry.exists ? "index_absent"
            : proof == null ? "proof_absent"
            : bankPayload(proof).origin !== "inter_cash_deposit" ? "proof_invalid"
            : !shared.length ? "no_shared_settlement"
            : !Array.isArray(keys) || !keys.length ? "proof_keys_missing"
            : !shared.some(([type, value]) => keys.includes(creditIdentity(accountId, { [type]: value })[type].key))
              ? "proof_keys_mismatch" : "deposit_not_verified";
          return statementReview("unproven_ledger_origin", detail);
        }
      }
      if (linkedDirection !== eventData.direction || strictCreditCents(linkedData.amount) === null
        || strictCreditCents(linkedData.amount) !== strictCreditCents(eventData.amount)
        || (linkedTransactionId === existingEventId && statementMovementDate(linkedData.date) !== entry.date)
        || linkedRefs.conflict
        || Object.entries(identity.references).some(([type, value]) => linkedRefs.references[type] && linkedRefs.references[type] !== value)
        || Object.values(linkedIdentity.references).some((value) => !Array.isArray(linkedData.bankReferences) || !linkedData.bankReferences.includes(value))) {
        return statementReview("linked_ledger_mismatch");
      }
      if (mode === "paid_pix_ledger_recovered" || mode === "paid_pix_recovery_review") {
        const backup = bankPayload(eventData.reconciliationBackup);
        if (entry.amount >= 0 || !normalizedText(entry.transactionType).includes("PIX")
          || !/^(D|DEBITO|DEBIT|SAIDA|PAGAMENTO)$/.test(normalizedText(entry.operationType).trim())
          || !originalPixIdentity(currentEntry, eventData) || !originalPixIdentity(currentEntry, linkedData)
          || (mode === "paid_pix_ledger_recovered"
            && (!originalPixIdentity(currentEntry, bankPayload(backup.event))
              || !originalPixIdentity(currentEntry, bankPayload(backup.standalone))))) {
          return statementReview("conflicting_pix_references");
        }
      }

      if (bankCredit && knownCreditIdentity && mode === "statement_entry" && approvalIds.length) {
        const enriched = Object.entries(knownCreditIdentity).some(([type, reference]) => priorIdentity?.[type]?.key !== reference.key);
        if (enriched) transaction.update(existingEvent.ref, { creditIdentity: knownCreditIdentity, updatedAt: Timestamp.now() });
        assignAliases(existingEventId, approvalIds);
        return {
          inserted: false, updated: enriched, matched: false, reconciledExisting: false, transactionId: linkedTransactionId,
          effectiveEntry: { ...currentEntry, raw: bankPayload(eventData.bankStatementData),
            references: Array.isArray(eventData.bankReferences) ? eventData.bankReferences : entry.references,
            description: String(eventData.description || entry.description) },
          appliedLedger: resolvedLedgerCandidate(linkedTransactionId, linkedData),
        };
      }

      const descriptions = appendBankValues(eventData.bankDescriptions, [String(eventData.description || entry.description), entry.description]);
      const metadata = {
        bankStatementData: complementBankPayload(bankPayload(eventData.bankStatementData), entry.raw),
        bankReferences: appendBankValues(eventData.bankReferences, entry.references),
        bankOperationType: eventData.bankOperationType || entry.operationType || null,
        bankTransactionType: eventData.bankTransactionType || entry.transactionType || null,
      };
      const carriesReview = Object.keys(pendingKeys).some((type) => remembered[type] === undefined);
      const updated = carriesReview || Object.entries(metadata).some(([key, value]) => !isDeepStrictEqual(value, eventData[key]))
        || descriptions.some((description) => description !== eventData.description
          && !(Array.isArray(eventData.bankDescriptions) && eventData.bankDescriptions.includes(description)));

      // Enrichment never triggers the legacy paid-Pix repair. A later exact
      // replay can still use the existing repair's independent safety checks.
      if (!updated && linkedTransactionId === existingEventId) {
        const recovered = await recoverPaidPixLedger({
          transaction, entry: currentEntry, accountId, accountName, paymentMethods,
          eventRef: existingEvent.ref, event: eventData, standaloneRef: linkedTransactionRef,
        });
        if (recovered) {
          assignAliases(existingEventId);
          if (recovered.review) return statementReview("paid_pix_recovery_review");
          return { ...recovered, updated: true, effectiveEntry: currentEntry };
        }
      }
      if (updated) {
        const nextMetadata = {
          bankStatementData: complementBankPayload(bankPayload(linkedData.bankStatementData), entry.raw),
          bankReferences: appendBankValues(linkedData.bankReferences, entry.references),
          bankOperationType: linkedData.bankOperationType || metadata.bankOperationType,
          bankTransactionType: linkedData.bankTransactionType || metadata.bankTransactionType,
          bankDescriptions: appendBankValues(linkedData.bankDescriptions, descriptions),
        };
        transaction.set(linkedTransactionRef, nextMetadata, { merge: true });
        if ([SYSTEM_ACTOR, "bank-reconciliation", "inter-reconciliation"].includes(String(linkedData.createdBy))) {
          indexInterLedgerDocument(transaction, accountId, linkedTransactionId, { ...linkedData, ...nextMetadata });
        }
        if (entry.amount > 0 && mode === "statement_entry") {
          updateStatementCreditEvidence(transaction, {
            accountId, amount: entry.amount, occurrenceId: existingEventId, endToEndId: identity.references.endToEndId,
          });
        }
        transaction.set(existingEvent.ref, { ...metadata, ...reviewEvidence,
          ...(knownCreditIdentity ? { creditIdentity: knownCreditIdentity } : {}),
          bankDescriptions: descriptions, updatedAt: Timestamp.now() }, { merge: true });
      }
      assignAliases(existingEventId);
      return {
        inserted: false, updated,
        matched: mode === "expense_auto_match",
        reconciledExisting: mode === "existing_inter_ledger",
        transactionId: linkedTransactionId,
        allowReconciliation: linkedTransactionId === existingEventId && linkedData.auditStatus === "pending"
          && !linkedData.expenseId && !linkedData.linkedExpenseId && !linkedData.paymentRequestId,
        effectiveEntry: {
          ...currentEntry,
          raw: metadata.bankStatementData, references: metadata.bankReferences,
          description: String(eventData.description || entry.description),
          operationType: String(metadata.bankOperationType || ""), transactionType: String(metadata.bankTransactionType || ""),
        },
        appliedLedger: resolvedLedgerCandidate(linkedTransactionId, linkedData),
      };
    }

    if (receipt.kind === "linked") {
      if (receipt.eventId !== eventRef.id) {
        const canonical = await transaction.get(events.doc(receipt.eventId));
        const prior = canonical.data();
        if (!prior || prior.provider !== "inter" || !sameStatementMovement(entry, prior, accountId)
          || prior.reconciliationMode !== "approved_inter_receipt" || prior.linkedTransactionId !== receipt.ledgerId
          || typeof prior.externalTransactionId !== "string") return statementReview("inter_credit_receipt_conflict");
        receipt.bind();
        assignAliases(receipt.eventId, receipt.decisionIds);
        return {
          inserted: false, matched: false, reconciledExisting: true, transactionId: receipt.ledgerId,
          effectiveEntry: { ...entry, externalId: prior.externalTransactionId, raw: bankPayload(prior.bankStatementData),
            references: Array.isArray(prior.bankReferences) ? prior.bankReferences : entry.references },
          appliedLedger: { transactionId: receipt.ledgerId, direction: "in", amount: entry.amount,
            date: statementDate(entry.date), description: String(prior.description || entry.description), references: entry.references },
        };
      }
      assignAliases(eventRef.id, receipt.decisionIds);
      receipt.bind();
      transaction.create(eventRef, {
        ...reviewEvidence, creditIdentity: receipt.evidence.identity, provider: "inter", accountId, externalTransactionId: entry.externalId,
        date: Timestamp.fromDate(statementDate(entry.date)), direction: "in", amount: entry.amount,
        description: entry.description, ...statementMetadata(entry), linkedTransactionId: receipt.ledgerId,
        linkedExpenseId: null, reconciliationMode: "approved_inter_receipt", interCreditDecisionIds: receipt.decisionIds,
        interCreditReceiptProofId: receipt.receiptId,
        createdAt: Timestamp.now(), createdBy: SYSTEM_ACTOR,
      });
      return {
        inserted: true, matched: false, reconciledExisting: true, transactionId: receipt.ledgerId,
        appliedLedger: { transactionId: receipt.ledgerId, direction: "in", amount: entry.amount,
          date: statementDate(entry.date), description: entry.description, references: entry.references },
      };
    }
    if (candidateLedger && candidateData) {
      const linkedTransaction = candidateLedger;
      const data = candidateData;
      const appliedLedger: ExistingInterLedgerCandidate = {
        transactionId: linkedTransaction.id, direction: entry.amount < 0 ? "out" : "in",
        amount: Math.abs(entry.amount), date: statementDate(entry.date), references: entry.references,
        description: String(data.description || entry.description),
        expenseId: typeof data.expenseId === "string" ? data.expenseId : undefined,
        installmentNumber: typeof data.installmentNumber === "number" ? data.installmentNumber : undefined,
      };
      assignAliases(transactionId);
      const metadata = {
        importedFrom: data.importedFrom || "bank_statement",
        importSource: "inter_api",
        externalTransactionId: entry.externalId,
        externalTransactionIds: FieldValue.arrayUnion(entry.externalId),
        rawBankDescription: entry.description,
        ...statementMetadata(entry),
        bankStatementData: complementBankPayload(bankPayload(data.bankStatementData), entry.raw),
        bankReferences: appendBankValues(data.bankReferences, entry.references),
        auditStatus: "resolved",
        bankReconciledAt: Timestamp.now(),
      };
      transaction.set(linkedTransaction.ref, metadata, { merge: true });
      indexInterLedgerDocument(transaction, accountId, linkedTransaction.id, { ...data, ...metadata });
      transaction.create(eventRef, {
        ...reviewEvidence,
        provider: "inter",
        accountId,
        externalTransactionId: entry.externalId,
        date: Timestamp.fromDate(statementDate(entry.date)),
        direction: appliedLedger.direction,
        amount: appliedLedger.amount,
        description: entry.description,
        ...statementMetadata(entry),
        linkedTransactionId: linkedTransaction.id,
        linkedExpenseId: appliedLedger.expenseId || null,
        reconciliationMode: "existing_inter_ledger",
        createdAt: Timestamp.now(),
        createdBy: SYSTEM_ACTOR,
      });
      return {
        inserted: true, matched: false, reconciledExisting: true,
        transactionId: linkedTransaction.id, appliedLedger,
      };
    }

    const existingTransaction = await transaction.get(transactionRef);
    if (existingTransaction.exists) return statementReview("ledger_without_bank_event");
    let decisionIds: string[] = [];
    if (entry.amount > 0) {
      const reviewId = pendingCreditId ?? eventRef.id;
      const credit = await prepareInterCredit(transaction, {
        accountId, amount: entry.amount, origin: "statement", occurrenceId: eventRef.id, reviewId,
        endToEndId: identity.references.endToEndId, statementDate: entry.date, references: identity.references,
      });
      if (credit.reason) {
        if (credit.recordReview) {
          credit.recordReview();
            for (const alias of aliases) {
            if (!alias.exists) transaction.create(alias.ref, { pendingCreditId: reviewId, accountId });
          }
        }
        return statementReview(credit.reason);
      }
      decisionIds = credit.decisionIds;
      credit.claim();
    }

    assignAliases(transactionId, decisionIds);
    const eventDate = Timestamp.fromDate(statementDate(entry.date));
    const resolvedDescription = alias?.descriptionOverride || entry.description;
    const ledgerData = {
      ...(decisionIds.length ? { interCreditDecisionIds: decisionIds } : {}),
      type: entry.amount < 0 ? "expense_payment" : "revenue",
      direction: entry.amount < 0 ? "out" : "in",
      amount: Math.abs(entry.amount),
      date: eventDate,
      description: resolvedDescription,
      notes: "Sincronizado automaticamente pela API do Banco Inter.",
      accountId,
      accountName,
      paymentMethodId: null,
      paymentMethodLabel: "Banco Inter",
      accountPlanId: alias?.accountPlanId || null,
      accountPlanName: alias?.accountPlanName || null,
      resultCenterId: alias?.resultCenterId || null,
      resultCenterName: alias?.resultCenterName || null,
      supplier: alias?.supplier || null,
      expenseId: null,
      linkedExpenseId: null,
      installmentNumber: null,
      importedFrom: "bank_statement",
      importSource: "inter_api",
      externalTransactionId: entry.externalId,
      rawBankDescription: entry.description,
      ...statementMetadata(entry),
      auditStatus: entry.amount >= 0 ? "resolved" : "pending",
      autoMatched: false,
      autoMatchConfidence: null,
      createdBy: SYSTEM_ACTOR,
      createdAt: Timestamp.now(),
    };
    transaction.create(transactionRef, ledgerData);
    indexInterLedgerDocument(transaction, accountId, transactionId, ledgerData);
    transaction.create(eventRef, {
      ...(decisionIds.length ? { interCreditDecisionIds: decisionIds } : {}),
      ...reviewEvidence,
      provider: "inter",
      accountId,
      externalTransactionId: entry.externalId,
      date: eventDate,
      direction: entry.amount < 0 ? "out" : "in",
      amount: Math.abs(entry.amount),
      description: entry.description,
      ...statementMetadata(entry),
      linkedTransactionId: transactionId,
      linkedExpenseId: null,
      reconciliationMode: "statement_entry",
      createdAt: Timestamp.now(),
      createdBy: SYSTEM_ACTOR,
    });

    return { inserted: true, matched: false, reconciledExisting: false, transactionId, appliedLedger: null };
  });
}

// The bank event may precede completeSource's canonical Pix ledger. This path
// never creates a payment: it only replaces an untouched imported duplicate.
async function recoverPaidPixLedger(params: {
  transaction: FirebaseFirestore.Transaction;
  entry: InterStatementEntry;
  accountId: string;
  accountName: string;
  paymentMethods: StatementPaymentMethod[];
  eventRef: FirebaseFirestore.DocumentReference;
  event: Record<string, unknown>;
  standaloneRef: FirebaseFirestore.DocumentReference;
}) {
  const { transaction, entry, accountId, accountName, paymentMethods, eventRef, event, standaloneRef } = params;
  if (entry.amount >= 0 || !normalizedText(entry.transactionType).includes("PIX")
    || !/^(D|DEBITO|DEBIT|SAIDA|PAGAMENTO)$/.test(normalizedText(entry.operationType).trim())
    || event.reconciliationMode !== "statement_entry" || event.linkedTransactionId !== standaloneRef.id
    || event.accountId !== accountId || event.externalTransactionId !== entry.externalId
    || event.direction !== "out" || cents(event.amount) !== cents(entry.amount)
    || event.reconciliationBackup) return null;
  const strong = uniqueStrongPixReferences(entry);
  if (!strong || (!strong.requestId && !strong.endToEndId)) return null;
  const requestCollection = financialDbAdmin.collection("bankPaymentRequests");
  const requestQueries = [
    ...(strong.requestId ? [requestCollection.where("interRequestId", "==", strong.requestId).limit(PIX_RECOVERY_CENSUS_LIMIT)] : []),
    ...(strong.endToEndId ? [requestCollection.where("endToEndId", "==", strong.endToEndId).limit(PIX_RECOVERY_CENSUS_LIMIT)] : []),
  ];
  const matches = await Promise.all(requestQueries.map((query) => transaction.get(query)));
  if (matches.some((snapshot) => snapshot.size >= PIX_RECOVERY_CENSUS_LIMIT)) return null;
  const requests = new Map(matches.flatMap((snapshot) => snapshot.docs).map((document) => [document.id, document]));
  if (requests.size !== 1) return null;
  const request = [...requests.values()][0];
  const requestData = request.data();
  if (requestData.sourceType !== "expense_supplier_pix" || (requestData.paymentRail && requestData.paymentRail !== "pix")
    || requestData.status !== "paid" || requestData.bankStatus !== "PAGO"
    || !requestData.expenseId || requestData.sourceId !== requestData.expenseId
    || !Number.isSafeInteger(requestData.installmentNumber) || requestData.installmentNumber < 1
    || !(Number(requestData.amount) > 0) || cents(requestData.amount) !== cents(entry.amount)
    || (strong.requestId && requestData.interRequestId !== strong.requestId)
    || (strong.endToEndId && requestData.endToEndId !== strong.endToEndId)
    || requestData.beneficiaryReference?.sourceType !== "entity"
    || !requestData.beneficiaryReference.sourceId
    || requestData.beneficiarySnapshot?.sourceType !== "entity"
    || requestData.beneficiarySnapshot.sourceId !== requestData.beneficiaryReference.sourceId
    || !requestData.beneficiarySnapshot.documentHash) return null;
  const bankDocuments = bankReceiverDocumentHashes(entry.raw);
  if (bankDocuments.length !== 1 || bankDocuments[0] !== requestData.beneficiarySnapshot.documentHash) return null;
  const canonicalRef = financialDbAdmin.collection("transactions").doc(`inter_${request.id}`);
  const paymentRef = financialDbAdmin.collection("payments").doc(`inter_${request.id}`);
  const expenseRef = financialDbAdmin.collection("expenses").doc(requestData.expenseId);
  const sessionRef = financialDbAdmin.collection("importDrafts")
    .doc(interStatementSessionDocumentId(accountId, entry.date.slice(0, 7)));
  const [standalone, canonical, payment, expense, session] = await Promise.all([
    transaction.get(standaloneRef), transaction.get(canonicalRef), transaction.get(paymentRef),
    transaction.get(expenseRef), transaction.get(sessionRef),
  ]);
  if (!standalone.exists || !canonical.exists || !payment.exists || !expense.exists || !session.exists) return null;
  const imported = standalone.data() || {};
  if (!originalPixIdentity(entry, event) || !originalPixIdentity(entry, imported)) return null;
  const ledger = canonical.data() || {};
  const paid = payment.data() || {};
  const obligation = expense.data() || {};
  const installment = Array.isArray(obligation.installments)
    ? obligation.installments.filter((item: Record<string, unknown>) => item.number === requestData.installmentNumber)
    : [];
  const sameBeneficiary = obligation.supplierId === requestData.beneficiaryReference.sourceId;
  const purchaseBeneficiary = requestData.purchasePixIndication?.beneficiaryEntityId === requestData.beneficiaryReference.sourceId
    && Boolean(requestData.purchasePixIndication?.orderFingerprint);
  if (imported.createdBy !== SYSTEM_ACTOR || imported.importSource !== "inter_api"
    || imported.externalTransactionId !== entry.externalId || imported.accountId !== accountId
    || imported.direction !== "out" || imported.auditStatus !== "pending"
    || cents(imported.amount) !== cents(entry.amount)
    || imported.expenseId || imported.linkedExpenseId || imported.paymentRequestId
    || imported.effectuationId || imported.effectuationStatus || imported.reversed || imported.bankReconciledAt
    || ledger.createdBy !== "bank-reconciliation" || ledger.type !== "expense"
    || !(Number(ledger.amount) > 0) || ledger.expenseId !== requestData.expenseId
    || ledger.paymentRequestId !== request.id || ledger.installmentNumber !== requestData.installmentNumber
    || cents(ledger.amount) !== cents(entry.amount)
    || (ledger.accountId && ledger.accountId !== accountId)
    || (ledger.externalTransactionId && ledger.externalTransactionId !== entry.externalId)
    || paid.createdBy !== "bank-reconciliation" || !(Number(paid.totalPaid) > 0)
    || paid.expenseId !== requestData.expenseId
    || paid.paymentRequestId !== request.id || paid.installmentNumber !== requestData.installmentNumber
    || cents(paid.totalPaid) !== cents(entry.amount)
    || !requestData.workspaceId || obligation.workspaceId !== requestData.workspaceId
    || !requestData.supplierPixSourceFingerprint
    || supplierPixSourceFingerprint(obligation) !== requestData.supplierPixSourceFingerprint
    || (!sameBeneficiary && !purchaseBeneficiary)
    || (sameBeneficiary && documentHash(obligation.billingIdentity?.supplierTaxId) !== requestData.beneficiarySnapshot.documentHash)
    || obligation.paymentMethod !== "installments" || installment.length !== 1
    || installment[0].status !== "paid" || installment[0].paymentRequestId !== request.id
    || !installment[0].paidAt || cents(installment[0].value) !== cents(entry.amount)
    || (installment[0].linkedBankTransactionId && installment[0].linkedBankTransactionId !== canonicalRef.id)) return null;
  const sessionItems = session.get("items");
  const items = Array.isArray(sessionItems) ? sessionItems as Record<string, unknown>[] : [];
  const matchingItems = items.filter((item) => item.externalTransactionId === entry.externalId);
  if (matchingItems.length !== 1) return null;
  const item = matchingItems[0];
  const defaultPaymentMethod = inferStatementPaymentMethodFromText<StatementPaymentMethod>(
    `${entry.description} ${entry.operationType} ${entry.transactionType} ${JSON.stringify(entry.raw)}`,
    paymentMethods,
  );
  const originalItem = sanitizeStatementSessionItemForFirestore(buildSessionItem({
    entry, transactionId: standaloneRef.id, accountId,
    accountName: String(imported.accountName || ""), paymentMethod: defaultPaymentMethod,
  }));
  if (item.linkedBankTransactionId !== standaloneRef.id || item.status !== "pending"
    || item.effectuation || item.auditSnapshot || item.auditRevision
    || (Array.isArray(item.auditHistory) && item.auditHistory.length > 0)
    || item.matchedAliasId != null || item.suggestedExpenseId != null
    || item.suggestedConfidence != null || item.suggestedReportedPaymentId != null
    || !isDeepStrictEqual(item.expenseDraft, originalItem.expenseDraft)
    || !isDeepStrictEqual(item.financialDraft, originalItem.financialDraft)
    || !isDeepStrictEqual(item, originalItem)) return null;

  // All known direct references are censused. A full limit is inconclusive.
  const censusQueries = [
    financialDbAdmin.collection("bankStatementEvents").where("linkedTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("payments").where("bankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("payments").where("linkedBankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("expenses").where("linkedBankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("expenses").where("linkedBankTransactionIds", "array-contains", standaloneRef.id),
    financialDbAdmin.collection("transactions").where("linkedBankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("bankPaymentRequests").where("statementTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("financialInboxMessages").where("statementTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("financialInboxMessages").where("bankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("financialInboxMessages").where("existingSettlement.transactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("financialInboxMessages").where("existingBankPayment.transactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("financialInboxMessages").where("existingExpenseSuggestion.existingSettlement.transactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("financialInboxMessages").where("existingExpenseSuggestion.existingBankPayment.transactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("expenses").where("bankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("transactions").where("sourceBankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("expectedBankDebits").where("statementTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("obligationPaymentLinks").where("bankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("paymentAdjustments").where("bankTransactionId", "==", standaloneRef.id),
    financialDbAdmin.collection("paymentAdjustments").where("supersededByBankTransactionId", "==", standaloneRef.id),
  ];
  const census = await Promise.all(censusQueries.map((query) => transaction.get(query.limit(PIX_RECOVERY_CENSUS_LIMIT))));
  if (census.some((snapshot) => snapshot.size >= PIX_RECOVERY_CENSUS_LIMIT)
    || census[0].size !== 1 || census[0].docs[0].id !== eventRef.id
    || census.slice(1).some((snapshot) => !snapshot.empty)) {
    transaction.set(eventRef, {
      reconciliationMode: "paid_pix_recovery_review",
      reconciliationError: "A transação importada exige revisão de vínculos antes da recuperação Pix.",
      updatedAt: Timestamp.now(),
    }, { merge: true });
    return { inserted: false, matched: false, reconciledExisting: false, transactionId: standaloneRef.id, appliedLedger: null, review: true };
  }
  const sessionCensus = await transaction.get(financialDbAdmin.collection("importDrafts")
    .where("origin", "==", "bank_statement").limit(PIX_RECOVERY_SESSION_LIMIT));
  const itemPointsToStandalone = (candidate: Record<string, unknown>) =>
    candidate.linkedBankTransactionId === standaloneRef.id || candidate.id === standaloneRef.id
    || (candidate.effectuation && typeof candidate.effectuation === "object"
      && Array.isArray((candidate.effectuation as Record<string, unknown>).transactionIds)
      && ((candidate.effectuation as Record<string, unknown>).transactionIds as unknown[]).includes(standaloneRef.id));
  if (sessionCensus.size >= PIX_RECOVERY_SESSION_LIMIT
    || !sessionCensus.docs.some((document) => document.id === sessionRef.id)
    || sessionCensus.docs.some((document) => !Array.isArray(document.get("items"))
      || document.get("items").some((other: Record<string, unknown>) =>
        (document.id !== sessionRef.id || other.externalTransactionId !== entry.externalId)
        && itemPointsToStandalone(other)))) {
    transaction.set(eventRef, {
      reconciliationMode: "paid_pix_recovery_review",
      reconciliationError: "A transação importada exige revisão de vínculos antes da recuperação Pix.",
      updatedAt: Timestamp.now(),
    }, { merge: true });
    return { inserted: false, matched: false, reconciledExisting: false, transactionId: standaloneRef.id, appliedLedger: null, review: true };
  }

  const now = Timestamp.now();
  const nextItem = sanitizeStatementSessionItemForFirestore({
    ...item,
    linkedBankTransactionId: canonicalRef.id,
    suggestedExpenseId: requestData.expenseId,
    suggestedInstallmentNumber: requestData.installmentNumber,
    suggestedInstallmentValue: requestData.amount,
    suggestedConfidence: "high",
    expenseDraft: { ...(item.expenseDraft as Record<string, unknown> || {}), mode: "existing", linkedExpenseId: requestData.expenseId },
    status: "completed",
  });
  const nextItems = items.map((current) => current === item ? nextItem : current);
  transaction.set(eventRef, {
    ...statementMetadata(entry),
    linkedTransactionId: canonicalRef.id,
    linkedExpenseId: requestData.expenseId,
    reconciliationMode: "paid_pix_ledger_recovered",
    reconciliationBackup: {
      standaloneId: standaloneRef.id,
      event,
      standalone: imported,
      sessionItem: item,
      previousMode: event.reconciliationMode,
      recoveredAt: now,
      requestId: request.id,
    },
    updatedAt: now,
  }, { merge: true });
  const canonicalMetadata = {
    accountId, accountName,
    importedFrom: "bank_statement", importSource: "inter_api",
    externalTransactionId: entry.externalId,
    externalTransactionIds: FieldValue.arrayUnion(entry.externalId),
    rawBankDescription: entry.description,
    ...statementMetadata(entry),
    bankStatementData: complementBankPayload(bankPayload(ledger.bankStatementData), entry.raw),
    bankReferences: appendBankValues(ledger.bankReferences, entry.references),
    auditStatus: "resolved", bankReconciledAt: now,
  };
  transaction.set(canonicalRef, canonicalMetadata, { merge: true });
  indexInterLedgerDocument(transaction, accountId, canonicalRef.id, { ...ledger, ...canonicalMetadata });
  transaction.set(sessionRef, { items: nextItems, summary: buildSummary(nextItems), updatedAt: now }, { merge: true });
  transaction.delete(standaloneRef);
  transaction.delete(interLedgerIndexRef(accountId, standaloneRef.id));
  return {
    inserted: false, matched: false, reconciledExisting: true,
    transactionId: canonicalRef.id,
    appliedLedger: resolvedLedgerCandidate(canonicalRef.id, { ...ledger, auditStatus: "resolved", linkedExpenseId: requestData.expenseId }),
  };
}

async function updateMonthlySession(params: {
  month: string;
  accountId: string;
  accountName: string;
  items: Record<string, unknown>[];
}) {
  const { month, accountId, accountName, items } = params;
  const sessionRef = financialDbAdmin.collection("importDrafts").doc(interStatementSessionDocumentId(accountId, month));
  await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(sessionRef);
    const current = snapshot.exists ? snapshot.data() || {} : {};
    const currentItems = Array.isArray(current.items) ? current.items : [];
    const incomingById = new Map(
      items.map((item) => [String(item.externalTransactionId || item.id || ""), item]),
    );
    const refreshedCurrentItems = currentItems.map((item: Record<string, unknown>) => {
      const incoming = incomingById.get(String(item.externalTransactionId || item.id || ""));
      if (!incoming) return item;
      if (item.status !== "pending" && item.status !== undefined) {
        const { bankStatementData, bankReferences, bankOperationType, bankTransactionType } = incoming;
        return { ...item, bankStatementData, bankReferences, bankOperationType, bankTransactionType };
      }
      return refreshStatementSessionItem(item, incoming);
    });
    const knownIds = new Set(currentItems.map((item: Record<string, unknown>) => String(item.externalTransactionId || item.id || "")));
    const appended = [...incomingById].filter(([id]) => !knownIds.has(id)).map(([, item]) => item);
    if (snapshot.exists && !appended.length && isDeepStrictEqual(currentItems, refreshedCurrentItems)) return;

    const nextItems = [...refreshedCurrentItems, ...appended]
      .sort((left, right) =>
        String((left as Record<string, unknown>).date || "").localeCompare(String((right as Record<string, unknown>).date || ""))
      )
      .map(sanitizeStatementSessionItemForFirestore);
    const summary = buildSummary(nextItems);
    const [year, monthNumber] = month.split("-");
    const now = Timestamp.now();
    const wasExplicitlyClosed = current.status === "completed" && Boolean(current.closedAt);
    const hasLateItems = wasExplicitlyClosed && appended.length > 0;
    transaction.set(sessionRef, {
      origin: "bank_statement",
      originLabel: "Sincronização Banco Inter",
      syncSource: "inter_api",
      syncKey: `${accountId}:${month}`,
      displayName: `Banco Inter · ${monthNumber}/${year}`,
      fileName: `inter-api-${month}`,
      fileType: "manual",
      bankProfile: "inter",
      statementAccountId: accountId,
      statementAccountName: accountName,
      createdBy: current.createdBy || SYSTEM_ACTOR,
      createdByName: current.createdByName || "Banco Inter",
      status: wasExplicitlyClosed ? "completed" : "open",
      items: nextItems,
      summary,
      createdAt: current.createdAt || now,
      updatedAt: now,
      completedAt: wasExplicitlyClosed ? current.completedAt || current.closedAt : null,
      statementOutdated: hasLateItems ? true : Boolean(current.statementOutdated),
      lastSyncedAt: now,
    }, { merge: true });
  });
}

export async function syncInterStatement(
  listEntries: typeof listInterStatementEntries = listInterStatementEntries,
  options: { scheduler?: boolean; scheduledAt?: number } = {},
) {
  const accountId = configuredInterStatementAccount();
  if (!accountId || accountId.includes("/")) throw new Error("A conta do extrato do Banco Inter é inválida.");
  const attempt = await beginStatementAttempt(accountId, options.scheduler === true, Date.now(), options.scheduledAt, true);
  const counts: StatementCounts = { received: 0, inserted: 0, alreadyRegistered: 0, updated: 0, pendingReview: 0, failed: 0 };
  const stats = { reconciledExisting: 0, autoMatched: 0, pendingAudit: 0, sessionsUpdated: 0 };
  if (!attempt) return { status: "idle" as const, ...counts, ...stats };
  const { id: attemptId, range: { startDate, endDate } } = attempt;
  const reasons: Record<string, number> = {};
  let diagnostic: ReturnType<typeof statementFailure> | undefined;
  let receivedAll = false;
  type Category = Exclude<keyof StatementCounts, "received">;
  const outcomes: Category[] = [];
  const reviews: ReviewSample[] = [];
  const sample = (input: InterStatementEntry, detail?: ReviewDetail, events?: ConflictEvent[]) => {
    if (detail && !input.invalid && reviews.length < REVIEW_SAMPLE_LIMIT) reviews.push({ externalId: input.externalId, detail, events });
  };
  const reason = (code: string) => { reasons[code] = (reasons[code] ?? 0) + 1; };
  const noteFailure = (failure: ReturnType<typeof statementFailure>) => {
    reason(failure.reason);
    if (!diagnostic || (failure.retryable && !diagnostic.retryable)) diagnostic = failure;
  };

  try {
    let creditWindow = attempt.creditValidation;
    if (!creditWindow) throw new Error("A validação do extrato começou sem a janela protegida.");
    const applyObservations = (transaction: FirebaseFirestore.Transaction, records: ReturnType<typeof mergeInterCreditWindowObservations>) =>
      applyInterCreditWindowObservations(transaction, accountId, records);
    if (creditWindow.phase === "applying") {
      await drainInterCreditWindow(accountId, attemptId, creditWindow, applyObservations);
      creditWindow = await reopenInterCreditWindow(accountId, attemptId, attempt.range);
    }
    await recoverIncompleteInterCreditWindow(accountId, attemptId, creditWindow, (transaction, decisions) =>
      suspendDecisionsAfterIncompleteWindow(transaction, accountId, decisions));
    const accountSnapshot = await financialDbAdmin.collection("bankAccounts").doc(accountId).get();
    if (!accountSnapshot.exists) throw new Error("Conta do extrato indisponível.");
    const accountName = String(accountSnapshot.get("name") || "Banco Inter");
    const configuredMethods: unknown = accountSnapshot.get("paymentMethods");
    const accountPaymentMethods = (Array.isArray(configuredMethods) ? configuredMethods : [])
      .filter((method): method is StatementPaymentMethod =>
        method && typeof method === "object" && typeof method.id === "string" && typeof method.label === "string"
        && ["debit_card", "credit_card", "pix", "transfer", "cash"].includes(method.type));

    const entries = await listEntries(startDate, endDate);
    counts.received = entries.length;
    receivedAll = true;
    const [candidateLoad, aliases, expectedDebitLoad] = entries.length
      ? await Promise.all([loadPendingExpenseMatches(), loadAliases(), loadExpectedBankDebits()])
      : [{ candidates: [] }, [], { candidates: [], complete: true }] as const;
    const candidates = [...candidateLoad.candidates];
    const expectedCandidates = [...expectedDebitLoad.candidates];
    const claimed = new Set<string>();
    const claimedExpectedDebits = new Set<string>();
    // No statement event or posting can be written until the complete window
    // has been resolved, including rows with disjoint aliases for one proof.
    const window = entries.length ? await financialDbAdmin.runTransaction(async (transaction) => {
      await assertCurrentStatementAttempt(transaction, accountId, attemptId);
      const workspace = await readInterLedgerAccountWorkspace(transaction, accountId);
      if (!workspace) {
        const plans = entries.map(() => ({ reason: "inter_credit_account_identity_unavailable", targets: [] } as const));
        return {
          plans, batch: inspectStatementBatch(entries, plans.map((plan) => ({ targets: plan.targets, rejected: true }))),
          observations: [], evaluated: false,
        };
      }
      const plans: Awaited<ReturnType<typeof planInterStatement>>[] = [];
      const size = 16;
      for (let offset = 0; offset < entries.length; offset += size) {
        if (Date.now() - attempt.startedAt > 240_000) throw new Error("A validação integral do extrato excedeu o prazo.");
        plans.push(...await Promise.all(entries.slice(offset, offset + size)
          .map((entry) => planInterStatement(transaction, accountId, entry))));
      }
      const batch = inspectStatementBatch(entries, plans.map((plan) => ({ targets: plan.targets, rejected: plan.reason !== null })));
      const observations: InterCreditWindowObservation[] = [];
      for (let offset = 0; offset < entries.length; offset += size) {
        if (Date.now() - attempt.startedAt > 240_000) throw new Error("A validação das decisões do extrato excedeu o prazo.");
        observations.push(...(await Promise.all(plans.slice(offset, offset + size).map((plan, index) => {
          const row = offset + index;
          return plan.targets.length ? collectInterCreditObservations(transaction, accountId, workspace, entries[row], plan.locators, {
            blocked: batch.conflicting.has(row), collision: plan.reason === null ? undefined : plan.collision,
          }) : [];
        }))).flat());
      }
      return { plans, batch, observations, evaluated: true };
    }, { readOnly: true }) : { plans: [], batch: inspectStatementBatch([]), observations: [], evaluated: true };
    const { plans, batch } = window;
    if (window.evaluated) {
      const journal = await stageInterCreditWindow(accountId, attemptId, creditWindow, mergeInterCreditWindowObservations(window.observations));
      await drainInterCreditWindow(accountId, attemptId, journal, applyObservations);
    }
    const groupable = entries.filter((entry, index) => batch.groupable.has(index)
      && !normalizedText(`${entry.transactionType} ${entry.description}`).includes("PIX"));
    const preliminaryGroupedExpectedDebits = expectedDebitLoad.complete
      ? findExpectedBankDebitGroupMatches(groupable, expectedCandidates, claimedExpectedDebits)
      : new Map<string, ExpectedBankDebitCandidate>();
    const groupedTransactionSnapshots = preliminaryGroupedExpectedDebits.size
      ? await financialDbAdmin.getAll(...[...preliminaryGroupedExpectedDebits.keys()].map((externalId) =>
        financialDbAdmin.collection("transactions").doc(interStatementTransactionDocumentId(accountId, externalId))))
      : [];
    const eligibleGroupedEntryIds = new Set(groupedTransactionSnapshots.flatMap((document) => {
      if (!document.exists) return [document.id];
      const unresolved = String(document.get("auditStatus") || "pending") === "pending"
        && !document.get("linkedExpenseId") && !document.get("expenseId") && !document.get("paymentRequestId");
      return unresolved ? [document.id] : [];
    }));
    const groupedExpectedDebits = groupedTransactionSnapshots.length
      ? findExpectedBankDebitGroupMatches(groupable.filter((entry) =>
        !preliminaryGroupedExpectedDebits.has(entry.externalId)
        || eligibleGroupedEntryIds.has(interStatementTransactionDocumentId(accountId, entry.externalId))),
      expectedCandidates, claimedExpectedDebits)
      : preliminaryGroupedExpectedDebits;
    const reservedGroupedExpectedDebits = new Set([...groupedExpectedDebits.values()].map(({ id }) => id));
    const sessions = new Map<string, { items: Record<string, unknown>[]; indices: number[] }>();

    for (const [index, input] of entries.entries()) {
      if (batch.conflicting.has(index)) {
        outcomes[index] = input.invalid ? "failed" : "pendingReview";
        const rejection = plans[index]?.reason ?? "conflicting_statement_batch";
        reason(rejection);
        const plan = plans[index];
        if (plan && "detail" in plan) sample(input, plan.detail, "conflictEvents" in plan ? plan.conflictEvents : undefined);
        if (rejection === "ledger_index_incomplete" && !diagnostic) {
          diagnostic = { reason: "ledger_index_incomplete", retryable: false };
        }
        if (rejection === "incomplete_ledger_census" && !reasons.ledger_census_saturated) {
          noteFailure({ reason: "ledger_census_saturated", retryable: false });
        }
        continue;
      }
      if (Date.now() - attempt.startedAt > 240_000) {
        outcomes[index] = "failed";
        noteFailure({ reason: "coala_timeout", retryable: true });
        continue;
      }
      try {
        await processEntry(input, index);
      } catch (error) {
        outcomes[index] = "failed";
        noteFailure(statementFailure(error));
      }
    }

    for (const [month, { items, indices }] of sessions) {
      try {
        await updateMonthlySession({ month, accountId, accountName, items });
        stats.sessionsUpdated += 1;
      } catch (error) {
        noteFailure(statementFailure(error));
        for (const index of indices) outcomes[index] = "failed";
      }
    }

    async function processEntry(input: InterStatementEntry, index: number) {
      const groupedExpectedDebit = groupedExpectedDebits.get(input.externalId);
      const unavailable = new Set([...claimedExpectedDebits, ...reservedGroupedExpectedDebits]);
      if (groupedExpectedDebit) unavailable.delete(groupedExpectedDebit.id);
      // Em Pix, usar somente o código de solicitação como evidência para
      // associar um débito esperado. A identificação do movimento já exigiu
      // uma referência bancária separada e o valor isolado pode coincidir.
      const pix = normalizedText(`${input.transactionType} ${input.description}`).includes("PIX");
      const requestCode = statementIdentityForEntry(input).references.codigoSolicitacao;
      const eligibleExpected = pix
        ? expectedCandidates.filter((candidate) => requestCode && candidate.references.includes(requestCode))
        : expectedCandidates;
      let expectedDebit = groupedExpectedDebit && !claimedExpectedDebits.has(groupedExpectedDebit.id)
        ? groupedExpectedDebit : findExpectedBankDebitMatch(input, eligibleExpected, unavailable);
      const alias = aliases.find((candidate) => aliasMatches(input.description, candidate));
      const result = await registerEntry({
        entry: input, accountId, accountName, alias, paymentMethods: accountPaymentMethods, attemptId,
      });
      if (result.skipped) {
        outcomes[index] = input.invalid ? "failed" : "pendingReview";
        reason(result.reason);
        sample(input, result.detail);
        if (result.reason === "incomplete_ledger_census" && !reasons.ledger_census_saturated) {
          noteFailure({ reason: "ledger_census_saturated", retryable: false });
        }
        if (result.reason === "ledger_index_incomplete" && !diagnostic) {
          diagnostic = { reason: "ledger_index_incomplete", retryable: false };
        }
        return;
      }
      const entry = result.effectiveEntry ?? input;
      if (result.appliedLedger || (!result.inserted && !result.allowReconciliation)
        || (result.updated && normalizedText(entry.transactionType).includes("PIX"))
        || (groupedExpectedDebit && entry.externalId !== input.externalId)) expectedDebit = null;
      let review = false;
      if (expectedDebit) {
        const expected = expectedDebit;
        try {
          const reconciliation = await reconcileExpectedBankDebit({
            expected, entry, transactionId: result.transactionId, groupMatched: groupedExpectedDebit?.id === expected.id,
          });
          if (reconciliation.skipped) expectedDebit = null;
          else {
            claimedExpectedDebits.add(expected.id);
            stats.autoMatched += 1;
          }
        } catch (error) {
          review = error instanceof ExpectedBankDebitReviewError;
          await recordExpectedBankDebitDiagnostic({
            transactionId: result.transactionId, accountId, externalTransactionId: entry.externalId, requiresReview: review,
          }).catch(() => undefined);
          if (review) reason("bank_debit_review");
          else noteFailure({ reason: "bank_debit_retry", retryable: true });
          expectedDebit = null;
          outcomes[index] = review ? "pendingReview" : "failed";
        }
      }

      if (result.inserted && result.reconciledExisting) stats.reconciledExisting += 1;
      const suggestion = expectedDebit || result.appliedLedger || !canAutoMatchExpense(entry)
        ? null : findExpenseMatchSuggestion({
          date: entry.date, amount: entry.amount, description: entry.description,
          beneficiaryIdentifiers: extractBankBeneficiaryIdentifiers(entry.raw),
        }, candidates, claimed);
      if (result.inserted && suggestion?.confidence === "high") {
        claimed.add(suggestion.candidateKey || `${suggestion.expenseId}:${suggestion.installmentNumber ?? 0}`);
      }
      if (result.inserted && !result.reconciledExisting && !expectedDebit && entry.amount < 0) stats.pendingAudit += 1;
      outcomes[index] ??= result.inserted ? "inserted" : result.updated || expectedDebit ? "updated" : "alreadyRegistered";

      const month = entry.date.slice(0, 7);
      const session = sessions.get(month) ?? { items: [], indices: [] };
      session.items.push(buildSessionItem({
        entry, transactionId: result.transactionId, accountId, accountName, alias, suggestion,
        existingLedger: result.appliedLedger || (expectedDebit ? {
          transactionId: result.transactionId, direction: "out", amount: expectedDebit.amount,
          date: expectedDebit.expectedDate, description: entry.description, expenseId: expectedDebit.expenseId,
          references: expectedDebit.references,
        } : null),
        paymentMethod: inferStatementPaymentMethodFromText<StatementPaymentMethod>(
          `${entry.description} ${entry.operationType} ${entry.transactionType} ${JSON.stringify(entry.raw)}`, accountPaymentMethods,
        ),
      }));
      session.indices.push(index);
      sessions.set(month, session);
    }
  } catch (error) {
    noteFailure(statementFailure(error));
    for (let index = 0; index < counts.received; index += 1) outcomes[index] ??= "failed";
  }

  for (const outcome of outcomes) {
    if (outcome) counts[outcome] += 1;
  }
  const result = await finishStatementAttempt(attempt, receivedAll ? counts : null, reasons, diagnostic, Date.now(), reviews);
  return { ...result, ...counts, ...stats, startDate, endDate };
}

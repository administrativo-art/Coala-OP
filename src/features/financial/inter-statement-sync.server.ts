import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import {
  interStatementSessionDocumentId,
  interStatementTransactionDocumentId,
  listInterStatementEntries,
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
const SYSTEM_ACTOR = "system:inter-statement";
const SYNC_STATE_DOCUMENT = "inter-statement";
// O job roda 72 vezes/dia. Estes tetos limitam a busca de candidatos a
// 1.200 documentos por execução (2,592 milhões/mês no pior caso). Quando um
// teto é alcançado, as sugestões daquele conjunto são desativadas para não
// inferir unicidade a partir de uma amostra incompleta.
const MATCH_QUERY_LIMITS = {
  pendingExpenses: 500,
  partiallyPaidExpenses: 250,
  reportedPayments: 100,
  existingLedgerPerSource: 125,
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

type SyncResult = {
  startDate: string;
  endDate: string;
  received: number;
  inserted: number;
  duplicates: number;
  reconciledExisting: number;
  autoMatched: number;
  pendingAudit: number;
  sessionsUpdated: number;
  matchingCoverage: {
    expenseCandidatesComplete: boolean;
    existingLedgerComplete: boolean;
    candidateDocumentsRead: number;
    ledgerDocumentsRead: number;
    expectedDebitDocumentsRead: number;
    groupTransactionDocumentsRead: number;
  };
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

function requiredSetting(name: string, fallbackName?: string) {
  const value = process.env[name]?.trim() || (fallbackName ? process.env[fallbackName]?.trim() : "");
  if (!value) throw new Error(`A configuração ${name} não foi informada.`);
  return value;
}

function dateInTimeZone(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function addDays(isoDate: string, amount: number) {
  const date = new Date(`${isoDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function firstDayOfMonth(isoDate: string) {
  return `${isoDate.slice(0, 7)}-01`;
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

function findExistingLedgerMatch(
  entry: InterStatementEntry,
  candidates: ExistingInterLedgerCandidate[],
  claimedTransactions: Set<string>
) {
  const direction = entry.amount < 0 ? "out" : "in";
  const entryDate = statementDate(entry.date);
  const eligible = candidates.filter((candidate) =>
    !claimedTransactions.has(candidate.transactionId) && candidate.direction === direction
  );
  const direct = eligible.filter((candidate) =>
    candidate.references.some((reference) => entry.references.includes(reference))
  );
  if (direct.length === 1) return direct[0];
  if (direct.length > 1) return null;

  const exact = eligible.filter((candidate) =>
    Math.abs(candidate.amount - Math.abs(entry.amount)) <= 0.05 &&
    Math.abs(candidate.date.getTime() - entryDate.getTime()) / 86_400_000 <= 2
  );
  return exact.length === 1 ? exact[0] : null;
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

function documentHash(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 11 || digits.length === 14
    ? createHash("sha256").update(digits).digest("hex")
    : null;
}

function bankReceiverDocumentHashes(value: unknown) {
  const hashes = new Set<string>();
  function visit(current: unknown, path = "", depth = 0) {
    if (!current || typeof current !== "object" || depth > 5) return;
    for (const [key, field] of Object.entries(current as Record<string, unknown>)) {
      const fieldPath = normalizedText(`${path} ${key}`);
      if (typeof field === "string" && /(CPF|CNPJ|DOCUMENTO)/.test(normalizedText(key))
        && /(RECEBEDOR|FAVORECIDO|BENEFICIARIO|DESTINATARIO)/.test(fieldPath)) {
        const hash = documentHash(field);
        if (hash) hashes.add(hash);
      } else if (field && typeof field === "object") visit(field, fieldPath, depth + 1);
    }
  }
  visit(value);
  return [...hashes];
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
    && originalDocuments[0] === currentDocuments[0]);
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

async function loadExistingInterLedgerCandidates() {
  const [paymentTransactions, depositTransactions] = await Promise.all([
    financialDbAdmin.collection("transactions").where("createdBy", "==", "bank-reconciliation").limit(MATCH_QUERY_LIMITS.existingLedgerPerSource).get(),
    financialDbAdmin.collection("transactions").where("createdBy", "==", "inter-reconciliation").limit(MATCH_QUERY_LIMITS.existingLedgerPerSource).get(),
  ]);
  const complete =
    paymentTransactions.size < MATCH_QUERY_LIMITS.existingLedgerPerSource &&
    depositTransactions.size < MATCH_QUERY_LIMITS.existingLedgerPerSource;
  const documents = new Map(
    [...paymentTransactions.docs, ...depositTransactions.docs].map((document) => [document.id, document])
  );

  const candidates = [...documents.values()].flatMap((document): ExistingInterLedgerCandidate[] => {
    const data = document.data();
    if (data.externalTransactionId || (Array.isArray(data.externalTransactionIds) && data.externalTransactionIds.length > 0)) {
      return [];
    }
    const date = asDate(data.date || data.paidAt || data.createdAt);
    const amount = Number(data.amount) || 0;
    if (!date || amount <= 0) return [];
    const inferredDirection = data.direction === "in" || data.type === "transfer_in" ? "in" : "out";
    const references = [
      data.codigoSolicitacao,
      data.interRequestId,
      data.endToEndId,
      data.paymentRequestId,
    ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
    return [{
      transactionId: document.id,
      direction: inferredDirection,
      amount,
      date,
      description: String(data.description || "Movimentação Banco Inter"),
      expenseId: typeof data.expenseId === "string" ? data.expenseId : undefined,
      installmentNumber: typeof data.installmentNumber === "number" ? data.installmentNumber : undefined,
      references,
    }];
  });
  return {
    candidates: complete ? candidates : [],
    complete,
    documentsRead: paymentTransactions.size + depositTransactions.size,
  };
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

export async function registerEntry(params: {
  entry: InterStatementEntry;
  accountId: string;
  accountName: string;
  alias?: ImportAliasData;
  existingLedger?: ExistingInterLedgerCandidate | null;
  paymentMethods?: StatementPaymentMethod[];
}) {
  const { entry, accountId, accountName, alias, existingLedger, paymentMethods = [] } = params;
  const transactionId = interStatementTransactionDocumentId(accountId, entry.externalId);
  const transactionRef = financialDbAdmin.collection("transactions").doc(transactionId);
  const eventRef = financialDbAdmin.collection("bankStatementEvents").doc(transactionId);

  return financialDbAdmin.runTransaction(async (transaction) => {
    const existingEvent = await transaction.get(eventRef);
    if (existingEvent.exists) {
      const recovered = await recoverPaidPixLedger({
        transaction, entry, accountId, accountName, paymentMethods, eventRef, event: existingEvent.data() || {},
        standaloneRef: transactionRef,
      });
      if (recovered) return recovered;
      const linkedTransactionId = String(existingEvent.get("linkedTransactionId") || transactionId);
      const linkedTransactionRef = financialDbAdmin.collection("transactions").doc(linkedTransactionId);
      const linkedTransaction = await transaction.get(linkedTransactionRef);
      const mode = String(existingEvent.get("reconciliationMode") || "");
      const eventData = existingEvent.data() || {};
      const backup = eventData.reconciliationBackup && typeof eventData.reconciliationBackup === "object"
        ? eventData.reconciliationBackup as Record<string, unknown> : null;
      if (["statement_entry", "paid_pix_recovery_review", "paid_pix_ledger_recovered"].includes(mode)
        && (entry.amount >= 0 || !normalizedText(entry.transactionType).includes("PIX")
          || !/^(D|DEBITO|DEBIT|SAIDA|PAGAMENTO)$/.test(normalizedText(entry.operationType).trim())
          || !linkedTransaction.exists
          || !originalPixIdentity(entry, existingEvent.data() || {})
          || !originalPixIdentity(entry, linkedTransaction.data() || {})
          || (mode === "paid_pix_ledger_recovered"
            && (!backup || !backup.event || !backup.standalone
              || !originalPixIdentity(entry, backup.event as Record<string, unknown>)
              || !originalPixIdentity(entry, backup.standalone as Record<string, unknown>))))) {
        return { inserted: false, matched: false, reconciledExisting: false,
          transactionId: linkedTransactionId, appliedLedger: null, skipped: true };
      }
      const appliedLedger = linkedTransaction.exists
        ? resolvedLedgerCandidate(linkedTransactionId, linkedTransaction.data() || {})
        : null;
      transaction.set(
        linkedTransactionRef,
        statementMetadata(entry),
        { merge: true },
      );
      transaction.set(eventRef, statementMetadata(entry), { merge: true });
      return {
        inserted: false,
        matched: existingEvent.get("reconciliationMode") === "expense_auto_match",
        reconciledExisting: existingEvent.get("reconciliationMode") === "existing_inter_ledger",
        transactionId: linkedTransactionId,
        appliedLedger,
      };
    }

    if (existingLedger) {
      const linkedTransactionRef = financialDbAdmin.collection("transactions").doc(existingLedger.transactionId);
      const linkedTransaction = await transaction.get(linkedTransactionRef);
      if (linkedTransaction.exists) {
        transaction.set(linkedTransactionRef, {
          importedFrom: linkedTransaction.get("importedFrom") || "bank_statement",
          importSource: "inter_api",
          externalTransactionId: entry.externalId,
          externalTransactionIds: FieldValue.arrayUnion(entry.externalId),
          rawBankDescription: entry.description,
          ...statementMetadata(entry),
          auditStatus: "resolved",
          bankReconciledAt: Timestamp.now(),
        }, { merge: true });
        transaction.create(eventRef, {
          provider: "inter",
          accountId,
          externalTransactionId: entry.externalId,
          date: Timestamp.fromDate(statementDate(entry.date)),
          direction: entry.amount < 0 ? "out" : "in",
          amount: Math.abs(entry.amount),
          description: entry.description,
          ...statementMetadata(entry),
          linkedTransactionId: existingLedger.transactionId,
          linkedExpenseId: existingLedger.expenseId || null,
          reconciliationMode: "existing_inter_ledger",
          createdAt: Timestamp.now(),
          createdBy: SYSTEM_ACTOR,
        });
        return {
          inserted: true,
          matched: false,
          reconciledExisting: true,
          transactionId: existingLedger.transactionId,
          appliedLedger: existingLedger,
        };
      }
    }

    const existingTransaction = await transaction.get(transactionRef);
    if (existingTransaction.exists) {
      const appliedLedger = resolvedLedgerCandidate(transactionId, existingTransaction.data() || {});
      transaction.create(eventRef, {
        provider: "inter",
        accountId,
        externalTransactionId: entry.externalId,
        ...statementMetadata(entry),
        linkedTransactionId: transactionId,
        reconciliationMode: "existing_statement_transaction",
        createdAt: Timestamp.now(),
        createdBy: SYSTEM_ACTOR,
      });
      return {
        inserted: false,
        matched: Boolean(existingTransaction.get("autoMatched")),
        reconciledExisting: false,
        transactionId,
        appliedLedger,
      };
    }

    const eventDate = Timestamp.fromDate(statementDate(entry.date));
    const resolvedDescription = alias?.descriptionOverride || entry.description;
    transaction.create(transactionRef, {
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
    });
    transaction.create(eventRef, {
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
    return { inserted: false, matched: false, reconciledExisting: false, transactionId: standaloneRef.id, appliedLedger: null };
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
    return { inserted: false, matched: false, reconciledExisting: false, transactionId: standaloneRef.id, appliedLedger: null };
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
  transaction.set(canonicalRef, {
    accountId, accountName,
    importedFrom: "bank_statement", importSource: "inter_api",
    externalTransactionId: entry.externalId,
    externalTransactionIds: FieldValue.arrayUnion(entry.externalId),
    rawBankDescription: entry.description,
    ...statementMetadata(entry),
    auditStatus: "resolved", bankReconciledAt: now,
  }, { merge: true });
  transaction.set(sessionRef, { items: nextItems, summary: buildSummary(nextItems), updatedAt: now }, { merge: true });
  transaction.delete(standaloneRef);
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
      return refreshStatementSessionItem(item, incoming);
    });
    const knownIds = new Set(currentItems.map((item: Record<string, unknown>) => String(item.externalTransactionId || item.id || "")));
    const appended = items.filter((item) => !knownIds.has(String(item.externalTransactionId || item.id || "")));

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
): Promise<SyncResult> {
  const accountId = requiredSetting("INTER_STATEMENT_BANK_ACCOUNT_ID", "INTER_COBRANCA_BANK_ACCOUNT_ID");
  const accountSnapshot = await financialDbAdmin.collection("bankAccounts").doc(accountId).get();
  if (!accountSnapshot.exists) throw new Error("A conta financeira vinculada ao extrato do Inter não foi encontrada.");
  const accountName = String(accountSnapshot.get("name") || "Banco Inter");
  const accountPaymentMethods = (Array.isArray(accountSnapshot.get("paymentMethods"))
    ? accountSnapshot.get("paymentMethods")
    : [])
    .filter(
      (method: unknown): method is StatementPaymentMethod =>
        Boolean(
          method &&
          typeof method === "object" &&
          typeof (method as StatementPaymentMethod).id === "string" &&
          typeof (method as StatementPaymentMethod).label === "string" &&
          ["debit_card", "credit_card", "pix", "transfer", "cash"].includes(
            (method as StatementPaymentMethod).type
          )
        )
    );
  const stateRef = financialDbAdmin.collection("integrationState").doc(SYNC_STATE_DOCUMENT);
  const stateSnapshot = await stateRef.get();
  const endDate = dateInTimeZone();
  const currentMonthStart = firstDayOfMonth(endDate);
  const lastSuccessfulSyncAt = asDate(stateSnapshot.get("lastSuccessfulSyncAt"));
  const overlapStart = lastSuccessfulSyncAt
    ? addDays(dateInTimeZone(lastSuccessfulSyncAt), -3)
    : currentMonthStart;
  // A sessão automática é mensal. Reconsulta o mês corrente desde o dia 1
  // (com deduplicação por ID bancário) para não deixar dias anteriores fora
  // quando a integração for ativada ou retomada no meio do mês.
  const startDate = overlapStart < currentMonthStart ? overlapStart : currentMonthStart;
  const boundedStartDate = startDate < addDays(endDate, -89) ? addDays(endDate, -89) : startDate;

  const [entries, candidateLoad, aliases, existingLedgerLoad, expectedDebitLoad] = await Promise.all([
    listEntries(boundedStartDate, endDate),
    loadPendingExpenseMatches(),
    loadAliases(),
    loadExistingInterLedgerCandidates(),
    loadExpectedBankDebits(),
  ]);
  const candidates = candidateLoad.candidates;
  const existingLedgerCandidates = existingLedgerLoad.candidates;
  const claimed = new Set<string>();
  const claimedLedgerTransactions = new Set<string>();
  const claimedExpectedDebits = new Set<string>();
  const preliminaryGroupedExpectedDebits = expectedDebitLoad.complete
    ? findExpectedBankDebitGroupMatches(entries, expectedDebitLoad.candidates, claimedExpectedDebits)
    : new Map<string, ExpectedBankDebitCandidate>();
  const groupedTransactionSnapshots = preliminaryGroupedExpectedDebits.size
    ? await financialDbAdmin.getAll(...[...preliminaryGroupedExpectedDebits.keys()].map((externalId) =>
      financialDbAdmin.collection("transactions").doc(interStatementTransactionDocumentId(accountId, externalId))))
    : [];
  const eligibleGroupedEntryIds = new Set(groupedTransactionSnapshots.flatMap((document) => {
    if (!document.exists) return [document.id];
    const unresolved = String(document.get("auditStatus") || "pending") === "pending"
      && !document.get("linkedExpenseId")
      && !document.get("expenseId")
      && !document.get("paymentRequestId");
    return unresolved ? [document.id] : [];
  }));
  const groupedExpectedDebits = groupedTransactionSnapshots.length
    ? findExpectedBankDebitGroupMatches(
      entries.filter((entry) => {
        if (!preliminaryGroupedExpectedDebits.has(entry.externalId)) return true;
        return eligibleGroupedEntryIds.has(interStatementTransactionDocumentId(accountId, entry.externalId));
      }),
      expectedDebitLoad.candidates,
      claimedExpectedDebits,
    )
    : preliminaryGroupedExpectedDebits;
  const reservedGroupedExpectedDebits = new Set([...groupedExpectedDebits.values()].map((candidate) => candidate.id));
  const sessionItems = new Map<string, Record<string, unknown>[]>();
  let inserted = 0;
  let duplicates = 0;
  let reconciledExisting = 0;
  let autoMatched = 0;
  let pendingAudit = 0;

  for (const entry of entries) {
    const groupedExpectedDebit = groupedExpectedDebits.get(entry.externalId);
    const unavailableExpectedDebits = new Set([...claimedExpectedDebits, ...reservedGroupedExpectedDebits]);
    if (groupedExpectedDebit) unavailableExpectedDebits.delete(groupedExpectedDebit.id);
    let expectedDebit = groupedExpectedDebit && !claimedExpectedDebits.has(groupedExpectedDebit.id)
      ? groupedExpectedDebit
      : findExpectedBankDebitMatch(entry, expectedDebitLoad.candidates, unavailableExpectedDebits);
    const existingLedger = expectedDebit ? null : findExistingLedgerMatch(entry, existingLedgerCandidates, claimedLedgerTransactions);
    const suggestion = expectedDebit || existingLedger || !canAutoMatchExpense(entry)
      ? null
      : findExpenseMatchSuggestion({
          date: entry.date,
          amount: entry.amount,
          description: entry.description,
          beneficiaryIdentifiers: extractBankBeneficiaryIdentifiers(entry.raw),
        }, candidates, claimed);
    const alias = aliases.find((candidate) => aliasMatches(entry.description, candidate));
    const result = await registerEntry({ entry, accountId, accountName, alias, existingLedger, paymentMethods: accountPaymentMethods });
    if ("skipped" in result && result.skipped) continue;
    // A movimentação já tem ledger resolvido. Um débito esperado escolhido por
    // valor/data pode pertencer a outra obrigação e jamais deve criar nova baixa.
    if (result.appliedLedger) expectedDebit = null;
    if (expectedDebit) {
      const expectedDebitCandidate = expectedDebit;
      try {
        const reconciliation = await reconcileExpectedBankDebit({
          expected: expectedDebitCandidate,
          entry,
          transactionId: result.transactionId,
          groupMatched: groupedExpectedDebit?.id === expectedDebitCandidate.id,
        });
        if (reconciliation.skipped) {
          expectedDebit = null;
        } else {
          claimedExpectedDebits.add(expectedDebitCandidate.id);
          autoMatched += 1;
        }
      } catch (error) {
        await recordExpectedBankDebitDiagnostic({
          transactionId: result.transactionId,
          accountId,
          externalTransactionId: entry.externalId,
          requiresReview: error instanceof ExpectedBankDebitReviewError,
        }).catch(() => undefined);
        expectedDebit = null;
      }
    }
    if (!result.inserted) {
      duplicates += 1;
      const month = entry.date.slice(0, 7);
      const items = sessionItems.get(month) || [];
      items.push(buildSessionItem({
        entry,
        transactionId: result.transactionId,
        accountId,
        accountName,
        alias,
        match: null,
        suggestion,
        existingLedger: result.appliedLedger || (expectedDebit ? {
          transactionId: result.transactionId,
          direction: "out",
          amount: expectedDebit.amount,
          date: expectedDebit.expectedDate,
          description: entry.description,
          expenseId: expectedDebit.expenseId,
          references: expectedDebit.references,
        } : null),
        paymentMethod: inferStatementPaymentMethodFromText<StatementPaymentMethod>(
          `${entry.description} ${entry.operationType} ${entry.transactionType} ${JSON.stringify(entry.raw)}`,
          accountPaymentMethods,
        ),
      }));
      sessionItems.set(month, items);
      continue;
    }

    inserted += 1;
    if (result.reconciledExisting && existingLedger) {
      reconciledExisting += 1;
      claimedLedgerTransactions.add(existingLedger.transactionId);
    }
    if (suggestion?.confidence === "high") {
      claimed.add(
        suggestion.candidateKey ||
        `${suggestion.expenseId}:${suggestion.installmentNumber ?? 0}`,
      );
    }
    if (!result.reconciledExisting && !expectedDebit && entry.amount < 0) {
      pendingAudit += 1;
    }

    const month = entry.date.slice(0, 7);
    const items = sessionItems.get(month) || [];
    items.push(buildSessionItem({
      entry,
      transactionId: result.transactionId,
      accountId,
      accountName,
      alias,
      match: null,
      suggestion,
      existingLedger: expectedDebit ? {
        transactionId: result.transactionId,
        direction: "out",
        amount: expectedDebit.amount,
        date: expectedDebit.expectedDate,
        description: entry.description,
        expenseId: expectedDebit.expenseId,
        references: expectedDebit.references,
      } : result.reconciledExisting ? existingLedger : null,
      paymentMethod: inferStatementPaymentMethodFromText<StatementPaymentMethod>(
        `${entry.description} ${entry.operationType} ${entry.transactionType} ${JSON.stringify(entry.raw)}`,
        accountPaymentMethods,
      ),
    }));
    sessionItems.set(month, items);
  }

  for (const [month, items] of sessionItems) {
    await updateMonthlySession({ month, accountId, accountName, items });
  }

  await stateRef.set({
    provider: "inter",
    accountId,
    accountName,
    lastAttemptAt: Timestamp.now(),
    lastSuccessfulSyncAt: Timestamp.now(),
    lastRangeStart: boundedStartDate,
    lastRangeEnd: endDate,
    lastReceived: entries.length,
    lastInserted: inserted,
    lastDuplicates: duplicates,
    lastReconciledExisting: reconciledExisting,
    lastAutoMatched: autoMatched,
    lastPendingAudit: pendingAudit,
    matchingCoverage: {
      expenseCandidatesComplete: candidateLoad.complete,
      existingLedgerComplete: existingLedgerLoad.complete,
      candidateDocumentsRead: candidateLoad.documentsRead,
      ledgerDocumentsRead: existingLedgerLoad.documentsRead,
      expectedDebitDocumentsRead: expectedDebitLoad.documentsRead,
      groupTransactionDocumentsRead: groupedTransactionSnapshots.length,
    },
    updatedBy: SYSTEM_ACTOR,
  }, { merge: true });

  return {
    startDate: boundedStartDate,
    endDate,
    received: entries.length,
    inserted,
    duplicates,
    reconciledExisting,
    autoMatched,
    pendingAudit,
    sessionsUpdated: sessionItems.size,
    matchingCoverage: {
      expenseCandidatesComplete: candidateLoad.complete,
      existingLedgerComplete: existingLedgerLoad.complete,
      candidateDocumentsRead: candidateLoad.documentsRead,
      ledgerDocumentsRead: existingLedgerLoad.documentsRead,
      expectedDebitDocumentsRead: expectedDebitLoad.documentsRead,
      groupTransactionDocumentsRead: groupedTransactionSnapshots.length,
    },
  };
}

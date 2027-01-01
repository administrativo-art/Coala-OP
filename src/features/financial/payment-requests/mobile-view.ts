import { paymentRequestDisplayStatus, stageGroup } from "./presentation";
import type { BankPaymentRequest, BankPaymentRequestStatus } from "./types";
import { financialDateKey, isValidFinancialDateIso } from "../lib/financial-dates";
import { expenseValueForResultCenter } from "../lib/expense-rateio";

/** Statuses that still wait for the person; the home reads only these, however old they are. */
export const MOBILE_SEND_STATUSES: BankPaymentRequestStatus[] = ["draft", "awaiting_financial_authorization", "ready_to_submit"];
/** Read apart from what is to send, so old failures never push a ready payment out of the limit. */
export const MOBILE_FAILED_STATUSES: BankPaymentRequestStatus[] = ["failed", "rejected", "approval_expired"];

/** Same words as the web list (payment-requests-page.tsx). */
const STATUS_LABEL: Record<BankPaymentRequestStatus, string> = {
  draft: "Rascunho", awaiting_financial_authorization: "Aguardando autorização", ready_to_submit: "Pronto para enviar",
  submitting: "Enviando ao banco", awaiting_bank_approval: "Aprovação no Inter", scheduled: "Agendado no Inter",
  processing: "Processando", awaiting_statement: "Aguardando extrato", paid: "Pago", rejected: "Rejeitado",
  approval_expired: "Aprovação expirada", failed: "Falha / revisão", cancelled: "Cancelado",
};

/** A CPF never reaches the phone in full; a CNPJ is public and only formatted. */
export function mobileDocument(value: string | null | undefined) {
  // Pix beneficiaries are stored already masked: pass those two exact shapes through, nothing else.
  if (/^(\*{3}\.\*{3}\.\*{3}-\d{2}|\*{2}\.\*{3}\.\*{3}\/\*{4}-\d{2})$/.test(value ?? "")) return value!;
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  if (digits.length === 14) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  return null;
}

/** Same stages as the web list; a cancelled or replaced request is closed, the other risks need attention. */
export function mobileGroup(request: BankPaymentRequest) {
  if (request.status === "cancelled" || request.supersededByPaymentRequestId) return "closed";
  return ({ you: "send", risk: "attention", bank: "bank", done: "paid" } as const)[stageGroup(request)];
}

/** What the expense adds about a payment: what it is for, where and when it belongs. */
export type MobileExpenseContext = {
  units: string[]; category: string | null; competence: string | null; supplier: string | null; supplierCnpj?: string;
};

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const cnpj = (value: unknown) => {
  const digits = text(value)?.replace(/[^\d]/g, "");
  return digits?.length === 14 ? digits : undefined;
};

/** Person allocations give only their result centers: no employee name leaves the server. */
export function mobileExpenseContext(expense: Record<string, unknown>): MobileExpenseContext {
  const centers = (rows: unknown): string[] => [...new Set((Array.isArray(rows) ? rows as Record<string, unknown>[] : [])
    .map((row) => text(row?.resultCenter) ?? text(row?.resultCenterName)).filter((name): name is string => Boolean(name)))];
  const split = expense.isApportioned ? centers(expense.apportionments) : [];
  const people = split.length ? [] : centers(expense.personAllocations);
  const single = text(expense.resultCenterName) ?? text(expense.resultCenter);
  const billingIdentity = expense.billingIdentity as { supplierTaxId?: unknown } | undefined;
  const supplierCnpj = cnpj(billingIdentity?.supplierTaxId);
  return {
    units: split.length ? split : people.length ? people : single ? [single] : [],
    category: text(expense.accountPlanName),
    competence: text(expense.competenceMonth) ?? text(expense.provisionCompetence),
    supplier: text(expense.supplier),
    ...(supplierCnpj ? { supplierCnpj } : {}),
  };
}

export function mobileAsoRequestedOn(request: Pick<BankPaymentRequest, "sourceType" | "createdAt">) {
  if (request.sourceType !== "aso") return null;
  return isValidFinancialDateIso(request.createdAt) ? request.createdAt : financialDateKey(request.createdAt);
}

export function mobileLinkedExpense(
  expenseId: string,
  expense: Record<string, unknown>,
  unitName: string | null,
  installmentNumber: number | null | undefined,
) {
  const rows = (input: unknown): Record<string, unknown>[] => Array.isArray(input)
    ? input.filter((row) => row !== null && typeof row === "object") : [];
  const totalValue = typeof expense.totalValue === "number" && Number.isFinite(expense.totalValue)
    ? expense.totalValue : null;
  const installments = rows(expense.installments);
  const installment = installmentNumber && installments.length > 1
    && installments.some((row) => row.number === installmentNumber)
    ? { number: installmentNumber, count: installments.length } : null;
  const allocations = rows(expense.apportionments).flatMap((row) => {
    const resultCenter = text(row.resultCenter) ?? text(row.resultCenterName);
    const percentage = row.percentage;
    return resultCenter && typeof percentage === "number" && Number.isFinite(percentage) && percentage >= 0
      ? [{ resultCenter, percentage }] : [];
  });
  const accountAllocations = rows(expense.accountAllocations).flatMap((row) => {
    const accountPlanId = text(row.accountPlanId);
    return accountPlanId && typeof row.amount === "number" ? [{ accountPlanId, amount: row.amount }] : [];
  });
  const splitByCenter = new Map<string, number>();
  for (const row of allocations) {
    splitByCenter.set(row.resultCenter, (splitByCenter.get(row.resultCenter) ?? 0) + row.percentage);
  }
  return {
    reference: expenseId,
    category: text(expense.accountPlanName),
    unitName,
    referenceCenter: text(expense.referenceResultCenterName) ?? text(expense.resultCenterName) ?? text(expense.resultCenter),
    totalValue,
    installment,
    allocations: expense.isApportioned === true && expense.hasPersonAllocations !== true
      ? [...splitByCenter].map(([name, percentage]) => ({
        name, percentage,
        amount: totalValue === null ? null : expenseValueForResultCenter({
          totalValue, isApportioned: true, apportionments: allocations, accountAllocations,
        }, name),
      })) : [],
  };
}

const ORIGIN: Record<string, string> = {
  financial_inbox: "Caixa de cobranças", expense_boleto: "Despesa", expense_pix: "Despesa", expense_supplier_pix: "Despesa",
  termination: "Rescisão", aso: "ASO", document_receipt: "Recibo de documento", generated_receipt: "Recibo", vacation: "Férias",
  purchase_order: "Pedido de compra", salary: "Salário", expense_complement: "Complemento de despesa", consultancy_provision: "Consultoria",
};

/** Why a payment is in "Atenção", in the words the person can act on. */
function attentionReason(request: BankPaymentRequest) {
  if (mobileGroup(request) !== "attention") return null;
  const fallback = request.status === "rejected" ? "O Inter recusou a ordem."
    : request.status === "approval_expired" ? "A aprovação no Inter expirou."
    : request.status === "failed" ? "O envio falhou. Revise no Coala One."
    : "Pago, mas o favorecido precisa de revisão no Coala One.";
  return request.lastError?.safeMessage ?? request.beneficiaryVerificationWarning ?? fallback;
}

/**
 * What the Coala Go app may show about a payment. An explicit allowlist: no barcode line, Pix payload,
 * proof path, bank identifiers or actor e-mails leave the server.
 */
export function toMobilePayment(request: BankPaymentRequest, context?: MobileExpenseContext, registryName?: string | null) {
  const beneficiary = request.beneficiarySnapshot;
  const barcode = request.barcodeSnapshot;
  const pix = request.pixCopyPasteSnapshot;
  const payeeName = text(beneficiary?.name) ?? text(pix?.merchantName);
  const boletoCnpj = cnpj(barcode?.beneficiaryDocument);
  const asoIssueMonth = mobileAsoRequestedOn(request)?.slice(0, 7) ?? null;
  return {
    id: request.id,
    group: mobileGroup(request),
    statusLabel: paymentRequestDisplayStatus(request) ?? STATUS_LABEL[request.status],
    rail: request.paymentRail ?? "pix",
    amount: request.amount,
    description: request.description,
    dueDate: barcode?.dueDate ?? pix?.dueDate ?? null,
    scheduledFor: request.scheduledFor ?? barcode?.scheduledFor ?? pix?.scheduledFor ?? null,
    payeeName,
    registeredPayeeName: barcode && !payeeName ? registryName ?? null : null,
    payeeDocument: mobileDocument(barcode?.beneficiaryDocument ?? beneficiary?.document),
    payerName: request.legalEntitySnapshot?.legalName ?? null,
    payerDocument: mobileDocument(request.legalEntitySnapshot?.cnpj),
    createdAt: request.createdAt,
    paidAt: request.paidAt ?? null,
    errorMessage: request.lastError?.safeMessage ?? null,
    status: request.status,
    // "Pago e conciliado" only when the debit was found in the statement.
    statementMatched: request.statementReconciliationStatus === "matched",
    origin: request.bankInstructionOrigin === "inter_dda" ? "DDA do Inter" : ORIGIN[request.sourceType] ?? null,
    attentionReason: attentionReason(request),
    payeeNote: beneficiary?.identityKind === "operator_declared_person"
      ? "CPF não informado. O banco não verificou a titularidade." : null,
    units: context?.units ?? [],
    category: context?.category ?? null,
    competence: context?.competence ?? asoIssueMonth,
    // Only a boleto needs it to be recognised; other payments may name a person here.
    supplier: request.paymentRail === "barcode" ? context?.supplier ?? null : null,
    supplierCnpjMismatch: Boolean(boletoCnpj && context?.supplierCnpj && boletoCnpj !== context.supplierCnpj),
  };
}

/** Same rule as the web actions: a request without workspace belongs to the default one. */
export function mobileRequestsFor(requests: BankPaymentRequest[], workspaceId: string, defaultWorkspaceId: string) {
  const unique = new Map(requests.map((request) => [request.id, request]));
  return [...unique.values()].filter((request) => (request.workspaceId ?? defaultWorkspaceId) === workspaceId);
}

export function mobilePaymentsFor(requests: BankPaymentRequest[], workspaceId: string, defaultWorkspaceId: string,
  contexts: ReadonlyMap<string, MobileExpenseContext> = new Map(), names: ReadonlyMap<string, string> = new Map()) {
  return mobileRequestsFor(requests, workspaceId, defaultWorkspaceId)
    .map((request) => toMobilePayment(request, contexts.get(request.expenseId ?? ""), names.get(mobileBoletoCnpj(request) ?? "")));
}

/** A boleto carries only the beneficiary's tax id; a CNPJ (never a CPF) may be named from the company registry. */
export function mobileBoletoCnpj(request: BankPaymentRequest) {
  const digits = (request.barcodeSnapshot?.beneficiaryDocument ?? "").replace(/\D/g, "");
  return digits.length === 14 ? digits : null;
}

/** One name per CNPJ: when the registry disagrees with itself, none is shown. */
export function mobileRegistryNames(rows: Record<string, unknown>[], wanted: ReadonlySet<string>, workspaceId: string, defaultWorkspaceId: string) {
  const found = new Map<string, Set<string>>();
  for (const row of rows) {
    const cnpj = (text(row.document) ?? text(row.cnpj) ?? "").replace(/\D/g, "");
    const name = text(row.name) ?? text(row.razao_social) ?? text(row.fantasyName);
    if (!name || !wanted.has(cnpj) || (row.workspaceId ?? defaultWorkspaceId) !== workspaceId) continue;
    found.set(cnpj, (found.get(cnpj) ?? new Set()).add(name));
  }
  return new Map([...found].filter(([, names]) => names.size === 1).map(([cnpj, names]) => [cnpj, [...names][0]]));
}

export function canViewMobilePayments(actor: { isDefaultAdmin?: boolean; permissions: { financial?: { view?: boolean; paymentRequests?: { view?: boolean } } } }) {
  return actor.isDefaultAdmin === true || (actor.permissions.financial?.view === true && actor.permissions.financial?.paymentRequests?.view === true);
}

/** What the expense says (category, unit, competence, supplier) is shown only to who may see expenses. */
export function canViewMobileExpense(actor: { isDefaultAdmin?: boolean; permissions: { financial?: { view?: boolean; expenses?: { view?: boolean } } } }) {
  return actor.isDefaultAdmin === true || (actor.permissions.financial?.view === true && actor.permissions.financial?.expenses?.view === true);
}

/** "authorize_and_submit" is one server step: authorizing a termination or ASO payment already sends it. */
export type MobilePaymentAction = "authorize" | "authorize_and_submit" | "submit";

type MobileActor = { isDefaultAdmin?: boolean; permissions: { financial?: { view?: boolean;
  paymentRequests?: { view?: boolean; authorize?: boolean; submit?: boolean } } } };

/**
 * What the phone may offer for one request. The server computes it and checks it again on the POST.
 * Resending a rejected order, revising an overdue boleto and Pix for document receipts stay on the web.
 */
export function mobilePaymentActions(request: BankPaymentRequest, actor: MobileActor, context: { interConfigured: boolean; today: string }): MobilePaymentAction[] {
  if (!canViewMobilePayments(actor)) return [];
  if (request.supersededByPaymentRequestId || request.sourceType === "document_receipt" || request.bankInstructionOrigin === "inter_dda") return [];
  const dueDate = request.barcodeSnapshot?.dueDate ?? request.pixCopyPasteSnapshot?.dueDate;
  if (dueDate && dueDate.slice(0, 10) < context.today) return [];
  const may = (action: "authorize" | "submit") => actor.isDefaultAdmin === true || actor.permissions.financial?.paymentRequests?.[action] === true;
  const canSend = context.interConfigured && may("submit");
  if (request.status === "awaiting_financial_authorization" && may("authorize")) {
    if (request.sourceType === "termination" || request.sourceType === "aso") return canSend ? ["authorize_and_submit"] : [];
    return ["authorize"];
  }
  return request.status === "ready_to_submit" && canSend ? ["submit"] : [];
}


export function canAuthorizeAndSubmitMobileBoleto(request: BankPaymentRequest, actor: MobileActor, context: {
  interConfigured: boolean; today: string;
}) {
  return request.paymentRail === "barcode" && mobilePaymentActions(request, actor, context).includes("authorize")
    && mobilePaymentActions({ ...request, status: "ready_to_submit" }, actor, context).includes("submit");
}

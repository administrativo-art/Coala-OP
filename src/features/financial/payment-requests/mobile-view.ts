import { paymentRequestDisplayStatus, stageGroup } from "./presentation";
import type { BankPaymentRequest, BankPaymentRequestStatus } from "./types";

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

/**
 * What the Coala Go app may show about a payment. An explicit allowlist: no barcode line, Pix payload,
 * proof path, bank identifiers or actor e-mails leave the server.
 */
export function toMobilePayment(request: BankPaymentRequest) {
  const beneficiary = request.beneficiarySnapshot;
  const barcode = request.barcodeSnapshot;
  const pix = request.pixCopyPasteSnapshot;
  return {
    id: request.id,
    group: mobileGroup(request),
    statusLabel: paymentRequestDisplayStatus(request) ?? STATUS_LABEL[request.status],
    rail: request.paymentRail ?? "pix",
    amount: request.amount,
    description: request.description,
    dueDate: barcode?.dueDate ?? pix?.dueDate ?? null,
    scheduledFor: request.scheduledFor ?? barcode?.scheduledFor ?? pix?.scheduledFor ?? null,
    payeeName: beneficiary?.name ?? pix?.merchantName ?? null,
    payeeDocument: mobileDocument(beneficiary?.document ?? barcode?.beneficiaryDocument),
    payerName: request.legalEntitySnapshot?.legalName ?? null,
    payerDocument: mobileDocument(request.legalEntitySnapshot?.cnpj),
    createdAt: request.createdAt,
    paidAt: request.paidAt ?? null,
    errorMessage: request.lastError?.safeMessage ?? null,
  };
}

/** Same rule as the web actions: a request without workspace belongs to the default one. */
export function mobilePaymentsFor(requests: BankPaymentRequest[], workspaceId: string, defaultWorkspaceId: string) {
  const unique = new Map(requests.map((request) => [request.id, request]));
  return [...unique.values()].filter((request) => (request.workspaceId ?? defaultWorkspaceId) === workspaceId).map(toMobilePayment);
}

export function canViewMobilePayments(actor: { isDefaultAdmin?: boolean; permissions: { financial?: { view?: boolean; paymentRequests?: { view?: boolean } } } }) {
  return actor.isDefaultAdmin === true || (actor.permissions.financial?.view === true && actor.permissions.financial?.paymentRequests?.view === true);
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

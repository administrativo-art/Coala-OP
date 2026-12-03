import { z } from "zod";
import { financialExpenseCompetenceMonth } from "../lib/expense-accounting-contract";
import { expenseBoletoSchema, validateExpenseBoleto, type ExpenseBoletoInput } from "../payment-requests/expense-boleto";
import type { BarcodeBankPaymentRequest } from "../payment-requests/types";
import { supplierNamesAreCompatible } from "./confirmed-document";
import { paymentBarcodeHash } from "./document-identity";
import { isPdfDocument } from "./document-text";
import { normalizedBankSlipLine } from "./parser";
import type { FinancialInboxClassification, FinancialInboxMessage } from "./types";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const documentId = z.string().regex(/^[a-zA-Z0-9_-]{1,180}$/);
export const existingExpenseBoletoConfirmationSchema = z.object({
  expenseId: documentId,
  paymentRequestId: documentId,
  installmentNumber: z.number().int().positive().max(1000).nullable().default(null),
  sha256: sha256Schema,
  dryRun: z.boolean(),
}).strict();
export type ExistingExpenseBoletoConfirmation = z.infer<typeof existingExpenseBoletoConfirmationSchema>;

export const EXISTING_EXPENSE_BOLETO_DEFAULT_STATUS = ["pending_review", "document_pending", "suggestion_available"];
type DocumentRecord = Record<string, unknown>;

export function storedInboxBoletoPdfs(message: FinancialInboxMessage) {
  return message.attachments.filter((attachment) => attachment.archiveStatus === "stored"
    && Boolean(attachment.storagePath)
    && !attachment.destination
    && isPdfDocument(attachment.contentType, attachment.filename));
}

export function storedInboxPdfHashes(message: FinancialInboxMessage) {
  return [...new Set(storedInboxBoletoPdfs(message)
    .map((attachment) => sha256Schema.safeParse(attachment.sha256).success ? attachment.sha256 : null))];
}

export function readCanonicalExpenseBoleto(data: DocumentRecord | undefined) {
  if (!data || typeof data.workspaceId !== "string" || !data.workspaceId
    || !documentId.safeParse(data.expenseId).success || !sha256Schema.safeParse(data.sha256).success) return null;
  const parsed = expenseBoletoSchema.safeParse(Object.fromEntries(
    Object.keys(expenseBoletoSchema.shape).map((key) => [key, data[key]]),
  ));
  if (!parsed.success) return null;
  const attachment = {
    ...parsed.data,
    workspaceId: data.workspaceId,
    expenseId: data.expenseId as string,
    sha256: data.sha256 as string,
  };
  const path = `financial/expense-boletos/${attachment.workspaceId}/${attachment.expenseId}/${attachment.installmentNumber ?? "single"}/${attachment.sha256}.pdf`;
  if (data.storagePath !== path) return null;
  try {
    validateExpenseBoleto(attachment);
  } catch {
    return null;
  }
  return attachment;
}

export type CanonicalExpenseBoleto = NonNullable<ReturnType<typeof readCanonicalExpenseBoleto>>;

type ExpenseBoletoTarget = DocumentRecord & {
  paymentRequestId: string;
  boletoAttachment?: { sha256?: string; barcode?: string };
  documentIdentity?: { barcode?: string; conflictFields?: string[] };
};

export function currentExpenseBoletoTarget(expense: DocumentRecord, installmentNumber: number | null) {
  const installments = Array.isArray(expense.installments) ? expense.installments as DocumentRecord[] : [];
  const multiple = expense.paymentMethod === "installments" && installments.length > 1;
  if (multiple !== (installmentNumber !== null)) return null;
  if (!multiple && (expense.paymentMethod !== "single" || installments.length > 1)) return null;
  const candidates = multiple
    ? installments.filter((item, index) => Number(item.number ?? index + 1) === installmentNumber)
    : [expense];
  if (candidates.length !== 1) return null;
  const target = candidates[0] as ExpenseBoletoTarget;
  return documentId.safeParse(target.paymentRequestId).success ? target : null;
}

function dueDateKey(value: unknown) {
  if (typeof value === "string") return /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) ? value.slice(0, 10) : null;
  const candidate = value as { toDate?: () => Date } | null;
  const date = candidate?.toDate?.() ?? (value instanceof Date ? value : null);
  return date && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function expenseBoletoStillMatches(params: {
  attachment: CanonicalExpenseBoleto;
  expense: DocumentRecord;
  target: ExpenseBoletoTarget;
  request: BarcodeBankPaymentRequest;
}) {
  const { expense, target, request, attachment } = params;
  const identity = target.documentIdentity;
  const supplierTaxId = (expense.billingIdentity as { supplierTaxId?: string } | null)?.supplierTaxId;
  const amount = attachment.installmentNumber == null ? expense.totalValue : target.value;
  return expense.workspaceId === attachment.workspaceId
    && request.workspaceId === attachment.workspaceId
    && request.sourceType === "expense_boleto"
    && request.sourceId === attachment.expenseId && request.expenseId === attachment.expenseId
    && request.paymentRail === "barcode" && request.barcodeSnapshot?.type === "barcode"
    && target.paymentRequestId === request.id
    && request.installmentNumber === (attachment.installmentNumber ?? 1)
    && request.barcodeSnapshot.code === attachment.barcode
    && (!request.barcodeSnapshot.codeHash || request.barcodeSnapshot.codeHash === paymentBarcodeHash(attachment.barcode))
    && request.barcodeSnapshot.beneficiaryDocument === attachment.beneficiaryDocument
    && request.barcodeSnapshot.dueDate === attachment.dueDate
    && Math.round(request.amount * 100) === attachment.amountCents
    && Math.round(Number(amount) * 100) === attachment.amountCents
    && dueDateKey(target.dueDate) === attachment.dueDate
    && financialExpenseCompetenceMonth(expense) === attachment.competenceMonth
    && !expense.financialInboxMessageId && !target.financialInboxMessageId
    && !expense.supplierPixInstallmentLock && !target.supplierPixInstallmentLock
    && !identity?.conflictFields?.includes("barcode")
    && (!identity?.barcode || identity.barcode === attachment.barcode)
    && (!target.boletoAttachment || (target.boletoAttachment.sha256 === attachment.sha256
      && target.boletoAttachment.barcode === attachment.barcode))
    && (!supplierTaxId || supplierTaxId.replace(/\D/g, "") === attachment.beneficiaryDocument);
}

export function inboxBoletoEvidenceAgrees(
  classification: FinancialInboxClassification,
  attachment: ExpenseBoletoInput,
  expenseSupplier: unknown,
) {
  const supplierTaxId = classification.billingIdentity?.supplierTaxId;
  return (!classification.barcode || normalizedBankSlipLine(classification.barcode) === attachment.barcode)
    && (classification.amountCents == null || classification.amountCents === attachment.amountCents)
    && (!classification.dueDate || classification.dueDate === attachment.dueDate)
    && (!classification.competence || classification.competence === attachment.competenceMonth)
    && (classification.installmentNumber == null || classification.installmentNumber === (attachment.installmentNumber ?? 1))
    && (!supplierTaxId || supplierTaxId.replace(/\D/g, "") === attachment.beneficiaryDocument)
    && (!classification.supplierName || !expenseSupplier
      || supplierNamesAreCompatible(classification.supplierName, expenseSupplier));
}

export function inboxBoletoResolutionConflicts(
  message: FinancialInboxMessage, expenseId: string, installmentNumber: number | null, requestId: string,
) {
  const resolution = message.resolution;
  return Boolean(message.linkedProvisionId
    || (message.linkedExpenseId && message.linkedExpenseId !== expenseId)
    || (message.linkedExpenseInstallmentNumber != null && message.linkedExpenseInstallmentNumber !== installmentNumber)
    || (message.paymentRequestId && message.paymentRequestId !== requestId)
    || (message.thread?.primaryMessageId && message.thread.primaryMessageId !== message.id)
    || (resolution?.targetId && (resolution.targetType !== "expense" || resolution.targetId !== expenseId
      || resolution.installmentNumber !== installmentNumber))
    || (resolution?.kind && !["reminder", "duplicate"].includes(resolution.kind)));
}

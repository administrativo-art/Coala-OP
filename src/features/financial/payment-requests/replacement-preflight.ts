import { z } from "zod";
import { normalizedBankSlipLine } from "../inbox/parser";

const monetaryType = z.enum(["undefined", "null", "number", "string", "boolean", "object", "array"]);
const moneySchema = z.object({ present: z.boolean(), type: monetaryType, amountCents: z.number().int().nullable() }).strict();
const bankStatuses = ["CANCELADO", "AGENDADO", "REALIZADO", "REJEITADO", "RECUSADO", "PAGO", "EFETIVADO", "LIQUIDADO", "PROCESSADO", "CONCLUIDO", "AGUARDANDO_APROVACAO", "EM_APROVACAO", "UNKNOWN"] as const;
const blockReasonSchema = z.enum(["BANK_LOOKUP_UNAVAILABLE", "BANK_PAYMENT_NOT_FOUND", "BANK_STATUS_NOT_CANCELLED",
  "BANK_TRANSACTION_MISMATCH", "BANK_BARCODE_MISMATCH", "BANK_NOMINAL_AMOUNT_INVALID", "BANK_NOMINAL_AMOUNT_MISMATCH",
  "BANK_PAID_AMOUNT_NOT_ZERO", "BANK_BENEFICIARY_MISMATCH", "BANK_DUE_DATE_MISMATCH"]);
const fieldSchema = z.enum(["bankPayment", "statusPagamento", "codigoTransacao", "codigoBarra", "valorNominal", "cpfCnpjBeneficiario", "dataVencimentoTitulo", "dataVencimentoDigitada"]);
export const replacementPreflightDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
});
export const replacementPreflightSchema = z.object({
  version: z.literal(1), requestId: z.string().regex(/^[A-Za-z0-9_-]{1,250}$/),
  scheduledFor: replacementPreflightDateSchema, observedAt: z.string().datetime(), eligible: z.boolean(),
  observationState: z.enum(["observed", "not_found", "unavailable"]), bankStatus: z.enum(bankStatuses),
  expectedAmountCents: z.number().int().nullable(), nominalAmount: moneySchema, paidAmount: moneySchema,
  transactionMatches: z.boolean(), barcodeMatches: z.boolean(), beneficiaryMatches: z.boolean(), dueDateConsistent: z.boolean(),
  authenticationPresent: z.boolean(), nsuPresent: z.boolean(),
  approvalsRequired: z.number().int().nonnegative().nullable(), approvalsCompleted: z.number().int().nonnegative().nullable(),
  paymentDate: z.object({ present: z.boolean(), type: monetaryType, civilDate: replacementPreflightDateSchema.nullable() }).strict(),
  missingFields: z.array(fieldSchema), blockReasons: z.array(blockReasonSchema), requiresFreshValidationOnWrite: z.literal(true),
}).strict();
export type ReplacementPreflight = z.infer<typeof replacementPreflightSchema>;
export type ReplacementPreflightExpected = {
  requestId: string; interRequestId: string; amount: number; barcode: string;
  beneficiaryDocument: string | null | undefined; dueDate: string; scheduledFor: string;
};
export type ReplacementBankObservation = { state: "observed"; payment: unknown } | { state: "not_found" | "unavailable" };

function valueType(value: unknown): z.infer<typeof monetaryType> {
  return value === undefined ? "undefined" : value === null ? "null" : Array.isArray(value) ? "array"
    : ["number", "string", "boolean"].includes(typeof value) ? typeof value as "number" | "string" | "boolean" : "object";
}
function integerCents(value: unknown) {
  const numeric = typeof value === "number" ? value
    : typeof value === "string" && /^-?\d+(?:\.\d{1,2})?$/.test(value) ? Number(value) : NaN;
  const scaled = numeric * 100;
  const cents = Math.round(scaled);
  // Accept binary representation noise (e.g. 0.29 * 100), never round a third decimal.
  const tolerance = Math.min(1e-6, Number.EPSILON * Math.max(1, Math.abs(scaled)) * 4);
  return Number.isFinite(numeric) && Number.isSafeInteger(cents)
    && (cents !== 0 || numeric === 0) && Math.abs(scaled - cents) <= tolerance ? cents : null;
}
function money(payment: Record<string, unknown>, key: string) {
  return { present: Object.hasOwn(payment, key), type: valueType(payment[key]), amountCents: integerCents(payment[key]) };
}
function approvalCount(value: unknown) {
  const number = typeof value === "number" ? value
    : typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}
function dueDateConflicts(value: unknown, expected: string) {
  // Preserve the cancellation guard: missing/empty optional due dates do not conflict.
  return Boolean(value) && (typeof value !== "string" || value.slice(0, 10) !== expected);
}

/** Pure replacement proof. A CANCELADO instruction amount is not evidence of settlement. */
export function evaluateReplacementBankPreflight(
  expected: ReplacementPreflightExpected, observation: ReplacementBankObservation, observedAt: string,
): ReplacementPreflight {
  const raw = observation.state === "observed" ? observation.payment : null;
  const payment = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const found = raw != null && typeof raw === "object" && !Array.isArray(raw);
  const rawStatus = String(payment.statusPagamento ?? "").trim().toUpperCase();
  const bankStatus = bankStatuses.includes(rawStatus as typeof bankStatuses[number]) ? rawStatus as typeof bankStatuses[number] : "UNKNOWN";
  const expectedLine = normalizedBankSlipLine(expected.barcode);
  const observedLine = normalizedBankSlipLine(String(payment.codigoBarra ?? ""));
  const transactionMatches = payment.codigoTransacao === expected.interRequestId;
  const barcodeMatches = Boolean(expectedLine) && observedLine === expectedLine;
  const beneficiaryMatches = Boolean(expected.beneficiaryDocument)
    && String(payment.cpfCnpjBeneficiario ?? "").replace(/\D/g, "") === expected.beneficiaryDocument;
  const dueDateConsistent = !dueDateConflicts(payment.dataVencimentoTitulo, expected.dueDate)
    && !dueDateConflicts(payment.dataVencimentoDigitada, expected.dueDate);
  const expectedCents = integerCents(expected.amount);
  const nominalCents = integerCents(payment.valorNominal);
  const paidCents = integerCents(payment.valorPago);
  const nominalValid = typeof payment.valorNominal === "number" && payment.valorNominal >= 0 && nominalCents !== null;
  const nominalMatches = nominalValid && expected.amount > 0 && expectedCents !== null && nominalCents === expectedCents;
  const cancelledInstructionAmount = rawStatus === "CANCELADO" && transactionMatches && barcodeMatches && beneficiaryMatches
    && dueDateConsistent && nominalMatches && paidCents === nominalCents && paidCents === expectedCents;
  const paidValid = payment.valorPago == null || (typeof payment.valorPago === "number" && payment.valorPago >= 0
    && paidCents !== null && (payment.valorPago === 0 || cancelledInstructionAmount));
  const blockReasons: ReplacementPreflight["blockReasons"] = [];
  if (observation.state === "unavailable") blockReasons.push("BANK_LOOKUP_UNAVAILABLE");
  else if (!found) blockReasons.push("BANK_PAYMENT_NOT_FOUND");
  else {
    if (rawStatus !== "CANCELADO") blockReasons.push("BANK_STATUS_NOT_CANCELLED");
    if (!transactionMatches) blockReasons.push("BANK_TRANSACTION_MISMATCH");
    if (!barcodeMatches) blockReasons.push("BANK_BARCODE_MISMATCH");
    if (!nominalValid) blockReasons.push("BANK_NOMINAL_AMOUNT_INVALID");
    else if (!nominalMatches) blockReasons.push("BANK_NOMINAL_AMOUNT_MISMATCH");
    if (!paidValid) blockReasons.push("BANK_PAID_AMOUNT_NOT_ZERO");
    if (!beneficiaryMatches) blockReasons.push("BANK_BENEFICIARY_MISMATCH");
    if (!dueDateConsistent) blockReasons.push("BANK_DUE_DATE_MISMATCH");
  }
  const missingFields: ReplacementPreflight["missingFields"] = found
    ? (["statusPagamento", "codigoTransacao", "codigoBarra", "valorNominal", "cpfCnpjBeneficiario", "dataVencimentoTitulo", "dataVencimentoDigitada"] as const)
      .filter((key) => payment[key] == null || payment[key] === "")
    : ["bankPayment"];
  const paymentCivilDate = typeof payment.dataPagamento === "string" ? payment.dataPagamento.slice(0, 10) : null;
  return {
    version: 1, requestId: expected.requestId, scheduledFor: expected.scheduledFor, observedAt,
    observationState: observation.state === "observed" && !found ? "not_found" : observation.state,
    eligible: blockReasons.length === 0, bankStatus, expectedAmountCents: expectedCents,
    nominalAmount: money(payment, "valorNominal"), paidAmount: money(payment, "valorPago"),
    transactionMatches, barcodeMatches, beneficiaryMatches, dueDateConsistent,
    authenticationPresent: payment.autenticacao != null && String(payment.autenticacao).trim() !== "",
    nsuPresent: payment.nsu != null && String(payment.nsu).trim() !== "",
    approvalsRequired: approvalCount(payment.aprovacoesNecessarias), approvalsCompleted: approvalCount(payment.aprovacoesRealizadas),
    paymentDate: { present: Object.hasOwn(payment, "dataPagamento"), type: valueType(payment.dataPagamento),
      civilDate: replacementPreflightDateSchema.safeParse(paymentCivilDate).success ? paymentCivilDate : null },
    missingFields, blockReasons, requiresFreshValidationOnWrite: true,
  };
}

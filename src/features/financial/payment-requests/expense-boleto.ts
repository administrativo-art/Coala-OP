import { paymentRequestError } from "./business-error";
import { assertExpenseAllowsNewPayment } from "../lib/source-settlement";
import { z } from "zod";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { financialCompetenceMonthSchema, financialExpenseCompetenceMonth } from "../lib/expense-accounting-contract";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
export const expenseBoletoSchema = z.object({
  installmentNumber: z.coerce.number().int().positive().max(1000).optional(),
  barcode: z.string().transform(value => value.replace(/[.\s-]/g, "")).pipe(z.string().regex(/^\d{47}$/)),
  amountCents: z.coerce.number().int().positive().max(100_000_000),
  dueDate: isoDate,
  competenceMonth: financialCompetenceMonthSchema,
  beneficiaryDocument: z.string().transform(value => value.replace(/\D/g, "")).refine(value => CnpjValidator.validate(value).valid, "CNPJ do favorecido inválido."),
  documentReference: z.string().trim().min(1).max(100),
  confirmed: z.literal(true),
}).strict();
export const expenseBoletoPaymentSchema = z.object({ scheduledFor: isoDate, installmentNumber: z.number().int().positive().max(1000).optional(), confirmed: z.literal(true) }).strict();
export type ExpenseBoletoInput = z.infer<typeof expenseBoletoSchema>;

function mod10(value: string) {
  let sum = 0;
  for (let i = value.length - 1, weight = 2; i >= 0; i--, weight = weight === 2 ? 1 : 2) {
    const product = Number(value[i]) * weight;
    sum += Math.floor(product / 10) + product % 10;
  }
  return (10 - sum % 10) % 10;
}
export function validateExpenseBoleto(input: ExpenseBoletoInput) {
  const code = input.barcode;
  for (const [start, length] of [[0, 9], [10, 10], [21, 10]]) {
    if (mod10(code.slice(start, start + length)) !== Number(code[start + length])) throw paymentRequestError("Dígitos verificadores da linha digitável inválidos.");
  }
  const bars = code.slice(0, 4) + code[32] + code.slice(33) + code.slice(4, 9) + code.slice(10, 20) + code.slice(21, 31);
  let sum = 0, weight = 2;
  const withoutDigit = bars.slice(0, 4) + bars.slice(5);
  for (let i = withoutDigit.length - 1; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) sum += Number(withoutDigit[i]) * weight;
  const raw = 11 - sum % 11, digit = raw === 0 || raw === 10 || raw === 11 ? 1 : raw;
  if (digit !== Number(bars[4]) || code[3] !== "9") throw paymentRequestError("Código bancário inválido.");
  if (Number(code.slice(37)) !== input.amountCents) throw paymentRequestError("O valor não confere com a linha digitável.");
  const due = new Date(`${input.dueDate}T00:00:00Z`).getTime();
  const factor = Number(code.slice(33, 37));
  const expected = input.dueDate >= "2025-02-22"
    ? 1000 + (due - Date.UTC(2025, 1, 22)) / 86_400_000
    : (due - Date.UTC(1997, 9, 7)) / 86_400_000;
  if (factor !== expected) throw paymentRequestError("O vencimento não confere com a linha digitável.");
}
export function assertExpenseBoletoTarget(expense: Record<string, any>, input: ExpenseBoletoInput, workspaceId: string) {
  assertExpenseAllowsNewPayment(expense);
  if (expense.supplierPixInstallmentLock) throw paymentRequestError("Despesa reservada para Pix parcelado; boleto exige revisão manual.");
  if (expense.workspaceId !== workspaceId) throw paymentRequestError("Despesa fora do workspace.");
  if (!["pending", "provisioned"].includes(expense.status) || expense.paymentState === "paid" || expense.paidAt || expense.linkedBankTransactionId) throw paymentRequestError("A despesa não está disponível para pagamento.");
  if (expense.financialInboxMessageId) throw paymentRequestError("Use o fluxo original para cobrança recebida.");
  const installments = Array.isArray(expense.installments) ? expense.installments : [];
  const isInstallmentExpense = expense.paymentMethod === "installments" && installments.length > 1;
  if (!isInstallmentExpense && (expense.paymentMethod !== "single" || installments.length > 1 || input.installmentNumber != null)) {
    throw paymentRequestError("Use o fluxo original para cartão ou cobrança recebida.");
  }
  const target = isInstallmentExpense
    ? installments.find((item: any, index: number) => Number(item.number ?? index + 1) === input.installmentNumber)
    : null;
  if (isInstallmentExpense && !target) throw paymentRequestError("Parcela da despesa não encontrada.");
  if (target && (!["pending", "provisioned"].includes(String(target.status)) || target.paidAt || target.linkedBankTransactionId || target.financialInboxMessageId)) {
    throw paymentRequestError("A parcela não está disponível para pagamento.");
  }
  const targetValue = target ? target.value : expense.totalValue;
  if (Math.round(Number(targetValue) * 100) !== input.amountCents) throw paymentRequestError("O valor do boleto difere da despesa.");
  const targetDueDate = target ? target.dueDate : expense.dueDate;
  const due = targetDueDate?.toDate?.() ?? new Date(targetDueDate);
  if (Number.isNaN(due.getTime()) || due.toISOString().slice(0, 10) !== input.dueDate) throw paymentRequestError("O vencimento difere da despesa.");
  if (financialExpenseCompetenceMonth(expense) !== input.competenceMonth) throw paymentRequestError("A competência difere da despesa.");
  const current = (target?.documentIdentity ?? expense.documentIdentity)?.barcode;
  if (current && current !== input.barcode) throw paymentRequestError("A despesa possui outro boleto.");
  if (!target && installments.some((item: any) => item.status === "paid" || item.paidAt || item.financialInboxMessageId)) throw paymentRequestError("A parcela já possui pagamento ou cobrança vinculada.");
  validateExpenseBoleto(input);
}

export function expenseBoletoAttachmentId(expenseId: string, installmentNumber?: number) {
  return installmentNumber == null ? expenseId : `${expenseId}_installment_${installmentNumber}`;
}

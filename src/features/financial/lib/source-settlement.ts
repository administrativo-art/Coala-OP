import { AppError } from "@/lib/observability/app-error";
import { calculateFinancialObligationSummary } from "../obligations/calculations";

/** Server-owned retention/settlement evidence; an acquirer receivable may await settlement. */
export type SourceSettlement = {
  version: 1;
  kind: "cash_withdrawal" | "acquirer_fee";
  sourceId: string;
  fingerprint: string;
  amountCents: number;
  competenceMonth: string;
  settledOn: string | null;
  phase?: "receivable" | "partial" | "settled";
  expectedOn?: string;
  estimated?: boolean;
  sourceIncomplete?: boolean;
  workspaceId: string;
  unitId: string;
};

export function assertExpenseAllowsNewPayment(expense: Record<string, unknown>,
  context?: "supplier_installment_pix" | { requestId: string; reservationId?: string }) {
  // Even malformed evidence must not reopen a settled expense for payment.
  if (Object.prototype.hasOwnProperty.call(expense, "sourceSettlement")) {
    throw new AppError({ code: "EXPENSE_SETTLED_AT_SOURCE", kind: "CONFLICT",
      safeMessage: "Esta despesa está vinculada à retenção na origem/recebível. Confira a origem; não há um segundo pagamento bancário." });
  }
  if (Object.prototype.hasOwnProperty.call(expense, "supplierPixInstallmentLock") && context !== "supplier_installment_pix") {
    throw new AppError({ code: "EXPENSE_SUPPLIER_PIX_INSTALLMENT_LOCKED", kind: "CONFLICT",
      safeMessage: "Esta despesa está reservada para Pix por parcela. Confira o pedido Pix original." });
  }
  const dispatch = expense.salaryPixDispatch as { requestId?: string; reservationId?: string } | undefined;
  if (dispatch && (typeof context !== "object" || dispatch.requestId !== context.requestId
    || !context.reservationId || dispatch.reservationId !== context.reservationId)) {
    throw new AppError({ code: "EXPENSE_SALARY_PIX_IN_FLIGHT", kind: "CONFLICT",
      safeMessage: "A despesa possui um Pix salarial em acompanhamento. Confira a ordem bancária antes de registrar outro pagamento." });
  }
}

/** No MATCHED bank evidence and no payment/split/transaction is fabricated. */
export function sourceSettlementSummary(amountCents: number) {
  return calculateFinancialObligationSummary({ actualAmountCents: amountCents,
    paymentAllocations: [{ principalAmountCents: amountCents, cashAmountCents: amountCents, status: "REPORTED" }] });
}

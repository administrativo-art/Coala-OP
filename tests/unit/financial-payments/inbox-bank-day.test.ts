import assert from "node:assert/strict";
import test from "node:test";

import { inboxBarcodeDateAllowed } from "../../../src/features/financial/payment-requests/inbox-bank-day";
import { assertFinancialInboxPaymentTarget } from "../../../src/features/financial/payment-requests/overdue-settlement";
import type { BankPaymentRequest } from "../../../src/features/financial/payment-requests/types";

const vivo = "846800000008408900740015104618553796112602611256";
const boleto = "10491158171700010004400014406375415900000146798";
const darf = "858900000107499903852637230716263100518788193907";

function allowed(dueDate: string, scheduledFor: string, code = vivo, fiscalIdentity?: unknown, today = "2026-12-11") {
  return inboxBarcodeDateAllowed({ dueDate, scheduledFor, code, fiscalIdentity, today });
}

test("Natal: conta de telefonia e boleto passam apenas no primeiro dia útil", () => {
  for (const code of [vivo, boleto]) {
    assert.equal(allowed("2026-12-25", "2026-12-28", code), true);
    assert.equal(allowed("2026-12-25", "2026-12-29", code), false);
    assert.equal(allowed("2026-12-25", "2026-12-28", code, undefined, "2026-12-28"), true);
    assert.equal(allowed("2026-12-25", "2026-12-29", code, undefined, "2026-12-28"), true);
  }
  assert.equal(allowed("2026-12-24", "2026-12-28"), false);
  assert.equal(allowed("2026-12-24", "2026-12-24"), true);
});

test("fim de semana com feriado na segunda salta até terça", () => {
  assert.equal(allowed("2026-09-05", "2026-09-08", vivo, undefined, "2026-09-01"), true);
  assert.equal(allowed("2026-09-05", "2026-09-07", vivo, undefined, "2026-09-01"), false);
  assert.equal(allowed("2026-09-05", "2026-09-09", vivo, undefined, "2026-09-01"), false);
});

test("cobrança já vencida preserva o tratamento histórico de encargos", () => {
  assert.equal(allowed("2026-12-25", "2026-12-29", vivo, undefined, "2026-12-28"), true);
  assert.equal(allowed("2026-10-05", "2026-10-07", boleto, undefined, "2026-10-07"), true);
});

test("calendário desconhecido, fronteira especial, data inválida e tributos fecham a exceção", () => {
  assert.equal(allowed("2027-12-25", "2027-12-27", vivo, undefined, "2027-12-01"), false);
  assert.equal(allowed("2027-12-25", "2027-12-27", vivo, undefined, "2027-12-27"), true);
  assert.equal(allowed("2026-12-31", "2027-01-04"), false);
  assert.equal(allowed("2026-12-25", "2026-12-32"), false);
  assert.equal(allowed("2026-02-30", "2026-03-02"), false);
  assert.equal(allowed("2026-12-25", "2026-12-28", darf), false);
  assert.equal(allowed("2026-12-25", "2026-12-28", vivo, { documentKind: "darf" }), false);
  assert.equal(allowed("2026-12-25", "2026-12-28", "8".repeat(48)), false);
});

const request: BankPaymentRequest = {
  id: "inbox_test", sourceType: "financial_inbox", sourceId: "test", expenseId: "expense_test",
  paymentRail: "barcode", amount: 40.89, description: "Conta de consumo", status: "ready_to_submit",
  idempotencyKey: "idem_test", createdAt: "2026-12-11T00:00:00Z", createdBy: "operator",
  updatedAt: "2026-12-11T00:00:00Z",
  barcodeSnapshot: { type: "barcode", code: vivo, maskedCode: "****", dueDate: "2026-12-25",
    scheduledFor: "2026-12-28", beneficiaryDocument: "02558157000405" },
};
const message = {
  id: "test", workspaceId: "coala", status: "awaiting_authorization", bankState: "ready_to_submit",
  linkedExpenseId: "expense_test", paymentRequestId: "inbox_test", classification: { amountCents: 4089,
    dueDate: "2026-12-25", barcode: vivo },
};
const expense = { id: "expense_test", workspaceId: "coala", financialInboxMessageId: "test",
  paymentRequestId: "inbox_test", status: "pending", totalValue: 40.89 };

test("guarda de envio relê data junto aos vínculos e principal", () => {
  assert.doesNotThrow(() => assertFinancialInboxPaymentTarget({ request, message, expense, today: "2026-12-28" }));
  const later = { ...request, barcodeSnapshot: { ...request.barcodeSnapshot, scheduledFor: "2026-12-29" } };
  assert.throws(() => assertFinancialInboxPaymentTarget({ request: later, message, expense, today: "2026-12-11" }), /data programada/);
  assert.throws(() => assertFinancialInboxPaymentTarget({ request, message, expense: { ...expense, totalValue: 40.90 }, today: "2026-12-28" }), /despesa vinculada/);
  assert.throws(() => assertFinancialInboxPaymentTarget({ request, message: { ...message, paymentRequestId: "other" }, expense, today: "2026-12-28" }), /despesa vinculada/);
  assert.throws(() => assertFinancialInboxPaymentTarget({ request, message: { ...message, classification: { ...message.classification, fiscalIdentity: { documentKind: "darf" } } }, expense, today: "2026-12-11" }), /data programada/);
});

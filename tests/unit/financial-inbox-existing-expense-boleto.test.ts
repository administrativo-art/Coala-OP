import assert from "node:assert/strict";
import test from "node:test";
import {
  currentExpenseBoletoTarget,
  expenseBoletoStillMatches,
  inboxBoletoEvidenceAgrees,
  readCanonicalExpenseBoleto,
  storedInboxPdfHashes,
} from "../../src/features/financial/inbox/existing-expense-boleto";
import type { FinancialInboxClassification, FinancialInboxMessage } from "../../src/features/financial/inbox/types";
import type { BarcodeBankPaymentRequest } from "../../src/features/financial/payment-requests/types";
import { boletoFixture } from "../helpers/boleto-fixture";

const dueDate = "2026-12-15";
const amountCents = 53664;
const barcode = boletoFixture(dueDate, amountCents);
const sha256 = "a".repeat(64);
const attachmentData = {
  workspaceId: "coala", expenseId: "expense", sha256, barcode, amountCents, dueDate,
  documentReference: "fixture", confirmed: true, beneficiaryDocument: "11222333000181",
  competenceMonth: "2026-12", storagePath: `financial/expense-boletos/coala/expense/single/${sha256}.pdf`,
};
const attachment = readCanonicalExpenseBoleto(attachmentData)!;
const request = {
  id: "request", workspaceId: "coala", sourceType: "expense_boleto", sourceId: "expense", expenseId: "expense",
  paymentRail: "barcode", installmentNumber: 1, amount: amountCents / 100, status: "scheduled",
  barcodeSnapshot: { type: "barcode", code: barcode, dueDate, beneficiaryDocument: attachmentData.beneficiaryDocument },
} as BarcodeBankPaymentRequest;
const expense = {
  paymentMethod: "single", workspaceId: "coala", totalValue: amountCents / 100, dueDate,
  competenceMonth: attachment.competenceMonth, paymentRequestId: request.id, boletoAttachment: attachment,
};
const target = currentExpenseBoletoTarget(expense, null)!;

test("a prova canônica revalida o anexo confirmado, os dígitos, os dados financeiros e a posição atual", () => {
  assert.ok(attachment);
  assert.equal(readCanonicalExpenseBoleto({ ...attachmentData, confirmed: false }), null);
  assert.equal(readCanonicalExpenseBoleto({ ...attachmentData, amountCents: amountCents + 1 }), null);
  assert.equal(readCanonicalExpenseBoleto({ ...attachmentData, storagePath: "unexpected.pdf" }), null);
  assert.ok(expenseBoletoStillMatches({ attachment, expense, target, request }));
  for (const patch of [
    { workspaceId: "other" }, { expenseId: "other" }, { installmentNumber: 2 }, { amount: 4 },
    { barcodeSnapshot: { ...request.barcodeSnapshot, code: boletoFixture(dueDate, 270000) } },
    { barcodeSnapshot: { ...request.barcodeSnapshot, dueDate: "2026-12-16" } },
  ]) {
    assert.equal(expenseBoletoStillMatches({ attachment, expense, target, request: { ...request, ...patch } }), false);
  }
  assert.equal(expenseBoletoStillMatches({
    attachment, expense: { ...expense, billingIdentity: { supplierTaxId: "12345678000195" } }, target, request,
  }), false);
  assert.equal(expenseBoletoStillMatches({
    attachment, expense, target: { ...target, paymentRequestId: "replacement" }, request,
  }), false);
  assert.equal(currentExpenseBoletoTarget(expense, 1), null);
  assert.equal(currentExpenseBoletoTarget({
    ...expense, paymentMethod: "installments", installments: [{ number: 2 }, { number: 2 }],
  }, 2), null);
});



test("um PDF sem hash junto de um PDF conhecido permanece ambíguo", () => {
  const pdf = {
    filename: "boleto.pdf", contentType: "application/pdf", archiveStatus: "stored",
    storagePath: "financial-inbox/coala/fixture/arquivo.pdf", sha256,
  };
  const message = { attachments: [pdf, { ...pdf, sha256: null }] } as FinancialInboxMessage;
  assert.deepEqual(storedInboxPdfHashes(message), [sha256, null]);
  assert.deepEqual(storedInboxPdfHashes({ ...message, attachments: [message.attachments[0], message.attachments[0]] }), [sha256]);
});

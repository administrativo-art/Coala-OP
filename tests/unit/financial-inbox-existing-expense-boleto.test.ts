import assert from "node:assert/strict";
import test from "node:test";
import {
  currentExpenseBoletoTarget,
  expenseBoletoStillMatches,
  inboxBoletoEvidenceAgrees,
  readCanonicalExpenseBoleto,
  storedInboxPdfHashes,
} from "../../src/features/financial/inbox/existing-expense-boleto";
import { assessLinkedBoletoVersions } from "../../src/features/financial/inbox/linked-boleto-versions";
import type { FinancialInboxAttachment, FinancialInboxDocumentHints, FinancialInboxClassification, FinancialInboxMessage } from "../../src/features/financial/inbox/types";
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

test("versões do mesmo link exigem evidência individual e concordância financeira", () => {
  const message = { id: "fixture", workspaceId: "coala", provider: "resend" } as const;
  const hints = {
    barcode, amountCents, dueDate, competence: "2026-12",
    documentText: "Pagador 000.000.000-00\n" + barcode,
    supplierTaxId: "11222333000181", supplierName: "Fornecedor Teste", serviceNumbers: [],
    customerAccount: null, contractNumber: null, serviceType: null, confidence: "high",
  } satisfies FinancialInboxDocumentHints;
  const first = {
    id: "v1", filename: "boleto.pdf", contentType: "application/pdf", size: 100, contentDisposition: null,
    storagePath: "financial-inbox/coala/fixture/linked/v1.pdf", sha256, archiveStatus: "stored",
    sourceFingerprint: "d".repeat(64), sourceType: "link", extractionStatus: "extracted", extractedHints: hints,
  } satisfies FinancialInboxAttachment;
  const second = {
    ...first, id: "v2", storagePath: "financial-inbox/coala/fixture/linked/v2.pdf", sha256: "b".repeat(64),
  };
  assert.equal(assessLinkedBoletoVersions(message, [first, second]), "equivalent");
  assert.equal(assessLinkedBoletoVersions(message, [second, first]), "equivalent");
  const energy = { ...first, extractedHints: { ...hints, serviceType: "energy" as const } };
  assert.equal(assessLinkedBoletoVersions(message, [
    energy, { ...second, extractedHints: { ...hints, serviceType: "other" } },
  ]), "equivalent");
  assert.equal(assessLinkedBoletoVersions(message, [
    energy, { ...second, extractedHints: { ...hints, serviceType: "water" } },
  ]), "ambiguous");
  assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, extractedHints: null }]), "needs_extraction");
  assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, sourceFingerprint: "e".repeat(64) }]), "ambiguous");
  assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, storagePath: "financial-inbox/other/fixture/linked/v2.pdf" }]), "ambiguous");
  assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, sha256: null }]), "ambiguous");
  assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, storagePath: first.storagePath }]), "ambiguous");
  assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, extractionStatus: "failed" }]), "needs_extraction");
  assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, extractedHints: { ...hints, confidence: "low" } }]), "needs_extraction");
  const ocrHints = { ...hints, documentText: "Pagador 000.000.000-00\nFornecedor 11.222.333/0001-81" };
  const firstOcr = { ...first, extractionStatus: "ocr_extracted" as const, extractedHints: ocrHints };
  const secondOcr = { ...second, extractionStatus: "ocr_extracted" as const, extractedHints: { ...ocrHints, supplierName: "Fornecedor Teste Ltda" } };
  assert.equal(assessLinkedBoletoVersions(message, [firstOcr, secondOcr]), "equivalent");
  assert.equal(assessLinkedBoletoVersions(message, [
    firstOcr, { ...secondOcr, extractedHints: { ...ocrHints, documentText: "Pagador e beneficiário sem documento legível" } },
  ]), "needs_extraction");
  for (const change of [
    { barcode: boletoFixture(dueDate, amountCents + 1), amountCents: amountCents + 1 },
    { barcode: "1".repeat(47) },
    { amountCents: amountCents + 1 },
    { dueDate: "2026-12-16" },
    { supplierTaxId: "00000000000191" },
    { documentText: "Pagador 111.111.111-11" },
    { documentText: barcode + "\n" + boletoFixture(dueDate, amountCents + 1) },
  ]) {
    assert.equal(assessLinkedBoletoVersions(message, [first, { ...second, extractedHints: { ...hints, ...change } }]), "ambiguous");
  }
});

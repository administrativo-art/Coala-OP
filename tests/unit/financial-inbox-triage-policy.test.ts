import assert from "node:assert/strict";
import test from "node:test";

import { classifyFinancialEmail } from "../../src/features/financial/inbox/parser";
import { financialInboxSenderAuthentication, hasVerifiedInboxSender, shouldAttemptFinancialInboxDocumentAi, triageFinancialInboxMessage, validatedTrustedInboxSuppliers } from "../../src/features/financial/inbox/triage-policy";
import { resendSenderMailbox } from "../../src/features/financial/inbox/resend-mailbox";
import { shouldUseFinancialDocumentAi } from "../../src/features/financial/inbox/document-ai-policy";
import { disabledInboxBankAutomationPolicy, inboxBankAutomationGuard } from "../../src/features/financial/inbox/automation-policy";
import type { FinancialInboxAttachment } from "../../src/features/financial/inbox/types";

const storedPdf = { filename: "fatura.pdf", archiveStatus: "stored" } as FinancialInboxAttachment;

test("marketing inequívoco é ruído, anexo documental mantém revisão", () => {
  const classification = classifyFinancialEmail({ subject: "Oferta especial: assine agora", text: "Aproveite nossos benefícios." }).classification;
  assert.equal(triageFinancialInboxMessage({ classification, senderDomain: "example.org", attachments: [] }).kind, "noise");
  assert.equal(triageFinancialInboxMessage({ classification, senderDomain: "example.org", attachments: [storedPdf] }).kind, "review");
});

test("PDF genérico só segue ao OCR com plausibilidade financeira ou domínio autenticado", () => {
  const classification = classifyFinancialEmail({ subject: "Documento", text: "Veja o anexo." }).classification;
  const review = triageFinancialInboxMessage({ classification, senderDomain: "example.org", attachments: [storedPdf] });
  const extracted = [{ ...storedPdf, extractionStatus: "empty" as const }];
  assert.equal(review.kind, "review");
  assert.equal(shouldAttemptFinancialInboxDocumentAi({ initial: review, afterDeterministicExtraction: review, attachments: extracted }), false);
  assert.equal(shouldAttemptFinancialInboxDocumentAi({ initial: review, afterDeterministicExtraction: review, attachments: extracted,
    authenticatedTrustedDomain: true }), true);
  assert.equal(shouldUseFinancialDocumentAi({ candidate: true, supported: true, text: "", subject: "Documento", senderDomain: "example.org" }), true);
  assert.equal(shouldAttemptFinancialInboxDocumentAi({ initial: { ...review, kind: "noise" }, afterDeterministicExtraction: review, attachments: extracted }), false);
  assert.equal(shouldAttemptFinancialInboxDocumentAi({ initial: review, afterDeterministicExtraction: review, attachments: [] }), false);
});

test("fornecedor conhecido exige DMARC, política persistida, domínio exato e CNPJ coincidente", () => {
  const classification = classifyFinancialEmail({ subject: "Documento", text: "Fornecedor Exemplo CNPJ 64.433.090/0001-97" }).classification;
  const trustedSuppliers = validatedTrustedInboxSuppliers([{ senderDomain: "billing.example.org", supplierTaxId: "64.433.090/0001-97" }]);
  assert.equal(trustedSuppliers.length, 1);
  assert.equal(validatedTrustedInboxSuppliers([{ senderDomain: "example.org", supplierTaxId: "11111111111111" }]).length, 0);
  assert.equal(triageFinancialInboxMessage({ classification, senderDomain: "billing.example.org", senderAuthenticated: true,
    attachments: [storedPdf], trustedSuppliers }).knownSupplier, true);
  assert.equal(triageFinancialInboxMessage({ classification, senderDomain: "billing.example.org", senderAuthenticated: false,
    attachments: [storedPdf], trustedSuppliers }).knownSupplier, false);
  assert.equal(triageFinancialInboxMessage({ classification, senderDomain: "evil.billing.example.org", senderAuthenticated: true,
    attachments: [storedPdf], trustedSuppliers }).knownSupplier, false);
});

test("somente a avaliação DMARC da Resend autentica o domínio", () => {
  const domain = "billing.example.org";
  const message = { provider: "resend", senderDomain: domain } as const;
  const pass = financialInboxSenderAuthentication("pass", domain);
  assert.equal(hasVerifiedInboxSender({ ...message, senderAuthentication: pass }), true);
  assert.equal(hasVerifiedInboxSender({ ...message, senderAuthentication: { ...pass, source: undefined } }), false);
  assert.equal(hasVerifiedInboxSender({ ...message, senderDomain: "other.example.org", senderAuthentication: pass }), false);
  assert.equal(financialInboxSenderAuthentication("fail", domain).status, "fail");
  assert.equal(financialInboxSenderAuthentication("pass", null).status, "unknown");
  for (const unavailable of [null, undefined, "gray", "processing_failed", "unknown", "dmarc=pass"]) {
    assert.equal(financialInboxSenderAuthentication(unavailable, domain).status, "unknown");
  }
});

test("DMARC se refere à caixa postal única e não ao nome apresentado", () => {
  assert.deepEqual(resendSenderMailbox('"Financeiro <apelido@another.example>" <Billing@Example.com>'),
    { address: "billing@example.com", domain: "example.com" });
  assert.deepEqual(resendSenderMailbox("billing@example.com"), { address: "billing@example.com", domain: "example.com" });
  assert.equal(resendSenderMailbox("billing@example.com, alias@another.example"), null);
  assert.equal(resendSenderMailbox("Equipe: billing@example.com;"), null);
  assert.equal(resendSenderMailbox("billing@example.com\r\nFrom: alias@another.example"), null);
});

test("automação ao Inter permanece bloqueada mesmo com política completa", () => {
  const input = {
    senderDomain: "billing.example.org", supplierTaxId: "64433090000197", amountCents: 1000,
    at: "2026-10-21", linkedExpenseId: "expense-1", ambiguous: false,
  };
  assert.equal(inboxBankAutomationGuard({ ...input, policy: disabledInboxBankAutomationPolicy() }).reasonCode, "BANK_AUTOMATION_DISABLED");
  const policy = {
    enabled: true, suppliers: [{ senderDomain: "billing.example.org", supplierTaxId: "64433090000197" }],
    maxPerPaymentCents: 1000, maxPerPeriodCents: 10000, validFrom: "2026-10-01", validUntil: "2026-10-31", approvedBy: "owner",
  };
  assert.equal(inboxBankAutomationGuard({ ...input, policy }).reasonCode, "DUPLICATE_LOCK_UNAVAILABLE");
  const clear = {
    localRequests: "clear", expenseAndObligation: "clear", interSchedulesAndPayments: "clear",
    importedStatement: "clear", documentFingerprint: "clear", sourceIdentity: "clear", exclusiveLockHeld: true,
  } as const;
  assert.equal(inboxBankAutomationGuard({ ...input, policy, duplicateEvidence: { ...clear, importedStatement: "unknown" } }).reasonCode, "DUPLICATE_EVIDENCE_INCOMPLETE");
  assert.equal(inboxBankAutomationGuard({ ...input, policy, duplicateEvidence: { ...clear, localRequests: "duplicate" } }).reasonCode, "DUPLICATE_FOUND");
  assert.equal(inboxBankAutomationGuard({ ...input, policy, duplicateEvidence: clear }).reasonCode, "BANK_EXECUTION_NOT_IMPLEMENTED");
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  canCreateCorrectedPaymentRequest,
  canRetryDefinitivelyRejectedPayment,
  hasFreshClearBankPreflight,
  needsSupplierPixBankCheck,
  omitRejectedBeneficiaryDocument,
  paymentSubmissionAttemptCount,
} from "../../../src/features/financial/payment-requests/submission-retry";

const rejected = {
  status: "failed",
  submissionStartedAt: "2026-10-07T01:07:54.261Z",
  lastError: { code: "INTER_HTTP_400" },
};

test("permite uma única retomada após rejeição HTTP 400 sem ID bancário", () => {
  assert.equal(paymentSubmissionAttemptCount(rejected), 1);
  assert.equal(canRetryDefinitivelyRejectedPayment(rejected), true);
  assert.equal(canRetryDefinitivelyRejectedPayment({ ...rejected, submissionAttemptCount: 2 }), false);
});

test("Pix de fornecedor com retorno incerto exige conferência e mantém o reenvio bloqueado", () => {
  const uncertain = { ...rejected, sourceType: "expense_supplier_pix", lastError: { code: "INTER_HTTP_503" } };
  assert.equal(needsSupplierPixBankCheck(uncertain), true);
  assert.equal(canRetryDefinitivelyRejectedPayment(uncertain), false);
  assert.equal(needsSupplierPixBankCheck({ ...uncertain, status: "ready_to_submit" }), false);
  assert.equal(needsSupplierPixBankCheck({ ...uncertain, interRequestId: "bank-id" }), false);
  assert.equal(needsSupplierPixBankCheck({ ...uncertain, lastError: rejected.lastError }), false);
  assert.equal(needsSupplierPixBankCheck({ ...uncertain, paymentRail: "barcode" }), false);
  assert.equal(needsSupplierPixBankCheck({ ...uncertain, supersededByPaymentRequestId: "replacement" }), false);
  assert.equal(needsSupplierPixBankCheck({ ...uncertain, submissionStartedAt: undefined }), false);
});

test("pré-validação bancária clara só pode ser reaproveitada por cinco minutos", () => {
  const now = Date.parse("2026-10-24T13:00:00.000Z");
  assert.equal(hasFreshClearBankPreflight({
    bankPreflight: { outcome: "clear", checkedAt: "2026-10-24T12:56:00.000Z" },
  }, now), true);
  assert.equal(hasFreshClearBankPreflight({
    bankPreflight: { outcome: "clear", checkedAt: "2026-10-24T12:54:59.999Z" },
  }, now), false);
  assert.equal(hasFreshClearBankPreflight({
    bankPreflight: { outcome: "existing_recovered", checkedAt: "2026-10-24T12:59:00.000Z" },
  }, now), false);
});

test("após duas recusas exige nova versão da cobrança em vez de novo POST no mesmo registro", () => {
  const exhausted = {
    ...rejected,
    sourceType: "financial_inbox",
    paymentRail: "barcode",
    submissionAttemptCount: 2,
  };
  assert.equal(canRetryDefinitivelyRejectedPayment(exhausted), false);
  assert.equal(canCreateCorrectedPaymentRequest(exhausted), true);
  assert.equal(canCreateCorrectedPaymentRequest({ ...exhausted, interRequestId: "bank_1" }), false);
  assert.equal(canCreateCorrectedPaymentRequest({ ...exhausted, supersededByPaymentRequestId: "request_v3" }), false);
  assert.equal(canCreateCorrectedPaymentRequest({ ...exhausted, sourceType: "expense_boleto" }), false);
});

test("bloqueia retomada de resultado ambíguo ou já identificado no banco", () => {
  assert.equal(canRetryDefinitivelyRejectedPayment({ ...rejected, lastError: { code: "INTER_REQUEST_FAILED" } }), false);
  assert.equal(canRetryDefinitivelyRejectedPayment({ ...rejected, interRequestId: "bank_1" }), false);
  assert.equal(canRetryDefinitivelyRejectedPayment({ ...rejected, status: "ready_to_submit" }), false);
});

test("omite CNPJ opcional apenas no retry da caixa após recusa explícita do Inter", () => {
  const request = {
    ...rejected,
    sourceType: "financial_inbox",
    paymentRail: "barcode",
    lastError: { code: "INTER_HTTP_400", details: '{"detail":"CPF/CNPJ do beneficiário incorreto! Acerte o dado informado ou remova o atributo enviado."}' },
  };
  assert.equal(omitRejectedBeneficiaryDocument(request), true);
  assert.equal(omitRejectedBeneficiaryDocument({ ...request, sourceType: "expense_boleto" }), false);
  assert.equal(omitRejectedBeneficiaryDocument({ ...request, submissionAttemptCount: 2 }), false);
  assert.equal(omitRejectedBeneficiaryDocument({ ...request, interRequestId: "bank_1" }), false);
  assert.equal(omitRejectedBeneficiaryDocument({ ...request, lastError: { code: "INTER_HTTP_400", details: "CPF/CNPJ incorreto" } }), false);
});

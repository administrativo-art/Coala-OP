import assert from "node:assert/strict";
import test from "node:test";
import { boletoFixture } from "../../helpers/boleto-fixture";
import { evaluateReplacementBankPreflight, replacementPreflightSchema } from "../../../src/features/financial/payment-requests/replacement-preflight";
import { publicPaymentFailureMessage, readPublicPaymentFailure, readReplacementPreflight, replacementPreflightPath } from "../../../scripts/financial/payment-cli-replacement-preflight";

const expected = { requestId: "expense_boleto_fixture", interRequestId: "inter-fixture", amount: 100,
  barcode: boletoFixture("2026-12-15", 10000), beneficiaryDocument: "12345678000195", dueDate: "2026-12-15", scheduledFor: "2026-12-15" };
const payment = { codigoTransacao: expected.interRequestId, codigoBarra: expected.barcode, statusPagamento: "CANCELADO",
  valorNominal: 100, valorPago: 0, cpfCnpjBeneficiario: "12.345.678/0001-95", dataVencimentoTitulo: expected.dueDate,
  autenticacao: "SECRET_AUTHENTICATION", nsu: "SECRET_NSU", aprovacoesNecessarias: "2", aprovacoesRealizadas: 1,
  dataPagamento: "2026-12-15T12:34:56-03:00", rawSecret: "NEVER_RETURN_RAW" };
const observedAt = "2026-12-15T14:00:00.000Z";
function evaluate(overrides: Record<string, unknown> = {}) {
  return evaluateReplacementBankPreflight(expected, { state: "observed", payment: { ...payment, ...overrides } }, observedAt);
}

test("DTO mostra somente a prova limitada e não revela identidades, autenticação ou NSU", () => {
  const dto = evaluate();
  assert.equal(dto.eligible, true);
  assert.deepEqual(dto.nominalAmount, { present: true, type: "number", amountCents: 10000 });
  assert.deepEqual(dto.paidAmount, { present: true, type: "number", amountCents: 0 });
  assert.equal(dto.authenticationPresent, true);
  assert.equal(dto.nsuPresent, true);
  assert.equal(dto.approvalsRequired, 2);
  assert.equal(dto.approvalsCompleted, 1);
  assert.deepEqual(dto.paymentDate, { present: true, type: "string", civilDate: "2026-12-15" });
  assert.equal(dto.transactionMatches && dto.barcodeMatches && dto.beneficiaryMatches && dto.dueDateConsistent, true);
  assert.deepEqual(dto.blockReasons, []);
  assert.equal(dto.requiresFreshValidationOnWrite, true);
  assert.equal(replacementPreflightSchema.safeParse(dto).success, true);
  for (const secret of [expected.barcode, expected.beneficiaryDocument, payment.cpfCnpjBeneficiario, expected.interRequestId,
    payment.autenticacao, payment.nsu, payment.rawSecret]) assert.equal(JSON.stringify(dto).includes(secret), false);
});

test("CANCELADO com valorPago igual ao nominal/principal mantém o valor observado e aceita autenticação presente", () => {
  const dto = evaluate({ valorPago: 100 });
  assert.equal(dto.eligible, true);
  assert.equal(dto.authenticationPresent, true);
  assert.deepEqual(dto.paidAmount, { present: true, type: "number", amountCents: 10000 });
  assert.equal(dto.bankStatus, "CANCELADO");
  assert.deepEqual(dto.blockReasons, []);
});

test("valorPago divergente ou em tipo incompatível fica bloqueado; strings só diagnosticam tipo", () => {
  assert.ok(evaluate({ valorPago: 99 }).blockReasons.includes("BANK_PAID_AMOUNT_NOT_ZERO"));
  const nominalString = evaluate({ valorNominal: "100.00" });
  assert.deepEqual(nominalString.nominalAmount, { present: true, type: "string", amountCents: 10000 });
  assert.ok(nominalString.blockReasons.includes("BANK_NOMINAL_AMOUNT_INVALID"));
  const paidString = evaluate({ valorPago: "0" });
  assert.equal(paidString.eligible, false);
  assert.equal(paidString.paidAmount.type, "string");
  assert.ok(paidString.blockReasons.includes("BANK_PAID_AMOUNT_NOT_ZERO"));
  for (const value of [NaN, Infinity, -Infinity, -1, 100.005, 100.001, 0.001, Number.MIN_VALUE, {}, [], true, "100.00", "0.00"]) {
    assert.equal(evaluate({ valorPago: value }).eligible, false, String(value));
  }
  assert.equal(evaluate({ valorNominal: 100.005, valorPago: 100.005 }).nominalAmount.amountCents, null);
  assert.ok(evaluate({ valorNominal: 100.005, valorPago: 100.005 }).blockReasons.includes("BANK_NOMINAL_AMOUNT_INVALID"));
});

test("precisão monetária aceita ruído binário de 0.29 e recusa arredondamento de uma terceira casa", () => {
  const small = { ...expected, amount: 0.29, barcode: boletoFixture(expected.dueDate, 29) };
  const quote = { ...payment, codigoBarra: small.barcode, valorNominal: 0.29, valorPago: 0.29 };
  const dto = evaluateReplacementBankPreflight(small, { state: "observed", payment: quote }, observedAt);
  assert.equal(dto.eligible, true); assert.equal(dto.nominalAmount.amountCents, 29); assert.equal(dto.paidAmount.amountCents, 29);
  for (const value of [0.291, 0.295, 0.289]) assert.equal(evaluateReplacementBankPreflight(small, { state: "observed", payment: { ...quote, valorPago: value } }, observedAt).eligible, false);
  assert.equal(evaluateReplacementBankPreflight({ ...expected, amount: 100.005 }, { state: "observed", payment: { ...payment, valorPago: 100 } }, observedAt).eligible, false);
});

test("valor positivo igual exige CANCELADO e toda a identidade/valor/vencimento, sem interpretar autenticação como baixa", () => {
  for (const statusPagamento of ["REALIZADO", "PAGO", "AGENDADO", "AGUARDANDO_APROVACAO", "REJEITADO", "RECUSADO", "UNKNOWN", ""]) {
    assert.equal(evaluate({ valorPago: 100, statusPagamento }).eligible, false, statusPagamento);
  }
  for (const divergence of [{ codigoTransacao: "another" }, { codigoBarra: boletoFixture(expected.dueDate, 10001) },
    { cpfCnpjBeneficiario: "11222333000181" }, { dataVencimentoTitulo: "2026-12-16" }, { valorNominal: 99 }, { valorNominal: "100.00" }]) {
    assert.equal(evaluate({ valorPago: 100, ...divergence }).eligible, false);
  }
});

test("preserva ausência opcional de valorPago e vencimentos, sem alegar campos presentes", () => {
  const withoutPaid: Record<string, unknown> = { ...payment };
  delete withoutPaid.valorPago;
  delete withoutPaid.dataVencimentoTitulo;
  const dto = evaluateReplacementBankPreflight(expected, { state: "observed", payment: withoutPaid }, observedAt);
  assert.equal(dto.eligible, true);
  assert.deepEqual(dto.paidAmount, { present: false, type: "undefined", amountCents: null });
  assert.ok(dto.missingFields.includes("dataVencimentoTitulo"));
  assert.equal(evaluate({ valorPago: null }).eligible, true);
  const missingNominal = evaluate({ valorNominal: null });
  assert.equal(missingNominal.eligible, false);
  assert.ok(missingNominal.missingFields.includes("valorNominal"));
});

test("divergências retornam razões estáveis e resposta ausente/incerta nunca aprova", () => {
  const cases = [
    [{ statusPagamento: "REALIZADO" }, "BANK_STATUS_NOT_CANCELLED"],
    [{ codigoTransacao: "another" }, "BANK_TRANSACTION_MISMATCH"],
    [{ codigoBarra: boletoFixture("2026-12-15", 10001) }, "BANK_BARCODE_MISMATCH"],
    [{ cpfCnpjBeneficiario: "11222333000181" }, "BANK_BENEFICIARY_MISMATCH"],
    [{ dataVencimentoDigitada: "2026-12-16" }, "BANK_DUE_DATE_MISMATCH"],
    [{ valorNominal: 99 }, "BANK_NOMINAL_AMOUNT_MISMATCH"],
  ] as const;
  for (const [override, reason] of cases) { const dto = evaluate(override); assert.equal(dto.eligible, false); assert.ok(dto.blockReasons.includes(reason)); }
  for (const state of ["unavailable", "not_found"] as const) {
    const dto = evaluateReplacementBankPreflight(expected, { state }, observedAt);
    assert.equal(dto.eligible, false);
    assert.equal(dto.observationState, state);
    assert.deepEqual(dto.missingFields, ["bankPayment"]);
  }
  assert.equal(evaluate({ statusPagamento: "SECRET_RAW_STATUS", dataPagamento: "SECRET_RAW_DATE", aprovacoesNecessarias: "invalid" }).bankStatus, "UNKNOWN");
  assert.equal(JSON.stringify(evaluate({ dataPagamento: "SECRET_RAW_DATE" })).includes("SECRET_RAW_DATE"), false);
});

test("CLI consulta somente GET exato e valida identidade/data/DTO antes de imprimir", async () => {
  let calls = 0;
  const result = await readReplacementPreflight("fake-token", expected.requestId, expected.scheduledFor, async (url, init) => {
    calls++;
    assert.equal(url, `https://op.coalashakes.com${replacementPreflightPath(expected.requestId, expected.scheduledFor)}`);
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    return Response.json({ preflight: evaluate() });
  });
  assert.equal(result.eligible, true);
  assert.equal(calls, 1);
  assert.throws(() => replacementPreflightPath("../other", expected.scheduledFor));
  assert.throws(() => replacementPreflightPath(expected.requestId, "2026-02-30"));
  for (const preflight of [{ ...evaluate(), raw: payment }, { ...evaluate(), requestId: "another" }, { ...evaluate(), scheduledFor: "2026-12-16" }]) {
    await assert.rejects(readReplacementPreflight("fake-token", expected.requestId, expected.scheduledFor, async () => Response.json({ preflight })));
  }
});

test("falha pública limitada preserva code/message/requestId e descarta detalhes/transporte", async () => {
  const body = { error: { code: "PAYMENT_CANCELLATION_CONFLICT", message: "Prova bancária insuficiente.\nConfira a prévia.",
    requestId: "trace-fixture", cause: "SECRET_CAUSE", details: payment }, raw: "SECRET_RAW" };
  const message = publicPaymentFailureMessage(409, body, "replacement");
  for (const field of ["PAYMENT_CANCELLATION_CONFLICT", "Prova bancária insuficiente.", "trace-fixture", "HTTP 409"]) assert.ok(message.includes(field));
  for (const secret of ["SECRET_CAUSE", "SECRET_RAW", payment.autenticacao, expected.barcode, "\n"]) assert.equal(message.includes(secret), false);
  assert.equal(publicPaymentFailureMessage(500, { error: { code: "UNTRUSTED_CODE", message: "SECRET" } }, "replacement").includes("SECRET"), false);
  assert.equal((await readPublicPaymentFailure(new Response("SECRET not-json", { status: 409 }), "replacement")).includes("SECRET"), false);
  assert.equal((await readPublicPaymentFailure(new Response("x".repeat(9000), { status: 409 }), "replacement")).includes("xxx"), false);
  let calls = 0;
  await assert.rejects(readReplacementPreflight("fake-token", expected.requestId, expected.scheduledFor, async () => {
    calls++; return Response.json(body, { status: 409 });
  }), (error: Error) => error.message.includes("PAYMENT_CANCELLATION_CONFLICT") && !error.message.includes("SECRET"));
  assert.equal(calls, 1);
});

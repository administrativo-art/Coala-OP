import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_PAYMENT_REQUEST_FILTER,
  bankReportsPaymentSettled,
  matchesPaymentRequestFilter,
  paymentRequestDisplayStatus,
  paymentSchedulePresentation,
  stageGroup,
} from "../../src/features/financial/payment-requests/presentation";
import type {
  BankPaymentRequestStatus,
  BarcodeBankPaymentRequest,
  PixBankPaymentRequest,
} from "../../src/features/financial/payment-requests/types";

const now = new Date("2026-09-26T15:00:00.000Z");
const pix: PixBankPaymentRequest = {
  id: "pix-request",
  sourceType: "generated_receipt",
  sourceId: "receipt-1",
  paymentRail: "pix",
  beneficiaryReference: { sourceType: "entity", sourceId: "supplier-1" },
  beneficiarySnapshot: {
    sourceType: "entity",
    sourceId: "supplier-1",
    name: "Fornecedor de teste",
    document: "00000000000000",
    paymentMethod: "pix_key",
    maskedPaymentDestination: "•••• 1234",
    sourceUpdatedAt: "2026-09-25T15:00:00.000Z",
    resolvedAt: "2026-09-25T15:00:00.000Z",
  },
  amount: 100,
  description: "Pagamento de teste",
  status: "ready_to_submit",
  idempotencyKey: "test-pix",
  createdAt: "2026-09-25T15:00:00.000Z",
  createdBy: "test-user",
  updatedAt: "2026-09-25T15:00:00.000Z",
};
const boleto: BarcodeBankPaymentRequest = {
  id: "barcode-request",
  sourceType: "financial_inbox",
  sourceId: "inbox-1",
  paymentRail: "barcode",
  barcodeSnapshot: {
    type: "barcode",
    code: "23790",
    maskedCode: "23790••••",
    scheduledFor: "2026-09-26",
    dueDate: "2026-09-30",
  },
  amount: 100,
  description: "Boleto de teste",
  status: "awaiting_financial_authorization",
  idempotencyKey: "test-barcode",
  createdAt: "2026-09-25T15:00:00.000Z",
  createdBy: "test-user",
  updatedAt: "2026-09-25T15:00:00.000Z",
};

test("Pix distingue previsão para hoje, futura e passada sem criar vencimento", () => {
  for (const [scheduledFor, date, timing] of [
    ["2026-09-26", "26/09/2026", "Hoje"],
    ["2026-09-27", "27/09/2026", "Data futura"],
    ["2026-09-25", "25/09/2026", "Data passada"],
  ]) {
    assert.deepEqual(paymentSchedulePresentation({ ...pix, scheduledFor }, now), {
      label: "Pagamento previsto", date, timing, dueDate: null,
    });
  }
});

test("Pix sem data, inclusive legado sem trilho, informa imediato no envio", () => {
  for (const paymentRail of ["pix", undefined] as const) {
    for (const scheduledFor of [undefined, null, ""]) {
      assert.deepEqual(paymentSchedulePresentation({ ...pix, paymentRail, scheduledFor }, now), {
        label: "Pagamento previsto", date: null, timing: "Imediato no envio", dueDate: null,
      });
    }
  }
});

test("previsão usa a virada do dia em Belém, independentemente da data UTC", () => {
  const item = { ...pix, scheduledFor: "2027-01-01" };
  for (const [instant, timing] of [
    ["2027-01-01T02:59:59.999Z", "Data futura"],
    ["2027-01-01T03:00:00.000Z", "Hoje"],
    ["2027-01-02T02:59:59.999Z", "Hoje"],
    ["2027-01-02T03:00:00.000Z", "Data passada"],
  ]) {
    assert.equal(paymentSchedulePresentation(item, new Date(instant)).timing, timing);
  }
});

test("boleto mantém programação e vencimento independentes e usa a programação do snapshot", () => {
  assert.deepEqual(paymentSchedulePresentation({ ...boleto, scheduledFor: "2026-10-01" }, now), {
    label: "Pagamento previsto", date: "26/09/2026", timing: "Hoje", dueDate: "30/09/2026",
  });
  assert.deepEqual(paymentSchedulePresentation({
    ...boleto,
    barcodeSnapshot: { ...boleto.barcodeSnapshot, scheduledFor: "2026-09-28" },
  }, now), {
    label: "Pagamento previsto", date: "28/09/2026", timing: "Data futura", dueDate: "30/09/2026",
  });
});

test("boleto com mesma data mantém explícitos os dois significados", () => {
  assert.deepEqual(paymentSchedulePresentation({
    ...boleto,
    barcodeSnapshot: { ...boleto.barcodeSnapshot, dueDate: "2026-09-26" },
  }, now), {
    label: "Pagamento previsto", date: "26/09/2026", timing: "Hoje", dueDate: "26/09/2026",
  });
});

test("previsão passada do boleto não é substituída pelo vencimento futuro", () => {
  assert.deepEqual(paymentSchedulePresentation({
    ...boleto,
    barcodeSnapshot: { ...boleto.barcodeSnapshot, scheduledFor: "2026-09-25" },
  }, now), {
    label: "Pagamento previsto", date: "25/09/2026", timing: "Data passada", dueDate: "30/09/2026",
  });
});

test("boleto sem programação não herda vencimento nem programação de outro campo", () => {
  assert.deepEqual(paymentSchedulePresentation({
    ...boleto,
    scheduledFor: "2026-09-26",
    barcodeSnapshot: { ...boleto.barcodeSnapshot, scheduledFor: "" },
  }, now), {
    label: "Pagamento previsto", date: null, timing: "Data não informada", dueDate: "30/09/2026",
  });
});

test("data em formato desconhecido não é apresentada como pagamento imediato", () => {
  assert.deepEqual(paymentSchedulePresentation({ ...pix, scheduledFor: "26/09/2026" }, now), {
    label: "Pagamento previsto", date: null, timing: "Data não informada", dueDate: null,
  });
});

test("data solicitada não presume confirmação de agendamento pelo banco", () => {
  const requested = paymentSchedulePresentation({ ...pix, scheduledFor: "2026-09-27" }, now);
  const confirmed = paymentSchedulePresentation({
    ...pix,
    scheduledFor: "2026-09-27",
    status: "scheduled",
    bankSchedulingObservedAt: "2026-09-26T14:00:00.000Z",
  }, now);
  assert.deepEqual(requested, {
    label: "Pagamento previsto", date: "27/09/2026", timing: "Data futura", dueDate: null,
  });
  assert.deepEqual(confirmed, { ...requested, label: "Agendado para" });
});

test("boleto já agendado explicita data do agendamento independente do vencimento", () => {
  assert.deepEqual(paymentSchedulePresentation({ ...boleto, status: "scheduled" }, now), {
    label: "Agendado para", date: "26/09/2026", timing: "Hoje", dueDate: "30/09/2026",
  });
});

test("agendamento confirmado pelo banco prevalece sobre a data solicitada", () => {
  const item = { ...boleto, sourceType: "expense_boleto", status: "scheduled", bankScheduledFor: "2026-09-28" } as const;
  assert.deepEqual(paymentSchedulePresentation(item, now), {
    label: "Agendado para", date: "28/09/2026", timing: "Data futura", dueDate: "30/09/2026",
  });
  assert.equal(paymentSchedulePresentation({ ...item, status: "ready_to_submit" }, now).date, "26/09/2026");
});

test("agendamento legado sem data bancária válida mantém a data solicitada", () => {
  for (const bankScheduledFor of [undefined, null, "", "28/09/2026"]) {
    assert.deepEqual(paymentSchedulePresentation({ ...boleto, status: "scheduled", bankScheduledFor }, now), {
      label: "Agendado para", date: "26/09/2026", timing: "Hoje", dueDate: "30/09/2026",
    });
  }
});

test("filtro inicial inclui todos os status não pagos, até os terminais", () => {
  const statuses: BankPaymentRequestStatus[] = [
    "draft", "awaiting_financial_authorization", "ready_to_submit", "submitting",
    "awaiting_bank_approval", "scheduled", "processing", "awaiting_statement",
    "paid", "rejected", "approval_expired", "failed", "cancelled",
  ];
  assert.equal(DEFAULT_PAYMENT_REQUEST_FILTER, "unpaid");
  const requests = statuses.map((status) => ({ ...boleto, status }));
  assert.deepEqual(
    requests.filter((item) => matchesPaymentRequestFilter(item, DEFAULT_PAYMENT_REQUEST_FILTER))
      .map((item) => item.status),
    statuses.filter((status) => status !== "paid"),
  );
  assert.equal(requests.filter((item) => matchesPaymentRequestFilter(item, "all")).length, statuses.length);
});

test("pago com revisão continua visível em Não pagos, Todos e Atenção", () => {
  const divergent = { ...boleto, status: "paid", beneficiaryVerificationStatus: "divergent" } as const;
  assert.equal(matchesPaymentRequestFilter(divergent, DEFAULT_PAYMENT_REQUEST_FILTER), true);
  assert.equal(matchesPaymentRequestFilter(divergent, "all"), true);
  assert.equal(matchesPaymentRequestFilter(divergent, "risk"), true);
  assert.equal(stageGroup(divergent), "risk");
  // Preserve the existing attention grouping for a paid request requiring review.
  assert.equal(matchesPaymentRequestFilter(divergent, "done"), false);
});

test("pessoa sem CPF declarada pelo operador não fica em atenção por falta de validação", () => {
  const declared = {
    ...pix,
    status: "paid",
    beneficiaryVerificationStatus: "unavailable",
    beneficiarySnapshot: { ...pix.beneficiarySnapshot, document: "", identityKind: "operator_declared_person" },
  } as const;
  assert.equal(paymentRequestDisplayStatus(declared), null);
  assert.equal(stageGroup(declared), "done");
  assert.equal(matchesPaymentRequestFilter(declared, "unpaid"), false);
  // With a registered document the pending validation still asks for review.
  assert.equal(stageGroup({ ...pix, status: "paid", beneficiaryVerificationStatus: "unavailable" }), "risk");
  // A real divergence still asks for review, even for a declared person.
  assert.equal(stageGroup({ ...declared, beneficiaryVerificationStatus: "divergent" }), "risk");
});

test("divergência histórica não esconde que o banco já confirmou o pagamento", () => {
  const legacy = {
    ...pix,
    status: "failed",
    bankStatus: "PAGO",
    statementReconciliationStatus: "divergent",
    bankReconciliationDivergenceField: "receiver",
    lastError: {
      code: "BANK_RECONCILIATION_DIVERGENCE",
      safeMessage: "Documento divergente.",
      occurredAt: "2026-09-26T15:00:00.000Z",
    },
  } as const;
  assert.equal(bankReportsPaymentSettled(legacy), true);
  assert.equal(paymentRequestDisplayStatus(legacy), "Pago · revisar favorecido");
  assert.equal(stageGroup(legacy), "risk");
  assert.equal(matchesPaymentRequestFilter(legacy, "unpaid"), true);
  assert.equal(paymentSchedulePresentation(legacy, now).label, "Pago no banco");
});

test("boleto realizado fica aguardando conciliação, sem parecer em processamento bancário", () => {
  const realized = {
    ...boleto,
    status: "awaiting_statement",
    bankStatus: "REALIZADO",
    bankLiquidationObservedAt: "2026-09-26T15:00:00.000Z",
  } as const;
  assert.equal(paymentRequestDisplayStatus(realized), "Pago no banco · aguardando extrato");
  assert.deepEqual(paymentSchedulePresentation(realized, now), {
    label: "Pago no banco",
    date: "26/09/2026",
    timing: "Aguardando conciliação no extrato",
    dueDate: null,
  });
});

test("boleto legado em processamento com REALIZADO já mostra liquidação bancária", () => {
  const realized = {
    ...boleto,
    status: "processing",
    bankStatus: "REALIZADO",
    bankLiquidationObservedAt: "2026-09-26T15:00:00.000Z",
  } as const;
  assert.equal(paymentRequestDisplayStatus(realized), "Pago no banco · aguardando extrato");
  assert.deepEqual(paymentSchedulePresentation(realized, now), {
    label: "Pago no banco",
    date: "26/09/2026",
    timing: "Aguardando conciliação no extrato",
    dueDate: null,
  });
});

test("pagamento concluído continua rotulado como pago mesmo com status bancário liquidado", () => {
  assert.equal(paymentRequestDisplayStatus({
    ...pix,
    status: "paid",
    bankStatus: "PAGO",
    paidAt: "2026-09-26T15:00:00.000Z",
  }), null);
});

test("filtros anteriores preservam acesso por etapa e concluídos", () => {
  assert.equal(matchesPaymentRequestFilter(pix, "you"), true);
  assert.equal(matchesPaymentRequestFilter({ ...pix, status: "scheduled" }, "bank"), true);
  assert.equal(matchesPaymentRequestFilter({ ...pix, status: "failed" }, "risk"), true);
  for (const beneficiaryVerificationStatus of ["verified", undefined] as const) {
    const paid = { ...pix, status: "paid", beneficiaryVerificationStatus } as const;
    assert.equal(matchesPaymentRequestFilter(paid, "done"), true);
    assert.equal(matchesPaymentRequestFilter(paid, "risk"), false);
    assert.equal(matchesPaymentRequestFilter(paid, "all"), true);
    assert.equal(matchesPaymentRequestFilter(paid, "unpaid"), false);
  }
  const unavailable = { ...pix, status: "paid", beneficiaryVerificationStatus: "unavailable" } as const;
  assert.equal(matchesPaymentRequestFilter(unavailable, "done"), false);
  assert.equal(matchesPaymentRequestFilter(unavailable, "risk"), true);
  assert.equal(matchesPaymentRequestFilter(unavailable, "unpaid"), true);
});

test("pagos destacam a data efetiva e deixam de exibir previsão, vencimento ou envio imediato", () => {
  for (const base of [pix, boleto]) {
    for (const scheduledFor of [undefined, "2026-10-01"]) {
      for (const beneficiaryVerificationStatus of ["verified", "divergent"] as const) {
        assert.deepEqual(paymentSchedulePresentation({ ...base, status: "paid", scheduledFor,
          bankScheduledFor: "2026-10-02", paidAt: "2026-09-08T15:00:00.000Z", beneficiaryVerificationStatus }, now), {
          label: "Pago em", date: "08/09/2026", timing: null, dueDate: null,
        });
      }
    }
  }
});

test("data de pagamento respeita Belém e preserva datas sem horário", () => {
  for (const [paidAt, date] of [["2026-09-09T02:00:00.000Z", "08/09/2026"], ["2026-09-09", "09/09/2026"]]) {
    assert.equal(paymentSchedulePresentation({ ...pix, status: "paid", paidAt }, now).date, date);
  }
});

test("pago sem data efetiva não usa previsão nem a data da observação como pagamento", () => {
  for (const paidAt of [undefined, "", "inválida"]) {
    assert.deepEqual(paymentSchedulePresentation({ ...boleto, status: "paid", paidAt,
      bankLiquidationObservedAt: "2026-09-10T15:00:00.000Z" }, now), {
      label: "Pago em", date: null, timing: "Data não informada", dueDate: null,
    });
  }
});

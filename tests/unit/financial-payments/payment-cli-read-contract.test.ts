import assert from "node:assert/strict";
import test from "node:test";
import { paymentReadPath, pepperEvidenceRequest, summarizePaymentRead } from "../../../scripts/financial/payment-cli-read-contract";
import { pepperEvidenceResponseSchema } from "../../../src/features/financial/inbox/pepper-recurring-evidence-contract";
import { paymentLookupQuery, decodeFirestoreValue } from "../../../scripts/financial/payment-cli-query-contract";

test("lookup fixa campo, igualdade, limite e recusa consultas arbitrárias", () => {
  const query = paymentLookupQuery("expense-amount", "300000");
  assert.equal(query.limit, 26);
  assert.deepEqual(query.from, [{ collectionId: "expenses" }]);
  assert.deepEqual(query.where.fieldFilter?.value, { doubleValue: 3000 });
  assert.equal(paymentLookupQuery("expense-account", "account_1").where.fieldFilter?.field.fieldPath, "accountPlan");
  assert.equal(paymentLookupQuery("expense-purchase-order", "purchase_1").where.fieldFilter?.field.fieldPath, "purchaseOrderId");
  const exactDueDate = paymentLookupQuery("expense-due-date", "2026-11-20");
  assert.match(JSON.stringify(exactDueDate), /2026-11-20T03:00:00.000Z/);
  assert.match(JSON.stringify(exactDueDate), /2026-11-21T03:00:00.000Z/);
  assert.throws(() => paymentLookupQuery("expense-due-date", "2026-02-30"));
  assert.equal(paymentLookupQuery("expense-account-center", "account_1:center_1").where.compositeFilter?.filters.length, 2);
  assert.equal(paymentLookupQuery("expense-unit-month", "unit_1:center_1:2026-10").limit, 26);
  assert.throws(() => paymentLookupQuery("expense-unit-month", "unit_1:center_1:2026-13"));
  const dueQuery = paymentLookupQuery("expense-center-due-month", "Quiosque Shopping do Automóvel|2026-10");
  assert.match(JSON.stringify(dueQuery), /2026-10-01T03:00:00.000Z/);
  assert.match(JSON.stringify(dueQuery), /2026-11-01T03:00:00.000Z/);
  assert.throws(() => paymentLookupQuery("expense-center-due-month", "Centro|2026-13"));
  assert.throws(() => paymentLookupQuery("all", "expenses"));
  assert.throws(() => paymentLookupQuery("payment-barcode", "0".repeat(47)));
  assert.throws(() => paymentLookupQuery("inbox-barcode", "0".repeat(47)));
  assert.throws(() => paymentLookupQuery("expense-amount", "-1"));
  assert.throws(() => paymentLookupQuery("expense-supplier", "../users"));
  assert.deepEqual(decodeFirestoreValue({ mapValue: { fields: { totalValue: { doubleValue: 3000 } } } }), { totalValue: 3000 });
});

test("consultas CLI exigem filtro limitado ou ID exato, sem coleção aberta", () => {
  assert.match(paymentReadPath({ command: "find", query: "Oceanos" }), /q=Oceanos&view=work&limit=25/);
  assert.match(paymentReadPath({ command: "document", collection: "expenses", id: "expense_123" }), /expenses%2Fexpense_123/);
  for (const input of [
    { command: "find", query: "" }, { command: "find", query: "Oceanos", view: "all" },
    { command: "document", collection: "users", id: "user_1" },
    { command: "document", collection: "expenses", id: "../users" },
    { command: "document", collection: "expenses", id: "" },
  ]) assert.throws(() => paymentReadPath(input));
});

test("evidências recorrentes usam dois IDs exatos em cabeçalhos e rejeitam saída fora do contrato", () => {
  assert.deepEqual(pepperEvidenceRequest("boleto-a", "boleto-b"), {
    path: "/api/financial/data?view=pepper-recurring-evidence",
    headers: { "x-coala-pepper-previous": "boleto-a", "x-coala-pepper-current": "boleto-b" },
  });
  assert.throws(() => pepperEvidenceRequest("boleto-a", "boleto-a"));
  assert.throws(() => pepperEvidenceRequest("../outro", "boleto-b"));
  assert.equal(pepperEvidenceResponseSchema.safeParse({ status: "evidence_unavailable" }).success, true);
  assert.equal(pepperEvidenceResponseSchema.safeParse({ status: "evidence_unavailable", rule: "restrita" }).success, false);
});

test("saída minimiza mensagens e explicita cobertura parcial", () => {
  const output = summarizePaymentRead("find", { messages: [{ id: "inbox_1", bodyText: "private",
    attachments: [{ filename: "boleto.pdf", extractedHints: { amountCents: 300000, documentText: "private" } }] }],
    nextCursor: "next", searchTruncated: true });
  assert.doesNotMatch(JSON.stringify(output), /private/);
  assert.match(JSON.stringify(output), /não comprova inexistência/);
  assert.equal(output.nextCursor, "next");
  assert.equal(output.searchTruncated, true);
});

test("leitura por ID preserva os campos de guarda do rateio da despesa DARE", () => {
  const doc = { id: "inbox_dare", accountPlan: "dare-icms-antecipado", resultCenterId: null,
    isApportioned: true, referenceResultCenterId: "renascenca", financialInboxMessageId: "dare",
    apportionments: [{ resultCenter: "Tirirical", percentage: 33.34 }], privateNote: "omitida" };
  const summary = summarizePaymentRead("document", { doc }).doc;
  assert.equal(summary?.isApportioned, true);
  assert.equal(summary?.referenceResultCenterId, "renascenca");
  assert.equal(summary?.financialInboxMessageId, "dare");
  assert.equal(summary?.resultCenterId, null);
  assert.equal(Object.hasOwn(summary ?? {}, "privateNote"), false);
});

test("leitura de previsão mantém apropriações para comparação com guia real", () => {
  const summary = summarizePaymentRead("document", { doc: { id: "forecast_das", hasAccountAllocations: true,
    accountAllocations: [{ accountPlanId: "irpj", amount: 100 }], hidden: "omitido" } }).doc;
  assert.equal(summary?.hasAccountAllocations, true);
  assert.deepEqual(summary?.accountAllocations, [{ accountPlanId: "irpj", amount: 100 }]);
  assert.equal(Object.hasOwn(summary ?? {}, "hidden"), false);
});

test("inspect por ID mostra somente métricas sanitizadas da nota", () => {
  const message = { id: "inbox_1", localPurchaseId: "purchase_1",
    mobilePurchaseAnalysisResult: { status: "partial", missingFields: ["supplierTaxId"], source: "ocr_plus_openai",
      openaiCalls: 1, usage: [{ stage: "account_fallback", model: "gpt-6-luna", inputTokens: 20,
        outputTokens: 5, durationMs: 100, usageKnown: true, prompt: "private" }] },
    reviewDifference: { fields: { supplierTaxId: "filled", supplierName: "private", privateKey: "PII" }, filledFieldCount: 1,
      changedFieldCount: "private", filledItemCount: 2, removedItemCount: -1, itemCountChanged: false,
      editedItemCount: Number.NaN, rawValue: "private" },
    mobilePurchaseAnalysis: { supplierName: "private" }, attachments: [] };
  const summary = summarizePaymentRead("inspect", { message });
  assert.equal((summary.message?.mobilePurchaseAnalysisResult as { openaiCalls: number }).openaiCalls, 1);
  assert.equal((summary.message?.reviewDifference as { filledFieldCount: number }).filledFieldCount, 1);
  assert.deepEqual((summary.message?.reviewDifference as { fields: object }).fields, { supplierTaxId: "filled" });
  assert.equal((summary.message?.reviewDifference as { changedFieldCount: number | null }).changedFieldCount, null);
  assert.equal((summary.message?.reviewDifference as { removedItemCount: number | null }).removedItemCount, null);
  assert.doesNotMatch(JSON.stringify(summary), /private/);
  assert.doesNotMatch(JSON.stringify(summary), /PII/);
  const find = summarizePaymentRead("find", { messages: [message] });
  assert.equal(Object.hasOwn(find.messages?.[0] ?? {}, "mobilePurchaseAnalysisResult"), false);
  assert.equal(Object.hasOwn(find.messages?.[0] ?? {}, "reviewDifference"), false);
  assert.equal(Object.hasOwn(find.messages?.[0] ?? {}, "localPurchaseId"), false);
});

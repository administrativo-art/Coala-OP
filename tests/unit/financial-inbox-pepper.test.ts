import assert from "node:assert/strict";
import test from "node:test";
import { pepperAmountDocument, pepperAmountIdentityMatches, pepperCase, pepperExpenseMatches, pepperRuleFingerprint, pepperRulesSchema, type PepperRule } from "../../src/features/financial/inbox/pepper-policy";
import { hasPepperDocumentFpp, pepperDocumentComponents, samePepperDocumentBreakdown } from "../../src/features/financial/inbox/pepper-document-components";
import { paymentBarcodeHash } from "../../src/features/financial/inbox/document-identity";
import type { FinancialInboxMessage } from "../../src/features/financial/inbox/types";

const barcode = "10491158171700010004400014406375415900000146798";
const dueDate = "2027-01-05";
const supplierCnpj = "11222333000181";
const today = "2026-12-30";
const linked = {
  provider: "resend", senderDomain: "example.com", senderAuthentication: { status: "pass", method: "dmarc", authenticatedDomain: "example.com", source: "resend" },
  status: "linked", linkedExpenseId: "expense", linkedExpenseInstallmentNumber: 1,
  classification: { documentType: "charge", financeLikely: true, barcode, amountCents: 146798, dueDate,
    competence: "2026-12", billingIdentity: { supplierTaxId: supplierCnpj, customerAccount: "123456" } },
  attachments: [{ archiveStatus: "stored", sha256: "d".repeat(64), extractedHints: { barcode, dueDate, amountCents: 146798, supplierTaxId: supplierCnpj, customerAccount: "123456" } }],
} as FinancialInboxMessage;
const rule: PepperRule = {
  id: "rule", unitId: "unit", supplierEntityId: "supplier", senderDomain: "example.com",
  supplierCnpj, customerAccount: "123456", payer: { entityId: "payer", cnpj: "00000000000191", legalName: "Empresa de teste" },
  accountPlanId: "account", description: "Cobrança de teste", schedulePayment: "due_date", referenceResultCenterId: "center", apportionments: [],
  operations: ["prepare_linked", "link_expense", "reconcile_forecast", "create_expense"],
  maxAmountCents: 150000, validFrom: today, validUntil: dueDate, approvedBy: "finance-admin",
};

test("a cobrança vinculada exige regra e cruza o boleto arquivado com o valor e a data", () => {
  const rules = pepperRulesSchema.parse([rule]);
  assert.equal(pepperCase(linked, today, rules)?.action, "prepare_linked");
  assert.equal(pepperCase(linked, today, rules)?.rule?.id, "rule");
  assert.equal(pepperCase({ ...linked, attachments: [] }, today, rules), null);
  assert.equal(pepperCase({ ...linked, paymentRequestId: "request" }, today, rules), null);
  assert.equal(pepperCase(linked, "2027-01-06", rules), null);
  assert.equal(pepperCase(linked, today, [{ ...rule, customerAccount: "654321" }])?.rule, null);
  assert.equal(pepperCase({ ...linked, senderAuthentication: undefined }, today, rules)?.rule, null);
  const anotherUnit = { ...rule, id: "another", unitId: "another-unit" };
  assert.equal(pepperCase(linked, today, [rule, anotherUnit])?.rule, null);
  assert.equal(pepperCase({ ...linked, unitId: "unit" }, today, [rule, anotherUnit])?.rule?.id, rule.id);
  const checkpointAt = "2026-12-30T08:00:00.000Z";
  const checkpointed: FinancialInboxMessage = { ...linked, updatedAt: checkpointAt, pepperLinkedCheckpoint: {
    action: "link_expense",
    ruleFingerprint: pepperRuleFingerprint(rule),
    expenseId: "expense",
    linkedAt: checkpointAt,
    sourceUpdatedAt: checkpointAt,
    barcodeHash: paymentBarcodeHash(barcode)!,
    confirmedSteps: ["expense_linked"],
  } };
  assert.equal(pepperCase(checkpointed, today, [rule])?.rule?.id, rule.id);
  assert.equal(pepperCase(checkpointed, today, [rule, anotherUnit])?.rule, null);
});

test("a regra recusa duplicidade e rateio que não soma 100%", () => {
  assert.equal(pepperRulesSchema.safeParse([rule, { ...rule, id: "copy" }]).success, false);
  assert.equal(pepperRulesSchema.safeParse([{ ...rule, apportionments: [
    { resultCenterId: "A", percentageBasisPoints: 3000 },
    { resultCenterId: "B", percentageBasisPoints: 6000 },
  ] }]).success, false);
});

test("a revisão de valor seleciona um único PDF da cobrança com a mesma evidência", () => {
  const pdf = { ...linked.attachments[0]!, contentType: "application/pdf", size: 500,
    storagePath: "financial-inbox/workspace/charge/attachments/boleto.pdf" };
  const message = { ...linked, id: "charge", workspaceId: "workspace", attachments: [pdf] };
  assert.deepEqual(pepperAmountDocument(message), { storagePath: pdf.storagePath, sha256: pdf.sha256, text: "", needsTextVerification: false, equivalents: [] });
  assert.equal(pepperAmountDocument({ ...message, attachments: [pdf, pdf] }), null);
  assert.equal(pepperAmountDocument({ ...message, attachments: [{ ...pdf, storagePath: pdf.storagePath.replace("/workspace/", "/other/") }] }), null);
  assert.equal(pepperAmountDocument({ ...message, attachments: [{ ...pdf, extractedHints: { ...pdf.extractedHints!, amountCents: 123 } }] }), null);
  const linkedPdf = { ...pdf, sourceType: "link" as const, sourceFingerprint: "e".repeat(64),
    storagePath: "financial-inbox/workspace/charge/linked/boleto.pdf", extractionStatus: "extracted" as const,
    extractedHints: { ...pdf.extractedHints!, documentText: barcode, confidence: "high" as const } };
  const updatedPdf = { ...linkedPdf, sha256: "a".repeat(64),
    storagePath: "financial-inbox/workspace/charge/linked/boleto-v2.pdf" };
  assert.deepEqual(pepperAmountDocument({ ...message, attachments: [linkedPdf, updatedPdf] }), {
    storagePath: linkedPdf.storagePath, sha256: linkedPdf.sha256, text: barcode, needsTextVerification: false, equivalents: [{ storagePath: updatedPdf.storagePath, sha256: updatedPdf.sha256, text: barcode }],
  });
  const conflict = { ...updatedPdf, extractedHints: { ...updatedPdf.extractedHints, dueDate: "2027-01-06" } };
  assert.equal(pepperAmountDocument({ ...message, attachments: [linkedPdf, conflict] }), null);
  assert.equal(pepperCase({ ...message, attachments: [linkedPdf, updatedPdf] }, today, [rule])?.action, "prepare_linked");
  assert.equal(pepperCase({ ...message, attachments: [linkedPdf, conflict] }, today, [rule]), null);
});

test("a série sem conta exige uma referência inequívoca do documento", () => {
  const configured: PepperRule = { ...rule, operations: ["reconcile_forecast"], customerAccount: null,
    amountReview: { seriesKey: "teste:loja", fixedAccountPlanId: "account", variableAccountPlanId: "energy", maxDifferenceCents: 10_000,
      identityAnchor: { kind: "unit_on_document", text: "Quiosque Sintético A12" } } };
  assert.equal(pepperRulesSchema.safeParse([configured]).success, true);
  assert.equal(pepperAmountIdentityMatches("Endereço: Quiosque Sintetico A12", configured), true);
  assert.equal(pepperAmountIdentityMatches("Endereço: Quiosque Sintetico A123", configured), false);
  assert.equal(pepperAmountIdentityMatches("Apenas o nome do fornecedor", configured), false);
});

test("previsão inequívoca é conciliável e ambiguidade nunca cria despesa", () => {
  const pending = { ...linked, status: "suggestion_available", linkedExpenseId: null,
    existingExpenseSuggestion: { status: "not_found" },
    provisionSuggestion: { status: "suggested", confidence: "high", provisionExpenseId: "forecast",
      provisionedAmountCents: 146798, billingIdentity: linked.classification.billingIdentity },
  } as FinancialInboxMessage;
  assert.equal(pepperCase(pending, today, [rule])?.action, "reconcile_forecast");
  const newCharge = { ...pending, provisionSuggestion: { status: "not_found" },
    creationSuggestion: { status: "suggested", missingFields: [] } } as unknown as FinancialInboxMessage;
  assert.equal(pepperCase(newCharge, today, [rule])?.action, "create_expense");
  const ambiguous = { ...newCharge, existingExpenseSuggestion: { status: "ambiguous" } } as unknown as FinancialInboxMessage;
  assert.equal(pepperCase(ambiguous, today, [rule]), null);
});

test("o registro precisa coincidir nos centros, valores e percentuais já aprovados", () => {
  const scoped = { ...rule, apportionments: [
    { resultCenterId: "A", percentageBasisPoints: 3334 }, { resultCenterId: "B", percentageBasisPoints: 6666 },
  ] };
  const candidate = pepperCase(linked, today, [scoped])!;
  const expense = { unitId: "unit", supplierId: "supplier", accountPlan: "account", referenceResultCenterId: "center",
    competenceMonth: "2026-12", dueDate, totalValue: 1467.98, status: "pending",
    installments: [{ number: 1, value: 1467.98, status: "pending" }],
    apportionments: [{ resultCenterId: "A", percentage: 33.34 }, { resultCenterId: "B", percentage: 66.66 }],
  };
  assert.equal(pepperExpenseMatches(expense, scoped, candidate, "pending"), true);
  assert.equal(pepperExpenseMatches({ ...expense, unitId: "other" }, scoped, candidate, "pending"), false);
  assert.equal(pepperExpenseMatches({ ...expense, paymentRequestId: "order" }, scoped, candidate, "pending"), false);
  assert.equal(pepperExpenseMatches({ ...expense, apportionments: [
    { resultCenterId: "A", percentage: 50 }, { resultCenterId: "B", percentage: 50 },
  ] }, scoped, candidate, "pending"), false);
});

test("a composição do boleto coincide entre as vias Demonstrativo e Referência", () => {
  const policy = {
    fixedAliases: ["COND"], variableAliases: ["ENERG"],
    additional: [{ label: "Fundo de Propaganda", aliases: ["TAXA FPP"], cents: 5000, accountPlanId: "publicidade" }],
  };
  const items = "COND. ÁREA COMUM DO MÊS 12/2026. COND. 500,00; ENERG. 971,10; CONSUMO 753; TARIFA 1,172406; TAXA FPP 50,00.";
  const main = "Demonstrativo: REF. AO " + items;
  const alternative = "VALOR DO DOCUMENTO: R$ 1.521,10. REFERÊNCIA: AO " + items;
  const lines = [
    { label: "COND", cents: 50000 }, { label: "ENERG", cents: 97110 }, { label: "TAXA FPP", cents: 5000 },
  ];
  const verified = { model: "gpt-6.3-astra", lines };

  assert.deepEqual(pepperDocumentComponents(alternative, 152110, policy), lines);
  assert.equal(hasPepperDocumentFpp(alternative), true);
  assert.equal(hasPepperDocumentFpp("Instruções ao pagador. TAXA FUNDO DE\nPROPAGAN-\nDA"), true);
  assert.equal(hasPepperDocumentFpp("Taxa F.\nP.P. 50,00"), true);
  assert.equal(hasPepperDocumentFpp("Demonstrativo: Condomínio 550,00; Energia 971,10. Instruções: Fundo de Propagan\nda"), true);
  assert.equal(hasPepperDocumentFpp("Demonstrativo: Condomínio 550,00; Energia 971,10."), false);
  assert.equal(samePepperDocumentBreakdown(main, 152110, policy, verified, [alternative]), true);
  const divergent = alternative.replace("500,00", "550,00").replace("TAXA FPP 50,00.", "");
  assert.equal(samePepperDocumentBreakdown(main, 152110, policy, verified, [divergent]), false);
  assert.equal(pepperDocumentComponents("REFERÊNCIA: AO " + items, 152110, policy), null);
});

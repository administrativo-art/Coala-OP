import assert from "node:assert/strict";
import test from "node:test";
import { occurrencePlanSchema, occurrenceReceipt, resolveOccurrence, type OccurrenceCatalog } from "../../src/features/financial/cash-audit/occurrence";
import { parseMobilePurchaseOcr } from "../../src/features/financial/inbox/mobile-ocr";

const text = "EMITENTE\nFornecedor Teste\nCNPJ 11.222.333/0001-81\nDESTINATÁRIO\nCNPJ 11.222.333/0002-62\n05/12/2026\nCaixa limão Marca Nova 2 CX 5,00 10,00\nTOTAL 10,00";
const receipt = parseMobilePurchaseOcr(text)!;
const recipient = "11222333000262";
const catalog: OccurrenceCatalog = { accounts: [{ id: "a-stock", name: "Compra de insumos", kind: "stock_purchase" },
  { id: "a-expense", name: "Transporte", kind: "direct_expense" }], centers: [{ id: "c-unit", name: "Centro exclusivo" }],
  recipientTaxId: recipient,
  lines: [{ line: 0, productId: "p-new", productName: "Caixa limão", quantityUnit: "Caixa", countQuantity: 2, multiplier: 1 }] };
const purchase = occurrencePlanSchema.parse({ kind: "stock_purchase", accountPlanId: "a-stock", resultCenterId: "c-unit",
  items: [{ receiptLine: 0, productId: "p-new", quantityUnit: "Caixa", countQuantity: 2 }] });

test("a plan cannot replace CNPJ, date, amount, or lines established by original OCR", () => {
  const parties = occurrenceReceipt(receipt, receipt, text, "2026-12-05");
  assert.equal(parties?.recipientTaxId, recipient);
  assert.equal(occurrenceReceipt(receipt, receipt, text, "2026-12-20"), null);
  assert.equal(occurrenceReceipt({ ...receipt, supplierTaxId: recipient }, receipt, text, "2026-12-05"), null);
  assert.equal(occurrenceReceipt({ ...receipt, amountCents: 2000 }, receipt, text, "2026-12-05"), null);
  assert.equal(occurrenceReceipt(receipt, null, text, "2026-12-05"), null);
  assert.equal(occurrencePlanSchema.safeParse({ ...purchase, supplierTaxId: recipient, approvedBy: "someone" }).success, false);
});

test("the occurrence rejects stock without exact identity, quantity, UOM, and a unique candidate", () => {
  assert.ok(resolveOccurrence(purchase, catalog, receipt, recipient));
  for (const line of [{ productId: "p-forged" }, { quantityUnit: "UN" }, { countQuantity: 5 }, { receiptLine: 15 }]) {
    assert.equal(resolveOccurrence({ ...purchase, items: [{ ...purchase.items[0], ...line }] }, catalog, receipt, recipient), null);
  }
  assert.equal(resolveOccurrence(purchase, { ...catalog, lines: [] }, receipt, recipient), null);
  assert.equal(resolveOccurrence(purchase, { ...catalog, lines: [...catalog.lines, { ...catalog.lines[0], productId: "p-ambiguous" }] }, receipt, recipient), null);
  assert.equal(resolveOccurrence(purchase, catalog, receipt, "12345678000195"), null);
  assert.equal(resolveOccurrence(purchase, catalog, receipt, null), null);
  assert.equal(resolveOccurrence(purchase, { ...catalog, recipientTaxId: null }, receipt, recipient), null);
  assert.equal(occurrenceReceipt(receipt, receipt, text.replace("11.222.333/0002-62", "sem cadastro"), "2026-12-05"), null);
  assert.equal(resolveOccurrence({ ...purchase, accountPlanId: "a-expense" }, catalog, receipt, recipient), null);
  assert.equal(resolveOccurrence({ ...purchase, resultCenterId: "c-other-unit" }, catalog, receipt, recipient), null);
});

test("a direct expense plan has no occurrence authority even with an active account and a service label", () => {
  const direct = occurrencePlanSchema.parse({ kind: "direct_expense", accountPlanId: "a-expense", resultCenterId: "c-unit", items: [] });
  const transport = { ...receipt, items: [{ ...receipt.items[0], description: "Transporte urbano", unit: "un" }] };
  assert.equal(resolveOccurrence(direct, { ...catalog, lines: [] }, transport, recipient), null);
  assert.equal(resolveOccurrence(direct, catalog, receipt, recipient), null);
});

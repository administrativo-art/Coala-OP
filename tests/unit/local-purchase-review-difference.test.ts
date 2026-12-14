import assert from "node:assert/strict";
import test from "node:test";
import { localPurchaseReviewDifference } from "../../src/features/purchasing/local-purchase";
import type { MobilePurchaseAnalysis } from "../../src/features/financial/inbox/mobile-upload";

test("review metadata separates missing fields from corrected suggestions without storing values", () => {
  const analysis = { supplierName: "Fornecedor", supplierTaxId: null, purchaseDate: "2026-12-14",
    amountCents: 123456, suggestedAccountId: "account_1", items: [] } as unknown as MobilePurchaseAnalysis;
  const confirmed = { supplierName: "Fornecedor", supplierTaxId: "12.345.678/0001-90", purchaseDate: "2026-12-14",
    totalCents: 123456, accountPlanId: "account_2", items: [] };
  const result = localPurchaseReviewDifference(analysis, confirmed);
  assert.equal(result?.fields.supplierTaxId, "filled");
  assert.equal(result?.fields.accountPlanId, "changed");
  assert.equal(result?.fields.totalCents, "unchanged");
  assert.equal(result?.filledFieldCount, 1);
  assert.equal(result?.changedFieldCount, 1);
  assert.doesNotMatch(JSON.stringify(result), /123456|Fornecedor|account_2|12345678000190/);
  assert.equal(localPurchaseReviewDifference(null, confirmed), null);
});

test("review ignores unit aliases, formatting and order while separating added and edited items", () => {
  const source = { supplierName: "  FORNECEDOR  ", supplierTaxId: "12.345.678/0001-90", purchaseDate: "2026-12-14",
    amountCents: 100000, suggestedAccountId: "a1", items: [
      { description: "  CAFÉ   TORRADO ", quantity: 2, unit: "UN", unitPriceCents: 25000, totalCents: 50000 },
      { description: "AÇÚCAR", quantity: 1, unit: "KG", unitPriceCents: 50000, totalCents: 50000 },
    ] } as unknown as MobilePurchaseAnalysis;
  const confirmed = { supplierName: "Fornecedor", supplierTaxId: "12345678000190", purchaseDate: "2026-12-14",
    totalCents: 100000, accountPlanId: "a1", items: [
      { description: "açúcar", quantity: 1, unit: "kg", unitPriceCents: 50000, totalCents: 50000 },
      { description: "café torrado", quantity: 2, unit: "UNIDADE", unitPriceCents: 25000, totalCents: 50000 },
    ] };
  const same = localPurchaseReviewDifference(source, confirmed);
  assert.equal(same?.changedFieldCount, 0);
  assert.equal(same?.editedItemCount, 0);
  assert.equal(same?.filledItemCount, 0);
  assert.equal(same?.removedItemCount, 0);
  const differentUnit = localPurchaseReviewDifference(source, { ...confirmed, items: [
    { ...confirmed.items[0]!, unit: "UN" }, confirmed.items[1]!,
  ] });
  assert.equal(differentUnit?.editedItemCount, 1, "KG and UN are different dimensions");
  assert.equal(differentUnit?.filledItemCount, 0);
  const added = { description: "leite", quantity: 1, unit: "L", unitPriceCents: 10000, totalCents: 10000 };
  const oneSuggested = { ...source, items: source.items.slice(0, 1) };
  const oneAdded = localPurchaseReviewDifference(oneSuggested, { ...confirmed, items: [confirmed.items[1]!, added] });
  assert.equal(oneAdded?.filledItemCount, 1);
  assert.equal(oneAdded?.editedItemCount, 0);
  assert.equal(oneAdded?.removedItemCount, 0);
  const twoAdded = localPurchaseReviewDifference({ ...source, items: [] }, { ...confirmed, items: [confirmed.items[1]!, added] });
  assert.equal(twoAdded?.filledItemCount, 2);
  assert.equal(twoAdded?.editedItemCount, 0);
  const removed = localPurchaseReviewDifference(source, { ...confirmed, items: [confirmed.items[1]!] });
  assert.equal(removed?.removedItemCount, 1);
  assert.equal(removed?.editedItemCount, 0);
});

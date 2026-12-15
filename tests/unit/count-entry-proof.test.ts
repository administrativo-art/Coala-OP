import { strict as assert } from "node:assert";
import { test } from "node:test";
import { countEntryProof, uniqueMatchingCountEntry } from "../../src/features/stock-count/count-entry-proof";

const measurement = { version: 2, mode: "package", category: "Unidade", unit: "un", factor: 1, productId: "p1" } as const;
const session = { id: "s1", status: "completed", operationalDate: "2026-12-14", kioskId: "u1", quantityContractVersion: 2, items: [
  { lotId: "l1", productId: "p1", displayUnit: "un", measurement, physicalLots: [{ lotId: "l1" }], adjustments: [{ id: "a1", quantity: 2, movementId: "m1" }] },
] };
const movement = { id: "m1", sourceType: "stock_count", sourceId: "s1", type: "ENTRADA_CORRECAO", toKioskId: "u1",
  operationalDate: "2026-12-14", productId: "p1", lotId: "l1", quantityChange: 2, quantityUnit: "un",
  quantityBasis: { kind: "lot_quantity", numerator: 1, denominator: 1, countingUnitKind: "package" }, sourceAdjustmentId: "a1", countingMeasurement: measurement, countingQuantity: 2, countingGroupEntryId: "a1", countingGroupQuantity: 2 } as const;

test("a completed positive count entry preserves its original operational day", () => {
  const proof = countEntryProof(session, movement);
  assert.equal(proof?.movementId, "m1");
  assert.equal(proof?.operationalDate, "2026-12-14");
  assert.equal(uniqueMatchingCountEntry([proof!], { operationalDate: "2026-12-14", unitId: "u1", productId: "p1", quantity: 2, quantityUnit: "un" })?.movementId, "m1");
});

test("missing, legacy, multiple and differing proof cannot be linked", () => {
  assert.equal(countEntryProof({ ...session, status: "pending_review" }, movement), null);
  assert.equal(countEntryProof({ ...session, operationalDate: undefined }, movement), null);
  assert.equal(countEntryProof(session, { ...movement, type: "SAIDA_CORRECAO" }), null);
  assert.equal(countEntryProof(session, { ...movement, quantityUnit: "kg" }), null);
  assert.equal(countEntryProof(session, { ...movement, quantityChange: 3 }), null);
  assert.equal(countEntryProof(session, { ...movement, toKioskId: "u2" }), null);
  assert.equal(countEntryProof({ ...session, items: [{ ...session.items[0], measurement: { ...measurement, mode: "base" } }] }, movement), null);
  assert.equal(countEntryProof({ ...session, quantityContractVersion: undefined }, movement), null);
  assert.equal(countEntryProof(session, { ...movement, countingGroupQuantity: 4 }), null);
  assert.equal(countEntryProof(session, { ...movement, lotId: "other" }), null);
  const proof = countEntryProof(session, movement)!;
  assert.equal(uniqueMatchingCountEntry([proof, { ...proof, movementId: "m2" }], { operationalDate: "2026-12-14", unitId: "u1", productId: "p1", quantity: 2, quantityUnit: "un" }), null);
});

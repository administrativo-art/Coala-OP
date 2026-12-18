import assert from "node:assert/strict";
import test from "node:test";
import { cashSupplyMovementFingerprint, classifyAutomaticCashFund, cashSupplyReservations, financeExpectedCentsForLine, financeReportedCentsForLine } from "../../src/features/financial/cash-closures/supply-classification";
import { selectChangeSupplyEvidence, type WithdrawalSource } from "../../src/features/financial/cash-closures/withdrawal-classification";
import type { CashClosureCashMovement, CashClosureLine, CashSupplyClassification } from "../../src/features/financial/cash-closures/types";
const date = "2026-11-28", now = "2026-12-14T12:00:00Z";
const movement = (id: string, time = "16:00:00", amountCents = 4000): CashClosureCashMovement => ({ id, identitySource: "provider", kind: "supply", amountCents,
  date, occurredAt: `${date}T${time}`, operatorId: "42", terminalId: "A", paymentMethodId: "0", paymentMethodName: null, isCash: false, cancelled: false });
const classify = (movements: CashClosureCashMovement[], existing?: CashSupplyClassification[], reservations?: ReturnType<typeof cashSupplyReservations>) =>
  classifyAutomaticCashFund({ workspaceId: "coala", date, operatorId: "42", now, movements, existing, reservations });

test("automatic fund is one provider40 with rule provenance and no fabricated human, deducted once", () => {
  const movements = [movement("fund")], classifications = classify(movements);
  assert.equal(classifications.length, 1); assert.equal(classifications[0].source, "automatic_fund"); assert.equal(classifications[0].classifiedBy, null);
  const line = { date, expectedCents: 13200, reportedCents: 12000, countedCents: 8100, metadata: { cashMovements: movements, supplyClassifications: classifications } };
  assert.equal(financeExpectedCentsForLine(line), 9200); assert.equal(financeReportedCentsForLine(line), 8000); assert.equal(line.countedCents, 8100);
  assert.deepEqual(classify(movements, classifications), classifications);
});
test("two40 elect first by timestamp/id once across terminals and reordered responses", () => {
  const first = movement("a"), later = { ...movement("b", "17:00:00"), terminalId: "B" };
  assert.deepEqual(classify([later, first]), classify([first, later])); assert.equal(classify([later, first])[0].movementId, "a");
  assert.equal(classify([later, first]).length, 1);
});
test("valid manual fund of any amount wins; cutoff, cancellation, unproven identity and fingerprint changes are conservative", () => {
  const manualMovement = movement("manual", "15:00:00", 6000), manual: CashSupplyClassification = { movementId: "manual", movementFingerprint: cashSupplyMovementFingerprint(manualMovement), kind: "cash_fund", classifiedAt: now, classifiedBy: "human", classifiedByName: "Demo" };
  assert.deepEqual(classify([manualMovement, movement("auto")], [manual]), [manual]);
  assert.deepEqual(classify([{ ...movement("x"), cancelled: true }]), []);
  assert.deepEqual(classify([{ ...movement("x"), identitySource: "synthetic" }]), []);
  const old = classify([movement("x")]); assert.deepEqual(classify([movement("x", "16:00:00", 4001)], old), []);
  assert.deepEqual(classifyAutomaticCashFund({ workspaceId: "coala", date: "2026-09-30", operatorId: "42", now, movements: [{ ...movement("x"), date: "2026-09-30" }] }), []);
});
test("explicit consumed change cannot also become fund, while legacy change without IDs remains pending", () => {
  const consumed = movement("change"), free = movement("free", "17:00:00");
  const reservations = cashSupplyReservations([{ active: true, source: { operatorId: "42" }, changeReturnedCents: 4000,
    changeSupplyEvidence: [{ movementId: consumed.id, movementFingerprint: cashSupplyMovementFingerprint(consumed) }] }]);
  assert.equal(classify([consumed, free], undefined, reservations)[0].movementId, "free");
  assert.deepEqual(classify([consumed, free], undefined, cashSupplyReservations([{ active: true, source: { operatorId: "42" }, changeReturnedCents: 4000 }])), []);
});
test("change evidence requires same operator, provider identity, time and unique unconsumed movement; manual fund is protected", () => {
  const source = { sourceId: "source", operatorId: "42", settledOn: date, occurredAt: `${date}T15:30:00` } as WithdrawalSource;
  const before = movement("fund", "15:00:00"), after = movement("change");
  const line = { channel: "cash", date, operatorId: "42", metadata: { cashMovements: [before, after] } } as CashClosureLine;
  const proof = selectChangeSupplyEvidence([line], source, 4000, []); assert.equal(proof?.[0].movementId, "change");
  assert.equal(selectChangeSupplyEvidence([{ ...line, operatorId: "other" }], source, 4000, []), null);
  assert.equal(selectChangeSupplyEvidence([line], source, 4000, [{ source: { sourceId: "other", operatorId: "42" }, active: true, changeReturnedCents: 4000, changeSupplyEvidence: proof! }] as never), null);
  assert.equal(selectChangeSupplyEvidence([{ ...line, metadata: { cashMovements: [before] } }], source, 4000, []), null);
});

test("monthly closure has an ordered index with and without the unit filter", async () => {
  const { readFile } = await import("node:fs/promises");
  const { indexes } = JSON.parse(await readFile(new URL("../../firestore.financial.indexes.json", import.meta.url), "utf8"));
  for (const fields of [
    ["workspaceId", "year", "month", "date"],
    ["workspaceId", "kioskId", "year", "month", "date"],
  ]) {
    assert.ok(indexes.some((index: { collectionGroup: string; queryScope: string; fields: unknown }) =>
      index.collectionGroup === "cashClosures" && index.queryScope === "COLLECTION"
      && JSON.stringify(index.fields) === JSON.stringify(fields.map(fieldPath =>
        ({ fieldPath, order: fieldPath === "date" ? "DESCENDING" : "ASCENDING" })))));
  }
});

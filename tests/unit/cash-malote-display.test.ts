import assert from "node:assert/strict";
import test from "node:test";
import { buildCashClosureFromPdv } from "../../src/features/financial/cash-closures/build-cash-closure";
import { mergeBuiltClosureForPersistence, normalizeCashClosureWithLines } from "../../src/features/financial/cash-closures/persistence";
import { cashClosureLineDisplay, summarizeCashClosureLines } from "../../src/features/financial/cash-closures/line-summary";
import { cashSupplyMovementFingerprint } from "../../src/features/financial/cash-closures/supply-classification";
import type { CashClosureLine } from "../../src/features/financial/cash-closures/types";

const date = "2026-11-28", now = "2026-12-12T20:00:00Z";
function lineFor(operatorId = "42", expected = 13200, reported: number | null = 12000, fund = 4000, counted = 8100) {
  const movement = { id: `fund-${operatorId}`, kind: "supply" as const, amountCents: fund, occurredAt: `${date}T15:00:00`, date,
    operatorId, terminalId: "TERM-A", paymentMethodId: "0", paymentMethodName: null, isCash: true, cancelled: false };
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: operatorId, dtrecebimento: `${date}T16:00:00`, valortotal: (expected - fund) / 100,
    formaPgtos: [{ nome: "DINHEIRO", valortotal: (expected - fund) / 100 }] }], {
    workspaceId: "test", kioskId: "unit", kioskName: "Teste", pdvFilialId: "101", date, cashMovements: [movement],
  });
  const data = mergeBuiltClosureForPersistence({ built, now });
  const original: CashClosureLine = { ...data.lines[0], expectedCents: expected, reportedCents: reported, countedCents: counted,
    countedBy: "human-user", countedAt: now, reportedBy: "system:pdv-conference", reportedAt: now,
    nativeConference: { version: 1, fetchedAt: now, expectedCents: expected, reportedCents: reported ?? 0, entries: [] },
    metadata: { ...data.lines[0].metadata, supplyClassifications: [{ movementId: movement.id, movementFingerprint: cashSupplyMovementFingerprint(movement),
      kind: "cash_fund", classifiedAt: now, classifiedBy: "human-user", classifiedByName: "Teste" }] } };
  return normalizeCashClosureWithLines(data.closure, [original]).lines[0];
}

test("native cash displays 92/80/81, preserving gross origins, differences and human authorship", () => {
  const line = lineFor(), before = structuredClone(line);
  const display = cashClosureLineDisplay(line), summary = summarizeCashClosureLines([line]);
  assert.equal(display.expected, 9200); assert.equal(display.reported, 8000); assert.equal(line.countedCents, 8100);
  assert.equal(summary.financeExpected, 9200); assert.equal(summary.financeReported, 8000);
  assert.equal(summary.expected, 13200); assert.equal(summary.reported, 12000); assert.equal(summary.counted, 8100);
  assert.equal(line.differenceCents, -1100); assert.equal(line.reportedDifferenceCents, -1200); assert.equal(line.conferenceDifferenceCents, 100);
  assert.deepEqual(line, before);
});

test("editable legacy keeps the raw input; its cash-fund equivalent is presentation only", () => {
  const line = lineFor(); delete line.nativeConference;
  const display = cashClosureLineDisplay(line, { rawEditable: true });
  assert.equal(display.native, false); assert.equal(display.reported, 12000); assert.equal(display.financeReported, 8000);
  const edited = { ...line, reportedCents: 12100 };
  assert.equal(cashClosureLineDisplay(edited, { rawEditable: true }).reported, 12100);
  assert.equal(summarizeCashClosureLines([edited]).financeReported, 8100);
});

test("read-only legacy uses the same fund-free amount as native and keeps origins untouched", () => {
  const line = lineFor(); delete line.nativeConference;
  const before = structuredClone(line);
  const display = cashClosureLineDisplay(line, { rawEditable: false });
  assert.equal(display.reportedEditable, false); assert.equal(display.expected, 9200); assert.equal(display.reported, 8000);
  assert.equal(cashClosureLineDisplay(line).reported, 8000); // safe default without an edit grant
  assert.equal(summarizeCashClosureLines([line]).financeReported, display.reported);
  assert.equal(line.countedCents, 8100); assert.deepEqual(line, before);
  const native = lineFor();
  assert.equal(cashClosureLineDisplay(native, { rawEditable: true }).reportedEditable, false);
});

test("no classified fund, missing source, null and zero retain distinct meanings", () => {
  const withoutFund = lineFor("42", 13200, 12000, 0);
  assert.equal(cashClosureLineDisplay(withoutFund).expected, 13200); assert.equal(cashClosureLineDisplay(withoutFund).reported, 12000);
  const unclassified = lineFor(); unclassified.metadata.supplyClassifications = [];
  assert.equal(cashClosureLineDisplay(unclassified).expected, 13200);
  const absent = { ...lineFor(), nativeConferenceMissing: true, reportedCents: null };
  assert.equal(cashClosureLineDisplay(absent).expected, null); assert.equal(cashClosureLineDisplay(absent).reported, null);
  const summary = summarizeCashClosureLines([absent]);
  assert.equal(summary.partial, true); assert.equal(summary.knownSourceCount, 0); assert.equal(summary.unreported, 0);
  assert.equal(summary.difference, null); assert.equal(summary.counted, 8100);
  assert.equal(cashClosureLineDisplay(lineFor("42", 13200, null)).reported, null);
  const zero = lineFor("42", 0, 0, 0, 0);
  assert.equal(cashClosureLineDisplay(zero).reported, 0); assert.equal(cashClosureLineDisplay(zero).expected, 0);
  assert.equal(summarizeCashClosureLines([zero]).difference, 0);
});

test("multiple operators sum fund-free values once and retain raw provenance totals", () => {
  const first = lineFor(), second = lineFor("43", 7000, 6500, 2000, 5000);
  const summary = summarizeCashClosureLines([first, second]);
  assert.equal(summary.financeExpected, 14200); assert.equal(summary.financeReported, 12500); assert.equal(summary.counted, 13100);
  assert.equal(summary.expected, 20200); assert.equal(summary.reported, 18500); assert.equal(summary.fundCents, 6000);
  assert.equal(summary.difference, -1100);
});

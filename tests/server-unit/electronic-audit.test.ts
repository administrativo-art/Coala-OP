import assert from "node:assert/strict";
import test from "node:test";
import { electronicChannelAudits } from "../../src/features/financial/cash-closures/electronic-audit.server";
import { stoneCashProof } from "../../src/features/financial/cash-closures/stone-cash-evidence";
import type { CashClosureLine } from "../../src/features/financial/cash-closures/types";
const line = (): CashClosureLine => ({ id: "42_debit_card", operatorId: "42", channel: "debit_card", expectedCents: 5000, countedCents: null, countedBy: null,
  metadata: {}, pdvSales: { version: 1, amountCents: 5000 }, nativeConference: { version: 1, expectedCents: 5000, reportedCents: 0, entries: [] } } as unknown as CashClosureLine);
test("electronic view never fills a count, preserves native zero and absence and treats legacy PDV as unconfirmed", () => {
  const raw = line(); raw.nativeConference!.expectedCents = 0;
  const before = structuredClone(raw), projected = electronicChannelAudits([raw])[0];
  assert.equal(projected.expectedPdvCents, 0); assert.equal(projected.state, "pending"); assert.equal(projected.bankReceived, false); assert.deepEqual(raw, before);
  assert.equal(electronicChannelAudits([{ ...raw, nativeConference: undefined }])[0].expectedPdvCents, null);
  assert.equal(electronicChannelAudits([{ ...raw, countedBy: "system:pdv", countedCents: 0 }])[0].state, "legacy_pdv");
});
test("only persisted current strong proof confirms; invalid and stale evidence is never confirmation and stays untouched", () => {
  const raw = line(); raw.countedCents = 5000; raw.countedBy = "system:stone-cash-proof";
  raw.stoneCountProof = stoneCashProof({ line: raw, evidence: { eligible: true, reason: "complete_individual_gross", pdvFactIds: ["fact"], stoneSaleIds: ["sale"], grossAmountCents: 5000 },
    reviewId: "review", reviewRevision: 1, reviewFingerprint: "review-fp", pdvFactsFingerprint: "facts-fp", pdvAttributionFingerprint: "attr-fp", mappingFingerprint: "mapping-fp", now: "2026-12-14T12:00:00Z" });
  assert.equal(electronicChannelAudits([raw])[0].state, "confirmed"); assert.equal(raw.nativeConference!.reportedCents, 0);
  for (const changed of [{ ...raw, countedCents: 4000 }, { ...raw, stoneCountProof: { ...raw.stoneCountProof, evidenceHash: "forged" } },
    { ...raw, stoneCountProof: { ...raw.stoneCountProof, nativeFingerprint: "changed" } }, { ...raw, stoneCountProof: { ...raw.stoneCountProof, pdvFactIds: [] } }]) {
    const before = structuredClone(changed); assert.equal(electronicChannelAudits([changed])[0].state, "pending"); assert.deepEqual(changed, before);
  }
  const stale = { ...raw, stoneCountProof: { ...raw.stoneCountProof, status: "stale" as const, staleReason: "stone_evidence_changed" as const } };
  assert.equal(electronicChannelAudits([stale])[0].state, "stone_stale");
  assert.equal(electronicChannelAudits([{ ...stale, stoneCountProof: { ...stale.stoneCountProof, staleReason: "manual_count" } }])[0].state, "pending");
});

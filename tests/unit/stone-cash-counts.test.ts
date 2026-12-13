import assert from "node:assert/strict";
import test from "node:test";
import { buildCashClosureFromPdv } from "../../src/features/financial/cash-closures/build-cash-closure";
import { mergeBuiltClosureForPersistence, normalizeCashClosureWithLines, recalculateCountedLine } from "../../src/features/financial/cash-closures/persistence";
import { buildCashClosureOperators } from "../../src/features/financial/cash-closures/operators";
import { applyNativeConference, missingNativeConference } from "../../src/features/financial/cash-closures/native-conference";
import { attributeStoneCashPdv, stoneCashChannelEvidence } from "../../src/features/financial/cash-closures/stone-cash-evidence";
import { prepareStoneCashDay } from "../../src/features/financial/cash-closures/stone-cash-day";
import { STONE_COUNT_ACTOR, stoneProofIsCurrent } from "../../src/features/financial/cash-closures/stone-count-proof";
import { suggestSalesReconciliationCases } from "../../src/features/financial/sales-reconciliation/matching";
import { buildDailySalesReviewTransition } from "../../src/features/financial/sales-reconciliation/review-state";
import type { DailySalesResult } from "../../src/features/financial/sales-reconciliation/query";
import type { PixRefundCheck } from "../../src/lib/integrations/stone/pix-refunds";
import { cashCountOrigin } from "../../src/features/financial/cash-closures/stone-count-origin";
import { saveCashClosureDraftSchema } from "../../src/features/financial/cash-closures/schemas";

const date = "2026-11-28", now = "2026-12-12T20:00:00Z";
function fixture(channel: "debit_card" | "pix" = "debit_card") {
  const scope = { workspaceId: "test", kioskId: "unit-a", stoneCode: "123", referenceDate: date };
  const raw = [{ codcupom: "1", usuariorecebimento_id: "42", terminal_id: "TERM-1", dtrecebimento: `${date}T16:00:00`, valortotal: "10.00",
    formaPgtos: [{ nome: channel === "pix" ? "PIX STONE" : "CARTAO DEBITO", valortotal: "10.00", detalhes: [{ nsu: "stone-1", subadquirente: "STONE" }] }] }];
  const attribution = attributeStoneCashPdv(raw, scope);
  const stoneSales = attribution.facts.map(fact => ({ ...fact, id: "stone-1", source: "stone" as const, status: "approved" as const,
    identifiers: channel === "pix" ? { providerTransactionId: "e2e-1", providerEventId: "stone-1" } : fact.identifiers }));
  const result: DailySalesResult = { scope, stoneFileId: "file-1", coverage: "partial", bankReceiptConfirmed: false,
    pdvFacts: attribution.facts, stoneSales, uncomparedPdvFacts: [], issues: [], stoneEvents: [], limitations: [],
    cases: suggestSalesReconciliationCases({ pdvFacts: attribution.facts, stoneSales }),
    pix: { status: "available", coverage: "complete", excludedCount: 0, fileId: "pix-1" },
    mappingId: "mapping-1", accountId: "account-1", pdvFilialId: "101", collectedAt: now };
  const built = buildCashClosureFromPdv(raw, { workspaceId: scope.workspaceId, kioskId: scope.kioskId,
    kioskName: "Demo", pdvFilialId: "101", date });
  const current = mergeBuiltClosureForPersistence({ built, existingClosure: null, now });
  const operators = buildCashClosureOperators({ closure: current.closure, lines: current.lines, now }).operators;
  const native = [{ codigo: 900, codloja: 101, codusuario: 42, terminal_id: "TERM-1", dt_inicial: `${date}T10:00:00`, dt_final: `${date}T22:00:00`,
    itens: [{ codformapgto: 2, descricaoformapgto: channel === "pix" ? "PIX STONE" : "CARTAO DEBITO", valorinformado: 0, valorpdv: 10, diferenca: -10 }] }];
  const review = buildDailySalesReviewTransition({ result, actorId: "demo-user", now }).next!;
  const input = { current: { closure: current.closure, lines: current.lines, operators }, result, attribution,
    rawNative: native, review, mappingFingerprint: "mapping-hash", refundChecks: new Map<string, PixRefundCheck>(), now };
  return { raw, built, input, prepare: () => prepareStoneCashDay(input) };
}

test("proves an entire HIGH individual channel against native gross, retaining official declared zero", () => {
  const f = fixture(), prepared = f.prepare();
  assert.equal(prepared.targets.length, 1);
  assert.equal(prepared.targets[0].proof.grossAmountCents, 1000);
  assert.equal(prepared.targets[0].line.reportedCents, 0);
  assert.equal(prepared.preview.bankReceiptConfirmed, false);
  assert.equal(prepared.targets[0].proof.operatorNamespace, "pdvlegal.usuariopdv");
  assert.deepEqual(prepared.targets[0].proof.pdvFactIds, ['["1",0]']);
});

test("never allocates medium multiset, missing, duplicate or mismatched evidence", () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { f.input.result.cases[0].matchBasis = "daily_amount_multiset"; f.input.result.cases[0].confidence = "medium"; },
    (f: ReturnType<typeof fixture>) => { f.input.result.cases = []; },
    (f: ReturnType<typeof fixture>) => { f.input.result.stoneSales.push(f.input.result.stoneSales[0]); },
    (f: ReturnType<typeof fixture>) => { f.input.rawNative[0].itens[0].valorpdv = 11; },
    (f: ReturnType<typeof fixture>) => { f.input.result.cases[0].kind = "status_mismatch"; },
  ]) { const f = fixture(); change(f); assert.equal(f.prepare().targets.length, 0); }
});

test("same raw attribution rejects missing, conflicting aliases, duplicate coupons and cross-unit facts", () => {
  const f = fixture();
  assert.equal(attributeStoneCashPdv([{ ...f.raw[0], usuariorecebimento_id: undefined }], f.input.result.scope).operatorByFact.get('["1",0]'), null);
  assert.equal(attributeStoneCashPdv([{ ...f.raw[0], UsuarioRecebimento_Id: "43" }], f.input.result.scope).operatorByFact.get('["1",0]'), null);
  assert.equal(attributeStoneCashPdv([f.raw[0], f.raw[0]], f.input.result.scope).facts.length, 0);
  f.input.result.stoneSales[0].kioskId = "other";
  assert.equal(f.prepare().targets.length, 0);
});

test("fresh facts cannot certify a different saved review or imported aggregate", () => {
  const f = fixture();
  f.input.review.sourceFingerprint = "older-review";
  assert.equal(f.prepare().preview.rows[0].reason, "requires_review_collection");
  assert.equal(f.prepare().targets.length, 0);
  assert.equal(f.input.current.lines[0].pdvSales?.amountCents, 1000);
});

test("source issues assigned to another operator do not blanket block an independent complete channel", () => {
  const f = fixture();
  f.input.result.pdvFacts.push({ ...f.input.result.pdvFacts[0], id: "other-fact", couponId: "2", channel: "credit_card", identifiers: { providerTransactionId: "bad-2" } });
  f.input.attribution.facts = f.input.result.pdvFacts;
  const raw = [...f.raw, { ...f.raw[0], codcupom: "2", usuariorecebimento_id: "43",
    formaPgtos: [{ nome: "CARTAO CREDITO", valortotal: "10.00", detalhes: [{ nsu: "bad-2", subadquirente: "STONE" }] }] }];
  f.input.attribution = attributeStoneCashPdv(raw, f.input.result.scope);
  f.input.result.pdvFacts = f.input.attribution.facts;
  f.input.result.issues = [{ source: "stone", reference: JSON.stringify(["file-1", "bad-2"]), reason: "chargeback_event" }];
  // Update the saved source revision as the real review collector would.
  f.input.review = buildDailySalesReviewTransition({ result: f.input.result, actorId: "demo", now }).next!;
  assert.equal(f.prepare().targets.length, 1);
  f.input.result.issues[0].reference = '["file-1","unknown"]';
  assert.equal(f.prepare().targets.length, 0);
});

test("human count including explicit zero and canonical approved operators are preserved", () => {
  for (const count of [0, 8100]) {
    const f = fixture();
    f.input.current.lines[0] = recalculateCountedLine(f.input.current.lines[0], count, "Manual", "human", now);
    const before = structuredClone(f.input.current);
    assert.equal(f.prepare().targets.length, 0);
    assert.deepEqual(f.input.current, before);
  }
  const f = fixture(); f.input.current.operators[0].status = "approved";
  assert.equal(f.prepare().preview.rows[0].reason, "approved");
  assert.equal(f.prepare().targets.length, 0);
});

test("native zero and absence do not fabricate proof; cash is always manual", () => {
  const f = fixture(); f.input.rawNative[0].itens[0].valorpdv = 0;
  assert.equal(f.prepare().targets.length, 0);
  f.input.rawNative = [];
  assert.equal(f.prepare().targets.length, 0);
  const line = fixture().prepare().targets[0].line;
  assert.equal(stoneCashChannelEvidence(f.input.result, f.input.attribution, { ...line, channel: "cash" }).reason, "cash_is_manual");
});

test("typed Stone proof survives native and generic merge, becomes pending on source change, and cannot impersonate human", () => {
  const f = fixture(), target = f.prepare().targets[0];
  const counted = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
  assert.equal(stoneProofIsCurrent(counted), true);
  const same = applyNativeConference(counted, target.line.nativeConference!, "2026-12-13T00:00:00Z");
  assert.equal(same.countedCents, 1000); assert.equal(same.countedAt, now); assert.equal(same.countedBy, STONE_COUNT_ACTOR);
  const merged = mergeBuiltClosureForPersistence({ built: f.built, existingClosure: f.input.current.closure, existingLines: [counted], now });
  assert.equal(merged.lines[0].countedCents, 1000); assert.equal(stoneProofIsCurrent(merged.lines[0]), true);
  const changed = applyNativeConference(counted, { ...target.line.nativeConference!, expectedCents: 1100 }, now);
  assert.equal(changed.countedCents, null); assert.equal(changed.stoneCountProof?.status, "stale"); assert.equal(changed.stoneCountProof?.grossAmountCents, 1000);
  const missing = missingNativeConference(counted, now);
  assert.equal(missing.countedCents, null); assert.equal(missing.stoneCountProof?.status, "stale");
  const human = recalculateCountedLine(counted, 999, "Manual", "human", now);
  assert.equal(human.stoneCountProof?.status, "stale"); assert.equal(human.countedBy, "human");
});

test("preview hash is stable for identical automatic replay and proof IDs remain unique", () => {
  const f = fixture(), first = f.prepare(), target = first.targets[0];
  f.input.current.lines[0] = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
  const again = f.prepare();
  assert.equal(again.preview.previewHash, first.preview.previewHash);
  assert.equal(again.preview.rows[0].status, "already_applied");
  assert.equal(again.targets[0].proof.evidenceHash, target.proof.evidenceHash);
});

test("Pix needs a complete validated source and complete clear refund coverage, independent from card issues", () => {
  const f = fixture("pix");
  assert.equal(f.prepare().preview.rows[0].reason, "pix_refunds_unproven");
  f.input.refundChecks.set("e2e-1", { state: "clear", complete: true, events: [], checkedThrough: date });
  assert.equal(f.prepare().targets.length, 1);
  f.input.result.issues = [{ source: "stone", reference: "unknown-card-adverse", reason: "chargeback_event" }];
  f.input.review = buildDailySalesReviewTransition({ result: f.input.result, actorId: "demo", now }).next!;
  assert.equal(f.prepare().targets.length, 1);
  f.input.result.pix.coverage = "partial";
  assert.equal(f.prepare().targets.length, 0);
  f.input.result.pix.coverage = "complete";
  f.input.refundChecks.set("e2e-1", { state: "incomplete", complete: false, events: [], checkedThrough: date });
  assert.equal(f.prepare().targets.length, 0);
});

test("changed coupon projection invalidates automatic count without altering its historical proof", () => {
  const f = fixture(), target = f.prepare().targets[0];
  const counted = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
  const built = structuredClone(f.built);
  built.lines[0].pdvSales = { version: 1, amountCents: 1100 };
  const merged = mergeBuiltClosureForPersistence({ built, existingClosure: f.input.current.closure, existingLines: [counted], now });
  assert.equal(merged.lines[0].countedCents, null);
  assert.equal(merged.lines[0].stoneCountProof?.staleReason, "pdv_projection_changed");
  assert.equal(merged.lines[0].stoneCountProof?.pdvFactsFingerprint, target.proof.pdvFactsFingerprint);
});

test("terminal and exact native window are required; preceding-day or shared-boundary sales are not daily allocation", () => {
  for (const transform of [
    (f: ReturnType<typeof fixture>) => { f.input.attribution.terminalByFact.set('["1",0]', null); },
    (f: ReturnType<typeof fixture>) => { f.input.rawNative[0].terminal_id = "OTHER-TERM"; },
    (f: ReturnType<typeof fixture>) => { f.input.rawNative[0].dt_final = `${date}T15:59:59`; },
    (f: ReturnType<typeof fixture>) => { f.input.rawNative[0].dt_inicial = `${date}T16:00:00.001`; },
  ]) { const f = fixture(); transform(f); assert.equal(f.prepare().targets.length, 0); }
});

test("origin DTO distinguishes valid Stone, stale evidence and human override; PATCH cannot fabricate a proof", () => {
  const f = fixture(), target = f.prepare().targets[0];
  const counted = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
  assert.equal(cashCountOrigin(counted).kind, "stone");
  const human = recalculateCountedLine(counted, 1000, null, "human", now);
  assert.equal(cashCountOrigin(human).kind, "human"); assert.equal(human.stoneCountProof?.status, "stale");
  assert.equal(cashCountOrigin(missingNativeConference(counted, now)).kind, "stone_stale");
  assert.equal(saveCashClosureDraftSchema.safeParse({ lines: [{ id: counted.id, countedCents: 1000, stoneCountProof: target.proof }] }).success, false);
  assert.equal(saveCashClosureDraftSchema.safeParse({ lines: [{ id: counted.id, countedCents: 1000, countedBy: STONE_COUNT_ACTOR }] }).success, false);
  assert.equal(saveCashClosureDraftSchema.safeParse({ lines: [{ id: counted.id, countedCents: 1000, manualOverride: true }] }).success, true);
  f.input.current.lines[0] = recalculateCountedLine(counted, null, null, "human", now);
  assert.equal(f.prepare().targets.length, 0); // explicit manual mode is not silently refilled
});

test("lost evidence invalidates only the open automatic channel and retains its proof history", () => {
  const f = fixture(), first = f.prepare(), target = first.targets[0];
  f.input.current.lines[0] = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
  f.input.current.closure.sourceHash = "unrelated-global-source-change";
  assert.equal(f.prepare().preview.rows[0].status, "already_applied");
  f.input.result.cases[0].kind = "status_mismatch";
  f.input.result.cases[0].reviewStatus = "attention_required";
  f.input.review = buildDailySalesReviewTransition({ result: f.input.result, actorId: "demo", now }).next!;
  const stale = f.prepare();
  assert.equal(stale.targets.length, 0); assert.equal(stale.invalidations.length, 1);
  assert.equal(stale.invalidations[0].countedCents, null);
  assert.equal(stale.invalidations[0].stoneCountProof?.evidenceHash, target.proof.evidenceHash);
  assert.equal(stale.invalidations[0].stoneCountProof?.status, "stale");
  f.input.current.operators[0].status = "approved";
  assert.equal(f.prepare().invalidations.length, 0);
});

test("approved Stone history remains intact on GET normalization and generic source merge, including mixed days", () => {
  for (const parentApproved of [true, false]) {
    const f = fixture(), target = f.prepare().targets[0];
    const line = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
    const closure = { ...f.input.current.closure, status: parentApproved ? "approved" as const : "draft" as const };
    const built = structuredClone(f.built); built.lines[0].pdvSales = { version: 1, amountCents: 1100 };
    const merged = mergeBuiltClosureForPersistence({ built, existingClosure: closure, existingLines: [line], now,
      approvedOperatorIds: new Set(["42"]) });
    assert.deepEqual(merged.lines[0], line);
    assert.equal(normalizeCashClosureWithLines(merged.closure, merged.lines).lines[0].countedCents, 1000);
    assert.equal(merged.lines[0].stoneCountProof?.status, "valid");
    const absent = mergeBuiltClosureForPersistence({ built: { ...built, lines: [] }, existingClosure: closure, existingLines: [line], now,
      approvedOperatorIds: new Set(["42"]) });
    assert.deepEqual(absent.lines[0], line);
  }
  const f = fixture(), target = f.prepare().targets[0];
  const line = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
  const absent = mergeBuiltClosureForPersistence({ built: { ...f.built, lines: [] }, existingClosure: f.input.current.closure, existingLines: [line], now });
  assert.equal(absent.lines[0].countedCents, null); assert.equal(absent.lines[0].stoneCountProof?.status, "stale");
});

test("Stone review: preview hash canonicalizes protected humans and rows despite inverse operator/name/document order", () => {
  const f = fixture(), base = f.input.current.lines[0];
  f.input.current.lines.push(
    { ...base, id: "42_cash", channel: "cash", operatorName: "Zeta", countedCents: 8100, countedBy: "human-a", countedAt: now },
    { ...base, id: "99_cash", channel: "cash", operatorId: "99", operatorName: "Alfa", countedCents: 1000, countedBy: "human-b", countedAt: now },
    { ...base, id: "99_debit_card", operatorId: "99", operatorName: "Alfa", countedCents: 1000, countedBy: "human-b", countedAt: now },
  );
  f.input.current.operators = buildCashClosureOperators({ ...f.input.current, now }).operators;
  const first = f.prepare();
  f.input.current.lines.reverse(); f.input.current.operators.reverse();
  const reordered = f.prepare();
  assert.equal(reordered.preview.previewHash, first.preview.previewHash);
  assert.deepEqual(reordered.preview.rows, first.preview.rows);
  const target = reordered.targets[0];
  f.input.current.lines = f.input.current.lines.map(line => line.id === target.line.id
    ? { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof } : line);
  assert.equal(f.prepare().preview.previewHash, first.preview.previewHash);
});

test("Stone review: validated explicit assumption converts stale proofs to manual_count for changed, identical and null values", () => {
  const target = fixture().prepare().targets[0];
  const line = { ...target.line, countedCents: 1000, countedBy: STONE_COUNT_ACTOR,
    stoneCountProof: { ...target.proof, status: "stale" as const, staleReason: "stone_evidence_changed" as const } };
  for (const value of [999, 1000, null]) {
    const manual = recalculateCountedLine(line, value, null, "human", now, true);
    assert.equal(manual.stoneCountProof?.status, "stale");
    assert.equal(manual.stoneCountProof?.staleReason, "manual_count");
    assert.equal(manual.stoneCountProof?.evidenceHash, target.proof.evidenceHash);
    assert.equal(manual.countedBy, value === null ? null : "human");
  }
  assert.equal(line.stoneCountProof.staleReason, "stone_evidence_changed");
});

test("Stone review: own changed source with stale review remains unproven and explicit manual mode survives refresh", () => {
  const f = fixture(), target = f.prepare().targets[0];
  f.input.current.lines[0] = { ...recalculateCountedLine(target.line, 1000, null, STONE_COUNT_ACTOR, now), stoneCountProof: target.proof };
  f.input.result.cases[0].kind = "status_mismatch";
  f.input.result.cases[0].reviewStatus = "attention_required";
  const oldReview = f.prepare();
  assert.equal(oldReview.targets.length, 0); assert.equal(oldReview.invalidations.length, 0);
  assert.equal(oldReview.preview.rows[0].reason, "requires_review_collection");
  f.input.review = buildDailySalesReviewTransition({ result: f.input.result, actorId: "demo", now }).next!;
  assert.equal(f.prepare().invalidations.length, 1);
  f.input.current.lines[0] = recalculateCountedLine(f.input.current.lines[0], null, null, "human", now, true);
  const manual = f.prepare();
  assert.equal(manual.targets.length, 0); assert.equal(manual.invalidations.length, 0);
  assert.equal(f.input.current.lines[0].stoneCountProof?.staleReason, "manual_count");
});

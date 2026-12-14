import assert from "node:assert/strict";
import test from "node:test";

import { initialMobileUploadReservationDecision, mergeAutomaticMobileReading, mobilePurchaseAnalysisResult, mobileReanalysisCompletionAllowed, mobileReanalysisEligibility, needsAutomaticMobileFallback, type MobilePurchaseAnalysis } from "../../src/features/financial/inbox/mobile-upload";

const item = (description: string, quantity: number, totalCents: number): MobilePurchaseAnalysis["items"][number] => ({ description, quantity, totalCents, unit: "UN", unitPriceCents: Math.round(totalCents / quantity), productId: null, packages: null, aiTreatment: "needs_review", aiConfidence: "low", aiReason: null });
const complete: MobilePurchaseAnalysis = {
  purchaseDocumentKind: "coupon_or_receipt", purchaseDocumentKindConfidence: "medium", fiscalAuthorizationStatus: "unknown", fiscalAuthorizationEvidence: null,
  supplierName: "Mercado Exemplo", supplierTaxId: "11222333000144", purchaseDate: "2026-12-12", amountCents: 1305,
  items: [item("Item A", 2, 500), item("Item B", 1, 205), item("Item C", 2, 600)], confidence: "medium", suggestedAccountId: "account-allowed", payment: null, warnings: [],
};

test("resultado distingue sucesso, parcial, vazio e falha técnica sem inventar data/valor", () => {
  const at = "2026-12-12T12:00:00.000Z";
  assert.equal(mobilePurchaseAnalysisResult(complete, null, 1, at, false, true).status, "success");
  const partial = mobilePurchaseAnalysisResult({ ...complete, purchaseDate: null, suggestedAccountId: null }, null, 1, at, true, true);
  assert.equal(partial.status, "partial");
  assert.deepEqual(partial.missingFields, ["purchaseDate", "suggestedAccountId"]);
  assert.equal(mobilePurchaseAnalysisResult(null, null, 1, at).status, "empty");
  assert.equal(mobilePurchaseAnalysisResult(null, "timeout", 2, at).status, "failed");
  assert.ok(mobilePurchaseAnalysisResult({ ...complete, amountCents: 5000 }, null, 1, at).missingFields.includes("amountCents"), "dinheiro recebido não é total da nota");
});

test("segunda leitura automática só preenche lacunas e preserva leitura válida", () => {
  const primary = { ...complete, purchaseDate: null, suggestedAccountId: null };
  assert.equal(needsAutomaticMobileFallback(primary, 1), true);
  const merged = mergeAutomaticMobileReading(primary, { ...complete, supplierName: "Outro fornecedor", amountCents: 5000, purchaseDate: "2026-12-11" });
  assert.equal(merged?.supplierName, "Mercado Exemplo");
  assert.equal(merged?.amountCents, 1305);
  assert.equal(merged?.purchaseDate, "2026-12-11");
  assert.equal(merged?.suggestedAccountId, "account-allowed");
  assert.equal(needsAutomaticMobileFallback(merged, 1), false);
  assert.equal(needsAutomaticMobileFallback({ ...complete, suggestedAccountId: null }, 0), false);
});

test("visual completa itens parciais do OCR e fornece a primeira leitura fiscal para verificação independente", () => {
  const ocr = { ...complete, items: [item("Item A", 2, 500)], purchaseDocumentKindConfidence: "low" as const,
    purchaseDocumentKind: "coupon_or_receipt" as const, fiscalAuthorizationStatus: "unknown" as const, fiscalAuthorizationEvidence: null };
  const visual = { ...complete, purchaseDocumentKind: "nfce" as const, purchaseDocumentKindConfidence: "high" as const,
    fiscalAuthorizationStatus: "authorized" as const, fiscalAuthorizationEvidence: "Protocolo de Autorização 123456789012345" };
  const merged = mergeAutomaticMobileReading(ocr, visual)!;
  assert.deepEqual(merged.items.map((line) => line.totalCents), [500, 205, 600]);
  assert.equal(merged.amountCents, 1305);
  assert.equal(merged.purchaseDocumentKind, "nfce");
  assert.equal(merged.fiscalAuthorizationStatus, "authorized");
  assert.equal(merged.fiscalAuthorizationEvidence, visual.fiscalAuthorizationEvidence);
  const divergent = mergeAutomaticMobileReading({ ...ocr, items: [item("Item diferente", 2, 500)] }, visual)!;
  assert.equal(divergent.items.length, 1);
  assert.ok(divergent.warnings.some((warning) => warning.includes("divergem")));
});

test("concilia descrição enriquecida e abreviação inequívoca, mantendo multiplicidade e códigos divergentes em revisão", () => {
  const partial = { ...complete, items: [item("Arroz branco", 2, 500)] };
  const enriched = { ...complete, items: [item("Arroz branco 1 kg", 2, 500), item("Açúcar cristal", 1, 205), item("Leite integral", 2, 600)] };
  assert.equal(mergeAutomaticMobileReading(partial, enriched)?.items.length, 3);
  const unitName = { ...enriched, items: [{ ...enriched.items[0]!, unit: "UNIDADE" }, ...enriched.items.slice(1)] };
  assert.equal(mergeAutomaticMobileReading(partial, unitName)?.items.length, 3, "UN e UNIDADE são a mesma unidade, sem converter quantidade");
  for (const [short, long] of [["kg", "quilo"], ["L", "litro"], ["g", "grama"], ["ml", "mililitro"], ["PCT", "pacote"]]) {
    assert.equal(mergeAutomaticMobileReading({ ...partial, items: [{ ...partial.items[0]!, unit: short }] },
      { ...enriched, items: [{ ...enriched.items[0]!, unit: long }, ...enriched.items.slice(1)] })?.items.length, 3);
  }
  for (const other of ["KG", "G"]) {
    assert.equal(mergeAutomaticMobileReading({ ...partial, items: [{ ...partial.items[0]!, unit: "UN" }] },
      { ...enriched, items: [{ ...enriched.items[0]!, unit: other }, ...enriched.items.slice(1)] })?.items.length, 1);
  }
  assert.equal(mergeAutomaticMobileReading({ ...partial, items: [{ ...partial.items[0]!, unit: "KG" }] },
    { ...enriched, items: [{ ...enriched.items[0]!, unit: "G" }, ...enriched.items.slice(1)] })?.items.length, 1);
  assert.equal(mergeAutomaticMobileReading({ ...partial, items: [item("Arroz brc", 2, 500)] }, enriched)?.items.length, 3);
  assert.equal(mergeAutomaticMobileReading({ ...partial, items: [item("Acucar cristal", 1, 205)] }, enriched)?.items.length, 3);
  assert.equal(mergeAutomaticMobileReading({ ...partial, items: [item("7891234567890 Arroz branco", 2, 500)] },
    { ...enriched, items: [item("7891234567891 Arroz branco 1 kg", 2, 500), ...enriched.items.slice(1)] })?.items.length, 1);
  const duplicates = { ...partial, items: [item("Arroz branco", 2, 500), item("Arroz branco", 2, 500)] };
  assert.equal(mergeAutomaticMobileReading(duplicates, { ...enriched, items: [enriched.items[0]!, item("Outro produto", 1, 805)] })?.items.length, 2);
  const ambiguous = { ...enriched, items: [item("Arroz branco 1 kg", 2, 500), item("Arroz branco 5 kg", 2, 500), item("Outro produto", 1, 305)] };
  assert.equal(mergeAutomaticMobileReading(partial, ambiguous)?.items.length, 1);
});

test("reanálise rejeita outro usuário/workspace e descarta conclusão após cancelamento ou confirmação", () => {
  const expected = { workspaceId: "w1", submissionId: "submission", ownerId: "u1" };
  const source = { workspaceId: "w1", provider: "mobile", submissionId: "submission", ownerId: "u1", status: "pending_review", localPurchaseId: null };
  assert.equal(mobileReanalysisEligibility(source, expected), "eligible");
  assert.equal(mobileReanalysisEligibility({ ...source, workspaceId: "w2" }, expected), "not_found");
  assert.equal(mobileReanalysisEligibility({ ...source, ownerId: "u2" }, expected), "forbidden");
  assert.equal(mobileReanalysisEligibility({ ...source, status: "ignored" }, expected), "state");
  const operation = { key: "attempt-1", attempt: 2 };
  assert.equal(mobileReanalysisCompletionAllowed({ status: "pending_review", operation }, operation), true);
  assert.equal(mobileReanalysisCompletionAllowed({ status: "ignored", operation }, operation), false);
  assert.equal(mobileReanalysisCompletionAllowed({ status: "pending_review", localPurchaseId: "purchase", operation }, operation), false);
  assert.equal(mobileReanalysisCompletionAllowed({ status: "pending_review", operation: { key: "attempt-2", attempt: 2 } }, operation), false);
});

test("duas chegadas do upload inicial reservam uma única análise e expiração permite retomada", async () => {
  const now = Date.parse("2026-12-12T12:00:00.000Z");
  let held: { sameIdentity: boolean; status: string; expiresAt: string; generation: number } | null = null;
  let aiCalls = 0;
  const enter = async () => {
    // O bloco síncrono representa a decisão serializada pela transação Firestore.
    const decision = initialMobileUploadReservationDecision(false, held, now);
    if (decision === "reserve") held = { sameIdentity: true, status: "processing", expiresAt: new Date(now + 600_000).toISOString(), generation: 1 };
    if (decision === "reserve") aiCalls++;
    return decision;
  };
  assert.deepEqual(await Promise.all([enter(), enter()]), ["reserve", "processing"]);
  assert.equal(aiCalls, 1);
  assert.equal(initialMobileUploadReservationDecision(false, { ...held!, sameIdentity: false }, now), "conflict");
  assert.equal(initialMobileUploadReservationDecision(false, { ...held!, status: "cancelled" }, now), "cancelled");
  assert.equal(initialMobileUploadReservationDecision(true, held, now), "complete");
  assert.equal(initialMobileUploadReservationDecision(false, held, now + 600_001), "reserve");
});

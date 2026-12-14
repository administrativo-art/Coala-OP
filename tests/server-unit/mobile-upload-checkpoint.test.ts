import assert from "node:assert/strict";
import test from "node:test";
import * as crypto from "node:crypto";
import * as zod from "zod";
import { serverModuleLoader } from "../helpers/load-server-module";
import type { MobilePurchaseAnalysis } from "../../src/features/financial/inbox/mobile-upload";

const analysis: MobilePurchaseAnalysis = {
  purchaseDocumentKind: "coupon_or_receipt", purchaseDocumentKindConfidence: "low", fiscalAuthorizationStatus: "unknown", fiscalAuthorizationEvidence: null,
  supplierName: "Mercado Sintético", supplierTaxId: "11222333000181", purchaseDate: "2026-12-12", amountCents: 1305,
  items: [{ description: "Produto sintético", quantity: 1, unit: "UN", unitPriceCents: 1305, totalCents: 1305,
    productId: null, packages: null, aiTreatment: "needs_review", aiConfidence: "low", aiReason: null }],
  confidence: "low", suggestedAccountId: null, payment: null, warnings: [],
};

test("storage failure after visual reading resumes the same checkpoint without a second model call", async () => {
  const records = new Map<string, Record<string, unknown>>();
  let eventId = 0;
  let aiCalls = 0;
  let storeCalls = 0;
  let visualAnalysis = analysis;
  let fiscalChecks = 0;
  let fiscalAccepted = true;
  let failCheckpointOnce = false;
  const ref = (path: string) => ({
    id: path.split("/").at(-1)!, path,
    get: async () => snapshot(path),
    create: async (value: Record<string, unknown>) => { assert.equal(records.has(path), false); records.set(path, value); },
    collection: (name: string) => ({ doc: (id?: string) => ref(`${path}/${name}/${id ?? ++eventId}`) }),
  });
  const snapshot = (path: string) => {
    const data = records.get(path);
    return { id: path.split("/").at(-1)!, exists: Boolean(data), data: () => data,
      get: (key: string) => key.split(".").reduce<unknown>((value, part) => value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined, data) };
  };
  const db = {
    collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
    runTransaction: async <T>(run: (transaction: {
      get: (reference: { path: string }) => Promise<ReturnType<typeof snapshot>>;
      create: (reference: { path: string }, value: Record<string, unknown>) => void;
      update: (reference: { path: string }, value: Record<string, unknown>) => void;
    }) => Promise<T>) => {
      const writes: Array<() => void> = [];
      let checkpointWrite = false;
      const result = await run({
        get: async (reference) => snapshot(reference.path),
        create: (reference, value) => writes.push(() => { assert.equal(records.has(reference.path), false); records.set(reference.path, value); }),
        update: (reference, value) => { if (value.checkpoint) checkpointWrite = true; writes.push(() => records.set(reference.path, { ...records.get(reference.path), ...value })); },
      });
      if (checkpointWrite && failCheckpointOnce) { failCheckpointOnce = false; throw new Error("synthetic checkpoint commit outage"); }
      writes.forEach((write) => write());
      return result;
    },
  };
  const load = serverModuleLoader({
    "./cash-withdrawal-evidence.server": { CASH_WITHDRAWAL_WORKFLOW: "deferred_cash_audit_v1" },
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
    zod,
    "firebase-admin/storage": { getStorage: () => ({ bucket: () => ({ file: () => ({ save: async () => { storeCalls++; if (storeCalls === 1) throw new Error("synthetic storage outage"); } }) }) }) },
    "@/lib/firebase-admin": { adminApp: {} }, "@/lib/firebase-financial-admin": { financialDbAdmin: db },
    "@/lib/firebase-client-config": { firebaseClientConfig: { storageBucket: "synthetic" } },
    "@/lib/observability/app-error": { AppError: class extends Error { code: string; constructor(input: { code: string }) { super(input.code); this.code = input.code; } } },
    "./parser": { classifyFinancialEmail: () => ({ classification: { competence: null }, textPreview: "", textContent: "" }) },
    "@/features/purchasing/local-purchase-catalog.server": { listLocalPurchaseAccounts: async () => [] },
    "@/features/purchasing/local-purchase-stock.server": { listLocalPurchaseProducts: async () => [], recallLocalPurchaseItemLinks: async () => [] },
    "./mobile-purchase-extraction.server": { classifyMobileOcrAccount: async () => null,
      extractMobilePurchaseDocuments: async (input: { onUsage: (entry: object) => void }) => { aiCalls++; input.onUsage({ model: "synthetic-model", inputTokens: 100, outputTokens: 20, durationMs: 5 }); return visualAnalysis; } },
    "./mobile-fiscal-verification.server": { verifyMobileFiscalDocuments: async (input: { analysis: MobilePurchaseAnalysis; receiptSha256s: string[]; onUsage: (entry: object) => void }) => {
      fiscalChecks++;
      if (input.analysis.purchaseDocumentKindConfidence !== "high" || input.analysis.fiscalAuthorizationStatus !== "authorized") return null;
      input.onUsage({ model: "synthetic-model", inputTokens: 20, outputTokens: 5, durationMs: 3, usageKnown: true });
      if (!fiscalAccepted) return null;
      return { method: "dual_multimodal", pdfTextChecked: false, purchaseDocumentKind: "nfce", authorizationProtocol: "123456789012345", receiptSha256s: input.receiptSha256s };
    } },
    "./search-index": { buildFinancialInboxSearchTerms: () => [], FINANCIAL_INBOX_SEARCH_INDEX_VERSION: 1 },
    "./resolution-contract": { discardedFinancialInboxResolution: () => ({}), pendingFinancialInboxResolution: () => ({}), FINANCIAL_INBOX_RESOLUTION_VERSION: 1 },
  });
  const { ingestFinancialMobileUpload } = load("src/features/financial/inbox/mobile-upload.server.ts") as typeof import("../../src/features/financial/inbox/mobile-upload.server");
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  const actor = { workspace_id: "own", userDoc: { id: "user-1", username: "Operador" }, decoded: { email: "operator@example.invalid" },
    isDefaultAdmin: false, permissions: { app: { localPurchase: {} } } } as Parameters<typeof ingestFinancialMobileUpload>[0]["actor"];
  const receipt = { originalFilename: "synthetic.png", buffer: Buffer.from("synthetic-file"), detected: { contentType: "image/png", extension: "png" } } as Parameters<typeof ingestFinancialMobileUpload>[0]["receipts"][number];
  const input = { actor, metadata: { submissionId: "0d19a914-a602-453b-996e-61442e0b9e3d", fundingSource: "company_payment" as const }, receipts: [receipt], paymentProofs: [{ ...receipt, originalFilename: "proof.png", buffer: Buffer.from("synthetic-proof") }] };
  try {
    await assert.rejects(ingestFinancialMobileUpload(input), /synthetic storage outage/);
    assert.equal(aiCalls, 1);
    const held = [...records.entries()].find(([path]) => path.startsWith("mobileInboxUploadReservations/"))?.[1];
    assert.equal(held?.status, "failed");
    assert.ok(held?.checkpoint);
    assert.equal((held?.attemptHistory as Array<{ openaiCalls: number }>)[0]?.openaiCalls, 1);
    const result = await ingestFinancialMobileUpload(input);
    assert.equal(result.status, "pending_review");
    assert.equal(aiCalls, 1);
    assert.equal(storeCalls, 3);
    await assert.rejects(ingestFinancialMobileUpload({ ...input, actor: { ...actor, userDoc: { ...actor.userDoc, id: "other" } } }));
    await assert.rejects(ingestFinancialMobileUpload({ ...input, receipts: [{ ...receipt, buffer: Buffer.from("another-file") }] }));
    assert.equal(aiCalls, 1);
    visualAnalysis = { ...analysis, purchaseDocumentKind: "nfce", purchaseDocumentKindConfidence: "high",
      fiscalAuthorizationStatus: "authorized", fiscalAuthorizationEvidence: "Protocolo de Autorização 123456789012345" };
    const fiscalInput = { ...input, metadata: { ...input.metadata, submissionId: "a4a7aeef-f729-48b4-8923-08aa2fb360b5", fundingSource: "company_payment" as const,
      ocrText: `MERCADO EXEMPLO\nCNPJ 11.222.333/0001-81\n12/12/2026\nARROZ 2 UN 2,00 4,00\nSUCO 1 UN 3,05 3,05\nLEITE 2 UN 3,00 6,00\nTOTAL 13,05\nDINHEIRO 50,00\nTROCO 36,95`,
      ocrEngine: "mlkit-text-recognition-v2" as const }, paymentProofs: [] };
    const accepted = await ingestFinancialMobileUpload(fiscalInput);
    assert.equal(accepted.status, "pending_review");
    assert.equal(fiscalChecks, 1);
    assert.equal(aiCalls, 2, "OCR completo sem comprovante ainda requer primeira leitura visual para a exceção fiscal");
    assert.equal(accepted.analysisResult?.openaiCalls, 2);
    fiscalAccepted = false;
    const rejectedInput = { ...fiscalInput, metadata: { ...fiscalInput.metadata, submissionId: "2b7c3320-7533-48bd-8663-a6a9f07e3028" } };
    await assert.rejects(ingestFinancialMobileUpload(rejectedInput), /FINANCIAL_INBOX_MOBILE_PAYMENT_PROOF_REQUIRED/);
    const rejectedId = [...records.keys()].find((path) => path.startsWith("mobileInboxUploadReservations/") && records.get(path)?.submissionId === rejectedInput.metadata.submissionId)!;
    const rejected = records.get(rejectedId)!;
    assert.equal(rejected.status, "proof_required");
    assert.equal((rejected.checkpoint as { analysisResult: { openaiCalls: number } }).analysisResult.openaiCalls, 2);
    assert.equal(((rejected.attemptHistory as Array<{ usage: Array<{ stage: string }> }>)[0]?.usage ?? []).at(-1)?.stage, "fiscal_verification");
    const afterRejectCalls = aiCalls;
    await assert.rejects(ingestFinancialMobileUpload(rejectedInput), /FINANCIAL_INBOX_MOBILE_PAYMENT_PROOF_REQUIRED/);
    assert.equal(aiCalls, afterRejectCalls, "rejeição fiscal repetida usa checkpoint e não repete cobrança");
    failCheckpointOnce = true;
    const lostInput = { ...input, metadata: { ...input.metadata, submissionId: "dbb72c9f-d648-4c0f-9512-b9ce7f098d0a" } };
    await assert.rejects(ingestFinancialMobileUpload(lostInput), /synthetic checkpoint commit outage/);
    const afterLostOutput = aiCalls;
    const recovered = await ingestFinancialMobileUpload(lostInput);
    assert.equal(aiCalls, afterLostOutput, "resultado incerto não pode refazer automaticamente a chamada paga");
    assert.equal(recovered.analysisResult?.status, "failed");
    assert.equal(recovered.analysisResult?.openaiCalls, 1);
    assert.equal(recovered.analysisResult?.usage?.[0]?.usageKnown, false);
    assert.equal(crypto.createHash("sha256").update(receipt.buffer).digest("hex").length, 64);
  } finally {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey;
  }
});

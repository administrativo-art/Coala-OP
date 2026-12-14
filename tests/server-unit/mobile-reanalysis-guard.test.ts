import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import * as mobile from "../../src/features/financial/inbox/mobile-upload";
import type { MobilePurchaseAnalysis } from "../../src/features/financial/inbox/mobile-upload";
import { serverModuleLoader } from "../helpers/load-server-module";

const submissionId = "9f48e98b-a417-4357-91c5-c2f4042d9e35";
const buffer = Buffer.from("synthetic receipt bytes");
const analysis = { supplierName: "Sintético", supplierTaxId: null, purchaseDate: "2026-12-14", amountCents: 500,
  items: [{ description: "item", quantity: 1, unit: "UN", unitPriceCents: 500, totalCents: 500, productId: null,
    packages: null, aiTreatment: "needs_review", aiConfidence: "low", aiReason: null }], suggestedAccountId: null,
  purchaseDocumentKind: "unknown", purchaseDocumentKindConfidence: "low", fiscalAuthorizationStatus: "unknown",
  fiscalAuthorizationEvidence: null, confidence: "low", payment: null, warnings: [] } as MobilePurchaseAnalysis;

function harness() {
  const id = mobile.mobileInboxDocumentId("own", submissionId);
  const path = `financialInboxMessages/${id}`;
  const records = new Map<string, Record<string, any>>();
  records.set(path, { workspaceId: "own", provider: "mobile", providerEmailId: submissionId,
    submittedBy: { userId: "operator" }, status: "pending_review", mobilePurchaseFundingSource: "cash_withdrawal",
    mobilePurchaseAnalysisResult: { attempt: 1 }, attachments: [{ filename: "receipt-0", archiveStatus: "stored",
      storagePath: `financial-inbox/own/${id}/attachments/receipt-0`, sha256: createHash("sha256").update(buffer).digest("hex"), contentType: "image/png" }] });
  let eventId = 0;
  let aiCalls = 0;
  let failFinal = false;
  let failCheckpoint = false;
  let downloadGate: Promise<void> | null = null;
  let enteredDownload: (() => void) | null = null;
  const snapshot = (key: string) => {
    const data = records.get(key);
    return { id: key.split("/").at(-1)!, exists: Boolean(data), data: () => data,
      get: (field: string) => field.split(".").reduce<any>((value, part) => value?.[part], data) };
  };
  const ref = (key: string) => ({ id: key.split("/").at(-1)!, path: key, get: async () => snapshot(key),
    collection: (name: string) => ({ doc: (child?: string) => ref(`${key}/${name}/${child ?? ++eventId}`) }) });
  const db = { collection: (name: string) => ({ doc: (docId: string) => ref(`${name}/${docId}`) }),
    runTransaction: async <T>(work: (transaction: any) => Promise<T>) => {
      const changes: Array<() => void> = [];
      let checkpoint = false;
      let final = false;
      const result = await work({ get: async (reference: { path: string }) => snapshot(reference.path),
        update: (reference: { path: string }, value: Record<string, any>) => {
          if (value.mobilePurchaseAnalysisOperation?.state === "checkpointed") checkpoint = true;
          if (value.mobilePurchaseAnalysisOperation === null && value.mobilePurchaseAnalysisResult) final = true;
          changes.push(() => records.set(reference.path, { ...records.get(reference.path), ...value }));
        },
        set: (reference: { path: string }, value: Record<string, any>) => changes.push(() => records.set(reference.path, { ...records.get(reference.path), ...value })),
        create: (reference: { path: string }, value: Record<string, any>) => changes.push(() => records.set(reference.path, value)),
      });
      if (checkpoint && failCheckpoint) { failCheckpoint = false; throw new Error("synthetic checkpoint outage"); }
      if (final && failFinal) { failFinal = false; throw new Error("synthetic final outage"); }
      changes.forEach((change) => change());
      return result;
    } };
  const load = serverModuleLoader({
    "./cash-withdrawal-evidence.server": { CASH_WITHDRAWAL_WORKFLOW: "deferred_cash_audit_v1" },
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
    "firebase-admin/storage": { getStorage: () => ({ bucket: () => ({ file: () => ({ download: async () => {
      enteredDownload?.();
      await downloadGate;
      return [buffer];
    } }) }) }) },
    "@/lib/firebase-admin": { adminApp: {} }, "@/lib/firebase-financial-admin": { financialDbAdmin: db },
    "@/lib/firebase-client-config": { firebaseClientConfig: { storageBucket: "synthetic" } },
    "@/lib/observability/app-error": { AppError: class extends Error { constructor(input: { code: string }) { super(input.code); } } },
    "./parser": { classifyFinancialEmail: () => ({ classification: {} }) },
    "@/features/purchasing/local-purchase-catalog.server": { listLocalPurchaseAccounts: async () => [] },
    "@/features/purchasing/local-purchase-stock.server": { listLocalPurchaseProducts: async () => [], recallLocalPurchaseItemLinks: async () => [] },
    "./mobile-purchase-extraction.server": { classifyMobileOcrAccount: async () => null,
      extractMobilePurchaseDocuments: async (input: { beforeExternalTransfer?: () => Promise<void>; onUsage?: (usage: object) => void }) => {
        await input.beforeExternalTransfer?.();
        aiCalls++;
        input.onUsage?.({ model: "synthetic-model", inputTokens: 10, outputTokens: 2, durationMs: 3, usageKnown: true });
        return analysis;
      } },
    "./mobile-ocr": { parseMobilePurchaseOcr: () => null, chooseMobileOcrFallback: () => "visual" },
    "./mobile-fiscal-verification.server": { verifyMobileFiscalDocuments: async () => null },
    "./mobile-upload": { ...mobile, detectMobileInboxFile: () => ({ contentType: "image/png", extension: "png" }) },
    "./search-index": { buildFinancialInboxSearchTerms: () => [], FINANCIAL_INBOX_SEARCH_INDEX_VERSION: 1 },
    "./resolution-contract": { discardedFinancialInboxResolution: () => ({}), pendingFinancialInboxResolution: () => ({}), FINANCIAL_INBOX_RESOLUTION_VERSION: 1 },
  });
  const service = load("src/features/financial/inbox/mobile-upload.server.ts") as typeof import("../../src/features/financial/inbox/mobile-upload.server");
  const actor = { workspace_id: "own", userDoc: { id: "operator" }, decoded: { uid: "operator", email: "operator@example.invalid" },
    isDefaultAdmin: false, permissions: { app: { localPurchase: {} } } } as Parameters<typeof service.reanalyzeFinancialMobileUpload>[0]["actor"];
  return { service, actor, state: () => records.get(path)!, aiCalls: () => aiCalls,
    failFinal: () => { failFinal = true; }, failCheckpoint: () => { failCheckpoint = true; },
    blockDownload: () => { let release!: () => void; let entered!: () => void;
      downloadGate = new Promise<void>((resolve) => { release = resolve; });
      const arrival = new Promise<void>((resolve) => { entered = resolve; });
      enteredDownload = entered;
      return { release, arrival };
    } };
}

test("manual reanalysis checkpoints output and completes the same key without another model call", async () => {
  const fixture = harness();
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  try {
    fixture.failFinal();
    await assert.rejects(fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-1" }), /synthetic final outage/);
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptCount, 2);
    assert.equal(fixture.state().mobilePurchaseAnalysisOperation.state, "checkpointed");
    assert.equal(fixture.aiCalls(), 1);
    const same = await fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-1" });
    assert.equal(same.status, "completed");
    assert.equal(fixture.aiCalls(), 1);
    for (const key of ["key-2", "key-3", "key-4"]) await fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: key });
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptCount, 5);
    assert.equal(fixture.aiCalls(), 4);
    await assert.rejects(fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-5" }), /MOBILE_REANALYZE_LIMIT/);
  } finally { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; }
});

test("uncertain output keeps usage and the same key cannot resend after lease expiry", async () => {
  const fixture = harness();
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  try {
    fixture.failCheckpoint();
    await assert.rejects(fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-1" }), /synthetic checkpoint outage/);
    assert.equal(fixture.state().mobilePurchaseAnalysisOperation.state, "model_started");
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptHistory[0].usage[0].usageKnown, false);
    fixture.state().mobilePurchaseAnalysisOperation.startedAt = "2020-01-01T00:00:00.000Z";
    const same = await fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-1" });
    assert.equal(same.status, "unknown");
    assert.equal(fixture.aiCalls(), 1);
    await fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-2" });
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptCount, 3);
    assert.equal(fixture.aiCalls(), 2);
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptHistory[0].outcome, "unknown");
  } finally { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; }
});

test("superseded checkpoint key stays spent after another key completes", async () => {
  const fixture = harness();
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  try {
    fixture.failFinal();
    await assert.rejects(fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-A" }), /synthetic final outage/);
    assert.equal(fixture.state().mobilePurchaseAnalysisOperation.state, "checkpointed");
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptHistory[0].usage[0].model, "synthetic-model");
    fixture.state().mobilePurchaseAnalysisOperation.startedAt = "2020-01-01T00:00:00.000Z";
    const newer = await fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-B" });
    assert.equal(newer.status, "completed");
    assert.equal(newer.analysisResult?.attempt, 3);
    assert.equal(fixture.aiCalls(), 2);
    const old = await fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-A" });
    assert.equal(old.status, "unknown");
    assert.equal(fixture.aiCalls(), 2);
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptCount, 3);
    assert.equal(fixture.state().mobilePurchaseAnalysisResult.attempt, 3);
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptHistory[0].outcome, "checkpointed");
    assert.equal(fixture.state().mobilePurchaseAnalysisAttemptHistory[0].usage[0].model, "synthetic-model");
  } finally { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; }
});

test("evidência documental da sangria não reserva reanálise nem chama IA", async () => {
  const fixture = harness();
  fixture.state().mobilePurchaseWorkflow = "deferred_cash_audit_v1";
  await assert.rejects(fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-1" }), /CASH_EVIDENCE_REVIEW_UNAVAILABLE/);
  assert.equal(fixture.aiCalls(), 0);
  assert.equal(fixture.state().mobilePurchaseAnalysisOperation, undefined);
});

test("cancel during private download invalidates lease before provider transfer", async () => {
  const fixture = harness();
  const { release, arrival } = fixture.blockDownload();
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  try {
    const pending = fixture.service.reanalyzeFinancialMobileUpload({ actor: fixture.actor, submissionId, attemptKey: "key-1" });
    await arrival;
    const cancelled = await fixture.service.cancelFinancialMobileUpload({ actor: fixture.actor, submissionId });
    assert.equal(cancelled.status, "cancelled");
    release();
    await assert.rejects(pending, /MOBILE_REANALYZE_STALE/);
    assert.equal(fixture.aiCalls(), 0);
    assert.equal(fixture.state().status, "ignored");
    assert.equal(fixture.state().mobilePurchaseAnalysisOperation, null);
  } finally { release(); if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; }
});

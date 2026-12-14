import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as zod from "zod";
import { serverModuleLoader } from "./load-server-module";

/** Explicit in-memory service ports: no credentials, network, financial effect, or stock writer is available. */
export function cashEvidenceHarness() {
  const records = new Map<string, Record<string, any>>(), stored = new Map<string, Buffer>();
  const state = { sourceWindowOpen: true, sourceReads: 0, saves: 0, failFinalCommitOnce: false,
    beforeSave: null as (() => Promise<void>) | null };
  let lock = Promise.resolve();
  const snapshot = (path: string) => ({ id: path.split("/").at(-1)!, exists: records.has(path), data: () => records.get(path),
    get: (field: string) => field.split(".").reduce<any>((value, key) => value?.[key], records.get(path)) });
  const ref = (path: string): any => ({ id: path.split("/").at(-1), path, get: async () => snapshot(path),
    collection: (name: string) => ({ doc: (id = "event") => ref(`${path}/${name}/${id}`) }) });
  const db = { collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }), runTransaction: async (work: any) => {
    const previous = lock; let release!: () => void;
    lock = new Promise<void>(resolve => { release = resolve; }); await previous;
    try {
      const writes: Array<() => void> = []; let createsMessage = false;
      const result = await work({ get: async (reference: any) => snapshot(reference.path),
        create: (reference: any, value: any) => { createsMessage ||= reference.path.startsWith("financialInboxMessages/"); writes.push(() => { assert.equal(records.has(reference.path), false); records.set(reference.path, value); }); },
        set: (reference: any, value: any, options?: any) => writes.push(() => records.set(reference.path, options?.merge ? { ...records.get(reference.path), ...value } : value)),
        update: (reference: any, value: any) => writes.push(() => { assert.ok(records.has(reference.path)); records.set(reference.path, { ...records.get(reference.path), ...value }); }) });
      if (createsMessage && state.failFinalCommitOnce) { state.failFinalCommitOnce = false; throw new Error("synthetic-final-commit-failure"); }
      writes.forEach(write => write()); return result;
    } finally { release(); }
  } };
  const forbidden = () => { throw new Error("Unexpected AI or financial/stock operation"); };
  const load = serverModuleLoader({ zod,
    "@/lib/firebase-financial-admin": { financialDbAdmin: db }, "@/lib/firebase-admin": { adminApp: {} },
    "@/lib/firebase-client-config": { firebaseClientConfig: { storageBucket: "demo-cash-evidence" } },
    "@/lib/unit-access": { canAccessUnit: (_actor: any, unitId: string) => unitId === "unit-1" },
    "@/lib/observability/app-error": { AppError: class extends Error { code: string; constructor(value: any) { super(value.code); this.code = value.code; } } },
    "firebase-admin/storage": { getStorage: () => ({ bucket: () => ({ file: (path: string) => ({ save: async (bytes: Buffer) => {
      await state.beforeSave?.(); state.saves++; stored.set(path, Buffer.from(bytes));
    } }) }) }) },
    "@/features/purchasing/local-purchase-withdrawals.server": { resolveLocalPurchaseWithdrawal: async (input: any) => {
      state.sourceReads++; if (!state.sourceWindowOpen) throw new Error("LOCAL_PURCHASE_WITHDRAWAL_OUT_OF_WINDOW");
      return { sourceId: input.sourceId, date: input.date, fingerprint: "f".repeat(64), pdvFilialId: "filial-1", movementId: "movement-1", amountCents: 1200,
        unitAttribution: { version: 1, method: "explicit_pdv_filial_unique_workspace", workspaceId: input.workspaceId, unitId: input.unitId,
          pdvFilialId: "filial-1", movementId: "movement-1", mappingFingerprint: createHash("sha256").update(JSON.stringify(["withdrawal-unit-attribution-v1", input.workspaceId, input.unitId, "filial-1"])).digest("hex") },
        occurredAt: "2026-12-14T12:00:00-03:00", operatorId: "pdv-operator", pdvReason: "Motivo original" };
    } },
    "./parser": { classifyFinancialEmail: () => ({ classification: {} }) },
    "./search-index": { buildFinancialInboxSearchTerms: () => ["coala", "notas"], FINANCIAL_INBOX_SEARCH_INDEX_VERSION: 1 },
    "./resolution-contract": { FINANCIAL_INBOX_RESOLUTION_VERSION: 1, pendingFinancialInboxResolution: () => ({ status: "pending" }), discardedFinancialInboxResolution: () => ({ status: "discarded" }) },
    "@/features/purchasing/local-purchase-catalog.server": { listLocalPurchaseAccounts: forbidden },
    "@/features/purchasing/local-purchase-stock.server": { listLocalPurchaseProducts: forbidden, recallLocalPurchaseItemLinks: forbidden },
    "./mobile-purchase-extraction.server": { extractMobilePurchaseDocuments: forbidden, classifyMobileOcrAccount: forbidden },
    "./mobile-fiscal-verification.server": { verifyMobileFiscalDocuments: forbidden },
    "./mobile-openai-models.server": { mobileOpenAiModel: forbidden },
  });
  const service = load("src/features/financial/inbox/mobile-upload.server.ts") as typeof import("../../src/features/financial/inbox/mobile-upload.server");
  const capture = load("src/features/financial/inbox/cash-withdrawal-evidence.server.ts") as typeof import("../../src/features/financial/inbox/cash-withdrawal-evidence.server");
  const input = { actor: { workspace_id: "demo", userDoc: { id: "operator", username: "Operador" }, isDefaultAdmin: false,
    permissions: { app: { localPurchase: { register: true } } } },
    metadata: { submissionId: "0d19a914-a602-453b-996e-61442e0b9e3d", fundingSource: "cash_withdrawal", unitId: "unit-1", withdrawalSourceId: "a".repeat(64), withdrawalDate: "2026-12-14",
      ocrEngine: "mlkit-text-recognition-v2", ocrText: "Texto OCR original" },
    receipts: [{ originalFilename: "photo.png", buffer: Buffer.from("synthetic-original"), detected: { contentType: "image/png", extension: "png" } }], paymentProofs: [] } as unknown as Parameters<typeof capture.ingestCashWithdrawalEvidence>[0];
  return { records, stored, state, input, service, capture, snapshot };
}

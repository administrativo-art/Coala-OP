import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import * as zod from "zod";
import { serverModuleLoader } from "../helpers/load-server-module";
import { parseMobilePurchaseOcr } from "../../src/features/financial/inbox/mobile-ocr";

test("foto da sangria é durável mesmo sem OCR, aparece no Acervo, repete sem escrita e não chama IA/compra/estoque", async () => {
  const records = new Map<string, Record<string, any>>();
  let stores = 0, pdvReads = 0, failStorage = true, failOcr = false, allowUnit = true, failFinalCommit = false;
  let transactionQueue = Promise.resolve();
  const snapshot = (path: string) => ({ exists: records.has(path), data: () => records.get(path), id: path.split("/").at(-1),
    get: (field: string) => field.split(".").reduce<any>((value, key) => value?.[key], records.get(path)) });
  const ref = (path: string): any => ({ id: path.split("/").at(-1), path, get: async () => snapshot(path), collection: (name: string) => ({ doc: (id: string) => ref(`${path}/${name}/${id}`) }) });
  const db = { collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }), runTransaction: async (callback: any) => {
    const previous = transactionQueue;
    let release!: () => void;
    transactionQueue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
    const writes: Array<() => void> = [];
    let createsMessage = false;
    const result = await callback({ get: async (reference: any) => snapshot(reference.path),
      create: (reference: any, data: any) => { createsMessage ||= reference.path.startsWith("financialInboxMessages/"); writes.push(() => { assert.equal(records.has(reference.path), false); records.set(reference.path, data); }); },
      set: (reference: any, data: any, options?: any) => writes.push(() => records.set(reference.path, options?.merge ? { ...records.get(reference.path), ...data } : data)),
      update: (reference: any, data: any) => writes.push(() => records.set(reference.path, { ...records.get(reference.path), ...data })) });
    if (createsMessage && failFinalCommit) { failFinalCommit = false; throw new Error("synthetic-final-commit-failure"); }
    writes.forEach(write => write()); return result;
    } finally { release(); }
  } };
  const load = serverModuleLoader({ zod,
    "@/lib/firebase-financial-admin": { financialDbAdmin: db }, "@/lib/firebase-admin": { adminApp: {} },
    "@/lib/firebase-client-config": { firebaseClientConfig: { storageBucket: "demo-private" } },
    "@/lib/unit-access": { canAccessUnit: (_user: unknown, unit: string) => allowUnit && unit === "unit-1" },
    "./parser": { classifyFinancialEmail: () => ({ classification: {} }) },
    "./search-index": { buildFinancialInboxSearchTerms: () => ["coala", "notas"], FINANCIAL_INBOX_SEARCH_INDEX_VERSION: 1 },
    "./resolution-contract": { FINANCIAL_INBOX_RESOLUTION_VERSION: 1, pendingFinancialInboxResolution: () => ({ status: "pending" }) },
    "./mobile-ocr": { parseMobilePurchaseOcr: (text: string) => { if (failOcr) throw new Error("synthetic-ocr-failure"); return parseMobilePurchaseOcr(text); } },
    "@/lib/observability/app-error": { AppError: class extends Error { constructor(input: any) { super(input.code); } } },
    "firebase-admin/storage": { getStorage: () => ({ bucket: () => ({ file: () => ({ save: async () => { stores++; if (failStorage) { failStorage = false; throw new Error("synthetic-storage-failure"); } } }) }) }) },
    "@/features/purchasing/local-purchase-withdrawals.server": { resolveLocalPurchaseWithdrawal: async (input: any) => { pdvReads++; return { sourceId: input.sourceId, date: input.date, fingerprint: "f".repeat(64), amountCents: 1200, movementId: "pdv-1", pdvFilialId: "filial-1", operatorId: "op", occurredAt: "2026-12-14T12:00:00-03:00", pdvReason: "Motivo original",
      unitAttribution: { version: 1, method: "explicit_pdv_filial_unique_workspace", workspaceId: input.workspaceId, unitId: input.unitId,
        pdvFilialId: "filial-1", movementId: "pdv-1", mappingFingerprint: createHash("sha256").update(JSON.stringify(["withdrawal-unit-attribution-v1", input.workspaceId, input.unitId, "filial-1"])).digest("hex") } }; } },
  });
  const { ingestCashWithdrawalEvidence, assertCashEvidenceReadAccess } = load("src/features/financial/inbox/cash-withdrawal-evidence.server.ts") as typeof import("../../src/features/financial/inbox/cash-withdrawal-evidence.server");
  const input = { actor: { workspace_id: "demo", userDoc: { id: "user", username: "Operador" }, isDefaultAdmin: false, permissions: { app: { localPurchase: { register: true } } } },
    metadata: { submissionId: "0d19a914-a602-453b-996e-61442e0b9e3d", fundingSource: "cash_withdrawal", unitId: "unit-1", withdrawalSourceId: "a".repeat(64), withdrawalDate: "2026-12-14" },
    receipts: [{ originalFilename: "photo.png", buffer: Buffer.from("synthetic-photo"), detected: { contentType: "image/png", extension: "png" } }], paymentProofs: [] } as unknown as Parameters<typeof ingestCashWithdrawalEvidence>[0];
  await assert.rejects(ingestCashWithdrawalEvidence(input), /synthetic-storage-failure/);
  assert.equal([...records.keys()].some(key => key.startsWith("financialInboxMessages/")), false, "falha de Storage não declara aceite durável");
  const result = await ingestCashWithdrawalEvidence(input);
  assert.equal(result.status, "awaiting_audit");
  assert.equal(result.evidence.ocrStatus, "unavailable");
  assert.equal(result.kind, "cash_withdrawal_evidence");
  assert.equal(result.analysis, null, "captura não abre revisão de compra");
  assert.equal(result.evidence.auditConfigured, false);
  assert.equal(records.get(`cashWithdrawalDocuments/${result.id}`)?.status, "stored");
  assert.equal(records.get(`cashWithdrawalEvidence/${"a".repeat(64)}`)?.source.pdvReason, "Motivo original");
  const count = records.size;
  assert.equal((await ingestCashWithdrawalEvidence(input)).duplicate, true);
  assert.equal(records.size, count); assert.equal(stores, 2); assert.equal(pdvReads, 1, "recuperação usa a origem já validada no registro permanente");
  await assert.rejects(ingestCashWithdrawalEvidence({ ...input, metadata: { ...input.metadata, withdrawalSourceId: "b".repeat(64) } }), /REPLAY_CONFLICT/);
  await assert.rejects(ingestCashWithdrawalEvidence({ ...input, receipts: [{ ...input.receipts[0]!, buffer: Buffer.from("different") }] }), /REPLAY_CONFLICT/);
  allowUnit = false;
  await assert.rejects(ingestCashWithdrawalEvidence(input), /FORBIDDEN/);
  assert.throws(() => assertCashEvidenceReadAccess(records.get(`financialInboxMessages/${result.id}`)!, input.actor), /FORBIDDEN/);
  allowUnit = true;
  await assert.rejects(ingestCashWithdrawalEvidence({ ...input, actor: { ...input.actor, userDoc: { ...input.actor.userDoc, id: "other" } } }), /REPLAY_CONFLICT/);
  failOcr = true;
  const withOcr = { ...input, metadata: { ...input.metadata, submissionId: "0d19a914-a602-453b-996e-61442e0b9e3e", ocrText: "Texto da nota", ocrEngine: "mlkit-text-recognition-v2" as const } };
  const failedOcr = await ingestCashWithdrawalEvidence(withOcr);
  assert.equal(failedOcr.status, "awaiting_audit"); assert.equal(failedOcr.evidence.ocrStatus, "failed");
  assert.equal(records.get(`cashWithdrawalDocuments/${failedOcr.id}`)?.status, "stored", "falha OCR não perde o original");
  failOcr = false; failFinalCommit = true;
  const interrupted = { ...input, metadata: { ...input.metadata, submissionId: "0d19a914-a602-453b-996e-61442e0b9e3f" } };
  await assert.rejects(ingestCashWithdrawalEvidence(interrupted), /synthetic-final-commit-failure/);
  const pendingArchive = [...records.values()].find(row => row.sourceMessageId && row.status === "pending_storage");
  assert.ok(pendingArchive?.storagePath, "bytes persistidos continuam localizáveis após interrupção do commit");
  const resumed = await ingestCashWithdrawalEvidence(interrupted);
  assert.equal(records.get(`cashWithdrawalDocuments/${resumed.id}`)?.status, "stored");
  const racing = { ...input, metadata: { ...input.metadata, submissionId: "0d19a914-a602-453b-996e-61442e0b9e40" } };
  const results = await Promise.all([ingestCashWithdrawalEvidence(racing), ingestCashWithdrawalEvidence(racing)]);
  assert.equal(results.filter(row => !row.duplicate).length, 1, "chegadas concorrentes aceitam um registro lógico");
  assert.equal(new Set(results.map(row => row.id)).size, 1);
  assert.equal([...records.keys()].some(key => /^(localPurchases|expenses|movementHistory|lots)\//.test(key)), false);
});

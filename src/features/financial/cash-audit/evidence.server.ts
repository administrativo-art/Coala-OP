import "server-only";
import { createHash } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import { adminApp } from "@/lib/firebase-admin";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";
import { reportSystemError } from "@/lib/observability/reporter";
import { detectMobileInboxFile, type MobilePurchaseAnalysis } from "../inbox/mobile-upload";
import { extractMobilePurchaseDocuments } from "../inbox/mobile-purchase-extraction.server";
import { verifyMobileFiscalDocuments } from "../inbox/mobile-fiscal-verification.server";
import { auditFailure, type CashAuditAuthority, assertCashAuditAuthority } from "./authority.server";
import { hashAudit } from "./contract";
import { confirmModelCall, dispatchModelCall, releaseHeldModelCall, reserveModelPair } from "./budget.server";

export type AuditedEvidence = { messageId: string; archiveId: string; sha256: string; analysisHash: string;
  analysis: MobilePurchaseAnalysis; fiscalProtocol: string; verificationMethod: "dual_multimodal";
  verificationReceiptSha256s: string[]; verifiedAt: string };

type EvidenceAdapters = {
  downloadOriginal: (path: string) => Promise<Buffer>;
  extract: typeof extractMobilePurchaseDocuments;
  verify: typeof verifyMobileFiscalDocuments;
};
const productionAdapters: EvidenceAdapters = {
  downloadOriginal: async path => (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0],
  extract: extractMobilePurchaseDocuments,
  verify: verifyMobileFiscalDocuments,
};

/** Reads the original Acervo object. OCR and model output are untrusted until dual fiscal verification. */
export async function analyzeCashAuditEvidence(authority: CashAuditAuthority, sourceId: string, day: string,
  adapters: EvidenceAdapters = productionAdapters, invocation: { calls: number } = { calls: 0 }): Promise<AuditedEvidence | null> {
  await db.runTransaction(tx => assertCashAuditAuthority(tx, authority, day));
  const evidenceRef = db.collection("cashWithdrawalEvidence").doc(sourceId);
  const evidence = await evidenceRef.get();
  if (!evidence.exists || evidence.get("workspaceId") !== authority.workspaceId || evidence.get("unitId") !== authority.unitId
    || evidence.get("businessDate") !== day || !Array.isArray(evidence.get("submissionIds"))) return null;
  const ids = evidence.get("submissionIds") as string[];
  if (ids.length !== 1 || !ids[0]) return null;
  const messageRef = db.collection("financialInboxMessages").doc(ids[0]);
  const archiveRef = db.collection("cashWithdrawalDocuments").doc(ids[0]);
  const [message, archive] = await Promise.all([messageRef.get(), archiveRef.get()]);
  if (!message.exists || !archive.exists || archive.get("status") !== "stored" || archive.get("sourceId") !== sourceId
    || archive.get("workspaceId") !== authority.workspaceId || archive.get("unitId") !== authority.unitId
    || archive.get("businessDate") !== day || message.get("cashEvidenceIdentity") !== archive.get("cashEvidenceIdentity")
    || message.get("withdrawalEvidence.fingerprint") !== evidence.get("source.fingerprint")) return null;
  const prior = message.get("cashAuditAnalysis") as AuditedEvidence | undefined;
  if (prior && prior.sha256 === archive.get("sha256") && prior.archiveId === archive.id
    && prior.analysisHash === hashAudit(prior.analysis) && prior.analysis.supplierTaxId
    && prior.verificationMethod === "dual_multimodal" && prior.verificationReceiptSha256s?.length === 1
    && prior.verificationReceiptSha256s[0] === prior.sha256) return prior;
  const path = archive.get("storagePath");
  if (typeof path !== "string" || !path.startsWith(`financial/cash-withdrawal-evidence/${authority.workspaceId}/${sourceId}/`)) return null;
  const buffer = await adapters.downloadOriginal(path);
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  if (sha256 !== archive.get("sha256") || buffer.length !== archive.get("size")) return null;
  const detected = detectMobileInboxFile(buffer);
  if (!detected || detected.contentType !== archive.get("contentType") || !detected.contentType.startsWith("image/")) return null;
  const metadata = { submissionId: archive.get("submissionId") as string, fundingSource: "cash_withdrawal" as const,
    unitId: authority.unitId, withdrawalSourceId: sourceId, withdrawalDate: day };
  const receipt = { buffer, detected, filename: String(archive.get("filename") || `receipt.${detected.extension}`) };
  let analysis: MobilePurchaseAnalysis | null = null;
  const [extractionReservation, verificationReservation] = await reserveModelPair(authority, day, invocation);
  let extractionAttempted = false;
  try {
    analysis = await adapters.extract({ metadata, receipts: [receipt], paymentProofs: [], accounts: [], products: [],
      priorAnalysis: message.get("mobilePurchaseAnalysis") ?? null, timeoutBudgetMs: 60_000,
      beforeExternalTransfer: async () => { if (!extractionAttempted) {
        await dispatchModelCall(authority, extractionReservation); extractionAttempted = true;
      } } });
    if (analysis && !extractionAttempted) { await dispatchModelCall(authority, extractionReservation); extractionAttempted = true; }
  } catch (error) {
    if (!extractionAttempted) await releaseHeldModelCall(authority, extractionReservation, invocation).catch(() => {});
    await releaseHeldModelCall(authority, verificationReservation, invocation).catch(() => {});
    reportSystemError({ error, source: "cash-audit", operation: "visual-extraction", code: "CASH_AUDIT_MODEL_FAILED",
      kind: "TRANSIENT_EXTERNAL", metadata: { sourceId, day } });
    return null;
  }
  if (extractionAttempted) await confirmModelCall(authority, extractionReservation);
  if (!analysis) {
    if (!extractionAttempted) await releaseHeldModelCall(authority, extractionReservation, invocation).catch(() => {});
    await releaseHeldModelCall(authority, verificationReservation, invocation).catch(() => {});
    return null;
  }
  let verificationAttempted = false;
  const fiscal = await adapters.verify({ analysis, receipts: [receipt], receiptSha256s: [sha256],
    beforeExternalTransfer: async () => { if (!verificationAttempted) {
      await dispatchModelCall(authority, verificationReservation); verificationAttempted = true;
    } } }).then(async result => {
    if (result && !verificationAttempted) { await dispatchModelCall(authority, verificationReservation); verificationAttempted = true; }
    return result;
  }).catch(error => {
    reportSystemError({ error, source: "cash-audit", operation: "fiscal-verification", code: "CASH_AUDIT_FISCAL_MODEL_FAILED",
      kind: "TRANSIENT_EXTERNAL", metadata: { sourceId, day } });
    return null;
  });
  if (verificationAttempted) await confirmModelCall(authority, verificationReservation);
  else await releaseHeldModelCall(authority, verificationReservation, invocation).catch(() => {});
  if (!fiscal?.authorizationProtocol) return null;
  const result: AuditedEvidence = { messageId: message.id, archiveId: archive.id, sha256,
    analysisHash: hashAudit(analysis), analysis, fiscalProtocol: fiscal.authorizationProtocol,
    verificationMethod: "dual_multimodal", verificationReceiptSha256s: [sha256], verifiedAt: new Date().toISOString() };
  await db.runTransaction(async tx => {
    await assertCashAuditAuthority(tx, authority, day);
    const [currentEvidence, currentMessage, currentArchive] = await Promise.all([tx.get(evidenceRef), tx.get(messageRef), tx.get(archiveRef)]);
    if (currentEvidence.get("revision") !== evidence.get("revision") || currentEvidence.get("source.fingerprint") !== evidence.get("source.fingerprint")
      || currentMessage.get("cashEvidenceIdentity") !== message.get("cashEvidenceIdentity") || currentArchive.get("sha256") !== sha256
      || currentArchive.get("status") !== "stored") auditFailure("EVIDENCE_CHANGED");
    const existing = currentMessage.get("cashAuditAnalysis") as AuditedEvidence | undefined;
    if (existing && (existing.sha256 !== sha256 || existing.analysisHash !== result.analysisHash)) auditFailure("ANALYSIS_CHANGED");
    if (!existing) tx.update(messageRef, { cashAuditAnalysis: result, cashAuditStatus: "verified_evidence", updatedAt: result.verifiedAt });
  });
  return result;
}

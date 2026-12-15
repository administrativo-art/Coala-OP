import "server-only";
import { createHash } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import { adminApp } from "@/lib/firebase-admin";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";
import type { ServerUserContext } from "@/lib/auth-server";
import { canAccessUnit } from "@/lib/unit-access";
import { AppError } from "@/lib/observability/app-error";
import { readWithdrawalFinancialOrigin } from "@/features/financial/cash-closures/withdrawal-evidence-origin.server";
import { resolveLocalPurchaseWithdrawal } from "@/features/purchasing/local-purchase-withdrawals.server";
import { mobileInboxDocumentId, mobileInboxUploadMetadataSchema, mobilePurchaseAnalysisResult, type DetectedMobileInboxFile, type MobileInboxUploadMetadata } from "./mobile-upload";
import { parseMobilePurchaseOcr } from "./mobile-ocr";
import { classifyFinancialEmail } from "./parser";
import { buildFinancialInboxSearchTerms, FINANCIAL_INBOX_SEARCH_INDEX_VERSION } from "./search-index";
import { FINANCIAL_INBOX_RESOLUTION_VERSION, pendingFinancialInboxResolution } from "./resolution-contract";
import type { FinancialInboxMessage } from "./types";
import { cashAuditConfiguredForUnit } from "../cash-audit/capability.server";
import { cashAuditConfigSchema, cashAuditWindowForDay, hashAudit } from "../cash-audit/contract";
const cashEvidenceHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export const CASH_WITHDRAWAL_WORKFLOW = "deferred_cash_audit_v1";
const fail: (code: string, kind?: "CONFLICT" | "VALIDATION" | "AUTHORIZATION") => never = (code, kind = "CONFLICT") => { throw new AppError({ code: `CASH_EVIDENCE_${code}`, kind, safeMessage: "Não foi possível registrar a foto desta sangria. Confira a origem e tente novamente." }); };
export type CashEvidenceDocument = { originalFilename: string; buffer: Buffer; detected: DetectedMobileInboxFile };
type ReceiptBinding = { version: 1; submissionId: string; workspaceId: string; ownerId: string; unitId: string; sourceId: string; businessDate: string;
  sha256: string; storagePath: string; contentType: string; extension: string; size: number; ocrFingerprint: string };
type WithdrawalSnapshot = Awaited<ReturnType<typeof resolveLocalPurchaseWithdrawal>> & { workspaceId: string; unitId: string };
type CaptureSnapshot = { capturedAt: string; capturedAtInput: string | null; engine: "mlkit-text-recognition-v2" | null; text: string | null };
const bindingIdentity = (value: ReceiptBinding) => cashEvidenceHash([value.version, value.submissionId, value.workspaceId, value.ownerId,
  value.unitId, value.sourceId, value.businessDate, value.sha256, value.storagePath, value.contentType, value.extension, value.size, value.ocrFingerprint]);
const sourceSnapshotHash = (value: WithdrawalSnapshot) => cashEvidenceHash([value.workspaceId, value.unitId, value.sourceId, value.fingerprint,
  value.pdvFilialId, value.movementId, value.date, value.occurredAt, value.amountCents, value.operatorId, value.pdvReason,
  value.unitAttribution?.version, value.unitAttribution?.method, value.unitAttribution?.workspaceId, value.unitAttribution?.unitId,
  value.unitAttribution?.pdvFilialId, value.unitAttribution?.movementId, value.unitAttribution?.mappingFingerprint]);

function assertUnitAttribution(source: WithdrawalSnapshot) {
  const proof = source.unitAttribution;
  if (!proof || proof.version !== 1 || proof.method !== "explicit_pdv_filial_unique_workspace" || proof.workspaceId !== source.workspaceId
    || proof.unitId !== source.unitId || proof.pdvFilialId !== source.pdvFilialId || proof.movementId !== source.movementId
    || proof.mappingFingerprint !== cashEvidenceHash(["withdrawal-unit-attribution-v1", source.workspaceId, source.unitId, source.pdvFilialId])) fail("UNIT_ATTRIBUTION_UNVERIFIED");
}

/** Permanent UUID ledger: a lease or its TTL never grants permission to replace source, bytes, or original OCR. */
function archiveCheckpoint(data: FirebaseFirestore.DocumentData, binding: ReceiptBinding, identity: string, documentId: string) {
  if (!binding || binding.version !== 1 || data.cashEvidenceIdentity !== identity || bindingIdentity(binding) !== identity || data.workflow !== CASH_WITHDRAWAL_WORKFLOW
    || data.submissionId !== binding.submissionId || data.sourceMessageId !== documentId || data.createdBy !== binding.ownerId
    || data.workspaceId !== binding.workspaceId || data.unitId !== binding.unitId || data.sourceId !== binding.sourceId
    || data.businessDate !== binding.businessDate || data.sha256 !== binding.sha256 || data.storagePath !== binding.storagePath
    || data.contentType !== binding.contentType || data.size !== binding.size
    || !data.receiptBinding || Object.entries(binding).some(([key, value]) => data.receiptBinding[key] !== value)) fail("REPLAY_CONFLICT");
  const source = data.source as WithdrawalSnapshot | undefined;
  const capture = data.captureSnapshot as CaptureSnapshot | undefined;
  if (!source || source.workspaceId !== binding.workspaceId || source.unitId !== binding.unitId || source.sourceId !== binding.sourceId
    || source.date !== binding.businessDate || !/^[a-f0-9]{64}$/.test(source.fingerprint) || !Number.isSafeInteger(source.amountCents) || source.amountCents <= 0
    || typeof source.movementId !== "string" || !source.movementId || typeof source.pdvFilialId !== "string" || !source.pdvFilialId
    || data.sourceSnapshotHash !== sourceSnapshotHash(source) || !capture
    || cashEvidenceHash([capture.engine, capture.text, capture.capturedAtInput]) !== binding.ocrFingerprint) fail("ARCHIVE_CHECKPOINT_CHANGED");
  assertUnitAttribution(source);
  return { source, capture };
}
export async function cashEvidenceResponse(id: string, data: FirebaseFirestore.DocumentData, duplicate = true) {
  const auditConfigured = await cashAuditConfiguredForUnit(data.workspaceId, data.withdrawalEvidence.unitId);
  return { id, submissionId: String(data.providerEmailId), duplicate, kind: "cash_withdrawal_evidence" as const, status: data.status === "ignored" ? "ignored" : "awaiting_audit", workflow: CASH_WITHDRAWAL_WORKFLOW,
    analysis: null, analysisResult: null,
    evidence: { sourceId: data.withdrawalEvidence.sourceId, unitId: data.withdrawalEvidence.unitId,
      businessDate: data.withdrawalEvidence.date, ocrStatus: data.ocrSnapshot.status,
      archiveDocumentId: data.archiveDocumentId, financialStatus: data.cashAuditStatus ?? "awaiting_audit", auditConfigured } };
}
export function assertCashEvidenceReadAccess(data: FirebaseFirestore.DocumentData, actor: ServerUserContext) {
  if ((!actor.isDefaultAdmin && actor.permissions.app?.localPurchase?.register !== true)
    || data.workspaceId !== actor.workspace_id || data.submittedBy?.userId !== actor.userDoc.id
    || !canAccessUnit(actor.userDoc, data.withdrawalEvidence?.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) fail("FORBIDDEN", "AUTHORIZATION");
  assertUnitAttribution(data.withdrawalEvidence as WithdrawalSnapshot);
}
export function cashEvidencePendingResponse(id: string, submissionId: string, data: FirebaseFirestore.DocumentData, actor: ServerUserContext, expiresAt?: string) {
  if ((!actor.isDefaultAdmin && actor.permissions.app?.localPurchase?.register !== true) || data.workspaceId !== actor.workspace_id
    || data.createdBy !== actor.userDoc.id || data.submissionId !== submissionId || data.sourceMessageId !== id
    || !canAccessUnit(actor.userDoc, data.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) fail("FORBIDDEN", "AUTHORIZATION");
  archiveCheckpoint(data, data.receiptBinding as ReceiptBinding, data.cashEvidenceIdentity, id);
  return { id, submissionId, kind: "cash_withdrawal_evidence" as const, workflow: CASH_WITHDRAWAL_WORKFLOW,
    status: expiresAt && Date.parse(expiresAt) > Date.now() ? "processing" as const : "expired" as const, analysis: null, analysisResult: null };
}
/** Durable documentary capture. It never invokes an LLM, a purchase writer, or stock. */
export async function ingestCashWithdrawalEvidence(params: { actor: ServerUserContext; metadata: MobileInboxUploadMetadata; receipts: CashEvidenceDocument[]; paymentProofs: CashEvidenceDocument[] }) {
  const { actor } = params;
  const parsed = mobileInboxUploadMetadataSchema.safeParse(params.metadata);
  if (!parsed.success || parsed.data.fundingSource !== "cash_withdrawal") fail("INPUT_INVALID", "VALIDATION");
  const metadata = parsed.data;
  const unitId = metadata.unitId!, sourceId = metadata.withdrawalSourceId!, date = metadata.withdrawalDate!;
  if ((!actor.isDefaultAdmin && actor.permissions.app?.localPurchase?.register !== true)
    || !canAccessUnit(actor.userDoc, unitId, { isDefaultAdmin: actor.isDefaultAdmin })) fail("FORBIDDEN", "AUTHORIZATION");
  if (params.paymentProofs.length || params.receipts.length !== 1 || !params.receipts[0]!.detected.contentType.startsWith("image/")) fail("PHOTO_REQUIRED", "VALIDATION");
  const photo = params.receipts[0]!;
  const hash = createHash("sha256").update(photo.buffer).digest("hex");
  const documentId = mobileInboxDocumentId(actor.workspace_id, metadata.submissionId);
  const messageRef = db.collection("financialInboxMessages").doc(documentId);
  const evidenceRef = db.collection("cashWithdrawalEvidence").doc(sourceId);
  const reservationRef = db.collection("mobileInboxUploadReservations").doc(documentId);
  const archiveRef = db.collection("cashWithdrawalDocuments").doc(documentId);
  const storagePath = `financial/cash-withdrawal-evidence/${actor.workspace_id}/${sourceId}/${documentId}/${hash}.${photo.detected.extension}`;
  const captureInput: CaptureSnapshot = { capturedAt: metadata.capturedAt ?? new Date().toISOString(), capturedAtInput: metadata.capturedAt ?? null,
    engine: metadata.ocrEngine ?? null, text: metadata.ocrText ?? null };
  const binding: ReceiptBinding = { version: 1, submissionId: metadata.submissionId, workspaceId: actor.workspace_id, ownerId: actor.userDoc.id,
    unitId, sourceId, businessDate: date, sha256: hash, storagePath, contentType: photo.detected.contentType, extension: photo.detected.extension,
    size: photo.buffer.byteLength, ocrFingerprint: cashEvidenceHash([captureInput.engine, captureInput.text, captureInput.capturedAtInput]) };
  const identity = bindingIdentity(binding);
  // Replay works even when the PDV is temporarily unavailable; it cannot substitute source or bytes.
  const [existing, previousArchive] = await Promise.all([messageRef.get(), archiveRef.get()]);
  if (existing.exists) {
    if (existing.get("cashEvidenceIdentity") !== identity) fail("REPLAY_CONFLICT");
    if (!previousArchive.exists) fail("ARCHIVE_MISSING");
    archiveCheckpoint(previousArchive.data()!, binding, identity, documentId);
    return await cashEvidenceResponse(documentId, existing.data()!);
  }
  // Recovery reuses a previously validated permanent snapshot, including beyond the new-upload recency window.
  let resolvedSource: WithdrawalSnapshot | null = null;
  if (previousArchive.exists) archiveCheckpoint(previousArchive.data()!, binding, identity, documentId);
  else {
    try { resolvedSource = { ...await resolveLocalPurchaseWithdrawal({ workspaceId: actor.workspace_id, unitId, sourceId, date, allowCoveredHistory: true }), workspaceId: actor.workspace_id, unitId }; }
    catch (error) {
      // A concurrent request can create the permanent ledger between the first read and source validation.
      const concurrent = await archiveRef.get();
      if (!concurrent.exists) throw error;
      archiveCheckpoint(concurrent.data()!, binding, identity, documentId);
    }
  }
  const checkpoint = await db.runTransaction(async transaction => {
    const [held, evidence, archive] = await Promise.all([transaction.get(reservationRef), transaction.get(evidenceRef), transaction.get(archiveRef)]);
    if (held.exists && held.get("cashEvidenceIdentity") !== identity) fail("REPLAY_CONFLICT");
    if (held.get("status") === "cancelled") fail("CANCELLED");
    const checkpoint = archive.exists ? archiveCheckpoint(archive.data()!, binding, identity, documentId)
      : resolvedSource ? { source: resolvedSource, capture: captureInput } : fail("ARCHIVE_MISSING");
    const { source } = checkpoint;
    assertUnitAttribution(source);
    const financial = await readWithdrawalFinancialOrigin(source, transaction);
    if (financial.kind === "conflict") fail("FINANCIAL_ORIGIN_UNPROVEN");
    if (financial.kind === "settled" && evidence.get("submissionIds")?.length) fail("PHOTO_ALREADY_STORED");
    if (evidence.exists && (evidence.get("workspaceId") !== actor.workspace_id || evidence.get("unitId") !== unitId
      || evidence.get("businessDate") !== date || evidence.get("source.fingerprint") !== source.fingerprint)) fail("SOURCE_CHANGED");
    if (evidence.get("submissionIds")?.length >= 20 && !evidence.get("submissionIds").includes(documentId)) fail("DOCUMENT_LIMIT");
    transaction.set(reservationRef, { workflow: CASH_WITHDRAWAL_WORKFLOW, cashEvidenceIdentity: identity,
      workspaceId: actor.workspace_id, ownerId: actor.userDoc.id, submissionId: metadata.submissionId, status: "processing", createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(), deleteAfter: new Date(Date.now() + 180 * 86_400_000) }, { merge: true });
    // The folder reference exists before bytes are persisted, including an interrupted final transaction.
    if (!archive.exists) transaction.create(archiveRef, { workspaceId: actor.workspace_id, unitId, sourceId, businessDate: date,
      workflow: CASH_WITHDRAWAL_WORKFLOW, submissionId: metadata.submissionId, cashEvidenceIdentity: identity, receiptBinding: binding,
      source, sourceSnapshotHash: sourceSnapshotHash(source), captureSnapshot: captureInput,
      status: "pending_storage", storagePath, contentType: photo.detected.contentType, size: photo.buffer.byteLength, sha256: hash,
      filename: `receipt-${documentId}.${photo.detected.extension}`, createdAt: new Date().toISOString(), createdBy: actor.userDoc.id, sourceMessageId: messageRef.id });
    return checkpoint;
  });
  const { source, capture } = checkpoint;
  await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(storagePath).save(photo.buffer, { resumable: false,
    metadata: { contentType: photo.detected.contentType, cacheControl: "private, no-store", metadata: { sha256: hash, sourceId, submissionId: metadata.submissionId } } });
  let ocr = null;
  let ocrStatus: "complete" | "partial" | "failed" | "unavailable" = capture.text ? "partial" : "unavailable";
  try { ocr = capture.text ? parseMobilePurchaseOcr(capture.text) : null;
    if (capture.text) ocrStatus = ocr?.amountCents && ocr.items.length && ocr.supplierName && ocr.supplierTaxId && ocr.purchaseDate ? "complete" : "partial";
  } catch { ocrStatus = "failed"; }
  const now = new Date().toISOString();
  const attachment = { id: documentId, filename: `receipt-${documentId}.${photo.detected.extension}`, contentType: photo.detected.contentType,
    size: photo.buffer.byteLength, storagePath, sha256: hash, archiveStatus: "stored" as const, sourceType: "attachment" as const, extractionStatus: "not_attempted" as const, contentDisposition: "attachment" };
  const subject = "Foto de sangria aguardando tratamento financeiro";
  const parsedEmail = classifyFinancialEmail({ subject, text: "", html: null, senderDomain: null });
  const message: Omit<FinancialInboxMessage, "id"> & { localPurchaseId: null } = { workspaceId: actor.workspace_id, unitId, provider: "mobile", providerEmailId: metadata.submissionId,
    providerEventId: metadata.submissionId, messageId: null,
    submittedBy: { userId: actor.userDoc.id, username: actor.userDoc.username ?? "", email: null }, status: "pending_review", receivedAt: now, createdAt: now, updatedAt: now,
    mobilePurchaseWorkflow: CASH_WITHDRAWAL_WORKFLOW, cashEvidenceIdentity: identity, mobilePurchaseFundingSource: "cash_withdrawal",
    subject, from: "Coala Notas", fromAddress: null, senderDomain: null, to: [], originalRecipients: [],
    textPreview: "", textContent: "", classification: { ...parsedEmail.classification, financeLikely: true, marketingLikely: false }, attachments: [attachment],
    withdrawalEvidence: { ...source, unitId, workspaceId: actor.workspace_id },
    ocrSnapshot: { status: ocrStatus, engine: capture.engine, text: capture.text, analysis: ocr, capturedAt: capture.capturedAt },
    mobilePurchaseAnalysis: ocr, mobilePurchaseAnalysisResult: mobilePurchaseAnalysisResult(ocr, null, 0, now, false, false, ocr ? "ocr" : "none"),
    cashAuditStatus: "awaiting_audit", archiveContext: "cashWithdrawalEvidence", archiveDocumentId: archiveRef.id,
    localPurchaseId: null, rawStoragePath: null, rawSha256: null, archiveWarnings: [], linkedExpenseId: null, linkedProvisionId: null,
    obligationId: null, paymentRequestId: null, mobileFiscalVerification: null,
    provisionSuggestion: { status: "not_checked", provisionExpenseId: null, confidence: null, score: null, reasons: [], description: null,
      supplier: null, competence: null, dueDate: null, provisionedAmountCents: null, checkedAt: null },
    creationSuggestion: null, linkResolution: { status: "not_needed", checkedAt: null, sourceDomain: null, message: null },
    bankState: "not_prepared", statementTransactionId: null, resolution: pendingFinancialInboxResolution(), resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
    reviewedAt: null, reviewedBy: null, searchTerms: [], searchIndexVersion: FINANCIAL_INBOX_SEARCH_INDEX_VERSION, searchIndexedAt: now,
    archivedAt: null, archivedBy: null, archivedFromStatus: null, retentionClass: null, purgeEligibleAt: null, retentionPolicyVersion: null };
  message.searchTerms = buildFinancialInboxSearchTerms(message);
  const saved = await db.runTransaction(async transaction => {
    const configRef = db.collection("cashAuditConfigs").doc(actor.workspace_id);
    const [current, held, evidence, archive, configDoc] = await Promise.all([
      transaction.get(messageRef), transaction.get(reservationRef), transaction.get(evidenceRef), transaction.get(archiveRef), transaction.get(configRef)]);
    if (!archive.exists) fail("ARCHIVE_MISSING");
    const permanent = archiveCheckpoint(archive.data()!, binding, identity, documentId);
    if (sourceSnapshotHash(permanent.source) !== sourceSnapshotHash(source)) fail("SOURCE_CHANGED");
    if (current.exists) {
      if (current.get("cashEvidenceIdentity") !== identity) fail("REPLAY_CONFLICT");
      return { data: current.data()!, duplicate: true };
    }
    if (held.exists && (held.get("cashEvidenceIdentity") !== identity || held.get("status") === "cancelled")) fail("RESERVATION_CHANGED");
    if (evidence.exists && evidence.get("source.fingerprint") !== source.fingerprint) fail("SOURCE_CHANGED");
    const financial = await readWithdrawalFinancialOrigin(source, transaction);
    if (financial.kind === "conflict") fail("FINANCIAL_ORIGIN_UNPROVEN");
    const submissions: string[] = evidence.get("submissionIds") ?? [];
    if (financial.kind === "settled" && submissions.length) fail("PHOTO_ALREADY_STORED");
    if (submissions.length >= 20 && !submissions.includes(documentId)) fail("DOCUMENT_LIMIT");
    const auditConfig = cashAuditConfigSchema.safeParse(configDoc.get("config"));
    const window = auditConfig.success && auditConfig.data.unitIds.includes(unitId)
      ? cashAuditWindowForDay(auditConfig.data, date) : null;
    const runRef = window ? db.collection("cashAuditWindows").doc(hashAudit([actor.workspace_id, unitId, window.from, window.through])) : null;
    const run = runRef ? await transaction.get(runRef) : null;
    const pendingRef = runRef ? db.collection("cashAuditPendingDays").doc(hashAudit([runRef.id, date])) : null;
    const pending = run?.exists && pendingRef ? await transaction.get(pendingRef) : null;
    transaction.create(messageRef, message);
    transaction.update(archiveRef, { status: "stored", storedAt: now });
    transaction.set(evidenceRef, { workspaceId: actor.workspace_id, unitId, businessDate: date, source: evidence.exists ? evidence.get("source") : source,
      status: "awaiting_audit", submissionIds: [...new Set([...submissions, documentId])],
      responsibleRole: "cash_closure_auditor", revision: Number(evidence.get("revision") ?? 0) + 1,
      updatedAt: now, ...(evidence.exists ? {} : { createdAt: now, createdBy: actor.userDoc.id }) });
    transaction.create(messageRef.collection("events").doc("cash-evidence-received-v1"), { type: "CASH_WITHDRAWAL_PHOTO_RECEIVED", at: now, actorId: actor.userDoc.id, sourceId, sha256: hash });
    transaction.set(reservationRef, { workflow: CASH_WITHDRAWAL_WORKFLOW, cashEvidenceIdentity: identity, workspaceId: actor.workspace_id,
      ownerId: actor.userDoc.id, submissionId: metadata.submissionId, status: "completed", completedAt: now, deleteAfter: new Date(Date.now() + 180 * 86_400_000) }, { merge: true });
    if (run?.exists && runRef && pendingRef && window) {
      transaction.set(pendingRef, { workspaceId: actor.workspace_id, unitId, runId: runRef.id,
        from: window.from, through: window.through, runDate: window.runDate, day: date,
        reason: "LATE_EVIDENCE", attempts: Number(pending?.get("attempts") ?? 0), nextRetryAt: now, updatedAt: now });
      transaction.update(runRef, { ...(run.get("status") === "complete" ? { status: "needs_review" } : {}),
        pendingDays: Number(run.get("pendingDays") ?? 0) + (pending?.exists ? 0 : 1),
        reason: "LATE_EVIDENCE", updatedAt: now });
    }
    return { data: message, duplicate: false };
  });
  return await cashEvidenceResponse(documentId, saved.data, saved.duplicate);
}

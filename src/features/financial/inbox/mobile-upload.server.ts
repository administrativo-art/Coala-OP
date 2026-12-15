import { getStorage } from "firebase-admin/storage";
import { createHash } from "node:crypto";

import { adminApp } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";
import type { ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";

import { classifyFinancialEmail } from "./parser";
import { listLocalPurchaseAccounts } from "@/features/purchasing/local-purchase-catalog.server";
import { listLocalPurchaseProducts, recallLocalPurchaseItemLinks } from "@/features/purchasing/local-purchase-stock.server";
import { classifyMobileOcrAccount, extractMobilePurchaseDocuments } from "./mobile-purchase-extraction.server";
import { chooseMobileOcrFallback, parseMobilePurchaseOcr } from "./mobile-ocr";
import { verifyMobileFiscalDocuments } from "./mobile-fiscal-verification.server";
import { mobileOpenAiModel } from "./mobile-openai-models.server";
import { CASH_WITHDRAWAL_WORKFLOW, assertCashEvidenceReadAccess, cashEvidencePendingResponse, cashEvidenceResponse, ingestCashWithdrawalEvidence } from "./cash-withdrawal-evidence.server";
import {
  buildFinancialInboxSearchTerms,
  FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
} from "./search-index";
import {
  discardedFinancialInboxResolution,
  FINANCIAL_INBOX_RESOLUTION_VERSION,
  pendingFinancialInboxResolution,
} from "./resolution-contract";
import type { FinancialInboxAttachment, FinancialInboxMessage } from "./types";
import {
  mobileInboxDocumentId,
  mobilePurchaseMayOmitPaymentProof,
  type DetectedMobileInboxFile,
  type MobileInboxUploadMetadata,
  type MobilePurchaseAnalysis,
  type MobilePurchaseAnalysisResult,
  mobilePurchaseAnalysisResult,
  mergeAutomaticMobileReading,
  mobileReanalysisEligibility,
  mobileReanalysisCompletionAllowed,
  initialMobileUploadReservationDecision,
} from "./mobile-upload";

function safeExtractionReason(error: unknown): MobilePurchaseAnalysisResult["reason"] {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return "timeout";
  if (error instanceof SyntaxError) return "invalid_response";
  return "service_unavailable";
}

async function extractWithAutomaticFallback(params: Parameters<typeof extractMobilePurchaseDocuments>[0] & {
  beforeModelCall?: (stage: "account_fallback" | "visual_fallback") => Promise<void>;
}) {
  let reason: MobilePurchaseAnalysisResult["reason"] = null;
  let analysis = params.metadata.ocrEngine === "mlkit-text-recognition-v2" && params.metadata.ocrText
    ? parseMobilePurchaseOcr(params.metadata.ocrText) : null;
  const usage: NonNullable<MobilePurchaseAnalysisResult["usage"]> = [];
  let openaiCalls = 0;
  const hasApiKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  const ocrAvailable = Boolean(analysis);
  const fallback = chooseMobileOcrFallback(analysis, params.accounts.length,
    params.metadata.fundingSource === "company_payment" && !params.paymentProofs.length);
  if (fallback !== "none") {
    if (!hasApiKey) reason = "not_configured";
    else if (fallback === "account" && analysis) {
      openaiCalls = 1;
      const startedAt = Date.now();
      try {
        await params.beforeModelCall?.("account_fallback");
        const accountId = await classifyMobileOcrAccount(analysis, params.accounts, (entry) => usage.push({ stage: "account_fallback", ...entry }), params.beforeExternalTransfer);
        analysis.suggestedAccountId = accountId;
      } catch (error) { reason = safeExtractionReason(error); }
      if (!usage.length) usage.push({ stage: "account_fallback", model: mobileOpenAiModel("account_fallback"),
        inputTokens: 0, outputTokens: 0, durationMs: Date.now() - startedAt, usageKnown: false });
    } else {
      openaiCalls = 1;
      const startedAt = Date.now();
      await params.beforeModelCall?.("visual_fallback");
      const visual = await extractMobilePurchaseDocuments({ ...params, timeoutBudgetMs: 75_000,
        onUsage: (entry) => usage.push({ stage: "visual_fallback", ...entry }) }).catch((error: unknown) => { reason = safeExtractionReason(error); return null; });
      if (!usage.length) usage.push({ stage: "visual_fallback", model: mobileOpenAiModel("visual_fallback"),
        inputTokens: 0, outputTokens: 0, durationMs: Date.now() - startedAt, usageKnown: false });
      analysis = mergeAutomaticMobileReading(analysis, visual);
    }
  }
  return { analysis, reason, automaticFallbackAttempted: ocrAvailable && openaiCalls > 0, source: analysis ? (ocrAvailable ? openaiCalls ? "ocr_plus_openai" as const : "ocr" as const : "openai" as const) : "none" as const, openaiCalls, usage };
}

function safeSegment(value: string, fallback: string) {
  const normalized = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  return normalized.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_+/g, "_").slice(0, 160) || fallback;
}

function mobileAnalysis(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const data = snapshot.data() as FinancialInboxMessage | undefined;
  const dedicated = snapshot.get("mobilePurchaseAnalysis") as MobilePurchaseAnalysis | null | undefined;
  if (dedicated) return dedicated;
  const hints = data?.attachments?.flatMap((attachment) => attachment.extractedHints ? [attachment.extractedHints] : [])[0] ?? null;
  return {
    supplierName: hints?.supplierName ?? data?.classification?.supplierName ?? null,
    supplierTaxId: hints?.supplierTaxId ?? data?.classification?.billingIdentity?.supplierTaxId ?? null,
    purchaseDate: hints?.documentDate ?? hints?.dueDate ?? null,
    amountCents: hints?.amountCents ?? data?.classification?.amountCents ?? null,
    items: hints?.purchaseItems ?? [],
    confidence: hints?.confidence ?? data?.classification?.confidence ?? "low",
  };
}

export async function getFinancialMobileUploadStatus(params: { actor: ServerUserContext; submissionId: string }) {
  const id = mobileInboxDocumentId(params.actor.workspace_id, params.submissionId);
  const [message, reservation] = await Promise.all([
    financialDbAdmin.collection("financialInboxMessages").doc(id).get(),
    financialDbAdmin.collection("mobileInboxUploadReservations").doc(id).get(),
  ]);
  if (message.exists) {
    if (message.get("workspaceId") !== params.actor.workspace_id || message.get("provider") !== "mobile" || message.get("providerEmailId") !== params.submissionId || message.get("submittedBy.userId") !== params.actor.userDoc.id) {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_STATUS_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Envio indisponível." });
    }
    if (message.get("mobilePurchaseWorkflow") === CASH_WITHDRAWAL_WORKFLOW) {
      assertCashEvidenceReadAccess(message.data()!, params.actor);
      return cashEvidenceResponse(id, message.data()!);
    }
    return { id, status: String(message.get("status") || "pending_review"), analysis: mobileAnalysis(message), analysisResult: message.get("mobilePurchaseAnalysisResult") ?? null };
  }
  if (reservation.exists) {
    if (reservation.get("workspaceId") !== params.actor.workspace_id || reservation.get("submissionId") !== params.submissionId || reservation.get("ownerId") !== params.actor.userDoc.id) {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_STATUS_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Envio indisponível." });
    }
    if (reservation.get("workflow") === CASH_WITHDRAWAL_WORKFLOW) {
      const archive = await financialDbAdmin.collection("cashWithdrawalDocuments").doc(id).get();
      if (!archive.exists) throw new AppError({ code: "CASH_EVIDENCE_ARCHIVE_MISSING", kind: "CONFLICT", safeMessage: "A referência da foto precisa de conferência. Preserve o envio no aparelho." });
      return cashEvidencePendingResponse(id, params.submissionId, archive.data()!, params.actor, reservation.get("expiresAt"));
    }
    return { id, status: reservation.get("status") === "cancelled" ? "cancelled" : Date.parse(String(reservation.get("expiresAt") ?? "")) > Date.now() ? "processing" : "expired", analysis: null, analysisResult: null };
  }
  const archive = await financialDbAdmin.collection("cashWithdrawalDocuments").doc(id).get();
  if (archive.exists) return cashEvidencePendingResponse(id, params.submissionId, archive.data()!, params.actor);
  return { id, status: "not_found", analysis: null, analysisResult: null };
}

type MobileUploadDocument = { originalFilename: string; buffer: Buffer; detected: DetectedMobileInboxFile };
const sha256Of = (document: MobileUploadDocument) => createHash("sha256").update(document.buffer).digest("hex");
const sameHashes = (left: string[], right: string[]) => left.length === right.length && [...left].sort().join() === [...right].sort().join();
type InitialAnalysisCheckpoint = { analysis: MobilePurchaseAnalysis | null; analysisResult: MobilePurchaseAnalysisResult; fiscalVerification: FinancialInboxMessage["mobileFiscalVerification"] };
const reservationRetention = () => new Date(Date.now() + 180 * 24 * 60 * 60_000);

export async function ingestFinancialMobileUpload(params: {
  actor: ServerUserContext;
  metadata: MobileInboxUploadMetadata;
  receipts: MobileUploadDocument[];
  paymentProofs: MobileUploadDocument[];
}) {
  const { actor, metadata } = params;
  if (metadata.fundingSource === "cash_withdrawal") return ingestCashWithdrawalEvidence(params);
  const documentId = mobileInboxDocumentId(actor.workspace_id, metadata.submissionId);
  const reference = financialDbAdmin.collection("financialInboxMessages").doc(documentId);
  function assertMatchingReplay(snapshot: FirebaseFirestore.DocumentSnapshot) {
    const existingAttachments = snapshot.get("attachments");
    const storedHashes = (prefix: string) => (Array.isArray(existingAttachments) ? existingAttachments : [])
      .filter((attachment) => String(attachment?.filename ?? "").startsWith(prefix))
      .map((attachment) => String(attachment?.sha256 ?? ""));
    if (snapshot.get("submittedBy.userId") !== actor.userDoc.id
      || snapshot.get("mobilePurchaseFundingSource") !== metadata.fundingSource
      || !sameHashes(storedHashes("receipt-"), params.receipts.map(sha256Of))
      || !sameHashes(storedHashes("payment-proof-"), params.paymentProofs.map(sha256Of))) {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_REPLAY_CONFLICT", kind: "CONFLICT", safeMessage: "Este identificador de envio já foi usado com outros documentos." });
    }
  }
  const existing = await reference.get();
  if (existing.exists) {
    assertMatchingReplay(existing);
    return {
      id: documentId,
      duplicate: true,
      status: String(existing.get("status") || "pending_review") as FinancialInboxMessage["status"],
      analysis: mobileAnalysis(existing),
      analysisResult: existing.get("mobilePurchaseAnalysisResult") ?? null,
    };
  }

  const reservationRef = financialDbAdmin.collection("mobileInboxUploadReservations").doc(documentId);
  const receiptHashes = params.receipts.map(sha256Of);
  const proofHashes = params.paymentProofs.map(sha256Of);
  const reservation = await financialDbAdmin.runTransaction(async (transaction) => {
    const [current, held] = await Promise.all([transaction.get(reference), transaction.get(reservationRef)]);
    const sameBase = held.exists && held.get("ownerId") === actor.userDoc.id && held.get("workspaceId") === actor.workspace_id && held.get("submissionId") === metadata.submissionId
      && held.get("fundingSource") === metadata.fundingSource && sameHashes(held.get("receiptHashes") ?? [], receiptHashes);
    const sameProofs = held.exists && sameHashes(held.get("proofHashes") ?? [], proofHashes);
    // A blocked upload may add its missing payment proof under the same submission ID.
    const proofContinuation = sameBase && held.get("status") === "proof_required" && !sameProofs
      && !(held.get("proofHashes") ?? []).length && proofHashes.length > 0;
    const decision = initialMobileUploadReservationDecision(current.exists, held.exists ? {
      sameIdentity: sameBase && (sameProofs || proofContinuation),
      status: String(held.get("status") ?? ""), expiresAt: String(held.get("expiresAt") ?? ""), generation: Number(held.get("generation") ?? 0),
    } : null, Date.now());
    if (decision === "complete") { assertMatchingReplay(current); return { kind: "complete" as const, generation: 0 }; }
    if (decision === "conflict") throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_REPLAY_CONFLICT", kind: "CONFLICT", safeMessage: "Este identificador de envio já foi usado com outros documentos." });
    if (decision === "cancelled") throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_CANCELLED", kind: "CONFLICT", safeMessage: "Este envio foi cancelado." });
    if (decision === "processing") return { kind: "processing" as const, generation: Number(held.get("generation") ?? 1) };
    const generation = Number(held.get("generation") ?? 0) + 1;
    const history = Array.isArray(held.get("attemptHistory")) ? held.get("attemptHistory") as Array<Record<string, unknown>> : [];
    const unfinished = sameProofs && !held.get("checkpoint") && history.at(-1)?.outcome === "model_started" ? history.at(-1) : null;
    // The previous model output may have been lost between the API response and the
    // checkpoint commit. Keep the note recoverable, but never pay again automatically.
    const uncertainUsage: NonNullable<MobilePurchaseAnalysisResult["usage"]> = unfinished ? [{
      stage: unfinished.stage === "account_fallback" ? "account_fallback" : "visual_fallback",
      model: String(unfinished.model ?? mobileOpenAiModel(unfinished.stage === "account_fallback" ? "account_fallback" : "visual_fallback")), inputTokens: 0, outputTokens: 0, durationMs: 0, usageKnown: false,
    }, ...(unfinished.fiscalAttempted ? [{ stage: "fiscal_verification" as const, model: String(unfinished.fiscalModel ?? mobileOpenAiModel("fiscal_verification")),
      inputTokens: 0, outputTokens: 0, durationMs: 0, usageKnown: false }] : [])] : [];
    const uncertainCheckpoint: InitialAnalysisCheckpoint | null = unfinished ? { analysis: null, fiscalVerification: null,
      analysisResult: mobilePurchaseAnalysisResult(null, "service_unavailable", 1, new Date().toISOString(), true, true, "none", uncertainUsage.length, uncertainUsage) } : null;
    const checkpoint = sameProofs ? (held.get("checkpoint") as InitialAnalysisCheckpoint | null) ?? uncertainCheckpoint : null;
    const analysisAttemptCount = Number(held.get("analysisAttemptCount") ?? 0) + (checkpoint ? 0 : 1);
    if (analysisAttemptCount > 5) throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_ATTEMPTS_EXHAUSTED", kind: "CONFLICT", safeMessage: "Limite de leituras atingido para este envio." });
    const attemptHistory = checkpoint ? unfinished ? [...history.slice(0, -1), { ...unfinished, outcome: "unknown", openaiCalls: uncertainUsage.length, usage: uncertainUsage }] : history
      : [...history.slice(-4), { attempt: analysisAttemptCount, generation, at: new Date().toISOString(), outcome: "reserved", openaiCalls: null, usage: [] }];
    const data = { ownerId: actor.userDoc.id, workspaceId: actor.workspace_id, submissionId: metadata.submissionId, fundingSource: metadata.fundingSource,
      receiptHashes, proofHashes, status: "processing", generation, startedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      deleteAfter: reservationRetention(), analysisAttemptCount, attemptHistory, checkpoint };
    if (held.exists) transaction.update(reservationRef, data);
    else transaction.create(reservationRef, data);
    return { kind: "reserved" as const, generation, checkpoint };
  });
  if (reservation.kind !== "reserved") {
    const current = await reference.get();
    if (current.exists) {
      assertMatchingReplay(current);
      return { id: documentId, duplicate: true, status: String(current.get("status") || "pending_review"), analysis: mobileAnalysis(current), analysisResult: current.get("mobilePurchaseAnalysisResult") ?? null };
    }
    return { id: documentId, duplicate: true, status: "processing" as const, analysis: null, analysisResult: null };
  }

  try {

  // Decide the proof exception from the actual document before accepting or archiving a new upload.
  const products = actor.isDefaultAdmin || actor.permissions.app?.localPurchase?.stockEntry === true
    ? await listLocalPurchaseProducts().catch(() => [])
    : [];
  const accounts = await listLocalPurchaseAccounts().catch(() => null);
  const assertReservationCurrent = () => financialDbAdmin.runTransaction(async (transaction) => {
    const held = await transaction.get(reservationRef);
    if (!held.exists || held.get("generation") !== reservation.generation || held.get("status") !== "processing") {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_RESERVATION_STALE", kind: "CONFLICT", safeMessage: "O envio mudou durante a leitura." });
    }
  });
  if (!reservation.checkpoint && process.env.OPENAI_API_KEY?.trim()) {
    const ocr = metadata.ocrEngine === "mlkit-text-recognition-v2" && metadata.ocrText ? parseMobilePurchaseOcr(metadata.ocrText) : null;
    const planned = chooseMobileOcrFallback(ocr, (accounts ?? []).length, metadata.fundingSource === "company_payment" && !params.paymentProofs.length);
    if (planned !== "none") await financialDbAdmin.runTransaction(async (transaction) => {
      const held = await transaction.get(reservationRef);
      if (!held.exists || held.get("generation") !== reservation.generation || held.get("status") !== "processing") throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_RESERVATION_STALE", kind: "CONFLICT", safeMessage: "O envio mudou durante a leitura." });
      const history = Array.isArray(held.get("attemptHistory")) ? held.get("attemptHistory") as Array<Record<string, unknown>> : [];
      transaction.update(reservationRef, { attemptHistory: [...history.slice(0, -1), { ...history.at(-1), outcome: "model_started",
        stage: planned === "account" ? "account_fallback" : "visual_fallback",
        model: mobileOpenAiModel(planned === "account" ? "account_fallback" : "visual_fallback"),
        fiscalModel: mobileOpenAiModel("fiscal_verification"),
        openaiCalls: 1, usage: [] }] });
    });
  }
  const extracted = reservation.checkpoint ? null : await extractWithAutomaticFallback({
    metadata,
    products,
    accounts: accounts ?? [],
    receipts: params.receipts.map((document) => ({ buffer: document.buffer, filename: document.originalFilename, detected: document.detected })),
    paymentProofs: params.paymentProofs.map((document) => ({ buffer: document.buffer, filename: document.originalFilename, detected: document.detected })),
    beforeExternalTransfer: assertReservationCurrent,
  });
  const analysis = reservation.checkpoint ? reservation.checkpoint.analysis : extracted!.analysis;
  const receiptSha256s = params.receipts.map(sha256Of);
  const fiscalUsage: NonNullable<MobilePurchaseAnalysisResult["usage"]> = [];
  const fiscalVerification = reservation.checkpoint ? reservation.checkpoint.fiscalVerification : metadata.fundingSource === "company_payment" && !params.paymentProofs.length
    ? await verifyMobileFiscalDocuments({ analysis, receipts: params.receipts, receiptSha256s,
      onUsage: (entry) => fiscalUsage.push({ stage: "fiscal_verification", ...entry }),
      beforeExternalTransfer: assertReservationCurrent,
      onAttempt: () => financialDbAdmin.runTransaction(async (transaction) => {
        const held = await transaction.get(reservationRef);
        if (!held.exists || held.get("generation") !== reservation.generation || held.get("status") !== "processing") throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_RESERVATION_STALE", kind: "CONFLICT", safeMessage: "O envio mudou durante a leitura." });
        const history = Array.isArray(held.get("attemptHistory")) ? held.get("attemptHistory") as Array<Record<string, unknown>> : [];
        transaction.update(reservationRef, { attemptHistory: [...history.slice(0, -1), { ...history.at(-1), fiscalAttempted: true }] });
      }) }) : null;
  const analysisResult = reservation.checkpoint?.analysisResult ?? mobilePurchaseAnalysisResult(analysis, extracted!.reason, 1, new Date().toISOString(), extracted!.automaticFallbackAttempted, true,
    extracted!.source, extracted!.openaiCalls + fiscalUsage.length, [...extracted!.usage, ...fiscalUsage]);
  if (!reservation.checkpoint) {
    await financialDbAdmin.runTransaction(async (transaction) => {
      const held = await transaction.get(reservationRef);
      if (!held.exists || held.get("generation") !== reservation.generation || held.get("status") !== "processing") throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_RESERVATION_STALE", kind: "CONFLICT", safeMessage: "O envio mudou durante a leitura." });
      const history = Array.isArray(held.get("attemptHistory")) ? held.get("attemptHistory") as Array<Record<string, unknown>> : [];
      transaction.update(reservationRef, { checkpoint: { analysis, analysisResult, fiscalVerification },
        attemptHistory: [...history.slice(0, -1), { ...history.at(-1), outcome: "analyzed", openaiCalls: analysisResult.openaiCalls, usage: analysisResult.usage ?? [] }] });
    });
  }
  const receiptAttachmentsForCheck = params.receipts.map((document, index) => ({ filename: `receipt-${index}`, contentType: document.detected.contentType, archiveStatus: "stored", sha256: sha256Of(document) }));
  if (metadata.fundingSource === "company_payment" && !params.paymentProofs.length
    && !mobilePurchaseMayOmitPaymentProof(analysis, fiscalVerification, receiptAttachmentsForCheck)) {
    throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_PAYMENT_PROOF_REQUIRED", kind: "VALIDATION", safeMessage: "Anexe o comprovante; sem ele, apenas NF-e, DANFE ou NFC-e com protocolo de autorização legível pode prosseguir. Documento em contingência pendente não dispensa comprovante." });
  }
  if (analysis) {
    // A confirmed historical item link outranks the model suggestion and resolves the operational treatment.
    const remembered = await recallLocalPurchaseItemLinks(
      { workspaceId: actor.workspace_id, supplierTaxId: analysis.supplierTaxId, supplierName: analysis.supplierName },
      analysis.items.map((item) => item.description),
    ).catch(() => analysis.items.map(() => null));
    analysis.items.forEach((item, index) => {
      const productId = remembered[index];
      if (!productId || !products.some((product) => product.id === productId)) return;
      if (item.productId !== productId) item.packages = item.quantity;
      item.productId = productId;
      item.aiTreatment = "existing_item";
      item.aiConfidence = "high";
      item.aiReason = "Vínculo confirmado em compra anterior do mesmo fornecedor.";
    });
  }

  const now = new Date().toISOString();
  const receivedAt = metadata.capturedAt ?? now;
  async function storeDocument(role: "receipt" | "payment-proof", document: MobileUploadDocument) {
    const filenameBase = safeSegment(document.originalFilename, `${role}.${document.detected.extension}`).replace(/\.[^.]+$/, "");
    const filename = `${role}-${filenameBase}.${document.detected.extension}`;
    const fileHash = createHash("sha256").update(document.buffer).digest("hex");
    const attachmentId = `mobile-${role}-${fileHash.slice(0, 20)}`;
    const storagePath = `financial-inbox/${safeSegment(actor.workspace_id, "workspace")}/${documentId}/attachments/${attachmentId}-${filename}`;
    await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(storagePath).save(document.buffer, {
      resumable: false,
      metadata: { contentType: document.detected.contentType, cacheControl: "private, no-store", metadata: {
        sha256: fileHash, source: "coala-notas-android", documentRole: role, workspaceId: actor.workspace_id,
        submittedBy: actor.userDoc.id, submissionId: metadata.submissionId,
      } },
    });
    const attachment: FinancialInboxAttachment = {
      id: attachmentId, filename, contentType: document.detected.contentType, size: document.buffer.byteLength,
      contentDisposition: "attachment", storagePath, sha256: fileHash, archiveStatus: "stored", sourceType: "attachment", extractionStatus: "not_attempted",
    };
    return { attachment, fileHash };
  }
  const storedReceipts: Array<Awaited<ReturnType<typeof storeDocument>>> = [];
  for (const document of params.receipts) storedReceipts.push(await storeDocument("receipt", document));
  const storedPaymentProofs: Array<Awaited<ReturnType<typeof storeDocument>>> = [];
  for (const document of params.paymentProofs) storedPaymentProofs.push(await storeDocument("payment-proof", document));
  const storedReceipt = storedReceipts[0]!;
  const attachments = [...storedReceipts, ...storedPaymentProofs].map((stored) => stored.attachment);
  const note = metadata.note?.trim() ?? "";
  const subject = note || `Nota de compra enviada pelo aplicativo: ${storedReceipt.attachment.filename}`;
  const parsed = classifyFinancialEmail({ subject, text: note, html: null, senderDomain: null });
  const username = String(actor.userDoc.username || actor.decoded.email || "Usuário do Coala One");
  const email = typeof actor.decoded.email === "string" ? actor.decoded.email : null;
  const message: Omit<FinancialInboxMessage, "id"> = {
    workspaceId: actor.workspace_id,
    provider: "mobile",
    providerEmailId: metadata.submissionId,
    providerEventId: metadata.submissionId,
    submittedBy: { userId: actor.userDoc.id, username, email },
    messageId: null,
    status: "pending_review",
    from: `${username} · Coala Notas`,
    fromAddress: email,
    senderDomain: null,
    to: [],
    originalRecipients: [],
    subject,
    receivedAt,
    textPreview: parsed.textPreview,
    textContent: parsed.textContent,
    classification: {
      ...parsed.classification,
      financeLikely: true,
      marketingLikely: false,
    },
    attachments,
    mobilePurchaseFundingSource: metadata.fundingSource,
    mobilePurchaseAnalysis: analysis,
    mobilePurchaseAnalysisResult: analysisResult,
    mobileFiscalVerification: fiscalVerification,
    rawStoragePath: null,
    rawSha256: null,
    archiveWarnings: [],
    linkedExpenseId: null,
    linkedProvisionId: null,
    obligationId: null,
    paymentRequestId: null,
    provisionSuggestion: {
      status: "not_checked",
      provisionExpenseId: null,
      confidence: null,
      score: null,
      reasons: [],
      description: null,
      supplier: null,
      competence: parsed.classification.competence,
      dueDate: null,
      provisionedAmountCents: null,
      checkedAt: null,
    },
    creationSuggestion: null,
    linkResolution: { status: "not_needed", checkedAt: null, sourceDomain: null, message: null },
    bankState: "not_prepared",
    statementTransactionId: null,
    resolution: pendingFinancialInboxResolution(),
    resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
    reviewedAt: null,
    reviewedBy: null,
    searchTerms: [],
    searchIndexVersion: FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
    searchIndexedAt: now,
    archivedAt: null,
    archivedBy: null,
    archivedFromStatus: null,
    retentionClass: null,
    purgeEligibleAt: null,
    retentionPolicyVersion: null,
    createdAt: now,
    updatedAt: now,
  };
  message.searchTerms = buildFinancialInboxSearchTerms(message);

  await financialDbAdmin.runTransaction(async (transaction) => {
    const [current, held] = await Promise.all([transaction.get(reference), transaction.get(reservationRef)]);
    if (current.exists || held.get("generation") !== reservation.generation || held.get("status") !== "processing") {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_RESERVATION_STALE", kind: "CONFLICT", safeMessage: "O envio mudou durante a leitura." });
    }
    transaction.create(reference, message);
    transaction.create(reference.collection("events").doc("mobile-document-submitted-v1"), {
      type: "MOBILE_DOCUMENT_SUBMITTED",
      at: now,
      actorId: actor.userDoc.id,
      submissionId: metadata.submissionId,
      receiptSha256: storedReceipt.fileHash,
      paymentProofSha256: storedPaymentProofs[0]?.fileHash ?? null,
      receiptSha256s: storedReceipts.map((stored) => stored.fileHash),
      paymentProofSha256s: storedPaymentProofs.map((stored) => stored.fileHash),
      fundingSource: metadata.fundingSource,
    });
    transaction.update(reservationRef, { status: "completed", completedAt: now });
  });

  if (!analysis) {
    await reference.collection("events").doc().create({ type: "DOCUMENT_ANALYSIS_FAILED", at: new Date().toISOString(), actorId: "system:financial-inbox", reason: analysisResult.reason });
  }

  const refreshed = await reference.get();
  return {
    id: documentId,
    duplicate: false,
    status: String(refreshed.get("status") || "pending_review") as FinancialInboxMessage["status"],
    analysis: mobileAnalysis(refreshed),
    analysisResult: refreshed.get("mobilePurchaseAnalysisResult") ?? null,
  };
  } catch (error) {
    await financialDbAdmin.runTransaction(async (transaction) => {
      const [held, current] = await Promise.all([transaction.get(reservationRef), transaction.get(reference)]);
      if (!current.exists && held.exists && held.get("generation") === reservation.generation && held.get("status") === "processing") transaction.update(reservationRef, {
        status: error instanceof AppError && error.code === "FINANCIAL_INBOX_MOBILE_PAYMENT_PROOF_REQUIRED" ? "proof_required" : "failed",
        expiresAt: new Date().toISOString(), deleteAfter: reservationRetention(),
      });
    }).catch(() => undefined);
    throw error;
  }
}

/**
 * The sender gives up a note that was read but never confirmed: the inbox entry is discarded so nobody
 * reviews it, and the withdrawal it pointed to is free for another note. Nothing was posted yet, so
 * there is no expense, stock or link to undo. A confirmed purchase is reversed elsewhere, never here.
 */
export async function cancelFinancialMobileUpload(params: { actor: ServerUserContext; submissionId: string }) {
  const { actor } = params;
  const reference = financialDbAdmin.collection("financialInboxMessages").doc(mobileInboxDocumentId(actor.workspace_id, params.submissionId));
  const reservationRef = financialDbAdmin.collection("mobileInboxUploadReservations").doc(reference.id);
  const now = new Date().toISOString();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    // Never uploaded (or another workspace): the phone only has to drop its copy.
    if (!snapshot.exists || snapshot.get("workspaceId") !== actor.workspace_id || snapshot.get("provider") !== "mobile") {
      const [reservation, archive] = await Promise.all([transaction.get(reservationRef), transaction.get(financialDbAdmin.collection("cashWithdrawalDocuments").doc(reference.id))]);
      if (archive.exists) return { ...cashEvidencePendingResponse(reference.id, params.submissionId, archive.data()!, actor, reservation.get("expiresAt")), cancellation: "preserved" as const };
      if (!reservation.exists || reservation.get("workspaceId") !== actor.workspace_id || reservation.get("submissionId") !== params.submissionId) return { status: "not_found" as const };
      if (!actor.isDefaultAdmin && reservation.get("ownerId") !== actor.userDoc.id) throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_CANCEL_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "O envio pertence a outro usuário." });
      if (reservation.get("workflow") === CASH_WITHDRAWAL_WORKFLOW) throw new AppError({ code: "CASH_EVIDENCE_ARCHIVE_MISSING", kind: "CONFLICT", safeMessage: "A referência da foto precisa de conferência. Preserve o envio no aparelho." });
      if (reservation.get("status") !== "cancelled") transaction.update(reservationRef, { status: "cancelled", cancelledAt: now });
      return { status: "cancelled" as const };
    }
    if (!actor.isDefaultAdmin && snapshot.get("submittedBy.userId") !== actor.userDoc.id) {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_CANCEL_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "O envio pertence a outro usuário." });
    }
    if (snapshot.get("mobilePurchaseWorkflow") === CASH_WITHDRAWAL_WORKFLOW) {
      assertCashEvidenceReadAccess(snapshot.data()!, actor);
      return { ...await cashEvidenceResponse(reference.id, snapshot.data()!), cancellation: "already_received" as const };
    }
    if (snapshot.get("localPurchaseId")) {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_CANCEL_CONFIRMED", kind: "CONFLICT", safeMessage: "A compra já foi confirmada; peça o estorno em Compras." });
    }
    if (snapshot.get("status") === "ignored") return { status: "cancelled" as const };
    if (snapshot.get("status") !== "pending_review") {
      throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_CANCEL_STATE", kind: "CONFLICT", safeMessage: "O financeiro já tratou este envio." });
    }
    const activeOperation = snapshot.get("mobilePurchaseAnalysisOperation") as { key?: string; attempt?: number } | null;
    const attemptHistory = snapshot.get("mobilePurchaseAnalysisAttemptHistory");
    transaction.set(reference, {
      status: "ignored",
      mobilePurchaseAnalysisOperation: null,
      ...(activeOperation && Array.isArray(attemptHistory) ? { mobilePurchaseAnalysisAttemptHistory: attemptHistory.map((entry: Record<string, unknown>) =>
        entry.attempt === activeOperation.attempt ? { ...entry, outcome: "cancelled" } : entry) } : {}),
      resolution: discardedFinancialInboxResolution({ mode: "manual", at: now, by: actor.decoded.uid, reasons: ["nota cancelada no aplicativo por quem enviou"] }),
      resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
      reviewedAt: now,
      reviewedBy: actor.decoded.uid,
      updatedAt: now,
    }, { merge: true });
    transaction.create(reference.collection("events").doc(), {
      type: "MOBILE_UPLOAD_CANCELLED",
      at: now,
      actorId: actor.decoded.uid,
      actorEmail: actor.decoded.email ?? null,
    });
    return { status: "cancelled" as const };
  });
}

/** A retry reads the original private files; it never creates a second inbox entry or purchase. */
export async function reanalyzeFinancialMobileUpload(params: { actor: ServerUserContext; submissionId: string; attemptKey: string }) {
  const { actor, submissionId, attemptKey } = params;
  const reference = financialDbAdmin.collection("financialInboxMessages").doc(mobileInboxDocumentId(actor.workspace_id, submissionId));
  type ManualCheckpoint = { analysis: MobilePurchaseAnalysis | null; analysisResult: MobilePurchaseAnalysisResult };
  type ManualOperation = { key: string; startedAt: string; attempt: number; state: "reserved" | "model_started" | "checkpointed";
    stage?: "account_fallback" | "visual_fallback"; model?: string; checkpoint?: ManualCheckpoint };
  const stale = () => new AppError({ code: "MOBILE_REANALYZE_STALE", kind: "CONFLICT", safeMessage: "O envio mudou durante a leitura; o resultado foi descartado." });
  const operationAllowed = (snapshot: FirebaseFirestore.DocumentSnapshot, operation: ManualOperation | null) =>
    snapshot.exists && mobileReanalysisCompletionAllowed({ status: snapshot.get("status"), localPurchaseId: snapshot.get("localPurchaseId"), operation },
      { key: attemptKey, attempt: operation?.attempt ?? -1 });
  const historyOf = (snapshot: FirebaseFirestore.DocumentSnapshot) =>
    (Array.isArray(snapshot.get("mobilePurchaseAnalysisAttemptHistory")) ? snapshot.get("mobilePurchaseAnalysisAttemptHistory") : []) as Array<Record<string, unknown>>;
  const updateHistory = (history: Array<Record<string, unknown>>, attempt: number, fields: Record<string, unknown>) =>
    history.map((entry) => entry.attempt === attempt ? { ...entry, ...fields } : entry);
  const finish = (checkpoint: ManualCheckpoint, attempt: number, startedAt: number) => financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const operation = snapshot.get("mobilePurchaseAnalysisOperation") as ManualOperation | null;
    if (!operationAllowed(snapshot, operation) || operation?.attempt !== attempt || operation.state !== "checkpointed") throw stale();
    const usedKeys = snapshot.get("mobilePurchaseUsedAttemptKeys") as string[] | undefined;
    const completedAt = new Date().toISOString();
    transaction.update(reference, { ...(checkpoint.analysis ? { mobilePurchaseAnalysis: checkpoint.analysis } : {}),
      mobilePurchaseAnalysisResult: checkpoint.analysisResult, mobilePurchaseAnalysisOperation: null,
      mobilePurchaseUsedAttemptKeys: [...(Array.isArray(usedKeys) ? usedKeys : []), attemptKey],
      mobilePurchaseAnalysisAttemptHistory: updateHistory(historyOf(snapshot), attempt, { outcome: "completed", completedAt }), updatedAt: completedAt });
    transaction.create(reference.collection("events").doc(), { type: "MOBILE_PURCHASE_ANALYSIS_COMPLETED", at: completedAt,
      actorId: actor.userDoc.id, attempt, status: checkpoint.analysisResult.status, reason: checkpoint.analysisResult.reason,
      durationMs: Date.now() - startedAt });
    return { id: reference.id, status: "completed" as const, analysis: checkpoint.analysis ?? mobileAnalysis(snapshot), analysisResult: checkpoint.analysisResult };
  });
  const now = new Date();
  const reservation = await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const eligibility = mobileReanalysisEligibility({ workspaceId: snapshot.get("workspaceId"), provider: snapshot.get("provider"), submissionId: snapshot.get("providerEmailId"), ownerId: snapshot.get("submittedBy.userId"), status: snapshot.get("status"), localPurchaseId: snapshot.get("localPurchaseId") }, { workspaceId: actor.workspace_id, submissionId, ownerId: actor.userDoc.id });
    if (!snapshot.exists || eligibility === "not_found") {
      throw new AppError({ code: "MOBILE_REANALYZE_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Envio não encontrado." });
    }
    if (eligibility === "forbidden") {
      throw new AppError({ code: "MOBILE_REANALYZE_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "O envio pertence a outro usuário." });
    }
    if (snapshot.get("mobilePurchaseWorkflow") === CASH_WITHDRAWAL_WORKFLOW) throw new AppError({ code: "CASH_EVIDENCE_REVIEW_UNAVAILABLE", kind: "VALIDATION", safeMessage: "A foto foi recebida como evidência da sangria; não há leitura de compra para refazer neste fluxo." });
    if (eligibility === "state") {
      throw new AppError({ code: "MOBILE_REANALYZE_STATE", kind: "CONFLICT", safeMessage: "Este envio não está disponível para nova leitura." });
    }
    const previous = snapshot.get("mobilePurchaseAnalysisOperation") as ManualOperation | null;
    const history = historyOf(snapshot);
    const usedKeys = snapshot.get("mobilePurchaseUsedAttemptKeys") as string[] | undefined;
    if (usedKeys?.includes(attemptKey)) return { kind: "completed" as const, attempt: history.find((entry) => entry.key === attemptKey)?.attempt ?? 0 };
    if (previous?.key === attemptKey) {
      if (previous.state === "checkpointed" && previous.checkpoint) return { kind: "checkpointed" as const, attempt: previous.attempt, checkpoint: previous.checkpoint, startedAt: Date.parse(previous.startedAt) };
      if (Date.now() - Date.parse(previous.startedAt) < 180_000) return { kind: "in_progress" as const, attempt: previous.attempt };
      transaction.update(reference, { mobilePurchaseAnalysisOperation: null,
        mobilePurchaseAnalysisAttemptHistory: updateHistory(history, previous.attempt, { outcome: "unknown" }) });
      return { kind: "unknown" as const, attempt: previous.attempt };
    }
    // A key superseded by a later lease remains spent even if its checkpoint never finalized.
    const priorAttempt = history.find((entry) => entry.key === attemptKey);
    if (priorAttempt) return { kind: "unknown" as const, attempt: priorAttempt.attempt };
    if (previous && Date.now() - Date.parse(previous.startedAt ?? "") < 180_000) {
      throw new AppError({ code: "MOBILE_REANALYZE_BUSY", kind: "CONFLICT", safeMessage: "A leitura já está em andamento." });
    }
    const lastAttempt = Math.max(Number(snapshot.get("mobilePurchaseAnalysisAttemptCount") ?? 0), Number(snapshot.get("mobilePurchaseAnalysisResult.attempt") ?? 1));
    const attempt = lastAttempt + 1;
    if (attempt > 5) throw new AppError({ code: "MOBILE_REANALYZE_LIMIT", kind: "CONFLICT", safeMessage: "Limite de novas leituras atingido; continue manualmente." });
    const operation: ManualOperation = { key: attemptKey, startedAt: now.toISOString(), attempt, state: "reserved" };
    const priorHistory = previous ? updateHistory(history, previous.attempt, { outcome: previous.state === "checkpointed" ? "checkpointed" : "unknown" }) : history;
    transaction.update(reference, { mobilePurchaseAnalysisOperation: operation, mobilePurchaseAnalysisAttemptCount: attempt,
      mobilePurchaseAnalysisAttemptHistory: [...priorHistory, { key: attemptKey, attempt, at: now.toISOString(), outcome: "reserved", usage: [] }], updatedAt: now.toISOString() });
    transaction.create(reference.collection("events").doc(), { type: "MOBILE_PURCHASE_ANALYSIS_STARTED", at: now.toISOString(), actorId: actor.userDoc.id, attempt });
    return { kind: "reserved" as const, attempt };
  });
  if (reservation.kind === "checkpointed") return finish(reservation.checkpoint, reservation.attempt, reservation.startedAt);
  if (reservation.kind !== "reserved") {
    const snapshot = await reference.get();
    return { id: reference.id, status: reservation.kind, analysis: mobileAnalysis(snapshot), analysisResult: snapshot.get("mobilePurchaseAnalysisResult") ?? null };
  }
  const startedAt = Date.now();
  let analysis: MobilePurchaseAnalysis | null = null;
  let reason: MobilePurchaseAnalysisResult["reason"] = null;
  let automaticFallbackAttempted = false;
  let extractionSource: MobilePurchaseAnalysisResult["source"] = "none";
  let openaiCalls = 0;
  let usage: MobilePurchaseAnalysisResult["usage"] = [];
  const assertCurrent = async () => {
    await financialDbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (!operationAllowed(snapshot, snapshot.get("mobilePurchaseAnalysisOperation") as ManualOperation | null)) throw stale();
    });
  };
  const markModelStarted = async (stage: "account_fallback" | "visual_fallback") => {
    await financialDbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const operation = snapshot.get("mobilePurchaseAnalysisOperation") as ManualOperation | null;
      if (!operationAllowed(snapshot, operation) || !operation || operation.state !== "reserved") throw stale();
      const model = mobileOpenAiModel(stage);
      const unknownUsage = [{ stage, model, inputTokens: 0, outputTokens: 0, durationMs: 0, usageKnown: false }];
      transaction.update(reference, { mobilePurchaseAnalysisOperation: { ...operation, state: "model_started", stage, model },
        mobilePurchaseAnalysisAttemptHistory: updateHistory(historyOf(snapshot), operation.attempt, { outcome: "model_started", stage, model, usage: unknownUsage }) });
    });
  };
  try {
    const snapshot = await reference.get();
    const attachments = snapshot.get("attachments") as FinancialInboxAttachment[] | undefined;
    const receipts: MobileUploadDocument[] = [];
    const paymentProofs: MobileUploadDocument[] = [];
    if (!Array.isArray(attachments) || attachments.length < 1 || attachments.length > 4) throw new Error("INVALID_ATTACHMENTS");
    for (const attachment of attachments) {
      const role = attachment.filename.startsWith("receipt-") ? "receipt" : attachment.filename.startsWith("payment-proof-") ? "payment-proof" : null;
      const expectedPrefix = `financial-inbox/${safeSegment(actor.workspace_id, "workspace")}/${reference.id}/attachments/`;
      if (!role || !attachment.storagePath?.startsWith(expectedPrefix) || !attachment.sha256 || attachment.archiveStatus !== "stored") throw new Error("INVALID_ATTACHMENT_SCOPE");
      const [buffer] = await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(attachment.storagePath).download();
      const detected = (await import("./mobile-upload")).detectMobileInboxFile(buffer);
      if (!detected || detected.contentType !== attachment.contentType || createHash("sha256").update(buffer).digest("hex") !== attachment.sha256 || buffer.length > 15 * 1024 * 1024) throw new Error("INVALID_ATTACHMENT_HASH");
      (role === "receipt" ? receipts : paymentProofs).push({ originalFilename: attachment.filename, buffer, detected });
    }
    if (!receipts.length || [...receipts, ...paymentProofs].reduce((sum, file) => sum + file.buffer.length, 0) > 25 * 1024 * 1024) throw new Error("INVALID_ATTACHMENTS");
    const products = actor.isDefaultAdmin || actor.permissions.app?.localPurchase?.stockEntry === true ? await listLocalPurchaseProducts().catch(() => []) : [];
    const accounts = await listLocalPurchaseAccounts().catch(() => null);
    const extracted = await extractWithAutomaticFallback({
      metadata: { submissionId, fundingSource: snapshot.get("mobilePurchaseFundingSource") },
      receipts: receipts.map(({ buffer, originalFilename, detected }) => ({ buffer, filename: originalFilename, detected })),
      paymentProofs: paymentProofs.map(({ buffer, originalFilename, detected }) => ({ buffer, filename: originalFilename, detected })),
      accounts: accounts ?? [], products, beforeModelCall: markModelStarted, beforeExternalTransfer: assertCurrent,
    });
    analysis = extracted.analysis;
    reason = extracted.reason;
    automaticFallbackAttempted = extracted.automaticFallbackAttempted;
    extractionSource = extracted.source;
    openaiCalls = extracted.openaiCalls;
    usage = extracted.usage;
    if (analysis) {
      const remembered = await recallLocalPurchaseItemLinks(
        { workspaceId: actor.workspace_id, supplierTaxId: analysis.supplierTaxId, supplierName: analysis.supplierName },
        analysis.items.map((item) => item.description),
      ).catch(() => analysis!.items.map(() => null));
      analysis.items.forEach((item, index) => {
        const productId = remembered[index];
        if (productId && products.some((product) => product.id === productId)) { item.productId = productId; item.packages = item.quantity; item.aiTreatment = "existing_item"; item.aiConfidence = "high"; item.aiReason = "Vínculo confirmado em compra anterior do mesmo fornecedor."; }
      });
    }
  } catch (error) { reason = safeExtractionReason(error); }
  const completedAt = new Date().toISOString();
  const analysisResult = mobilePurchaseAnalysisResult(analysis, reason, reservation.attempt, completedAt, automaticFallbackAttempted, true, extractionSource, openaiCalls, usage);
  const checkpoint: ManualCheckpoint = { analysis, analysisResult };
  await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const operation = snapshot.get("mobilePurchaseAnalysisOperation") as ManualOperation | null;
    if (!operationAllowed(snapshot, operation) || !operation) throw stale();
    transaction.update(reference, { mobilePurchaseAnalysisOperation: { ...operation, state: "checkpointed", checkpoint },
      mobilePurchaseAnalysisAttemptHistory: updateHistory(historyOf(snapshot), operation.attempt,
        { outcome: "checkpointed", usage: analysisResult.usage ?? [], status: analysisResult.status, reason: analysisResult.reason }) });
  });
  return finish(checkpoint, reservation.attempt, startedAt);
}

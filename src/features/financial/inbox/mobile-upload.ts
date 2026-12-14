import { createHash } from "node:crypto";

import { z } from "zod";

export const MOBILE_INBOX_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
export const MOBILE_INBOX_UPLOAD_MAX_TOTAL_BYTES = 25 * 1024 * 1024;
/** Nota longa ou frente e verso: até duas imagens por papel, ainda um único documento lógico. */
export const MOBILE_INBOX_UPLOAD_MAX_FILES_PER_ROLE = 2;
export const CASH_WITHDRAWAL_CAPTURE_CAPABILITY = { version: 1, mode: "photo_evidence", requiresPurchaseConfirmation: false, automaticAuditConfigured: false, manualFinancialTreatment: true } as const;

export const mobilePurchaseFundingSourceSchema = z.enum(["cash_withdrawal", "company_payment"]);
export const mobilePurchasePaymentMethodSchema = z.enum(["pix", "card_credit", "card_debit", "cash", "boleto", "term", "unknown"]);

export const mobileInboxUploadMetadataSchema = z.object({
  submissionId: z.string().uuid("Identificador de envio inválido."),
  capturedAt: z.string().datetime({ offset: true }).optional(),
  note: z.string().trim().max(240, "A observação deve ter no máximo 240 caracteres.").optional(),
  fundingSource: mobilePurchaseFundingSourceSchema,
  unitId: z.string().min(1).max(200).regex(/^[^/\\\u0000]+$/).refine(value => value !== "." && value !== "..").optional(),
  withdrawalSourceId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  withdrawalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ocrText: z.string().max(16_000).optional(),
  ocrEngine: z.literal("mlkit-text-recognition-v2").optional(),
}).strict().refine((value) => !value.ocrText || value.ocrEngine === "mlkit-text-recognition-v2", { path: ["ocrEngine"], message: "Origem OCR inválida." }).superRefine((value, context) => {
  if (value.fundingSource === "cash_withdrawal" && (!value.unitId || !value.withdrawalSourceId || !value.withdrawalDate)) context.addIssue({ code: "custom", path: ["withdrawalSourceId"], message: "Selecione a sangria antes de enviar a foto." });
  if (value.fundingSource === "company_payment" && (value.unitId || value.withdrawalSourceId || value.withdrawalDate)) context.addIssue({ code: "custom", path: ["withdrawalSourceId"], message: "Compra normal não recebe uma sangria na captura." });
});

export type MobileInboxUploadMetadata = z.infer<typeof mobileInboxUploadMetadataSchema>;
export const mobileInboxUploadCancelSchema = z.object({ submissionId: z.string().uuid("Identificador de envio inválido.") }).strict();
export type MobileInboxUploadCancel = z.infer<typeof mobileInboxUploadCancelSchema>;
export const mobileInboxReanalyzeSchema = z.object({ submissionId: z.string().uuid(), attemptKey: z.string().uuid() }).strict();
export type MobileInboxReanalyze = z.infer<typeof mobileInboxReanalyzeSchema>;
export type MobilePurchasePaymentMethod = z.infer<typeof mobilePurchasePaymentMethodSchema>;

export type MobilePurchaseAnalysisResult = {
  version: 1;
  status: "success" | "partial" | "empty" | "failed";
  missingFields: Array<"supplierName" | "supplierTaxId" | "purchaseDate" | "amountCents" | "items" | "suggestedAccountId">;
  reason: "not_configured" | "timeout" | "service_unavailable" | "invalid_response" | null;
  attempt: number;
  completedAt: string;
  automaticFallbackAttempted: boolean;
  source: "ocr" | "ocr_plus_openai" | "openai" | "none";
  openaiCalls: number;
  usage?: Array<{ stage: "visual_fallback" | "account_fallback" | "fiscal_verification"; model: string; inputTokens: number; outputTokens: number; durationMs: number; usageKnown?: boolean }>;
};

export function mobilePurchaseAnalysisResult(analysis: MobilePurchaseAnalysis | null, reason: MobilePurchaseAnalysisResult["reason"], attempt: number, completedAt: string, automaticFallbackAttempted = false, requiresAccount = false, source: MobilePurchaseAnalysisResult["source"] = "none", openaiCalls = 0, usage: MobilePurchaseAnalysisResult["usage"] = []): MobilePurchaseAnalysisResult {
  const missingFields: MobilePurchaseAnalysisResult["missingFields"] = [];
  if (!analysis?.supplierName) missingFields.push("supplierName");
  if (!analysis?.supplierTaxId) missingFields.push("supplierTaxId");
  if (!analysis?.purchaseDate) missingFields.push("purchaseDate");
  if (!analysis?.amountCents) missingFields.push("amountCents");
  if (!analysis?.items.length) missingFields.push("items");
  if (requiresAccount && !analysis?.suggestedAccountId) missingFields.push("suggestedAccountId");
  const completeItemTotals = analysis?.items.length && analysis.items.every((item) => item.totalCents !== null);
  const itemSum = analysis?.items.reduce((sum, item) => sum + (item.totalCents ?? 0), 0);
  if (completeItemTotals && analysis?.amountCents && itemSum !== analysis.amountCents && !missingFields.includes("amountCents")) missingFields.push("amountCents");
  return { version: 1, status: reason && !analysis ? "failed" : missingFields.length >= (requiresAccount ? 6 : 5) ? "empty" : missingFields.length ? "partial" : "success", missingFields, reason, attempt, completedAt, automaticFallbackAttempted, source, openaiCalls, usage };
}

type ReadingItem = MobilePurchaseAnalysis["items"][number];
function itemCode(description: string) { return description.match(/\b(?:\d{14}|\d{13}|\d{12}|\d{8})\b/)?.[0] ?? null; }
function descriptionTokens(description: string) {
  return description.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/([a-z])(\d)|([0-9])([a-z])/g, "$1$3 $2$4").match(/[a-z]+|\d+/g) ?? [];
}
function similarToken(first: string, second: string) {
  const [short, long] = first.length <= second.length ? [first, second] : [second, first];
  if (short === long) return true;
  if (short.length >= 4 && long.startsWith(short)) return true;
  if (short.length < 3 || long.length > short.length * 2 || short[0] !== long[0]) return false;
  let cursor = 0;
  for (const character of long) if (character === short[cursor]) cursor++;
  return cursor === short.length;
}
export function canonicalReceiptUnit(value: string) {
  const unit = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\./g, "");
  const aliases: Record<string, string> = {
    un: "un", und: "un", unid: "un", unidade: "un", unidades: "un",
    kg: "kg", kilo: "kg", quilo: "kg", quilograma: "kg", quilogramas: "kg",
    l: "l", lt: "l", litro: "l", litros: "l",
    g: "g", gr: "g", grama: "g", gramas: "g",
    ml: "ml", mililitro: "ml", mililitros: "ml",
    pct: "pct", pacote: "pct", pacotes: "pct",
  };
  return aliases[unit] ?? unit;
}
function sameReceiptLine(ocr: ReadingItem, visual: ReadingItem) {
  if (ocr.quantity !== visual.quantity || ocr.totalCents !== visual.totalCents
    || (ocr.unitPriceCents !== null && visual.unitPriceCents !== null && ocr.unitPriceCents !== visual.unitPriceCents)
    || (ocr.unit && visual.unit && canonicalReceiptUnit(ocr.unit) !== canonicalReceiptUnit(visual.unit))) return false;
  const ocrCode = itemCode(ocr.description);
  const visualCode = itemCode(visual.description);
  if (ocrCode && visualCode) return ocrCode === visualCode;
  const a = descriptionTokens(ocr.description).filter((token) => !/^\d+$/.test(token));
  const b = descriptionTokens(visual.description).filter((token) => !/^\d+$/.test(token));
  if (a.length === 1 && b.length === 1) return a[0] === b[0] && a[0]!.length >= 5;
  if (a.length < 2 || b.length < 2) return false;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  return shorter.every((token, index) => index === 0 ? token === longer[index] : similarToken(token, longer[index]!));
}
function visualContainsOcrLines(ocr: ReadingItem[], visual: ReadingItem[]) {
  const used = new Set<number>();
  for (const item of ocr) {
    const matches = visual.map((candidate, index) => ({ candidate, index }))
      .filter(({ candidate, index }) => !used.has(index) && sameReceiptLine(item, candidate));
    if (!matches.length) return false;
    // Equal price alone never resolves competing variants with distinct labels.
    const identities = new Set(matches.map(({ candidate }) => itemCode(candidate.description) ?? descriptionTokens(candidate.description).join(" ")));
    if (identities.size > 1) return false;
    used.add(matches[0]!.index);
  }
  return true;
}

export function mergeAutomaticMobileReading(primary: MobilePurchaseAnalysis | null, secondary: MobilePurchaseAnalysis | null): MobilePurchaseAnalysis | null {
  if (!secondary) return primary;
  if (!primary) return secondary;
  const total = primary.amountCents ?? secondary.amountCents;
  const complete = (items: MobilePurchaseAnalysis["items"]) => Boolean(total && items.length && items.every((item) => item.totalCents !== null)
    && items.reduce((sum, item) => sum + (item.totalCents ?? 0), 0) === total);
  const containsOcrItems = visualContainsOcrLines(primary.items, secondary.items);
  const useVisualItems = !complete(primary.items) && complete(secondary.items) && containsOcrItems;
  return {
    ...primary,
    // The visual result is the first fiscal reading; OCR is not a fiscal attestation.
    purchaseDocumentKind: secondary.purchaseDocumentKind,
    purchaseDocumentKindConfidence: secondary.purchaseDocumentKindConfidence,
    fiscalAuthorizationStatus: secondary.fiscalAuthorizationStatus,
    fiscalAuthorizationEvidence: secondary.fiscalAuthorizationEvidence,
    supplierName: primary.supplierName || secondary.supplierName,
    supplierTaxId: primary.supplierTaxId || secondary.supplierTaxId,
    purchaseDate: primary.purchaseDate || secondary.purchaseDate,
    amountCents: primary.amountCents || secondary.amountCents,
    items: useVisualItems || !primary.items.length ? secondary.items : primary.items,
    suggestedAccountId: primary.suggestedAccountId || secondary.suggestedAccountId,
    warnings: [...new Set([...primary.warnings, ...secondary.warnings,
      ...(!complete(primary.items) && complete(secondary.items) && !containsOcrItems ? ["Linhas lidas por OCR e imagem divergem; confira os itens antes de confirmar."] : [])])].slice(0, 10),
  };
}

export function needsAutomaticMobileFallback(analysis: MobilePurchaseAnalysis | null, accountCount: number) {
  return !analysis?.supplierName || !analysis.purchaseDate || !analysis.amountCents || !analysis.items.length
    || (accountCount > 0 && !analysis.suggestedAccountId);
}

export function mobileReanalysisEligibility(source: { workspaceId?: string; provider?: string; submissionId?: string; ownerId?: string; status?: string; localPurchaseId?: string | null }, expected: { workspaceId: string; submissionId: string; ownerId: string }) {
  if (source.workspaceId !== expected.workspaceId || source.provider !== "mobile" || source.submissionId !== expected.submissionId) return "not_found" as const;
  if (source.ownerId !== expected.ownerId) return "forbidden" as const;
  if (source.status !== "pending_review" || source.localPurchaseId) return "state" as const;
  return "eligible" as const;
}

export function mobileReanalysisCompletionAllowed(source: { status?: string; localPurchaseId?: string | null; operation?: { key?: string; attempt?: number } | null }, expected: { key: string; attempt: number }) {
  return source.status === "pending_review" && !source.localPurchaseId && source.operation?.key === expected.key && source.operation.attempt === expected.attempt;
}

export function initialMobileUploadReservationDecision(messageExists: boolean, held: { sameIdentity: boolean; status: string; expiresAt: string; generation: number } | null, now: number) {
  if (messageExists) return "complete" as const;
  if (!held) return "reserve" as const;
  if (!held.sameIdentity) return "conflict" as const;
  if (held.status === "cancelled") return "cancelled" as const;
  if (held.status === "processing" && Date.parse(held.expiresAt) > now) return "processing" as const;
  return "reserve" as const;
}

export type MobilePurchaseAnalysis = {
  /** Classificação fiscal das imagens da compra, independente do nome dado ao anexo. */
  purchaseDocumentKind: "nfe_or_danfe" | "nfce" | "coupon_or_receipt" | "unknown";
  purchaseDocumentKindConfidence: "high" | "medium" | "low";
  fiscalAuthorizationStatus: "authorized" | "pending" | "unknown";
  /** Trecho literal do documento que sustenta a autorização, quando houver. */
  fiscalAuthorizationEvidence: string | null;
  supplierName: string | null;
  supplierTaxId: string | null;
  purchaseDate: string | null;
  amountCents: number | null;
  items: Array<{
    description: string; quantity: number | null; unit: string | null; unitPriceCents: number | null; totalCents: number | null;
    /** Produto de estoque sugerido e quantas embalagens dele a linha representa; a revisão humana confirma. */
    productId: string | null; packages: number | null;
    /** Destinação operacional sugerida pela IA, independente da situação financeira da compra. */
    aiTreatment: "existing_item" | "item_not_found" | "asset_candidate" | "immediate_use" | "needs_review";
    aiConfidence: "high" | "medium" | "low";
    aiReason: string | null;
  }>;
  confidence: "high" | "medium" | "low";
  /** Categoria sugerida pela IA entre as contas liberadas; a revisão humana confirma ou troca. */
  suggestedAccountId: string | null;
  payment: null | {
    method: MobilePurchasePaymentMethod;
    amountCents: number | null;
    paidAt: string | null;
    payeeName: string | null;
    transactionId: string | null;
    confidence: "high" | "medium" | "low";
    amountMatchesReceipt: boolean | null;
    payeeMatchesSupplier: boolean | null;
  };
  warnings: string[];
};

/** Concordância de duas leituras isoladas; PDF ainda exige confronto com a camada textual. */
export type MobileFiscalVerification = {
  method: "dual_multimodal";
  pdfTextChecked: boolean;
  purchaseDocumentKind: "nfe_or_danfe" | "nfce";
  authorizationProtocol: string;
  receiptSha256s: string[];
};

export type IndependentMobileFiscalReading = {
  purchaseDocumentKind: MobilePurchaseAnalysis["purchaseDocumentKind"];
  purchaseDocumentKindConfidence: MobilePurchaseAnalysis["purchaseDocumentKindConfidence"];
  fiscalAuthorizationStatus: MobilePurchaseAnalysis["fiscalAuthorizationStatus"];
  fiscalAuthorizationEvidence: string | null;
  authorizationProtocol: string | null;
};

export type MobilePurchaseAttachment = {
  filename?: string | null;
  contentType?: string | null;
  archiveStatus?: string | null;
  sha256?: string | null;
};

export function storedMobilePurchaseAttachmentState(attachments: MobilePurchaseAttachment[]) {
  return {
    hasPurchaseDocument: attachments.some((attachment) => String(attachment.filename ?? "").startsWith("receipt-") && attachment.archiveStatus === "stored"),
    hasPaymentProof: attachments.some((attachment) => String(attachment.filename ?? "").startsWith("payment-proof-") && attachment.archiveStatus === "stored"),
  };
}

function fiscalEvidenceText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const PENDING_FISCAL_AUTHORIZATION = /contingenc.{0,80}pendente|pendente.{0,80}autoriz|aguardando.{0,80}autoriz|rejeitad|nao autorizad/;

/** O marcador textual não é uma consulta à SEFAZ; exige protocolo numérico e falha se houver sinal de invalidez. */
export function fiscalAuthorizationProtocol(text: string): string | null {
  const normalized = fiscalEvidenceText(text).replace(/\s+/g, " ");
  if (PENDING_FISCAL_AUTHORIZATION.test(normalized)
    || /cancelad|denegad|inutilizad|sem valor fiscal|autorizacao pendente/.test(normalized)) return null;
  const protocol = normalized.match(/protocolo\s+(?:de\s+)?autorizacao(?:\s+de\s+uso)?\s*[:#.–-]?\s*((?:\d[\s.\-]*){15,18})/);
  const digits = protocol?.[1]?.replace(/\D/g, "") ?? "";
  return digits.length === 15 ? digits : null;
}

export function fiscalAuthorizationFromPdfText(text: string): Pick<MobileFiscalVerification, "purchaseDocumentKind" | "authorizationProtocol"> | null {
  const normalized = fiscalEvidenceText(text).replace(/\s+/g, " ");
  if (PENDING_FISCAL_AUTHORIZATION.test(normalized)
    || /cancelad|denegad|inutilizad|sem valor fiscal|autorizacao pendente/.test(normalized)) return null;
  const kind = /\bnfc\s*[-–]?\s*e\b|nota fiscal de consumidor eletronic|danfe\s+nfc/.test(normalized)
    ? "nfce" : /\bnf\s*[-–]?\s*e\b|nota fiscal eletronic|\bdanfe\b/.test(normalized)
      ? "nfe_or_danfe" : null;
  if (!kind) return null;
  const digits = fiscalAuthorizationProtocol(normalized);
  return digits ? { purchaseDocumentKind: kind, authorizationProtocol: digits } : null;
}

export function normalizeMobileFiscalDocument(raw: Record<string, unknown>): Pick<MobilePurchaseAnalysis, "purchaseDocumentKind" | "purchaseDocumentKindConfidence" | "fiscalAuthorizationStatus" | "fiscalAuthorizationEvidence"> {
  const kind = raw.purchaseDocumentKind;
  const confidence = raw.purchaseDocumentKindConfidence;
  const status = raw.fiscalAuthorizationStatus;
  const evidence = typeof raw.fiscalAuthorizationEvidence === "string" && raw.fiscalAuthorizationEvidence.trim()
    ? raw.fiscalAuthorizationEvidence.trim() : null;
  return {
    purchaseDocumentKind: kind === "nfe_or_danfe" || kind === "nfce" || kind === "coupon_or_receipt" ? kind : "unknown",
    purchaseDocumentKindConfidence: confidence === "high" || confidence === "medium" ? confidence : "low",
    fiscalAuthorizationStatus: evidence && PENDING_FISCAL_AUTHORIZATION.test(fiscalEvidenceText(evidence))
      ? "pending" : status === "authorized" || status === "pending" ? status : "unknown",
    fiscalAuthorizationEvidence: evidence?.slice(0, 240) ?? null,
  };
}

export function mobilePurchaseMayOmitPaymentProof(
  analysis: Pick<MobilePurchaseAnalysis, "purchaseDocumentKind" | "purchaseDocumentKindConfidence" | "fiscalAuthorizationStatus" | "fiscalAuthorizationEvidence"> | null | undefined,
  check: MobileFiscalVerification | null | undefined,
  attachments: MobilePurchaseAttachment[],
): boolean {
  if (!check || check.method !== "dual_multimodal" || !/^\d{15}$/.test(check.authorizationProtocol)
    || !Array.isArray(check.receiptSha256s) || !check.receiptSha256s.length
    || check.receiptSha256s.some((hash) => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash))) return false;
  const receipts = attachments.filter((attachment) => String(attachment.filename ?? "").startsWith("receipt-"));
  if (receipts.length !== check.receiptSha256s.length
    || (receipts.some((attachment) => attachment.contentType === "application/pdf") && check.pdfTextChecked !== true)
    || receipts.some((attachment) => attachment.archiveStatus !== "stored" || !/^[a-f0-9]{64}$/.test(String(attachment.sha256 ?? "")))) return false;
  const actualHashes = receipts.map((attachment) => String(attachment.sha256)).sort();
  const checkedHashes = [...check.receiptSha256s].sort();
  if (actualHashes.some((hash, index) => hash !== checkedHashes[index])) return false;
  return (check.purchaseDocumentKind === "nfe_or_danfe" || check.purchaseDocumentKind === "nfce")
    && analysis?.purchaseDocumentKind === check.purchaseDocumentKind
    && analysis.purchaseDocumentKindConfidence === "high"
    && analysis.fiscalAuthorizationStatus === "authorized"
    && fiscalAuthorizationProtocol(analysis.fiscalAuthorizationEvidence ?? "") === check.authorizationProtocol;
}

export function verifyMobileFiscalReadings(
  primary: Pick<MobilePurchaseAnalysis, "purchaseDocumentKind" | "purchaseDocumentKindConfidence" | "fiscalAuthorizationStatus" | "fiscalAuthorizationEvidence"> | null,
  independent: IndependentMobileFiscalReading | null,
  pdfTextChecks: Array<Pick<MobileFiscalVerification, "purchaseDocumentKind" | "authorizationProtocol"> | null>,
  receiptSha256s: string[],
): MobileFiscalVerification | null {
  const protocol = fiscalAuthorizationProtocol(primary?.fiscalAuthorizationEvidence ?? "");
  if (!primary || !independent || !protocol || !receiptSha256s.length
    || primary.purchaseDocumentKindConfidence !== "high" || primary.fiscalAuthorizationStatus !== "authorized"
    || independent.purchaseDocumentKindConfidence !== "high" || independent.fiscalAuthorizationStatus !== "authorized"
    || (primary.purchaseDocumentKind !== "nfe_or_danfe" && primary.purchaseDocumentKind !== "nfce")
    || primary.purchaseDocumentKind !== independent.purchaseDocumentKind
    || independent.authorizationProtocol !== protocol
    || fiscalAuthorizationProtocol(independent.fiscalAuthorizationEvidence ?? "") !== protocol
    || pdfTextChecks.some((check) => !check || check.purchaseDocumentKind !== primary.purchaseDocumentKind || check.authorizationProtocol !== protocol)) return null;
  return { method: "dual_multimodal", pdfTextChecked: pdfTextChecks.length > 0,
    purchaseDocumentKind: primary.purchaseDocumentKind, authorizationProtocol: protocol, receiptSha256s };
}

export function mobileFiscalAuthorizationWarnings(warnings: string[], status: MobilePurchaseAnalysis["fiscalAuthorizationStatus"]): string[] {
  if (status !== "pending") return warnings.slice(0, 10);
  const pendingWarning = "Documento fiscal pendente de autorização; confirme sua validade fiscal antes de tratá-lo como definitivo.";
  return [pendingWarning, ...warnings.filter((warning) => warning !== pendingWarning)].slice(0, 10);
}

export type DetectedMobileInboxFile = {
  extension: "jpg" | "png" | "webp" | "pdf";
  contentType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
};

export function detectMobileInboxFile(buffer: Buffer): DetectedMobileInboxFile | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: "jpg", contentType: "image/jpeg" };
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { extension: "png", contentType: "image/png" };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return { extension: "webp", contentType: "image/webp" };
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { extension: "pdf", contentType: "application/pdf" };
  }
  return null;
}

function sha256(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

export function mobileInboxDocumentId(workspaceId: string, submissionId: string) {
  return `mobile_${sha256(`${workspaceId}:${submissionId}`).slice(0, 40)}`;
}

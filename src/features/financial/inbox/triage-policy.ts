import { CnpjValidator } from "@/lib/company/cnpj-validator";
import type { FinancialInboxAttachment, FinancialInboxClassification } from "./types";

export type TrustedInboxSupplier = { senderDomain: string; supplierTaxId: string };
export type FinancialInboxSenderAuthentication = {
  status: "pass" | "fail" | "unknown";
  method: "dmarc" | null;
  authenticatedDomain: string | null;
  source?: "resend";
};
export type FinancialInboxTriage = {
  kind: "noise" | "candidate" | "review";
  reasonCode: "MARKETING_WITHOUT_DOCUMENT" | "FINANCIAL_EVIDENCE" | "KNOWN_SUPPLIER" | "INSUFFICIENT_EVIDENCE";
  knownSupplier: boolean;
  policyVersion: 1;
};

const SUPPORTED_DOCUMENT = /\.(?:pdf|xml|csv|txt|png|jpe?g|webp|gif)$/i;

export function validatedTrustedInboxSuppliers(value: unknown): TrustedInboxSupplier[] {
  if (!Array.isArray(value) || value.length > 100) return [];
  const result: TrustedInboxSupplier[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const raw = entry as Record<string, unknown>;
    const senderDomain = typeof raw.senderDomain === "string" ? raw.senderDomain.trim().toLowerCase() : "";
    const taxId = typeof raw.supplierTaxId === "string" ? CnpjValidator.validate(raw.supplierTaxId) : null;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(senderDomain)
      || !taxId?.valid) return [];
    if (result.some((supplier) => supplier.senderDomain === senderDomain && supplier.supplierTaxId === taxId.clean)) return [];
    result.push({ senderDomain, supplierTaxId: taxId.clean });
  }
  return result;
}

export function hasSupportedInboxDocument(attachments: FinancialInboxAttachment[]) {
  return attachments.some((attachment) => attachment.archiveStatus === "stored"
    && SUPPORTED_DOCUMENT.test(attachment.filename));
}

export function financialInboxSenderAuthentication(
  providerDmarc: unknown,
  senderDomain: string | null,
): FinancialInboxSenderAuthentication {
  // Resend evaluates the From domain at receipt. MIME headers are part of the message.
  const domain = senderDomain?.toLowerCase() ?? null;
  if (providerDmarc === "pass" && domain) {
    return { status: "pass", method: "dmarc", authenticatedDomain: domain, source: "resend" };
  }
  if (providerDmarc === "fail") {
    return { status: "fail", method: "dmarc", authenticatedDomain: null, source: "resend" };
  }
  return { status: "unknown", method: null, authenticatedDomain: null, source: "resend" };
}

export function hasVerifiedInboxSender(
  message: Pick<import("./types").FinancialInboxMessage, "provider" | "senderDomain" | "senderAuthentication">,
) {
  const result = message.senderAuthentication;
  return message.provider === "resend" && result?.source === "resend" && result.status === "pass"
    && result.method === "dmarc" && Boolean(message.senderDomain)
    && result.authenticatedDomain === message.senderDomain?.toLowerCase();
}

export function shouldAttemptFinancialInboxDocumentAi(params: {
  initial: FinancialInboxTriage;
  afterDeterministicExtraction: FinancialInboxTriage;
  attachments: FinancialInboxAttachment[];
  authenticatedTrustedDomain?: boolean;
}) {
  return params.initial.kind !== "noise" && params.afterDeterministicExtraction.kind !== "noise"
    && (params.initial.kind === "candidate" || params.afterDeterministicExtraction.kind === "candidate"
      || params.authenticatedTrustedDomain === true)
    && hasSupportedInboxDocument(params.attachments)
    && params.attachments.some((attachment) => attachment.archiveStatus === "stored"
      && attachment.extractionStatus !== "unsupported" && attachment.extractionStatus !== "failed");
}

export function triageFinancialInboxMessage(params: {
  classification: FinancialInboxClassification;
  senderDomain: string | null;
  attachments: FinancialInboxAttachment[];
  trustedSuppliers?: TrustedInboxSupplier[];
  senderAuthenticated?: boolean;
}): FinancialInboxTriage {
  const taxId = params.classification.billingIdentity?.supplierTaxId;
  const knownSupplier = Boolean(params.senderAuthenticated === true && taxId && params.senderDomain && params.trustedSuppliers?.some((supplier) =>
    supplier.senderDomain === params.senderDomain?.toLowerCase() && supplier.supplierTaxId === taxId));
  const document = hasSupportedInboxDocument(params.attachments);
  if (params.classification.marketingLikely && !document) {
    return { kind: "noise", reasonCode: "MARKETING_WITHOUT_DOCUMENT", knownSupplier: false, policyVersion: 1 };
  }
  if (knownSupplier) return { kind: "candidate", reasonCode: "KNOWN_SUPPLIER", knownSupplier, policyVersion: 1 };
  if (params.classification.financeLikely || params.classification.barcode) {
    return { kind: "candidate", reasonCode: "FINANCIAL_EVIDENCE", knownSupplier: false, policyVersion: 1 };
  }
  return { kind: "review", reasonCode: "INSUFFICIENT_EVIDENCE", knownSupplier: false, policyVersion: 1 };
}

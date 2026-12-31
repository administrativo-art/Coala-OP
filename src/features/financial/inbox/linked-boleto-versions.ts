import { isValidFinancialDateIso } from "../lib/financial-dates";
import { bankSlipAmountCents, bankSlipLinesFromText, normalizedBankSlipLine } from "./parser";
import type { FinancialInboxAttachment, FinancialInboxDocumentHints, FinancialInboxMessage } from "./types";

export const MAX_FINANCIAL_INBOX_DOCUMENTS_TO_ANALYZE = 5;

function normalizeLabel(value: string | null | undefined) {
  return value?.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase() || null;
}

function comparableIndicators(hints: FinancialInboxDocumentHints) {
  const serviceNumbers = [...new Set(hints.serviceNumbers ?? [])].sort();
  const purchaseItems = (hints.purchaseItems ?? []).map(item => JSON.stringify({
    description: normalizeLabel(item.description), quantity: item.quantity, unit: normalizeLabel(item.unit),
    unitPriceCents: item.unitPriceCents, totalCents: item.totalCents,
  })).sort();
  const taxDocuments = [...new Set((hints.documentText?.match(
    /\b(?:\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})\b/g,
  ) ?? []).map(document => document.replace(/\D/g, "")))].sort();
  return [
    hints.competence,
    hints.documentDate ?? null,
    hints.supplierTaxId?.replace(/\D/g, "") || null,
    normalizeLabel(hints.supplierName),
    taxDocuments.length ? JSON.stringify(taxDocuments) : null,
    normalizeLabel(hints.customerAccount),
    normalizeLabel(hints.contractNumber),
    hints.serviceType,
    serviceNumbers.length ? JSON.stringify(serviceNumbers) : null,
    purchaseItems.length ? JSON.stringify(purchaseItems) : null,
    hints.fiscalIdentity ? JSON.stringify(hints.fiscalIdentity) : null,
  ];
}

/** File equivalence selects evidence for analysis. It does not prove a match to an existing order. */
export function assessLinkedBoletoVersions(
  message: Pick<FinancialInboxMessage, "id" | "workspaceId" | "provider">,
  files: readonly FinancialInboxAttachment[],
): "equivalent" | "needs_extraction" | "ambiguous" {
  const origin = files[0]?.sourceFingerprint;
  const scope = "financial-inbox/" + message.workspaceId + "/" + message.id + "/linked/";
  if (message.provider !== "resend" || files.length < 2 || files.length > MAX_FINANCIAL_INBOX_DOCUMENTS_TO_ANALYZE
    || !origin || !/^[a-f0-9]{64}$/.test(origin)
    || files.some(file => file.sourceType !== "link" || file.sourceFingerprint !== origin
      || file.archiveStatus !== "stored" || file.destination || !file.sha256 || !/^[a-f0-9]{64}$/.test(file.sha256)
      || !file.storagePath?.startsWith(scope) || file.storagePath.includes(".."))) return "ambiguous";

  let pending = false;
  const identities = new Set<string>();
  const indicators: string[][] = [];
  for (const file of files) {
    const hints = file.extractedHints;
    if (!hints) {
      pending = true;
      continue;
    }
    comparableIndicators(hints).forEach((value, index) => {
      if (value) (indicators[index] ??= []).push(value);
    });
    if (!hints.barcode || hints.amountCents == null || !hints.dueDate) {
      pending = true;
      continue;
    }
    const line = normalizedBankSlipLine(hints.barcode);
    if (!line || bankSlipAmountCents(line) !== hints.amountCents || !isValidFinancialDateIso(hints.dueDate)) return "ambiguous";
    if (bankSlipLinesFromText(hints.documentText ?? "").some(printed => printed !== line)) return "ambiguous";
    identities.add(JSON.stringify([line, hints.amountCents, hints.dueDate]));
  }
  if (identities.size > 1 || indicators.some(values => new Set(values).size > 1)) return "ambiguous";
  return pending ? "needs_extraction" : "equivalent";
}

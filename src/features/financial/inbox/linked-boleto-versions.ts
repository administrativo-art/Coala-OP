import { validBrazilianTaxId } from "@/features/financial/beneficiaries/normalization";
import { isValidFinancialDateIso } from "../lib/financial-dates";
import { supplierNamesAreCompatible } from "./confirmed-document";
import { bankSlipAmountCents, bankSlipLinesFromText, normalizedBankSlipLine } from "./parser";
import type { FinancialInboxAttachment, FinancialInboxDocumentHints, FinancialInboxMessage } from "./types";

export const MAX_FINANCIAL_INBOX_DOCUMENTS_TO_ANALYZE = 5;

function normalizeLabel(value: string | null | undefined) {
  return value?.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase() || null;
}

function printedTaxDocuments(text: string | null) {
  return [...new Set((text?.match(/\b(?:\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})\b/g) ?? [])
    .map(document => document.replace(/\D/g, "")))].sort();
}

function comparableIndicators(hints: FinancialInboxDocumentHints, taxDocuments: readonly string[]) {
  const serviceNumbers = [...new Set(hints.serviceNumbers ?? [])].sort();
  const purchaseItems = (hints.purchaseItems ?? []).map(item => JSON.stringify({
    description: normalizeLabel(item.description), quantity: item.quantity, unit: normalizeLabel(item.unit),
    unitPriceCents: item.unitPriceCents, totalCents: item.totalCents,
  })).sort();
  return [
    hints.competence,
    hints.documentDate ?? null,
    hints.supplierTaxId?.replace(/\D/g, "") || null,
    taxDocuments.length ? JSON.stringify(taxDocuments) : null,
    normalizeLabel(hints.customerAccount),
    normalizeLabel(hints.contractNumber),
    hints.serviceType === "other" ? null : hints.serviceType,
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
    || new Set(files.map(file => file.storagePath)).size !== files.length
    || files.some(file => file.sourceType !== "link" || file.sourceFingerprint !== origin
      || file.archiveStatus !== "stored" || file.destination || !file.sha256 || !/^[a-f0-9]{64}$/.test(file.sha256)
      || !file.storagePath?.startsWith(scope) || file.storagePath.includes(".."))) return "ambiguous";

  let pending = false;
  const identities = new Set<string>();
  const indicators: string[][] = [];
  const suppliers: Array<{ name: string; document: string }> = [];
  for (const file of files) {
    const hints = file.extractedHints;
    if (!hints || !["extracted", "ocr_extracted"].includes(file.extractionStatus ?? "")
      || (hints.confidence !== "high" && hints.confidence !== "medium")) {
      pending = true;
      continue;
    }
    const taxDocuments = printedTaxDocuments(hints.documentText);
    const document = hints.supplierTaxId?.replace(/\D/g, "") ?? "";
    const name = normalizeLabel(hints.supplierName);
    if (name) suppliers.push({ name, document });
    comparableIndicators(hints, taxDocuments).forEach((value, index) => {
      if (value) (indicators[index] ??= []).push(value);
    });
    if (!hints.barcode || hints.amountCents == null || !hints.dueDate) {
      pending = true;
      continue;
    }
    const line = normalizedBankSlipLine(hints.barcode);
    if (!line || bankSlipAmountCents(line) !== hints.amountCents || !isValidFinancialDateIso(hints.dueDate)) return "ambiguous";
    const printed = bankSlipLinesFromText(hints.documentText ?? "");
    if (printed.some(value => value !== line)) return "ambiguous";
    const anchoredOcr = file.extractionStatus === "ocr_extracted" && hints.confidence === "high"
      && validBrazilianTaxId(document) && taxDocuments.includes(document);
    if (!printed.length && !anchoredOcr) pending = true;
    identities.add(JSON.stringify([line, hints.amountCents, hints.dueDate]));
  }
  const incompatibleNames = suppliers.some((left, index) => suppliers.slice(index + 1).some(right =>
    left.name !== right.name && !(left.document === right.document && validBrazilianTaxId(left.document)
      && supplierNamesAreCompatible(left.name, right.name))));
  if (identities.size > 1 || incompatibleNames || indicators.some(values => new Set(values).size > 1)) return "ambiguous";
  return pending ? "needs_extraction" : "equivalent";
}

export function hasUnresolvedLinkedBoletoVersions(
  message: Pick<FinancialInboxMessage, "id" | "workspaceId" | "provider">,
  files: readonly FinancialInboxAttachment[],
) {
  const groups = new Map<string, FinancialInboxAttachment[]>();
  for (const file of files) {
    if (file.sourceType !== "link" || !file.sourceFingerprint) continue;
    const group = groups.get(file.sourceFingerprint) ?? [];
    group.push(file);
    groups.set(file.sourceFingerprint, group);
  }
  return [...groups.values()].some(group => new Set(group.map(file => file.sha256)).size > 1
    && assessLinkedBoletoVersions(message, group) !== "equivalent");
}

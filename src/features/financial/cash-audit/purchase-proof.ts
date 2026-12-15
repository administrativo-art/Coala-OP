import type { MobilePurchaseAnalysis } from "../inbox/mobile-upload";
import { readFiscalOcrParties } from "../inbox/mobile-ocr";
import type { CashAuditRule } from "./contract";
import { packageUnit } from "./occurrence";

const literal = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
export type ProvenPurchaseLine = { description: string; receiptUnit: string; quantity: number; totalCents: number;
  productId: string; quantityUnit: string; countQuantity: number };

/** Fiscal issuer must appear literally in the document text, never inferred from a supplier name. */
export function proveFiscalIssuer(issuerTaxId: string | null, ocrText: string | null): boolean {
  return issuerTaxId !== null && readFiscalOcrParties(ocrText ?? "").issuerTaxId === issuerTaxId;
}

/** AI, OCR and an approved exact identity rule must agree on every line and the total. */
export function proveCashAuditPurchase(rule: Pick<CashAuditRule, "kind" | "supplierTaxId" | "recipientTaxId" | "items">, visual: MobilePurchaseAnalysis, ocr: MobilePurchaseAnalysis | null, ocrText: string | null): ProvenPurchaseLine[] | null {
  const parties = readFiscalOcrParties(ocrText ?? "");
  // A draft captured before role parsing may have no supplier ID. The original OCR
  // still has to prove both parties, and the persisted draft must agree on date, total and items.
  if (rule.kind !== "stock_purchase" || !ocr || !visual.supplierTaxId || visual.supplierTaxId !== rule.supplierTaxId
    || parties.issuerTaxId !== visual.supplierTaxId || !rule.recipientTaxId || parties.recipientTaxId !== rule.recipientTaxId
    || (ocr.supplierTaxId !== null && visual.supplierTaxId !== ocr.supplierTaxId) || visual.purchaseDate !== ocr.purchaseDate
    || !visual.amountCents || visual.amountCents !== ocr.amountCents
    || visual.items.length !== rule.items.length || ocr.items.length !== rule.items.length) return null;
  const used = new Set<number>();
  const lines: ProvenPurchaseLine[] = [];
  for (const mapping of rule.items) {
    const matches = visual.items.map((item, index) => ({ item, index })).filter(({ item, index }) => !used.has(index)
      && literal(item.description) === literal(mapping.receiptDescription) && item.unit !== null && packageUnit(item.unit) === packageUnit(mapping.receiptUnit));
    if (matches.length !== 1) return null;
    const { item, index } = matches[0];
    const matchingOcr = ocr.items.filter(row => literal(row.description) === literal(mapping.receiptDescription) && row.unit !== null && packageUnit(row.unit) === packageUnit(mapping.receiptUnit));
    if (matchingOcr.length !== 1 || !item.quantity || !item.totalCents || !Number.isSafeInteger(item.totalCents)
      || matchingOcr[0].quantity !== item.quantity || matchingOcr[0].totalCents !== item.totalCents) return null;
    const countQuantity = item.quantity * mapping.multiplier;
    if (!Number.isFinite(countQuantity) || countQuantity <= 0 || Math.round(countQuantity * 1_000_000) !== countQuantity * 1_000_000) return null;
    used.add(index);
    lines.push({ description: item.description, receiptUnit: mapping.receiptUnit, quantity: item.quantity,
      totalCents: item.totalCents, productId: mapping.productId, quantityUnit: mapping.quantityUnit, countQuantity });
  }
  return lines.reduce((sum, item) => sum + item.totalCents, 0) === visual.amountCents ? lines : null;
}

import { z } from "zod";
import type { MobilePurchaseAnalysis } from "../inbox/mobile-upload";
import { canonicalReceiptUnit } from "../inbox/mobile-upload";
import { readFiscalOcrParties } from "../inbox/mobile-ocr";
import { hashAudit, type CashAuditRule } from "./contract";

export const occurrencePolicyVersion = "documented_occurrence_v1";
const id = z.string().min(1).max(200).regex(/^[^/\\\u0000-\u001f]+$/).refine(value => value !== "." && value !== "..");
export const occurrencePlanSchema = z.object({
  kind: z.enum(["direct_expense", "stock_purchase", "needs_review"]),
  accountPlanId: id.nullable(), resultCenterId: id.nullable(),
  items: z.array(z.object({
    receiptLine: z.number().int().min(0).max(99), productId: id,
    quantityUnit: z.string().min(1).max(30), countQuantity: z.number().positive().max(1_000_000_000),
  }).strict()).max(100),
}).strict();
export type OccurrencePlan = z.infer<typeof occurrencePlanSchema>;
export type AuditTreatment = Pick<CashAuditRule, "kind" | "accountPlanId" | "resultCenterId" | "description" | "supplierTaxId" | "recipientTaxId" | "items">;

export type OccurrenceCatalog = {
  accounts: { id: string; name: string; kind: AuditTreatment["kind"] }[];
  centers: { id: string; name: string }[];
  lines: { line: number; productId: string; productName: string; quantityUnit: string; countQuantity: number; multiplier: number }[];
  recipientTaxId: string | null;
};
export type OccurrenceBinding = {
  policy: typeof occurrencePolicyVersion; model: string; authorityRevision: number; catalogHash: string; inputHash: string;
  planHash: string; plan: OccurrencePlan; selectionHash: string | null;
};

export function hashOccurrence(value: unknown): string {
  const ordered = (data: unknown): unknown => {
    if (Array.isArray(data)) return data.map(ordered);
    if (data && typeof data === "object") return Object.fromEntries(Object.entries(data)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([key, child]) => [key, ordered(child)]));
    return data;
  };
  return hashAudit(ordered(value) ?? null);
}

export const normalizedIdentity = (text: string) => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
export function packageUnit(value: string) {
  const unit = canonicalReceiptUnit(value);
  return unit === "caixa" ? "cx" : unit;
}
export function hasServiceReviewLabel(item: Pick<MobilePurchaseAnalysis["items"][number], "description" | "unit">) {
  const unit = packageUnit(item.unit ?? "");
  if (!["un", "serviço", "servico"].includes(unit)) return false;
  // A service label only selects the reason for review. It cannot establish fiscal nature.
  return /^(?:serviço de )?(?:frete(?: (?:urbano|rodoviário|local))?|transporte (?:urbano|rodoviário|de passageiros)|estacionamento|pedágio|mão de obra)$/
    .test(normalizedIdentity(item.description));
}

export function occurrenceReceipt(analysis: MobilePurchaseAnalysis, ocr: MobilePurchaseAnalysis | null, text: string | null, day: string) {
  const parties = readFiscalOcrParties(text ?? "");
  if (parties.hasRecipientHeading && !parties.recipientTaxId) return null;
  if (!ocr || !analysis.supplierTaxId || parties.issuerTaxId !== analysis.supplierTaxId
    || (ocr.supplierTaxId !== null && ocr.supplierTaxId !== analysis.supplierTaxId)
    || analysis.purchaseDate !== day || ocr.purchaseDate !== day || !analysis.amountCents
    || !Number.isSafeInteger(analysis.amountCents) || analysis.amountCents !== ocr.amountCents
    || !analysis.items.length || analysis.items.length !== ocr.items.length) return null;
  const used = new Set<number>();
  for (const line of analysis.items) {
    if (!line.unit || !line.quantity || !Number.isFinite(line.quantity) || line.quantity <= 0
      || !line.totalCents || !Number.isSafeInteger(line.totalCents) || line.totalCents <= 0) return null;
    const matches = ocr.items.map((row, index) => ({ row, index })).filter(({ row, index }) => !used.has(index)
      && normalizedIdentity(row.description) === normalizedIdentity(line.description) && row.unit
      && packageUnit(row.unit) === packageUnit(line.unit!)
      && row.quantity === line.quantity && row.totalCents === line.totalCents);
    if (matches.length !== 1) return null;
    used.add(matches[0].index);
  }
  return analysis.items.reduce((sum, item) => sum + item.totalCents!, 0) === analysis.amountCents ? parties : null;
}

export function resolveOccurrence(plan: OccurrencePlan, catalog: OccurrenceCatalog, analysis: MobilePurchaseAnalysis,
  recipientTaxId: string | null): AuditTreatment | null {
  if (plan.kind !== "stock_purchase") return null;
  const account = catalog.accounts.find(row => row.id === plan.accountPlanId && row.kind === plan.kind);
  const center = catalog.centers.find(row => row.id === plan.resultCenterId);
  if (!account || !center || !analysis.supplierTaxId
    || catalog.accounts.filter(row => row.kind === account.kind && normalizedIdentity(row.name) === normalizedIdentity(account.name)).length !== 1
    || catalog.centers.filter(row => normalizedIdentity(row.name) === normalizedIdentity(center.name)).length !== 1
    || (recipientTaxId && catalog.recipientTaxId !== recipientTaxId)) return null;
  const description = analysis.items.map(item => item.description).join(", ").slice(0, 240);
  const base = { kind: plan.kind, supplierTaxId: analysis.supplierTaxId, accountPlanId: account.id, resultCenterId: center.id, description };
  if (!recipientTaxId || plan.items.length !== analysis.items.length || new Set(plan.items.map(row => row.receiptLine)).size !== analysis.items.length)
    return null;
  const mappings: AuditTreatment["items"] = [];
  for (const item of plan.items) {
    const exact = catalog.lines.filter(candidate => candidate.line === item.receiptLine);
    const candidate = exact[0];
    const line = analysis.items[item.receiptLine];
    if (exact.length !== 1 || !candidate || !line?.unit || candidate.productId !== item.productId
      || candidate.quantityUnit !== item.quantityUnit || candidate.countQuantity !== item.countQuantity) return null;
    mappings.push({ receiptDescription: line.description, receiptUnit: line.unit, productId: candidate.productId,
      quantityUnit: candidate.quantityUnit, multiplier: candidate.multiplier });
  }
  return { ...base, recipientTaxId, items: mappings };
}

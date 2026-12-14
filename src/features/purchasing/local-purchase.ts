import { z } from "zod";
import { canonicalReceiptUnit, type MobilePurchaseAnalysis } from "@/features/financial/inbox/mobile-upload";

const documentId = z.string().trim().min(1).max(200).regex(/^[^/]+$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Informe uma data válida.");

export const localPurchaseItemSchema = z.object({
  description: z.string().trim().min(1).max(180),
  quantity: z.number().positive().max(100_000),
  unit: z.string().trim().min(1).max(30),
  unitPriceCents: z.number().int().nonnegative().max(100_000_000),
  totalCents: z.number().int().positive().max(100_000_000),
  baseItemId: documentId.nullable().optional(),
  // Entrada no estoque do quiosque: produto cadastrado, quantidade em embalagens e validade. Ausente = consumo direto.
  stock: z.object({
    productId: documentId,
    quantity: z.number().positive().max(100_000),
    expiryDate: isoDate.nullable(),
  }).strict().nullable().optional(),
  /** Sugestão operacional produzida pela IA; o servidor deriva o estado efetivo da linha. */
  aiTreatment: z.enum(["existing_item", "item_not_found", "asset_candidate", "immediate_use", "needs_review"]).optional(),
  aiConfidence: z.enum(["high", "medium", "low"]).optional(),
  aiReason: z.string().trim().max(240).nullable().optional(),
}).strict();

export type LocalPurchaseItemTreatment = "existing_item" | "item_not_found" | "asset_candidate" | "immediate_use" | "needs_review";
export type LocalPurchaseItemResolutionStatus = "resolved" | "pending";
export type LocalPurchaseOperationalStatus = "resolved" | "partially_resolved" | "pending_review";

/** Sanitized comparison between the review baseline and the confirmed purchase. */
export function localPurchaseReviewDifference(analysis: MobilePurchaseAnalysis | null, confirmed: {
  supplierName: string; supplierTaxId?: string | null; purchaseDate: string; totalCents: number;
  accountPlanId: string; items: Array<{ description: string; quantity: number; unit: string; unitPriceCents: number; totalCents: number }>;
}) {
  if (!analysis) return null;
  const compare = (suggested: string | number | null, actual: string | number | null) =>
    suggested == null ? "filled" : suggested === actual ? "unchanged" : "changed";
  const canonicalText = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
  const fields = {
    supplierName: compare(analysis.supplierName ? canonicalText(analysis.supplierName) : null, canonicalText(confirmed.supplierName)),
    supplierTaxId: compare(analysis.supplierTaxId?.replace(/\D/g, "") ?? null, confirmed.supplierTaxId?.replace(/\D/g, "") ?? null),
    purchaseDate: compare(analysis.purchaseDate, confirmed.purchaseDate),
    totalCents: compare(analysis.amountCents, confirmed.totalCents),
    accountPlanId: compare(analysis.suggestedAccountId, confirmed.accountPlanId),
  };
  const itemSignature = (item: { description: string; quantity: number | null; unit: string | null;
    unitPriceCents: number | null; totalCents: number | null }) => JSON.stringify([
    canonicalText(item.description), item.quantity, item.unit ? canonicalReceiptUnit(item.unit) : null,
    item.unitPriceCents, item.totalCents,
  ]);
  const suggestedUsed = new Set<number>();
  const confirmedUsed = new Set<number>();
  // Match complete lines first, independent of order. No catalog link is inferred here.
  confirmed.items.forEach((item, confirmedIndex) => {
    const match = analysis.items.findIndex((suggested, index) =>
      !suggestedUsed.has(index) && itemSignature(suggested) === itemSignature(item));
    if (match >= 0) { suggestedUsed.add(match); confirmedUsed.add(confirmedIndex); }
  });
  let editedItemCount = 0;
  // A unique unchanged description anchors an edited line; ambiguous/renamed lines remain unpaired.
  confirmed.items.forEach((item, confirmedIndex) => {
    if (confirmedUsed.has(confirmedIndex)) return;
    const name = canonicalText(item.description);
    const candidates = analysis.items.map((suggested, index) => ({ suggested, index }))
      .filter(({ suggested, index }) => !suggestedUsed.has(index) && canonicalText(suggested.description) === name);
    const peers = confirmed.items.filter((other, index) => !confirmedUsed.has(index) && canonicalText(other.description) === name);
    if (candidates.length !== 1 || peers.length !== 1) return;
    suggestedUsed.add(candidates[0]!.index);
    confirmedUsed.add(confirmedIndex);
    editedItemCount++;
  });
  const filledItemCount = confirmed.items.length - confirmedUsed.size;
  const removedItemCount = analysis.items.length - suggestedUsed.size;
  const itemCountChanged = analysis.items.length !== confirmed.items.length;
  return { fields, filledFieldCount: Object.values(fields).filter((value) => value === "filled").length,
    changedFieldCount: Object.values(fields).filter((value) => value === "changed").length,
    itemCountChanged, filledItemCount, editedItemCount, removedItemCount };
}

export function effectiveLocalPurchaseItemTreatment(item: {
  stock?: { productId: string } | null;
  aiTreatment?: LocalPurchaseItemTreatment;
}): LocalPurchaseItemTreatment {
  if (item.stock?.productId) return "existing_item";
  // A IA só pode afirmar que encontrou um item quando o vínculo de catálogo também chegou na confirmação.
  if (item.aiTreatment === "existing_item") return "item_not_found";
  return item.aiTreatment ?? "needs_review";
}

export function localPurchaseItemResolutionStatus(treatment: LocalPurchaseItemTreatment): LocalPurchaseItemResolutionStatus {
  return treatment === "existing_item" || treatment === "immediate_use" ? "resolved" : "pending";
}

export function summarizeLocalPurchaseItems(items: Array<{ resolutionStatus: LocalPurchaseItemResolutionStatus }>) {
  const resolvedItemCount = items.filter((item) => item.resolutionStatus === "resolved").length;
  const itemCount = items.length;
  const operationalStatus: LocalPurchaseOperationalStatus = resolvedItemCount === itemCount
    ? "resolved"
    : resolvedItemCount > 0 ? "partially_resolved" : "pending_review";
  return { operationalStatus, resolvedItemCount, itemCount };
}

export const confirmLocalPurchaseSchema = z.object({
  submissionId: z.string().uuid(),
  unitId: documentId,
  supplierName: z.string().trim().min(2).max(240),
  supplierTaxId: z.string().regex(/^\d{14}$/).nullable().optional(),
  supplierEntityId: documentId.nullable().optional(),
  purchaseDate: isoDate,
  totalCents: z.number().int().positive().max(100_000_000),
  fundingSource: z.enum(["cash_withdrawal", "company_payment"]),
  companyPaymentMethod: z.enum(["pix", "card_credit", "card_debit", "cash", "boleto", "term"]).nullable(),
  accountPlanId: documentId,
  resultCenterId: documentId,
  note: z.string().trim().max(500).optional(),
  items: z.array(localPurchaseItemSchema).min(1).max(100),
  // Sangria escolhida na tela inicial do app; o servidor revalida tudo no PDV.
  withdrawal: z.object({ sourceId: z.string().regex(/^[a-f0-9]{64}$/), date: isoDate }).strict().nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.withdrawal && value.fundingSource !== "cash_withdrawal") {
    context.addIssue({ code: "custom", path: ["withdrawal"], message: "Somente compra por sangria pode ser vinculada a uma sangria." });
  }
  const itemTotal = value.items.reduce((sum, item) => sum + item.totalCents, 0);
  if (itemTotal !== value.totalCents) {
    context.addIssue({ code: "custom", path: ["items"], message: "A soma dos itens deve ser igual ao total da nota." });
  }
  if (value.fundingSource === "cash_withdrawal" && value.companyPaymentMethod !== null) {
    context.addIssue({ code: "custom", path: ["companyPaymentMethod"], message: "Sangria não aceita outro meio de pagamento." });
  }
  if (value.fundingSource === "company_payment" && value.companyPaymentMethod === null) {
    context.addIssue({ code: "custom", path: ["companyPaymentMethod"], message: "Informe como a empresa pagará a compra." });
  }
});

/** Conciliar depois: liga a uma sangria uma compra registrada antes de ela aparecer no aplicativo. */
export const linkLocalPurchaseWithdrawalSchema = z.object({
  purchaseId: documentId,
  withdrawal: z.object({ sourceId: z.string().regex(/^[a-f0-9]{64}$/), date: isoDate }).strict(),
}).strict();

export type ConfirmLocalPurchaseInput = z.infer<typeof confirmLocalPurchaseSchema>;

export function localPurchaseExpenseId(workspaceId: string, submissionId: string) {
  const safeWorkspace = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
  return `local_purchase_${safeWorkspace}_${submissionId}`;
}

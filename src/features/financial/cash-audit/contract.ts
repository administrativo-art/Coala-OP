import { createHash } from "node:crypto";
import { z } from "zod";

const id = z.string().min(1).max(200).regex(/^[^/\\\u0000]+$/).refine(value => value !== "." && value !== "..");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
export const cashAuditRuleSchema = z.object({
  id, unitId: id, kind: z.enum(["direct_expense", "stock_purchase"]), supplierTaxId: z.string().regex(/^\d{14}$/),
  /** A direct expense needs an explicit source binding; supplier identity alone is not accounting nature. */
  sourceId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  recipientTaxId: z.string().regex(/^\d{14}$/).optional(),
  accountPlanId: id, resultCenterId: id, description: z.string().trim().min(3).max(180),
  /** Exact fiscal line identity, not a similarity search. Empty only for direct expense. */
  items: z.array(z.object({ receiptDescription: z.string().trim().min(2).max(180), receiptUnit: z.string().trim().min(1).max(30),
    productId: id, quantityUnit: z.string().trim().min(1).max(30), multiplier: z.number().positive().max(1_000_000) }).strict()).max(100),
  approvalReference: z.string().trim().min(3).max(500),
}).strict().superRefine((value, ctx) => {
  if (value.kind === "stock_purchase" && value.items.length === 0 || value.kind === "direct_expense" && value.items.length !== 0)
    ctx.addIssue({ code: "custom", path: ["items"], message: "Itens incompatíveis com a regra." });
  if (value.kind === "direct_expense" && !value.sourceId || value.kind === "stock_purchase" && value.sourceId)
    ctx.addIssue({ code: "custom", path: ["sourceId"], message: "Vínculo da origem incompatível com a regra." });
  if (value.kind === "stock_purchase" && !value.recipientTaxId)
    ctx.addIssue({ code: "custom", path: ["recipientTaxId"], message: "Identidade fiscal do destinatário é obrigatória." });
});
export type CashAuditRule = z.infer<typeof cashAuditRuleSchema>;
/** Configuration is an explicit administrative command. Reads never seed defaults. */
const cashAuditConfigBaseSchema = z.object({
  enabled: z.boolean(), classificationPolicy: z.literal("documented_occurrence_v1").optional(), unitIds: z.array(id).min(1).max(50).refine(values => new Set(values).size === values.length),
  firstRunDate: date, intervalDays: z.literal(15), timeZone: z.literal("America/Belem"),
  pageDays: z.number().int().min(1).max(15), maxModelCalls: z.number().int().min(0).max(100).refine(value => value === 0 || value >= 2),
  maxWindowModelCalls: z.number().int().min(2).max(2000).default(1000),
  maxMonthlyModelCalls: z.number().int().min(2).max(4000).default(2000),
  maxCycleModelCalls: z.number().int().min(2).max(2000).default(1000),
  maxWindowVisits: z.number().int().min(750).max(3000).default(1500),
  maxMonthlyVisits: z.number().int().min(750).max(6000).default(3000),
  maxCycleVisits: z.number().int().min(750).max(3000).default(1000),
  rulesVersion: z.string().regex(/^[a-f0-9]{64}$/),
  approvedRules: z.array(cashAuditRuleSchema).max(200),
}).strict();
function validateCashAuditActivation(value: Pick<z.infer<typeof cashAuditConfigBaseSchema>, "enabled" | "approvedRules" | "classificationPolicy">, ctx: z.RefinementCtx) {
  if (value.enabled && !value.approvedRules.length && value.classificationPolicy !== "documented_occurrence_v1")
    ctx.addIssue({ code: "custom", path: ["approvedRules"], message: "Ative a classificação por ocorrência ou registre uma regra aprovada." });
}
export const cashAuditConfigSchema = cashAuditConfigBaseSchema.superRefine((value, ctx) => {
  validateCashAuditActivation(value, ctx);
  if (new Set(value.approvedRules.map(rule => rule.id)).size !== value.approvedRules.length
    || value.approvedRules.some(rule => !value.unitIds.includes(rule.unitId)))
    ctx.addIssue({ code: "custom", path: ["approvedRules"], message: "Regras duplicadas ou fora do escopo." });
  if (hashAudit(value.approvedRules) !== value.rulesVersion)
    ctx.addIssue({ code: "custom", path: ["rulesVersion"], message: "Versão das regras não confere." });
});
export type CashAuditConfig = z.infer<typeof cashAuditConfigSchema>;
/** Public PUT accepts rules without a browser digest. A supplied legacy digest is checked, never trusted. */
export const cashAuditConfigInputSchema = cashAuditConfigBaseSchema.omit({ rulesVersion: true }).extend({
  rulesVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict().superRefine((value, ctx) => {
  validateCashAuditActivation(value, ctx);
  if (value.rulesVersion && value.rulesVersion !== hashAudit(value.approvedRules))
    ctx.addIssue({ code: "custom", path: ["rulesVersion"], message: "Versão das regras não confere." });
});
export type CashAuditWindow = { from: string; through: string; runDate: string };
export type CashAuditDecisionDto = {
  sourceId: string; fingerprint: string; closureId: string; operatorId: string; unitId: string; day: string;
  state: "verified" | "needs_review" | "uncertain"; reason: string; amountCents: number | null; currency: "BRL";
  originLiteral: string | null; treatedName: string | null; treatedDescription: string | null;
  treatmentProof: { archiveId: string; sha256: string; analysisHash: string; version: 1 } | null;
  expenseId: string | null; purchaseId: string | null; evidenceId: string | null;
  document: { status: "available" | "forbidden" | "invalid" | "absent"; url: string | null; archiveId: string | null };
  classification: { kind: string; ruleId: string | null; description: string | null };
  operatorState: string; manualReference: { closureId: string; sourceId: string; url: string };
  ruleId: string | null; ruleVersion: string | null; decisionOrigin?: "documented_occurrence" | "approved_rule"; planHash?: string;
};
export const hashAudit = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const belemDate = (instant: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
export function addDays(value: string, amount: number) { return new Date(Date.parse(`${value}T12:00:00Z`) + amount * 86_400_000).toISOString().slice(0, 10); }
/** The first run audits the preceding fifteen civil days; every later window is anchored to it. */
export function dueCashAuditWindow(config: CashAuditConfig, today: string, completedWindows: number): CashAuditWindow | null {
  if (!Number.isSafeInteger(completedWindows) || completedWindows < 0) return null;
  const runDate = addDays(config.firstRunDate, completedWindows * 15);
  if (runDate > today) return null;
  return { from: addDays(runDate, -15), through: runDate, runDate };
}
export function auditDayInWindow(day: string, window: CashAuditWindow) { return day >= window.from && day < window.through; }
export function cashAuditWindowForDay(config: CashAuditConfig, day: string): CashAuditWindow | null {
  const firstFrom = addDays(config.firstRunDate, -15);
  if (!date.safeParse(day).success || day < firstFrom) return null;
  const offset = Math.floor((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${firstFrom}T12:00:00Z`)) / 86_400_000 / 15);
  const runDate = addDays(config.firstRunDate, offset * 15);
  return { from: addDays(runDate, -15), through: runDate, runDate };
}
const CASH_WITHDRAWAL_AMOUNT_TOLERANCE_CENTS = 5;

export function matchesCashWithdrawalDocumentAmount(documentCents: number | null, paidCents: number): boolean {
  return documentCents !== null && Number.isSafeInteger(documentCents) && documentCents > 0
    && Number.isSafeInteger(paidCents) && paidCents > 0
    && Math.abs(documentCents - paidCents) <= CASH_WITHDRAWAL_AMOUNT_TOLERANCE_CENTS;
}

/** Proven change has priority over the accounting tolerance. */
export function auditedStockChangeCents(documentCents: number, withdrawalCents: number, hasUniqueChange: boolean): number | null {
  const difference = withdrawalCents - documentCents;
  if (hasUniqueChange && difference > 0 && documentCents > 0
    && Number.isSafeInteger(withdrawalCents) && Number.isSafeInteger(documentCents)) {
    return difference;
  }
  return matchesCashWithdrawalDocumentAmount(documentCents, withdrawalCents) ? 0 : null;
}

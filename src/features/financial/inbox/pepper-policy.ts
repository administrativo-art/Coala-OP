import { createHash } from "node:crypto";
import { z } from "zod";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { financialDateKey, financialMonthKey, isValidFinancialDateIso } from "../lib/financial-dates";
import { bankSlipAmountCents, normalizePaymentBarcode } from "./parser";
import { paymentBarcodeHash } from "./document-identity";
import type { FinancialInboxMessage } from "./types";

export const PEPPER_ACTOR = { uid: "system:financial-inbox-pepper", email: null, name: "Pepper Potts" } as const;
export const PEPPER_MODEL = "gpt-6-luna";
export const PEPPER_EFFORT = "high";
export const PEPPER_ACTIONS = ["prepare_linked", "link_expense", "reconcile_forecast", "create_expense"] as const;
export type PepperAction = typeof PEPPER_ACTIONS[number];
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,150}$/);
const cnpj = z.string().regex(/^\d{14}$/).refine(value => CnpjValidator.validate(value).valid);
const ruleSchema = z.object({
  id,
  unitId: id,
  supplierEntityId: id,
  senderDomain: z.string().toLowerCase().regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/),
  supplierCnpj: cnpj,
  customerAccount: z.string().regex(/^\d{4,40}$/),
  payer: z.object({ entityId: id, cnpj, legalName: z.string().trim().min(3).max(140) }).strict(),
  accountPlanId: id,
  description: z.string().trim().min(3).max(140),
  schedulePayment: z.literal("due_date"),
  referenceResultCenterId: id,
  apportionments: z.array(z.object({
    resultCenterId: id,
    percentageBasisPoints: z.number().int().positive().max(10_000),
  }).strict()).max(20).refine(rows => !rows.length || (rows.length >= 2
    && new Set(rows.map(row => row.resultCenterId)).size === rows.length
    && rows.reduce((total, row) => total + row.percentageBasisPoints, 0) === 10_000)),
  allocationReviewCenterIds: z.array(id).min(2).max(20).optional(),
  maxAmountCents: z.number().int().positive().max(100_000_000),
  operations: z.array(z.enum(PEPPER_ACTIONS)).min(1).max(4),
  validFrom: z.string().refine(isValidFinancialDateIso),
  validUntil: z.string().refine(isValidFinancialDateIso),
  approvedBy: id,
}).strict().refine(rule => rule.validFrom <= rule.validUntil
  && (!rule.allocationReviewCenterIds || (rule.apportionments.length === 0
    && rule.operations.length === 1 && rule.operations[0] === "create_expense"
    && new Set(rule.allocationReviewCenterIds).size === rule.allocationReviewCenterIds.length)));

export const pepperRulesSchema = z.array(ruleSchema).max(30).refine(rules =>
  new Set(rules.map(rule => rule.id)).size === rules.length
  && new Set(rules.map(rule => [rule.senderDomain, rule.supplierCnpj, rule.customerAccount].join(":"))).size === rules.length);

export type PepperRule = z.infer<typeof ruleSchema>;
export const pepperRuleFingerprint = (rule: PepperRule) => createHash("sha256").update(JSON.stringify(rule)).digest("hex");

export type PepperLinkedCheckpoint = {
  ruleFingerprint: string;
  action: Exclude<PepperAction, "prepare_linked">;
  expenseId: string;
  sourceUpdatedAt: string;
  linkedAt: string;
  barcodeHash: string;
  confirmedSteps: string[];
};
const digits = (value: string | null | undefined) => value?.replace(/\D/g, "") ?? "";

export function pepperCase(message: FinancialInboxMessage, today: string, rules: readonly PepperRule[]) {
  const classification = message.classification;
  const checkpoint = message.pepperLinkedCheckpoint;
  if (message.provider !== "resend" || message.triage?.kind === "noise" || classification.marketingLikely
    || !classification.financeLikely || classification.documentType !== "charge"
    || message.paymentRequestId || message.existingSettlement || message.existingBankPayment
    || message.resolution?.status === "archived" || message.resolution?.status === "discarded"
    || (message.resolution?.kind === "reminder" && !checkpoint) || message.resolution?.kind === "duplicate"
    || message.mobilePurchaseWorkflow === "deferred_cash_audit_v1"
    || (message.status !== "linked" && message.status !== "suggestion_available")) return null;
  const barcode = normalizePaymentBarcode(classification.barcode ?? "");
  const amountCents = classification.amountCents;
  const dueDate = classification.dueDate;
  const competence = classification.competence;
  const supplierCnpj = digits(classification.billingIdentity?.supplierTaxId);
  const customerAccount = digits(classification.billingIdentity?.customerAccount);
  if (!barcode || amountCents == null || !Number.isSafeInteger(amountCents) || amountCents <= 0
    || bankSlipAmountCents(barcode) !== amountCents || !isValidFinancialDateIso(dueDate) || dueDate < today
    || !competence || !/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)
    || !message.attachments.some(attachment => attachment.archiveStatus === "stored"
      && attachment.sha256 && normalizePaymentBarcode(attachment.extractedHints?.barcode ?? "") === barcode
      && attachment.extractedHints?.amountCents === amountCents && attachment.extractedHints.dueDate === dueDate
      && digits(attachment.extractedHints.supplierTaxId) === supplierCnpj
      && digits(attachment.extractedHints.customerAccount) === customerAccount)) return null;

  const existing = message.existingExpenseSuggestion;
  const forecast = message.provisionSuggestion;
  let action: PepperAction;
  let targetId: string | null = null;
  let installmentNumber: number | null = null;
  if (message.linkedExpenseId && message.status === "linked") {
    if (checkpoint && (checkpoint.linkedAt !== message.updatedAt || checkpoint.expenseId !== message.linkedExpenseId
      || checkpoint.barcodeHash !== paymentBarcodeHash(barcode))) return null;
    action = "prepare_linked";
    targetId = message.linkedExpenseId;
    installmentNumber = message.linkedExpenseInstallmentNumber ?? null;
  } else if (existing?.status === "suggested" && existing.expenseId && existing.paymentState === "needs_scheduling"
    && existing.automaticLinkEligible === true) {
    action = "link_expense";
    targetId = existing.expenseId;
    installmentNumber = existing.installmentNumber;
  } else if (existing?.status === "not_found" && forecast?.status === "suggested" && forecast.confidence === "high"
    && forecast.provisionExpenseId && forecast.provisionedAmountCents === amountCents
    && digits(forecast.billingIdentity?.supplierTaxId) === supplierCnpj
    && digits(forecast.billingIdentity?.customerAccount) === customerAccount) {
    action = "reconcile_forecast";
    targetId = forecast.provisionExpenseId;
  } else if (existing?.status === "not_found" && forecast?.status === "not_found"
    && message.creationSuggestion?.status === "suggested" && !message.creationSuggestion.missingFields.length) {
    action = "create_expense";
  } else {
    return null;
  }

  const rule = rules.find(item => message.senderAuthentication?.status === "pass"
    && item.senderDomain === message.senderDomain
    && item.supplierCnpj === supplierCnpj && item.customerAccount === customerAccount
    && today >= item.validFrom && today <= item.validUntil && amountCents <= item.maxAmountCents
    && item.operations.includes(checkpoint?.action ?? action)
    && (!checkpoint || checkpoint.ruleFingerprint === pepperRuleFingerprint(item))) ?? null;
  return { action, targetId, installmentNumber, barcode, amountCents, dueDate, competence, rule, checkpoint };
}

export type PepperCase = NonNullable<ReturnType<typeof pepperCase>>;

export function pepperExpenseMatches(
  expense: Record<string, unknown>, rule: PepperRule, candidate: PepperCase, state: "pending" | "provisioned",
) {
  const competence = expense.competenceMonth ?? expense.provisionCompetence ?? financialMonthKey(expense.competenceDate);
  const dueDate = isValidFinancialDateIso(expense.dueDate) ? expense.dueDate : financialDateKey(expense.dueDate);
  const rows = Array.isArray(expense.apportionments) ? expense.apportionments as Record<string, unknown>[] : [];
  const allocationMatches = rows.length === rule.apportionments.length
    && rule.apportionments.every(expected => rows.some(row => row.resultCenterId === expected.resultCenterId
      && Math.round(Number(row.percentage) * 100) === expected.percentageBasisPoints));
  const installments = Array.isArray(expense.installments) ? expense.installments as Record<string, unknown>[] : [];
  const installment = installments.length === 1 ? installments[0] : null;
  return expense.unitId === rule.unitId && expense.supplierId === rule.supplierEntityId
    && expense.accountPlan === rule.accountPlanId && (expense.referenceResultCenterId ?? expense.resultCenterId) === rule.referenceResultCenterId
    && allocationMatches && expense.status === state && competence === candidate.competence
    && dueDate === candidate.dueDate && Math.round(Number(expense.totalValue) * 100) === candidate.amountCents
    && Boolean(installment && installment.number === (candidate.installmentNumber ?? 1)
      && installment.status === state && Math.round(Number(installment.value) * 100) === candidate.amountCents
      && !installment.bankPaymentTransactionId && !installment.linkedBankTransactionId)
    && !expense.paymentRequestId && !expense.bankPaymentTransactionId;
}

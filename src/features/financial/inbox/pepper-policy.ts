import { createHash } from "node:crypto";
import { z } from "zod";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { financialDateKey, financialMonthKey, isValidFinancialDateIso } from "../lib/financial-dates";
import { bankSlipAmountCents, normalizePaymentBarcode } from "./parser";
import { paymentBarcodeHash } from "./document-identity";
import { hasVerifiedInboxSender } from "./triage-policy";
import { storedInboxBoletoPdfs } from "./existing-expense-boleto";
import { assessLinkedBoletoVersions, hasUnresolvedLinkedBoletoVersions } from "./linked-boleto-versions";
import type { FinancialInboxMessage } from "./types";

export const PEPPER_ACTOR = { uid: "system:financial-inbox-pepper", email: null, name: "Pepper Potts" } as const;
export const PEPPER_MODEL = "gpt-6-luna";
export const PEPPER_EFFORT = "high";
export const PEPPER_ACTIONS = ["prepare_linked", "link_expense", "reconcile_forecast", "create_expense"] as const;
export type PepperAction = typeof PEPPER_ACTIONS[number];
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,150}$/);
const cnpj = z.string().regex(/^\d{14}$/).refine(value => CnpjValidator.validate(value).valid);
const documentAliases = z.array(z.string().trim().min(2).max(40).regex(/^[\p{L} .]+$/u)).min(1).max(6);
const ruleSchema = z.object({
  id,
  inboxApproval: z.object({
    messageId: id,
    provisionId: id,
    documentSha256: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict().optional(),
  unitId: id,
  supplierEntityId: id,
  senderDomain: z.string().toLowerCase().regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/),
  supplierCnpj: cnpj,
  customerAccount: z.string().regex(/^\d{4,40}$/).nullable(),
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
  amountReview: z.object({
    seriesKey: z.string().regex(/^[a-zA-Z0-9_:-]{1,180}$/),
    fixedAccountPlanId: id,
    variableAccountPlanId: id,
    maxDifferenceCents: z.number().int().positive().max(100_000_000),
    documentComponents: z.object({
      fixedAliases: documentAliases,
      variableAliases: documentAliases,
      additional: z.array(z.object({
        accountPlanId: id,
        label: z.string().trim().min(2).max(65),
        aliases: documentAliases,
        cents: z.number().int().positive().max(100_000_000),
      }).strict()).max(6),
    }).strict().optional(),
    identityAnchor: z.object({
      kind: z.enum(["unit_on_document", "contract_on_document", "payer_on_document"]),
      text: z.string().trim().min(8).max(120).regex(/^[\p{L}\p{N}][\p{L}\p{N} ._/-]+$/u),
    }).strict().optional(),
    fixedChangeEvidence: z.object({
      reference: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{2,79}$/),
      competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      fixedCents: z.number().int().positive().max(100_000_000),
      messageId: id, fileId: id, sha256: z.string().regex(/^[a-f0-9]{64}$/),
    }).strict().optional(),
  }).strict().optional(),
  maxAmountCents: z.number().int().positive().max(100_000_000),
  operations: z.array(z.enum(PEPPER_ACTIONS)).min(1).max(4),
  validFrom: z.string().refine(isValidFinancialDateIso),
  validUntil: z.string().refine(isValidFinancialDateIso),
  approvedBy: id,
}).strict().refine(rule => rule.validFrom <= rule.validUntil
  && (rule.customerAccount !== null || Boolean(rule.amountReview?.identityAnchor))
  && (!rule.inboxApproval || Boolean(rule.amountReview) && !rule.amountReview?.fixedChangeEvidence
    && rule.operations.length === 1 && rule.operations[0] === "reconcile_forecast")
  && (!rule.amountReview?.documentComponents || Boolean(rule.inboxApproval))
  && (!rule.amountReview || (!rule.allocationReviewCenterIds && rule.operations.includes("reconcile_forecast")
    && (rule.customerAccount !== null || rule.operations.length === 1)
    && new Set([rule.amountReview.fixedAccountPlanId, rule.amountReview.variableAccountPlanId,
      ...(rule.amountReview.documentComponents?.additional.map(item => item.accountPlanId) ?? [])]).size
      === 2 + (rule.amountReview.documentComponents?.additional.length ?? 0)))
  && (!rule.allocationReviewCenterIds || (rule.apportionments.length === 0
    && rule.operations.length === 1 && rule.operations[0] === "create_expense"
    && new Set(rule.allocationReviewCenterIds).size === rule.allocationReviewCenterIds.length)));

export const pepperRulesSchema = z.array(ruleSchema).max(30).refine(rules =>
  new Set(rules.map(rule => rule.id)).size === rules.length
  && new Set(rules.map(rule => rule.inboxApproval ? `inbox:${rule.inboxApproval.messageId}`
    : [rule.senderDomain, rule.supplierCnpj, rule.customerAccount].join(":"))).size === rules.length);

export type PepperRule = z.infer<typeof ruleSchema>;
export const pepperRuleFingerprint = (rule: PepperRule) => createHash("sha256").update(JSON.stringify(rule)).digest("hex");

export function canExecutePepperRule(globalEnabled: boolean, rule: PepperRule, inboxMessageId: string,
  today = financialDateKey(new Date())) {
  return rule.inboxApproval
    ? rule.inboxApproval.messageId === inboxMessageId && Boolean(today && today >= rule.validFrom && today <= rule.validUntil)
    : globalEnabled;
}

export type PepperLinkedCheckpoint = {
  ruleFingerprint: string;
  action: Exclude<PepperAction, "prepare_linked">;
  expenseId: string;
  sourceUpdatedAt: string;
  linkedAt: string;
  barcodeHash: string;
  confirmedSteps: string[];
  provisionedAmountCents?: number;
};
const digits = (value: string | null | undefined) => value?.replace(/\D/g, "") ?? "";

export function pepperAmountDocument(message: FinancialInboxMessage) {
  const line = normalizePaymentBarcode(message.classification.barcode ?? "");
  if (!line) return null;
  const files = message.attachments.filter(file => file.archiveStatus === "stored" && file.contentType === "application/pdf"
    && file.storagePath && file.sha256 && /^[a-f0-9]{64}$/i.test(file.sha256) && file.size > 0 && file.size <= 10 * 1024 * 1024
    && file.storagePath.startsWith(`financial-inbox/${message.workspaceId}/${message.id}/`) && !file.storagePath.includes("..")
    && file.destination?.kind !== "non_asset_invoice");
  const proven = files.filter(file => normalizePaymentBarcode(file.extractedHints?.barcode ?? "") === line
    && file.extractedHints?.amountCents === message.classification.amountCents && file.extractedHints?.dueDate === message.classification.dueDate
    && digits(file.extractedHints?.supplierTaxId) === digits(message.classification.billingIdentity?.supplierTaxId)
    && digits(file.extractedHints?.customerAccount) === digits(message.classification.billingIdentity?.customerAccount));
  const first = proven[0];
  const linkedVersions = first?.sourceType === "link" && first.sourceFingerprint
    ? storedInboxBoletoPdfs(message).filter(file => file.sourceType === "link" && file.sourceFingerprint === first.sourceFingerprint) : [];
  if (linkedVersions.length > 1 && (linkedVersions.some(version => !files.includes(version))
    || assessLinkedBoletoVersions(message, linkedVersions) !== "equivalent")) return null;
  const oneBoleto = proven.length === 1 || (linkedVersions.length > 1 && proven.every(file => linkedVersions.includes(file)));
  const deterministic = proven.length === 0 && files.length === 1 && !files[0]?.extractedHints && files[0]?.extractionStatus === "extracted";
  const file = oneBoleto ? first : deterministic ? files[0] : null;
  return file?.storagePath && file.sha256 ? { storagePath: file.storagePath, sha256: file.sha256,
    text: file.extractedHints?.documentText ?? "", needsTextVerification: deterministic,
    equivalents: linkedVersions.flatMap(version => version.sha256 !== file.sha256 && version.storagePath && version.sha256
      ? [{ storagePath: version.storagePath, sha256: version.sha256, text: version.extractedHints?.documentText ?? "" }] : []),
  } : null;
}

export function pepperEvidenceText(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function pepperAmountIdentityMatches(documentText: string, rule: PepperRule) {
  if (rule.customerAccount !== null) return true;
  const anchor = pepperEvidenceText(rule.amountReview?.identityAnchor?.text ?? "");
  return anchor.length >= 8 && ` ${pepperEvidenceText(documentText)} `.includes(` ${anchor} `);
}

export function pepperCase(message: FinancialInboxMessage, today: string, rules: readonly PepperRule[]) {
  const classification = message.classification;
  const checkpoint = message.pepperLinkedCheckpoint;
  if (message.provider !== "resend" || message.triage?.kind === "noise" || classification.marketingLikely
    || !classification.financeLikely || (classification.documentType !== "charge" && classification.documentType !== "utility_bill")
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
    || !competence || !/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)) return null;
  if (hasUnresolvedLinkedBoletoVersions(message, storedInboxBoletoPdfs(message))) return null;
  const provenArchive = message.attachments.some(attachment => attachment.archiveStatus === "stored"
      && attachment.sha256 && normalizePaymentBarcode(attachment.extractedHints?.barcode ?? "") === barcode
      && attachment.extractedHints?.amountCents === amountCents && attachment.extractedHints.dueDate === dueDate
      && digits(attachment.extractedHints.supplierTaxId) === supplierCnpj
      && digits(attachment.extractedHints.customerAccount) === customerAccount);

  const existing = message.existingExpenseSuggestion;
  const forecast = message.provisionSuggestion;
  let action: PepperAction;
  let targetId: string | null = null;
  let installmentNumber: number | null = null;
  let provisionedAmountCents = checkpoint?.provisionedAmountCents;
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
  } else if (existing?.status === "not_found" && forecast?.status === "suggested"
    && (forecast.confidence === "medium" || forecast.confidence === "high")
    && forecast.provisionExpenseId && forecast.competence === competence && forecast.dueDate === dueDate
    && typeof forecast.provisionedAmountCents === "number" && Number.isSafeInteger(forecast.provisionedAmountCents)
    && forecast.provisionedAmountCents > 0 && forecast.provisionedAmountCents !== amountCents && supplierCnpj
    && (!digits(forecast.billingIdentity?.supplierTaxId) || digits(forecast.billingIdentity?.supplierTaxId) === supplierCnpj)
    && digits(forecast.billingIdentity?.customerAccount) === customerAccount) {
    action = "reconcile_forecast";
    targetId = forecast.provisionExpenseId;
    provisionedAmountCents = forecast.provisionedAmountCents;
  } else if (existing?.status === "not_found" && forecast?.status === "not_found"
    && message.creationSuggestion?.status === "suggested" && !message.creationSuggestion.missingFields.length) {
    action = "create_expense";
  } else {
    return null;
  }
  if (classification.documentType === "utility_bill" && provisionedAmountCents === undefined) return null;
  if (!provenArchive && (provisionedAmountCents === undefined || !pepperAmountDocument(message)?.needsTextVerification)) return null;

  const scoped = rules.find(item => item.inboxApproval && canExecutePepperRule(false, item, message.id, today));
  const scope = scoped?.inboxApproval;
  if (scope && (provisionedAmountCents === undefined
    || (!checkpoint && targetId !== scope.provisionId)
    || pepperAmountDocument(message)?.sha256 !== scope.documentSha256)) return null;
  const applicableRules = scoped ? [scoped] : rules.filter(item => !item.inboxApproval);
  const matchingRules = hasVerifiedInboxSender(message) ? applicableRules.filter(item => item.senderDomain === message.senderDomain
    && (!message.unitId || message.unitId === item.unitId)
    && item.supplierCnpj === supplierCnpj && (item.customerAccount ?? "") === customerAccount
    && today >= item.validFrom && today <= item.validUntil && amountCents <= item.maxAmountCents
    && item.operations.includes(checkpoint?.action ?? action)
    && (item.customerAccount !== null || provisionedAmountCents !== undefined)
    && (provisionedAmountCents === undefined || (item.amountReview
      && Math.abs(amountCents - provisionedAmountCents) <= item.amountReview.maxDifferenceCents))) : [];
  const uniqueRule = matchingRules.length === 1 ? matchingRules[0] : null;
  const rule = uniqueRule && (!checkpoint || checkpoint.ruleFingerprint === pepperRuleFingerprint(uniqueRule)) ? uniqueRule : null;
  return { action, targetId, installmentNumber, barcode, amountCents, dueDate, competence, rule, checkpoint, provisionedAmountCents };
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
  const accountPlanId = state === "pending" && candidate.provisionedAmountCents !== undefined && rule.amountReview
    ? rule.amountReview.fixedAccountPlanId : rule.accountPlanId;
  return expense.unitId === rule.unitId && expense.supplierId === rule.supplierEntityId
    && expense.accountPlan === accountPlanId && (expense.referenceResultCenterId ?? expense.resultCenterId) === rule.referenceResultCenterId
    && allocationMatches && expense.status === state && competence === candidate.competence
    && dueDate === candidate.dueDate && Math.round(Number(expense.totalValue) * 100) === candidate.amountCents
    && Boolean(installment && installment.number === (candidate.installmentNumber ?? 1)
      && installment.status === state && Math.round(Number(installment.value) * 100) === candidate.amountCents
      && !installment.bankPaymentTransactionId && !installment.linkedBankTransactionId)
    && !expense.paymentRequestId && !expense.bankPaymentTransactionId;
}

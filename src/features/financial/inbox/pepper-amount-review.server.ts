import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { financialDateKey, isValidFinancialDateIso } from "../lib/financial-dates";
import { isFinancialResourceId } from "../lib/expense-action-scope.server";
import { calculateFinancialObligationSummary } from "../obligations/calculations";
import { supplierNamesAreCompatible } from "./confirmed-document";
import { forecastAllocationsMatchConfirmedAmount } from "./account-allocation-confirmation";
import type { PepperDocumentBreakdown } from "./pepper-document-components";
import { PEPPER_ACTOR, pepperEvidenceText, pepperExpenseMatches, type PepperCase, type PepperRule } from "./pepper-policy";
import type { PepperAmountAnswer } from "./pepper-review-contract";

const seriesLimit = 50;
const invalid = () => new Error("PEPPER_AMOUNT_FORECAST_CHANGED");
type AmountRule = PepperRule & { amountReview: NonNullable<PepperRule["amountReview"]> };
type Part = { accountPlanId: string; accountPlanName?: string; amount: number };
type ForecastPreview = { id: string; stamp: string; obligationStamp: string | null; competence: string; fixedCents: number; variableCents: number };
export type PepperAmountReview = {
  billedCents: number; dueDate: string; fixedLabel: string; variableLabel: string;
  forecastDescription: string;
  current: ForecastPreview; future: ForecastPreview[];
  additional?: { label: string; cents: number }[];
  documentBreakdown?: PepperDocumentBreakdown;
  printedAmounts?: { documentShas: string[]; fixedCents: number; variableCents: number };
};

function amountRule(rule: PepperRule): AmountRule {
  if (!rule.amountReview) throw invalid();
  return { ...rule, amountReview: rule.amountReview };
}

function editableForecast(expense: Record<string, unknown>) {
  return expense.provisionType === "forecast" && expense.status === "provisioned"
    && (expense.provisionReconciliationStatus == null || expense.provisionReconciliationStatus === "awaiting_actual")
    && !expense.replacedByExpenseId && !expense.reconciledExpenseId && !expense.bankPaymentTransactionId
    && !expense.paymentRequestId && !expense.paidAt && !expense.linkedBankTransactionId && !expense.sourceSettlement
    && !expense.financialInboxMessageId && !expense.settlementSummary && expense.competenceClosed !== true && expense.periodStatus !== "closed";
}

function forecastEntry(doc: FirebaseFirestore.DocumentSnapshot, workspaceId: string, rule: AmountRule,
  candidate: PepperCase, supplierName: string, competence: string) {
  const expense = doc.data() ?? {};
  const dueDate = isValidFinancialDateIso(expense.dueDate) ? expense.dueDate : financialDateKey(expense.dueDate);
  const billing = expense.billingIdentity as { supplierTaxId?: string; customerAccount?: string } | undefined;
  const digits = (value: string | undefined) => value?.replace(/\D/g, "") || "";
  const projected = { ...expense, supplierId: expense.supplierId ?? rule.supplierEntityId };
  const cents = Math.round(Number(expense.totalValue) * 100);
  if (!doc.updateTime || !editableForecast(expense) || expense.workspaceId !== workspaceId
    || expense.provisionSeriesKey !== rule.amountReview.seriesKey || expense.provisionCompetence !== competence
    || !dueDate || (billing?.supplierTaxId && digits(billing.supplierTaxId) !== rule.supplierCnpj)
    || (rule.customerAccount ?? "") !== digits(billing?.customerAccount)
    || !supplierNamesAreCompatible(supplierName, expense.supplier)
    || !pepperExpenseMatches(projected, rule, { ...candidate, amountCents: cents, competence, dueDate }, "provisioned")
    || expense.hasAccountAllocations !== true || expense.hasPersonAllocations === true
    || !forecastAllocationsMatchConfirmedAmount(expense, cents)) throw invalid();
  const parts = expense.accountAllocations as Part[];
  const fixed = parts.find(row => row.accountPlanId === rule.amountReview.fixedAccountPlanId);
  const variable = parts.find(row => row.accountPlanId === rule.amountReview.variableAccountPlanId);
  const additional = rule.amountReview.documentComponents?.additional ?? [];
  const separated = additional.flatMap(item => {
    const part = parts.find(row => row.accountPlanId === item.accountPlanId);
    if (!part) return [];
    if (Math.round(part.amount * 100) !== item.cents) throw invalid();
    return [item];
  });
  if (parts.length !== 2 + separated.length || !fixed || !variable) throw invalid();
  const embeddedCents = additional.filter(item => !separated.includes(item)).reduce((sum, item) => sum + item.cents, 0);
  const fixedCents = Math.round(fixed.amount * 100) - embeddedCents;
  if (fixedCents <= 0) throw invalid();
  return { expense, fixed, variable, dueDate, cents, preview: {
    id: doc.id, stamp: `${doc.updateTime.seconds}.${doc.updateTime.nanoseconds}`, obligationStamp: null, competence,
    fixedCents, variableCents: Math.round(variable.amount * 100),
  } };
}

async function readForecastObligation(transaction: FirebaseFirestore.Transaction, workspaceId: string,
  entry: ReturnType<typeof forecastEntry>, individualApproval = false) {
  const explicitId = entry.expense.obligationId;
  const id = explicitId ?? `obl_${entry.preview.id}`;
  if (!isFinancialResourceId(id)) throw invalid();
  const snapshot = await transaction.get(financialDbAdmin.collection("financialObligations").doc(id));
  if (!snapshot.exists) {
    const missing = { ref: null, stamp: null };
    if (!individualApproval) return explicitId == null ? missing : null;
    if (id !== `obl_${entry.preview.id}`) return null;

    const [relatedExpenses, ...links] = await Promise.all([
      transaction.get(financialDbAdmin.collection("expenses").where("obligationId", "==", id).limit(2)),
      transaction.get(financialDbAdmin.collection("expenses").where("reconciledProvisionId", "==", entry.preview.id).limit(1)),
      transaction.get(financialDbAdmin.collection("financialObligations").where("forecastExpenseId", "==", entry.preview.id).limit(1)),
      transaction.get(financialDbAdmin.collection("financialInboxMessages").where("obligationId", "==", id).limit(1)),
      transaction.get(financialDbAdmin.collection("financialInboxMessages").where("linkedProvisionId", "==", entry.preview.id).limit(1)),
      transaction.get(financialDbAdmin.collection("obligationPaymentLinks").where("obligationId", "==", id).limit(1)),
      transaction.get(financialDbAdmin.collection("paymentAdjustments").where("obligationId", "==", id).limit(1)),
      transaction.get(financialDbAdmin.collection("bankPaymentRequests").where("obligationId", "==", id).limit(1)),
    ]);
    if (relatedExpenses.docs.some(doc => doc.id !== entry.preview.id) || links.some(link => !link.empty)) return null;
    // The normal inbox link writes this canonical obligation only after the answer is verified.
    return missing;
  }
  if (!snapshot.updateTime || snapshot.get("workspaceId") !== workspaceId
    || snapshot.get("unitId") !== entry.expense.unitId
    || snapshot.get("seriesKey") !== entry.expense.provisionSeriesKey
    || snapshot.get("competenceKey") !== entry.preview.competence
    || snapshot.get("forecastExpenseId") !== entry.preview.id || snapshot.get("summary.forecastAmountCents") !== entry.cents
    || snapshot.get("status") !== "OPEN" || snapshot.get("summary.actualAmountCents") != null
    || snapshot.get("summary.paymentEvidenceStatus") !== "NONE" || snapshot.get("actualExpenseId")
    || ["cashPaidAmountCents", "principalSettledAmountCents", "settlementCreditsAmountCents", "cashChargesAmountCents", "cashReductionsAmountCents"]
      .some(field => (snapshot.get(`summary.${field}`) ?? 0) !== 0)
    || snapshot.get("paymentRequestId") || snapshot.get("primaryInboxMessageId") || snapshot.get("inboxMessageIds")?.length) return null;
  return { ref: snapshot.ref, stamp: `${snapshot.updateTime.seconds}.${snapshot.updateTime.nanoseconds}` };
}

export async function readPepperAmountForecasts(transaction: FirebaseFirestore.Transaction, workspaceId: string,
  candidate: PepperCase, approved: PepperRule, supplierName: string, today: string) {
  const rule = amountRule(approved);
  if (!candidate.targetId || candidate.provisionedAmountCents === undefined) throw invalid();
  if (rule.amountReview.documentComponents) {
    const ids = [rule.amountReview.fixedAccountPlanId, rule.amountReview.variableAccountPlanId,
      ...rule.amountReview.documentComponents.additional.map(item => item.accountPlanId)];
    const accounts = financialDbAdmin.collection("accounts");
    const [rows, children] = await Promise.all([
      transaction.getAll(...ids.map(id => accounts.doc(id))),
      Promise.all(ids.map(id => transaction.get(accounts.where("parentId", "==", id).limit(1)))),
    ]);
    if (rows.some(row => !row.exists || (row.get("workspaceId") ?? WORKSPACE_ID) !== workspaceId || row.get("active") === false
      || row.get("status") === "inactive" || row.get("is_dre_account") === false || row.get("isGroup") === true || !row.get("name"))
      || children.some(result => !result.empty)) throw invalid();
  }
  const documents = await transaction.get(financialDbAdmin.collection("expenses")
    .where("workspaceId", "==", workspaceId).where("provisionSeriesKey", "==", rule.amountReview.seriesKey).limit(seriesLimit + 1));
  const target = documents.docs.find(doc => doc.id === candidate.targetId);
  if (!target || documents.size > seriesLimit || documents.docs.filter(doc =>
    doc.get("provisionCompetence") === candidate.competence && editableForecast(doc.data())).length !== 1) throw invalid();
  const current = forecastEntry(target, workspaceId, rule, candidate, supplierName, candidate.competence);
  if (current.cents !== candidate.provisionedAmountCents || current.dueDate !== candidate.dueDate) throw invalid();
  const currentObligation = await readForecastObligation(transaction, workspaceId, current, Boolean(rule.inboxApproval));
  if (!currentObligation) throw invalid();
  const openFuture = rule.inboxApproval ? [] : documents.docs.flatMap(doc => {
    const expense = doc.data();
    const competence = expense.provisionCompetence;
    if (typeof competence !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)
      || competence <= candidate.competence || competence < today.slice(0, 7) || !editableForecast(expense)) return [];
    const entry = forecastEntry(doc, workspaceId, rule, candidate, supplierName, competence);
    return entry.dueDate >= today ? [{ ref: doc.ref, ...entry }] : [];
  }).sort((left, right) => left.preview.competence.localeCompare(right.preview.competence));
  const entries = [current, ...openFuture];
  const batches = Array.from({ length: Math.ceil(entries.length / 30) }, (_, index) => entries.slice(index * 30, index * 30 + 30));
  const obligationId = (entry: typeof current) => String(entry.expense.obligationId || `obl_${entry.preview.id}`);
  const [orderReads, paymentReads, obligationPaymentReads] = await Promise.all([
    Promise.all(batches.map(batch => transaction.get(financialDbAdmin.collection("bankPaymentRequests")
      .where("expenseId", "in", batch.map(entry => entry.preview.id)).limit(seriesLimit + 1)))),
    Promise.all(batches.map(batch => transaction.get(financialDbAdmin.collection("payments")
      .where("expenseId", "in", batch.map(entry => entry.preview.id)).limit(seriesLimit + 1)))),
    Promise.all(batches.map(batch => transaction.get(financialDbAdmin.collection("payments")
      .where("obligationId", "in", batch.map(obligationId)).limit(seriesLimit + 1)))),
  ]);
  if ([...orderReads, ...paymentReads, ...obligationPaymentReads].some(rows => rows.size > seriesLimit)) throw invalid();
  const ordered = new Set([...orderReads, ...paymentReads].flatMap(snapshot => snapshot.docs.map(doc => doc.get("expenseId"))));
  const usedObligations = new Set(obligationPaymentReads.flatMap(snapshot => snapshot.docs.map(doc => doc.get("obligationId"))));
  for (const entry of entries) if (usedObligations.has(obligationId(entry))) ordered.add(entry.preview.id);
  if (ordered.has(target.id)) throw invalid();
  const future = (await Promise.all(openFuture.filter(entry => !ordered.has(entry.ref.id)).map(async entry => {
    const obligation = await readForecastObligation(transaction, workspaceId, entry);
    return obligation && { ...entry, obligation: obligation.ref, preview: { ...entry.preview, obligationStamp: obligation.stamp } };
  }))).filter(entry => entry !== null);
  if (new Set(future.map(entry => entry.preview.competence)).size !== future.length) throw invalid();
  const preview: PepperAmountReview = {
    billedCents: candidate.amountCents, dueDate: candidate.dueDate,
    forecastDescription: String(current.expense.description ?? rule.description).trim().slice(0, 180) || rule.description,
    fixedLabel: current.fixed.accountPlanName || "Componente fixo",
    variableLabel: current.variable.accountPlanName || "Componente variável",
    ...(rule.amountReview.documentComponents ? {
      additional: rule.amountReview.documentComponents.additional.map(({ label, cents }) => ({ label, cents })),
    } : {}),
    current: { ...current.preview, obligationStamp: currentObligation.stamp }, future: future.map(entry => entry.preview),
  };
  return { preview, future };
}

export function samePepperAmountPreview(expected: PepperAmountReview, current: PepperAmountReview) {
  const parts = ({ id, stamp, obligationStamp }: ForecastPreview) => [id, stamp, obligationStamp].join(":");
  return expected.billedCents === current.billedCents && expected.dueDate === current.dueDate
    && parts(expected.current) === parts(current.current)
    && expected.future.length === current.future.length
    && expected.future.every((entry, index) => parts(entry) === parts(current.future[index]!));
}

export function validPepperAmountAnswer(preview: PepperAmountReview, answer: PepperAmountAnswer, rule: PepperRule) {
  if (!rule.amountReview) return false;
  const components = rule.amountReview.documentComponents;
  const additionalCents = components?.additional.reduce((sum, item) => sum + item.cents, 0) ?? 0;
  if (components && (answer.documentComponentsConfirmed !== true
    || answer.fixedCents !== preview.documentBreakdown?.lines[0]?.cents
    || answer.variableCents !== preview.documentBreakdown?.lines[1]?.cents)) return false;
  if (rule.inboxApproval && !components && (answer.fixedCents !== preview.printedAmounts?.fixedCents
    || answer.variableCents !== preview.printedAmounts?.variableCents)) return false;
  if (answer.fixedCents + answer.variableCents + additionalCents !== preview.billedCents
    || rule.customerAccount === null && answer.identityEvidence !== rule.amountReview.identityAnchor?.kind
    || Math.abs(answer.fixedCents - preview.current.fixedCents) > rule.amountReview.maxDifferenceCents
    || Math.abs(answer.variableCents - preview.current.variableCents) > rule.amountReview.maxDifferenceCents) return false;
  if (!answer.futureFrom) return true;
  if (rule.inboxApproval) return false;
  const future = preview.future.filter(entry => entry.competence >= answer.futureFrom!);
  return Boolean(answer.futureEvidence) && answer.fixedCents !== preview.current.fixedCents && future[0]?.competence === answer.futureFrom
    && future.every(entry => entry.fixedCents === preview.current.fixedCents
      && answer.fixedCents + entry.variableCents <= rule.maxAmountCents);
}

export function itemizedPepperFixedAmountMatches(text: string, label: string, cents: number) {
  const prefix = `${pepperEvidenceText(label)} `;
  const lines = text.split(/\r?\n/).filter(line => `${pepperEvidenceText(line)} `.startsWith(prefix));
  if (lines.length !== 1) return false;
  const value = /^(.*?)\s+(?:R\$\s*)?(\d+(?:\.\d{3})*,\d{2})\s*$/i.exec(lines[0]!.trim());
  const exactLabel = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/\s*:\s*$/, "").trim().replace(/\s+/g, " ");
  return Boolean(value && exactLabel(value[1]!) === exactLabel(label)
    && Number(value[2]!.replace(/[.,]/g, "")) === cents);
}

export function applyPepperFutureAmounts(transaction: FirebaseFirestore.Transaction,
  forecasts: Awaited<ReturnType<typeof readPepperAmountForecasts>>, answer: PepperAmountAnswer, reviewId: string) {
  if (!answer.futureFrom) return;
  const now = Timestamp.now();
  for (const entry of forecasts.future.filter(row => row.preview.competence >= answer.futureFrom!)) {
    const totalCents = answer.fixedCents + entry.preview.variableCents;
    const total = totalCents / 100;
    const installments = entry.expense.installments as Record<string, unknown>[];
    transaction.update(entry.ref, {
      totalValue: total, installments: [{ ...installments[0], value: total }],
      accountAllocations: [{ ...entry.fixed, amount: answer.fixedCents / 100 }, entry.variable],
      updatedAt: now, updatedBy: PEPPER_ACTOR.uid,
      provisionAmountAdjustment: { reviewId, reviewVersion: answer.version, previousAmountCents: entry.cents,
        newAmountCents: totalCents, previousFixedCents: entry.preview.fixedCents, newFixedCents: answer.fixedCents, at: now },
    });
    if (entry.obligation) transaction.update(entry.obligation, {
      summary: calculateFinancialObligationSummary({ forecastAmountCents: totalCents }), updatedAt: now,
    });
  }
}

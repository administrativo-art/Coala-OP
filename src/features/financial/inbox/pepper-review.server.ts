import "server-only";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { canAccessUnit, resolveUnitAccess } from "@/lib/unit-access";
import { AppError } from "@/lib/observability/app-error";
import { canExecutePepperRule, pepperAmountDocument, pepperAmountIdentityMatches, pepperCase, pepperRuleFingerprint, pepperRulesSchema, type PepperCase, type PepperRule } from "./pepper-policy";
import type { PepperMobileAnswer, PepperReviewAnswer } from "./pepper-review-contract";
import { itemizedPepperFixedAmountMatches, readPepperAmountForecasts, samePepperAmountPreview,
  validPepperAmountAnswer, type PepperAmountReview } from "./pepper-amount-review.server";
import { financialDateKey } from "../lib/financial-dates";
import { readMobileBoletoDocument } from "../payment-requests/mobile-boleto.server";
import { extractDeterministicFinancialDocumentText } from "./document-text";
import { classifyFinancialEmail, normalizePaymentBarcode } from "./parser";
import { extractFinancialDocument } from "./document-extraction.server";
import type { FinancialInboxDocumentHints, FinancialInboxMessage } from "./types";
import { hasPepperDocumentFpp, hasPepperDocumentSection, PEPPER_DOCUMENT_MODEL, pepperDocumentComponents, pepperDocumentHashesMatch, samePepperDocumentBreakdown } from "./pepper-document-components";

const reviewCollection = (workspaceId: string) =>
  financialDbAdmin.collection("financialInboxSettings").doc(workspaceId).collection("pepperReviews");
const fail = (code: string, kind: "AUTHORIZATION" | "NOT_FOUND" | "CONFLICT", safeMessage: string) =>
  new AppError({ code, kind, safeMessage });

export function canRespondPepper(actor: Pick<ServerUserContext, "isDefaultAdmin" | "permissions">) {
  if (actor.isDefaultAdmin) return true;
  const financial = actor.permissions.financial;
  return actor.permissions.app?.pepperReviews?.respond === true
    && financial?.view === true && financial.inbox?.view === true
    && financial.inbox.link === true && financial.expenses?.view === true && financial.expenses.create === true
    && financial.expenses.edit === true && financial.paymentRequests?.view === true && financial.paymentRequests.create === true;
}

type StoredReview = {
  workspaceId: string;
  unitId: string;
  ruleId: string;
  ruleFingerprint: string;
  messageUpdatedAt: string;
  version: number;
  status: "open" | "answered" | "prepared";
  description: string;
  competence: string;
  pendingField: "allocation" | "amount";
  centers: { id: string; name: string }[];
  answer?: PepperReviewAnswer["apportionments"] | null;
  amount?: PepperAmountReview;
  documentSha256?: string;
  expectedIdentityKind?: "unit_on_document" | "contract_on_document" | "payer_on_document";
  expectedIdentityText?: string;
  amountAnswer?: Extract<PepperMobileAnswer, { fixedCents: number }>;
};
type Review = StoredReview & { id: string };

function reviewValue(doc: FirebaseFirestore.DocumentSnapshot): Review | null {
  return doc.exists ? { ...doc.data() as StoredReview, id: doc.id } : null;
}

export async function findPepperReview(workspaceId: string, id: string) {
  return reviewValue(await reviewCollection(workspaceId).doc(id).get());
}

export async function readPepperAmountDocument(actor: ServerUserContext, id: string, version: number) {
  const ref = reviewCollection(actor.workspace_id).doc(id);
  const [stored, source, settings] = await financialDbAdmin.getAll(ref,
    financialDbAdmin.collection("financialInboxMessages").doc(id), ref.parent.parent!);
  const review = reviewValue(stored);
  const rules = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []);
  const rule = rules.find(item => pepperRuleFingerprint(item) === review?.ruleFingerprint);
  if (!review?.amount || review.pendingField !== "amount" || review.status !== "open" || review.version !== version
    || review.workspaceId !== actor.workspace_id || source.get("workspaceId") !== actor.workspace_id
    || source.get("unitId") && source.get("unitId") !== review.unitId
    || review.messageUpdatedAt !== source.get("updatedAt") || source.get("paymentRequestId")
    || !rule || !canExecutePepperRule(settings.get("pepperExecutionEnabled") === true, rule, id)
    || !canRespondPepper(actor) || actor.viewAs
    || !canAccessUnit(actor.userDoc, review.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) return null;
  const expense = await financialDbAdmin.collection("expenses").doc(review.amount.current.id).get();
  if (expense.get("workspaceId") !== actor.workspace_id || expense.get("unitId") !== review.unitId
    || expense.get("status") !== "provisioned" || !expense.updateTime
    || `${expense.updateTime.seconds}.${expense.updateTime.nanoseconds}` !== review.amount.current.stamp) return null;
  const file = pepperAmountDocument({ ...source.data(), id } as FinancialInboxMessage);
  return file?.sha256 === review.documentSha256 && file ? verifiedReviewPdf(file) : null;
}

async function verifiedReviewPdf(file: { storagePath: string; sha256: string }) {
  const contents = await readMobileBoletoDocument(file).catch(() => null);
  return contents && contents.length <= 10 * 1024 * 1024 && contents.subarray(0, 5).toString("ascii") === "%PDF-" ? contents : null;
}

type ArchivedDocument = NonNullable<ReturnType<typeof pepperAmountDocument>>;

async function readPepperCompositionArchive(message: FinancialInboxMessage, document: ArchivedDocument,
  rule: PepperRule, total: number) {
  if (document.equivalents.length > 3) return null;
  const sources = [document, ...document.equivalents];
  const digits = (value: string | null | undefined) => value?.replace(/\D/g, "") ?? "";
  const identity = message.classification.billingIdentity;
  const expected = normalizePaymentBarcode(message.classification.barcode ?? "");
  const results = await Promise.all(sources.map(async file => {
    const pdf = await verifiedReviewPdf(file);
    if (!pdf) return null;
    const input = { buffer: pdf, contentType: "application/pdf", filename: "boleto.pdf" };
    const extracted = await extractDeterministicFinancialDocumentText(input).catch(() => null);
    if (!extracted?.complete) return null;
    const ocr = extracted.text ? null : await extractFinancialDocument({
      ...input, subject: "", senderDomain: null, allowAi: true, model: PEPPER_DOCUMENT_MODEL,
    });
    if (ocr && ocr.status !== "ocr_extracted") return null;
    const text = ocr?.text ?? extracted.text;
    const hints: FinancialInboxDocumentHints | null | undefined = ocr?.hints;
    const { classification } = classifyFinancialEmail({ subject: "", documentText: text });
    const barcode = normalizePaymentBarcode(hints?.barcode ?? classification.barcode ?? "");
    if (!expected || barcode !== expected || (hints?.dueDate ?? classification.dueDate) !== message.classification.dueDate
      || (hints?.amountCents ?? classification.amountCents) !== total
      || digits(hints?.supplierTaxId ?? classification.billingIdentity?.supplierTaxId) !== digits(identity?.supplierTaxId)
      || digits(hints?.customerAccount ?? classification.billingIdentity?.customerAccount) !== digits(identity?.customerAccount)
      || !pepperAmountIdentityMatches(text, rule) || !hasPepperDocumentSection(text)) return null;
    return { text, sha256: file.sha256 };
  }));
  return results.every(result => result !== null) ? results : null;
}

export async function verifyPepperDocumentComposition(message: FinancialInboxMessage, document: ArchivedDocument,
  rule: PepperRule, total: number) {
  const components = rule.amountReview?.documentComponents;
  if (!components) return null;
  const canonical = pepperDocumentComponents(document.text, total, components);
  if (!canonical) return null;
  const verified = await readPepperCompositionArchive(message, document, rule, total);
  const matches = verified?.every(file => {
    const current = pepperDocumentComponents(file.text, total, components);
    return current?.length === canonical.length && current.every((line, index) => line.cents === canonical[index]?.cents);
  });
  return matches ? verified!.map(file => file.sha256) : null;
}

export async function verifyPepperLegacyComposition(message: FinancialInboxMessage, document: ArchivedDocument,
  rule: PepperRule, total: number, labels: Pick<PepperAmountReview, "fixedLabel" | "variableLabel">) {
  const verified = await readPepperCompositionArchive(message, document, rule, total);
  if (!verified?.length) return null;
  const twoRubrics = { fixedAliases: [labels.fixedLabel], variableAliases: [labels.variableLabel], additional: [] };
  const evidence = verified.map(file => hasPepperDocumentFpp(file.text) ? null : pepperDocumentComponents(file.text, total, twoRubrics));
  const [primary] = evidence;
  return primary && evidence.every(lines => lines?.every((line, index) => line.cents === primary[index]?.cents))
    ? { documentShas: verified.map(file => file.sha256), fixedCents: primary[0]!.cents, variableCents: primary[1]!.cents }
    : null;
}

export async function verifiedAmountDocument(message: FinancialInboxMessage, checkBytes: boolean) {
  const file = pepperAmountDocument(message);
  if (!file) return null;
  if (!checkBytes && !file.needsTextVerification) return file;
  const pdf = await verifiedReviewPdf(file);
  if (!pdf) return null;
  if (!file.needsTextVerification) return file;
  const extracted = await extractDeterministicFinancialDocumentText({ buffer: pdf, contentType: "application/pdf", filename: "boleto.pdf" })
    .catch(() => null);
  if (!extracted?.text) return null;
  const { classification: parsed } = classifyFinancialEmail({ subject: "", documentText: extracted.text });
  const expected = message.classification;
  if (parsed.barcode !== expected.barcode || parsed.dueDate !== expected.dueDate || parsed.amountCents !== expected.amountCents
    || !parsed.billingIdentity?.supplierTaxId || parsed.billingIdentity.supplierTaxId !== expected.billingIdentity?.supplierTaxId
    || (parsed.billingIdentity.customerAccount ?? null) !== (expected.billingIdentity?.customerAccount ?? null)) return null;
  return { ...file, text: extracted.text };
}

export async function openPepperAllocationReview(message: FinancialInboxMessage, candidate: PepperCase) {
  const rule = candidate.rule;
  const allowedCenters = rule?.allocationReviewCenterIds;
  if (!allowedCenters || !rule || candidate.action !== "create_expense") return null;
  const fingerprint = pepperRuleFingerprint(rule);
  const ref = reviewCollection(message.workspaceId).doc(message.id);
  return financialDbAdmin.runTransaction(async transaction => {
    const centerRefs = allowedCenters.map(id => financialDbAdmin.collection("resultCenters").doc(id));
    const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(message.id);
    const [current, source, settings, ...centers] = await transaction.getAll(
      ref, messageRef, ref.parent.parent!, ...centerRefs,
    );
    const review = reviewValue(current);
    const activeRules = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []);
    const storedWorkspace = settings.get("workspaceId");
    if (settings.get("pepperExecutionEnabled") !== true || !activeRules.some(item => pepperRuleFingerprint(item) === fingerprint) || !source.exists || source.get("workspaceId") !== message.workspaceId
      || (storedWorkspace && storedWorkspace !== message.workspaceId)
      || source.get("updatedAt") !== message.updatedAt || source.get("paymentRequestId")) return null;
    if (centers.some(center => !center.exists || center.get("active") === false || center.get("status") === "inactive"
      || (center.get("workspaceId") ?? message.workspaceId) !== message.workspaceId || !String(center.get("name") ?? "").trim())) {
      throw fail("PEPPER_REVIEW_CENTER_CHANGED", "CONFLICT", "Um centro de resultado da regra mudou.");
    }
    if (review?.messageUpdatedAt === message.updatedAt && review.ruleFingerprint === fingerprint) return review;
    const next: StoredReview = {
      workspaceId: message.workspaceId, unitId: rule.unitId, ruleId: rule.id, ruleFingerprint: fingerprint,
      messageUpdatedAt: message.updatedAt, status: "open",
      pendingField: "allocation", description: rule.description, competence: candidate.competence,
      version: (review?.version ?? 0) + 1, answer: null,
      centers: centers.map(center => ({ id: center.id, name: String(center.get("name")) })),
    };
    if (!storedWorkspace) transaction.set(ref.parent.parent!, { workspaceId: message.workspaceId }, { merge: true });
    transaction.set(ref, next);
    return { ...next, id: message.id };
  });
}

export function writePepperAmountReview(transaction: FirebaseFirestore.Transaction,
  current: FirebaseFirestore.DocumentSnapshot, message: FinancialInboxMessage, candidate: PepperCase,
  documentSha256: string, preview: PepperAmountReview) {
  const rule = candidate.rule!;
  const approval = rule.amountReview!;
  const fingerprint = pepperRuleFingerprint(rule);
  const review = reviewValue(current);
  if (review?.pendingField === "amount" && review.messageUpdatedAt === message.updatedAt
    && review.ruleFingerprint === fingerprint && review.documentSha256 === documentSha256
    && review.amount && samePepperAmountPreview(review.amount, preview)
    && JSON.stringify(review.amount.documentBreakdown) === JSON.stringify(preview.documentBreakdown)
    && JSON.stringify(review.amount.printedAmounts) === JSON.stringify(preview.printedAmounts)) return review;
  const next: StoredReview = {
    workspaceId: message.workspaceId, unitId: rule.unitId, ruleId: rule.id, ruleFingerprint: fingerprint,
    messageUpdatedAt: message.updatedAt, status: "open", pendingField: "amount", description: preview.forecastDescription,
    competence: candidate.competence, version: (review?.version ?? 0) + 1, centers: [], amount: preview, documentSha256,
    ...(rule.customerAccount === null && approval.identityAnchor ? {
      expectedIdentityKind: approval.identityAnchor.kind, expectedIdentityText: approval.identityAnchor.text,
    } : {}),
  };
  transaction.set(current.ref, next);
  return { ...next, id: message.id };
}

export async function openPepperAmountReview(message: FinancialInboxMessage, candidate: PepperCase, today: string) {
  const rule = candidate.rule;
  const approval = rule?.amountReview;
  if (!rule || !approval || candidate.action !== "reconcile_forecast" || !message.classification.supplierName) return null;
  const document = await verifiedAmountDocument(message, false);
  if (!document || !pepperAmountIdentityMatches(document.text, rule)) return null;
  if (rule.inboxApproval && !approval.documentComponents && hasPepperDocumentFpp(document.text, document.equivalents.map(file => file.text))) return null;
  const ref = reviewCollection(message.workspaceId).doc(message.id);
  const fingerprint = pepperRuleFingerprint(rule);
  return financialDbAdmin.runTransaction(async transaction => {
    const [current, source, settings] = await transaction.getAll(ref,
      financialDbAdmin.collection("financialInboxMessages").doc(message.id), ref.parent.parent!);
    const rules = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []);
    const latest = source.exists ? pepperCase({ ...source.data(), id: source.id } as FinancialInboxMessage, today, rules) : null;
    if (!canExecutePepperRule(settings.get("pepperExecutionEnabled") === true, rule, message.id) || source.get("workspaceId") !== message.workspaceId
      || settings.get("workspaceId") && settings.get("workspaceId") !== message.workspaceId
      || source.get("updatedAt") !== message.updatedAt || !latest?.rule || latest.targetId !== candidate.targetId
      || latest.provisionedAmountCents !== candidate.provisionedAmountCents
      || pepperRuleFingerprint(latest.rule) !== fingerprint) return null;
    const { preview } = await readPepperAmountForecasts(transaction, message.workspaceId, latest, rule,
      message.classification.supplierName!, today);
    const previous = reviewValue(current);
    if (approval.documentComponents) {
      const review = previous;
      const analysis = review?.ruleFingerprint === fingerprint && review.documentSha256 === document.sha256
        ? review.amount?.documentBreakdown : undefined;
      if (!analysis?.historicalComparison?.length || !pepperDocumentHashesMatch(document, analysis.documentShas)
        || !samePepperDocumentBreakdown(document.text, latest.amountCents,
        approval.documentComponents, analysis, document.equivalents.map(file => file.text))) return null;
      preview.documentBreakdown = analysis;
    } else if (rule.inboxApproval) {
      if (previous?.ruleFingerprint !== fingerprint || !pepperDocumentHashesMatch(document, previous.amount?.printedAmounts?.documentShas)) return null;
      preview.printedAmounts = previous.amount?.printedAmounts;
    }
    return writePepperAmountReview(transaction, current, message, latest, document.sha256, preview);
  });
}

export async function listPepperReviews(actor: ServerUserContext, supportsAmount = false, supportsDocumentComponents = false) {
  const { allUnits, unitIds } = resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin });
  const collection = reviewCollection(actor.workspace_id);
  const settings = await collection.parent!.get();
  const globalEnabled = settings.get("pepperExecutionEnabled") === true;
  const rules = new Map(pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? [])
    .filter(rule => globalEnabled || rule.inboxApproval)
    .map(rule => [pepperRuleFingerprint(rule), rule]));
  if (!rules.size) return [];
  const individual = [...rules.values()].flatMap(rule => {
    const id = rule.inboxApproval?.messageId;
    return supportsAmount && id && canExecutePepperRule(false, rule, id)
      && (allUnits || unitIds.includes(rule.unitId)) ? [collection.doc(id)] : [];
  });
  const open = collection.where("status", "==", "open");
  const byStatus = supportsAmount ? open : open.where("pendingField", "==", "allocation");
  const queries = allUnits ? [byStatus.limit(50)] : Array.from({ length: Math.ceil(unitIds.length / 10) }, (_, index) =>
    byStatus.where("unitId", "in", unitIds.slice(index * 10, index * 10 + 10)).limit(20));
  const [specific, snapshots] = await Promise.all([
    individual.length ? financialDbAdmin.getAll(...individual) : [],
    globalEnabled ? Promise.all(queries.slice(0, 5).map(query => query.get())) : [],
  ]);
  const general = snapshots.flatMap(snapshot => snapshot.docs.filter(doc => !specific.some(item => item.id === doc.id)));
  const scoped = [...specific, ...general].flatMap(doc => {
    const review = reviewValue(doc);
    const rule = rules.get(review?.ruleFingerprint ?? "");
    if (!review || review.status !== "open" || review.workspaceId !== actor.workspace_id || !rule || !canExecutePepperRule(globalEnabled, rule, doc.id)
      || review.pendingField === "amount" && (!supportsAmount || !review.amount)
      || rule.amountReview?.documentComponents && (!supportsDocumentComponents || !review.amount?.documentBreakdown)
      || rule.inboxApproval && !rule.amountReview?.documentComponents && !review.amount?.printedAmounts
      || !canAccessUnit(actor.userDoc, review.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) return [];
    return [review];
  });
  const messages = await Promise.all(Array.from({ length: Math.ceil(scoped.length / 50) }, (_, index) =>
    financialDbAdmin.getAll(...scoped.slice(index * 50, index * 50 + 50).map(review =>
      financialDbAdmin.collection("financialInboxMessages").doc(review.id)),
    { fieldMask: ["workspaceId", "unitId", "updatedAt", "paymentRequestId"] })));
  const active = new Map(messages.flat().map(message => [message.id, message]));
  return scoped.flatMap(review => {
    const message = active.get(review.id);
    if (!message || message.get("workspaceId") !== actor.workspace_id || message.get("updatedAt") !== review.messageUpdatedAt
      || message.get("paymentRequestId") || message.get("unitId") && message.get("unitId") !== review.unitId) return [];
    const { id, version, description, pendingField, competence, centers } = review;
    const amount = review.amount;
    const registered = rules.get(review.ruleFingerprint)?.amountReview?.fixedChangeEvidence;
    const printed = amount?.documentBreakdown ? {
      fixedCents: amount.documentBreakdown.lines[0]!.cents, variableCents: amount.documentBreakdown.lines[1]!.cents,
    } : amount?.printedAmounts;
    const publicComponents = ({ competence, fixedCents, variableCents }: PepperAmountReview["current"]) =>
      ({ competence, fixedCents, variableCents });
    return [{ id, version, description, pendingField, competence, centers, ...(amount && pendingField === "amount" ? {
      amount: { billedCents: amount.billedCents, dueDate: amount.dueDate, fixedLabel: amount.fixedLabel,
        variableLabel: amount.variableLabel, current: publicComponents({
          ...amount.current,
          fixedCents: amount.current.fixedCents + (amount.additional ?? []).reduce((sum, item) => sum + item.cents, 0),
        }), future: amount.future.map(publicComponents),
        ...(supportsDocumentComponents && printed ? {
          documentComponents: [
            { label: amount.fixedLabel, cents: printed.fixedCents },
            { label: amount.variableLabel, cents: printed.variableCents },
            ...(amount.additional ?? []),
          ],
        } : {}),
        documentAvailable: Boolean(review.documentSha256), expectedIdentityKind: review.expectedIdentityKind ?? null,
        expectedIdentityText: review.expectedIdentityText ?? null,
        registeredAdjustment: registered ? { reference: registered.reference, competence: registered.competence, fixedCents: registered.fixedCents } : null },
    } : {}) }];
  }).slice(0, 50);
}

export async function answerPepperReview(actor: ServerUserContext, id: string, answer: PepperMobileAnswer) {
  if (actor.viewAs || !canRespondPepper(actor)) throw fail("PEPPER_REVIEW_FORBIDDEN", "AUTHORIZATION", "Sem acesso às pendências da Caixa.");
  const ref = reviewCollection(actor.workspace_id).doc(id);
  await financialDbAdmin.runTransaction(async transaction => {
    const [snapshot, source, settings] = await transaction.getAll(ref,
      financialDbAdmin.collection("financialInboxMessages").doc(id), ref.parent.parent!);
    const review = reviewValue(snapshot);
    if (!review || review.workspaceId !== actor.workspace_id
      || !canAccessUnit(actor.userDoc, review.unitId, { isDefaultAdmin: actor.isDefaultAdmin })
      || source.get("workspaceId") !== actor.workspace_id) {
      throw fail("PEPPER_REVIEW_NOT_FOUND", "NOT_FOUND", "Pendência indisponível.");
    }
    const rules = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []);
    const activeRule = rules.find(rule => rule.id === review.ruleId && rule.unitId === review.unitId);
    if (review.status !== "open" || !activeRule || !canExecutePepperRule(settings.get("pepperExecutionEnabled") === true, activeRule, id)
      || review.ruleFingerprint !== pepperRuleFingerprint(activeRule)
      || review.version !== answer.version || review.messageUpdatedAt !== source.get("updatedAt")
      || source.get("paymentRequestId")) {
      throw fail("PEPPER_REVIEW_STALE", "CONFLICT", "A pendência mudou. Atualize antes de responder.");
    }
    const at = new Date().toISOString();
    let evidence;
    if (review.pendingField === "amount" && "fixedCents" in answer && review.amount) {
      const today = financialDateKey(new Date());
      const message = { ...source.data(), id } as FinancialInboxMessage;
      const candidate = today && pepperCase(message, today, rules);
      if (!today || !candidate || !candidate.rule || candidate.action !== "reconcile_forecast" || !message.classification.supplierName
        || pepperRuleFingerprint(candidate.rule) !== review.ruleFingerprint
        || !validPepperAmountAnswer(review.amount, answer, activeRule)) {
        throw fail("PEPPER_REVIEW_AMOUNT_INVALID", "CONFLICT", "Confira a composição, o valor do boleto e a vigência do ajuste.");
      }
      const current = await readPepperAmountForecasts(transaction, actor.workspace_id, candidate, activeRule,
        message.classification.supplierName, today).catch(() => null);
      if (!current || !samePepperAmountPreview(review.amount, current.preview)) {
        throw fail("PEPPER_REVIEW_STALE", "CONFLICT", "As provisões mudaram. Aguarde a pendência atualizada para responder.");
      }
      const document = await verifiedAmountDocument(message, true);
      if (!document || !review.documentSha256 || document.sha256 !== review.documentSha256
        || !pepperAmountIdentityMatches(document.text, activeRule)) {
        throw fail("PEPPER_REVIEW_DOCUMENT_UNAVAILABLE", "CONFLICT", "O boleto arquivado está indisponível para confirmar a revisão.");
      }
      const components = activeRule.amountReview?.documentComponents;
      if (components ? !review.amount.documentBreakdown?.historicalComparison?.length
        || !pepperDocumentHashesMatch(document, review.amount.documentBreakdown.documentShas)
        || !samePepperDocumentBreakdown(document.text, candidate.amountCents, components,
          review.amount.documentBreakdown, document.equivalents.map(file => file.text))
        || !(await Promise.all(document.equivalents.map(async file => Boolean(await verifiedReviewPdf(file))))).every(Boolean)
        : activeRule.inboxApproval && (!pepperDocumentHashesMatch(document, review.amount.printedAmounts?.documentShas)
          || hasPepperDocumentFpp(document.text, document.equivalents.map(file => file.text)))) {
        throw fail("PEPPER_REVIEW_DOCUMENT_COMPONENTS_REQUIRED", "CONFLICT", "A cobrança precisa de uma revisão com as rubricas do demonstrativo.");
      }
      let futureProofSha256: string | null = null;
      if (answer.futureEvidence === "itemized_bill") {
        if (!itemizedPepperFixedAmountMatches(document.text, current.preview.fixedLabel, answer.fixedCents)) {
          throw fail("PEPPER_REVIEW_FIXED_ITEM_NOT_FOUND", "CONFLICT", "O boleto não comprova o valor do componente fixo informado.");
        }
        futureProofSha256 = document.sha256;
      } else if (answer.futureEvidence === "contract_or_notice") {
        const approved = activeRule.amountReview?.fixedChangeEvidence;
        if (!approved || approved.reference !== answer.futureEvidenceReference || approved.competence !== answer.futureFrom
          || approved.fixedCents !== answer.fixedCents) {
          throw fail("PEPPER_REVIEW_FUTURE_EVIDENCE_REQUIRED", "CONFLICT", "Use a vigência e o documento aprovados na regra desta série.");
        }
        const evidenceMessage = await transaction.get(financialDbAdmin.collection("financialInboxMessages").doc(approved.messageId));
        const evidenceUnit = evidenceMessage.get("unitId");
        const attachment = evidenceMessage.get("workspaceId") === actor.workspace_id && (!evidenceUnit || evidenceUnit === review.unitId)
          ? (evidenceMessage.get("attachments") as FinancialInboxMessage["attachments"] | undefined)?.find(file =>
            file.id === approved.fileId && file.sha256 === approved.sha256 && file.archiveStatus === "stored"
            && file.contentType === "application/pdf" && file.size > 0 && file.size <= 10 * 1024 * 1024
            && file.destination?.kind !== "non_asset_invoice") : undefined;
        if (!attachment?.storagePath?.startsWith(`financial-inbox/${actor.workspace_id}/${approved.messageId}/`)
          || attachment.storagePath.includes("..") || !await verifiedReviewPdf({ storagePath: attachment.storagePath, sha256: approved.sha256 })) {
          throw fail("PEPPER_REVIEW_FUTURE_EVIDENCE_REQUIRED", "CONFLICT", "O documento aprovado do reajuste está indisponível.");
        }
        futureProofSha256 = approved.sha256;
      }
      transaction.update(ref, { amountAnswer: answer, status: "answered", answeredAt: at });
      evidence = { targetExpenseId: current.preview.current.id, billedCents: current.preview.billedCents,
        previousFixedCents: current.preview.current.fixedCents, previousVariableCents: current.preview.current.variableCents,
        fixedCents: answer.fixedCents, variableCents: answer.variableCents, futureFrom: answer.futureFrom ?? null,
        ...(components ? { documentComponents: review.amount.documentBreakdown, additional: review.amount.additional ?? [] } : {}),
        futureEvidence: answer.futureEvidence ?? null, futureEvidenceReference: answer.futureEvidenceReference ?? null,
        identityEvidence: answer.identityEvidence ?? null, documentSha256: review.documentSha256, futureProofSha256 };
    } else if (review.pendingField === "allocation" && "apportionments" in answer) {
      const activeCenters = activeRule.allocationReviewCenterIds ?? [];
      const offered = new Set(review.centers.map(center => center.id));
      if (review.centers.length !== activeCenters.length || activeCenters.some(center => !offered.has(center))
        || answer.apportionments.some(row => !offered.has(row.resultCenterId))) {
        throw fail("PEPPER_REVIEW_CHOICE_INVALID", "CONFLICT", "Selecione apenas os centros oferecidos.");
      }
      transaction.update(ref, { answer: answer.apportionments, status: "answered", answeredAt: at });
    } else {
      throw fail("PEPPER_REVIEW_CHOICE_INVALID", "CONFLICT", "A resposta não corresponde ao tipo da pendência.");
    }
    transaction.create(ref.parent.parent!.collection("events").doc(`pepper-review_${id}_${answer.version}`), {
      type: evidence ? "PEPPER_AMOUNT_ANSWERED" : "PEPPER_ALLOCATION_ANSWERED", at, actorId: actor.decoded.uid, version: answer.version,
      ...(evidence ? { amountDecision: evidence } : {}),
      workspaceId: actor.workspace_id, reviewId: id, unitId: review.unitId,
    });
  });
}

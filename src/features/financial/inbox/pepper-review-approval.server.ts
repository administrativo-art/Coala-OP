import "server-only";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability";
import { WORKSPACE_ID } from "@/lib/workspace";
import { financialDateKey } from "../lib/financial-dates";
import { readPepperAmountForecasts, samePepperAmountPreview } from "./pepper-amount-review.server";
import { assertPepperEntities } from "./pepper-execution.server";
import { notifyPepperReview } from "./pepper-notification.server";
import { pepperAmountIdentityMatches, pepperCase, pepperRuleFingerprint, pepperRulesSchema } from "./pepper-policy";
import { verifiedAmountDocument, verifyPepperDocumentComposition, verifyPepperLegacyComposition, writePepperAmountReview } from "./pepper-review.server";
import type { FinancialInboxMessage } from "./types";
import { analyzePepperDocument, pepperHistoryStamp } from "./pepper-document-analysis.server";
import { hasPepperDocumentFpp, samePepperDocumentBreakdown } from "./pepper-document-components";
import { findPepperApprovalEvents, matchesPepperApproval, pepperApprovalEventRef, pepperRuleVersionRef } from "./pepper-recurring-evidence.server";

const conflict = (code: string, safeMessage: string) => new AppError({ code, kind: "CONFLICT", safeMessage });

export async function approvePepperAmountReview(workspaceId: string, actorId: string, messageId: string,
  expected: { provisionId: string; documentSha256: string; replaceOpenReviewVersion?: number }, input: Record<string, unknown>) {
  const today = financialDateKey(new Date());
  if (workspaceId !== WORKSPACE_ID || !today) throw conflict("PEPPER_APPROVAL_SCOPE_INVALID", "A cobrança está fora do escopo da rotina.");

  const parsed = pepperRulesSchema.safeParse([{
    ...input, id: `charge-${messageId}`, approvedBy: actorId,
    inboxApproval: { messageId, provisionId: expected.provisionId, documentSha256: expected.documentSha256 },
  }]);
  if (!parsed.success) throw conflict("PEPPER_APPROVAL_RULE_INVALID", "Confira a regra e os dados da cobrança.");
  const [rule] = parsed.data;
  const fingerprint = pepperRuleFingerprint(rule);
  const sourceRef = financialDbAdmin.collection("financialInboxMessages").doc(messageId);
  const settingsRef = financialDbAdmin.collection("financialInboxSettings").doc(workspaceId);
  const stored = await sourceRef.get();
  if (stored.get("workspaceId") !== workspaceId || stored.get("status") !== "suggestion_available") {
    throw conflict("PEPPER_APPROVAL_CASE_CHANGED", "A cobrança não tem mais uma provisão para revisar.");
  }
  const message = { ...stored.data(), id: messageId } as FinancialInboxMessage;
  const candidate = pepperCase(message, today, [rule]);
  const document = candidate?.rule && await verifiedAmountDocument(message, true);
  if (!candidate?.rule || candidate.provisionedAmountCents === undefined || candidate.dueDate < rule.validUntil
    || rule.maxAmountCents !== candidate.amountCents || !message.classification.supplierName
    || !document || document.sha256 !== expected.documentSha256 || !pepperAmountIdentityMatches(document.text, rule)) {
    throw conflict("PEPPER_APPROVAL_EVIDENCE_MISSING", "Confira o documento, a identidade da cobrança e a provisão prevista.");
  }
  await assertPepperEntities(rule).catch(() => {
    throw conflict("PEPPER_APPROVAL_ENTITIES_INVALID", "Confira o cadastro do favorecido e da entidade pagadora.");
  });
  const components = rule.amountReview?.documentComponents;
  if (!components && hasPepperDocumentFpp(document.text, document.equivalents.map(file => file.text))) {
    throw conflict("PEPPER_APPROVAL_COMPONENTS_REQUIRED", "Separe a taxa FPP como rubrica do demonstrativo antes de liberar a revisão.");
  }
  const forecastConflict = () => conflict("PEPPER_APPROVAL_FORECAST_CHANGED", "A provisão e suas parcelas contábeis precisam de conferência.");
  const preflight = await financialDbAdmin.runTransaction(
    transaction => readPepperAmountForecasts(transaction, workspaceId, candidate, rule, message.classification.supplierName!, today),
    { readOnly: true },
  ).catch(() => { throw forecastConflict(); });
  const documentShas = components
    ? await verifyPepperDocumentComposition(message, document, rule, candidate.amountCents)
    : null;
  const printedAmounts = components ? null
    : await verifyPepperLegacyComposition(message, document, rule, candidate.amountCents, preflight.preview);
  if (!documentShas && !printedAmounts) {
    throw conflict("PEPPER_APPROVAL_DOCUMENT_CONTENT", "A leitura das vias arquivadas não confirmou todas as rubricas e a identidade da cobrança.");
  }
  const analysis = documentShas
    ? await analyzePepperDocument({ workspaceId, text: document.text, competence: candidate.competence,
      total: candidate.amountCents, rule, documentShas }).catch(() => null)
    : null;
  if (components && (!analysis || !samePepperDocumentBreakdown(document.text, candidate.amountCents,
    components, analysis, document.equivalents.map(file => file.text)))) {
    throw conflict("PEPPER_APPROVAL_DOCUMENT_ANALYSIS", "O Astra não confirmou todas as rubricas do demonstrativo. Revise o PDF e a regra antes de continuar.");
  }
  const review = await financialDbAdmin.runTransaction(async transaction => {
    const proofRef = pepperApprovalEventRef(settingsRef, fingerprint);
    const [current, settings, review, existingProof] = await transaction.getAll(
      sourceRef, settingsRef, settingsRef.collection("pepperReviews").doc(messageId), proofRef,
    );
    const approvalDate = financialDateKey(new Date());
    if (!approvalDate || approvalDate < rule.validFrom || approvalDate > rule.validUntil
      || current.get("workspaceId") !== workspaceId || current.get("updatedAt") !== message.updatedAt
      || current.get("status") !== "suggestion_available" || current.get("paymentRequestId")
      || settings.get("workspaceId") && settings.get("workspaceId") !== workspaceId) {
      throw conflict("PEPPER_APPROVAL_CASE_CHANGED", "A cobrança mudou. Confira o estado atual antes de liberar a revisão.");
    }
    const rules = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []);
    const existing = rules.find(item => item.inboxApproval?.messageId === messageId);
    if (existing && existing.validUntil >= approvalDate && pepperRuleFingerprint(existing) !== fingerprint) {
      const previous = rule.amountReview && { ...rule, amountReview: { ...rule.amountReview, documentComponents: undefined } };
      if (!components || !previous || existing.amountReview?.documentComponents
        || pepperRuleFingerprint(existing) !== pepperRuleFingerprint(previous)
        || expected.replaceOpenReviewVersion === undefined || review.get("version") !== expected.replaceOpenReviewVersion
        || review.get("status") !== "open" || review.get("ruleFingerprint") !== pepperRuleFingerprint(existing)) {
        throw conflict("PEPPER_APPROVAL_ALREADY_EXISTS", "A cobrança já tem uma regra individual aprovada.");
      }
    }
    const { preview } = await readPepperAmountForecasts(transaction, workspaceId, candidate, rule, message.classification.supplierName!, approvalDate)
      .catch(() => { throw forecastConflict(); });
    if (!samePepperAmountPreview(preflight.preview, preview)) throw forecastConflict();
    if (analysis) {
      const historical = await transaction.getAll(...analysis.historyVersions.map(item => financialDbAdmin.collection("expenses").doc(item.id)));
      if (historical.some((item, index) => !item.updateTime || pepperHistoryStamp(item.updateTime) !== analysis.historyVersions[index]?.stamp)) {
        throw conflict("PEPPER_APPROVAL_HISTORY_CHANGED", "O histórico usado pela Pepper mudou. Atualize a análise antes de continuar.");
      }
    }
    if (components && existing && pepperRuleFingerprint(existing) === fingerprint
      && review.get("status") !== "open" && review.get("ruleFingerprint") === fingerprint) {
      throw conflict("PEPPER_APPROVAL_CASE_CHANGED", "A revisão já foi respondida. Consulte a cobrança antes de continuar.");
    }
    if (analysis) preview.documentBreakdown = analysis;
    else if (printedAmounts) preview.printedAmounts = printedAmounts;
    if (existing && pepperRuleFingerprint(existing) === fingerprint) {
      return writePepperAmountReview(transaction, review, message, candidate, document.sha256, preview);
    }
    const expired = rules.filter(item => item.inboxApproval && item.validUntil < approvalDate);
    const active = rules.filter(item => item.id !== existing?.id && !expired.includes(item));
    const next = pepperRulesSchema.safeParse([...active, rule]);
    if (!next.success) throw conflict("PEPPER_APPROVAL_RULE_CONFLICT", "A configuração não comporta outra regra individual.");
    const legacyProofs = existingProof.exists ? null : await findPepperApprovalEvents(transaction, settingsRef, fingerprint);
    const priorProof = existingProof.exists ? existingProof : legacyProofs?.docs[0];
    if ((legacyProofs && legacyProofs.size > 1) || (priorProof && !matchesPepperApproval(priorProof, rule, workspaceId, fingerprint))) {
      throw conflict("PEPPER_APPROVAL_EVIDENCE_CONFLICT", "A evidência registrada não corresponde a esta versão da regra.");
    }
    transaction.set(settingsRef, { workspaceId, pepperPreparationRules: next.data }, { merge: true });
    transaction.set(pepperRuleVersionRef(workspaceId, fingerprint), { workspaceId, rule });
    if (!priorProof) transaction.create(proofRef, {
      type: "PEPPER_INBOX_AMOUNT_RULE_APPROVED", actorId, workspaceId, messageId, at: new Date().toISOString(),
      provisionId: expected.provisionId, documentSha256: expected.documentSha256, ruleFingerprint: fingerprint,
      previousRuleFingerprint: existing ? pepperRuleFingerprint(existing) : null,
      expiredRuleFingerprints: expired.map(pepperRuleFingerprint),
      ...(analysis ? { documentaryModel: analysis.model } : {}),
    });
    return writePepperAmountReview(transaction, review, message, candidate, document.sha256, preview);
  });

  if (review.status === "open") await notifyPepperReview(workspaceId, review).catch(() => undefined);
  return { status: review.status, id: messageId, ...(analysis ? { documentaryModel: analysis.model } : {}) };
}

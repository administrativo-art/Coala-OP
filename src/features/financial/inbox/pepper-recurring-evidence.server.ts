import "server-only";
import type { ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { validPepperAmountAnswer } from "./pepper-amount-review.server";
import { pepperEvidenceText, pepperRuleFingerprint, pepperRulesSchema, type PepperRule } from "./pepper-policy";
import { pepperEvidencePairSchema, pepperEvidenceResponseSchema } from "./pepper-recurring-evidence-contract";
import type { findPepperReview } from "./pepper-review.server";

type Review = NonNullable<Awaited<ReturnType<typeof findPepperReview>>>;
type EvidenceActor = Pick<ServerUserContext, "workspace_id" | "isDefaultAdmin" | "viewAs">;

export function canReadPepperRecurringEvidence(actor: EvidenceActor) {
  return actor.workspace_id === WORKSPACE_ID && actor.isDefaultAdmin && !actor.viewAs;
}

export function pepperRuleVersionRef(workspaceId: string, fingerprint: string) {
  return financialDbAdmin.collection("integrationState").doc(`pepper-rule-versions_${workspaceId}`)
    .collection("versions").doc(fingerprint);
}

export function pepperApprovalEventRef(settingsRef: FirebaseFirestore.DocumentReference, fingerprint: string) {
  return settingsRef.collection("events").doc(`pepper-approval_${fingerprint}`);
}

export function findPepperApprovalEvents(transaction: FirebaseFirestore.Transaction,
  settingsRef: FirebaseFirestore.DocumentReference, fingerprint: string) {
  return transaction.get(settingsRef.collection("events").where("ruleFingerprint", "==", fingerprint).limit(2));
}

export function matchesPepperApproval(proof: FirebaseFirestore.DocumentSnapshot, rule: PepperRule,
  workspaceId: string, fingerprint: string) {
  return proof.get("type") === "PEPPER_INBOX_AMOUNT_RULE_APPROVED" && proof.get("workspaceId") === workspaceId
    && proof.get("actorId") === rule.approvedBy && proof.get("ruleFingerprint") === fingerprint
    && proof.get("messageId") === rule.inboxApproval?.messageId && proof.get("provisionId") === rule.inboxApproval?.provisionId
    && proof.get("documentSha256") === rule.inboxApproval?.documentSha256;
}

export async function readPepperApprovalVersion(transaction: FirebaseFirestore.Transaction,
  settingsRef: FirebaseFirestore.DocumentReference, review: Review, activeRules: unknown) {
  if (review.workspaceId !== settingsRef.id || !review.amount
    || !/^[a-f0-9]{64}$/.test(review.ruleFingerprint)) return null;
  const [version, canonical] = await transaction.getAll(
    pepperRuleVersionRef(review.workspaceId, review.ruleFingerprint), pepperApprovalEventRef(settingsRef, review.ruleFingerprint),
  );
  const legacy = canonical.exists ? null : await findPepperApprovalEvents(transaction, settingsRef, review.ruleFingerprint);
  const proof = canonical.exists ? canonical : legacy?.size === 1 ? legacy.docs[0] : null;
  if (!proof) return null;

  const archived = version.exists ? pepperRulesSchema.safeParse([version.get("rule")]) : null;
  if (version.exists && (version.get("workspaceId") !== review.workspaceId || !archived?.success)) return null;
  const rule = archived?.data?.[0] ?? pepperRulesSchema.safeParse(activeRules).data?.find(
    item => pepperRuleFingerprint(item) === review.ruleFingerprint,
  );
  if (!rule || pepperRuleFingerprint(rule) !== review.ruleFingerprint || rule.id !== review.ruleId
    || !matchesPepperApproval(proof, rule, review.workspaceId, review.ruleFingerprint) || rule.unitId !== review.unitId
    || rule.inboxApproval?.messageId !== review.id || rule.inboxApproval.provisionId !== review.amount.current.id
    || rule.inboxApproval.documentSha256 !== review.documentSha256) return null;
  return { rule, source: archived ? "approval_event" as const : "current_configuration" as const };
}

export async function readPepperConfirmedAmount(transaction: FirebaseFirestore.Transaction,
  settingsRef: FirebaseFirestore.DocumentReference, review: Review, rule: PepperRule) {
  const answer = review.amountAnswer;
  const amount = review.amount;
  if ((review.status !== "answered" && review.status !== "prepared") || !answer || !amount
    || review.version !== answer.version || !validPepperAmountAnswer(amount, answer, rule)) return null;
  const event = await transaction.get(settingsRef.collection("events").doc(`pepper-review_${review.id}_${answer.version}`));
  if (event.get("type") !== "PEPPER_AMOUNT_ANSWERED" || !event.get("actorId")
    || event.get("workspaceId") !== review.workspaceId || event.get("unitId") !== review.unitId
    || event.get("reviewId") !== review.id || event.get("version") !== answer.version
    || event.get("amountDecision.targetExpenseId") !== amount.current.id
    || event.get("amountDecision.documentSha256") !== review.documentSha256
    || event.get("amountDecision.billedCents") !== amount.billedCents
    || event.get("amountDecision.fixedCents") !== answer.fixedCents
    || event.get("amountDecision.variableCents") !== answer.variableCents) return null;
  return { fixedCents: answer.fixedCents, variableCents: answer.variableCents, billedCents: amount.billedCents };
}

function seriesIdentity(rule: PepperRule) {
  const series = rule.amountReview?.seriesKey;
  const anchor = rule.amountReview?.identityAnchor;
  const identity = rule.customerAccount ? ["account", rule.customerAccount]
    : anchor && pepperEvidenceText(anchor.text).length >= 8 ? [anchor.kind, pepperEvidenceText(anchor.text)] : null;
  return series && identity ? JSON.stringify([
    series, rule.unitId, rule.supplierEntityId, rule.supplierCnpj, rule.payer.entityId, rule.payer.cnpj, identity,
  ]) : null;
}

const unavailable = { status: "evidence_unavailable" } as const;

export async function readPepperRecurringEvidence(actor: EvidenceActor,
  input: { previousId: string; currentId: string }) {
  if (!canReadPepperRecurringEvidence(actor)) return null;
  const validation = pepperEvidencePairSchema.safeParse(input);
  if (!validation.success) return unavailable;
  const { previousId, currentId } = validation.data;
  const settingsRef = financialDbAdmin.collection("financialInboxSettings").doc(actor.workspace_id);
  const reviews = settingsRef.collection("pepperReviews");
  return financialDbAdmin.runTransaction(async transaction => {
    const [settings, previousDoc, currentDoc] = await transaction.getAll(settingsRef, reviews.doc(previousId), reviews.doc(currentId));
    if (settings.get("workspaceId") && settings.get("workspaceId") !== actor.workspace_id) return unavailable;
    if ([previousDoc, currentDoc].some(doc => doc.get("workspaceId") !== actor.workspace_id
      || doc.get("pendingField") !== "amount")) return unavailable;
    const previous = { ...previousDoc.data(), id: previousId } as Review;
    const current = { ...currentDoc.data(), id: currentId } as Review;
    const activeRules: unknown = settings.get("pepperPreparationRules") ?? [];
    if (!previous.amount || !current.amount
      || previous.competence !== previous.amount.current.competence || current.competence !== current.amount.current.competence
      || previous.competence >= current.competence) return unavailable;

    const [oldVersion, newVersion] = await Promise.all([
      readPepperApprovalVersion(transaction, settingsRef, previous, activeRules),
      readPepperApprovalVersion(transaction, settingsRef, current, activeRules),
    ]);
    if (!oldVersion || !newVersion) return unavailable;
    const oldSeries = seriesIdentity(oldVersion.rule);
    const newSeries = seriesIdentity(newVersion.rule);
    if (!oldSeries || !newSeries) return unavailable;
    if (oldSeries !== newSeries) return { status: "different_series" } as const;

    const [previousDecision, currentDecision] = await Promise.all([
      readPepperConfirmedAmount(transaction, settingsRef, previous, oldVersion.rule),
      readPepperConfirmedAmount(transaction, settingsRef, current, newVersion.rule),
    ]);
    if (!previousDecision || (current.status === "open"
      ? current.amountAnswer != null || currentDoc.get("answeredAt") != null
      : !currentDecision)) return unavailable;

    const result = pepperEvidenceResponseSchema.safeParse({
      status: "available",
      previous: { competence: previous.competence, reviewVersion: previous.version,
        ruleFingerprint: previous.ruleFingerprint, ruleSource: oldVersion.source, state: previous.status, decision: previousDecision },
      current: { competence: current.competence, reviewVersion: current.version,
        ruleFingerprint: current.ruleFingerprint, ruleSource: newVersion.source, state: current.status, decision: currentDecision },
    });
    return result.success ? result.data : unavailable;
  }, { readOnly: true });
}

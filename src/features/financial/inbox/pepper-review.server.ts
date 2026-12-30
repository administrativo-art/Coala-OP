import "server-only";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { canAccessUnit, resolveUnitAccess } from "@/lib/unit-access";
import { AppError } from "@/lib/observability/app-error";
import { pepperRuleFingerprint, pepperRulesSchema, type PepperCase } from "./pepper-policy";
import type { PepperReviewAnswer } from "./pepper-review-contract";
import type { FinancialInboxMessage } from "./types";

const reviewCollection = (workspaceId: string) =>
  financialDbAdmin.collection("financialInboxSettings").doc(workspaceId).collection("pepperReviews");
const fail = (code: string, kind: "AUTHORIZATION" | "NOT_FOUND" | "CONFLICT", safeMessage: string) =>
  new AppError({ code, kind, safeMessage });

export function canRespondPepper(actor: Pick<ServerUserContext, "isDefaultAdmin" | "permissions">) {
  const financial = actor.permissions.financial;
  return actor.isDefaultAdmin || (actor.permissions.app?.pepperReviews?.respond === true
    && financial?.view === true && financial.inbox?.view === true
    && financial.inbox.link === true && financial.expenses?.view === true && financial.expenses.create === true
    && financial.expenses.edit === true && financial.paymentRequests?.view === true && financial.paymentRequests.create === true);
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
  pendingField: "allocation";
  centers: { id: string; name: string }[];
  answer?: PepperReviewAnswer["apportionments"] | null;
};
type Review = StoredReview & { id: string };

function reviewValue(doc: FirebaseFirestore.DocumentSnapshot): Review | null {
  return doc.exists ? { ...doc.data() as StoredReview, id: doc.id } : null;
}

export async function findPepperReview(workspaceId: string, id: string) {
  return reviewValue(await reviewCollection(workspaceId).doc(id).get());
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

export async function listPepperReviews(actor: ServerUserContext) {
  const { allUnits, unitIds } = resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin });
  const collection = reviewCollection(actor.workspace_id);
  const settings = await collection.parent!.get();
  if (settings.get("pepperExecutionEnabled") !== true) return [];
  const fingerprints = new Set(pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []).map(pepperRuleFingerprint));
  const byStatus = collection.where("status", "==", "open");
  const queries = allUnits ? [byStatus.limit(50)] : Array.from({ length: Math.ceil(unitIds.length / 10) }, (_, index) =>
    byStatus.where("unitId", "in", unitIds.slice(index * 10, index * 10 + 10)).limit(20));
  const snapshots = await Promise.all(queries.slice(0, 5).map(query => query.get()));
  return snapshots.flatMap(snapshot => snapshot.docs.flatMap(doc => {
    const review = reviewValue(doc);
    if (!review || !fingerprints.has(review.ruleFingerprint)
      || !canAccessUnit(actor.userDoc, review.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) return [];
    const { id, version, description, pendingField, competence, centers } = review;
    return [{ id, version, description, pendingField, competence, centers }];
  })).slice(0, 50);
}

export async function answerPepperReview(actor: ServerUserContext, id: string, answer: PepperReviewAnswer) {
  const ref = reviewCollection(actor.workspace_id).doc(id);
  await financialDbAdmin.runTransaction(async transaction => {
    const [snapshot, source, settings] = await transaction.getAll(ref,
      financialDbAdmin.collection("financialInboxMessages").doc(id), ref.parent.parent!);
    const review = reviewValue(snapshot);
    if (!review || !canAccessUnit(actor.userDoc, review.unitId, { isDefaultAdmin: actor.isDefaultAdmin })
      || source.get("workspaceId") !== actor.workspace_id) {
      throw fail("PEPPER_REVIEW_NOT_FOUND", "NOT_FOUND", "Pendência indisponível.");
    }
    const activeRule = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? [])
      .find(rule => rule.id === review.ruleId && rule.unitId === review.unitId);
    const activeCenters = activeRule?.allocationReviewCenterIds ?? [];
    if (settings.get("pepperExecutionEnabled") !== true || review.status !== "open" || !activeRule
      || review.ruleFingerprint !== pepperRuleFingerprint(activeRule)
      || review.centers.length !== activeCenters.length || review.centers.some(center => !activeCenters.includes(center.id))
      || review.version !== answer.version || review.messageUpdatedAt !== source.get("updatedAt")
      || source.get("paymentRequestId")) {
      throw fail("PEPPER_REVIEW_STALE", "CONFLICT", "A pendência mudou. Atualize antes de responder.");
    }
    const allowed = new Set(review.centers.map(center => center.id));
    if (answer.apportionments.some(row => !allowed.has(row.resultCenterId))) {
      throw fail("PEPPER_REVIEW_CHOICE_INVALID", "CONFLICT", "Selecione apenas os centros oferecidos.");
    }
    const at = new Date().toISOString();
    transaction.update(ref, { answer: answer.apportionments, status: "answered", answeredAt: at });
    transaction.create(ref.parent.parent!.collection("events").doc(`pepper-review_${id}_${answer.version}`), {
      type: "PEPPER_ALLOCATION_ANSWERED", at, actorId: actor.decoded.uid, version: answer.version,
      workspaceId: actor.workspace_id, reviewId: id, unitId: review.unitId,
    });
  });
}

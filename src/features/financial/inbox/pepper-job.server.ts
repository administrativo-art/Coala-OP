import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { FieldPath } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { financialDateKey } from "../lib/financial-dates";
import { decideWithPepper } from "./pepper-agent.server";
import { executePepperInbox, retryPepperNotices } from "./pepper-execution.server";
import { findPepperReview, openPepperAllocationReview, openPepperAmountReview } from "./pepper-review.server";
import { notifyPepperReview } from "./pepper-notification.server";
import { canExecutePepperRule, PEPPER_ACTOR, PEPPER_EFFORT, PEPPER_MODEL, pepperAmountDocument, pepperAmountIdentityMatches, pepperCase, pepperRuleFingerprint, pepperRulesSchema } from "./pepper-policy";
import type { FinancialInboxMessage } from "./types";

const SCAN_LIMIT = 90;
const AGENT_LIMIT = 3;
const SCAN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
type ReviewResult = {
  inboxId: string;
  action: string;
  outcome: "would_execute" | "prepared" | "pending" | "model_error";
  ruleId: string | null;
  model: string | null;
  reason: "approved_rule" | "missing_rule" | "amount_rule_required" | "amount_document_required" | "amount_identity_required" | "agent_hold"
    | "model_unavailable" | "execution_needs_review" | "allocation_required" | "amount_confirmation_required";
};

export async function runPepperInbox(now = new Date()) {
  const today = financialDateKey(now);
  if (!today) throw new Error("PEPPER_INVALID_DATE");
  const config = await financialDbAdmin.collection("financialInboxSettings").doc(WORKSPACE_ID).get();
  const rules = pepperRulesSchema.parse(config.get("pepperPreparationRules") ?? []);
  const globalEnabled = config.get("pepperExecutionEnabled") === true;
  const executionConfigured = globalEnabled || rules.some(rule => rule.inboxApproval
    && today >= rule.validFrom && today <= rule.validUntil);
  await retryPepperNotices(!globalEnabled);
  const windowStart = new Date(now.getTime() - SCAN_WINDOW_MS).toISOString();
  const cursorRef = financialDbAdmin.collection("financialSystemState").doc(`pepper-scan_${WORKSPACE_ID}`);
  const position = (await cursorRef.get()).get("position");
  const hasPosition = typeof position?.receivedAt === "string" && position.receivedAt >= windowStart && typeof position.id === "string";
  const scan = financialDbAdmin.collection("financialInboxMessages")
    .where("workspaceId", "==", WORKSPACE_ID).where("status", "in", ["suggestion_available", "linked"])
    .where("receivedAt", ">=", windowStart).orderBy("receivedAt", "asc").orderBy(FieldPath.documentId(), "asc");
  const messages = await (hasPosition ? scan.startAfter(position.receivedAt, position.id) : scan).limit(SCAN_LIMIT).get();

  const candidates = messages.docs.flatMap(doc => {
    const message = { ...doc.data(), id: doc.id } as FinancialInboxMessage;
    const candidate = pepperCase(message, today, rules);
    if (!candidate) return [];
    const execute = candidate.rule !== null && canExecutePepperRule(globalEnabled, candidate.rule, message.id, today);
    const ref = financialDbAdmin.collection("financialSystemState").doc(`pepper-review-outcome_${doc.id}`);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([PEPPER_MODEL, PEPPER_EFFORT, execute, message.updatedAt, candidate])).digest("hex");
    return [{ id: doc.id, message, candidate, execute, ref, fingerprint }];
  });
  const previous = candidates.length ? await financialDbAdmin.getAll(...candidates.map(item => item.ref), {
    fieldMask: ["fingerprint"],
  }) : [];
  const fingerprints = new Map(previous.map(doc => [doc.id, doc.get("fingerprint")]));
  const actionable = candidates.filter(({ ref, fingerprint }) => fingerprints.get(ref.id) !== fingerprint);
  const results: ReviewResult[] = [];
  let agentCalls = 0;
  let agentLimitReached = false;
  let firstSkipped: string | undefined;
  for (const { id, message, candidate, execute, ref, fingerprint } of actionable) {
    if (!candidate.rule) {
      results.push({ inboxId: id, action: candidate.action, outcome: "pending", ruleId: null, model: null,
        reason: candidate.provisionedAmountCents === undefined ? "missing_rule" : "amount_rule_required" });
      continue;
    }
    const reviewKind = candidate.provisionedAmountCents !== undefined ? "amount"
      : candidate.rule.allocationReviewCenterIds ? "allocation" : null;
    const document = reviewKind === "amount" ? pepperAmountDocument(message) : null;
    if (reviewKind === "amount" && (!document || (!document.needsTextVerification && !pepperAmountIdentityMatches(document.text, candidate.rule)))) {
      results.push({ inboxId: id, action: candidate.action, outcome: "pending", ruleId: candidate.rule.id,
        model: null, reason: document ? "amount_identity_required" : "amount_document_required" });
      continue;
    }
    if (reviewKind && !await reviewReady(message, candidate, execute, today, reviewKind).catch(() => false)) {
      results.push({ inboxId: id, action: candidate.action, outcome: "pending", ruleId: candidate.rule.id,
        model: null, reason: reviewKind === "amount" ? "amount_confirmation_required" : "allocation_required" });
      continue;
    }
    if (agentCalls === AGENT_LIMIT) {
      agentLimitReached = true;
      firstSkipped = id;
      break;
    }
    agentCalls += 1;
    let answer: Awaited<ReturnType<typeof decideWithPepper>>;
    try {
      answer = await decideWithPepper(candidate);
    } catch {
      results.push({ inboxId: id, action: candidate.action, ruleId: candidate.rule.id, model: null,
        outcome: "model_error", reason: "model_unavailable" });
      continue;
    }
    const base = { inboxId: id, action: candidate.action, ruleId: candidate.rule.id, model: answer.model };
    if (answer.decision !== candidate.action) {
      results.push({ ...base, outcome: "pending", reason: "agent_hold" });
      await ref.set({ fingerprint, outcome: "agent_hold", evaluatedAt: now.toISOString() });
    } else if (!execute) {
      results.push({ ...base, outcome: "would_execute", reason: "approved_rule" });
      await ref.set({ fingerprint, outcome: "would_execute", evaluatedAt: now.toISOString() });
    } else {
      try {
        await executePepperInbox(message, candidate, today);
        results.push({ ...base, outcome: "prepared", reason: "approved_rule" });
      } catch {
        results.push({ ...base, outcome: "pending", reason: "execution_needs_review" });
      }
    }
  }
  const stop = firstSkipped ? messages.docs.findIndex(doc => doc.id === firstSkipped) : messages.docs.length;
  const lastVisited = messages.docs[stop - 1];
  if (lastVisited && (agentLimitReached || messages.size === SCAN_LIMIT)) {
    await cursorRef.set({ position: { id: lastVisited.id, receivedAt: lastVisited.get("receivedAt") } });
  } else if (position) {
    await cursorRef.set({ position: null });
  }
  const result = {
    runId: randomUUID(), mode: executionConfigured ? "execution" : "simulation", actorId: PEPPER_ACTOR.uid, effort: PEPPER_EFFORT, at: now.toISOString(),
    scanned: messages.size, eligible: candidates.length, agentCalls, prepared: results.filter(item => item.outcome === "prepared").length, results,
    scanLimitReached: messages.size === SCAN_LIMIT, agentLimitReached,
  } as const;
  return result;
}

async function reviewReady(message: FinancialInboxMessage, candidate: NonNullable<ReturnType<typeof pepperCase>>,
  execute: boolean, today: string, kind: "allocation" | "amount") {
  if (!candidate.rule) return false;
  const review = execute && !candidate.checkpoint
    ? kind === "amount" ? await openPepperAmountReview(message, candidate, today) : await openPepperAllocationReview(message, candidate)
    : await findPepperReview(message.workspaceId, message.id);
  if (execute && review?.status === "open") await notifyPepperReview(message.workspaceId, review).catch(() => undefined);
  return review?.status === "answered" && review.pendingField === kind
    && review.messageUpdatedAt === (candidate.checkpoint?.sourceUpdatedAt ?? message.updatedAt)
    && review.ruleFingerprint === pepperRuleFingerprint(candidate.rule);
}

export async function resumePepperReview(messageId: string) {
  const settings = await financialDbAdmin.collection("financialInboxSettings").doc(WORKSPACE_ID).get();
  const snapshot = await financialDbAdmin.collection("financialInboxMessages").doc(messageId).get();
  const today = financialDateKey(new Date());
  if (!snapshot.exists || snapshot.get("workspaceId") !== WORKSPACE_ID || !today) return { status: "pending" as const };
  const message = { ...snapshot.data(), id: snapshot.id } as FinancialInboxMessage;
  const rules = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []);
  const candidate = pepperCase(message, today, rules);
  if (!candidate?.rule || !canExecutePepperRule(settings.get("pepperExecutionEnabled") === true, candidate.rule, messageId, today)) {
    return { status: "pending" as const };
  }
  const kind = candidate.provisionedAmountCents !== undefined ? "amount"
    : candidate.rule.allocationReviewCenterIds ? "allocation" : null;
  if (!kind || !await reviewReady(message, candidate, true, today, kind)) return { status: "pending" as const };
  const decision = await decideWithPepper(candidate);
  if (decision.decision !== candidate.action) return { status: "pending" as const };
  const { orderId } = await executePepperInbox(message, candidate, today);
  return { status: "prepared" as const, paymentRequestId: orderId };
}

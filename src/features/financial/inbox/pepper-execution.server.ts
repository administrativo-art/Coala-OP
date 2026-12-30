import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { FieldPath } from "firebase-admin/firestore";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { createCliExpense, preflightCliExpense } from "../expenses/cli-create.server";
import { cliExpenseCreateSchema } from "../expenses/cli-create-contract";
import { paymentBarcodeHash } from "./document-identity";
import { createInboxBarcodePaymentRequest } from "../payment-requests/service.server";
import type { ConfirmedInboxDocumentInput } from "./confirmed-document";
import { PEPPER_ACTOR, pepperCase, pepperExpenseMatches, pepperRuleFingerprint, pepperRulesSchema, type PepperCase, type PepperRule } from "./pepper-policy";
import { notifyPepperInterPayment } from "./pepper-notification.server";
import { pepperReviewAnswerSchema } from "./pepper-review-contract";
import { getFinancialInboxMessage } from "./repository.server";
import type { FinancialInboxMessage } from "./types";
import { linkInboxChargeToExistingExpense, linkSuggestedInboxCharge } from "./workflow.server";

const digits = (value: unknown) => typeof value === "string" ? value.replace(/\D/g, "") : "";
const stateRef = (id: string) => financialDbAdmin.collection("financialSystemState").doc(`pepper-inbox_${id}`);
const settingsRef = () => financialDbAdmin.collection("financialInboxSettings").doc(WORKSPACE_ID);
const noticeCollection = () => settingsRef().collection("pepperNotices");
const expenseRef = (id: string) => financialDbAdmin.collection("expenses").doc(id);
const entityRef = (id: string) => dbAdmin.collection("entities").doc(id);

async function assertEntities(rule: PepperRule) {
  const [supplier, payer] = await dbAdmin.getAll(entityRef(rule.supplierEntityId), entityRef(rule.payer.entityId));
  for (const [entity, expected] of [[supplier, rule.supplierCnpj], [payer, rule.payer.cnpj]] as const) {
    if (!entity.exists || entity.get("status") === "inactive" || entity.get("active") === false
      || (entity.get("workspaceId") ?? WORKSPACE_ID) !== WORKSPACE_ID
      || digits(entity.get("documentNormalized") ?? entity.get("cnpj") ?? entity.get("document")) !== expected) {
      throw new Error("PEPPER_ENTITY_MISMATCH");
    }
  }
  if (String(payer.get("legalName") ?? payer.get("razao_social") ?? payer.get("name") ?? "").trim() !== rule.payer.legalName) {
    throw new Error("PEPPER_PAYER_NAME_MISMATCH");
  }
  const supplierName = String(supplier.get("razao_social") ?? supplier.get("name") ?? "").trim();
  if (!supplierName) throw new Error("PEPPER_SUPPLIER_NAME_MISSING");
  return supplierName;
}

async function assertNoOrder(candidate: PepperCase) {
  const hash = paymentBarcodeHash(candidate.barcode);
  if (!hash) throw new Error("PEPPER_BARCODE_INVALID");
  const previous = await financialDbAdmin.collection("bankPaymentRequests")
    .where("barcodeSnapshot.codeHash", "==", hash).limit(1).get();
  if (!previous.empty) throw new Error("PEPPER_BARCODE_ALREADY_USED");
}

/** Revalidates the approved rule and the current evidence before the initial write. */
function requireCurrentCase(message: FinancialInboxMessage, original: PepperCase, rule: PepperRule, today: string) {
  const latest = pepperCase(message, today, [rule]);
  if (!latest?.rule || latest.action !== original.action || latest.targetId !== original.targetId
    || latest.installmentNumber !== original.installmentNumber || latest.barcode !== original.barcode
    || latest.amountCents !== original.amountCents || latest.dueDate !== original.dueDate
    || latest.competence !== original.competence) throw new Error("PEPPER_CASE_CHANGED");
}

export async function executePepperInbox(message: FinancialInboxMessage, candidate: PepperCase, today: string) {
  const approvedRule = candidate.rule;
  if (!approvedRule || message.workspaceId !== WORKSPACE_ID) throw new Error("PEPPER_RULE_REQUIRED");
  const fingerprint = pepperRuleFingerprint(approvedRule);
  const lock = randomUUID();
  const record = stateRef(message.id);
  const reviewRef = settingsRef().collection("pepperReviews").doc(message.id);
  const rule = await financialDbAdmin.runTransaction(async transaction => {
    const [job, settings, review] = await transaction.getAll(record, settingsRef(), reviewRef);
    const approved = pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []);
    if (settings.get("pepperExecutionEnabled") !== true
      || !approved.some(item => pepperRuleFingerprint(item) === fingerprint)) throw new Error("PEPPER_EXECUTION_DISABLED");
    if (Number(job.get("leaseUntil") ?? 0) > Date.now()) throw new Error("PEPPER_JOB_BUSY");
    let effectiveRule = approvedRule;
    if (approvedRule.allocationReviewCenterIds) {
      if (review.get("status") !== "answered" || review.get("messageUpdatedAt") !== (candidate.checkpoint?.sourceUpdatedAt ?? message.updatedAt)
        || review.get("ruleFingerprint") !== fingerprint || review.get("unitId") !== approvedRule.unitId) {
        throw new Error("PEPPER_ALLOCATION_REQUIRED");
      }
      const approvedAllocation = pepperReviewAnswerSchema.parse({ version: review.get("version"), apportionments: review.get("answer") });
      if (approvedAllocation.apportionments.some(row => !approvedRule.allocationReviewCenterIds!.includes(row.resultCenterId))) {
        throw new Error("PEPPER_ALLOCATION_OUTSIDE_RULE");
      }
      effectiveRule = { ...approvedRule, apportionments: approvedAllocation.apportionments };
    }
    transaction.set(record, { lease: lock, leaseUntil: Date.now() + 180_000, ruleId: approvedRule.id, ruleFingerprint: fingerprint }, { merge: true });
    return effectiveRule;
  });

  async function authorize(transaction: FirebaseFirestore.Transaction) {
    const [lease, settings] = await transaction.getAll(record, settingsRef());
    if (lease.get("lease") !== lock || Number(lease.get("leaseUntil") ?? 0) <= Date.now()
      || lease.get("ruleFingerprint") !== fingerprint
      || settings.get("pepperExecutionEnabled") !== true
      || !pepperRulesSchema.parse(settings.get("pepperPreparationRules") ?? []).some(item => pepperRuleFingerprint(item) === fingerprint)) {
      throw new Error("PEPPER_EXECUTION_DISABLED");
    }
  }

  const confirmedSteps: string[] = [...(candidate.checkpoint?.confirmedSteps ?? [])];
  let targetId = candidate.targetId;
  function linkGuard(action: "reconcile_forecast" | "create_expense" | "link_expense", state: "pending" | "provisioned", steps: string[]) {
    return {
      async assert(transaction: FirebaseFirestore.Transaction, current: FinancialInboxMessage, expense: Record<string, unknown>, id: string) {
        await authorize(transaction);
        requireCurrentCase(current, candidate, approvedRule!, today);
        if (id !== targetId || !pepperExpenseMatches(expense, rule, candidate, state)) throw new Error("PEPPER_EXPENSE_CHANGED");
      },
      checkpoint: (expenseId: string, linkedAt: string) => ({
        ruleFingerprint: fingerprint, action, expenseId, sourceUpdatedAt: message.updatedAt,
        linkedAt, barcodeHash: paymentBarcodeHash(candidate.barcode)!, confirmedSteps: steps,
      }),
    };
  }

  try {
    requireCurrentCase(await getFinancialInboxMessage(message.id), candidate, approvedRule, today);
    await assertNoOrder(candidate);
    const supplierName = await assertEntities(rule);
    const confirmation: ConfirmedInboxDocumentInput = {
      amountCents: candidate.amountCents, dueDate: candidate.dueDate, competence: candidate.competence,
      barcode: candidate.barcode, supplierName, supplierTaxId: rule.supplierCnpj,
    };
    if (candidate.action === "reconcile_forecast" && targetId) {
      const linked = await linkSuggestedInboxCharge(message.id, PEPPER_ACTOR, WORKSPACE_ID, undefined, targetId, confirmation,
        linkGuard("reconcile_forecast", "provisioned", ["forecast_reconciled", "expense_linked"]));
      targetId = linked.expenseId;
      const actual = await expenseRef(targetId).get();
      if (!actual.exists || !pepperExpenseMatches(actual.data() ?? {}, rule, candidate, "pending")) {
        throw new Error("PEPPER_ACTUAL_UNCONFIRMED");
      }
      confirmedSteps.push("forecast_reconciled", "expense_linked");
    } else if (candidate.action === "create_expense") {
      const idempotencyKey = `pepper_${createHash("sha256").update(message.id).digest("hex")}`;
      const input = cliExpenseCreateSchema.parse({
        idempotencyKey, supplierEntityId: rule.supplierEntityId, description: rule.description,
        unitId: rule.unitId, accountPlanId: rule.accountPlanId, referenceResultCenterId: rule.referenceResultCenterId,
        competenceMonth: candidate.competence, totalCents: candidate.amountCents,
        installments: [{ number: 1, dueDate: candidate.dueDate, amountCents: candidate.amountCents }],
        ...(rule.apportionments.length ? { apportionments: rule.apportionments } : {}),
      });
      const preflight = await preflightCliExpense(input, WORKSPACE_ID);
      if (!preflight.canCreate) throw new Error("PEPPER_DUPLICATE_EXPENSE");
      const created = await createCliExpense(input, WORKSPACE_ID, PEPPER_ACTOR, { id: message.id, updatedAt: message.updatedAt, authorize });
      targetId = created.expenseId;
      const actual = await expenseRef(targetId).get();
      if (!actual.exists || !pepperExpenseMatches(actual.data() ?? {}, rule, candidate, "pending")) {
        throw new Error("PEPPER_ACTUAL_UNCONFIRMED");
      }
      confirmedSteps.push("expense_registered");
      if (rule.apportionments.length) confirmedSteps.push("allocation_registered");
      const rateio = actual.get("apportionments") as Array<{ resultCenter: string; percentage: number }> | undefined;
      await linkInboxChargeToExistingExpense(message.id, targetId, PEPPER_ACTOR, WORKSPACE_ID, null, false, confirmation,
        { accountPlanId: rule.accountPlanId, resultCenterId: rule.referenceResultCenterId, apportionments: rateio ?? [] },
        linkGuard("create_expense", "pending", [...confirmedSteps, "expense_linked"]));
      confirmedSteps.push("expense_linked");
    } else if (candidate.action === "link_expense" && targetId) {
      await linkInboxChargeToExistingExpense(message.id, targetId, PEPPER_ACTOR, WORKSPACE_ID, candidate.installmentNumber,
        false, undefined, undefined, linkGuard("link_expense", "pending", ["expense_linked"]));
      confirmedSteps.push("expense_linked");
    }

    const linked = await getFinancialInboxMessage(message.id);
    if (!targetId || linked.linkedExpenseId !== targetId || linked.status !== "linked" || linked.paymentRequestId
      || linked.classification.barcode !== candidate.barcode || linked.classification.dueDate !== candidate.dueDate
      || linked.classification.amountCents !== candidate.amountCents) throw new Error("PEPPER_LINK_UNCONFIRMED");

    const order = await createInboxBarcodePaymentRequest({
      inboxMessageId: message.id, workspaceId: WORKSPACE_ID, scheduledFor: candidate.dueDate,
      barcode: candidate.barcode, beneficiaryDocument: rule.supplierCnpj,
    }, PEPPER_ACTOR, {
      kind: "pepper-preparation", expenseId: targetId, expectedMessageUpdatedAt: linked.updatedAt, case: candidate, rule, authorize,
      commit(transaction, orderId) {
        transaction.set(record, {
          confirmedSteps: [...confirmedSteps, "order_prepared"], orderId, outcome: "prepared",
          finishedAt: new Date().toISOString(),
        }, { merge: true });
        transaction.create(noticeCollection().doc(orderId), { pending: true, unitId: rule.unitId });
        if (rule.allocationReviewCenterIds) transaction.update(reviewRef, { status: "prepared" });
      },
    });
    await publishPepperNotice(noticeCollection().doc(order.id)).catch(() => undefined);
    return { orderId: order.id, confirmedSteps: [...confirmedSteps, "order_prepared"] };
  } catch (cause) {
    const failureCode = cause instanceof Error && /^PEPPER_[A-Z_]+$/.test(cause.message) ? cause.message : "PEPPER_OPERATION_FAILED";
    await financialDbAdmin.runTransaction(async transaction => {
      const current = await transaction.get(record);
      if (current.get("lease") === lock && current.get("outcome") !== "prepared") {
        transaction.set(record, { confirmedSteps, outcome: "pending", failureCode, finishedAt: new Date().toISOString() }, { merge: true });
      }
    });
    throw new Error("PEPPER_REVIEW_REQUIRED");
  } finally {
    await financialDbAdmin.runTransaction(async transaction => {
      const current = await transaction.get(record);
      if (current.get("lease") === lock) transaction.set(record, { lease: null, leaseUntil: null }, { merge: true });
    });
  }
}

async function publishPepperNotice(ref: FirebaseFirestore.DocumentReference) {
  const [record, settings] = await financialDbAdmin.getAll(ref, settingsRef());
  if (record.get("pending") !== true) return;
  const id = ref.id;
  const unitId = record.get("unitId");
  const recipient = settings.get("pepperInterRecipientUid");
  const version = settings.get("pepperInterRecipientVersion") ?? 0;
  if (typeof unitId !== "string") return;
  const order = await financialDbAdmin.collection("bankPaymentRequests").doc(id).get();
  if (!order.exists || order.get("workspaceId") !== WORKSPACE_ID
    || !["awaiting_financial_authorization", "ready_to_submit"].includes(order.get("status"))) {
    await ref.update({ pending: false });
    return;
  }
  if (typeof recipient !== "string") return;
  if (await notifyPepperInterPayment(WORKSPACE_ID, recipient, { id, unitId }, version)) {
    await ref.update({ pending: false });
  }
}

export async function retryPepperNotices() {
  const cursor = financialDbAdmin.collection("financialSystemState").doc(`pepper-notice-cursor_${WORKSPACE_ID}`);
  const previousId = (await cursor.get()).get("lastId");
  const query = noticeCollection().where("pending", "==", true).orderBy(FieldPath.documentId());
  const pending = await (typeof previousId === "string" ? query.startAfter(previousId) : query).limit(10).get();
  for (const snapshot of pending.docs) await publishPepperNotice(snapshot.ref).catch(() => undefined);
  if (pending.size === 10 || previousId) await cursor.set({ lastId: pending.size === 10 ? pending.docs.at(-1)!.id : null });
}

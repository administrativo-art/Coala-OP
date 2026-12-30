import { enqueueExpenseBoletoInboxProjection, projectExpenseBoletoInboxAfterCommit } from "../inbox/expense-boleto-projection.server";
import { randomUUID } from "node:crypto";
import { FieldPath } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import type { BankPaymentRequest, BankPaymentRequestStatus, PaymentActor } from "./types";
import { canRevalidatePaidBeneficiary, planPaidBeneficiaryReview } from "./beneficiary-review";
import type { PaymentRequestCursor } from "./history-cursor.server";

const COLLECTION = "bankPaymentRequests";

export function paymentRequestRef(id: string) {
  return financialDbAdmin.collection(COLLECTION).doc(id);
}

export async function getPaymentRequest(id: string): Promise<BankPaymentRequest> {
  const snapshot = await paymentRequestRef(id).get();
  if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
  return { id: snapshot.id, ...snapshot.data() } as BankPaymentRequest;
}

export async function revalidatePaidPaymentBeneficiary(request: BankPaymentRequest) {
  if (!canRevalidatePaidBeneficiary(request)) return request;
  const ref = paymentRequestRef(request.id);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
    const current = { ...snapshot.data(), id: snapshot.id } as BankPaymentRequest;
    if (!canRevalidatePaidBeneficiary(current)) return current;
    const statement = await transaction.get(financialDbAdmin.collection("transactions").doc(current.statementTransactionId!));
    const plan = planPaidBeneficiaryReview({
      request: current,
      statementTransactionId: statement.id,
      statement: statement.data(),
      observedAt: new Date().toISOString(),
    });
    if (!plan) return current;
    transaction.update(ref, plan.patch);
    transaction.create(ref.collection("events").doc(randomUUID()), plan.event);
    return { ...current, ...plan.patch } as BankPaymentRequest;
  });
}

export async function findPaymentRequestBySource(sourceType: string, sourceId: string, workspaceId: string) {
  const snapshot = await financialDbAdmin.collection(COLLECTION)
    .where("workspaceId", "==", workspaceId)
    .where("sourceType", "==", sourceType)
    .where("sourceId", "==", sourceId)
    .limit(1).get();
  return snapshot.empty ? null : ({ id: snapshot.docs[0].id, ...snapshot.docs[0].data() } as BankPaymentRequest);
}

/** Leitura de compatibilidade para solicitações antigas sem workspaceId. */
export async function findPaymentRequestBySourceAnyWorkspace(sourceType: string, sourceId: string) {
  const snapshot = await financialDbAdmin.collection(COLLECTION)
    .where("sourceType", "==", sourceType)
    .where("sourceId", "==", sourceId)
    .limit(1).get();
  return snapshot.empty ? null : ({ id: snapshot.docs[0].id, ...snapshot.docs[0].data() } as BankPaymentRequest);
}

export async function findPaymentRequestByInterId(interRequestId: string) {
  const snapshot = await financialDbAdmin.collection(COLLECTION).where("interRequestId", "==", interRequestId).limit(1).get();
  return snapshot.empty ? null : ({ id: snapshot.docs[0].id, ...snapshot.docs[0].data() } as BankPaymentRequest);
}

export async function listPaymentRequests(limit = 100) {
  const snapshot = await financialDbAdmin.collection(COLLECTION).orderBy("createdAt", "desc").limit(limit).get();
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as BankPaymentRequest));
}

export async function listPaymentRequestHistory(input: {
  workspaceId: string;
  start?: string;
  end?: string;
  cursor?: PaymentRequestCursor;
}) {
  const pageSize = 100;
  const maximumBatches = 3;
  let query = financialDbAdmin.collection("bankPaymentRequests")
    .orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc");
  if (input.start) query = query.where("createdAt", ">=", input.start);
  if (input.end) query = query.where("createdAt", "<", input.end);

  const requests: BankPaymentRequest[] = [];
  let cursor = input.cursor;
  let hasMore = false;
  // Requests predating workspaceId belong to the financial database's default workspace.
  for (let batch = 0; batch < maximumBatches && requests.length <= pageSize; batch++) {
    const page = await (cursor ? query.startAfter(cursor.createdAt, cursor.id) : query).limit(pageSize + 1).get();
    for (const snapshot of page.docs) {
      const request = { ...snapshot.data(), id: snapshot.id } as BankPaymentRequest;
      if ((request.workspaceId ?? WORKSPACE_ID) === input.workspaceId) requests.push(request);
    }
    const last = page.docs.at(-1);
    hasMore = requests.length > pageSize || page.size > pageSize;
    if (last) cursor = { createdAt: last.get("createdAt"), id: last.id };
    if (page.size <= pageSize) break;
  }
  const visible = requests.slice(0, pageSize);
  const lastVisible = visible.at(-1);
  const continuation = requests.length > pageSize && lastVisible
    ? { createdAt: lastVisible.createdAt, id: lastVisible.id }
    : cursor;
  return { requests: visible, nextCursor: hasMore ? continuation ?? null : null };
}

/** Every request in one of the given statuses; no ordering, so the automatic single-field index serves it. */
export async function listPaymentRequestsInStatuses(statuses: BankPaymentRequestStatus[], limit = 500) {
  const snapshot = await financialDbAdmin.collection("bankPaymentRequests").where("status", "in", statuses).limit(limit).get();
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as BankPaymentRequest));
}

/**
 * Settled requests whose beneficiary still needs a look: their status is no longer open, so the
 * status query misses them. The caller classifies; these single-field queries only find candidates.
 */
export async function listPaymentRequestsForBeneficiaryReview(limit = 500) {
  const collection = financialDbAdmin.collection("bankPaymentRequests");
  const snapshots = await Promise.all([
    collection.where("beneficiaryVerificationStatus", "in", ["divergent", "unavailable"]).limit(limit).get(),
    collection.where("lastError.code", "==", "BANK_RECONCILIATION_DIVERGENCE").limit(limit).get(),
  ]);
  return {
    requests: snapshots.flatMap((snapshot) => snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as BankPaymentRequest))),
    truncated: snapshots.some((snapshot) => snapshot.size >= limit),
  };
}

export async function addPaymentEvent(requestId: string, type: string, actor: PaymentActor | "system", data: Record<string, unknown> = {}, eventId: string = randomUUID()) {
  const at = new Date().toISOString();
  await paymentRequestRef(requestId).collection("events").doc(eventId).create({
    type, at,
    actorId: actor === "system" ? "system" : actor.uid,
    actorEmail: actor === "system" ? null : actor.email ?? null,
    ...data,
  }).catch((error: unknown) => {
    if ((error as { code?: number | string })?.code === 6 || String((error as Error)?.message).includes("ALREADY_EXISTS")) return;
    throw error;
  });
}

export async function transitionPaymentRequest(id: string, allowedFrom: BankPaymentRequestStatus[], next: BankPaymentRequestStatus, patch: Record<string, unknown> = {},
  guard?: (transaction: FirebaseFirestore.Transaction, current: BankPaymentRequest) => Promise<void>) {
  const ref = paymentRequestRef(id);
  const request = await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error("Solicitação de pagamento não encontrada.");
    const current = snapshot.data() as BankPaymentRequest;
    if (!allowedFrom.includes(current.status)) throw new Error(`A solicitação está em ${current.status} e não pode avançar para ${next}.`);
    if (guard) await guard(transaction, { ...current, id: snapshot.id });
    const updatedAt = new Date().toISOString();
    transaction.set(ref, { status: next, updatedAt, ...patch }, { merge: true });
    const request = { ...current, id: snapshot.id, status: next, updatedAt, ...patch } as BankPaymentRequest;
    enqueueExpenseBoletoInboxProjection(transaction, request, updatedAt);
    return request;
  });
  await projectExpenseBoletoInboxAfterCommit(request);
  return request;
}

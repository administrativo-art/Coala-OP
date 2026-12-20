import "server-only";
import type { ServerUserContext } from "@/lib/auth-server";
import { assertCashClosureAccess } from "../cash-closures/access.server";
import { cashSyncUnitRef } from "../cash-closures/daily-sync-attempts.server";
import { cashChangeReservations } from "../cash-closures/change-supply-proof.server";
import { financialSourceTransition } from "../cash-closures/financial-source";
import { operatorPdvSourceHash, operatorSourceReviews, projectOperatorCandidate, readOperatorReviewCandidate,
  validOperatorCandidate } from "../cash-closures/operator-source-review.server";
import { recomputeCashClosureFromLines } from "../cash-closures/persistence";
import { MAX_WITHDRAWALS, type WithdrawalClassification } from "../cash-closures/withdrawal-classification";
import { readCountingClaim, prepareLegacyCountingClaim, prepareLegacyClosureClaims, countingFailure } from "../cash-counting-sessions/deposit-source.server";

import { randomUUID } from "node:crypto";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { refreshCashClosureSummaries } from "@/features/financial/cash-closures/summaries.server";
import { assertCashClosureTransition } from "@/features/financial/cash-closures/state-machine";
import { todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import type {
  CashClosure,
  CashClosureActor,
  CashClosureAuditLog,
  CashClosureLine,
  CashClosureOperator,
} from "@/features/financial/cash-closures/types";
import {
  buildCashClosureOperators,
  emptyCashClosureDepositState,
  withCashClosureOperatorAggregate,
} from "@/features/financial/cash-closures/operators";
import { prepareCashCountingSessionOperatorDetachment } from "@/features/financial/cash-counting-sessions/repository.server";
import {
  allocateNegativeAdjustmentWithoutGoingBelowZero,
  decideCashDepositAllocation,
} from "./allocation";
import {
  CASH_DEPOSIT_MAX_CENTS,
  normalizeCashDepositBatch,
  type CashDepositBatch,
  type CashDepositBatchItem,
  type CashDepositAdjustment,
  type CashCoinBalance,
  type CashCoinEvent,
} from "./types";

const BATCHES = "cashDepositBatches";
const QUEUES = "cashDepositQueues";
const COIN_BALANCES = "cashCoinBalances";
const COIN_EVENTS = "cashCoinEvents";
const CLOSURE_OPERATORS = "cashClosureOperators";

function queueId(workspaceId: string, kioskId: string) {
  return `${workspaceId}_${kioskId}`;
}

function batchId(workspaceId: string, kioskId: string, sequence: number) {
  return `${workspaceId}_${kioskId}_${String(sequence).padStart(6, "0")}`;
}

function snapshotValue<T extends { id: string }>(snapshot: FirebaseFirestore.DocumentSnapshot) {
  return { id: snapshot.id, ...snapshot.data() } as T;
}

function newBatch(input: {
  id: string;
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  sequence: number;
  date: string;
  now: string;
}): CashDepositBatch {
  return {
    id: input.id,
    workspaceId: input.workspaceId,
    kioskId: input.kioskId,
    kioskName: input.kioskName,
    sequence: input.sequence,
    status: "open",
    maxCents: CASH_DEPOSIT_MAX_CENTS,
    grossTotalCents: 0,
    totalCents: 0,
    coinHoldCents: 0,
    coinPreparedAt: null,
    coinPreparedBy: null,
    remainingCapacityCents: CASH_DEPOSIT_MAX_CENTS,
    periodStartDate: input.date,
    periodEndDate: input.date,
    closureIds: [],
    dates: [],
    itemCount: 0,
    lockReason: null,
    nextRejectedClosureId: null,
    nextRejectedCents: null,
    bankProvider: null,
    interCobrancaId: null,
    interCobrancaIds: [],
    bankWarning: null,
    lastBankSyncAt: null,
    ledgerTransactionId: null,
    createdAt: input.now,
    updatedAt: input.now,
    issuedAt: null,
    issuedBy: null,
    paidAt: null,
    cancelledAt: null,
    cancelledBy: null,
    cancellationReason: null,
  };
}

function auditLog(input: {
  workspaceId: string;
  closureId: string;
  operatorId?: string;
  actor: CashClosureActor;
  batchId: string;
  amountCents: number;
  now: string;
}): CashClosureAuditLog {
  const id = randomUUID();
  return {
    id,
    workspaceId: input.workspaceId,
    closureId: input.closureId,
    ...(input.operatorId ? { operatorId: input.operatorId } : {}),
    action: "deposit_allocated",
    newValue: { batchId: input.batchId, amountCents: input.amountCents },
    userId: input.actor.userId,
    userName: input.actor.userName,
    createdAt: input.now,
  };
}

async function allocateNextPendingClosure(workspaceId: string, kioskId: string, actor: CashClosureActor) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const pendingQuery = financialDbAdmin.collectionGroup(CLOSURE_OPERATORS)
      .where("workspaceId", "==", workspaceId)
      .where("kioskId", "==", kioskId)
      .where("status", "==", "approved")
      .where("cashDeposit.status", "==", "not_allocated")
      .where("cashDeposit.allocationReason", "==", "pending_allocator")
      .orderBy("approvedAt", "asc")
      .limit(1);
    const pendingSnapshot = await transaction.get(pendingQuery);
    if (pendingSnapshot.empty) return null;
    const operatorDocument = pendingSnapshot.docs[0];
    const operator = snapshotValue<CashClosureOperator>(operatorDocument);
    const closureRef = operatorDocument.ref.parent.parent;
    if (!closureRef) throw new Error("Fechamento do operador não encontrado.");
    const [closureSnapshot, siblingSnapshot] = await Promise.all([
      transaction.get(closureRef),
      transaction.get(closureRef.collection(CLOSURE_OPERATORS).limit(100)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento do operador não encontrado.");
    const closure = snapshotValue<CashClosure>(closureSnapshot);
    const siblingOperators = siblingSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document));
    const claim = await prepareLegacyCountingClaim(transaction, { workspaceId, kioskId, refDate: closure.date, operatorId: operator.operatorId });
    const amountCents = operator.cashDeposit.eligibleCents;
    const existingItemSnapshot = await transaction.get(
      financialDbAdmin.collectionGroup("items")
        .where("workspaceId", "==", workspaceId)
        .where("closureId", "==", closure.id)
        .where("operatorId", "==", operator.operatorId)
        .limit(1),
    );
    const existingItemDocument = existingItemSnapshot.docs[0];
    if (existingItemDocument) {
      const existingItem = snapshotValue<CashDepositBatchItem>(existingItemDocument);
      const now = new Date().toISOString();
      const cashDeposit = {
        ...operator.cashDeposit,
        batchId: existingItem.batchId,
        batchItemId: existingItem.id,
        status: "allocated" as const,
        manualSplitRequired: false,
        allocationReason: null,
        pendingSince: null,
      };
      const nextOperator = { ...operator, cashDeposit, updatedAt: now };
      const operators = siblingOperators.map((item) => item.operatorId === operator.operatorId ? nextOperator : item);
      const nextClosure = withCashClosureOperatorAggregate(closure, operators, now);
      if (claim.value) transaction.set(claim.ref, claim.value);
      transaction.set(operatorDocument.ref, nextOperator);
      transaction.set(closureRef, nextClosure);
      return { closure: nextClosure, allocated: true, repairedIdempotency: true };
    }
    const queueRef = financialDbAdmin.collection(QUEUES).doc(queueId(workspaceId, kioskId));
    const queueSnapshot = await transaction.get(queueRef);
    const queue = queueSnapshot.data() ?? {};
    const openBatchId = typeof queue.openBatchId === "string" ? queue.openBatchId : null;
    const openBatchRef = openBatchId ? financialDbAdmin.collection(BATCHES).doc(openBatchId) : null;
    const openBatchSnapshot = openBatchRef ? await transaction.get(openBatchRef) : null;
    const currentBatch = openBatchSnapshot?.exists
      ? normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(openBatchSnapshot))
      : null;
    const cashLinesSnapshot = await transaction.get(
      closureRef.collection("lines").where("operatorId", "==", operator.operatorId).limit(20),
    );
    const cashLines = cashLinesSnapshot.docs
      .map((document) => snapshotValue<CashClosureLine>(document))
      .filter((line) => line.channel === "cash");
    const now = new Date().toISOString();
    const decision = decideCashDepositAllocation({
      currentBatchCents: currentBatch?.status === "open" ? currentBatch.totalCents : null,
      amountCents,
    });

    if (decision === "not_eligible") {
      const nextOperator: CashClosureOperator = {
        ...operator,
        cashDeposit: { ...operator.cashDeposit, status: "not_eligible", allocationReason: null, pendingSince: null },
        updatedAt: now,
      };
      const operators = siblingOperators.map((item) => item.operatorId === operator.operatorId ? nextOperator : item);
      const nextClosure = withCashClosureOperatorAggregate(closure, operators, now);
      if (claim.value) transaction.set(claim.ref, claim.value);
      transaction.set(operatorDocument.ref, nextOperator);
      transaction.set(closureRef, nextClosure);
      return { closure: nextClosure, allocated: false };
    }

    if (decision === "manual_split_required") {
      const cashDeposit = {
        ...operator.cashDeposit,
        manualSplitRequired: true,
        allocationReason: "amount_exceeds_limit" as const,
      };
      const nextOperator = { ...operator, cashDeposit, updatedAt: now };
      const operators = siblingOperators.map((item) => item.operatorId === operator.operatorId ? nextOperator : item);
      const nextClosure = withCashClosureOperatorAggregate(closure, operators, now);
      transaction.set(operatorDocument.ref, nextOperator);
      transaction.set(closureRef, nextClosure);
      return { closure: nextClosure, allocated: false };
    }

    let targetBatch = currentBatch?.status === "open" ? currentBatch : null;
    let nextSequence = Number.isSafeInteger(queue.nextSequence) && queue.nextSequence > 0
      ? Number(queue.nextSequence)
      : (currentBatch?.sequence ?? 0) + 1;

    if (decision === "lock_and_create_batch" && targetBatch) {
      transaction.set(financialDbAdmin.collection(BATCHES).doc(targetBatch.id), {
        status: "locked",
        lockReason: "next_item_would_exceed_limit",
        nextRejectedClosureId: closure.id,
        nextRejectedCents: amountCents,
        updatedAt: now,
      }, { merge: true });
      targetBatch = null;
    }

    if (!targetBatch) {
      const id = batchId(workspaceId, kioskId, nextSequence);
      targetBatch = newBatch({
        id,
        workspaceId,
        kioskId,
        kioskName: closure.kioskName,
        sequence: nextSequence,
        date: closure.date,
        now,
      });
      nextSequence++;
    }

    const targetRef = financialDbAdmin.collection(BATCHES).doc(targetBatch.id);
    const itemId = `${closure.id}_${operator.id}_cash`;
    const item: CashDepositBatchItem = {
      id: itemId,
      workspaceId,
      batchId: targetBatch.id,
      closureId: closure.id,
      operatorId: operator.operatorId,
      operatorName: operator.operatorName,
      closureDate: closure.date,
      kioskId,
      amountCents,
      source: "cash_counted",
      operatorBreakdown: cashLines.map((line) => ({
        operatorId: line.operatorId,
        operatorName: line.operatorName,
        amountCents: line.countedCents ?? 0,
      })),
      createdAt: now,
    };
    const totalCents = targetBatch.totalCents + amountCents;
    const updatedBatch: CashDepositBatch = {
      ...targetBatch,
      grossTotalCents: targetBatch.grossTotalCents + amountCents,
      totalCents,
      remainingCapacityCents: targetBatch.maxCents - totalCents,
      periodStartDate: targetBatch.itemCount === 0 ? closure.date : [targetBatch.periodStartDate, closure.date].sort()[0],
      periodEndDate: targetBatch.itemCount === 0 ? closure.date : [targetBatch.periodEndDate, closure.date].sort().at(-1)!,
      closureIds: targetBatch.closureIds.includes(closure.id) ? targetBatch.closureIds : [...targetBatch.closureIds, closure.id],
      dates: targetBatch.dates.includes(closure.date) ? targetBatch.dates : [...targetBatch.dates, closure.date],
      itemCount: targetBatch.itemCount + 1,
      updatedAt: now,
    };
    const cashDeposit = {
      ...operator.cashDeposit,
      batchId: targetBatch.id,
      batchItemId: itemId,
      status: "allocated" as const,
      manualSplitRequired: false,
      allocationReason: null,
      pendingSince: null,
    };
    const nextOperator = { ...operator, cashDeposit, updatedAt: now };
    const operators = siblingOperators.map((item) => item.operatorId === operator.operatorId ? nextOperator : item);
    const nextClosure = withCashClosureOperatorAggregate(closure, operators, now);
    const log = auditLog({
      workspaceId,
      closureId: closure.id,
      operatorId: operator.operatorId,
      actor,
      batchId: targetBatch.id,
      amountCents,
      now,
    });

    if (claim.value) transaction.set(claim.ref, claim.value);
    transaction.set(targetRef, updatedBatch);
    transaction.set(targetRef.collection("items").doc(itemId), item);
    transaction.set(operatorDocument.ref, nextOperator);
    transaction.set(closureRef, nextClosure);
    transaction.set(financialDbAdmin.collection("cashClosureAuditLogs").doc(log.id), log);
    transaction.set(queueRef, {
      workspaceId,
      kioskId,
      openBatchId: targetBatch.id,
      nextSequence,
      updatedAt: now,
    }, { merge: true });
    return { closure: nextClosure, batch: updatedBatch, item, allocated: true };
  });
}

export async function allocatePendingCashClosures(
  workspaceId: string,
  kioskId: string,
  actor: CashClosureActor,
  limit = 100,
) {
  const results = [];
  for (let index = 0; index < limit; index++) {
    const result = await allocateNextPendingClosure(workspaceId, kioskId, actor);
    if (!result) break;
    results.push(result);
    await refreshCashClosureSummaries(result.closure);
    if (!result.allocated) break;
  }
  return results;
}

export async function splitOversizedCashClosure(input: {
  workspaceId: string;
  kioskId: string;
  closureId: string;
  operatorId: string;
  partsCents: number[];
  actor: CashClosureActor;
}) {
  if (input.partsCents.length < 2 || input.partsCents.some((part) => !Number.isSafeInteger(part) || part <= 0 || part > CASH_DEPOSIT_MAX_CENTS)) {
    throw new Error("Divisão manual inválida.");
  }
  const closureRef = financialDbAdmin.collection("cashClosures").doc(input.closureId);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [closureSnapshot, operatorSnapshot] = await Promise.all([
      transaction.get(closureRef),
      transaction.get(closureRef.collection(CLOSURE_OPERATORS).limit(100)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    const closure = snapshotValue<CashClosure>(closureSnapshot);
    const operators = operatorSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document));
    const operator = operators.find((item) => item.operatorId === input.operatorId);
    if (!input.kioskId || closure.kioskId !== input.kioskId || closure.workspaceId !== input.workspaceId) throw new Error("Fechamento não encontrado.");
    if (operator?.status !== "approved" || !operator.cashDeposit.manualSplitRequired) {
      throw new Error("Este operador não está aguardando divisão manual.");
    }
    const sum = input.partsCents.reduce((total, part) => total + part, 0);
    if (sum !== operator.cashDeposit.eligibleCents) {
      throw new Error("A soma das partes precisa ser igual ao dinheiro elegível do operador.");
    }

    const claim = await prepareLegacyCountingClaim(transaction, { workspaceId: input.workspaceId, kioskId: closure.kioskId, refDate: closure.date, operatorId: operator.operatorId });
    const queueRef = financialDbAdmin.collection(QUEUES).doc(queueId(input.workspaceId, closure.kioskId));
    const queueSnapshot = await transaction.get(queueRef);
    const queue = queueSnapshot.data() ?? {};
    const currentId = typeof queue.openBatchId === "string" ? queue.openBatchId : null;
    const currentRef = currentId ? financialDbAdmin.collection(BATCHES).doc(currentId) : null;
    const currentSnapshot = currentRef ? await transaction.get(currentRef) : null;
    let current = currentSnapshot?.exists
      ? normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(currentSnapshot))
      : null;
    if (current?.status !== "open") current = null;
    const cashLinesSnapshot = await transaction.get(
      closureRef.collection("lines").where("operatorId", "==", operator.operatorId).limit(20),
    );
    const cashLines = cashLinesSnapshot.docs
      .map((document) => snapshotValue<CashClosureLine>(document))
      .filter((line) => line.channel === "cash");
    const now = new Date().toISOString();
    let nextSequence = Number.isSafeInteger(queue.nextSequence) && queue.nextSequence > 0
      ? Number(queue.nextSequence)
      : (current?.sequence ?? 0) + 1;
    const batchIds: string[] = [];
    const itemIds: string[] = [];

    for (const [index, partCents] of input.partsCents.entries()) {
      if (current && current.totalCents + partCents > current.maxCents) {
        transaction.set(financialDbAdmin.collection(BATCHES).doc(current.id), {
          ...current,
          status: "locked",
          lockReason: "next_item_would_exceed_limit",
          nextRejectedClosureId: closure.id,
          nextRejectedCents: partCents,
          updatedAt: now,
        });
        current = null;
      }
      if (!current) {
        const id = batchId(input.workspaceId, closure.kioskId, nextSequence);
        current = newBatch({
          id,
          workspaceId: input.workspaceId,
          kioskId: closure.kioskId,
          kioskName: closure.kioskName,
          sequence: nextSequence,
          date: closure.date,
          now,
        });
        nextSequence++;
      }
      const itemId = `${closure.id}_${operator.id}_cash_split_${index + 1}`;
      const item: CashDepositBatchItem = {
        id: itemId,
        workspaceId: input.workspaceId,
        batchId: current.id,
        closureId: closure.id,
        operatorId: operator.operatorId,
        operatorName: operator.operatorName,
        closureDate: closure.date,
        kioskId: closure.kioskId,
        amountCents: partCents,
        source: "manual_split",
        operatorBreakdown: cashLines.map((line) => ({
          operatorId: line.operatorId,
          operatorName: line.operatorName,
          amountCents: line.countedCents ?? 0,
        })),
        createdAt: now,
      };
      const totalCents = current.totalCents + partCents;
      current = {
        ...current,
        grossTotalCents: current.grossTotalCents + partCents,
        totalCents,
        remainingCapacityCents: current.maxCents - totalCents,
        periodStartDate: current.itemCount === 0 ? closure.date : [current.periodStartDate, closure.date].sort()[0],
        periodEndDate: current.itemCount === 0 ? closure.date : [current.periodEndDate, closure.date].sort().at(-1)!,
        closureIds: current.closureIds.includes(closure.id) ? current.closureIds : [...current.closureIds, closure.id],
        dates: current.dates.includes(closure.date) ? current.dates : [...current.dates, closure.date],
        itemCount: current.itemCount + 1,
        updatedAt: now,
      };
      transaction.set(financialDbAdmin.collection(BATCHES).doc(current.id), current);
      transaction.set(financialDbAdmin.collection(BATCHES).doc(current.id).collection("items").doc(itemId), item);
      batchIds.push(current.id);
      itemIds.push(itemId);
    }

    const uniqueBatchIds = Array.from(new Set(batchIds));
    const cashDeposit = {
      ...operator.cashDeposit,
      batchId: uniqueBatchIds[0] ?? null,
      batchItemId: itemIds[0] ?? null,
      manualSplitBatchIds: uniqueBatchIds,
      status: "allocated" as const,
      manualSplitRequired: false,
      allocationReason: null,
      pendingSince: null,
    };
    const nextOperator: CashClosureOperator = { ...operator, cashDeposit, updatedAt: now };
    const nextOperators = operators.map((item) => item.operatorId === operator.operatorId ? nextOperator : item);
    const nextClosure = withCashClosureOperatorAggregate(closure, nextOperators, now);
    const log = auditLog({
      workspaceId: input.workspaceId,
      closureId: closure.id,
      actor: input.actor,
      batchId: uniqueBatchIds.join(","),
      amountCents: operator.cashDeposit.eligibleCents,
      now,
    });
    transaction.set(closureRef, nextClosure);
    if (claim.value) transaction.set(claim.ref, claim.value);
    transaction.set(closureRef.collection(CLOSURE_OPERATORS).doc(nextOperator.id), nextOperator);
    transaction.set(financialDbAdmin.collection("cashClosureAuditLogs").doc(log.id), {
      ...log,
      operatorId: operator.operatorId,
      newValue: { batchIds: uniqueBatchIds, partsCents: input.partsCents },
    });
    transaction.set(queueRef, {
      workspaceId: input.workspaceId,
      kioskId: closure.kioskId,
      openBatchId: current?.id ?? null,
      nextSequence,
      updatedAt: now,
    }, { merge: true });
    return { closure: nextClosure, batchIds: uniqueBatchIds, itemIds };
  });
  await refreshCashClosureSummaries(result.closure);
  await processCashDepositQueue(input.workspaceId, result.closure.kioskId, input.actor);
  return result;
}

export async function listCashDepositBatches(input: {
  workspaceId: string;
  kioskId?: string;
  limit?: number;
}) {
  let query: FirebaseFirestore.Query = financialDbAdmin.collection(BATCHES)
    .where("workspaceId", "==", input.workspaceId);
  if (input.kioskId) query = query.where("kioskId", "==", input.kioskId);
  query = query.orderBy("createdAt", "desc").limit(Math.min(Math.max(input.limit ?? 200, 1), 500));
  const snapshot = await query.get();
  return snapshot.docs.map((document) => normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(document)));
}

export async function getCashDepositBatch(id: string) {
  const ref = financialDbAdmin.collection(BATCHES).doc(id);
  const maximumItemCount = 500;
  const [batchSnapshot, itemSnapshot] = await Promise.all([
    ref.get(),
    ref.collection("items").limit(maximumItemCount + 1).get(),
  ]);
  if (!batchSnapshot.exists) return null;
  if (itemSnapshot.size > maximumItemCount) {
    throw new Error("O bloco ultrapassa o limite operacional de itens de depósito.");
  }
  return {
    batch: normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(batchSnapshot)),
    items: itemSnapshot.docs.map((document) => snapshotValue<CashDepositBatchItem>(document)),
  };
}

export async function listCashCoinBalances(workspaceId: string, limit = 100) {
  const snapshot = await financialDbAdmin.collection(COIN_BALANCES)
    .where("workspaceId", "==", workspaceId)
    .limit(Math.min(Math.max(limit, 1), 200))
    .get();
  return snapshot.docs
    .map((document) => snapshotValue<CashCoinBalance>(document))
    .sort((left, right) => left.kioskName.localeCompare(right.kioskName, "pt-BR"));
}

/** Records, once, who confirmed the physical malote is assembled. Idempotent; only before the boleto exists. */
export async function assembleCashDepositBatch(input: { workspaceId: string; batchId: string; actor: CashClosureActor }) {
  const batchRef = financialDbAdmin.collection(BATCHES).doc(input.batchId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(batchRef);
    if (!snapshot.exists) throw new Error("Bloco de depósito não encontrado.");
    const batch = normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(snapshot));
    if (batch.workspaceId !== input.workspaceId) throw new Error("Bloco de depósito não encontrado.");
    if (!batch.countingSessionId) throw new Error("A montagem só se aplica a malotes de sessão de contagem.");
    if (batch.assembledAt) return batch;
    if (!["open", "locked", "failed", "cancelled"].includes(batch.status)) throw new Error("O malote não está disponível para montagem.");
    const now = new Date().toISOString();
    const next = { ...batch, assembledAt: now, assembledBy: input.actor.userId, updatedAt: now };
    transaction.set(batchRef, { assembledAt: now, assembledBy: input.actor.userId, updatedAt: now }, { merge: true });
    return next;
  });
}

export async function prepareCashDepositCoinHold(input: {
  workspaceId: string;
  batchId: string;
  coinCents: number;
  actor: CashClosureActor;
}) {
  if (!Number.isSafeInteger(input.coinCents) || input.coinCents < 0) {
    throw new Error("Valor em moedas inválido.");
  }
  const batchRef = financialDbAdmin.collection(BATCHES).doc(input.batchId);
  const itemRef = batchRef.collection("items").doc(`${input.batchId}_coin_hold`);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const batchSnapshot = await transaction.get(batchRef);
    if (!batchSnapshot.exists) throw new Error("Bloco de depósito não encontrado.");
    const batch = normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(batchSnapshot));
    if (batch.workspaceId !== input.workspaceId) throw new Error("Bloco de depósito não encontrado.");
    if (batch.countingSessionId) {
      throw new Error("As moedas desta sessão já foram separadas durante a composição física.");
    }
    if (!["open", "locked", "failed", "cancelled"].includes(batch.status)) {
      throw new Error("As moedas só podem ser separadas antes da emissão do boleto.");
    }
    if (input.coinCents > batch.grossTotalCents) {
      throw new Error("O valor em moedas não pode ultrapassar o total físico do bloco.");
    }
    const balanceRef = financialDbAdmin.collection(COIN_BALANCES).doc(queueId(input.workspaceId, batch.kioskId));
    const balanceSnapshot = await transaction.get(balanceRef);
    const currentBalance = balanceSnapshot.exists
      ? snapshotValue<CashCoinBalance>(balanceSnapshot)
      : {
          id: balanceRef.id,
          workspaceId: input.workspaceId,
          kioskId: batch.kioskId,
          kioskName: batch.kioskName,
          pendingExchangeCents: 0,
          exchangedCents: 0,
          updatedAt: batch.updatedAt,
        };
    const holdDeltaCents = input.coinCents - batch.coinHoldCents;
    const pendingExchangeCents = currentBalance.pendingExchangeCents + holdDeltaCents;
    if (pendingExchangeCents < 0) {
      throw new Error("Parte das moedas deste bloco já foi trocada e não pode ser removida da separação.");
    }
    const now = new Date().toISOString();
    const totalCents = batch.grossTotalCents - input.coinCents;
    const nextBatch: CashDepositBatch = {
      ...batch,
      status: batch.status === "open" ? "locked" : batch.status,
      lockReason: batch.lockReason ?? "manual_issue_requested",
      totalCents,
      remainingCapacityCents: batch.maxCents - totalCents,
      coinHoldCents: input.coinCents,
      coinPreparedAt: now,
      coinPreparedBy: input.actor.userId,
      itemCount: batch.itemCount + (batch.coinHoldCents === 0 && input.coinCents > 0 ? 1 : batch.coinHoldCents > 0 && input.coinCents === 0 ? -1 : 0),
      updatedAt: now,
    };
    const nextBalance: CashCoinBalance = {
      ...currentBalance,
      kioskName: batch.kioskName,
      pendingExchangeCents,
      updatedAt: now,
    };
    const eventRef = financialDbAdmin.collection(COIN_EVENTS).doc(randomUUID());
    const event: CashCoinEvent = {
      id: eventRef.id,
      workspaceId: input.workspaceId,
      kioskId: batch.kioskId,
      batchId: batch.id,
      type: batch.coinPreparedAt ? "hold_adjusted" : "held_for_exchange",
      amountCents: holdDeltaCents,
      previousBalanceCents: currentBalance.pendingExchangeCents,
      newBalanceCents: pendingExchangeCents,
      actorId: input.actor.userId,
      actorName: input.actor.userName,
      createdAt: now,
    };
    transaction.set(batchRef, nextBatch);
    if (input.coinCents > 0) {
      const item: CashDepositBatchItem = {
        id: itemRef.id,
        workspaceId: input.workspaceId,
        batchId: batch.id,
        closureId: `coin-hold:${batch.id}`,
        closureDate: batch.periodEndDate,
        kioskId: batch.kioskId,
        amountCents: -input.coinCents,
        source: "coin_hold",
        operatorBreakdown: [],
        createdAt: batch.coinPreparedAt ?? now,
      };
      transaction.set(itemRef, item);
    } else {
      transaction.delete(itemRef);
    }
    transaction.set(balanceRef, nextBalance);
    transaction.set(eventRef, event);
    return { batch: nextBatch, balance: nextBalance, event };
  });
}

export async function registerCashCoinExchange(input: {
  workspaceId: string;
  kioskId: string;
  amountCents: number;
  operationId: string;
  actor: CashClosureActor;
}) {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > CASH_DEPOSIT_MAX_CENTS) {
    throw new Error("Valor da troca inválido.");
  }
  const balanceRef = financialDbAdmin.collection(COIN_BALANCES).doc(queueId(input.workspaceId, input.kioskId));
  const eventRef = financialDbAdmin.collection(COIN_EVENTS).doc(input.operationId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const existingEvent = await transaction.get(eventRef);
    if (existingEvent.exists) {
      const event = snapshotValue<CashCoinEvent>(existingEvent);
      if (
        event.workspaceId !== input.workspaceId
        || event.kioskId !== input.kioskId
        || event.type !== "exchanged_to_notes"
        || event.amountCents !== input.amountCents
      ) {
        throw new Error("A chave idempotente já foi usada em outra troca de moedas.");
      }
      return { event, idempotent: true };
    }
    const balanceSnapshot = await transaction.get(balanceRef);
    if (!balanceSnapshot.exists) throw new Error("Saldo de moedas não encontrado.");
    const balance = snapshotValue<CashCoinBalance>(balanceSnapshot);
    if (balance.workspaceId !== input.workspaceId || balance.kioskId !== input.kioskId) {
      throw new Error("Saldo de moedas não encontrado.");
    }
    if (input.amountCents > balance.pendingExchangeCents) {
      throw new Error("O valor da troca ultrapassa o saldo de moedas pendente.");
    }
    const queueRef = financialDbAdmin.collection(QUEUES).doc(queueId(input.workspaceId, input.kioskId));
    const queueSnapshot = await transaction.get(queueRef);
    const queue = queueSnapshot.data() ?? {};
    const openBatchId = typeof queue.openBatchId === "string" ? queue.openBatchId : null;
    const openBatchRef = openBatchId ? financialDbAdmin.collection(BATCHES).doc(openBatchId) : null;
    const openBatchSnapshot = openBatchRef ? await transaction.get(openBatchRef) : null;
    let targetBatch = openBatchSnapshot?.exists
      ? normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(openBatchSnapshot))
      : null;
    if (targetBatch?.status !== "open") targetBatch = null;
    const now = new Date().toISOString();
    const date = todayInClosureTimezone();
    let nextSequence = Number.isSafeInteger(queue.nextSequence) && queue.nextSequence > 0
      ? Number(queue.nextSequence)
      : (targetBatch?.sequence ?? 0) + 1;
    if (targetBatch && targetBatch.totalCents + input.amountCents > targetBatch.maxCents) {
      transaction.set(financialDbAdmin.collection(BATCHES).doc(targetBatch.id), {
        status: "locked",
        lockReason: "next_item_would_exceed_limit",
        nextRejectedClosureId: `coin-exchange:${input.operationId}`,
        nextRejectedCents: input.amountCents,
        updatedAt: now,
      }, { merge: true });
      targetBatch = null;
    }
    if (!targetBatch) {
      const id = batchId(input.workspaceId, input.kioskId, nextSequence);
      targetBatch = newBatch({
        id,
        workspaceId: input.workspaceId,
        kioskId: input.kioskId,
        kioskName: balance.kioskName,
        sequence: nextSequence,
        date,
        now,
      });
      nextSequence++;
    }
    const targetRef = financialDbAdmin.collection(BATCHES).doc(targetBatch.id);
    const item: CashDepositBatchItem = {
      id: `${input.operationId}_coin_exchange`,
      workspaceId: input.workspaceId,
      batchId: targetBatch.id,
      closureId: `coin-exchange:${input.operationId}`,
      closureDate: date,
      kioskId: input.kioskId,
      amountCents: input.amountCents,
      source: "coin_exchange",
      operatorBreakdown: [],
      createdAt: now,
    };
    const totalCents = targetBatch.totalCents + input.amountCents;
    const nextBatch: CashDepositBatch = {
      ...targetBatch,
      grossTotalCents: targetBatch.grossTotalCents + input.amountCents,
      totalCents,
      remainingCapacityCents: targetBatch.maxCents - totalCents,
      periodStartDate: targetBatch.itemCount === 0 ? date : [targetBatch.periodStartDate, date].sort()[0],
      periodEndDate: targetBatch.itemCount === 0 ? date : [targetBatch.periodEndDate, date].sort().at(-1)!,
      dates: targetBatch.dates.includes(date) ? targetBatch.dates : [...targetBatch.dates, date],
      itemCount: targetBatch.itemCount + 1,
      updatedAt: now,
    };
    const nextBalance: CashCoinBalance = {
      ...balance,
      pendingExchangeCents: balance.pendingExchangeCents - input.amountCents,
      exchangedCents: balance.exchangedCents + input.amountCents,
      updatedAt: now,
    };
    const event: CashCoinEvent = {
      id: eventRef.id,
      workspaceId: input.workspaceId,
      kioskId: input.kioskId,
      batchId: targetBatch.id,
      type: "exchanged_to_notes",
      amountCents: input.amountCents,
      previousBalanceCents: balance.pendingExchangeCents,
      newBalanceCents: nextBalance.pendingExchangeCents,
      actorId: input.actor.userId,
      actorName: input.actor.userName,
      createdAt: now,
    };
    transaction.set(targetRef, nextBatch);
    transaction.set(targetRef.collection("items").doc(item.id), item);
    transaction.set(balanceRef, nextBalance);
    transaction.create(eventRef, event);
    transaction.set(queueRef, {
      workspaceId: input.workspaceId,
      kioskId: input.kioskId,
      openBatchId: targetBatch.id,
      nextSequence,
      updatedAt: now,
    }, { merge: true });
    return { batch: nextBatch, balance: nextBalance, event, idempotent: false };
  });
}

export async function reopenCashClosureWithDepositHandling(input: {
  workspaceId: string;
  closureId: string;
  operatorId?: string;
  reason: string;
  actor: CashClosureActor;
  authorizationContext: ServerUserContext;
}) {
  if (!input.authorizationContext || input.authorizationContext.workspace_id !== input.workspaceId) countingFailure("SESSION_FORBIDDEN", "Contexto autorizado obrigatório para reabrir a auditoria.", "AUTHORIZATION");
  const reason = input.reason.trim();
  if (!reason) throw new Error("Informe o motivo da reabertura.");
  const closureRef = financialDbAdmin.collection("cashClosures").doc(input.closureId);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [closureSnapshot, operatorSnapshot] = await Promise.all([
      transaction.get(closureRef),
      transaction.get(closureRef.collection(CLOSURE_OPERATORS).limit(100)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    const closure = snapshotValue<CashClosure>(closureSnapshot);
    const operators = operatorSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document));
    if (closure.workspaceId !== input.workspaceId) throw new Error("Fechamento não encontrado.");
    try { assertCashClosureAccess(input.authorizationContext, "reopen", closure.kioskId); }
    catch { countingFailure("SESSION_FORBIDDEN", "Sem autorização para reabrir esta unidade.", "AUTHORIZATION"); }
    assertCashClosureTransition(closure.status, "reopened");
    const targetOperators = operators.filter((operator) =>
      operator.status === "approved" && (!input.operatorId || operator.operatorId === input.operatorId)
    );
    if (targetOperators.length === 0) throw new Error("Operador finalizado não encontrado.");
    const manualIds = new Set<string>();
    for (const operator of targetOperators) {
      const source = await readCountingClaim(transaction, { workspaceId: input.workspaceId, kioskId: closure.kioskId, refDate: closure.date, operatorId: operator.operatorId });
      if (source.claim?.source === "manual_deposit") manualIds.add(operator.operatorId);
    }
    const sessionBoundTargetCount = targetOperators.filter((operator) => !manualIds.has(operator.operatorId) && !!operator.countingSessionId).length;
    if (sessionBoundTargetCount > 1) {
      throw new Error("Operadores vinculados a uma sessão de contagem precisam ser reabertos individualmente.");
    }
    const targetOperatorIds = new Set(targetOperators.map((operator) => operator.operatorId));
    const now = new Date().toISOString();
    const reviews = operatorSourceReviews(closure, new Set(operators.filter(operator =>
      operator.status === "approved" || operator.reopenedAt).map(operator => operator.operatorId)));
    const targets = reviews.filter(review => targetOperatorIds.has(review.operatorId));
    const applications = new Map<string, ReturnType<typeof projectOperatorCandidate>>();
    let rawLines: CashClosureLine[] = [];
    if (targets.length) {
      const [lineDocs, withdrawalDocs, candidates, sourceAttempt] = await Promise.all([
        transaction.get(closureRef.collection("lines").limit(351)),
        transaction.get(closureRef.collection("withdrawals").limit(MAX_WITHDRAWALS + 1)),
        Promise.all(targets.map(review => readOperatorReviewCandidate(closureRef, transaction, closure, review))),
        transaction.get(cashSyncUnitRef({ workspaceId: closure.workspaceId, kioskId: closure.kioskId, date: closure.date })),
      ]);
      const openOperators = sourceAttempt.get("openRegisterOperatorIds");
      if (lineDocs.size > 350 || withdrawalDocs.size > MAX_WITHDRAWALS) throw new Error("Limite da revisão da fonte do caixa excedido.");
      rawLines = lineDocs.docs.map(row => snapshotValue<CashClosureLine>(row));
      const reservations = cashChangeReservations(withdrawalDocs.docs.map(row => row.data() as WithdrawalClassification),
        rawLines.flatMap(line => line.metadata.cashMovements ?? []));
      targets.forEach((review, index) => {
        const candidate = candidates[index];
        if (!candidate || closure.pdvOpenRegisterOperatorIds?.includes(review.operatorId)
          || Array.isArray(openOperators) && openOperators.includes(review.operatorId) || review.appliedHash === review.observedHash) return;
        const projected = projectOperatorCandidate(candidate, closure, rawLines, now, reservations);
        if (!validOperatorCandidate(candidate, closure, rawLines, projected.lines)
          || operatorPdvSourceHash(projected.lines, review.operatorId) !== review.observedHash) return;
        applications.set(review.operatorId, projected);
      });
    }
    const nextLines = [...rawLines.filter(line => !applications.has(line.operatorId)),
      ...[...applications.values()].flatMap(value => value.lines)];
    if (nextLines.length > 350) throw new Error("Limite de linhas após atualizar a fonte do caixa.");
    const sessionDetachments = await Promise.all(targetOperators
      .filter((operator) => !manualIds.has(operator.operatorId) && !!operator.countingSessionId)
      .map((operator) => prepareCashCountingSessionOperatorDetachment(transaction, {
        sessionId: operator.countingSessionId!,
        closureId: closure.id,
        operatorId: operator.operatorId,
        workspaceId: input.workspaceId,
        actor: input.actor,
        authorizationContext: input.authorizationContext,
        now,
      })));

    const batchIds = Array.from(new Set(
      targetOperators.filter(operator => !manualIds.has(operator.operatorId)).flatMap((operator) => operator.cashDeposit.manualSplitBatchIds?.length
        ? operator.cashDeposit.manualSplitBatchIds
        : operator.cashDeposit.batchId
          ? [operator.cashDeposit.batchId]
          : []),
    ));
    const batchData: Array<{
      ref: FirebaseFirestore.DocumentReference;
      batch: CashDepositBatch;
      items: CashDepositBatchItem[];
      itemRefs: FirebaseFirestore.DocumentReference[];
      remainingClosureItemCount: number;
      remainingDateItemCount: number;
    }> = [];
    for (const id of batchIds) {
      const ref = financialDbAdmin.collection(BATCHES).doc(id);
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) continue;
      const itemSnapshot = await transaction.get(
        ref.collection("items").where("closureId", "==", closure.id).limit(500),
      );
      const selectedDocuments = itemSnapshot.docs.filter((document) => {
        const item = snapshotValue<CashDepositBatchItem>(document);
        return item.operatorId ? targetOperatorIds.has(item.operatorId) : !input.operatorId;
      });
      batchData.push({
        ref,
        batch: normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(snapshot)),
        items: selectedDocuments.map((document) => snapshotValue<CashDepositBatchItem>(document)),
        itemRefs: selectedDocuments.map((document) => document.ref),
        remainingClosureItemCount: itemSnapshot.size - selectedDocuments.length,
        remainingDateItemCount: itemSnapshot.docs.filter(
          (document) => document.data().closureDate === closure.date && !selectedDocuments.includes(document),
        ).length,
      });
    }

    const hasIssuedHistory = batchData.some(({ batch }) =>
      ["issuing", "issued", "paid"].includes(batch.status) || batch.coinPreparedAt !== null
    );
    let cashDeposit = closure.cashDeposit;
    let adjustment: CashDepositAdjustment | null = null;

    if (hasIssuedHistory) {
      const adjustmentId = randomUUID();
      adjustment = {
        id: adjustmentId,
        workspaceId: input.workspaceId,
        kioskId: closure.kioskId,
        closureId: closure.id,
        batchId: batchIds.join(","),
        originalCents: closure.cashDeposit.eligibleCents,
        revisedCents: closure.cashDeposit.eligibleCents,
        deltaCents: 0,
        allocatedCents: 0,
        pendingAllocationCents: 0,
        targetBatchIds: [],
        reason,
        status: "pending_allocation",
        createdAt: now,
        createdBy: input.actor.userId,
        updatedAt: now,
      };
      transaction.set(financialDbAdmin.collection("cashDepositAdjustments").doc(adjustmentId), adjustment);
      cashDeposit = {
        ...closure.cashDeposit,
        status: "adjusted",
        adjustmentId,
        pendingSince: now,
        allocationReason: null,
      };
    } else if (batchData.length > 0) {
      for (const data of batchData) {
        const removedCents = data.items.reduce((total, item) => total + item.amountCents, 0);
        const totalCents = Math.max(0, data.batch.totalCents - removedCents);
        transaction.set(data.ref, {
          ...data.batch,
          grossTotalCents: Math.max(0, data.batch.grossTotalCents - removedCents),
          totalCents,
          remainingCapacityCents: data.batch.maxCents - totalCents,
          closureIds: input.operatorId || data.remainingClosureItemCount > 0
            ? data.batch.closureIds
            : data.batch.closureIds.filter((id) => id !== closure.id),
          dates: input.operatorId || data.remainingDateItemCount > 0
            ? data.batch.dates
            : data.batch.dates.filter((date) => date !== closure.date),
          itemCount: Math.max(0, data.batch.itemCount - data.items.length),
          updatedAt: now,
        });
        for (const itemRef of data.itemRefs) transaction.delete(itemRef);
      }
      cashDeposit = {
        eligibleCents: closure.cashDeposit.eligibleCents,
        batchId: null,
        batchItemId: null,
        status: "not_allocated",
        manualSplitRequired: false,
        allocationReason: null,
        pendingSince: null,
      };
    }

    let reopenedOperators = operators.map((operator): CashClosureOperator => targetOperatorIds.has(operator.operatorId)
      ? {
          ...operator,
          status: "reopened",
          cashDeposit: manualIds.has(operator.operatorId) ? operator.cashDeposit : hasIssuedHistory
            ? { ...operator.cashDeposit, status: "adjusted", adjustmentId: adjustment?.id ?? null, pendingSince: now }
            : {
                ...emptyCashClosureDepositState(),
                eligibleCents: operator.cashDeposit.eligibleCents,
              },
          countingSessionId: manualIds.has(operator.operatorId) ? operator.countingSessionId : null,
          countingSessionFinalizedAt: manualIds.has(operator.operatorId) ? operator.countingSessionFinalizedAt : null,
          reopenedAt: now,
          reopenedBy: input.actor.userId,
          reopenedReason: reason,
          updatedAt: now,
        }
      : operator);
    let reopenedClosure: CashClosure = {
      ...closure,
      status: "reopened",
      cashDeposit,
      reopenedAt: now,
      reopenedBy: input.actor.userId,
      reopenedReason: reason,
      updatedAt: now,
      pdvOperatorSourceReviews: reviews.map(review => applications.has(review.operatorId)
        ? { ...review, appliedHash: review.observedHash } : review),
    };
    if (applications.size) {
      reopenedClosure = recomputeCashClosureFromLines(reopenedClosure, nextLines, now);
      reopenedClosure.sourceHash = financialSourceTransition(closure, rawLines, reopenedClosure, nextLines).hash;
      const rebuilt = buildCashClosureOperators({ closure: reopenedClosure, lines: nextLines, existingOperators: reopenedOperators, now }).operators;
      reopenedOperators = reopenedOperators.map(operator => applications.has(operator.operatorId)
        ? rebuilt.find(item => item.operatorId === operator.operatorId) ?? operator : operator);
      for (const application of applications.values()) {
        for (const line of application.lines) transaction.set(closureRef.collection("lines").doc(line.id), line);
        for (const id of application.deletedLineIds) transaction.delete(closureRef.collection("lines").doc(id));
      }
    }
    const nextClosure = withCashClosureOperatorAggregate(reopenedClosure, reopenedOperators, now);
    transaction.set(closureRef, nextClosure);
    for (const operator of reopenedOperators) {
      if (targetOperatorIds.has(operator.operatorId)) transaction.set(closureRef.collection(CLOSURE_OPERATORS).doc(operator.id), operator);
    }
    for (const detachment of sessionDetachments) {
      for (const itemRef of detachment.compositionItemRefs) transaction.delete(itemRef);
      for (const batchRef of detachment.compositionBatchRefs) transaction.delete(batchRef);
      transaction.delete(detachment.operatorRef);
      if (detachment.sessionUpdate) transaction.set(detachment.sessionRef, detachment.sessionUpdate, { merge: true });
      for (const lock of detachment.locks) transaction.set(lock.ref, lock.value);
      transaction.set(
        financialDbAdmin.collection("cashCountingSessionAuditLogs").doc(detachment.audit.id),
        detachment.audit,
      );
    }
    const reopenLogId = randomUUID();
    transaction.set(financialDbAdmin.collection("cashClosureAuditLogs").doc(reopenLogId), {
      id: reopenLogId,
      workspaceId: input.workspaceId,
      closureId: closure.id,
      ...(input.operatorId ? { operatorId: input.operatorId } : {}),
      action: "reopened",
      previousValue: closure.status,
      newValue: { status: "reopened", operatorIds: [...targetOperatorIds],
        appliedPdvVersions: targets.filter(review => applications.has(review.operatorId)).map(review =>
          ({ operatorId: review.operatorId, sourceHash: review.observedHash })) },
      reason,
      userId: input.actor.userId,
      userName: input.actor.userName,
      createdAt: now,
    });
    if (adjustment) {
      const adjustmentLogId = randomUUID();
      transaction.set(financialDbAdmin.collection("cashClosureAuditLogs").doc(adjustmentLogId), {
        id: adjustmentLogId,
        workspaceId: input.workspaceId,
        closureId: closure.id,
        action: "deposit_adjustment_created",
        newValue: { adjustmentId: adjustment.id, batchIds },
        reason,
        userId: input.actor.userId,
        userName: input.actor.userName,
        createdAt: now,
      });
    }
    return { closure: nextClosure, adjustment };
  });
  await refreshCashClosureSummaries(result.closure);
  return result;
}

export async function finalizeCashDepositAdjustmentForClosure(closureId: string) {
  const closureRef = financialDbAdmin.collection("cashClosures").doc(closureId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const closureSnapshot = await transaction.get(closureRef);
    if (!closureSnapshot.exists) return null;
    const closure = snapshotValue<CashClosure>(closureSnapshot);
    const adjustmentId = closure.cashDeposit.adjustmentId;
    if (!adjustmentId) return null;
    const adjustmentRef = financialDbAdmin.collection("cashDepositAdjustments").doc(adjustmentId);
    const adjustmentSnapshot = await transaction.get(adjustmentRef);
    if (!adjustmentSnapshot.exists) throw new Error("Ajuste de depósito não encontrado.");
    const adjustment = snapshotValue<CashDepositAdjustment>(adjustmentSnapshot);
    const claims = await prepareLegacyClosureClaims(transaction, closure.id);
    const deltaCents = closure.cashDeposit.eligibleCents - adjustment.originalCents;
    const now = new Date().toISOString();
    const next: CashDepositAdjustment = {
      ...adjustment,
      revisedCents: closure.cashDeposit.eligibleCents,
      deltaCents,
      allocatedCents: 0,
      pendingAllocationCents: deltaCents,
      status: deltaCents === 0 ? "resolved" : "pending_allocation",
      updatedAt: now,
    };
    for (const claim of claims) if (claim.value) transaction.set(claim.ref, claim.value);
    transaction.set(adjustmentRef, next);
    transaction.set(closureRef, {
      cashDeposit: {
        ...closure.cashDeposit,
        status: "adjusted",
        pendingSince: deltaCents === 0 ? null : now,
      },
      updatedAt: now,
    }, { merge: true });
    return next;
  });
}

async function allocateNextPendingCashDepositAdjustment(
  workspaceId: string,
  kioskId: string,
  actor: CashClosureActor,
) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const pendingSnapshot = await transaction.get(
      financialDbAdmin.collection("cashDepositAdjustments")
        .where("workspaceId", "==", workspaceId)
        .where("kioskId", "==", kioskId)
        .where("status", "==", "pending_allocation")
        .orderBy("createdAt", "asc")
        .limit(1),
    );
    if (pendingSnapshot.empty) return null;
    const adjustmentDocument = pendingSnapshot.docs[0];
    const adjustment = snapshotValue<CashDepositAdjustment>(adjustmentDocument);
    const claims = await prepareLegacyClosureClaims(transaction, adjustment.closureId);
    if (adjustment.pendingAllocationCents === 0) {
      for (const claim of claims) if (claim.value) transaction.set(claim.ref, claim.value);
      transaction.set(adjustmentDocument.ref, {
        status: "resolved",
        updatedAt: new Date().toISOString(),
      }, { merge: true });
      return { adjustment, progressed: true, allocatedDeltaCents: 0 };
    }

    const closureRef = financialDbAdmin.collection("cashClosures").doc(adjustment.closureId);
    const queueRef = financialDbAdmin.collection(QUEUES).doc(queueId(workspaceId, kioskId));
    const [closureSnapshot, queueSnapshot] = await Promise.all([
      transaction.get(closureRef),
      transaction.get(queueRef),
    ]);
    if (!closureSnapshot.exists) throw new Error("O fechamento do ajuste de depósito não foi encontrado.");
    const closure = snapshotValue<CashClosure>(closureSnapshot);
    const queue = queueSnapshot.data() ?? {};
    const openBatchId = typeof queue.openBatchId === "string" ? queue.openBatchId : null;
    const openBatchRef = openBatchId ? financialDbAdmin.collection(BATCHES).doc(openBatchId) : null;
    const openBatchSnapshot = openBatchRef ? await transaction.get(openBatchRef) : null;
    let targetBatch = openBatchSnapshot?.exists
      ? normalizeCashDepositBatch(snapshotValue<CashDepositBatch>(openBatchSnapshot))
      : null;
    if (targetBatch?.status !== "open") targetBatch = null;

    const pendingDeltaCents = adjustment.pendingAllocationCents;
    let allocatedDeltaCents = 0;
    let nextSequence = Number.isSafeInteger(queue.nextSequence) && queue.nextSequence > 0
      ? Number(queue.nextSequence)
      : (targetBatch?.sequence ?? 0) + 1;
    const now = new Date().toISOString();
    let batchToLock: CashDepositBatch | null = null;

    if (pendingDeltaCents < 0) {
      if (!targetBatch || targetBatch.totalCents <= 0) {
        return { adjustment, progressed: false, allocatedDeltaCents: 0 };
      }
      allocatedDeltaCents = allocateNegativeAdjustmentWithoutGoingBelowZero({
        batchTotalCents: targetBatch.totalCents,
        requestedDeltaCents: pendingDeltaCents,
      }).allocatedDeltaCents;
    } else {
      if (targetBatch && targetBatch.maxCents - targetBatch.totalCents <= 0) {
        batchToLock = targetBatch;
        targetBatch = null;
      }
      if (!targetBatch) {
        const id = batchId(workspaceId, kioskId, nextSequence);
        targetBatch = newBatch({
          id,
          workspaceId,
          kioskId,
          kioskName: closure.kioskName,
          sequence: nextSequence,
          date: closure.date,
          now,
        });
        nextSequence++;
      }
      allocatedDeltaCents = Math.min(
        pendingDeltaCents,
        Math.max(0, targetBatch.maxCents - targetBatch.totalCents),
      );
    }

    if (!targetBatch || allocatedDeltaCents === 0) {
      return { adjustment, progressed: false, allocatedDeltaCents: 0 };
    }
    const targetRef = financialDbAdmin.collection(BATCHES).doc(targetBatch.id);
    const itemId = `${adjustment.id}_part_${Math.abs(adjustment.allocatedCents)}_${allocatedDeltaCents > 0 ? "p" : "n"}`;
    const item: CashDepositBatchItem = {
      id: itemId,
      workspaceId,
      batchId: targetBatch.id,
      closureId: adjustment.closureId,
      closureDate: closure.date,
      kioskId,
      amountCents: allocatedDeltaCents,
      source: "cash_adjustment",
      operatorBreakdown: [],
      createdAt: now,
    };
    const totalCents = targetBatch.totalCents + allocatedDeltaCents;
    if (totalCents < 0 || totalCents > targetBatch.maxCents) {
      throw new Error("O ajuste deixaria o bloco fora dos limites permitidos.");
    }
    const updatedBatch: CashDepositBatch = {
      ...targetBatch,
      grossTotalCents: targetBatch.grossTotalCents + allocatedDeltaCents,
      totalCents,
      remainingCapacityCents: targetBatch.maxCents - totalCents,
      periodStartDate: targetBatch.itemCount === 0
        ? closure.date
        : [targetBatch.periodStartDate, closure.date].sort()[0],
      periodEndDate: targetBatch.itemCount === 0
        ? closure.date
        : [targetBatch.periodEndDate, closure.date].sort().at(-1)!,
      closureIds: targetBatch.closureIds.includes(adjustment.closureId)
        ? targetBatch.closureIds
        : [...targetBatch.closureIds, adjustment.closureId],
      dates: targetBatch.dates.includes(closure.date)
        ? targetBatch.dates
        : [...targetBatch.dates, closure.date],
      itemCount: targetBatch.itemCount + 1,
      updatedAt: now,
    };
    const allocatedCents = adjustment.allocatedCents + allocatedDeltaCents;
    const pendingAllocationCents = adjustment.pendingAllocationCents - allocatedDeltaCents;
    const updatedAdjustment: CashDepositAdjustment = {
      ...adjustment,
      allocatedCents,
      pendingAllocationCents,
      targetBatchIds: adjustment.targetBatchIds?.includes(targetBatch.id)
        ? adjustment.targetBatchIds
        : [...(adjustment.targetBatchIds ?? []), targetBatch.id],
      status: pendingAllocationCents === 0 ? "allocated" : "pending_allocation",
      updatedAt: now,
    };
    const auditId = randomUUID();

    for (const claim of claims) if (claim.value) transaction.set(claim.ref, claim.value);
    if (batchToLock) {
      transaction.set(financialDbAdmin.collection(BATCHES).doc(batchToLock.id), {
        status: "locked",
        lockReason: "next_item_would_exceed_limit",
        nextRejectedClosureId: adjustment.closureId,
        nextRejectedCents: pendingDeltaCents,
        updatedAt: now,
      }, { merge: true });
    }
    transaction.set(targetRef, updatedBatch);
    transaction.create(targetRef.collection("items").doc(itemId), item);
    transaction.set(adjustmentDocument.ref, updatedAdjustment);
    transaction.set(financialDbAdmin.collection("cashClosureAuditLogs").doc(auditId), {
      id: auditId,
      workspaceId,
      closureId: adjustment.closureId,
      action: "deposit_adjustment_allocated",
      previousValue: adjustment.pendingAllocationCents,
      newValue: {
        adjustmentId: adjustment.id,
        batchId: targetBatch.id,
        itemId,
        allocatedDeltaCents,
        pendingAllocationCents,
      },
      userId: actor.userId,
      userName: actor.userName,
      createdAt: now,
    });
    transaction.set(queueRef, {
      workspaceId,
      kioskId,
      openBatchId: targetBatch.id,
      nextSequence,
      updatedAt: now,
    }, { merge: true });
    return { adjustment: updatedAdjustment, batch: updatedBatch, item, progressed: true, allocatedDeltaCents };
  });
}

export async function allocatePendingCashDepositAdjustments(
  workspaceId: string,
  kioskId: string,
  actor: CashClosureActor,
  limit = 100,
) {
  const results = [];
  for (let index = 0; index < limit; index++) {
    const result = await allocateNextPendingCashDepositAdjustment(workspaceId, kioskId, actor);
    if (!result) break;
    results.push(result);
    if (!result.progressed) break;
  }
  return results;
}

export async function processCashDepositQueue(
  workspaceId: string,
  kioskId: string,
  actor: CashClosureActor,
) {
  const adjustmentsBefore = await allocatePendingCashDepositAdjustments(workspaceId, kioskId, actor);
  const closures = await allocatePendingCashClosures(workspaceId, kioskId, actor);
  const adjustmentsAfter = await allocatePendingCashDepositAdjustments(workspaceId, kioskId, actor);
  return { adjustmentsBefore, closures, adjustmentsAfter };
}

export async function listPendingCashDepositAdjustments(workspaceId: string) {
  const maximumAdjustmentCount = 500;
  const snapshot = await financialDbAdmin.collection("cashDepositAdjustments")
    .where("workspaceId", "==", workspaceId)
    .where("status", "==", "pending_allocation")
    .orderBy("createdAt", "asc")
    .limit(maximumAdjustmentCount + 1)
    .get();
  if (snapshot.size > maximumAdjustmentCount) {
    throw new Error("A fila ultrapassa o limite operacional de ajustes de depósito pendentes.");
  }
  return snapshot.docs.map((document) => snapshotValue<CashDepositAdjustment>(document));
}

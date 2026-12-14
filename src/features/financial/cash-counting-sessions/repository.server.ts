import "server-only";
import { AppError } from "@/lib/observability/app-error";
import type { ServerUserContext } from "@/lib/auth-server";
import { assertCashClosureAccess, cashClosureActor } from "../cash-closures/access.server";
import { todayInClosureTimezone } from "../cash-closures/date";
import { cashDepositPeriodPolicyId, cashDepositPolicyFromDocument } from "../cash-closures/deposit-policy";
import { assertCashCountingSessionClosureAccess, canManageCashCountingSessionsOfOthers } from "./access.server";
import { countKey, countingFailure, inspectLegacyDepositSource, readIndependentCount, readCountingClaim, PDV_OPERATOR_NAMESPACE, prepareLegacyCountingClaim, authorizeCountingSourceSession } from "./deposit-source.server";
import type { CountingClaim } from "./deposit-source.server";
import { loadCountingOperatorCatalog, depositCountCapabilities } from "./operator-catalog.server";
import { addManualCountToSession } from "./manual-count-totals";
import { registerDepositCountSchema, correctDepositCountSchema } from "./schemas";

import { randomUUID } from "node:crypto";
import { FieldPath } from "firebase-admin/firestore";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import type { CashClosure, CashClosureActor, CashClosureOperator } from "@/features/financial/cash-closures/types";
import { CASH_DEPOSIT_MAX_CENTS, type CashDepositBatch, type CashDepositBatchItem } from "@/features/financial/cash-deposits/types";
import { buildCashCountingBags, normalizeCashCountingDenominations } from "./denominations";
import type {
  CashCountingSession,
  CashCountingSessionAuditAction,
  CashCountingSessionAuditLog,
  CashCountingSessionBag,
  CashCountingSessionLock,
  CashCountingSessionOperator,
  CashCountingSessionScope,
} from "./types";

const SESSIONS = "cashCountingSessions";
const LOCKS = "cashCountingSessionLocks";
const SESSION_OPERATORS = "operators";
const SESSION_AUDIT = "cashCountingSessionAuditLogs";
const DEPOSIT_BATCHES = "cashDepositBatches";

function snapshotValue<T extends { id: string }>(snapshot: FirebaseFirestore.DocumentSnapshot) {
  return { id: snapshot.id, ...snapshot.data() } as T;
}

function periodKey(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function cashCountingSessionScopeKey(kioskId: string, year: number, month: number) {
  return `${kioskId}:${periodKey(year, month)}`;
}

export function cashCountingSessionLockId(workspaceId: string, scopeKey: string) {
  return `${workspaceId}:${scopeKey}`;
}

export function cashCountingSessionUnitLockId(workspaceId: string, kioskId: string) {
  return `${workspaceId}:unit:${kioskId}`;
}

function normalizeSession(session: CashCountingSession): CashCountingSession {
  return {
    ...session,
    finalizedOperatorCount: session.finalizedOperatorCount ?? 0,
    countedCashCents: session.countedCashCents ?? 0,
    depositEligibleCents: session.depositEligibleCents ?? 0,
    dreOnlyCashCents: session.dreOnlyCashCents ?? 0,
    denominationTotalCents: session.denominationTotalCents ?? 0,
    noteTotalCents: session.noteTotalCents ?? 0,
    coinTotalCents: session.coinTotalCents ?? 0,
    coinPendingExchangeCents: session.coinPendingExchangeCents ?? 0,
    coinExchangedCents: session.coinExchangedCents ?? 0,
    coinReturnedToTillCents: session.coinReturnedToTillCents ?? 0,
    scopeAggregationVersion: session.scopeAggregationVersion ?? null,
    finalizedOperatorCountsByScope: session.finalizedOperatorCountsByScope ?? {},
    finalizedOperatorCountsByDate: session.finalizedOperatorCountsByDate ?? {},
    denominations: session.denominations ?? [],
    bags: session.bags ?? [],
    batchIds: session.batchIds ?? [],
    paidBatchCount: session.paidBatchCount ?? 0,
    lastDraftKioskId: session.lastDraftKioskId ?? null,
    lastDraftDate: session.lastDraftDate ?? null,
    lastDraftUpdatedAt: session.lastDraftUpdatedAt ?? null,
    lastDraftUpdatedBy: session.lastDraftUpdatedBy ?? null,
  };
}

function sessionAudit(input: {
  workspaceId: string;
  sessionId: string;
  action: CashCountingSessionAuditAction;
  actor: CashClosureActor;
  metadata?: Record<string, unknown>;
  now: string;
}): CashCountingSessionAuditLog {
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    sessionId: input.sessionId,
    action: input.action,
    actorId: input.actor.userId,
    actorName: input.actor.userName,
    metadata: input.metadata ?? {},
    createdAt: input.now,
  };
}

function assertSessionOwner(session: CashCountingSession, actor: CashClosureActor, canManageOthers = false) {
  if (session.openedBy !== actor.userId && !canManageOthers) {
    throw new Error(`A sessão está em uso por ${session.openedByName}.`);
  }
}

function sessionLockRefs(session: Pick<CashCountingSession, "workspaceId" | "kioskIds" | "scopeKeys">) {
  const references = [
    ...session.kioskIds.map((kioskId) => financialDbAdmin.collection(LOCKS).doc(
      cashCountingSessionUnitLockId(session.workspaceId, kioskId),
    )),
    ...session.scopeKeys.map((scopeKey) => financialDbAdmin.collection(LOCKS).doc(
      cashCountingSessionLockId(session.workspaceId, scopeKey),
    )),
  ];
  return Array.from(new Map(references.map((reference) => [reference.path, reference])).values());
}

export async function createCashCountingSession(input: {
  workspaceId: string;
  units: Array<{ id: string; name: string }>;
  actor: CashClosureActor;
}) {
  const id = randomUUID();
  const now = new Date().toISOString();
  const scopes: CashCountingSessionScope[] = [];
  const session: CashCountingSession = {
    id,
    workspaceId: input.workspaceId,
    status: "open",
    scopes,
    scopeKeys: scopes.map((scope) => scope.key),
    kioskIds: input.units.map((unit) => unit.id),
    kioskNames: input.units.map((unit) => unit.name),
    periodKeys: [],
    scopeAggregationVersion: 1,
    finalizedOperatorCountsByScope: {},
    finalizedOperatorCountsByDate: {},
    finalizedOperatorCount: 0,
    countedCashCents: 0,
    depositEligibleCents: 0,
    dreOnlyCashCents: 0,
    denominationTotalCents: 0,
    noteTotalCents: 0,
    coinTotalCents: 0,
    coinPendingExchangeCents: 0,
    coinExchangedCents: 0,
    coinReturnedToTillCents: 0,
    denominations: [],
    bags: [],
    batchIds: [],
    paidBatchCount: 0,
    openedAt: now,
    openedBy: input.actor.userId,
    openedByName: input.actor.userName,
    lastDraftKioskId: null,
    lastDraftDate: null,
    lastDraftUpdatedAt: null,
    lastDraftUpdatedBy: null,
    countingFinishedAt: null,
    countingFinishedBy: null,
    denominationsConfirmedAt: null,
    denominationsConfirmedBy: null,
    completedAt: null,
    cancelledAt: null,
    cancelledBy: null,
    cancellationReason: null,
    createdAt: now,
    updatedAt: now,
  };

  await financialDbAdmin.runTransaction(async (transaction) => {
    const activeSessionQuery = financialDbAdmin.collection(SESSIONS)
      .where("workspaceId", "==", input.workspaceId)
      .where("status", "==", "open")
      .limit(101);
    const activeSessionSnapshot = await transaction.get(activeSessionQuery);
    if (activeSessionSnapshot.size > 100) {
      throw new Error("Há sessões abertas demais para validar o bloqueio de unidades com segurança.");
    }
    const selectedUnitIds = new Set(input.units.map((unit) => unit.id));
    const conflictingSession = activeSessionSnapshot.docs
      .map((snapshot) => normalizeSession(snapshotValue<CashCountingSession>(snapshot)))
      .find((active) => active.kioskIds.some((kioskId) => selectedUnitIds.has(kioskId)));
    if (conflictingSession) {
      const kioskId = conflictingSession.kioskIds.find((item) => selectedUnitIds.has(item));
      const unit = input.units.find((item) => item.id === kioskId);
      throw new Error(`Já existe uma sessão aberta para ${unit?.name ?? "esta unidade"}.`);
    }

    const lockRefs = input.units.map((unit) => financialDbAdmin.collection(LOCKS).doc(
      cashCountingSessionUnitLockId(input.workspaceId, unit.id),
    ));
    const lockSnapshots = await Promise.all(lockRefs.map((ref) => transaction.get(ref)));
    const existingSessionRefs = Array.from(new Set(lockSnapshots
      .filter((snapshot) => snapshot.exists)
      .map((snapshot) => String(snapshot.data()?.sessionId ?? ""))
      .filter(Boolean)))
      .map((sessionId) => financialDbAdmin.collection(SESSIONS).doc(sessionId));
    const existingSessionSnapshots = await Promise.all(existingSessionRefs.map((ref) => transaction.get(ref)));
    const activeById = new Map(existingSessionSnapshots
      .filter((snapshot) => snapshot.exists)
      .map((snapshot) => [snapshot.id, normalizeSession(snapshotValue<CashCountingSession>(snapshot))]));

    for (const lockSnapshot of lockSnapshots) {
      if (!lockSnapshot.exists) continue;
      const active = activeById.get(String(lockSnapshot.data()?.sessionId ?? ""));
      if (active?.status === "open") {
        const unit = input.units.find((item) => item.id === lockSnapshot.data()?.kioskId);
        throw new Error(`Já existe uma sessão aberta para ${unit?.name ?? "esta unidade"}.`);
      }
    }

    transaction.create(financialDbAdmin.collection(SESSIONS).doc(id), session);
    input.units.forEach((unit, index) => {
      const lock: CashCountingSessionLock = {
        id: lockRefs[index].id,
        workspaceId: input.workspaceId,
        lockKind: "unit",
        scopeKey: null,
        sessionId: id,
        kioskId: unit.id,
        year: null,
        month: null,
        lockedAt: now,
        lockedBy: input.actor.userId,
      };
      transaction.set(lockRefs[index], lock);
    });
    const audit = sessionAudit({
      workspaceId: input.workspaceId,
      sessionId: id,
      action: "created",
      actor: input.actor,
      metadata: { kioskIds: session.kioskIds },
      now,
    });
    transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(audit.id), audit);
  });
  return session;
}

export async function listCashCountingSessions(workspaceId: string, limit = 100) {
  const safeLimit = Math.min(Math.max(limit, 1), 25);
  const [openSnapshot, recentSnapshot] = await Promise.all([
    financialDbAdmin.collection(SESSIONS)
      .where("workspaceId", "==", workspaceId)
      .where("status", "==", "open")
      .limit(safeLimit)
      .get(),
    financialDbAdmin.collection(SESSIONS)
      .where("workspaceId", "==", workspaceId)
      .orderBy("createdAt", "desc")
      .limit(safeLimit)
      .get(),
  ]);
  const byId = new Map([...openSnapshot.docs, ...recentSnapshot.docs]
    .map((document) => [document.id, normalizeSession(snapshotValue<CashCountingSession>(document))]));
  return [...byId.values()]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export async function listCashCountingSessionsAwaitingPhysicalComposition(
  workspaceId: string,
  options: { limit?: number; openedBy?: string } = {},
) {
  const limit = options.limit ?? 50;
  const safeLimit = Math.min(Math.max(limit, 1), 50);
  let query: FirebaseFirestore.Query = financialDbAdmin.collection(SESSIONS)
    .where("workspaceId", "==", workspaceId)
    .where("status", "==", "counted")
    .orderBy("updatedAt", "asc");
  if (options.openedBy) query = query.where("openedBy", "==", options.openedBy);
  const snapshot = await query
    .limit(safeLimit + 1)
    .get();
  return {
    sessions: snapshot.docs.slice(0, safeLimit)
      .map((document) => normalizeSession(snapshotValue<CashCountingSession>(document))),
    hasMore: snapshot.size > safeLimit,
  };
}

export async function getOpenCashCountingSessionForScope(input: {
  workspaceId: string;
  kioskId: string;
  year: number;
  month: number;
}) {
  const scopeKey = cashCountingSessionScopeKey(input.kioskId, input.year, input.month);
  const [unitLockSnapshot, legacyLockSnapshot] = await Promise.all([
    financialDbAdmin.collection(LOCKS).doc(
      cashCountingSessionUnitLockId(input.workspaceId, input.kioskId),
    ).get(),
    financialDbAdmin.collection(LOCKS).doc(
      cashCountingSessionLockId(input.workspaceId, scopeKey),
    ).get(),
  ]);
  const lockSnapshots = [unitLockSnapshot, legacyLockSnapshot].filter((snapshot) => snapshot.exists);
  const sessionIds = Array.from(new Set(lockSnapshots
    .map((snapshot) => String(snapshot.data()?.sessionId ?? ""))
    .filter(Boolean)));
  if (sessionIds.length === 0) return null;
  const sessionSnapshots = await financialDbAdmin.getAll(...sessionIds.map((sessionId) => (
    financialDbAdmin.collection(SESSIONS).doc(sessionId)
  )));
  const sessionsById = new Map(sessionSnapshots
    .filter((snapshot) => snapshot.exists)
    .map((snapshot) => [snapshot.id, normalizeSession(snapshotValue<CashCountingSession>(snapshot))]));
  for (const lockSnapshot of lockSnapshots) {
    const session = sessionsById.get(String(lockSnapshot.data()?.sessionId ?? ""));
    if (
      session?.workspaceId === input.workspaceId
      && session.status === "open"
      && session.kioskIds.includes(input.kioskId)
    ) return session;
  }
  return null;
}

export type CashCountingSessionOperatorCursor = {
  finalizedAt: string;
  id: string;
};

export async function getCashCountingSession(
  sessionId: string,
  options: { operatorLimit?: number; operatorCursor?: CashCountingSessionOperatorCursor | null } = {},
) {
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(sessionId);
  const sessionSnapshot = await sessionRef.get();
  if (!sessionSnapshot.exists) return null;
  const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
  if (session.finalizedOperatorCount === 0) {
    return { session, operators: [], nextOperatorCursor: null };
  }

  const operatorLimit = Math.min(Math.max(options.operatorLimit ?? 100, 1), 100);
  let operatorQuery: FirebaseFirestore.Query = sessionRef.collection(SESSION_OPERATORS)
    .orderBy("finalizedAt", "desc")
    .orderBy(FieldPath.documentId())
    .limit(operatorLimit + 1);
  if (options.operatorCursor) {
    operatorQuery = operatorQuery.startAfter(options.operatorCursor.finalizedAt, options.operatorCursor.id);
  }
  const operatorSnapshot = await operatorQuery.get();
  const documents = operatorSnapshot.docs.slice(0, operatorLimit);
  const lastDocument = documents.at(-1);
  return {
    session,
    operators: documents.map((document) => snapshotValue<CashCountingSessionOperator>(document)),
    nextOperatorCursor: operatorSnapshot.size > operatorLimit && lastDocument
      ? {
        finalizedAt: String(lastDocument.data().finalizedAt ?? ""),
        id: lastDocument.id,
      }
      : null,
  };
}

export async function getCashCountingSessionSummary(sessionId: string) {
  const snapshot = await financialDbAdmin.collection(SESSIONS).doc(sessionId).get();
  return snapshot.exists
    ? normalizeSession(snapshotValue<CashCountingSession>(snapshot))
    : null;
}

export async function assertOpenCashCountingSessionScope(
  transaction: FirebaseFirestore.Transaction,
  input: {
    sessionId: string;
    workspaceId: string;
    kioskId: string;
    year: number;
    month: number;
    actor: CashClosureActor;
    canManageOthers?: boolean;
  },
) {
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(input.sessionId);
  const scopeKey = cashCountingSessionScopeKey(input.kioskId, input.year, input.month);
  const unitLockRef = financialDbAdmin.collection(LOCKS).doc(
    cashCountingSessionUnitLockId(input.workspaceId, input.kioskId),
  );
  const legacyLockRef = financialDbAdmin.collection(LOCKS).doc(
    cashCountingSessionLockId(input.workspaceId, scopeKey),
  );
  const [sessionSnapshot, unitLockSnapshot, legacyLockSnapshot] = await Promise.all([
    transaction.get(sessionRef),
    transaction.get(unitLockRef),
    transaction.get(legacyLockRef),
  ]);
  if (!sessionSnapshot.exists) throw new Error("Sessão de contagem não encontrada.");
  const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
  if (session.workspaceId !== input.workspaceId) throw new Error("Sessão de contagem não encontrada.");
  if (session.status !== "open") throw new Error("A sessão de contagem já foi encerrada.");
  assertSessionOwner(session, input.actor, input.canManageOthers);
  if (!session.kioskIds.includes(input.kioskId)) {
    throw new Error("Esta unidade não pertence à sessão de contagem.");
  }
  const ownsUnitLock = unitLockSnapshot.exists && unitLockSnapshot.data()?.sessionId === session.id;
  const ownsLegacyLock = legacyLockSnapshot.exists && legacyLockSnapshot.data()?.sessionId === session.id;
  const ownsEffectiveLock = unitLockSnapshot.exists ? ownsUnitLock : ownsLegacyLock;
  if (!ownsEffectiveLock) {
    throw new Error("O bloqueio da unidade não pertence mais a esta sessão.");
  }
  return { session, sessionRef };
}

export async function saveCashCountingSessionDraftPosition(input: {
  workspaceId: string;
  sessionId: string;
  kioskId: string;
  date: string;
  actor: CashClosureActor;
  canManageOthers?: boolean;
}) {
  const [year, month] = input.date.split("-").map(Number);
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(input.sessionId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const { session } = await assertOpenCashCountingSessionScope(transaction, {
      sessionId: input.sessionId,
      workspaceId: input.workspaceId,
      kioskId: input.kioskId,
      year,
      month,
      actor: input.actor,
      canManageOthers: input.canManageOthers,
    });
    const now = new Date().toISOString();
    const next: CashCountingSession = {
      ...session,
      lastDraftKioskId: input.kioskId,
      lastDraftDate: input.date,
      lastDraftUpdatedAt: now,
      lastDraftUpdatedBy: input.actor.userId,
      updatedAt: now,
    };
    transaction.set(sessionRef, {
      lastDraftKioskId: next.lastDraftKioskId,
      lastDraftDate: next.lastDraftDate,
      lastDraftUpdatedAt: next.lastDraftUpdatedAt,
      lastDraftUpdatedBy: next.lastDraftUpdatedBy,
      updatedAt: next.updatedAt,
    }, { merge: true });
    return next;
  });
}

export async function prepareCashCountingSessionOperatorAttachment(
  transaction: FirebaseFirestore.Transaction,
  input: {
    sessionId: string;
    closure: CashClosure;
    operator: CashClosureOperator;
    actor: CashClosureActor;
    authorizationContext: ServerUserContext | undefined;
    canManageOthers?: boolean;
    now: string;
  },
) {
  const { session, sessionRef } = await assertOpenCashCountingSessionScope(transaction, {
    sessionId: input.sessionId,
    workspaceId: input.closure.workspaceId,
    kioskId: input.closure.kioskId,
    year: input.closure.year,
    month: input.closure.month,
    actor: input.actor,
    canManageOthers: input.canManageOthers,
  });

  authorizeCountingSourceSession(session, input.authorizationContext, "approve", true);
  const id = `${input.closure.id}_${input.operator.operatorId}`;
  const legacyClaim = await prepareLegacyCountingClaim(transaction, { workspaceId: input.closure.workspaceId,
    kioskId: input.closure.kioskId, refDate: input.closure.date, operatorId: input.operator.operatorId }, { sessionId: session.id, sessionOperatorId: id });
  const operatorRef = sessionRef.collection(SESSION_OPERATORS).doc(id);
  const existingOperatorSnapshot = await transaction.get(operatorRef);
  if (existingOperatorSnapshot.exists) {
    throw new Error(`A contagem de ${input.operator.operatorName} já foi vinculada a esta sessão.`);
  }
  const depositPolicy = input.closure.cashDepositPolicy === "dre_only" ? "dre_only" : "standard";
  const sessionOperator: CashCountingSessionOperator = {
    id,
    workspaceId: input.closure.workspaceId,
    sessionId: session.id,
    closureId: input.closure.id,
    closureDate: input.closure.date,
    year: input.closure.year,
    month: input.closure.month,
    kioskId: input.closure.kioskId,
    kioskName: input.closure.kioskName,
    operatorId: input.operator.operatorId,
    operatorName: input.operator.operatorName,
    countedCashCents: input.operator.countedCashCents,
    depositEligibleCents: depositPolicy === "dre_only" ? 0 : input.operator.countedCashCents,
    depositPolicy,
    source: "legacy_approval", version: 1, refDate: input.closure.date, operatorNamespace: PDV_OPERATOR_NAMESPACE,
    finalizedAt: input.now,
    finalizedBy: input.actor.userId,
  };
  const audit = sessionAudit({
    workspaceId: input.closure.workspaceId,
    sessionId: session.id,
    action: "operator_attached",
    actor: input.actor,
    metadata: {
      closureId: input.closure.id,
      operatorId: input.operator.operatorId,
      countedCashCents: sessionOperator.countedCashCents,
      depositEligibleCents: sessionOperator.depositEligibleCents,
    },
    now: input.now,
  });
  const scopeKey = cashCountingSessionScopeKey(input.closure.kioskId, input.closure.year, input.closure.month);
  const nextScopeCounts = session.scopeAggregationVersion === 1
    ? {
      ...session.finalizedOperatorCountsByScope,
      [scopeKey]: (session.finalizedOperatorCountsByScope[scopeKey] ?? 0) + 1,
    }
    : session.finalizedOperatorCountsByScope;
  const nextDateCounts = session.scopeAggregationVersion === 1
    ? {
      ...session.finalizedOperatorCountsByDate,
      [input.closure.date]: (session.finalizedOperatorCountsByDate[input.closure.date] ?? 0) + 1,
    }
    : session.finalizedOperatorCountsByDate;
  const sessionUpdate: Pick<
    CashCountingSession,
    "scopes" | "scopeKeys" | "periodKeys" | "scopeAggregationVersion" | "finalizedOperatorCountsByScope" | "finalizedOperatorCountsByDate" | "finalizedOperatorCount" | "countedCashCents" | "depositEligibleCents" | "dreOnlyCashCents" | "updatedAt"
  > = {
    scopes: session.scopeKeys.includes(scopeKey)
      ? session.scopes
      : [...session.scopes, {
        key: scopeKey,
        kioskId: input.closure.kioskId,
        kioskName: input.closure.kioskName,
        year: input.closure.year,
        month: input.closure.month,
      }].sort((left, right) => left.key.localeCompare(right.key)),
    scopeKeys: Array.from(new Set([
      ...session.scopeKeys,
      scopeKey,
    ])).sort(),
    scopeAggregationVersion: session.scopeAggregationVersion,
    finalizedOperatorCountsByScope: nextScopeCounts,
    finalizedOperatorCountsByDate: nextDateCounts,
    periodKeys: Array.from(new Set([
      ...session.periodKeys,
      periodKey(input.closure.year, input.closure.month),
    ])).sort(),
    finalizedOperatorCount: session.finalizedOperatorCount + 1,
    countedCashCents: session.countedCashCents + sessionOperator.countedCashCents,
    depositEligibleCents: session.depositEligibleCents + sessionOperator.depositEligibleCents,
    dreOnlyCashCents: session.dreOnlyCashCents
      + (sessionOperator.depositPolicy === "dre_only" ? sessionOperator.countedCashCents : 0),
    updatedAt: input.now,
  };
  return { session, sessionRef, sessionUpdate, operatorRef, sessionOperator, audit, legacyClaim };
}

export async function prepareCashCountingSessionOperatorDetachment(
  transaction: FirebaseFirestore.Transaction,
  input: {
    sessionId: string;
    closureId?: string | null;
    sessionOperatorId?: string;
    operatorId: string;
    workspaceId: string;
    actor: CashClosureActor;
    authorizationContext: ServerUserContext | undefined;
    now: string;
  },
) {
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(input.sessionId);
  const sessionSnapshot = await transaction.get(sessionRef);
  if (!sessionSnapshot.exists) throw new Error("Sessão de contagem não encontrada.");
  const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
  if (session.workspaceId !== input.workspaceId) throw new Error("Sessão de contagem não encontrada.");
  authorizeCountingSourceSession(session, input.authorizationContext, "reopen", true);
  const canReturnToCounting = ["counted", "deposit_ready", "completed"].includes(session.status);
  if (session.status !== "open" && !canReturnToCounting) {
    throw new Error("A sessão de contagem não pode ser reaberta neste estado.");
  }
  const compositionBatchRefs = canReturnToCounting
    ? session.batchIds.map((batchId) => financialDbAdmin.collection(DEPOSIT_BATCHES).doc(batchId))
    : [];
  const compositionBatchSnapshots = await Promise.all(compositionBatchRefs.map((ref) => transaction.get(ref)));
  if (compositionBatchSnapshots.some((snapshot) => !snapshot.exists)) {
    throw new Error("A composição física da sessão está inconsistente e não pode ser removida com segurança.");
  }
  const compositionBatches = compositionBatchSnapshots.map((snapshot) => snapshotValue<CashDepositBatch>(snapshot));
  const hasIssuedBoleto = session.paidBatchCount > 0 || compositionBatches.some((batch) =>
    ["issuing", "issued", "paid", "cancelled"].includes(batch.status)
    || !!batch.issuedAt
    || !!batch.paidAt
    || !!batch.interCobrancaId
    || (batch.interCobrancaIds?.length ?? 0) > 0
    || !!batch.ledgerTransactionId
  );
  if (hasIssuedBoleto) {
    throw new Error("Já existe boleto emitido para esta sessão de contagem; a reabertura não é permitida.");
  }
  const compositionItemSnapshots = await Promise.all(compositionBatchRefs.map((ref) =>
    transaction.get(ref.collection("items").limit(501))
  ));
  if (compositionItemSnapshots.some((snapshot) => snapshot.size > 500)) {
    throw new Error("A composição física excede o limite seguro para reabertura.");
  }
  const compositionItemRefs = compositionItemSnapshots.flatMap((snapshot) => snapshot.docs.map((document) => document.ref));
  const lockRefs = canReturnToCounting
    ? session.kioskIds.map((kioskId) => financialDbAdmin.collection(LOCKS).doc(
      cashCountingSessionUnitLockId(input.workspaceId, kioskId),
    ))
    : [];
  const activeSessionSnapshot = canReturnToCounting
    ? await transaction.get(financialDbAdmin.collection(SESSIONS)
      .where("workspaceId", "==", input.workspaceId)
      .where("status", "==", "open")
      .limit(101))
    : null;
  if (activeSessionSnapshot && activeSessionSnapshot.size > 100) {
    throw new Error("Há sessões abertas demais para revalidar o bloqueio das unidades com segurança.");
  }
  const selectedKioskIds = new Set(session.kioskIds);
  const conflictingActiveSession = activeSessionSnapshot?.docs
    .map((snapshot) => normalizeSession(snapshotValue<CashCountingSession>(snapshot)))
    .find((active) => active.id !== session.id && active.kioskIds.some((kioskId) => selectedKioskIds.has(kioskId)));
  if (conflictingActiveSession) {
    throw new Error("Outra sessão já usa uma das unidades; não é possível reabrir esta contagem.");
  }
  const lockSnapshots = await Promise.all(lockRefs.map((ref) => transaction.get(ref)));
  if (lockSnapshots.some((snapshot) => snapshot.exists && snapshot.data()?.sessionId !== session.id)) {
    throw new Error("Outra sessão já usa uma das unidades e competências; não é possível reabrir esta contagem.");
  }
  const operatorRef = sessionRef.collection(SESSION_OPERATORS).doc(input.sessionOperatorId ?? `${input.closureId}_${input.operatorId}`);
  const operatorSnapshot = await transaction.get(operatorRef);
  if (!operatorSnapshot.exists) throw new Error("A contagem do operador não está vinculada à sessão informada.");
  const sessionOperator = snapshotValue<CashCountingSessionOperator>(operatorSnapshot);
  const detachedScopeKey = cashCountingSessionScopeKey(
    sessionOperator.kioskId,
    sessionOperator.year,
    sessionOperator.month,
  );
  const nextFinalizedOperatorCount = session.finalizedOperatorCount - 1;
  const nextCountedCashCents = session.countedCashCents - sessionOperator.countedCashCents;
  const nextDepositEligibleCents = session.depositEligibleCents - sessionOperator.depositEligibleCents;
  const nextDreOnlyCashCents = session.dreOnlyCashCents
    - (sessionOperator.depositPolicy === "dre_only" ? sessionOperator.countedCashCents : 0);
  if (
    nextFinalizedOperatorCount < 0
    || nextCountedCashCents < 0
    || nextDepositEligibleCents < 0
    || nextDreOnlyCashCents < 0
  ) {
    throw new Error("Os totais da sessão estão inconsistentes com os operadores vinculados.");
  }
  const audit = sessionAudit({
    workspaceId: input.workspaceId,
    sessionId: session.id,
    action: "operator_detached",
    actor: input.actor,
    metadata: {
      ...(input.closureId ? { closureId: input.closureId } : {}),
      operatorId: input.operatorId,
      discardedCompositionBatchIds: compositionBatches.map((batch) => batch.id),
    },
    now: input.now,
  });
  const nextScopeCounts = { ...session.finalizedOperatorCountsByScope };
  const nextDateCounts = { ...session.finalizedOperatorCountsByDate };
  if (session.scopeAggregationVersion === 1) {
    const scopeCount = (nextScopeCounts[detachedScopeKey] ?? 0) - 1;
    const dateCount = (nextDateCounts[sessionOperator.closureDate] ?? 0) - 1;
    if (scopeCount < 0 || dateCount < 0) {
      throw new Error("Os índices de competência da sessão estão inconsistentes com os operadores vinculados.");
    }
    if (scopeCount === 0) delete nextScopeCounts[detachedScopeKey];
    else nextScopeCounts[detachedScopeKey] = scopeCount;
    if (dateCount === 0) delete nextDateCounts[sessionOperator.closureDate];
    else nextDateCounts[sessionOperator.closureDate] = dateCount;
  }
  const nextScopes = session.scopeAggregationVersion === 1
    ? session.scopes.filter((scope) => (nextScopeCounts[scope.key] ?? 0) > 0)
    : session.scopes;
  const nextScopeKeys = nextScopes.map((scope) => scope.key).sort();
  const nextPeriodKeys = Array.from(new Set(nextScopes.map((scope) => periodKey(scope.year, scope.month)))).sort();
  const sessionUpdate = {
    status: canReturnToCounting ? "open" as const : session.status,
    scopes: nextScopes,
    scopeKeys: nextScopeKeys,
    periodKeys: nextPeriodKeys,
    scopeAggregationVersion: session.scopeAggregationVersion,
    finalizedOperatorCountsByScope: nextScopeCounts,
    finalizedOperatorCountsByDate: nextDateCounts,
    finalizedOperatorCount: nextFinalizedOperatorCount,
    countedCashCents: nextCountedCashCents,
    depositEligibleCents: nextDepositEligibleCents,
    dreOnlyCashCents: nextDreOnlyCashCents,
    ...(canReturnToCounting ? {
      countingFinishedAt: null,
      countingFinishedBy: null,
      denominationsConfirmedAt: null,
      denominationsConfirmedBy: null,
      coinPendingExchangeCents: 0,
      coinExchangedCents: 0,
      coinReturnedToTillCents: session.coinTotalCents,
      bags: [],
      batchIds: [],
      paidBatchCount: 0,
      completedAt: null,
      lastDraftKioskId: sessionOperator.kioskId,
      lastDraftDate: sessionOperator.closureDate,
      lastDraftUpdatedAt: input.now,
      lastDraftUpdatedBy: input.actor.userId,
    } : {}),
    updatedAt: input.now,
  };
  const locks = canReturnToCounting ? session.kioskIds.map((kioskId, index) => ({
    ref: lockRefs[index],
    value: {
      id: lockRefs[index].id,
      workspaceId: input.workspaceId,
      lockKind: "unit" as const,
      scopeKey: null,
      sessionId: session.id,
      kioskId,
      year: null,
      month: null,
      lockedAt: input.now,
      lockedBy: input.actor.userId,
    } satisfies CashCountingSessionLock,
  })) : [];
  return {
    operatorRef,
    audit,
    sessionRef,
    sessionUpdate,
    locks,
    compositionBatchRefs,
    compositionItemRefs,
  };
}

export async function finishCashCountingSession(input: {
  workspaceId: string;
  sessionId: string;
  actor: CashClosureActor;
  canManageOthers?: boolean;
}) {
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(input.sessionId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const sessionSnapshot = await transaction.get(sessionRef);
    if (!sessionSnapshot.exists) throw new Error("Sessão de contagem não encontrada.");
    const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
    if (session.workspaceId !== input.workspaceId) throw new Error("Sessão de contagem não encontrada.");
    if (session.status !== "open") throw new Error("Somente uma sessão aberta pode encerrar a contagem.");
    assertSessionOwner(session, input.actor, input.canManageOthers);
    const lockRefs = sessionLockRefs(session);
    const lockSnapshots = await Promise.all(lockRefs.map((ref) => transaction.get(ref)));
    if (session.finalizedOperatorCount === 0) throw new Error("Finalize ao menos um operador antes de encerrar a sessão.");
    const now = new Date().toISOString();
    const savedPhysical = session.denominations.length > 0
      ? normalizeCashCountingDenominations(session.denominations.map(({ valueCents, quantity }) => ({ valueCents, quantity })))
      : null;
    const canRestorePhysicalComposition = session.depositEligibleCents > 0
      && session.batchIds.length === 0
      && savedPhysical !== null
      && savedPhysical.totalCents === session.depositEligibleCents;
    const preparedSession: CashCountingSession = canRestorePhysicalComposition
      ? {
        ...session,
        denominationsConfirmedAt: now,
        denominationsConfirmedBy: input.actor.userId,
      }
      : session;
    const restoredBags = canRestorePhysicalComposition && savedPhysical
      ? buildCashCountingBags({
        sessionId: session.id,
        denominations: savedPhysical.denominations,
        maxCents: CASH_DEPOSIT_MAX_CENTS,
        source: "initial_notes",
      })
      : [];
    const reservedCoinDenominations = savedPhysical?.denominations
      .filter((entry) => entry.kind === "coin" && entry.quantity > 0) ?? [];
    const restoredBatches = restoredBags.map((bag, index) => sessionDepositBatch({
      session: preparedSession,
      bag,
      now,
      coinHoldCents: index === 0 ? savedPhysical?.coinTotalCents ?? 0 : 0,
      reservedCoinDenominations: index === 0 ? reservedCoinDenominations : [],
    }));
    const restoredSessionBags = restoredBags.map((bag, index) => ({
      ...bag,
      batchId: restoredBatches[index].batch.id,
    }));
    const next: CashCountingSession = {
      ...preparedSession,
      status: canRestorePhysicalComposition
        ? restoredBatches.length > 0 ? "deposit_ready" : "completed"
        : session.depositEligibleCents > 0 ? "counted" : "completed",
      countingFinishedAt: now,
      countingFinishedBy: input.actor.userId,
      ...(canRestorePhysicalComposition && savedPhysical ? {
        denominationTotalCents: savedPhysical.totalCents,
        noteTotalCents: savedPhysical.noteTotalCents,
        coinTotalCents: savedPhysical.coinTotalCents,
        coinReturnedToTillCents: savedPhysical.coinTotalCents,
        denominations: savedPhysical.denominations,
        bags: restoredSessionBags,
        batchIds: restoredBatches.map(({ batch }) => batch.id),
      } : {}),
      completedAt: session.depositEligibleCents <= 0
        || (canRestorePhysicalComposition && restoredBatches.length === 0)
        ? now
        : null,
      updatedAt: now,
    };
    transaction.set(sessionRef, next);
    for (const { batch, item } of restoredBatches) {
      const batchRef = financialDbAdmin.collection(DEPOSIT_BATCHES).doc(batch.id);
      transaction.create(batchRef, batch);
      transaction.create(batchRef.collection("items").doc(item.id), item);
    }
    lockSnapshots.forEach((lockSnapshot, index) => {
      if (lockSnapshot.exists && lockSnapshot.data()?.sessionId === session.id) {
        transaction.delete(lockRefs[index]);
      }
    });
    const audit = sessionAudit({
      workspaceId: input.workspaceId,
      sessionId: session.id,
      action: session.depositEligibleCents > 0 ? "counting_finished" : "completed",
      actor: input.actor,
      metadata: {
        finalizedOperatorCount: session.finalizedOperatorCount,
        countedCashCents: session.countedCashCents,
        depositEligibleCents: session.depositEligibleCents,
        dreOnlyCashCents: session.dreOnlyCashCents,
      },
      now,
    });
    transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(audit.id), audit);
    if (canRestorePhysicalComposition && savedPhysical) {
      const compositionAudit = sessionAudit({
        workspaceId: input.workspaceId,
        sessionId: session.id,
        action: "denominations_confirmed",
        actor: input.actor,
        metadata: {
          restoredFromPreviousComposition: true,
          denominationTotalCents: savedPhysical.totalCents,
          noteTotalCents: savedPhysical.noteTotalCents,
          coinTotalCents: savedPhysical.coinTotalCents,
          coinReturnedToTillCents: savedPhysical.coinTotalCents,
          batchIds: next.batchIds,
        },
        now,
      });
      transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(compositionAudit.id), compositionAudit);
    }
    return next;
  });
}

function sessionDepositBatch(input: {
  session: CashCountingSession;
  bag: CashCountingSessionBag;
  now: string;
  coinHoldCents?: number;
  reservedCoinDenominations?: CashDepositBatch["reservedCoinDenominations"];
}): { batch: CashDepositBatch; item: CashDepositBatchItem } {
  const batchId = `${input.session.id}_deposit_${String(input.bag.sequence).padStart(3, "0")}`;
  const coinHoldCents = input.coinHoldCents ?? 0;
  const exactDates = input.session.scopeAggregationVersion === 1
    ? Object.entries(input.session.finalizedOperatorCountsByDate)
      .filter(([, count]) => count > 0)
      .map(([date]) => date)
      .sort()
    : [];
  const dates = exactDates.length > 0 ? exactDates : input.session.scopes.flatMap((scope) => {
    const lastDay = new Date(Date.UTC(scope.year, scope.month, 0)).getUTCDate();
    return [`${scope.year}-${String(scope.month).padStart(2, "0")}-01`, `${scope.year}-${String(scope.month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`];
  }).sort();
  const primaryKioskId = input.session.kioskIds[0] ?? "counting-session";
  const primaryKioskName = input.session.kioskNames.length === 1
    ? input.session.kioskNames[0]
    : `Sessão com ${input.session.kioskNames.length} unidades`;
  const batch: CashDepositBatch = {
    id: batchId,
    workspaceId: input.session.workspaceId,
    kioskId: primaryKioskId,
    kioskName: primaryKioskName,
    kioskIds: input.session.kioskIds,
    kioskNames: input.session.kioskNames,
    sourceScope: "counting_session",
    countingSessionId: input.session.id,
    countingSessionBagId: input.bag.id,
    denominations: input.bag.denominations,
    reservedCoinDenominations: input.reservedCoinDenominations ?? [],
    sequence: input.bag.sequence,
    status: "locked",
    maxCents: CASH_DEPOSIT_MAX_CENTS,
    grossTotalCents: input.bag.totalCents + coinHoldCents,
    totalCents: input.bag.totalCents,
    coinHoldCents,
    coinPreparedAt: input.now,
    coinPreparedBy: input.session.denominationsConfirmedBy,
    remainingCapacityCents: CASH_DEPOSIT_MAX_CENTS - input.bag.totalCents,
    periodStartDate: dates[0] ?? input.session.createdAt.slice(0, 10),
    periodEndDate: dates.at(-1) ?? input.session.createdAt.slice(0, 10),
    closureIds: [],
    dates: [],
    itemCount: 1,
    lockReason: "manual_issue_requested",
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
  const item: CashDepositBatchItem = {
    id: `${batchId}_session_cash`,
    workspaceId: input.session.workspaceId,
    batchId,
    closureId: `counting-session:${input.session.id}`,
    closureDate: batch.periodEndDate,
    kioskId: primaryKioskId,
    amountCents: input.bag.totalCents,
    source: "counting_session",
    operatorBreakdown: [],
    createdAt: input.now,
  };
  return { batch, item };
}

export async function confirmCashCountingSessionDenominations(input: {
  workspaceId: string;
  sessionId: string;
  entries: Array<{ valueCents: number; quantity: number }>;
  actor: CashClosureActor;
  canManageOthers?: boolean;
}) {
  const physical = normalizeCashCountingDenominations(input.entries);
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(input.sessionId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const sessionSnapshot = await transaction.get(sessionRef);
    if (!sessionSnapshot.exists) throw new Error("Sessão de contagem não encontrada.");
    const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
    if (session.workspaceId !== input.workspaceId) throw new Error("Sessão de contagem não encontrada.");
    if (session.status !== "counted") throw new Error("Encerre a contagem da sessão antes de informar as denominações.");
    assertSessionOwner(session, input.actor, input.canManageOthers);
    if (physical.totalCents !== session.depositEligibleCents) {
      throw new Error(`O total físico informado não confere com o valor da sessão: esperado ${session.depositEligibleCents}, informado ${physical.totalCents}.`);
    }
    const now = new Date().toISOString();
    const preparedSession: CashCountingSession = {
      ...session,
      denominationsConfirmedAt: now,
      denominationsConfirmedBy: input.actor.userId,
    };
    const bags = buildCashCountingBags({
      sessionId: session.id,
      denominations: physical.denominations,
      maxCents: CASH_DEPOSIT_MAX_CENTS,
      source: "initial_notes",
    });
    const reservedCoinDenominations = physical.denominations
      .filter((entry) => entry.kind === "coin" && entry.quantity > 0);
    const batches = bags.map((bag, index) => sessionDepositBatch({
      session: preparedSession,
      bag,
      now,
      coinHoldCents: index === 0 ? physical.coinTotalCents : 0,
      reservedCoinDenominations: index === 0 ? reservedCoinDenominations : [],
    }));
    const nextBags = bags.map((bag, index) => ({ ...bag, batchId: batches[index].batch.id }));
    const next: CashCountingSession = {
      ...preparedSession,
      status: batches.length > 0 ? "deposit_ready" : "completed",
      denominationTotalCents: physical.totalCents,
      noteTotalCents: physical.noteTotalCents,
      coinTotalCents: physical.coinTotalCents,
      coinPendingExchangeCents: 0,
      coinReturnedToTillCents: physical.coinTotalCents,
      denominations: physical.denominations,
      bags: nextBags,
      batchIds: batches.map(({ batch }) => batch.id),
      completedAt: batches.length > 0 ? null : now,
      updatedAt: now,
    };
    transaction.set(sessionRef, next);
    for (const { batch, item } of batches) {
      const batchRef = financialDbAdmin.collection(DEPOSIT_BATCHES).doc(batch.id);
      transaction.create(batchRef, batch);
      transaction.create(batchRef.collection("items").doc(item.id), item);
    }
    const audit = sessionAudit({
      workspaceId: input.workspaceId,
      sessionId: session.id,
      action: "denominations_confirmed",
      actor: input.actor,
      metadata: {
        denominationTotalCents: physical.totalCents,
        noteTotalCents: physical.noteTotalCents,
        coinTotalCents: physical.coinTotalCents,
        coinReturnedToTillCents: physical.coinTotalCents,
        batchIds: next.batchIds,
      },
      now,
    });
    transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(audit.id), audit);
    return { session: next, batches: batches.map(({ batch }) => batch) };
  });
}

export async function exchangeCashCountingSessionCoins(input: {
  workspaceId: string;
  sessionId: string;
  entries: Array<{ valueCents: number; quantity: number }>;
  actor: CashClosureActor;
  canManageOthers?: boolean;
}) {
  const physical = normalizeCashCountingDenominations(input.entries);
  if (physical.coinTotalCents > 0) throw new Error("A troca deve ser informada somente com as novas cédulas.");
  if (physical.noteTotalCents <= 0) throw new Error("Informe as cédulas recebidas na troca.");
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(input.sessionId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const sessionSnapshot = await transaction.get(sessionRef);
    if (!sessionSnapshot.exists) throw new Error("Sessão de contagem não encontrada.");
    const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
    if (session.workspaceId !== input.workspaceId) throw new Error("Sessão de contagem não encontrada.");
    if (session.status !== "deposit_ready") throw new Error("A sessão ainda não está pronta para depósito.");
    assertSessionOwner(session, input.actor, input.canManageOthers);
    if (physical.noteTotalCents > session.coinPendingExchangeCents) {
      throw new Error("O valor trocado ultrapassa o saldo de moedas desta sessão.");
    }
    const now = new Date().toISOString();
    const preparedSession: CashCountingSession = {
      ...session,
      denominationsConfirmedBy: input.actor.userId,
    };
    const bags = buildCashCountingBags({
      sessionId: session.id,
      denominations: physical.denominations,
      maxCents: CASH_DEPOSIT_MAX_CENTS,
      source: "coin_exchange",
      startingSequence: session.bags.length + 1,
    });
    const batches = bags.map((bag) => sessionDepositBatch({ session: preparedSession, bag, now }));
    const nextBags = bags.map((bag, index) => ({ ...bag, batchId: batches[index].batch.id }));
    const next: CashCountingSession = {
      ...session,
      coinPendingExchangeCents: session.coinPendingExchangeCents - physical.noteTotalCents,
      coinExchangedCents: session.coinExchangedCents + physical.noteTotalCents,
      bags: [...session.bags, ...nextBags],
      batchIds: [...session.batchIds, ...batches.map(({ batch }) => batch.id)],
      updatedAt: now,
    };
    transaction.set(sessionRef, next);
    for (const { batch, item } of batches) {
      const batchRef = financialDbAdmin.collection(DEPOSIT_BATCHES).doc(batch.id);
      transaction.create(batchRef, batch);
      transaction.create(batchRef.collection("items").doc(item.id), item);
    }
    const audit = sessionAudit({
      workspaceId: input.workspaceId,
      sessionId: session.id,
      action: "coins_exchanged",
      actor: input.actor,
      metadata: {
        exchangedCents: physical.noteTotalCents,
        pendingExchangeCents: next.coinPendingExchangeCents,
        batchIds: batches.map(({ batch }) => batch.id),
      },
      now,
    });
    transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(audit.id), audit);
    return { session: next, batches: batches.map(({ batch }) => batch) };
  });
}

export async function cancelCashCountingSession(input: {
  workspaceId: string;
  sessionId: string;
  reason: string;
  actor: CashClosureActor;
  canManageOthers?: boolean;
}) {
  const sessionRef = financialDbAdmin.collection(SESSIONS).doc(input.sessionId);
  return financialDbAdmin.runTransaction(async (transaction) => {
    const sessionSnapshot = await transaction.get(sessionRef);
    if (!sessionSnapshot.exists) throw new Error("Sessão de contagem não encontrada.");
    const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
    if (session.workspaceId !== input.workspaceId) throw new Error("Sessão de contagem não encontrada.");
    if (session.status !== "open") throw new Error("Somente uma sessão aberta e vazia pode ser cancelada.");
    assertSessionOwner(session, input.actor, input.canManageOthers);
    const operatorSnapshot = await transaction.get(sessionRef.collection(SESSION_OPERATORS).limit(1));
    if (!operatorSnapshot.empty) throw new Error("Encerre a sessão com as contagens já finalizadas em vez de cancelá-la.");
    const lockRefs = sessionLockRefs(session);
    const lockSnapshots = await Promise.all(lockRefs.map((ref) => transaction.get(ref)));
    const now = new Date().toISOString();
    const next: CashCountingSession = {
      ...session,
      status: "cancelled",
      cancelledAt: now,
      cancelledBy: input.actor.userId,
      cancellationReason: input.reason.trim(),
      updatedAt: now,
    };
    transaction.set(sessionRef, next);
    lockSnapshots.forEach((lockSnapshot, index) => {
      if (lockSnapshot.exists && lockSnapshot.data()?.sessionId === session.id) transaction.delete(lockRefs[index]);
    });
    const audit = sessionAudit({
      workspaceId: input.workspaceId,
      sessionId: session.id,
      action: "cancelled",
      actor: input.actor,
      metadata: { reason: next.cancellationReason },
      now,
    });
    transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(audit.id), audit);
    return next;
  });
}

/** Authorize every unit before catalog/operator details, and recheck in the write transaction. */
export function assertDepositCountSessionAccess(context: ServerUserContext, session: CashCountingSession, permission: "view" | "approve" = "approve") {
  if (session.workspaceId !== context.workspace_id) countingFailure("SESSION_FORBIDDEN", "Sessão fora do workspace.", "AUTHORIZATION");
  assertCashCountingSessionClosureAccess(context, permission, session);
  if (permission === "approve") assertSessionOwner(session, cashClosureActor(context), canManageCashCountingSessionsOfOthers(context));
}
function requireDepositCountWrites() {
  if (!depositCountCapabilities().registrationEnabled) throw new AppError({ code: "DEPOSIT_COUNT_NOT_ENABLED", kind: "CONFLICT",
    safeMessage: "A entrada de contagens ainda não está habilitada. Guardas e índices estão em preparação." });
}

export async function registerManualDepositCount(sessionId: string, body: unknown, context: ServerUserContext, signal?: AbortSignal) {
  requireDepositCountWrites();
  const parsed = registerDepositCountSchema.safeParse(body);
  if (!parsed.success) countingFailure("INPUT_INVALID", "Informe data, operador e valor físico explícito.", "VALIDATION");
  const input = parsed.data!;
  if (input.refDate > todayInClosureTimezone()) countingFailure("DATE_FUTURE", "A data do malote não pode ser futura.", "VALIDATION");
  const summary = await getCashCountingSessionSummary(sessionId);
  if (!summary) countingFailure("SESSION_NOT_FOUND", "Sessão não encontrada.", "NOT_FOUND");
  assertDepositCountSessionAccess(context, summary!);
  if (!summary!.kioskIds.includes(input.kioskId)) countingFailure("UNIT_FORBIDDEN", "Unidade fora da sessão.", "AUTHORIZATION");
  const scope = { workspaceId: context.workspace_id, kioskId: input.kioskId, refDate: input.refDate, operatorId: input.operatorId };
  const key = countKey(scope), keyProbe = await financialDbAdmin.collection("cashCountingOperatorKeys").doc(key).get();
  // An authorized retry never depends on the provider being available again.
  const catalog = keyProbe.get("source") === "manual_deposit" ? null : await loadCountingOperatorCatalog(context.workspace_id, input.kioskId, signal, input.refDate);
  const identity = catalog?.operators.find(operator => operator.operatorId === input.operatorId);
  if (catalog && !identity) countingFailure("OPERATOR_SCOPE", "Operador sem identidade inequívoca que tenha fechado caixa nesta unidade na data informada.", "VALIDATION");
  const actor = cashClosureActor(context);
  return financialDbAdmin.runTransaction(async transaction => {
    const sessionRef = financialDbAdmin.collection(SESSIONS).doc(sessionId), snapshot = await transaction.get(sessionRef);
    if (!snapshot.exists) countingFailure("SESSION_NOT_FOUND", "Sessão não encontrada.", "NOT_FOUND");
    const session = normalizeSession(snapshotValue<CashCountingSession>(snapshot));
    assertDepositCountSessionAccess(context, session);
    const existing = await readIndependentCount(transaction, scope, context, "approve", true);
    if (existing.record) {
      const original = await transaction.get(financialDbAdmin.collection(SESSIONS).doc(existing.record.sessionId));
      if (!original.exists) countingFailure("CLAIM_INVALID", "Sessão original ausente.");
      assertDepositCountSessionAccess(context, normalizeSession(snapshotValue<CashCountingSession>(original)));
      if (existing.record.countedCashCents !== input.countedCashCents) countingFailure("CORRECTION_REQUIRED", "Já existe contagem com outro valor; use a correção versionada.");
      return { outcome: "existing" as const, record: existing.record, session: original.data() as CashCountingSession, capabilities: depositCountCapabilities() };
    }
    if (existing.claim) countingFailure("LEGACY_BOUND", "Esta chave já está reservada por um vínculo financeiro legado.");
    if (!identity || !catalog) countingFailure("SOURCE_CHANGED", "A origem mudou durante o registro. Atualize a consulta.");
    const legacy = await inspectLegacyDepositSource(transaction, scope, context);
    if (legacy.financiallyBound) {
      if (!legacy.legacyRecord || legacy.legacyRecord.countedCashCents !== input.countedCashCents) countingFailure("LEGACY_BOUND", "Há vínculo financeiro legado nesta chave. Recupere e confira a contagem anterior.");
      const original = await transaction.get(financialDbAdmin.collection(SESSIONS).doc(legacy.legacyRecord!.sessionId));
      if (!original.exists) countingFailure("LEGACY_REFERENCE", "Sessão legada ausente.");
      const originalSession = normalizeSession(snapshotValue<CashCountingSession>(original));
      assertDepositCountSessionAccess(context, originalSession);
      return { outcome: "existing_legacy" as const, record: legacy.legacyRecord!, session: originalSession, capabilities: depositCountCapabilities() };
    }
    if (legacy.draft && (!input.adoptDraft || input.adoptDraft.closureId !== legacy.draft.closureId
      || input.adoptDraft.lineId !== legacy.draft.lineId || input.adoptDraft.fingerprint !== legacy.draft.fingerprint
      || input.countedCashCents !== legacy.draft.countedCashCents || !legacy.draft.countedAt)) {
      countingFailure("DRAFT_ADOPTION_REQUIRED", "Há rascunho humano anterior. Confirme sua adoção explícita sem alterar autoria.");
    }
    if (input.adoptDraft && !legacy.draft) countingFailure("DRAFT_CHANGED", "O rascunho informado não é uma contagem humana atual.");
    const year = Number(input.refDate.slice(0, 4)), month = Number(input.refDate.slice(5, 7));
    await assertOpenCashCountingSessionScope(transaction, { sessionId, workspaceId: context.workspace_id, kioskId: input.kioskId, year, month,
      actor, canManageOthers: canManageCashCountingSessionsOfOthers(context) });
    const policyDoc = await transaction.get(financialDbAdmin.collection("cashDepositPeriodPolicies").doc(cashDepositPeriodPolicyId(context.workspace_id, year, month)));
    const policy = cashDepositPolicyFromDocument(policyDoc.data()), now = new Date().toISOString();
    const record: CashCountingSessionOperator = { id: key, countKey: key, ...scope, sessionId, source: "manual_deposit", version: 1,
      operatorNamespace: PDV_OPERATOR_NAMESPACE, operatorName: identity.name, kioskName: catalog.unit.name,
      closureId: legacy.closureId, closureDate: input.refDate, year, month, countedCashCents: input.countedCashCents,
      countedBy: legacy.draft?.countedBy ?? actor.userId, countedAt: legacy.draft?.countedAt ?? now,
      depositEligibleCents: policy === "dre_only" ? 0 : input.countedCashCents, depositPolicy: policy,
      finalizedAt: now, finalizedBy: actor.userId, ...(input.adoptDraft ? { adoptedDraft: input.adoptDraft } : {}) };
    const claim: CountingClaim = { ...scope, operatorNamespace: PDV_OPERATOR_NAMESPACE, sessionId, sessionOperatorId: key, source: "manual_deposit", version: 1, state: "active" };
    const next = addManualCountToSession(session, record, now);
    const audit = sessionAudit({ workspaceId: context.workspace_id, sessionId, action: "manual_count_registered", actor, now,
      metadata: { recordId: key, version: 1, countedCashCents: input.countedCashCents, adoptedDraft: !!legacy.draft } });
    transaction.create(existing.ref, claim);
    transaction.create(sessionRef.collection(SESSION_OPERATORS).doc(key), record);
    transaction.set(sessionRef, next);
    transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(audit.id), audit);
    return { outcome: "registered" as const, record, session: next, capabilities: depositCountCapabilities() };
  });
}

export async function correctManualDepositCount(sessionId: string, id: string, body: unknown, context: ServerUserContext) {
  requireDepositCountWrites();
  const parsed = correctDepositCountSchema.safeParse(body);
  if (!parsed.success) countingFailure("INPUT_INVALID", "Informe versão, valor e motivo da correção.", "VALIDATION");
  const input = parsed.data!, actor = cashClosureActor(context);
  return financialDbAdmin.runTransaction(async transaction => {
    const sessionRef = financialDbAdmin.collection(SESSIONS).doc(sessionId), sessionSnapshot = await transaction.get(sessionRef);
    if (!sessionSnapshot.exists) countingFailure("SESSION_NOT_FOUND", "Sessão não encontrada.", "NOT_FOUND");
    const session = normalizeSession(snapshotValue<CashCountingSession>(sessionSnapshot));
    assertDepositCountSessionAccess(context, session);
    for (const kioskId of session.kioskIds) assertCashClosureAccess(context, "reopen", kioskId);
    const ref = sessionRef.collection(SESSION_OPERATORS).doc(id), snapshot = await transaction.get(ref), row = snapshot.data() as CashCountingSessionOperator | undefined;
    if (!row || row.source !== "manual_deposit" || !row.refDate || !row.countKey) countingFailure("SOURCE_INVALID", "A correção exige uma contagem independente identificada.");
    const source = await readIndependentCount(transaction, { workspaceId: context.workspace_id, kioskId: row!.kioskId, refDate: row!.refDate!, operatorId: row!.operatorId }, context, "approve", true);
    if (!source.record || source.record.id !== id || source.record.sessionId !== sessionId || source.claim!.version !== input.expectedVersion) countingFailure("VERSION_CONFLICT", "A versão da contagem mudou. Atualize antes de corrigir.");
    const historical = await transaction.get(financialDbAdmin.collection(DEPOSIT_BATCHES).where("workspaceId", "==", context.workspace_id).where("countingSessionId", "==", sessionId).limit(101));
    if (historical.size > 100 || historical.docs.some(doc => !session.batchIds.includes(doc.id))) countingFailure("FINANCIAL_HISTORY", "Histórico de composição incompleto ou fora do limite; confira antes de corrigir.");
    for (const batch of historical.docs) {
      const bills = await transaction.get(financialDbAdmin.collection("interCobrancas").where("workspaceId", "==", context.workspace_id).where("batchId", "==", batch.id).limit(1));
      if (!bills.empty) countingFailure("ISSUED_HISTORY", "Já houve emissão para esta composição. A correção financeira exige tratamento próprio.");
    }
    const now = new Date().toISOString();
    const detached = await prepareCashCountingSessionOperatorDetachment(transaction, { sessionId, sessionOperatorId: id, closureId: row!.closureId,
      operatorId: row!.operatorId, workspaceId: context.workspace_id, actor, authorizationContext: context, now });
    const policyDoc = await transaction.get(financialDbAdmin.collection("cashDepositPeriodPolicies").doc(cashDepositPeriodPolicyId(context.workspace_id, row!.year, row!.month)));
    const policy = cashDepositPolicyFromDocument(policyDoc.data(), row!.depositPolicy);
    const revised: CashCountingSessionOperator = { ...row!, version: input.expectedVersion + 1, countedCashCents: input.countedCashCents,
      countedBy: actor.userId, countedAt: now, depositPolicy: policy, depositEligibleCents: policy === "dre_only" ? 0 : input.countedCashCents };
    const uncomposed = { ...session, ...detached.sessionUpdate, denominations: [], denominationTotalCents: 0, noteTotalCents: 0, coinTotalCents: 0,
      coinPendingExchangeCents: 0, coinExchangedCents: 0, coinReturnedToTillCents: 0, denominationsConfirmedAt: null, denominationsConfirmedBy: null };
    const next = addManualCountToSession(uncomposed, revised, now);
    const audit = sessionAudit({ workspaceId: context.workspace_id, sessionId, action: "manual_count_corrected", actor, now,
      metadata: { recordId: id, expectedVersion: input.expectedVersion, version: revised.version, reason: input.reason,
        previous: { countedCashCents: row!.countedCashCents, countedBy: row!.countedBy, countedAt: row!.countedAt }, countedCashCents: revised.countedCashCents } });
    for (const item of detached.compositionItemRefs) transaction.delete(item);
    for (const batch of detached.compositionBatchRefs) transaction.delete(batch);
    for (const lock of detached.locks) transaction.set(lock.ref, lock.value);
    transaction.set(ref, revised); transaction.set(source.ref, { ...source.claim!, version: revised.version });
    transaction.set(sessionRef, next); transaction.set(financialDbAdmin.collection(SESSION_AUDIT).doc(audit.id), audit);
    return { record: revised, session: next, capabilities: depositCountCapabilities() };
  });
}

export async function lookupDepositCount(scope: { workspaceId: string; kioskId: string; refDate: string; operatorId: string }, context: ServerUserContext) {
  assertCashClosureAccess(context, "approve", scope.kioskId);
  if (scope.workspaceId !== context.workspace_id) countingFailure("SCOPE", "Consulta fora do workspace.", "AUTHORIZATION");
  return financialDbAdmin.runTransaction(async transaction => {
    const key = await readCountingClaim(transaction, scope);
    if (key.claim?.source === "manual_deposit") {
      const session = await transaction.get(financialDbAdmin.collection(SESSIONS).doc(key.claim.sessionId!));
      if (!session.exists) countingFailure("CLAIM_INVALID", "Sessão original ausente.");
      assertDepositCountSessionAccess(context, normalizeSession(snapshotValue<CashCountingSession>(session)), "view");
      const value = await readIndependentCount(transaction, scope, context);
      return { state: "counted" as const, record: value.record, key: key.ref.id };
    }
    const legacy = await inspectLegacyDepositSource(transaction, scope, context, "view");
    if (legacy.legacyRecord) {
      const session = await transaction.get(financialDbAdmin.collection(SESSIONS).doc(legacy.legacyRecord.sessionId));
      if (!session.exists) countingFailure("LEGACY_REFERENCE", "Sessão original ausente.");
      assertDepositCountSessionAccess(context, normalizeSession(snapshotValue<CashCountingSession>(session)), "view");
      return { state: "legacy_approval" as const, record: legacy.legacyRecord };
    }
    if (key.claim || legacy.financiallyBound) return { state: "legacy_bound" as const, reasonCode: "REVIEW_EXISTING_FINANCIAL_LINK" as const };
    if (legacy.draft) return { state: "human_draft" as const, draft: legacy.draft };
    return { state: "available" as const };
  });
}

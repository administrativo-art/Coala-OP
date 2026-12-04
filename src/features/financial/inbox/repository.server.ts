import { AggregateField, FieldPath } from "firebase-admin/firestore";

import {
  FINANCIAL_INBOX_STAGES,
  FINANCIAL_INBOX_STAGE_STATUSES,
  FINANCIAL_INBOX_IDENTIFIED_STATUSES,
  FINANCIAL_INBOX_WORK_STATUSES,
  financialInboxStageForStatus,
  isFinancialInboxBulkDiscardEligible,
  matchesFinancialInboxSearch,
} from "./presentation";
import {
  financialInboxSearchLookupToken,
  FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
  FINANCIAL_INBOX_SEARCH_STATE_ID,
} from "./search-index";
import type {
  FinancialInboxMessage,
  FinancialInboxFinancialState,
  FinancialInboxResolutionKind,
  FinancialInboxStage,
  FinancialInboxStatus,
  FinancialInboxSummary,
  FinancialInboxView,
} from "./types";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { serializeFinancialValue } from "@/features/financial/lib/server-access";
import { AppError } from "@/lib/observability";
import {
  discardedFinancialInboxResolution,
  financialInboxResolutionMigrationComplete,
  FINANCIAL_INBOX_RESOLUTION_STATE_ID,
  FINANCIAL_INBOX_RESOLUTION_VERSION,
  pendingFinancialInboxResolution,
  resolutionForDisplay,
  restoredFinancialInboxResolution,
} from "./resolution-contract";
import type { BankPaymentRequest } from "../payment-requests/types";
import { currentExpenseBoletoTarget } from "./existing-expense-boleto";
import { financialInboxExpensePaymentTarget, hasReciprocalInboxStatementEvidence } from "./payment-evidence.server";
import { hasInboxReminderStatementMatch, readInboxReminderPayment } from "./settled-reminder.server";
import { financialInboxArchiveEligibility } from "./archive-policy";
import { financialInboxManualArchivePlan, FINANCIAL_INBOX_RETENTION_POLICY_VERSION } from "./retention-policy";
import { classificationWithPaymentSnapshot } from "./payment-snapshot";

const COLLECTION = "financialInboxMessages";
const SEARCH_SCAN_LIMIT = 500;
const SUMMARY_FALLBACK_LIMIT = 500;
// Cada abertura, troca de aba ou filtro lê no máximo pageSize + 1 mensagens
// (26 no cliente atual), além dos agregados já existentes. Não há polling.
// A busca sem índice mantém o fallback legado limitado a 501 documentos.
const ACTIVE_STATUSES: FinancialInboxStatus[] = [
  "pending_review", "document_pending", "suggestion_available", "under_review", "identified", "linked",
  "awaiting_authorization", "payment_failed", "scheduled", "awaiting_statement", "reconciled", "divergent", "ignored", "error",
];
const FILTER_STATUSES = new Set<FinancialInboxStatus>([...ACTIVE_STATUSES, "archived"]);
const RESOLUTION_KINDS = new Set<FinancialInboxResolutionKind>([
  "new_charge", "reminder", "duplicate", "forecast_confirmation", "non_financial",
]);
const FINANCIAL_STATES = new Set<FinancialInboxFinancialState>([
  "forecast", "open", "payment_prepared", "scheduled", "reconciled",
]);

export class FinancialInboxReviewError extends Error {
  constructor(readonly code: "EMPTY_SELECTION" | "NOT_FOUND" | "STATE_CONFLICT") {
    super(code === "EMPTY_SELECTION"
      ? "Selecione ao menos uma mensagem."
      : code === "NOT_FOUND"
        ? "Mensagem financeira não encontrada."
        : "A cobrança não pode ser descartada ou reaberta neste estado.");
    this.name = "FinancialInboxReviewError";
  }
}

function encodeCursor(receivedAt: string, id: string) {
  return Buffer.from(JSON.stringify([receivedAt, id]), "utf8").toString("base64url");
}

function decodeCursor(value: string | null) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2 || parsed.some((entry) => typeof entry !== "string")) return null;
    return { receivedAt: parsed[0] as string, id: parsed[1] as string };
  } catch {
    return null;
  }
}

function encodeSearchCursor(key: string, offset: number) {
  return Buffer.from(JSON.stringify(["search", key, offset]), "utf8").toString("base64url");
}

function decodeSearchCursor(value: string | null, key: string) {
  if (!value) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    return Array.isArray(parsed)
      && parsed[0] === "search"
      && parsed[1] === key
      && Number.isInteger(parsed[2])
      && parsed[2] >= 0
      ? Number(parsed[2])
      : 0;
  } catch {
    return 0;
  }
}

function stageFrom(value: string | null | undefined): FinancialInboxStage | null {
  return FINANCIAL_INBOX_STAGES.includes(value as FinancialInboxStage) ? value as FinancialInboxStage : null;
}

function viewFrom(value: string | null | undefined): FinancialInboxView {
  return value === "identified" || value === "noise" || value === "discarded" ? value : "work";
}

function resolutionKindFrom(value: string | null | undefined): FinancialInboxResolutionKind | null {
  return RESOLUTION_KINDS.has(value as FinancialInboxResolutionKind) ? value as FinancialInboxResolutionKind : null;
}

function financialStateFrom(value: string | null | undefined): FinancialInboxFinancialState | null {
  return FINANCIAL_STATES.has(value as FinancialInboxFinancialState) ? value as FinancialInboxFinancialState : null;
}

function scopedInboxQuery(params: {
  workspaceId: string;
  status: FinancialInboxStatus | null;
  stage: FinancialInboxStage | null;
  view: FinancialInboxView;
  resolutionKind: FinancialInboxResolutionKind | null;
  financialState: FinancialInboxFinancialState | null;
}) {
  let query: FirebaseFirestore.Query = financialDbAdmin.collection(COLLECTION).where("workspaceId", "==", params.workspaceId);
  if (params.status) query = query.where("status", "==", params.status);
  else if (params.view === "noise" || params.view === "discarded") {
    query = query.where("status", "==", "ignored")
      .where("resolution.mode", "==", params.view === "noise" ? "automatic" : "manual");
  }
  else if (params.resolutionKind) {
    query = query
      .where("resolution.status", "==", "identified")
      .where("resolution.kind", "==", params.resolutionKind);
  } else if (params.financialState) {
    query = query
      .where("resolution.status", "==", "identified")
      .where("resolution.financialState", "==", params.financialState);
  } else if (params.stage) query = query.where("status", "in", FINANCIAL_INBOX_STAGE_STATUSES[params.stage]);
  else query = query.where("status", "in", params.view === "identified"
    ? FINANCIAL_INBOX_IDENTIFIED_STATUSES
    : FINANCIAL_INBOX_WORK_STATUSES);
  return query;
}

async function summarizeFinancialInboxFromDocuments(workspaceId: string): Promise<FinancialInboxSummary> {
  const snapshot = await financialDbAdmin.collection(COLLECTION)
    .where("workspaceId", "==", workspaceId)
    .where("status", "in", [...ACTIVE_STATUSES, "archived"])
    .limit(SUMMARY_FALLBACK_LIMIT + 1)
    .get();
  if (snapshot.size > SUMMARY_FALLBACK_LIMIT) {
    throw new Error("FINANCIAL_INBOX_SUMMARY_FALLBACK_LIMIT_EXCEEDED");
  }
  const stages = Object.fromEntries(FINANCIAL_INBOX_STAGES.map((stage) => [
    stage,
    { count: 0, amountCents: 0 },
  ])) as FinancialInboxSummary["stages"];
  snapshot.docs.forEach((document) => {
    const status = document.get("status") as FinancialInboxStatus;
    if (!FILTER_STATUSES.has(status)) return;
    const stage = financialInboxStageForStatus(status);
    stages[stage].count += 1;
    stages[stage].amountCents += Number(document.get("classification.amountCents") || 0);
  });
  const total = FINANCIAL_INBOX_STAGES.filter((stage) => stage !== "archive").reduce((result, stage) => ({
    count: result.count + stages[stage].count,
    amountCents: result.amountCents + stages[stage].amountCents,
  }), { count: 0, amountCents: 0 });
  return { total, stages, generatedAt: new Date().toISOString() };
}

function isMissingFirestoreIndex(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && Number(error.code) === 9;
}

async function summarizeFinancialInbox(workspaceId: string): Promise<FinancialInboxSummary> {
  try {
    const entries = await Promise.all(FINANCIAL_INBOX_STAGES.map(async (stage) => {
      const snapshot = await financialDbAdmin.collection(COLLECTION)
        .where("workspaceId", "==", workspaceId)
        .where("status", "in", FINANCIAL_INBOX_STAGE_STATUSES[stage])
        .aggregate({
          count: AggregateField.count(),
          amountCents: AggregateField.sum("classification.amountCents"),
        })
        .get();
      const data = snapshot.data();
      return [stage, {
        count: Number(data.count || 0),
        amountCents: Number(data.amountCents || 0),
      }] as const;
    }));
    const stages = Object.fromEntries(entries) as FinancialInboxSummary["stages"];
    const total = entries.filter(([stage]) => stage !== "archive").reduce((result, [, value]) => ({
      count: result.count + value.count,
      amountCents: result.amountCents + value.amountCents,
    }), { count: 0, amountCents: 0 });
    return { total, stages, generatedAt: new Date().toISOString() };
  } catch (error) {
    if (!isMissingFirestoreIndex(error)) throw error;
    return summarizeFinancialInboxFromDocuments(workspaceId);
  }
}

async function financialInboxSearchIndexReady() {
  const snapshot = await financialDbAdmin.collection("financialSystemState").doc(FINANCIAL_INBOX_SEARCH_STATE_ID).get();
  return snapshot.exists
    && snapshot.get("version") === FINANCIAL_INBOX_SEARCH_INDEX_VERSION
    && snapshot.get("complete") === true;
}

async function listIndexedFinancialInboxSearch(params: {
  query: FirebaseFirestore.Query;
  search: string;
  pageSize: number;
  cursor: string | null;
}) {
  const lookupToken = financialInboxSearchLookupToken(params.search);
  if (!lookupToken) return { messages: [], nextCursor: null, searchTruncated: false, searchIndexed: true };
  const baseQuery = params.query
    .where("searchTerms", "array-contains", lookupToken)
    .orderBy("receivedAt", "desc")
    .orderBy(FieldPath.documentId(), "desc");
  let scanCursor = decodeCursor(params.cursor);
  let scanned = 0;
  let reachedEnd = false;
  const matches: Array<{ document: FirebaseFirestore.QueryDocumentSnapshot; message: FinancialInboxMessage }> = [];
  while (matches.length <= params.pageSize && scanned < SEARCH_SCAN_LIMIT) {
    const candidateLimit = Math.min(100, SEARCH_SCAN_LIMIT - scanned);
    let candidateQuery = baseQuery.limit(candidateLimit);
    if (scanCursor) candidateQuery = candidateQuery.startAfter(scanCursor.receivedAt, scanCursor.id);
    const snapshot = await candidateQuery.get();
    if (snapshot.empty) {
      reachedEnd = true;
      break;
    }
    for (const document of snapshot.docs) {
      scanCursor = { receivedAt: String(document.get("receivedAt")), id: document.id };
      scanned += 1;
      const message = {
        id: document.id,
        ...serializeFinancialValue(document.data()) as Omit<FinancialInboxMessage, "id">,
      };
      if (matchesFinancialInboxSearch(message, params.search)) matches.push({ document, message });
      if (matches.length > params.pageSize || scanned >= SEARCH_SCAN_LIMIT) break;
    }
    if (matches.length > params.pageSize || scanned >= SEARCH_SCAN_LIMIT) break;
    if (snapshot.size < candidateLimit) {
      reachedEnd = true;
      break;
    }
  }
  const visible = matches.slice(0, params.pageSize);
  const lastVisible = visible.at(-1)?.document;
  const hasMore = matches.length > params.pageSize || !reachedEnd;
  const nextCursor = hasMore
    ? lastVisible
      ? encodeCursor(String(lastVisible.get("receivedAt")), lastVisible.id)
      : scanCursor
        ? encodeCursor(scanCursor.receivedAt, scanCursor.id)
        : null
    : null;
  return {
    messages: visible.map((match) => match.message),
    nextCursor,
    searchTruncated: false,
    searchIndexed: true,
  };
}

export async function listFinancialInboxMessages(params: {
  workspaceId: string;
  view?: string | null;
  status?: string | null;
  stage?: string | null;
  resolutionKind?: string | null;
  financialState?: string | null;
  search?: string | null;
  limit?: number;
  cursor?: string | null;
}) {
  const pageSize = Math.max(1, Math.min(50, params.limit || 25));
  const status = params.status && FILTER_STATUSES.has(params.status as FinancialInboxStatus)
    ? params.status as FinancialInboxStatus
    : null;
  const view = viewFrom(params.view);
  if (view === "noise" || view === "discarded") {
    const migration = await financialDbAdmin.collection("financialSystemState")
      .doc(FINANCIAL_INBOX_RESOLUTION_STATE_ID).get();
    if (!financialInboxResolutionMigrationComplete(migration.data())) {
      const anyLegacyData = await financialDbAdmin.collection(COLLECTION).limit(1).get();
      if (!anyLegacyData.empty) {
        throw new AppError({
          code: "FINANCIAL_INBOX_RESOLUTION_MIGRATION_REQUIRED",
          kind: "CONFLICT",
          safeMessage: "A visão de ruídos aguarda a migração dos registros antigos; execute a manutenção até concluí-la.",
        });
      }
    }
  }
  const stage = status || view === "noise" || view === "discarded" ? null : stageFrom(params.stage);
  const resolutionKind = status || stage || view === "noise" || view === "discarded" ? null : resolutionKindFrom(params.resolutionKind);
  const financialState = status || stage || resolutionKind || view === "noise" || view === "discarded"
    ? null : financialStateFrom(params.financialState);
  const search = String(params.search ?? "").trim().slice(0, 120);
  const summaryPromise = summarizeFinancialInbox(params.workspaceId);
  let query = scopedInboxQuery({
    workspaceId: params.workspaceId,
    status,
    stage,
    view,
    resolutionKind,
    financialState,
  });
  if (search) {
    const indexReady = await financialInboxSearchIndexReady().catch(() => false);
    if (indexReady) {
      try {
        const indexed = await listIndexedFinancialInboxSearch({ query, search, pageSize, cursor: params.cursor ?? null });
        return {
          ...indexed,
          messages: await enrichFinancialInboxMessages(indexed.messages),
          summary: await summaryPromise,
        };
      } catch {
        // Durante a construção inicial do índice composto, a busca limitada
        // continua disponível até o Firestore liberar o índice novo.
      }
    }
    query = query.orderBy("receivedAt", "desc").orderBy(FieldPath.documentId(), "desc");
    const snapshot = await query.limit(SEARCH_SCAN_LIMIT + 1).get();
    const searchKey = `${view}:${stage ?? status ?? resolutionKind ?? financialState ?? "all"}:${search.toLocaleLowerCase("pt-BR")}`;
    const offset = decodeSearchCursor(params.cursor ?? null, searchKey);
    const matched = snapshot.docs.slice(0, SEARCH_SCAN_LIMIT)
      .map((document) => ({
        id: document.id,
        ...serializeFinancialValue(document.data()) as Omit<FinancialInboxMessage, "id">,
      }))
      .filter((message) => matchesFinancialInboxSearch(message, search));
    const messages = await enrichFinancialInboxMessages(matched.slice(offset, offset + pageSize));
    const nextOffset = offset + messages.length;
    return {
      messages,
      nextCursor: nextOffset < matched.length ? encodeSearchCursor(searchKey, nextOffset) : null,
      searchTruncated: snapshot.size > SEARCH_SCAN_LIMIT,
      searchIndexed: false,
      summary: await summaryPromise,
    };
  }
  query = query.orderBy("receivedAt", "desc").orderBy(FieldPath.documentId(), "desc");
  const cursor = decodeCursor(params.cursor ?? null);
  if (cursor) query = query.startAfter(cursor.receivedAt, cursor.id);
  const snapshot = await query.limit(pageSize + 1).get();
  const hasMore = snapshot.size > pageSize;
  const documents = snapshot.docs.slice(0, pageSize);
  const last = documents.at(-1);
  return {
    messages: await enrichFinancialInboxMessages(documents.map((document) => ({
      id: document.id,
      ...serializeFinancialValue(document.data()) as Omit<FinancialInboxMessage, "id">,
    }))),
    nextCursor: hasMore && last ? encodeCursor(String(last.get("receivedAt")), last.id) : null,
    searchTruncated: false,
    searchIndexed: null,
    summary: await summaryPromise,
  };
}

export async function getFinancialInboxMessage(id: string) {
  const snapshot = await financialDbAdmin.collection(COLLECTION).doc(id).get();
  if (!snapshot.exists) throw new Error("Mensagem financeira não encontrada.");
  const [message] = await enrichFinancialInboxMessages([{
    id: snapshot.id,
    ...snapshot.data(),
  } as FinancialInboxMessage]);
  return message!;
}

async function enrichFinancialInboxMessages(messages: FinancialInboxMessage[]) {
  function publicMessage(message: FinancialInboxMessage): FinancialInboxMessage {
    const { rawArchiveOperation: _operation, documentAnalysisOperation: _analysis, ...safe } = message;
    return { ...safe, attachments: message.attachments.map((file) => {
      if (!file.destination) return file;
      const { deletedStoragePath: _path, storageGeneration: _generation, ...destination } = file.destination;
      return { ...file, destination };
    }) } as FinancialInboxMessage;
  }
  const paymentIds = [...new Set(messages
    .map((message) => String(message.paymentRequestId ?? "").trim())
    .filter((id) => id && !id.includes("/")))];
  if (!paymentIds.length) return messages.map(publicMessage);
  const snapshots = await financialDbAdmin.getAll(
    ...paymentIds.map((id) => financialDbAdmin.collection("bankPaymentRequests").doc(id)),
  );
  const payments = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
  return messages.map((message) => {
    const paymentId = String(message.paymentRequestId ?? "").trim();
    const payment = paymentId ? payments.get(paymentId) : null;
    if (!payment?.exists || payment.get("workspaceId") !== message.workspaceId) return publicMessage(message);
    return publicMessage({
      ...message,
      classification: classificationWithPaymentSnapshot(message.classification, payment.data() ?? {}),
    });
  });
}

export async function reviewFinancialInboxMessage(params: {
  id: string;
  status: "pending_review" | "ignored";
  workspaceId: string;
  actorId: string;
  actorEmail?: string | null;
}) {
  await reviewFinancialInboxMessages({ ...params, ids: [params.id] });
  return getFinancialInboxMessage(params.id);
}

export async function restoreArchivedFinancialInboxMessage(params: {
  id: string;
  workspaceId: string;
  actorId: string;
  actorEmail?: string | null;
}) {
  const reference = financialDbAdmin.collection(COLLECTION).doc(params.id);
  const now = new Date().toISOString();
  await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists || snapshot.get("workspaceId") !== params.workspaceId) {
      throw new FinancialInboxReviewError("NOT_FOUND");
    }
    if (snapshot.get("status") !== "archived" || !["ignored", "identified", "reconciled"].includes(snapshot.get("archivedFromStatus"))) {
      throw new FinancialInboxReviewError("STATE_CONFLICT");
    }
    const restoredStatus = snapshot.get("archivedFromStatus") as "ignored" | "identified" | "reconciled";
    const message = { id: snapshot.id, ...snapshot.data() } as FinancialInboxMessage;
    transaction.set(reference, {
      status: restoredStatus,
      resolution: restoredFinancialInboxResolution(message, restoredStatus),
      resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
      archivedAt: null,
      archivedBy: null,
      archivedFromStatus: null,
      retentionClass: null,
      purgeEligibleAt: null,
      retentionPolicyVersion: null,
      updatedAt: now,
    }, { merge: true });
    transaction.create(reference.collection("events").doc(), {
      type: "MESSAGE_RESTORED_FROM_ARCHIVE",
      at: now,
      actorId: params.actorId,
      actorEmail: params.actorEmail ?? null,
      restoredStatus,
    });
  });
  return getFinancialInboxMessage(params.id);
}

export async function reviewFinancialInboxMessages(params: {
  ids: string[];
  status: "pending_review" | "ignored";
  workspaceId: string;
  actorId: string;
  actorEmail?: string | null;
}) {
  const ids = [...new Set(params.ids)].slice(0, 50);
  if (ids.length === 0) throw new FinancialInboxReviewError("EMPTY_SELECTION");
  const references = ids.map((id) => financialDbAdmin.collection(COLLECTION).doc(id));
  const eventReferences = references.map((reference) => reference.collection("events").doc());
  const now = new Date().toISOString();
  await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(...references);
    snapshots.forEach((snapshot) => {
      if (!snapshot.exists || snapshot.get("workspaceId") !== params.workspaceId) {
        throw new FinancialInboxReviewError("NOT_FOUND");
      }
      if (params.status === "ignored" && !isFinancialInboxBulkDiscardEligible({
        status: snapshot.get("status") as FinancialInboxStatus,
        linkedExpenseId: snapshot.get("linkedExpenseId") || null,
        paymentRequestId: snapshot.get("paymentRequestId") || null,
      })) {
        throw new FinancialInboxReviewError("STATE_CONFLICT");
      }
      if (params.status === "pending_review" && snapshot.get("status") !== "ignored") {
        throw new FinancialInboxReviewError("STATE_CONFLICT");
      }
    });
    snapshots.forEach((snapshot, index) => {
      transaction.set(references[index], {
        status: params.status,
        resolution: params.status === "ignored"
          ? discardedFinancialInboxResolution({
              mode: "manual",
              at: now,
              by: params.actorId,
              reasons: ["mensagem descartada após revisão"],
            })
          : pendingFinancialInboxResolution(),
        resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
        reviewedAt: now,
        reviewedBy: params.actorId,
        updatedAt: now,
      }, { merge: true });
      transaction.create(eventReferences[index], {
        type: params.status === "ignored" ? "MESSAGE_IGNORED" : "MESSAGE_REOPENED",
        at: now,
        actorId: params.actorId,
        actorEmail: params.actorEmail ?? null,
        batchSize: ids.length,
      });
    });
  });
  return { updated: ids.length };
}

export async function archiveSelectedFinancialInboxMessages(params: {
  ids: string[];
  workspaceId: string;
  actorId: string;
  actorEmail?: string | null;
}) {
  const ids = [...new Set(params.ids)];
  if (ids.length === 0 || ids.length > 50) throw new FinancialInboxReviewError("EMPTY_SELECTION");
  const references = ids.map((id) => financialDbAdmin.collection(COLLECTION).doc(id));
  const now = new Date();
  const at = now.toISOString();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(...references);
    if (snapshots.some((snapshot) => !snapshot.exists || snapshot.get("workspaceId") !== params.workspaceId)) {
      throw new FinancialInboxReviewError("NOT_FOUND");
    }
    const messages = snapshots.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }) as FinancialInboxMessage);
    const obligationIds = [...new Set(messages.filter((message) => message.status !== "archived")
      .map((message) => message.obligationId).filter((id): id is string => Boolean(id)))];
    const expenseIds = [...new Set(messages.filter((message) => message.status !== "archived")
      .map((message) => message.linkedExpenseId || (message.resolution?.targetType === "expense"
        ? message.resolution.targetId : null)).filter((id): id is string => Boolean(id)))];
    const obligationSnapshots = obligationIds.length
      ? await transaction.getAll(...obligationIds.map((id) => financialDbAdmin.collection("financialObligations").doc(id)))
      : [];
    const expenseSnapshots = expenseIds.length
      ? await transaction.getAll(...expenseIds.map((id) => financialDbAdmin.collection("expenses").doc(id)))
      : [];
    const obligations = new Map(obligationSnapshots.map((snapshot) => [snapshot.id, snapshot]));
    const expenses = new Map(expenseSnapshots.map((snapshot) => [snapshot.id, snapshot]));
    const paymentIdByMessage = new Map(messages.map((message) => {
      const expenseId = message.linkedExpenseId || (message.resolution?.targetType === "expense"
        ? message.resolution.targetId : null);
      const expense = expenseId ? expenses.get(expenseId)?.data() : null;
      const installmentNumber = message.linkedExpenseInstallmentNumber ?? message.resolution?.installmentNumber ?? null;
      const inboxTarget = expense ? financialInboxExpensePaymentTarget(expense, installmentNumber) : null;
      const paymentId = message.paymentRequestId
        || String((inboxTarget ? inboxTarget.requestId : expense?.paymentRequestId) ?? "").trim()
        || null;
      return [message.id, paymentId] as const;
    }));
    const paymentIds = [...new Set([...paymentIdByMessage.values()].filter((id): id is string => Boolean(id)))];
    const paymentSnapshots = paymentIds.length
      ? await transaction.getAll(...paymentIds.map((id) => financialDbAdmin.collection("bankPaymentRequests").doc(id)))
      : [];
    const payments = new Map(paymentSnapshots.map((snapshot) => [snapshot.id, snapshot]));
    const decisions = await Promise.all(messages.map(async (message) => {
      const paymentId = paymentIdByMessage.get(message.id) ?? null;
      const payment = paymentId ? payments.get(paymentId) : null;
      const obligation = message.obligationId ? obligations.get(message.obligationId) : null;
      const expenseId = message.linkedExpenseId || (message.resolution?.targetType === "expense"
        ? message.resolution.targetId : null);
      const expense = expenseId ? expenses.get(expenseId) : null;
      const settlementSummary = expense?.get("settlementSummary") as Record<string, unknown> | undefined;
      const expenseData = expense?.data();
      const direct = payment?.get("sourceType") === "expense_boleto";
      const installmentNumber = message.linkedExpenseInstallmentNumber ?? message.resolution?.installmentNumber ?? null;
      const target = direct && expenseData ? currentExpenseBoletoTarget(expenseData, installmentNumber) : null;
      const directStatementMatch = Boolean(payment?.exists && expenseData && target
        && await hasReciprocalInboxStatementEvidence({
          transaction, request: { ...payment.data(), id: payment.id } as BankPaymentRequest,
          expense: expenseData, target, installment: installmentNumber != null,
        }));
      const inboxPayment = !direct && (!paymentId || payment?.get("sourceType") === "financial_inbox")
        && expenseId && expenseData && message.status !== "archived"
        ? await readInboxReminderPayment({
          transaction, workspaceId: message.workspaceId, expenseId, expense: expenseData,
          installmentNumber, legacyReminders: message.linkedProvisionId ? undefined : [message],
        }) : null;
      if (inboxPayment?.kind === "blocked" || inboxPayment?.kind === "invalid"
        || (inboxPayment?.kind === "matched" && paymentId && inboxPayment.request.id !== paymentId)) {
        return { eligible: false, reasonCode: "EXPENSE_LINK_CONFLICT" };
      }
      const installments: FirebaseFirestore.DocumentData[] = Array.isArray(expenseData?.installments) ? expenseData.installments : [];
      const installmentDeclaresInbox = installments.some((installment, index) => (
        Number(installment.number ?? index + 1) === (installmentNumber ?? (installments.length === 1 ? 1 : null))
        && Boolean(installment.financialInboxMessageId)
      ));
      const inboxOrigin = Boolean(expenseData?.financialInboxMessageId || installmentDeclaresInbox
        || expenseData?.originModule === "financial_inbox" || message.paymentRequestSourceType === "financial_inbox");
      const currentInboxPayment = inboxPayment?.kind === "matched" ? inboxPayment : null;
      const request = currentInboxPayment?.request
        ?? (payment?.exists ? { ...payment.data(), id: payment.id } as BankPaymentRequest : null);
      const reciprocalStatementMatch = directStatementMatch
        || Boolean(currentInboxPayment && hasInboxReminderStatementMatch(currentInboxPayment, message.id));
      return financialInboxArchiveEligibility(message, {
        reciprocalStatementMatch,
        inboxOrigin: inboxOrigin && !direct,
        paymentRequestId: request?.id ?? null,
        paymentRequestStatus: request?.status ?? null,
        paymentWorkspaceId: request?.workspaceId ?? null,
        paymentInterRequestId: request?.interRequestId ?? null,
        paymentStatementStatus: request?.statementReconciliationStatus ?? null,
        paymentSourceType: request?.sourceType ?? null,
        paymentSourceId: request?.sourceId ?? null,
        paymentExpenseId: request?.expenseId ?? null,
        obligationStatus: obligation?.exists ? String(obligation.get("status") ?? "") : null,
        obligationSourceId: obligation?.exists ? String(obligation.get("sourceId") ?? "") : null,
        expenseId: expense?.exists ? expense.id : null,
        expenseWorkspaceId: expense?.exists ? String(expense.get("workspaceId") ?? "") : null,
        expenseStatus: expense?.exists ? String(expense.get("status") ?? "") : null,
        expenseInboxMessageId: expense?.exists ? String(expense.get("financialInboxMessageId") ?? "") : null,
        expenseObligationId: expense?.exists ? String(expense.get("obligationId") ?? "") : null,
        expenseReconciliationStatus: expense?.exists
          ? String(settlementSummary?.reconciliationStatus ?? "") : null,
        expensePaymentRequestId: direct ? target?.paymentRequestId ?? null
          : currentInboxPayment?.request.id ?? (expense?.exists ? String(expense.get("paymentRequestId") ?? "") : null),
      });
    }));
    if (decisions.some((decision) => !decision.eligible)) throw new FinancialInboxReviewError("STATE_CONFLICT");
    let archived = 0;
    messages.forEach((message, index) => {
      if (message.status === "archived") return;
      const plan = financialInboxManualArchivePlan(message, now);
      const resolution = resolutionForDisplay(message);
      transaction.set(references[index], {
        status: "archived",
        resolution: { ...resolution, status: "archived" },
        resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
        archivedAt: at,
        archivedBy: params.actorId,
        archivedFromStatus: plan.archivedFromStatus,
        retentionClass: plan.retentionClass,
        purgeEligibleAt: plan.purgeEligibleAt,
        retentionPolicyVersion: FINANCIAL_INBOX_RETENTION_POLICY_VERSION,
        updatedAt: at,
      }, { merge: true });
      transaction.create(references[index].collection("events").doc(), {
        type: "MESSAGE_ARCHIVED_BY_REVIEW",
        at,
        actorId: params.actorId,
        actorEmail: params.actorEmail ?? null,
        previousStatus: message.status,
        reasonCode: decisions[index].reasonCode,
        policyVersion: FINANCIAL_INBOX_RETENTION_POLICY_VERSION,
      });
      archived += 1;
    });
    return { archived, alreadyArchived: messages.length - archived };
  });
}

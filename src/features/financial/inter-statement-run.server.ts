import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { InterApiError } from "@/lib/integrations/inter/error";
import { interStatementTransactionDocumentId } from "@/lib/integrations/inter/statements.server";
import { summarizeStatementReviews, type ReviewSample } from "./inter-statement-review.server";

type Status = "updated" | "updating" | "partial" | "outdated";
export type StatementRange = { startDate: string; endDate: string };
export type InterCreditWindow = {
  id: string;
  range: StatementRange;
  phase: "reading" | "applying";
  recoveryCursor?: string | null;
  sealedAttemptId?: string;
};
export type StatementCounts = {
  received: number;
  inserted: number;
  alreadyRegistered: number;
  updated: number;
  pendingReview: number;
  failed: number;
};
type Diagnostic = {
  reason: string;
  retryable: boolean;
  retryNotBefore?: number;
};
type Attempt = {
  accountId: string;
  id: string;
  startedAt: number;
  range: StatementRange;
  number: number;
  previousStatus: Status | null;
  pendingRanges: StatementRange[];
  lastObservedThrough: string | null;
  creditValidation?: InterCreditWindow;
};

const RETRY_DELAYS = [60_000, 180_000, 300_000];
const LEASE_MS = 360_000; // Maior que o limite de execução de 300 segundos da rota.
const states = () => financialDbAdmin.collection("integrationState");
export function interStatementStateId(accountId: string) {
  return `inter-statement-${interStatementTransactionDocumentId(accountId, "state")}`;
}

export const interStatementStateRef = (accountId: string) => states().doc(interStatementStateId(accountId));
const state = interStatementStateRef;

export function readInterCreditWindow(snapshot: FirebaseFirestore.DocumentSnapshot): InterCreditWindow | null {
  const value = snapshot.get("creditValidation");
  if (value === undefined || value === null) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (typeof value.id !== "string" || !/^[a-f0-9-]{36}$/.test(value.id)
    || (value.phase !== "reading" && value.phase !== "applying")
    || typeof value.range?.startDate !== "string" || typeof value.range?.endDate !== "string"
    || !iso.test(value.range.startDate) || !iso.test(value.range.endDate) || value.range.startDate > value.range.endDate
    || (value.recoveryCursor !== undefined && value.recoveryCursor !== null
      && (typeof value.recoveryCursor !== "string" || !/^[a-zA-Z0-9_-]{1,240}$/.test(value.recoveryCursor)))
    || (value.sealedAttemptId !== undefined && (typeof value.sealedAttemptId !== "string" || !/^[a-f0-9-]{36}$/.test(value.sealedAttemptId)))) {
    throw new Error("A janela de validação das decisões do Inter está inconsistente.");
  }
  return value as InterCreditWindow;
}
const history = (id: string) => financialDbAdmin.collection("interStatementSyncRuns").doc(id);

export function statementLocalDate(now: number) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Belem", dateStyle: "short" }).format(now);
}

function shiftDay(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function interStatementRetryAt(attempt: number, failedAt: number, retryNotBefore = 0) {
  const delay = RETRY_DELAYS[attempt - 1];
  return delay === undefined ? null : Math.max(failedAt + delay, retryNotBefore);
}

export function completeStatementCounts(counts: StatementCounts) {
  return counts.received === counts.inserted + counts.alreadyRegistered + counts.updated + counts.pendingReview + counts.failed;
}

export function statementFailure(error: unknown): Diagnostic {
  if (error instanceof InterApiError) {
    const status = error.statusCode;
    const reason = error.code === "INTER_CERTIFICATE_EXPIRED" ? "certificate_expired"
      : error.operation === "certificate-validation" ? "certificate_invalid"
        : error.code === "INTER_STATEMENT_PAGINATION_INCOMPLETE" ? "incomplete_pagination"
          : error.code === "INTER_STATEMENT_TIMEOUT" ? "inter_timeout"
            : status === 429 ? "inter_rate_limited"
              : status === 401 || status === 403 || (error.operation === "oauth-token" && !error.retryable)
                ? "inter_authentication" : error.retryable ? "inter_unavailable" : "inter_request_rejected";
    return {
      reason, retryable: error.retryable,
      ...(error.retryNotBefore ? { retryNotBefore: error.retryNotBefore } : {}),
    };
  }
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return { reason: "coala_internal", retryable: [4, 8, 10, 13, 14].includes(Number(code)) };
}

function scheduledSlot(now: number) {
  // Belém usa UTC−3. Subtrair o deslocamento mantém a regra original 06h–23h.
  const local = new Date(now - 3 * 60 * 60_000);
  const minutes = local.getUTCMinutes();
  if (local.getUTCHours() < 6 || minutes % 15 !== 0) return null;
  return Math.floor(now / 900_000);
}

function combineRanges(ranges: StatementRange[]) {
  const sorted = [...ranges].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const merged: StatementRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (!last || range.startDate > shiftDay(last.endDate, 1)) merged.push({ ...range });
    else if (range.endDate > last.endDate) last.endDate = range.endDate;
  }
  return merged;
}

function withoutRange(ranges: StatementRange[], complete: StatementRange) {
  return ranges.flatMap((range) => {
    if (range.startDate > complete.endDate || range.endDate < complete.startDate) return [range];
    const rest: StatementRange[] = [];
    if (range.startDate < complete.startDate) rest.push({ startDate: range.startDate, endDate: shiftDay(complete.startDate, -1) });
    if (range.endDate > complete.endDate) rest.push({ startDate: shiftDay(complete.endDate, 1), endDate: range.endDate });
    return rest;
  });
}

function rangeThrough(startDate: string, endDate: string) {
  const maximumEnd = shiftDay(startDate, 89);
  return { startDate, endDate: maximumEnd < endDate ? maximumEnd : endDate };
}

export async function beginStatementAttempt(
  accountId: string, scheduler: boolean, now = Date.now(), scheduledAt = now, trackCreditValidation = false,
) {
  const slot = scheduledSlot(scheduledAt);
  if (scheduler && (!Number.isFinite(scheduledAt) || slot === null || slot !== Math.floor(now / 900_000))) return null;
  return financialDbAdmin.runTransaction(async (transaction): Promise<Attempt | null> => {
    const stateRef = state(accountId);
    const snapshot = await transaction.get(stateRef);
    const data = snapshot.data() || {};
    const active = data.activeAttempt as Attempt | undefined;
    if (active) {
      const expiredAt = active.startedAt + LEASE_MS;
      if (now < expiredAt) return null;
      const nextRetryAt = interStatementRetryAt(active.number, expiredAt);
      const diagnostic = { reason: "coala_timeout", retryable: true };
      transaction.set(history(active.id), {
        status: "outdated", completedAt: Timestamp.fromMillis(expiredAt), durationMs: LEASE_MS,
        diagnostic, nextRetryAt, event: nextRetryAt ? "retry_scheduled" : "retry_exhausted",
      }, { merge: true });
      transaction.update(stateRef, {
        activeAttempt: null, status: "outdated", reviewSample: null, pendingRanges: active.pendingRanges, retryRange: active.range,
        retryAttempt: active.number, nextRetryAt, lastDiagnostic: diagnostic,
      });
      return null;
    }

    const retryAt = typeof data.nextRetryAt === "number" ? data.nextRetryAt : null;
    if (retryAt !== null && now < retryAt) return null;
    if (scheduler && slot !== null && slot <= data.lastScheduledSlot) return null;
    const today = statementLocalDate(now);
    const pending = (data.pendingRanges || []) as StatementRange[];
    const lastObservedThrough = typeof data.lastObservedThrough === "string" ? data.lastObservedThrough : null;

    const legacy = !snapshot.exists ? await transaction.get(states().doc("inter-statement")) : null;
    const legacyTime = legacy?.get("accountId") === accountId ? legacy.get("lastSuccessfulSyncAt") : null;
    const legacyMark = legacyTime instanceof Timestamp ? statementLocalDate(legacyTime.toMillis()) : null;
    const overlap = lastObservedThrough || legacyMark;
    const month = `${today.slice(0, 7)}-01`;
    const overlapStart = overlap ? shiftDay(overlap, -3) : month;
    const regularStart = overlapStart < month ? overlapStart : month;
    const lastPendingDay = pending.at(-1)?.endDate;
    const knownThrough = lastPendingDay && (!lastObservedThrough || lastPendingDay > lastObservedThrough)
      ? lastPendingDay : lastObservedThrough;
    const newlyDue = !knownThrough ? [{ startDate: regularStart, endDate: today }]
      : knownThrough < today ? [{ startDate: shiftDay(knownThrough, 1), endDate: today }] : [];
    const due = combineRanges([...pending, ...newlyDue]);
    const earliest = due[0];
    const recentStart = earliest && earliest.startDate < regularStart ? earliest.startDate : regularStart;
    const fitsToday = earliest && today <= shiftDay(earliest.startDate, 89);
    const historical = due.filter((range) => range.startDate < month);
    // Keep cycling through pending historical windows even when the first one
    // cannot be cleared. Proved periods are removed from the queue, so the
    // cursor moves to the next pending period or wraps when it reaches the end.
    const cursor = typeof data.recoveryCursor === "string" ? data.recoveryCursor : "";
    const afterCursor = historical.find((range) => range.endDate >= cursor && cursor < month);
    const historicalWindow = afterCursor ?? historical[0];
    const kind = retryAt !== null && data.retryRange ? "retry"
      : !fitsToday && historicalWindow && data.lastAttemptKind !== "recovery" ? "recovery" : "regular";
    const recoverValidation = trackCreditValidation ? readInterCreditWindow(snapshot) : null;
    const range: StatementRange = recoverValidation ? recoverValidation.range : kind === "retry" ? data.retryRange
      : kind === "recovery" && historicalWindow
        ? rangeThrough(afterCursor && cursor > historicalWindow.startDate ? cursor : historicalWindow.startDate,
          historicalWindow.endDate < month ? historicalWindow.endDate : shiftDay(month, -1))
        : rangeThrough(fitsToday || !due.length ? recentStart : month, today);
    const id = randomUUID();
    const creditValidation = trackCreditValidation ? recoverValidation ?? { id, range, phase: "reading" as const } : null;
    const attempt: Attempt = {
      accountId, id, startedAt: now, ...(creditValidation ? { creditValidation } : {}),
      number: retryAt !== null ? Number(data.retryAttempt || 0) + 1 : 1,
      range, pendingRanges: combineRanges([...due, range]),
      lastObservedThrough, previousStatus: data.status ?? null,
    };
    transaction.set(stateRef, {
      provider: "inter", accountId, status: "updating", activeAttempt: attempt,
      pendingRanges: attempt.pendingRanges, retryRange: range, nextRetryAt: null,
      lastAttemptAt: Timestamp.fromMillis(now),
      ...(creditValidation ? { creditValidation } : {}),
      ...(!recoverValidation && kind !== "retry" ? { lastAttemptKind: kind } : {}),
      ...(!recoverValidation && kind === "recovery" ? { recoveryCursor: shiftDay(range.endDate, 1) } : {}),
      ...(scheduler && slot !== null ? { lastScheduledSlot: slot } : {}),
    }, { merge: true });
    transaction.create(history(attempt.id), {
      provider: "inter", accountId, ...range, status: "updating",
      startedAt: Timestamp.fromMillis(now), attemptNumber: attempt.number,
    });
    return attempt;
  });
}

export async function finishStatementAttempt(
  attempt: Attempt,
  counts: StatementCounts | null,
  reasons: Record<string, number>,
  diagnostic?: Diagnostic,
  now = Date.now(),
  reviews: ReviewSample[] = [],
) {
  const { startDate, endDate } = attempt.range;
  const complete = counts ? completeStatementCounts(counts) : null;
  const issue = complete === false ? { reason: "count_mismatch", retryable: false } : diagnostic;
  const integral = Boolean(complete && counts && !counts.pendingReview && !counts.failed && !issue);
  const nextRetryAt = issue?.retryable ? interStatementRetryAt(attempt.number, now, issue.retryNotBefore) : null;
  const pendingRanges = integral ? withoutRange(attempt.pendingRanges, attempt.range) : attempt.pendingRanges;
  const reconciledThrough = attempt.lastObservedThrough;
  const observedThrough = counts && (!reconciledThrough || endDate > reconciledThrough) ? endDate : reconciledThrough;
  const status = integral && !pendingRanges.length ? "updated" : counts ? "partial" : "outdated";
  const normalized = status === "updated" && (attempt.previousStatus === "outdated" || attempt.previousStatus === "partial");
  const event = normalized ? "normalized" : nextRetryAt !== null ? "retry_scheduled"
    : issue?.retryable ? "retry_exhausted" : integral && pendingRanges.length ? "catch_up_pending"
      : status === "updated" ? "completed" : status;
  const stateRef = state(attempt.accountId);
  await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(stateRef);
    if (snapshot.get("activeAttempt.id") !== attempt.id) return;
    transaction.update(stateRef, {
      activeAttempt: null, status, nextRetryAt, pendingRanges,
      reviewSample: counts && complete && counts.pendingReview
        ? summarizeStatementReviews(attempt.accountId, counts.pendingReview, reviews, snapshot.get("reviewSample"))
        : null,
      retryRange: nextRetryAt !== null ? attempt.range : null,
      retryAttempt: attempt.number, lastDiagnostic: issue ?? null, lastObservedThrough: observedThrough,
      lastRangeStart: startDate, lastRangeEnd: endDate, lastCounts: counts, lastSyncEvent: event,
      ...(status === "updated" ? { lastSuccessfulSyncAt: Timestamp.fromMillis(now), lastCompleteThrough: observedThrough } : {}),
    });
    transaction.set(history(attempt.id), {
      status, event, counts, reasons, diagnostic: issue ?? null, nextRetryAt,
      completedAt: Timestamp.fromMillis(now), durationMs: now - attempt.startedAt,
    }, { merge: true });
  });
  return { status, event, runId: attempt.id, nextRetryAt };
}

import "server-only";
import { AppError } from "@/lib/observability";
import { PdvSourceStageError, isPdvSourceStageError, pdvSourceBoundary, pdvSourceError, pdvSourceFailure, pdvSourceValidation, type PdvSourceFailure } from "@/lib/integrations/pdv-source-diagnostics";
import { reportCashSourceFailure, type CashSourceObservation } from "./source-diagnostics.server";
import { getAccessToken, fetchAllCouponsForDay, fetchPdvLegalCashConferences, fetchPdvLegalCashMovementSources, fetchPdvLegalUsers, type PdvReadLimits } from "@/lib/integrations/pdv-legal-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { buildCashClosureFromPdv } from "./build-cash-closure";
import { conferenceWindows } from "./import-snapshot";
import { closureDateFromIso, shiftClosureDate } from "./date";
import { parsePdvCashMovements } from "./pdv-cash-movements";
import { buildCashConferenceDiagnostic, hasIncompleteCashImport, officialConferenceRows, importedSourceReference, officialSourceReference, approvalSourceReference } from "./daily-conference";
import { cashConferenceDto } from "./conference-dto";
import { persistCashConferenceDiagnostic, readCashConferenceBase, upsertClosureFromPdv } from "./repository.server";
import type { CashClosureActor } from "./types";
import { assertCashClosureAccess } from "./access.server";
import { runConfirmedAppBridge, freshConfirmedAppSource, type FreshConfirmedAppSource } from "./withdrawal-classification.server";
import type { AppBridgeContinuation, AppBridgeUnitCheckpoint } from "./app-bridge-budget.server";

export const DAILY_CONFERENCE_LIMITS = { units: 50, workers: 2, durationMs: 180_000, totalBytes: 64_000_000, collection: { timeoutMs: 25_000, maxBytes: 8_000_000, maxRows: 20_000 } } as const;
export type CashConferenceProvider = {
  token(limits: PdvReadLimits): Promise<string>;
  conferences(token: string, date: string, filialId: string, limits: PdvReadLimits): Promise<unknown>;
  coupons(token: string, date: string, filialId: string, limits: PdvReadLimits): Promise<unknown[]>;
  movements(token: string, date: string, limits: PdvReadLimits): ReturnType<typeof fetchPdvLegalCashMovementSources>;
  users(token: string, limits: PdvReadLimits): Promise<Array<{ id: string; name: string }>>;
};
const officialProvider: CashConferenceProvider = {
  token: getAccessToken, conferences: fetchPdvLegalCashConferences, coupons: fetchAllCouponsForDay,
  movements: fetchPdvLegalCashMovementSources, users: fetchPdvLegalUsers,
};

/** Per invocation cache, never a global cross-workspace or polling cache. */
export function createCashConferenceCollector(provider: CashConferenceProvider = officialProvider) {
  let token: Promise<string> | null = null, users: Promise<Record<string, string>> | null = null;
  const movements = new Map<string, ReturnType<CashConferenceProvider["movements"]>>();
  const collections = new Map<string, ReturnType<typeof collect>>();
  const budget = new AbortController();
  let bytes = 0, apiCalls = 0;
  function readLimits(signal: AbortSignal, deadlineAt: number): PdvReadLimits {
    signal.throwIfAborted(); budget.signal.throwIfAborted();
    if (Date.now() >= deadlineAt) throw new PdvSourceStageError("collection", "EVIDENCE_DEADLINE");
    return { ...DAILY_CONFERENCE_LIMITS.collection, signal: AbortSignal.any([signal, budget.signal]), deadlineAt,
      onBytes: count => { bytes += count; if (bytes > DAILY_CONFERENCE_LIMITS.totalBytes) { const error = new PdvSourceStageError("collection", "BUDGET_EXCEEDED"); budget.abort(error); throw error; } } };
  }
  function access(limits: PdvReadLimits) { if (!token) { apiCalls++; token = pdvSourceBoundary("token", () => provider.token(limits), limits); } return token; }
  async function collect(filialId: string, date: string, limits: PdvReadLimits, requireNative: boolean) {
    const auth = await access(limits);
    limits.signal?.throwIfAborted(); apiCalls++;
    let officialRaw: unknown = undefined, nativeStatus: "available" | "unavailable" = "available";
    let windows: ReturnType<typeof conferenceWindows> = [];
    let openRegisterOperatorIds: string[] = [];
    try {
      officialRaw = await pdvSourceBoundary("native_fetch", () => provider.conferences(auth, date, filialId, limits), limits);
      if (Array.isArray(officialRaw) && officialRaw.length <= 500) {
        // A scoped native shift with an explicit empty end is open. An empty result proves no such thing.
        const open = (row: unknown) => !!row && typeof row === "object" && "dt_final" in row && row.dt_final === null
          && "codloja" in row && String(row.codloja) === filialId
          && "codusuario" in row && Number.isSafeInteger(row.codusuario) && Number(row.codusuario) > 0
          && "terminal_id" in row && typeof row.terminal_id === "string" && !!row.terminal_id.trim()
          && "dt_inicial" in row && typeof row.dt_inicial === "string"
          && Number.isFinite(Date.parse(row.dt_inicial)) && [date, shiftClosureDate(date, -1)].includes(closureDateFromIso(row.dt_inicial));
        const registers = officialRaw.filter(open) as Array<{ codusuario: number }>;
        openRegisterOperatorIds = [...new Set(registers.map(row => String(row.codusuario)))].sort();
        if (registers.length) officialRaw = officialRaw.filter(row => !open(row));
      }
      windows = pdvSourceValidation("native_validate", () => conferenceWindows(officialRaw, filialId, date));
    } catch (error) {
      if (requireNative) throw error;
      limits.signal?.throwIfAborted();
      if (limits.deadlineAt !== undefined && Date.now() >= limits.deadlineAt) throw error;
      nativeStatus = "unavailable"; officialRaw = undefined;
    }
    const collectedDates = [date];
    if (windows.some(entry => closureDateFromIso(entry.window.startedAt) < date)) collectedDates.unshift(shiftClosureDate(date, -1));
    const records = await Promise.all(collectedDates.map(async day => {
      limits.signal?.throwIfAborted();
      if (!movements.has(day)) { apiCalls += 3; movements.set(day, pdvSourceBoundary("movement_validate", () => provider.movements(auth, day, limits), limits)); }
      apiCalls++;
      const [coupons, source] = await Promise.all([pdvSourceBoundary("coupons_fetch", () => provider.coupons(auth, day, filialId, limits), limits), movements.get(day)!]);
      if (coupons.length >= limits.maxRows) throw new PdvSourceStageError("coupons_fetch", "EVIDENCE_LIMIT");
      return { coupons, movements: pdvSourceValidation("movement_validate", () => parsePdvCashMovements({ ...source, date: day, filialId, strict: true })) };
    }));
    limits.signal?.throwIfAborted();
    return { officialRaw, nativeStatus, openRegisterOperatorIds, collectedDates, movementDates: collectedDates, coupons: records.flatMap(record => record.coupons), cashMovements: records.flatMap(record => record.movements) };
  }
  return {
    collect(filialId: string, date: string, signal: AbortSignal, deadlineAt: number, options: { requireNative?: boolean } = {}) {
      try {
        const limits = readLimits(signal, deadlineAt);
        const key = `${filialId}:${date}:${options.requireNative !== false}`;
        if (!collections.has(key)) collections.set(key, pdvSourceBoundary("collection", () => collect(filialId, date, limits, options.requireNative !== false), limits));
        return collections.get(key)!;
      } catch (error) { throw pdvSourceError(error, "collection", { signal, deadlineAt }); }
    },
    names(signal: AbortSignal, deadlineAt: number) {
      try {
        const limits = readLimits(signal, deadlineAt);
        return users ??= access(limits).then(auth => { apiCalls++; return pdvSourceBoundary("users_fetch", () => provider.users(auth, limits), limits); }).then(rows => Object.fromEntries(rows.map(row => [row.id, row.name])));
      } catch (error) { throw pdvSourceError(error, "collection", { signal, deadlineAt }); }
    },
    stats: () => ({ bytes, apiCalls }),
    release(filialId: string, date: string) { collections.delete(`${filialId}:${date}:true`); collections.delete(`${filialId}:${date}:false`); },
  };
}

function classifyPdvAttempt(failure: PdvSourceFailure) {
  if (["EVIDENCE_DEADLINE", "CANCELLED", "BUDGET_EXCEEDED"].includes(failure.reasonCode))
    return { status: "deferred" as const, pendingReason: "INVOCATION_LIMIT" };
  if (failure.stage.endsWith("_validate") || /_INCOMPLETE$|_INVALID$|_BAD_JSON$/.test(failure.reasonCode)
    || failure.reasonCode === "EVIDENCE_LIMIT" || failure.reasonCode === "BAD_JSON")
    return { status: "partial" as const, pendingReason: "SOURCE_INCOMPLETE" };
  return { status: "failed" as const, pendingReason: "PDV_UNAVAILABLE" };
}

export type CashConferenceUnit = { id: string; name: string; pdvFilialId: string };
type Collector = ReturnType<typeof createCashConferenceCollector>;

/** One collection, one candidate. Existing imports are never resynced just to diagnose them. */
export async function observeCashConference(input: {
  workspaceId: string; unit: CashConferenceUnit; date: string; actor?: CashClosureActor; context?: ServerUserContext;
  collector?: Collector; createIfMissing?: boolean; recoverIncomplete?: boolean; signal?: AbortSignal; deadlineAt?: number; observation?: CashSourceObservation;
}) {
  const observedAt = new Date().toISOString();
  const deadlineAt = input.deadlineAt ?? Date.now() + 150_000;
  const signal = AbortSignal.any([AbortSignal.timeout(Math.max(1, deadlineAt - Date.now())), ...(input.signal ? [input.signal] : [])]);
  const collector = input.collector ?? createCashConferenceCollector();
  const id = `${input.unit.id}_${input.date}`;
  let base = await readCashConferenceBase(id);
  if (!base && !input.createIfMissing) throw new Error("Fechamento não encontrado.");
  if (base && (base.closure.workspaceId !== input.workspaceId || base.closure.pdvFilialId !== input.unit.pdvFilialId || base.closure.kioskId !== input.unit.id || base.closure.date !== input.date)) throw new Error("Escopo de diagnóstico inválido.");
  if (input.context) {
    if (input.context.workspace_id !== input.workspaceId) throw new Error("Diagnóstico fora do workspace.");
    assertCashClosureAccess(input.context, "resync", input.unit.id);
  }
  let collection: Awaited<ReturnType<Collector["collect"]>>;
  try { collection = await collector.collect(input.unit.pdvFilialId, input.date, signal, deadlineAt); }
  catch (error) {
    const failure = pdvSourceFailure(error, "collection", { signal, deadlineAt });
    if (!base) throw new PdvSourceStageError(failure.stage, failure.reasonCode);
    const dto = cashConferenceDto(base.closure, base.lines, base.diagnostic, base.operators);
    const eventId = reportCashSourceFailure(failure, { workspaceId: input.workspaceId, closureId: id }, input.observation);
    return { status: "source_unavailable" as const, dto,
      attempt: { state: "failed" as const, attemptedAt: new Date().toISOString(), code: "SOURCE_UNAVAILABLE", ...failure, eventId } };
  }
  // Names are not fetched for read-only diagnostics. Provider IDs are explicit,
  // never treated as employee/account identity or inferred from a display name.
  const operatorNameById = input.createIfMissing && (!base || base.closure.status === "sync_error") ? await collector.names(signal, deadlineAt) : {};
  const candidate = buildCashClosureFromPdv(collection.coupons, { workspaceId: input.workspaceId, kioskId: input.unit.id, kioskName: input.unit.name,
    pdvFilialId: input.unit.pdvFilialId, date: input.date, operatorNameById, cashMovements: collection.cashMovements,
    nativeConferences: collection.officialRaw, collectedDates: collection.collectedDates, movementDates: collection.movementDates });
  const official = officialConferenceRows(collection.officialRaw, candidate);
  const inputGap = collection.openRegisterOperatorIds.length ? "REGISTER_OPEN"
    : !official.length ? "OFFICIAL_CONFERENCE_MISSING"
    : candidate.source.integrityWarnings.length || candidate.importSnapshot?.limitations.length
      || candidate.importSnapshot?.windows.some(window => !window.complete)
      || candidate.lines.some(line => !official.some(row => row.window.operatorId === line.operatorId && row.channel === line.channel))
      ? "SOURCE_INCOMPLETE" : null;
  const recoverableBase = base && input.recoverIncomplete && hasIncompleteCashImport(base.closure, base.lines,
    new Set(base.operators.filter(operator => operator.status === "approved").map(operator => operator.operatorId)));
  signal.throwIfAborted();
  if (!base || (recoverableBase && !inputGap)) {
    if (!input.actor) throw new Error("Fonte oficial inválida ou limitada; dia vazio não confirmado.");
    await upsertClosureFromPdv(candidate, input.actor, { createOnly: !input.recoverIncomplete || !!inputGap, recoverIncomplete: input.recoverIncomplete && !inputGap, nativeConferences: collection.officialRaw, observedAt, openRegisterOperatorIds: collection.openRegisterOperatorIds });
    base = await readCashConferenceBase(id);
  }
  if (!base) throw new Error("Fechamento não encontrado após importação.");
  const diagnostic = buildCashConferenceDiagnostic({ ...base, officialRaw: collection.officialRaw, candidate, observedAt: new Date().toISOString() });
  const result = await persistCashConferenceDiagnostic({ id, scope: { workspaceId: input.workspaceId, kioskId: input.unit.id, filialId: input.unit.pdvFilialId, date: input.date },
    context: input.context, actor: input.actor ?? { userId: input.context!.decoded.uid, userName: input.context!.decoded.email ?? input.context!.decoded.uid },
    expectedBinding: importedSourceReference(base.closure, base.lines).binding, expectedOfficialBinding: officialSourceReference(base.lines), expectedApprovalBinding: approvalSourceReference(base.closure, base.operators),
    previousDiagnostic: base.diagnostic?.fingerprint ?? null, diagnostic });
  const latest = await readCashConferenceBase(id);
  if (!latest) throw new Error("Fechamento removido durante diagnóstico.");
  const persistedGap = input.recoverIncomplete && hasIncompleteCashImport(latest.closure, latest.lines,
    new Set(latest.operators.filter(operator => operator.status === "approved").map(operator => operator.operatorId)));
  return { status: result.status, inputGap: inputGap ?? (persistedGap ? "PERSISTED_IMPORT_INCOMPLETE" : null),
    openRegisterOperatorIds: collection.openRegisterOperatorIds, dto: cashConferenceDto(latest.closure, latest.lines, latest.diagnostic, latest.operators),
    attempt: { state: result.status === "superseded" ? "superseded" as const : "completed" as const, attemptedAt: new Date().toISOString() } };
}

/** Bounded D−1 runner, grouped by filial to reuse the same fetched records. */
export async function runDailyCashConferences(input: {
  workspaceId: string; date: string; units: CashConferenceUnit[]; collector?: Collector; now?: () => number; signal?: AbortSignal;
  recoverIncomplete?: boolean; deadlineAt?: number;
  onError?: (unit: CashConferenceUnit, error: unknown) => string; observation?: Omit<CashSourceObservation, "source">;
  bridgeContinuation?: AppBridgeContinuation; bridgeCheckpoints?: Record<string, AppBridgeUnitCheckpoint>; onBridgeState?: (state: Awaited<ReturnType<typeof runConfirmedAppBridge>>) => void;
}) {
  if (input.units.length > DAILY_CONFERENCE_LIMITS.units) throw new Error("Limite diário de unidades excedido.");
  const collector = input.collector ?? createCashConferenceCollector(), now = input.now ?? Date.now;
  const started = now(), deadlineAt = Math.min(input.deadlineAt ?? Infinity, Date.now() + DAILY_CONFERENCE_LIMITS.durationMs);
  const signal = AbortSignal.any([AbortSignal.timeout(Math.max(1, deadlineAt - Date.now())), ...(input.signal ? [input.signal] : [])]);
  const groups = [...new Set(input.units.map(unit => unit.pdvFilialId))].map(filial => ({ filial, units: input.units.filter(unit => unit.pdvFilialId === filial) }));
  const results: Array<{ kioskId: string; status: "success" | "failed" | "superseded" | "deferred" | "partial"; pendingReason?: string; openRegisterOperatorIds?: string[]; bridgeCheckpoint?: AppBridgeUnitCheckpoint; state?: string; eventId?: string; stage?: PdvSourceFailure["stage"]; reasonCode?: PdvSourceFailure["reasonCode"];
    appPreLinks?: Awaited<ReturnType<typeof runConfirmedAppBridge>>["results"][number] }> = [];
  const fresh = new Map<string, FreshConfirmedAppSource>();
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(DAILY_CONFERENCE_LIMITS.workers, groups.length) }, async () => {
    while (cursor < groups.length) {
      const group = groups[cursor++];
      for (const unit of group.units) {
        if (signal.aborted || now() - started >= DAILY_CONFERENCE_LIMITS.durationMs) { results.push({ kioskId: unit.id, status: "deferred", pendingReason: "INVOCATION_LIMIT" }); continue; }
        try {
          const result = await observeCashConference({ workspaceId: input.workspaceId, unit, date: input.date, collector, createIfMissing: true, recoverIncomplete: input.recoverIncomplete, signal, deadlineAt,
            actor: { userId: "system:cash-closure-daily-sync", userName: "Job diário de fechamento" }, observation: { ...input.observation, source: "job" } });
          if (result.status === "source_unavailable") {
            results.push({ kioskId: unit.id, ...classifyPdvAttempt(result.attempt), eventId: result.attempt.eventId, stage: result.attempt.stage, reasonCode: result.attempt.reasonCode });
          } else {
            results.push({ kioskId: unit.id, status: result.status === "superseded" ? "superseded" : result.inputGap ? "partial" : "success",
              ...(result.inputGap ? { pendingReason: result.inputGap } : {}),
              ...(result.openRegisterOperatorIds.length ? { openRegisterOperatorIds: result.openRegisterOperatorIds } : {}), ...(result.dto.diagnostic?.state ? { state: result.dto.diagnostic.state } : {}) });
            // Same invocation cache: no extra PDV request and no financial refresh.
            try {
              if (result.inputGap || result.status === "superseded") continue;
              const collected = await collector.collect(unit.pdvFilialId, input.date, signal, deadlineAt);
              fresh.set(unit.id, freshConfirmedAppSource(buildCashClosureFromPdv(collected.coupons, { workspaceId: input.workspaceId,
                kioskId: unit.id, kioskName: unit.name, pdvFilialId: unit.pdvFilialId, date: input.date, cashMovements: collected.cashMovements,
                collectedDates: collected.collectedDates, movementDates: collected.movementDates, nativeConferences: collected.officialRaw })));
            } catch { /* Incomplete identity/coverage defers the bridge, never settles from cache. */ }
          }
        } catch (error) {
          if (isPdvSourceStageError(error)) {
            const failure = pdvSourceFailure(error, "collection");
            const eventId = reportCashSourceFailure(failure, { workspaceId: input.workspaceId, closureId: `${unit.id}_${input.date}` }, { ...input.observation, source: "job" });
            results.push({ kioskId: unit.id, ...classifyPdvAttempt(failure), eventId, ...failure });
          } else results.push({ kioskId: unit.id, status: "failed", pendingReason: "COALA_INTERNAL", ...(input.onError ? { eventId: input.onError(unit, new AppError({ code: "CASH_CONFERENCE_UNIT_FAILED", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível concluir a conferência desta unidade." })) } : {}) });
        }

      }
      collector.release(group.filial, input.date);
    }
  }));
  const bridge = await runConfirmedAppBridge({ workspaceId: input.workspaceId, date: input.date,
    units: input.units.map(unit => ({ id: unit.id, fresh: fresh.get(unit.id) })), deadlineAt, continuation: input.bridgeContinuation, checkpoints: input.bridgeCheckpoints });
  input.onBridgeState?.(bridge);
  for (const row of results) {
    const linked = bridge.results.find(item => item.kioskId === row.kioskId); if (!linked) continue;
    row.appPreLinks = linked;
    if (row.status === "success" && linked.state !== "complete") {
      row.status = input.recoverIncomplete ? "partial" : linked.state === "deferred" ? "deferred" : "failed";
      if (input.recoverIncomplete) row.pendingReason = "COALA_APP_BRIDGE_PENDING";
    }
    const checkpoint = bridge.checkpoints[row.kioskId];
    if (input.recoverIncomplete && checkpoint) row.bridgeCheckpoint = checkpoint;
  }
  return results.sort((a, b) => a.kioskId.localeCompare(b.kioskId));
}

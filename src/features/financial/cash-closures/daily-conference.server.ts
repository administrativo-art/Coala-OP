import "server-only";
import { getAccessToken, fetchAllCouponsForDay, fetchPdvLegalCashConferences, fetchPdvLegalCashMovementSources, fetchPdvLegalUsers, type PdvReadLimits } from "@/lib/integrations/pdv-legal-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { buildCashClosureFromPdv } from "./build-cash-closure";
import { conferenceWindows } from "./import-snapshot";
import { closureDateFromIso, shiftClosureDate } from "./date";
import { parsePdvCashMovements } from "./pdv-cash-movements";
import { buildCashConferenceDiagnostic, importedSourceReference } from "./daily-conference";
import { cashConferenceDto } from "./conference-dto";
import { persistCashConferenceDiagnostic, readCashConferenceBase, upsertClosureFromPdv } from "./repository.server";
import type { CashClosureActor } from "./types";
import { assertCashClosureAccess } from "./access.server";

export const DAILY_CONFERENCE_LIMITS = { units: 50, workers: 2, durationMs: 180_000, collection: { timeoutMs: 25_000, maxBytes: 8_000_000, maxRows: 20_000 } } as const;
export type CashConferenceProvider = {
  token(): Promise<string>;
  conferences(token: string, date: string, filialId: string): Promise<unknown>;
  coupons(token: string, date: string, filialId: string): Promise<unknown[]>;
  movements(token: string, date: string): ReturnType<typeof fetchPdvLegalCashMovementSources>;
  users(token: string): Promise<Array<{ id: string; name: string }>>;
};
const limits: PdvReadLimits = DAILY_CONFERENCE_LIMITS.collection;
const officialProvider: CashConferenceProvider = {
  token: () => getAccessToken(limits),
  conferences: (token, date, filial) => fetchPdvLegalCashConferences(token, date, filial, limits),
  coupons: (token, date, filial) => fetchAllCouponsForDay(token, date, filial, limits),
  movements: (token, date) => fetchPdvLegalCashMovementSources(token, date, limits),
  users: token => fetchPdvLegalUsers(token, limits),
};

/** Per invocation cache, never a global cross-workspace or polling cache. */
export function createCashConferenceCollector(provider: CashConferenceProvider = officialProvider) {
  let token: Promise<string> | null = null, users: Promise<Record<string, string>> | null = null;
  const movements = new Map<string, ReturnType<CashConferenceProvider["movements"]>>();
  const collections = new Map<string, ReturnType<typeof collect>>();
  const access = () => token ??= provider.token();
  async function collect(filialId: string, date: string) {
    const auth = await access();
    const officialRaw = await provider.conferences(auth, date, filialId);
    let windows: ReturnType<typeof conferenceWindows> = [], validNative = true;
    try { windows = conferenceWindows(officialRaw, filialId, date); } catch { validNative = false; }
    const collectedDates = [date];
    if (windows.some(entry => closureDateFromIso(entry.window.startedAt) < date)) collectedDates.unshift(shiftClosureDate(date, -1));
    const records = await Promise.all(collectedDates.map(async day => {
      if (!movements.has(day)) movements.set(day, provider.movements(auth, day));
      const [coupons, source] = await Promise.all([provider.coupons(auth, day, filialId), movements.get(day)!]);
      return { coupons, movements: parsePdvCashMovements({ ...source, date: day, filialId }) };
    }));
    return { officialRaw, validNative, collectedDates, coupons: records.flatMap(record => record.coupons), cashMovements: records.flatMap(record => record.movements) };
  }
  return {
    collect(filialId: string, date: string) {
      const key = `${filialId}:${date}`;
      if (!collections.has(key)) collections.set(key, collect(filialId, date));
      return collections.get(key)!;
    },
    names() { return users ??= access().then(auth => provider.users(auth)).then(rows => Object.fromEntries(rows.map(row => [row.id, row.name]))); },
    release(filialId: string, date: string) { collections.delete(`${filialId}:${date}`); },
  };
}

export type CashConferenceUnit = { id: string; name: string; pdvFilialId: string };
type Collector = ReturnType<typeof createCashConferenceCollector>;

/** One collection, one candidate. Existing imports are never resynced just to diagnose them. */
export async function observeCashConference(input: {
  workspaceId: string; unit: CashConferenceUnit; date: string; actor?: CashClosureActor; context?: ServerUserContext;
  collector?: Collector; createIfMissing?: boolean;
}) {
  const collector = input.collector ?? createCashConferenceCollector();
  const id = `${input.unit.id}_${input.date}`;
  let base = await readCashConferenceBase(id);
  if (!base && !input.createIfMissing) throw new Error("Fechamento não encontrado.");
  if (base && (base.closure.workspaceId !== input.workspaceId || base.closure.pdvFilialId !== input.unit.pdvFilialId)) throw new Error("Escopo de diagnóstico inválido.");
  if (input.context) {
    if (input.context.workspace_id !== input.workspaceId) throw new Error("Diagnóstico fora do workspace.");
    assertCashClosureAccess(input.context, "resync", input.unit.id);
  }
  const collection = await collector.collect(input.unit.pdvFilialId, input.date);
  // Names are not fetched for read-only diagnostics. Provider IDs are explicit,
  // never treated as employee/account identity or inferred from a display name.
  const operatorNameById = input.createIfMissing && !base ? await collector.names() : {};
  const candidate = buildCashClosureFromPdv(collection.coupons, { workspaceId: input.workspaceId, kioskId: input.unit.id, kioskName: input.unit.name,
    pdvFilialId: input.unit.pdvFilialId, date: input.date, operatorNameById, cashMovements: collection.cashMovements,
    nativeConferences: collection.officialRaw, collectedDates: collection.collectedDates });
  if (!base) {
    if (!collection.validNative || !input.actor) throw new Error("Fonte oficial inválida ou limitada; dia vazio não confirmado.");
    await upsertClosureFromPdv(candidate, input.actor, { createOnly: true, nativeConferences: collection.officialRaw });
    base = await readCashConferenceBase(id);
  }
  if (!base) throw new Error("Fechamento não encontrado após importação.");
  const scope = { workspaceId: input.workspaceId, kioskId: input.unit.id, filialId: input.unit.pdvFilialId, date: input.date };
  for (let attempt = 0; attempt < 2; attempt++) {
    const diagnostic = buildCashConferenceDiagnostic({ ...base, officialRaw: collection.officialRaw, candidate, observedAt: new Date().toISOString() });
    const result = await persistCashConferenceDiagnostic({ id, scope, context: input.context,
      expectedBinding: importedSourceReference(base.closure, base.lines).binding,
      previousDiagnostic: base.closure.conferenceDiagnostic?.fingerprint ?? null, diagnostic });
    const latest = await readCashConferenceBase(id);
    if (!latest) throw new Error("Fechamento removido durante diagnóstico.");
    if (result.status !== "superseded" || attempt === 1) return { status: result.status, dto: cashConferenceDto(latest.closure, latest.lines) };
    base = latest;
  }
  throw new Error("Diagnóstico superado.");
}

/** Bounded D−1 runner, grouped by filial to reuse the same fetched records. */
export async function runDailyCashConferences(input: {
  workspaceId: string; date: string; units: CashConferenceUnit[]; collector?: Collector; now?: () => number;
  onError?: (unit: CashConferenceUnit, error: unknown) => string;
}) {
  if (input.units.length > DAILY_CONFERENCE_LIMITS.units) throw new Error("Limite diário de unidades excedido.");
  const collector = input.collector ?? createCashConferenceCollector(), now = input.now ?? Date.now;
  const deadline = now() + DAILY_CONFERENCE_LIMITS.durationMs;
  const groups = [...new Set(input.units.map(unit => unit.pdvFilialId))].map(filial => ({ filial, units: input.units.filter(unit => unit.pdvFilialId === filial) }));
  const results: Array<{ kioskId: string; status: "success" | "failed" | "superseded" | "deferred"; state?: string; eventId?: string }> = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(DAILY_CONFERENCE_LIMITS.workers, groups.length) }, async () => {
    while (cursor < groups.length) {
      const group = groups[cursor++];
      for (const unit of group.units) {
        if (now() >= deadline) { results.push({ kioskId: unit.id, status: "deferred" }); continue; }
        try {
          const result = await observeCashConference({ workspaceId: input.workspaceId, unit, date: input.date, collector, createIfMissing: true,
            actor: { userId: "system:cash-closure-daily-sync", userName: "Job diário de fechamento" } });
          results.push({ kioskId: unit.id, status: result.status === "superseded" ? "superseded" : "success", state: result.dto.diagnostic?.state });
        } catch (error) { results.push({ kioskId: unit.id, status: "failed", ...(input.onError ? { eventId: input.onError(unit, error) } : {}) }); }
      }
      collector.release(group.filial, input.date);
    }
  }));
  return results.sort((a, b) => a.kioskId.localeCompare(b.kioskId));
}

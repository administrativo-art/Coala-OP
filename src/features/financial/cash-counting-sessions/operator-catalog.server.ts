import "server-only";
import { dbAdmin as db } from "@/lib/firebase-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { getAccessToken, fetchPdvLegalUsers, fetchPdvLegalCashConferences, fetchAllCouponsForDay, type PdvLegalUser } from "@/lib/integrations/pdv-legal-admin";
import { closureDateFromIso, todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import { parsePdvCoupons } from "@/features/financial/cash-closures/pdv-coupon-parser";
import { operationalUnitIds } from "@/features/hr/lib/pdv-operational-unit-sync";
import { MANUAL_DEPOSIT_MIN_REF_DATE } from "./schemas";
import { AppError } from "@/lib/observability/app-error";
import { countingFailure } from "./deposit-source.server";

export const depositCountCapabilities = () => ({ registrationEnabled: process.env.COUNT_FOR_DEPOSIT_WRITES_ENABLED === "true",
  source: "manual_deposit" as const, earliestRefDate: MANUAL_DEPOSIT_MIN_REF_DATE, countsAreAuditApprovals: false, centsArePhysicalBag: true });

export async function resolveCountingKiosk(workspaceId: string, kioskId: string) {
  const row = await db.collection("kiosks").doc(kioskId).get(), data = row.data();
  if (!data || (data.workspaceId ?? WORKSPACE_ID) !== workspaceId || (!data.workspaceId && workspaceId !== WORKSPACE_ID)
    || typeof data.pdvFilialId !== "string" || !/^\d+$/.test(data.pdvFilialId.trim())) countingFailure("KIOSK_SCOPE", "Unidade sem filial PDV válida neste workspace.", "AUTHORIZATION");
  return { id: kioskId, name: String(data!.name ?? kioskId), filialId: data!.pdvFilialId.trim() as string };
}

export type CountingOperator = { operatorId: string; operatorNamespace: "pdvlegal.usuariopdv"; name: string; active: boolean | null;
  identityBasis: "provider_filial" | "explicit_active_access" | "provider_day_conference" };

/** Exact immutable identity, never name/CPF/registrationIdPdv equivalence. */
export function eligibleCountingOperators(users: PdvLegalUser[], filialId: string, linkedIds: Set<string>): CountingOperator[] {
  const counts = new Map<string, number>(); for (const user of users) counts.set(user.id, (counts.get(user.id) ?? 0) + 1);
  return users.filter(user => /^\d+$/.test(user.id) && counts.get(user.id) === 1 && user.active !== false
    && (user.filialId === filialId || user.filialId === null && linkedIds.has(user.id)))
    .map(user => ({ operatorId: user.id, operatorNamespace: "pdvlegal.usuariopdv" as const, name: user.name, active: user.active,
      identityBasis: user.filialId === filialId ? "provider_filial" as const : "explicit_active_access" as const }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.operatorId.localeCompare(b.operatorId));
}

/**
 * Who worked the filial on the date, read leniently: only identities, never money. Conference rows count when the
 * shift started or ended that day (overnight shifts); coupon operators count too, so someone who sold without
 * doing the PDV closing is still listed. Reconciliation-grade validation (ambiguity, overlaps) must not lock a date out.
 */
export function dayOperatorIdsFromProvider(conferences: unknown, coupons: unknown, filialId: string, date: string) {
  const ids = new Set<string>();
  if (Array.isArray(conferences)) for (const row of conferences) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    if (String(item.codloja) !== filialId || !Number.isSafeInteger(item.codusuario) || (item.codusuario as number) <= 0) continue;
    const days = [item.dt_inicial, item.dt_final].filter((value): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)).map(value => closureDateFromIso(value));
    if (days.includes(date)) ids.add(String(item.codusuario));
  }
  if (coupons !== undefined) for (const coupon of parsePdvCoupons(coupons).coupons) if (coupon.operatorId && /^\d+$/.test(coupon.operatorId)) ids.add(coupon.operatorId);
  return [...ids];
}

/** Day rule: only operators that worked (closing or coupons) at this unit's filial on the bag date, never the whole unit roster. */
export function operatorsWhoClosedCashOnDay(users: PdvLegalUser[], dayOperatorIds: Iterable<string>): CountingOperator[] {
  const wanted = new Set(dayOperatorIds), counts = new Map<string, number>();
  for (const user of users) counts.set(user.id, (counts.get(user.id) ?? 0) + 1);
  return users.filter(user => /^\d+$/.test(user.id) && counts.get(user.id) === 1 && wanted.has(user.id))
    .map(user => ({ operatorId: user.id, operatorNamespace: "pdvlegal.usuariopdv" as const, name: user.name, active: user.active,
      identityBasis: "provider_day_conference" as const }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.operatorId.localeCompare(b.operatorId));
}

/** No HR registration/first-unit fallback: only stored exact-unit access or the exact kiosk map key. */
export function explicitCountingOperatorIds(data: Record<string, unknown>, kioskId: string, operationalId: string, filialId: string) {
  if (data.isActive === false || data.pdvAccessEnabled === false || !operationalUnitIds(data).includes(operationalId)) return [];
  const ids = new Set<string>();
  if (Array.isArray(data.pdvAccesses)) for (const value of data.pdvAccesses) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    if (row.unitId === operationalId && row.status === "active" && (!row.filialId || row.filialId === filialId)
      && typeof row.externalUserId === "string" && /^\d+$/.test(row.externalUserId)) ids.add(row.externalUserId);
  }
  if (data.pdvOperatorIds && typeof data.pdvOperatorIds === "object" && !Array.isArray(data.pdvOperatorIds)) {
    const value = (data.pdvOperatorIds as Record<string, unknown>)[kioskId];
    const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
    if (typeof id === "string" && /^\d+$/.test(id)) ids.add(id);
  }
  return [...ids];
}

/** Coupons (the heavy read) are needed only when the closings name nobody or could not be read. */
export function dayCouponsNeeded(closingsOk: boolean, closingOperatorIds: readonly string[]) { return !closingsOk || closingOperatorIds.length === 0; }
/** A day lookup is cached only when every source consulted answered, and never for today (closings are still happening). */
export function dayLookupCacheable(input: { closingsOk: boolean; couponsNeeded: boolean; couponsOk: boolean; refDate: string; today: string }) {
  return input.closingsOk && (!input.couponsNeeded || input.couponsOk) && input.refDate < input.today;
}

const DAY_CATALOG_TTL_MS = 300_000;
const dayCatalogCache = new Map<string, { at: number; value: Promise<{ users: PdvLegalUser[]; dayIds: string[]; cacheable: boolean }> }>();

/** One shared lookup per (filial, date): users and closings run in parallel, coupons only when needed, and repeat calls within five minutes reuse it. */
function loadDayOperators(filialId: string, refDate: string) {
  const key = `${filialId}|${refDate}`, now = Date.now();
  for (const [cached, entry] of dayCatalogCache) if (now - entry.at > DAY_CATALOG_TTL_MS) dayCatalogCache.delete(cached);
  const hit = dayCatalogCache.get(key);
  if (hit) return hit.value;
  const limits = { timeoutMs: 30_000, maxBytes: 4_000_000, maxRows: 5000, deadlineAt: now + 30_000 };
  const value = (async () => {
    const started = Date.now(), marks: Record<string, number> = {};
    const timed = <T,>(name: string, work: Promise<T>) => work.finally(() => { marks[name] = Date.now() - started; });
    const token = await getAccessToken(limits);
    const settle = <T,>(work: Promise<T>) => work.then(result => ({ ok: true as const, value: result }), () => ({ ok: false as const, value: undefined }));
    // Closings first (cheap); the heavy coupon list is only read when the closings name nobody or are unavailable.
    const [users, conferences] = await Promise.all([
      timed("usersMs", fetchPdvLegalUsers(token, limits)),
      timed("closingsMs", settle(fetchPdvLegalCashConferences(token, refDate, filialId, limits))),
    ]);
    let dayIds: string[] = [];
    try { dayIds = conferences.ok ? dayOperatorIdsFromProvider(conferences.value, undefined, filialId, refDate) : []; } catch { dayIds = []; }
    const couponsNeeded = dayCouponsNeeded(conferences.ok, dayIds);
    let couponsOk = false;
    if (couponsNeeded) {
      const coupons = await timed("couponsMs", settle(fetchAllCouponsForDay(token, refDate, filialId, limits)));
      couponsOk = coupons.ok;
      if (!conferences.ok && !coupons.ok) throw new Error("day sources unavailable");
      try { dayIds = coupons.ok ? dayOperatorIdsFromProvider(undefined, coupons.value, filialId, refDate) : []; } catch { /* a malformed coupon payload never hides the closings */ }
    }
    const cacheable = dayLookupCacheable({ closingsOk: conferences.ok, couponsNeeded, couponsOk, refDate, today: todayInClosureTimezone() });
    console.info("[deposit-count] day operators", JSON.stringify({ filialId, refDate, ...marks, couponsUsed: couponsNeeded, cacheable, operators: dayIds.length, totalMs: Date.now() - started }));
    return { users, dayIds, cacheable };
  })();
  dayCatalogCache.set(key, { at: now, value });
  value.then(result => { if (!result.cacheable && dayCatalogCache.get(key)?.value === value) dayCatalogCache.delete(key); }, () => { if (dayCatalogCache.get(key)?.value === value) dayCatalogCache.delete(key); });
  return value;
}

export async function loadCountingOperatorCatalog(workspaceId: string, kioskId: string, signal?: AbortSignal, refDate?: string) {
  const unit = await resolveCountingKiosk(workspaceId, kioskId);
  if (refDate) {
    // The catalog for a dated bag lists only people who closed cash that day at this filial.
    try {
      const { users, dayIds } = await loadDayOperators(unit.filialId, refDate);
      return { unit, operators: operatorsWhoClosedCashOnDay(users, dayIds), capabilities: depositCountCapabilities() };
    } catch { throw new AppError({ code: "DEPOSIT_COUNT_CATALOG_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível consultar os operadores que trabalharam nesta data. Tente novamente sem alterar os campos." }); }
  }
  const limits = { timeoutMs: 30_000, maxBytes: 4_000_000, maxRows: 5000, deadlineAt: Date.now() + 30_000, signal };
  let users: PdvLegalUser[];
  try { const token = await getAccessToken(limits); users = await fetchPdvLegalUsers(token, limits); }
  catch { throw new AppError({ code: "DEPOSIT_COUNT_CATALOG_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível consultar o cadastro de operadores. Tente novamente sem alterar os campos." }); }
  const linkedIds = new Set<string>();
  if (users.some(user => user.filialId === null)) {
    const units = await db.collection("dp_units").where("pdvFilialId", "==", unit.filialId).limit(2).get();
    if (units.size > 1) countingFailure("OPERATOR_SCOPE", "Filial associada a mais de uma unidade operacional.");
    const unitData = units.docs[0]?.data();
    if (unitData && ((unitData.workspaceId ?? WORKSPACE_ID) !== workspaceId || unitData.isArchived === true)) countingFailure("OPERATOR_SCOPE", "Unidade operacional fora do workspace ativo.");
    const operationalId = units.docs[0]?.id ?? kioskId;
    const snapshots = await Promise.all([
      db.collection("users").where("unitIds", "array-contains", operationalId).limit(201).get(),
      db.collection("users").where("assignedKioskIds", "array-contains", kioskId).limit(201).get(),
    ]);
    if (snapshots.some(snapshot => snapshot.size > 200)) countingFailure("CATALOG_LIMIT", "Vínculos excedem o limite por unidade.");
    const links = new Map<string, Set<string>>();
    for (const document of new Map(snapshots.flatMap(snapshot => snapshot.docs.map(doc => [doc.id, doc] as const))).values()) {
      const data = document.data();
      if ((data.workspaceId ?? WORKSPACE_ID) !== workspaceId) continue;
      for (const externalUserId of explicitCountingOperatorIds(data, kioskId, operationalId, unit.filialId)) {
        const owners = links.get(externalUserId) ?? new Set<string>(); owners.add(document.id); links.set(externalUserId, owners);
      }
    }
    for (const [id, owners] of links) if (owners.size === 1) linkedIds.add(id);
  }
  return { unit, operators: eligibleCountingOperators(users, unit.filialId, linkedIds), capabilities: depositCountCapabilities() };
}

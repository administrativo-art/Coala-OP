import "server-only";

import type { ServerUserContext } from "@/lib/auth-server";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import {
  fetchPdvLegalPaymentMethods,
  fetchPdvLegalUsers,
  fetchPdvLegalWithdrawals,
  getAccessToken,
} from "@/lib/integrations/pdv-legal-admin";
import { resolvePdvFilialId } from "@/lib/kiosk-identifiers";
import { AppError } from "@/lib/observability/app-error";
import { canAccessUnit } from "@/lib/unit-access";
import { compareClosureTimestamps, formatClosureTime, todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import { parsePdvCashMovements } from "@/features/financial/cash-closures/pdv-cash-movements";
import { eligibleMovement, withdrawalSourceId, withdrawalHash, withdrawalDocumentIdSchema, withdrawalSources } from "@/features/financial/cash-closures/withdrawal-classification";
import { cashClosureId } from "@/features/financial/cash-closures/persistence";
import { listWithdrawalsEligibleForPhoto } from "@/features/financial/cash-closures/withdrawal-evidence-origin.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { localPurchaseWithdrawalDates, type AwaitingLocalPurchase, type OpenLocalPurchaseWithdrawal, type WithdrawalUnitAttribution } from "./local-purchase-withdrawals";
import { CASH_WITHDRAWAL_CAPTURE_CAPABILITY } from "@/features/financial/inbox/mobile-upload";
import type { CashClosure, CashClosureLine } from "@/features/financial/cash-closures/types";
import { cashAuditConfigSchema, cashAuditWindowForDay } from "@/features/financial/cash-audit/contract";
import { cashAuditCaptureCoverage } from "@/features/financial/cash-audit/capability.server";

// The app polls this list; the cache keeps the PDV fan-out independent of how many phones are open.
const TODAY_TTL_MS = 60_000;
const PAST_DAY_TTL_MS = 10 * 60_000;
const CATALOG_TTL_MS = 10 * 60_000;
const PDV_CONCURRENCY = 4;

type Cached<T> = { expiresAt: number; value: Promise<T> };
const dayCache = new Map<string, Cached<unknown>>();
let paymentMethodsCache: Cached<unknown> | null = null;
let operatorNamesCache: Cached<Record<string, string>> | null = null;

function cached<T>(current: Cached<T> | null | undefined, ttlMs: number, load: () => Promise<T>, store: (entry: Cached<T> | null) => void) {
  if (current && current.expiresAt > Date.now()) return current.value;
  const entry: Cached<T> = { expiresAt: Date.now() + ttlMs, value: load() };
  // A failed PDV read must not be served again from the cache.
  entry.value.catch(() => store(null));
  store(entry);
  return entry.value;
}

function withdrawalsOfDay(token: string, date: string, today: string) {
  return cached(dayCache.get(date), date === today ? TODAY_TTL_MS : PAST_DAY_TTL_MS,
    () => fetchPdvLegalWithdrawals(token, date),
    (entry) => { if (entry) dayCache.set(date, entry); else dayCache.delete(date); });
}

function paymentMethods(token: string) {
  return cached(paymentMethodsCache, CATALOG_TTL_MS, () => fetchPdvLegalPaymentMethods(token), (entry) => { paymentMethodsCache = entry; });
}

function operatorNames() {
  return cached(operatorNamesCache, CATALOG_TTL_MS,
    async () => Object.fromEntries((await fetchPdvLegalUsers()).map((user) => [user.id, user.name])),
    (entry) => { operatorNamesCache = entry; });
}

function withdrawalCutoff() {
  return process.env.LOCAL_PURCHASE_WITHDRAWAL_CUTOFF_DATE?.trim() || null;
}

type Unit = { id: string; name: string; pdvFilialId: string; workspaceId: string };
let unitsCache: Cached<Unit[]> | null = null;
const MAX_CANONICAL_UNITS = 200;

/** Small legacy-aware metadata catalog. A truncated catalog cannot prove ownership of a filial. */
async function readCanonicalPdvUnits() {
  const snapshot = await dbAdmin.collection("kiosks").select("name", "displayName", "pdvFilialId", "workspaceId").limit(MAX_CANONICAL_UNITS + 1).get();
  if (snapshot.size > MAX_CANONICAL_UNITS) throw new AppError({ code: "LOCAL_PURCHASE_UNIT_CATALOG_INCOMPLETE", kind: "CONFLICT", safeMessage: "O cadastro de unidades precisa de conferência antes de vincular uma sangria." });
  return snapshot.docs.flatMap(document => unitFromSnapshot(document) ?? []);
}

/** Units with a PDV filial. Cached because the app polls the list; access is still checked per request. */
function pdvUnits() {
  return cached(unitsCache, CATALOG_TTL_MS,
    readCanonicalPdvUnits,
    (entry) => { unitsCache = entry; });
}

function unitFromSnapshot(snapshot: FirebaseFirestore.DocumentSnapshot): Unit | null {
  const storedWorkspace = snapshot.get("workspaceId");
  // Only a missing field is legacy. Invalid scope must not disappear from the ownership proof.
  const workspaceId = storedWorkspace === undefined ? WORKSPACE_ID : storedWorkspace;
  if (typeof workspaceId !== "string" || workspaceId !== workspaceId.trim()
    || !withdrawalDocumentIdSchema.safeParse(workspaceId).success || /[\\\u0000-\u001f\u007f]/.test(workspaceId)) {
    throw new AppError({ code: "LOCAL_PURCHASE_UNIT_CATALOG_INDETERMINATE", kind: "CONFLICT", safeMessage: "O cadastro de unidades precisa de conferência antes de vincular uma sangria." });
  }
  const stored = snapshot.get("pdvFilialId");
  const pdvFilialId = resolvePdvFilialId({ id: snapshot.id, pdvFilialId: typeof stored === "string" ? stored : null });
  if (!pdvFilialId) return null;
  return { id: snapshot.id, name: String(snapshot.get("name") || snapshot.get("displayName") || snapshot.id), pdvFilialId, workspaceId };
}

function uniquelyMappedUnit(unit: Unit, catalog: Unit[]) {
  // The provider integration is global: a conflicting mapping in another workspace is not proof of a separate filial.
  const owners = catalog.filter(candidate => candidate.pdvFilialId === unit.pdvFilialId);
  return owners.length === 1 && owners[0]!.id === unit.id && owners[0]!.workspaceId === unit.workspaceId;
}

function unitWithdrawals(input: { workspaceId: string; unit: Unit; date: string; raw: unknown; methods: unknown }) {
  return parsePdvCashMovements({ requireExplicitFilial: true, withdrawals: input.raw, supplies: [], paymentMethods: input.methods, date: input.date, filialId: input.unit.pdvFilialId })
    // Only a PDV-issued identifier is an idempotency key for money; synthetic ones never reach the app.
    .filter((movement) => eligibleMovement(movement) && movement.identitySource === "provider")
    .map((movement) => ({
      movement,
      reason: movement.pdvReason ?? null,
      sourceId: withdrawalSourceId({ workspaceId: input.workspaceId, unitId: input.unit.id, pdvFilialId: input.unit.pdvFilialId }, movement.id),
    }));
}

function withdrawalFingerprint(unitId: string, sourceId: string, movement: ReturnType<typeof unitWithdrawals>[number]["movement"]) {
  return withdrawalHash([sourceId, cashClosureId(unitId, movement.date), movement.operatorId, movement.amountCents, movement.date,
    movement.occurredAt, movement.terminalId, movement.paymentMethodId]);
}

const AWAITING_LIMIT = 50;

/** Bounded read on a single-field index; scope and "no sangria yet" are narrowed in memory. */
async function awaitingPurchases(actor: ServerUserContext): Promise<AwaitingLocalPurchase[]> {
  const snapshot = await financialDbAdmin.collection("localPurchases").where("status", "==", "awaiting_cash_withdrawal").limit(AWAITING_LIMIT).get();
  return snapshot.docs
    .filter((document) => document.get("workspaceId") === actor.workspace_id && !document.get("withdrawalPreLink")
      && canAccessUnit(actor.userDoc, String(document.get("unitId")), { isDefaultAdmin: actor.isDefaultAdmin }))
    .map((document) => ({
      id: document.id, unitId: String(document.get("unitId")), supplierName: String(document.get("supplierName") ?? ""),
      purchaseDate: String(document.get("purchaseDate") ?? ""), totalCents: Number(document.get("totalCents") ?? 0),
    }));
}

/** Sangrias do PDV, desde a data de corte, que ainda não têm nota nem classificação. */
export async function listOpenLocalPurchaseWithdrawals(actor: ServerUserContext) {
  const today = todayInClosureTimezone();
  const dates = localPurchaseWithdrawalDates(today, withdrawalCutoff());
  const window = { from: dates.at(-1) ?? today, to: today };
  const catalog = await pdvUnits();
  const units = catalog.filter(unit => unit.workspaceId === actor.workspace_id && uniquelyMappedUnit(unit, catalog)
    && canAccessUnit(actor.userDoc, unit.id, { isDefaultAdmin: actor.isDefaultAdmin }));
  if (!units.length || !dates.length) return { withdrawals: [] as OpenLocalPurchaseWithdrawal[], awaitingPurchases: [] as AwaitingLocalPurchase[], window, partial: false, cashWithdrawalCapture: CASH_WITHDRAWAL_CAPTURE_CAPABILITY };
  const coverage = await cashAuditCaptureCoverage(actor.workspace_id);
  const enabledUnitIds = new Set(coverage?.enabled ? coverage.unitIds : []);
  const history = coverage && coverage.from <= today ? units.filter(unit => coverage.unitIds.includes(unit.id))
    .map(unit => ({ unitId: unit.id, unitName: unit.name, from: coverage.from, to: today })) : [];
  const cashWithdrawalCapture = { ...CASH_WITHDRAWAL_CAPTURE_CAPABILITY,
    automaticAuditConfigured: units.every(unit => enabledUnitIds.has(unit.id)),
    auditConfiguredUnitIds: units.filter(unit => enabledUnitIds.has(unit.id)).map(unit => unit.id) };

  const token = await getAccessToken();
  const [methods, names] = await Promise.all([paymentMethods(token), operatorNames().catch(() => ({} as Record<string, string>))]);
  const days: Array<{ date: string; raw: unknown }> = [];
  let partial = false;
  for (let index = 0; index < dates.length; index += PDV_CONCURRENCY) {
    const batch = dates.slice(index, index + PDV_CONCURRENCY);
    const results = await Promise.allSettled(batch.map((date) => withdrawalsOfDay(token, date, today)));
    results.forEach((result, offset) => {
      if (result.status === "fulfilled") days.push({ date: batch[offset]!, raw: result.value });
      else partial = true;
    });
  }

  const found = days.flatMap(({ date, raw }) => units.flatMap((unit) =>
    unitWithdrawals({ workspaceId: actor.workspace_id, unit, date, raw, methods }).map((row) => ({ ...row, unit, date }))));
  // A movement the PDV does not tie to one filial would show up under every unit: never guess its owner.
  const owners = new Map<string, number>();
  for (const row of found) owners.set(`${row.date}:${row.movement.id}`, (owners.get(`${row.date}:${row.movement.id}`) ?? 0) + 1);
  const unambiguous = found.filter((row) => owners.get(`${row.date}:${row.movement.id}`) === 1);
  const eligible = await listWithdrawalsEligibleForPhoto(unambiguous.map(row => ({ workspaceId: actor.workspace_id,
    sourceId: row.sourceId, unitId: row.unit.id, date: row.date, amountCents: row.movement.amountCents, fingerprint: withdrawalFingerprint(row.unit.id, row.sourceId, row.movement) })));
  const withdrawals = unambiguous
    .filter(row => eligible.has(row.sourceId))
    .sort((left, right) => compareClosureTimestamps(right.movement.occurredAt, left.movement.occurredAt))
    .map((row): OpenLocalPurchaseWithdrawal => ({
      sourceId: row.sourceId,
      unitId: row.unit.id,
      unitName: row.unit.name,
      date: row.date,
      time: formatClosureTime(row.movement.occurredAt),
      amountCents: row.movement.amountCents,
      operatorName: row.movement.operatorId ? names[row.movement.operatorId] ?? null : null,
      reason: row.reason,
    }));
  // Only worth reading when there is a sangria to reconcile them with.
  return { withdrawals, awaitingPurchases: withdrawals.length ? await awaitingPurchases(actor) : [], window, partial, cashWithdrawalCapture, ...(history.length ? { history } : {}) };
}

/** A single covered civil day, using the canonical closure and globally unique PDV filial. */
async function coveredWithdrawalSources(unit: Unit, date: string, today: string) {
  const config = await financialDbAdmin.collection("cashAuditConfigs").doc(unit.workspaceId).get();
  const parsed = cashAuditConfigSchema.safeParse(config.get("config"));
  if (date > today || !parsed.success || config.get("workspaceId") !== unit.workspaceId
    || !parsed.data.unitIds.includes(unit.id) || !cashAuditWindowForDay(parsed.data, date)) {
    throw new AppError({ code: "LOCAL_PURCHASE_WITHDRAWAL_OUT_OF_WINDOW", kind: "VALIDATION",
      safeMessage: "Escolha um dia coberto pela auditoria da unidade." });
  }
  const closure = await financialDbAdmin.collection("cashClosures").doc(cashClosureId(unit.id, date)).get();
  if (!closure.exists) return [];
  if (closure.get("workspaceId") !== unit.workspaceId || closure.get("kioskId") !== unit.id
    || closure.get("date") !== date || closure.get("pdvFilialId") !== unit.pdvFilialId) {
    throw new AppError({ code: "LOCAL_PURCHASE_HISTORICAL_ORIGIN_CHANGED", kind: "CONFLICT" });
  }
  const lines = await closure.ref.collection("lines").limit(351).get();
  if (lines.size > 350) throw new AppError({ code: "LOCAL_PURCHASE_HISTORICAL_SOURCE_INCOMPLETE", kind: "CONFLICT" });
  const result = withdrawalSources({ ...closure.data(), id: closure.id } as CashClosure,
    lines.docs.map(row => ({ ...row.data(), id: row.id }) as CashClosureLine));
  if (result.issues.length) throw new AppError({ code: "LOCAL_PURCHASE_HISTORICAL_SOURCE_INCOMPLETE", kind: "CONFLICT" });
  return result.sources.filter(source => source.identityVerified);
}

export async function listHistoricalLocalPurchaseWithdrawals(actor: ServerUserContext, query: { unitId: string; date: string; cursor?: string }) {
  if ((!actor.isDefaultAdmin && actor.permissions.app?.localPurchase?.register !== true)
    || !canAccessUnit(actor.userDoc, query.unitId, { isDefaultAdmin: actor.isDefaultAdmin }))
    throw new AppError({ code: "LOCAL_PURCHASE_UNIT_FORBIDDEN", kind: "AUTHORIZATION" });
  const catalog = await readCanonicalPdvUnits();
  const unit = catalog.find(row => row.id === query.unitId && row.workspaceId === actor.workspace_id);
  if (!unit || !uniquelyMappedUnit(unit, catalog)) throw new AppError({ code: "LOCAL_PURCHASE_HISTORICAL_UNIT_INVALID", kind: "CONFLICT" });
  const sources = await coveredWithdrawalSources(unit, query.date, todayInClosureTimezone());
  const after = query.cursor ?? "";
  const page = sources.filter(source => source.sourceId > after).sort((a, b) => a.sourceId.localeCompare(b.sourceId)).slice(0, 31);
  const candidates = page.slice(0, 30);
  const eligible = await listWithdrawalsEligibleForPhoto(candidates.map(source => ({ ...source, date: source.settledOn })));
  return { withdrawals: candidates.filter(source => eligible.has(source.sourceId))
    .map((source): OpenLocalPurchaseWithdrawal => ({ sourceId: source.sourceId, unitId: unit.id, unitName: unit.name,
      date: source.settledOn, time: formatClosureTime(source.occurredAt), amountCents: source.amountCents,
      operatorName: null, reason: source.pdvReason })),
    nextCursor: page.length > 30 ? candidates.at(-1)!.sourceId : null, window: { from: query.date, to: query.date }, partial: false };
}

/** Revalida no PDV a sangria escolhida no app; nada do que o aparelho envia sobre ela é confiado. */
export async function resolveLocalPurchaseWithdrawal(input: { workspaceId: string; unitId: string; sourceId: string; date: string; allowCoveredHistory?: boolean }) {
  const failure = (code: string, safeMessage: string): never => {
    throw new AppError({ code: `LOCAL_PURCHASE_${code}`, kind: "CONFLICT", safeMessage });
  };
  const today = todayInClosureTimezone();
  const historical = !localPurchaseWithdrawalDates(today, withdrawalCutoff()).includes(input.date);
  if (historical && !input.allowCoveredHistory) {
    failure("WITHDRAWAL_OUT_OF_WINDOW", "Esta sangria está fora do período aceito pelo aplicativo.");
  }
  // POST never relies on the list cache or on the operator's permitted subset to prove assignment.
  const catalog = await readCanonicalPdvUnits();
  const unit = catalog.find(candidate => candidate.id === input.unitId);
  if (unit && unit.workspaceId !== input.workspaceId) failure("WITHDRAWAL_UNIT_FORBIDDEN", "A unidade da sangria pertence a outro workspace.");
  if (!unit) return failure("WITHDRAWAL_UNIT_INVALID", "A unidade não possui filial do PDV configurada.");
  if (!uniquelyMappedUnit(unit, catalog)) return failure("WITHDRAWAL_UNIT_AMBIGUOUS", "A filial do PDV não identifica uma única unidade. Confira o cadastro antes de vincular a sangria.");
  const historicalSource = historical
    ? (await coveredWithdrawalSources(unit, input.date, today)).find(source => source.sourceId === input.sourceId)
    : null;
  if (historical && !historicalSource) return failure("WITHDRAWAL_NOT_FOUND", "Sangria não encontrada no fechamento original.");
  const token = await getAccessToken();
  const [methods, raw] = await Promise.all([paymentMethods(token), fetchPdvLegalWithdrawals(token, input.date)]);
  const match = unitWithdrawals({ workspaceId: input.workspaceId, unit, date: input.date, raw, methods })
    .find((row) => row.sourceId === input.sourceId);
  if (!match) return failure("WITHDRAWAL_NOT_FOUND", "A sangria escolhida não foi encontrada no PDV. Atualize a lista e tente novamente.");
  const unitAttribution: WithdrawalUnitAttribution = { version: 1, method: "explicit_pdv_filial_unique_workspace", workspaceId: input.workspaceId,
    unitId: unit.id, pdvFilialId: unit.pdvFilialId, movementId: match.movement.id,
    mappingFingerprint: withdrawalHash(["withdrawal-unit-attribution-v1", input.workspaceId, unit.id, unit.pdvFilialId]) };
  const fingerprint = withdrawalFingerprint(input.unitId, match.sourceId, match.movement);
  if (historicalSource && historicalSource.fingerprint !== fingerprint)
    return failure("HISTORICAL_ORIGIN_CHANGED", "Confira a sangria no fechamento original antes de anexar a foto.");
  return {
    sourceId: match.sourceId,
    fingerprint,
    pdvFilialId: unit.pdvFilialId,
    pdvReason: match.movement.pdvReason ?? null,
    unitAttribution,
    movementId: match.movement.id,
    date: input.date,
    occurredAt: match.movement.occurredAt,
    amountCents: match.movement.amountCents,
    operatorId: match.movement.operatorId,
  };
}

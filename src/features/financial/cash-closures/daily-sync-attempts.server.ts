import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { pdvOperatorScopeKey } from "@/features/privacy/pdv-operator-scope";
import { FieldValue } from "firebase-admin/firestore";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import type { AppBridgeUnitCheckpoint } from "./app-bridge-budget.server";
import type { runDailyCashConferences } from "./daily-conference.server";

export const CASH_SYNC_RECOVERY_LIMIT = 12;
const LEASE_MS = 6 * 60_000;
const RETRY_DELAY_MS = 15 * 60_000;
const collection = () => db.collection("cashClosureSyncUnits");
type Scope = { workspaceId: string; kioskId: string; date: string };
export const DISCOVERY_KIOSK_ID = "";
type Result = Awaited<ReturnType<typeof runDailyCashConferences>>[number];

export function cashSyncUnitRef(scope: Scope) {
  return collection().doc(createHash("sha256").update(JSON.stringify([scope.workspaceId, scope.kioskId, scope.date])).digest("hex"));
}

export async function listDueCashSyncUnits(workspaceId: string, now: string): Promise<Scope[]> {
  const pending = await collection().where("workspaceId", "==", workspaceId)
    .where("nextAttemptAt", "<=", now).orderBy("nextAttemptAt").limit(CASH_SYNC_RECOVERY_LIMIT).get();
  return pending.docs.map(doc => ({ workspaceId, kioskId: doc.get("kioskId"), date: doc.get("date") }));
}

export async function beginCashSyncAttempt(scope: Scope, now: string, mode: "daily" | "recover") {
  const ref = cashSyncUnitRef(scope);
  const attemptId = randomUUID();
  const history = ref.collection("attempts").doc(attemptId);
  return db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.exists && (current.get("workspaceId") !== scope.workspaceId || current.get("date") !== scope.date
      || current.get("kioskId") !== scope.kioskId)) throw new Error("Escopo da fila de sincronização inválido.");
    if (current.exists && (current.get("status") === "success" || current.get("nextAttemptAt") > now)) return null;
    if (!current.exists && mode === "recover") return null;
    const previousId = current.get("attemptId");
    if (current.get("status") === "running" && typeof previousId === "string") {
      tx.update(ref.collection("attempts").doc(previousId), {
        status: "interrupted", completedAt: now, reason: "ATTEMPT_LEASE_EXPIRED", missingInformation: null,
      });
    }
    const started = { ...scope, mode, attemptId, startedAt: now, status: "running" };
    tx.set(ref, { ...started, nextAttemptAt: new Date(Date.parse(now) + LEASE_MS).toISOString() }, { merge: true });
    tx.create(history, started);
    return { ref, history, attemptId, scope, previousBridge: current.get("bridgeCheckpoint") as AppBridgeUnitCheckpoint | undefined };
  });
}

/** Record every discovered unit before releasing discovery, including a process crash before collection. */
export async function seedCashSyncUnits(scopes: Scope[], now: string) {
  if (!scopes.length) return [];
  return db.runTransaction(async tx => {
    const refs = scopes.map(cashSyncUnitRef);
    const states = await tx.getAll(...refs);
    return states.flatMap((state, index) => {
      if (state.exists) return [];
      tx.create(refs[index], { ...scopes[index], status: "queued", nextAttemptAt: now });
      return [scopes[index]];
    });
  });
}

export async function finishCashSyncAttempt(attempt: NonNullable<Awaited<ReturnType<typeof beginCashSyncAttempt>>>, result: Result, now: string, pdvFilialId?: string) {
  const reasons: Record<string, string> = {
    REGISTER_OPEN: "PDV_REGISTER_END",
    OFFICIAL_CONFERENCE_MISSING: "PDV_OFFICIAL_CONFERENCE",
    SOURCE_INCOMPLETE: "PDV_SOURCE_COVERAGE",
    PERSISTED_IMPORT_INCOMPLETE: "COALA_APPLIED_SOURCE_COVERAGE",
    COALA_APP_BRIDGE_PENDING: "COALA_APP_LINK_PROOF",
    COALA_CATALOG_UNAVAILABLE: "COALA_PDV_UNIT_CATALOG",
    COALA_NO_ELIGIBLE_UNITS: "COALA_PDV_UNIT_CATALOG",
    COALA_UNIT_UNCONFIGURED: "COALA_PDV_UNIT_CONFIGURATION",
  };
  const reason = result.pendingReason ?? (result.status === "superseded" ? "CONCURRENT_UPDATE" : null);
  await db.runTransaction(async tx => {
    const current = await tx.get(attempt.ref);
    if (current.get("attemptId") !== attempt.attemptId || current.get("status") !== "running") return;
    const observedIds = result.openRegisterOperatorIds ?? [];
    const keys = (filial: unknown, ids: unknown) => typeof filial === "string" && /^\d+$/.test(filial) && Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === "string").map(id => pdvOperatorScopeKey(filial, id)) : [];
    const observedKeys = keys(pdvFilialId, observedIds);
    const clearOpen = result.status === "success" || result.pendingReason === "COALA_APP_BRIDGE_PENDING";
    const retainedKeys = observedIds.length || clearOpen ? [] : keys(current.get("openRegisterPdvFilialId"), current.get("openRegisterOperatorIds"));
    const completion = { status: result.status, completedAt: now, reason,
      missingInformation: reason === "PDV_UNAVAILABLE" ? result.stage ?? "PDV_COLLECTION" : reason ? reasons[reason] ?? null : null,
      result };
    tx.update(attempt.history, { ...completion, ...(pdvFilialId ? { pdvFilialId } : {}), pdvOperatorScopeKeys: observedKeys });
    tx.update(attempt.ref, { ...completion,
      pdvOperatorScopeKeys: [...new Set([...observedKeys, ...retainedKeys])],
      ...(pdvFilialId ? { resultPdvFilialId: pdvFilialId } : { resultPdvFilialId: FieldValue.delete() }),
      ...(observedIds.length ? { openRegisterOperatorIds: observedIds, openRegisterPdvFilialId: pdvFilialId ?? FieldValue.delete() }
        : clearOpen ? { openRegisterOperatorIds: FieldValue.delete(), openRegisterPdvFilialId: FieldValue.delete() } : {}),
      ...(result.bridgeCheckpoint ? { bridgeCheckpoint: result.bridgeCheckpoint } : {}),
      nextAttemptAt: result.status === "success"
      ? FieldValue.delete() : new Date(Date.parse(now) + RETRY_DELAY_MS).toISOString() });
  });
}

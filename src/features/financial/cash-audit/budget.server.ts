import "server-only";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { assertCashAuditAuthority, type CashAuditAuthority } from "./authority.server";
import { addDays } from "./contract";

export type AuditBudgetReason = "CYCLE_VISITS" | "CYCLE_MODELS" | "MONTHLY_VISITS" | "WINDOW_VISITS" | "MONTHLY_MODELS" | "WINDOW_MODELS" | "INVOCATION_MODELS";
export class AuditBudgetExhausted extends Error {
  constructor(readonly reason: AuditBudgetReason, readonly resumeAt: string | null) { super(reason); }
}
export const monthKey = (day: string) => day.slice(0, 7);
export const nextMonth = (day: string) => addDays(`${day.slice(0, 7)}-01`, 32).slice(0, 7) + "-01";
export const monthRef = (workspaceId: string, day: string) => db.collection("cashAuditMonthlyBudgets").doc(`${workspaceId}_${monthKey(day)}`);
export const cycleRef = (workspaceId: string, day: string) => db.collection("cashAuditCycleBudgets").doc(`${workspaceId}_${day}`);

/** Reservation is durable before the external call. Timeout remains charged because delivery is uncertain. */
async function reserveCalls(authority: CashAuditAuthority, day: string, invocation: { calls: number; serial?: number }, count: 1 | 2, now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const start = invocation.calls;
  const serial = invocation.serial ?? 0;
  const ids = await db.runTransaction(async tx => {
    const config = await assertCashAuditAuthority(tx, authority, day);
    if (start + count > config.maxModelCalls) throw new AuditBudgetExhausted("INVOCATION_MODELS", today);
    const runRef = db.collection("cashAuditWindows").doc(authority.runId), monthlyRef = monthRef(authority.workspaceId, today), dailyRef = cycleRef(authority.workspaceId, today);
    const [run, monthly, daily] = await Promise.all([tx.get(runRef), tx.get(monthlyRef), tx.get(dailyRef)]);
    const windowCalls = Number(run.get("modelReservations") ?? 0), monthlyCalls = Number(monthly.get("modelReservations") ?? 0), cycleCalls = Number(daily.get("modelReservations") ?? 0);
    if (windowCalls + count > config.maxWindowModelCalls) throw new AuditBudgetExhausted("WINDOW_MODELS", null);
    if (monthlyCalls + count > config.maxMonthlyModelCalls) throw new AuditBudgetExhausted("MONTHLY_MODELS", nextMonth(today));
    if (cycleCalls + count > config.maxCycleModelCalls) throw new AuditBudgetExhausted("CYCLE_MODELS", addDays(today, 1));
    const reservationIds = Array.from({ length: count }, (_, index) => `${authority.leaseId}_${serial + index}`);
    tx.update(runRef, { modelReservations: windowCalls + count });
    tx.set(monthlyRef, { workspaceId: authority.workspaceId, month: monthKey(today), modelReservations: monthlyCalls + count,
      updatedAt: now.toISOString() }, { merge: true });
    tx.set(dailyRef, { workspaceId: authority.workspaceId, day: today, modelReservations: cycleCalls + count,
      updatedAt: now.toISOString() }, { merge: true });
    for (const reservationId of reservationIds) tx.create(runRef.collection("modelCalls").doc(reservationId),
      { sourceDay: day, quotaDay: today, state: "held", createdAt: now.toISOString() });
    return reservationIds;
  });
  invocation.calls += count;
  invocation.serial = serial + count;
  return ids;
}
export async function reserveModelCall(authority: CashAuditAuthority, day: string, invocation: { calls: number }, now = new Date()) {
  return (await reserveCalls(authority, day, invocation, 1, now))[0];
}
export async function reserveModelPair(authority: CashAuditAuthority, day: string, invocation: { calls: number }, now = new Date()) {
  return reserveCalls(authority, day, invocation, 2, now);
}
export async function dispatchModelCall(authority: CashAuditAuthority, reservationId: string) {
  const ref = db.collection("cashAuditWindows").doc(authority.runId).collection("modelCalls").doc(reservationId);
  await db.runTransaction(async tx => {
    const call = await tx.get(ref);
    if (call.get("state") !== "held") throw new Error("CASH_AUDIT_MODEL_RESERVATION_STALE");
    tx.update(ref, { state: "dispatched_uncertain", dispatchedAt: new Date().toISOString() });
  });
}
export async function releaseHeldModelCall(authority: CashAuditAuthority, reservationId: string, invocation: { calls: number }) {
  const runRef = db.collection("cashAuditWindows").doc(authority.runId), callRef = runRef.collection("modelCalls").doc(reservationId);
  const released = await db.runTransaction(async tx => {
    const call = await tx.get(callRef);
    if (call.get("state") !== "held") return false;
    const quotaDay = call.get("quotaDay") as string;
    const monthlyRef = monthRef(authority.workspaceId, quotaDay), dailyRef = cycleRef(authority.workspaceId, quotaDay);
    const [run, monthly, daily] = await Promise.all([tx.get(runRef), tx.get(monthlyRef), tx.get(dailyRef)]);
    if (run.get("modelReservations") < 1 || monthly.get("modelReservations") < 1 || daily.get("modelReservations") < 1)
      throw new Error("CASH_AUDIT_MODEL_QUOTA_INVALID");
    tx.update(runRef, { modelReservations: run.get("modelReservations") - 1 });
    tx.update(monthlyRef, { modelReservations: monthly.get("modelReservations") - 1 });
    tx.update(dailyRef, { modelReservations: daily.get("modelReservations") - 1 });
    tx.update(callRef, { state: "released_unused", releasedAt: new Date().toISOString() });
    return true;
  });
  if (released) invocation.calls--;
}

export async function confirmModelCall(authority: CashAuditAuthority, reservationId: string) {
  try { await db.collection("cashAuditWindows").doc(authority.runId).collection("modelCalls").doc(reservationId)
    .update({ state: "returned", returnedAt: new Date().toISOString() }); }
  catch { /* Telemetry never replaces the model result; reservation remains charged. */ }
}

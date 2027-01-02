import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { CASH_CLOSURE_TIMEZONE, shiftClosureDate, todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import { listCashClosureKioskDocuments } from "@/features/financial/cash-closures/kiosks.server";
import { DAILY_CONFERENCE_LIMITS, runDailyCashConferences } from "@/features/financial/cash-closures/daily-conference.server";
import { beginCashSyncAttempt, CASH_SYNC_RECOVERY_LIMIT, DISCOVERY_KIOSK_ID, finishCashSyncAttempt, listDueCashSyncUnits, seedCashSyncUnits } from "@/features/financial/cash-closures/daily-sync-attempts.server";
import { cashClosureAlertDate, type CashClosureMonitorMode } from "@/features/financial/cash-closures/final-alert";
import { acknowledgeCashClosureNotice, readCashClosureVerification, verifyCashClosureDay } from "@/features/financial/cash-closures/final-alert.server";
import { AppError, reportSystemError } from "@/lib/observability";
import { WORKSPACE_ID } from "@/lib/workspace";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const ROUTE = "/api/jobs/cash-closures/daily-sync";
const schema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value && value <= todayInClosureTimezone();
}).optional(), mode: z.enum(["daily", "recover", "verify", "watch", "ack"]).optional() }).strict()
  .refine(value => value.mode === undefined || value.mode === "daily" || value.date === undefined);
type JobContext = { params: Promise<Record<string, never>> };
const contract = defineSecurityContract({ schemaVersion: 1, id: "jobs.cash-closure.daily-conference", version: 1,
  surface: { method: "POST", path: ROUTE }, exposure: "internal-service", identity: { kind: "service-job", service: "cash-closure-scheduler" },
  authorization: { kind: "custom", strategy: "cash-closure-job-secret" }, resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "jobs.cash-closure.daily", unknownFields: "reject" }, effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, JobContext, unknown, { service: string }, { date: string; mode: "daily" | "recover" | "explicit" | CashClosureMonitorMode }, { workspaceId: string }>({
  id: "cash-closure-daily-job-v1", guarantees: ["authenticated-service", "authorization:cash-closure-job-secret", "workspace-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const expected = process.env.CASH_CLOSURE_JOB_SECRET?.trim() ?? "";
    const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const left = Buffer.from(provided), right = Buffer.from(expected);
    if (!expected || left.length !== right.length || !timingSafeEqual(left, right)) throw new AppError({ code: "JOB_AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION" });
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_JOB_INPUT_INVALID", kind: "VALIDATION" });
    return { actor: { service: "cash-closure-scheduler" }, input: { date: parsed.data.date ?? shiftClosureDate(todayInClosureTimezone(), -1), mode: parsed.data.mode ?? (parsed.data.date ? "explicit" : "daily") }, resource: { workspaceId: WORKSPACE_ID } };
  },
});
export const POST = secureRoute({ contract, enforcer }, async ({ security, observation, request }) => {
  const startedAt = new Date().toISOString(), { date, mode } = security.input, { workspaceId } = security.resource;
  if (mode === "verify" || mode === "watch" || mode === "ack") {
    const now = new Date(startedAt);
    const target = cashClosureAlertDate(now, mode);
    if (!target) return NextResponse.json({ state: "outside_window" }, { status: 409 });
    if (mode === "ack") {
      const result = await acknowledgeCashClosureNotice(workspaceId, target, now);
      return NextResponse.json(result, { status: result.state === "acknowledged" ? 200 : 409 });
    }
    const result = mode === "verify" ? await verifyCashClosureDay(workspaceId, target, now)
      : await readCashClosureVerification(workspaceId, target);
    return NextResponse.json(result, { status: result.state === "waiting" ? 503 : 200 });
  }
  // A blocked 06:00 request may never reach the handler to create discovery.
  const started = new Date(startedAt);
  const recoverYesterday = mode === "recover" && date >= "2026-12-20"
    && date === shiftClosureDate(todayInClosureTimezone(started), -1)
    && started.getUTCMinutes() < 5 // Scheduler timeout is 300 seconds, Belém has a whole-hour offset.
    && [9, 12, 18, 23].includes(Number(new Intl.DateTimeFormat("en-US", {
      timeZone: CASH_CLOSURE_TIMEZONE, hour: "2-digit", hourCycle: "h23",
    }).format(started)));
  if (recoverYesterday) {
    await seedCashSyncUnits([{ workspaceId, kioskId: DISCOVERY_KIOSK_ID, date }], startedAt);
  }
  const due = mode === "recover" ? await listDueCashSyncUnits(workspaceId, startedAt) : [];
  if (mode === "recover" && !due.length) return NextResponse.json({ results: [], failed: 0 });
  const discoveryDays = mode === "daily" ? [date] : due.filter(item => item.kioskId === DISCOVERY_KIOSK_ID).map(item => item.date);
  const discoveries = (await Promise.all(discoveryDays.map(day =>
    beginCashSyncAttempt({ workspaceId, kioskId: DISCOVERY_KIOSK_ID, date: day }, startedAt, mode === "daily" ? "daily" : "recover"))))
    .filter(attempt => attempt !== null);
  const documents = await listCashClosureKioskDocuments({ workspaceId, maxDocuments: DAILY_CONFERENCE_LIMITS.units }).catch(async error => {
    await Promise.all(discoveries.map(attempt => finishCashSyncAttempt(attempt, {
      kioskId: DISCOVERY_KIOSK_ID, status: "failed", pendingReason: "COALA_CATALOG_UNAVAILABLE",
    }, new Date().toISOString())));
    throw error;
  });
  const units = documents.flatMap(document => {
    const data = document.data();
    const pdvFilialId = typeof data.pdvFilialId === "string" && /^\d+$/.test(data.pdvFilialId) ? data.pdvFilialId : null;
    return pdvFilialId ? [{ id: document.id, name: typeof data.name === "string" ? data.name : document.id, pdvFilialId }] : [];
  });
  const unconfiguredUnitIds = documents.filter(document => !units.some(unit => unit.id === document.id)).map(document => document.id);
  const seeded = await Promise.all(discoveries.map(async attempt => {
    const created = await seedCashSyncUnits(units.map(unit => ({ workspaceId, kioskId: unit.id, date: attempt.scope.date })), startedAt);
    await finishCashSyncAttempt(attempt, units.length ? { kioskId: DISCOVERY_KIOSK_ID, status: "success" }
      : { kioskId: DISCOVERY_KIOSK_ID, status: "failed", pendingReason: "COALA_NO_ELIGIBLE_UNITS" }, new Date().toISOString());
    return created;
  }));
  const onError = (unit: { id: string }, day: string) => reportSystemError({ error: new AppError({
    code: "CASH_CONFERENCE_UNIT_FAILED", kind: "UNEXPECTED_APPLICATION", safeMessage: "Não foi possível concluir a conferência desta unidade.",
  }), source: "job", operation: "daily-cash-conference-unit", routeOrJob: ROUTE,
    requestId: observation.requestId, correlationId: observation.correlationId,
    code: "CASH_CONFERENCE_UNIT_FAILED", kind: "UNEXPECTED_APPLICATION", metadata: { kioskId: unit.id, date: day } }).eventId;
  const deadlineAt = Date.now() + DAILY_CONFERENCE_LIMITS.durationMs;
  if (mode === "recover") {
    const results = [];
    // Keep newly discovered units separate even if a discovery retry precedes older work.
    const existing = due.filter(item => item.kioskId !== DISCOVERY_KIOSK_ID);
    const batches = Array.from(new Set(existing.map(item => item.date)), day =>
      existing.filter(item => item.date === day));
    // One collector and reconciliation budget per date. If yesterday already has
    // work, leave its newly persisted units for the next recovery window.
    if (recoverYesterday && !existing.some(item => item.date === date)) {
      const fresh = seeded.flat().filter(scope => scope.date === date).slice(0, CASH_SYNC_RECOVERY_LIMIT - due.length);
      if (fresh.length) batches.push(fresh);
    }
    for (const batch of batches) {
      const day = batch[0].date;
      if (Date.now() >= deadlineAt || request.signal.aborted) break;
      const attempts = (await Promise.all(batch.map(scope => beginCashSyncAttempt(scope, startedAt, mode)))).filter(attempt => attempt !== null);
      const chosen = units.filter(unit => attempts.some(attempt => attempt.scope.kioskId === unit.id));
      const bridgeCheckpoints = Object.fromEntries(attempts.flatMap(attempt =>
        attempt.previousBridge ? [[attempt.scope.kioskId, attempt.previousBridge] as const] : []));
      const rows = chosen.length ? await runDailyCashConferences({ workspaceId, date: day, units: chosen, recoverIncomplete: true, bridgeCheckpoints,
        deadlineAt, signal: request.signal, observation, onError: unit => onError(unit, day) }) : [];
      for (const attempt of attempts) {
        const row = rows.find(result => result.kioskId === attempt.scope.kioskId)
          ?? { kioskId: attempt.scope.kioskId, status: "failed" as const, pendingReason: "COALA_UNIT_UNCONFIGURED" };
        await finishCashSyncAttempt(attempt, row, new Date().toISOString(), chosen.find(unit => unit.id === row.kioskId)?.pdvFilialId);
        results.push({ date: day, ...row });
      }
    }
    return NextResponse.json({ results, unconfiguredUnitIds, discoveryAttempts: discoveries.length,
      failed: results.filter(result => result.status !== "success").length + (units.length ? 0 : discoveries.length) });
  }

  const runId = `daily-${createHash("sha256").update(JSON.stringify([workspaceId, date])).digest("hex")}`;
  const runRef = financialDbAdmin.collection("cashClosureJobRuns").doc(runId), previousRun = await runRef.get();
  let bridge: Parameters<NonNullable<Parameters<typeof runDailyCashConferences>[0]["onBridgeState"]>>[0] | undefined;
  const attempts = mode === "daily" ? (await Promise.all(units.map(unit =>
    beginCashSyncAttempt({ workspaceId, kioskId: unit.id, date }, startedAt, mode)))).filter(attempt => attempt !== null) : [];
  const chosen = mode === "explicit" ? units : units.filter(unit => attempts.some(attempt => attempt.scope.kioskId === unit.id));
  if (units.length && !chosen.length) return NextResponse.json({ runId, date, results: [], failed: 0 });
  const empty = !units.length;
  const emptyEventId = empty ? reportSystemError({ error: new AppError({ code: "CASH_CONFERENCE_NO_ELIGIBLE_UNITS", kind: "TRANSIENT_EXTERNAL",
    safeMessage: "Nenhuma unidade elegível foi encontrada; a cobertura diária não foi comprovada." }), source: "job", operation: "daily-cash-conference-catalog", routeOrJob: ROUTE,
    requestId: observation.requestId, correlationId: observation.correlationId, metadata: { date } }).eventId : undefined;
  const bridgeCheckpoints = Object.fromEntries(attempts.flatMap(attempt =>
    attempt.previousBridge ? [[attempt.scope.kioskId, attempt.previousBridge] as const] : []));
  const results = empty ? [] : await runDailyCashConferences({ workspaceId, date, units: chosen, recoverIncomplete: mode === "daily", bridgeCheckpoints,
    signal: request.signal, observation, deadlineAt, bridgeContinuation: previousRun.data()?.bridgeContinuation,
    onBridgeState: state => { bridge = state; }, onError: unit => onError(unit, date) });
  await Promise.all(attempts.map(attempt => finishCashSyncAttempt(attempt,
    results.find(result => result.kioskId === attempt.scope.kioskId)!, new Date().toISOString(),
    chosen.find(unit => unit.id === attempt.scope.kioskId)?.pdvFilialId)));
  const failed = empty ? 1 : results.filter(result => result.status !== "success").length;
  const technicalFailure = empty || (failed > 0 && results.every(result => result.status === "failed"));
  await runRef.set({ id: runRef.id, type: "daily_sync", version: 2, workspaceId, date,
    status: technicalFailure ? "failed" : failed ? "partial" : "success", unitCount: chosen.length,
    ...(bridge ? { bridgeContinuation: bridge.continuation, bridgeBudget: bridge.budget } : {}),
    successCount: results.filter(result => result.status === "success").length, failureCount: failed, results,
    ...(empty ? { technicalFailure: { code: "CASH_CONFERENCE_NO_ELIGIBLE_UNITS", eventId: emptyEventId } } : {}), startedAt, completedAt: new Date().toISOString() });
  return NextResponse.json({ runId: runRef.id, date, results, failed, unconfiguredUnitIds,
    ...(empty ? { technicalFailure: { code: "CASH_CONFERENCE_NO_ELIGIBLE_UNITS", eventId: emptyEventId } } : {}) }, { status: technicalFailure || (mode === "explicit" && failed) ? 503 : 200 });
});

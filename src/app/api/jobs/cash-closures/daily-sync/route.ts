import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { shiftClosureDate, todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import { listCashClosureKioskDocuments } from "@/features/financial/cash-closures/kiosks.server";
import { DAILY_CONFERENCE_LIMITS, runDailyCashConferences } from "@/features/financial/cash-closures/daily-conference.server";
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
}).optional() }).strict();
type JobContext = { params: Promise<Record<string, never>> };
const contract = defineSecurityContract({ schemaVersion: 1, id: "jobs.cash-closure.daily-conference", version: 1,
  surface: { method: "POST", path: ROUTE }, exposure: "internal-service", identity: { kind: "service-job", service: "cash-closure-scheduler" },
  authorization: { kind: "custom", strategy: "cash-closure-job-secret" }, resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "jobs.cash-closure.daily", unknownFields: "reject" }, effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, JobContext, unknown, { service: string }, { date: string }, { workspaceId: string }>({
  id: "cash-closure-daily-job-v1", guarantees: ["authenticated-service", "authorization:cash-closure-job-secret", "workspace-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const expected = process.env.CASH_CLOSURE_JOB_SECRET?.trim() ?? "";
    const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const left = Buffer.from(provided), right = Buffer.from(expected);
    if (!expected || left.length !== right.length || !timingSafeEqual(left, right)) throw new AppError({ code: "JOB_AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION" });
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_JOB_INPUT_INVALID", kind: "VALIDATION" });
    return { actor: { service: "cash-closure-scheduler" }, input: { date: parsed.data.date ?? shiftClosureDate(todayInClosureTimezone(), -1) }, resource: { workspaceId: WORKSPACE_ID } };
  },
});
export const POST = secureRoute({ contract, enforcer }, async ({ security, observation, request }) => {
  const startedAt = new Date().toISOString(), date = security.input.date;
  const runId = `daily-${createHash("sha256").update(JSON.stringify([security.resource.workspaceId, date])).digest("hex")}`;
  const runRef = financialDbAdmin.collection("cashClosureJobRuns").doc(runId), previousRun = await runRef.get();
  let bridge: Parameters<NonNullable<Parameters<typeof runDailyCashConferences>[0]["onBridgeState"]>>[0] | undefined;
  const documents = await listCashClosureKioskDocuments({ workspaceId: security.resource.workspaceId, maxDocuments: DAILY_CONFERENCE_LIMITS.units });
  const units = documents.flatMap(document => {
    const data = document.data();
    const pdvFilialId = typeof data.pdvFilialId === "string" && /^\d+$/.test(data.pdvFilialId) ? data.pdvFilialId : null;
    return pdvFilialId ? [{ id: document.id, name: typeof data.name === "string" ? data.name : document.id, pdvFilialId }] : [];
  });
  const empty = units.length === 0;
  const emptyEventId = empty ? reportSystemError({ error: new AppError({ code: "CASH_CONFERENCE_NO_ELIGIBLE_UNITS", kind: "TRANSIENT_EXTERNAL",
    safeMessage: "Nenhuma unidade elegível foi encontrada; a cobertura diária não foi comprovada." }), source: "job", operation: "daily-cash-conference-catalog", routeOrJob: ROUTE,
    requestId: observation.requestId, correlationId: observation.correlationId, metadata: { date } }).eventId : undefined;
  const results = empty ? [] : await runDailyCashConferences({ workspaceId: security.resource.workspaceId, date, units, signal: request.signal, observation: { requestId: observation.requestId, correlationId: observation.correlationId },
    bridgeContinuation: previousRun.data()?.bridgeContinuation, onBridgeState: state => { bridge = state; },
    onError: (unit) => reportSystemError({ error: new AppError({ code: "CASH_CONFERENCE_UNIT_FAILED", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível concluir a conferência desta unidade." }), source: "job", operation: "daily-cash-conference-unit", routeOrJob: ROUTE,
      requestId: observation.requestId, correlationId: observation.correlationId, code: "CASH_CONFERENCE_UNIT_FAILED", kind: "TRANSIENT_EXTERNAL", metadata: { kioskId: unit.id, date } }).eventId });
  const failed = empty ? 1 : results.filter(result => result.status !== "success").length;
  await runRef.set({ id: runRef.id, type: "daily_sync", version: 2, workspaceId: security.resource.workspaceId, date,
    status: empty || failed === results.length ? "failed" : failed ? "partial" : "success", unitCount: units.length,
    ...(bridge ? { bridgeContinuation: bridge.continuation, bridgeBudget: bridge.budget } : {}),
    successCount: results.filter(result => result.status === "success").length, failureCount: failed, results,
    ...(empty ? { technicalFailure: { code: "CASH_CONFERENCE_NO_ELIGIBLE_UNITS", eventId: emptyEventId } } : {}), startedAt, completedAt: new Date().toISOString() });
  return NextResponse.json({ runId: runRef.id, date, results, failed,
    ...(empty ? { technicalFailure: { code: "CASH_CONFERENCE_NO_ELIGIBLE_UNITS", eventId: emptyEventId } } : {}) }, { status: failed ? 503 : 200 });
});

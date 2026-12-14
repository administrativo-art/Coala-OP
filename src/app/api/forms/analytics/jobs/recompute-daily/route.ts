import { NextRequest, NextResponse } from "next/server";
import { parsePositiveInt } from "@/features/forms/analytics/admin-operations";
import { recomputeDailyMetricsRange } from "@/features/forms/analytics/daily-aggregates";
import { authenticateAnalyticsJob, parseAnalyticsJobInput } from "@/features/forms/analytics/job-route-security";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { AppError } from "@/lib/observability/app-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<Record<string, never>> };
const contract = defineSecurityContract({
  schemaVersion: 1, id: "forms.analytics.recompute-daily-job", version: 1,
  surface: { method: "POST", path: "/api/forms/analytics/jobs/recompute-daily" },
  exposure: "internal-service", identity: { kind: "service-job", service: "firebase-scheduler" },
  authorization: { kind: "none" }, resourceScope: { kind: "none" },
  input: { kind: "schema", schema: "forms.analytics.recompute-daily-query", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});
const enforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, { service: string }, ReturnType<typeof parseAnalyticsJobInput>>(contract, {
  authenticate: ({ request }) => authenticateAnalyticsJob(request),
  parseInput: ({ request }) => parseAnalyticsJobInput(request, ["secret", "workspace_id", "days"]),
});
export const POST = secureRoute({ contract, enforcer }, async ({ security: { input } }) => {
  let days: number;
  try { days = parsePositiveInt(input.params.get("days"), 2, 14); }
  catch (cause) { throw new AppError({ code: "FORMS_ANALYTICS_DAYS_INVALID", kind: "VALIDATION", safeMessage: "Parâmetro days inválido.", cause }); }
  const today = new Date();
  const to = today.toISOString().slice(0, 10);
  const fromDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  fromDate.setUTCDate(fromDate.getUTCDate() - (days - 1));
  const from = fromDate.toISOString().slice(0, 10);
  const results = [];
  for (const workspaceId of input.workspaceIds) {
    results.push({ workspace_id: workspaceId, ...await recomputeDailyMetricsRange(checklistDbAdmin, workspaceId, from, to) });
  }
  return NextResponse.json({ from, to, results });
});

import { NextRequest, NextResponse } from "next/server";
import { parsePositiveInt } from "@/features/forms/analytics/admin-operations";
import { anonymizeDueOccurrences } from "@/features/forms/analytics/anonymization-service";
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
  schemaVersion: 1, id: "forms.analytics.anonymize-due-job", version: 1,
  surface: { method: "POST", path: "/api/forms/analytics/jobs/anonymize-due" },
  exposure: "internal-service", identity: { kind: "service-job", service: "firebase-scheduler" },
  authorization: { kind: "none" }, resourceScope: { kind: "none" },
  input: { kind: "schema", schema: "forms.analytics.anonymize-due-query", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});
const enforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, { service: string }, ReturnType<typeof parseAnalyticsJobInput>>(contract, {
  authenticate: ({ request }) => authenticateAnalyticsJob(request),
  parseInput: ({ request }) => parseAnalyticsJobInput(request, ["secret", "workspace_id", "batch_limit", "vault"]),
});
export const POST = secureRoute({ contract, enforcer }, async ({ security: { input } }) => {
  let batchLimit: number;
  try { batchLimit = parsePositiveInt(input.params.get("batch_limit"), 200, 500); }
  catch (cause) { throw new AppError({ code: "FORMS_ANALYTICS_BATCH_INVALID", kind: "VALIDATION", safeMessage: "Parâmetro batch_limit inválido.", cause }); }
  const vault = input.params.get("vault");
  if (vault !== null && vault !== "true" && vault !== "false") {
    throw new AppError({ code: "FORMS_ANALYTICS_VAULT_INVALID", kind: "VALIDATION", safeMessage: "Parâmetro vault inválido." });
  }
  const results = [];
  for (const workspaceId of input.workspaceIds) {
    results.push({ workspace_id: workspaceId, ...await anonymizeDueOccurrences(checklistDbAdmin, workspaceId, {
      batchLimit, keepOriginalInVault: vault !== "false",
    }) });
  }
  return NextResponse.json({ results });
});

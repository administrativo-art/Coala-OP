import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { cashAuditConfigSchema } from "@/features/financial/cash-audit/contract";
import { runCashAuditPages } from "@/features/financial/cash-audit/run.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;
const path = "/api/jobs/cash-audit";
type Context = { params: Promise<Record<string, never>> };
const inputSchema = z.object({ unitId: z.string().min(1).max(200).regex(/^[^/\\\u0000]+$/) }).strict();
function service(request: NextRequest) {
  const expected = process.env.CASH_AUDIT_JOB_SECRET?.trim() ?? "";
  const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const left = Buffer.from(provided), right = Buffer.from(expected);
  if (!expected || left.length !== right.length || !timingSafeEqual(left, right))
    throw new AppError({ code: "CASH_AUDIT_JOB_UNAUTHORIZED", kind: "AUTHENTICATION" });
  return { service: "cash-audit-scheduler" };
}
const getContract = defineSecurityContract({ schemaVersion: 1, id: "jobs.cash-audit.units", version: 1,
  surface: { method: "GET", path }, exposure: "internal-service", identity: { kind: "service-job", service: "cash-audit-scheduler" },
  authorization: { kind: "custom", strategy: "cash-audit-job-secret" }, resourceScope: { kind: "workspace" },
  input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const postContract = defineSecurityContract({ schemaVersion: 1, id: "jobs.cash-audit.run", version: 1,
  surface: { method: "POST", path }, exposure: "internal-service", identity: { kind: "service-job", service: "cash-audit-scheduler" },
  authorization: { kind: "custom", strategy: "cash-audit-job-secret" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "jobs.cash-audit.unit", unknownFields: "reject" },
  effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
const getEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, { service: string }, undefined, { workspaceId: string }>({
  id: "cash-audit-job-units-v1", guarantees: ["authenticated-service", "authorization:cash-audit-job-secret", "workspace-scoped"],
  async enforce({ request }) { return { actor: service(request), input: undefined, resource: { workspaceId: WORKSPACE_ID } }; },
});
const postEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, { service: string }, z.infer<typeof inputSchema>, { workspaceId: string; unitId: string }>({
  id: "cash-audit-job-unit-v1", guarantees: ["authenticated-service", "authorization:cash-audit-job-secret", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = service(request);
    const parsed = inputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_AUDIT_JOB_INPUT_INVALID", kind: "VALIDATION" });
    return { actor, input: parsed.data, resource: { workspaceId: WORKSPACE_ID, unitId: parsed.data.unitId } };
  },
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async () => {
  const current = await db.collection("cashAuditConfigs").doc(WORKSPACE_ID).get();
  const parsed = cashAuditConfigSchema.safeParse(current.get("config"));
  const enabled = parsed.success && parsed.data.enabled;
  const modelsDisabled = enabled && parsed.data.maxModelCalls === 0;
  return NextResponse.json({ unitIds: enabled && !modelsDisabled ? parsed.data.unitIds : [],
    configured: parsed.success, enabled, ...(modelsDisabled ? { reason: "MODELS_DISABLED" } : {}) },
  { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  NextResponse.json(await runCashAuditPages(security.input.unitId), { headers: { "Cache-Control": "private, no-store" } }));

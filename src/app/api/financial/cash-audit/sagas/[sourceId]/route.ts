import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { readCashAuditSaga, recoverCashAuditSaga } from "@/features/financial/cash-audit/recovery.server";

const path = "/api/financial/cash-audit/sagas/[sourceId]";
const sourceIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
const bodySchema = z.object({ expectedVersion: z.number().int().min(0), reason: z.string().trim().min(3).max(500) }).strict();
type Context = { params: Promise<{ sourceId: string }> };
const readContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.saga.read", version: 1,
  surface: { method: "GET", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-audit.configure" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-audit.saga-id", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const writeContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.saga.recover", version: 1,
  surface: { method: "POST", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-audit.configure" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-audit.saga-recovery", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
async function user(request: NextRequest) {
  return requireUser(request).catch(() => { throw new AppError({ code: "CASH_AUDIT_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
}
const readEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, { sourceId: string }, { workspaceId: string; unitId: string }>({
  id: "cash-audit-saga-read-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request, routeContext }) {
    const actor = await user(request), parsed = sourceIdSchema.safeParse((await routeContext.params).sourceId);
    if (!parsed.success) throw new AppError({ code: "CASH_AUDIT_SOURCE_INVALID", kind: "VALIDATION" });
    const saga = await readCashAuditSaga(actor, parsed.data);
    return { actor, input: { sourceId: parsed.data }, resource: { workspaceId: actor.workspace_id, unitId: saga.unitId } };
  },
});
const writeEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext,
  { sourceId: string; body: z.infer<typeof bodySchema> }, { workspaceId: string; unitId: string }>({
  id: "cash-audit-saga-recover-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request, routeContext }) {
    const actor = await user(request), parsed = sourceIdSchema.safeParse((await routeContext.params).sourceId);
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !body.success) throw new AppError({ code: "CASH_AUDIT_RECOVERY_INVALID", kind: "VALIDATION" });
    const saga = await readCashAuditSaga(actor, parsed.data);
    return { actor, input: { sourceId: parsed.data, body: body.data }, resource: { workspaceId: actor.workspace_id, unitId: saga.unitId } };
  },
});
export const GET = secureRoute({ contract: readContract, enforcer: readEnforcer }, async ({ security }) =>
  NextResponse.json(await readCashAuditSaga(security.actor, security.input.sourceId),
    { headers: { "Cache-Control": "private, no-store" } }));
export const POST = secureRoute({ contract: writeContract, enforcer: writeEnforcer }, async ({ security }) =>
  NextResponse.json(await recoverCashAuditSaga(security.actor, security.input.sourceId, security.input.body),
    { headers: { "Cache-Control": "private, no-store" } }));

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { canUseCashClosure } from "@/features/financial/cash-closures/access.server";
import { runCashAuditPages } from "@/features/financial/cash-audit/run.server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

type Context = { params: Promise<Record<string, never>> };
const path = "/api/financial/cash-audit/windows";
const id = z.string().min(1).max(200).regex(/^[^/\\\u0000]+$/);
const getSchema = z.object({ unitId: id, cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
const postSchema = z.object({ unitId: id }).strict();
const getContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.windows.read", version: 1,
  surface: { method: "GET", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.view" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-audit.windows-query", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const postContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.windows.run", version: 1,
  surface: { method: "POST", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-audit.configure" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-audit.run", unknownFields: "reject" },
  effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
async function authenticate(request: NextRequest) {
  return requireUser(request).catch(() => { throw new AppError({ code: "CASH_AUDIT_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
}
const getEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof getSchema>, { workspaceId: string; unitId: string }>({
  id: "cash-audit-windows-read-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await authenticate(request);
    const query = Object.fromEntries(request.nextUrl.searchParams);
    const parsed = getSchema.safeParse(query);
    if (!parsed.success || request.nextUrl.searchParams.size !== Object.keys(query).length)
      throw new AppError({ code: "CASH_AUDIT_QUERY_INVALID", kind: "VALIDATION" });
    if (!canUseCashClosure(actor, "view", parsed.data.unitId)) throw new AppError({ code: "CASH_AUDIT_UNIT_FORBIDDEN", kind: "AUTHORIZATION" });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id, unitId: parsed.data.unitId } };
  },
});
const postEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof postSchema>, { workspaceId: string; unitId: string }>({
  id: "cash-audit-windows-run-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = await authenticate(request);
    const parsed = postSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_AUDIT_RUN_INVALID", kind: "VALIDATION" });
    if (!actor.isDefaultAdmin || actor.workspace_id !== WORKSPACE_ID || !canUseCashClosure(actor, "view", parsed.data.unitId))
      throw new AppError({ code: "CASH_AUDIT_RUN_FORBIDDEN", kind: "AUTHORIZATION" });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id, unitId: parsed.data.unitId } };
  },
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) => {
  let query = db.collection("cashAuditWindows").where("workspaceId", "==", security.actor.workspace_id)
    .where("unitId", "==", security.input.unitId).orderBy("runDate", "desc").limit(31);
  if (security.input.cursor) {
    const cursor = await db.collection("cashAuditWindows").doc(security.input.cursor).get();
    if (!cursor.exists || cursor.get("workspaceId") !== security.actor.workspace_id || cursor.get("unitId") !== security.input.unitId)
      throw new AppError({ code: "CASH_AUDIT_CURSOR_INVALID", kind: "VALIDATION" });
    query = query.startAfter(cursor);
  }
  const rows = await query.get();
  return NextResponse.json({ windows: rows.docs.slice(0, 30).map(row => ({ id: row.id, from: row.get("from"), through: row.get("through"),
    runDate: row.get("runDate"), status: row.get("status"), nextDay: row.get("nextDay"), pending: row.get("pending"),
    pendingDays: row.get("pendingDays") ?? 0, visits: row.get("visits") ?? 0,
    modelReservations: row.get("modelReservations") ?? 0, resumeAt: row.get("resumeAt") ?? null,
    processed: row.get("processed"), reason: row.get("reason") ?? null, updatedAt: row.get("updatedAt") })),
    nextCursor: rows.size > 30 ? rows.docs[29].id : null }, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  NextResponse.json(await runCashAuditPages(security.input.unitId), { headers: { "Cache-Control": "private, no-store" } }));

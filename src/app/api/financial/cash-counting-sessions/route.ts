import { NextRequest, NextResponse } from "next/server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { assertCashClosureAccess, cashClosureActor } from "@/features/financial/cash-closures/access.server";
import { canViewCashCountingSession } from "@/features/financial/cash-counting-sessions/access.server";
import { createCashCountingSession, listCashCountingSessions } from "@/features/financial/cash-counting-sessions/repository.server";
import { createCashCountingSessionSchema } from "@/features/financial/cash-counting-sessions/schemas";
import { resolveCountingKiosk, depositCountCapabilities } from "@/features/financial/cash-counting-sessions/operator-catalog.server";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const getContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-counting-session.list", version: 1,
  surface: { method: "GET", path: "/api/financial/cash-counting-sessions" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.view" }, resourceScope: { kind: "workspace" }, input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const postContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-counting-session.create", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-counting-sessions" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.approve" }, resourceScope: { kind: "unit" }, input: { kind: "schema", schema: "financial.cash-counting-session.create", unknownFields: "reject" }, effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
async function authenticate(request: NextRequest) {
  return requireUser(request).catch(() => { throw new AppError({ code: "AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION" }); });
}
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, undefined, undefined>({
  id: "financial-cash-counting-session-list-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await authenticate(request);
    try { assertCashClosureAccess(actor, "view"); } catch { throw new AppError({ code: "CASH_COUNTING_SESSION_VIEW_FORBIDDEN", kind: "AUTHORIZATION" }); }
    return { actor, input: undefined, resource: undefined };
  },
});
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, { kioskIds: string[] }, Array<{ id: string; name: string }>>({
  id: "financial-cash-counting-session-create-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = await authenticate(request), parsed = createCashCountingSessionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_COUNTING_SESSION_INVALID", kind: "VALIDATION" });
    try { for (const id of parsed.data.kioskIds) assertCashClosureAccess(actor, "approve", id); }
    catch { throw new AppError({ code: "CASH_COUNTING_SESSION_CREATE_FORBIDDEN", kind: "AUTHORIZATION" }); }
    const units = await Promise.all(parsed.data.kioskIds.map(id => resolveCountingKiosk(actor.workspace_id, id)));
    return { actor, input: parsed.data, resource: units.map(unit => ({ id: unit.id, name: unit.name })) };
  },
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) => {
  const sessions = (await listCashCountingSessions(security.actor.workspace_id)).filter(session => canViewCashCountingSession(security.actor, session));
  return NextResponse.json({ sessions, capabilities: depositCountCapabilities() }, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) => {
  const session = await createCashCountingSession({ workspaceId: security.actor.workspace_id, units: security.resource, actor: cashClosureActor(security.actor) }).catch(cause => {
    if (cause instanceof Error && cause.message.includes("Já existe uma sessão aberta")) throw new AppError({ code: "CASH_COUNTING_SESSION_SCOPE_LOCKED", kind: "CONFLICT", safeMessage: "Já existe sessão aberta em uma das unidades." });
    throw cause;
  });
  return NextResponse.json({ session, capabilities: depositCountCapabilities() }, { status: 201 });
});

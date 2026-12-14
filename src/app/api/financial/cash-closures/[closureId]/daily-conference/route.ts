import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { assertCashClosureAccess } from "@/features/financial/cash-closures/access.server";
import { readCashConferenceBase } from "@/features/financial/cash-closures/repository.server";
import { cashConferenceDto } from "@/features/financial/cash-closures/conference-dto";
import { observeCashConference } from "@/features/financial/cash-closures/daily-conference.server";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const maxDuration = 180;
type RouteContext = { params: Promise<{ closureId: string }> };
type Base = NonNullable<Awaited<ReturnType<typeof readCashConferenceBase>>>;
const bodySchema = z.object({}).strict();
const getContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-closure.daily-conference.read", version: 1,
  surface: { method: "GET", path: "/api/financial/cash-closures/[closureId]/daily-conference" }, exposure: "authenticated",
  identity: { kind: "active-user" }, authorization: { kind: "permission", action: "financial.cash-closures.view" }, resourceScope: { kind: "unit" },
  input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const postContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-closure.daily-conference.observe", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-closures/[closureId]/daily-conference" }, exposure: "authenticated",
  identity: { kind: "active-user" }, authorization: { kind: "permission", action: "financial.cash-closures.resync" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-closure.daily-conference", unknownFields: "reject" }, effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
function enforcer(action: "view" | "resync") {
  return defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, Record<string, never>, { closureId: string; base: Base }>({
    id: `financial-cash-daily-conference-${action}-v1`,
    guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
    async enforce({ request, routeContext }) {
      const actor = await requireUser(request).catch(cause => { throw new AppError({ code: "CASH_DIAGNOSTIC_AUTH_REQUIRED", kind: "AUTHENTICATION", cause }); });
      if (action === "resync" && !bodySchema.safeParse(await request.json().catch(() => null)).success) throw new AppError({ code: "CASH_DIAGNOSTIC_INPUT_INVALID", kind: "VALIDATION" });
      const { closureId } = await routeContext.params;
      if (!closureId || closureId.length > 200 || closureId.includes("/")) throw new AppError({ code: "CASH_DIAGNOSTIC_INPUT_INVALID", kind: "VALIDATION" });
      const base = await readCashConferenceBase(closureId);
      if (!base) throw new AppError({ code: "CASH_DIAGNOSTIC_NOT_FOUND", kind: "NOT_FOUND" });
      if (base.closure.workspaceId !== actor.workspace_id) throw new AppError({ code: "CASH_DIAGNOSTIC_FORBIDDEN", kind: "AUTHORIZATION" });
      try { assertCashClosureAccess(actor, action, base.closure.kioskId); }
      catch (cause) { throw new AppError({ code: "CASH_DIAGNOSTIC_FORBIDDEN", kind: "AUTHORIZATION", cause }); }
      return { actor, input: {}, resource: { closureId, base } };
    },
  });
}
export const GET = secureRoute({ contract: getContract, enforcer: enforcer("view") }, async ({ security }) =>
  NextResponse.json(cashConferenceDto(security.resource.base.closure, security.resource.base.lines, security.resource.base.diagnostic, security.resource.base.operators), { headers: { "Cache-Control": "private, no-store" } }));
export const POST = secureRoute({ contract: postContract, enforcer: enforcer("resync") }, async ({ security, request, observation }) => {
  const { closure } = security.resource.base;
  try {
    return NextResponse.json(await observeCashConference({ workspaceId: closure.workspaceId, date: closure.date, context: security.actor,
      signal: request.signal, observation: { source: "api", requestId: observation.requestId, correlationId: observation.correlationId }, unit: { id: closure.kioskId, name: closure.kioskName, pdvFilialId: closure.pdvFilialId } }), { headers: { "Cache-Control": "private, no-store" } });
  } catch { throw new AppError({ code: "CASH_DIAGNOSTIC_OBSERVATION_FAILED", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível consultar a conferência. As contagens foram preservadas." }); }
});

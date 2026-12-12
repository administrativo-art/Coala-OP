import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { assertCashClosureAccess } from "@/features/financial/cash-closures/access.server";
import { getCashClosure } from "@/features/financial/cash-closures/repository.server";
import { hydrateNativeCashConference } from "@/features/financial/cash-closures/service.server";
import { NativeConferenceError } from "@/features/financial/cash-closures/native-conference";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
const schema = z.object({ operatorId: z.string().trim().min(1).max(100).regex(/^[\w-]+$/) }).strict();
type RouteContext = { params: Promise<{ closureId: string }> };
const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-closure.native-conference", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-closures/[closureId]/native-conference" },
  exposure: "authenticated", identity: { kind: "active-user" }, authorization: { kind: "permission", action: "financial.cash-closures.resync" },
  resourceScope: { kind: "unit" }, input: { kind: "schema", schema: "financial.cash-closure.native-conference", unknownFields: "reject" },
  effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, z.infer<typeof schema>, { workspaceId: string; unitId: string; closureId: string }>({
  id: "financial-cash-closure-native-conference-v1",
  guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch(cause => { throw new AppError({ code: "CASH_NATIVE_AUTH_REQUIRED", kind: "AUTHENTICATION", cause }); });
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_NATIVE_INPUT_INVALID", kind: "VALIDATION", cause: parsed.error });
    const { closureId } = await routeContext.params;
    const current = await getCashClosure(closureId);
    if (!current) throw new AppError({ code: "CASH_NATIVE_NOT_FOUND", kind: "NOT_FOUND" });
    if (current.closure.workspaceId !== actor.workspace_id) throw new AppError({ code: "CASH_NATIVE_FORBIDDEN", kind: "AUTHORIZATION" });
    try { assertCashClosureAccess(actor, "resync", current.closure.kioskId); }
    catch (cause) { throw new AppError({ code: "CASH_NATIVE_FORBIDDEN", kind: "AUTHORIZATION", cause }); }
    if (!current.lines.some(line => line.operatorId === parsed.data.operatorId)) throw new AppError({ code: "CASH_NATIVE_OPERATOR_NOT_FOUND", kind: "NOT_FOUND" });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id, unitId: current.closure.kioskId, closureId } };
  },
});

export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  try {
    return NextResponse.json(await hydrateNativeCashConference(security.resource.closureId, security.input.operatorId, security.actor), { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    if (cause instanceof NativeConferenceError) throw new AppError({ code: "CASH_NATIVE_SOURCE_INVALID", kind: "VALIDATION", safeMessage: "A conferência do PDV não pôde ser vinculada a este operador.", cause });
    throw new AppError({ code: "CASH_NATIVE_IMPORT_FAILED", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível atualizar a conferência do PDV.", cause });
  }
});

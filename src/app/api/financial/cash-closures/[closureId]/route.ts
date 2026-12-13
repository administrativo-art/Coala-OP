import { NextRequest, NextResponse } from "next/server";

import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import {
  assertCashClosureAccess,
  canUseCashClosure,
  cashClosureActor,
  cashClosureSeniorDivergenceCents,
} from "@/features/financial/cash-closures/access.server";
import { loadCashClosureOperatorAvatarUrls } from "@/features/financial/cash-closures/operator-avatars.server";
import {
  getCashClosure,
  getCashClosureHeader,
  saveCashClosureDraft,
} from "@/features/financial/cash-closures/repository.server";
import { saveCashClosureDraftSchema } from "@/features/financial/cash-closures/schemas";
import { getOpenCashCountingSessionForScope } from "@/features/financial/cash-counting-sessions/repository.server";
import { AppError } from "@/lib/observability";

import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ closureId: string }> };

async function loadAuthorized(request: NextRequest, routeContext: RouteContext, permission: "view" | "edit") {
  const context = await requireUser(request).catch((cause) => {
    throw new AppError({ code: "CASH_CLOSURE_AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION", cause });
  });
  const { closureId } = await routeContext.params;
  if (!closureId || closureId.includes("/") || closureId.length > 300) throw new AppError({ code: "CASH_CLOSURE_INPUT_INVALID", kind: "VALIDATION" });
  const header = await getCashClosureHeader(closureId);
  if (!header || header.workspaceId !== context.workspace_id) throw new AppError({ code: "CASH_CLOSURE_NOT_FOUND", kind: "NOT_FOUND" });
  try { assertCashClosureAccess(context, permission, header.kioskId); }
  catch { throw new AppError({ code: "CASH_CLOSURE_VIEW_FORBIDDEN", kind: "AUTHORIZATION" }); }
  const result = await getCashClosure(closureId, { includeIndependent: true, authorizationContext: context });
  if (!result) throw new AppError({ code: "CASH_CLOSURE_NOT_FOUND", kind: "NOT_FOUND" });
  try {
    assertCashClosureAccess(context, permission, result.closure.kioskId);
  } catch (cause) {
    throw new AppError({ code: "CASH_CLOSURE_VIEW_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  return { context, closureId, result };
}

type Resource = Awaited<ReturnType<typeof loadAuthorized>>;
type DraftInput = ReturnType<typeof saveCashClosureDraftSchema.parse>;
const getContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-closure.read", version: 1,
  surface: { method: "GET", path: "/api/financial/cash-closures/[closureId]" }, exposure: "authenticated", identity: { kind: "active-user" }, authorization: { kind: "permission", action: "financial.cash-closures.view" },
  resourceScope: { kind: "unit" }, input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const patchContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-closure.draft", version: 1,
  surface: { method: "PATCH", path: "/api/financial/cash-closures/[closureId]" }, exposure: "authenticated", identity: { kind: "active-user" }, authorization: { kind: "permission", action: "financial.cash-closures.edit-or-approve" },
  resourceScope: { kind: "unit" }, input: { kind: "schema", schema: "financial.cash-closure.draft", unknownFields: "reject" }, effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const getEnforcer = defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, undefined, Resource>({
  id: "financial-cash-closure-read-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request, routeContext }) { const resource = await loadAuthorized(request, routeContext, "view"); return { actor: resource.context, input: undefined, resource }; },
});
const patchEnforcer = defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, DraftInput, Resource>({
  id: "financial-cash-closure-draft-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request, routeContext }) {
    const resource = await loadAuthorized(request, routeContext, "view");
    const parsed = saveCashClosureDraftSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_CLOSURE_DRAFT_INVALID", kind: "VALIDATION" });
    if (!canUseCashClosure(resource.context, "edit", resource.result.closure.kioskId) && !canUseCashClosure(resource.context, "approve", resource.result.closure.kioskId)) throw new AppError({ code: "CASH_CLOSURE_DRAFT_FORBIDDEN", kind: "AUTHORIZATION" });
    return { actor: resource.context, input: parsed.data, resource };
  },
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) => {
    const { result } = security.resource;
    const [operatorAvatars, activeCountingSession] = await Promise.all([
      loadCashClosureOperatorAvatarUrls({
        kioskId: result.closure.kioskId,
        operators: Array.from(new Map(
          result.lines.map((line) => [line.operatorId, { id: line.operatorId, name: line.operatorName }]),
        ).values()),
      }),
      getOpenCashCountingSessionForScope({
        workspaceId: result.closure.workspaceId,
        kioskId: result.closure.kioskId,
        year: result.closure.year,
        month: result.closure.month,
      }),
    ]);
    return NextResponse.json({
      ...result,
      operatorAvatars,
      activeCountingSessionId: activeCountingSession?.id ?? null,
      settings: { seniorDivergenceCents: cashClosureSeniorDivergenceCents() },
    }, { headers: { "Cache-Control": "private, no-store" } });
});

function mapDraftError(cause: unknown): never {
  if (cause instanceof AppError) throw cause;
  const message = cause instanceof Error ? cause.message : "";
  if (message.includes("sessão") || message.includes("Sessão")) {
    throw new AppError({
      code: "CASH_CLOSURE_COUNTING_SESSION_REQUIRED",
      kind: "CONFLICT",
      safeMessage: "Abra esta unidade e competência por uma sessão de contagem para fazer a conferência do Financeiro.",
      cause,
    });
  }
  if (message.includes("não encontrado") || message.includes("não pertencem")) {
    throw new AppError({ code: "CASH_CLOSURE_LINE_NOT_FOUND", kind: "NOT_FOUND", cause });
  }
  if (message.includes("não finalizados")) {
    throw new AppError({ code: "CASH_CLOSURE_DRAFT_STATE_CONFLICT", kind: "CONFLICT", cause });
  }
  if (message.includes("sem autorização")) {
    throw new AppError({ code: "CASH_CLOSURE_DRAFT_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  throw cause;
}

export const PATCH = secureRoute({ contract: patchContract, enforcer: patchEnforcer }, async ({ security }) => {
    const { context, closureId, result } = security.resource;
    const parsed = { data: security.input };
    const editReported = canUseCashClosure(context, "edit", result.closure.kioskId);
    const editCounted = canUseCashClosure(context, "approve", result.closure.kioskId);
    const saved = await saveCashClosureDraft(
      closureId,
      parsed.data.lines,
      cashClosureActor(context),
      {
        authorizationContext: context,
        editReported,
        editCounted,
        requireCountingSessionForCountedChanges: true,
        countingSessionId: parsed.data.countingSessionId,
        canManageCountingSessionOfOthers:
          context.isDefaultAdmin || context.permissions.financial?.cashClosures?.reopen === true,
      },
    ).catch(mapDraftError);
    return NextResponse.json(result.depositCountEvidence?.length ? await getCashClosure(closureId, { includeIndependent: true, authorizationContext: context }) : saved);
});

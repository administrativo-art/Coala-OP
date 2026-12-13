import "server-only";
import type { NextRequest } from "next/server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { assertDepositCountSessionAccess, getCashCountingSessionSummary } from "./repository.server";
import type { CashCountingSession } from "./types";

export type OperatorRouteContext = { params: Promise<{ sessionId: string; id?: string }> };
export function operatorRouteEnforcer<T>(id: string, parse: (request: NextRequest) => Promise<T>, permission: "view" | "approve" = "approve") {
  return defineSecurityEnforcer<NextRequest, OperatorRouteContext, unknown, ServerUserContext, T, CashCountingSession>({
    id,
    guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
    async enforce({ request, routeContext }) {
      const actor = await requireUser(request).catch(() => { throw new AppError({ code: "DEPOSIT_COUNT_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
      const { sessionId, id: recordId } = await routeContext.params;
      if (!/^[a-f0-9-]{36}$/i.test(sessionId) || recordId && !/^[a-f0-9]{64}$/.test(recordId)) throw new AppError({ code: "DEPOSIT_COUNT_INPUT_INVALID", kind: "VALIDATION" });
      const session = await getCashCountingSessionSummary(sessionId);
      if (!session) throw new AppError({ code: "DEPOSIT_COUNT_SESSION_NOT_FOUND", kind: "NOT_FOUND" });
      try { assertDepositCountSessionAccess(actor, session, permission); }
      catch { throw new AppError({ code: "DEPOSIT_COUNT_SESSION_FORBIDDEN", kind: "AUTHORIZATION" }); }
      return { actor, resource: session, input: await parse(request) };
    },
  });
}

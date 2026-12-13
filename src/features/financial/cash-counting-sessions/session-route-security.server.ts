import "server-only";
import type { NextRequest } from "next/server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { getCashCountingSessionSummary } from "./repository.server";
import { assertCashCountingSessionClosureAccess, assertCashCountingSessionDepositAccess, canManageCashCountingSessionsOfOthers } from "./access.server";
import type { CashCountingSession } from "./types";

type RouteContext = { params: Promise<{ sessionId: string }> };
/** All-unit action and management checks precede any operator details or business mutation. */
export function countingSessionMutationEnforcer<T>(id: string, parse: (request: NextRequest) => Promise<T>, mode: "count" | "deposit") {
  return defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, T, CashCountingSession>({
    id, guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
    async enforce({ request, routeContext }) {
      const actor = await requireUser(request).catch(() => { throw new AppError({ code: "CASH_COUNTING_SESSION_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
      const { sessionId } = await routeContext.params;
      if (!/^[a-f0-9-]{36}$/i.test(sessionId)) throw new AppError({ code: "CASH_COUNTING_SESSION_INPUT_INVALID", kind: "VALIDATION" });
      const session = await getCashCountingSessionSummary(sessionId);
      if (!session || session.workspaceId !== actor.workspace_id) throw new AppError({ code: "CASH_COUNTING_SESSION_NOT_FOUND", kind: "NOT_FOUND" });
      if (!Array.isArray(session.kioskIds) || !session.kioskIds.length
        || session.openedBy !== actor.decoded.uid && !canManageCashCountingSessionsOfOthers(actor))
        throw new AppError({ code: "CASH_COUNTING_SESSION_FORBIDDEN", kind: "AUTHORIZATION" });
      try {
        if (mode === "count") assertCashCountingSessionClosureAccess(actor, "approve", session);
        else assertCashCountingSessionDepositAccess(actor, session);
      } catch { throw new AppError({ code: "CASH_COUNTING_SESSION_FORBIDDEN", kind: "AUTHORIZATION" }); }
      return { actor, resource: session, input: await parse(request) };
    },
  });
}

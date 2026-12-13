import { NextRequest, NextResponse } from "next/server";
import { cashClosureActor } from "@/features/financial/cash-closures/access.server";
import { canManageCashCountingSessionsOfOthers } from "@/features/financial/cash-counting-sessions/access.server";
import { cancelCashCountingSession } from "@/features/financial/cash-counting-sessions/repository.server";
import { cancelCashCountingSessionSchema } from "@/features/financial/cash-counting-sessions/schemas";
import { countingSessionMutationEnforcer } from "@/features/financial/cash-counting-sessions/session-route-security.server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-counting-session.cancel", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-counting-sessions/[sessionId]/cancel" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.approve" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-counting-session.cancel", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = countingSessionMutationEnforcer("financial-cash-counting-session-cancel-v1", async (request: NextRequest) => {
  const parsed = cancelCashCountingSessionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: "CASH_COUNTING_SESSION_CANCEL_INVALID", kind: "VALIDATION" });
  return parsed.data;
}, "count");
export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const context = security.actor, sessionId = security.resource.id, parsed = { data: security.input };
  const session = await cancelCashCountingSession({
    workspaceId: context.workspace_id,
    sessionId,
    reason: parsed.data.reason,
    actor: cashClosureActor(context),
    canManageOthers: canManageCashCountingSessionsOfOthers(context),
  }).catch((cause) => {
    const message = cause instanceof Error ? cause.message : "";
    if (message.includes("em uso por")) {
      throw new AppError({
        code: "CASH_COUNTING_SESSION_CANCEL_FORBIDDEN",
        kind: "AUTHORIZATION",
        safeMessage: "Esta sessão está sob responsabilidade de outra pessoa.",
        cause,
      });
    }
    throw new AppError({
      code: "CASH_COUNTING_SESSION_CANCEL_CONFLICT",
      kind: "CONFLICT",
      safeMessage: "Somente uma sessão aberta e sem operadores finalizados pode ser cancelada.",
      cause,
    });
  });
  return NextResponse.json({ session });
});

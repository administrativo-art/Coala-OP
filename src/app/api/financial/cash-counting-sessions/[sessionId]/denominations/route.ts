import { NextRequest, NextResponse } from "next/server";
import { cashClosureActor } from "@/features/financial/cash-closures/access.server";
import { canManageCashCountingSessionsOfOthers } from "@/features/financial/cash-counting-sessions/access.server";
import { confirmCashCountingSessionDenominations } from "@/features/financial/cash-counting-sessions/repository.server";
import { confirmCashCountingDenominationsSchema } from "@/features/financial/cash-counting-sessions/schemas";
import { countingSessionMutationEnforcer } from "@/features/financial/cash-counting-sessions/session-route-security.server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-counting-session.denominations", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-counting-sessions/[sessionId]/denominations" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-deposits.issue" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-counting-session.denominations", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = countingSessionMutationEnforcer("financial-cash-counting-session-denominations-v1", async (request: NextRequest) => {
  const parsed = confirmCashCountingDenominationsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: "CASH_COUNTING_DENOMINATIONS_INVALID", kind: "VALIDATION" });
  return parsed.data;
}, "deposit");
export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const context = security.actor, sessionId = security.resource.id, parsed = { data: security.input };
  const result = await confirmCashCountingSessionDenominations({
    workspaceId: context.workspace_id,
    sessionId,
    entries: parsed.data.denominations,
    actor: cashClosureActor(context),
    canManageOthers: canManageCashCountingSessionsOfOthers(context),
  }).catch((cause) => {
    const message = cause instanceof Error ? cause.message : "";
    if (message.includes("em uso por")) {
      throw new AppError({
        code: "CASH_COUNTING_DENOMINATIONS_FORBIDDEN",
        kind: "AUTHORIZATION",
        safeMessage: "Esta sessão está sob responsabilidade de outra pessoa.",
        cause,
      });
    }
    if (message.includes("total físico") || message.includes("sessão") || message.includes("Sessão")) {
      throw new AppError({
        code: "CASH_COUNTING_DENOMINATIONS_CONFLICT",
        kind: "CONFLICT",
        safeMessage: "O total físico precisa conferir com o valor elegível de uma sessão encerrada.",
        cause,
      });
    }
    throw cause;
  });
  return NextResponse.json(result);
});

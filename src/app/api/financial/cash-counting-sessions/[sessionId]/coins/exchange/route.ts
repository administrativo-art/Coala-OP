import { NextRequest, NextResponse } from "next/server";
import { cashClosureActor } from "@/features/financial/cash-closures/access.server";
import { canManageCashCountingSessionsOfOthers } from "@/features/financial/cash-counting-sessions/access.server";
import { exchangeCashCountingSessionCoins } from "@/features/financial/cash-counting-sessions/repository.server";
import { confirmCashCountingDenominationsSchema } from "@/features/financial/cash-counting-sessions/schemas";
import { countingSessionMutationEnforcer } from "@/features/financial/cash-counting-sessions/session-route-security.server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-counting-session.coins-exchange", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-counting-sessions/[sessionId]/coins/exchange" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-deposits.issue" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-counting-session.coins-exchange", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = countingSessionMutationEnforcer("financial-cash-counting-session-coins-exchange-v1", async (request: NextRequest) => {
  const parsed = confirmCashCountingDenominationsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: "CASH_COIN_EXCHANGE_INVALID", kind: "VALIDATION" });
  return parsed.data;
}, "deposit");
export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const context = security.actor, sessionId = security.resource.id, parsed = { data: security.input };
  const result = await exchangeCashCountingSessionCoins({
    workspaceId: context.workspace_id,
    sessionId,
    entries: parsed.data.denominations,
    actor: cashClosureActor(context),
    canManageOthers: canManageCashCountingSessionsOfOthers(context),
  }).catch((cause) => {
    throw new AppError({
      code: "CASH_COIN_EXCHANGE_CONFLICT",
      kind: "CONFLICT",
      safeMessage: "A troca deve conter somente cédulas e não pode ultrapassar o saldo de moedas da sessão.",
      cause,
    });
  });
  return NextResponse.json(result);
});

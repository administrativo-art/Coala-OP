import { NextRequest, NextResponse } from "next/server";
import { cashClosureActor } from "@/features/financial/cash-closures/access.server";
import { canManageCashCountingSessionsOfOthers } from "@/features/financial/cash-counting-sessions/access.server";
import { saveCashCountingSessionDraftPosition } from "@/features/financial/cash-counting-sessions/repository.server";
import { saveCashCountingSessionDraftPositionSchema } from "@/features/financial/cash-counting-sessions/schemas";
import { countingSessionMutationEnforcer } from "@/features/financial/cash-counting-sessions/session-route-security.server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-counting-session.draft-position", version: 1,
  surface: { method: "PATCH", path: "/api/financial/cash-counting-sessions/[sessionId]/draft-position" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.approve" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-counting-session.draft-position", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = countingSessionMutationEnforcer("financial-cash-counting-session-draft-position-v1", async (request: NextRequest) => {
  const parsed = saveCashCountingSessionDraftPositionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: "CASH_COUNTING_SESSION_DRAFT_POSITION_INVALID", kind: "VALIDATION" });
  return parsed.data;
}, "count");
export const PATCH = secureRoute({ contract, enforcer }, async ({ security }) => {
  const context = security.actor, sessionId = security.resource.id, parsed = { data: security.input };
  const session = await saveCashCountingSessionDraftPosition({
    workspaceId: context.workspace_id,
    sessionId,
    kioskId: parsed.data.kioskId,
    date: parsed.data.date,
    actor: cashClosureActor(context),
    canManageOthers: canManageCashCountingSessionsOfOthers(context),
  }).catch((cause) => {
    const message = cause instanceof Error ? cause.message : "";
    if (message.includes("em uso por")) {
      throw new AppError({
        code: "CASH_COUNTING_SESSION_DRAFT_POSITION_FORBIDDEN",
        kind: "AUTHORIZATION",
        safeMessage: "Esta sessão está sob responsabilidade de outra pessoa.",
        cause,
      });
    }
    throw new AppError({
      code: "CASH_COUNTING_SESSION_DRAFT_POSITION_CONFLICT",
      kind: "CONFLICT",
      safeMessage: "A unidade não está disponível nesta sessão de contagem.",
      cause,
    });
  });
  return NextResponse.json({ session });
});

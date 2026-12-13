import { NextRequest, NextResponse } from "next/server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { AppError } from "@/lib/observability/app-error";
import { correctDepositCountSchema } from "@/features/financial/cash-counting-sessions/schemas";
import { correctManualDepositCount } from "@/features/financial/cash-counting-sessions/repository.server";
import { operatorRouteEnforcer } from "@/features/financial/cash-counting-sessions/operator-route-security.server";
import { assertCashClosureAccess } from "@/features/financial/cash-closures/access.server";
const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.deposit-count.correct", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-counting-sessions/[sessionId]/operators/[id]/correction" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.reopen" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.deposit-count.correct", unknownFields: "reject" }, effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = operatorRouteEnforcer("financial-deposit-count-correct-v1", async (request: NextRequest) => {
  const parsed = correctDepositCountSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: "DEPOSIT_COUNT_INPUT_INVALID", kind: "VALIDATION" }); return parsed.data;
});
export const POST = secureRoute({ contract, enforcer }, async ({ security, routeContext }) => {
  for (const kioskId of security.resource.kioskIds) try { assertCashClosureAccess(security.actor, "reopen", kioskId); }
  catch { throw new AppError({ code: "DEPOSIT_COUNT_CORRECTION_FORBIDDEN", kind: "AUTHORIZATION" }); }
  const { id } = await routeContext.params;
  return NextResponse.json(await correctManualDepositCount(security.resource.id, id!, security.input, security.actor));
});

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCashCountingSession } from "@/features/financial/cash-counting-sessions/repository.server";
import { AppError } from "@/lib/observability";

import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { operatorRouteEnforcer } from "@/features/financial/cash-counting-sessions/operator-route-security.server";
import { depositCountCapabilities } from "@/features/financial/cash-counting-sessions/operator-catalog.server";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(100),
  afterFinalizedAt: z.string().datetime({ offset: true }).optional(),
  afterId: z.string().trim().min(1).max(500).optional(),
}).strict().superRefine((value, context) => {
  if (Boolean(value.afterFinalizedAt) !== Boolean(value.afterId)) {
    context.addIssue({ code: "custom", message: "O cursor de operadores está incompleto." });
  }
});

const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-counting-session.read", version: 1,
  surface: { method: "GET", path: "/api/financial/cash-counting-sessions/[sessionId]" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.view" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-counting-session.page", unknownFields: "reject" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const enforcer = operatorRouteEnforcer("financial-cash-counting-session-read-v1", async (request: NextRequest) => {
  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) throw new AppError({ code: "CASH_COUNTING_SESSION_QUERY_INVALID", kind: "VALIDATION" });
  return parsed.data;
}, "view");
export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const input = security.input;
  const result = await getCashCountingSession(security.resource.id, { operatorLimit: input.limit,
    operatorCursor: input.afterFinalizedAt && input.afterId ? { finalizedAt: input.afterFinalizedAt, id: input.afterId } : null });
  return NextResponse.json({ ...result, capabilities: depositCountCapabilities() }, { headers: { "Cache-Control": "private, no-store" } });
});

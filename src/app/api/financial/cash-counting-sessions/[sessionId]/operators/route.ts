import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { AppError } from "@/lib/observability/app-error";
import { closureDateSchema } from "@/features/financial/cash-closures/schemas";
import { registerDepositCountSchema } from "@/features/financial/cash-counting-sessions/schemas";
import { registerManualDepositCount, lookupDepositCount } from "@/features/financial/cash-counting-sessions/repository.server";
import { loadCountingOperatorCatalog } from "@/features/financial/cash-counting-sessions/operator-catalog.server";
import { operatorRouteEnforcer } from "@/features/financial/cash-counting-sessions/operator-route-security.server";

export const runtime = "nodejs";
export const maxDuration = 120;
const path = "/api/financial/cash-counting-sessions/[sessionId]/operators";
const query = z.object({ kioskId: z.string().trim().min(1).max(160), refDate: closureDateSchema.optional(), operatorId: z.string().regex(/^\d+$/).max(100).optional(),
  afterOperatorId: z.string().regex(/^\d+$/).max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(100) }).strict().refine(value => !value.operatorId || !!value.refDate);
const getContract = defineSecurityContract({ schemaVersion: 1, id: "financial.deposit-count.catalog", version: 1,
  surface: { method: "GET", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.approve" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.deposit-count.catalog", unknownFields: "reject" }, effects: { mode: "external", audit: "none" }, errorExposure: "sanitized" });
const postContract = defineSecurityContract({ schemaVersion: 1, id: "financial.deposit-count.register", version: 1,
  surface: { method: "POST", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.approve" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.deposit-count.register", unknownFields: "reject" }, effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const getEnforcer = operatorRouteEnforcer("financial-deposit-count-catalog-v1", async (request: NextRequest) => {
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) throw new AppError({ code: "DEPOSIT_COUNT_INPUT_INVALID", kind: "VALIDATION" }); return parsed.data;
});
const postEnforcer = operatorRouteEnforcer("financial-deposit-count-register-v1", async (request: NextRequest) => {
  const parsed = registerDepositCountSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: "DEPOSIT_COUNT_INPUT_INVALID", kind: "VALIDATION" }); return parsed.data;
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security, request }) => {
  if (!security.resource.kioskIds.includes(security.input.kioskId)) throw new AppError({ code: "DEPOSIT_COUNT_UNIT_FORBIDDEN", kind: "AUTHORIZATION" });
  const catalog = await loadCountingOperatorCatalog(security.actor.workspace_id, security.input.kioskId, request.signal, security.input.refDate);
  const all = catalog.operators.sort((a, b) => a.operatorId.localeCompare(b.operatorId));
  const selected = all.filter(row => !security.input.afterOperatorId || row.operatorId.localeCompare(security.input.afterOperatorId) > 0);
  const operators = selected.slice(0, security.input.limit);
  const availability = security.input.operatorId && security.input.refDate ? await lookupDepositCount({ workspaceId: security.actor.workspace_id,
    kioskId: security.input.kioskId, refDate: security.input.refDate, operatorId: security.input.operatorId }, security.actor) : null;
  return NextResponse.json({ ...catalog, operators, availability, nextOperatorCursor: selected.length > operators.length ? operators.at(-1)?.operatorId : null }, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security, request }) =>
  NextResponse.json(await registerManualDepositCount(security.resource.id, security.input, security.actor, request.signal), { headers: { "Cache-Control": "private, no-store" } }));

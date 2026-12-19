import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { assertCashDepositBatchAccess } from "@/features/financial/cash-closures/access.server";
import { getInterCobrancaForBatch, refreshInterCobranca } from "@/features/financial/cash-deposits/inter-service.server";
import type { CashDepositBatch } from "@/features/financial/cash-deposits/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ batchId: string }> };
const schema = z.object({ batchId: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/) }).strict();
const bodySchema = z.object({}).strict();
type Input = z.infer<typeof schema>;
type Resource = NonNullable<Awaited<ReturnType<typeof getInterCobrancaForBatch>>>;

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.cash-deposit.refresh", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-deposits/[batchId]/refresh" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-deposits.view" },
  resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-deposit.refresh", unknownFields: "reject" },
  effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized",
});

function assertAccess(actor: ServerUserContext, batch: CashDepositBatch) {
  try {
    assertCashDepositBatchAccess(actor, "view", batch);
  } catch (cause) {
    throw new AppError({ code: "CASH_DEPOSIT_REFRESH_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
}

const enforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, Input, Resource>(contract, {
  authenticate: ({ request }) => requireUser(request).catch((cause) => {
    throw new AppError({ code: "AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION", cause });
  }),
  parseInput: async ({ request, routeContext }) => {
    const parsed = schema.safeParse(await routeContext.params);
    const body = request.body ? bodySchema.safeParse(await request.json().catch(() => null)) : null;
    if (!parsed.success || (body && !body.success) || request.nextUrl.searchParams.size) {
      throw new AppError({ code: "CASH_DEPOSIT_REFRESH_INPUT_INVALID", kind: "VALIDATION" });
    }
    return parsed.data;
  },
  loadResource: async ({ actor, input }) => {
    const current = await getInterCobrancaForBatch(input.batchId);
    if (!current || current.batch.workspaceId !== actor.workspace_id || actor.workspace_id !== WORKSPACE_ID) {
      throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
    }
    return current;
  },
  authorize: ({ actor, resource }) => assertAccess(actor, resource.batch),
  assertScope: ({ actor, resource, input }) => {
    if (resource.cobranca && (resource.cobranca.workspaceId !== actor.workspace_id
      || resource.cobranca.batchId !== input.batchId || resource.batch.interCobrancaId !== resource.cobranca.id)) {
      throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
    }
  },
});

export const POST = secureRoute({
  contract, enforcer, observability: { source: "api-financial", operation: "refresh-cash-deposit" },
}, async ({ security }) => {
  const { actor, input, resource } = security;
  if (!resource.cobranca) {
    throw new AppError({ code: "CASH_DEPOSIT_NOT_ISSUED", kind: "CONFLICT", safeMessage: "Este bloco ainda não possui cobrança Inter." });
  }
  const result = await refreshInterCobranca(resource.cobranca.id, {
    workspaceId: actor.workspace_id, batchId: input.batchId, assertAccess: (batch) => assertAccess(actor, batch),
  });
  // A consulta do depósito não concede leitura dos fechamentos recalculados.
  return NextResponse.json({
    cobranca: {
      status: result.cobranca.status,
      ledgerTransactionId: result.cobranca.ledgerTransactionId ?? null,
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
});

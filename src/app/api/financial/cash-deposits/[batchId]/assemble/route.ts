import { NextRequest, NextResponse } from "next/server";

import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import {
  assertCashDepositBatchAccess,
  cashClosureActor,
} from "@/features/financial/cash-closures/access.server";
import { getCashDepositBatch, assembleCashDepositBatch } from "@/features/financial/cash-deposits/repository.server";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ batchId: string }> };
type AssembleInput = Record<string, never>;
type AssembleResource = NonNullable<Awaited<ReturnType<typeof getCashDepositBatch>>>;

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "financial.cash-deposit.assemble",
  version: 1,
  surface: { method: "POST", path: "/api/financial/cash-deposits/[batchId]/assemble" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-deposit.issue" },
  resourceScope: { kind: "unit" },
  input: { kind: "none" },
  effects: { mode: "write", audit: "server-authoritative" },
  errorExposure: "sanitized",
});

const enforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, AssembleInput, AssembleResource>(contract, {
  authenticate: ({ request }) => requireUser(request).catch((cause) => {
      throw new AppError({ code: "AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION", cause });
  }),
  parseInput: async () => ({}),
  loadResource: async ({ actor, routeContext }) => {
    const { batchId } = await routeContext.params;
    const current = await getCashDepositBatch(batchId);
    if (!current || current.batch.workspaceId !== actor.workspace_id) {
      throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
    }
    return current;
  },
  authorize: ({ actor, resource }) => {
    try {
      // "Malote montado" reuses the issue permission: it never widens who may act on a deposit.
      assertCashDepositBatchAccess(actor, "issue", resource.batch);
    } catch (cause) {
      throw new AppError({ code: "CASH_DEPOSIT_ASSEMBLE_FORBIDDEN", kind: "AUTHORIZATION", cause });
    }
  },
  assertScope: ({ actor, resource }) => {
    if (resource.batch.workspaceId !== actor.workspace_id) {
      throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
    }
  },
});

export const POST = secureRoute({
  contract,
  enforcer,
  observability: { source: "api-financial", operation: "assemble-cash-deposit" },
}, async ({ security }) => {
  const batch = await assembleCashDepositBatch({
    workspaceId: security.actor.workspace_id,
    batchId: security.resource.batch.id,
    actor: cashClosureActor(security.actor),
  }).catch((cause) => {
    throw new AppError({
      code: "CASH_DEPOSIT_ASSEMBLE_CONFLICT",
      kind: "CONFLICT",
      safeMessage: "Este malote não está disponível para confirmar a montagem.",
      cause,
    });
  });
  return NextResponse.json({ batch }, { headers: { "Cache-Control": "private, no-store" } });
});

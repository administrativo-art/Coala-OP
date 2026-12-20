import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { assertCashDepositBatchAccess } from "@/features/financial/cash-closures/access.server";
import { getCashDepositBatch } from "@/features/financial/cash-deposits/repository.server";
import { cancelInterCobrancaForBatch } from "@/features/financial/cash-deposits/inter-service.server";
import { cancelCashDepositSchema } from "@/features/financial/cash-deposits/schemas";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ batchId: string }> };

export const POST = secureRoute({ ...employeeRoute<RouteContext>(
  "POST", "/api/financial/cash-deposits/[batchId]/cancel", "financial.cash-deposits.post",
  actor => actor.isDefaultAdmin || (actor.permissions.financial.view && actor.permissions.financial.cashDeposits.cancel),
), observability: { source: "api-financial", operation: "cancel-cash-deposit" } }, async ({ security, request, routeContext }) => {
  const context = security.actor;
  const { batchId } = await routeContext.params;
  const current = await getCashDepositBatch(batchId);
  if (!current || current.batch.workspaceId !== context.workspace_id) {
    throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
  }
  try {
    assertCashDepositBatchAccess(context, "cancel", current.batch);
  } catch (cause) {
    throw new AppError({ code: "CASH_DEPOSIT_CANCEL_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  const parsed = cancelCashDepositSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError({
      code: "CASH_DEPOSIT_CANCEL_INVALID",
      kind: "VALIDATION",
      safeMessage: "Informe um motivo de cancelamento com até 50 caracteres.",
      cause: parsed.error,
    });
  }
  const result = await cancelInterCobrancaForBatch({
    workspaceId: context.workspace_id,
    batchId,
    reason: parsed.data.reason,
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

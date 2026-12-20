import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { assertCashDepositBatchAccess } from "@/features/financial/cash-closures/access.server";
import { getCashDepositBatch } from "@/features/financial/cash-deposits/repository.server";
import { AppError } from "@/lib/observability";

type RouteContext = { params: Promise<{ batchId: string }> };

export const GET = secureRoute({ ...employeeRoute<RouteContext>(
  "GET", "/api/financial/cash-deposits/[batchId]", "financial.cash-deposits.get",
  actor => actor.isDefaultAdmin || (actor.permissions.financial.view && actor.permissions.financial.cashDeposits.view),
), observability: { source: "api-financial", operation: "get-cash-deposit" } }, async ({ security, routeContext }) => {
  const context = security.actor;
  const { batchId } = await routeContext.params;
  const result = await getCashDepositBatch(batchId);
  if (!result) {
    throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
  }
  try {
    assertCashDepositBatchAccess(context, "view", result.batch);
  } catch (cause) {
    throw new AppError({ code: "CASH_DEPOSIT_VIEW_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

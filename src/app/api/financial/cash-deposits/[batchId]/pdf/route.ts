import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { assertCashDepositBatchAccess } from "@/features/financial/cash-closures/access.server";
import { getCashDepositBatch } from "@/features/financial/cash-deposits/repository.server";
import { getInterCobrancaPdfForBatch } from "@/features/financial/cash-deposits/inter-service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ batchId: string }> };

export const GET = secureRoute({ ...employeeRoute<RouteContext>(
  "GET", "/api/financial/cash-deposits/[batchId]/pdf", "financial.cash-deposits.get",
  actor => actor.isDefaultAdmin || (actor.permissions.financial.view && actor.permissions.financial.cashDeposits.view),
), observability: { source: "api-financial", operation: "get-cash-deposit-pdf" } }, async ({ security, routeContext }) => {
  const context = security.actor;
  const { batchId } = await routeContext.params;
  const current = await getCashDepositBatch(batchId);
  if (!current || current.batch.workspaceId !== context.workspace_id) {
    throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
  }
  try {
    assertCashDepositBatchAccess(context, "view", current.batch);
  } catch (cause) {
    throw new AppError({ code: "CASH_DEPOSIT_PDF_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  const pdf = await getInterCobrancaPdfForBatch({ workspaceId: context.workspace_id, batchId });
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename="deposito-${batchId.replace(/[^a-zA-Z0-9_-]/g, "-")}.pdf"`,
      "Content-Type": "application/pdf",
    },
  });
});

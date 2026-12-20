import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { assertCashDepositAccess } from "@/features/financial/cash-closures/access.server";
import { buildCashDepositReport, cashDepositReportCsv } from "@/features/financial/cash-deposits/reports.server";
import { canAccessUnit } from "@/lib/unit-access";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute({ ...employeeRoute(
  "GET", "/api/financial/cash-deposits/reports/export", "financial.cash-deposits.get",
  actor => actor.isDefaultAdmin || (actor.permissions.financial.view && actor.permissions.financial.cashDeposits.view),
), observability: { source: "api-financial", operation: "export-cash-deposit-report" } }, async ({ security }) => {
  const context = security.actor;
  try {
    assertCashDepositAccess(context, "view");
  } catch (cause) {
    throw new AppError({ code: "CASH_DEPOSIT_REPORT_EXPORT_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  const report = await buildCashDepositReport(
    context.workspace_id,
    (kioskId) => canAccessUnit(context.userDoc, kioskId, { isDefaultAdmin: context.isDefaultAdmin }),
  );
  return new NextResponse(cashDepositReportCsv(report), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="relatorio-depositos.csv"',
      "Content-Type": "text/csv; charset=utf-8",
    },
  });
});

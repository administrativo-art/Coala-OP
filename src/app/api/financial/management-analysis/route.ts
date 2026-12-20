import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { AppError } from "@/lib/observability";
import { readSalesReviewBody } from "@/features/financial/sales-reconciliation/request-body";
import { runManagementAnalysis } from "@/features/financial/agent/management.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;
export const POST = secureRoute({ ...employeeRoute(
  "POST", "/api/financial/management-analysis", "financial.management-analysis.post",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "management-analysis" } }, async ({ security, request }) => {
  const context = security.actor;
  if (!context.isDefaultAdmin) throw new AppError({ code: "FINANCIAL_MANAGEMENT_FORBIDDEN", kind: "AUTHORIZATION" });
  const result = await runManagementAnalysis(await readSalesReviewBody(request), context,
    AbortSignal.any([request.signal, AbortSignal.timeout(110_000)]));
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

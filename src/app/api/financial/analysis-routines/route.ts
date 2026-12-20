import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { readSalesReviewBody } from "@/features/financial/sales-reconciliation/request-body";
import { actFinancialRoutine, listFinancialRoutines } from "@/features/financial/agent/routines.server";
export const runtime = "nodejs";
export const maxDuration = 150;
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
export const GET = secureRoute({ ...employeeRoute(
  "GET", "/api/financial/analysis-routines", "financial.analysis-routines.get",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "list-financial-routines" } }, async ({ security }) => {
  const context = security.actor;
  return NextResponse.json({ items: await listFinancialRoutines(context.workspace_id) }, { headers });
});
export const POST = secureRoute({ ...employeeRoute(
  "POST", "/api/financial/analysis-routines", "financial.analysis-routines.post",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "act-financial-routine" } }, async ({ security, request }) => {
  const context = security.actor;
  return NextResponse.json(await actFinancialRoutine(await readSalesReviewBody(request), context, context.userDoc.id), { headers });
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { budgetError } from "@/features/financial/budgets/access.server";
import { listBudgetComparisonCenters } from "@/features/financial/budgets/comparison.server";


export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = secureRoute(budgetRoute(
  "GET", "/api/financial/budgets/centers", "budget-comparison-centers", "view",
), async ({ security }) => {
  const actor = security.actor;
  try { return NextResponse.json(await listBudgetComparisonCenters(actor), { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { budgetError(error); }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { budgetError } from "@/features/financial/budgets/access.server";
import { updateBudgetSchema } from "@/features/financial/budgets/schemas";
import { getBudgetSummary, updateBudget } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";
import { budgetSummaryForViewer, canViewBudgetPersonnel } from "@/features/financial/budgets/personnel-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
function validId(id: string) {
  if (!id || id.length > 180 || id.includes("/")) throw new AppError({ code: "BUDGET_ID_INVALID", kind: "VALIDATION" });
  return id;
}

export const GET = secureRoute(budgetRoute<Context>(
  "GET", "/api/financial/budgets/[id]", "get-budget", "view",
), async ({ routeContext: context, security }) => {
  const actor = security.actor;
  try { return NextResponse.json({ budget: budgetSummaryForViewer(await getBudgetSummary(validId((await context.params).id), actor), canViewBudgetPersonnel(actor)) }, { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { budgetError(error); }
});

export const PATCH = secureRoute(budgetRoute<Context>(
  "PATCH", "/api/financial/budgets/[id]", "update-budget", "manage",
), async ({ request, routeContext: context, security }) => {
  const actor = security.actor;
  const parsed = updateBudgetSchema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_UPDATE_INVALID", kind: "VALIDATION", safeMessage: "Revise os dados da alteração.", cause: parsed.error });
  try {
    await updateBudget(validId((await context.params).id), parsed.data, actor.decoded.uid, actor);
    return NextResponse.json({ ok: true });
  } catch (error) { budgetError(error); }
});

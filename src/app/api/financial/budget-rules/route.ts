import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { budgetError, budgetCenterFilter } from "@/features/financial/budgets/access.server";
import { budgetRuleForViewer, canViewBudgetPersonnel } from "@/features/financial/budgets/personnel-access";
import { createBudgetRuleSchema } from "@/features/financial/budgets/schemas";
import { createBudgetRule, listBudgetRules } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = secureRoute(budgetRoute(
  "GET", "/api/financial/budget-rules", "list-budget-rules", "view",
), async ({ request, security }) => {
  const actor = security.actor;
  const active = request.nextUrl.searchParams.get("active");
  if (active !== null && active !== "true" && active !== "false") throw new AppError({ code: "BUDGET_RULE_FILTER_INVALID", kind: "VALIDATION" });
  try { return NextResponse.json({ rules: (await listBudgetRules({ actor, resultCenterId: budgetCenterFilter(request), active: active !== "false" }))
    .map((rule) => budgetRuleForViewer(rule, canViewBudgetPersonnel(actor))), limits: { rules: 100 } }, { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { budgetError(error); }
});
export const POST = secureRoute(budgetRoute(
  "POST", "/api/financial/budget-rules", "create-budget-rule", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  const parsed = createBudgetRuleSchema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_RULE_INVALID", kind: "VALIDATION", safeMessage: "Revise a configuração automática.", cause: parsed.error });
  try { return NextResponse.json(await createBudgetRule(parsed.data, actor.decoded.uid, actor), { status: 201 }); }
  catch (error) { budgetError(error); }
});

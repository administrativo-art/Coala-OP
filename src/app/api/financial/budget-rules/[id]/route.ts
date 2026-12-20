import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { budgetError } from "@/features/financial/budgets/access.server";
import { updateBudgetRuleSchema } from "@/features/financial/budgets/schemas";
import { updateBudgetRule } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export const PATCH = secureRoute(budgetRoute<Context>(
  "PATCH", "/api/financial/budget-rules/[id]", "update-budget-rule", "manage",
), async ({ request, routeContext: context, security }) => {
  const actor = security.actor;
  const id = (await context.params).id;
  if (!id || id.length > 180 || id.includes("/")) throw new AppError({ code: "BUDGET_RULE_ID_INVALID", kind: "VALIDATION" });
  const parsed = updateBudgetRuleSchema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_RULE_UPDATE_INVALID", kind: "VALIDATION", safeMessage: "Revise a alteração da regra." });
  try { await updateBudgetRule(id, parsed.data, actor.decoded.uid, actor); return NextResponse.json({ ok: true }); }
  catch (error) { budgetError(error); }
});

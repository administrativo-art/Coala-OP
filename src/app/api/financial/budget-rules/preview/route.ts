import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { financialCompetenceMonthSchema } from "@/features/financial/lib/expense-accounting-contract";
import { budgetError, assertBudgetPersonnelPermission } from "@/features/financial/budgets/access.server";
import { resolveBudgetCenter, resolveBudgetEmployees } from "@/features/financial/budgets/references.server";
import { createBudgetRuleSchema } from "@/features/financial/budgets/schemas";
import { previewBudgetRule } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
const previewSchema = z.object({ rule: createBudgetRuleSchema, month: financialCompetenceMonthSchema });
export const POST = secureRoute(budgetRoute(
  "POST", "/api/financial/budget-rules/preview", "preview-budget-rule", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  const parsed = previewSchema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_PREVIEW_INVALID", kind: "VALIDATION", safeMessage: "Revise os dados para a prévia." });
  try {
    if (parsed.data.rule.composition) {
      assertBudgetPersonnelPermission(actor);
      await resolveBudgetEmployees(parsed.data.rule.composition.map((line) => line.employeeId), parsed.data.month, actor);
    }
    await resolveBudgetCenter(parsed.data.rule.resultCenterId, actor);
    return NextResponse.json(await previewBudgetRule(parsed.data.rule, parsed.data.month));
  }
  catch (error) { budgetError(error); }
});

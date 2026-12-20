import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { financialCompetenceMonthSchema } from "@/features/financial/lib/expense-accounting-contract";
import { budgetError, budgetCenterFilter } from "@/features/financial/budgets/access.server";
import { generateBudgetMonth } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const POST = secureRoute(budgetRoute(
  "POST", "/api/financial/budget-rules/generate", "generate-budget-month", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  const body = await request.json();
  const parsed = financialCompetenceMonthSchema.safeParse(body?.month);
  if (!parsed.success) throw new AppError({ code: "BUDGET_GENERATION_MONTH_INVALID", kind: "VALIDATION", safeMessage: "Escolha um mês válido." });
  try { return NextResponse.json({ results: await generateBudgetMonth(parsed.data, actor.decoded.uid, { actor, resultCenterId: budgetCenterFilter(request) }) }); }
  catch (error) { budgetError(error); }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { budgetError, validBudgetDocumentId } from "@/features/financial/budgets/access.server";
import { projectExpenseLinkSchema } from "@/features/financial/budgets/schemas";
import { linkProjectExpense, unlinkProjectExpense } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const expenseIdSchema = z.string().trim().min(1).max(180).refine((id) => !id.includes("/"));
export const POST = secureRoute(budgetRoute<Context>(
  "POST", "/api/financial/budget-projects/[id]/expenses", "link-budget-project-expense", "manage",
), async ({ request, routeContext: context, security }) => {
  const actor = security.actor;
  const parsed = projectExpenseLinkSchema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_PROJECT_EXPENSE_INVALID", kind: "VALIDATION" });
  try { await linkProjectExpense(validBudgetDocumentId((await context.params).id), parsed.data.expenseId, actor.decoded.uid, parsed.data.stageId); return NextResponse.json({ ok: true }); }
  catch (error) { budgetError(error); }
});
export const DELETE = secureRoute(budgetRoute<Context>(
  "DELETE", "/api/financial/budget-projects/[id]/expenses", "unlink-budget-project-expense", "manage",
), async ({ request, routeContext: context, security }) => {
  const actor = security.actor;
  const parsed = expenseIdSchema.safeParse(request.nextUrl.searchParams.get("expenseId"));
  if (!parsed.success) throw new AppError({ code: "BUDGET_PROJECT_EXPENSE_INVALID", kind: "VALIDATION" });
  try { await unlinkProjectExpense(validBudgetDocumentId((await context.params).id), parsed.data, actor.decoded.uid); return NextResponse.json({ ok: true }); }
  catch (error) { budgetError(error); }
});

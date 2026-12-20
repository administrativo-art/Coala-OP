import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { budgetError } from "@/features/financial/budgets/access.server";
import { createBudgetProjectSchema } from "@/features/financial/budgets/schemas";
import { createBudgetProject, listBudgetProjects } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = secureRoute(budgetRoute(
  "GET", "/api/financial/budget-projects", "list-budget-projects", "view",
), async () => {
  try { return NextResponse.json({ projects: await listBudgetProjects() }); }
  catch (error) { budgetError(error); }
});
export const POST = secureRoute(budgetRoute(
  "POST", "/api/financial/budget-projects", "create-budget-project", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  const parsed = createBudgetProjectSchema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_PROJECT_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Revise nome, contas, período e limite do projeto.", cause: parsed.error });
  try { return NextResponse.json(await createBudgetProject(parsed.data, actor.decoded.uid), { status: 201 }); }
  catch (error) { budgetError(error); }
});

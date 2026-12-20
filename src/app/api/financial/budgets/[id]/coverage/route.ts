import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { budgetError, assertBudgetPersonnelPermission, validBudgetDocumentId } from "@/features/financial/budgets/access.server";
import { budgetCoverageSchema } from "@/features/financial/budgets/schemas";
import { confirmBudgetCoverage } from "@/features/financial/budgets/service.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export const POST = secureRoute(budgetRoute<Context>(
  "POST", "/api/financial/budgets/[id]/coverage", "confirm-budget-coverage", "manage",
), async ({ request, routeContext: context, security }) => {
  const actor = security.actor;
  assertBudgetPersonnelPermission(actor);
  const parsed = budgetCoverageSchema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_COVERAGE_INVALID", kind: "VALIDATION", safeMessage: "Confirme documentos, pessoa, cobertura e motivo." });
  try {
    await confirmBudgetCoverage(validBudgetDocumentId((await context.params).id), parsed.data, actor.decoded.uid, actor);
    return NextResponse.json({ ok: true });
  } catch (error) { budgetError(error); }
});

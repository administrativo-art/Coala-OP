import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { budgetError, assertBudgetPersonnelPermission } from "@/features/financial/budgets/access.server";
import { budgetIdSchema } from "@/features/financial/budgets/schemas";
import { financialCompetenceMonthSchema } from "@/features/financial/lib/expense-accounting-contract";
import { resolveBudgetCenter, resolveBudgetEmployees, listBudgetPersonReferences } from "@/features/financial/budgets/references.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
const schema = z.object({ employeeIds: z.array(budgetIdSchema).min(1).max(100),
  month: financialCompetenceMonthSchema, resultCenterId: budgetIdSchema });
// Selected references only. This read uses POST to keep personal identifiers out of URLs/logs.
export const POST = secureRoute(budgetRoute(
  "POST", "/api/financial/budgets/person-references", "resolve-budget-person-references", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  assertBudgetPersonnelPermission(actor);
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_PERSON_REFERENCES_INVALID", kind: "VALIDATION" });
  try {
    const center = await resolveBudgetCenter(parsed.data.resultCenterId, actor);
    const names = await resolveBudgetEmployees(parsed.data.employeeIds, parsed.data.month, actor);
    return NextResponse.json({ people: [...names].map(([employeeId, employeeName]) => ({ employeeId, employeeName, ...center })) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { budgetError(error); }
});

export const GET = secureRoute(budgetRoute(
  "GET", "/api/financial/budgets/person-references", "list-budget-person-references", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  assertBudgetPersonnelPermission(actor);
  const parsed = z.object({ resultCenterId: budgetIdSchema, cursor: budgetIdSchema.optional() }).safeParse({
    resultCenterId: request.nextUrl.searchParams.get("resultCenterId"), cursor: request.nextUrl.searchParams.get("cursor") ?? undefined,
  });
  if (!parsed.success) throw new AppError({ code: "BUDGET_PERSON_REFERENCES_INVALID", kind: "VALIDATION" });
  try {
    return NextResponse.json(await listBudgetPersonReferences(actor, parsed.data.resultCenterId, parsed.data.cursor), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { budgetError(error); }
});

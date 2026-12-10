import { NextResponse } from "next/server";
import { financialDateKey } from "@/features/financial/lib/financial-dates";
import { generateScheduledBudgetMonths } from "@/features/financial/budgets/service.server";
import { budgetError } from "@/features/financial/budgets/access.server";
import { budgetSchedulerContract, createBudgetSchedulerEnforcer } from "@/features/financial/budgets/scheduler-access";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const enforcer = createBudgetSchedulerEnforcer(() => process.env.FINANCIAL_BUDGET_SCHEDULER_SECRET);

export const POST = secureRoute({
  contract: budgetSchedulerContract,
  enforcer,
  observability: { source: "api-financial", operation: "scheduled-budget-generation" },
}, async ({ security }) => {
  const month = financialDateKey(new Date())!.slice(0, 7);
  try { return NextResponse.json({ month, results: await generateScheduledBudgetMonths(month, security.actor.actorId) }); }
  catch (error) { budgetError(error); }
});

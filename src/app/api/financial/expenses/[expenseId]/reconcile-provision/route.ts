import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { reconcileExpenseProvisionOnServer } from "@/features/financial/expense-provision-reconciliation.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ expenseId: string }> };

export const POST = secureRoute({ ...employeeRoute<RouteContext>(
  "POST", "/api/financial/expenses/[expenseId]/reconcile-provision", "financial.expenses.post",
  actor => actor.isDefaultAdmin || (actor.permissions.financial.view && actor.permissions.financial.expenses.edit),
), observability: { source: "api-financial", operation: "reconcile-expense-provision" } }, async ({ security, routeContext: context }) => {
  const actor = security.actor;
  if (
    !actor.isDefaultAdmin
    && (!actor.permissions.financial?.view || !actor.permissions.financial?.expenses?.edit)
  ) {
    throw new AppError({
      code: "EXPENSE_PROVISION_RECONCILIATION_FORBIDDEN",
      kind: "AUTHORIZATION",
      safeMessage: "Sem permissão para conciliar provisões.",
    });
  }
  const { expenseId } = await context.params;
  const result = await reconcileExpenseProvisionOnServer(expenseId, {
    uid: actor.decoded.uid,
    name: actor.userDoc.username,
    email: actor.decoded.email,
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

import { NextResponse, type NextRequest } from "next/server";

import { assertFinancialExpenseScope, isFinancialResourceId } from "@/features/financial/lib/expense-action-scope.server";
import { registerReportedPaymentSchema, type RegisterReportedPaymentInput } from "@/features/financial/obligations/schemas";
import { registerScopedReportedPayment } from "@/features/financial/obligations/service.server";
import type { ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { parseRouteBody, requireRouteUser } from "@/lib/security/route-access.server";
import { defineSecurityContract, standardEnforcerGuarantees } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ expenseId: string }> };

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.expenses.report-payment", version: 1,
  surface: { method: "POST", path: "/api/financial/expenses/[expenseId]/payments" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.expenses.pay" },
  resourceScope: { kind: "unit" }, additionalGuarantees: ["workspace-scoped"],
  input: { kind: "schema", schema: "financial.expenses.report-payment-input", unknownFields: "strip" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});

const enforcer = defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext,
  RegisterReportedPaymentInput, FirebaseFirestore.DocumentSnapshot>({
  id: "financial-expenses-report-payment-v1",
  guarantees: [...standardEnforcerGuarantees(contract), "workspace-scoped"],
  async enforce({ request, routeContext }) {
    const actor = await requireRouteUser(request, "EXPENSE_PAYMENT");
    const financial = actor.permissions.financial;
    if (!actor.isDefaultAdmin && (!financial?.view || !financial.expenses?.pay)) {
      throw new AppError({
        code: "EXPENSE_PAYMENT_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para registrar pagamentos.",
      });
    }
    const { expenseId } = await routeContext.params;
    if (!isFinancialResourceId(expenseId)) {
      throw new AppError({ code: "EXPENSE_PAYMENT_ID_INVALID", kind: "VALIDATION", safeMessage: "Despesa inválida." });
    }
    const resource = await financialDbAdmin.collection("expenses").doc(expenseId).get();
    assertFinancialExpenseScope(actor, resource.data());
    const input = await parseRouteBody(request, registerReportedPaymentSchema, "EXPENSE_PAYMENT");
    return { actor, input, resource };
  },
});

export const POST = secureRoute({ contract, enforcer }, async ({ security: { actor, input, resource } }) => {
  const result = await registerScopedReportedPayment(resource, input, actor);
  return NextResponse.json(result, {
    status: result.idempotent ? 200 : 201,
    headers: { "Cache-Control": "private, no-store" },
  });
});

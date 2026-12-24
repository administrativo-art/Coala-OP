import "server-only";

import type { NextRequest } from "next/server";
import { canAccessFinancialExpense, isFinancialResourceId, type FinancialResourceActor } from "@/features/financial/lib/expense-action-scope.server";
import type { ServerUserContext } from "@/lib/auth-server";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { requireRouteUser } from "@/lib/security/route-access.server";
import { standardEnforcerGuarantees, type RouteSecurityContract } from "@/lib/security/route-contract";
import { canAccessUnit } from "@/lib/unit-access";
import { WORKSPACE_ID } from "@/lib/workspace";
import { loadPaymentRequestForAction } from "./workspace-scope.server";
import type { BankPaymentRequest } from "./types";

type Context = { params: Promise<{ id: string }> };
type SensitiveAction = "viewProof" | "refresh";
const workspaceSourcesWithoutExpense = new Set<string>(["generated_receipt", "document_receipt", "vacation"]);
const expenseSources = new Set<string>(["financial_inbox", "expense_boleto", "expense_supplier_pix",
  "salary", "expense_complement", "consultancy_provision", "purchase_order", "generated_receipt", "vacation"]);
const expenseIsSource = new Set<string>(["expense_boleto", "expense_supplier_pix", "salary", "expense_complement"]);

function notFound() {
  return new AppError({ code: "PAYMENT_REQUEST_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Solicitação não encontrada." });
}

export function expenseReferencesRequest(expense: FirebaseFirestore.DocumentData, request: BankPaymentRequest) {
  if (expense.paymentRequestId === request.id && (request.installmentNumber == null
    || (request.sourceType === "expense_boleto" && request.installmentNumber === 1))) return true;
  return request.installmentNumber != null && Array.isArray(expense.installments) && expense.installments.some((item, index) =>
    Number(item?.number ?? index + 1) === request.installmentNumber && item?.paymentRequestId === request.id);
}

async function checkUnlinkedSource(request: BankPaymentRequest, actor: FinancialResourceActor) {
  const { sourceType, sourceId } = request;
  if (!isFinancialResourceId(sourceId)) throw notFound();
  let unitId: string | undefined;
  if (sourceType === "aso" || sourceType === "termination") {
    const isAso = sourceType === "aso";
    const source = await hrDbAdmin.collection(isAso ? "onboardingProcesses" : "terminationProcesses").doc(sourceId).get();
    if (!source.exists || (source.get("workspaceId") ?? WORKSPACE_ID) !== actor.workspace_id
      || source.get(isAso ? "asoWorkflow.paymentRequestId" : "payment.requestId") !== request.id) throw notFound();
    unitId = source.get("unitId");
  } else if (!workspaceSourcesWithoutExpense.has(sourceType)) {
    throw notFound();
  }
  if (!canAccessUnit(actor.userDoc, unitId, { isDefaultAdmin: actor.isDefaultAdmin })) throw notFound();
}

export async function loadScopedPaymentRequest(id: string, actor: FinancialResourceActor) {
  const request = await loadPaymentRequestForAction(id);
  if (!request || request.id !== id || (request.workspaceId ?? WORKSPACE_ID) !== actor.workspace_id) throw notFound();
  if (request.expenseId == null) {
    await checkUnlinkedSource(request, actor);
    return request;
  }

  if (!expenseSources.has(request.sourceType) || !isFinancialResourceId(request.expenseId)
    || (expenseIsSource.has(request.sourceType) && request.expenseId !== request.sourceId)) throw notFound();
  const expenseSnapshot = await financialDbAdmin.collection("expenses").doc(request.expenseId).get();
  const expense = expenseSnapshot.data();
  if (!expense) throw notFound();
  const purchaseOrderId = expense.purchaseOrderId;
  const purchaseScope = request.sourceType === "expense_supplier_pix" && expense.originModule === "purchasing"
    && isFinancialResourceId(purchaseOrderId) && request.purchasePixSource?.purchaseOrderId === purchaseOrderId
    ? request.purchasePixSource : undefined;
  const vacationUnit = request.sourceType === "vacation" && expense.originModule === "hr_vacation"
    && expense.sourceType === "vacation" && expense.sourceId === request.sourceId ? expense.referenceResultCenterId : undefined;
  if (!canAccessFinancialExpense(actor, expense, purchaseScope?.unitId ?? vacationUnit)) throw notFound();
  if (expenseReferencesRequest(expense, request)) return request;
  if (request.sourceType === "financial_inbox" && isFinancialResourceId(request.sourceId)) {
    const message = await financialDbAdmin.collection("financialInboxMessages").doc(request.sourceId).get();
    if (message.exists && message.get("workspaceId") === actor.workspace_id && message.get("linkedExpenseId") === request.expenseId
      && message.get("paymentRequestId") === request.id) return request;
  }

  // Uma ordem substituída continua consultável quando a sucessora confirma o vínculo com a mesma despesa.
  if (request.supersededByPaymentRequestId) {
    const successor = await loadPaymentRequestForAction(request.supersededByPaymentRequestId);
    if (successor?.id === request.supersededByPaymentRequestId && successor.supersedesPaymentRequestId === request.id
      && (successor.workspaceId ?? WORKSPACE_ID) === actor.workspace_id && successor.expenseId === request.expenseId
      && successor.sourceType === request.sourceType && successor.sourceId === request.sourceId
      && successor.installmentNumber === request.installmentNumber && expenseReferencesRequest(expense, successor)) return request;
  }
  throw notFound();
}

export function paymentRequestSensitiveEnforcer(contract: RouteSecurityContract, action: SensitiveAction) {
  return defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, undefined, BankPaymentRequest>({
    id: `standard:${contract.id}:v${contract.version}`,
    guarantees: [...standardEnforcerGuarantees(contract), "workspace-scoped"],
    async enforce({ request, routeContext }) {
      const actor = await requireRouteUser(request, "PAYMENT_REQUEST");
      const financial = actor.permissions.financial;
      if (!actor.isDefaultAdmin && (!financial?.view || !financial.paymentRequests?.view || !financial.paymentRequests[action])) {
        throw new AppError({ code: "PAYMENT_REQUEST_ACTION_FORBIDDEN", kind: "AUTHORIZATION" });
      }
      const resource = await loadScopedPaymentRequest((await routeContext.params).id, actor);
      return { actor, input: undefined, resource };
    },
  });
}

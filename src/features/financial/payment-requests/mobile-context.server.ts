import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";

import type { ServerUserContext } from "@/lib/auth-server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { canAccessFinancialExpense, isFinancialResourceId } from "../lib/expense-action-scope.server";
import { canViewMobileExpense, mobileBoletoCnpj, mobileExpenseContext, mobileLinkedExpense, mobileRegistryNames, type MobileExpenseContext } from "./mobile-view";
import type { BankPaymentRequest } from "./types";

const FIELDS = ["workspaceId", "unitId", "isApportioned", "apportionments", "personAllocations", "resultCenterName", "resultCenter",
  "accountPlanName", "competenceMonth", "provisionCompetence", "supplier", "billingIdentity.supplierTaxId"];

/** One batched read of the linked expenses, limited to the fields the phone shows. */
export async function loadMobileExpenseContexts(expenseIds: (string | undefined)[], actor: ServerUserContext) {
  const contexts = new Map<string, MobileExpenseContext>();
  if (!canViewMobileExpense(actor)) return contexts;
  const ids = [...new Set(expenseIds.filter(isFinancialResourceId))];
  for (let start = 0; start < ids.length; start += 300) {
    const refs = ids.slice(start, start + 300).map((id) => financialDbAdmin.collection("expenses").doc(id));
    for (const snapshot of await financialDbAdmin.getAll(...refs, { fieldMask: FIELDS })) {
      const expense = snapshot.data();
      if (expense && canAccessFinancialExpense(actor, expense)) contexts.set(snapshot.id, mobileExpenseContext(expense));
    }
  }
  return contexts;
}

export async function loadMobileLinkedExpense(request: BankPaymentRequest, actor: ServerUserContext) {
  if (!canViewMobileExpense(actor) || !isFinancialResourceId(request.expenseId)) return null;
  const [snapshot] = await financialDbAdmin.getAll(financialDbAdmin.collection("expenses").doc(request.expenseId), {
    fieldMask: [...FIELDS, "referenceResultCenterName", "totalValue", "installments",
      "hasPersonAllocations", "accountAllocations"],
  });
  const expense = snapshot.data();
  if (!expense || !canAccessFinancialExpense(actor, expense)) return null;
  const unit = isFinancialResourceId(expense.unitId) ? await dbAdmin.collection("kiosks").doc(expense.unitId).get() : null;
  const unitName = (unit?.get("workspaceId") ?? WORKSPACE_ID) === actor.workspace_id ? unit?.get("name") : null;
  return {
    context: mobileExpenseContext(expense),
    details: mobileLinkedExpense(snapshot.id, expense, typeof unitName === "string" ? unitName : null, request.installmentNumber),
  };
}

/** Company names for the boleto beneficiaries on screen, by exact CNPJ. */
export async function loadMobilePayeeNames(requests: BankPaymentRequest[], workspaceId: string) {
  const wanted = new Set(requests.map(mobileBoletoCnpj).filter((cnpj): cnpj is string => Boolean(cnpj)));
  if (!wanted.size) return new Map<string, string>();
  const entities = await dbAdmin.collection("entities").select("name", "razao_social", "fantasyName", "document", "cnpj", "workspaceId").get();
  return mobileRegistryNames(entities.docs.map((entity) => entity.data()), wanted, workspaceId, WORKSPACE_ID);
}

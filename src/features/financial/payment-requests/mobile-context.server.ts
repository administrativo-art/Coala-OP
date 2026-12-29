import { financialDbAdmin } from "@/lib/firebase-financial-admin";

import { mobileExpenseContext, type MobileExpenseContext } from "./mobile-view";

const FIELDS = ["workspaceId", "isApportioned", "apportionments", "personAllocations", "resultCenterName", "resultCenter",
  "accountPlanName", "competenceMonth", "provisionCompetence", "supplier"];

/** One batched read of the linked expenses, limited to the fields the phone shows. */
export async function loadMobileExpenseContexts(expenseIds: (string | undefined)[], workspaceId: string) {
  const ids = [...new Set(expenseIds.filter((id): id is string => Boolean(id)))];
  const contexts = new Map<string, MobileExpenseContext>();
  for (let start = 0; start < ids.length; start += 300) {
    const refs = ids.slice(start, start + 300).map((id) => financialDbAdmin.collection("expenses").doc(id));
    for (const snapshot of await financialDbAdmin.getAll(...refs, { fieldMask: FIELDS })) {
      const expense = snapshot.data();
      if (expense && (!expense.workspaceId || expense.workspaceId === workspaceId)) contexts.set(snapshot.id, mobileExpenseContext(expense));
    }
  }
  return contexts;
}

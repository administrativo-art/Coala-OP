import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";

import { mobileBoletoCnpj, mobileExpenseContext, mobileRegistryNames, type MobileExpenseContext } from "./mobile-view";
import type { BankPaymentRequest } from "./types";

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

/** Company names for the boleto beneficiaries on screen, by exact CNPJ. */
export async function loadMobilePayeeNames(requests: BankPaymentRequest[], workspaceId: string) {
  const wanted = new Set(requests.map(mobileBoletoCnpj).filter((cnpj): cnpj is string => Boolean(cnpj)));
  if (!wanted.size) return new Map<string, string>();
  const entities = await dbAdmin.collection("entities").select("name", "razao_social", "fantasyName", "document", "cnpj", "workspaceId").get();
  return mobileRegistryNames(entities.docs.map((entity) => entity.data()), wanted, workspaceId);
}

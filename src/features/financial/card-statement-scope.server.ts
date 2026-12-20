import "server-only";
import type { Transaction, DocumentData } from "firebase-admin/firestore";
import type { FinancialResourceActor } from "./lib/expense-action-scope.server";
import { canAccessUnit } from "@/lib/unit-access";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";

export function assertCardWorkspace(snapshot: FirebaseFirestore.DocumentSnapshot) {
  if (snapshot.exists && !localWorkspaceRecord(snapshot.data())) throw new Error("IMPORT_PREVIEW_NOT_FOUND");
}

const key = (value: unknown): value is string => typeof value === "string" && !!value.trim()
  && !value.includes("/") && value !== "." && value !== ".." && Buffer.byteLength(value) <= 1500;

// A fatura e a saída importadas normalmente só identificam a conta bancária.
// Em despesas, accountId é a conta contábil e não serve como prova de unidade.
export async function cardResourceInScope(tx: Transaction, actor: FinancialResourceActor,
  row: DocumentData | undefined, kind: "statement" | "debit" | "expense") {
  if (!row || !localWorkspaceRecord(row)) return false;
  const permitted = (id: unknown) => key(id) && canAccessUnit(actor.userDoc, id, {isDefaultAdmin:actor.isDefaultAdmin});
  const direct = [row.unitId, row.kioskId].filter(id => id != null && id !== "");
  if (direct.length) return direct.every(permitted);
  const all = canAccessUnit(actor.userDoc, undefined, {isDefaultAdmin:actor.isDefaultAdmin});
  const centers = new Set<unknown>();
  if (row.resultCenterId) centers.add(row.resultCenterId);
  const accountId = kind === "expense" ? row.plannedBankAccountId : row.accountId;
  if (accountId && !centers.size) {
    if (!key(accountId)) return false;
    const account = (await tx.get(financialDbAdmin.collection("bankAccounts").doc(accountId))).data();
    if (!account || !localWorkspaceRecord(account)) return false;
    if (account.resultCenterId) centers.add(account.resultCenterId);
    const units = [account.unitId, account.kioskId].filter(id => id != null && id !== "");
    if (units.length) return units.every(permitted);
  }
  if (!centers.size) return all;
  for (const id of centers) {
    if (!key(id)) return false;
    const center = (await tx.get(financialDbAdmin.collection("resultCenters").doc(id))).data();
    if (!center || !localWorkspaceRecord(center)) return false;
    if (!all && (!Array.isArray(center.unitIds) || !center.unitIds.length || !center.unitIds.every(permitted))) return false;
  }
  return true;
}

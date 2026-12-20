import "server-only";

import type { ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { canAccessUnit } from "@/lib/unit-access";
import { WORKSPACE_ID } from "@/lib/workspace";

export type FinancialResourceActor = Pick<ServerUserContext, "workspace_id" | "userDoc" | "isDefaultAdmin">;

export function isFinancialResourceId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,250}$/.test(id);
}

export function canAccessFinancialExpense(
  actor: FinancialResourceActor,
  expense: FirebaseFirestore.DocumentData | undefined,
  purchaseUnitId?: string,
) {
  if (!expense || (expense.workspaceId ?? WORKSPACE_ID) !== actor.workspace_id) return false;
  const unitId = expense.unitId ?? purchaseUnitId;
  return canAccessUnit(actor.userDoc, typeof unitId === "string" ? unitId : undefined,
    { isDefaultAdmin: actor.isDefaultAdmin });
}

export function assertFinancialExpenseScope(
  actor: FinancialResourceActor,
  expense: FirebaseFirestore.DocumentData | undefined,
) {
  if (!canAccessFinancialExpense(actor, expense)) {
    throw new AppError({ code: "EXPENSE_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Despesa não encontrada." });
  }
}

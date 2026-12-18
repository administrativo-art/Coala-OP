import { AppError } from "@/lib/observability";
import { WORKSPACE_ID } from "@/lib/workspace";
import { getPaymentRequest } from "./repository.server";
import type { BankPaymentRequest } from "./types";

export async function loadPaymentRequestForAction(id: string) {
  if (!/^[A-Za-z0-9_-]{1,250}$/.test(id)) return null;
  return getPaymentRequest(id).catch(() => null);
}

export function assertPaymentRequestWorkspace(request: BankPaymentRequest | null, workspaceId: string) {
  if (!request || (request.workspaceId ?? WORKSPACE_ID) !== workspaceId) {
    throw new AppError({ code: "PAYMENT_REQUEST_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Solicitação não encontrada." });
  }
}

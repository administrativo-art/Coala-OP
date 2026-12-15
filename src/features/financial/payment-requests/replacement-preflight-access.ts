import type { NextRequest } from "next/server";
import type { ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { replacementPreflightDateSchema } from "./replacement-preflight";
import type { BankPaymentRequest } from "./types";

export type ReplacementPreflightRouteContext = { params: Promise<{ id: string }> };
export const replacementPreflightContract = defineSecurityContract({
  schemaVersion: 1, id: "financial.payment-request.replacement-preflight", version: 1,
  surface: { method: "GET", path: "/api/financial/payment-requests/[id]/replacement-preflight" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.refresh" }, resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.payment-request.replacement-preflight", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized",
});

function assertReplacementPreflightPermission(actor: ServerUserContext) {
  if (!actor.isDefaultAdmin && (!actor.permissions.financial?.view || !actor.permissions.financial?.paymentRequests?.view || !actor.permissions.financial?.paymentRequests?.refresh)) {
    throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para consultar a prévia bancária." });
  }
}

export function replacementPreflightEnforcer(deps: {
  authenticate: (request: NextRequest) => Promise<ServerUserContext>;
  getPayment: (id: string) => Promise<BankPaymentRequest>;
}) {
  return createStandardSecurityEnforcer<NextRequest, ReplacementPreflightRouteContext, unknown, ServerUserContext, { scheduledFor: string }, BankPaymentRequest>(replacementPreflightContract, {
    authenticate: async ({ request }) => {
      const actor = await deps.authenticate(request).catch((cause) => {
        throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION", cause });
      });
      // Deny before parsing or reading an ID so metadata cannot act as an oracle.
      assertReplacementPreflightPermission(actor);
      return actor;
    },
    parseInput: ({ request }) => {
      const params = request.nextUrl.searchParams;
      const parsed = replacementPreflightDateSchema.safeParse(params.get("scheduledFor"));
      if ([...params.keys()].some((key) => key !== "scheduledFor") || params.getAll("scheduledFor").length !== 1 || !parsed.success) {
        throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Informe uma única data válida para a prévia de substituição." });
      }
      return { scheduledFor: parsed.data };
    },
    loadResource: async ({ actor, routeContext }) => {
      const { id } = await routeContext.params;
      if (!/^[A-Za-z0-9_-]{1,250}$/.test(id ?? "")) throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_NOT_FOUND", kind: "NOT_FOUND" });
      const payment = await deps.getPayment(id).catch(() => null);
      if (!payment || payment.workspaceId !== actor.workspace_id) throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_NOT_FOUND", kind: "NOT_FOUND" });
      if (payment.sourceType !== "expense_boleto" || payment.paymentRail !== "barcode" || !payment.interRequestId) {
        throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_INELIGIBLE", kind: "CONFLICT", safeMessage: "A prévia exige boleto da despesa com identificador bancário existente." });
      }
      return payment;
    },
    authorize: ({ actor }) => assertReplacementPreflightPermission(actor),
    assertScope: ({ actor, resource }) => {
      if (resource.workspaceId !== actor.workspace_id) throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_NOT_FOUND", kind: "NOT_FOUND" });
    },
  });
}

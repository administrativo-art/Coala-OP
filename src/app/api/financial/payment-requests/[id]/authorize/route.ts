import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";

import { overdueBarcodeSettlementRevisionSchema } from "@/features/financial/payment-requests/overdue-settlement";
import { paymentRequestWriteResponse } from "@/features/financial/payment-requests/salary-pix-replacement.server";
import { authorizePaymentRequest, reviseAndAuthorizeOverdueBarcodePaymentRequest } from "@/features/financial/payment-requests/service.server";
import { assertPaymentRequestWorkspace, loadPaymentRequestForAction } from "@/features/financial/payment-requests/workspace-scope.server";
import type { BankPaymentRequest } from "@/features/financial/payment-requests/types";
import type { ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { requireRouteUser } from "@/lib/security/route-access.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };
type Input = z.infer<typeof overdueBarcodeSettlementRevisionSchema> | null;

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "financial.payment-requests.authorize",
  version: 1,
  surface: { method: "POST", path: "/api/financial/payment-requests/[id]/authorize" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.authorize" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.payment-requests.authorize-input", unknownFields: "reject" },
  effects: { mode: "external", audit: "server-authoritative" },
  errorExposure: "sanitized",
});

export const POST = secureRoute({
  contract,
  enforcer: createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, Input, BankPaymentRequest | null>(contract, {
    authenticate: ({ request }) => requireRouteUser(request, "PAYMENT_AUTHORIZATION"),
    async parseInput({ request }) {
      const raw = await request.text();
      if (!raw.trim()) return null;
      let body: unknown;
      try { body = JSON.parse(raw); }
      catch (cause) {
        throw new AppError({ code: "PAYMENT_AUTHORIZATION_INVALID_JSON", kind: "VALIDATION",
          safeMessage: "Os dados da autorização não são válidos.", cause });
      }
      const parsed = overdueBarcodeSettlementRevisionSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError({ code: "OVERDUE_SETTLEMENT_AUTHORIZATION_INVALID", kind: "VALIDATION",
          safeMessage: "A confirmação documental do boleto vencido não é válida.", cause: parsed.error });
      }
      return parsed.data;
    },
    loadResource: async ({ routeContext }) => loadPaymentRequestForAction((await routeContext.params).id),
    authorize: ({ actor }) => {
      if (!actor.isDefaultAdmin && (!actor.permissions.financial?.view
        || !actor.permissions.financial?.paymentRequests?.view || !actor.permissions.financial?.paymentRequests?.authorize)) {
        throw new AppError({ code: "PAYMENT_AUTHORIZATION_FORBIDDEN", kind: "AUTHORIZATION",
          safeMessage: "Sem permissão para autorizar pagamentos." });
      }
    },
    assertScope: ({ resource, actor }) => assertPaymentRequestWorkspace(resource, actor.workspace_id),
  }),
  observability: { source: "api-financial", operation: "authorize-payment-request" },
}, async ({ routeContext, security: { actor, input } }) => {
  const { id } = await routeContext.params;
  const paymentActor = { uid: actor.decoded.uid, email: actor.decoded.email, name: actor.userDoc.username,
    workspaceId: actor.workspace_id };
  try {
    const request = input
      ? await reviseAndAuthorizeOverdueBarcodePaymentRequest(id, input, paymentActor)
      : await authorizePaymentRequest(id, paymentActor);
    return NextResponse.json({ request: paymentRequestWriteResponse(request) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    throw new AppError({
      code: input ? "OVERDUE_SETTLEMENT_AUTHORIZATION_CONFLICT" : "PAYMENT_AUTHORIZATION_CONFLICT",
      kind: "CONFLICT",
      safeMessage: input ? "O boleto, a despesa ou o histórico bancário mudou. Confira antes de autorizar novamente."
        : "A solicitação mudou e não pode ser autorizada. Confira os dados atuais.",
      cause,
    });
  }
});

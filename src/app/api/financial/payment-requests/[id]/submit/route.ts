import { NextResponse, type NextRequest } from "next/server";

import { submitPaymentRequest } from "@/features/financial/payment-requests/service.server";
import { paymentRequestWriteResponse } from "@/features/financial/payment-requests/salary-pix-replacement.server";
import { assertPaymentRequestWorkspace, loadPaymentRequestForAction } from "@/features/financial/payment-requests/workspace-scope.server";
import type { BankPaymentRequest } from "@/features/financial/payment-requests/types";
import type { ServerUserContext } from "@/lib/auth-server";
import { isInterConfigured } from "@/lib/integrations/inter/config.server";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { requireRouteUser } from "@/lib/security/route-access.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "financial.payment-requests.submit",
  version: 1,
  surface: { method: "POST", path: "/api/financial/payment-requests/[id]/submit" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.submit" },
  resourceScope: { kind: "workspace" },
  input: { kind: "none" },
  effects: { mode: "external", audit: "none" },
  errorExposure: "sanitized",
});

export const POST = secureRoute({
  contract,
  enforcer: createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, undefined, BankPaymentRequest | null>(contract, {
    authenticate: ({ request }) => requireRouteUser(request, "PAYMENT_SUBMISSION"),
    loadResource: async ({ routeContext }) => loadPaymentRequestForAction((await routeContext.params).id),
    authorize: ({ actor }) => {
      if (!actor.isDefaultAdmin && (
        !actor.permissions.financial?.view
        || !actor.permissions.financial?.paymentRequests?.view
        || !actor.permissions.financial?.paymentRequests?.submit
      )) {
        throw new AppError({ code: "PAYMENT_SUBMISSION_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para enviar pagamentos ao banco." });
      }
    },
    assertScope: ({ resource, actor }) => assertPaymentRequestWorkspace(resource, actor.workspace_id),
  }),
}, async ({ routeContext, security: { actor } }) => {
  if (!isInterConfigured()) {
    throw new AppError({
      code: "PAYMENT_SUBMISSION_ENVIRONMENT_UNAVAILABLE",
      kind: "CONFLICT",
      safeMessage: "Por segurança, o envio ao Banco Inter deve ser concluído no ambiente publicado.",
    });
  }
  const { id } = await routeContext.params;
  try {
    const request = await submitPaymentRequest(id, { uid: actor.decoded.uid, email: actor.decoded.email,
      name: actor.userDoc.username, workspaceId: actor.workspace_id });
    return NextResponse.json({ request: paymentRequestWriteResponse(request) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    throw new AppError({
      code: "PAYMENT_SUBMISSION_FAILED",
      kind: "CONFLICT",
      safeMessage: "Não foi possível confirmar o envio. Consulte o status atual antes de qualquer nova tentativa.",
      cause,
    });
  }
});

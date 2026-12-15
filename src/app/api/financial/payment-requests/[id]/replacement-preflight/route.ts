import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth-server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { AppError } from "@/lib/observability/app-error";
import { getPaymentRequest } from "@/features/financial/payment-requests/repository.server";
import { PaymentRequestCancellationError, preflightExpenseBoletoReplacement } from "@/features/financial/payment-requests/service.server";
import { replacementPreflightContract, replacementPreflightEnforcer } from "@/features/financial/payment-requests/replacement-preflight-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute({
  contract: replacementPreflightContract,
  enforcer: replacementPreflightEnforcer({ authenticate: requireUser, getPayment: getPaymentRequest }),
  observability: { source: "api-financial", operation: "expense-boleto-replacement-preflight" },
}, async ({ security }) => {
  try {
    const preflight = await preflightExpenseBoletoReplacement(security.resource, security.input.scheduledFor, security.actor.workspace_id);
    return NextResponse.json({ preflight }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof PaymentRequestCancellationError) {
      throw new AppError({ code: "PAYMENT_REPLACEMENT_PREFLIGHT_CONFLICT", kind: "CONFLICT", safeMessage: cause.message, cause });
    }
    throw cause;
  }
});

import { NextResponse } from "next/server";

import { mobilePaymentEnforcer } from "@/features/financial/payment-requests/mobile-actions.server";
import { checkMobileBoletoBank } from "@/features/financial/payment-requests/mobile-boleto.server";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "mobile.payments.bank-check",
  version: 1,
  surface: { method: "GET", path: "/api/mobile/payments/[id]/bank-check" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.submit" },
  resourceScope: { kind: "workspace" },
  input: { kind: "none" },
  effects: { mode: "read", audit: "none" },
  errorExposure: "sanitized",
});

export const GET = secureRoute({
  contract,
  enforcer: mobilePaymentEnforcer("mobile-payments-bank-check-v1", "bank-check"),
  observability: { source: "api-financial", operation: "mobile-check-boleto" },
}, async ({ security }) => {
  if (security.resource.paymentRail !== "barcode") {
    throw new AppError({ code: "MOBILE_PAYMENT_NOT_BOLETO", kind: "CONFLICT", safeMessage: "A consulta é só para boletos." });
  }
  return NextResponse.json(await checkMobileBoletoBank(security.resource), { headers: { "Cache-Control": "private, no-store" } });
});

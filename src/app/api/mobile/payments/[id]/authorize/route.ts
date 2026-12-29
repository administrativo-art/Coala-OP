import { NextResponse } from "next/server";

import { mobilePaymentEnforcer, performMobilePaymentAction } from "@/features/financial/payment-requests/mobile-actions.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "mobile.payments.authorize",
  version: 1,
  surface: { method: "POST", path: "/api/mobile/payments/[id]/authorize" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.authorize" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "mobile.payments.action-input", unknownFields: "reject" },
  effects: { mode: "external", audit: "server-authoritative" },
  errorExposure: "sanitized",
});

export const POST = secureRoute({
  contract,
  enforcer: mobilePaymentEnforcer("mobile-payments-authorize-v1", "authorize"),
  observability: { source: "api-financial", operation: "mobile-authorize-payment" },
}, async ({ security }) => {
  const headers = { "Cache-Control": "private, no-store" };
  return NextResponse.json(await performMobilePaymentAction("authorize", security), { headers });
});

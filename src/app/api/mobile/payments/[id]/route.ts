import { NextResponse } from "next/server";

import { mobilePaymentDetail, mobilePaymentEnforcer } from "@/features/financial/payment-requests/mobile-actions.server";
import { loadMobileBoletoDocument } from "@/features/financial/payment-requests/mobile-boleto.server";
import { loadMobileLinkedExpense, loadMobilePayeeNames } from "@/features/financial/payment-requests/mobile-context.server";
import { mobileAsoRequestedOn } from "@/features/financial/payment-requests/mobile-view";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "mobile.payments.read",
  version: 1,
  surface: { method: "GET", path: "/api/mobile/payments/[id]" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.view" },
  resourceScope: { kind: "workspace" },
  input: { kind: "none" },
  effects: { mode: "read", audit: "none" },
  errorExposure: "sanitized",
});

export const GET = secureRoute({
  contract,
  enforcer: mobilePaymentEnforcer("mobile-payments-read-v1", "read"),
  observability: { source: "api-financial", operation: "mobile-read-payment" },
}, async ({ security }) => {
  const headers = { "Cache-Control": "private, no-store" };
  const { resource, actor } = security;
  const [expense, names, document] = await Promise.all([
    loadMobileLinkedExpense(resource, actor),
    loadMobilePayeeNames([resource], actor.workspace_id),
    // A file that cannot be located only hides the button: it never blocks the payment screen.
    loadMobileBoletoDocument(resource, actor).catch(() => null),
  ]);
  return NextResponse.json({
    ...mobilePaymentDetail(resource, actor, expense?.context, names),
    requestedOn: mobileAsoRequestedOn(resource),
    expense: expense?.details ?? null,
    hasDocument: Boolean(document),
  }, { headers });
});

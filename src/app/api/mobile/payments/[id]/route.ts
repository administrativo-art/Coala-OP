import { NextResponse } from "next/server";

import { mobilePaymentDetail, mobilePaymentEnforcer } from "@/features/financial/payment-requests/mobile-actions.server";
import { loadMobileExpenseContexts } from "@/features/financial/payment-requests/mobile-context.server";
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
  const contexts = await loadMobileExpenseContexts([resource.expenseId], actor.workspace_id);
  return NextResponse.json(mobilePaymentDetail(resource, actor, contexts.get(resource.expenseId ?? "")), { headers });
});

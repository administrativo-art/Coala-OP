import { NextResponse } from "next/server";

import { mobilePaymentEnforcer } from "@/features/financial/payment-requests/mobile-actions.server";
import { loadMobileBoletoDocument, readMobileBoletoDocument } from "@/features/financial/payment-requests/mobile-boleto.server";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "mobile.payments.document",
  version: 1,
  surface: { method: "GET", path: "/api/mobile/payments/[id]/document" },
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
  enforcer: mobilePaymentEnforcer("mobile-payments-document-v1", "read"),
  observability: { source: "api-financial", operation: "mobile-read-boleto-file" },
}, async ({ security }) => {
  const file = await loadMobileBoletoDocument(security.resource, security.actor);
  const contents = file ? await readMobileBoletoDocument(file) : null;
  if (!contents) throw new AppError({ code: "MOBILE_PAYMENT_DOCUMENT_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Nenhum PDF acessível foi confirmado com o código deste boleto." });
  return new NextResponse(new Uint8Array(contents), {
    headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
});

import { NextResponse } from "next/server";
import { paymentRequestSensitiveEnforcer } from "@/features/financial/payment-requests/sensitive-action-access.server";
import { recordSupplierPixBankCheck } from "@/features/financial/payment-requests/supplier-pix-bank-check.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.payment-requests.supplier-pix-bank-check", version: 1,
  surface: { method: "POST", path: "/api/financial/payment-requests/[id]/supplier-pix-bank-check" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.refresh" },
  resourceScope: { kind: "unit" }, additionalGuarantees: ["workspace-scoped"],
  input: { kind: "none" }, effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});

export const POST = secureRoute({
  contract, enforcer: paymentRequestSensitiveEnforcer(contract, "refresh"),
}, async ({ security: { actor, resource } }) => {
  const check = await recordSupplierPixBankCheck(resource, actor);
  return NextResponse.json({ check }, { headers: { "Cache-Control": "private, no-store" } });
});

import { NextResponse } from "next/server";
import { paymentRequestSensitiveEnforcer } from "@/features/financial/payment-requests/sensitive-action-access.server";
import { refreshPaymentRequest } from "@/features/financial/payment-requests/service.server";
import { getInterBankingStatusProxyUrl } from "@/lib/integrations/inter/config.server";
import { safeInterPaymentError } from "@/lib/integrations/inter/payment-error";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.payment-requests.refresh", version: 1,
  surface: { method: "POST", path: "/api/financial/payment-requests/[id]/refresh" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.refresh" },
  resourceScope: { kind: "unit" }, additionalGuarantees: ["workspace-scoped"],
  input: { kind: "none" }, effects: { mode: "external", audit: "none" }, errorExposure: "sanitized",
});

export const POST = secureRoute({
  contract, enforcer: paymentRequestSensitiveEnforcer(contract, "refresh"),
}, async ({ request, security: { actor, resource } }) => {
  const { id } = resource;
  const proxyUrl = getInterBankingStatusProxyUrl();
  if (proxyUrl) {
    const authorization = request.headers.get("authorization");
    if (!authorization) {
      throw new AppError({
        code: "INTER_PAYMENT_STATUS_AUTHENTICATION_REQUIRED",
        kind: "AUTHENTICATION",
      });
    }
    const upstream = await fetch(`${proxyUrl}/api/financial/payment-requests/${encodeURIComponent(id)}/refresh`, {
      method: "POST",
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }).catch((cause) => {
      throw new AppError({
        code: "INTER_PAYMENT_STATUS_PROXY_UNAVAILABLE",
        kind: "TRANSIENT_EXTERNAL",
        safeMessage: "A consulta bancária remota está temporariamente indisponível.",
        cause,
      });
    });
    if (!upstream.ok) {
      const kind = upstream.status === 401 ? "AUTHENTICATION"
        : upstream.status === 403 ? "AUTHORIZATION"
          : upstream.status === 404 ? "NOT_FOUND" : "TRANSIENT_EXTERNAL";
      throw new AppError({ code: "INTER_PAYMENT_STATUS_PROXY_REJECTED", kind });
    }
    const body = await upstream.json().catch(() => null);
    if (body?.request?.id !== id) {
      throw new AppError({ code: "INTER_PAYMENT_STATUS_PROXY_INVALID", kind: "TRANSIENT_EXTERNAL" });
    }
    return NextResponse.json({ request: body.request }, { headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    return NextResponse.json({
      request: await refreshPaymentRequest(id, {
        uid: actor.decoded.uid,
        email: actor.decoded.email,
        name: actor.userDoc.username,
        workspaceId: actor.workspace_id,
      }, undefined, resource),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    const safe = safeInterPaymentError(cause);
    throw new AppError({
      code: "INTER_PAYMENT_STATUS_REFRESH_FAILED",
      kind: "TRANSIENT_EXTERNAL",
      safeMessage: safe.safeMessage,
      cause,
    });
  }
});

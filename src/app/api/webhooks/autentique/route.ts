import { NextRequest } from 'next/server';
import { verifyAutentiqueWebhookSignature } from '@/lib/autentique-core';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { processAutentiqueWebhookRequest } from '@/features/hr/documents/autentique-webhook.server';

export const runtime = 'nodejs';

type StaticRouteContext = { params: Promise<Record<string, never>> };
const contract = defineSecurityContract({ schemaVersion: 1, id: "webhooks.autentique.receive", version: 1, surface: { method: "POST", path: "/api/webhooks/autentique" }, exposure: "internal-service", identity: { kind: "signed-webhook", provider: "autentique" }, authorization: { kind: "none" }, resourceScope: { kind: "none" }, input: { kind: "schema", schema: "autentique.webhook", unknownFields: "strip" }, effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = createStandardSecurityEnforcer<NextRequest, StaticRouteContext, unknown, true, Record<string, unknown>, undefined>(contract, {
  async authenticate({ request }) {
    const secret = process.env.AUTENTIQUE_WEBHOOK_SECRET?.trim();
    if (!secret) throw new AppError({ code: "AUTENTIQUE_WEBHOOK_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL", httpStatus: 503, safeMessage: "Webhook indisponível." });
    const rawBody = await request.clone().text();
    if (!verifyAutentiqueWebhookSignature({ rawBody, signature: request.headers.get("x-autentique-signature"), secret })) throw new AppError({ code: "AUTENTIQUE_WEBHOOK_SIGNATURE_INVALID", kind: "AUTHENTICATION", safeMessage: "Assinatura inválida." });
    return true as const;
  },
  async parseInput({ request }) {
    const value = await request.clone().json().catch(() => null);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new AppError({ code: "AUTENTIQUE_WEBHOOK_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Evento inválido." });
    return value as Record<string, unknown>;
  },
});

export const POST = secureRoute({ contract, enforcer }, ({ request }) => processAutentiqueWebhookRequest(request));

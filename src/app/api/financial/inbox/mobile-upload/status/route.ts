import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getFinancialMobileUploadStatus } from "@/features/financial/inbox/mobile-upload.server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { assertMobileAppAttested } from "@/lib/security/mobile-app-attestation.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type StaticRouteContext = { params: Promise<Record<string, never>> };

const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.inbox.mobile-upload.status", version: 1,
  surface: { method: "GET", path: "/api/financial/inbox/mobile-upload/status" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "app.local-purchase.register" }, resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.inbox.mobile-upload-status-query", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, StaticRouteContext, unknown, ServerUserContext, { submissionId: string }, { workspaceId: string }>({
  id: "financial-inbox-mobile-upload-status-v1",
  guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => { throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_AUTH_REQUIRED", kind: "AUTHENTICATION", cause }); });
    assertMobileAppAttested(request, actor.decoded.uid);
    if (!actor.isDefaultAdmin && actor.permissions.app?.localPurchase?.register !== true) throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_STATUS_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para consultar notas de compras." });
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some((key) => key !== "submissionId")) throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_STATUS_QUERY_INVALID", kind: "VALIDATION", safeMessage: "Consulta inválida." });
    const submissionId = z.string().uuid().safeParse(params.get("submissionId"));
    if (!submissionId.success) throw new AppError({ code: "FINANCIAL_INBOX_MOBILE_STATUS_QUERY_INVALID", kind: "VALIDATION", safeMessage: "Identificador inválido." });
    return { actor, input: { submissionId: submissionId.data }, resource: { workspaceId: actor.workspace_id } };
  },
});
export const GET = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json({ submission: { kind: "purchase_review", ...await getFinancialMobileUploadStatus({ actor: security.actor, ...security.input }) } }, { headers: { "Cache-Control": "private, no-store" } }));

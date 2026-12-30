import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { parseHistoryCursor, sealHistoryCursor } from "@/features/financial/payment-requests/history-cursor.server";
import { listPaymentRequestHistory } from "@/features/financial/payment-requests/repository.server";
import { requestPeriodBounds } from "@/features/financial/payment-requests/request-period";
import type { ServerUserContext } from "@/lib/auth-server";
import { getInterBankingStatusProxyUrl, isInterConfigured } from "@/lib/integrations/inter/config.server";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { requireRouteUser } from "@/lib/security/route-access.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value && value < "9999-12-31";
});
const query = z.object({
  from: dateKey.optional(),
  to: dateKey.optional(),
  cursor: z.string().min(40).max(512).regex(/^[a-zA-Z0-9_-]+$/).optional(),
}).strict().refine(({ from, to }) => !from && !to || Boolean(from && to && from <= to));

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "financial.payment-requests.history",
  version: 1,
  surface: { method: "GET", path: "/api/financial/payment-requests/history" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.view" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.payment-requests.history-query", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" },
  errorExposure: "sanitized",
});

type RouteContext = { params: Promise<Record<string, never>> };
type Query = z.infer<typeof query>;
type Scope = { workspaceId: string };

export const GET = secureRoute({
  contract,
  enforcer: createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, Query, Scope>(contract, {
    authenticate: ({ request }) => requireRouteUser(request, "PAYMENT_REQUEST"),
    authorize: ({ actor }) => {
      if (!actor.isDefaultAdmin && (!actor.permissions.financial?.view || !actor.permissions.financial?.paymentRequests?.view)) {
        throw new AppError({ code: "PAYMENT_REQUEST_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para visualizar solicitações de pagamento." });
      }
    },
    loadResource: ({ actor }) => ({ workspaceId: actor.workspace_id }),
    assertScope: ({ resource, actor }) => {
      if (!resource.workspaceId || resource.workspaceId !== actor.workspace_id) {
        throw new AppError({ code: "PAYMENT_REQUEST_HISTORY_FORBIDDEN", kind: "AUTHORIZATION" });
      }
    },
    parseInput: ({ request }) => {
      const entries = [...request.nextUrl.searchParams.entries()];
      const result = query.safeParse(Object.fromEntries(entries));
      if (!result.success || new Set(entries.map(([key]) => key)).size !== entries.length) {
        throw new AppError({ code: "PAYMENT_REQUEST_PERIOD_INVALID", kind: "VALIDATION", safeMessage: "Período de consulta inválido." });
      }
      return result.data;
    },
  }),
}, async ({ security: { resource, input } }) => {
  const { from, to, cursor: token } = input;
  const scope = { workspaceId: resource.workspaceId, from, to };
  const cursor = token ? parseHistoryCursor(token, scope) : undefined;
  if (token && !cursor) {
    throw new AppError({ code: "PAYMENT_REQUEST_CURSOR_INVALID", kind: "VALIDATION", safeMessage: "Atualize a lista antes de carregar outra página." });
  }
  const page = await listPaymentRequestHistory({
    workspaceId: scope.workspaceId,
    ...(from && to ? requestPeriodBounds(from, to) : {}),
    cursor: cursor ?? undefined,
  });
  const submissionAvailable = isInterConfigured();
  return NextResponse.json({
    requests: page.requests,
    nextCursor: page.nextCursor ? sealHistoryCursor(page.nextCursor, scope) : null,
    submissionAvailable,
    submissionBaseUrl: submissionAvailable ? null : getInterBankingStatusProxyUrl(),
  }, { headers: { "Cache-Control": "private, no-store" } });
});

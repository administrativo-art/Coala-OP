import { NextResponse } from "next/server";

import { listFinancialInboxMessages } from "@/features/financial/inbox/repository.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(financialRoute("inbox.list"), async ({ request, security }) => {
  const actor = security.actor;

  if (!actor.isDefaultAdmin && (!actor.permissions.financial?.view || !actor.permissions.financial?.inbox?.view)) {
    throw new AppError({
      code: "FINANCIAL_INBOX_LIST_FORBIDDEN",
      kind: "AUTHORIZATION",
      safeMessage: "Sem permissão para visualizar a caixa de cobranças.",
    });
  }
  const result = await listFinancialInboxMessages({
    workspaceId: actor.workspace_id,
    view: request.nextUrl.searchParams.get("view"),
    status: request.nextUrl.searchParams.get("status"),
    stage: request.nextUrl.searchParams.get("stage"),
    resolutionKind: request.nextUrl.searchParams.get("kind"),
    financialState: request.nextUrl.searchParams.get("financialState"),
    search: request.nextUrl.searchParams.get("q"),
    cursor: request.nextUrl.searchParams.get("cursor"),
    limit: Number(request.nextUrl.searchParams.get("limit") || 25),
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

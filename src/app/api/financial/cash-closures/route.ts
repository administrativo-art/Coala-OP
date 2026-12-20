import { NextResponse } from "next/server";

import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import { canAccessUnit } from "@/lib/unit-access";
import { assertCashClosureAccess } from "@/features/financial/cash-closures/access.server";
import { listCashClosures } from "@/features/financial/cash-closures/repository.server";
import { getOpenCashCountingSessionForScope } from "@/features/financial/cash-counting-sessions/repository.server";
import { cashClosureListQuerySchema } from "@/features/financial/cash-closures/schemas";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(financialRoute("closures.list"), async ({ request, security }) => {
  const context = security.actor;

  try {
    assertCashClosureAccess(context, "view");
  } catch (cause) {
    throw new AppError({ code: "CASH_CLOSURE_LIST_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  const parsed = cashClosureListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    throw new AppError({
      code: "CASH_CLOSURE_LIST_QUERY_INVALID",
      kind: "VALIDATION",
      safeMessage: "Os filtros informados são inválidos.",
      cause: parsed.error,
    });
  }
  if (parsed.data.kioskId) {
    try {
      assertCashClosureAccess(context, "view", parsed.data.kioskId);
    } catch (cause) {
      throw new AppError({ code: "CASH_CLOSURE_LIST_UNIT_FORBIDDEN", kind: "AUTHORIZATION", cause });
    }
  }
  const [closures, activeCountingSession] = await Promise.all([
    listCashClosures({
      ...parsed.data,
      workspaceId: context.workspace_id,
    }),
    parsed.data.kioskId && parsed.data.year !== undefined && parsed.data.month !== undefined
      ? getOpenCashCountingSessionForScope({
        workspaceId: context.workspace_id,
        kioskId: parsed.data.kioskId,
        year: parsed.data.year,
        month: parsed.data.month,
      })
      : Promise.resolve(null),
  ]);
  const visible = closures.filter((closure) =>
    canAccessUnit(context.userDoc, closure.kioskId, { isDefaultAdmin: context.isDefaultAdmin }),
  );
  return NextResponse.json({
    closures: visible,
    activeCountingSessionId: activeCountingSession?.id ?? null,
  }, { headers: { "Cache-Control": "private, no-store" } });
});

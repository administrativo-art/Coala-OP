import { NextResponse } from "next/server";

import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import { assertCashClosureCatalogAccess } from "@/features/financial/cash-closures/access.server";
import { listCashClosureMonthlySummaries } from "@/features/financial/cash-closures/summaries.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(financialRoute("closures.months"), async ({ request, security }) => {
  const context = security.actor;

  const kioskId = request.nextUrl.searchParams.get("kioskId")?.trim();
  if (!kioskId) {
    throw new AppError({
      code: "CASH_CLOSURE_MONTHS_UNIT_REQUIRED",
      kind: "VALIDATION",
      safeMessage: "Informe a unidade.",
    });
  }
  try {
    assertCashClosureCatalogAccess(context, kioskId);
  } catch (cause) {
    throw new AppError({ code: "CASH_CLOSURE_MONTHS_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  return NextResponse.json({
    summaries: await listCashClosureMonthlySummaries(context.workspace_id, kioskId),
  }, { headers: { "Cache-Control": "private, no-store" } });
});

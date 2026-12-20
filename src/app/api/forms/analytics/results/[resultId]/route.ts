import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  deactivateAnalyticsResult,
  updateAnalyticsResult,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = secureRoute(analyticsRoute<{ params: Promise<{ resultId: string }> }>(
  "PATCH", "/api/forms/analytics/results/[resultId]", "manage_taxonomy",
), async ({ request, routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { resultId } = await contextArg.params;

    await updateAnalyticsResult(context, resultId, await request.json());

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao atualizar resultado.");
  }
});

export const DELETE = secureRoute(analyticsRoute<{ params: Promise<{ resultId: string }> }>(
  "DELETE", "/api/forms/analytics/results/[resultId]", "manage_taxonomy",
), async ({ routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { resultId } = await contextArg.params;

    await deactivateAnalyticsResult(context, resultId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao desativar resultado.");
  }
});

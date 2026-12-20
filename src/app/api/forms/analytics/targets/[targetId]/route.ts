import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  deactivateAnalyticsTarget,
  updateAnalyticsTarget,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = secureRoute(analyticsRoute<{ params: Promise<{ targetId: string }> }>(
  "PATCH", "/api/forms/analytics/targets/[targetId]", "manage_taxonomy",
), async ({ request, routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { targetId } = await contextArg.params;

    await updateAnalyticsTarget(context, targetId, await request.json());

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao atualizar alvo.");
  }
});

export const DELETE = secureRoute(analyticsRoute<{ params: Promise<{ targetId: string }> }>(
  "DELETE", "/api/forms/analytics/targets/[targetId]", "manage_taxonomy",
), async ({ routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { targetId } = await contextArg.params;

    await deactivateAnalyticsTarget(context, targetId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao desativar alvo.");
  }
});

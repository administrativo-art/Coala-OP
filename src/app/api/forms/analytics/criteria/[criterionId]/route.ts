import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  deactivateAnalyticsCriterion,
  updateAnalyticsCriterion,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = secureRoute(analyticsRoute<{ params: Promise<{ criterionId: string }> }>(
  "PATCH", "/api/forms/analytics/criteria/[criterionId]", "manage_taxonomy",
), async ({ request, routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { criterionId } = await contextArg.params;

    await updateAnalyticsCriterion(context, criterionId, await request.json());

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao atualizar quesito.");
  }
});

export const DELETE = secureRoute(analyticsRoute<{ params: Promise<{ criterionId: string }> }>(
  "DELETE", "/api/forms/analytics/criteria/[criterionId]", "manage_taxonomy",
), async ({ routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { criterionId } = await contextArg.params;

    await deactivateAnalyticsCriterion(context, criterionId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao desativar quesito.");
  }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  deactivateAnalyticsDomain,
  updateAnalyticsDomain,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = secureRoute(analyticsRoute<{ params: Promise<{ domainId: string }> }>(
  "PATCH", "/api/forms/analytics/domains/[domainId]", "manage_taxonomy",
), async ({ request, routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { domainId } = await contextArg.params;

    await updateAnalyticsDomain(context, domainId, await request.json());

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao atualizar domínio.");
  }
});

export const DELETE = secureRoute(analyticsRoute<{ params: Promise<{ domainId: string }> }>(
  "DELETE", "/api/forms/analytics/domains/[domainId]", "manage_taxonomy",
), async ({ routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { domainId } = await contextArg.params;

    await deactivateAnalyticsDomain(context, domainId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao desativar domínio.");
  }
});

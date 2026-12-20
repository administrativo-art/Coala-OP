import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  parseActiveFilter,
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  createAnalyticsResult,
  listAnalyticsResults,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(analyticsRoute(
  "GET", "/api/forms/analytics/results", "view",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const results = await listAnalyticsResults(context, {
      isActive: parseActiveFilter(request),
    });

    return NextResponse.json({ results });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao listar resultados.");
  }
});

export const POST = secureRoute(analyticsRoute(
  "POST", "/api/forms/analytics/results", "manage_taxonomy",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const id = await createAnalyticsResult(context, await request.json());

    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao criar resultado.");
  }
});

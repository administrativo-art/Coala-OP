import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  parseActiveFilter,
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  createAnalyticsTarget,
  listAnalyticsTargets,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(analyticsRoute(
  "GET", "/api/forms/analytics/targets", "view",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const targets = await listAnalyticsTargets(context, {
      isActive: parseActiveFilter(request),
      type: request.nextUrl.searchParams.get("type"),
    });

    return NextResponse.json({ targets });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao listar alvos.");
  }
});

export const POST = secureRoute(analyticsRoute(
  "POST", "/api/forms/analytics/targets", "manage_taxonomy",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const id = await createAnalyticsTarget(context, await request.json());

    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao criar alvo.");
  }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  parseActiveFilter,
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  createAnalyticsCriterion,
  listAnalyticsCriteria,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(analyticsRoute(
  "GET", "/api/forms/analytics/criteria", "view",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const criteria = await listAnalyticsCriteria(context, {
      isActive: parseActiveFilter(request),
      domainId: request.nextUrl.searchParams.get("domainId"),
    });

    return NextResponse.json({ criteria });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao listar quesitos.");
  }
});

export const POST = secureRoute(analyticsRoute(
  "POST", "/api/forms/analytics/criteria", "manage_taxonomy",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const id = await createAnalyticsCriterion(context, await request.json());

    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao criar quesito.");
  }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  parseActiveFilter,
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import {
  createAnalyticsDomain,
  listAnalyticsDomains,
} from "@/features/forms/analytics/taxonomy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(analyticsRoute(
  "GET", "/api/forms/analytics/domains", "view",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const domains = await listAnalyticsDomains(context, {
      isActive: parseActiveFilter(request),
    });

    return NextResponse.json({ domains });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao listar domínios.");
  }
});

export const POST = secureRoute(analyticsRoute(
  "POST", "/api/forms/analytics/domains", "manage_taxonomy",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const id = await createAnalyticsDomain(context, await request.json());

    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao criar domínio.");
  }
});

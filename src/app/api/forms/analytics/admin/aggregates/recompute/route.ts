import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  AnalyticsAdminInputError,
  analyticsAdminErrorResponse,
  parseLocalDateRange,
} from "@/features/forms/analytics/admin-operations";
import {
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import { recomputeDailyMetricsRange } from "@/features/forms/analytics/daily-aggregates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(analyticsRoute(
  "POST", "/api/forms/analytics/admin/aggregates/recompute", "reprocess_occurrences",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const body = (await request.json().catch(() => ({}))) as {
      from?: string;
      to?: string;
    };
    const range = parseLocalDateRange(body, { defaultDays: 2, maxDays: 400 });
    const report = await recomputeDailyMetricsRange(
      context.db,
      context.workspaceId,
      range.fromLocalDate,
      range.toLocalDate
    );

    return NextResponse.json({ ...report, ...range });
  } catch (error) {
    if (error instanceof AnalyticsAdminInputError) {
      return analyticsAdminErrorResponse(error);
    }
    return taxonomyErrorResponse(error, "Falha ao recomputar agregados.");
  }
});

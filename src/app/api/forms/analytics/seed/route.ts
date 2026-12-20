import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  taxonomyErrorResponse,
} from "@/features/forms/analytics/api";
import { seedAnalyticsTaxonomy } from "@/features/forms/analytics/seed";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(analyticsRoute(
  "POST", "/api/forms/analytics/seed", "manage_taxonomy",
), async ({ security }) => {
  try {
    const context = security.actor;
    const report = await seedAnalyticsTaxonomy(context.db, {
      workspaceId: context.workspaceId,
      createdBy: context.userId,
    });

    await logAction({
      workspace_id: context.workspaceId,
      user_id: context.userId,
      username: context.username,
      module: "forms",
      action: "analytics_taxonomy_seeded",
      metadata: { report },
    });

    return NextResponse.json({ report });
  } catch (error) {
    return taxonomyErrorResponse(error, "Falha ao executar seed de analytics.");
  }
});

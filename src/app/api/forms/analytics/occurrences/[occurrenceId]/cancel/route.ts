import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  occurrenceActionErrorResponse,
} from "@/features/forms/analytics/api";
import { cancelOccurrenceManually } from "@/features/forms/analytics/task-integration";
import { dbAdmin } from "@/lib/firebase-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({ reason: z.string().trim().max(2000).optional() })
  .optional();

export const POST = secureRoute(analyticsRoute<{ params: Promise<{ occurrenceId: string }> }>(
  "POST", "/api/forms/analytics/occurrences/[occurrenceId]/cancel", "resolve_occurrences",
), async ({ request, routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { occurrenceId } = await contextArg.params;
    const body = bodySchema.parse(await request.json().catch(() => undefined));

    await cancelOccurrenceManually(
      { db: context.db, taskDb: dbAdmin, tasksCollection: "tasks" },
      {
        occurrenceId,
        cancelledBy: context.userId,
        reason: body?.reason,
      }
    );

    await logAction({
      workspace_id: context.workspaceId,
      user_id: context.userId,
      username: context.username,
      module: "forms",
      action: "analytics_occurrence_cancelled_manually",
      metadata: { occurrence_id: occurrenceId },
    });

    return NextResponse.json({ ok: true, resolution_status: "cancelled" });
  } catch (error) {
    return occurrenceActionErrorResponse(error, "Falha ao cancelar ocorrência.");
  }
});

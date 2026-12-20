import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  occurrenceActionErrorResponse,
} from "@/features/forms/analytics/api";
import { resolveOccurrenceManually } from "@/features/forms/analytics/task-integration";
import { dbAdmin } from "@/lib/firebase-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({ note: z.string().trim().max(2000).optional() })
  .optional();

export const POST = secureRoute(analyticsRoute<{ params: Promise<{ occurrenceId: string }> }>(
  "POST", "/api/forms/analytics/occurrences/[occurrenceId]/resolve", "resolve_occurrences",
), async ({ request, routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { occurrenceId } = await contextArg.params;
    const body = bodySchema.parse(await request.json().catch(() => undefined));

    await resolveOccurrenceManually(
      { db: context.db, taskDb: dbAdmin, tasksCollection: "tasks" },
      {
        occurrenceId,
        resolvedBy: context.userId,
        note: body?.note,
      }
    );

    await logAction({
      workspace_id: context.workspaceId,
      user_id: context.userId,
      username: context.username,
      module: "forms",
      action: "analytics_occurrence_resolved_manually",
      metadata: { occurrence_id: occurrenceId },
    });

    return NextResponse.json({ ok: true, resolution_status: "resolved" });
  } catch (error) {
    return occurrenceActionErrorResponse(error, "Falha ao resolver ocorrência.");
  }
});

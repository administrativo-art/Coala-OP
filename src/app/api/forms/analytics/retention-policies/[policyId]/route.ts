import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  retentionPolicyErrorResponse,
  updateRetentionPolicy,
} from "@/features/forms/analytics/retention-policy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = secureRoute(analyticsRoute<{ params: Promise<{ policyId: string }> }>(
  "PATCH", "/api/forms/analytics/retention-policies/[policyId]", "manage_retention_policy",
), async ({ request, routeContext: contextArg, security }) => {
  try {
    const context = security.actor;
    const { policyId } = await contextArg.params;
    await updateRetentionPolicy(
      {
        db: context.db,
        workspaceId: context.workspaceId,
        userId: context.userId,
      },
      policyId,
      await request.json()
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return retentionPolicyErrorResponse(error);
  }
});

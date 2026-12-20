import { secureRoute } from "@/lib/security/secure-route.server";
import { analyticsRoute } from "@/features/forms/analytics/route.server";
import { NextResponse } from "next/server";

import {
  createRetentionPolicy,
  listRetentionPolicies,
  retentionPolicyErrorResponse,
} from "@/features/forms/analytics/retention-policy-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(analyticsRoute(
  "GET", "/api/forms/analytics/retention-policies", "manage_retention_policy",
), async ({ security }) => {
  try {
    const context = security.actor;
    const policies = await listRetentionPolicies({
      db: context.db,
      workspaceId: context.workspaceId,
    });
    return NextResponse.json({ policies });
  } catch (error) {
    return retentionPolicyErrorResponse(error);
  }
});

export const POST = secureRoute(analyticsRoute(
  "POST", "/api/forms/analytics/retention-policies", "manage_retention_policy",
), async ({ request, security }) => {
  try {
    const context = security.actor;
    const id = await createRetentionPolicy(
      {
        db: context.db,
        workspaceId: context.workspaceId,
        userId: context.userId,
      },
      await request.json()
    );
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return retentionPolicyErrorResponse(error);
  }
});

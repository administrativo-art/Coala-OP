import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { schedulerAllowed } from "@/features/instagram-scheduler/access.server";
import { NextResponse } from "next/server";

import { instagramPostUpdateSchema } from "@/features/instagram-posts/contracts";
import { getInstagramPost, updateInstagramPost } from "@/features/instagram-posts/service.server";
import { AppError } from "@/lib/observability/app-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

function validId(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw new AppError({ code: "INSTAGRAM_POST_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Post não encontrado.", reportable: false });
  }
}

export const GET = secureRoute({
  ...employeeRoute<RouteContext>("GET", "/api/integrations/instagram/posts/[id]", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "getInstagramPost" },
}, async ({ security, routeContext: { params } }) => {
    const context = security.actor;
    const { id } = await params;
    validId(id);
    return NextResponse.json(
      { item: await getInstagramPost(context, id) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
});

export const PATCH = secureRoute({
  ...employeeRoute<RouteContext>("PATCH", "/api/integrations/instagram/posts/[id]", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "updateInstagramPost" },
}, async ({ security, request, routeContext: { params } }) => {
    const context = security.actor;
    const { id } = await params;
    validId(id);
    const parsed = instagramPostUpdateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new AppError({ code: "INSTAGRAM_POST_INVALID_INPUT", kind: "VALIDATION", safeMessage: parsed.error.issues[0]?.message ?? "Revise os dados do post.", reportable: false });
    }
    return NextResponse.json(
      { item: await updateInstagramPost(context, id, parsed.data) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
});

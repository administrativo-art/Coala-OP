import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { schedulerAllowed } from "@/features/instagram-scheduler/access.server";
import { NextResponse } from "next/server";

import { addInstagramPostMedia } from "@/features/instagram-posts/media.server";
import { AppError } from "@/lib/observability/app-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export const POST = secureRoute({
  ...employeeRoute<RouteContext>("POST", "/api/integrations/instagram/posts/[id]/media", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "uploadInstagramPostMedia" },
}, async ({ security, request, routeContext: { params } }) => {
    const context = security.actor;
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      throw new AppError({ code: "INSTAGRAM_POST_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Post não encontrado.", reportable: false });
    }
    const form = await request.formData();
    const file = form.get("media");
    if (!(file instanceof File)) {
      throw new AppError({ code: "INSTAGRAM_POST_MEDIA_REQUIRED", kind: "VALIDATION", safeMessage: "Selecione uma mídia.", reportable: false });
    }
    return NextResponse.json(
      { item: await addInstagramPostMedia(context, id, file) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
});

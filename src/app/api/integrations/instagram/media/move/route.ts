import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { schedulerAllowed } from "@/features/instagram-scheduler/access.server";
import { NextResponse } from "next/server";

import { instagramMediaMoveSchema } from "@/features/instagram-scheduler/contracts";
import { moveInstagramMedia } from "@/features/instagram-scheduler/media-folders.server";
import { AppError } from "@/lib/observability/app-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute({
  ...employeeRoute("POST", "/api/integrations/instagram/media/move", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "moveInstagramMedia" },
}, async ({ security, request }) => {
    const context = security.actor;
    const payload = instagramMediaMoveSchema.safeParse(await request.json().catch(() => null));
    if (!payload.success) {
      throw new AppError({
        code: "INSTAGRAM_LIBRARY_INVALID_MOVE",
        kind: "VALIDATION",
        safeMessage: payload.error.issues[0]?.message ?? "Movimentação inválida.",
        reportable: false,
      });
    }
    const result = await moveInstagramMedia(context, payload.data);
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
});

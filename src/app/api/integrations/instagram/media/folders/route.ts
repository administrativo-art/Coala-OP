import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { schedulerAllowed } from "@/features/instagram-scheduler/access.server";
import { NextResponse } from "next/server";

import { instagramMediaFolderCreateSchema } from "@/features/instagram-scheduler/contracts";
import {
  createInstagramMediaFolder,
  listInstagramMediaFolders,
} from "@/features/instagram-scheduler/media-folders.server";
import { AppError } from "@/lib/observability/app-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute({
  ...employeeRoute("GET", "/api/integrations/instagram/media/folders", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "listInstagramMediaFolders" },
}, async ({ security }) => {
    const context = security.actor;
    const folders = await listInstagramMediaFolders(context.workspace_id);
    return NextResponse.json({ folders }, { headers: { "Cache-Control": "private, no-store" } });
});

export const POST = secureRoute({
  ...employeeRoute("POST", "/api/integrations/instagram/media/folders", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "createInstagramMediaFolder" },
}, async ({ security, request }) => {
    const context = security.actor;
    const payload = instagramMediaFolderCreateSchema.safeParse(await request.json().catch(() => null));
    if (!payload.success) {
      throw new AppError({
        code: "INSTAGRAM_MEDIA_FOLDER_INVALID",
        kind: "VALIDATION",
        safeMessage: payload.error.issues[0]?.message ?? "Pasta inválida.",
        reportable: false,
      });
    }
    const folder = await createInstagramMediaFolder(context, payload.data);
    return NextResponse.json({ folder }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
});

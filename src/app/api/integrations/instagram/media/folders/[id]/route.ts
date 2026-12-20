import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { schedulerAllowed } from "@/features/instagram-scheduler/access.server";
import { NextResponse } from "next/server";

import {
  instagramMediaFolderIdSchema,
  instagramMediaFolderUpdateSchema,
} from "@/features/instagram-scheduler/contracts";
import {
  deleteInstagramMediaFolder,
  updateInstagramMediaFolder,
} from "@/features/instagram-scheduler/media-folders.server";
import { AppError } from "@/lib/observability/app-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

async function folderId(context: RouteContext) {
  const parsed = instagramMediaFolderIdSchema.safeParse((await context.params).id);
  if (!parsed.success) {
    throw new AppError({
      code: "INSTAGRAM_MEDIA_FOLDER_FOLDER_NOT_FOUND",
      kind: "NOT_FOUND",
      safeMessage: "Pasta não encontrada.",
      reportable: false,
    });
  }
  return parsed.data;
}

export const PATCH = secureRoute({
  ...employeeRoute<RouteContext>("PATCH", "/api/integrations/instagram/media/folders/[id]", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "updateInstagramMediaFolder" },
}, async ({ security, request, routeContext }) => {
    const context = security.actor;
    const id = await folderId(routeContext);
    const payload = instagramMediaFolderUpdateSchema.safeParse(await request.json().catch(() => null));
    if (!payload.success) {
      throw new AppError({
        code: "INSTAGRAM_MEDIA_FOLDER_INVALID",
        kind: "VALIDATION",
        safeMessage: payload.error.issues[0]?.message ?? "Alteração da pasta inválida.",
        reportable: false,
      });
    }
    const folder = await updateInstagramMediaFolder(context, id, payload.data);
    return NextResponse.json({ folder }, { headers: { "Cache-Control": "private, no-store" } });
});

export const DELETE = secureRoute({
  ...employeeRoute<RouteContext>("DELETE", "/api/integrations/instagram/media/folders/[id]", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "deleteInstagramMediaFolder" },
}, async ({ security, routeContext }) => {
    const context = security.actor;
    const result = await deleteInstagramMediaFolder(context, await folderId(routeContext));
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
});

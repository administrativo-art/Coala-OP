import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { AppError } from "@/lib/observability";
import { bioMediaFile } from "@/lib/public-bio-media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute<{ params: Promise<{ id: string }> }>("GET", "/api/settings/public-bio/media/[id]", "settings-public-bio-media-id-get", a => a.isDefaultAdmin || Boolean(a.permissions.settings.view && a.permissions.settings.managePublicBio)), async ({ routeContext: { params } }) => {
  const { id } = await params;
  const file = bioMediaFile(id);
  const [exists] = await file.exists();
  if (!exists) throw new AppError({ code: "PUBLIC_BIO_IMAGE_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Imagem não encontrada." });
  const [buffer] = await file.download();
  return new NextResponse(new Uint8Array(buffer), { headers: {
    "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
});

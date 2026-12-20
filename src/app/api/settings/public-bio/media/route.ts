import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { NextResponse } from "next/server";

import { AppError } from "@/lib/observability";
import { bioMediaFile, BIO_IMAGE_MAX_BYTES } from "@/lib/public-bio-media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(employeeRoute("POST", "/api/settings/public-bio/media", "settings-public-bio-media-post", a => a.isDefaultAdmin || Boolean(a.permissions.settings.view && a.permissions.settings.managePublicBio)), async ({ request, security }) => {
  const actor = security.actor;
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size === 0 || file.size > BIO_IMAGE_MAX_BYTES) {
    throw new AppError({ code: "PUBLIC_BIO_INVALID_IMAGE", kind: "VALIDATION", safeMessage: "Envie JPG, PNG ou WebP com até 8 MB." });
  }
  const source = Buffer.from(await file.arrayBuffer());
  let optimized: Buffer;
  try {
    const image = sharp(source, { limitInputPixels: 24_000_000, failOn: "error" });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format ?? "")) throw new Error("unsupported format");
    optimized = await image.rotate().resize({ width: 1600, height: 2400, fit: "inside", withoutEnlargement: true }).webp({ quality: 82, effort: 4 }).toBuffer();
  } catch {
    throw new AppError({ code: "PUBLIC_BIO_INVALID_IMAGE", kind: "VALIDATION", safeMessage: "A imagem não pôde ser processada. Envie JPG, PNG ou WebP válido." });
  }
  const id = randomUUID();
  await bioMediaFile(id).save(optimized, {
    resumable: false,
    metadata: { contentType: "image/webp", cacheControl: "private, no-store", metadata: { uploadedBy: actor.decoded.uid } },
  });
  return NextResponse.json({ id }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
});

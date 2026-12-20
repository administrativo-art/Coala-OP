import { AppError } from "@/lib/observability/app-error";
import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrActor, formalizationPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

import { adminApp, dbAdmin } from "@/lib/firebase-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";

export const runtime = "nodejs";

export const POST = secureRoute(employeeRoute(
  "POST", "/api/documents/company/access", "formalization.companyDocuments.view", formalizationPermission("companyDocuments.view"),
), async ({ request, security }) => {
  try {
    const access = hrActor(security.actor);
    const { id, action = "view" } = await request.json();
    if (typeof id !== "string" || !id.trim() || id.includes("/") || id === "." || id === "..") {
      throw new AppError({code:"COMPANY_DOCUMENT_INVALID",kind:"VALIDATION",safeMessage:"Identificador inválido."});
    }
    const ref = dbAdmin.collection("companyDocuments").doc(String(id ?? ""));
    const snap = await ref.get();
    if (!localWorkspaceRecord(snap.data()) || snap.get("deletedAt")) {
      return NextResponse.json({ error: "Documento não encontrado." }, { status: 404 });
    }
    const storagePath = snap.get("storagePath");
    if (typeof storagePath !== "string" || !storagePath.startsWith("company-documents/" + id + "/")) {
      return NextResponse.json({ error: "Arquivo indisponível." }, { status: 404 });
    }
    const [contents] = await getStorage(adminApp)
      .bucket(firebaseClientConfig.storageBucket)
      .file(storagePath)
      .download();
    const now = Timestamp.now();
    await Promise.all([
      ref.update({ accessCount: FieldValue.increment(1), lastAccessedAt: now }),
      ref.collection("audit").add({
        action: action === "download" ? "DOCUMENT_DOWNLOADED" : "DOCUMENT_VIEWED",
        actorId: access.decoded.uid,
        actorName: access.actorName,
        at: now,
      }),
    ]);
    const safeName = String(snap.get("standardizedName") || snap.get("originalName") || "documento")
      .replace(/[^\x20-\x7E]/g, "_")
      .replace(/["\\]/g, "_");
    return new NextResponse(new Uint8Array(contents), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `${action === "download" ? "attachment" : "inline"}; filename="${safeName}"`,
        "Content-Type": String(snap.get("mimeType") || "application/octet-stream"),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
  }
});

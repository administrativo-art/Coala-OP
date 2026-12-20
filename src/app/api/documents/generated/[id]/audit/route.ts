import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { formalizationPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import { serializeHrValue } from "@/features/hr/lib/server-access";
import { dbAdmin } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute<{ params: Promise<{ id: string }> }>(
  "GET", "/api/documents/generated/[id]/audit", "formalization.sensitiveData.view", formalizationPermission("sensitiveData.view"),
), async ({ routeContext: context }) => {
  try {
    const { id } = await context.params;
    const documentRef = dbAdmin.collection("generatedDocuments").doc(id);
    const [document, audit] = await Promise.all([
      documentRef.get(),
      documentRef.collection("audit").doc("resolvedValues").get(),
    ]);
    if (!localWorkspaceRecord(document.data())) {
      return NextResponse.json({ error: "Documento gerado não encontrado." }, { status: 404 });
    }
    if (!localWorkspaceRecord(audit.data())) {
      return NextResponse.json({ error: "Auditoria de valores não encontrada." }, { status: 404 });
    }
    return NextResponse.json({
      document: {
        id,
        templateName: document.get("templateName") ?? null,
        protocol: document.get("protocol") ?? null,
        resolvedValuesHash: document.get("resolvedValuesHash") ?? null,
        retentionUntil: serializeHrValue(document.get("retentionUntil") ?? null),
        legalHold: document.get("legalHold") === true,
      },
      audit: serializeHrValue(audit.data()),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Acesso negado." },
      { status: 403 },
    );
  }
});

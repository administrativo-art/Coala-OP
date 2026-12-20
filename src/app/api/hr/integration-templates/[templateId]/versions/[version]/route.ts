import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { formalizationPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import { getIntegrationTemplateVersion } from "@/features/hr/integration/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute<{ params: Promise<{ templateId: string; version: string }> }>(
  "GET", "/api/hr/integration-templates/[templateId]/versions/[version]", "formalization.view", formalizationPermission("view"),
), async ({ routeContext: { params } }) => {
  try {
    const { templateId, version: rawVersion } = await params;
    const versionNumber = Number(rawVersion);
    if (!Number.isInteger(versionNumber) || versionNumber < 1) {
      return NextResponse.json({ error: "Versão inválida." }, { status: 400 });
    }
    const version = await getIntegrationTemplateVersion(templateId, versionNumber);
    if (!version) return NextResponse.json({ error: "Versão não encontrada." }, { status: 404 });
    return NextResponse.json({ version });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Falha ao carregar versão." },
      { status: 403 },
    );
  }
});

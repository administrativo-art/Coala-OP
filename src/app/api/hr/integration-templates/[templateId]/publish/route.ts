import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrActor, formalizationPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import { publishIntegrationTemplate } from "@/features/hr/integration/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(employeeRoute<{ params: Promise<{ templateId: string }> }>(
  "POST", "/api/hr/integration-templates/[templateId]/publish", "formalization.onboarding.manage", formalizationPermission("onboarding.manage"),
), async ({ routeContext: { params }, security }) => {
  try {
    const access = hrActor(security.actor);
    const { templateId } = await params;
    const version = await publishIntegrationTemplate(templateId, {
      userId: access.decoded.uid,
      name: access.actorName,
    });
    return NextResponse.json({ version });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Falha ao publicar modelo de integração." },
      { status: 400 },
    );
  }
});

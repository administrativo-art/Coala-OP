import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrActor, formalizationPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import { integrationTemplateUpdateSchema } from "@/features/hr/integration/schemas";
import {
  archiveIntegrationTemplate,
  getIntegrationTemplate,
  updateIntegrationTemplate,
} from "@/features/hr/integration/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ templateId: string }> };

function errorResponse(error: unknown, fallback: string, status = 400) {
  return NextResponse.json({ error: error instanceof Error ? error.message : fallback }, { status });
}

export const GET = secureRoute(employeeRoute<Context>(
  "GET", "/api/hr/integration-templates/[templateId]", "formalization.view", formalizationPermission("view"),
), async ({ routeContext: context }) => {
  try {
    const { templateId } = await context.params;
    const template = await getIntegrationTemplate(templateId);
    if (!template) return NextResponse.json({ error: "Modelo de integração não encontrado." }, { status: 404 });
    return NextResponse.json({ template });
  } catch (error) {
    return errorResponse(error, "Falha ao carregar modelo de integração.", 403);
  }
});

export const PATCH = secureRoute(employeeRoute<Context>(
  "PATCH", "/api/hr/integration-templates/[templateId]", "formalization.onboarding.manage", formalizationPermission("onboarding.manage"),
), async ({ request, routeContext: context, security }) => {
  try {
    const access = hrActor(security.actor);
    const { templateId } = await context.params;
    const input = integrationTemplateUpdateSchema.parse(await request.json());
    const template = await updateIntegrationTemplate(templateId, input, {
      userId: access.decoded.uid,
      name: access.actorName,
    });
    return NextResponse.json({ template });
  } catch (error) {
    return errorResponse(error, "Falha ao atualizar modelo de integração.");
  }
});

export const DELETE = secureRoute(employeeRoute<Context>(
  "DELETE", "/api/hr/integration-templates/[templateId]", "formalization.onboarding.manage", formalizationPermission("onboarding.manage"),
), async ({ routeContext: context, security }) => {
  try {
    const access = hrActor(security.actor);
    const { templateId } = await context.params;
    await archiveIntegrationTemplate(templateId, {
      userId: access.decoded.uid,
      name: access.actorName,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Falha ao arquivar modelo de integração.");
  }
});

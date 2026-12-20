import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { buildFormsBootstrap } from "@/features/forms/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute(
  "GET", "/api/forms/bootstrap", "forms.access",
), async ({ security }) => {
  try {
    const context = security.actor;
    const payload = await buildFormsBootstrap({
      workspaceId: context.workspace_id,
      permissions: context.permissions,
      isDefaultAdmin: context.isDefaultAdmin,
      userId: context.userDoc.id,
    });

    return NextResponse.json(payload);
  } catch (error) {
    const message =
      "Falha ao carregar o bootstrap de formulários.";

    return NextResponse.json({ error: message }, { status: 403 });
  }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { loadFormsNavigation } from "@/features/forms/lib/server-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute(
  "GET", "/api/forms/navigation", "forms.access",
), async ({ security }) => {
  try {
    const context = security.actor;
    const payload = await loadFormsNavigation({
      permissions: context.permissions,
      isDefaultAdmin: context.isDefaultAdmin,
      workspaceId: context.workspace_id,
      userId: context.userDoc.id,
    });

    return NextResponse.json(payload);
  } catch (error) {
    const message =
      "Falha ao carregar a navegação de formulários.";

    return NextResponse.json({ error: message }, { status: 403 });
  }
});

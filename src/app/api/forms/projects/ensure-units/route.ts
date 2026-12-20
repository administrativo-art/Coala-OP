import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { canAccessFormsModule } from "@/features/forms/lib/server-access";
import { ensureUnitFormProjects } from "@/features/forms/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(projectRoute(
  "POST", "/api/forms/projects/ensure-units", "forms.access",
), async ({ security }) => {
  try {
    const context = security.actor;

    if (!canAccessFormsModule(context.permissions, context.isDefaultAdmin)) {
      return NextResponse.json(
        { error: "Sem permissão para sincronizar projetos de formulários." },
        { status: 403 }
      );
    }

    const payload = await ensureUnitFormProjects(context.workspace_id);
    return NextResponse.json(payload);
  } catch (error) {
    const message =
      "Falha ao sincronizar projetos de formulários por unidade.";

    return NextResponse.json({ error: message }, { status: 500 });
  }
});

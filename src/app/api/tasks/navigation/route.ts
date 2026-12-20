import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { loadTasksNavigation } from "@/features/tasks/lib/server-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute(
  "GET", "/api/tasks/navigation", "tasks.view",
), async ({ security }) => {
  try {
    const context = security.actor;
    const payload = await loadTasksNavigation({
      permissions: context.permissions,
      isDefaultAdmin: context.isDefaultAdmin,
      workspaceId: context.workspace_id,
    });

    return NextResponse.json(payload);
  } catch (error) {
    const message =
      "Falha ao carregar a navegação de tarefas.";

    return NextResponse.json({ error: message }, { status: 403 });
  }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import {
  buildCollaboratorDashboardPayload,
  canAccessCollaboratorDashboard,
} from "@/features/collaborator-dashboard/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute(
  "GET", "/api/collaborator/dashboard", "collaborator.dashboard.get",
  canAccessCollaboratorDashboard,
), async ({ security }) => {
  try {
    const access = security.actor;
    if (!canAccessCollaboratorDashboard(access)) {
      return NextResponse.json({ error: "Sem permissão para acessar o painel do colaborador." }, { status: 403 });
    }

    return NextResponse.json(await buildCollaboratorDashboardPayload(access));
  } catch (error) {
    return NextResponse.json(
      {
        error: "Falha ao carregar painel do colaborador.",
      },
      { status: 403 }
    );
  }
});

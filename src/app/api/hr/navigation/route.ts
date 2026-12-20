import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrActor, hrPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import { getFeatureFlags } from "@/lib/feature-flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute(
  "GET", "/api/hr/navigation", "hr.view", hrPermission("view"),
), async ({ security }) => {
  try {
    const access = hrActor(security.actor);
    const flags = await getFeatureFlags();

    if (!flags.hr_navigation_api_enabled) {
      return NextResponse.json(
        { error: "A navegação de RH ainda não foi liberada." },
        { status: 403 }
      );
    }

    return NextResponse.json({
      access: {
        canView: access.canView,
        canManageCatalog: access.canManageCatalog,
      },
      sections: [
        {
          id: "employees",
          label: "Gestão do colaborador",
          href: "/dashboard/dp/collaborators",
          enabled: access.canView,
        },
        {
          id: "roles",
          label: "Cargos e funções",
          href: "/dashboard/settings?department=pessoal&tab=roles",
          enabled: access.canManageCatalog,
        },
        {
          id: "organogram",
          label: "Organograma",
          href: "/dashboard/settings?department=pessoal&tab=organogram",
          enabled: access.canView,
        },
        {
          id: "login-access",
          label: "Acesso por escala",
          href: "/dashboard/settings?department=pessoal&tab=login-access",
          enabled: access.canManageCatalog,
        },
        {
          id: "profile-compliance",
          label: "Atualização cadastral",
          href: "/dashboard/settings?department=pessoal&tab=profile-compliance",
          enabled: access.canView,
        },
        {
          id: "recruitment",
          label: "Recrutamento",
          href: "/dashboard/hr/recruitment",
          enabled: access.canView,
          children: [
            {
              id: "recruitment-jobs",
              label: "Gestão da vaga",
              href: "/dashboard/hr/recruitment",
              enabled: access.canView,
            },
            {
              id: "recruitment-integration",
              label: "Integração",
              href: "/dashboard/hr/recruitment/integration",
              enabled: access.canView,
            },
            {
              id: "recruitment-talents",
              label: "Banco de talentos",
              href: "/dashboard/hr/recruitment/talents",
              enabled: access.canView,
            },
          ],
        },
      ],
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Falha ao carregar a navegação do RH.",
      },
      { status: 403 }
    );
  }
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrActor, formalizationPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";
import {
  listAsoClinicConfigs,
  listEligibleClinicEntities,
  saveAsoClinicConfig,
} from "@/features/hr/aso/clinic-config.server";
import { asoClinicConfigInputSchema } from "@/features/financial/beneficiaries/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute(
  "GET", "/api/hr/aso-clinics", "formalization.aso.view", formalizationPermission("aso.view"),
), async ({ security }) => {
  try {
    const actor = hrActor(security.actor);
    const [clinics, entities] = await Promise.all([
      listAsoClinicConfigs(),
      actor.isDefaultAdmin || actor.permissions.hr.formalization.aso.manage
        ? listEligibleClinicEntities()
        : Promise.resolve([]),
    ]);
    return NextResponse.json({
      clinics,
      entities,
      access: {
        canManage: actor.isDefaultAdmin || actor.permissions.hr.formalization.aso.manage,
      },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Falha ao carregar clínicas de ASO." },
      { status: 403 },
    );
  }
});
export const POST = secureRoute(employeeRoute(
  "POST", "/api/hr/aso-clinics", "formalization.aso.manage", formalizationPermission("aso.manage"),
), async ({ request, security }) => {
  try {
    const actor = hrActor(security.actor);
    const input = asoClinicConfigInputSchema.parse(await request.json());
    const clinic = await saveAsoClinicConfig(input, {
      uid: actor.decoded.uid,
      name: actor.actorName,
      email: actor.decoded.email,
    });
    return NextResponse.json({ clinic }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Falha ao salvar clínica de ASO." },
      { status: 400 },
    );
  }
});

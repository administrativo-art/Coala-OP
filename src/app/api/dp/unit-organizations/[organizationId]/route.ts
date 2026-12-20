import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { canManageOperationalUnits } from "@/app/api/dp/_unit-structure";
import { NextResponse } from "next/server";

import { dbAdmin } from "@/lib/firebase-admin";
import {
  applyResponsibilityPatch,
  jsonError,
  readJsonObject,
  requiredString,
  setOptionalBooleanPatch,
  setOptionalStringPatch,
} from "@/app/api/dp/_unit-structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ organizationId: string }>;
};

export const PATCH = secureRoute(employeeRoute<RouteContext>(
  "PATCH", "/api/dp/unit-organizations/[organizationId]", "dp.units.manage", canManageOperationalUnits,
), async ({ request, routeContext: contextArg }) => {
  try {
    const { organizationId } = await contextArg.params;
    const body = await readJsonObject(request);
    const update: Record<string, unknown> = { updatedAt: new Date() };

    if (Object.prototype.hasOwnProperty.call(body, "name")) {
      update.name = requiredString(body, "name", "Nome da organização");
    }
    setOptionalStringPatch(update, body, "description");
    setOptionalBooleanPatch(update, body, "isArchived");
    applyResponsibilityPatch(update, body);

    await dbAdmin.collection("dp_unitOrganizations").doc(organizationId).update(update);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error, "Falha ao atualizar organização.");
  }
});

export const DELETE = secureRoute(employeeRoute<RouteContext>(
  "DELETE", "/api/dp/unit-organizations/[organizationId]", "dp.units.manage", canManageOperationalUnits,
), async ({ routeContext: contextArg }) => {
  try {
    const { organizationId } = await contextArg.params;

    await dbAdmin.collection("dp_unitOrganizations").doc(organizationId).delete();

    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error, "Falha ao excluir organização.");
  }
});

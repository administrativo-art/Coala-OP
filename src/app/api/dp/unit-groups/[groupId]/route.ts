import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { canManageOperationalUnits } from "@/app/api/dp/_unit-structure";
import { FieldValue } from "firebase-admin/firestore";
import { NextResponse } from "next/server";

import { dbAdmin } from "@/lib/firebase-admin";
import {
  applyResponsibilityPatch,
  hasOwn,
  jsonError,
  optionalIdList,
  readJsonObject,
  requiredString,
  setOptionalStringPatch,
} from "@/app/api/dp/_unit-structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ groupId: string }>;
};

export const PATCH = secureRoute(employeeRoute<RouteContext>(
  "PATCH", "/api/dp/unit-groups/[groupId]", "dp.units.manage", canManageOperationalUnits,
), async ({ request, routeContext: contextArg }) => {
  try {
    const { groupId } = await contextArg.params;
    const body = await readJsonObject(request);
    const update: Record<string, unknown> = { updatedAt: new Date() };

    if (Object.prototype.hasOwnProperty.call(body, "name")) {
      update.name = requiredString(body, "name", "Nome do grupo");
    }
    setOptionalStringPatch(update, body, "organizationId");
    applyResponsibilityPatch(update, body);
    if (hasOwn(body, "suppliedGroupIds")) {
      const ids = (optionalIdList(body.suppliedGroupIds, "Grupos atendidos") ?? []).filter((id) => id !== groupId);
      update.suppliedGroupIds = ids.length > 0 ? ids : FieldValue.delete();
    }

    await dbAdmin.collection("dp_unitGroups").doc(groupId).update(update);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error, "Falha ao atualizar grupo.");
  }
});

export const DELETE = secureRoute(employeeRoute<RouteContext>(
  "DELETE", "/api/dp/unit-groups/[groupId]", "dp.units.manage", canManageOperationalUnits,
), async ({ routeContext: contextArg }) => {
  try {
    const { groupId } = await contextArg.params;

    await dbAdmin.collection("dp_unitGroups").doc(groupId).delete();

    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error, "Falha ao excluir grupo.");
  }
});

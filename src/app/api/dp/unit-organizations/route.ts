import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { canManageOperationalUnits } from "@/app/api/dp/_unit-structure";
import { NextResponse } from "next/server";

import { dbAdmin } from "@/lib/firebase-admin";
import {
  buildResponsibilityCreatePayload,
  cleanDocument,
  jsonError,
  optionalString,
  readJsonObject,
  requiredString,
} from "@/app/api/dp/_unit-structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(employeeRoute(
  "POST", "/api/dp/unit-organizations", "dp.units.manage", canManageOperationalUnits,
), async ({ request }) => {
  try {
    const body = await readJsonObject(request);
    const now = new Date();
    const ref = dbAdmin.collection("dp_unitOrganizations").doc();

    const payload = cleanDocument({
      name: requiredString(body, "name", "Nome da organização"),
      description: optionalString(body.description),
      ...buildResponsibilityCreatePayload(body),
      createdAt: now,
      updatedAt: now,
    });

    await ref.set(payload);

    return NextResponse.json({ organization: { id: ref.id, ...payload } }, { status: 201 });
  } catch (error) {
    return jsonError(error, "Falha ao criar organização.");
  }
});

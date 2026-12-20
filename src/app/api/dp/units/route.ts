import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { canManageOperationalUnits } from "@/app/api/dp/_unit-structure";
import { NextResponse } from "next/server";

import { dbAdmin } from "@/lib/firebase-admin";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import {
  cleanDocument,
  jsonError,
  optionalBoolean,
  optionalCoverageMode,
  optionalNumber,
  optionalOperatingHours,
  optionalStockRole,
  optionalString,
  readJsonObject,
  requiredString,
} from "@/app/api/dp/_unit-structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function normalizeExternalSource(value: unknown) {
  if (value === "manual" || value === "kiosk" || value === "pdvlegal" || value === "bizneo") {
    return value;
  }
  return "manual";
}

export const POST = secureRoute(employeeRoute(
  "POST", "/api/dp/units", "dp.units.manage", canManageOperationalUnits,
), async ({ request }) => {
  try {
    const body = await readJsonObject(request);
    const now = new Date();
    const ref = dbAdmin.collection("dp_units").doc();
    const rawCnpj = optionalString(body.cnpj);
    const cnpj = rawCnpj ? CnpjValidator.validate(rawCnpj) : null;
    if (cnpj && !cnpj.valid) throw new Error(cnpj.message);

    const payload = cleanDocument({
      name: requiredString(body, "name", "Nome da unidade"),
      isArchived: optionalBoolean(body.isArchived),
      mergedIntoUnitId: optionalString(body.mergedIntoUnitId),
      mergedIntoUnitName: optionalString(body.mergedIntoUnitName),
      cnpj: cnpj?.clean,
      address: optionalString(body.address),
      unitType: optionalString(body.unitType),
      organizationId: optionalString(body.organizationId),
      groupId: optionalString(body.groupId),
      externalSource: normalizeExternalSource(body.externalSource),
      externalId: optionalString(body.externalId),
      pdvFilialId: optionalString(body.pdvFilialId),
      bizneoTaxonId: optionalNumber(body.bizneoTaxonId),
      coverageMode: optionalCoverageMode(body.coverageMode) ?? "fixed_hours",
      operatingHours: optionalOperatingHours(body.operatingHours),
      auditChecklistThreshold: optionalNumber(body.auditChecklistThreshold),
      stockRole: optionalStockRole(body.stockRole),
      createdAt: now,
      updatedAt: now,
    });

    const batch = dbAdmin.batch();
    batch.set(ref, payload);
    if (payload.externalSource === "kiosk" && payload.externalId) {
      batch.set(dbAdmin.collection("kiosks").doc(String(payload.externalId)), {
        pdvFilialId: payload.pdvFilialId ?? null,
        pdvLinkManagedByUnitId: ref.id,
        pdvLinkSyncedAt: now,
      }, { merge: true });
    }
    await batch.commit();

    return NextResponse.json({ unit: { id: ref.id, ...payload } }, { status: 201 });
  } catch (error) {
    return jsonError(error, "Falha ao criar unidade.");
  }
});

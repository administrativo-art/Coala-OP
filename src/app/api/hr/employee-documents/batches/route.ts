import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrActor, hrPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import { serializeHrValue } from "@/features/hr/lib/server-access";
import { assertEmployeeUnitAccess } from "@/features/hr/lib/employee-document-access-server";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BATCHES = "documentUploadBatches";
const ITEMS = "documentUploadItems";
const RESUMABLE_STATUSES = new Set(["AWAITING_REVIEW", "PARTIALLY_FILED", "ANALYZING"]);

function error(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }
function obj(value: unknown): Record<string, unknown> {
  const s = serializeHrValue(value);
  return s && typeof s === "object" && !Array.isArray(s) ? (s as Record<string, unknown>) : {};
}

export const GET = secureRoute(employeeRoute(
  "GET", "/api/hr/employee-documents/batches", "hr.manage", hrPermission("manage"),
), async ({ request, security }) => {
  try {
    const access = hrActor(security.actor);
    const employeeId = request.nextUrl.searchParams.get("employeeId")?.trim();
    if (!employeeId) return error("Colaborador não informado.");
    await assertEmployeeUnitAccess(access, employeeId);

    const batches = await hrDbAdmin.collection(BATCHES).where("employeeId", "==", employeeId).get();
    const resumable = batches.docs
      .filter((batch) => RESUMABLE_STATUSES.has(String(batch.get("status"))))
      .sort((a, b) => Number(b.get("createdAt")?.toMillis?.() ?? 0) - Number(a.get("createdAt")?.toMillis?.() ?? 0));
    const result = await Promise.all(resumable.map(async (batch) => {
      const items = await hrDbAdmin.collection(ITEMS).where("batchId", "==", batch.id).get();
      return {
        id: batch.id,
        ...obj(batch.data()),
        items: items.docs.map((item) => ({ itemId: item.id, clientFileId: item.id, ...obj(item.data()) })),
      };
    }));
    return NextResponse.json({ batches: result });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Falha ao listar lotes pendentes.", 403);
  }
});

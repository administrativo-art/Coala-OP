import { NextResponse } from "next/server";

import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import { resolvePdvFilialId } from "@/lib/kiosk-identifiers";
import { filterUnitsByAccess } from "@/lib/unit-access";
import { assertCashClosureCatalogAccess } from "@/features/financial/cash-closures/access.server";
import { listCashClosureKioskDocuments } from "@/features/financial/cash-closures/kiosks.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(financialRoute("closures.overview"), async ({ security }) => {
  const context = security.actor;

  try {
    assertCashClosureCatalogAccess(context);
  } catch (cause) {
    throw new AppError({ code: "CASH_CLOSURE_OVERVIEW_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  const kioskDocuments = await listCashClosureKioskDocuments({ workspaceId: context.workspace_id, maxDocuments: 1000 });
  const units = filterUnitsByAccess(
    kioskDocuments.map((document) => {
      const data = document.data();
      return {
        id: document.id,
        name: typeof data.name === "string" ? data.name : document.id,
        pdvFilialId: resolvePdvFilialId({
          id: document.id,
          pdvFilialId: typeof data.pdvFilialId === "string" ? data.pdvFilialId : null,
        }) ?? null,
      };
    }),
    context.userDoc,
    { isDefaultAdmin: context.isDefaultAdmin },
  );
  return NextResponse.json({ units }, { headers: { "Cache-Control": "private, no-store" } });
});

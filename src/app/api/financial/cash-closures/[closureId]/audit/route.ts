import { NextResponse } from "next/server";

import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import { listCashClosureAuditLogs } from "@/features/financial/cash-closures/repository.server";

export const GET = secureRoute(financialRoute("closures.audit"), async ({ security }) => {
  const context = security.actor;

  const closureId = security.resource.id;
  return NextResponse.json({ logs: await listCashClosureAuditLogs(context.workspace_id, closureId) });
});

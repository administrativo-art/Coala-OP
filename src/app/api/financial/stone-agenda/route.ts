import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { queryStoneAgenda } from "@/lib/integrations/stone/agenda-query";
import { readStoneAgendaXml } from "@/lib/integrations/stone/agenda.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

export const GET = secureRoute({ ...employeeRoute(
  "GET", "/api/financial/stone-agenda", "financial.stone-agenda.get",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "read-stone-agenda" } }, async ({ security, request }) => {
  const context = security.actor;
  const parameters = request.nextUrl.searchParams;
  const result = await queryStoneAgenda({
    stoneCode: parameters.get("stoneCode"), referenceDate: parameters.get("referenceDate"),
    transactionId: parameters.get("transactionId") ?? undefined,
    offset: parameters.get("offset") ?? undefined,
    limit: parameters.get("limit") ?? undefined,
  }, context, readStoneAgendaXml);
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

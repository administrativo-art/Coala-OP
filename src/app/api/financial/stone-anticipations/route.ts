import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { queryStoneAnticipationReview } from "@/lib/integrations/stone/anticipation-review";
import { fetchStoneAgendaXml } from "@/lib/integrations/stone/agenda-transport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

export const GET = secureRoute({ ...employeeRoute(
  "GET", "/api/financial/stone-anticipations", "financial.stone-anticipations.get",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "review-stone-anticipations" } }, async ({ security, request }) => {
  const context = security.actor;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(110_000)]);
  const result = await queryStoneAnticipationReview({
    stoneCode: request.nextUrl.searchParams.get("stoneCode"),
    referenceDate: request.nextUrl.searchParams.get("referenceDate"),
  }, context, query => fetchStoneAgendaXml(query, { apiKey: process.env.STONE_CONCILIATION_API_KEY, signal }));
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

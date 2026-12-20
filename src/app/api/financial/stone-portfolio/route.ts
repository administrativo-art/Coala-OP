import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { AppError } from "@/lib/observability";
import { stoneAgendaQuerySchema } from "@/lib/integrations/stone/agenda-query";
import { readReceivablePeriodMapping } from "@/features/financial/receivables/mapping.server";
import { latestPublishedDate } from "@/features/financial/receivables/period-review";
import { readStonePortfolio, syncStonePortfolio } from "@/features/financial/receivables/portfolio-sync.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function authorize(context: import("@/lib/auth-server").ServerUserContext, stoneCode: string, referenceDate: string) {
  if (!context.isDefaultAdmin) throw new AppError({ code: "STONE_PORTFOLIO_FORBIDDEN", kind: "AUTHORIZATION" });
  const result = await readStonePortfolio(stoneCode);
  const mapping = await readReceivablePeriodMapping({ kioskId: result.kioskId as string, stoneCode,
    from: referenceDate, through: referenceDate }, context.workspace_id);
  if (mapping.id !== result.mappingId || mapping.accountId !== result.accountId) {
    throw new AppError({ code: "STONE_PORTFOLIO_MAPPING_CHANGED", kind: "DATA_INTEGRITY" });
  }
  return result;
}

export const GET = secureRoute({ ...employeeRoute(
  "GET", "/api/financial/stone-portfolio", "financial.stone-portfolio.get",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "read-stone-portfolio" } }, async ({ security, request }) => {
  const stoneCode = stoneAgendaQuerySchema.shape.stoneCode.safeParse(request.nextUrl.searchParams.get("stoneCode"));
  if (!stoneCode.success) throw new AppError({ code: "STONE_PORTFOLIO_QUERY", kind: "VALIDATION" });
  const result = await authorize(security.actor, stoneCode.data, latestPublishedDate(new Date()));
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

export const POST = secureRoute({ ...employeeRoute(
  "POST", "/api/financial/stone-portfolio", "financial.stone-portfolio.post",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "sync-stone-portfolio-admin" } }, async ({ security, request }) => {
  const body = await request.text();
  if (body.length > 256) throw new AppError({ code: "STONE_PORTFOLIO_BODY_LIMIT", kind: "VALIDATION" });
  let input: unknown;
  try { input = JSON.parse(body); } catch { throw new AppError({ code: "STONE_PORTFOLIO_JSON", kind: "VALIDATION" }); }
  const stoneCode = stoneAgendaQuerySchema.shape.stoneCode.safeParse((input as { stoneCode?: unknown })?.stoneCode);
  if (!stoneCode.success) throw new AppError({ code: "STONE_PORTFOLIO_QUERY", kind: "VALIDATION" });
  await authorize(security.actor, stoneCode.data, latestPublishedDate(new Date()));
  const result = await syncStonePortfolio(stoneCode.data);
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

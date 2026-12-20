import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@/lib/observability";
import { financialAgentIdentifier } from "@/features/financial/agent/contracts";
import { listStoneMappingCatalog, saveStoneMapping } from "@/features/financial/agent/configuration.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const querySchema = z.object({ resource: z.enum(["mappings", "units", "accounts"]).default("mappings"), cursor: financialAgentIdentifier.optional() }).strict();
export const GET = secureRoute({ ...employeeRoute(
  "GET", "/api/financial/stone-mappings", "financial.stone-mappings.get",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "list-stone-mappings" } }, async ({ security, request }) => {
  const context = security.actor;
  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) throw new AppError({ code: "STONE_MAPPING_QUERY_INVALID", kind: "VALIDATION" });
  return NextResponse.json(await listStoneMappingCatalog(context.workspace_id, parsed.data.resource, parsed.data.cursor), { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = secureRoute({ ...employeeRoute(
  "POST", "/api/financial/stone-mappings", "financial.stone-mappings.post",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "save-stone-mapping" } }, async ({ security, request }) => {
  const context = security.actor;
  const body = await request.text();
  if (body.length > 4096) throw new AppError({ code: "STONE_MAPPING_BODY_TOO_LARGE", kind: "VALIDATION" });
  let input: unknown;
  try { input = JSON.parse(body); } catch { throw new AppError({ code: "STONE_MAPPING_JSON_INVALID", kind: "VALIDATION" }); }
  return NextResponse.json(await saveStoneMapping(input, context.workspace_id, context.decoded.uid), { headers: { "Cache-Control": "private, no-store" } });
});

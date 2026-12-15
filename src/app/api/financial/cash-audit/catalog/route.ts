import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { listCashAuditCatalog } from "@/features/financial/cash-audit/catalog.server";
import { WORKSPACE_ID } from "@/lib/workspace";

type Context = { params: Promise<Record<string, never>> };
const path = "/api/financial/cash-audit/catalog";
const schema = z.object({ kind: z.enum(["units", "accounts", "centers", "products", "sources"]), unitId: z.string().min(1).max(200).regex(/^[^/\\\u0000]+$/).optional(),
  ruleKind: z.enum(["direct_expense", "stock_purchase"]).optional(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  search: z.string().trim().min(2).max(80).optional(), cursor: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/).optional(),
  limit: z.coerce.number().int().min(1).max(30).default(20) }).strict();
const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.catalog.read", version: 1,
  surface: { method: "GET", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-audit.configure" }, resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.cash-audit.catalog", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof schema>, { workspaceId: string }>({
  id: "financial-cash-audit-catalog-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await requireUser(request).catch(() => { throw new AppError({ code: "CASH_AUDIT_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
    if (!actor.isDefaultAdmin || actor.workspace_id !== WORKSPACE_ID) throw new AppError({ code: "CASH_AUDIT_ADMIN_REQUIRED", kind: "AUTHORIZATION" });
    const values = Object.fromEntries(request.nextUrl.searchParams);
    const parsed = schema.safeParse(values);
    if (!parsed.success || request.nextUrl.searchParams.size !== Object.keys(values).length)
      throw new AppError({ code: "CASH_AUDIT_CATALOG_QUERY_INVALID", kind: "VALIDATION" });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});
export const GET = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await listCashAuditCatalog(security.input), { headers: { "Cache-Control": "private, no-store" } }));

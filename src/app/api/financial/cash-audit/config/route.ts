import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { cashAuditConfigInputSchema } from "@/features/financial/cash-audit/contract";
import { readCashAuditConfig, saveCashAuditConfig } from "@/features/financial/cash-audit/config.server";

type Context = { params: Promise<Record<string, never>> };
const path = "/api/financial/cash-audit/config";
const inputSchema = z.object({ expectedRevision: z.number().int().min(0), config: cashAuditConfigInputSchema }).strict();
const getContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.config.read", version: 1,
  surface: { method: "GET", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-audit.configure" }, resourceScope: { kind: "workspace" },
  input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const putContract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.config.write", version: 1,
  surface: { method: "PUT", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-audit.configure" }, resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.cash-audit.config", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
async function admin(request: NextRequest) {
  const actor = await requireUser(request).catch(() => { throw new AppError({ code: "CASH_AUDIT_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
  if (!actor.isDefaultAdmin) throw new AppError({ code: "CASH_AUDIT_ADMIN_REQUIRED", kind: "AUTHORIZATION" });
  return actor;
}
const getEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, undefined, { workspaceId: string }>({
  id: "financial-cash-audit-config-read-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped"],
  async enforce({ request }) { const actor = await admin(request); return { actor, input: undefined, resource: { workspaceId: actor.workspace_id } }; },
});
const putEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof inputSchema>, { workspaceId: string }>({
  id: "financial-cash-audit-config-write-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = await admin(request);
    const parsed = inputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_AUDIT_CONFIG_INVALID", kind: "VALIDATION" });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  NextResponse.json(await readCashAuditConfig(security.actor), { headers: { "Cache-Control": "private, no-store" } }));
export const PUT = secureRoute({ contract: putContract, enforcer: putEnforcer }, async ({ security }) =>
  NextResponse.json(await saveCashAuditConfig(security.actor, security.input), { headers: { "Cache-Control": "private, no-store" } }));

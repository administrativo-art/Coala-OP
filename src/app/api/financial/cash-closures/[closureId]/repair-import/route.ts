import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { assertCashClosureAccess } from "@/features/financial/cash-closures/access.server";
import { repairCashImport } from "@/features/financial/cash-closures/import-repair.server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
export const runtime = "nodejs";
export const maxDuration = 180;
const body = z.discriminatedUnion("action", [z.object({ action: z.literal("preview") }).strict(),
  z.object({ action: z.literal("apply"), previewHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ action: z.literal("receipt"), previewHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict()]);
const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-closure.import-repair", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-closures/[closureId]/repair-import" }, exposure: "authenticated",
  identity: { kind: "active-user" }, authorization: { kind: "permission", action: "financial.cash-closures.resync" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-closure.import-repair", unknownFields: "reject" }, effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, { params: Promise<{ closureId: string }> }, unknown, ServerUserContext, z.infer<typeof body>, { id: string }>({
  id: "cash-import-repair-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch(() => { throw new AppError({ code: "CASH_IMPORT_REPAIR_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
    const parsed = body.safeParse(await request.json().catch(() => null)), { closureId } = await routeContext.params;
    if (!parsed.success || !closureId || closureId.length > 200 || closureId.includes("/")) throw new AppError({ code: "CASH_IMPORT_REPAIR_INPUT_INVALID", kind: "VALIDATION" });
    const [header] = await db.getAll(db.collection("cashClosures").doc(closureId), { fieldMask: ["workspaceId", "kioskId"] });
    if (!header.exists) throw new AppError({ code: "CASH_IMPORT_REPAIR_NOT_FOUND", kind: "NOT_FOUND" });
    if (header.get("workspaceId") !== actor.workspace_id) throw new AppError({ code: "CASH_IMPORT_REPAIR_FORBIDDEN", kind: "AUTHORIZATION" });
    try { assertCashClosureAccess(actor, "resync", header.get("kioskId")); } catch { throw new AppError({ code: "CASH_IMPORT_REPAIR_FORBIDDEN", kind: "AUTHORIZATION" }); }
    return { actor, input: parsed.data, resource: { id: closureId } };
  },
});
export const POST = secureRoute({ contract, enforcer }, async ({ security, request }) => NextResponse.json(await repairCashImport({ id: security.resource.id,
  context: security.actor, ...security.input, signal: request.signal }), { headers: { "Cache-Control": "private, no-store" } }));

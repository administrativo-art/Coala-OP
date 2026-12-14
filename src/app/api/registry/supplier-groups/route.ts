import { NextRequest, NextResponse } from "next/server";

import { changeSupplierGroup, findSupplierEntityByCnpj, getSupplierGroup, listSupplierGroups, supplierGroupActionSchema, type SupplierGroupAction } from "@/features/purchasing/supplier-groups.server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type StaticRouteContext = { params: Promise<Record<string, never>> };
type Query = { cnpj?: string; groupId?: string; cursor?: string };
const common = { schemaVersion: 1 as const, exposure: "authenticated" as const, identity: { kind: "active-user" as const }, resourceScope: { kind: "workspace" as const }, errorExposure: "sanitized" as const };
const readContract = defineSecurityContract({ ...common, id: "registry.supplier-groups.read", version: 1, surface: { method: "GET", path: "/api/registry/supplier-groups" }, authorization: { kind: "permission", action: "registration.view" }, input: { kind: "schema", schema: "registry.supplier-groups-query", unknownFields: "reject" }, effects: { mode: "read", audit: "none" } });
const writeContract = defineSecurityContract({ ...common, id: "registry.supplier-groups.write", version: 1, surface: { method: "POST", path: "/api/registry/supplier-groups" }, authorization: { kind: "permission", action: "registration.entities.edit" }, input: { kind: "schema", schema: "registry.supplier-groups-action", unknownFields: "reject" }, effects: { mode: "write", audit: "server-authoritative" } });
async function actorFor(request: NextRequest) {
  return requireUser(request).catch((cause) => { throw new AppError({ code: "SUPPLIER_GROUP_AUTH_REQUIRED", kind: "AUTHENTICATION", cause }); });
}
const readEnforcer = defineSecurityEnforcer<NextRequest, StaticRouteContext, unknown, ServerUserContext, Query, { workspaceId: string }>({
  id: "registry-supplier-groups-read-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await actorFor(request);
    if (!actor.isDefaultAdmin && !actor.permissions.registration.view) throw new AppError({ code: "SUPPLIER_GROUP_READ_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para consultar fornecedores." });
    const values = request.nextUrl.searchParams;
    if ([...values.keys()].some((key) => !["cnpj", "groupId", "cursor"].includes(key)) || (values.has("cnpj") && (values.has("groupId") || values.has("cursor")))) throw new AppError({ code: "SUPPLIER_GROUP_QUERY_INVALID", kind: "VALIDATION", safeMessage: "Consulta inválida." });
    const input = { cnpj: values.get("cnpj") ?? undefined, groupId: values.get("groupId") ?? undefined, cursor: values.get("cursor") ?? undefined };
    return { actor, input, resource: { workspaceId: actor.workspace_id } };
  },
});
const writeEnforcer = defineSecurityEnforcer<NextRequest, StaticRouteContext, unknown, ServerUserContext, SupplierGroupAction, { workspaceId: string }>({
  id: "registry-supplier-groups-write-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await actorFor(request);
    const parsed = supplierGroupActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "SUPPLIER_GROUP_ACTION_INVALID", kind: "VALIDATION", safeMessage: parsed.error.issues[0]?.message ?? "Ação inválida." });
    const allowed = actor.isDefaultAdmin || (parsed.data.action === "create" ? actor.permissions.registration.entities.add : actor.permissions.registration.entities.edit);
    if (!allowed) throw new AppError({ code: "SUPPLIER_GROUP_EDIT_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para alterar fornecedores." });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

export const GET = secureRoute({ contract: readContract, enforcer: readEnforcer }, async ({ security }) => {
  const { actor, input } = security;
  return NextResponse.json(input.cnpj ? await findSupplierEntityByCnpj(actor, input.cnpj) : input.groupId ? await getSupplierGroup(actor, input.groupId, input.cursor) : await listSupplierGroups(actor, input.cursor), { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = secureRoute({ contract: writeContract, enforcer: writeEnforcer }, async ({ security }) =>
  NextResponse.json(await changeSupplierGroup(security.actor, security.input)));

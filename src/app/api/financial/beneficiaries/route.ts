import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { listPaymentBeneficiaries } from "@/features/financial/beneficiaries/repository.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { matchesPersonWorkspace } from "@/features/privacy/person-workspace";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({ search: z.string().max(200).optional(), sourceType: z.string().max(40).optional() }).strict();
const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.beneficiaries.list", version: 1,
  surface: { method: "GET", path: "/api/financial/beneficiaries" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "financial-beneficiaries-list" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.beneficiaries.list-query", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized",
});
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof querySchema>, null>({
  id: "financial-beneficiaries-list-v1",
  guarantees: ["authenticated-user", "active-user", "authorization:financial-beneficiaries-list", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await requireUser(request).catch(cause => {
      throw new AppError({ code: "FINANCIAL_BENEFICIARIES_AUTH", kind: "AUTHENTICATION", cause });
    });
    const permission = actor.permissions.financial?.beneficiaries;
    if (actor.workspace_id !== WORKSPACE_ID || !matchesPersonWorkspace(actor.userDoc, WORKSPACE_ID, true)
      || (!actor.isDefaultAdmin && (actor.permissions.financial?.view !== true || permission?.view !== true))) {
      throw new AppError({ code: "FINANCIAL_BENEFICIARIES_FORBIDDEN", kind: "AUTHORIZATION" });
    }
    const input = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!input.success) throw new AppError({ code: "FINANCIAL_BENEFICIARIES_QUERY_INVALID", kind: "VALIDATION" });
    return { actor, input: input.data, resource: null };
  },
});

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const { actor, input } = security;
  const permission = actor.permissions.financial?.beneficiaries;
  const search = input.search?.trim().toLocaleLowerCase("pt-BR") ?? "";
  const items = (await listPaymentBeneficiaries({ workspaceId: actor.workspace_id }))
    .filter(item => !input.sourceType || item.reference.sourceType === input.sourceType)
    .filter(item => !search || `${item.name} ${item.documentMasked}`.toLocaleLowerCase("pt-BR").includes(search))
    .map(item => ({
      ...item,
      maskedPaymentDestination: actor.isDefaultAdmin || permission?.viewMaskedPaymentData === true
        ? item.maskedPaymentDestination : undefined,
    }));
  return NextResponse.json({
    beneficiaries: items,
    access: {
      canViewMaskedPaymentData: actor.isDefaultAdmin || permission?.viewMaskedPaymentData === true,
      canManagePaymentData: actor.isDefaultAdmin || permission?.managePaymentData === true,
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
});

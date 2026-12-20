import { currentWorkspaceMember } from "@/lib/security/workspace-membership.server";
import "server-only";
import type { NextRequest } from "next/server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract, type SecurityHttpMethod } from "@/lib/security/route-contract";
import { WORKSPACE_ID } from "@/lib/workspace";
import { assertBudgetPermission, validBudgetDocumentId } from "./access.server";
import { assertBudgetCenterAccess } from "./references.server";

type Context = { params: Promise<Record<string, never>> };
export function budgetRoute<C extends { params: Promise<{ id?: string }> } = Context>(
  method: SecurityHttpMethod, path: `/api/financial/budget${string}`, operation: string, action: "view" | "manage",
) {
  const project = path.startsWith("/api/financial/budget-projects");
  const contract = defineSecurityContract({
    schemaVersion: 1, version: 1, id: "financial." + operation,
    surface: { method, path }, exposure: "authenticated", identity: { kind: "active-user" },
    authorization: { kind: "custom", strategy: "budget." + action },
    resourceScope: { kind: "workspace" }, input: { kind: "none" },
    effects: { mode: method === "GET" || path.endsWith("/preview") ? "read" : "write", audit: "none" },
    errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, C, unknown, ServerUserContext, undefined, string>(contract, {
    authenticate: ({ request }) => requireUser(request).catch(cause => {
      throw new AppError({ code: "BUDGET_AUTH_REQUIRED", kind: "AUTHENTICATION", cause });
    }),
    loadResource: () => WORKSPACE_ID,
    authorize: ({ actor }) => assertBudgetPermission(actor, action),
    assertScope: async ({ actor, resource, routeContext }) => {
      if (!resource || !currentWorkspaceMember(actor) || resource !== actor.workspace_id) throw new AppError({ code: "BUDGET_FORBIDDEN", kind: "AUTHORIZATION" });
      if (path.includes("[id]")) validBudgetDocumentId((await routeContext.params).id ?? "");
      if (project) assertBudgetCenterAccess(actor);
    },
  });
  return { contract, enforcer, observability: { source: "api-financial", operation } };
}

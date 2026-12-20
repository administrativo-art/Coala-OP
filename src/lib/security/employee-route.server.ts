import "server-only";
import { currentWorkspaceMember } from "./workspace-membership.server";
import type { NextRequest } from "next/server";
import { requireUser, type ServerUserContext } from "../auth-server";
import { AppError } from "../observability/app-error";
import { WORKSPACE_ID } from "../workspace";
import { createStandardSecurityEnforcer } from "./enforcer";
import { defineSecurityContract, type SecurityHttpMethod } from "./route-contract";
import { toRouteAccessError } from "./route-access.server";

export type StaffContext = { params: Promise<Record<string, string | string[]>> };
type Policy = (actor: ServerUserContext) => boolean;
export function employeeRoute<C extends StaffContext = { params: Promise<Record<string, never>> }>(
  method: SecurityHttpMethod, path: `/api/${string}`, action: string, check: Policy,
) {
  const id = path.slice(5).replace(/[\[\]]/g, "").replaceAll("/", ".").toLowerCase() + "." + method.toLowerCase();
  const contract = defineSecurityContract({
    schemaVersion: 1, version: 1, id, surface: { method, path },
    exposure: "authenticated", identity: { kind: "active-user" },
    authorization: { kind: "custom", strategy: action.toLowerCase().replaceAll("_", "-") },
    resourceScope: { kind: "workspace" }, input: { kind: "none" },
    effects: { mode: method === "GET" ? "read" : method === "DELETE" ? "delete" : "write", audit: "none" },
    errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, C, unknown, ServerUserContext, undefined, string>(contract, {
    authenticate: ({ request }) => requireUser(request).catch(cause => { throw toRouteAccessError(cause, "STAFF"); }),
    authorize: ({ actor }) => {
      const allowed = check(actor);
      if (allowed !== true) throw new AppError({ code: "STAFF_ACCESS_DENIED", kind: "AUTHORIZATION" });
    },
    loadResource: () => WORKSPACE_ID,
    assertScope: async ({ actor, resource, routeContext }) => {
      if (!resource || !currentWorkspaceMember(actor) || actor.workspace_id !== resource) throw new AppError({ code: "STAFF_SCOPE_DENIED", kind: "AUTHORIZATION" });
      if (!path.includes("[")) return;
      const params = await routeContext.params;
      for (const [, key] of path.matchAll(/\[(\w+)\]/g)) {
        const id = params[key];
        if (typeof id !== "string" || !id.trim() || id.includes("/") || id === "." || id === "..") {
          throw new AppError({ code: "STAFF_REFERENCE_INVALID", kind: "VALIDATION" });
        }
      }
    },
  });
  return { contract, enforcer };
}

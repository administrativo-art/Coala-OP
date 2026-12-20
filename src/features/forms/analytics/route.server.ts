import "server-only";
import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth-server";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract, type SecurityHttpMethod } from "@/lib/security/route-contract";
import { WORKSPACE_ID } from "@/lib/workspace";
import { assertFormAnalyticsPermission, type FormAnalyticsPermission } from "../lib/server-access";
import type { requireAnalyticsContext } from "./api";

type Context = Awaited<ReturnType<typeof requireAnalyticsContext>>;
export function analyticsRoute<C extends { params: Promise<Record<string, string>> } = { params: Promise<Record<string, never>> }>(
  method: SecurityHttpMethod,
  path: `/api/forms/analytics/${string}`,
  permission: FormAnalyticsPermission,
) {
  const operation = path.slice("/api/forms/".length).replace(/[\[\]]/g, "").replaceAll("/", ".").toLowerCase();
  const contract = defineSecurityContract({
    schemaVersion: 1, version: 1, id: `forms.${operation}.${method.toLowerCase()}`,
    surface: { method, path }, exposure: "authenticated", identity: { kind: "active-user" },
    authorization: { kind: "permission", action: "forms.analytics." + permission.replaceAll("_", "-") },
    resourceScope: { kind: "workspace" }, input: { kind: "none" },
    effects: { mode: method === "GET" || path.endsWith("/simulate") ? "read" : method === "DELETE" ? "delete" : "write", audit: "none" },
    errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, C, unknown, Context, undefined, string>(contract, {
    authenticate: async ({ request }) => {
      const user = await requireUser(request).catch(cause => {
        throw new AppError({ code: "ANALYTICS_AUTH_REQUIRED", kind: "AUTHENTICATION", cause });
      });
      return { db: checklistDbAdmin, workspaceId: user.workspace_id, userId: user.userDoc.id,
        username: user.userDoc.username, permissions: user.permissions, isDefaultAdmin: user.isDefaultAdmin };
    },
    authorize: ({ actor }) => {
      try { assertFormAnalyticsPermission(actor.permissions, actor.isDefaultAdmin, permission); }
      catch (cause) { throw new AppError({ code: "ANALYTICS_FORBIDDEN", kind: "AUTHORIZATION", cause }); }
    },
    loadResource: () => WORKSPACE_ID,
    assertScope: async ({ actor, resource, routeContext }) => {
      if (!resource || resource !== actor.workspaceId) throw new AppError({ code: "ANALYTICS_SCOPE_DENIED", kind: "AUTHORIZATION" });
      if (!path.includes("[")) return;
      const params = await routeContext.params;
      for (const [, key] of path.matchAll(/\[(\w+)\]/g)) {
        const id = params[key];
        if (!id || id.includes("/") || id === "." || id === "..") {
          throw new AppError({ code: "ANALYTICS_INVALID_REFERENCE", kind: "VALIDATION" });
        }
      }
    },
  });
  return { contract, enforcer };
}

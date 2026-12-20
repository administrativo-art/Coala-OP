import "server-only";
import { ANALYTICS_COLLECTIONS } from "@/features/forms/analytics/types";
import type { NextRequest } from "next/server";
import { requireUser, type ServerUserContext } from "../auth-server";
import { dbAdmin } from "../firebase-admin";
import { checklistDbAdmin } from "../firebase-checklist-admin";
import { AppError } from "../observability/app-error";
import { canReceivePurchase, canCreatePurchase } from "../purchasing-permissions";
import { assertTaskPermission, canActOnTask } from "@/features/tasks/lib/server-access";
import { getTaskById } from "@/features/tasks/lib/server";
import { assertFormAnalyticsPermission, canAccessFormsModule } from "@/features/forms/lib/server-access";
import { listFormProjects } from "@/features/forms/lib/server";
import { createStandardSecurityEnforcer } from "./enforcer";
import { defineSecurityContract, type SecurityHttpMethod } from "./route-contract";
import { currentWorkspaceMember, localWorkspaceRecord } from "./workspace-membership.server";
import { toRouteAccessError } from "./route-access.server";

type Context = { params: Promise<Record<string, string>> };
type Action = "tasks.view" | "tasks.manage" | "tasks.act" | "tasks.receipt" | "forms.access" | "forms.execution"
  | "forms.validate" | "forms.create" | "forms.model";
async function readProjectScope(forms: boolean, key: string, value: string) {
  const taskCollections: Record<string, string> = {
    taskId: "tasks", statusId: "task_statuses", projectId: "task_projects", subprojectId: "task_subprojects",
  };
  const formCollections: Record<string, string> = {
    occurrenceId: ANALYTICS_COLLECTIONS.occurrences, templateId: "form_templates", typeId: "form_types", subtypeId: "form_subtypes", projectId: "form_projects",
    executionId: "form_executions", modelId: "form_models",
  };
  const collections = forms ? formCollections : taskCollections;
  if (!Object.hasOwn(collections, key)) return false;
  const collection = collections[key];
  const db = forms ? checklistDbAdmin : dbAdmin;
  const ref = db.collection(collection).doc(value);
  const [doc] = await db.getAll(ref, { fieldMask: ["workspaceId", "workspace_id"] });
  return localWorkspaceRecord(doc.data());
}

function forbidden(): never { throw new AppError({ code: "PROJECT_ACCESS_DENIED", kind: "AUTHORIZATION" }); }
function missing(): never { throw new AppError({ code: "PROJECT_REFERENCE_MISSING", kind: "NOT_FOUND" }); }

export function projectRoute<C extends Context = { params: Promise<Record<string, never>> }>(
  method: SecurityHttpMethod, path: `/api/${string}`, action: Action,
) {
  const forms = path.startsWith("/api/forms/");
  const id = path.slice(5).replace(/[\[\]]/g, "").replaceAll("/", ".").toLowerCase() + "." + method.toLowerCase();
  const contract = defineSecurityContract({
    schemaVersion: 1, version: 1, id, surface: { method, path },
    exposure: "authenticated", identity: { kind: "active-user" },
    authorization: { kind: "custom", strategy: action },
    resourceScope: { kind: "custom", strategy: "project.workspace" }, input: { kind: "none" },
    effects: { mode: method === "GET" ? "read" : method === "DELETE" ? "delete" : "write", audit: "none" },
    errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, C, unknown, ServerUserContext, undefined, Record<string, string>>(contract, {
    authenticate: ({ request }) => requireUser(request).catch(cause => { throw toRouteAccessError(cause, "PROJECT"); }),
    authorize: async ({ actor }) => {
      if (!currentWorkspaceMember(actor)) forbidden();
      if (actor.isDefaultAdmin) return;
      const p = actor.permissions;
      if (action === "tasks.view" || action === "tasks.manage") {
        try { assertTaskPermission(p, false, null, action === "tasks.manage" ? "manage" : "view"); }
        catch { forbidden(); }
      } else if (action === "tasks.receipt") {
        if (!canReceivePurchase(p) && !canCreatePurchase(p)) forbidden();
      } else if (action === "forms.validate") {
        try { assertFormAnalyticsPermission(p, false, "validate_occurrence_resolution"); } catch { forbidden(); }
      } else if (action === "forms.create") {
        if (!p.forms.global.create_projects) forbidden();
      } else if (action === "forms.model") {
        if (!p.forms.global.manage_templates) forbidden();
      } else if (action === "forms.access" && !canAccessFormsModule(p, false)) {
        const projects = await listFormProjects(actor.workspace_id);
        if (!canAccessFormsModule(p, false, { projects, userId: actor.userDoc.id })) forbidden();
      }
      // Atribuições individuais de tarefa e execução são conferidas no recurso.
    },
    loadResource: async ({ routeContext }) => (await routeContext.params) ?? {},
    assertScope: async ({ actor, resource }) => {
      for (const [, key] of path.matchAll(/\[(\w+)\]/g)) {
        const value = resource[key];
        if (typeof value !== "string" || !value.trim() || value.includes("/") || value === "." || value === "..") {
          throw new AppError({ code: "PROJECT_INVALID_ID", kind: "VALIDATION" });
        }
        if (action === "tasks.act") {
          const task = await getTaskById(value);
          if (!task || !localWorkspaceRecord(task)) missing();
          if (!canActOnTask(actor, task)) forbidden();
          continue;
        }
        if (!await readProjectScope(forms, key, value)) missing();
      }
    },
  });
  return { contract, enforcer };
}

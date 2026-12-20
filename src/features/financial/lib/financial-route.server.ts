import "server-only";
import type { NextRequest } from "next/server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { canAccessUnit } from "@/lib/unit-access";
import { isFinancialResourceId } from "./expense-action-scope.server";

const operations = {
  "closures.list": ["GET", "cash-closures", "view"],
  "closures.months": ["GET", "cash-closures/months", "catalog"],
  "closures.overview": ["GET", "cash-closures/overview", "catalog"],
  "closures.audit": ["GET", "cash-closures/[closureId]/audit", "view"],
  "closures.adjust": ["POST", "cash-closures/[closureId]/expected-adjustment", "adjustExpected"],
  "closures.restore": ["DELETE", "cash-closures/[closureId]/expected-adjustment", "adjustExpected"],
  "closures.split": ["POST", "cash-closures/[closureId]/split-deposit", "split"],
  "inbox.list": ["GET", "inbox", "read"],
  "inbox.detail": ["GET", "inbox/[id]", "read"],
  "inbox.review": ["PATCH", "inbox/[id]", "discard"],
  "inbox.analyze": ["POST", "inbox/[id]/analyze", "analyze"],
  "inbox.restore": ["POST", "inbox/[id]/restore", "discard"],
  "inbox.prepare": ["POST", "inbox/[id]/payment", "prepare"],
  "inbox.settings": ["GET", "inbox/settings", "read"],
  "inbox.configure": ["PUT", "inbox/settings", "link"],
} as const;
type Operation = keyof typeof operations;
type Context = { params: Promise<{ id?: string; closureId?: string }> };
type Resource = { id: string; workspaceId: string; kioskId?: string };
function allowed(actor: ServerUserContext, action: typeof operations[Operation][2]) {
  if (actor.isDefaultAdmin) return true;
  const f = actor.permissions.financial;
  if (!f?.view) return false;
  if (action === "catalog") return true;
  if (action === "split") return f.cashDeposits?.adjust === true;
  if (action === "view" || action === "adjustExpected") return f.cashClosures?.[action] === true;
  if (!f.inbox?.view) return false;
  if (action === "prepare") return f.expenses?.edit && f.paymentRequests?.view && f.paymentRequests.create;
  return action === "read" || f.inbox[action] === true;
}
export function assertInboxResponse(actor: ServerUserContext, message: { workspaceId?: string }) {
  if (message.workspaceId !== actor.workspace_id) missing();
}
function missing(): never {
  throw new AppError({ code: "FINANCIAL_RESOURCE_NOT_FOUND", kind: "NOT_FOUND" });
}
export function financialRoute(operation: Operation) {
  const [method, path, action] = operations[operation];
  const closure = path.includes("[closureId]");
  const message = path.includes("[id]");
  const contract = defineSecurityContract({
    schemaVersion: 1, version: 1, id: `financial.${operation}`,
    surface: { method, path: `/api/financial/${path}` },
    exposure: "authenticated", identity: { kind: "active-user" },
    authorization: { kind: "custom", strategy: `financial.${operation}` },
    resourceScope: { kind: closure ? "unit" : "workspace" },
    input: { kind: "none" }, // Os handlers preservam seus próprios esquemas.
    effects: { mode: method === "GET" ? "read" : operation === "inbox.analyze" ? "external" : "write", audit: "none" },
    errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, undefined, Resource>(contract, {
    authenticate: async ({ request }) => {
      const actor = await requireUser(request).catch(cause => {
        throw new AppError({ code: "FINANCIAL_AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION", cause });
      });
      if (!actor.workspace_id || !allowed(actor, action)) {
        throw new AppError({ code: "FINANCIAL_ACTION_FORBIDDEN", kind: "AUTHORIZATION" });
      }
      return actor;
    },
    loadResource: async ({ actor, routeContext }) => {
      if (!closure && !message) return { id: "", workspaceId: actor.workspace_id };
      const params = await routeContext.params;
      const id = closure ? params.closureId : params.id;
      if (!isFinancialResourceId(id)) return missing();
      const ref = closure ? financialDbAdmin.collection("cashClosures").doc(id)
        : financialDbAdmin.collection("financialInboxMessages").doc(id);
      const snapshot = await ref.get();
      if (!snapshot.exists || snapshot.get("workspaceId") !== actor.workspace_id) return missing();
      return { id, workspaceId: actor.workspace_id, kioskId: closure ? snapshot.get("kioskId") : undefined };
    },
    authorize: ({ actor }) => {
      if (!allowed(actor, action)) throw new AppError({ code: "FINANCIAL_ACTION_FORBIDDEN", kind: "AUTHORIZATION" });
    },
    assertScope: ({ actor, resource }) => {
      if (resource.workspaceId !== actor.workspace_id) missing();
      if (closure && (!isFinancialResourceId(resource.kioskId)
        || !canAccessUnit(actor.userDoc, resource.kioskId, { isDefaultAdmin: actor.isDefaultAdmin }))) missing();
    },
  });
  return { contract, enforcer };
}

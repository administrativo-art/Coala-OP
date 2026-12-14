import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { rethrowServerAuthenticationFailure } from "@/lib/server-authentication-failure";
import { readExpenseInvoice } from "@/features/financial/inbox/expense-invoice-link.server";

export const runtime = "nodejs";
type Context = { params: Promise<{ expenseId: string; messageId: string; fileId: string }> };
const id = z.string().min(1).max(150).regex(/^[a-zA-Z0-9_-]+$/);
const schema = z.object({ expenseId: id, messageId: id, fileId: id }).strict();
const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.expense.invoice-file-access", version: 1,
  surface: { method: "GET", path: "/api/financial/expenses/[expenseId]/invoice-files/[messageId]/[fileId]" }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "financial-expense-invoice-file-access" }, resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.expense.invoice-file-access", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof schema>, undefined>({
  id: "expense-invoice-file-access-v1", guarantees: ["authenticated-user", "active-user", "authorization:financial-expense-invoice-file-access", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
    if (!actor.isDefaultAdmin && (!actor.permissions.financial?.view || !actor.permissions.financial?.expenses?.view || !actor.permissions.financial?.inbox?.view)) throw new AppError({ code: "EXPENSE_INVOICE_FORBIDDEN", kind: "AUTHORIZATION" });
    const parsed = schema.safeParse(await routeContext.params);
    if (!parsed.success || request.nextUrl.searchParams.size) throw new AppError({ code: "EXPENSE_INVOICE_INVALID", kind: "VALIDATION" });
    return { actor, input: parsed.data, resource: undefined };
  },
});
export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const { bytes } = await readExpenseInvoice(security.actor.workspace_id, security.input.expenseId, security.input.messageId, security.input.fileId);
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=nota-fiscal.pdf",
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
});

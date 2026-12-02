import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { rethrowServerAuthenticationFailure } from "@/lib/server-authentication-failure";
import { linkExpenseInvoice, listExpenseInvoices } from "@/features/financial/inbox/expense-invoice-link.server";

export const runtime = "nodejs";
type Context = { params: Promise<{ expenseId: string }> };
const id = z.string().min(1).max(150).regex(/^[a-zA-Z0-9_-]+$/);
const paramsSchema = z.object({ expenseId: id }).strict();
const bodySchema = z.object({ messageId: id, fileId: id, expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  docType: z.literal("invoice"), confirmed: z.literal(true),
  invoiceNumber: z.string().min(1).max(80).nullable(), dpsNumber: z.string().min(1).max(80).nullable(),
  fiscalCompetence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable(),
}).strict();

function enforcerFor(method: "GET" | "POST") {
  return defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, { expenseId: string } & Partial<z.infer<typeof bodySchema>>, undefined>({
    id: `expense-invoice-files-${method.toLowerCase()}-v1`,
    guarantees: ["authenticated-user", "active-user", "authorization:financial-expense-invoice-files", "workspace-scoped", "input-validated", "fields-allowlisted"],
    async enforce({ request, routeContext }) {
      const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
      const allowed = actor.permissions.financial?.view && actor.permissions.financial?.expenses?.view
        && actor.permissions.financial?.inbox?.view && (method === "GET" || (actor.permissions.financial?.expenses?.edit && actor.permissions.financial?.inbox?.link));
      if (!actor.isDefaultAdmin && !allowed) throw new AppError({ code: "EXPENSE_INVOICE_FORBIDDEN", kind: "AUTHORIZATION" });
      const params = paramsSchema.safeParse(await routeContext.params);
      const body = method === "POST" ? bodySchema.safeParse(await request.json().catch(() => null)) : null;
      if (!params.success || request.nextUrl.searchParams.size || (body && !body.success)) throw new AppError({ code: "EXPENSE_INVOICE_INVALID", kind: "VALIDATION" });
      return { actor, input: { ...params.data, ...(body?.success ? body.data : {}) }, resource: undefined };
    },
  });
}
function contractFor(method: "GET" | "POST") {
  return defineSecurityContract({ schemaVersion: 1, id: `financial.expense.invoice-files.${method.toLowerCase()}`, version: 1,
    surface: { method, path: "/api/financial/expenses/[expenseId]/invoice-files" }, exposure: "authenticated", identity: { kind: "active-user" },
    authorization: { kind: "custom", strategy: "financial-expense-invoice-files" }, resourceScope: { kind: "workspace" },
    input: { kind: "schema", schema: `financial.expense.invoice-files.${method.toLowerCase()}`, unknownFields: "reject" },
    effects: { mode: method === "GET" ? "read" : "write", audit: method === "GET" ? "none" : "server-authoritative" }, errorExposure: "sanitized" });
}
export const GET = secureRoute({ contract: contractFor("GET"), enforcer: enforcerFor("GET") }, async ({ security }) => {
  const references = await listExpenseInvoices(security.actor.workspace_id, security.input.expenseId);
  return NextResponse.json({ references }, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = secureRoute({ contract: contractFor("POST"), enforcer: enforcerFor("POST") }, async ({ security }) => {
  const input = bodySchema.parse({ messageId: security.input.messageId, fileId: security.input.fileId,
    expectedSha256: security.input.expectedSha256, docType: security.input.docType, confirmed: security.input.confirmed,
    invoiceNumber: security.input.invoiceNumber, dpsNumber: security.input.dpsNumber,
    fiscalCompetence: security.input.fiscalCompetence });
  const result = await linkExpenseInvoice({ workspaceId: security.actor.workspace_id, expenseId: security.input.expenseId,
    messageId: input.messageId, fileId: input.fileId, expectedSha256: input.expectedSha256,
    invoiceNumber: input.invoiceNumber, dpsNumber: input.dpsNumber, fiscalCompetence: input.fiscalCompetence,
    actorId: security.actor.decoded.uid });
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

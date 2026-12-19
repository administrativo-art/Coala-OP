import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { assertInterCreditScope, listInterCreditCases, loadInterCreditBatch, resolveInterCreditCase } from "@/features/financial/inter-credit-decisions.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Context = { params: Promise<Record<string, never>> };
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const pair = { batchId: id, statementId: z.string().regex(/^inter_[a-f0-9]{48}$/) };
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), batchId: id, cursor: id.optional() }).strict(),
  z.object({ action: z.literal("preview"), ...pair }).strict(),
  z.object({ action: z.literal("confirm"), ...pair, confirmed: z.literal(true),
    preview: z.string().regex(/^[a-f0-9]{64}$/), reason: z.string().trim().min(8).max(500) }).strict(),
]);
type Input = z.infer<typeof schema>;

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.inter-credit.distinct", version: 1,
  surface: { method: "POST", path: "/api/financial/inter-credit-decisions" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.audits.effectuate" },
  resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.inter-credit.distinct", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" },
  errorExposure: "sanitized",
});

const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, Input, Awaited<ReturnType<typeof loadInterCreditBatch>>>(contract, {
  authenticate: ({ request }) => requireUser(request).catch(() => {
    throw new AppError({ code: "AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION", reportable: false });
  }),
  parseInput: async ({ request }) => {
    const result = schema.safeParse(await request.json().catch(() => null));
    if (!result.success) throw new AppError({ code: "INTER_CREDIT_INVALID_INPUT", kind: "VALIDATION", reportable: false });
    return result.data;
  },
  loadResource: ({ actor, input }) => loadInterCreditBatch(input.batchId, actor),
  authorize: ({ actor, resource }) => assertInterCreditScope(actor, resource),
  assertScope: ({ actor, resource }) => {
    if (!resource.workspaceId || actor.workspace_id !== resource.workspaceId) {
      throw new AppError({ code: "INTER_CREDIT_SCOPE_FORBIDDEN", kind: "AUTHORIZATION", reportable: false });
    }
  },
});

export const POST = secureRoute({
  contract, enforcer, observability: { source: "api-financial", operation: "inter-credit-distinct" },
}, async ({ security }) => {
  const { actor, input } = security;
  const result = input.action === "list" ? await listInterCreditCases(actor, input.batchId, input.cursor)
    : await resolveInterCreditCase(actor, input);
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

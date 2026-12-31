import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { approvePepperAmountReview } from "@/features/financial/inbox/pepper-review-approval.server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { rethrowServerAuthenticationFailure } from "@/lib/server-authentication-failure";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inputSchema = z.object({
  provisionId: z.string().regex(/^[A-Za-z0-9_-]{1,150}$/),
  documentSha256: z.string().regex(/^[a-f0-9]{64}$/),
  replaceOpenReviewVersion: z.number().int().positive().optional(),
  rule: z.record(z.string(), z.unknown()),
}).strict();
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,143}$/);
type Context = { params: Promise<{ id: string }> };
type Input = z.infer<typeof inputSchema> & { id: string };

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.inbox.pepper-review-approval", version: 1,
  surface: { path: "/api/financial/inbox/[id]/pepper-review", method: "POST" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "pepper-review-approval-admin" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.inbox.pepper-review-approval", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});

const enforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, Input, undefined>({
  id: "financial-inbox-pepper-review-approval-v1",
  guarantees: ["authenticated-user", "active-user", "authorization:pepper-review-approval-admin",
    "workspace-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
    if (!actor.isDefaultAdmin || actor.viewAs) throw new AppError({ code: "PEPPER_APPROVAL_FORBIDDEN", kind: "AUTHORIZATION" });
    const id = idSchema.safeParse((await routeContext.params).id);
    const body = inputSchema.safeParse(await request.json().catch(() => null));
    if (!id.success || !body.success || request.nextUrl.searchParams.size) {
      throw new AppError({ code: "PEPPER_APPROVAL_INVALID", kind: "VALIDATION" });
    }
    return { actor, input: { id: id.data, ...body.data }, resource: undefined };
  },
});

export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const { actor, input: { id, rule, ...expected } } = security;
  const result = await approvePepperAmountReview(actor.workspace_id, actor.decoded.uid, id, expected, rule);
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

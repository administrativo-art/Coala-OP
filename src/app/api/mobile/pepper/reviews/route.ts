import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { answerPepperReview, canRespondPepper, listPepperReviews, readPepperAmountDocument } from "@/features/financial/inbox/pepper-review.server";
import { pepperAmountAnswerSchema, pepperReviewAnswerSchema, pepperReviewIdSchema } from "@/features/financial/inbox/pepper-review-contract";
import { resumePepperReview } from "@/features/financial/inbox/pepper-job.server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { assertMobileAppAttested } from "@/lib/security/mobile-app-attestation.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const base = {
  schemaVersion: 1,
  version: 1,
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "pepper-review-unit-permissions" },
  resourceScope: { kind: "unit" },
  errorExposure: "sanitized",
} as const;
const body = z.object({ id: pepperReviewIdSchema, answer: z.union([pepperReviewAnswerSchema, pepperAmountAnswerSchema]) }).strict();
const query = z.union([z.object({}).strict(), z.object({
  documentId: pepperReviewIdSchema, version: z.string().regex(/^[1-9]\d{0,8}$/).transform(Number),
}).strict()]);
type Context = { params: Promise<Record<string, never>> };

async function authenticate(request: NextRequest) {
  const actor = await requireUser(request).catch(() => {
    throw new AppError({ code: "PEPPER_MOBILE_AUTH_REQUIRED", kind: "AUTHENTICATION" });
  });
  assertMobileAppAttested(request, actor.decoded.uid);
  if (actor.viewAs || !canRespondPepper(actor)) {
    throw new AppError({ code: "PEPPER_MOBILE_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem acesso às pendências da Caixa." });
  }
  return actor;
}

const readContract = defineSecurityContract({
  ...base, id: "mobile.pepper-reviews.list", surface: { path: "/api/mobile/pepper/reviews", method: "GET" },
  version: 2, input: { kind: "schema", schema: "mobile.pepper-reviews-query", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" },
});
const answerContract = defineSecurityContract({
  ...base, id: "mobile.pepper-reviews.answer", surface: { path: "/api/mobile/pepper/reviews", method: "POST" },
  version: 2, input: { kind: "schema", schema: "mobile.pepper-review-answer", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" },
});

const readEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof query>, undefined>({
  id: "mobile-pepper-reviews-list-v2",
  guarantees: ["authenticated-user", "active-user", "authorization:pepper-review-unit-permissions", "unit-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await authenticate(request);
    const entries = [...request.nextUrl.searchParams];
    const input = query.safeParse(Object.fromEntries(entries));
    if (!input.success || entries.length !== Object.keys(input.data).length) {
      throw new AppError({ code: "PEPPER_MOBILE_REVIEW_INVALID", kind: "VALIDATION" });
    }
    return { actor, input: input.data, resource: undefined };
  },
});
const answerEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof body>, undefined>({
  id: "mobile-pepper-reviews-answer-v2",
  guarantees: ["authenticated-user", "active-user", "authorization:pepper-review-unit-permissions", "unit-scoped",
    "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = await authenticate(request);
    const input = body.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new AppError({ code: "PEPPER_MOBILE_ANSWER_INVALID", kind: "VALIDATION", safeMessage: "Confira os campos da pendência." });
    return { actor, input: input.data, resource: undefined };
  },
});

const headers = { "Cache-Control": "private, no-store" };
export const GET = secureRoute({ contract: readContract, enforcer: readEnforcer }, async ({ request, security }) => {
  const { input, actor } = security;
  if ("documentId" in input) {
    const pdf = await readPepperAmountDocument(actor, input.documentId, input.version);
    if (!pdf) throw new AppError({ code: "PEPPER_REVIEW_DOCUMENT_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Boleto indisponível para esta revisão." });
    return new NextResponse(new Uint8Array(pdf), { headers: { ...headers, "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff" } });
  }
  const contract = request.headers.get("x-coala-pepper-review");
  return NextResponse.json({
    reviews: await listPepperReviews(actor, contract === "amount-v1", request.headers.get("x-coala-pepper-documents") === "1"),
  }, { headers });
});

export const POST = secureRoute({ contract: answerContract, enforcer: answerEnforcer }, async ({ security }) => {
  await answerPepperReview(security.actor, security.input.id, security.input.answer);
  const result = await resumePepperReview(security.input.id).catch(() => ({ status: "pending" as const }));
  return NextResponse.json(result, { headers });
});

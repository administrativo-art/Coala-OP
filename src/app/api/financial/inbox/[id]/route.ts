import { NextResponse } from "next/server";
import { z } from "zod";

import { AppError } from "@/lib/observability";
import { FinancialInboxReviewError, getFinancialInboxMessage, reviewFinancialInboxMessage } from "@/features/financial/inbox/repository.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { assertInboxResponse, financialRoute } from "@/features/financial/lib/financial-route.server";

const reviewSchema = z.object({ status: z.enum(["pending_review", "ignored"]) });

export const runtime = "nodejs";

export const GET = secureRoute(financialRoute("inbox.detail"), async ({ security }) => {
  const actor = security.actor;
  const id = security.resource.id;
  const message = await getFinancialInboxMessage(id);
  if (message.workspaceId !== actor.workspace_id) {
    return NextResponse.json({ error: "Cobrança não encontrada." }, { status: 404 });
  }
  return NextResponse.json({ message }, { headers: { "Cache-Control": "private, no-store" } });
});

export const PATCH = secureRoute(financialRoute("inbox.review"), async ({ request, security }) => {
  const actor = security.actor;
  const id = security.resource.id;
  const validated = reviewSchema.safeParse(await request.json().catch(() => null));
  if (!validated.success) return NextResponse.json({ error: "Situação inválida." }, { status: 400 });
  const input = validated.data;
  const message = await reviewFinancialInboxMessage({
    id,
    status: input.status,
    workspaceId: actor.workspace_id,
    actorId: actor.decoded.uid,
    actorEmail: actor.decoded.email,
  }).catch(cause => {
    if (!(cause instanceof FinancialInboxReviewError)) throw cause;
    throw new AppError({ code: "FINANCIAL_INBOX_REVIEW_DENIED",
      kind: cause.code === "NOT_FOUND" ? "NOT_FOUND" : "CONFLICT", safeMessage: cause.message, cause });
  });
  assertInboxResponse(actor, message);
  return NextResponse.json({ message }, { headers: { "Cache-Control": "private, no-store" } });
});

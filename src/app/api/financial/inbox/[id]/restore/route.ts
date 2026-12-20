import { NextResponse } from "next/server";

import {
  FinancialInboxReviewError,
  restoreArchivedFinancialInboxMessage,
} from "@/features/financial/inbox/repository.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { assertInboxResponse, financialRoute } from "@/features/financial/lib/financial-route.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";

export const POST = secureRoute(financialRoute("inbox.restore"), async ({ security }) => {
  const actor = security.actor;

  if (!actor.isDefaultAdmin && (
    !actor.permissions.financial?.view
    || !actor.permissions.financial?.inbox?.view
    || !actor.permissions.financial?.inbox?.discard
  )) {
    throw new AppError({
      code: "FINANCIAL_INBOX_RESTORE_FORBIDDEN",
      kind: "AUTHORIZATION",
      safeMessage: "Sem permissão para restaurar cobranças arquivadas.",
    });
  }
  const id = security.resource.id;
  try {
    const message = await restoreArchivedFinancialInboxMessage({
      id,
      workspaceId: actor.workspace_id,
      actorId: actor.decoded.uid,
      actorEmail: actor.decoded.email,
    });
    assertInboxResponse(actor, message);
    return NextResponse.json({ message }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof FinancialInboxReviewError && cause.code === "NOT_FOUND") {
      throw new AppError({ code: "FINANCIAL_INBOX_MESSAGE_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Cobrança arquivada não encontrada.", cause });
    }
    if (cause instanceof FinancialInboxReviewError) {
      throw new AppError({ code: "FINANCIAL_INBOX_RESTORE_CONFLICT", kind: "CONFLICT", safeMessage: "A cobrança não está disponível para restauração.", cause });
    }
    throw cause;
  }
});

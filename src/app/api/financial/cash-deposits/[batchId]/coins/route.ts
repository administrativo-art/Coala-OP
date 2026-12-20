import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import {
  assertCashDepositBatchAccess,
  cashClosureActor,
} from "@/features/financial/cash-closures/access.server";
import {
  getCashDepositBatch,
  prepareCashDepositCoinHold,
} from "@/features/financial/cash-deposits/repository.server";
import { prepareCashDepositCoinsSchema } from "@/features/financial/cash-deposits/schemas";
import { AppError } from "@/lib/observability";

type RouteContext = { params: Promise<{ batchId: string }> };

function mapCoinPreparationError(cause: unknown): never {
  const message = cause instanceof Error ? cause.message : "";
  if (message.includes("não encontrado")) {
    throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND", cause });
  }
  if (message.includes("antes da emissão") || message.includes("já foi trocada")) {
    throw new AppError({
      code: "CASH_DEPOSIT_COIN_STATE_CONFLICT",
      kind: "CONFLICT",
      safeMessage: "As moedas precisam ser separadas antes da emissão e só podem ser preparadas uma vez.",
      cause,
    });
  }
  if (message.includes("moedas") || message.includes("total físico")) {
    throw new AppError({
      code: "CASH_DEPOSIT_COIN_VALUE_INVALID",
      kind: "VALIDATION",
      safeMessage: "O valor das moedas deve ser válido e compatível com o total físico.",
      cause,
    });
  }
  throw cause;
}

export const POST = secureRoute({ ...employeeRoute<RouteContext>(
  "POST", "/api/financial/cash-deposits/[batchId]/coins", "financial.cash-deposits.post",
  actor => actor.isDefaultAdmin || (actor.permissions.financial.view && actor.permissions.financial.cashDeposits.issue),
), observability: { source: "api-financial", operation: "prepare-cash-deposit-coins" } }, async ({ security, request, routeContext }) => {
  const context = security.actor;
  const { batchId } = await routeContext.params;
  const current = await getCashDepositBatch(batchId);
  if (!current || current.batch.workspaceId !== context.workspace_id) {
    throw new AppError({ code: "CASH_DEPOSIT_NOT_FOUND", kind: "NOT_FOUND" });
  }
  try {
    assertCashDepositBatchAccess(context, "issue", current.batch);
  } catch (cause) {
    throw new AppError({ code: "CASH_DEPOSIT_COIN_PREPARE_FORBIDDEN", kind: "AUTHORIZATION", cause });
  }
  const parsed = prepareCashDepositCoinsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError({
      code: "CASH_DEPOSIT_COIN_VALUE_INVALID",
      kind: "VALIDATION",
      safeMessage: "Informe um valor válido para as moedas separadas.",
      cause: parsed.error,
    });
  }
  const result = await prepareCashDepositCoinHold({
    workspaceId: context.workspace_id,
    batchId,
    coinCents: parsed.data.coinCents,
    actor: cashClosureActor(context),
  }).catch(mapCoinPreparationError);
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

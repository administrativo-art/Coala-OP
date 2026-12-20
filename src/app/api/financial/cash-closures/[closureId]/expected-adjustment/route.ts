import { NextResponse } from "next/server";

import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import {
  cashClosureActor,
} from "@/features/financial/cash-closures/access.server";
import {
  adjustCashClosureExpected,
  restoreCashClosureExpected,
} from "@/features/financial/cash-closures/repository.server";
import {
  cashClosureExpectedAdjustmentSchema,
  restoreCashClosureExpectedSchema,
} from "@/features/financial/cash-closures/schemas";
import { AppError } from "@/lib/observability";

function mapExpectedAdjustmentError(cause: unknown): never {
  const message = cause instanceof Error ? cause.message : "";
  if (message.includes("não encontrado")) {
    throw new AppError({ code: "CASH_CLOSURE_EXPECTED_LINE_NOT_FOUND", kind: "NOT_FOUND", cause });
  }
  if (message.includes("ainda não finalizado")) {
    throw new AppError({ code: "CASH_CLOSURE_EXPECTED_ADJUSTMENT_STATE_CONFLICT", kind: "CONFLICT", cause });
  }
  if (
    message.includes("inválido") ||
    message.includes("motivo") ||
    message.includes("diferente") ||
    message.includes("não possui ajuste")
  ) {
    throw new AppError({
      code: "CASH_CLOSURE_EXPECTED_ADJUSTMENT_INVALID",
      kind: "VALIDATION",
      safeMessage: "O ajuste informado não é válido para esta linha.",
      cause,
    });
  }
  throw cause;
}

export const POST = secureRoute(financialRoute("closures.adjust"), async ({ request, security }) => {
  const context = security.actor;
  const closureId = security.resource.id;
  const parsed = cashClosureExpectedAdjustmentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError({
      code: "CASH_CLOSURE_EXPECTED_ADJUSTMENT_INVALID",
      kind: "VALIDATION",
      safeMessage: "Informe um valor esperado e uma justificativa válidos.",
      cause: parsed.error,
    });
  }
  const result = await adjustCashClosureExpected(
    closureId,
    parsed.data,
    cashClosureActor(context),
    security.resource,
  ).catch(mapExpectedAdjustmentError);
  return NextResponse.json(result);
});

export const DELETE = secureRoute(financialRoute("closures.restore"), async ({ request, security }) => {
  const context = security.actor;
  const closureId = security.resource.id;
  const parsed = restoreCashClosureExpectedSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    throw new AppError({
      code: "CASH_CLOSURE_EXPECTED_RESTORE_INVALID",
      kind: "VALIDATION",
      safeMessage: "Informe uma justificativa válida para restaurar o cálculo.",
      cause: parsed.error,
    });
  }
  const result = await restoreCashClosureExpected(
    closureId,
    parsed.data,
    cashClosureActor(context),
    security.resource,
  ).catch(mapExpectedAdjustmentError);
  return NextResponse.json(result);
});

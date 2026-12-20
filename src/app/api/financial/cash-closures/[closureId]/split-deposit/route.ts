import { NextResponse } from "next/server";

import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import { cashClosureActor } from "@/features/financial/cash-closures/access.server";
import { manualCashDepositSplitSchema } from "@/features/financial/cash-closures/schemas";
import { splitOversizedCashClosure } from "@/features/financial/cash-deposits/repository.server";
import { AppError } from "@/lib/observability";

export const POST = secureRoute(financialRoute("closures.split"), async ({ request, security }) => {
  const context = security.actor;

  const closureId = security.resource.id;
    const parsed = manualCashDepositSplitSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new AppError({
        code: "CASH_DEPOSIT_SPLIT_INVALID",
        kind: "VALIDATION",
        safeMessage: "Informe uma divisão válida para o depósito do operador.",
        cause: parsed.error,
      });
    }
    const { operatorId, partsCents } = parsed.data;
    const result = await splitOversizedCashClosure({
      workspaceId: context.workspace_id,
      closureId,
      operatorId,
      partsCents,
      actor: cashClosureActor(context),
      kioskId: security.resource.kioskId!,
    }).catch((cause) => {
      const message = cause instanceof Error ? cause.message : "";
      if (message.includes("não encontrado")) {
        throw new AppError({ code: "CASH_DEPOSIT_SPLIT_NOT_FOUND", kind: "NOT_FOUND", cause });
      }
      if (message.includes("aguardando divisão")) {
        throw new AppError({ code: "CASH_DEPOSIT_SPLIT_STATE_CONFLICT", kind: "CONFLICT", cause });
      }
      if (message.includes("Divisão manual") || message.includes("soma das partes")) {
        throw new AppError({
          code: "CASH_DEPOSIT_SPLIT_INVALID",
          kind: "VALIDATION",
          safeMessage: "A divisão deve corresponder ao dinheiro elegível do operador, em partes de até R$ 5.000,00.",
          cause,
        });
      }
      throw cause;
    });
    return NextResponse.json(result);
});

import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { AppError } from "@/lib/observability";
import { cmvClosureInputSchema } from "@/features/financial/dre/cmv-closure";
import { mutateCmvClosure } from "@/features/financial/dre/cmv-closure.server";
import { DreSourceLimitError } from "@/features/financial/dre/source-data";

export const POST = secureRoute({ ...employeeRoute(
  "POST", "/api/financial/dre/cmv-closure", "financial.dre.post",
  actor => actor.isDefaultAdmin || (actor.permissions.financial.view && actor.permissions.financial.dre === true),
), observability: { source: "api-financial", operation: "mutate-dre-cmv-closure" } }, async ({ security, request }) => {
  const context = security.actor;
  const input = cmvClosureInputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) throw new AppError({ code: "DRE_CMV_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Confira os dados do congelamento de CMV." });
  const result = await mutateCmvClosure(context, input.data).catch(cause => {
    if (cause instanceof DreSourceLimitError) throw new AppError({ code: "DRE_CMV_LIMIT_EXCEEDED", kind: "CONFLICT",
      safeMessage: "O volume desta competência ultrapassa o limite operacional de congelamento do CMV.", cause,
      metadata: { limitReason: cause.reason } });
    throw cause;
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

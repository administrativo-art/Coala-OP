import { secureRoute } from "@/lib/security/secure-route.server";
import { internalJob } from "@/lib/security/internal-job.server";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { AppError } from "@/lib/observability";
import { WORKSPACE_ID } from "@/lib/workspace";
import { runDueFinancialRoutine } from "@/features/financial/agent/routines.server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;
export const POST = secureRoute({
  ...internalJob("/api/financial/analysis-routines/scheduler", request => {
    const expected = process.env.FINANCIAL_ANALYSIS_SCHEDULER_SECRET;
    const provided = request.headers.get("x-financial-scheduler-secret");
    if (process.env.FINANCIAL_ANALYSIS_SCHEDULER_ENABLED !== "true" || !expected || !provided
      || !timingSafeEqual(createHash("sha256").update(expected).digest(), createHash("sha256").update(provided).digest())) {
      throw new AppError({ code: "FINANCIAL_SCHEDULER_UNAUTHORIZED", kind: "AUTHENTICATION" });
    }
    return true;
  }),
  observability: { source: "api-financial", operation: "scheduled-financial-analysis" },
}, async () => {
  return NextResponse.json(await runDueFinancialRoutine(WORKSPACE_ID), { headers: { "Cache-Control": "private, no-store" } });
});

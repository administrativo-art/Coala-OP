import { secureRoute } from "@/lib/security/secure-route.server";
import { internalJob } from "@/lib/security/internal-job.server";
import { NextResponse } from "next/server";
import { AppError } from "@/lib/observability";
import { verifyStonePortfolioSyncSecret } from "@/features/financial/receivables/portfolio-auth";
import { requestMissingStonePixFiles } from "@/features/financial/sales-reconciliation/pix-request.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const POST = secureRoute({
  ...internalJob("/api/jobs/stone-pix/request", request => {
    if (!verifyStonePortfolioSyncSecret(
      request.headers.get("authorization"),
      process.env.STONE_PORTFOLIO_SYNC_SECRET,
    )) {
      throw new AppError({ code: "STONE_PIX_SYNC_UNAUTHORIZED", kind: "AUTHENTICATION" });
    }
    return true;
  }),
  observability: { source: "stone-conciliation", operation: "request-stone-pix-files" },
}, async () => {
  const result = await requestMissingStonePixFiles();
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
});

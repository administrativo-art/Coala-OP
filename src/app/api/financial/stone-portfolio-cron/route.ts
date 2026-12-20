import { secureRoute } from "@/lib/security/secure-route.server";
import { internalJob } from "@/lib/security/internal-job.server";
import { NextResponse } from "next/server";
import { AppError } from "@/lib/observability";
import { syncEnabledStonePortfolios } from "@/features/financial/receivables/portfolio-sync.server";
import { verifyStonePortfolioSyncSecret } from "@/features/financial/receivables/portfolio-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const POST = secureRoute({
  ...internalJob("/api/financial/stone-portfolio-cron", request => {
    if (!verifyStonePortfolioSyncSecret(request.headers.get("authorization"), process.env.STONE_PORTFOLIO_SYNC_SECRET)) {
      throw new AppError({ code: "STONE_PORTFOLIO_CRON_UNAUTHORIZED", kind: "AUTHENTICATION" });
    }
    return true;
  }),
  observability: { source: "stone-conciliation", operation: "sync-stone-portfolios" },
}, async () => {
  const results = await syncEnabledStonePortfolios();
  return NextResponse.json({ processed: results.length, asOf: results.map(item => item.asOf) },
    { headers: { "Cache-Control": "no-store" } });
});

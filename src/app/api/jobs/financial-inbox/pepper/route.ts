import { OAuth2Client } from "google-auth-library";
import { NextResponse } from "next/server";
import { runPepperInbox } from "@/features/financial/inbox/pepper-job.server";
import { AppError } from "@/lib/observability";
import { internalJob } from "@/lib/security/internal-job.server";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const path = "/api/jobs/financial-inbox/pepper" as const;
const audience = `https://op.coalashakes.com${path}`;
const serviceAccount = "787876557774-compute@developer.gserviceaccount.com";
const identity = new OAuth2Client();

export const POST = secureRoute({
  ...internalJob(path, async (request): Promise<true> => {
    const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
    const unauthorized = () => new AppError({ code: "PEPPER_JOB_UNAUTHORIZED", kind: "AUTHENTICATION" });
    if (!token) throw unauthorized();
    try {
      const verified = await identity.verifyIdToken({ idToken: token, audience });
      const claims = verified.getPayload();
      if (claims?.email === serviceAccount && claims.email_verified === true) return true;
    } catch {
      throw unauthorized();
    }
    throw unauthorized();
  }),
  observability: { source: "api-financial", operation: "run-pepper-inbox" },
}, async () => {
  const result = await runPepperInbox();
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

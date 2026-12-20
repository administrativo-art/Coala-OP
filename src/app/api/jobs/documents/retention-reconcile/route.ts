import { secureRoute } from "@/lib/security/secure-route.server";
import { internalJob } from "@/lib/security/internal-job.server";
import { AppError } from "@/lib/observability/app-error";
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { reconcileTerminatedEmployeeRetention } from "@/features/hr/documents/document-retention.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(actual: string, expected: string) {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export const POST = secureRoute({
  ...internalJob("/api/jobs/documents/retention-reconcile", request => {
    const secret = process.env.DOCUMENT_RETENTION_RECONCILIATION_SECRET?.trim();
    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!secret || !authorized(token, secret)) {
      throw new AppError({ code: "JOB_UNAUTHORIZED", kind: "AUTHENTICATION" });
    }
    return true;
  }),
}, async () => {
  const result = await reconcileTerminatedEmployeeRetention(50);
  return NextResponse.json(result);
});

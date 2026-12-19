import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { syncInterStatement } from "@/features/financial/inter-statement-sync.server";
import { AppError } from "@/lib/observability";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { WORKSPACE_ID } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type StaticRouteContext = { params: Promise<Record<string, never>> };

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "inter.statement.sync.run",
  version: 1,
  surface: { method: "POST", path: "/api/jobs/inter/statements/sync" },
  exposure: "internal-service",
  identity: { kind: "service-job", service: "firebase-scheduler" },
  authorization: { kind: "none" },
  resourceScope: { kind: "workspace" },
  input: { kind: "none" },
  effects: { mode: "external", audit: "server-authoritative" },
  errorExposure: "sanitized",
});

function authorized(actual: string, expected: string) {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

const enforcer = createStandardSecurityEnforcer<NextRequest, StaticRouteContext, unknown, { service: string }, undefined, { workspaceId: string }>(contract, {
  authenticate({ request }) {
    const secret = process.env.INTER_RECONCILIATION_SECRET?.trim();
    const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
    if (!secret || !authorized(token, secret)) {
      throw new AppError({ code: "JOB_AUTHENTICATION_REQUIRED", kind: "AUTHENTICATION", safeMessage: "Não autorizado.", reportable: false });
    }
    return { service: "firebase-scheduler" };
  },
  loadResource: () => ({ workspaceId: WORKSPACE_ID }),
  assertScope: ({ resource }) => {
    if (resource.workspaceId !== WORKSPACE_ID) throw new AppError({ code: "JOB_WORKSPACE_FORBIDDEN", kind: "AUTHORIZATION" });
  },
});

export const POST = secureRoute({
  contract,
  enforcer,
  observability: { source: "job-api", operation: "sync-inter-statements" },
}, async ({ request }) => {
  const scheduled = request.headers.get("X-Inter-Scheduled-At");
  return NextResponse.json(await syncInterStatement(undefined, {
    scheduler: true, scheduledAt: scheduled === null ? undefined : Date.parse(scheduled),
  }));
});

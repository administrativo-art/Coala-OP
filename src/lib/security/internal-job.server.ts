import "server-only";
import type { NextRequest } from "next/server";
import { createStandardSecurityEnforcer } from "./enforcer";
import { defineSecurityContract } from "./route-contract";
import { WORKSPACE_ID } from "../workspace";
import { AppError } from "../observability/app-error";

type Context = { params: Promise<Record<string, never>> };
export function internalJob(path: `/api/${string}`, verify: (request: NextRequest) => true | Promise<true>) {
  const id = path.slice(5).replaceAll("/", ".");
  const contract = defineSecurityContract({
    schemaVersion: 1, version: 1, id, surface: { path, method: "POST" },
    exposure: "internal-service", identity: { kind: "service-job", service: id },
    authorization: { kind: "none" }, resourceScope: { kind: "workspace" }, input: { kind: "none" },
    effects: { mode: "external", audit: "none" }, errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, string, undefined, string>(contract, {
    authenticate: async ({ request }) => {
      if (await verify(request) !== true) throw new AppError({ code: "JOB_UNAUTHORIZED", kind: "AUTHENTICATION" });
      return id;
    },
    loadResource: () => WORKSPACE_ID,
    assertScope: ({ resource, actor }) => {
      if (!resource || actor !== id) throw new AppError({ code: "JOB_SCOPE_INVALID", kind: "AUTHORIZATION" });
    },
  });
  return { contract, enforcer };
}

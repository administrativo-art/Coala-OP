import type { NextRequest } from "next/server";
import { z } from "zod";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import {
  parseRouteBody,
  requireRouteUser,
} from "@/lib/security/route-access.server";
import type { ServerUserContext } from "@/lib/auth-server";

const identifier = z.string().regex(/^[\w-]{1,200}$/);
const text = z.string().max(2500).nullish();
const input = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    email: z.string().email().max(180).optional(),
    phone: text,
    notes: text,
    source: text,
    rating: z.number().int().min(0).max(5).optional(),
    status: z.string().optional(),
    jobRoleId: identifier.optional(),
    jobRoleName: text,
    jobOpeningId: identifier.nullish(),
    resumeUrl: text,
    resumePath: text,
    appliedAt: z.string().datetime().optional(),
    employerUnitId: identifier.optional(),
    decisionAction: z.string().optional(),
    decisionNote: text,
    reactivateToOpeningId: identifier.optional(),
    transferFromOpeningId: identifier.optional(),
    reactivateToStage: z.string().optional(),
    reuseCandidateData: z.boolean().optional(),
  })
  .strict();
type Context = { params: Promise<{ id?: string }> };
type Method = "GET" | "POST" | "PATCH" | "DELETE";
export function candidateRoute(method: Method) {
  const read = method === "GET",
    withId = method === "DELETE" || method === "PATCH",
    withBody = method === "PATCH" || method === "POST";
  const contract = defineSecurityContract({
    schemaVersion: 1,
    id: "hr.candidates." + method.toLowerCase(),
    version: 1,
    surface: {
      method,
      path: withId ? "/api/hr/candidates/[id]" : "/api/hr/candidates",
    },
    exposure: "authenticated",
    identity: { kind: "active-user" },
    authorization: { kind: "custom", strategy: "recruitment-access" },
    resourceScope: { kind: "workspace" },
    input: {
      kind: "schema",
      schema: "hr-candidates-" + method.toLowerCase(),
      unknownFields: "reject",
    },
    effects: { mode: read ? "read" : "write", audit: "none" },
    errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<
    NextRequest,
    Context,
    unknown,
    ServerUserContext,
    { id: string; body: z.infer<typeof input> },
    string
  >(contract, {
    authenticate: ({ request }) => requireRouteUser(request, "HR_CANDIDATES"),
    authorize: ({ actor }) => {
      const p = actor.permissions;
      const manage =
        actor.isDefaultAdmin ||
        p.recruitment?.manage ||
        p.recruitment?.pipeline?.manage ||
        p.dp?.collaborators?.edit ||
        p.settings?.manageUsers;
      if (!(
        (manage && !actor.viewAs) ||
        (read &&
          (manage ||
            p.recruitment?.view ||
            p.recruitment?.pipeline?.view ||
            p.dp?.view ||
            p.dp?.collaborators?.view))
      ))
        throw new AppError({
          code: "HR_CANDIDATES_FORBIDDEN",
          kind: "AUTHORIZATION",
          safeMessage: "Sem permissão para esta operação de recrutamento.",
        });
    },
    parseInput: async ({ request, routeContext }) => {
      const id = withId ? (await routeContext.params).id : "";
      if (
        (withId && !identifier.safeParse(id).success) ||
        Array.from(request.nextUrl.searchParams.keys()).length
      )
        throw new AppError({
          code: "HR_CANDIDATES_INVALID",
          kind: "VALIDATION",
          safeMessage: "Consulta inválida.",
        });
      return {
        id: id ?? "",
        body: withBody
          ? await parseRouteBody(request, input, "HR_CANDIDATES")
          : {},
      };
    },
    loadResource: ({ actor }) => actor.workspace_id,
    assertScope: ({ resource }) => {
      if (!resource)
        throw new AppError({ code: "HR_SCOPE", kind: "AUTHORIZATION" });
    },
  });
  return { contract, enforcer };
}

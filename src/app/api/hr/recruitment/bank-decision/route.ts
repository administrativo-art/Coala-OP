import { NextResponse, type NextRequest } from "next/server";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import {
  parseRouteBody,
  requireRouteUser,
} from "@/lib/security/route-access.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import {
  addDecision,
  bankStages,
  fitLevels,
  viabilityLevels,
  belongsToRole,
  decisionFor,
} from "@/lib/recruitment-role-bank";
import type { Candidate, JobRole } from "@/types";

const id = z.string().regex(/^[\w-]{1,160}$/);
const schema = z
  .object({
    roleId: id,
    assessment: z
      .object({ viability: z.enum(viabilityLevels), fit: z.enum(fitLevels) })
      .strict()
      .optional(),
    openingId: id.nullable(),
    stage: z.enum(bankStages),
    note: z.string().trim().max(800),
    candidates: z
      .array(
        z.object({ id, revision: z.number().int().nonnegative() }).strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();
const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "hr.recruitment.bank-decision",
  version: 1,
  surface: { method: "POST", path: "/api/hr/recruitment/bank-decision" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "recruitment-manage" },
  resourceScope: { kind: "workspace" },
  input: {
    kind: "schema",
    schema: "recruitment-bank-decision",
    unknownFields: "reject",
  },
  effects: { mode: "write", audit: "none" },
  errorExposure: "sanitized",
});
function unavailable() {
  return new AppError({
    code: "HR_BANK_UNAVAILABLE",
    kind: "VALIDATION",
    safeMessage: "O cargo, a vaga ou o candidato não está disponível.",
  });
}
const enforcer = createStandardSecurityEnforcer<
  NextRequest,
  unknown,
  unknown,
  ServerUserContext,
  z.infer<typeof schema>,
  FirebaseFirestore.DocumentSnapshot
>(contract, {
  authenticate: ({ request }) => requireRouteUser(request, "HR_BANK"),
  authorize: ({ actor }) => {
    if (
      actor.viewAs ||
      !(
        actor.isDefaultAdmin ||
        actor.permissions.recruitment?.manage ||
        actor.permissions.recruitment?.pipeline?.manage ||
        actor.permissions.dp?.collaborators?.edit ||
        actor.permissions.settings?.manageUsers
      )
    )
      throw new AppError({
        code: "HR_BANK_ACCESS",
        kind: "AUTHORIZATION",
        safeMessage: "Sem permissão para decidir na triagem.",
      });
  },
  parseInput: ({ request }) => parseRouteBody(request, schema, "HR_BANK"),
  loadResource: ({ input }) =>
    hrDbAdmin.collection("jobRoles").doc(input.roleId).get(),
  assertScope: ({ actor, resource }) => {
    if (
      !resource.exists ||
      (resource.get("workspaceId") ?? "coala") !== actor.workspace_id
    )
      throw unavailable();
  },
});
export const POST = secureRoute(
  { contract, enforcer },
  async ({ security }) => {
    const { roleId, openingId, candidates, stage, note } = security.input;
    if (
      new Set(candidates.map((c) => c.id)).size !== candidates.length ||
      (stage === "discarded" && !note) ||
      (openingId && stage !== "review")
    )
      throw unavailable();
    const inWorkspace = (doc: FirebaseFirestore.DocumentSnapshot) =>
      doc.exists &&
      (doc.get("workspaceId") ?? "coala") === security.actor.workspace_id;
    await hrDbAdmin.runTransaction(async (tx) => {
      const roleDoc = await tx.get(
        hrDbAdmin.collection("jobRoles").doc(roleId),
      );
      if (!inWorkspace(roleDoc)) throw unavailable();
      const role = { ...roleDoc.data(), id: roleId } as JobRole;
      if (openingId) {
        const opening = await tx.get(
          hrDbAdmin.collection("jobOpenings").doc(openingId),
        );
        if (
          !inWorkspace(opening) ||
          opening.get("jobRoleId") !== roleId ||
          opening.get("status") !== "open"
        )
          throw unavailable();
      }
      const docs = await tx.getAll(
        ...candidates.map((c) => hrDbAdmin.collection("candidates").doc(c.id)),
      );
      for (const [i, doc] of docs.entries()) {
        const person = { ...doc.data(), id: doc.id } as Candidate;
        if (!inWorkspace(doc) || !belongsToRole(person, role))
          throw unavailable();
        const previous = decisionFor(person, roleId);
        if (
          previous.revision !== candidates[i].revision ||
          previous.stage === "discarded"
        )
          throw new AppError({
            code: "HR_BANK_STALE",
            kind: "EXPECTED_BUSINESS",
            httpStatus: 409,
            safeMessage:
              "A triagem mudou. Atualize o quadro antes de continuar.",
          });
        const decision = addDecision(previous, {
          stage,
          at: new Date().toISOString(),
          actor: security.actor.decoded.uid,
          note,
          openingId:
            openingId ??
            (previous.stage === "review" ? previous.openingId : null),
          ...(security.input.assessment
            ? { assessment: security.input.assessment }
            : {}),
        });
        tx.update(
          doc.ref,
          new FieldPath("bankDecisions", roleId),
          decision,
          "bankReviewerIds",
          FieldValue.arrayUnion(security.actor.decoded.uid),
        );
      }
    });
    return NextResponse.json({ ok: true });
  },
);

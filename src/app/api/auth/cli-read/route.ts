import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser, type ServerUserContext } from "@/lib/auth-server";
import { cliPublicKeyPattern, parseCliPublicKey } from "@/lib/cli-read-proof";
import { FieldValue } from "firebase-admin/firestore";
import { dbAdmin } from "@/lib/firebase-admin";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { sessionVersionsMatch } from "@/lib/session-version";

export const runtime = "nodejs";

type RouteContext = { params: Promise<Record<string, never>> };

const inputSchema = z.object({ publicKey: z.string().regex(cliPublicKeyPattern).refine((value) => {
  try { parseCliPublicKey(value); return true; } catch { return false; }
}) }).strict();

function contractFor(method: "POST" | "DELETE") {
  return defineSecurityContract({
    schemaVersion: 1,
    id: method === "POST" ? "auth.cli-read.grant" : "auth.cli-read.revoke",
    version: 1,
    surface: { method, path: "/api/auth/cli-read" },
    exposure: "authenticated",
    identity: { kind: "active-user" },
    authorization: { kind: "owner" },
    resourceScope: { kind: "owner" },
    input: method === "POST" ? { kind: "schema", schema: "auth.cli-read.public-key", unknownFields: "reject" } : { kind: "none" },
    effects: { mode: "write", audit: "server-authoritative" },
    errorExposure: "sanitized",
  });
}

const grantContract = contractFor("POST");
const revokeContract = contractFor("DELETE");

const ownerSteps = {
  authenticate: ({ request }: { request: NextRequest }) => requireAuthenticatedUser(request).catch(() => {
    throw new AppError({ code: "CLI_READ_LOGIN_REQUIRED", kind: "AUTHENTICATION" });
  }),
  loadResource: ({ actor }: { actor: ServerUserContext }) => ({ uid: actor.decoded.uid }),
  assertScope: ({ actor, resource }: { actor: ServerUserContext; resource: { uid: string } }) => {
    if (resource.uid !== actor.decoded.uid) throw new AppError({ code: "CLI_READ_OWNER_REQUIRED", kind: "AUTHORIZATION" });
  },
};

function requireRecentLogin(actor: ServerUserContext) {
  const age = Date.now() / 1000 - actor.decoded.auth_time;
  if (!Number.isFinite(age) || age < -5 || age > 300) {
    throw new AppError({ code: "CLI_READ_RECENT_LOGIN_REQUIRED", kind: "AUTHENTICATION" });
  }
}

async function saveGrant(actor: ServerUserContext, publicKey: string | null) {
  const uid = actor.decoded.uid;
  const ref = dbAdmin.collection("users").doc(uid);
  await dbAdmin.runTransaction(async (transaction) => {
    const user = await transaction.get(ref);
    if (!user.exists || user.get("isActive") === false || !sessionVersionsMatch(actor.decoded.sessionVersion, user.get("sessionVersion"))) {
      throw new AppError({ code: "CLI_READ_ACCOUNT_UNAVAILABLE", kind: "AUTHENTICATION" });
    }
    transaction.update(ref, {
      cliReadGrant: publicKey ? { publicKey, sessionVersion: user.get("sessionVersion") ?? 0, pairedAt: new Date().toISOString() } : FieldValue.delete(),
      cliReadLastChange: { action: publicKey ? "pair" : "revoke", at: new Date().toISOString() },
    });
  });
  return Response.json({ uid }, { headers: { "Cache-Control": "private, no-store" } });
}

const grantEnforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, z.infer<typeof inputSchema>, { uid: string }>(grantContract, {
  ...ownerSteps,
  authorize: ({ actor, resource }) => {
    ownerSteps.assertScope({ actor, resource });
    requireRecentLogin(actor);
    if (!actor.isDefaultAdmin) throw new AppError({ code: "CLI_READ_ADMIN_REQUIRED", kind: "AUTHORIZATION" });
  },
  async parseInput({ request }) {
    const parsed = inputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CLI_READ_KEY_INVALID", kind: "VALIDATION" });
    return parsed.data;
  },
});

const revokeEnforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, undefined, { uid: string }>(revokeContract, {
  ...ownerSteps,
  authorize: ({ actor, resource }) => {
    ownerSteps.assertScope({ actor, resource });
    requireRecentLogin(actor);
  },
});

export const POST = secureRoute({ contract: grantContract, enforcer: grantEnforcer }, ({ security }) => saveGrant(security.actor, security.input.publicKey));
export const DELETE = secureRoute({ contract: revokeContract, enforcer: revokeEnforcer }, ({ security }) => saveGrant(security.actor, null));

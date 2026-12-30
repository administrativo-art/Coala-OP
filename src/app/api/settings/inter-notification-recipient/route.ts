import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { eligibleInterNotificationRecipient } from "@/features/financial/inbox/pepper-notification.server";

const path = "/api/settings/inter-notification-recipient";
const body = z.object({
  uid: z.string().regex(/^[A-Za-z0-9_-]{1,170}$/).nullable(),
  expectedVersion: z.number().int().nonnegative(),
}).strict();
const common = { schemaVersion: 1, version: 1, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "inter-notification-recipient-admin" }, resourceScope: { kind: "workspace" },
  errorExposure: "sanitized" } as const;
const read = defineSecurityContract({ ...common, id: "settings.inter-notification-recipient.read",
  surface: { path, method: "GET" }, input: { kind: "none" }, effects: { mode: "read", audit: "none" } });
const write = defineSecurityContract({ ...common, id: "settings.inter-notification-recipient.update",
  surface: { path, method: "PUT" }, input: { kind: "schema", schema: "settings.inter-notification-recipient", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" } });
type Context = { params: Promise<Record<string, never>> };
const guarantees = ["authenticated-user", "active-user", "authorization:inter-notification-recipient-admin",
  "workspace-scoped", "fields-allowlisted"] as const;
const headers = { "Cache-Control": "private, no-store" };
const settings = (workspace: string) => financialDbAdmin.collection("financialInboxSettings").doc(workspace);

async function requireAdmin(request: NextRequest) {
  const actor = await requireUser(request).catch(() => {
    throw new AppError({ code: "INTER_NOTICE_NOT_AUTHENTICATED", kind: "AUTHENTICATION" });
  });
  if (!actor.isDefaultAdmin || actor.viewAs) throw new AppError({ code: "INTER_NOTICE_FORBIDDEN", kind: "AUTHORIZATION" });
  return actor;
}
const readEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, undefined, undefined>({
  id: "inter-notification-recipient-read-v1", guarantees,
  async enforce({ request }) { return { actor: await requireAdmin(request), input: undefined, resource: undefined }; },
});
const updateEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof body>, undefined>({
  id: "inter-notification-recipient-update-v1", guarantees: [...guarantees, "input-validated", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = await requireAdmin(request);
    const input = body.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new AppError({ code: "INTER_NOTICE_INPUT_INVALID", kind: "VALIDATION" });
    return { actor, input: input.data, resource: undefined };
  },
});
export const GET = secureRoute({ contract: read, enforcer: readEnforcer }, async ({ security }) => {
  const snapshot = await settings(security.actor.workspace_id).get();
  return NextResponse.json({ uid: snapshot.get("pepperInterRecipientUid") ?? null,
    version: snapshot.get("pepperInterRecipientVersion") ?? 0 }, { headers });
});
export const PUT = secureRoute({ contract: write, enforcer: updateEnforcer }, async ({ security }) => {
  const { uid, expectedVersion } = security.input;
  if (uid && !await eligibleInterNotificationRecipient(security.actor.workspace_id, uid)) {
    throw new AppError({ code: "INTER_NOTICE_RECIPIENT_INELIGIBLE", kind: "CONFLICT",
      safeMessage: "Escolha um usuário ativo com permissão para autorizar ou enviar pagamentos." });
  }
  const ref = settings(security.actor.workspace_id);
  const result = await financialDbAdmin.runTransaction(async transaction => {
    const current = await transaction.get(ref);
    const version = current.get("pepperInterRecipientVersion") ?? 0;
    if (version !== expectedVersion) throw new AppError({ code: "INTER_NOTICE_SETTING_CHANGED", kind: "CONFLICT",
      safeMessage: "O destinatário mudou. Recarregue antes de salvar." });
    if ((current.get("pepperInterRecipientUid") ?? null) === uid) return { uid, version };
    const next = version + 1;
    transaction.set(ref, { workspaceId: security.actor.workspace_id, pepperInterRecipientUid: uid, pepperInterRecipientVersion: next }, { merge: true });
    transaction.create(ref.collection("events").doc(), { type: "INTER_NOTICE_RECIPIENT_CHANGED",
      workspaceId: security.actor.workspace_id, actorId: security.actor.decoded.uid, at: new Date().toISOString(), uid, version: next });
    return { uid, version: next };
  });
  return NextResponse.json(result, { headers });
});

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { buildPermissionSet } from "@/lib/auth-server";
import { canAccessUnit } from "@/lib/unit-access";
import type { PermissionSet, User } from "@/types";
import { sendUserPush } from "@/features/mobile/push/send.server";
import { canRespondPepper } from "./pepper-review.server";

const profiles = dbAdmin.collection("profiles");
const users = dbAdmin.collection("users");

async function recordAndPush(input: {
  workspaceId: string; uid: string; source: string; webPath: string; pushPath: string; body: string;
}, isCurrent: () => Promise<boolean> = async () => true) {
  const id = createHash("sha256").update(JSON.stringify([input.workspaceId, input.uid, input.source])).digest("hex");
  const ref = dbAdmin.collection("userNotifications").doc(id);
  if (!await isCurrent()) return false;
  const eventId = await dbAdmin.runTransaction(async transaction => {
    const existing = await transaction.get(ref);
    if (existing.exists) return existing.get("pushResolvedAt") ? null : String(existing.get("eventId"));
    if (!await isCurrent()) return null;
    const created = randomUUID();
    transaction.create(ref, {
      ownerUid: input.uid, workspaceId: input.workspaceId, eventId: created, sourceEventId: input.source,
      title: "Coala", body: input.body, path: input.webPath, createdAt: new Date().toISOString(), readAt: null,
    });
    return created;
  });
  if (!await isCurrent()) return false;
  if (!eventId) return true;
  const delivery = await sendUserPush({
    workspaceId: input.workspaceId, recipientUid: input.uid, eventId, path: input.pushPath,
  });
  if (delivery.deferred || (delivery.attempted && !delivery.acceptedByProvider)) return false;
  await ref.update({ pushResolvedAt: new Date().toISOString() });
  return true;
}

function actorFor(user: FirebaseFirestore.DocumentSnapshot, profile: FirebaseFirestore.DocumentSnapshot, workspaceId: string) {
  const userData = user.data() ?? {};
  if (!user.exists || userData.isActive !== true || userData.profileId !== profile.id
    || (userData.workspaceId ?? userData.workspace_id ?? WORKSPACE_ID) !== workspaceId
    || !profile.exists || (profile.get("workspaceId") ?? WORKSPACE_ID) !== workspaceId) return null;
  const isDefaultAdmin = profile.get("isDefaultAdmin") === true;
  return { userDoc: { ...userData, id: user.id } as User, isDefaultAdmin,
    permissions: buildPermissionSet(profile.get("permissions") as Partial<PermissionSet> | undefined, isDefaultAdmin) };
}

export async function notifyPepperReview(workspaceId: string, review: { id: string; unitId: string; version: number }) {
  const profileRows = await profiles.where("permissions.notifications.pepperPending", "==", true).limit(10).get();
  if (profileRows.empty) return;
  const profilesById = new Map(profileRows.docs.map(profile => [profile.id, profile]));
  const members = await users.where("profileId", "in", [...profilesById.keys()]).where("isActive", "==", true).limit(25).get();
  for (const user of members.docs) {
    const profile = profilesById.get(String(user.get("profileId")));
    const actor = profile && actorFor(user, profile, workspaceId);
    if (!actor || !canRespondPepper(actor)
      || !canAccessUnit(actor.userDoc, review.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) continue;
    await recordAndPush({
      workspaceId, uid: user.id, source: `pepper-review:${review.id}:${review.version}`,
      webPath: "/dashboard/financial/inbox", pushPath: `/dashboard/financial/inbox/pepper/${review.id}`,
      body: "Uma cobrança precisa da sua resposta.",
    });
  }
}

export async function eligibleInterNotificationRecipient(workspaceId: string, recipientUid: string, unitId?: string) {
  if (!/^[A-Za-z0-9_-]{1,170}$/.test(recipientUid)) return false;
  const user = await users.doc(recipientUid).get();
  const profileId = user.get("profileId");
  if (typeof profileId !== "string" || !/^[A-Za-z0-9_-]{1,170}$/.test(profileId)) return false;
  const actor = actorFor(user, await profiles.doc(profileId).get(), workspaceId);
  if (!actor || unitId && !canAccessUnit(actor.userDoc, unitId, { isDefaultAdmin: actor.isDefaultAdmin })) return false;
  const permission = actor.permissions.financial;
  return actor.isDefaultAdmin || Boolean(permission?.view && permission.paymentRequests?.view
    && (permission.paymentRequests.authorize || permission.paymentRequests.submit));
}

export async function notifyPepperInterPayment(workspaceId: string, recipientUid: string, order: { id: string; unitId: string }, version: number) {
  if (!await eligibleInterNotificationRecipient(workspaceId, recipientUid, order.unitId)) return false;
  const isCurrent = async () => {
    const settings = await financialDbAdmin.collection("financialInboxSettings").doc(workspaceId).get();
    return settings.get("pepperInterRecipientUid") === recipientUid && (settings.get("pepperInterRecipientVersion") ?? 0) === version;
  };
  return recordAndPush({
    workspaceId, uid: recipientUid, source: `pepper-inter:${order.id}`,
    webPath: "/dashboard/financial/payment-requests", pushPath: "/dashboard/financial/payment-requests",
    body: "Há uma solicitação de pagamento para revisar.",
  }, isCurrent);
}

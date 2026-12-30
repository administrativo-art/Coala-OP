import assert from "node:assert/strict";
import test from "node:test";
import { serverModuleLoader } from "../helpers/load-server-module";

test("o aviso do Inter chega uma vez à conta selecionada com alçada financeira e acesso à unidade", async () => {
  const selected = { workspaceId: "w", isActive: true, profileId: "financeiro",
    unitAccessScope: "selected", unitAccessUnitIds: ["unit_a"] };
  const profiles = new Map([["financeiro", { workspaceId: "w",
    permissions: { financial: { view: true, paymentRequests: { view: true, authorize: true } } } }]]);
  const users = new Map([["conta_selecionada", selected], ["outra_conta", { ...selected }]]);
  const notices = new Map<string, Record<string, unknown>>();
  const setting = { pepperInterRecipientUid: "conta_selecionada", pepperInterRecipientVersion: 1 };
  const pushed: Record<string, unknown>[] = [];
  const collections = new Map<string, ReadonlyMap<string, Record<string, unknown>>>([
    ["profiles", profiles], ["users", users], ["userNotifications", notices],
  ]);
  const dbAdmin = {
    collection(name: string) {
      const collection = collections.get(name)!;
      return { doc: (id: string) => ({
        id,
        get: async () => ({ id, exists: collection.has(id), data: () => collection.get(id),
          get: (key: string) => collection.get(id)?.[key] }),
        update: async (updates: Record<string, unknown>) => notices.set(id, { ...notices.get(id), ...updates }),
      }) };
    },
    runTransaction: async (write: (tx: object) => unknown) => write({
      get: (ref: { get: () => unknown }) => ref.get(),
      create: (ref: { id: string }, value: Record<string, unknown>) => notices.set(ref.id, value),
    }),
  };
  const load = serverModuleLoader({
    "@/lib/firebase-admin": { dbAdmin },
    "@/lib/firebase-financial-admin": { financialDbAdmin: { collection: () => ({ doc: () => ({
      get: async () => ({ get: (key: keyof typeof setting) => setting[key] }),
    }) }) } },
    "@/lib/workspace": { WORKSPACE_ID: "w" },
    "@/lib/auth-server": { buildPermissionSet: (permission: unknown) => permission },
    "@/features/mobile/push/send.server": { sendUserPush: async (push: Record<string, unknown>) => {
      pushed.push(push);
      return { attempted: 1, acceptedByProvider: 1 };
    } },
    "./pepper-review.server": { canRespondPepper: () => false },
  });
  const notify = load("src/features/financial/inbox/pepper-notification.server.ts") as unknown as
    typeof import("../../src/features/financial/inbox/pepper-notification.server");
  const order = { id: "order_a", unitId: "unit_a" };
  assert.equal(await notify.eligibleInterNotificationRecipient("w", "conta_selecionada"), true);
  await notify.notifyPepperInterPayment("w", "conta_selecionada", { ...order, unitId: "unit_b" }, 1);
  await notify.notifyPepperInterPayment("other_workspace", "conta_selecionada", order, 1);
  await notify.notifyPepperInterPayment("w", "conta_selecionada", order, 0);
  assert.equal(pushed.length, 0);
  await notify.notifyPepperInterPayment("w", "conta_selecionada", order, 1);
  await notify.notifyPepperInterPayment("w", "conta_selecionada", order, 1);
  assert.deepEqual(pushed.map((push) => push.recipientUid), ["conta_selecionada"]);
  assert.deepEqual([...notices.values()].map((notice) => notice.ownerUid), ["conta_selecionada"]);
  setting.pepperInterRecipientUid = "outra_conta";
  setting.pepperInterRecipientVersion = 2;
  assert.equal(await notify.notifyPepperInterPayment("w", "conta_selecionada", order, 1), false);
  selected.isActive = false;
  assert.equal(await notify.eligibleInterNotificationRecipient("w", "conta_selecionada"), false);
});

import assert from "node:assert/strict";
import test from "node:test";
import * as view from "../../src/features/financial/payment-requests/mobile-view";
import { defaultGuestPermissions } from "../../src/types";
import { serverModuleLoader } from "../helpers/load-server-module";

test("lista e detalhe exigem permissão de despesa e acesso à unidade e ao workspace", async () => {
  const documents = new Map([
    ["matriz", { workspaceId: "w", unitId: "unit_a", accountPlanName: "Saúde ocupacional", totalValue: 65 }],
    ["outra_unidade", { workspaceId: "w", unitId: "unit_b", accountPlanName: "Outra conta", totalValue: 10 }],
    ["outro_workspace", { workspaceId: "other", unitId: "unit_a", accountPlanName: "Outra conta", totalValue: 25 }],
  ]);
  const getAll = async (...refsAndMask: unknown[]) => refsAndMask.slice(0, -1).map((id) => ({
    id, data: () => documents.get(String(id)),
  }));
  const load = serverModuleLoader({
    "@/lib/firebase-admin": { dbAdmin: { collection: () => ({ doc: () => ({
      get: async () => ({ get: (field: string) => field === "name" ? "Matriz" : "w" }),
    }) }) } },
    "@/lib/firebase-financial-admin": { financialDbAdmin: { collection: () => ({ doc: (id: string) => id }), getAll } },
    "@/lib/workspace": { WORKSPACE_ID: "w" },
    "@/lib/observability/app-error": { AppError: Error },
    "./mobile-view": view,
  });
  const service = load("src/features/financial/payment-requests/mobile-context.server.ts") as unknown as
    typeof import("../../src/features/financial/payment-requests/mobile-context.server");
  const actor = {
    workspace_id: "w", isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["unit_a"] },
    permissions: { financial: { view: true, expenses: { view: true } } },
  } as unknown as import("../../src/lib/auth-server").ServerUserContext;
  const ids = [...documents.keys(), "../invalid"];
  assert.deepEqual([...(await service.loadMobileExpenseContexts(ids, actor)).keys()], ["matriz"]);
  const order = {} as import("../../src/features/financial/payment-requests/types").BankPaymentRequest;
  for (const expenseId of ids.slice(1)) {
    assert.equal(await service.loadMobileLinkedExpense({ ...order, expenseId }, actor), null);
  }
  assert.equal((await service.loadMobileLinkedExpense({ ...order, expenseId: "matriz" }, actor))?.details.unitName, "Matriz");
  const withoutPermission = { ...actor, permissions: defaultGuestPermissions };
  assert.equal((await service.loadMobileExpenseContexts(ids, withoutPermission)).size, 0);
  assert.equal(await service.loadMobileLinkedExpense({ ...order, expenseId: "matriz" }, withoutPermission), null);
});

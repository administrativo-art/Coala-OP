import assert from "node:assert/strict";
import test from "node:test";
import * as zod from "zod";
import { serverModuleLoader } from "../helpers/load-server-module";

test("entity PATCH enforces current workspace in the real handler and never persists a submitted workspace", async () => {
  let entity: Record<string, unknown> = { workspaceId: "own", document: "11.222.333/0001-81", name: "Original" };
  let writes = 0;
  let failRead = false;
  const snapshot = () => ({ exists: true, id: "entity-1", data: () => entity,
    get: (key: string) => entity[key] });
  const ref = { id: "entity-1", get: async () => snapshot() };
  const db = { collection: (name: string) => {
    assert.equal(name, "entities");
    return { doc: () => ref, where: (key: string, op: string, value: string) => {
      assert.deepEqual([key, op, value], ["workspaceId", "==", "own"]);
      return { get: async () => { if (failRead) throw new Error("private-db-error"); return { docs: [] }; } };
    } };
  }, runTransaction: async (work: (transaction: any) => Promise<void>) => {
    let change: Record<string, unknown> | null = null;
    await work({ get: async () => snapshot(), update: (_ref: unknown, value: Record<string, unknown>) => { change = value; } });
    const applied = change as Record<string, unknown> | null;
    if (applied) { entity = { ...entity, ...applied }; writes++; }
  } };
  const actor = { workspace_id: "own", isDefaultAdmin: false, permissions: { registration: { entities: { edit: true } } },
    decoded: { uid: "editor" }, userDoc: { id: "editor" } };
  const stubs = {
    "@/lib/workspace": { WORKSPACE_ID: "own" },
    "../observability/api-error": { withApiErrorHandling: (_options: unknown, handler: unknown) => handler },
    "@/lib/security/route-access.server": { toRouteAccessError: (cause: unknown) => cause },
    "next/server": { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) } },
    "@/lib/firebase-admin": { dbAdmin: db }, "@/lib/auth-server": { requireUser: async () => actor },
    "@/lib/purchasing-permissions": { canViewPurchasing: () => false },
    "@/features/stock-count/lib/task-sync": { cancelStockCountTaskSafely: () => undefined, syncStockCountTaskSafely: () => undefined },
    "@/features/stock-count/lib/finalize": { completeStockCountSession: () => undefined, isStockCountOwner: () => false },
    "@/lib/conversion": { normalizeMeasurementUnit: (value: string) => value },
    "@/lib/unit-access": { canAccessUnit: () => false },
    "@/lib/base-product-stock-levels": { parseBaseProductStockLevels: () => ({}), BaseProductPolicyValidationError: Error,
      writableBaseProductPayload: (value: unknown) => value },
    zod, "@/lib/observability/api-error": { toErrorResponse: () => undefined },
    "@/lib/observability/ids": { resolveRequestId: () => "synthetic", resolveCorrelationId: () => "synthetic" },
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
    "@/lib/replenishment-feature": { replenishmentPolicyEnabled: () => false },
    "@/lib/replenishment-recalculate": { runMinimumStockRecalculation: () => undefined },
    "@/lib/company/company-process-contact": { companyEmailPurposeIndex: () => ({}) },
  };
  const { PATCH } = serverModuleLoader(stubs)("src/app/api/registry/[...path]/route.ts") as typeof import("../../src/app/api/registry/[...path]/route");
  const invoke = async (body: Record<string, unknown>) => PATCH({ method: "PATCH", nextUrl: { pathname: "/api/registry/entities/entity-1" }, json: async () => body } as Parameters<typeof PATCH>[0],
    { params: Promise.resolve({ path: ["entities", "entity-1"] }) });
  entity = { document: "11.222.333/0001-81", name: "Legado" };
  assert.equal((await invoke({ name: "Adotado", workspaceId: "own" })).status, 403);
  assert.equal(writes, 0);
  entity = { workspaceId: "foreign", document: "11.222.333/0001-81", name: "Outro" };
  assert.equal((await invoke({ name: "Adotado", workspaceId: "own" })).status, 403);
  assert.equal(writes, 0);
  entity = { workspaceId: "own", document: "11.222.333/0001-81", name: "Original" };
  assert.equal((await invoke({ name: "Alterado", workspaceId: "foreign" })).status, 400);
  assert.equal(writes, 0);
  assert.equal((await invoke({ name: "Alterado", supplierGroupId: "group-1" })).status, 400);
  assert.equal((await invoke({ name: "Alterado", workspaceId: "own" })).status, 200);
  assert.equal(entity.name, "Alterado");
  assert.equal(entity.workspaceId, "own");
  assert.equal(writes, 1);
  failRead = true;
  const failure = await invoke({ name: "Recusado" });
  assert.equal(failure.status, 500);
  assert.doesNotMatch(JSON.stringify(failure.body), /private-db-error/);
  assert.equal(writes, 1);
});

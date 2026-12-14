import assert from "node:assert/strict";
import test from "node:test";
import * as zod from "zod";
import { serverModuleLoader } from "../helpers/load-server-module";

test("directory pages only workspace groups, including orphan groups, and rejects foreign cursors", async () => {
  const groups = Array.from({ length: 33 }, (_, index) => ({ id: `g${String(index).padStart(2, "0")}`, workspaceId: "own", name: `Grupo ${index}`, status: "active" }));
  groups[3]!.status = "inactive"; // An orphan/inactive group remains selectable for inspection.
  groups.push({ id: "g99", workspaceId: "foreign", name: "Outro workspace", status: "active" });
  const docs = groups.map((data) => ({ id: data.id, exists: true, get: (key: keyof typeof data) => data[key] }));
  const reads: Array<[string, unknown]> = [];
  const collection = {
    doc(id: string) { return { get: async () => docs.find((doc) => doc.id === id) ?? { id, exists: false, get: () => undefined } }; },
    where(field: string, op: string, value: unknown) {
      reads.push([field, value]); assert.equal(op, "==");
      const query = {
        orderBy(name: string) { assert.equal(name, "__name__"); return this; },
        limit(count: number) { assert.equal(count, 31); return this; },
        startAfter(doc: { id: string }) { after = doc.id; return this; },
        async get() { const selected = docs.filter((doc) => doc.get("workspaceId") === value && (!after || doc.id > after)).slice(0, 31); after = undefined; return { docs: selected, size: selected.length }; },
      };
      return query;
    },
  };
  let after: string | undefined;
  const load = serverModuleLoader({ zod, "@/lib/firebase-admin": { dbAdmin: { collection: (name: string) => { assert.equal(name, "supplierGroups"); return collection; } } },
    "@/lib/observability/app-error": { AppError: class extends Error { code: string; constructor(input: { code: string }) { super(input.code); this.code = input.code; } } } });
  const { listSupplierGroups } = load("src/features/purchasing/supplier-groups.server.ts") as typeof import("../../src/features/purchasing/supplier-groups.server");
  const actor = { isDefaultAdmin: false, permissions: { registration: { view: true } }, workspace_id: "own" } as Parameters<typeof listSupplierGroups>[0];
  const first = await listSupplierGroups(actor);
  assert.equal(first.groups.length, 30);
  assert.equal(first.groups[3]?.status, "inactive");
  assert.equal(first.nextCursor, "g29");
  const second = await listSupplierGroups(actor, first.nextCursor!);
  assert.deepEqual(second.groups.map((group) => group.id), ["g30", "g31", "g32"]);
  assert.equal(second.nextCursor, null);
  assert.equal(first.groups.some((group) => group.id === "g99"), false);
  assert.deepEqual(reads, [["workspaceId", "own"], ["workspaceId", "own"]]);
  await assert.rejects(listSupplierGroups(actor, "g99"), (error: { code?: string }) => error.code === "SUPPLIER_GROUP_CURSOR_INVALID");
  await assert.rejects(listSupplierGroups(actor, "bad/id"), (error: { code?: string }) => error.code === "SUPPLIER_GROUP_CURSOR_INVALID");
  await assert.rejects(listSupplierGroups({ ...actor, permissions: { registration: { view: false } } } as never), (error: { code?: string }) => error.code === "SUPPLIER_GROUP_READ_FORBIDDEN");
});

test("exact CNPJ lookup never projects another workspace or treats its match as local ambiguity", async () => {
  const cnpj = "11222333000181";
  const docs = [
    { id: "own-branch", type: "pessoa_juridica", workspaceId: "own", documentNormalized: cnpj, document: "11.222.333/0001-81", name: "Local" },
    { id: "foreign-branch", type: "pessoa_juridica", workspaceId: "foreign", documentNormalized: cnpj, document: "11.222.333/0001-81", name: "Outros" },
  ];
  const filters: Array<[string, unknown]> = [];
  let includeOwn = true;
  const db = { collection: (name: string) => {
    assert.equal(name, "entities");
    const query = {
      where(field: string, operator: string, value: unknown) { assert.equal(operator, "=="); filters.push([field, value]); return this; },
      limit(size: number) { assert.equal(size, 3); return this; },
      async get() {
        const selected = docs.filter((doc) => doc.workspaceId === "own" && includeOwn);
        return { size: selected.length, docs: selected.map((data) => ({ id: data.id, get: (field: keyof typeof data) => data[field] })) };
      },
    };
    return query;
  } };
  const load = serverModuleLoader({ zod, "@/lib/firebase-admin": { dbAdmin: db },
    "@/lib/observability/app-error": { AppError: class extends Error { code: string; constructor(input: { code: string }) { super(input.code); this.code = input.code; } } } });
  const { findSupplierEntityByCnpj } = load("src/features/purchasing/supplier-groups.server.ts") as typeof import("../../src/features/purchasing/supplier-groups.server");
  const actor = { isDefaultAdmin: false, permissions: { registration: { view: true } }, workspace_id: "own" } as Parameters<typeof findSupplierEntityByCnpj>[0];
  const result = await findSupplierEntityByCnpj(actor, cnpj);
  assert.equal(result.status, "found");
  assert.deepEqual(result.entities.map((entity) => entity.id), ["own-branch"]);
  assert.equal(filters.filter(([field, value]) => field === "workspaceId" && value === "own").length, 2);
  includeOwn = false;
  const absentLocally = await findSupplierEntityByCnpj(actor, cnpj);
  assert.equal(absentLocally.status, "inconclusive");
  assert.deepEqual(absentLocally.entities, []);
  await assert.rejects(findSupplierEntityByCnpj({ ...actor, permissions: { registration: { view: false } } } as never, cnpj),
    (error: { code?: string }) => error.code === "SUPPLIER_GROUP_READ_FORBIDDEN");
});

import assert from "node:assert/strict";
import test from "node:test";
import { AuthenticatedApiError } from "../../src/lib/authenticated-api-client";
import type { AuthenticatedApiRequestInit } from "../../src/lib/authenticated-api-client";
import { linkExactSupplier, lookupSupplierCnpj, supplierGroupDirectory, supplierGroupPage, supplierHistoryPage, type SupplierApi } from "../../src/components/cadastros/supplier-group-client";

test("group directory, establishments and histories request bounded pages", async () => {
  const calls: string[] = [];
  const api: SupplierApi = async <T>(input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    if (url.includes("supplierEntityId")) return { purchases: [{ id: "unit-b" }], nextCursor: null } as T;
    if (url.includes("supplierGroupId")) return { purchases: [{ id: "unit-a" }], nextCursor: "p2" } as T;
    if (url.includes("groupId=")) return { group: { id: "g1", name: "Mateus" }, establishments: [{ id: "e1", name: "Filial", document: "11.222.333/0001-81" }], nextCursor: "e1" } as T;
    return { groups: [{ id: "g1", name: "Mateus", status: "active" }], nextCursor: "g1" } as T;
  };
  assert.equal((await supplierGroupDirectory(api)).groups[0].name, "Mateus");
  assert.equal((await supplierGroupDirectory(api, "g1")).nextCursor, "g1");
  assert.equal((await supplierGroupPage(api, "g1")).establishments[0].id, "e1");
  assert.equal((await supplierGroupPage(api, "g1", "e1")).nextCursor, "e1");
  assert.equal((await supplierHistoryPage(api, { groupId: "g1" })).purchases[0].id, "unit-a");
  assert.equal((await supplierHistoryPage(api, { groupId: "g1", entityId: "e1" }, "p2")).purchases[0].id, "unit-b");
  assert.deepEqual(calls, [
    "/api/registry/supplier-groups?cursor=", "/api/registry/supplier-groups?cursor=g1",
    "/api/registry/supplier-groups?groupId=g1", "/api/registry/supplier-groups?groupId=g1&cursor=e1",
    "/api/purchasing/local-purchases/list?supplierGroupId=g1", "/api/purchasing/local-purchases/list?supplierEntityId=e1&cursor=p2",
  ]);
});

test("lookup keeps access denied and uncertainty separate from an absent CNPJ; link requires the exact fiscal identity", async () => {
  const calls: Array<{ url: string; json?: unknown }> = [];
  const entity = { id: "e1", name: "Filial", document: "11.222.333/0001-81" };
  let status: "found" | "ambiguous" | "absent" = "found";
  let denied = false;
  const api: SupplierApi = async <T>(input: RequestInfo | URL, init?: AuthenticatedApiRequestInit) => {
    calls.push({ url: String(input), json: init?.json });
    if (denied) throw new AuthenticatedApiError("Acesso negado", 403, null);
    if (String(input).includes("cnpj=")) return { status, entities: status === "found" ? [entity] : [] } as T;
    return { id: "g1" } as T;
  };
  assert.equal((await lookupSupplierCnpj(api, "11.222.333/0001-81")).status, "found");
  status = "ambiguous";
  assert.equal((await lookupSupplierCnpj(api, "11222333000181")).status, "ambiguous");
  status = "absent";
  assert.equal((await lookupSupplierCnpj(api, "11222333000181")).status, "absent");
  denied = true;
  assert.equal((await lookupSupplierCnpj(api, "11222333000181")).status, "denied");
  denied = false;
  const before = calls.length;
  await assert.rejects(() => linkExactSupplier(api, "g1", "11222333000181", { ...entity, document: "11.222.333/0002-62" }, "Calhau"));
  assert.equal(calls.length, before);
  await linkExactSupplier(api, "g1", "11222333000181", entity, "Calhau");
  assert.deepEqual(calls.at(-1)?.json, { action: "link", groupId: "g1", entityId: "e1", establishmentLabel: "Calhau" });
});

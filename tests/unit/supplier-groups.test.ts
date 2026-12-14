import assert from "node:assert/strict";
import test from "node:test";

import { purchaseMatchesSupplierHistory, resolveExactSupplierCnpj, supplierGroupLinkDecision } from "../../src/features/purchasing/supplier-groups";

test("consulta de CNPJ completo distingue filial, ambiguidade e cobertura legada inconclusiva", () => {
  const calhau = "11222333000144";
  const anotherBranch = "11222333000225";
  const candidate = { id: "branch-1", type: "pessoa_juridica", documentNormalized: calhau };
  assert.deepEqual(resolveExactSupplierCnpj(calhau, [candidate, { id: "branch-2", type: "pessoa_juridica", documentNormalized: anotherBranch }], false), { status: "found", id: "branch-1" });
  assert.equal(resolveExactSupplierCnpj(calhau, [candidate, { id: "duplicate", type: "pessoa_juridica", document: "11.222.333/0001-44" }], false).status, "ambiguous");
  assert.equal(resolveExactSupplierCnpj(calhau, [], false).status, "inconclusive");
  assert.equal(resolveExactSupplierCnpj(calhau, [], true).status, "absent");
  assert.equal(resolveExactSupplierCnpj(calhau, [candidate], false, true).status, "ambiguous");
});

test("vínculo comercial explícito admite duas filiais e impede associação simultânea a grupos distintos", () => {
  assert.equal(supplierGroupLinkDecision(null, "grupo-a", "link"), "allowed");
  assert.equal(supplierGroupLinkDecision("grupo-a", "grupo-a", "link"), "allowed");
  assert.equal(supplierGroupLinkDecision("grupo-a", "grupo-b", "link"), "already_linked");
  assert.equal(supplierGroupLinkDecision("grupo-a", "grupo-b", "unlink"), "link_changed");
  assert.equal(supplierGroupLinkDecision("grupo-a", "grupo-a", "unlink"), "allowed");
});

test("histórico agregado conta cada compra uma vez pelo snapshot; filial e legado ficam separados", () => {
  const purchases = [
    { supplierGroupId: "grupo-a", supplierEntityId: "filial-1" },
    { supplierGroupId: "grupo-a", supplierEntityId: "filial-2" },
    { supplierGroupId: "grupo-b", supplierEntityId: "filial-3" },
    { supplierGroupId: null, supplierEntityId: null },
  ];
  assert.equal(purchases.filter((purchase) => purchaseMatchesSupplierHistory(purchase, { supplierGroupId: "grupo-a" })).length, 2);
  assert.equal(purchases.filter((purchase) => purchaseMatchesSupplierHistory(purchase, { supplierEntityId: "filial-1" })).length, 1);
  assert.equal(purchaseMatchesSupplierHistory({ supplierGroupId: null, supplierEntityId: null }, { supplierGroupId: "grupo-a" }), false);
});

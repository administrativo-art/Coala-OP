import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sourceById } from "../../src/features/privacy/person-inventory";

test("audit identities keep human config actor and PDV operator separate", () => {
  const actor = sourceById("cash-audit-config-actors")!;
  const operator = sourceById("cash-audit-decision-operators")!;
  assert.deepEqual([actor.collection, actor.field, actor.role, actor.namespace], ["cashAuditConfigs", "updatedBy", "actor", "main.users"]);
  assert.deepEqual([operator.parentCollection, operator.collection, operator.field, operator.role, operator.namespace],
    ["cashAuditWindows", "decisions", "operatorId", "subject", "pdvlegal.usuariopdv"]);
  assert.equal(actor.coverage, "live");
  assert.equal(operator.coverage, "live");
});

test("each new audit source is live without a legacy exception", () => {
  const { approvedLegacyGaps } = JSON.parse(readFileSync(new URL("../../config/person-source-classification.json", import.meta.url), "utf8"));
  for (const id of ["cash-audit-config-actors", "cash-audit-config-history-actors", "cash-audit-decision-operators"]) {
    assert.equal(sourceById(id)?.coverage, "live");
    assert.equal(approvedLegacyGaps.includes(id), false);
  }
});

test("PDV inventory sources have minimal indexes for exact requests and distinct filial keys", async () => {
  const { pdvOperatorScopeKey } = await import("../../src/features/privacy/pdv-operator-scope");
  const config = JSON.parse(readFileSync(new URL("../../firestore.financial.indexes.json", import.meta.url), "utf8"));
  for (const id of ["cash-electronic-closure-operators", "cash-sync-unit-open-operators",
    "cash-sync-attempt-open-operators", "cash-pdv-review-operators"]) {
    const source = sourceById(id)!;
    assert.equal(source.namespace, "pdvlegal.usuariopdv");
    assert.equal(source.role, "subject");
    assert.equal(source.coverage, "live");
    const fields = source.queryMode === "array-contains"
      ? [{ fieldPath: "workspaceId", order: "ASCENDING" }, { fieldPath: "kioskId", order: "ASCENDING" },
        { fieldPath: "pdvOperatorScopeKeys", arrayConfig: "CONTAINS" }]
      : ["workspaceId", "unitId", "operatorNamespace", "operatorId", "pdvFilialId"].map(fieldPath => ({ fieldPath, order: "ASCENDING" }));
    assert.ok(config.indexes.some((index: { collectionGroup: string; queryScope: string; fields: unknown }) =>
      index.collectionGroup === source.collection && index.queryScope === (source.parentCollection ? "COLLECTION_GROUP" : "COLLECTION")
      && JSON.stringify(index.fields) === JSON.stringify(fields)));
  }
  assert.notEqual(pdvOperatorScopeKey("101", "42"), pdvOperatorScopeKey("202", "42"));
  assert.notEqual(pdvOperatorScopeKey("101", "42"), pdvOperatorScopeKey("101", "43"));
});

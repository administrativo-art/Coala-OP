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

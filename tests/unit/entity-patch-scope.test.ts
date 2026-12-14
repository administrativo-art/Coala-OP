import assert from "node:assert/strict";
import test from "node:test";
import { entityPatchScopeAllowed } from "../../src/lib/registry/entity-patch-scope";

test("entity PATCH cannot adopt legacy or foreign workspace and accepts only an unchanged owner workspace", () => {
  assert.equal(entityPatchScopeAllowed("own", "own", undefined), true);
  assert.equal(entityPatchScopeAllowed("own", "own", "own"), true);
  assert.equal(entityPatchScopeAllowed("own", "own", "foreign"), false);
  assert.equal(entityPatchScopeAllowed("foreign", "own", undefined), false);
  assert.equal(entityPatchScopeAllowed("foreign", "own", "own"), false);
  assert.equal(entityPatchScopeAllowed(undefined, "own", "own"), false);
  assert.equal(entityPatchScopeAllowed(null, "own", "own"), false);
});

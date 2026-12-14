import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const index = readFileSync("functions/src/index.ts", "utf8");
const sync = readFileSync("functions/src/rh/sync.ts", "utf8");

test("scheduled Bizneo import exports are absent while manual and consistency paths remain", () => {
  assert.doesNotMatch(index, /export\s+(?:const|\{[^}]*\})\s*syncBizneoUsersMonthly\b/);
  assert.doesNotMatch(index, /export\s*\{[^}]*\bsyncFromBizneo\b/);
  assert.doesNotMatch(sync, /export\s+const\s+syncFromBizneo\b/);
  assert.match(index, /export\s*\{[^}]*\bmanualSyncFromBizneo\b/);
  assert.match(index, /export\s*\{\s*checkFieldMapConsistency\s*\}/);
  assert.match(sync, /const BIZNEO_COLLABORATOR_IMPORT_ENABLED = false/);
  assert.doesNotMatch(index, /syncBizneoUsersIntoCoala|fetchBizneoUsersForSync|uploadBizneoAvatar/);
});

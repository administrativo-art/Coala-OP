import assert from "node:assert/strict";
import { test } from "node:test";
import { createReturnRequestAttemptTracker } from "../../src/features/return-requests/lib/create-attempts";

test("different concurrent payloads retain independent retry keys", () => {
  let next = 0;
  const attempts = createReturnRequestAttemptTracker(() => `key-${++next}`);
  const a = attempts.start("user", "A");
  const b = attempts.start("user", "B");
  assert.notEqual(a, b);
  attempts.finish("user", "A", a, true);
  attempts.finish("user", "B", b, false);
  assert.equal(attempts.start("user", "B"), b);
  attempts.finish("user", "B", b, true);
  assert.notEqual(attempts.start("user", "B"), b);
});

test("overlapping duplicate payloads share key through mixed success and failure", () => {
  let next = 0;
  const attempts = createReturnRequestAttemptTracker(() => `key-${++next}`);
  const a = attempts.start("user", "same");
  assert.equal(attempts.start("user", "same"), a);
  attempts.finish("user", "same", a, true);
  attempts.finish("user", "same", a, false);
  assert.equal(attempts.start("user", "same"), a);
  attempts.finish("user", "same", a, true);
  assert.notEqual(attempts.start("user", "same"), a);
  assert.notEqual(attempts.start("other", "same"), a);
});

import assert from "node:assert/strict";
import test from "node:test";
import { createCompleteDataResource, IncompleteDirectoryError } from "../../src/lib/complete-data-resource";

function pending(read: () => unknown) {
  try { read(); } catch (value) { assert.ok(value instanceof Promise); return value as Promise<void>; }
  throw new Error("Expected the consumer to suspend");
}

test("directory consumers wait for all pages and share one request, including a legitimate empty result", async () => {
  const resource = createCompleteDataResource<string[]>();
  let complete!: (rows: string[]) => void; let calls = 0;
  const load = () => { calls++; return new Promise<string[]>((resolve) => { complete = resolve; }); };
  const first = pending(() => resource.read("actor/scope1", load));
  assert.equal(pending(() => resource.read("actor/scope1", load)), first);
  await Promise.resolve(); assert.equal(calls, 1);
  complete([]); await first;
  assert.deepEqual(resource.read("actor/scope1", load), []);
  assert.equal(calls, 1);
});

test("a page failure blocks the population until retry and never substitutes the current user", async () => {
  const resource = createCompleteDataResource<string[]>();
  const wait = pending(() => resource.read("actor", async () => { throw new Error("page two failed"); }));
  await assert.rejects(wait, IncompleteDirectoryError);
  assert.throws(() => resource.read("actor", async () => ["partial"]), IncompleteDirectoryError);
  resource.invalidate();
  await pending(() => resource.read("actor", async () => ["all", "people"]));
  assert.deepEqual(resource.read("actor", async () => []), ["all", "people"]);
});

test("scope/identity changes and local invalidation cannot reuse a previous population", async () => {
  const resource = createCompleteDataResource<string[]>();
  await pending(() => resource.read("actor/A", async () => ["A"]));
  await pending(() => resource.read("view-as/B", async () => ["B"]));
  assert.deepEqual(resource.read("view-as/B", async () => ["A"]), ["B"]);
  resource.invalidate();
  await pending(() => resource.read("view-as/B", async () => ["B2"]));
  assert.deepEqual(resource.read("view-as/B", async () => []), ["B2"]);
});

test("expired complete caches refresh on demand, without any periodic timer", async () => {
  let now = 0; const resource = createCompleteDataResource<number>(() => now);
  await pending(() => resource.read("actor", async () => 1));
  now = 299_999; assert.equal(resource.read("actor", async () => 2), 1);
  now = 300_000; assert.equal(resource.isStale(), true);
  await pending(() => resource.read("actor", async () => 2));
  assert.equal(resource.read("actor", async () => 3), 2);
});

import assert from "node:assert/strict";
import test from "node:test";
import { hasNewPlayerPublication, shouldRecoverPlayer, startPlayerHeartbeat } from "../../src/lib/signage-player-runtime";

test("slide changes keep a single heartbeat each minute and send the latest state", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let slide = "a"; const sent: string[] = [];
  const stop = startPlayerHeartbeat(() => slide, async (value) => { sent.push(value); }, 60_000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  for (const next of ["b", "c", "d", "e", "f"]) { slide = next; t.mock.timers.tick(10_000); }
  assert.deepEqual(sent, ["a"]);
  t.mock.timers.tick(10_000); await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ["a", "f"]);
  stop(); t.mock.timers.tick(120_000); assert.equal(sent.length, 2);
});

test("slow requests do not overlap or cause retry bursts", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let finish!: () => void; let calls = 0;
  const stop = startPlayerHeartbeat(() => null, () => { calls++; return new Promise<void>((resolve) => { finish = resolve; }); }, 60_000);
  await Promise.resolve(); t.mock.timers.tick(180_000); assert.equal(calls, 1);
  finish(); await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(60_000); await Promise.resolve(); assert.equal(calls, 2);
  stop(); finish();
});

test("a healthy unchanged playlist is not a connection failure", () => {
  assert.equal(shouldRecoverPlayer(true, 0, 1_000_000, 90_000), false);
  assert.equal(shouldRecoverPlayer(false, 0, 1_000_000, 90_000), true);
  assert.equal(shouldRecoverPlayer(false, 999_000, 1_000_000, 90_000), false);
  assert.equal(hasNewPlayerPublication("v1", "v1"), false);
  assert.equal(hasNewPlayerPublication("v1", "v2"), true);
  assert.equal(hasNewPlayerPublication("v1", null), false);
});

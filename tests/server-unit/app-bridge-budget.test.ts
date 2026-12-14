import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";
import { AppBridgeBudget, AppBridgeDeferred, APP_BRIDGE_LIMITS } from "../../src/features/financial/cash-closures/app-bridge-budget.server";
function fakeDatabase(attempts = 2) {
  let writes = 0;
  const db = { async runTransaction(call: (tx: unknown) => Promise<unknown>, options: { maxAttempts: number }) {
    assert.equal(options.maxAttempts, 2); let result;
    for (let attempt = 0; attempt < attempts; attempt++) result = await call({ get: async (value: unknown) => value,
      set() { writes++; }, update() { writes++; }, create() { writes++; }, delete() { writes++; } });
    return result;
  } } as unknown as Firestore;
  return { db, writes: () => writes };
}
test("bridge meters retries and empty queries and counts only confirmed writes", async () => {
  const { db } = fakeDatabase(), budget = new AppBridgeBudget(Date.now() + 30_000);
  await budget.transaction(db, async tx => { await tx.get({ size: 0 } as never); await tx.get({ exists: false } as never); tx.set({} as never, {}); });
  assert.equal(budget.reads, 4); assert.equal(budget.attempts, 2); assert.equal(budget.confirmedWrites, 1);
});
test("global envelope is reserved before SDK reads and no more than3 links start", async () => {
  const { db } = fakeDatabase(), budget = new AppBridgeBudget(Date.now() + 30_000);
  for (let unit = 0; unit < 3; unit++) await budget.readUnit(read => read(async () => ({ size: 553 })));
  for (let link = 0; link < 3; link++) await budget.transaction(db, async tx => {
    await tx.get({ size: 620 } as never); for (let write = 0; write < 8; write++) tx.set({} as never, {});
  });
  assert.equal(budget.reads, APP_BRIDGE_LIMITS.reads); assert.equal(budget.attempts, 6); assert.equal(budget.confirmedWrites, 24);
  await assert.rejects(budget.transaction(db, async () => undefined), AppBridgeDeferred);
  await assert.rejects(budget.readUnit(read => read(async () => ({ size: 1 }))), AppBridgeDeferred);
});
test("shared deadline is checked again before writes, without pretending to cancel Firestore", async () => {
  let now = 0; const { db, writes } = fakeDatabase(1), budget = new AppBridgeBudget(3000, () => now);
  await assert.rejects(budget.transaction(db, async tx => { await tx.get({ exists: true } as never); now = 1001; tx.set({} as never, {}); }), error => error instanceof AppBridgeDeferred && error.reason === "deadline");
  assert.equal(writes(), 0); assert.equal(budget.confirmedWrites, 0); assert.equal(budget.reads, 1);
});

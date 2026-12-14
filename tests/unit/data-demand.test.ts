import assert from "node:assert/strict";
import test from "node:test";
import { createDataDemand } from "../../src/lib/data-demand";
import { createConfirmedPageReceiver, subscribePagedData } from "../../src/lib/paged-subscription";

test("a partial cached first page cannot announce completion before the server confirms the page", () => {
  const pages: string[][] = [];
  const receive = createConfirmedPageReceiver<string>((rows) => pages.push(rows));
  receive(["cached-only"], true);
  assert.deepEqual(pages, []);
  receive(["a", "b"], false);
  assert.deepEqual(pages, [["a", "b"]]);
  receive(["a", "b", "c"], true);
  assert.deepEqual(pages.at(-1), ["a", "b", "c"]);
});

test("demand remains active until the final consumer leaves, with idempotent cleanup", () => {
  const demand = createDataDemand();
  const transitions: boolean[] = [];
  const unsubscribe = demand.subscribe(() => transitions.push(demand.getSnapshot()));
  assert.equal(demand.getSnapshot(), false);
  const releaseA = demand.acquire();
  const releaseB = demand.acquire();
  releaseA(); releaseA();
  assert.equal(demand.getSnapshot(), true);
  releaseB();
  assert.deepEqual(transitions, [true, false]);
  unsubscribe();
});

function fixture(autoLoad: boolean) {
  type Row = { id: string; value?: number };
  let rows: Row[] = ["a", "c", "e", "g", "i"].map((id) => ({ id }));
  const listeners = new Set<{ after?: Row; until?: Row; size: number; next: (rows: Row[]) => void }>();
  const results: { ids: string[]; hasMore: boolean }[] = [];
  const controller = subscribePagedData<Row>({
    pageSize: 2, autoLoad,
    subscribePage(after, size, next, _error, until) {
      const listener = { after, until, size, next }; listeners.add(listener);
      queueMicrotask(() => { if (listeners.has(listener)) next(rows.filter((r) => (!after || r.id > after.id) && (!until || r.id <= until.id)).slice(0, size)); });
      return () => { listeners.delete(listener); };
    },
    next(data, hasMore) { results.push({ ids: data.map((row) => row.id), hasMore }); },
    error(error) { throw error; },
  });
  return { controller, results, listeners, async flush() { await new Promise<void>((r) => setImmediate(r)); },
    change(next: Row[]) { rows = next; [...listeners].forEach((l) => { if (listeners.has(l)) l.next(rows.filter((r) => (!l.after || r.id > l.after.id) && (!l.until || r.id <= l.until.id)).slice(0, l.size)); }); },
  };
}

test("bounded pages load the full catalogue and reconcile moved boundaries without duplicates", async () => {
  const f = fixture(true); await f.flush();
  assert.deepEqual(f.results.at(-1), { ids: ["a", "c", "e", "g", "i"], hasMore: false });
  f.change(["a", "b", "c", "e", "g", "i"].map((id) => ({ id }))); await f.flush();
  assert.deepEqual(f.results.at(-1), { ids: ["a", "b", "c", "e", "g", "i"], hasMore: false });
  f.change(["b", "e", "g"].map((id) => ({ id }))); await f.flush();
  assert.deepEqual(f.results.at(-1), { ids: ["b", "e", "g"], hasMore: false });
  f.controller.stop(); assert.equal(f.listeners.size, 0);
});

test("manual pagination exposes more data and leaves later pages unsubscribed until requested", async () => {
  const f = fixture(false); await f.flush();
  assert.deepEqual(f.results.at(-1), { ids: ["a", "c"], hasMore: true });
  assert.equal(f.listeners.size, 1);
  f.controller.loadMore(); await f.flush();
  assert.deepEqual(f.results.at(-1), { ids: ["a", "c", "e", "g"], hasMore: true });
  f.controller.loadMore(); await f.flush();
  assert.deepEqual(f.results.at(-1), { ids: ["a", "c", "e", "g", "i"], hasMore: false });
  f.controller.stop();
});

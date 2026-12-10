import assert from 'node:assert/strict';
import test from 'node:test';
import { createConfirmedPageReceiver, subscribePagedData } from '../../src/lib/paged-subscription';

type Row = { id: string; rank: number; value?: string };
type Watch = {
  id: number; after?: Row; until?: Row; size: number;
  next: (rows: Row[]) => void; error: (error: Error) => void;
  stopCount: number; fingerprint?: string; delivered: boolean; throwOnStop: boolean;
};

// Deliberately non-lexical IDs: query ordering/cursors belong to the adapter.
const row = (rank: number, id = `reverse-${10_000 - rank}`): Row => ({ id, rank });
const sequence = (count: number): Row[] => Array.from({ length: count }, (_, i) => row(i + 1));

function fixture(initial: Row[], settings: {
  autoLoad?: boolean; pageSize?: number; synchronous?: boolean; initialError?: Error;
} = {}) {
  let data = initial.map(item => Object.freeze({ ...item })).sort((a, b) => a.rank - b.rank);
  let holdNew = false;
  let initialDocuments = 0;
  const active = new Set<Watch>();
  const history: Watch[] = [];
  const held = new Set<Watch>();
  const results: Array<{ rows: Row[]; hasMore: boolean }> = [];
  const errors: Error[] = [];
  const select = (watch: Watch) => data.filter(item =>
    (!watch.after || item.rank > watch.after.rank)
      && (!watch.until || item.rank <= watch.until.rank),
  ).slice(0, watch.size);

  function deliver(watch: Watch, rows = select(watch)) {
    if (!active.has(watch)) return;
    if (!watch.delivered) {
      watch.delivered = true;
      initialDocuments += rows.length;
    }
    watch.fingerprint = JSON.stringify(rows);
    watch.next(rows);
  }

  const controller = subscribePagedData<Row>({
    pageSize: settings.pageSize ?? 2,
    autoLoad: settings.autoLoad ?? true,
    subscribePage(after, size, next, error, until) {
      const watch: Watch = {
        id: history.length + 1, after, until, size, next, error,
        stopCount: 0, delivered: false, throwOnStop: false,
      };
      history.push(watch);
      active.add(watch);
      const first = () => {
        if (!active.has(watch)) return;
        if (holdNew) { held.add(watch); return; }
        if (settings.initialError) error(settings.initialError);
        else deliver(watch);
      };
      if (settings.synchronous) first(); else queueMicrotask(first);
      return () => {
        watch.stopCount++;
        active.delete(watch);
        held.delete(watch);
        if (watch.throwOnStop) throw new Error('adapter cleanup failed');
      };
    },
    next(rows, hasMore) {
      assert.equal(new Set(rows.map(item => item.id)).size, rows.length, 'never emit duplicate IDs');
      results.push({ rows, hasMore });
    },
    error(error) { errors.push(error); },
  });

  return {
    controller, active, history, results, errors,
    get rows() { return data; },
    get initialDocuments() { return initialDocuments; },
    last() { return results.at(-1); },
    async flush() { await new Promise<void>(resolve => setImmediate(resolve)); },
    change(next: Row[]) {
      data = next.map(item => Object.freeze({ ...item })).sort((a, b) => a.rank - b.rank);
      for (const watch of [...active]) {
        const selected = select(watch);
        if (JSON.stringify(selected) === watch.fingerprint) continue;
        queueMicrotask(() => deliver(watch, selected));
      }
    },
    pauseNew() { holdNew = true; },
    resumeNew() {
      holdNew = false;
      for (const watch of [...held]) queueMicrotask(() => deliver(watch));
      held.clear();
    },
  };
}

function assertComplete(f: ReturnType<typeof fixture>) {
  assert.deepEqual(f.last(), { rows: f.rows, hasMore: false });
  assert.equal(f.errors.length, 0);
}

function assertClosed(f: ReturnType<typeof fixture>) {
  assert.equal(f.active.size, 0);
  for (const watch of f.history) assert.equal(watch.stopCount, 1, `watch ${watch.id} closes exactly once`);
}

test('cache confirmation keeps the existing API and ignores partial cache before server confirmation', () => {
  const values: string[][] = [];
  const receive = createConfirmedPageReceiver<string>(rows => values.push(rows));
  receive(['cached-only'], true);
  assert.deepEqual(values, []);
  receive(['a', 'b'], false);
  receive(['a', 'b', 'c'], true);
  assert.deepEqual(values, [['a', 'b'], ['a', 'b', 'c']]);
});

test('automatic loading confirms the full catalogue in SDK order with bounded sentinel queries', async () => {
  const f = fixture(sequence(80), { pageSize: 4 });
  await f.flush();
  assertComplete(f);
  assert.ok(f.history.every(watch => watch.size === 5));
  assert.ok([...f.active].some(watch => watch.until !== undefined));
  assert.ok(f.initialDocuments <= 2 * 80 + Math.ceil(80 / 4), 'initial reconfirmation is roughly 2N plus sentinels');
  assert.deepEqual(f.last()?.rows.map(item => item.rank), sequence(80).map(item => item.rank));
  f.controller.stop();
  assertClosed(f);
});

test('an insertion in the first finite range never recreates distant subscriptions', async () => {
  const f = fixture(sequence(80), { pageSize: 4 });
  await f.flush();
  const distant = [...f.active].filter(watch => (watch.after?.rank ?? -Infinity) >= 40);
  assert.ok(distant.length > 0);
  const count = f.history.length;
  const reads = f.initialDocuments;
  f.change([row(0, 'z-first-insert'), ...f.rows]);
  await f.flush();
  assertComplete(f);
  assert.equal(f.history.length - count, 2, 'only the overflowing range becomes two children');
  assert.ok(f.initialDocuments - reads <= 5, 'replacement reads depend on the local page, not N');
  for (const watch of distant) {
    assert.equal(f.active.has(watch), true);
    assert.equal(watch.stopCount, 0);
  }
  assert.ok(f.history.slice(count).every(watch => (watch.until?.rank ?? Infinity) <= 4));
  f.controller.stop();
  assertClosed(f);
});

test('batch insertions split locally; deleted pivot documents do not create gaps or suffix rebuilds', async () => {
  const f = fixture(sequence(40), { pageSize: 4 });
  await f.flush();
  const distant = [...f.active].filter(watch => (watch.after?.rank ?? -Infinity) >= 20);
  const additions = Array.from({ length: 37 }, (_, i) => row(1 + (i + 1) / 100, `batch-${37 - i}`));
  const count = f.history.length;
  f.change([...f.rows, ...additions]);
  await f.flush();
  assertComplete(f);
  assert.ok(f.history.slice(count).every(watch => (watch.until?.rank ?? Infinity) <= 4));
  for (const watch of distant) assert.equal(f.active.has(watch), true);

  f.change(f.rows.filter(item => item.rank > 4));
  await f.flush();
  assertComplete(f);
  for (const watch of distant) assert.equal(f.active.has(watch), true);
  const beforeReinsert = f.history.length;
  f.change([...f.rows, row(2, 'new-document-at-deleted-cursor'), row(4, 'new-document-at-upper-bound')]);
  await f.flush();
  assertComplete(f);
  assert.equal(f.history.length, beforeReinsert, 'empty stable ranges are reused');
  f.controller.stop();
  assertClosed(f);
});

test('automatic subscriptions reconcile deletions, empty catalogues and subsequent batches', async () => {
  const f = fixture(sequence(17), { pageSize: 3 });
  await f.flush();
  assertComplete(f);
  for (const next of [
    f.rows.filter(item => item.rank % 2 === 0),
    [row(-10, 'last-by-id'), row(4, 'middle'), row(20, 'first-by-id')],
    [],
    [row(-5, 'reopened-low'), row(50, 'reopened-high')],
  ]) {
    f.change(next);
    await f.flush();
    assertComplete(f);
  }
  f.controller.stop();
  assertClosed(f);
});

test('manual first page uses one sentinel query even when insertions displace previous visible rows', async () => {
  const f = fixture([10, 20, 30, 40, 50].map(rank => row(rank)), { autoLoad: false, pageSize: 2 });
  await f.flush();
  assert.deepEqual(f.last(), { rows: f.rows.slice(0, 2), hasMore: true });
  assert.equal(f.active.size, 1);
  assert.equal(f.history.length, 1);
  assert.equal(f.initialDocuments, 3, 'only first page plus one sentinel is read before demand');
  f.change([row(5, 'new-low'), row(15, 'new-middle'), ...f.rows]);
  await f.flush();
  assert.deepEqual(f.last(), { rows: f.rows.slice(0, 2), hasMore: true });
  assert.equal(f.active.size, 1);
  assert.equal(f.history.length, 1);

  for (const visibleCount of [4, 6, 7]) {
    f.controller.loadMore();
    await f.flush();
    assert.deepEqual(f.last(), { rows: f.rows.slice(0, visibleCount), hasMore: visibleCount < f.rows.length });
  }
  assertComplete(f);
  f.controller.stop();
  assertClosed(f);
});

test('manual hasMore requires a real sentinel and does not subscribe the next page without demand', async () => {
  const f = fixture(sequence(2), { autoLoad: false, pageSize: 2 });
  await f.flush();
  assertComplete(f);
  f.controller.loadMore();
  await f.flush();
  assert.equal(f.history.length, 1);
  f.change([...f.rows, row(3)]);
  await f.flush();
  assert.deepEqual(f.last(), { rows: f.rows.slice(0, 2), hasMore: true });
  assert.equal(f.history.length, 1);
  f.controller.loadMore();
  f.controller.loadMore(); // Pending children make this second request a no-op.
  await f.flush();
  assertComplete(f);
  f.controller.stop();
  assertClosed(f);
});

test('insertion in a finite loaded manual range preserves its cohort and leaves the distant tail intact', async () => {
  const f = fixture(sequence(8), { autoLoad: false, pageSize: 2 });
  await f.flush();
  f.controller.loadMore(); await f.flush();
  f.controller.loadMore(); await f.flush();
  const cohort = f.last()!.rows;
  const distant = [...f.active].filter(watch => (watch.after?.rank ?? -Infinity) >= 2);
  const count = f.history.length;
  f.change([row(0, 'prefix-insert'), ...f.rows]);
  await f.flush();
  assert.deepEqual(f.last(), { rows: f.rows.slice(0, 7), hasMore: true });
  assert.ok(cohort.every(item => f.last()!.rows.some(current => current.id === item.id)));
  assert.equal(f.history.length - count, 2);
  for (const watch of distant) assert.equal(f.active.has(watch), true);
  f.controller.loadMore(); await f.flush();
  assertComplete(f);
  f.controller.stop();
  assertClosed(f);
});

test('a pending replacement never publishes a partial prefix, and obsolete callbacks cannot replace it', async () => {
  const f = fixture(sequence(20), { pageSize: 4 });
  await f.flush();
  const previous = f.last();
  const publications = f.results.length;
  const firstRange = [...f.active].find(watch => watch.after === undefined)!;
  f.pauseNew();
  f.change([row(0, 'pending-new'), ...f.rows]);
  await f.flush();
  assert.equal(f.active.has(firstRange), false);
  assert.equal(f.results.length, publications);
  assert.equal(f.last(), previous);
  firstRange.next([row(-999, 'obsolete')]);
  firstRange.error(new Error('obsolete error'));
  await f.flush();
  assert.equal(f.results.length, publications);
  assert.equal(f.errors.length, 0);
  f.resumeNew(); await f.flush();
  assertComplete(f);
  f.controller.stop();
  assertClosed(f);
});

test('stop closes all ranges once and prevents pending splits from opening more subscriptions', async () => {
  const f = fixture(sequence(12), { pageSize: 2 });
  await f.flush();
  const old = [...f.active];
  f.change([row(0), ...f.rows]);
  f.controller.stop();
  f.controller.stop();
  f.controller.loadMore();
  const count = f.history.length;
  const publications = f.results.length;
  for (const watch of old) { watch.next([row(100, 'late')]); watch.error(new Error('late')); }
  await f.flush();
  assert.equal(f.history.length, count);
  assert.equal(f.results.length, publications);
  assert.equal(f.errors.length, 0);
  assertClosed(f);
});

test('an active error closes every range even if one adapter cleanup throws, with one error callback', async () => {
  const f = fixture(sequence(12), { pageSize: 3 });
  await f.flush();
  const watches = [...f.active];
  watches[0].throwOnStop = true;
  const error = new Error('active query failed');
  watches.at(-1)!.error(error);
  for (const watch of watches) watch.error(new Error('obsolete failure'));
  f.controller.stop();
  await f.flush();
  assert.deepEqual(f.errors, [error]);
  assertClosed(f);
});

test('synchronous callbacks and a synchronous first error still clean up the returned subscriptions', async () => {
  const f = fixture(sequence(100), { pageSize: 1, synchronous: true });
  await f.flush();
  assertComplete(f);
  f.controller.stop();
  assertClosed(f);
  const error = new Error('synchronous initial failure');
  const failed = fixture(sequence(3), { synchronous: true, initialError: error });
  await failed.flush();
  assert.deepEqual(failed.errors, [error]);
  assert.equal(failed.results.length, 0);
  failed.controller.stop();
  assertClosed(failed);
});

test('invalid page sizes fail before opening a subscription', () => {
  for (const pageSize of [0, -1, 1.5, Number.NaN, Infinity]) {
    let opened = 0;
    assert.throws(() => subscribePagedData<Row>({
      pageSize, autoLoad: true,
      subscribePage() { opened++; return () => undefined; },
      next() {}, error() {},
    }), /positive integer/);
    assert.equal(opened, 0);
  }
});

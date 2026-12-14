import assert from 'node:assert/strict';
import test from 'node:test';
import { observeDemandedData, reportReadDenied, type DemandedDataState } from '../../src/lib/demanded-data-load';

  test('no subscription without demand or native read permission', () => {
    for (const [enabled, canRead, status] of [[false, true, 'idle'], [true, false, 'denied']] as const) {
      const states: DemandedDataState<string[]>[] = [];
      const stop = observeDemandedData<string[]>({ enabled, canRead, empty: [], change: state => states.push(state),
        subscribe() { assert.fail('forbidden read'); } });
      assert.equal(states.at(-1)?.status, status);
      assert.equal(states.at(-1)?.error, status === 'denied' ? reportReadDenied : null);
      stop();
    }
  });

  test('permission-denied ends loading and drops previous results', () => {
    const states: DemandedDataState<string[]>[] = [];
    let next!: (rows: string[]) => void;
    let fail!: (error: { code?: string }) => void;
    let closed = 0;
    const stop = observeDemandedData<string[]>({ enabled: true, canRead: true, empty: [], change: state => states.push(state),
      subscribe(onNext, onError) { next = onNext; fail = onError; return () => { closed++; }; } });
    assert.equal(states.at(-1)?.status, 'loading');
    next(['complete page set']);
    assert.equal(states.at(-1)?.status, 'ready');
    fail({ code: 'permission-denied' });
    assert.deepEqual(states.at(-1), { status: 'error', data: [], error: reportReadDenied });
    const count = states.length;
    next(['stale callback']); stop(); stop();
    assert.equal(states.length, count);
    assert.equal(closed, 1);
  });

test('synchronous failure releases its subscription and exposes a safe terminal error', () => {
  const states: DemandedDataState<string[]>[] = [];
  let closed = 0;
  const stop = observeDemandedData<string[]>({ enabled: true, canRead: true, empty: [], change: state => states.push(state),
    subscribe(_next, fail) { fail({ code: 'unavailable' }); return () => { closed++; }; } });
  assert.equal(states.at(-1)?.status, 'error');
  assert.match(states.at(-1)?.error ?? '', /Não foi possível carregar/);
  stop(); assert.equal(closed, 1);
});

test('unmount ignores late success and failure without publishing data', () => {
  const states: DemandedDataState<string[]>[] = [];
  let next!: (rows: string[]) => void;
  let fail!: (error: { code?: string }) => void;
  const stop = observeDemandedData<string[]>({ enabled: true, canRead: true, empty: [], change: state => states.push(state),
    subscribe(onNext, onError) { next = onNext; fail = onError; return () => undefined; } });
  stop(); next(['late']); fail({});
  assert.equal(states.length, 1);
});

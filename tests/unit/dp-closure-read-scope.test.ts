import assert from 'node:assert/strict';
import { test } from 'node:test';

import { closureReadScopeKey, currentClosureRead, type ScopedClosureRead } from '../../src/features/dp/time-adjustments/closure-read-scope';

test('apuração e resumo só aparecem no escopo da competência, regional e versão atuais', async () => {
  const competence = '2026-11';
  const a = closureReadScopeKey(competence, 'unit:regional-a', 1);
  const b = closureReadScopeKey(competence, 'unit:regional-b', 1);
  const bV2 = closureReadScopeKey(competence, 'unit:regional-b', 2);
  const whole = closureReadScopeKey(competence, null, 1);
  assert.ok(a && b && bV2 && whole);
  assert.notEqual(a, b);
  assert.notEqual(b, bV2);
  assert.notEqual(a, whole);

  const payrollA: ScopedClosureRead<{ readyCount: number }> = { scopeKey: a, value: { readyCount: 9 }, error: null, loading: false };
  const summaryA: ScopedClosureRead<{ signedCount: number }> = { scopeKey: a, value: { signedCount: 8 }, error: null, loading: false };
  assert.equal(currentClosureRead(payrollA, b), null);
  assert.equal(currentClosureRead(summaryA, b), null);

  let releaseA!: (value: ScopedClosureRead<{ signedCount: number }>) => void;
  const delayedA = new Promise<ScopedClosureRead<{ signedCount: number }>>((resolve) => { releaseA = resolve; });
  releaseA(summaryA);
  const staleArrival = await delayedA;
  assert.equal(currentClosureRead(staleArrival, b), null);

  const summaryB: ScopedClosureRead<{ signedCount: number }> = { scopeKey: b, value: { signedCount: 2 }, error: null, loading: false };
  assert.equal(currentClosureRead(summaryB, b)?.value?.signedCount, 2);
  assert.equal(currentClosureRead(summaryB, bV2), null);
  assert.equal(currentClosureRead(summaryB, closureReadScopeKey('2026-10', 'unit:regional-b', 1)), null);
  assert.equal(currentClosureRead({ scopeKey: a, value: null, error: 'Falha antiga', loading: false }, b), null);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIRST_COVERAGE_POSITION, isScheduleCoverageComplete, mergeScheduleCoverages,
  nextCoveragePosition, scheduleCoveragePageIds, type ScheduleCoveragePages,
} from '../../src/features/dp/diarists/coverage-pagination';
import type { DiaristCoverage } from '../../src/features/dp/diarists/types';

test('a grade pede até cinco páginas, prioriza unidades ainda não lidas e tenta novamente falhas separadamente', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  assert.deepEqual(scheduleCoveragePageIds(ids, new Map(), false), ['a', 'b', 'c', 'd', 'e']);
  const next = nextCoveragePosition(FIRST_COVERAGE_POSITION, 'second');
  const pages = new Map<string, ScheduleCoveragePages>([
    ['a', { items: [], next }],
    ['b', { items: [], next: null }],
    ['c', { items: [], next, error: true }],
  ]);
  assert.deepEqual(scheduleCoveragePageIds(ids, pages, false), ['d', 'e', 'f', 'g', 'a']);
  assert.deepEqual(scheduleCoveragePageIds(ids, pages, true), ['c']);
  assert.equal(isScheduleCoverageComplete(pages.get('a')), false);
  assert.equal(isScheduleCoverageComplete(pages.get('b')), true);
  assert.equal(isScheduleCoverageComplete(pages.get('c')), false);
  assert.equal(isScheduleCoverageComplete(pages.get('f')), false);
});

test('o avanço detecta cursores repetidos e considera completa só a leitura sem próximo cursor', () => {
  const second = nextCoveragePosition(FIRST_COVERAGE_POSITION, 'second');
  assert.ok(second);
  const third = nextCoveragePosition(second, 'third');
  assert.ok(third);
  assert.throws(() => nextCoveragePosition(third, 'second'), /continuar a leitura/);
  assert.throws(() => nextCoveragePosition(third, 'third'), /continuar a leitura/);
  assert.equal(nextCoveragePosition(third, null), null);
});

test('uma nova página preserva resultados anteriores e não restaura a versão antiga de uma cobertura', () => {
  const original = { id: 'dia-1', status: 'scheduled', version: 1 } as DiaristCoverage;
  const cancelled = { ...original, status: 'cancelled' as const, version: 2 };
  const another = { ...original, id: 'dia-2' };
  assert.deepEqual(mergeScheduleCoverages([cancelled], [original, another]), [cancelled, another]);
  assert.deepEqual(mergeScheduleCoverages([original, another], [cancelled]), [cancelled, another]);
});

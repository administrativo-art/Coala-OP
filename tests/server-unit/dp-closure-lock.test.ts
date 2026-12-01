import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';

import { personClosureLock } from '../../src/features/dp/time-adjustments/closure-lock.server';

const paths: string[] = [];
function snapshot(data?: Record<string, unknown>) { return { get: (field: string) => data?.[field] } as unknown as DocumentSnapshot; }
const hrDb = { collection: (name: string) => ({ doc: (id: string) => { paths.push(`${name}/${id}`); return { get: async () => snapshot() }; } }) } as unknown as Firestore;
const deps = { hrDb, mainDb: {} as Firestore };

test('dia e mês apontam para o documento que o fechamento grava', async () => {
  paths.length = 0;
  await personClosureLock(deps, 'coala', 'pessoa', '2026-11-30');
  await personClosureLock(deps, 'coala', 'pessoa', '2026-11');
  assert.deepEqual(paths, ['ptrp_competenceClosures/coala_2026-11', 'ptrp_competenceClosures/coala_2026-11']);
});

test('só o estado fechado trava, e a versão volta como gravada', async () => {
  const lock = await personClosureLock(deps, 'coala', 'pessoa', '2026-11-30');
  assert.deepEqual(lock.stateOf(snapshot()), { closed: false, version: undefined });
  assert.deepEqual(lock.stateOf(snapshot({ status: 'open', version: 2 })), { closed: false, version: 2 });
  assert.deepEqual(lock.stateOf(snapshot({ status: 'closed', version: 3 })), { closed: true, version: 3 });
});

test('organização surgida depois do preparo trava, porque o cadastro não foi lido', async () => {
  const lock = await personClosureLock(deps, 'coala', 'pessoa', '2026-11-30');
  const organizations = { 'org:a': { status: 'closed', version: 1 } };
  assert.deepEqual(lock.stateOf(snapshot({ status: 'open', organizations })), { closed: true, version: 1 });
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { readAccountantList } from '../../src/features/dp/time-adjustments/closing-accountant.server';

const context = (permissions: object) => ({ workspace_id: 'w', decoded: { uid: 'dp' }, isDefaultAdmin: false, userDoc: {}, permissions }) as never;

test('sem permissão de fechamento a lista não é gerada nem lida', async () => {
  let reads = 0;
  await assert.rejects(() => readAccountantList(context({ dp: {} }), { competence: '2026-11' }, { readiness: (async () => { reads += 1; return null as never; }) }));
  assert.equal(reads, 0);
});

test('pessoa com o mês completado por outra organização não entra; a pendente sai só como conferir; o download é registrado', async () => {
  const logs: Array<Record<string, any>> = [];
  const document = { status: 'open', version: 1, organizations: { none: { status: 'closed', version: 1 }, 'unit:b': { status: 'closed', version: 2 } },
    completions: { mine: { version: 1 }, other: { version: 2 } } };
  const mainDb = { collection: (name: string) => name === 'users' ? { doc: (id: string) => ({ get: async () => ({ get: () => id }) }) }
    : { add: async (value: Record<string, any>) => { logs.push(value); } } } as never;
  const hrDb = { collection: () => ({ doc: () => ({ get: async () => ({ data: () => document }) }) }) } as never;
  const admin = { ...(context({ dp: {} }) as object), isDefaultAdmin: true } as never;
  await readAccountantList(admin, { competence: '2026-11', organizationKey: 'none' }, { mainDb, hrDb, now: () => new Date('2026-12-03T12:00:00Z'),
    readiness: (async () => ({ competence: '2026-11', version: 1, ready: false, total: 1, readyCount: 0, people: [{ uid: 'mine', status: 'review', reason: 'Confira o banco de horas' }, { uid: 'other', status: 'review', reason: 'x' }] })) });
  assert.deepEqual(logs[0].metadata.reviewUids, ['mine']);
  assert.deepEqual(logs[0].metadata.employeeUids, []);
  assert.match(logs[0].metadata.sha256, /^[0-9a-f]{64}$/);
});

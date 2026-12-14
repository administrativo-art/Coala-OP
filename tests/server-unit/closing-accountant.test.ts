import assert from 'node:assert/strict';
import test from 'node:test';
import type { Firestore } from 'firebase-admin/firestore';

import { assertCurrentPayrollTeam, readRegionalLaunchTeam } from '../../src/features/dp/payroll-cycle/launch-team.server';
import { readAccountantList } from '../../src/features/dp/time-adjustments/closing-accountant.server';

const context = (permissions: object) => ({ workspace_id: 'w', decoded: { uid: 'dp' }, isDefaultAdmin: false, userDoc: {}, permissions }) as never;
const competence = '2026-11';
const scope = { workspaceId: 'w', competence, organizationKey: 'unit:a', closureVersion: 1 };
const scopeB = { ...scope, organizationKey: 'unit:b', closureVersion: 2 };
const a = scope.organizationKey, b = scopeB.organizationKey;
const completionA = { version: 1, parts: { [a]: 1 } };
const completionB = { version: 2, parts: { [a]: 1, [b]: 2 } };
const launchA = { ...scope, closureManifestHash: 'a', unitIds: ['a'], subjectKeys: ['main.users:exclusive'], personCount: 1 };
const launchB = { ...scopeB, closureManifestHash: 'b', unitIds: ['b'], subjectKeys: ['main.users:shared'], personCount: 1 };

function frozenClosure() {
  const path = `ptrp_competenceClosures/w_${competence}`;
  const organizations = {
    [a]: { status: 'closed', version: 1, manifestHash: 'a', peopleCount: 2, unitIds: ['a'],
      frozenDays: { exclusive: '1'.repeat(30) + '0', shared: '1'.repeat(15) + '0'.repeat(16) } },
    [b]: { status: 'closed', version: 2, manifestHash: 'b', peopleCount: 1, unitIds: ['b'],
      frozenDays: { shared: '0'.repeat(15) + '1'.repeat(15) + '0' } },
  };
  const completions: Record<string, typeof completionA | typeof completionB | null> = { exclusive: completionA, shared: completionB };
  const month = { ...scope, status: 'open', organizations, completions };
  const docs: Record<string, Record<string, unknown>> = {
    [path]: month,
    [path + '/versions/1']: { ...scope, manifestHash: 'a' },
    [path + '/versions/2']: { ...scopeB, manifestHash: 'b',
      composed: { shared: { hash: 'c'.repeat(64), parts: completionB.parts } } },
    [path + '/versions/1/people/exclusive']: { uid: 'exclusive' },
    [path + '/versions/1/people/shared']: { uid: 'shared', partial: true },
    [path + '/versions/2/people/shared']: { uid: 'shared', completes: true },
  };
  const getAll = async (...refs: Array<{ get(): Promise<unknown> }>) => Promise.all(refs.map((ref) => ref.get()));
  const db = { collection, getAll,
    runTransaction: async (callback: (tx: { get: (target: { get(): Promise<unknown> }) => Promise<unknown>; getAll: typeof getAll }) => Promise<unknown>) =>
      callback({ get: (target) => target.get(), getAll }) };
  function doc(key: string) {
    return { path: key, firestore: db, collection: (name: string) => collection(key + '/' + name),
      get: async (): Promise<{ ref: { firestore: unknown }; id: string | undefined; data: () => Record<string, unknown>; get: (field: string) => unknown }> => ({ ref: doc(key), id: key.split('/').at(-1), data: () => docs[key], get: (field: string) => docs[key]?.[field] }) };
  }
  function collection(key: string) {
    return { doc: (id: string) => doc(key + '/' + id), select: (...fields: string[]) => {
      assert.deepEqual(fields, ['uid', 'partial', 'completes', 'breakReviewDates']);
      return { limit: (limit: number) => ({ get: async () => {
        assert.equal(limit, 501);
        const paths = Object.keys(docs).filter((candidate) => candidate.startsWith(key + '/')).slice(0, limit);
        return { size: paths.length, docs: await Promise.all(paths.map((candidate) => doc(candidate).get())) };
      } }) };
    } };
  }
  return { hrDb: db as unknown as Firestore, month, docs, path };
}

test('sem permissão de fechamento a lista não é gerada nem lida', async () => {
  let reads = 0;
  await assert.rejects(() => readAccountantList(context({ dp: {} }), { competence },
    { readiness: (async () => { reads += 1; return null as never; }) }));
  assert.equal(reads, 0);
});

test('partes de A continuam no ponto e o parecer de folha usa só a versão que completou a pessoa', async () => {
  const { hrDb, month, docs, path } = frozenClosure();
  assert.equal((await assertCurrentPayrollTeam(hrDb, launchA)).entry.peopleCount, 2);
  assert.deepEqual((await assertCurrentPayrollTeam(hrDb, launchB)).subjectKeys, ['main.users:shared']);
  await assert.rejects(assertCurrentPayrollTeam(hrDb, { ...launchA,
    personCount: 2, subjectKeys: [...launchA.subjectKeys, ...launchB.subjectKeys] }), { code: 'DP_PAYROLL_CLOSURE_STALE' });

  month.organizations[a].manifestHash = 'manifesto divergente na parte anterior';
  await assert.rejects(assertCurrentPayrollTeam(hrDb, launchB), { code: 'DP_PAYROLL_CLOSURE_STALE' });
  month.organizations[a].manifestHash = 'a';
  docs[path + '/versions/2'].composed = { shared: { hash: 'c'.repeat(64), parts: { [a]: 3, [b]: 2 } } };
  await assert.rejects(assertCurrentPayrollTeam(hrDb, launchB), { code: 'DP_PAYROLL_CLOSURE_STALE' });
  docs[path + '/versions/2'].composed = { shared: { hash: 'c'.repeat(64), parts: completionB.parts } };
  month.organizations[a].status = 'open';
  month.completions.shared = null;
  await assert.rejects(assertCurrentPayrollTeam(hrDb, launchB), { code: 'DP_PAYROLL_CLOSURE_STALE' });

  month.organizations[a].status = 'closed';
  month.organizations[a].peopleCount = 1;
  Reflect.deleteProperty(month.organizations[a].frozenDays, 'exclusive');
  delete docs[path + '/versions/1/people/exclusive'];
  assert.deepEqual((await readRegionalLaunchTeam(hrDb, scope)).subjectKeys, []);
});

test('a lista de lançamento preserva revisão e registra o hash com o titular comprovado', async () => {
  const { hrDb } = frozenClosure();
  const logs: Array<{ metadata: { reviewUids: string[]; employeeUids: string[]; sha256: string } }> = [];
  const mainDb = { collection: (name: string) => name === 'users' ? { doc: (id: string) => ({ get: async () => ({ get: () => id }) }) }
    : { add: async (value: typeof logs[number]) => { logs.push(value); } } } as never;
  const admin = { ...(context({ dp: {} }) as object), isDefaultAdmin: true } as never;
  const readiness = async () => ({ competence, version: 1, ready: false, total: 1, readyCount: 0,
    people: [{ uid: 'exclusive', status: 'review' as const, reason: 'Confira o banco de horas' }] });
  await readAccountantList(admin, { competence, organizationKey: a }, { mainDb, hrDb, readiness,
    now: () => new Date('2026-12-03T12:00:00Z') });
  assert.deepEqual(logs[0].metadata.reviewUids, ['exclusive']);
  assert.deepEqual(logs[0].metadata.employeeUids, []);
  assert.match(logs[0].metadata.sha256, /^[0-9a-f]{64}$/);
});

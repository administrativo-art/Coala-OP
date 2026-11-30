import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { defaultAdminPermissions } = await import('../../src/types/index.ts');
const { CLOSURES, closureKey } = await import('../../src/features/dp/time-adjustments/service.server.ts');
const { generateBankMonth } = await import('../../src/features/dp/time-bank/service.server.ts');

test('descanso de 11h na virada do mês usa a apuração gravada do mês anterior', async (t) => {
  const previousFlag = process.env.DP_TIME_INTERJORNADA_FROM;
  t.after(() => { if (previousFlag === undefined) delete process.env.DP_TIME_INTERJORNADA_FROM; else process.env.DP_TIME_INTERJORNADA_FROM = previousFlag; });
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2027-01-05T12:00:00.000Z') };

  /** Um workspace por cenário: dezembro fechado com duas batidas incluídas no dia 1; novembro como o cenário pede. */
  async function scenario({ from, november, waiting = false }) {
    const workspaceId = `rest-${randomUUID().slice(0, 8)}-ws`;
    const uid = `${workspaceId}-employee`;
    const admin = { decoded: { uid: `${workspaceId}-admin` }, userDoc: { id: `${workspaceId}-admin`, unitIds: [] }, profileId: null,
      permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
    await dbAdmin.collection('users').doc(uid).set({ isActive: true });
    const december = hrDbAdmin.collection(CLOSURES).doc(closureKey(workspaceId, '2026-12'));
    await december.set({ workspaceId, competence: '2026-12', status: 'closed', version: 1, peopleCount: 1 });
    await december.collection('versions').doc('1').collection('people').doc(uid).set({ uid, name: null, absences: [], shiftSwaps: [],
      adjustments: ['07:00', '13:00'].map((time, index) => ({ id: `a${index}`, workDate: '2026-12-01', kind: 'include', status: 'approved', original: null,
        inclusion: { markedAt: `2026-12-01T${time}:00-0300` }, operations: [] })) });
    if (november) {
      const closure = hrDbAdmin.collection(CLOSURES).doc(closureKey(workspaceId, '2026-11'));
      await closure.set({ workspaceId, competence: '2026-11', status: november.status, version: 2 });
      const version = closure.collection('versions').doc('2');
      if (november.member) await version.collection('people').doc(uid).set({ uid });
      if (!november.missing) await version.collection('timeBank').doc(uid).set({ uid, competence: '2026-11', closureVersion: 2,
        algorithmVersion: november.algorithmVersion, days: [{ date: '2026-11-30', lines: [], issues: [],
          ...(november.algorithmVersion === 'time-bank-v8' ? { workSpan: { first: '2026-11-30T16:00:00-0300', last: '2026-11-30T22:00:00-0300' } } : {}) }] });
    }
    if (from) process.env.DP_TIME_INTERJORNADA_FROM = from; else delete process.env.DP_TIME_INTERJORNADA_FROM;
    const generate = () => generateBankMonth(admin, { action: 'generate', competence: '2026-12', expectedVersion: 1, employeeUid: uid }, deps);
    if (waiting) {
      await assert.rejects(generate(), { code: 'PTRP_BANK_REST_PREVIOUS_PENDING' });
      assert.equal((await december.collection('versions').doc('1').collection('timeBank').doc(uid).get()).exists, false);
      return null;
    }
    const month = await generate();
    const first = month.days.find((day) => day.date === '2026-12-01');
    return { month, first, rest: first.lines.filter((line) => line.reason === 'rest_suppressed') };
  }

  const paid = await scenario({ from: '2026-12-01', november: { status: 'closed', algorithmVersion: 'time-bank-v8' } });
  assert.deepEqual(paid.rest.map((line) => [line.nature, line.minutes, line.ratePercent]), [['payroll_indemnity', 120, 50]]);
  assert.deepEqual(paid.month.restRule, { from: '2026-12-01', previousClosureVersion: 2 });
  assert.equal(paid.month.totals.restIndemnity, 120);

  const old = await scenario({ from: '2026-12-01', november: { status: 'closed', algorithmVersion: 'time-bank-v7' } });
  assert.deepEqual(old.rest, []);
  assert.deepEqual(old.first.restReview, { reason: 'previous_unavailable' });

  const open = await scenario({ from: '2026-12-01', november: { status: 'open', algorithmVersion: 'time-bank-v8' } });
  assert.deepEqual(open.rest, []);
  assert.deepEqual(open.first.restReview, { reason: 'previous_unavailable' });
  assert.deepEqual(open.month.restRule, { from: '2026-12-01', previousClosureVersion: null });

  // Mês anterior fechado, pessoa da equipe e sem apuração: dezembro não é gravado até ela existir.
  await scenario({ from: '2026-12-01', november: { status: 'closed', missing: true, member: true }, waiting: true });
  const newcomer = await scenario({ from: '2026-12-01', november: { status: 'closed', missing: true } });
  assert.deepEqual(newcomer.first.restReview, { reason: 'previous_unavailable' });

  const off = await scenario({ from: null, november: { status: 'closed', algorithmVersion: 'time-bank-v8' } });
  assert.deepEqual(off.rest, []);
  assert.equal(off.first.restReview, undefined);
  assert.equal(off.month.restRule, undefined);
  assert.equal(off.first.workSpan.first, '2026-12-01T07:00:00-0300');
});

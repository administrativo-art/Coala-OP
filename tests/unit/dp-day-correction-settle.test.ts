import assert from 'node:assert/strict';
import test from 'node:test';

import { settleByAdjustments, type CorrectionAdjustment, type DayCorrection } from '../../src/features/dp/time-adjustments/day-corrections';

const correction = { id: 'c', workspaceId: 'w', employeeUid: 'u', workDate: '2026-11-06', competence: '2026-11', unitIds: ['a'], status: 'requested', version: 1,
  reason: 'Confira o dia.', response: null, adjustmentId: null, actorKeys: [], requestedBy: 'dp', updatedAt: '2026-12-01T10:00:00.000Z',
  history: [{ action: 'request', actorUid: 'dp', reason: 'Confira o dia.', at: '2026-12-01T10:00:00.000Z', adjustmentId: null }] } satisfies DayCorrection;
const adjustment = (id: string, status: CorrectionAdjustment['status'], createdAt = '2026-12-02T10:00:00.000Z'): CorrectionAdjustment => ({
  id, employeeUid: 'u', workDate: '2026-11-06', status, createdAt, ...(status === 'in_review' ? {} : { decidedAt: '2026-12-02T12:00:00.000Z', decidedBy: 'dp' }) });

test('ajuste em análise vale como resposta; todos decididos encerram com o decisor no histórico', () => {
  assert.equal(settleByAdjustments(correction, [adjustment('a', 'approved'), adjustment('b', 'in_review')]).status, 'responded');
  const closed = settleByAdjustments(correction, [adjustment('a', 'approved'), adjustment('b', 'rejected')]);
  assert.equal(closed.status, 'resolved');
  assert.equal(closed.version, 2);
  assert.equal(closed.history.at(-1)!.actorUid, 'dp');
  assert.deepEqual(closed.actorKeys, ['main.users:dp']);
});

test('sem ajuste, ajuste anterior à devolução, cancelado, de outra pessoa ou de ensaio não mudam nada', () => {
  for (const list of [[], [adjustment('a', 'approved', '2026-11-30T10:00:00.000Z')], [adjustment('a', 'cancelled')],
    [{ ...adjustment('a', 'approved'), employeeUid: 'x' }], [{ ...adjustment('a', 'approved'), scope: 'pilot' }]]) {
    assert.equal(settleByAdjustments(correction, list), correction);
  }
});

test('pedir nova correção reinicia a contagem', () => {
  const returned = { ...correction, history: [...correction.history, { action: 'return' as const, actorUid: 'dp', reason: 'Ainda falta um horário.', at: '2026-12-03T10:00:00.000Z', adjustmentId: null }] };
  assert.equal(settleByAdjustments(returned, [adjustment('a', 'approved')]), returned);
});

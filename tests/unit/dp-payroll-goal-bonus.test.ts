import assert from 'node:assert/strict';
import test from 'node:test';

import { confirmedGoalBonusCents, goalBonusCompetenceWindow, goalBonusStatementCents } from '../../src/features/dp/payroll-cycle/goal-bonus';
import { statementPersonReviewSchema } from '../../src/features/dp/payroll-cycle/model';
import { sourceById } from '../../src/features/privacy/person-inventory';

test('Metas usa mês civil de Belém inclusive no limite de ano', () => {
  assert.deepEqual(goalBonusCompetenceWindow('2026-12').map((date) => date.toISOString()),
    ['2026-12-01T03:00:00.000Z', '2027-01-01T03:00:00.000Z']);
});

test('premiação soma centavos somente de linhas canônicas de proventos escolhidas', () => {
  const earning = { side: 'earning', code: '001', unreadable: false, amountCents: 125 };
  const lines = [earning, { ...earning, amountCents: 0 }, { ...earning, amountCents: 210 },
    { ...earning, side: 'deduction' }, { ...earning, amountCents: null }, { ...earning, unreadable: true }];
  assert.equal(goalBonusStatementCents(lines, [2, 0]), 335);
  assert.equal(goalBonusStatementCents(lines, [1]), 0);
  assert.equal(goalBonusStatementCents(lines, []), 0);
  for (const indices of [[0, 0], [-1], [0.5], [3], [4], [5], [6]]) {
    assert.equal(goalBonusStatementCents(lines, indices), null);
  }
});

test('snapshot só fornece a parcela individual única da versão e origem confirmadas', () => {
  const own = { employeeId: 'uid', bonusAmount: 0 }, colleague = { employeeId: 'other', bonusAmount: 5000 };
  const valid = { version: 1, source: 'closure', participants: [own, colleague] };
  assert.equal(confirmedGoalBonusCents(valid, 'uid'), 0);
  assert.equal(confirmedGoalBonusCents(valid, 'absent'), null);
  for (const snapshot of [{ ...valid, source: 'backfill' }, { ...valid, version: 2 },
    { ...valid, participants: [own, own] }, { ...valid, participants: [{ ...own, bonusAmount: NaN }] },
    { ...valid, participants: [{ ...own, bonusAmount: '0' }] }, { ...valid, participants: [{ ...own, bonusAmount: -1 }] }]) {
    assert.equal(confirmedGoalBonusCents(snapshot, 'uid'), null);
  }
});

test('schema não aceita injetar titular, unidade, valor, índice inválido nem justificativa vazia', () => {
  const hash = '1'.repeat(64);
  const review = { cycleId: hash, version: 1, entryId: hash, identityBindingVersion: 1, statementHash: hash,
    acknowledged: true, explanation: 'Conferência visual', operationId: '00000000-0000-4000-8000-000000000001' };
  const goalBonus = { referenceHash: hash, lineIndices: [0] };
  assert.ok(statementPersonReviewSchema.safeParse({ ...review, goalBonus }).success);
  assert.ok(statementPersonReviewSchema.safeParse({ ...review, goalBonus: { ...goalBonus, lineIndices: [] } }).success);
  for (const extra of [{ employeeId: 'other' }, { unitId: 'other' }, { amountCents: 0 }, { differenceCents: 0 },
    { referenceHash: 'invalid' }, { lineIndices: [0, 0] }, { lineIndices: [100] }, { justification: '  ' }]) {
    assert.equal(statementPersonReviewSchema.safeParse({ ...review, goalBonus: { ...goalBonus, ...extra } }).success, false);
  }
});

test('inventário registra lacuna legada e distingue participante do ator', () => {
  const participant = sourceById('goal-period-bonus-participants');
  const actor = sourceById('goal-period-closure-actors');
  assert.equal(participant?.field, 'closureSnapshot.bonus.participants[].employeeId');
  assert.equal(participant?.role, 'participant');
  assert.equal(participant?.namespace, 'main.users');
  assert.equal(actor?.field, 'closedBy');
  assert.equal(actor?.role, 'actor');
  for (const source of [participant, actor, sourceById('employee-goal-participants')]) {
    assert.equal(source?.coverage, 'legacy_gap');
    assert.equal(source?.scopePolicy, 'record-workspace-unit');
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { CLOSING_PHASES, type ClosingPhase } from '../../src/features/dp/time-adjustments/closing-progress';
import { accountantAccesses } from '../../src/features/dp/time-adjustments/accountant-access';
import { closingStage, closingStageStep, groupByClosingStage } from '../../src/features/dp/time-adjustments/closing-stages';
import { reconciliationRows } from '../../src/features/dp/time-adjustments/payslip-reconciliation';

test('toda situação do servidor cai numa etapa, e só a assinada conta como concluída', () => {
  for (const phase of Object.keys(CLOSING_PHASES) as ClosingPhase[]) {
    assert.equal(closingStage(phase).key === 'unknown', phase === 'restricted', phase);
    assert.equal(closingStage(phase).key === 'done', phase === 'signed', phase);
  }
  assert.equal(closingStage(undefined).key, 'unknown');
  assert.equal(closingStageStep('signed', false), 'Aguarda o fechamento geral');
  assert.equal(closingStageStep('signed', true), 'Fechamento geral concluído');
  assert.equal(closingStageStep('restricted', false), '');
});

test('a lista segue a ordem das etapas e não mostra etapa vazia', () => {
  const people: Array<{ uid: string; phase?: ClosingPhase }> = [{ uid: 'a', phase: 'signed' }, { uid: 'b', phase: 'divergent' }, { uid: 'c' }, { uid: 'd', phase: 'awaiting_payslip' }];
  assert.deepEqual(groupByClosingStage(people, (person) => person.phase).map((group) => [group.stage.title, group.people.map((person) => person.uid).join('')]),
    [['Contador e retorno', 'bd'], ['Concluídas', 'a'], ['Etapa não informada', 'c']]);
});

test('com a informação da entrega, liberar e retorno viram etapas separadas', () => {
  assert.equal(closingStage('awaiting_payslip', false).key, 'accountant');
  assert.equal(closingStage('awaiting_payslip', true).key, 'returned');
  assert.equal(closingStage('stale', false).key, 'accountant', 'reaberto e fechado de novo precisa de nova entrega');
  assert.equal(closingStage('divergent', false).key, 'returned');
  assert.equal(closingStage('awaiting_review').key, 'return', 'sem a informação, continuam juntas');
  assert.deepEqual([closingStage('signed', false).key, closingStage('ready', false).key, closingStage('restricted', true).key], ['done', 'signature', 'unknown']);
  assert.equal(closingStageStep('awaiting_review', false, true), 'Etapa 5 de 7');
});

test('acessos do contador: só o que vale agora para o mês, com profissional e escritório ativos', () => {
  const grant = { id: 'g1', workspaceId: 'w', officeId: 'o', memberId: 'm', employerUnitId: 'u', competence: '2026-11', expiresAt: '2027-01-01T00:00:00.000Z', revokedAt: null, revokedBy: null, createdAt: '', createdBy: '' };
  const data = { offices: [{ id: 'o', name: 'Escritório', active: true }], members: [{ id: 'm', name: 'Contadora', active: true, status: 'active', profile: 'accounting', accountType: 'service_provider' }], employers: [{ id: 'u', name: 'Empresa' }],
    grants: [grant, { ...grant, id: 'old', competence: '2026-10' }, { ...grant, id: 'revoked', revokedAt: '2026-11-02T00:00:00.000Z' }, { ...grant, id: 'expired', expiresAt: '2026-11-01T00:00:00.000Z' }] } as never;
  const now = new Date('2026-12-02T12:00:00.000Z');
  assert.deepEqual(accountantAccesses(data, '2026-11', now), [{ grantId: 'g1', label: 'Contadora · Escritório · Empresa' }]);
  const suspended = { ...(data as object), members: [{ id: 'm', name: 'Contadora', active: false, status: 'active', profile: 'accounting', accountType: 'service_provider' }] } as never;
  assert.deepEqual(accountantAccesses(suspended, '2026-11', now), []);
});

test('retorno em tabela: igual, diferente, ausente e inesperado, sem juntar percentuais', () => {
  const line = (ratePercent: number, quantity: number) => ({ kind: 'overtime' as const, unit: 'minutes' as const, quantity, ratePercent });
  const rows = reconciliationRows({ expected: [line(50, 240), line(100, 60), { kind: 'discount', unit: 'minutes', quantity: 480 }],
    actual: [line(50, 210), { kind: 'discount', unit: 'minutes', quantity: 480 }, line(75, 10)] });
  assert.deepEqual(rows.map((row) => [row.kind, row.ratePercent, row.sent, row.payslip, row.result]), [
    ['overtime', 50, 240, 210, 'different'], ['overtime', 75, null, 10, 'different'], ['overtime', 100, 60, null, 'different'], ['discount', null, 480, 480, 'equal']]);
  const swapped = reconciliationRows({ expected: [line(100, 60)], actual: [line(75, 60)], differences: [{ code: 'rate', expected: line(100, 60), actual: line(75, 60) }] });
  assert.deepEqual(swapped.map((row) => [row.ratePercent, row.reason]), [[75, 'rate'], [100, 'rate']]);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultGuestPermissions } from '../../../src/types';
import { businessDate, canAdjustSalaryHistory, canReadSalaryHistory, civilDateFromBrlInput, civilDateSchema, formatCivilDate, salaryAdjustmentSchema, salarySnapshot } from '../../../src/features/hr/compensation/salary-history';
import { assertSalaryWorkspace, salaryConfigurationChanged, salaryEventId } from '../../../src/features/hr/compensation/salary-history.server';

function actor() { return { permissions: structuredClone(defaultGuestPermissions), isDefaultAdmin: false, viewAs: null as unknown }; }
test('histórico exige permissão salarial e impede acesso por impersonação ou catálogo a perfil próprio', () => {
  const a = actor();
  a.permissions.dp.collaborators.view = true;
  a.permissions.dp.collaborators.edit = true;
  assert.equal(canReadSalaryHistory(a), false);
  a.permissions.dp.rh!.can_view_salary = true;
  assert.equal(canReadSalaryHistory(a), true);
  assert.equal(canAdjustSalaryHistory(a), true);
  a.permissions.dp.collaborators.ownProfileOnly = true;
  assert.equal(canReadSalaryHistory(a), false);
  assert.equal(canReadSalaryHistory(a, true), true);
  assert.equal(canAdjustSalaryHistory(a), false);
  a.isDefaultAdmin = true;
  a.viewAs = { target: 'outro' };
  assert.equal(canReadSalaryHistory(a, true), false);
});
test('datas civis não mudam de dia e vigência não se confunde com registro', () => {
  assert.equal(formatCivilDate('2026-11-01'), '01/11/2026');
  assert.equal(civilDateFromBrlInput('01/11/2026'), '2026-11-01');
  assert.equal(civilDateFromBrlInput('30/02/2026'), null);
  assert.equal(civilDateFromBrlInput('2026-11-01'), null);
  assert.equal(civilDateSchema.safeParse('2026-02-30').success, false);
  assert.equal(businessDate(new Date('2026-12-01T01:00:00Z')), '2026-11-30');
  assert.equal(businessDate(new Date('2026-12-01T04:00:00Z')), '2026-12-01');
});
test('snapshot da líder congela os 37% e o valor da base da época', () => {
  const leader = { salaryCalculation: { type: 'base_plus_percentage', baseFunctionId: 'attendant', additionalPercentage: 37 } };
  const before = salarySnapshot(leader, { salaryRange: { min: 1787.3, currency: 'BRL' } });
  const after = salarySnapshot(leader, { salaryRange: { min: 1894.54, currency: 'BRL' } });
  assert.equal(before.amount, 2448.6);
  assert.equal(after.amount, 2595.52);
  assert.deepEqual(after.calculation, { type: 'base_plus_percentage', baseFunctionId: 'attendant', baseAmount: 1894.54, additionalPercentage: 37 });
  assert.throws(() => salarySnapshot(leader));
  assert.throws(() => salarySnapshot({ salaryRange: { min: 10, currency: 'USD' } }));
});
test('schema rejeita fraude de ator, valor formatado, centavos excessivos e data inválida', () => {
  const input = { operationId: '03a545e1-0148-4562-aaee-ad43cdd0673a', expectedUpdatedAt: '2026-12-01T00:00:00Z', effectiveFrom: '2026-11-01', reason: 'Reajuste CCT', sourceLabel: 'CCT 2026/2027', configuration: { type: 'fixed', amount: 1894.54 } };
  assert.equal(salaryAdjustmentSchema.safeParse(input).success, true);
  assert.equal(salaryAdjustmentSchema.safeParse({ ...input, actorUserId: 'forjado' }).success, false);
  for (const amount of ['R$ 1.894,54', null, -1, 1.234]) assert.equal(salaryAdjustmentSchema.safeParse({ ...input, configuration: { type: 'fixed', amount } }).success, false);
});
test('editor genérico detecta salário/regra, mas permite metadados e apresentação pública independente', () => {
  const current = { salaryRange: { min: 1894.54, currency: 'BRL' }, publicSalaryRange: { min: 1 } };
  assert.equal(salaryConfigurationChanged(current, { name: 'Novo nome' }), false);
  assert.equal(salaryConfigurationChanged(current, { salaryRange: current.salaryRange }), false);
  assert.equal(salaryConfigurationChanged(current, { salaryRange: { currency: 'BRL', min: 1894.54 } }), false);
  assert.equal(salaryConfigurationChanged(current, { salaryRange: { min: 1900, currency: 'BRL' } }), true);
  assert.equal(salaryConfigurationChanged(current, { publicSalaryRange: { min: 20 } }), false);
  assert.equal(salaryConfigurationChanged({}, { publicSalaryRange: { min: 20 } }), true);
  assert.equal(salaryConfigurationChanged({ salaryRange: { currency: 'BRL' } }, { publicSalaryRange: { min: 20 } }), true);
  assert.throws(() => assertSalaryWorkspace({}, 'outro'));
  assert.doesNotThrow(() => assertSalaryWorkspace({}, 'coala'));
  assert.notEqual(salaryEventId('coala', 'a', 'op'), salaryEventId('coala', 'b', 'op'));
});

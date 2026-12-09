import assert from 'node:assert/strict';
import test from 'node:test';

import { responsibilityCoverageStatus } from '../../src/features/dp/responsibility-coverage/model';
import { eligibleResponsibilityCandidate, hasResponsibilityActivityPermission, validResponsibilityLevels } from '../../src/features/dp/responsibility-coverage/eligibility';
import { responsibilityActivitySchema, saveResponsibilityCoverageSchema } from '../../src/features/dp/responsibility-coverage/schemas';
import { defaultGuestPermissions } from '../../src/types';

test('cobertura só fica ativa quando existe pessoa apta', () => {
  assert.equal(responsibilityCoverageStatus({ configured: false, active: false, eligibleCount: 0,
    invalidConfiguredLevelCount: 0 }), 'draft');
  assert.equal(responsibilityCoverageStatus({ configured: true, active: true, eligibleCount: 0,
    invalidConfiguredLevelCount: 2 }), 'uncovered');
  assert.equal(responsibilityCoverageStatus({ configured: true, active: true, eligibleCount: 2,
    invalidConfiguredLevelCount: 0 }), 'covered');
});

test('painel sinaliza níveis anteriores inválidos sem esconder a cobertura efetiva', () => {
  assert.equal(responsibilityCoverageStatus({ configured: true, active: true, eligibleCount: 1,
    invalidConfiguredLevelCount: 1 }), 'warning');
});

const baseCoverage = {
  scope: { kind: 'unit' as const, id: 'unit-1' }, state: 'active' as const,
  expectedVersion: 0, operationId: '11111111-1111-4111-8111-111111111111',
};

test('atividades novas aceitam leitura; absences permanece só para leitura legada', () => {
  for (const activity of ['time', 'payslips', 'absences']) assert.equal(responsibilityActivitySchema.safeParse(activity).success, true);
  assert.equal(saveResponsibilityCoverageSchema.safeParse({ ...baseCoverage, activity: 'absences', levels: [] }).success, false);
  assert.equal(saveResponsibilityCoverageSchema.safeParse({ ...baseCoverage, activity: 'time', levels: [{ kind: 'people', personIds: ['user-1'] }] }).success, true);
});

test('contracheques rejeita função e cargo na entrada e na configuração armazenada', () => {
  for (const level of [{ kind: 'function', functionId: 'job-1' }, { kind: 'role', jobRoleId: 'role-1' }]) {
    assert.equal(saveResponsibilityCoverageSchema.safeParse({ ...baseCoverage, activity: 'payslips', levels: [level] }).success, false);
    assert.equal(validResponsibilityLevels('payslips', [level] as never), false);
  }
  assert.equal(saveResponsibilityCoverageSchema.safeParse({ ...baseCoverage, activity: 'payslips', levels: [{ kind: 'people', personIds: ['user-1'] }] }).success, true);
});

test('elegibilidade exige permissão filha e pai, atividade e todas as unidades', () => {
  const permissions = structuredClone(defaultGuestPermissions);
  const user = { unitAccessScope: 'selected' as const, unitAccessUnitIds: ['unit-1'] };
  permissions.dp.payslips = { respond: true };
  const candidate = (activity: 'payslips' | 'time', unitIds = ['unit-1'], active = true) =>
    eligibleResponsibilityCandidate({ active, permissions, activity, user, unitIds });
  assert.equal(candidate('payslips'), false);
  permissions.dp.view = true;
  assert.equal(candidate('payslips'), true);
  assert.equal(candidate('payslips', ['unit-1', 'unit-2']), false);
  assert.equal(candidate('payslips', ['unit-1'], false), false);
  assert.equal(candidate('time'), false);
  permissions.dp.timeClosure = { close: true, reopen: false };
  assert.equal(candidate('time'), true);
  assert.equal(hasResponsibilityActivityPermission(permissions, 'schedules'), false);
});

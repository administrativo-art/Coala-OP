import assert from 'node:assert/strict';
import test from 'node:test';

import { checkFiscalEmployerForCompetence } from '../../src/features/dp/payroll-cycle/fiscal-employer';
import type { EmploymentHistory, EmploymentPeriod } from '../../src/features/dp/employment-reference/resolve';

const period = (from: string, to?: string, cnpj = '12345678000190', unitId = 'fiscal-a'): EmploymentPeriod => ({
  validFrom: from, ...(to ? { validTo: to } : {}), employmentRelationshipType: 'clt',
  employerUnitId: unitId, unitId: 'operational', unitIds: ['operational'], jobFunctionIds: [],
  jobRoleName: null, jobFunctionNames: [], sourceDocumentId: 'source', sourceReason: 'Historical employment source',
  employer: { unitId, unitName: 'Employer', address: 'Address', cnpj,
    identityStatus: 'catalog_identifiers_consistent_unverified' },
});
const history = (periods: EmploymentPeriod[], revision = 1): EmploymentHistory => ({
  historyId: `history_r${revision}`, revision, workspaceId: 'workspace', userId: 'person', periods,
});

test('admissão e desligamento no meio da competência usam só o vínculo fiscal relevante', () => {
  const admitted = checkFiscalEmployerForCompetence(history([period('2026-11-17')]), '2026-11', '12345678000190');
  assert.deepEqual(admitted.status === 'matched' && admitted.intervals, [{ from: '2026-11-17', to: '2026-11-30' }]);
  const terminated = checkFiscalEmployerForCompetence(history([period('2026-01-01', '2026-11-12')]), '2026-11', '12345678000190');
  assert.deepEqual(terminated.status === 'matched' && terminated.intervals, [{ from: '2026-11-01', to: '2026-11-12' }]);
});

test('revisão de histórico é identificável e mudança fiscal intermediária exige segregação', () => {
  const old = checkFiscalEmployerForCompetence(history([period('2026-01-01')]), '2026-11', '12345678000190');
  const revised = checkFiscalEmployerForCompetence(history([period('2026-01-01')], 2), '2026-11', '12345678000190');
  assert.equal(old.status, 'matched');
  assert.equal(revised.status, 'matched');
  if (old.status === 'matched' && revised.status === 'matched') assert.notEqual(old.revision, revised.revision);
  const sameEmployer = history([period('2026-01-01', '2026-11-14'), period('2026-11-15')]);
  assert.equal(checkFiscalEmployerForCompetence(sameEmployer, '2026-11', '12345678000190').status, 'matched');
  const split = history([period('2026-01-01', '2026-11-14'), period('2026-11-15', undefined, '98765432000110', 'fiscal-b')]);
  assert.equal(checkFiscalEmployerForCompetence(split, '2026-11', '12345678000190').status, 'segregation_required');
  assert.equal(checkFiscalEmployerForCompetence(split, '2026-11', '98765432000110').status, 'segregation_required');
});

test('período fora do mês e CNPJ errado não criam titular fiscal', () => {
  assert.equal(checkFiscalEmployerForCompetence(history([period('2026-12-01')]), '2026-11', '12345678000190').status, 'missing_period');
  assert.equal(checkFiscalEmployerForCompetence(history([period('2026-11-01')]), '2026-11', '98765432000110').status, 'mismatch');
});

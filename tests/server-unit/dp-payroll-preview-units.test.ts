import assert from 'node:assert/strict';
import test from 'node:test';

import { coveredPayrollUnits } from '../../src/features/dp/payroll-cycle/preview-units';
import type { EmploymentHistory } from '../../src/features/dp/employment-reference/resolve';

const unitPeriod = (unitId: string, from: string, to?: string) => ({ validFrom: from, ...(to ? { validTo: to } : {}),
  employmentRelationshipType: 'clt' as const, employerUnitId: 'U1', unitId, unitIds: [unitId], jobFunctionIds: [],
  sourceDocumentId: 'history-demo', sourceReason: 'publicado', jobRoleName: null, jobFunctionNames: [],
  employer: { unitId: 'U1', unitName: 'Fiscal demo', address: 'Rua demo', cnpj: '12345678000190' as const,
    identityStatus: 'catalog_identifiers_consistent_unverified' as const } });
const history: EmploymentHistory = { workspaceId: 'demo', userId: 'person', historyId: 'history-1', revision: 1,
  periods: [unitPeriod('U1', '2026-11-17')] };
const part = [{ key: 'regional', version: 1, hash: 'hash' }];
const mask = '1'.repeat(30) + '0';
const org = { regional: { status: 'closed', version: 1, unitIds: ['U1', 'U2'], frozenDays: { person: mask } } };

test('regional U1+U2 cobre só unidade histórica da pessoa, inclusive admissão no meio do mês', () => {
  assert.deepEqual(coveredPayrollUnits(history, '2026-11', 'person', '12345678000190', part, org), ['U1']);
  assert.equal(coveredPayrollUnits(history, '2026-11', 'other', '12345678000190', part, org), null);
  assert.equal(coveredPayrollUnits(history, '2026-11', 'person', '99999999000199', part, org), null);
});

test('duas partes e dois períodos operacionais comprovados exigem U1 e U2', () => {
  const changed: EmploymentHistory = { ...history, periods: [unitPeriod('U1', '2026-11-01', '2026-11-15'),
    unitPeriod('U2', '2026-11-16')] };
  const parts = [{ key: 'one', version: 1, hash: 'a' }, { key: 'two', version: 2, hash: 'b' }];
  const organizations = { one: { status: 'closed', version: 1, unitIds: ['U1'], frozenDays: { person: '1'.repeat(15) + '0'.repeat(16) } },
    two: { status: 'closed', version: 2, unitIds: ['U2'], frozenDays: { person: '0'.repeat(15) + '1'.repeat(15) + '0' } } };
  assert.deepEqual(coveredPayrollUnits(changed, '2026-11', 'person', '12345678000190', parts, organizations), ['U1', 'U2']);
  assert.equal(coveredPayrollUnits(changed, '2026-11', 'person', '12345678000190', parts,
    { ...organizations, two: { ...organizations.two, frozenDays: { person: '1'.repeat(31) } } }), null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { payrollFinanceHandoffSchema } from '../../src/features/dp/payroll-cycle/model';

test('data da ordem salarial exige dia civil real e confirmação explícita', () => {
  const base = { cycleId: 'a'.repeat(64), uid: 'uid', employeeId: 'employee', receiptVersionId: 'b'.repeat(64),
    receiptHash: 'c'.repeat(64), approvedStatementHash: 'd'.repeat(64), provisionId: 'provision',
    expectedCycleRevision: 1, operationId: 'f3151519-9f90-489c-946c-40a2f26d5a5d',
    scheduledForConfirmed: true, scheduledFor: '2026-12-10' };
  assert.equal(payrollFinanceHandoffSchema.safeParse(base).success, true);
  for (const scheduledFor of ['2026-12-00', '2026-02-31', '2026-11-31', '2026-13-01']) {
    assert.equal(payrollFinanceHandoffSchema.safeParse({ ...base, scheduledFor }).success, false, scheduledFor);
  }
  assert.equal(payrollFinanceHandoffSchema.safeParse({ ...base, scheduledForConfirmed: false }).success, false);
});

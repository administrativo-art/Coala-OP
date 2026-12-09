import assert from 'node:assert/strict';
import { test } from 'node:test';

import { closeBlockers, monthTotals, openRequestCount, unconfirmedAbsenceCount } from '@/features/dp/time-adjustments/closure-check-model';

const line = (nature: string, minutes: number, extra: object = {}) => ({ line: { nature, minutes, ...extra } as never });

test('totais separam extra do mês, banco pago, desconto e movimentos do banco', () => {
  const totals = monthTotals([line('payroll_overtime', 60, { ratePercent: 50 }), line('payroll_overtime', 30, { reason: 'credit_expired' }),
    line('payroll_discount', 15), line('bank_credit', 20), line('bank_debit', 45), line('review', 5)]);
  assert.deepEqual(totals, { payrollByRate: [[50, 60]], payrollOvertime: 60, bankPaid: 30, discount: 15, credit: 20, debit: 45, review: 5 });
});

test('travas contam só os dias da organização', () => {
  const person = { uid: 'a', name: 'A', shiftSwaps: [{ status: 'pending', date: '2026-11-20' }],
    adjustments: [{ status: 'in_review', workDate: '2026-11-02' }, { status: 'approved', workDate: '2026-11-03' }],
    absences: [{ status: 'submitted', startDate: '2026-11-02', endDate: '2026-11-02' }, { status: 'approved', automatic: true, approval: 'automatic_timeout', startDate: '2026-11-21' }] } as never;
  assert.equal(openRequestCount(person), 3);
  assert.equal(openRequestCount(person, new Set(['2026-11-02'])), 2);
  assert.equal(unconfirmedAbsenceCount(person), 1);
  assert.equal(unconfirmedAbsenceCount(person, new Set(['2026-11-02'])), 0);
  assert.deepEqual(closeBlockers({ returned: 0, requests: 0, absences: 0, overtime: 0 }), []);
  assert.equal(closeBlockers({ returned: 1, requests: 2, absences: 1, overtime: 1 }).length, 4);
});

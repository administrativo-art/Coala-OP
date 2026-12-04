import assert from 'node:assert/strict';
import test from 'node:test';
import type { BankLine } from '../../src/features/dp/time-bank/core';
import { buildPayrollRubrics, equivalentMinutes } from '../../src/features/service-portal/payroll-rubrics';

const day = (date: string, unjustifiedAbsence = false, nightMinutes = 0) => ({ date, unjustifiedAbsence, nightMinutes });
const line = (date: string, value: BankLine) => ({ date, line: value });

test('hora extra vai com o adicional incluído, uma linha por percentual, com a natureza 1003', () => {
  const rubrics = buildPayrollRubrics({ days: [], lines: [
    line('2026-12-01', { nature: 'payroll_overtime', minutes: 30, reason: 'worked_more', ratePercent: 50 }),
    line('2026-12-02', { nature: 'payroll_overtime', minutes: 30, reason: 'worked_more', ratePercent: 50 }),
    line('2026-12-06', { nature: 'payroll_overtime', minutes: 60, reason: 'sunday_work', ratePercent: 100 }),
    line('2026-12-07', { nature: 'bank_credit', minutes: 45, reason: 'worked_more', ratePercent: 50 }),
  ] });
  assert.deepEqual(rubrics.map((item) => [item.item, item.nature, item.minutes, item.ratePercent, item.launchMinutes, item.additional]), [
    ['overtime', '1003', 60, 50, 90, 'included'], ['overtime', '1003', 60, 100, 120, 'included'],
  ]);
  assert.deepEqual(rubrics[0].dates, ['2026-12-01', '2026-12-02']);
  assert.equal(rubrics[0].explanation, '1h00 apurada(s) × 1,5 (hora normal + adicional de 50%) = 1h30. Se a rubrica aplicar o percentual, use 1h00 apurada(s). O adicional já está incluído nas 1h30 equivalentes, para rubrica sem novo acréscimo.');
});

test('a fração de minuto sobe uma vez por linha e a explicação avisa', () => {
  assert.equal(equivalentMinutes(7, 50), 11);
  assert.equal(equivalentMinutes(60, 50), 90);
  assert.equal(equivalentMinutes(100, 10), 110);
  assert.equal(equivalentMinutes(0, 100), 0);
  const [rubric] = buildPayrollRubrics({ days: [], lines: [
    line('2026-12-01', { nature: 'payroll_overtime', minutes: 3, reason: 'worked_more', ratePercent: 50 }),
    line('2026-12-02', { nature: 'payroll_overtime', minutes: 3, reason: 'worked_more', ratePercent: 50 }),
    line('2026-12-03', { nature: 'payroll_overtime', minutes: 1, reason: 'worked_more', ratePercent: 50 }),
  ] });
  assert.equal(rubric.launchMinutes, 11);
  assert.match(rubric.explanation, /arredondada para cima/);
});

test('intervalo não concedido fica em linha própria com natureza 1006', () => {
  const rubrics = buildPayrollRubrics({ days: [], lines: [
    line('2026-12-01', { nature: 'payroll_indemnity', minutes: 60, reason: 'break_suppressed', ratePercent: 50 }),
    line('2026-12-01', { nature: 'payroll_overtime', minutes: 60, reason: 'worked_more', ratePercent: 50 }),
  ] });
  assert.deepEqual(rubrics.map((item) => [item.item, item.nature, item.launchMinutes]), [['overtime', '1003', 90], ['break_indemnity', '1006', 90]]);
});

test('banco pago, vencido, noturno e descontos não recebem adicional', () => {
  const rubrics = buildPayrollRubrics({ days: [day('2026-12-01', true), day('2026-12-02', false, 20), day('2026-12-03', false, 10)], lines: [
    line('2026-12-01', { nature: 'payroll_discount', minutes: 480, reason: 'absence_unexcused' }),
    line('2026-12-04', { nature: 'payroll_discount', minutes: 60, reason: 'absence_unexcused' }),
    line('2026-12-28', { nature: 'payroll_discount', minutes: 15, reason: 'payroll_settlement' }),
    line('2026-12-29', { nature: 'payroll_overtime', minutes: 40, reason: 'payroll_settlement' }),
    line('2026-12-30', { nature: 'payroll_overtime', minutes: 30, reason: 'credit_expired' }),
  ] });
  assert.deepEqual(rubrics.map((item) => [item.item, item.nature, item.minutes, item.launchMinutes, item.additional]), [
    ['expired_credit', '1004', 30, 30, 'check'], ['bank_payroll', '1004', 40, 40, 'check'],
    ['night', '1205', 30, 30, 'not_included'], ['absence_day', '9207', 480, 480, 'discount'],
    ['absence_hours', '9209', 60, 60, 'discount'], ['settlement_discount', null, 15, 15, 'discount'],
  ]);
  assert.deepEqual(rubrics.find((item) => item.item === 'night')!.dates, ['2026-12-02', '2026-12-03']);
  // Sem faixa de origem conhecida, a linha não afirma nada sobre o adicional.
  for (const item of rubrics.filter((rubric) => rubric.additional === 'check')) {
    assert.match(item.explanation, /sem faixa de origem identificada.*não calculou o adicional/);
    assert.doesNotMatch(item.explanation, /sem adicional/i);
  }
  assert.ok(rubrics.every((item) => item.explanation && !JSON.stringify(item).includes('undefined')));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bankLinesWithMovements, buildStatement, computeBankDay, monthTotals, type BankDay, type BankManualMovement, type BankMonthRecord } from '../../src/features/dp/time-bank/core';
import { payrollReviewReason, undecidedBreakDates } from '../../src/features/dp/time-bank/payroll-readiness';
import { suggestedBreakMinutes, type BreakDecisionItem } from '../../src/features/dp/time-bank/break-decision-model';
import { buildPayrollRubrics } from '../../src/features/service-portal/payroll-rubrics';

const base = computeBankDay({ date: '2026-11-10', shift: null, markings: [], absences: [], holiday: false, policy: null });
const day: BankDay = { ...base, kind: 'workday', issues: ['BREAK_REVIEW'], lines: [{ nature: 'payroll_overtime', minutes: 10, reason: 'worked_more', ratePercent: 50 }],
  restReview: { reason: 'manual_shift', missingMinutes: 30 } };
const month: BankMonthRecord = { competence: '2026-11', closureVersion: 2, days: [day], totals: monthTotals([day]) };
const decision = (minutes: number, extra: Partial<BankManualMovement> = {}, reason: 'break_suppressed' | 'rest_suppressed' = 'break_suppressed'): BankManualMovement => ({
  id: `d-${minutes}-${reason}`, uid: 'u', date: '2026-11-10', competence: '2026-11', status: 'active', kind: 'break_decision', minutes, reason: 'Conferido com o ponto.',
  createdAt: '2026-12-01T10:00:00Z', createdBy: 'dp', sourceClosureVersion: 2,
  line: { nature: 'payroll_indemnity', minutes, reason, ratePercent: 50, decided: true }, ...extra });
const paid = (movements: BankManualMovement[]) => bankLinesWithMovements([month], movements)
  .filter((item) => item.line.nature === 'payroll_indemnity').map((item) => [item.line.reason, item.line.minutes]);

test('a decisão de pagar cria a linha; a mais nova substitui; não pagar tira a linha', () => {
  assert.deepEqual(paid([decision(40)]), [['break_suppressed', 40]]);
  const later = decision(25, { createdAt: '2026-12-02T10:00:00Z' });
  assert.deepEqual(paid([later, decision(40)]), [['break_suppressed', 25]]);
  assert.deepEqual(paid([decision(40), decision(0, { createdAt: '2026-12-02T10:00:00Z' })]), []);
  // A hora extra do dia não é tocada.
  assert.equal(bankLinesWithMovements([month], [decision(40)]).filter((item) => item.line.nature === 'payroll_overtime').length, 1);
});

test('substitui o valor calculado pelo sistema e mantém intra e inter separados', () => {
  const automatic: BankMonthRecord = { ...month, days: [{ ...day, lines: [{ nature: 'payroll_indemnity', minutes: 60, reason: 'break_suppressed', ratePercent: 50 }] }] };
  const lines = bankLinesWithMovements([automatic], [decision(20), decision(30, {}, 'rest_suppressed')]);
  assert.deepEqual(lines.map((item) => [item.line.reason, item.line.minutes]).sort(), [['break_suppressed', 20], ['rest_suppressed', 30]]);
  const rubrics = buildPayrollRubrics({ days: [], lines });
  assert.deepEqual(rubrics.map((item) => [item.item, item.minutes, item.launchMinutes]), [['break_indemnity', 20, 30], ['rest_indemnity', 30, 45]]);
  assert.match(rubrics[0].explanation, /10\/11: quantidade definida pelo DP \(0h20\)/);
});

test('decisão de outra versão do fechamento ou estornada não vale', () => {
  for (const movement of [decision(40, { sourceClosureVersion: 1 }), decision(40, { status: 'reversed' })]) {
    assert.deepEqual(paid([movement]), []);
    assert.deepEqual(undecidedBreakDates(month, [movement], ['2026-11-10']), ['2026-11-10']);
    assert.match(payrollReviewReason(month, [movement]) ?? '', /intervalo intrajornada a decidir/);
  }
});

test('a decisão da intrajornada destrava, inclusive não pagar; a do descanso só tira o aviso', () => {
  assert.deepEqual(undecidedBreakDates(month, [decision(0)], ['2026-11-10']), []);
  assert.equal(payrollReviewReason(month, [decision(0)]), null);
  assert.deepEqual(undecidedBreakDates(month, [decision(30, {}, 'rest_suppressed')], ['2026-11-10']), ['2026-11-10']);
  const statement = (movements: BankManualMovement[]) => buildStatement({ period: null, today: '2026-12-05', months: [month], missing: [], openingMinutes: 0, movements,
    timeBank: { allowNegativeBalance: true } });
  assert.equal(statement([]).restReviews?.length, 1);
  assert.equal(statement([decision(0, {}, 'rest_suppressed')]).restReviews, undefined);
  assert.equal(statement([decision(40)]).balanceMinutes, statement([]).balanceMinutes);
});

test('o tempo sugerido segue a decisão, o cálculo e as pausas, nesta ordem', () => {
  const item: BreakDecisionItem = { date: '2026-11-10', restKind: 'intrajornada', required: true, systemMinutes: null, restReview: null,
    breakInfo: { plannedMinutes: 60, pauses: [20] }, decision: null };
  assert.equal(suggestedBreakMinutes(item), 40);
  assert.equal(suggestedBreakMinutes({ ...item, systemMinutes: 60 }), 60);
  assert.equal(suggestedBreakMinutes({ ...item, systemMinutes: 60, decision: { id: 'd', minutes: 15, reason: 'x', at: 'y' } }), 15);
  assert.equal(suggestedBreakMinutes({ ...item, breakInfo: { plannedMinutes: null, pauses: [] } }), null);
});

test('intervalo calculado dispensa confirmação quando só o fechamento marcou a data', () => {
  const calculated: BankDay = { ...day, issues: [], lines: [{ nature: 'payroll_indemnity', minutes: 42, reason: 'break_suppressed' }] };
  assert.deepEqual(undecidedBreakDates({ ...month, days: [calculated] }, [], [day.date]), []);
  assert.deepEqual(undecidedBreakDates({ ...month, days: [{ ...calculated, issues: ['BREAK_REVIEW'] }] }, [], [day.date]), [day.date]);
});

test('versão antiga com intervalo cumprido dispensa decisão e conserva dias inconclusivos', () => {
  const regular: BankDay = { ...day, issues: [], policy: { id: 'p', version: 1 }, deltaMinutes: -70,
    workedMinutes: 370, breakInfo: { plannedMinutes: 15, pauses: [15] } };
  const pending = (value: BankDay) => undecidedBreakDates({ ...month, days: [value] }, [], [value.date]);
  assert.deepEqual(pending(regular), []);
  assert.deepEqual(pending({ ...regular, workedMinutes: 361 }), []);
  assert.deepEqual(pending({ ...regular, workedMinutes: 386 }), [day.date]);
  assert.deepEqual(pending({ ...regular, issues: ['BREAK_REVIEW'] }), [day.date]);
  assert.deepEqual(pending({ ...regular, breakInfo: undefined }), [day.date]);
});

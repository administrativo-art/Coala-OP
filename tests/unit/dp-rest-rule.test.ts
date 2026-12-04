import assert from 'node:assert/strict';
import { test } from 'node:test';

import { computeBankDay, monthTotals, type BankDayInput, type BankShift } from '../../src/features/dp/time-bank/core';
import { applyRestRule, missingRestMinutes, type PreviousDaySpan } from '../../src/features/dp/time-bank/rest';
import { buildPayrollRubrics } from '../../src/features/service-portal/payroll-rubrics';

const at = (date: string, time: string) => `${date}T${time}:00-0300`;
const shift: BankShift = { type: 'work', startTime: '07:00', endTime: '13:00', overnight: false, plannedMinutes: 360, referenceMinutes: 360,
  toleranceMinutes: 0, journeyId: 'j' };
const day = (date: string, times: string[], extra: Partial<BankShift> = {}, input: Partial<BankDayInput> = {}) => computeBankDay({
  date, shift: { ...shift, ...extra }, markings: times.map((time) => at(date, time)), absences: [], holiday: false, policy: null, ...input });
const rest = (days: ReturnType<typeof day>[], previousDay: PreviousDaySpan = null, from: string | null = '2026-12-01') =>
  applyRestRule(days, { from, previousDay });
const paid = (result: ReturnType<typeof day>[]) => result.flatMap((item) => item.lines
  .filter((line) => line.reason === 'rest_suppressed').map((line) => [item.date, line.minutes, line.ratePercent, line.nature]));
const late = day('2026-12-02', ['16:00', '22:00']);

test('desligada, a regra não lança nem avisa nada', () => {
  const days = [late, day('2026-12-03', ['07:00', '13:00'])];
  assert.deepEqual(rest(days, null, null), days);
});

test('11h exatas não pagam; 10h30 de descanso pagam 30 min a 50% no dia em que o intervalo termina', () => {
  assert.deepEqual(paid(rest([late, day('2026-12-03', ['09:00', '13:00'])])), []);
  assert.deepEqual(paid(rest([late, day('2026-12-03', ['08:30', '13:00'])])), [['2026-12-03', 30, 50, 'payroll_indemnity']]);
  assert.equal(missingRestMinutes(at('2026-12-02', '22:00'), at('2026-12-03', '08:59')), 1);
});

test('usa a última batida do dia anterior e a primeira do dia; folga no meio não conta', () => {
  const split = day('2026-12-02', ['10:00', '14:00', '18:00', '23:00']);
  assert.deepEqual(paid(rest([split, day('2026-12-03', ['06:00', '12:00'])])), [['2026-12-03', 240, 50, 'payroll_indemnity']]);
  assert.deepEqual(paid(rest([late, day('2026-12-04', ['00:30', '06:30'])])), []);
});

test('só vale a partir da data de início, mesmo que o intervalo comece antes dela', () => {
  const days = [late, day('2026-12-03', ['07:00', '13:00']), day('2026-12-04', ['07:00', '13:00'])];
  assert.deepEqual(paid(rest(days, null, '2026-12-04')), []);
  assert.equal(paid(rest(days, null, '2026-12-03')).length, 1);
});

test('virada do mês: compara com o último dia do mês anterior já apurado', () => {
  const first = day('2026-12-01', ['07:00', '13:00']);
  const span = { first: at('2026-11-30', '16:00'), last: at('2026-11-30', '22:00') };
  assert.deepEqual(paid(rest([first], span)), [['2026-12-01', 120, 50, 'payroll_indemnity']]);
  assert.deepEqual(paid(rest([first], null)), []);
  assert.equal(rest([first], null)[0].restReview, undefined);
});

test('sem a apuração do mês anterior, avisa só quando o descanso poderia ter sido curto', () => {
  assert.deepEqual(rest([day('2026-12-01', ['07:00', '13:00'])], 'unavailable')[0].restReview, { reason: 'previous_unavailable' });
  assert.deepEqual(rest([day('2026-12-01', ['10:59', '13:00'])], 'unavailable')[0].restReview, { reason: 'previous_unavailable' });
  assert.equal(rest([day('2026-12-01', ['11:00', '17:00'])], 'unavailable')[0].restReview, undefined);
});

test('dia duvidoso não paga sozinho e não vira problema que bloqueie', () => {
  const next = day('2026-12-03', ['07:00', '13:00']);
  const cases = [
    [day('2026-12-02', ['16:00', '20:00', '22:00']), 'odd_markings'],
    [day('2026-12-02', ['16:00', '22:00'], { manual: true }), 'manual_shift'],
    [day('2026-12-02', ['16:00', '22:00'], { overnight: true }), 'night_shift'],
  ] as const;
  // O próprio dia sem par já está em conferência no ponto e pode estar em andamento: sem aviso e sem pagamento.
  const open = rest([late, day('2026-12-03', ['07:00'])])[1];
  assert.deepEqual([paid([open]), open.restReview], [[], undefined]);
  for (const [previous, reason] of cases) {
    const [, result] = rest([previous, next]);
    assert.deepEqual(paid([result]), []);
    assert.deepEqual(result.restReview, { reason, missingMinutes: 120 });
    assert.deepEqual(result.issues, next.issues);
    assert.deepEqual(result.lines, next.lines);
  }
  // Pelas batidas há 11h ou mais: não há o que avisar.
  assert.equal(rest([cases[1][0], day('2026-12-03', ['09:00', '13:00'])])[1].restReview, undefined);
});

test('intra e inter no mesmo dia ficam em totais e linhas separados', () => {
  const base = day('2026-12-03', ['07:00', '13:00']);
  const withBreak = { ...base, lines: [...base.lines, { nature: 'payroll_indemnity' as const, minutes: 60, reason: 'break_suppressed' as const, ratePercent: 50 }] };
  const result = rest([late, withBreak]);
  const totals = monthTotals(result);
  assert.deepEqual([totals.indemnity, totals.restIndemnity], [60, 120]);
  const rubrics = buildPayrollRubrics({ days: [], lines: result.flatMap((item) => item.lines.map((line) => ({ date: item.date, line })))
    .filter((item) => item.line.nature === 'payroll_indemnity') });
  assert.deepEqual(rubrics.map((item) => [item.item, item.nature, item.minutes, item.launchMinutes]),
    [['break_indemnity', '1006', 60, 90], ['rest_indemnity', '1006', 120, 180]]);
  assert.match(rubrics[1].explanation, /03\/12: saída 22:00 de 02\/12 e entrada 07:00 de 03\/12: descanso de 9h00, faltou 2h00 para 11h\. 2h00 apurada\(s\) × 1,5 .* = 3h00\. Se a rubrica aplicar o percentual, use 2h00 apurada\(s\)\. O adicional já está incluído/);
});

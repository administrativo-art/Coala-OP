import assert from 'node:assert/strict';
import { test } from 'node:test';

import { computeBankDay, type BankDayInput, type BankPolicy, type BankShift } from '../../src/features/dp/time-bank/core';
import { consideredMarkings, reducedNightMinutes } from '../../src/features/dp/time-bank/night-hour';
import { buildPayrollRubrics } from '../../src/features/service-portal/payroll-rubrics';

const at = (time: string) => `2026-12-02T${time}:00-0300`;
const shift: BankShift = { type: 'work', startTime: '16:00', endTime: '22:00', overnight: false, plannedMinutes: 360, referenceMinutes: 360, toleranceMinutes: 0, journeyId: 'j' };
const policy = (destination: 'payroll' | 'time_bank'): BankPolicy => ({ id: 'p', version: 1, timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review' },
  categories: [{ id: 'c', name: 'Extra', trigger: 'workday', ratePercent: 50, destination, requiresApproval: false, ...(destination === 'time_bank' ? { bankCreditFactor: 1 } : {}) }] });
const compute = (times: string[], extra: Partial<BankDayInput> = {}) => computeBankDay({ date: '2026-12-02', shift, markings: times.map(at), absences: [], holiday: false,
  policy: policy('payroll'), reducedNight: true, ...extra });
const rubrics = (result: ReturnType<typeof compute>) => buildPayrollRubrics({ lines: result.lines.map((line) => ({ date: result.date, line })),
  days: [{ date: result.date, unjustifiedAbsence: false, nightMinutes: result.nightMinutes, nightSplit: result.nightSplit }] })
  .map((item) => [item.item, item.nature, item.minutes, item.launchMinutes, item.additional, item.baseRatePercent ?? null]);

test('7h reais à noite contam como 8h exatas; 1h real conta como 1h09', () => {
  assert.equal(reducedNightMinutes(420), 480);
  assert.equal(reducedNightMinutes(60), 69);
});

test('desligada, o dia é calculado como antes; ligada, o tempo real não muda', () => {
  const off = compute(['16:00', '23:00'], { reducedNight: false });
  assert.deepEqual([off.workedMinutes, off.deltaMinutes, off.nightSplit, off.nightBonusMinutes], [420, 60, undefined, undefined]);
  const on = compute(['16:00', '23:00']);
  assert.deepEqual([on.workedMinutes, on.nightMinutes, on.nightBonusMinutes, on.consideredMinutes, on.deltaMinutes], [420, 60, 9, 429, 69]);
});

test('1h extra à noite paga na folha: 1003 sobre o tempo convertido e 1205 com o adicional da extra na base', () => {
  const day = compute(['16:00', '23:00']);
  assert.deepEqual(day.nightSplit, { normal: 0, overtime: 69 });
  assert.deepEqual(rubrics(day), [['overtime', '1003', 69, 104, 'included', null], ['night_overtime', '1205', 69, 104, 'not_included', 50]]);
});

test('a mesma hora no banco credita 1h09 e o noturno vai só convertido', () => {
  const day = compute(['16:00', '23:00'], { policy: policy('time_bank') });
  assert.deepEqual(day.lines.map((line) => [line.nature, line.minutes]), [['bank_credit', 69]]);
  assert.deepEqual(rubrics(day), [['night', '1205', 69, 69, 'not_included', null]]);
});

test('noturno no começo do dia e extra no fim: nada do noturno é hora extra', () => {
  const day = compute(['04:00', '05:00', '16:00', '23:00'].slice(0, 2).concat(['06:00', '12:00']), { shift: { ...shift, startTime: '04:00', endTime: '11:00', referenceMinutes: 360 } });
  assert.deepEqual(day.nightSplit, { normal: 69, overtime: 0 });
  assert.deepEqual(rubrics(day).filter((item) => item[1] === '1205'), [['night', '1205', 69, 69, 'not_included', null]]);
});

test('parte noturna dentro da jornada sai separada da parte em hora extra', () => {
  const day = compute(['16:00', '23:30'], { shift: { ...shift, startTime: '17:00', endTime: '23:00' } });
  assert.equal(day.nightSplit!.normal + day.nightSplit!.overtime, reducedNightMinutes(90));
  assert.ok(day.nightSplit!.overtime > 0);
});

test('hora extra repartida entre folha e banco deixa a base para o contador conferir', () => {
  const day = compute(['16:00', '23:00']);
  const mixed = { ...day, lines: [{ ...day.lines[0], minutes: 30 }, { nature: 'bank_credit' as const, minutes: 39, reason: 'worked_more' as const, ratePercent: 50, factor: 1 }] };
  assert.deepEqual(rubrics(mixed).filter((item) => item[1] === '1205'), [['night_overtime', '1205', 69, 69, 'check', null]]);
});

test('na folga, todo o tempo noturno convertido entra como trabalho a mais', () => {
  const day = compute(['22:00', '23:00'], { shift: { ...shift, type: 'day_off' }, policy: { ...policy('payroll'),
    categories: [{ id: 'r', name: 'Folga', trigger: 'rest_day', ratePercent: 100, destination: 'payroll', requiresApproval: false }] } });
  assert.deepEqual([day.deltaMinutes, day.nightSplit], [69, { normal: 0, overtime: 69 }]);
  assert.deepEqual(rubrics(day), [['overtime', '1003', 69, 138, 'included', null], ['night_overtime', '1205', 69, 138, 'not_included', 100]]);
});

test('sair ou chegar dentro da tolerância em período noturno não gera débito nem extra', () => {
  // Carga em horas legais: 16:00 às 23:00 sem pausa = 420 reais + 9 da hora reduzida.
  const tolerant: BankShift = { ...shift, startTime: '16:00', endTime: '23:00', plannedMinutes: 420, referenceMinutes: 429, toleranceMinutes: 10 };
  for (const exit of ['22:56', '22:57', '22:58', '22:59', '23:00', '23:03', '23:05']) {
    const result = compute(['16:00', exit], { shift: tolerant });
    assert.deepEqual([exit, result.deltaMinutes, result.lines], [exit, 0, []]);
    assert.deepEqual(result.nightSplit, { normal: 69, overtime: 0 });
  }
  const lateEntry = compute(['22:04', '23:00'], { shift: { ...tolerant, startTime: '22:00', plannedMinutes: 60, referenceMinutes: 69 } });
  assert.deepEqual([lateEntry.deltaMinutes, lateEntry.nightMinutes], [0, 56]);
  // Fora da tolerância tudo conta, pelo tempo realmente trabalhado.
  assert.ok(compute(['16:00', '22:40'], { shift: tolerant }).deltaMinutes! < 0);
});

test('o noturno da hora extra nunca passa da própria extra e a fração sobe', () => {
  assert.equal(reducedNightMinutes(3), 4);
  const day = compute(['16:00', '23:00'], { shift: { ...shift, referenceMinutes: 424 } });
  assert.equal(day.deltaMinutes, 5);
  assert.deepEqual(day.nightSplit, { normal: 64, overtime: 5 });
});

test('a ponta ajustada pela tolerância nunca atravessa a batida do mesmo par', () => {
  const marks = ['16:00', '21:00', '22:02', '22:04'].map(at);
  assert.deepEqual(consideredMarkings(marks, { late: 4 }).map((value) => value.slice(11, 16)), ['16:00', '21:00', '22:02', '22:02']);
  assert.deepEqual(consideredMarkings(['07:00', '07:02', '12:00', '13:00'].map(at), { early: 5 }).map((value) => value.slice(11, 16)), ['07:02', '07:02', '12:00', '13:00']);
});

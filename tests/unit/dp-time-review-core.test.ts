import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { canMarkReviewed, dailyNoticeBody, DP_REVIEW_REASONS, resolutionOf } from '../../src/features/dp/time-review/core';
import { dayErrors, isMisclassified, pendingDays, todayErrors } from '../../src/features/dp/time-review/pending-days';
import type { DayView } from '../../src/features/dp/rep-p/day-model';

const punches = (...list: Array<[string, string?]>) => list.map(([time, purpose]) => ({ markedAt: `2026-11-24T${time}:00-03:00`,
  classification: purpose ? { purpose, source: 'declared', status: 'applied' } : null })) as unknown as DayView['markings'];
const work = { type: 'work', startTime: '08:00', endTime: '14:00' };

const dayOf = (over: Record<string, unknown> = {}) =>
  ({ incidents: [], absence: null, shift: null, markings: [], breakMinutes: null, workedMinutes: 0, ...over }) as unknown as DayView;

describe('Revisão antecipada do ponto', () => {
  it('só três erros contam: ímpar, sem batidas e tipo errado', () => {
    assert.deepEqual(dayErrors(dayOf({ incidents: ['late_exit', 'short_break', 'long_break', 'coverage_early_exit', 'other_unit'] })), []);
    assert.deepEqual(dayErrors(dayOf({ incidents: ['missing'] })), ['missing']);
    assert.deepEqual(dayErrors(dayOf({ incidents: ['odd', 'late_exit'] })), ['odd']);
    assert.equal(isMisclassified(punches(['08:00', 'journey_start'], ['14:00', 'journey_end'])), false);
    assert.equal(isMisclassified(punches(['08:00', 'journey_start'], ['11:00', 'break_start'], ['11:15', 'break_end'], ['14:00', 'journey_end'])), false);
    assert.equal(isMisclassified(punches(['08:00', 'journey_start'], ['14:00', 'journey_start'])), true);
    assert.equal(isMisclassified(punches(['08:00'], ['14:00'])), false, 'sem classificação não é erro');
    assert.deepEqual(dayErrors(dayOf({ markings: punches(['08:00', 'break_start'], ['14:00', 'journey_end']) })), ['misclassified']);
  });

  it('a jornada de hoje é sinalizada assim que termina', () => {
    const open = dayOf({ shift: work });
    assert.deepEqual(todayErrors(open, 14 * 60 + 30), [], 'ainda dentro da folga depois do fim previsto');
    assert.deepEqual(todayErrors(open, 15 * 60), ['missing']);
    assert.deepEqual(todayErrors(dayOf({ shift: work, markings: punches(['08:00', 'journey_start']) }), 9 * 60), []);
    assert.deepEqual(todayErrors(dayOf({ shift: work, markings: punches(['08:00', 'journey_start'], ['12:00', 'break_start'], ['14:00', 'journey_end']) }), 14 * 60), ['odd']);
  });

  it('pendências acumulam e só saem quando tratadas; falta automática não trata', () => {
    const days = [dayOf({ date: '2026-11-20', incidents: ['odd'] }), dayOf({ date: '2026-11-21', incidents: ['missing'] }),
      dayOf({ date: '2026-11-23', incidents: ['odd'] }), dayOf({ date: '2026-11-24', shift: work })];
    const found = pendingDays({ days, today: '2026-11-25', nowMinutes: 600, adjustments: [{ workDate: '2026-11-20', status: 'rejected' },
      { workDate: '2026-11-23', status: 'in_review' }], automaticAbsences: ['2026-11-24'] });
    assert.deepEqual(found.map((item) => [item.day.date, item.reasons]), [['2026-11-20', ['odd']], ['2026-11-21', ['missing']], ['2026-11-24', ['missing']]]);
    const wrong = dayOf({ date: '2026-11-20', markings: punches(['08:00', 'break_start'], ['14:00', 'journey_end']) });
    assert.equal(pendingDays({ days: [wrong], today: '2026-11-25', nowMinutes: 0, adjustments: [], classificationInReview: new Set(['2026-11-20']) }).length, 0);
  });

  it('resolve com ajuste em análise ou aprovado, com ausência, ou (só da rotina) quando o erro sumiu', () => {
    const clean = dayOf();
    assert.equal(resolutionOf({ origin: 'system' }, clean, []), 'incident_cleared');
    assert.equal(resolutionOf({ origin: 'dp' }, clean, []), null, 'pedido do DP espera a colaboradora');
    assert.equal(resolutionOf({ origin: 'dp' }, clean, ['rejected', 'in_review']), 'adjustment');
    assert.equal(resolutionOf({ origin: 'system' }, dayOf({ incidents: ['odd'], absence: { id: 'a', typeName: 'Atestado', status: 'approved', startDate: '', endDate: '' } }), []), 'absence');
    assert.equal(resolutionOf({ origin: 'system' }, dayOf({ incidents: ['odd'] }), ['rejected']), null);
  });

  it('"Revisei este dia" não vale para dia com um dos três erros', () => {
    assert.equal(canMarkReviewed({ incidents: ['odd'], markings: [] }), false);
    assert.equal(canMarkReviewed({ incidents: ['missing'], markings: [] }), false);
    assert.equal(canMarkReviewed({ incidents: ['short_break'], markings: [] }), true);
  });

  it('textos: informativos; dia sem batidas cita o prazo da falta automática, inclusive vencido', () => {
    assert.equal(dailyNoticeBody([{ date: '2026-11-24', incidents: ['missing'], automaticAbsence: { dueAt: '2026-11-26T00:00:00.000Z', expired: false } }]),
      'Não há batidas em 24/11. Se houve motivo, a ausência ou o ajuste pode ser registrado até 25/11/2026, 21:00; depois disso a falta é registrada.');
    assert.match(dailyNoticeBody([{ date: '2026-11-24', incidents: ['missing'], automaticAbsence: { dueAt: '2026-11-25T00:00:00.000Z', expired: true } }]),
      /prazo para justificar já passou/);
    assert.equal(dailyNoticeBody([{ date: '2026-11-24', incidents: ['odd'] }]),
      'Há um dia para revisar no Registro de ponto (24/11). A revisão pode ser feita em horário de trabalho.');
  });

  it('motivos do DP não trazem horário nem valor', () => {
    for (const label of Object.values(DP_REVIEW_REASONS)) assert.doesNotMatch(label, /\d/);
  });
});

describe('Prazo único da falta automática', () => {
  it('usa o maior prazo entre os turnos; flexível sem janela vale o dia inteiro; turno noturno vence no dia seguinte', async () => {
    const { automaticAbsenceDayDeadline } = await import('../../src/features/dp/time-adjustments/automatic-absence-core');
    const split = automaticAbsenceDayDeadline('2026-11-24', [
      { startTime: '07:00', endTime: '09:30', overnight: false, windowless: false },
      { startTime: '10:00', endTime: '16:30', overnight: false, windowless: false },
    ], 'America/Fortaleza');
    assert.equal(split?.dueAt, '2026-11-25T19:30:00.000Z');
    const night = automaticAbsenceDayDeadline('2026-11-24', [{ startTime: '22:00', endTime: '02:00', overnight: true, windowless: false }], 'America/Fortaleza');
    assert.equal(night?.dueAt, '2026-11-26T05:00:00.000Z');
    const flexible = automaticAbsenceDayDeadline('2026-11-24', [{ startTime: '', endTime: '', overnight: false, windowless: true }], 'America/Fortaleza');
    assert.equal(flexible?.dueAt, '2026-11-26T02:59:00.000Z');
    assert.equal(automaticAbsenceDayDeadline('2026-11-24', [], 'America/Fortaleza'), null);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildDayView, type DayShift } from '../../src/features/dp/rep-p/day-model';

// Líder na Política de jornada de cobertura: turno de 6h (09:00–15:15, 15 min), carga da jornada 8h, tolerância 5.
const coverage: DayShift = { type: 'work', startTime: '09:00', endTime: '15:15', shiftName: 'CS - 01 AT | Manhã', unitName: 'Tirirical',
  breakType: 'fixed', breakStart: '12:00', breakEnd: '12:15', breakDurationMinutes: 15, breakWindowStart: null, breakWindowEnd: null,
  expectedPunches: 4, toleranceMinutes: 5, unitId: 'u', coverage: true, referenceMinutes: 480 };
const attendant: DayShift = { ...coverage, coverage: undefined };
const day = (shift: DayShift, ...times: string[]) => buildDayView({ date: '2026-12-01', today: '2026-12-02', shift, absences: [],
  markings: times.map((time, index) => ({ receiptId: `r${index}`, markedAt: `2026-12-01T${time}:00-0300`, nsr: index + 1,
    executionUnitId: 'u', receiptStatus: 'available' as const })) });

describe('Política de jornada de cobertura no dia', () => {
  it('cumpriu só as 6h do turno: nada a revisar, mas o saldo do dia é contra a carga (−2h), como no banco', () => {
    const result = day(coverage, '09:00', '12:00', '12:15', '15:15');
    assert.deepEqual(result.incidents, []);
    assert.equal(result.balanceMinutes, -120);
    assert.equal(result.extendUntil, '18:00');
  });

  it('estendeu até completar 8h com 1h de intervalo: sem "Saída após o previsto" e sem saldo no dia', () => {
    const result = day(coverage, '09:00', '12:00', '13:00', '18:00');
    assert.equal(result.workedMinutes, 480);
    assert.deepEqual(result.incidents, []);
    assert.equal(result.balanceMinutes, 0);
    assert.equal(result.deviation, null);
  });

  it('a tolerância é líquida no dia: 8h03 não tem saldo; 8h06 vira +6 (conta inteiro) e nunca é "saída após o previsto"', () => {
    assert.equal(day(coverage, '09:00', '12:00', '13:00', '18:03').balanceMinutes, 0);
    const over = day(coverage, '09:00', '12:00', '13:00', '18:06');
    assert.deepEqual(over.incidents, []);
    assert.equal(over.balanceMinutes, 6);
    assert.equal(over.deviation, null);
  });

  it('6h04 com 15 min de intervalo está dentro da tolerância do dia: sem alerta de intervalo', () => {
    const result = day(coverage, '09:00', '12:00', '12:15', '15:19');
    assert.equal(result.workedMinutes, 364);
    assert.deepEqual(result.incidents, []);
    assert.equal(result.expectedBreakMinutes, 15);
  });

  it('6h11 passa do limite de 6h mais a tolerância: o intervalo mínimo vira 1h', () => {
    const result = day(coverage, '09:00', '12:00', '12:15', '15:26');
    assert.ok(result.incidents.includes('short_break'));
    assert.equal(result.expectedBreakMinutes, 60);
  });

  it('passou de 6h com intervalo menor que 1h: intervalo insuficiente (grave)', () => {
    const result = day(coverage, '09:00', '12:00', '12:15', '17:00');
    assert.ok(result.incidents.includes('short_break'));
    assert.equal(result.expectedBreakMinutes, 60);
  });

  it('sem fracionamento no turno, a 1h precisa ser uma pausa só; com fracionamento, a soma vale', () => {
    const split = ['09:00', '12:00', '12:15', '15:00', '15:45', '18:00'];
    assert.ok(day(coverage, ...split).incidents.includes('short_break'));
    assert.ok(!day({ ...coverage, breakSplit: 'multiple' }, ...split).incidents.includes('short_break'));
  });

  it('intervalo de 1h05 acima de 6h: maior que o previsto (sem tolerância no intervalo)', () => {
    assert.deepEqual(day(coverage, '09:00', '12:00', '13:05', '17:30').incidents, ['long_break']);
  });

  it('sem horário fixo: sair antes do fim do turno não gera alerta; vira só saldo contra a carga', () => {
    const result = day(coverage, '09:00', '12:00', '12:15', '14:30');
    assert.deepEqual(result.incidents, []);
    assert.equal(result.deviation, null);
    assert.equal(result.balanceMinutes, -165);
  });

  it('sem horário fixo: chegar depois do início do turno não gera "entrada após o previsto"', () => {
    const result = day(coverage, '10:17', '14:23', '14:38', '16:33');
    assert.deepEqual(result.incidents, []);
    assert.equal(result.deviation, null);
  });

  it('quem está na cobertura bate onde estiver: batida em outra unidade não gera ocorrência; fora dela continua', () => {
    const at = (shift: DayShift, unit: string) => buildDayView({ date: '2026-12-01', today: '2026-12-02', shift, absences: [],
      markings: ['09:00', '12:00', '13:00', '18:00'].map((time, index) => ({ receiptId: `r${index}`, markedAt: `2026-12-01T${time}:00-0300`, nsr: index + 1,
        executionUnitId: unit, receiptStatus: 'available' as const })) });
    assert.ok(!at(coverage, 'outra').incidents.includes('other_unit'));
    assert.ok(at(attendant, 'outra').incidents.includes('other_unit'));
  });

  it('dia manual prevalece: com segmentos manuais a cobertura não se aplica', () => {
    const manual = { ...coverage, manualOrder: 1, manualMode: 'fixed' as const };
    const result = buildDayView({ date: '2026-12-01', today: '2026-12-02', shift: coverage, shifts: [manual], absences: [],
      markings: [] });
    assert.equal(result.extendUntil, null);
  });
});

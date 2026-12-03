import assert from 'node:assert/strict';
import test from 'node:test';

import { bankSplit, confirmationMessage, destinationLabel, monthLedger } from '../../src/features/dp/time-adjustments/bank-review-model';
import type { BankDay, BankLine, BankPolicy } from '../../src/features/dp/time-bank/core';
import { undecidedOvertime, type ReviewPolicy } from '../../src/features/dp/time-bank/overtime-decision';

const policies = [{ id: 'p', version: 1, name: 'P', validFrom: '2026-01-01', timeBank: { enabled: true }, dailyLimitMinutes: null, weeklyLimitMinutes: null,
  categories: [{ id: 'he1', name: 'HE1', trigger: 'workday', ratePercent: 50, destination: 'payroll', requiresApproval: true }] }] as unknown as ReviewPolicy[];
const lines = (...items: BankLine[]) => items.map((line, index) => ({ date: `2026-11-0${index + 1}`, line }));

test('divisão das horas: apurado antes do fator, folha, banco e sem destino por faixa', () => {
  const split = bankSplit({ policies, lines: lines(
    { nature: 'payroll_overtime', minutes: 40, reason: 'worked_more', categoryId: 'he1', ratePercent: 50 },
    { nature: 'bank_credit', minutes: 30, factor: 1.5, reason: 'worked_more', categoryId: 'he1', ratePercent: 50 },
    { nature: 'review', minutes: 10, reason: 'pending_approval', categoryId: 'he1', ratePercent: 50 },
    { nature: 'bank_debit', minutes: 14, reason: 'worked_less' },
    { nature: 'review', minutes: 60, reason: 'no_category' },
    { nature: 'payroll_indemnity', minutes: 6, reason: 'break_suppressed', categoryId: 'HEI', ratePercent: 50 }) });
  assert.deepEqual(split.map((row) => [row.label, row.worked, row.payroll, row.bank, row.open]), [
    ['HE1 · 50%', 70, 40, 30, 10],
    ['Intervalo suprimido (indenizatório)', 6, 6, 0, 0],
    ['Débito no banco (trabalhou menos)', 14, 0, 14, 0],
    ['Sem faixa definida', 60, 0, 0, 60],
  ]);
});

test('destino em palavras, com a aprovação pendente separada da conferência', () => {
  assert.equal(destinationLabel({ nature: 'review', minutes: 1, reason: 'pending_approval' }), 'Aguardando aprovação');
  assert.equal(destinationLabel({ nature: 'review', minutes: 1, reason: 'decision_outdated' }), 'Em conferência');
  assert.equal(destinationLabel({ nature: 'payroll_overtime', minutes: 1, reason: 'worked_more', ratePercent: 100 }), 'Folha · 100%');
});

test('o pedido de confirmação não escolhe nada e avisa o que segue sem destino', () => {
  const duration = (minutes: number) => `${minutes} min`;
  assert.equal(confirmationMessage({ openMinutes: 0 }, duration), 'Registrar que o banco e as extras deste mês foram revisados?');
  assert.match(confirmationMessage({ openMinutes: 30 }, duration), /30 min continuam em conferência/);
});

test('sem destino: só a extra que pede aprovação sem escolha; automática e dia isento não entram', () => {
  const policy = { id: 'p', version: 1, timeBank: { enabled: true },
    categories: [{ id: 'he1', name: 'HE1', trigger: 'workday', ratePercent: 50, destination: 'payroll', requiresApproval: true }] } as unknown as BankPolicy;
  const day = (date: string, line: BankLine, extra: Partial<BankDay> = {}) => ({ policy, day: { date, kind: 'workday', holiday: false, sunday: false,
    deltaMinutes: line.minutes, issues: [], lines: [line], policy, ...extra } as unknown as BankDay });
  const pending: BankLine = { nature: 'review', minutes: 40, reason: 'pending_approval', categoryId: 'he1', ratePercent: 50 };
  const items = [day('2026-11-03', pending), day('2026-11-04', { nature: 'payroll_overtime', minutes: 60, reason: 'holiday_work', ratePercent: 100 }, { holiday: true })];
  assert.deepEqual(undecidedOvertime(items, {}), [{ date: '2026-11-03', minutes: 40 }]);
  assert.deepEqual(undecidedOvertime(items, {}, (date) => date === '2026-11-03'), []);
  const decision = { date: '2026-11-03', sourceMinutes: 40, policy: { id: 'p', version: 1 }, reason: 'Cobertura de colega', decidedBy: 'a', decidedAt: '2026-12-01T00:00:00Z',
    parts: [{ destination: 'time_bank' as const, categoryId: 'he1', minutes: 40 }] };
  assert.deepEqual(undecidedOvertime(items, { '2026-11-03': decision }), []);
  assert.deepEqual(undecidedOvertime(items, { '2026-11-03': { ...decision, sourceMinutes: 39 } }), [{ date: '2026-11-03', minutes: 40 }], 'escolha vencida volta a pedir decisão');
  const noDestination = { ...policy, categories: [{ ...policy.categories[0], destination: 'review' }], timeBank: { enabled: false } } as unknown as BankPolicy;
  assert.deepEqual(undecidedOvertime(items.map((item) => ({ ...item, policy: noDestination })), {}), [{ date: '2026-11-03', minutes: 40 }], 'sem opção de destino também impede o fechamento');
});

test('conta do mês: trabalhadas menos jornada, depois folha e sem destino, fecha no saldo do banco sem sobra', () => {
  const day = (date: string, workedMinutes: number, referenceMinutes: number, deltaMinutes: number | null) =>
    ({ date, status: 'computed' as const, workedMinutes, plannedMinutes: referenceMinutes, referenceMinutes, deltaMinutes });
  // 184h30 trabalhadas, 183h20 de jornada; 6 min de tolerância; 7h00 de extra (5h25 folha, 0h50 sem destino, 0h45 banco) e 5h56 de débito.
  const ledger = monthLedger({ days: [day('2026-11-02', 11070, 11000, 64)], lines: [
    { date: '2026-11-02', line: { nature: 'payroll_overtime', minutes: 325, reason: 'worked_more' } },
    { date: '2026-11-02', line: { nature: 'review', minutes: 50, reason: 'pending_approval' } },
    { date: '2026-11-02', line: { nature: 'bank_credit', minutes: 45, factor: 1, reason: 'worked_more' } },
    { date: '2026-11-02', line: { nature: 'bank_debit', minutes: 356, reason: 'worked_less' } }] });
  assert.deepEqual(ledger.totals, { worked: 11070, planned: 11000, reference: 11000, extra: 420, debit: 356 });
  assert.equal(ledger.result.adjust, -6);
  assert.deepEqual(ledger.destination, { payroll: 325, open: 50, held: 0, factorBonus: 0, other: 0, bank: -311 });
});

test('conta do mês: dia sem cálculo fica fora e saldo pago do banco não vira hora extra', () => {
  const ledger = monthLedger({ days: [{ date: '2026-11-02', status: 'unresolved', workedMinutes: 300, plannedMinutes: null, referenceMinutes: null, deltaMinutes: null }],
    lines: [{ date: '2026-11-02', line: { nature: 'payroll_overtime', minutes: 60, reason: 'payroll_settlement' } }] });
  assert.equal(ledger.result.uncomputed, 1);
  assert.equal(ledger.result.worked, 0);
  assert.equal(ledger.totals.extra, 0);
  assert.equal(ledger.destination.payroll, 0);
});

test('conta do mês: banco desligado retém a falta sem virar extra, faixa em conferência é extra a decidir e folga não conta', () => {
  const ledger = monthLedger({ days: [
    { date: '2026-11-02', status: 'computed', workedMinutes: 450, plannedMinutes: 480, referenceMinutes: 480, deltaMinutes: -30 },
    { date: '2026-11-03', status: 'computed', workedMinutes: 520, plannedMinutes: 480, referenceMinutes: 480, deltaMinutes: 40 },
    { date: '2026-11-04', status: 'off', workedMinutes: 0, plannedMinutes: null, referenceMinutes: 0, deltaMinutes: null }],
  lines: [{ date: '2026-11-02', line: { nature: 'review', minutes: 30, reason: 'needs_review' } },
    { date: '2026-11-03', line: { nature: 'review', minutes: 40, reason: 'worked_more' } }] });
  assert.equal(ledger.totals.extra, 40);
  assert.equal(ledger.result.uncomputed, 0);
  assert.deepEqual(ledger.destination, { payroll: 0, open: 40, held: 30, factorBonus: 0, other: 0, bank: 0 });
});

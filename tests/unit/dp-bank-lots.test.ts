import assert from 'node:assert/strict';
import { test } from 'node:test';

import { walkBankLots } from '../../src/features/dp/time-bank/bank-lots';
import { buildStatement, type BankLine, type BankStatementLine } from '../../src/features/dp/time-bank/core';
import { buildPayrollRubrics } from '../../src/features/service-portal/payroll-rubrics';

const item = (date: string, line: BankLine): BankStatementLine => ({ date, competence: date.slice(0, 7), closureVersion: 1, line });
const credit = (date: string, minutes: number, rate?: number, factor?: number) => item(date, { nature: 'bank_credit', minutes, reason: rate === undefined ? 'manual_adjustment' : 'worked_more',
  ...(rate === undefined ? {} : { ratePercent: rate, categoryId: `he${rate}` }), ...(factor === undefined ? {} : { factor }) });
const debit = (date: string, minutes: number) => item(date, { nature: 'bank_debit', minutes, reason: 'worked_less' });
const payment = (date: string, minutes: number) => [item(date, { nature: 'bank_debit', minutes, reason: 'payroll_settlement' }),
  item(date, { nature: 'payroll_overtime', minutes, reason: 'payroll_settlement' })];
const paidLines = (lines: BankStatementLine[]) => lines.filter((entry) => entry.line.nature === 'payroll_overtime')
  .map((entry) => [entry.line.minutes, entry.line.origin?.ratePercent ?? null, entry.line.origin?.factor ?? null]);
const launched = (lines: BankStatementLine[]) => buildPayrollRubrics({ days: [], lines: lines.filter((entry) => entry.line.nature === 'payroll_overtime') })
  .map((rubric) => [rubric.item, rubric.nature, rubric.minutes, rubric.ratePercent, rubric.launchMinutes, rubric.additional]);
const expiry = (destination: 'payroll' | 'review', cutoff = '2027-12-31') => ({ days: 30, destination, cutoff });

test('sem pagamento nem validade, os lançamentos saem como entraram', () => {
  const lines = [credit('2026-11-02', 60, 50), debit('2026-11-03', 90), credit('2026-11-04', 30, 100)];
  assert.deepEqual(walkBankLots(lines, null), lines);
});

test('a hora paga leva o adicional da faixa de origem, a mais antiga primeiro, em linha separada por percentual', () => {
  const result = walkBankLots([credit('2026-11-02', 60, 50), credit('2026-11-03', 60, 100), ...payment('2026-11-20', 90)], null);
  assert.deepEqual(paidLines(result), [[60, 50, 1], [30, 100, 1]]);
  assert.deepEqual(launched(result), [['bank_payroll', '1004', 60, 50, 90, 'included'], ['bank_payroll', '1004', 30, 100, 60, 'included']]);
});

test('crédito multiplicado no banco volta ao tempo trabalhado antes do adicional: 1h30 creditada paga 1h30, nunca 2h15', () => {
  const result = walkBankLots([credit('2026-11-02', 90, 50, 1.5), ...payment('2026-11-20', 90)], null);
  assert.deepEqual(launched(result), [['bank_payroll', '1004', 90, 50, 90, 'included']]);
  assert.match(buildPayrollRubrics({ days: [], lines: result.slice(-1) })[0].explanation, /1h30 creditada\(s\) no banco correspondem a 1h00 trabalhada\(s\)\. 1h00 × 1,5 .* = 1h30/);
});

test('saldo −1h30 e depois +1h: o crédito paga a dívida e não sobra hora para vencer ou pagar', () => {
  const lines = [debit('2026-11-02', 90), credit('2026-11-03', 60, 50)];
  assert.deepEqual(walkBankLots(lines, expiry('payroll')).filter((entry) => entry.line.reason === 'credit_expired'), []);
  // Só o que passa da dívida vira hora com origem.
  const surplus = walkBankLots([debit('2026-11-02', 90), credit('2026-11-03', 120, 50)], expiry('payroll'));
  assert.deepEqual(paidLines(surplus), [[30, 50, 1]]);
});

test('vencido leva a faixa do próprio crédito; sem faixa fica para o contador conferir', () => {
  const result = walkBankLots([credit('2026-11-02', 60, 50), credit('2026-11-03', 40)], expiry('payroll'));
  assert.deepEqual(paidLines(result), [[60, 50, 1], [40, null, null]]);
  assert.deepEqual(launched(result), [['expired_credit', '1004', 40, null, 40, 'check'], ['expired_credit', '1004', 60, 50, 90, 'included']]);
  assert.deepEqual(walkBankLots([credit('2026-11-02', 60, 50)], expiry('review')).map((entry) => [entry.line.nature, entry.line.minutes]),
    [['bank_credit', 60], ['review', 60]]);
});

test('pagamento que passa dos créditos conhecidos separa a parte sem origem; compensação consome antes de pagar', () => {
  const result = walkBankLots([credit('2026-11-02', 60, 50), debit('2026-11-03', 20), ...payment('2026-11-20', 60)], null);
  assert.deepEqual(paidLines(result), [[40, 50, 1], [20, null, null]]);
});

test('a fração sobe uma vez por linha, depois de somar o tempo trabalhado', () => {
  const result = walkBankLots([credit('2026-11-02', 10, 50, 1.5), credit('2026-11-03', 10, 50, 1.5), ...payment('2026-11-20', 20)], null);
  assert.deepEqual(launched(result), [['bank_payroll', '1004', 20, 50, 20, 'included']]);
});

test('com mês faltando até a data, a hora paga ou vencida não afirma a faixa; mês posterior não interfere', () => {
  const lines = [credit('2026-11-02', 60, 50), ...payment('2026-12-20', 60)];
  assert.deepEqual(paidLines(walkBankLots(lines, null, ['2026-12'])), [[60, null, null]]);
  assert.deepEqual(paidLines(walkBankLots(lines, null, ['2026-10'])), [[60, null, null]]);
  assert.deepEqual(paidLines(walkBankLots(lines, null, ['2027-01'])), [[60, 50, 1]]);
  assert.deepEqual(paidLines(walkBankLots([credit('2026-11-02', 60, 50)], expiry('payroll'), ['2026-11'])), [[60, null, null]]);
});

test('faixa abaixo de 50% não vira quantidade calculada', () => {
  assert.deepEqual(paidLines(walkBankLots([credit('2026-11-02', 60, 0, 1.5), ...payment('2026-11-20', 60)], null)), [[60, null, null]]);
});

test('o que vence no último dia do mês entra na entrega quando o corte é o dia seguinte', () => {
  const month = [{ competence: '2026-11', closureVersion: 1, days: [], totals: { credit: 0, debit: 0, payroll: 0, discount: 0, review: 0, balance: 0, reviewDays: 0 } }];
  const movement = { id: 'm', uid: 'u', date: '2026-10-31', competence: '2026-10', status: 'active' as const, kind: 'adjustment' as const, minutes: 60, reason: 'Crédito de teste.',
    createdAt: '2026-10-31T10:00:00Z', createdBy: 'dp', line: { nature: 'bank_credit' as const, minutes: 60, reason: 'worked_more' as const, ratePercent: 50 } };
  const statement = (expiryCutoff?: string) => buildStatement({ period: null, today: '2026-11-30', months: month, missing: [], openingMinutes: 0, movements: [movement],
    ...(expiryCutoff ? { expiryCutoff } : {}), timeBank: { allowNegativeBalance: true, expirationDays: 30, expiredBalanceDestination: 'payroll' } });
  const expiredIn = (value: ReturnType<typeof statement>) => value.lines.filter((entry) => entry.line.reason === 'credit_expired' && entry.line.nature === 'payroll_overtime').map((entry) => entry.date);
  assert.deepEqual(expiredIn(statement()), []);
  assert.deepEqual(expiredIn(statement('2026-12-01')), ['2026-11-30']);
});

test('ciclo terminado vence o crédito do último dia no extrato, com a mesma regra da entrega', () => {
  const month = [{ competence: '2026-11', closureVersion: 1, days: [], totals: { credit: 0, debit: 0, payroll: 0, discount: 0, review: 0, balance: 0, reviewDays: 0 } }];
  const movement = { id: 'm', uid: 'u', date: '2026-11-01', competence: '2026-11', status: 'active' as const, kind: 'adjustment' as const, minutes: 60, reason: 'Crédito de teste.',
    createdAt: '2026-11-01T10:00:00Z', createdBy: 'dp', line: { nature: 'bank_credit' as const, minutes: 60, reason: 'worked_more' as const, ratePercent: 50 } };
  const statement = (today: string, expiryCutoff?: string) => buildStatement({ period: { start: '2026-11-01', end: '2026-11-30', index: 0 }, today, months: month, missing: [], openingMinutes: 0,
    movements: [movement], ...(expiryCutoff ? { expiryCutoff } : {}), timeBank: { allowNegativeBalance: true, expirationDays: 29, expiredBalanceDestination: 'payroll',
      cycle: { unit: 'month', length: 1, anchorDate: '2026-11-01', residualDestination: 'payroll' } } });
  const result = (value: ReturnType<typeof statement>) => [value.balanceMinutes, value.payroll, value.residual?.minutes ?? 0];
  // Terminado, visto depois: vence, vai à folha uma vez e não sobra saldo a encerrar. A entrega vê o mesmo.
  assert.deepEqual(result(statement('2026-12-03')), [0, 60, 0]);
  assert.deepEqual(result(statement('2026-11-30', '2026-12-01')).slice(0, 2), [0, 60]);
  // No próprio último dia, antes de terminar, ainda vale.
  assert.deepEqual(result(statement('2026-11-30')).slice(0, 2), [60, 0]);
});

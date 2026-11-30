import assert from 'node:assert/strict';
import test from 'node:test';

import { bankSplit, confirmationMessage, destinationLabel } from '../../src/features/dp/time-adjustments/bank-review-model';
import type { BankLine } from '../../src/features/dp/time-bank/core';
import type { ReviewPolicy } from '../../src/features/dp/time-bank/overtime-decision';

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

test('o pedido de confirmação separa dias de tempo e avisa o que segue sem destino', () => {
  const duration = (minutes: number) => `${minutes} min`;
  assert.equal(confirmationMessage({ toApprove: 1, toApproveMinutes: 90, openMinutesAfter: 0 }, duration),
    'Ao confirmar, as extras pendentes de 1 dia (90 min apuradas) ficam aprovadas em seu nome, na faixa sugerida pela política. O que passar de um limite vai para conferência.');
  assert.match(confirmationMessage({ toApprove: 2, toApproveMinutes: 120, openMinutesAfter: 30 }, duration), /2 dias \(120 min apuradas\).*30 min continuam em conferência/);
  assert.match(confirmationMessage({ toApprove: 0, toApproveMinutes: 0, openMinutesAfter: 0 }, duration), /^Registrar que/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { assessCashClosureDay, cashClosureAlertDate, cashClosureWatchNeedsAlert, completeCashClosureNotice } from '../../src/features/financial/cash-closures/final-alert';

const afterRecovery = new Date('2027-01-03T02:12:00Z');
const unit = { id: 'a', name: 'Unidade A', configured: true };

test('a decisão usa o estado atual e encerra o dia recuperado sem alerta', () => {
  assert.equal(assessCashClosureDay([unit], [{ status: 'success' }, { status: 'success', reason: 'REGISTER_OPEN' }], afterRecovery).state, 'healthy');
});

test('arquivo de descoberta ausente e unidade incompleta viram avisos específicos', () => {
  const result = assessCashClosureDay([unit], [undefined, { status: 'failed', reason: 'PDV_UNAVAILABLE' }], afterRecovery);
  assert.equal(result.state, 'pending');
  if (result.state !== 'pending') throw new Error('esperava pendências');
  assert.deepEqual(result.issues.map(issue => issue.code), ['DISCOVERY_MISSING', 'PDV_UNAVAILABLE']);
});

test('avalia a última concessão de execução antes de indicar interrupção', () => {
  const inProgress = [{ status: 'success' }, { status: 'running', nextAttemptAt: '2027-01-03T02:14:00Z' }];
  assert.equal(assessCashClosureDay([unit], inProgress, afterRecovery).state, 'waiting');
  assert.equal(assessCashClosureDay([unit], inProgress, new Date('2027-01-03T02:14:00Z')).state, 'pending');
});

test('escolhe o dia anterior em Belém depois da recuperação das 23h', () => {
  assert.equal(cashClosureAlertDate(afterRecovery, 'verify'), '2027-01-01');
  assert.equal(cashClosureAlertDate(new Date('2027-01-03T02:05:00Z'), 'verify'), null);
  assert.equal(cashClosureAlertDate(new Date('2027-01-03T02:35:00Z'), 'watch'), '2027-01-01');
  assert.equal(cashClosureAlertDate(new Date('2027-01-03T02:34:59Z'), 'watch'), null);
});

test('o vigilante alerta quando falta a prova de execução do verificador', () => {
  assert.equal(cashClosureWatchNeedsAlert(undefined, '2027-01-01'), true);
  assert.equal(cashClosureWatchNeedsAlert({ date: '2026-12-31', state: 'healthy' }, '2027-01-01'), true);
  assert.equal(cashClosureWatchNeedsAlert({ date: '2027-01-01', state: 'healthy' }, '2027-01-01'), false);
});


test('uma pendência registrada sem aceite do provedor continua visível ao vigilante', () => {
  assert.equal(cashClosureWatchNeedsAlert({ date: '2027-01-01', state: 'pending' }, '2027-01-01'), true);
  assert.equal(cashClosureWatchNeedsAlert({ date: '2027-01-01', state: 'pending', deliveryAcceptedAt: '2027-01-03T02:17:00Z' }, '2027-01-01'), false);
});


test('não registra aceite quando um provedor simulado recusa o envio', async () => {
  const calls: string[] = [];
  const mark = async () => { calls.push('accepted'); };
  await assert.rejects(completeCashClosureNotice(async () => { calls.push('send'); throw new Error('HTTP 503 simulado'); }, mark));
  assert.deepEqual(calls, ['send']);
  await completeCashClosureNotice(async () => { calls.push('send'); }, mark);
  assert.deepEqual(calls, ['send', 'send', 'accepted']);
});

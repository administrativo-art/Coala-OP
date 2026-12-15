import assert from 'node:assert/strict';
import test from 'node:test';

import { canAsk, canDecide, conversationIsOpen, monthTitle, refusalReasonIssue, signatureIsReconciling, signatureLabel, stageOf } from '../../src/features/dp/payroll-cycle/own-payroll-model';

test('somente uma etapa fica ativa e conversa ou correção seguram a assinatura', () => {
  const base = { signatureStatus: 'not_started', conversationOpen: false, rectificationPending: false, asked: false };
  assert.equal(stageOf(base), 'review');
  assert.equal(stageOf({ ...base, asked: true }), 'sign');
  assert.equal(stageOf({ ...base, asked: true, conversationOpen: true }), 'talk');
  assert.equal(stageOf({ ...base, rectificationPending: true }), 'talk');
  assert.equal(stageOf({ ...base, signatureStatus: 'sent' }), 'sign');
  assert.equal(stageOf({ ...base, signatureStatus: 'signed' }), 'done');
  assert.equal(stageOf({ ...base, signatureStatus: 'refused', conversationOpen: true }), 'done');
});

test('estados reais do servidor: conversa aberta é awaiting_*, e criação do documento é intermediária', () => {
  for (const status of ['awaiting_hr', 'awaiting_employee']) assert.equal(conversationIsOpen(status), true);
  for (const status of ['none', 'closed', 'open', undefined, null]) assert.equal(conversationIsOpen(status), false);
  for (const status of ['preparing', 'creating', 'uncertain']) { assert.equal(signatureIsReconciling(status), true); assert.equal(signatureLabel(status), 'Preparando a assinatura'); }
  assert.equal(signatureIsReconciling('not_started'), false);
  assert.equal(stageOf({ signatureStatus: 'not_started', conversationOpen: conversationIsOpen('awaiting_employee'), rectificationPending: false, asked: false }), 'talk');
});

test('decidir só em not_started; status desconhecido falha fechado; conversa nova só antes da assinatura', () => {
  assert.equal(canDecide('not_started'), true);
  for (const status of ['sent', 'signed', 'refused', 'preparing', 'uncertain', 'qualquer-coisa']) assert.equal(canDecide(status), false);
  assert.equal(canAsk('not_started', false), true);
  assert.equal(canAsk('sent', false), false);
  assert.equal(canAsk('signed', true), false);
});

test('motivo da recusa segue o mesmo schema do servidor', () => {
  assert.equal(refusalReasonIssue(''), null, 'o motivo é opcional');
  assert.equal(refusalReasonIssue('curto'), null, 'sem tamanho mínimo');
  assert.equal(refusalReasonIssue('Não concordo com o valor das horas extras.'), null);
  assert.match(refusalReasonIssue('Motivo com emoji 😀 que o documento não reproduz') ?? '', /não reproduz/);
  assert.match(refusalReasonIssue('a'.repeat(2001)) ?? '', /2\.000/);
});

test('rótulos em português', () => {
  assert.equal(monthTitle('2026-11'), 'Novembro de 2026');
  assert.equal(signatureLabel('refused'), 'Não assinado');
});

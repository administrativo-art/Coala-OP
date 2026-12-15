import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PayrollChat } from '../../src/features/dp/payroll-cycle/payroll-chat';
import { PayrollConversationRubrics, type RubricRow } from '../../src/features/dp/payroll-cycle/payroll-conversation-rubrics';
import type { ChatMessage } from '../../src/features/dp/payroll-cycle/payroll-chat-model';

const messages: ChatMessage[] = [
  { id: 'a', sequence: 1, kind: 'text', authorRole: 'employee', authorName: 'Maria', authorPhotoUrl: 'https://example.com/m.jpg', text: 'Não entendi as horas extras', at: '2026-12-11T15:00:00Z' },
  { id: 'b', sequence: 2, kind: 'summary', authorRole: 'hr', authorName: 'Ana', authorPhotoUrl: null, text: '', at: '2026-12-12T15:00:00Z', state: 'pending',
    summary: { items: [{ key: 'k1', code: 'R010', name: 'Horas extras 50%', status: 'rectify', conclusion: 'Faltou lançar 2h.' }] } },
];
const render = (viewer: 'employee' | 'hr', extra = {}) => renderToStaticMarkup(createElement(PayrollChat, { viewer, title: 'Conversa', person: { name: 'Maria', photoUrl: null }, status: 'open',
  messages, rubrics: [{ key: 'k1', name: 'Horas extras 50%' }], now: new Date('2026-12-12T16:00:00Z'),
  summaryActions: { busy: false, onConfirm: () => undefined, onDoubt: () => undefined },
  composer: { value: '', onChange: () => undefined, onSubmit: () => undefined, busy: false, submitLabel: 'Enviar mensagem' }, ...extra }));

test('chat mostra separador por dia, rubricas, resumo e a ação só para a colaboradora', () => {
  const employee = render('employee', { onCloseConversation: () => undefined });
  assert.match(employee, /Hoje · 12\/12\/2026/);
  assert.match(employee, /11\/12\/2026/);
  assert.match(employee, /Horas extras 50%/);
  assert.match(employee, /Será corrigida/);
  assert.match(employee, /Está esclarecido/);
  assert.match(employee, /Ainda tenho dúvida/);
  assert.match(employee, /Encerrar conversa/);
  const hr = render('hr', { onCloseConversation: () => undefined });
  assert.doesNotMatch(hr, /Está esclarecido/, 'o RH não confirma o resumo');
  assert.doesNotMatch(hr, /Encerrar conversa/, 'só a colaboradora encerra');
});

test('conversa encerrada some com o campo de mensagem e mantém só o histórico', () => {
  const html = render('employee', { status: 'closed' });
  assert.match(html, /Conversa encerrada/);
  assert.doesNotMatch(html, /Enviar mensagem/);
});

test('painel de rubricas só libera o resumo com tudo decidido', () => {
  const row = (key: string, status: 'analysis' | 'clarified'): RubricRow => ({ key, code: key, name: `Rubrica ${key}`, side: 'earning', amountCents: 12345,
    review: { status, conclusion: null }, suggestion: { rule: 'other', verdict: 'verify', text: 'Conferir.', facts: ['Fato 1'] } });
  const props = { summaryPending: false, busy: false, onDecide: () => undefined, onSendSummary: () => undefined };
  const pending = renderToStaticMarkup(createElement(PayrollConversationRubrics, { ...props, rubrics: [row('A', 'clarified'), row('B', 'analysis')] }));
  assert.match(pending, /1 de 2 decididas/);
  assert.match(pending, /<button[^>]*disabled=""[^>]*>Enviar resumo à colaboradora/);
  assert.match(pending, /R\$\s12\.345,00|R\$\s123,45/);
  const done = renderToStaticMarkup(createElement(PayrollConversationRubrics, { ...props, rubrics: [row('A', 'clarified')] }));
  assert.doesNotMatch(done, /<button[^>]*disabled=""[^>]*>Enviar resumo à colaboradora/);
});

test('com rubrica a retificar o botão do RH pede a correção ao Portal do Contador', () => {
  const rows: RubricRow[] = [{ key: 'A', code: 'A', name: 'Horas extras', side: 'earning', amountCents: 1000, review: { status: 'rectify', conclusion: 'Retificar.' },
    suggestion: { rule: 'other', verdict: 'verify', text: 'Conferir.', facts: [] } }];
  const html = renderToStaticMarkup(createElement(PayrollConversationRubrics, { rubrics: rows, summaryPending: false, busy: false, onDecide: () => undefined, onSendSummary: () => undefined }));
  assert.match(html, /<button[^>]*>Enviar resumo e pedir correção/);
  assert.doesNotMatch(html, /Enviar resumo à colaboradora/);
});

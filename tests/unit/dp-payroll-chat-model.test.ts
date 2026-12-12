import assert from 'node:assert/strict';
import test from 'node:test';

import { canSendSummary, groupMessagesByDay, inactivityNotice, rectifyCount, type ChatMessage } from '../../src/features/dp/payroll-cycle/payroll-chat-model';

const message = (sequence: number, at: string): ChatMessage => ({ id: `m${sequence}`, sequence, kind: 'text', authorRole: 'employee',
  authorName: 'Pessoa', authorPhotoUrl: null, text: 'oi', at });

test('separador por dia usa o fuso do módulo e marca "Hoje" só no dia corrente', () => {
  // 02:30 UTC de 12/12 ainda é 11/12 em Belém (UTC-3): fica no mesmo dia da mensagem das 20:00 UTC de 11/12.
  const groups = groupMessagesByDay([message(2, '2026-12-12T02:30:00Z'), message(1, '2026-12-11T20:00:00Z'), message(3, '2026-12-12T12:00:00Z')],
    new Date('2026-12-12T15:00:00Z'));
  assert.deepEqual(groups.map((group) => [group.label, group.items.map((item) => item.sequence)]),
    [['11/12/2026', [1, 2]], ['Hoje · 12/12/2026', [3]]]);
});

test('resumo só pode ser enviado com todas as rubricas decididas', () => {
  assert.equal(canSendSummary([]), false);
  assert.equal(canSendSummary([{ status: 'clarified' }, { status: 'analysis' }]), false);
  assert.equal(canSendSummary([{ status: 'clarified' }, { status: 'rectify' }]), true);
  assert.equal(rectifyCount([{ status: 'clarified' }, { status: 'rectify' }, { status: 'rectify' }]), 2);
});

test('aviso de prazo mostra data e hora para a colaboradora e some com a conversa encerrada', () => {
  const waiting = { waitingFor: 'employee' as const, deadlineAt: '2026-12-12T15:00:00Z', status: 'open' };
  assert.match(inactivityNotice(waiting, 'employee') ?? '', /Responda até 12\/12\/2026, 12:00/);
  assert.match(inactivityNotice(waiting, 'hr') ?? '', /até 12\/12\/2026, 12:00/);
  assert.match(inactivityNotice({ waitingFor: 'hr', deadlineAt: null, status: 'open' }, 'employee') ?? '', /só começa depois da resposta/);
  assert.equal(inactivityNotice({ ...waiting, status: 'closed' }, 'employee'), null);
});

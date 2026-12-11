import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PAYROLL_MACROS, PayrollMacroStages, type PayrollMacroStage } from '../../src/features/dp/payroll-cycle/payroll-macro-stages';
import { ClosurePayrollCard } from '../../src/features/dp/time-adjustments/closure-payroll-card';
import { closureAutoOpen } from '../../src/features/dp/time-adjustments/closure-person-record-model';
import type { PayrollReadiness } from '../../src/features/dp/time-bank/payroll-readiness';

// O runner Node/tsx usa JSX clássico; o app Next fornece o runtime no build.
(globalThis as { React?: unknown }).React = React;

const person = (uid: string, requests = 0, alerts: number | null = 0) => ({ uid, flags: { requests, alerts, automaticAbsences: 0 } });
const base = { competence: '2026-11', region: 'unit:norte', team: [person('ana'), person('bia', 0, 2)], open: true, awaitingAlerts: false, openedFor: null };

test('mês aberto espera os alertas e abre a primeira pessoa com pendência; sem pendência, a primeira da equipe', () => {
  assert.deepEqual(closureAutoOpen({ ...base, awaitingAlerts: true }), { key: '2026-11/unit:norte', opening: true, target: null });
  assert.equal(closureAutoOpen(base).target, 'bia');
  assert.equal(closureAutoOpen({ ...base, team: [person('ana', 0, null), person('bia', 0, null)] }).target, 'ana');
});

test('mês fechado abre a primeira da equipe sem esperar alertas que não são pedidos', () => {
  assert.equal(closureAutoOpen({ ...base, open: false }).target, 'ana');
  assert.equal(closureAutoOpen({ ...base, open: false, awaitingAlerts: true }).target, 'ana');
});

test('volta manual à regional não reabre; trocar regional ou competência abre de novo', () => {
  const openedFor = closureAutoOpen(base).key;
  assert.deepEqual(closureAutoOpen({ ...base, openedFor }), { key: openedFor, opening: false, target: null });
  assert.equal(closureAutoOpen({ ...base, openedFor, region: 'unit:sul', team: [person('caio')] }).target, 'caio');
  assert.equal(closureAutoOpen({ ...base, openedFor, competence: '2026-10' }).target, 'bia');
});

test('dados ainda não resolvidos ou equipe vazia não ficam presos em "abrindo"', () => {
  for (const input of [{ ...base, region: null }, { ...base, team: [] }, { ...base, team: [], open: false }]) {
    assert.deepEqual(closureAutoOpen(input), { key: null, opening: false, target: null });
  }
});

type Element = React.ReactElement<Record<string, unknown> & { children?: React.ReactNode }>;
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement(node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
const text = (node: unknown): string => Array.isArray(node) ? node.map(text).join('')
  : React.isValidElement(node) ? text((node as Element).props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
function trail(active: PayrollMacroStage, extra: Partial<Parameters<typeof PayrollMacroStages>[0]> = {}) {
  const chosen: PayrollMacroStage[] = [];
  const tree = elements(PayrollMacroStages({ active, onChange: (stage) => chosen.push(stage), canPoint: true, pointStatus: 'closed', ...extra }));
  const navs = tree.filter((element) => element.type === 'nav');
  const buttons = (index: number) => elements(navs[index]).filter((element) => element.type === 'button');
  const labels = (index: number) => buttons(index).map((button) => text(button));
  return { chosen, navs, buttons, labels };
}

test('o trilho tem quatro etapas macro, a folha tem quatro etapas internas e cada vista aparece uma vez', () => {
  assert.deepEqual(PAYROLL_MACROS.map((macro) => macro.label),
    ['Fechamento do ponto', 'Fechamento da folha', 'Pagamento', 'Documentos e assinatura']);
  assert.deepEqual(PAYROLL_MACROS[1].parts.map((part) => part.label), ['Enviar ao contador', 'Extrato', 'Recibos', 'Financeiro']);
  assert.deepEqual(PAYROLL_MACROS[3].parts.map((part) => part.label), ['Entrega e assinatura', 'Conversas']);
  assert.deepEqual(PAYROLL_MACROS.flatMap((macro) => macro.parts.map((part) => part.id)),
    ['point', 'accountant', 'statement', 'receipts', 'finance', 'payment', 'documents', 'conversations']);
});

test('o ciclo prova só envio e aprovação; recibos e financeiro nunca aparecem concluídos', () => {
  const labels = trail('finance', { cycleStatus: 'documents_available' }).labels(1);
  assert.match(labels[0], /Enviado/);
  assert.match(labels[1], /Aprovado/);
  assert.match(labels[2], /Em conferência/);
  assert.match(labels[3], /Por pessoa/);
  assert.doesNotMatch(labels.slice(2).join('|'), /Aprovado|Enviado|Concluíd|Pago/);
});

test('uma parte interna mantém a macro dela ativa e navegar leva à área escolhida', () => {
  for (const macro of PAYROLL_MACROS) {
    for (const part of macro.parts) {
      const view = trail(part.id);
      const current = view.buttons(0).filter((button) => button.props['aria-current'] === 'step');
      assert.equal(view.buttons(0).length, 4);
      assert.equal(current.length, 1);
      assert.match(text(current[0]), new RegExp(macro.label));
      assert.equal(view.navs.length, macro.parts.length > 1 ? 2 : 1);
    }
  }
  const view = trail('statement');
  assert.equal(view.navs[1].props['aria-label'], 'Partes de Fechamento da folha');
  (view.buttons(1)[2].props.onClick as () => void)();
  (view.buttons(0)[3].props.onClick as () => void)();
  // Clicar na macro já ativa não tira a pessoa da parte em que está.
  (view.buttons(0)[1].props.onClick as () => void)();
  assert.deepEqual(view.chosen, ['receipts', 'documents']);
});

test('perfil só de folha não recebe a etapa do ponto; andamento vem somente do ciclo', () => {
  const payrollOnly = trail('accountant', { canPoint: false, pointStatus: undefined });
  assert.equal(payrollOnly.buttons(0).length, 3);
  assert.doesNotMatch(payrollOnly.labels(0).join('|'), /Fechamento do ponto/);
  assert.doesNotMatch(payrollOnly.labels(1).join('|'), /Enviado|Aprovado/);
  const waiting = trail('conversations', { cycleStatus: 'documents_available' });
  assert.match(waiting.labels(0)[2], /A consultar/);
  assert.match(waiting.labels(0)[3], /A consultar/);
  assert.match(trail('accountant', { payrollBlocked: true, pointStatus: 'open' }).labels(0)[1], /Aguardando Ponto/);
});

const card = (readiness: PayrollReadiness | null, extra: Partial<Parameters<typeof ClosurePayrollCard>[0]> = {}) =>
  renderToStaticMarkup(React.createElement(ClosurePayrollCard, { readiness, version: 2, readError: '', actionError: '', selectedUid: null,
    nameOf: (uid: string) => `Pessoa ${uid}`, canManage: true, listing: false, retrying: null, onDownload: () => {}, onRefresh: () => {}, onRetry: () => {}, ...extra }));
const readiness = (statuses: Array<PayrollReadiness['people'][number]['status']>): PayrollReadiness => {
  const people = statuses.map((status, index) => ({ uid: `p${index}`, status, reason: `motivo ${status}` }));
  const readyCount = statuses.filter((status) => status === 'ready').length;
  return { competence: '2026-11', version: 2, ready: statuses.length > 0 && readyCount === statuses.length, total: statuses.length, readyCount, people };
};

test('apuração pronta mostra uma conclusão e a contagem, sem repetir a pessoa aberta', () => {
  const html = card(readiness(['ready']), { selectedUid: 'p0' });
  assert.match(html, /Pronta para o contador/);
  assert.match(html, /1 de 1 pessoa pronta/);
  assert.doesNotMatch(html, /Pessoa p0|motivo ready/);
  assert.match(html, /Baixar lista do contador/);
  assert.match(html, /Atualizar apuração/);
});

test('carregando, falha de leitura, vazio e parcial nunca aparecem como pronta', () => {
  const partial = readiness(['ready', 'failed', 'missing', 'outdated', 'review']);
  for (const html of [card(null), card(null, { readError: 'Falha ao conferir a folha.' }), card(readiness([])), card(partial), card(partial, { selectedUid: 'p0' })]) {
    assert.doesNotMatch(html, /Pronta para o contador/);
  }
  assert.match(card(null), /Conferindo a versão 2/);
  assert.match(card(null, { readError: 'Falha ao conferir a folha.' }), /role="alert"[^>]*>Falha ao conferir a folha/);
  const html = card(partial);
  assert.match(html, /1 de 5 pessoas prontas/);
  for (const status of ['failed', 'missing', 'outdated', 'review']) assert.match(html, new RegExp(`motivo ${status}`));
  assert.match(html, /Repetir apuração/);
  assert.match(html, /Apurar esta pessoa/);
});

test('com pessoa aberta o detalhe é só dela, e sem permissão não há ações de apuração', () => {
  const partial = readiness(['ready', 'failed', 'missing']);
  assert.match(card(partial, { selectedUid: 'p0' }), /Pessoa p0 está com a apuração concluída/);
  const own = card(partial, { selectedUid: 'p1' });
  assert.match(own, /motivo failed/);
  assert.doesNotMatch(own, /motivo missing/);
  const readOnly = card(partial, { canManage: false });
  assert.doesNotMatch(readOnly, /Baixar lista do contador|Repetir apuração|Apurar esta pessoa/);
});

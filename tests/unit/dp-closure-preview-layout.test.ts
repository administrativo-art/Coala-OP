import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PayrollAccountantCard } from '../../src/features/dp/payroll-cycle/payroll-accountant-card';
import { isDeliveryPreview } from '../../src/features/dp/payroll-cycle/payroll-delivery-review';
import { PayrollPrintedValues } from '../../src/features/dp/payroll-cycle/payroll-printed-values';
import { PayrollPaymentMilestones } from '../../src/features/dp/payroll-cycle/payroll-receipts-finance';
import { statementEntryState, statementPageCounts } from '../../src/features/dp/payroll-cycle/payroll-statement-model';
import { printedTotals } from '../../src/features/dp/payroll-cycle/statement-totals';
import { closureBankAutoGeneration } from '../../src/features/dp/time-adjustments/closure-person-record-model';
import { readTimeBankStatement } from '../../src/features/dp/time-bank/time-bank-load';

// O runner Node/tsx usa JSX clássico; o app Next fornece o runtime no build.
(globalThis as { React?: unknown }).React = React;

function bankServer() {
  const writes: unknown[] = [];
  const request = async <T,>(_url: string, init: { method?: string; json?: unknown }) => {
    if (init.method === 'POST') { writes.push(init.json); return {} as T; }
    return { statement: { missing: ['2026-09', '2026-10'] }, closures: { '2026-09': 1, '2026-10': 2 } } as T;
  };
  return { writes, request };
}

test('mês ou regional fechados: abrir a pessoa não grava apuração, mesmo com meses faltando e permissão de gestão', async () => {
  // Regional fechada com a pessoa aguardando outra organização, e separação por regional ainda sem resposta.
  for (const state of [{ regionOpen: false, regionResolved: true }, { regionOpen: true, regionResolved: false }]) {
    const server = bankServer();
    await readTimeBankStatement(server.request, { query: 'employeeUid=p', employeeUid: 'p', canManage: true, autoGenerate: closureBankAutoGeneration(state) });
    assert.deepEqual(server.writes, []);
  }
});

test('mês aberto continua apurando os meses fechados que faltam, só para quem pode gerir', async () => {
  const open = bankServer();
  await readTimeBankStatement(open.request, { query: 'employeeUid=p', employeeUid: 'p', canManage: true,
    autoGenerate: closureBankAutoGeneration({ regionOpen: true, regionResolved: true }) });
  assert.deepEqual(open.writes, [
    { action: 'generate', competence: '2026-09', expectedVersion: 1, employeeUid: 'p' },
    { action: 'generate', competence: '2026-10', expectedVersion: 2, employeeUid: 'p' },
  ]);
  const reader = bankServer();
  await readTimeBankStatement(reader.request, { query: 'employeeUid=p', employeeUid: 'p', canManage: false, autoGenerate: true });
  assert.deepEqual(reader.writes, []);
});

test('a tela do Ponto liga a trava da regional ao cartão do banco de horas', () => {
  const section = readFileSync('src/features/dp/time-adjustments/closure-section.tsx', 'utf8');
  const trail = readFileSync('src/features/dp/time-adjustments/closure-person-trail.tsx', 'utf8');
  const card = readFileSync('src/features/dp/time-bank/time-bank-card.tsx', 'utf8');
  assert.match(section, /bankAutoGeneration=\{closureBankAutoGeneration\(\{ regionOpen: openCompetence, regionResolved: teamResolved && \(!orgMode \|\| Boolean\(current\)\) \}\)\}/);
  assert.match(trail, /autoGenerate=\{bankAutoGeneration && !closed\}/);
  assert.match(card, /readTimeBankStatement<StatementResponse>\(request, \{ query, employeeUid, canManage, autoGenerate \}\)/);
  assert.doesNotMatch(card, /action: "generate"/);
});

test('totais da linha vêm só do que está impresso; ausente, repetido ou desconhecido fica sem valor', () => {
  assert.deepEqual(printedTotals([{ label: 'Total de proventos', amountCents: 300 }, { label: 'Total de descontos', amountCents: 100 }, { label: 'Líquido', amountCents: 200 }]),
    { gross: 300, deductions: 100, net: 200 });
  assert.deepEqual(printedTotals([{ label: 'Líquido', amountCents: 1 }, { label: 'Valor líquido', amountCents: 2 }, { label: 'Outro total', amountCents: 3 }]),
    { gross: null, deductions: null, net: null });
});

const finding = (issue: string) => ({ issue, description: 'rubrica sintética', code: 'R01' });
const entry = (issues: string[], status = 'not_reviewed') => ({ analysis: { findings: issues.map(finding) }, review: { status } });

test('selos da pessoa separam correção obrigatória de conferência humana, contando só a página', () => {
  assert.equal(statementEntryState(entry(['line_requires_source_rule'])).blocking.length, 0);
  assert.equal(statementEntryState(entry(['line_requires_source_rule'], 'confirmed')).pending, false);
  assert.equal(statementEntryState(entry(['totals_inconsistent_or_missing', 'line_requires_source_rule'])).blocking.length, 1);
  assert.deepEqual(statementPageCounts([entry(['line_incomplete']), entry(['line_requires_source_rule']), entry([], 'confirmed')]),
    { people: 3, needCorrection: 1, awaitingReview: 1 });
});

test('valores impressos em duas colunas, com linha de lado desconhecido destacada e bases separadas', () => {
  const html = renderToStaticMarkup(React.createElement(PayrollPrintedValues, {
    lines: [{ code: 'R01', description: 'Provento sintético', side: 'earning', reference: '30 dias', amountCents: 1000 },
      { code: 'R02', description: 'Desconto sintético', side: 'deduction', reference: null, amountCents: 200 },
      { code: null, description: 'Linha sem lado', side: 'unknown', reference: null, amountCents: null }],
    totals: [{ label: 'Líquido', amountCents: 800 }], bases: [{ label: 'Base sintética', amountCents: 900 }] }));
  for (const text of ['Proventos', 'Descontos', 'Resumo impresso', 'Bases impressas', 'Outras linhas', 'Base sintética', 'Rubrica incompleta', 'Valor ilegível']) assert.match(html, new RegExp(text));
});

const accountant = (extra: Partial<Parameters<typeof PayrollAccountantCard>[0]> = {}) => renderToStaticMarkup(React.createElement(PayrollAccountantCard, {
  competence: '2026-11', personCount: 2, regionClosed: true, cycleStatus: 'prepared', stale: false, busy: false, contactRegistered: true,
  recipient: { companyName: 'Contador Demo', department: 'Contábil', email: 'demo@example.test' }, canSend: true, canManageContact: true, pdfBusy: false,
  onPrepare() {}, onEditContact() {}, onSeeStatement() {}, ...extra }));

test('prévia de entrega só permite conferir antecedentes completos e únicos do ciclo selecionado', () => {
  const cycleId = '1'.repeat(64), previewHash = '2'.repeat(64);
  const row = { uid: 'pessoa-sintetica', employerCnpj: '11222333000181', confirmed: false, copy: false,
    antecedent: { cycleId: '3'.repeat(64), closureVersion: 1, revision: 4, exposureId: '4'.repeat(64), hash: '5'.repeat(64) } };
  const base = { cycleId, expectedRevision: 7, previewHash };
  assert.equal(isDeliveryPreview({ ...base, rectifications: [] }, cycleId), true);
  assert.equal(isDeliveryPreview({ ...base, deliveryHash: previewHash, rectifications: [row] }, cycleId), true);
  assert.equal(isDeliveryPreview({ ...base, rectifications: [row] }, row.antecedent.cycleId), false);
  assert.equal(isDeliveryPreview({ ...base, rectifications: [row, row] }, cycleId), false);
  assert.equal(isDeliveryPreview({ ...base, rectifications: [{ ...row, confirmed: 'unknown' }] }, cycleId), false);
  assert.equal(isDeliveryPreview({ ...base, rectifications: [{ ...row, antecedent: { ...row.antecedent, hash: '' } }] }, cycleId), false);
});

test('cartão do contador mostra um estado por vez e não oferece envio sem confirmação possível', () => {
  assert.match(accountant(), /Pronto para enviar/);
  assert.match(accountant(), /Revisar envio ao contador/);
  assert.match(accountant({ contactRegistered: false, recipient: null }), /Falta o contato/);
  assert.match(accountant({ cycleStatus: null }), /Preparar folha da regional/);
  assert.match(accountant({ cycleStatus: null, regionClosed: false }), /Aguardando ponto/);
  for (const html of [accountant({ stale: true }), accountant({ cycleStatus: 'send_uncertain' }), accountant({ cycleStatus: null, regionClosed: false }), accountant({ canSend: false })]) {
    assert.doesNotMatch(html, /Revisar envio ao contador|Preparar folha da regional/);
  }
});

test('regional com somente partes mostra ausência de lançamentos e não permite preparar lote', () => {
  const empty = accountant({ cycleStatus: null, personCount: 0 });
  assert.match(empty, /Sem lançamentos/);
  assert.match(empty, /Nenhuma pessoa tem o mês completo atribuído/);
  assert.doesNotMatch(empty, /Preparar folha da regional|Ver o PDF/);
  const unavailable = accountant({ cycleStatus: null, personCount: null });
  assert.match(unavailable, /Equipe de lançamento indisponível/);
  assert.doesNotMatch(unavailable, /Preparar folha da regional/);
});

test('depois do envio o cartão não inventa data nem entrega e não chama o PDF de arquivo enviado', () => {
  const html = accountant({ cycleStatus: 'awaiting_statement', onViewPdf() {} });
  assert.match(html, /Conversa com o contador/);
  assert.match(html, /Fechamento enviado/);
  assert.match(html, /Ver extrato/);
  assert.doesNotMatch(html, /Entregue|\d{2}\/\d{2}\/\d{4}/);
  assert.match(html, /Não é a cópia do arquivo que foi ou será enviado/);
  assert.doesNotMatch(accountant(), /Ver o PDF/);
});

test('marcos do pagamento derivam só da situação; fonte inconsistente não mostra avanço', () => {
  const render = (status: string) => renderToStaticMarkup(React.createElement(PayrollPaymentMilestones, { status }));
  const confirmed = (status: string) => (render(status).match(/>Confirmado</g) ?? []).length;
  assert.deepEqual(['not_ordered', 'awaiting_financial_authorization', 'scheduled', 'paid'].map(confirmed), [0, 1, 2, 3]);
  assert.match(render('source_inconsistent'), /role="alert"/);
  assert.doesNotMatch(render('source_inconsistent'), /Ordem enviada/);
});

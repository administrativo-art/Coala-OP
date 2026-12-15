import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';

import type { BankLine } from '../../src/features/dp/time-bank/core';
import { maskCpf, renderAccountantPdf } from '../../src/features/dp/time-adjustments/closing-accountant-pdf';
import { buildClosingHours } from '../../src/features/dp/time-adjustments/closing-hours';
import { composeClosingPackage } from '../../src/features/dp/time-adjustments/closing-package';
import { MIRROR_PREVIEW_SNAPSHOT } from '../../src/features/dp/time-adjustments/mirror-core';
import { renderMirrorPdf } from '../../src/features/dp/time-adjustments/mirror-pdf';

const line = (date: string, value: BankLine) => ({ date, competence: '2026-01', closureVersion: 1, line: value });
const lines = [
  line('2026-01-05', { nature: 'payroll_overtime', minutes: 30, reason: 'worked_more', ratePercent: 50 }),
  line('2026-01-06', { nature: 'payroll_indemnity', minutes: 40, reason: 'break_suppressed', ratePercent: 50 }),
  line('2026-01-07', { nature: 'bank_credit', minutes: 20, reason: 'worked_more', ratePercent: 50 }),
  line('2026-01-08', { nature: 'bank_debit', minutes: 50, reason: 'worked_less' }),
  line('2026-01-09', { nature: 'payroll_discount', minutes: 480, reason: 'absence_unexcused' }),
];
const days = [{ date: '2026-01-09', unjustifiedAbsence: true, nightMinutes: 0 }];

test('cada hora vai para o seu destino e os totais acompanham', () => {
  const hours = buildClosingHours({ lines, days });
  assert.deepEqual([hours.payroll.length, hours.bank.map((row) => row.minutes), hours.discounts.length, hours.review.length], [2, [20, -50], 1, 0]);
  assert.deepEqual(hours.totals, { overtime: [{ ratePercent: 50, minutes: 30 }], bankCredit: 20, bankDebit: 50, discount: 480, night: 0 });
  assert.deepEqual(hours.rubrics?.map((item) => item.item), ['overtime', 'break_indemnity', 'absence_day']);
});

test('pacote termina no termo, com o espelho antes do contracheque, e o texto com símbolo não quebra o PDF', async () => {
  const mirror = await renderMirrorPdf(MIRROR_PREVIEW_SNAPSHOT, 'a'.repeat(64), null, { hours: buildClosingHours({ lines, days }) });
  const plain = await renderMirrorPdf(MIRROR_PREVIEW_SNAPSHOT, 'a'.repeat(64), null);
  assert.ok((await PDFDocument.load(mirror)).getPageCount() >= (await PDFDocument.load(plain)).getPageCount());
  const payslip = await PDFDocument.create(); payslip.addPage();
  const bundle = await composeClosingPackage({ mirror, payslip: await payslip.save(), title: 'Fechamento', name: 'Pessoa 🙂 Exemplo', month: 'janeiro de 2026' });
  assert.equal((await PDFDocument.load(bundle.bytes)).getPageCount(), bundle.pageCount);
  assert.equal(bundle.pageCount, bundle.pages.mirror + 2);
  assert.equal(bundle.pages.proof, undefined);
  const proof = await PDFDocument.create(); proof.addPage(); proof.addPage();
  const withProof = await composeClosingPackage({ mirror, payslip: await payslip.save(), proof: await proof.save(), title: 'Fechamento', name: 'Pessoa Exemplo', month: 'janeiro de 2026' });
  assert.equal(withProof.pages.proof, 2);
  assert.equal(withProof.pageCount, bundle.pages.mirror + 1 + 2 + 1);
  assert.equal((await PDFDocument.load(withProof.bytes)).getPageCount(), withProof.pageCount);
});

test('lista do contador mascara o CPF e separa quem precisa conferir', async () => {
  assert.equal(maskCpf('529.982.247-25'), '***.***.247-25');
  assert.equal(maskCpf(null), null);
  const bytes = await renderAccountantPdf({ competence: '2026-01', version: 1, generatedAt: '2026-02-02T12:00:00.000Z', scope: 'all',
    companies: [{ legalName: 'Empregador exemplo LTDA', cnpj: '11222333000181', people: [{ name: 'Pessoa Exemplo', cpf: '52998224725', rubrics: buildClosingHours({ lines, days }).rubrics! }] }],
    review: [{ name: 'Outra Pessoa', reason: 'hora extra aguardando aprovação' }] });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

test('recusa troca o termo por um registro com tarja, data, hora e motivo; motivo no tamanho máximo cabe no registro', async () => {
  const base = await PDFDocument.create(); base.addPage();
  const bytes = await base.save();
  const normal = await composeClosingPackage({ mirror: bytes, payslip: bytes, title: 'T', name: 'Pessoa Exemplo', month: '2026-11' });
  const short = await composeClosingPackage({ mirror: bytes, payslip: bytes, title: 'T', name: 'Pessoa Exemplo', month: '2026-11',
    refusal: { at: '2026-12-10T15:30:00.000Z', reason: 'Não concordo com os valores.' } });
  assert.equal(short.pageCount, normal.pageCount);
  const long = await composeClosingPackage({ mirror: bytes, payslip: bytes, title: 'T', name: 'Pessoa Exemplo', month: '2026-11',
    refusal: { at: '2026-12-10T15:30:00.000Z', reason: `${'palavra '.repeat(280)}`.slice(0, 1995).trim() + ' FIM.' } });
  assert.ok(long.pageCount >= short.pageCount);
  assert.equal((await PDFDocument.load(long.bytes)).getPageCount(), long.pageCount);
  assert.notEqual(short.sha256, normal.sha256);
});

test('motivo da recusa só aceita o que o documento reproduz e preserva parágrafos', async () => {
  const { ownPayrollSignatureActionSchema } = await import('../../src/features/dp/payroll-cycle/model');
  const base = { action: 'refuse', competence: '2026-11', expectedPreviewHash: 'a'.repeat(64), operationId: '7f0a8c3e-1b52-4d6a-9a47-5c1f2e8b9d10' };
  const ok = ownPayrollSignatureActionSchema.parse({ ...base, reason: 'Não concordo.\r\nVeja “aspas” e traço – ok.' });
  assert.equal(ok.action === 'refuse' && ok.reason, 'Não concordo.\nVeja “aspas” e traço – ok.');
  const blank = ownPayrollSignatureActionSchema.parse({ ...base, reason: '   ' });
  assert.equal(blank.action === 'refuse' && blank.reason, '', 'sem motivo é aceito (J-A)');
  assert.equal(ownPayrollSignatureActionSchema.safeParse({ ...base, reason: 'curto' }).success, true);
  for (const reason of ['Não aceito 😀 este documento', 'Não aceito este documento 日本語'])
    assert.equal(ownPayrollSignatureActionSchema.safeParse({ ...base, reason }).success, false, reason);
  const bytes = await (async () => { const d = await PDFDocument.create(); d.addPage(); return d.save(); })();
  const composed = await composeClosingPackage({ mirror: bytes, payslip: bytes, title: 'T', name: 'Pessoa', month: '2026-11',
    refusal: { at: '2026-12-10T15:30:00.000Z', reason: 'Primeiro parágrafo.\n\nSegundo parágrafo.' } });
  assert.equal((await PDFDocument.load(composed.bytes)).getPageCount(), composed.pageCount);
  const without = await composeClosingPackage({ mirror: bytes, payslip: bytes, title: 'T', name: 'Pessoa', month: '2026-11',
    refusal: { at: '2026-12-10T15:30:00.000Z', reason: '' } });
  assert.equal((await PDFDocument.load(without.bytes)).getPageCount(), without.pageCount);
  assert.notEqual(without.sha256, composed.sha256, 'o documento sem motivo diz que nenhum motivo foi informado');
});

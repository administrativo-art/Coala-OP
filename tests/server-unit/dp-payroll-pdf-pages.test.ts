import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readPayrollPdfPages } from '../../src/features/dp/payroll-cycle/pdf-pages.server';

test('extrato PDF pagina todas as páginas sem truncar silenciosamente', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const label of ['PESSOA A', 'PESSOA B', 'PESSOA C']) pdf.addPage().drawText(label, { x: 40, y: 700, font, size: 12 });
  const bytes = Buffer.from(await pdf.save());
  const first = await readPayrollPdfPages(bytes, { startPage: 1, limit: 2 });
  assert.equal(first.pageCount, 3); assert.equal(first.nextPage, 3);
  assert.deepEqual(first.pages.map((page) => page.pageNumber), [1, 2]);
  assert.match(first.pages[0].text, /PESSOA A/);
  const last = await readPayrollPdfPages(bytes, { startPage: first.nextPage!, limit: 2 });
  assert.equal(last.nextPage, null); assert.match(last.pages[0].text, /PESSOA C/);
  await assert.rejects(readPayrollPdfPages(bytes, { startPage: 4, limit: 1 }));
  await assert.rejects(readPayrollPdfPages(bytes, { startPage: 1, limit: 11 }));
});

test('página sem texto exige triagem em vez de ser ignorada', async () => {
  const pdf = await PDFDocument.create(); pdf.addPage();
  await assert.rejects(readPayrollPdfPages(Buffer.from(await pdf.save()), { startPage: 1, limit: 1 }), /não tem texto/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

import { assertReceiptRenderSize, renderIsolatedReceiptPage } from '../../src/features/dp/payroll-cycle/receipts.server';

test('isolamento de recibo limita a MediaBox antes de alocar pixels', async () => {
  assert.doesNotThrow(() => assertReceiptRenderSize(3000, 4000));
  assert.throws(() => assertReceiptRenderSize(5000, 5000), { code: 'DP_PAYROLL_RECEIPT_PAGE_OVERSIZE' });
  assert.throws(() => assertReceiptRenderSize(9000, 100), { code: 'DP_PAYROLL_RECEIPT_PAGE_OVERSIZE' });
  const pdf = await PDFDocument.create();
  pdf.addPage([20000, 20000]);
  await assert.rejects(renderIsolatedReceiptPage(Buffer.from(await pdf.save()), 1),
    { code: 'DP_PAYROLL_RECEIPT_PAGE_OVERSIZE' });
});

test('rasterização real gera uma página sem texto oculto ou anexo de origem', async () => {
  const source = await PDFDocument.create(), font = await source.embedFont(StandardFonts.Helvetica);
  const page = source.addPage([595, 842]);
  page.drawText('RECIBO DEMO - Pessoa A - Matricula 42', { x: 40, y: 720, font, size: 14, color: rgb(0, 0, 0) });
  page.drawText('HIDDEN-THIRD-PARTY', { x: 40, y: 680, font, size: 10, color: rgb(1, 1, 1) });
  await source.attach(Buffer.from('PRIVATE-THIRD-PARTY'), 'hidden-third-party.txt', { mimeType: 'text/plain' });
  const original = Buffer.from(await source.save());
  const isolated = await renderIsolatedReceiptPage(original, 1);
  assert.ok(isolated.subarray(0, 5).equals(Buffer.from('%PDF-')));
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loading = pdfjs.getDocument({ data: new Uint8Array(isolated) });
  try {
    const result = await loading.promise;
    assert.equal(result.numPages, 1);
    assert.equal((await result.getPage(1).then((p) => p.getTextContent())).items.length, 0);
    assert.equal(await result.getAttachments(), null);
    const folder = join(process.cwd(), '.ai-work', 'development-technology', '2026-12-08-conferencia-organizacao', 'pdf-check');
    await mkdir(folder, { recursive: true });
    await Promise.all([writeFile(join(folder, 'source.pdf'), original), writeFile(join(folder, 'receipt.pdf'), isolated)]);
    const { createCanvas } = await import('@napi-rs/canvas');
    const renderedPage = await result.getPage(1), viewport = renderedPage.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await renderedPage.render({ canvasContext: canvas.getContext('2d') as never, viewport, canvas: canvas as never }).promise;
    await writeFile(join(folder, 'receipt.png'), canvas.toBuffer('image/png'));
  } finally { await loading.destroy().catch(() => undefined); }
});

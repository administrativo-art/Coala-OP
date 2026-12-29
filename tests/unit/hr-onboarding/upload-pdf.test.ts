import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { classifyHrUploadPdf } from '../../../src/features/hr/lib/upload-pdf';

test('aceita um PDF comum com objetos compactados', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  assert.equal(await classifyHrUploadPdf(await pdf.save()), 'readable');
});

test('aceita um PDF cujo título contém a sequência que provocava o falso positivo', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.context.lookup(pdf.context.trailerInfo.Info, PDFDict).set(PDFName.of('Title'), PDFString.of('Documento /Encrypt'));
  const bytes = Buffer.from(await pdf.save({ useObjectStreams: false }));

  assert.ok(bytes.includes(Buffer.from('/Encrypt')));
  assert.equal(await classifyHrUploadPdf(bytes), 'readable');
});

// Ambos os PDFs sintéticos foram gerados com CoreGraphics. O segundo abre sem senha de usuário.
for (const name of ['hr-upload-password.pdf', 'hr-upload-owner-only.pdf']) {
  test(`identifica a criptografia de ${name}`, async () => {
    const fixture = await readFile(new URL(`../../fixtures/pdf/${name}`, import.meta.url));
    assert.equal(await classifyHrUploadPdf(fixture), 'encrypted');
  });
}

test('distingue um PDF truncado de um PDF criptografado', async () => {
  assert.equal(await classifyHrUploadPdf(Buffer.from('%PDF-1.7\n')), 'unreadable');
});

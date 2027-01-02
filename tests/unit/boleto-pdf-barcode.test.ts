import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { validatedCollectionBarcode } from '../../src/features/financial/payment-requests/inbox-barcode';
import { normalizedBankSlipLine } from '../../src/features/financial/inbox/parser';
import { readBankSlipGraphicsFromPdf, readPrintedSlipLine, verifyBankSlipPdf } from '../../src/features/financial/payment-requests/boleto-pdf-barcode';

const require = createRequire(import.meta.url);
const writerBinary = readFileSync(require.resolve('zxing-wasm/writer/zxing_writer.wasm'));
prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(writerBinary).buffer } });

function bankCode(lastDigit: number) {
  const sample = '34190000000000000123456789012345678901234560';
  for (let digit = 0; digit < 10; digit++) {
    const candidate = sample.slice(0, 4) + digit + sample.slice(5, -1) + lastDigit;
    if (normalizedBankSlipLine(candidate)) return candidate;
  }
  throw new Error('Não foi possível construir código sintético');
}

async function boleto(codes: string[], text?: string) {
  const document = await PDFDocument.create();
  for (const code of codes.length ? codes : [null]) {
    const page = document.addPage([595, 842]);
    if (code) {
      const { image } = await writeBarcode(code, { format: 'ITF', scale: 3, addHRT: false });
      assert.ok(image);
      const bitmap = await document.embedPng(await image.arrayBuffer());
      page.drawImage(bitmap, { x: 36, y: 40, width: 460, height: 70 });
    }
    if (text) page.drawText(text, { x: 36, y: 180, size: 10 });
  }
  return Buffer.from(await document.save());
}

test('lê a linha válida em PDF só com código de barras', async () => {
  const code = bankCode(1);
  assert.deepEqual(await readBankSlipGraphicsFromPdf(await boleto([code])), { status: 'confirmed', line: normalizedBankSlipLine(code) });
});

test('recusa duas linhas distintas e código com dígito inválido', async () => {
  const code = bankCode(2);
  const invalid = code.slice(0, 4) + ((Number(code[4]) + 1) % 10) + code.slice(5);
  assert.deepEqual(await readBankSlipGraphicsFromPdf(await boleto([code, bankCode(3)])), { status: 'blocked' });
  assert.deepEqual(await readBankSlipGraphicsFromPdf(await boleto([invalid])), { status: 'blocked' });
});

test('linha textual correta não libera PDF com código gráfico divergente', async () => {
  const expected = normalizedBankSlipLine(bankCode(1))!;
  assert.equal(await verifyBankSlipPdf(await boleto([bankCode(2)], expected), expected), false);
  assert.equal(await verifyBankSlipPdf(await boleto([bankCode(1)], expected), expected), true);
});

test('recusa linha textual com dígito inválido mesmo que coincida com a solicitação', async () => {
  const valid = normalizedBankSlipLine(bankCode(1))!;
  const invalid = ((Number(valid[0]) + 1) % 10) + valid.slice(1);
  assert.equal(await verifyBankSlipPdf(await boleto([], invalid), invalid), false);
  assert.equal(await verifyBankSlipPdf(await boleto([], valid), valid), true);
});

test('confirma código válido de arrecadação impresso em formato gráfico', async () => {
  const code = Array.from({ length: 10 }, (_, digit) => `846${digit}${'0'.repeat(39)}1`)
    .find(candidate => validatedCollectionBarcode(candidate));
  assert.ok(code);
  assert.equal(await verifyBankSlipPdf(await boleto([code]), code), true);
});


async function printedSlip(lines: readonly string[], graphical?: string) {
  const pdf = graphical ? await PDFDocument.load(await boleto([graphical])) : await PDFDocument.create();
  const page = graphical ? pdf.getPage(0) : pdf.addPage([595, 842]);
  const font = join(process.cwd(), 'node_modules/@fontsource/caladea/files/caladea-latin-400-normal.woff');
  assert.ok(GlobalFonts.registerFromPath(font, 'Coala OCR fixture'));
  const canvas = createCanvas(1500, 120 * lines.length);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  ctx.font = '52px "Coala OCR fixture"';
  for (const [index, line] of lines.entries()) ctx.fillText(line, 24, index * 120 + 75);
  const raster = await pdf.embedPng(canvas.toBuffer('image/png'));
  page.drawImage(raster, { x: 30, y: 330, width: 535, height: 42.8 * lines.length });
  return Buffer.from(await pdf.save());
}

test('D6 aceita a linha visível como imagem quando o gráfico é inconclusivo', async () => {
  const expected = normalizedBankSlipLine(bankCode(1))!;
  assert.equal(await verifyBankSlipPdf(await printedSlip([expected]), expected), true);
});

test('D6 recusa dígito inválido, duas linhas e linha diferente da solicitação', async () => {
  const expected = normalizedBankSlipLine(bankCode(1))!;
  const other = normalizedBankSlipLine(bankCode(2))!;
  const invalid = ((Number(expected[0]) + 1) % 10) + expected.slice(1);
  for (const lines of [[invalid], [expected, other], [other]]) {
    assert.equal(await verifyBankSlipPdf(await printedSlip(lines), expected), false);
  }
});

test('D6 recusa gráfico legível divergente mesmo com linha impressa correta', async () => {
  const expected = normalizedBankSlipLine(bankCode(1))!;
  assert.equal(await verifyBankSlipPdf(await printedSlip([expected], bankCode(2)), expected), false);
});

test('D6 recusa a segunda leitura óptica enquanto outra está em execução', async () => {
  const expected = normalizedBankSlipLine(bankCode(1))!;
  const image = await printedSlip([expected]);
  const results = await Promise.all([readPrintedSlipLine(image), readPrintedSlipLine(image)]);
  assert.equal(results.filter(Boolean).length, 1);
});


test('D6 encerra o processo ao vencer o prazo e volta a aceitar uma leitura', async () => {
  const expected = normalizedBankSlipLine(bankCode(1))!;
  const image = await printedSlip([expected]);
  assert.equal(await readPrintedSlipLine(image, 1), null);
  assert.equal(await readPrintedSlipLine(image), expected);
});

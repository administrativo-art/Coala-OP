import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { validatedCollectionBarcode } from '../../src/features/financial/payment-requests/inbox-barcode';
import { normalizedBankSlipLine } from '../../src/features/financial/inbox/parser';
import { readBankSlipGraphicsFromPdf, verifyBankSlipPdf } from '../../src/features/financial/payment-requests/boleto-pdf-barcode';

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

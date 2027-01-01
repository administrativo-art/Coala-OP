import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createCanvas } from '@napi-rs/canvas';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

import { normalizedBankSlipLine, paymentBarcodeLinesFromText } from '@/features/financial/inbox/parser';
import { extractDeterministicFinancialDocumentText } from '@/features/financial/inbox/document-text';
import { validatedCollectionBarcode } from './inbox-barcode';

const MAX_PAGES = 6;
const MAX_SIDE = 4200;
const MAX_SYMBOLS = 8;
let readerPrepared = false;

function prepareReader() {
  if (readerPrepared) return;
  const require = createRequire(import.meta.url);
  const binary = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(binary).buffer } });
  readerPrepared = true;
}

function verifiedPaymentCode(value: string) {
  return normalizedBankSlipLine(value) ?? validatedCollectionBarcode(value)?.barcode ?? null;
}

type BarcodeRead = { status: 'confirmed'; line: string } | { status: 'absent' | 'blocked' };

/** Reads a printed linear barcode, without OCR or network access. */
export async function readBankSlipGraphicsFromPdf(buffer: Buffer): Promise<BarcodeRead> {
  prepareReader();
  const pdfjs = await import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), maxImageSize: 16_000_000 });
  try {
    const document = await task.promise;
    if (!document.numPages || document.numPages > MAX_PAGES) return { status: 'blocked' };
    const codes = new Set<string>();
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      const bounds = page.getViewport({ scale: 1 });
      if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width < 1 || bounds.height < 1) return { status: 'blocked' };
      const viewport = page.getViewport({ scale: Math.min(4, MAX_SIDE / Math.max(bounds.width, bounds.height)) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = canvas.getContext('2d');
      await page.render({ canvasContext: context as never, viewport, canvas: canvas as never, background: '#ffffff' }).promise;
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const pixels = { data: new Uint8ClampedArray(image.data), width: image.width, height: image.height, colorSpace: 'srgb' as const };
      const symbols = await readBarcodes(pixels, { formats: ['ITF', 'Code128'], maxNumberOfSymbols: MAX_SYMBOLS });
      if (symbols.length >= MAX_SYMBOLS) return { status: 'blocked' };
      for (const symbol of symbols) {
        if (!/^\d{44}$/.test(symbol.text)) continue;
        const code = verifiedPaymentCode(symbol.text);
        if (!code || !symbol.isValid) return { status: 'blocked' };
        codes.add(code);
        if (codes.size > 1) return { status: 'blocked' };
      }
      page.cleanup();
    }
    const line = codes.values().next().value;
    return line ? { status: 'confirmed', line } : { status: 'absent' };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

export async function verifyBankSlipPdf(buffer: Buffer, expectedLine: string) {
  const expected = verifiedPaymentCode(expectedLine);
  if (!expected) return false;
  const extracted = await extractDeterministicFinancialDocumentText({
    buffer, filename: 'boleto.pdf', contentType: 'application/pdf',
  });
  if (!extracted.complete) return false;
  const lines = new Set(paymentBarcodeLinesFromText(extracted.text).map(verifiedPaymentCode));
  if (lines.has(null) || lines.size > 1 || (lines.size === 1 && !lines.has(expected))) return false;
  const visual = await readBankSlipGraphicsFromPdf(buffer);
  if (visual.status === 'blocked') return false;
  return visual.status === 'confirmed' ? visual.line === expected : lines.size === 1;
}

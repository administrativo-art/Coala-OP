import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import type { PDFPageProxy } from 'pdfjs-dist';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

import { normalizedBankSlipLine, paymentBarcodeLinesFromText } from '@/features/financial/inbox/parser';
import { extractDeterministicFinancialDocumentText } from '@/features/financial/inbox/document-text';
import { validatedCollectionBarcode } from './inbox-barcode';

const MAX_PAGES = 6;
const MAX_SIDE = 4200;
const MAX_SYMBOLS = 8;
const PRINTED_READ_TIMEOUT_MS = 15_000;
let readerPrepared = false;
let printedReadInProgress = false;

function prepareReader() {
  if (readerPrepared) return;
  const wasmPath = join(process.cwd(), 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm');
  const binary = readFileSync(wasmPath);
  prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(binary).buffer } });
  readerPrepared = true;
}

function verifiedPaymentCode(value: string) {
  return normalizedBankSlipLine(value) ?? validatedCollectionBarcode(value)?.barcode ?? null;
}

type BarcodeRead = { status: 'confirmed'; line: string } | { status: 'absent' | 'blocked' };

async function rasterizeSlipPage(page: PDFPageProxy) {
  const bounds = page.getViewport({ scale: 1 });
  if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width < 1 || bounds.height < 1) return null;
  const viewport = page.getViewport({ scale: Math.min(4, MAX_SIDE / Math.max(bounds.width, bounds.height)) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext('2d');
  await page.render({ canvasContext: context as never, viewport, canvas: canvas as never, background: '#ffffff' }).promise;
  return canvas;
}

/** Reads a printed linear barcode through a local decoder. */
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
      const canvas = await rasterizeSlipPage(page);
      if (!canvas) return { status: 'blocked' };
      const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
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

export async function readPrintedSlipLine(buffer: Buffer, timeoutMs = PRINTED_READ_TIMEOUT_MS) {
  if (printedReadInProgress) return null;
  const languageData = join(process.cwd(), 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
  const script = join(process.cwd(), 'src/features/financial/payment-requests/boleto-printed-ocr.cjs');
  if (!existsSync(languageData) || !existsSync(script)) return null;

  printedReadInProgress = true;
  try {
    return await new Promise<string | null>(resolve => {
      // Um processo separado permite encerrar inclusive o WASM e o worker interno no prazo.
      const child = execFile(process.execPath, [script], {
        cwd: process.cwd(),
        env: { PATH: process.env.PATH ?? '', TZ: 'UTC', NODE_ENV: process.env.NODE_ENV ?? 'production' },
        encoding: 'utf8',
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024,
      }, (error, stdout) => {
        const line = !error && stdout.match(/^COALA_PRINTED_LINE (\d{47,48})$/m)?.[1];
        resolve(line ? verifiedPaymentCode(line) : null);
      });
      child.stdin?.on('error', () => {});
      child.stdin?.end(buffer);
    });
  } finally {
    printedReadInProgress = false;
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
  if (visual.status === 'confirmed') return visual.line === expected;
  return (await readPrintedSlipLine(buffer)) === expected;
}

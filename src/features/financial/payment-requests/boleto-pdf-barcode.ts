import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createCanvas } from '@napi-rs/canvas';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

import { normalizedBankSlipLine } from '@/features/financial/inbox/parser';

const MAX_PAGES = 6;
const MAX_SIDE = 4200;
const MAX_SYMBOLS = 8;
let readerPrepared = false;

function prepareReader() {
  if (readerPrepared) return;
  const require = createRequire(import.meta.url);
  const binary = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(binary) } });
  readerPrepared = true;
}

/** Reads a printed linear barcode, without OCR or network access. */
export async function readSingleBankSlipBarcodeFromPdf(buffer: Buffer) {
  prepareReader();
  const pdfjs = await import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), maxImageSize: 16_000_000 });
  try {
    const document = await task.promise;
    if (!document.numPages || document.numPages > MAX_PAGES) return null;
    const codes = new Set<string>();
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      const bounds = page.getViewport({ scale: 1 });
      if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width < 1 || bounds.height < 1) return null;
      const viewport = page.getViewport({ scale: Math.min(4, MAX_SIDE / Math.max(bounds.width, bounds.height)) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = canvas.getContext('2d');
      await page.render({ canvasContext: context as never, viewport, canvas: canvas as never, background: '#ffffff' }).promise;
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const pixels = { data: image.data, width: image.width, height: image.height, colorSpace: 'srgb' as const };
      const symbols = await readBarcodes(pixels, { formats: ['ITF', 'Code128'], maxNumberOfSymbols: MAX_SYMBOLS });
      if (symbols.length >= MAX_SYMBOLS) return null;
      for (const symbol of symbols) {
        const code = /^\d{44}$/.test(symbol.text) ? normalizedBankSlipLine(symbol.text) : null;
        if (!code || !symbol.isValid) return null;
        codes.add(code);
        if (codes.size > 1) return null;
      }
      page.cleanup();
    }
    return codes.values().next().value ?? null;
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

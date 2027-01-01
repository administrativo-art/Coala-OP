import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import type { PDFDocumentLoadingTask, PDFPageProxy } from 'pdfjs-dist';
import type { Worker } from 'tesseract.js';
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

function printedLines(text: string) {
  const formattedBankLine = /(?<!\d)\d{5}\.\d{5}[ \t]+\d{5}\.\d{6}[ \t]+\d{5}\.\d{6}[ \t]+\d[ \t]+\d{14}(?!\d)/g;
  const longDigitRun = /\d(?:[ .\t-]*\d){46,}/g;

  return text.split(/\r?\n/).flatMap(row => {
    const formatted = row.match(formattedBankLine) ?? [];
    const other = row.replace(formattedBankLine, '|').match(longDigitRun) ?? [];
    return [...formatted, ...other].map(line => line.replace(/\D/g, ''));
  });
}

async function readPrintedSlipLine(buffer: Buffer) {
  if (printedReadInProgress) return null;
  const langPath = join(process.cwd(), 'node_modules/@tesseract.js-data/eng/4.0.0_best_int');
  if (!existsSync(join(langPath, 'eng.traineddata.gz'))) return null;

  printedReadInProgress = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Tempo de leitura óptica excedido.')), PRINTED_READ_TIMEOUT_MS);
  });
  const bounded = <T>(work: Promise<T>) => Promise.race([work, deadline]);
  let startingWorker: Promise<Worker> | undefined;
  let worker: Worker | undefined;
  let task: PDFDocumentLoadingTask | undefined;

  try {
    // O modelo é lido do disco e a imagem permanece no processo local.
    const { createWorker, OEM, PSM } = await bounded(import('tesseract.js'));
    startingWorker = createWorker('eng', OEM.LSTM_ONLY, { langPath, cacheMethod: 'none', errorHandler: () => {} });
    worker = await bounded(startingWorker);
    await bounded(worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '240' }));
    const pdfjs = await bounded(import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs'));
    task = pdfjs.getDocument({ data: new Uint8Array(buffer), maxImageSize: 16_000_000, useSystemFonts: true });
    const document = await bounded(task.promise);
    if (!document.numPages || document.numPages > MAX_PAGES) return null;
    const lines: string[] = [];
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await bounded(document.getPage(index));
      const canvas = await bounded(rasterizeSlipPage(page));
      if (!canvas) return null;
      const { data } = await bounded(worker.recognize(canvas.toBuffer('image/png')));
      page.cleanup();
      lines.push(...printedLines(data.text));
      if (lines.length > 1) return null;
    }
    const [line] = lines;
    return line?.length === 47 || line?.length === 48 ? verifiedPaymentCode(line) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (startingWorker && !worker) {
      // Se a inicialização ultrapassar o prazo, deixe a vaga ocupada até o worker ser encerrado.
      void startingWorker.then(lateWorker => lateWorker.terminate()).catch(() => undefined).finally(() => {
        printedReadInProgress = false;
      });
    } else {
      await Promise.allSettled([worker?.terminate(), task?.destroy()]);
      printedReadInProgress = false;
    }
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

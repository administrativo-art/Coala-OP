const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const { createWorker, OEM, PSM } = require('tesseract.js');

const MAX_PAGES = 6;
const MAX_SIDE = 4200;

function printedLines(text) {
  const formattedBankLine = /(?<!\d)\d{5}\.\d{5}[ \t]+\d{5}\.\d{6}[ \t]+\d{5}\.\d{6}[ \t]+\d[ \t]+\d{14}(?!\d)/g;
  const longDigitRun = /\d(?:[ .\t-]*\d){46,}/g;
  return text.split(/\r?\n/).flatMap(row => {
    const formatted = row.match(formattedBankLine) ?? [];
    const other = row.replace(formattedBankLine, '|').match(longDigitRun) ?? [];
    return [...formatted, ...other].map(line => line.replace(/\D/g, ''));
  });
}

async function readPrintedLines(buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(buffer), maxImageSize: 16_000_000, useSystemFonts: true, verbosity: 0 });
  let worker;
  try {
    const document = await task.promise;
    if (!document.numPages || document.numPages > MAX_PAGES) return null;
    const langPath = join(process.cwd(), 'node_modules/@tesseract.js-data/eng/4.0.0_best_int');
    worker = await createWorker('eng', OEM.LSTM_ONLY, { langPath, cacheMethod: 'none', errorHandler: () => {} });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '240' });
    const lines = [];
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      const bounds = page.getViewport({ scale: 1 });
      if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width < 1 || bounds.height < 1) return null;
      const viewport = page.getViewport({ scale: Math.min(4, MAX_SIDE / Math.max(bounds.width, bounds.height)) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas, background: '#ffffff' }).promise;
      const { data } = await worker.recognize(canvas.toBuffer('image/png'));
      page.cleanup();
      lines.push(...printedLines(data.text));
      if (lines.length > 1) return null;
    }
    const [line] = lines;
    return line?.length === 47 || line?.length === 48 ? line : null;
  } finally {
    await Promise.allSettled([worker?.terminate(), task.destroy()]);
  }
}

readPrintedLines(readFileSync(0))
  .then(line => process.stdout.write(`COALA_PRINTED_LINE ${line ?? ''}\n`))
  .catch(() => { process.exitCode = 1; });

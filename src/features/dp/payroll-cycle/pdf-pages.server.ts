import 'server-only';

import { createHash } from 'node:crypto';

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 1000;
const MAX_PAGE_TEXT = 20_000;
const MAX_BATCH = 10;

/** Reads a bounded page range; never truncates a page or silently ignores remaining PDF pages. */
export async function readPayrollPdfPages(bytes: Buffer, options: { startPage: number; limit: number }) {
  if (bytes.length < 5 || bytes.length > MAX_PDF_BYTES || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('O extrato deve ser um PDF íntegro de até 25 MiB.');
  }
  if (!Number.isInteger(options.startPage) || options.startPage < 1 || !Number.isInteger(options.limit)
    || options.limit < 1 || options.limit > MAX_BATCH) throw new Error('Lote de páginas inválido.');
  const pdfjs = await import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs');
  const loading = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 });
  try {
    const document = await loading.promise;
    if (document.numPages > MAX_PAGES) throw new Error('O extrato excede 1000 páginas; segregue o arquivo antes de continuar.');
    if (options.startPage > document.numPages) throw new Error('Página inicial fora do extrato.');
    const end = Math.min(document.numPages, options.startPage + options.limit - 1);
    const pages = [];
    for (let pageNumber = options.startPage; pageNumber <= end; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items.filter((item) => 'str' in item)
        .map((item) => `${item.str}${'hasEOL' in item && item.hasEOL ? '\n' : ' '}`).join('').trim();
      if (!text || text.length > MAX_PAGE_TEXT) throw new Error(`A página ${pageNumber} não tem texto extraível dentro do limite; requer triagem.`);
      pages.push({ pageNumber, text, textHash: createHash('sha256').update(text).digest('hex') });
    }
    return { pageCount: document.numPages, pages, nextPage: end < document.numPages ? end + 1 : null };
  } finally {
    await loading.destroy().catch(() => undefined);
  }
}

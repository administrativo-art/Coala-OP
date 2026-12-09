import 'server-only';

import { createHash } from 'node:crypto';
import { AppError } from '@/lib/observability/app-error';
import { PAYROLL_SIGNATURE_GEOMETRY } from '@/features/dp/time-adjustments/closing-package';

const fail = (code: string) => new AppError({ code, kind: 'CONFLICT',
  safeMessage: 'O arquivo devolvido não preserva integralmente o pacote enviado; reconcilie a assinatura.' });
const MAX_PAGES = 50;
const MAX_PIXELS_PER_PAGE = 5_000_000;
const MAX_PIXELS_TOTAL = 40_000_000;
// Only ink inside the actual final-term signature field may differ. The label,
// line, printed name, science text, mirror and receipt remain compared.
const SIGNATURE_BOX = PAYROLL_SIGNATURE_GEOMETRY.ink;

async function bounded<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(fail('DP_PAYSLIP_SIGNED_RENDER_TIMEOUT')), 15_000);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

/** Compare every visible pixel against the exact original; only the reserved term signature box is masked. */
export async function assertSignedPayrollContent(original: Buffer, signed: Buffer): Promise<{ pageCount: number }> {
  if (original.length > 20 * 1024 * 1024 || signed.length > 30 * 1024 * 1024
    || original.subarray(0, 5).toString() !== '%PDF-' || signed.subarray(0, 5).toString() !== '%PDF-')
    throw fail('DP_PAYSLIP_SIGNED_CONTENT_INVALID');
  const pdfjs = await import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const left = pdfjs.getDocument({ data: new Uint8Array(original), useSystemFonts: true });
  const right = pdfjs.getDocument({ data: new Uint8Array(signed), useSystemFonts: true });
  try {
    const [a, b] = await bounded(Promise.all([left.promise, right.promise]));
    if (a.numPages < 3 || a.numPages > MAX_PAGES || b.numPages !== a.numPages)
      throw fail('DP_PAYSLIP_SIGNED_PAGE_COUNT_CHANGED');
    let pixels = 0;
    for (let index = 1; index <= a.numPages; index += 1) {
      const pages = await bounded(Promise.all([a.getPage(index), b.getPage(index)]));
      const dimensions = pages.map((page) => page.getViewport({ scale: 1 }));
      const width = Math.ceil(dimensions[0].width), height = Math.ceil(dimensions[0].height);
      if (width !== Math.ceil(dimensions[1].width) || height !== Math.ceil(dimensions[1].height)
        || width < 1 || height < 1 || width * height > MAX_PIXELS_PER_PAGE
        || (pixels += width * height) > MAX_PIXELS_TOTAL)
        throw fail('DP_PAYSLIP_SIGNED_PAGE_SIZE_CHANGED');
      const hashes: string[] = [];
      for (let side = 0; side < 2; side += 1) {
        const canvas = createCanvas(width, height), context = canvas.getContext('2d');
        context.fillStyle = '#ffffff'; context.fillRect(0, 0, width, height);
        await bounded(pages[side].render({ canvasContext: context as never,
          viewport: dimensions[side], canvas: canvas as never }).promise);
        const data = context.getImageData(0, 0, width, height).data;
        const digest = createHash('sha256');
        const mask = index === a.numPages;
        const x1 = Math.floor(SIGNATURE_BOX.left), x2 = Math.ceil(SIGNATURE_BOX.right);
        const y1 = Math.floor(height - SIGNATURE_BOX.top), y2 = Math.ceil(height - SIGNATURE_BOX.bottom);
        for (let y = 0; y < height; y += 1) {
          const row = Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4);
          if (mask && y >= y1 && y < y2) {
            digest.update(row.subarray(0, Math.min(x1, width) * 4));
            digest.update(row.subarray(Math.min(x2, width) * 4));
          } else digest.update(row);
        }
        hashes.push(digest.digest('hex'));
      }
      if (hashes[0] !== hashes[1]) throw fail('DP_PAYSLIP_SIGNED_VISIBLE_CONTENT_CHANGED');
      await Promise.all(pages.map((page) => page.cleanup()));
    }
    return { pageCount: a.numPages };
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw fail('DP_PAYSLIP_SIGNED_CONTENT_INVALID');
  } finally { await Promise.all([left.destroy(), right.destroy()].map((p) => p.catch(() => undefined))); }
}

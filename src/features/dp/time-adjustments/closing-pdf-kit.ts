/**
 * Visual Coala dos documentos do fechamento (decisão do programador, 02/12/2026): logotipo, papel timbrado e blocos de
 * tabela. Todo texto passa por `pdfSafe`; o rodapé do timbrado fica livre.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';

import { wrap } from '@/features/dp/rep-p/receipt';

/** Fontes padrão do PDF só codificam WinAnsi: emoji ou outro símbolo digitado num motivo viraria erro de geração. */
export const pdfSafe = (value: string) => value.normalize('NFC').replace(/[^\x20-\x7E -ÿ–—‘’“”•…€]/gu, '?');

const hex = (value: string) => rgb(parseInt(value.slice(1, 3), 16) / 255, parseInt(value.slice(3, 5), 16) / 255, parseInt(value.slice(5, 7), 16) / 255);
export const COLORS = {
  pink: hex('#ef4f9a'), wine: hex('#a52a5e'), teal: hex('#42b9d0'), tealDark: hex('#1d7f93'), ink: hex('#1a1b1f'), muted: hex('#6b6a73'),
  line: hex('#e6e3de'), soft: hex('#f7f5f2'), pinkSoft: hex('#fdeaf3'), tealSoft: hex('#e4f5f8'), amber: hex('#b4621a'), amberSoft: hex('#fdf0e0'),
  red: hex('#b3261e'), redSoft: hex('#fbe7e6'), white: rgb(1, 1, 1),
};
export const PAGE = { width: 595.28, height: 841.89, margin: 36, bottom: 82, footer: 71 };
export const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;

const asset = (name: string) => readFileSync(path.join(process.cwd(), 'src/features/hr/documents/assets', name));

export type TextOptions = { size?: number; font?: 'regular' | 'bold' | 'mono'; color?: RGB; width?: number };
export type Column = { title: string; x: number; width: number; align?: 'right'; font?: 'regular' | 'bold' | 'mono' };
export type Cell = string | { text: string; color: RGB; font?: 'regular' | 'bold' | 'mono' };

export async function createKit(document: PDFDocument, { landscape = false } = {}) {
  const sheet = landscape ? { width: PAGE.height, height: PAGE.width } : { width: PAGE.width, height: PAGE.height };
  const contentWidth = sheet.width - PAGE.margin * 2;
  const fonts = { regular: await document.embedFont(StandardFonts.Helvetica), bold: await document.embedFont(StandardFonts.HelveticaBold),
    mono: await document.embedFont(StandardFonts.Courier) } satisfies Record<string, PDFFont>;
  const overlay: PDFImage = await document.embedPng(asset('coala-shakes-letterhead-overlay-a4-v2.png'));
  const logo: PDFImage = await document.embedPng(asset('coala-shakes-letterhead-mark-v1.png'));
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const margin = PAGE.margin;

  const add = () => {
    page = document.addPage([sheet.width, sheet.height]);
    if (landscape) {
      // O timbre pronto é A4 em pé: deitado, a faixa e a marca são redesenhadas para não distorcer.
      const steps = 48;
      for (let step = 0; step < steps; step++) {
        const mix = Math.max(0, step / (steps - 1) - 0.5) * 2;
        const channel = (from: number, to: number) => from + (to - from) * mix;
        page.drawRectangle({ x: step * sheet.width / steps, y: sheet.height - 4, width: sheet.width / steps + 0.5, height: 4,
          color: rgb(channel(0.937, 0.259), channel(0.31, 0.725), channel(0.604, 0.816)) });
      }
      const width = 58;
      page.drawImage(logo, { x: sheet.width - margin - width, y: 16, width, height: logo.height * (width / logo.width) });
    } else page.drawImage(overlay, { x: 0, y: 0, width: sheet.width, height: sheet.height });
    pages.push(page);
    y = sheet.height - margin;
  };
  const ensure = (height: number) => { if (y - height < PAGE.bottom) { add(); return true; } return false; };
  /** Escreve a partir da linha de base `at`, quebrando na largura; devolve a altura ocupada. */
  const put = (value: string, x: number, at: number, options: TextOptions = {}) => {
    const size = options.size ?? 8.5; const font = fonts[options.font ?? 'regular'];
    const lines = wrap(pdfSafe(value), font, size, options.width ?? margin + contentWidth - x);
    lines.forEach((line, index) => page.drawText(line, { x, y: at - index * (size + 2.5), size, font, color: options.color ?? COLORS.ink }));
    return lines.length * (size + 2.5);
  };
  const right = (value: string, x: number, at: number, options: TextOptions = {}) => {
    const size = options.size ?? 8.5; const font = fonts[options.font ?? 'regular']; const safe = pdfSafe(value);
    page.drawText(safe, { x: x - font.widthOfTextAtSize(safe, size), y: at, size, font, color: options.color ?? COLORS.ink });
  };
  const box = (x: number, top: number, width: number, height: number, color: RGB, radius = 6) => {
    const k = Math.min(radius, width / 2, height / 2);
    page.drawSvgPath(`M ${k} 0 H ${width - k} Q ${width} 0 ${width} ${k} V ${height - k} Q ${width} ${height} ${width - k} ${height} H ${k} Q 0 ${height} 0 ${height - k} V ${k} Q 0 0 ${k} 0 Z`,
      { x, y: top, color, borderWidth: 0 });
  };
  const paragraph = (value: string, options: TextOptions & { gap?: number } = {}) => {
    const size = options.size ?? 8.5;
    const lines = wrap(pdfSafe(value), fonts[options.font ?? 'regular'], size, contentWidth);
    for (const line of lines) { ensure(size + 3); put(line, margin, y - size, options); y -= size + 2.5; }
    y -= options.gap ?? 3;
  };
  const space = (height: number) => { y -= height; };
  const section = (title: string, keep = 40) => {
    ensure(keep + 20);
    y -= 8;
    box(margin, y, 3, 11, COLORS.pink, 1.5);
    put(title, margin + 9, y - 9, { size: 10.5, font: 'bold' });
    y -= 19;
  };
  /** Cabeçalho de documento; o logotipo vai só na primeira página. */
  const heading = (kicker: string, title: string, subtitle: string) => {
    if (pages.length === 1) {
      const width = 78; const height = logo.height * (width / logo.width);
      page.drawImage(logo, { x: sheet.width - margin - width, y: sheet.height - 22 - height, width, height });
    }
    put(kicker.toUpperCase(), margin, y - 8, { size: 7.5, font: 'bold', color: COLORS.pink });
    y -= 14;
    const titleHeight = put(title, margin, y - 17, { size: 17, font: 'bold', width: contentWidth - 90 });
    y -= titleHeight + 4;
    y -= put(subtitle, margin, y - 8, { size: 8.5, color: COLORS.muted, width: contentWidth - 90 }) + 10;
  };
  const table = (columns: Column[], rows: Cell[][], options: { size?: number } = {}) => {
    const size = options.size ?? 8;
    const header = () => {
      box(margin, y, contentWidth, 16, COLORS.ink, 5);
      columns.forEach((column) => column.align === 'right'
        ? right(column.title, column.x + column.width, y - 11, { size: 6.8, font: 'bold', color: COLORS.white })
        : put(column.title, column.x, y - 11, { size: 6.8, font: 'bold', color: COLORS.white, width: column.width }));
      y -= 19;
    };
    ensure(40);
    header();
    rows.forEach((row, index) => {
      const cells = row.map((cell, i) => {
        const value = typeof cell === 'string' ? { text: cell, color: COLORS.ink, font: columns[i].font } : { ...cell, font: cell.font ?? columns[i].font };
        const font = fonts[value.font ?? 'regular'];
        return { ...value, lines: wrap(pdfSafe(value.text), font, size, columns[i].width), face: font };
      });
      const height = Math.max(...cells.map((cell) => cell.lines.length)) * (size + 2.5) + 6;
      if (ensure(height)) header();
      if (index % 2) box(margin, y + 2, contentWidth, height, COLORS.soft, 4);
      cells.forEach((cell, i) => cell.lines.forEach((line, n) => {
        const column = columns[i];
        const x = column.align === 'right' ? column.x + column.width - cell.face.widthOfTextAtSize(line, size) : column.x;
        page.drawText(line, { x, y: y - size - n * (size + 2.5), size, font: cell.face, color: cell.color });
      }));
      y -= height;
    });
    y -= 4;
  };
  /**
   * Bloco delimitado: título, situação à direita e linhas "rótulo: texto". Não é partido entre páginas, salvo se for
   * maior que uma página inteira.
   */
  const entry = (title: string, status: { text: string; color: RGB; background: RGB }, rows: Array<[string, string]>) => {
    const size = 8.5; const line = size + 2.5; const label = 92; const inner = contentWidth - 24 - label;
    const wrapped = rows.map(([name, value]) => ({ name, lines: wrap(pdfSafe(value), fonts.regular, size, inner) }));
    const height = 24 + wrapped.reduce((total, row) => total + row.lines.length * line + 2, 0) + 6;
    const fits = height <= sheet.height - margin - PAGE.bottom;
    ensure(fits ? height + 6 : 60);
    if (fits) {
      box(margin, y, contentWidth, height, COLORS.line, 7);
      box(margin + 0.8, y - 0.8, contentWidth - 1.6, height - 1.6, COLORS.white, 6.4);
    }
    box(margin + 0.8, y - 0.8, contentWidth - 1.6, 19, COLORS.soft, 6);
    put(title, margin + 12, y - 13, { size: 9, font: 'bold', width: contentWidth - 160 });
    const pill = fonts.bold.widthOfTextAtSize(pdfSafe(status.text), 7) + 16;
    box(margin + contentWidth - 10 - pill, y - 4, pill, 13, status.background, 6.5);
    put(status.text, margin + contentWidth - 2 - pill, y - 13, { size: 7, font: 'bold', color: status.color, width: pill });
    y -= 24;
    for (const row of wrapped) {
      ensure(line);
      put(row.name, margin + 12, y - size, { size: 7.4, font: 'bold', color: COLORS.muted, width: label - 6 });
      for (const text of row.lines) { ensure(line); put(text, margin + 12 + label, y - size, { size, width: inner + 2 }); y -= line; }
      y -= 2;
    }
    y -= 12;
  };
  /** Cartões de resumo em até quatro colunas. */
  const cards = (items: Array<{ label: string; value: string; hint: string; color?: RGB; background?: RGB }>) => {
    const width = (contentWidth - 18) / 4;
    for (let start = 0; start < items.length; start += 4) {
      ensure(60);
      items.slice(start, start + 4).forEach((item, index) => {
        const x = margin + index * (width + 6);
        box(x, y, width, 52, item.background ?? COLORS.soft, 9);
        put(item.label.toUpperCase(), x + 9, y - 13, { size: 6.2, font: 'bold', color: COLORS.muted, width: width - 14 });
        put(item.value, x + 9, y - 32, { size: 15, font: 'bold', color: item.color ?? COLORS.ink, width: width - 14 });
        put(item.hint, x + 9, y - 44, { size: 6.4, color: COLORS.muted, width: width - 14 });
      });
      y -= 58;
    }
  };
  const footer = (text: string) => pages.forEach((item, index) => {
    // O texto quebra antes do número da página.
    wrap(pdfSafe(text), fonts.mono, 6.2, contentWidth - 32).forEach((line, n) => item.drawText(line, { x: margin, y: PAGE.footer - n * 8, size: 6.2, font: fonts.mono, color: COLORS.muted }));
    item.drawText(`${index + 1}/${pages.length}`, { x: margin + contentWidth - 20, y: PAGE.footer, size: 6.5, font: fonts.regular, color: COLORS.muted });
  });
  add();
  return { add, ensure, put, right, box, paragraph, space, section, heading, table, cards, entry, footer, fonts, contentWidth, page: () => page, y: () => y };
}
export type ClosingKit = Awaited<ReturnType<typeof createKit>>;

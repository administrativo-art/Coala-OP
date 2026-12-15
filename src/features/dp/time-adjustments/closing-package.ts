import { createHash } from 'node:crypto';

import { PDFDocument } from 'pdf-lib';

import { COLORS, CONTENT_WIDTH, PAGE, createKit } from './closing-pdf-kit';

/**
 * Termo da última página, onde fica a assinatura: recebimento e ciência, nunca quitação (CLT art. 9º), e aceitação do
 * meio eletrônico (MP 2.200-2, art. 10 §2º). Divergência pode ser apresentada ao DP a qualquer tempo.
 */
export function closingTermText(input: { name: string; month: string; proof?: boolean }) {
  return [
    `Eu, ${input.name}, declaro que recebi o espelho de ponto${input.proof ? ', o contracheque e o comprovante de pagamento do salário' : ' e o contracheque'} de ${input.month} que compõem este documento.`,
    'Esta assinatura confirma o recebimento e a ciência do conteúdo. Ela não é quitação nem renúncia a horas, verbas ou direitos, e eventual divergência pode ser apresentada ao Departamento Pessoal a qualquer tempo, inclusive depois de assinar.',
    'Aceito a assinatura eletrônica deste documento pela plataforma Autentique, com o registro de data, hora, e-mail e endereço IP feito por ela. A empresa assina o pacote com o certificado digital (e-CNPJ) em arquivo separado, guardado com este documento.',
  ];
}

/** Recusa registrada pela própria titular antes de qualquer envio ao provedor de assinatura. */
export type ClosingRefusal = { at: string; reason: string };

/** Data e hora de Brasília, `DD/MM/AAAA, HH:mm`, a partir de um instante ISO. */
export function closingRefusalMoment(at: string) {
  const parts = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')}, ${get('hour')}:${get('minute')}`;
}

/**
 * Última página do documento recusado. O texto só registra fatos: o que foi disponibilizado, que a titular optou por não
 * assinar, quando e por quê. Não afirma ciência de conteúdo nem quitação, e preserva o direito de apresentar divergência.
 */
export function closingRefusalText(input: { name: string; month: string; proof?: boolean }) {
  return [
    `Este documento reúne o espelho de ponto${input.proof ? ', o contracheque e o comprovante de pagamento do salário' : ' e o contracheque'} de ${input.month}, disponibilizados a ${input.name} para assinatura eletrônica.`,
    `${input.name} optou por não assinar. O motivo e o momento da recusa estão registrados abaixo, exatamente como informados no sistema.`,
    'A recusa não é aceite nem quitação e não retira de ninguém o direito de apresentar divergência ao Departamento Pessoal. A empresa assina este registro com o certificado digital (e-CNPJ) em arquivo separado, guardado com este documento.',
  ];
}

/** Shared provider placement, rendered field and the small ink-only tolerance in PDF coordinates. */
export const PAYROLL_SIGNATURE_GEOMETRY = (() => {
  const position = { x: 50, y: 60 };
  const anchor = PAGE.height * (1 - position.y / 100);
  const width = 300, x = (PAGE.width - width) / 2, top = anchor + 56;
  return { position, anchor,
    field: { x, top, width, height: 112 },
    inner: { x: x + 10, top: top - 24, width: width - 20, height: 58 },
    ink: { left: x + 30, right: x + width - 30, bottom: anchor - 10, top: anchor + 25 } };
})();
/** Percent coordinates passed to Autentique; derived from the same geometry as the raster comparator. */
export const SIGNATURE_POSITION = PAYROLL_SIGNATURE_GEOMETRY.position;

/** Página do termo, com o campo de assinatura do colaborador. Data e hora ficam no registro eletrônico. */
async function renderTermPage(name: string, month: string, proof = false) {
  const document = await PDFDocument.create({ updateMetadata: false });
  const kit = await createKit(document);
  kit.heading(`Fechamento de ponto · ${month}`, 'Termo de recebimento e ciência', name);
  kit.space(8);
  for (const paragraph of closingTermText({ name, month, proof })) kit.paragraph(paragraph, { size: 10, gap: 9 });
  const { anchor, field, inner } = PAYROLL_SIGNATURE_GEOMETRY;
  const { x, top, width } = field;
  kit.box(x, top, width, field.height, COLORS.soft, 10);
  kit.put('DE ACORDO DO COLABORADOR', x + 14, top - 16, { size: 7, font: 'bold', color: COLORS.pink });
  kit.box(inner.x, inner.top, inner.width, inner.height, COLORS.white, 7);
  kit.page().drawLine({ start: { x: x + 26, y: anchor - 20 }, end: { x: x + width - 26, y: anchor - 20 }, thickness: 0.8, color: COLORS.ink });
  kit.put(name, x + 14, top - 96, { size: 9, font: 'bold', width: width - 28 });
  kit.put('Assinatura eletrônica pela Autentique.', PAGE.margin, top - 126, { size: 7.5, color: COLORS.muted, width: CONTENT_WIDTH });
  // Só a primeira página entra no pacote: texto que transborde não pode sumir em silêncio.
  if (document.getPageCount() !== 1) throw new Error('O termo do fechamento passou de uma página.');
  return document.save({ useObjectStreams: false });
}

/**
 * Pacote do fechamento do mês (decisão do programador, 20/10/2026): espelho de ponto e contracheque num único PDF,
 * assinado pelo trabalhador na Autentique. As páginas são copiadas sem alteração; a empresa assina o pacote com o e-CNPJ
 * em arquivo destacado (.p7s), porque a Autentique acrescenta páginas e quebraria uma assinatura embutida.
 */
export async function composeClosingPackage(input: { mirror: Uint8Array; payslip: Uint8Array; proof?: Uint8Array; title: string; name: string; month: string;
  refusal?: ClosingRefusal }) {
  const output = await PDFDocument.create({ updateMetadata: false });
  output.setTitle(input.title);
  output.setProducer('Coala One - pacote do fechamento');
  output.setCreator('Coala One - pacote do fechamento');
  const pages: { mirror: number; payslip: number; proof?: number } = { mirror: 0, payslip: 0 };
  const parts: Array<['mirror' | 'payslip' | 'proof', Uint8Array]> = [['mirror', input.mirror], ['payslip', input.payslip]];
  // O comprovante do Pix vem depois do contracheque e antes do termo, copiado sem alteração.
  if (input.proof) parts.push(['proof', input.proof]);
  for (const [part, bytes] of parts) {
    const source = await PDFDocument.load(bytes, { updateMetadata: false });
    const copied = await output.copyPages(source, source.getPageIndices());
    copied.forEach((page) => output.addPage(page));
    pages[part] = copied.length;
  }
  // Recusa: o registro substitui o termo e pode ter várias páginas; sem campo de assinatura, nada vai ao provedor.
  const termSource = await PDFDocument.load(input.refusal
    ? await renderRefusalPages(input.name, input.month, input.refusal, Boolean(input.proof))
    : await renderTermPage(input.name, input.month, Boolean(input.proof)), { updateMetadata: false });
  const termPages = await output.copyPages(termSource, termSource.getPageIndices());
  termPages.forEach((page) => output.addPage(page));
  const bytes = Buffer.from(await output.save({ useObjectStreams: false }));
  // A assinatura do trabalhador fica no termo (última página), sem cobrir o contracheque.
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex'), pages, pageCount: pages.mirror + pages.payslip + (pages.proof ?? 0) + termPages.length };
}

/** Termo no lugar do campo de assinatura: tarja da recusa com data, hora e motivo; o motivo pode ocupar mais de uma página. */
async function renderRefusalPages(name: string, month: string, refusal: ClosingRefusal, proof: boolean) {
  const document = await PDFDocument.create({ updateMetadata: false });
  const kit = await createKit(document);
  kit.heading(`Fechamento de ponto · ${month}`, 'Registro de recusa de assinatura', name);
  kit.space(8);
  for (const paragraph of closingRefusalText({ name, month, proof })) kit.paragraph(paragraph, { size: 10, gap: 9 });
  kit.ensure(150);
  const top = kit.y() - 6;
  kit.box(PAGE.margin, top, CONTENT_WIDTH, 44, COLORS.redSoft, 8);
  kit.box(PAGE.margin, top, 5, 44, COLORS.red, 2);
  kit.put(`${name} SE RECUSOU A ASSINAR`, PAGE.margin + 18, top - 17, { size: 11, font: 'bold', color: COLORS.red, width: CONTENT_WIDTH - 30 });
  kit.put(`Registrado em ${closingRefusalMoment(refusal.at)} (horário de Brasília)`, PAGE.margin + 18, top - 33,
    { size: 8.5, color: COLORS.muted, width: CONTENT_WIDTH - 30 });
  kit.space(62);
  kit.paragraph('Motivo informado', { size: 8, font: 'bold', color: COLORS.muted, gap: 4 });
  // O motivo é declaração da titular: quebra em quantas páginas forem necessárias, nunca é truncado. Sem motivo, o documento diz isso.
  if (!refusal.reason.trim()) kit.paragraph('Nenhum motivo foi informado pela titular.', { size: 10, gap: 4 });
  else for (const line of refusal.reason.split('\n')) kit.paragraph(line.trim() || ' ', { size: 10, gap: 4 });
  return document.save({ useObjectStreams: false });
}

export const closingPackagePath = (workspaceId: string, competence: string, version: number, uid: string) =>
  `time-closing-packages/${workspaceId}/${competence}/v${version}/${uid}`;

/** Legacy compatibility only: no signature timeout reopens a document or blocks point finalization. */
export function isOverdue(_pack: { status: string; sentAt: string | null }, _now: Date) { return false; }

/**
 * Lista do fechamento para o contador (decisão do programador, 02/12/2026): por empregador e pessoa, só o que entra no
 * contracheque. Sem banco de horas e sem detalhamento; quem não está pronto aparece apenas como "conferir".
 */
import { PDFDocument } from 'pdf-lib';

import { formatCnpj } from '@/features/dp/rep-p/receipt';
import type { PayrollRubric } from '@/features/service-portal/payroll-rubrics';

import { rubricName } from './closing-hours-pdf';
import { COLORS, CONTENT_WIDTH, PAGE, createKit } from './closing-pdf-kit';

export type AccountantPerson = { name: string; cpf: string | null; rubrics: PayrollRubric[] };
export type AccountantList = {
  competence: string; version: number; generatedAt: string; scope: 'organization' | 'all';
  companies: Array<{ legalName: string; cnpj: string; people: AccountantPerson[] }>;
  review: Array<{ name: string; reason: string }>;
};

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const hm = (value: number) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;

/** Mesma máscara do portal do contador: máscaras diferentes juntas revelariam quase o CPF inteiro. */
export function maskCpf(value: string | null) {
  const digits = (value ?? '').replace(/\D/g, '');
  return digits.length === 11 ? `***.***.${digits.slice(6, 9)}-${digits.slice(9)}` : null;
}

export async function renderAccountantPdf(list: AccountantList) {
  const document = await PDFDocument.create({ updateMetadata: false });
  const [year, month] = list.competence.split('-').map(Number);
  const label = `${MONTHS[month - 1]} de ${year}`;
  document.setTitle(`Lançamentos da folha - ${list.competence} - versão ${list.version}`);
  const kit = await createKit(document);
  const x = PAGE.margin;
  kit.heading(`Fechamento de ponto · ${label}`, 'Lançamentos para a folha', `Quantidades que entram no contracheque, por pessoa. Horas em HH:MM. ${list.scope === 'all' ? 'Todas as pessoas do mês.' : 'Pessoas cujo mês foi completado por esta organização.'}`);
  if (!list.companies.length) kit.paragraph('Nenhuma pessoa com apuração pronta para lançar.', { color: COLORS.muted });
  for (const company of list.companies) {
    kit.section(`${company.legalName} · CNPJ ${formatCnpj(company.cnpj)}`, 80);
    for (const person of company.people) {
      kit.ensure(60);
      kit.space(4);
      kit.paragraph(`${person.name}${maskCpf(person.cpf) ? ` · CPF ${maskCpf(person.cpf)}` : ''}`, { size: 9.5, font: 'bold' });
      if (!person.rubrics.length) { kit.paragraph('Nada além do salário neste mês.', { color: COLORS.muted }); continue; }
      kit.table([{ title: 'RUBRICA', x: x + 6, width: 330 }, { title: 'NATUREZA eSOCIAL', x: x + 346, width: 90 },
        { title: 'LANÇAR', x: x + CONTENT_WIDTH - 66, width: 60, align: 'right' }],
      person.rubrics.map((item) => [
        item.item === 'absence_day' ? `${rubricName(item)}: dias ${item.dates.map((date) => `${date.slice(8)}/${date.slice(5, 7)}`).join(', ')}` : rubricName(item),
        item.nature ?? '-',
        { text: hm(item.launchMinutes), color: item.additional === 'discount' ? COLORS.red : COLORS.ink, font: 'bold' as const },
      ]));
    }
  }
  if (list.review.length) {
    kit.section('Conferir antes de lançar (fora desta lista)', 50);
    kit.table([{ title: 'PESSOA', x: x + 6, width: 180 }, { title: 'MOTIVO', x: x + 196, width: CONTENT_WIDTH - 202 }],
      list.review.map((item) => [item.name, item.reason]));
  }
  kit.paragraph('Hora extra, intervalo e banco pago já saem com o adicional na quantidade; o adicional noturno de 20% não está incluído.', { size: 7.5, color: COLORS.muted });
  kit.footer(`Competência ${list.competence} · fechamento v${list.version} · gerado em ${list.generatedAt.slice(8, 10)}/${list.generatedAt.slice(5, 7)}/${list.generatedAt.slice(0, 4)} · uso interno e contábil`);
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

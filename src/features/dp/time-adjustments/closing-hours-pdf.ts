/** Páginas do documento individual que resumem o mês e mostram para onde foi cada hora. */
import type { ClosingHours, HoursRow } from './closing-hours';
import { COLORS, PAGE, type Cell, type ClosingKit } from './closing-pdf-kit';
import type { MirrorSnapshot } from './mirror-core';

const hm = (value: number) => `${String(Math.floor(Math.abs(value) / 60)).padStart(2, '0')}:${String(Math.abs(value) % 60).padStart(2, '0')}`;
const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '-' : ''}${hm(value)}`;
const dayMonth = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}`;
const WEEKDAYS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];

/** Cartões do mês e calendário com as horas somadas entre batidas de cada dia. */
export function appendCalendar(kit: ClosingKit, snapshot: MirrorSnapshot, hours: ClosingHours) {
  const total = snapshot.days.reduce((sum, day) => sum + (day.pairedMinutes ?? 0), 0);
  const worked = snapshot.days.filter((day) => day.punches.length).length;
  const bank = hours.totals.bankCredit - hours.totals.bankDebit;
  const paid = hours.payroll.reduce((sum, row) => sum + row.minutes, 0);
  const absences = snapshot.days.filter((day) => day.absences.length).length;
  kit.space(6);
  kit.cards([
    { label: 'Soma entre batidas', value: hm(total), hint: `${worked} ${worked === 1 ? 'dia' : 'dias'} com batida`, color: COLORS.wine, background: COLORS.pinkSoft },
    { label: 'Pago na folha', value: hm(paid), hint: 'extras e intervalos' },
    { label: 'Banco do mês', value: signed(bank), hint: 'crédito menos débito', color: bank < 0 ? COLORS.red : COLORS.tealDark, background: COLORS.tealSoft },
    { label: 'Descontos', value: hm(hours.totals.discount), hint: hours.totals.discount ? 'faltas e atrasos' : 'nada a descontar', color: hours.totals.discount ? COLORS.red : COLORS.ink },
    ...hours.totals.overtime.map((item) => ({ label: `Hora extra ${item.ratePercent}%`, value: hm(item.minutes), hint: 'paga na folha' })),
    { label: 'Tempo noturno', value: hm(hours.totals.night), hint: 'entre 22h e 5h' },
    { label: 'Dias com ausência', value: String(absences), hint: 'aprovadas' },
  ]);

  const gap = 4; const width = (kit.contentWidth - gap * 6) / 7; const height = 30;
  const first = new Date(`${snapshot.competence}-01T12:00:00Z`).getUTCDay();
  const length = new Date(Date.UTC(Number(snapshot.competence.slice(0, 4)), Number(snapshot.competence.slice(5, 7)), 0)).getUTCDate();
  const rows = Math.ceil((length + first) / 7);
  kit.section('O mês em um olhar', rows * (height + gap) + 30);
  WEEKDAYS.forEach((label, index) => kit.put(label, PAGE.margin + index * (width + gap) + width / 2 - 8, kit.y() - 7, { size: 6.4, font: 'bold', color: COLORS.muted, width: 30 }));
  kit.space(12);
  const days = new Map(snapshot.days.map((day) => [Number(day.date.slice(8)), day]));
  const extra = new Set(hours.payroll.filter((row) => row.label.startsWith('Hora extra')).map((row) => Number(row.date.slice(8))));
  const top = kit.y();
  for (let number = 1; number <= length; number++) {
    const position = number - 1 + first; const day = days.get(number);
    const x = PAGE.margin + (position % 7) * (width + gap); const y = top - Math.floor(position / 7) * (height + gap);
    const off = !day || (!day.punches.length && !day.absences.length);
    const background = day?.absences.length ? COLORS.amberSoft : off ? COLORS.soft : extra.has(number) ? COLORS.pink : COLORS.pinkSoft;
    const color = day?.absences.length ? COLORS.amber : off ? COLORS.muted : extra.has(number) ? COLORS.white : COLORS.wine;
    kit.box(x, y, width, height, background, 6);
    kit.put(String(number), x + 5, y - 11, { size: 8.5, font: 'bold', color, width: 20 });
    const note = day?.absences.length ? 'Ausência' : day?.punches.length ? day.pairedMinutes === null ? 'Ímpar' : hm(day.pairedMinutes) : day?.shift === 'Folga' ? 'Folga' : day ? 'Sem batida' : '';
    if (note) kit.right(note, x + width - 5, y - 24, { size: 6.6, color });
  }
  kit.space(rows * (height + gap) + 2);
  kit.paragraph('Rosa forte: dia com hora extra paga. Amarelo: ausência aprovada.', { size: 6.6, color: COLORS.muted });
}

/** Tabelas por destino: folha (o mesmo que vai ao contador), banco, descontos e o que ficou em conferência. */
export function appendHours(kit: ClosingKit, hours: ClosingHours) {
  const x = PAGE.margin;
  const rows = (items: HoursRow[], sign = false): Cell[][] => items.map((row) => [dayMonth(row.date), row.label, row.origin,
    { text: sign ? signed(row.minutes) : hm(row.minutes), color: row.minutes < 0 ? COLORS.red : COLORS.ink, font: 'bold' }]);
  const columns = [{ title: 'DIA', x: x + 6, width: 44, font: 'bold' as const }, { title: 'TIPO', x: x + 56, width: 150 },
    { title: 'ORIGEM', x: x + 214, width: kit.contentWidth - 292 }, { title: 'TEMPO', x: x + kit.contentWidth - 66, width: 60, align: 'right' as const }];
  const block = (title: string, items: HoursRow[], empty: string, sign = false) => {
    kit.section(title);
    if (items.length) kit.table(columns, rows(items, sign));
    else kit.paragraph(empty, { color: COLORS.muted });
  };
  block('Pago na folha (hora apurada, antes do adicional)', hours.payroll, 'Nada a pagar além do salário neste mês.');
  block('Banco de horas', hours.bank, 'Sem movimento no mês.', true);
  if (hours.bank.length) kit.paragraph(`Crédito ${hm(hours.totals.bankCredit)} · Débito ${hm(hours.totals.bankDebit)} · Movimento do mês ${signed(hours.totals.bankCredit - hours.totals.bankDebit)}`, { font: 'bold', color: COLORS.tealDark });
  block('Descontos', hours.discounts, 'Sem descontos.');
  if (hours.review.length) block('Em conferência (ainda sem destino)', hours.review, '');

  kit.section('Quantidades que entram no contracheque');
  if (!hours.rubrics) kit.paragraph('As quantidades por rubrica não puderam ser conferidas. Fale com o Departamento Pessoal.', { color: COLORS.red });
  else if (!hours.rubrics.length) kit.paragraph('Nenhum lançamento além do salário neste mês.', { color: COLORS.muted });
  else {
    kit.paragraph('Para rubricas de hora extra e intervalo, use as horas apuradas se a folha aplicar o adicional. As horas equivalentes já incluem esse percentual.', { size: 8 });
    kit.table([{ title: 'RUBRICA', x: x + 6, width: kit.contentWidth - 220 }, { title: 'BASE EM HORAS', x: x + kit.contentWidth - 206, width: 88, align: 'right' }, { title: 'HORAS EQUIVALENTES', x: x + kit.contentWidth - 109, width: 103, align: 'right' }],
    hours.rubrics.map((item) => [rubricName(item), hm(item.minutes), { text: hm(item.launchMinutes), color: item.additional === 'discount' ? COLORS.red : COLORS.ink, font: 'bold' as const }]));
  }
}

/** Nome da rubrica como o contador a reconhece: com o percentual e o que ainda falta aplicar. */
export function rubricName(item: NonNullable<ClosingHours['rubrics']>[number]) {
  const rate = item.ratePercent ?? item.baseRatePercent;
  // Noturno sem a hora reduzida sai em minutos de relógio: quem lança precisa saber que falta converter.
  const clockOnly = item.item === 'night' && item.label === 'Tempo noturno' ? ' em minutos de relógio, converter a hora reduzida (52min30s)' : '';
  const base = item.item === 'bank_payroll' || item.item === 'expired_credit' ? ' (base creditada no banco)' : '';
  const name = `${item.label}${base}${rate === undefined ? '' : ` ${rate}%`}${clockOnly}`;
  return item.additional === 'discount' ? `${name} (desconto)` : item.additional === 'check' ? `${name} (conferir antes de aplicar percentual)`
    : item.additional === 'not_included' ? `${name} (aplicar o adicional noturno de 20%)` : name;
}

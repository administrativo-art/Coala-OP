/**
 * Linhas que o contador lança na folha, uma por item, com a natureza de rubrica do eSocial (Tabela 03, S-1.3).
 * A natureza é padrão; o código da rubrica é de cada empresa e fica no sistema de folha. Puro.
 */
import type { BankLine } from '@/features/dp/time-bank/core';

export const RUBRIC_NATURES = {
  '1003': 'Horas extraordinárias',
  '1004': 'Horas extraordinárias – Banco de horas',
  '1006': 'Intervalos intra e inter jornadas não concedidos',
  '1205': 'Adicional noturno',
  '9207': 'Faltas',
  '9209': 'Faltas ou atrasos',
} as const;
export type RubricNature = keyof typeof RUBRIC_NATURES;

export const RUBRIC_ITEMS = {
  overtime: { label: 'Hora extra', nature: '1003' },
  break_indemnity: { label: 'Intervalo intrajornada (descanso e refeição) não concedido', nature: '1006' },
  rest_indemnity: { label: 'Intervalo interjornada (11 horas de descanso entre jornadas) não concedido', nature: '1006' },
  expired_credit: { label: 'Crédito vencido do banco de horas', nature: '1004' },
  bank_payroll: { label: 'Banco de horas pago na folha', nature: '1004' },
  night: { label: 'Tempo noturno', nature: '1205' },
  absence_day: { label: 'Falta de dia inteiro sem abono', nature: '9207' },
  absence_hours: { label: 'Horas de falta ou atraso sem abono', nature: '9209' },
  settlement_discount: { label: 'Saldo negativo do banco de horas', nature: null },
} as const satisfies Record<string, { label: string; nature: RubricNature | null }>;
export type RubricItem = keyof typeof RUBRIC_ITEMS;

/**
 * `included`: a quantidade já traz o adicional. `not_included`: horas apuradas, sem adicional. `discount`: horas a descontar.
 * `check`: hora do banco sem faixa de origem; o contador confere antes de aplicar percentual.
 */
export type RubricAdditional = 'included' | 'not_included' | 'discount' | 'check';

export type PayrollRubric = {
  item: RubricItem; label: string; nature: RubricNature | null; natureName: string | null;
  /** Horas apuradas no ponto; em `check`, o saldo como foi creditado no banco. */
  minutes: number;
  ratePercent: number | null; additional: RubricAdditional;
  /** Quantidade que o contador digita. */
  launchMinutes: number;
  dates: string[]; explanation: string;
};

const clock = (value: number) => `${Math.floor(value / 60)}h${String(value % 60).padStart(2, '0')}`;
const decimal = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/** Horas equivalentes na hora normal. A fração de minuto sobe, uma vez por linha, para nunca pagar a menos. */
export function equivalentMinutes(minutes: number, ratePercent: number) {
  return Math.max(0, Math.ceil((minutes * (100 + ratePercent)) / 100 - 1e-9));
}

const dayMonth = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}`;
/** Uma frase por intervalo curto, com as duas batidas que o formaram. */
function restDetail(line: BankLine, date: string) {
  if (!line.rest) return line.decided ? `${dayMonth(date)}: quantidade definida pelo DP (${clock(line.minutes)}).` : '';
  const { previousEnd, nextStart } = line.rest;
  return `${dayMonth(nextStart)}: saída ${previousEnd.slice(11, 16)} de ${dayMonth(previousEnd)} e entrada ${nextStart.slice(11, 16)} de ${dayMonth(nextStart)}: `
    + `descanso de ${clock(11 * 60 - line.minutes)}, faltou ${clock(line.minutes)} para 11h.`;
}

function explain(item: RubricItem, minutes: number, ratePercent: number | null, launch: number, worked: number | null, details: string[]) {
  if (ratePercent !== null && worked !== null) {
    const real = Math.round(worked);
    const conversion = Math.abs(worked - minutes) < 1e-9 ? '' : `${clock(minutes)} creditada(s) no banco correspondem a ${clock(real)} trabalhada(s). `;
    return `${item === 'expired_credit' ? 'Hora do banco vencida' : 'Hora do banco paga na folha'}, da faixa de ${decimal(ratePercent)}%. ${conversion}`
      + `${clock(real)} × ${decimal((100 + ratePercent) / 100)} (hora normal + adicional de ${decimal(ratePercent)}%) = ${clock(launch)}. `
      + 'O adicional já está incluído na quantidade; lançar em rubrica que não aplique o percentual de novo.'
      + (Math.abs(worked - real) > 1e-9 || (real * (100 + ratePercent)) % 100 !== 0 ? ' O tempo trabalhado aparece arredondado ao minuto; a quantidade é calculada pelo valor exato e a fração sobe.' : '');
  }
  if (ratePercent !== null) {
    const rounded = (minutes * (100 + ratePercent)) % 100 !== 0 ? ' A fração de minuto foi arredondada para cima.' : '';
    const origin = item === 'break_indemnity' ? `Tempo de intervalo não concedido. ${details.map((text) => `${text} `).join('')}`
      : item === 'rest_indemnity' ? `Descanso entre jornadas menor que 11 horas. ${details.map((text) => `${text} `).join('')}` : '';
    return `${origin}${clock(minutes)} apurada(s) × ${decimal((100 + ratePercent) / 100)} (hora normal + adicional de ${decimal(ratePercent)}%) = ${clock(launch)}. `
      + `O adicional já está incluído na quantidade; lançar em rubrica que não aplique o percentual de novo.${rounded}`;
  }
  const texts: Partial<Record<RubricItem, string>> = {
    expired_credit: 'Horas do banco vencidas sem faixa de origem identificada (ex.: ajuste manual), na quantidade creditada. O sistema não calculou o adicional destas horas; conferir a origem antes de aplicar percentual.',
    bank_payroll: 'Horas do banco encaminhadas à folha sem faixa de origem identificada (ex.: ajuste manual), na quantidade creditada. O sistema não calculou o adicional destas horas; conferir a origem antes de aplicar percentual.',
    night: 'Tempo apurado entre 22h e 5h, em minutos de relógio. Não inclui a hora noturna reduzida (52min30s) nem o adicional noturno: converter antes de calcular o valor.',
    absence_day: 'Horas dos dias de falta sem abono, para desconto. O reflexo no descanso semanal não está incluído.',
    absence_hours: 'Horas de falta parcial ou atraso sem abono, para desconto. O reflexo no descanso semanal não está incluído.',
    settlement_discount: 'Saldo negativo do banco de horas encaminhado para desconto. A natureza da rubrica fica a critério do contador.',
  };
  return texts[item] ?? '';
}

function itemOf(line: BankLine, wholeDayAbsence: boolean): { item: RubricItem; additional: RubricAdditional } | null {
  // Intra e inter têm a mesma natureza 1006 e nunca se somam na mesma linha.
  if (line.nature === 'payroll_indemnity') return { item: line.reason === 'rest_suppressed' ? 'rest_indemnity' : 'break_indemnity', additional: 'included' };
  if (line.nature === 'payroll_discount') {
    if (line.reason === 'payroll_settlement') return { item: 'settlement_discount', additional: 'discount' };
    return { item: wholeDayAbsence ? 'absence_day' : 'absence_hours', additional: 'discount' };
  }
  if (line.nature !== 'payroll_overtime') return null;
  // Hora do banco que vira pagamento: leva o adicional da faixa de origem; sem origem conhecida, o contador confere.
  if (line.reason === 'credit_expired') return { item: 'expired_credit', additional: line.origin ? 'included' : 'check' };
  if (line.reason === 'payroll_settlement' && line.ratePercent === undefined) return { item: 'bank_payroll', additional: line.origin ? 'included' : 'check' };
  return { item: 'overtime', additional: 'included' };
}

/** Recebe lançamentos já validados (natureza, minutos e percentual) por quem monta a entrega. */
export function buildPayrollRubrics(input: {
  lines: Array<{ date: string; line: BankLine }>;
  days: Array<{ date: string; unjustifiedAbsence: boolean; nightMinutes: number }>;
}): PayrollRubric[] {
  const wholeDays = new Set(input.days.filter((day) => day.unjustifiedAbsence).map((day) => day.date));
  const groups = new Map<string, { item: RubricItem; additional: RubricAdditional; ratePercent: number | null; minutes: number; dates: Set<string>; details: Array<{ date: string; text: string }>;
    /** Hora do banco: tempo realmente trabalhado (creditado ÷ fator), base do adicional. */ worked: number | null }>();
  const add = (item: RubricItem, additional: RubricAdditional, ratePercent: number | null, minutes: number, date: string, detail = '', worked: number | null = null) => {
    if (!minutes) return;
    const key = JSON.stringify([item, ratePercent]);
    const current = groups.get(key) ?? { item, additional, ratePercent, minutes: 0, dates: new Set<string>(), details: [], worked: null };
    if (worked !== null) current.worked = (current.worked ?? 0) + worked;
    current.minutes += minutes; current.dates.add(date); if (detail) current.details.push({ date, text: detail }); groups.set(key, current);
  };
  for (const { date, line } of input.lines) {
    const found = itemOf(line, wholeDays.has(date));
    if (found) add(found.item, found.additional, found.additional === 'included' ? line.origin?.ratePercent ?? line.ratePercent! : null, line.minutes, date,
      restDetail(line, date), line.origin ? line.minutes / line.origin.factor : null);
  }
  for (const day of input.days) add('night', 'not_included', null, day.nightMinutes, day.date);
  const order = Object.keys(RUBRIC_ITEMS);
  return [...groups.values()]
    .sort((left, right) => order.indexOf(left.item) - order.indexOf(right.item) || (left.ratePercent ?? 0) - (right.ratePercent ?? 0))
    .map((group) => {
      const { label, nature } = RUBRIC_ITEMS[group.item];
      // Sobre o tempo trabalhado, nunca sobre o creditado: o fator do banco não soma com o adicional.
      const launchMinutes = group.ratePercent === null ? group.minutes : equivalentMinutes(group.worked ?? group.minutes, group.ratePercent);
      return { item: group.item, label, nature, natureName: nature ? RUBRIC_NATURES[nature] : null, minutes: group.minutes,
        ratePercent: group.ratePercent, additional: group.additional, launchMinutes, dates: [...group.dates].sort(),
        explanation: explain(group.item, group.minutes, group.ratePercent, launchMinutes, group.worked, group.details.sort((left, right) => left.date.localeCompare(right.date)).map((detail) => detail.text)) };
    });
}

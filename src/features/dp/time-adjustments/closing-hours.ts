/**
 * Para onde foi cada hora do mês, para o documento individual (decisão do programador, 02/12/2026). Usa os mesmos
 * lançamentos efetivos e as mesmas rubricas da lista do contador e do portal, para os documentos nunca divergirem. Puro.
 */
import type { BankLine, BankLineReason, BankStatementLine } from '@/features/dp/time-bank/core';
import { checkedPayrollRubrics, type PayrollRubric } from '@/features/service-portal/payroll-rubrics';

export type HoursRow = { date: string; label: string; origin: string; minutes: number };
export type ClosingHours = {
  /** O que entra no contracheque. Nulo quando as linhas não fecham com os totais: nada é afirmado. */
  rubrics: PayrollRubric[] | null;
  payroll: HoursRow[]; bank: HoursRow[]; discounts: HoursRow[]; review: HoursRow[];
  totals: { overtime: Array<{ ratePercent: number; minutes: number }>; bankCredit: number; bankDebit: number; discount: number; night: number };
};
export type ClosingHoursDay = { date: string; unjustifiedAbsence: boolean; nightMinutes: number; nightSplit?: { normal: number; overtime: number } };

const ORIGINS: Partial<Record<BankLineReason, string>> = {
  worked_more: 'Além da jornada', worked_less: 'Menos que a jornada', missing_day: 'Dia sem batida', rest_day_work: 'Trabalho na folga',
  sunday_work: 'Domingo', holiday_work: 'Feriado', unplanned_work: 'Fora da escala', daily_limit_exceeded: 'Acima do limite do dia',
  weekly_limit_exceeded: 'Acima do limite da semana', pending_approval: 'Aguarda escolha do DP', decision_outdated: 'Escolha desatualizada',
  approved_overtime: 'Aprovada pelo DP', manual_compensation: 'Compensação lançada', manual_adjustment: 'Ajuste manual',
  payroll_settlement: 'Saldo do banco', credit_expired: 'Crédito vencido', break_suppressed: 'Intervalo não concedido',
  rest_suppressed: 'Descanso de 11h não concedido', absence_unexcused: 'Falta sem abono', absence_debit: 'Ausência no banco',
  absence_review: 'Ausência a conferir', no_category: 'Sem faixa na política', needs_review: 'A conferir',
};

function labelOf(line: BankLine) {
  const rate = line.origin?.ratePercent ?? line.ratePercent;
  if (line.nature === 'payroll_indemnity') return line.reason === 'rest_suppressed' ? 'Interjornada' : 'Intrajornada';
  if (line.nature === 'payroll_overtime') return rate === undefined ? 'Hora do banco paga' : `Hora extra ${rate}%`;
  if (line.nature === 'bank_credit') return rate === undefined ? 'Crédito' : `Crédito · faixa ${rate}%`;
  if (line.nature === 'bank_debit') return 'Débito';
  if (line.nature === 'payroll_discount') return 'Desconto';
  return 'Em conferência';
}

export function buildClosingHours(input: { lines: BankStatementLine[]; days: ClosingHoursDay[] }): ClosingHours {
  const result: ClosingHours = { rubrics: checkedPayrollRubrics({ lines: input.lines, days: input.days }), payroll: [], bank: [], discounts: [], review: [],
    totals: { overtime: [], bankCredit: 0, bankDebit: 0, discount: 0, night: input.days.reduce((sum, day) => sum + day.nightMinutes, 0) } };
  const overtime = new Map<number, number>();
  for (const { date, line } of [...input.lines].sort((left, right) => left.date.localeCompare(right.date))) {
    if (!line.minutes) continue;
    const row: HoursRow = { date, label: labelOf(line), origin: `${ORIGINS[line.reason] ?? 'A conferir'}${line.decided ? ' · escolha do DP' : ''}`, minutes: line.minutes };
    if (line.nature === 'payroll_overtime' || line.nature === 'payroll_indemnity') {
      result.payroll.push(row);
      if (line.nature === 'payroll_overtime' && line.ratePercent !== undefined) overtime.set(line.ratePercent, (overtime.get(line.ratePercent) ?? 0) + line.minutes);
    } else if (line.nature === 'bank_credit' || line.nature === 'bank_debit') {
      result.bank.push({ ...row, minutes: line.nature === 'bank_debit' ? -line.minutes : line.minutes });
      if (line.nature === 'bank_credit') result.totals.bankCredit += line.minutes; else result.totals.bankDebit += line.minutes;
    } else if (line.nature === 'payroll_discount') { result.discounts.push(row); result.totals.discount += line.minutes; }
    else result.review.push(row);
  }
  result.totals.overtime = [...overtime].sort(([left], [right]) => left - right).map(([ratePercent, minutes]) => ({ ratePercent, minutes }));
  return result;
}

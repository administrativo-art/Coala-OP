import { LEGAL_EDGE_TOLERANCE } from '../time-config/policy-rules';
import { bankLinesWithMovements, decidedBreakDates, type BankIssue, type BankManualMovement, type BankMonthRecord } from './core';

export type PayrollPersonStatus = {
  uid: string; status: 'ready' | 'missing' | 'failed' | 'outdated' | 'review'; reason: string;
};
export type PayrollReadiness = { competence: string; version: number | null; ready: boolean; total: number; readyCount: number; people: PayrollPersonStatus[] };

const issueLabels: Partial<Record<BankIssue, string>> = {
  MISSING_DAY: 'dia sem cobertura de ponto ou ausência', ODD_MARKINGS: 'batidas sem par',
  NO_JOURNEY: 'jornada não definida', NO_POLICY: 'política de horas não definida',
  HOLIDAY_SCHEDULED: 'feriado com escala a conferir', WORK_ON_ABSENCE: 'trabalho durante ausência',
  ABSENCE_REVIEW: 'ausência com tratamento pendente',
  BREAK_REVIEW: 'intervalo intrajornada a decidir',
};

export function hasCalculatedBreak(day: BankMonthRecord['days'][number]) {
  return !day.issues.includes('BREAK_REVIEW') && day.lines.some((line) => line.nature === 'payroll_indemnity' && line.reason === 'break_suppressed' && line.minutes > 0);
}

export function fulfilledBreak(day: BankMonthRecord['days'][number]) {
  if (day.issues.includes('BREAK_REVIEW') || hasCalculatedBreak(day)) return false;
  if (day.breakFulfilled) return true;
  // Versões antigas guardam a pausa, a duração trabalhada e o resultado da apuração.
  const info = day.breakInfo;
  if (day.kind !== 'workday' || !day.policy || day.deltaMinutes === null || day.issues.length ||
      !info?.plannedMinutes || info.pauses.length !== 1 || day.workedMinutes <= 0) return false;
  const minimum = day.workedMinutes > 360 + LEGAL_EDGE_TOLERANCE.dailyMinutes ? 60 : 15;
  return info.pauses[0] >= Math.max(info.plannedMinutes, minimum);
}

/** Dias de intervalo apontados no fechamento que ainda não têm decisão do DP nesta versão. */
export function undecidedBreakDates(month: BankMonthRecord, movements: BankManualMovement[], breakDates: string[]) {
  const decided = decidedBreakDates([month], movements, 'break_suppressed');
  const calculated = new Set(month.days.filter((day) => day.breakConfirmed || hasCalculatedBreak(day) || fulfilledBreak(day)).map((day) => day.date));
  return breakDates.filter((date) => !decided.has(date) && !calculated.has(date));
}

export function payrollReviewReason(month: BankMonthRecord, movements: BankManualMovement[], previous?: BankMonthRecord): string | null {
  const reasons = new Map<string, Set<string>>();
  const add = (reason: string, date: string) => {
    const dates = reasons.get(reason) ?? new Set<string>();
    dates.add(date);
    reasons.set(reason, dates);
  };
  const decided = decidedBreakDates([month], movements, 'break_suppressed');
  for (const day of month.days) {
    if (day.kind !== 'workday' && !day.workedMinutes && !day.lines.length && !day.issues.includes('ODD_MARKINGS')) continue;
    for (const issue of day.issues) {
      if (issue === 'BREAK_REVIEW' && decided.has(day.date)) continue;
      const label = issueLabels[issue];
      if (label) add(label, day.date);
    }
  }
  for (const item of bankLinesWithMovements(previous ? [previous, month] : [month], movements)) {
    if (item.competence !== month.competence || item.line.nature !== 'review') continue;
    add(item.line.reason === 'pending_approval' ? 'hora extra aguardando aprovação' : 'lançamento aguardando revisão', item.date);
  }
  return reasons.size ? [...reasons].map(([reason, dates]) =>
    reason + ' (' + [...dates].sort().map((date) => date.slice(8, 10) + '/' + date.slice(5, 7)).join(', ') + ')').join(' · ') : null;
}

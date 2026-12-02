import type { DayMarking, DayView } from '@/features/dp/rep-p/day-model';

/** Os três erros que vão para o colaborador (decisão do programador, 02/12/2026). */
export type PendingReason = 'odd' | 'missing' | 'misclassified';
export const PENDING_REASON_LABELS: Record<PendingReason, string> = {
  odd: 'Batidas ímpares', missing: 'Escalado e sem batidas', misclassified: 'Tipo de batida errado',
};
/** Depois do fim previsto, quanto esperar antes de tratar a jornada de hoje como encerrada sem a batida de fim. */
const END_GRACE_MINUTES = 60;

export type PendingItem = { date: string; day: DayView | null; reasons: PendingReason[]; returned: boolean };

/**
 * Tipo errado: número par de batidas, todas classificadas, fora da ordem início → (saída → volta do intervalo)* → fim.
 * Sem classificação não é erro; número ímpar já é outro erro.
 */
export function isMisclassified(markings: Array<Pick<DayMarking, 'markedAt' | 'classification' | 'pilot'>>) {
  const official = markings.filter((marking) => !marking.pilot).sort((left, right) => left.markedAt.localeCompare(right.markedAt));
  if (!official.length || official.length % 2 === 1 || official.some((marking) => !marking.classification?.purpose)) return false;
  return official.some((marking, index) => marking.classification!.purpose !== (index === 0 ? 'journey_start'
    : index === official.length - 1 ? 'journey_end' : index % 2 === 1 ? 'break_start' : 'break_end'));
}

type ErrorDay = Pick<DayView, 'incidents' | 'markings'> & Partial<Pick<DayView, 'shift' | 'manualSegments'>>;

/** Erros de um dia encerrado, sem olhar tratamento. Turno dividido ou que vira a noite não tem a ordem conferida. */
export function dayErrors(day: ErrorDay): PendingReason[] {
  const errors: PendingReason[] = [];
  if (day.incidents.includes('missing')) errors.push('missing');
  if (day.incidents.includes('odd')) errors.push('odd');
  if (!day.manualSegments?.length && !day.shift?.overnight && !day.shift?.workDateRule && isMisclassified(day.markings)) errors.push('misclassified');
  return errors;
}

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/**
 * Jornada de hoje encerrada: a pessoa bateu "Fim da jornada" ou o fim previsto já passou com folga. O dia ainda não tem
 * as ocorrências de dia passado, então os dois erros de batida são lidos aqui.
 */
export function todayErrors(day: DayView, nowMinutes: number): PendingReason[] {
  const shift = day.shift;
  if (shift?.overnight || shift?.workDateRule || day.manualSegments?.length) return [];
  const last = day.markings.at(-1)?.classification?.purpose;
  const end = day.extendUntil ?? (shift?.type === 'work' ? shift.endTime : null);
  const over = Boolean(end) && nowMinutes >= minutes(end!) + END_GRACE_MINUTES;
  if (last !== 'journey_end' && !over) return [];
  const incidents: DayView['incidents'] = [];
  if (shift?.type === 'work' && !day.markings.length) incidents.push('missing');
  if (day.markings.length % 2 === 1) incidents.push('odd');
  return dayErrors({ ...day, incidents });
}

/**
 * Pendências do colaborador. Saem com ausência, ajuste em análise ou pedido de classificação em análise; pedido recusado
 * ou que não corrigiu o erro mantém o dia. A falta automática não trata o dia: ninguém justificou nem assumiu.
 */
export function pendingDays(input: { days: DayView[]; today: string; nowMinutes: number;
  adjustments: Array<{ workDate: string; status: string }>; classificationInReview?: Set<string>; automaticAbsences?: string[] }) {
  const inReview = new Set(input.adjustments.filter((item) => item.status === 'in_review').map((item) => item.workDate));
  const automatic = new Set(input.automaticAbsences ?? []);
  return input.days.filter((day) => day.date <= input.today && !day.absence && !inReview.has(day.date)).map((day) => {
    let reasons = day.date === input.today ? todayErrors(day, input.nowMinutes) : dayErrors(day);
    if (day.date < input.today && automatic.has(day.date) && !day.markings.length && !reasons.includes('missing')) reasons = ['missing', ...reasons];
    // Já há pedido de classificação esperando decisão: o tipo errado fica tratado.
    if (input.classificationInReview?.has(day.date)) reasons = reasons.filter((reason) => reason !== 'misclassified');
    return { day, reasons };
  }).filter((item) => item.reasons.length > 0);
}

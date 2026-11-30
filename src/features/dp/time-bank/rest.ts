/**
 * Descanso de 11h entre jornadas (CLT art. 66). O tempo que faltar é pago na folha com 50% (OJ 355 SDI-1), em parcela
 * própria: não vai para o banco nem substitui a hora extra do dia. Puro: quem chama entrega os dias já apurados.
 *
 * Só um intervalo que começa no dia civil anterior pode ficar menor que 11h; por isso se olha um dia para trás.
 * O descanso semanal (35h) está fora desta regra. Não há tolerância: vale o tempo real entre as duas batidas.
 */
import type { BankDay } from './core';

export const REST_MIN_MINUTES = 11 * 60;
export const REST_RATE_PERCENT = 50;
export const REST_CATEGORY = 'Interjornada';

/** Por que as batidas do dia não bastam para calcular sozinho. */
export type RestDoubt = 'odd_markings' | 'manual_shift' | 'night_shift';
export type WorkSpan = { first: string; last: string; doubt?: RestDoubt };
export type RestReview = {
  reason: RestDoubt | 'overlap' | 'previous_unavailable';
  /** Quanto faltaria pelas batidas existentes; ausente quando não há batida anterior para comparar. */
  missingMinutes?: number;
};
const REVIEW_LABELS: Record<RestReview['reason'], string> = {
  odd_markings: 'há batidas sem par', manual_shift: 'há turno lançado em trechos', night_shift: 'há turno que passa da meia-noite',
  overlap: 'os registros dos dois dias se sobrepõem', previous_unavailable: 'não há apuração do mês anterior que sirva para comparar',
};
const clock = (value: number) => `${Math.floor(value / 60)}h${String(value % 60).padStart(2, '0')}`;
/** Texto do aviso ao DP. Não há ação para decidir no sistema: o texto diz o que acontece. */
export function restReviewText(review: RestReview) {
  const missing = review.missingMinutes ? ` Pelas batidas, faltariam ${clock(review.missingMinutes)}.` : '';
  return `Descanso de 11h não calculado: ${REVIEW_LABELS[review.reason]}.${missing} Não bloqueia o fechamento; só vai à folha se o DP decidir pagar em “Intervalo e descanso”, com o mês fechado.`;
}
/** Dia anterior ao primeiro do mês: apurado sem batida (`null`), com batidas, ou sem apuração que sirva. */
export type PreviousDaySpan = WorkSpan | null | 'unavailable';

const instantMs = (markedAt: string) => Date.parse(markedAt.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
const previousDate = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export function workSpanOf(markings: string[], shift: { overnight?: boolean; workDateRule?: boolean; manual?: boolean } | null): WorkSpan | null {
  if (!markings.length) return null;
  const sorted = [...markings].sort((left, right) => instantMs(left) - instantMs(right));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const doubt: RestDoubt | null = sorted.length % 2 ? 'odd_markings' : shift?.manual ? 'manual_shift'
    : shift?.overnight || shift?.workDateRule || first.slice(0, 10) !== last.slice(0, 10) ? 'night_shift' : null;
  return { first, last, ...(doubt ? { doubt } : {}) };
}

/** Minutos que faltaram para 11h. O descanso é contado em minutos inteiros do relógio das batidas. */
export function missingRestMinutes(previousLast: string, nextFirst: string) {
  const minute = (markedAt: string) => Math.floor(instantMs(markedAt) / 60_000);
  return Math.max(0, REST_MIN_MINUTES - (minute(nextFirst) - minute(previousLast)));
}

function assessRest(day: BankDay, previous: PreviousDaySpan): { minutes: number; previousEnd: string } | { review: RestReview } | null {
  const current = day.workSpan;
  // Dia com batida sem par já está em conferência no ponto (e em andamento, se for hoje): é recalculado depois.
  if (!current || current.doubt === 'odd_markings') return null;
  if (previous === 'unavailable') {
    // Quem começa depois das 11h já teve o descanso desde a meia-noite, o fim mais tarde possível do dia anterior.
    return missingRestMinutes(`${day.date}T00:00:00${current.first.slice(19)}`, current.first) > 0 ? { review: { reason: 'previous_unavailable' } } : null;
  }
  if (!previous) return null;
  const missing = missingRestMinutes(previous.last, current.first);
  if (!missing) return null;
  const doubt = current.doubt ?? previous.doubt;
  // Intervalo negativo é sobreposição de registros: nunca vira pagamento sozinho.
  if (missing > REST_MIN_MINUTES) return { review: { reason: 'overlap' } };
  if (doubt) return { review: { reason: doubt, missingMinutes: missing } };
  return { minutes: missing, previousEnd: previous.last };
}

/**
 * Lança o descanso no dia em que o intervalo curto termina, a partir de `from` (AAAA-MM-DD). Sem data, devolve os dias
 * como estão. `days` vem em ordem; um dia civil ausente da lista não teve batida.
 */
export function applyRestRule(days: BankDay[], input: { from: string | null; previousDay: PreviousDaySpan }): BankDay[] {
  const { from } = input;
  if (!from) return days;
  const byDate = new Map(days.map((day) => [day.date, day]));
  return days.map((day) => {
    if (day.date < from) return day;
    const before = previousDate(day.date);
    const previous = before.slice(0, 7) !== day.date.slice(0, 7) ? input.previousDay : byDate.get(before)?.workSpan ?? null;
    const result = assessRest(day, previous);
    if (!result) return day;
    if ('review' in result) return { ...day, restReview: result.review };
    return { ...day, lines: [...day.lines, { nature: 'payroll_indemnity' as const, minutes: result.minutes, reason: 'rest_suppressed' as const,
      categoryId: REST_CATEGORY, ratePercent: REST_RATE_PERCENT, rest: { previousEnd: result.previousEnd, nextStart: day.workSpan!.first } }] };
  });
}

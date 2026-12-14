/** Textos e sugestão do cartão “Intervalo e descanso”. Puro. */
import { restReviewText, type RestReview } from './rest';

export type BreakDecisionItem = {
  date: string; restKind: 'intrajornada' | 'interjornada'; required: boolean; systemMinutes: number | null;
  restReview: RestReview | null; breakInfo: { plannedMinutes: number | null; pauses: number[] } | null;
  fulfilled?: boolean;
  decision: { id: string; minutes: number; reason: string; at: string } | null;
};

const clock = (value: number) => `${Math.floor(value / 60)}h${String(value % 60).padStart(2, '0')}`;

/** Tempo que já vem preenchido: a decisão atual, o cálculo do sistema ou a conta pelas batidas. Nulo = o DP informa. */
export function suggestedBreakMinutes(item: BreakDecisionItem): number | null {
  if (item.decision) return item.decision.minutes || null;
  if (item.systemMinutes) return item.systemMinutes;
  if (item.restReview?.missingMinutes) return item.restReview.missingMinutes;
  const planned = item.breakInfo?.plannedMinutes ?? 0;
  const taken = item.breakInfo?.pauses.reduce((total, value) => total + value, 0) ?? 0;
  return item.breakInfo && planned > taken ? planned - taken : null;
}

export function breakDecisionFacts(item: BreakDecisionItem) {
  const facts: string[] = [];
  if (item.breakInfo) {
    facts.push(`Intervalo previsto: ${item.breakInfo.plannedMinutes ? clock(item.breakInfo.plannedMinutes) : 'não informado no turno'}.`);
    facts.push(item.breakInfo.pauses.length ? `Pausas registradas: ${item.breakInfo.pauses.map(clock).join(' + ')}.` : 'Nenhuma pausa registrada.');
  }
  if (item.systemMinutes) facts.push(`Calculado pelo sistema: ${clock(item.systemMinutes)}.`);
  if (item.restReview) facts.push(restReviewText(item.restReview).replace(/ Não bloqueia.*$/, ''));
  return facts;
}

export function breakDecisionStatus(item: BreakDecisionItem) {
  if (item.decision) return item.decision.minutes ? `Decidido: pagar ${clock(item.decision.minutes)}` : 'Decidido: não pagar';
  if (item.required) return 'Falta decidir (trava a liberação ao contador)';
  if (item.fulfilled) return 'Intervalo cumprido';
  return item.systemMinutes ? 'Pago pelo cálculo' : 'A conferir (não trava)';
}

import { LEGAL_EDGE_TOLERANCE } from '@/features/dp/time-config/policy-rules';

/**
 * Dia na Política de jornada de cobertura (decisão de 01/12/2026): não há horário fixo de entrada e saída; o turno é só
 * o guia. O dia vale pela carga da jornada, comparada ao tempo trabalhado, e a tolerância é LÍQUIDA no dia (art. 58 §1º
 * da CLT: variações de até 10 min no dia não são descontadas nem pagas). Tela e banco de horas usam estas duas funções.
 */
export function coverageToleranceCap(
  policyTolerances: { dailyMinutes: number } | null | undefined,
  journeyToleranceMinutes: number | null | undefined,
) {
  return policyTolerances ? policyTolerances.dailyMinutes : Math.min(journeyToleranceMinutes ?? 0, LEGAL_EDGE_TOLERANCE.dailyMinutes);
}

/** Saldo do dia contra a carga: dentro da tolerância líquida é zero; fora dela vale a diferença inteira. */
export function coverageDayBalance(workedMinutes: number, referenceMinutes: number, toleranceCap: number) {
  const difference = workedMinutes - referenceMinutes;
  return Math.abs(difference) <= toleranceCap ? 0 : difference;
}

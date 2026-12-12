import type { MirrorSnapshot } from '@/features/dp/time-adjustments/mirror-core';

/**
 * Sugestão por regra para o RH tratar uma rubrica levantada pela colaboradora (cinco regras iniciais).
 *
 * Decisão de produto ainda aberta: os critérios que separariam "Procede" de "Não procede" não estão aprovados.
 * Por isso o veredito é sempre `verify` e a sugestão traz os fatos do espelho e do recibo congelados, para o RH decidir.
 * Nada aqui decide, altera pagamento nem inventa causa; o RH marca "Esclarecida" ou "Retificar".
 */
export type RubricRule = 'overtime' | 'advance' | 'attendance' | 'night' | 'net' | 'other';
export type RubricLine = { code: string; description: string; side: string; amountCents: number };
export type RubricSuggestion = { rule: RubricRule; verdict: 'verify'; text: string; facts: string[]; suggestedStatus: null };

export function classifyRubric(line: Pick<RubricLine, 'description'>): RubricRule {
  const text = line.description.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  if (/liquid/.test(text)) return 'net';
  if (/noturn/.test(text)) return 'night';
  if (/hora.?extra|\bhe\b|horas? extras?/.test(text)) return 'overtime';
  if (/vale|adiant/.test(text)) return 'advance';
  if (/falta|atraso|banco de horas|dsr/.test(text)) return 'attendance';
  return 'other';
}

const RULE_TEXT: Record<RubricRule, string> = {
  overtime: 'Conferir as horas extras do espelho de ponto com o valor e a quantidade pagos nesta rubrica.',
  advance: 'Conferir se o vale ou adiantamento corresponde ao que foi combinado e ao que já foi pago antes no mês.',
  attendance: 'Conferir faltas, atrasos e banco de horas do espelho de ponto com o desconto aplicado.',
  night: 'Conferir as horas trabalhadas no período noturno no espelho de ponto com o adicional pago.',
  net: 'Conferir o líquido a partir dos proventos e descontos do recibo antes de olhar rubrica por rubrica.',
  other: 'Conferir a origem desta rubrica no recibo e, se houver relação com o ponto, no espelho.',
};

export function mirrorFacts(mirror: MirrorSnapshot) {
  const oddDays = mirror.days.filter((day) => day.pairedMinutes === null && day.punches.length).length;
  const discardedDays = mirror.days.filter((day) => day.punches.some((punch) => punch.mark === 'discarded')).length;
  const includedPunches = mirror.days.reduce((total, day) => total + day.punches.filter((punch) => punch.mark === 'included').length, 0);
  return { oddDays, discardedDays, includedPunches, adjustments: mirror.adjustments.length, absences: mirror.absences.length,
    unexcusedAbsences: mirror.absences.filter((absence) => absence.effect === 'unexcused_absence').length };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function suggestRubricTreatment(line: RubricLine, mirror: MirrorSnapshot): RubricSuggestion {
  const rule = classifyRubric(line), facts = mirrorFacts(mirror), items: string[] = [];
  if (rule === 'overtime' || rule === 'night' || rule === 'attendance') {
    items.push(facts.oddDays ? `${plural(facts.oddDays, 'dia com batidas em número ímpar', 'dias com batidas em número ímpar')} no espelho`
      : 'Nenhum dia com batidas em número ímpar no espelho');
    items.push(`${plural(facts.adjustments, 'ajuste de ponto aprovado', 'ajustes de ponto aprovados')} e ${plural(facts.includedPunches, 'batida incluída', 'batidas incluídas')} no mês`);
  }
  if (rule === 'attendance') items.push(`${plural(facts.unexcusedAbsences, 'falta sem justificativa', 'faltas sem justificativa')} e ${plural(facts.absences, 'ausência registrada', 'ausências registradas')} no mês`);
  return { rule, verdict: 'verify', text: RULE_TEXT[rule], facts: items, suggestedStatus: null };
}

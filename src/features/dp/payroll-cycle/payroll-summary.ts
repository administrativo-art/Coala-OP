import { trackingPhase, type TrackingPhase } from './payroll-tracking';
import type { RubricRule } from './rubric-treatment';

/**
 * Resumo do mês de uma regional: quantas pessoas estão em cada fase do documento e, dos casos encerrados, o desfecho e as categorias.
 * Só contagens; os motivos de recusa vêm da prévia na hora da leitura e nunca são copiados para um agregado.
 */
export type SummaryPreview = { signatureStatus: string; conversationStatus: string; rectificationPending: boolean };
export type SummaryCase = { outcome: string; items: Array<{ ruleClass: RubricRule; hrDecision: string }> };

/** Fases que o resumo mostra, na ordem de leitura. As anteriores ao documento ficam fora: a pessoa ainda não tem recibo vigente. */
export const SUMMARY_PHASES: TrackingPhase[] = ['signed', 'refused', 'signature_in_progress', 'conversation_open', 'rectification_pending', 'document_available'];

export function summarizePreviews(previews: SummaryPreview[]) {
  const phases = Object.fromEntries(SUMMARY_PHASES.map((phase) => [phase, 0])) as Record<string, number>;
  for (const preview of previews) {
    // O recibo já foi pago para existir o documento: a fase sai só do estado do documento.
    const phase = trackingPhase({ paymentStatus: 'paid', orderSentAt: null, scheduledAcceptedAt: null, paidAt: null,
      preview: { releasedAt: null, sentAt: null, signedAt: null, refusedAt: null, ...preview } });
    phases[phase] = (phases[phase] ?? 0) + 1;
  }
  return phases;
}

export function summarizeCases(cases: SummaryCase[]) {
  const byOutcome: Record<string, number> = {}, byRuleClass: Record<string, number> = {};
  let rectifyRubrics = 0;
  for (const record of cases) {
    byOutcome[record.outcome] = (byOutcome[record.outcome] ?? 0) + 1;
    for (const item of record.items) if (item.hrDecision === 'rectify') {
      rectifyRubrics += 1; byRuleClass[item.ruleClass] = (byRuleClass[item.ruleClass] ?? 0) + 1;
    }
  }
  return { total: cases.length, byOutcome, rectifyRubrics, byRuleClass };
}

export const CASE_OUTCOME_LABEL: Record<string, string> = {
  summary_confirmed: 'Esclarecida pelo resumo', employee_resolved: 'Encerrada como resolvida', employee_unresolved: 'Encerrada sem resolver', inactivity: 'Sem resposta em 12 horas',
};
export const RULE_CLASS_LABEL: Record<string, string> = {
  overtime: 'Horas extras', advance: 'Vale e adiantamento', attendance: 'Faltas e atrasos', night: 'Adicional noturno', net: 'Líquido', other: 'Outras rubricas',
};

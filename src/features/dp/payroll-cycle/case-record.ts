import { classifyRubric, type RubricRule } from './rubric-treatment';
import { payrollSemanticHash } from './semantic-hash';

/**
 * Registro estruturado de um caso (conversa do contracheque encerrada), plano seção 7.
 * Só categorias, estados e números: sem nome, sem texto livre, sem valores. A pessoa fica ligada apenas por `subjectKeys`
 * (rastreabilidade e exclusão), nunca por nome. A regional resolve-se por `cycleId`; o retorno do contador entra no P6b.
 */
export const CASE_RECORD_VERSION = 1;
export type CaseOutcome = 'summary_confirmed' | 'employee_resolved' | 'employee_unresolved' | 'inactivity';
export type CaseItem = { code: string; side: string; ruleClass: RubricRule; ruleVerdict: 'verify'; hrDecision: 'analysis' | 'clarified' | 'rectify' };

type Field = { get(field: string): unknown };
export const caseRecordId = (conversationId: string) => payrollSemanticHash(['case-record', conversationId]);

const decisionOf = (value: unknown): CaseItem['hrDecision'] => value === 'clarified' || value === 'rectify' ? value : 'analysis';

/** Dias entre abrir e encerrar, com duas casas; instante inválido vira null em vez de um número inventado. */
export function caseDaysToResolve(openedAt: unknown, closedAt: string): number | null {
  const start = typeof openedAt === 'string' ? Date.parse(openedAt) : NaN, end = Date.parse(closedAt);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.round((end - start) / 864_000) / 100 : null;
}

export function buildCaseRecord(input: { conversation: Field; preview: Field; outcome: CaseOutcome; closedAt: string;
  /** Decisão do RH por rubrica no momento do encerramento; padrão: a gravada na conversa. */
  decisions?: Record<string, string> }) {
  const { conversation, preview, outcome, closedAt } = input;
  const rubrics = (conversation.get('rubrics') ?? []) as Array<{ key: string; code: string; name: string; side: string }>;
  const reviews = (conversation.get('rubricReviews') ?? {}) as Record<string, { status?: string }>;
  const items: CaseItem[] = rubrics.map((rubric) => ({ code: String(rubric.code), side: String(rubric.side),
    ruleClass: classifyRubric({ description: String(rubric.name ?? '') }), ruleVerdict: 'verify',
    hrDecision: decisionOf(input.decisions?.[rubric.code] ?? reviews[rubric.key]?.status) }));
  return {
    schemaVersion: CASE_RECORD_VERSION, workspaceId: conversation.get('workspaceId') ?? null, conversationId: String(conversation.get('id') ?? ''),
    previewId: conversation.get('previewId') ?? null, cycleId: preview.get('cycleId') ?? null, unitIds: conversation.get('unitIds') ?? [],
    competence: conversation.get('competence') ?? null, subjectKeys: conversation.get('subjectKeys') ?? [],
    outcome, openedAt: conversation.get('openedAt') ?? null, closedAt, daysToResolve: caseDaysToResolve(conversation.get('openedAt'), closedAt),
    messageCount: Number(conversation.get('messageCount') ?? 0), items, rectifyCount: items.filter((item) => item.hrDecision === 'rectify').length,
    accountantReturn: null as null, createdAt: closedAt };
}

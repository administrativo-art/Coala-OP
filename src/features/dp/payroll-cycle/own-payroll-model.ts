import { ownPayrollSignatureActionSchema } from './model';

/** Lógica pura da tela "Recibo de salário" da colaboradora (sem rede, sem React). */

export type OwnReceiptLine = { code: string | null; description: string; side: 'earning' | 'deduction' | 'unknown'; reference: string | null;
  amountCents: number | null; publicExplanation: string | null };
export type OwnSignatureStatus = 'not_started' | 'sent' | 'signed' | 'refused' | string;
export type OwnStage = 'review' | 'talk' | 'sign' | 'done';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const monthTitle = (competence: string) => `${MONTHS[Number(competence.slice(5, 7)) - 1] ?? competence} de ${competence.slice(0, 4)}`;
export const brl = (cents: number | null) => cents === null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

/** `conversationStatus` gravado na prévia: none, awaiting_hr, awaiting_employee ou closed (nunca "open"). */
export const conversationIsOpen = (status: string | null | undefined) => status === 'awaiting_hr' || status === 'awaiting_employee';
/** Estados intermediários da criação do documento no provedor: sem botões, só aguardar a reconciliação. */
export const signatureIsReconciling = (status: OwnSignatureStatus) => status === 'preparing' || status === 'creating' || status === 'uncertain';

/** Etapa atual: só ela fica em rosa. Conversa aberta ou correção em andamento seguram a decisão. */
export function stageOf(input: { signatureStatus: OwnSignatureStatus; conversationOpen: boolean; rectificationPending: boolean; asked: boolean }): OwnStage {
  if (input.signatureStatus === 'signed' || input.signatureStatus === 'refused') return 'done';
  if (input.signatureStatus === 'sent' || signatureIsReconciling(input.signatureStatus)) return 'sign';
  if (input.conversationOpen || input.rectificationPending) return 'talk';
  return input.asked ? 'sign' : 'review';
}

/** Só `not_started` aceita decisão; qualquer outro valor (inclusive desconhecido) falha fechado. */
export const canDecide = (status: OwnSignatureStatus) => status === 'not_started';
/** Conversa nova só nasce antes da assinatura (o servidor também recusa depois). */
export const canAsk = (status: OwnSignatureStatus, conversationOpen: boolean) => status === 'not_started' || conversationOpen && status !== 'signed' && status !== 'refused';

export const signatureLabel = (status: OwnSignatureStatus) =>
  status === 'signed' ? 'Assinado' : status === 'refused' ? 'Não assinado' : status === 'sent' ? 'Assinatura em andamento'
    : signatureIsReconciling(status) ? 'Preparando a assinatura' : 'Aguardando você';
export const signaturePill = (status: OwnSignatureStatus): 'ok' | 'neutral' | 'warn' | 'info' =>
  status === 'signed' ? 'ok' : status === 'refused' ? 'neutral' : status === 'sent' || signatureIsReconciling(status) ? 'info' : 'warn';

/** Mesma regra do servidor (uma fonte só: o schema da ação de recusa). Devolve a mensagem para o campo ou null. */
export function refusalReasonIssue(reason: string): string | null {
  const parsed = ownPayrollSignatureActionSchema.safeParse({ action: 'refuse', competence: '2000-01', expectedPreviewHash: '0'.repeat(64),
    reason, operationId: '00000000-0000-4000-8000-000000000000' });
  if (parsed.success) return null;
  const issue = parsed.error.issues.find((item) => item.path[0] === 'reason');
  if (!issue) return null;
  return issue.code === 'too_small' ? 'Conte o motivo em pelo menos 10 letras.' : issue.code === 'too_big' ? 'O motivo passou de 2.000 letras.' : issue.message;
}

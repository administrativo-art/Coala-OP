/** Acompanhamento por pessoa da etapa "Pagamento e assinatura": fase atual e linha do tempo, derivadas só de dados gravados. */

export type TrackingInput = {
  paymentStatus: string;
  orderSentAt: string | null; scheduledAcceptedAt: string | null; paidAt: string | null;
  preview: null | { releasedAt: string | null; signatureStatus: string; conversationStatus: string; sentAt: string | null;
    signedAt: string | null; refusedAt: string | null; rectificationPending: boolean };
};
export type TrackingPhase = 'awaiting_release' | 'payment_requested' | 'schedule_accepted' | 'paid_document_pending' | 'document_available'
  | 'conversation_open' | 'signature_in_progress' | 'signed' | 'refused' | 'rectification_pending' | 'source_inconsistent';
export type TrackingStep = { key: string; label: string; at: string | null; reached: boolean };

export const TRACKING_PHASE_LABEL: Record<TrackingPhase, string> = {
  awaiting_release: 'Aguardando liberação', payment_requested: 'Pagamento solicitado', schedule_accepted: 'Agendamento aceito',
  paid_document_pending: 'Pago · documento a disponibilizar', document_available: 'Documento disponível', conversation_open: 'Conversa aberta',
  signature_in_progress: 'Assinatura em andamento', signed: 'Assinado e distribuído', refused: 'Recusado e distribuído',
  rectification_pending: 'Retificação a enviar', source_inconsistent: 'Fonte inconsistente',
};
/** Variante da pílula (StatusPill) de cada fase. */
export const TRACKING_PHASE_VARIANT: Record<TrackingPhase, 'ok' | 'warn' | 'danger' | 'neutral' | 'info'> = {
  awaiting_release: 'neutral', payment_requested: 'info', schedule_accepted: 'info', paid_document_pending: 'warn', document_available: 'info',
  conversation_open: 'warn', signature_in_progress: 'info', signed: 'ok', refused: 'neutral', rectification_pending: 'warn', source_inconsistent: 'danger',
};

const PAID = ['paid'];
const SCHEDULED = ['scheduled', 'paid'];
const ORDERED = ['awaiting_financial_authorization', 'submitted', 'authorized', 'scheduled', 'paid'];
const open = (status: string) => status === 'awaiting_hr' || status === 'awaiting_employee';

/** Fase única mais adiantada e que ainda pede atenção; assinatura e recusa encerram a trilha. */
export function trackingPhase(input: TrackingInput): TrackingPhase {
  if (input.paymentStatus === 'source_inconsistent') return 'source_inconsistent';
  const preview = input.preview;
  if (preview?.signatureStatus === 'signed') return 'signed';
  if (preview?.signatureStatus === 'refused') return 'refused';
  if (preview?.rectificationPending) return 'rectification_pending';
  if (preview && open(preview.conversationStatus)) return 'conversation_open';
  if (preview && ['sent', 'preparing', 'creating', 'uncertain'].includes(preview.signatureStatus)) return 'signature_in_progress';
  if (preview) return 'document_available';
  if (PAID.includes(input.paymentStatus)) return 'paid_document_pending';
  if (SCHEDULED.includes(input.paymentStatus)) return 'schedule_accepted';
  if (ORDERED.includes(input.paymentStatus)) return 'payment_requested';
  return 'awaiting_release';
}

/** Linha do tempo: o horário só aparece quando foi gravado; sem ele a tela mostra "sem horário", nunca um valor inventado. */
export function trackingTimeline(input: TrackingInput): TrackingStep[] {
  const preview = input.preview;
  const steps: TrackingStep[] = [
    { key: 'order', label: 'Pagamento solicitado', at: input.orderSentAt, reached: ORDERED.includes(input.paymentStatus) },
    { key: 'schedule', label: 'Agendamento aceito', at: input.scheduledAcceptedAt, reached: SCHEDULED.includes(input.paymentStatus) },
    { key: 'paid', label: 'Pago', at: input.paidAt, reached: PAID.includes(input.paymentStatus) },
    { key: 'document', label: 'Documento disponível', at: preview?.releasedAt ?? null, reached: Boolean(preview) },
    { key: 'conversation', label: 'Conversa com a colaboradora', at: null, reached: Boolean(preview) && preview!.conversationStatus !== 'none' },
    { key: 'signature', label: 'Assinatura iniciada', at: preview?.sentAt ?? null, reached: Boolean(preview?.sentAt) || preview?.signatureStatus === 'signed' },
  ];
  if (preview?.signatureStatus === 'refused') steps.push({ key: 'refused', label: 'Recusado e distribuído', at: preview.refusedAt, reached: true });
  else steps.push({ key: 'signed', label: 'Assinado e distribuído', at: preview?.signedAt ?? null, reached: preview?.signatureStatus === 'signed' });
  // A retificação é uma etapa extra: só aparece quando há correção reconhecida; o fluxo com o contador chega no P6.
  if (preview?.rectificationPending) steps.push({ key: 'rectification', label: 'Retificação a enviar', at: null, reached: true });
  return steps;
}

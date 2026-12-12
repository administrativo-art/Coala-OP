/** Lógica pura da conversa do contracheque, compartilhada pelo chat da colaboradora e pelo atendimento do RH. */

export const CHAT_TIME_ZONE = 'America/Belem';

export type ChatSummaryItem = { key: string; code: string; name: string; status: 'clarified' | 'rectify'; conclusion: string | null };
export type ChatMessage = { id: string; sequence: number; kind: 'text' | 'summary'; authorRole: 'hr' | 'employee';
  authorName: string | null; authorPhotoUrl: string | null; text: string; at: string;
  state?: 'pending' | 'confirmed' | 'review_requested' | 'superseded'; summary?: { items: ChatSummaryItem[] } };
export type RubricStatus = 'analysis' | 'clarified' | 'rectify';

const dayKeyOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: CHAT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
export const formatChatDay = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: CHAT_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
export const formatChatTime = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: CHAT_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
/** `DD/MM/AAAA, HH:mm` no fuso do módulo (prazos e carimbos fora do balão). */
export const formatChatMoment = (iso: string) => `${formatChatDay(iso)}, ${formatChatTime(iso)}`;

/** Separador por dia: "Hoje · DD/MM/AAAA" no dia corrente, só a data nos demais. */
export function groupMessagesByDay(messages: ChatMessage[], now: Date) {
  const today = dayKeyOf(now.toISOString()), groups: Array<{ dayKey: string; label: string; items: ChatMessage[] }> = [];
  for (const message of [...messages].sort((a, b) => a.sequence - b.sequence)) {
    const dayKey = dayKeyOf(message.at), last = groups.at(-1);
    if (last?.dayKey === dayKey) last.items.push(message);
    else groups.push({ dayKey, label: dayKey === today ? `Hoje · ${formatChatDay(message.at)}` : formatChatDay(message.at), items: [message] });
  }
  return groups;
}

export const rubricStatusLabel = (status: RubricStatus) =>
  status === 'clarified' ? 'Esclarecida' : status === 'rectify' ? 'Será corrigida' : 'Em análise';
export const summaryStateLabel = (state: NonNullable<ChatMessage['state']>) =>
  state === 'pending' ? 'Aguardando sua resposta' : state === 'confirmed' ? 'Confirmado' : state === 'review_requested' ? 'Revisão pedida' : 'Substituído por um resumo novo';

/** O resumo só sai com ao menos uma rubrica e todas decididas (esclarecida ou retificar). */
export function canSendSummary(reviews: Array<{ status: RubricStatus }>) {
  return reviews.length > 0 && reviews.every((review) => review.status === 'clarified' || review.status === 'rectify');
}
export const rectifyCount = (reviews: Array<{ status: RubricStatus }>) => reviews.filter((review) => review.status === 'rectify').length;

/** Texto do prazo, com data e hora, para a colaboradora não ser surpreendida pelo encerramento. */
export function inactivityNotice(input: { waitingFor: 'hr' | 'employee' | null; deadlineAt: string | null; status: string }, viewer: 'employee' | 'hr') {
  if (input.status !== 'open') return null;
  if (input.waitingFor === 'employee' && input.deadlineAt)
    return viewer === 'employee'
      ? `Responda até ${formatChatMoment(input.deadlineAt)}. Depois disso a conversa é encerrada, e você pode abrir outra quando precisar.`
      : `Resposta enviada. A conversa é encerrada se não houver retorno até ${formatChatMoment(input.deadlineAt)}.`;
  return viewer === 'employee' ? 'O RH vai responder. O prazo de 12 horas só começa depois da resposta.' : 'O prazo de 12 horas está pausado enquanto o RH deve responder.';
}

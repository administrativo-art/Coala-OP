import type { CashCountingSession } from "./types";

export type KanbanPhase = "count" | "composition" | "assembly" | "payment" | "done";
export const KANBAN_PHASES: Array<{ id: KanbanPhase; label: string; hint: string }> = [
  { id: "count", label: "Em contagem", hint: "Registrando malotes" },
  { id: "composition", label: "Composição física", hint: "Contar cédulas e moedas" },
  { id: "assembly", label: "Montagem e emissão", hint: "Montar malotes e emitir boletos" },
  { id: "payment", label: "Aguardando pagamento", hint: "Boletos emitidos" },
  { id: "done", label: "Concluída", hint: "Todos os malotes pagos" },
];

type BatchState = { id: string; status: string };
const PRE_ISSUE = new Set(["open", "locked", "failed", "cancelled"]);

/**
 * One card per session. `open` = contagem; `counted` = composição física; `deposit_ready` depends on the malotes:
 * any batch still before issue keeps the session in Montagem e emissão; issued/issuing (or paid) batches only → Aguardando pagamento.
 * `known` is false when some batch of the session is missing from the (limited) batch list, so the card is placed from the session alone.
 */
export function kanbanPhase(session: Pick<CashCountingSession, "status" | "batchIds" | "paidBatchCount">, batches: BatchState[] | null): { phase: KanbanPhase; known: boolean } | null {
  if (session.status === "cancelled") return null;
  if (session.status === "open") return { phase: "count", known: true };
  if (session.status === "counted") return { phase: "composition", known: true };
  if (session.status === "completed") return { phase: "done", known: true };
  const byId = new Map((batches ?? []).map(batch => [batch.id, batch.status]));
  const statuses = session.batchIds.map(id => byId.get(id));
  if (!batches || statuses.some(status => status === undefined)) return { phase: session.paidBatchCount > 0 ? "payment" : "assembly", known: false };
  if (statuses.length === 0 || statuses.some(status => PRE_ISSUE.has(status!))) return { phase: "assembly", known: true };
  return { phase: "payment", known: true };
}

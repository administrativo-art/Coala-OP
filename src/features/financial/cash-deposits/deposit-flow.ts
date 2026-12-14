import type { CashCountingSession } from "../cash-counting-sessions/types";
import type { CashDepositBatch } from "./types";

export const DEPOSIT_FLOW_STEPS = [
  { id: "composition", label: "Composição física", hint: "cédulas e moedas" },
  { id: "assembly", label: "Montagem e emissão", hint: "separar as cédulas e emitir o boleto de cada malote" },
  { id: "payment", label: "Pagamento", hint: "aguardando pagamento · pago" },
] as const;

const PRE_ISSUE = new Set(["open", "locked", "failed", "cancelled"]);

export function sessionBatchesOf(batches: CashDepositBatch[], sessionId: string) {
  return batches.filter(batch => batch.countingSessionId === sessionId).sort((a, b) => a.sequence - b.sequence);
}

/** 0 composição (sessão `counted`), 1 montagem/emissão (algum malote antes do boleto), 2 pagamento (todos emitidos ou pagos, ou concluída). */
export function depositFlowStep(session: Pick<CashCountingSession, "status" | "batchIds">, batches: Pick<CashDepositBatch, "status">[]) {
  if (session.status === "completed") return 2;
  if (session.status === "open" || session.status === "counted") return 0;
  if (batches.length < session.batchIds.length || batches.length === 0 || batches.some(batch => PRE_ISSUE.has(batch.status))) return 1;
  return 2;
}

/** Whole calendar days from today (America/Belem civil date) to a YYYY-MM-DD due date; negative when overdue. */
export function daysUntil(dueDate: string, today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem" }).format(new Date())) {
  const due = Date.parse(`${dueDate}T00:00:00Z`), now = Date.parse(`${today}T00:00:00Z`);
  return Number.isFinite(due) && Number.isFinite(now) ? Math.round((due - now) / 86_400_000) : null;
}

export const DEPOSIT_FLOW_NOW: Record<number, { now: string; next: string }> = {
  0: { now: "conte as cédulas e moedas, digite as quantidades e confirme a composição.", next: "o sistema divide as cédulas em malotes; você monta cada um e emite o boleto." },
  1: { now: "monte cada malote, confirme a montagem e emita o boleto.", next: "acompanhe o pagamento; a contagem conclui quando todos os malotes forem pagos." },
  2: { now: "acompanhe o pagamento de cada boleto.", next: "quando o Inter confirmar todos, a contagem é concluída sozinha." },
};

/** Splits the notes total into the malotes the system will form (each up to the maximum). */
export function previewBagSplit(noteTotalCents: number, maxCents: number) {
  const bags: number[] = [];
  let rest = noteTotalCents;
  while (rest > 0 && maxCents > 0) { const value = Math.min(maxCents, rest); bags.push(value); rest -= value; }
  return bags;
}

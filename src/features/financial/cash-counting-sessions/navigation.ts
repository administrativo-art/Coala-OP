import type { KanbanPhase } from "./kanban-phase";

export const COUNTING_HUB = "/dashboard/financial/cash-counting-sessions";

export function countingSessionHref(sessionId: string) {
  return `${COUNTING_HUB}/${encodeURIComponent(sessionId)}`;
}

export function countingDepositHref(sessionId: string) {
  return `${COUNTING_HUB}?aba=depositos&sessionId=${encodeURIComponent(sessionId)}`;
}

/** A card resumes the live deposit flow after counting, when the reader can access it. */
export function countingCardHref(sessionId: string, phase: KanbanPhase, canSeeDeposits: boolean) {
  return phase === "count" || !canSeeDeposits ? countingSessionHref(sessionId) : countingDepositHref(sessionId);
}

export function countingHubView(canCount: boolean, canBank: boolean, requested: string | null) {
  // The global deposits list is kept only for profiles that cannot count (bank-only); everyone else works from the Kanban and the session flow.
  void requested;
  return canCount ? "counts" : canBank ? "deposits" : "denied";
}
export function legacyCountingHref(search: string, hash: string, options: { sessionId?: string; newSession?: boolean; deposits?: boolean }) {
  const params = new URLSearchParams(search);
  if (options.deposits) params.set("aba", "depositos");
  const path = COUNTING_HUB + (options.newSession ? "/new" : options.sessionId ? `/${encodeURIComponent(options.sessionId)}` : "");
  return path + (params.size ? `?${params}` : "") + (hash.startsWith("#deposit-") || !options.deposits ? hash : "");
}

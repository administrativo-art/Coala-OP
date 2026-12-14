export const COUNTING_HUB = "/dashboard/financial/cash-counting-sessions";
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

import type { CashCountingSession, CashCountingSessionOperator } from "./types";

export function addManualCountToSession(session: CashCountingSession, row: CashCountingSessionOperator, now: string) {
  const scopeKey = `${row.kioskId}:${row.year}-${String(row.month).padStart(2, "0")}`;
  const totals = { finalizedOperatorCount: session.finalizedOperatorCount + 1, countedCashCents: session.countedCashCents + row.countedCashCents,
    depositEligibleCents: session.depositEligibleCents + row.depositEligibleCents,
    dreOnlyCashCents: session.dreOnlyCashCents + (row.depositPolicy === "dre_only" ? row.countedCashCents : 0) };
  if (Object.values(totals).some(value => !Number.isSafeInteger(value) || value < 0)) throw new Error("Totais da sessão fora do limite seguro.");
  const scopes = session.scopeKeys.includes(scopeKey) ? session.scopes : [...session.scopes,
    { key: scopeKey, kioskId: row.kioskId, kioskName: row.kioskName, year: row.year, month: row.month }].sort((a, b) => a.key.localeCompare(b.key));
  return { ...session, ...totals, scopes, scopeKeys: scopes.map(scope => scope.key),
    periodKeys: [...new Set(scopes.map(scope => `${scope.year}-${String(scope.month).padStart(2, "0")}`))].sort(),
    finalizedOperatorCountsByScope: session.scopeAggregationVersion === 1
      ? { ...session.finalizedOperatorCountsByScope, [scopeKey]: (session.finalizedOperatorCountsByScope[scopeKey] ?? 0) + 1 } : session.finalizedOperatorCountsByScope,
    finalizedOperatorCountsByDate: session.scopeAggregationVersion === 1
      ? { ...session.finalizedOperatorCountsByDate, [row.closureDate]: (session.finalizedOperatorCountsByDate[row.closureDate] ?? 0) + 1 } : session.finalizedOperatorCountsByDate,
    updatedAt: now };
}

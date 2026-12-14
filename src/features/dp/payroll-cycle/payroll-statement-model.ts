/** Leitura de uma pessoa do extrato para os selos da lista. Só usa achados e revisão devolvidos pelo servidor. */
export type StatementFindingView = { issue: string; description: string; code: string | null };

export function statementEntryState(entry: { analysis: { findings: StatementFindingView[] }; review: { status: string } }) {
  const findings = entry.analysis.findings;
  // Só a falta de regra admite conferência humana; os demais achados pedem correção do extrato.
  const blocking = findings.filter((item) => item.issue !== "line_requires_source_rule");
  const reviewed = entry.review.status === "confirmed";
  return { blocking, withoutRule: findings.length - blocking.length, reviewed, pending: blocking.length > 0 || !reviewed };
}

/** Contagens da página aberta, nunca da regional inteira. */
export function statementPageCounts(entries: Array<Parameters<typeof statementEntryState>[0]>) {
  const states = entries.map(statementEntryState);
  return { people: states.length, needCorrection: states.filter((item) => item.blocking.length).length,
    awaitingReview: states.filter((item) => !item.blocking.length && !item.reviewed).length };
}

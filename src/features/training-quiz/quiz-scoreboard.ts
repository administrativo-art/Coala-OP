/** Regras puras do placar do quiz de treinamento. */

export type QuizScoreAggregate = {
  attempts: number;
  bestScore: number;
  bestTotal: number;
  bestPercent: number;
  /** ISO do momento em que a melhor nota foi alcançada; desempata o ranking. */
  bestAt: string;
  totalCorrect: number;
  totalQuestions: number;
  lastAt: string;
};

export type QuizRankingEntry = QuizScoreAggregate & {
  uid: string;
  displayName: string;
  averagePercent: number;
  position: number;
};

/**
 * Soma uma tentativa corrigida ao acumulado do colaborador. A melhor nota só
 * muda quando a nova é estritamente maior em percentual; empate preserva a
 * data mais antiga, que é o desempate do ranking.
 */
export function applyAttemptToAggregate(
  previous: QuizScoreAggregate | null,
  attempt: { score: number; total: number; percent: number },
  nowIso: string,
): QuizScoreAggregate {
  if (!previous) {
    return {
      attempts: 1,
      bestScore: attempt.score,
      bestTotal: attempt.total,
      bestPercent: attempt.percent,
      bestAt: nowIso,
      totalCorrect: attempt.score,
      totalQuestions: attempt.total,
      lastAt: nowIso,
    };
  }
  const improved = attempt.percent > previous.bestPercent;
  return {
    attempts: previous.attempts + 1,
    bestScore: improved ? attempt.score : previous.bestScore,
    bestTotal: improved ? attempt.total : previous.bestTotal,
    bestPercent: improved ? attempt.percent : previous.bestPercent,
    bestAt: improved ? nowIso : previous.bestAt,
    totalCorrect: previous.totalCorrect + attempt.score,
    totalQuestions: previous.totalQuestions + attempt.total,
    lastAt: nowIso,
  };
}

export function buildRanking(
  rows: readonly { uid: string; displayName: string; aggregate: QuizScoreAggregate }[],
): QuizRankingEntry[] {
  return rows
    .map((row) => ({
      ...row.aggregate,
      uid: row.uid,
      displayName: row.displayName,
      averagePercent:
        row.aggregate.totalQuestions === 0 ? 0 : Math.round((row.aggregate.totalCorrect / row.aggregate.totalQuestions) * 100),
      position: 0,
    }))
    .sort(
      (a, b) =>
        b.bestPercent - a.bestPercent ||
        a.bestAt.localeCompare(b.bestAt) ||
        b.averagePercent - a.averagePercent ||
        a.displayName.localeCompare(b.displayName, 'pt-BR'),
    )
    .map((entry, index) => ({ ...entry, position: index + 1 }));
}

export type PublicRankingEntry = Omit<QuizRankingEntry, 'uid'> & { isMe: boolean };

/** O ranking mostra nome e nota, mas não expõe o UID dos colegas: só marca quem é o próprio colaborador. */
export function toPublicRanking(entries: readonly QuizRankingEntry[], myUid: string): PublicRankingEntry[] {
  return entries.map(({ uid, ...rest }) => ({ ...rest, isMe: uid === myUid }));
}

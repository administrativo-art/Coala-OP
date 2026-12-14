export const GOAL_BONUS_SOURCE_CHANGED = 'DP_PAYROLL_GOAL_SOURCE_CHANGED';

export type GoalBonusPeriod = {
  periodId: string;
  unitId: string;
  unitName: string | null;
  startDate: string;
  endDate: string;
  status: 'verified' | 'reopened' | 'cancelled' | 'unconfirmed';
  amountCents: number | null;
  provenance: {
    kioskId: string;
    eventId: string;
    closedAt: string | null;
    revision: string;
    methodId: string | null;
    snapshotVersion: 1 | null;
    source: 'closure' | null;
  };
};

export type GoalBonusUnavailableReason =
  | 'no_reference' | 'period_limit' | 'participation_limit' | 'identity_unproven'
  | 'scope_unproven' | 'unconfirmed_period';

export type GoalBonusReference = {
  competence: string;
  periods: GoalBonusPeriod[];
  totalCents: number | null;
  reason: GoalBonusUnavailableReason | null;
  hash: string;
};

export type GoalBonusComparison = {
  reference: GoalBonusReference;
  lineIndices: number[];
  statementCents: number | null;
  differenceCents: number | null;
  justification: string | null;
};

type PrintedBonusLine = { side: string; code: string | null; unreadable?: boolean; amountCents: number | null };

export function goalBonusParticipantId(participant: unknown) {
  return (participant as { employeeId?: unknown } | null)?.employeeId;
}

export function confirmedGoalBonusCents(snapshot: { version?: unknown; source?: unknown; participants?: unknown } | undefined, uid: string) {
  if (snapshot?.version !== 1 || snapshot.source !== 'closure' || !Array.isArray(snapshot.participants)
    || snapshot.participants.length > 200) return null;
  const matches = snapshot.participants.filter((participant: unknown) => goalBonusParticipantId(participant) === uid);
  const amount: unknown = matches.length === 1 ? matches[0].bonusAmount : null;
  if (typeof amount !== 'number' || amount < 0) return null;
  const cents = Math.round(amount * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function goalBonusStatementCents(lines: readonly PrintedBonusLine[], indices: readonly number[]) {
  if (new Set(indices).size !== indices.length) return null;
  let total = 0;
  for (const index of indices) {
    const line = lines[index];
    if (!Number.isSafeInteger(index) || !line || line.side !== 'earning' || !line.code?.trim()
      || line.unreadable || line.amountCents === null || !Number.isSafeInteger(line.amountCents) || line.amountCents < 0) return null;
    total += line.amountCents;
  }
  return Number.isSafeInteger(total) ? total : null;
}

/** Monthly start-date window for the payroll competence (2000–2099, Belém UTC−03). */
export function goalBonusCompetenceWindow(competence: string) {
  const [year, month] = competence.split('-').map(Number);
  return [new Date(Date.UTC(year, month - 1, 1, 3)), new Date(Date.UTC(year, month, 1, 3))] as const;
}

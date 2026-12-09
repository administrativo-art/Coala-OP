import type { DPResponsibilityActivity, DPAbsenceApprovalLevel } from '@/types';

/** Only explicit people selections are personal participants; role/function levels are not identities. */
export function responsibilityParticipantKeys(levels: readonly DPAbsenceApprovalLevel[]): string[] {
  return [...new Set(levels.flatMap((level) => level.kind === 'people' ? level.personIds : []))]
    .sort().map((id) => `main.users:${id}`);
}

export const RESPONSIBILITY_ACTIVITY_LABELS: Record<DPResponsibilityActivity, string> = {
  schedules: 'Escalas',
  vacations: 'Férias',
  time: 'Ponto',
  payslips: 'Contracheques',
  absences: 'Ausências',
};

export type ResponsibilityCoverageStatus = 'covered' | 'warning' | 'uncovered' | 'draft';

export function responsibilityCoverageStatus(input: {
  configured: boolean;
  active: boolean;
  eligibleCount: number;
  invalidConfiguredLevelCount: number;
}): ResponsibilityCoverageStatus {
  if (!input.configured || !input.active) return 'draft';
  if (input.eligibleCount === 0) return 'uncovered';
  return input.invalidConfiguredLevelCount > 0 ? 'warning' : 'covered';
}

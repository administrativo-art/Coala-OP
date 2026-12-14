import type { DPAbsenceApprovalLevel, DPResponsibilityActivity, PermissionSet } from '@/types';
import { canAccessUnit, type UnitAccessUser } from '@/lib/unit-access';

export function validResponsibilityLevels(activity: DPResponsibilityActivity, levels: DPAbsenceApprovalLevel[]) {
  return activity !== 'payslips' || levels.every((level) => level.kind === 'people');
}

export function hasResponsibilityActivityPermission(permissions: PermissionSet, activity: DPResponsibilityActivity) {
  if (activity === 'schedules') return permissions.dp.schedules.edit === true;
  if (activity === 'vacations') return permissions.dp.vacation.approve === true;
  if (activity === 'payslips') return permissions.dp.view === true && permissions.dp.payslips?.respond === true;
  if (activity === 'time') return permissions.dp.view === true && (
    permissions.dp.requests.review === true || permissions.dp.timeClosure?.close === true || permissions.dp.timeClosure?.reopen === true
  );
  return permissions.dp.requests.review === true;
}

export function eligibleResponsibilityCandidate(input: {
  active: boolean;
  permissions: PermissionSet;
  activity: DPResponsibilityActivity;
  user: UnitAccessUser;
  unitIds: string[];
  isDefaultAdmin?: boolean;
}) {
  return input.active && hasResponsibilityActivityPermission(input.permissions, input.activity)
    && input.unitIds.length > 0
    && input.unitIds.every((unitId) => canAccessUnit(input.user, unitId, { isDefaultAdmin: input.isDefaultAdmin }));
}

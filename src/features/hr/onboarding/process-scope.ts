import type { HrAccess } from '@/features/hr/lib/server-access';
import { canAccessUnit } from '@/lib/unit-access';
import { WORKSPACE_ID } from '@/lib/workspace';

type Actor = Pick<HrAccess, 'workspaceId' | 'userDoc' | 'isDefaultAdmin'>;

export function canAccessOnboardingProcess(actor: Actor, process?: Record<string, unknown>) {
  if (!process || !actor.workspaceId || actor.workspaceId !== WORKSPACE_ID) return false;
  if (process.workspaceId !== actor.workspaceId) return false;
  return canAccessUnit(actor.userDoc, typeof process.unitId === 'string' ? process.unitId : null, {
    isDefaultAdmin: actor.isDefaultAdmin,
  });
}
